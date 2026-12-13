/**
 * PreToolUse (Bash): охранник команд, которые идут на сервер через ssh-exec.mjs.
 * Код правится только локально (заливает хук post-edit), поэтому на сервере запись в файлы запрещена.
 *  - deny: запись в файлы (>, tee, sed -i, cp, mv, rm…), чтение секретов (wp-config, .env, ключи),
 *          разрушающие WP-CLI (db drop/reset/clean, site empty/delete, DROP/TRUNCATE), sudo;
 *  - allow: чтение логов и каталогов (tail, cat, ls, grep… и их конвейер |), php -v/-l;
 *  - ask: WP-CLI, меняющий сайт или БД (search-replace без --dry-run, db import, update/delete…);
 *    на stage (--stage) — allow после автодампа, кроме db import и произвольного кода; local-exec.mjs — разбирается так же,
 *         eval, составные команды (; && ||), прочие команды;
 *  - allow: чтение WP-CLI (READ_VERBS, SELECT в wp db query, search-replace --dry-run), сброс кеша (CACHE_PURGE, вызовы EVAL_PURGE в wp eval),
 *         wp eval только на чтение (isReadPhp) — если вся строка Bash — один вызов скрипта (isPlainCall, isPlainShell);
 *         wp post create с единственным --post_status=draft (черновик публикует человек);
 *  - без решения: wp db export (пишет файл в каталог сайта) и SELECT по хешам паролей — дальше permissions.allow.
 * Перед первым ask по WP-CLI за сессию хук сам делает дамп БД (ssh-exec.mjs dump → ../claude-backup/<время>.sql, права 600).
 * Решения (кроме allow) пишутся в журнал .claude/.state/audit.log.
 * Сбой хука: exit 0. Поэтому 'allow' даём только самим хуком, а в permissions.allow — точечные команды чтения.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { audit, firstWord, hasFileRedirect, loadState, readInput, repoRoot, safe, saveState, unquoted } from './lib.mjs';

const READ_VERBS = new Set( [
	'list', 'get', 'status', 'version', 'is-active', 'is-installed', 'exists', 'check', 'info',
	'search', 'path', 'count', 'verify-checksums', 'check-update', 'structure', 'tables', 'size',
	'flush', 'pluck', 'url', 'image-size',
] );

// Сброс кеша (project-ops → cache.md): объектный, правил ссылок, transient, страниц и минификации; контент и код не меняются.
const CACHE_PURGE = new Set( [
	'cache flush', 'rewrite flush', 'transient delete', 'elementor flush-css',
	'litespeed-purge all', 'w3-total-cache flush', 'super-cache flush', 'sg purge', 'rocket clean',
	'breeze purge', 'nginx-helper purge-all', 'cache-enabler clear',
] );

// Сброс кеша плагинов без команды WP-CLI — только эти вызовы в wp eval, точно и без другого кода.
const EVAL_PURGE = new Set( [
	'WP_Optimize()->get_page_cache()->purge()',
	'WP_Optimize_Minify_Cache_Functions::reset()',
	'autoptimizeCache::clearall()',
] );

// wp eval "<вызов>; <вызов>;" — каждый вызов из EVAL_PURGE.
function isEvalPurge( remote ) {
	const m = /^(?:\S*\/)?wp\s+eval\s+(["'])(.*)\1$/s.exec( remote.trim() );
	if ( ! m ) {
		return false;
	}
	const calls = m[ 2 ].split( ';' ).map( ( s ) => s.replace( /\s+/g, '' ) ).filter( Boolean );
	return calls.length > 0 && calls.every( ( c ) => EVAL_PURGE.has( c ) );
}

// Вложенные группы WP-CLI: «wp <группа> <подгруппа> <глагол>» — чтение, если глагол из READ_VERBS.
// Пусто — любая группа; иначе только перечисленные (wp scaffold plugin <имя> создаёт плагин — не чтение).
const SUBGROUPS = new Map( [
	[ 'meta', [] ], [ 'term', [] ], [ 'auto-updates', [] ],
	[ 'mod', [ 'theme' ] ], [ 'item', [ 'menu' ] ], [ 'location', [ 'menu' ] ],
	[ 'event', [ 'cron' ] ], [ 'schedule', [ 'cron' ] ], [ 'session', [ 'user' ] ], [ 'application-password', [ 'user' ] ],
	[ 'core', [ 'language' ] ], [ 'plugin', [ 'language' ] ], [ 'theme', [ 'language' ] ],
] );
const isSubgroup = ( group, sub ) => SUBGROUPS.has( sub ) && ( ! SUBGROUPS.get( sub ).length || SUBGROUPS.get( sub ).includes( group ) );

// wp eval только на чтение: в коде — лишь эти функции WordPress и PHP, без методов, классов и вызовов по имени из строки.
// Функции с callback (array_map, usort…), файлами, сетью и данными пользователей (get_users, get_user_meta) сюда не добавлять.
const PHP_READ_FUNCS = new Set( [
	'get_option', 'get_site_option', 'get_theme_mod', 'get_theme_mods', 'get_post', 'get_posts', 'get_pages', 'get_page_by_path',
	'get_post_meta', 'get_post_type', 'get_post_status', 'get_post_field', 'get_post_types', 'get_post_thumbnail_id', 'get_page_template_slug',
	'get_the_title', 'get_permalink', 'get_the_terms', 'get_term', 'get_terms', 'get_term_by', 'get_term_meta', 'get_term_link', 'get_taxonomies',
	'get_object_taxonomies', 'wp_get_post_terms', 'wp_count_posts', 'wp_count_terms', 'wp_get_sidebars_widgets',
	'wp_get_nav_menus', 'wp_get_nav_menu_items', 'wp_get_nav_menu_object', 'get_nav_menu_locations', 'get_registered_nav_menus',
	'wp_get_attachment_url', 'wp_get_attachment_image_src', 'wp_get_attachment_metadata', 'get_intermediate_image_sizes',
	'wp_get_registered_image_subsizes', 'get_attached_file', 'get_stylesheet', 'get_template', 'get_bloginfo', 'home_url', 'site_url', 'get_locale',
	'is_plugin_active', 'post_type_exists', 'taxonomy_exists', 'shortcode_exists', 'has_shortcode', 'has_block', 'parse_blocks',
	'post_type_supports', 'current_theme_supports', 'get_theme_support', 'is_wp_error', 'get_field', 'wp_json_encode', 'wp_strip_all_tags',
	'json_encode', 'json_decode', 'print_r', 'var_export', 'var_dump', 'count', 'strlen', 'mb_strlen', 'substr', 'mb_substr', 'strpos', 'stripos',
	'mb_strpos', 'substr_count', 'str_contains', 'str_replace', 'strtolower', 'strtoupper', 'trim', 'implode', 'join', 'explode', 'in_array',
	'array_keys', 'array_values', 'array_key_exists', 'array_slice', 'array_merge', 'array_unique', 'array_column', 'array_diff', 'array_intersect',
	'array_flip', 'array_sum', 'array_search', 'is_array', 'is_string', 'is_object', 'is_numeric', 'intval', 'sprintf', 'printf',
	'preg_match', 'preg_match_all', 'strip_tags', 'gettype', 'function_exists', 'class_exists', 'defined', 'phpversion', 'date', 'max', 'min',
	'ksort', 'sort', 'md5',
] );
const PHP_READ_WORDS = new Set( [
	'echo', 'print', 'foreach', 'as', 'if', 'else', 'elseif', 'isset', 'empty', 'array', 'list', 'continue', 'break',
	'and', 'or', 'null', 'true', 'false', 'int', 'string', 'bool', 'float', 'object',
] );
const PHP_READ_CONSTS = /^(JSON_[A-Z_]+|PHP_EOL|PHP_VERSION|WP_DEBUG|ARRAY_A|ARRAY_N|OBJECT|WP_POST_REVISIONS|WP_MEMORY_LIMIT)$/;

function isReadPhp( code ) {
	// Строки — в заглушку S; выражение в фигурных скобках внутри строки не разбираем.
	let complex = false;
	const src = code.replace( /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/gs, ( s ) => {
		complex ||= s[ 0 ] === '"' && /\{\$|\$\{/.test( s );
		return '""';
	} );
	// Комментарии, heredoc, обратные кавычки, пространства имён, ::, $$x, закрывающий тег — не разбираем.
	if ( complex || /\x60|\\|#|\/\/|\/\*|<<<|\?>|::|\$\$|\$\{|@/.test( src ) || /['"]/.test( src.replaceAll( '""', '' ) ) ) {
		return false;
	}
	if ( /\$(GLOBALS|_[A-Z]+|wpdb|this)\b/.test( code ) ) {
		return false;
	}
	// Вызов по переменной, строке, элементу массива или результату: $f(), "f"(), $a[0](), f()().
	if ( /(\$\w+|["\])}])\s*\(/.test( src ) ) {
		return false;
	}
	for ( const m of src.matchAll( /(\$|->\s*)?([A-Za-z_\x80-\uffff][\w\x80-\uffff]*)(\s*\()?/g ) ) {
		const [ , before = '', name, call ] = m;
		if ( before === '$' ) {
			continue;
		}
		if ( before ) {
			if ( call ) {
				return false;
			}
			continue;
		}
		const low = name.toLowerCase();
		if ( PHP_READ_WORDS.has( low ) || ( call ? PHP_READ_FUNCS.has( low ) : PHP_READ_CONSTS.test( name ) ) ) {
			continue;
		}
		return false;
	}
	return true;
}

// Код из wp eval '…' или wp eval "…" (Bash, отдельный аргумент); null — форма, где оболочка может подставить своё.
function evalCode( raw ) {
	const m = /^(?:\S*\/)?wp\s+eval\s+(?:'([^']*)'|"((?:[^"\\]|\\.)*)")(?:\s+--(?:skip-plugins|skip-themes|allow-root))*$/s.exec( raw );
	if ( ! m || ctx.input.tool_name === 'PowerShell' ) {
		return null;
	}
	if ( m[ 1 ] !== undefined ) {
		return m[ 1 ];
	}
	if ( /[$\x60]/.test( m[ 2 ].replace( /\\./gs, '' ) ) ) {
		return null;
	}
	return m[ 2 ].replace( /\\([$"\\\x60])/g, '$1' );
}

// allow действует на всю строку Bash: до node — только cd, скрипт — шаблона, вне кавычек — ничего, что выполнит оболочка.
function isPlainCall() {
	const m = /^\s*(?:cd\s+(?:"[^"$\x60\\]*"|'[^']*'|[\w./:~-]+)\s*&&\s*)?node\s+(?:"([^"$\x60]*)"|'([^']*)'|([\w./:\\-]+))((?:\s+[\w./:=\\-]+|\s+"[^"$\x60]*"|\s+'[^']*')*?)\s+--\s/.exec( ctx.command );
	const script = m && norm( m[ 1 ] ?? m[ 2 ] ?? m[ 3 ] );
	return !! m && /(^|\/)\.claude\/skills\/project-ops\/scripts\/(ssh|local)-exec\.mjs$/.test( script );
}
function isPlainShell( text ) {
	const bare = text.replace( /"(?:[^"\\]|\\.)*"|'[^']*'/gs, ( q ) => ( q[ 0 ] === '"' && /\x60|\$\(/.test( q ) ? '\x60' : '""' ) );
	return ! /[;&\x60\\\n'<>]|\$\(/.test( bare ) && ! /"/.test( bare.replaceAll( '""', '' ) );
}

// Поля с хешами паролей и ключами сброса: такой SELECT — не молча.
const USER_SECRETS = /user_pass|user_activation_key|session_tokens/i;

// Команды оболочки, которые только читают.
const READ_CMDS = new Set( [ 'tail', 'head', 'cat', 'ls', 'wc', 'grep', 'pwd', 'date', 'df', 'du', 'stat', 'sort', 'uniq', 'cut' ] );

// Команды, которые пишут в файлы или ставят что-то на сервер.
const WRITE_CMDS = new Set( [
	'tee', 'cp', 'mv', 'rm', 'rmdir', 'mkdir', 'touch', 'chmod', 'chown', 'ln', 'truncate', 'dd', 'install',
	'vi', 'vim', 'nano', 'ed', 'wget', 'unzip', 'tar', 'zip', 'git', 'composer', 'npm', 'pip',
] );

const SECRETS = /wp-config|\.env\b|\.ssh|id_rsa|id_ed25519|\.pem\b|\.htpasswd/i;
const DUMP_HINT = 'Перед изменением БД сделай дамп: wp db export.';

// Контекст текущего вызова: нужен для журнала и автодампа.
// local — local-exec.mjs (дамп делает сам скрипт); stage — --stage; strict — подтверждение и на stage;
// foreign — скрипт другого проекта (абсолютный путь вне корня): автодамп хука ушёл бы не на тот сервер.
const ctx = { root: process.cwd(), input: {}, command: '', remote: '', wp: false, local: false, stage: false, strict: false, foreign: false, script: '', raw: '' };
const norm = ( p ) => p.replaceAll( '\\', '/' ).replace( /^\/([a-z])\//i, '$1:/' ).toLowerCase();

const state = () => loadState( ctx.root, ctx.input.session_id );

// Дамп БД на сервере перед первой изменяющей командой WP-CLI за сессию (отдельно для прода и stage).
function dumpOnce() {
	const { root, input, command } = ctx;
	const st = state();
	const key = ctx.stage ? 'dumpedStage' : 'dumped';
	if ( st[ key ] ) {
		return `Дамп в этой сессии уже сделан: ${ st[ key ] }.`;
	}
	const script = join( root, '.claude', 'skills', 'project-ops', 'scripts', 'ssh-exec.mjs' );
	const flag = command.includes( ' --stage' ) ? [ '--stage' ] : [];
	const r = spawnSync( process.execPath, [ script, ...flag, 'dump' ], { cwd: root, encoding: 'utf8', timeout: 120000 } );
	const file = ( ( r.stdout || '' ).match( /^DUMP (\S+)/m ) || [] )[ 1 ];
	if ( r.status === 0 && file ) {
		st[ key ] = file;
		saveState( root, input.session_id, st );
		audit( root, 'db-dump', { file } );
		return `Дамп БД сделан автоматически: ${ file } (на сервере, на уровень выше каталога сайта).`;
	}
	audit( root, 'db-dump-failed', { out: `${ r.stdout || '' }${ r.stderr || '' }`.slice( 0, 200 ) } );
	return 'Автодамп НЕ удался — сделай дамп вручную (wp db export) до подтверждения.';
}

function decide( decision, reason, parsed = false ) {
	let text = reason;
	if ( decision === 'allow' && ! ( isPlainCall() && ( parsed || ( isPlainShell( ctx.raw ) && isPlainShell( ctx.remote ) ) ) ) ) {
		process.exit( 0 );
	}
	if ( decision === 'ask' && ctx.wp && ! ctx.local ) {
		text = `${ reason } ${ ctx.foreign ? 'Скрипт другого проекта: автодамп не сделан — дамп вручную (wp db export) в том проекте до подтверждения.' : dumpOnce() }`;
		// Stage — копия для правок: меняющее WP-CLI без подтверждения, но после дампа; разрушающее и произвольный код — как на проде.
		if ( ctx.stage && ! ctx.strict && isPlainCall() && isPlainShell( ctx.raw ) && state().dumpedStage ) {
			decision = 'allow';
			text = `Stage: ${ text }`;
		}
	}
	if ( decision === 'ask' && ctx.local ) {
		text = `${ reason } Локальный сайт: local-exec.mjs сам сделает дамп перед изменением (нужен --yes после «да» пользователя).`;
	}
	if ( decision !== 'allow' ) {
		audit( ctx.root, `wpcli-${ decision }`, { remote: ctx.remote.slice( 0, 200 ) } );
	}
	process.stdout.write( JSON.stringify( {
		hookSpecificOutput: {
			hookEventName: 'PreToolUse',
			permissionDecision: decision,
			permissionDecisionReason: text,
		},
	} ) );
	process.exit( 0 );
}
// Команда на сервере: всё после « -- » у ssh-exec.mjs (или local-exec.mjs — локальный сайт), без внешних кавычек.
function remoteCommand( command ) {
	// Только реальный вызов «node …ssh-exec.mjs» в начале команды или после && ; ||; путь — и в кавычках, с пробелами.
	// Упоминание в тексте (heredoc, echo, документация) не считается.
	let call = null;
	for ( const m of command.matchAll( /(?:^|&&|;|\|\|)\s*node\s+(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g ) ) {
		const script = m[ 1 ] ?? m[ 2 ] ?? m[ 3 ];
		const kind = /(ssh|local)-exec\.mjs$/.exec( script );
		if ( kind ) {
			call = { index: m.index, kind: kind[ 1 ], script };
			break;
		}
	}
	if ( ! call ) {
		return null;
	}
	ctx.local = call.kind === 'local';
	ctx.script = call.script;
	const dash = command.indexOf( ' -- ', call.index );
	if ( dash < 0 ) {
		return null;
	}
	let rest = command.slice( dash + 4 ).trim();
	ctx.raw = rest;
	const q = rest[ 0 ];
	if ( ( q === '"' || q === "'" ) && rest.endsWith( q ) ) {
		rest = rest.slice( 1, -1 );
	}
	return rest;
}

// Запись в файл на сервере: одна из сегментов конвейера/цепочки пишет.
function findWrite( remote ) {
	if ( hasFileRedirect( remote ) ) {
		return 'перенаправление вывода в файл (>)';
	}
	for ( const segment of unquoted( remote ).split( /&&|\|\||;|\||\n/ ) ) {
		const word = firstWord( segment ).replace( /^.*\//, '' );
		if ( WRITE_CMDS.has( word ) ) {
			return word;
		}
		if ( word === 'sed' && /\s-[A-Za-z]*i/.test( segment ) ) {
			return 'sed -i';
		}
		if ( word === 'curl' && /\s(-[A-Za-z]*[oO]\b|--output|--remote-name)/.test( segment ) ) {
			return 'curl -o';
		}
		if ( word === 'find' && /\s-(delete|exec|ok|fprint)/.test( segment ) ) {
			return 'find -delete/-exec';
		}
	}
	return null;
}

// Конвейер только из команд чтения (php -v/-l считаются чтением).
function isReadPipeline( remote ) {
	if ( /&&|\|\||;|\n|`|\$\(/.test( unquoted( remote ) ) ) {
		return false;
	}
	return unquoted( remote ).split( '|' ).every( ( seg ) => {
		const words = seg.trim().split( /\s+/ );
		const word = firstWord( seg );
		if ( word === 'php' ) {
			return [ '-v', '--version', '-l', '-m' ].includes( words[ words.indexOf( 'php' ) + 1 ] );
		}
		return READ_CMDS.has( word );
	} );
}

await safe( () => {
	const input = readInput();
	const command = String( input.tool_input?.command || '' );
	const remote = remoteCommand( command );
	if ( remote === null ) {
		return;
	}
	ctx.root = repoRoot( input );
	ctx.input = input;
	ctx.command = command;
	ctx.remote = remote;
	ctx.stage = ! ctx.local && / --stage\b/.test( command );
	ctx.foreign = /^([a-z]:\/|\/)/.test( norm( ctx.script ) ) && ! norm( ctx.script ).startsWith( norm( ctx.root ) + '/' );
	ctx.strict = ctx.foreign;

	if ( /\bsudo\b|\bmkfs\b|>\s*\/dev\/(sd|nvme)/i.test( remote ) ) {
		decide( 'deny', 'Заблокировано: sudo и разрушающие команды на сервере запрещены.' );
	}
	// Разрушающее WP-CLI — блок и внутри составной команды.
	if ( /\bwp\s+(db\s+(drop|reset|clean)|site\s+(empty|delete))\b/.test( remote ) ) {
		decide( 'deny', `Заблокировано: разрушающая команда WP-CLI. ${ DUMP_HINT }` );
	}
	const write = findWrite( remote );
	if ( write ) {
		decide( 'deny', `Заблокировано: на сервере файлы не пишем (${ write }). Код правится локально, на сервер его заливает хук post-edit или sftp-sync upload.` );
	}
	if ( SECRETS.test( remote ) ) {
		decide( 'deny', 'Заблокировано: чтение секретов на сервере (wp-config, .env, ключи).' );
	}

	// Чтение оболочкой: логи, каталоги, версия PHP.
	if ( isReadPipeline( remote ) ) {
		decide( 'allow', 'Чтение на сервере (логи, каталоги, версия PHP).' );
	}

	// wp eval, который только читает: до разбора составных команд — в PHP свои ; и кавычки.
	const code = evalCode( ctx.raw );
	if ( code !== null && ! USER_SECRETS.test( code ) && isReadPhp( code ) ) {
		decide( 'allow', 'wp eval только читает: сайт не меняется.', true );
	}

	// ; & | внутри кавычек — текст аргумента (PHP в wp eval, разметка блока); `…` и $(…) в двойных кавычках оболочка выполняет.
	const bare = remote.replace( /"[^"]*"|'[^']*'/g, ( q ) => ( q[ 0 ] === '"' && /`|\$\(/.test( q ) ? q : '""' ) );
	if ( /[;&|`]|\$\(/.test( bare ) ) {
		// WP-CLI в составной команде (текст через $(… | base64 -d)) — подтверждение с автодампом; на stage тоже подтверждение.
		ctx.wp = /^(\S*\/)?wp\s/.test( remote );
		ctx.strict = true;
		decide( 'ask', 'Составная команда на сервере (; & | ` $()): подтверди.' );
	}

	const tokens = remote.split( /\s+/ ).filter( Boolean );
	if ( tokens[ 0 ] !== 'wp' && ! tokens[ 0 ].endsWith( '/wp' ) && ! tokens[ 0 ].endsWith( '.phar' ) ) {
		decide( 'ask', 'Не WP-CLI и не чтение на сервере: подтверди.' );
	}

	ctx.wp = true;

	// Глобальные флаги WP-CLI, которые выполняют свой код или уводят на другой сервер.
	if ( /\s["']?--(exec|require|ssh|http)\b/.test( remote ) ) {
		ctx.strict = true;
		decide( 'ask', 'Флаг --exec / --require / --ssh / --http выполняет произвольный код: подтверди.' );
	}

	// Слова подкоманды без глобальных флагов (--path=…, --url=…, --allow-root).
	const words = tokens.slice( 1 ).filter( ( t ) => ! t.startsWith( '-' ) );
	const [ group = '', verb = '' ] = words;
	const dry = tokens.includes( '--dry-run' );

	if ( group === 'db' && [ 'drop', 'reset', 'clean' ].includes( verb ) ) {
		decide( 'deny', `Заблокировано: wp db ${ verb } уничтожает БД. ${ DUMP_HINT }` );
	}
	if ( group === 'site' && [ 'empty', 'delete' ].includes( verb ) ) {
		decide( 'deny', `Заблокировано: wp site ${ verb } удаляет данные сайта.` );
	}
	if ( group === 'db' && verb === 'query' ) {
		if ( /\b(drop|truncate)\b/i.test( remote ) ) {
			decide( 'deny', 'Заблокировано: DROP / TRUNCATE в wp db query.' );
		}
		if ( /\b(delete|update|insert|alter|replace|create|grant)\b/i.test( remote ) ) {
			decide( 'ask', `Запрос меняет БД: подтверди. ${ DUMP_HINT }` );
		}
		// Без вопроса — только явное чтение; запрос из файла (--stdin) и запись в файл (INTO) — дальше permissions.
		if ( USER_SECRETS.test( remote ) || ! /\bdb\s+query\s+["']\s*(select|show|describe|explain)\b/i.test( remote ) || /\binto\b|load_file|\\!|;\s*[^\s"']/i.test( remote ) ) {
			return;
		}
		decide( 'allow', 'Чтение БД (SELECT).' );
	}
	if ( group === 'search-replace' ) {
		if ( dry ) {
			decide( 'allow', 'search-replace --dry-run: только подсчёт, БД не меняется.' );
		}
		decide( 'ask', `search-replace без --dry-run меняет БД: сначала прогон с --dry-run, потом подтверди. ${ DUMP_HINT }` );
	}
	// Перезапись БД и произвольный код — подтверждение и на stage.
	if ( group === 'db' && verb === 'import' ) {
		ctx.strict = true;
		decide( 'ask', `wp db import перезаписывает БД: подтверди. ${ DUMP_HINT }` );
	}
	if ( group === 'eval' && isEvalPurge( remote ) ) {
		decide( 'allow', 'Сброс кеша плагина (WP-Optimize / Autoptimize): контент и код не меняются.' );
	}
	if ( [ 'eval', 'eval-file', 'shell', 'config', 'package', 'cli' ].includes( group ) ) {
		ctx.strict = true;
		decide( 'ask', `wp ${ group } выполняет произвольный код или меняет конфиг: подтверди.` );
	}

	if ( CACHE_PURGE.has( `${ group } ${ verb }` ) ) {
		decide( 'allow', 'Сброс кеша сайта: контент и код не меняются.' );
	}
	const read = READ_VERBS.has( verb ) || ( isSubgroup( group, verb ) && READ_VERBS.has( words[ 2 ] ) );
	if ( read && ! USER_SECRETS.test( remote ) ) {
		decide( 'allow', 'Чтение WP-CLI: сайт не меняется.' );
	}
	if ( read || verb === 'export' ) {
		return;
	}
	// Новый черновик опубликованный сайт не меняет — без подтверждения; публикует человек.
	const statuses = [ ...remote.matchAll( /--post_status[= ]['"]?([\w-]+)/g ) ].map( ( m ) => m[ 1 ] );
	if ( group === 'post' && verb === 'create' && statuses.length === 1 && statuses[ 0 ] === 'draft' ) {
		decide( 'allow', 'Новый черновик: опубликованный сайт не меняется.' );
	}
	decide( 'ask', `wp ${ words.join( ' ' ) } меняет сайт: подтверди. ${ DUMP_HINT }` );
} );
