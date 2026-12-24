/**
 * Открытые файлы: резервные копии, дампы, логи, конфиги, которые отдаются посторонним по прямой ссылке (решение 062, направление S).
 * Запуск — recon.mjs --exposed [--stage] [--url=<адрес>]. Список файлов — с сервера, проверка — HTTP без пароля и cookies.
 * Запросы — по одному с паузой: частые обращения к .env и дампам защита хостинга принимает за сканер и блокирует IP.
 * Содержимое не скачивается: запрос первого байта, ответ обрывается после заголовков (у папок — первые 8 КБ, ищем листинг).
 */
import { entryType, parallelOf, remoteOf } from './remote.mjs';

export const SEVERITY = { blocker: 0, major: 1, minor: 2 };

const ARCHIVE = /\.(zip|gz|tgz|tar|bz2|7z|rar|xz|zst)$/i;
const BACKUP_EXT = /\.(wpress|daf|jpa|jps)$/i;
const SQL = /\.sql(\.(zip|gz|bz2|xz|7z|rar|bak|old))?$/i;
// Сжатые копии страниц, стилей и карт сайта — кеш, не архив.
const WEB_GZ = /(\.(css|js|mjs|html?|xml|xsl|svg|json|txt|woff2?|ttf|map)|_gzip|_gz)\.gz$/i;
const BACKUP_WORD = /backup|back-up|bckp|dump|duplicator|migrat|database|updraft/i;
const BACKUP_NAME = /^backup_\d{4}-\d{2}-\d{2}/i;

// Папки копий популярных плагинов. Имена файлов в них случайные — угадать нельзя, листинг открывает их сразу.
export const BACKUP_DIRS = [
	'wp-content/updraft', 'wp-content/ai1wm-backups', 'wp-content/backups-dup-lite', 'wp-content/backups-dup-pro', 'wp-snapshots',
	'wp-content/wpvividbackups', 'wp-content/backup-db', 'wp-content/backups', 'wp-content/backup', 'wp-content/uploads/backup',
	'wp-content/uploads/backups', 'wp-content/uploads/backupbuddy_backups', 'wp-content/uploads/wp-migrate-db', 'wp-content/wp-clone', 'backup', 'backups',
];
const BACKUP_DIR = /(^|\/)(updraft|ai1wm-backups|backups-dup-(lite|pro)|wp-snapshots|wpvividbackups|backup-db|backups?|backupbuddy_backups|backwpup[^/]*|wp-migrate-db|wp-clone|wp-staging)\//i;
const VENDOR = /^(wp-admin|wp-includes)\/|^wp-content\/(plugins|themes|mu-plugins|upgrade)\/[^/]+\//;

// Типовые адреса: проверяются всегда, а без доступа к серверу — это всё, что можно проверить.
export const GUESSES = [
	'wp-content/debug.log', 'error_log', 'php_errorlog', 'wp-content/error_log', 'wp-admin/error_log',
	'wp-config.php.bak', 'wp-config.php.old', 'wp-config.php.save', 'wp-config.php.orig', 'wp-config.php~', 'wp-config.php.swp', '.wp-config.php.swp',
	'wp-config.bak', 'wp-config.old', 'wp-config.txt', '.env', '.env.local', '.env.production', '.git/HEAD', '.svn/wc.db', '.htpasswd',
	'.vscode/sftp.json', '.vscode/ssh.json', 'sftp-config.json', 'sftp.json', '.ftpconfig',
	'installer.php', 'installer-backup.php', 'adminer.php', 'searchreplacedb2.php', 'phpinfo.php', 'info.php',
	'backup.zip', 'backup.sql', 'backup.tar.gz', 'dump.sql', 'dump.sql.gz', 'db.sql', 'database.sql', 'site.zip', 'www.zip', 'public_html.zip', 'wordpress.zip',
];

/*
 * Что это за файл: { kind, severity } или null — не интересен. Путь — от корня сайта.
 * Порядок важен: сначала секреты, потом копии, потом логи и «проверить глазами».
 */
export function classify( path ) {
	const name = path.split( '/' ).pop();
	const vendor = VENDOR.test( path );
	const res = ( kind, severity ) => ( { kind, severity } );

	if ( /^\.?wp-config/i.test( name ) && ! /\.php$/i.test( name ) ) {
		return res( 'копия wp-config', 'blocker' );
	}
	if ( /^\.env(\.|$)/i.test( name ) && ! /example|sample|dist|template/i.test( name ) ) {
		return res( '.env', 'blocker' );
	}
	if ( /(^|\/)\.git\/HEAD$/.test( path ) || /(^|\/)\.svn\/wc\.db$/.test( path ) ) {
		return res( 'репозиторий', 'blocker' );
	}
	if ( /^(sftp(-[\w-]+)?\.json|ssh(-[\w-]+)?\.json|\.ftpconfig|\.htpasswd.*|id_(rsa|ed25519|ecdsa)|.+\.ppk)$/i.test( name ) ) {
		return res( 'доступы и ключи', 'blocker' );
	}
	if ( ! vendor && /^(adminer.*|searchreplacedb.*|.*installer.*)\.php$/i.test( name ) ) {
		return res( 'служебный скрипт', 'blocker' );
	}
	if ( ! path.includes( '/' ) && /^(.*phpinfo.*|php_info|info)\.php$/i.test( name ) ) {
		return res( 'phpinfo', 'major' );
	}

	const inBackupDir = BACKUP_DIR.test( path );
	if ( BACKUP_EXT.test( name ) ) {
		return res( 'резервная копия', 'blocker' );
	}
	if ( SQL.test( name ) ) {
		// В плагинах бывают .sql со схемой таблиц — это не дамп сайта.
		return vendor && ! inBackupDir && ! BACKUP_WORD.test( name ) ? res( 'SQL в плагине — проверить, что это', 'minor' ) : res( 'дамп БД', 'blocker' );
	}
	if ( ARCHIVE.test( name ) && ! WEB_GZ.test( name ) && ! /\.log(\.|-)/i.test( name ) ) {
		if ( inBackupDir || BACKUP_NAME.test( name ) || ( ! vendor && BACKUP_WORD.test( name ) ) || /^(wp-content\/)?[^/]+$/.test( path ) ) {
			return res( 'резервная копия', 'blocker' );
		}
		if ( vendor ) {
			return null;
		}
		if ( /^wp-content\/(plugins|themes)\/[^/]+$/.test( path ) ) {
			return res( 'архив с кодом', 'major' );
		}
		return /\/woocommerce_uploads\//.test( path ) ? res( 'платный файл магазина', 'major' ) : res( 'архив — проверить, что это', 'minor' );
	}
	if ( /\.log([.-][\w.-]+)?$/i.test( name ) || /^(php_)?error_?log/i.test( name ) && ! /\.(php|js|css)$/i.test( name ) || /\/updraft\/log\.[^/]+\.txt$/i.test( path ) ) {
		return res( 'лог', 'major' );
	}
	return null;
}

// Шире, чем classify: предварительный отбор для find, чтобы не тянуть весь список файлов сайта.
const FIND_NAMES = [
	'*.sql', '*.sql.*', '*.zip', '*.gz', '*.tgz', '*.tar', '*.bz2', '*.7z', '*.rar', '*.xz', '*.zst', '*.wpress', '*.daf', '*.jpa', '*.jps',
	'*.log', '*.log.*', '*.log-*', '*error_log*', '*errorlog*', 'log.*.txt', 'wp-config*', '.wp-config*', '.env*', 'sftp*.json', 'ssh*.json', '.ftpconfig',
	'.htpasswd*', 'id_rsa', 'id_ed25519', 'id_ecdsa', '*.ppk', 'adminer*.php', 'searchreplacedb*.php', '*installer*.php', '*phpinfo*.php', 'php_info.php', 'info.php',
	'HEAD', 'wc.db',
];
const END_MARK = 'CLAUDE-FIND-END';

export const findCommand = () => `find . -type d -name node_modules -prune -print -o -type f \\( ${ FIND_NAMES.map( ( n ) => `-iname '${ n }'` ).join( ' -o ' ) } \\) -print 2>/dev/null; echo ${ END_MARK }`;

// Вывод find: без метки конца список оборван — complete: false.
export function parseFind( text ) {
	const lines = text.split( '\n' ).map( ( l ) => l.replace( /\r$/, '' ) );
	const paths = lines.filter( ( l ) => l.startsWith( './' ) ).map( ( l ) => l.slice( 2 ) );
	const isModules = ( p ) => /(^|\/)node_modules$/.test( p );
	return { files: paths.filter( ( p ) => ! isModules( p ) ), skipped: paths.filter( isModules ), complete: lines.includes( END_MARK ) };
}

/*
 * Обход без find. Ядро, node_modules и глубину плагинов и тем пропускаем: там тысячи папок, копии туда не кладут.
 * Предел папок или ошибка чтения — complete: false.
 */
export async function walkSite( api, cfg, maxDirs = 4000 ) {
	const files = [];
	const skipped = [];
	const parallel = parallelOf( cfg );
	let complete = true;
	let seen = 0;
	let dirs = [ '' ];
	while ( dirs.length ) {
		const next = [];
		for ( let i = 0; i < dirs.length; i += parallel ) {
			await Promise.all( dirs.slice( i, i + parallel ).map( async ( d ) => {
				if ( ++seen > maxDirs ) {
					complete = false;
					return;
				}
				let list = null;
				try {
					list = await api.list( remoteOf( cfg, d ) );
				} catch {
					// Нет прав на папку — она не проверена.
				}
				if ( ! list ) {
					complete = false;
					return;
				}
				for ( const item of list ) {
					if ( item.name === '.' || item.name === '..' ) {
						continue;
					}
					const rel = d ? `${ d }/${ item.name }` : item.name;
					if ( entryType( item ) !== 'dir' ) {
						files.push( rel );
					} else if ( item.name === '.git' || item.name === '.svn' ) {
						// Внутрь не идём: достаточно одного файла.
						files.push( item.name === '.git' ? `${ rel }/HEAD` : `${ rel }/wc.db` );
					} else if ( item.name === 'node_modules' ) {
						skipped.push( rel );
					} else if ( ! /^(wp-admin|wp-includes)$/.test( rel ) && ! /^wp-content\/(plugins|themes)\/[^/]+\/[^/]+\//.test( rel ) ) {
						next.push( rel );
					}
				}
			} ) );
		}
		dirs = next;
	}
	return { files, skipped, complete };
}

const encodePath = ( path ) => path.split( '/' ).map( encodeURIComponent ).join( '/' );
const bareHost = ( url ) => url.hostname.replace( /^www\./, '' );

/*
 * Запрос как у постороннего: без httpAuth и cookies. Переадресацию проходим, только если путь тот же (http → https, www):
 * уход на главную или страницу входа — файл закрыт.
 */
async function probe( url, readChars = 0 ) {
	let current = url;
	for ( let hop = 0; hop < 4; hop++ ) {
		const ctrl = new AbortController();
		const timer = setTimeout( () => ctrl.abort(), 20000 );
		try {
			const headers = readChars ? {} : { Range: 'bytes=0-0' };
			const res = await fetch( current, { signal: ctrl.signal, redirect: 'manual', headers } );
			const location = res.headers.get( 'location' );
			if ( res.status >= 300 && res.status < 400 && location ) {
				const from = new URL( current );
				const to = new URL( location, current );
				if ( to.pathname !== from.pathname || bareHost( to ) !== bareHost( from ) ) {
					return { status: res.status, type: '', size: null, body: '', url: current };
				}
				current = to.href;
				continue;
			}
			let body = '';
			if ( readChars && res.ok && res.body ) {
				const decoder = new TextDecoder();
				for await ( const chunk of res.body ) {
					body += decoder.decode( chunk, { stream: true } );
					if ( body.length >= readChars ) {
						break;
					}
				}
			}
			const total = ( res.headers.get( 'content-range' ) || '' ).match( /\/(\d+)$/ );
			const length = res.status === 200 ? res.headers.get( 'content-length' ) : null;
			return { status: res.status, type: ( res.headers.get( 'content-type' ) || '' ).split( ';' )[ 0 ], size: total ? Number( total[ 1 ] ) : length === null ? null : Number( length ), body, url: current };
		} catch {
			return { status: null, type: '', size: null, body: '', url: current };
		} finally {
			clearTimeout( timer );
			ctrl.abort();
		}
	}
	return { status: null, type: '', size: null, body: '', url: current };
}

// 416 — пустой файл при запросе диапазона: отдаётся, но утекать нечему.
const CLOSED = new Set( [ 301, 302, 303, 307, 308, 400, 401, 403, 404, 405, 406, 410, 416, 451 ] );
const LISTING = /<title>\s*(Index of|Directory listing)|<h1>\s*Index of|\[To Parent Directory\]/i;

const sleep = ( ms ) => new Promise( ( done ) => setTimeout( done, ms ) );

// Подряд 403, после которых проверяем, не блокировка ли это.
const FORBIDDEN_RUN = 10;
// Просьб «слишком много запросов» (429, 503) до остановки.
const MAX_BUSY = 3;

/*
 * files — пути с сервера (null — доступа нет, только типовые адреса); complete — список полный.
 * Итог: open — отдаётся, closed — лежит в каталоге сайта, но закрыто, unknown — ответа нет или он неясен, partial — почему проверка неполная.
 * pause — мс между запросами. Защита сайта начала блокировать — проверка останавливается: 403 от неё неотличим от «закрыто».
 */
export async function checkExposed( { baseUrl, files, skipped = [], complete, pause = 300 } ) {
	const result = { skipped, stopped: false, base: '', open: [], closed: [], unknown: [], partial: [], protected: false, requests: 0 };
	if ( ! files ) {
		result.partial.push( 'нет списка файлов с сервера — проверены только типовые адреса, копии со случайными именами так не найти' );
	} else if ( ! complete ) {
		result.partial.push( 'список файлов с сервера неполный (нет прав, предел папок или обрыв)' );
	}

	// Адрес соответствует корню сайта? Иначе все ответы — 404 и ложное «закрыто».
	const CONTROL = 'wp-includes/images/blank.gif';
	const base = baseUrl.replace( /\/+$/, '' );
	const ask = async ( url, readChars = 0 ) => {
		result.requests && await sleep( pause );
		result.requests++;
		return probe( url, readChars );
	};
	const control = await ask( `${ base }/${ CONTROL }` );
	result.base = control.url.endsWith( `/${ CONTROL }` ) ? control.url.slice( 0, -CONTROL.length - 1 ) : base;
	result.protected = control.status === 401;
	const alive = ( r ) => [ 200, 206, 401 ].includes( r.status );
	if ( ! alive( control ) ) {
		result.partial.push( `контрольный файл ядра не открылся (${ control.status ?? 'нет ответа' }): адрес не совпадает с корнем сайта (WordPress в подпапке — --url=) или запросы режет защита; ответы «закрыто» ненадёжны` );
	}

	let forbidden = 0;
	let doubtful = [];
	let busy = 0;
	const stop = ( why ) => {
		result.stopped = true;
		result.partial.push( `проверка остановлена: ${ why }. Повторить позже или с паузой больше (--pause=2000)` );
		// Ответы 403 перед остановкой — от защиты, а не от правила для файла.
		result.closed = result.closed.filter( ( i ) => ! doubtful.includes( i ) );
		result.unknown.push( ...doubtful );
	};
	// Параметр в адресе — чтобы ответил сервер, а не кеш CDN.
	const stillAlive = async () => alive( await ask( `${ result.base }/${ CONTROL }?c=${ Date.now().toString( 36 ) }` ) );
	// После каждого ответа: не блокирует ли нас защита сайта.
	const watch = async ( r, row = null ) => {
		if ( r.status === 403 ) {
			forbidden++;
			row && doubtful.push( row );
			if ( forbidden < FORBIDDEN_RUN ) {
				return;
			}
		} else if ( r.status === 429 || r.status === 503 ) {
			if ( ++busy >= MAX_BUSY ) {
				stop( `сайт просит реже (HTTP ${ r.status })` );
				return;
			}
			await sleep( pause * 10 );
		} else if ( r.status !== null ) {
			forbidden = 0;
			doubtful = [];
			return;
		}
		if ( await stillAlive() ) {
			forbidden = 0;
			doubtful = [];
		} else {
			stop( 'контрольный файл ядра перестал открываться — похоже, защита сайта блокирует запросы' );
		}
	};
	if ( control.status === null ) {
		stop( 'сайт не отвечает' );
	}

	// Контроль «не найдено» на каждое расширение: сайт может отвечать 200 на любой адрес.
	const missing = new Map();
	const missingFor = ( path ) => {
		const name = path.split( '/' ).pop();
		const ext = name.includes( '.' ) ? name.slice( name.lastIndexOf( '.' ) ) : '';
		if ( ! missing.has( ext ) ) {
			missing.set( ext, ask( `${ result.base }/claude-check-${ Date.now().toString( 36 ) }${ ext }` ) );
		}
		return missing.get( ext );
	};

	const found = new Map();
	for ( const path of files || [] ) {
		const c = classify( path );
		c && found.set( path, { path, ...c, onServer: true } );
	}
	for ( const path of GUESSES ) {
		if ( ! found.has( path ) ) {
			const c = classify( path );
			c && found.set( path, { path, ...c, onServer: false } );
		}
	}

	// Однотипные файлы одной папки закрыты одним правилом: берём часть группы, об остальных говорим.
	const groups = new Map();
	for ( const item of found.values() ) {
		const dir = item.path.slice( 0, item.path.lastIndexOf( '/' ) + 1 );
		const key = item.onServer ? `${ dir }|${ item.kind }|${ item.path.split( '.' ).pop().toLowerCase() }` : item.path;
		groups.set( key, [ ...( groups.get( key ) || [] ), item ] );
	}
	const queue = [];
	for ( const list of groups.values() ) {
		const limit = list[ 0 ].severity === 'blocker' ? 50 : 10;
		queue.push( ...list.slice( 0, limit ) );
		if ( list.length > limit ) {
			result.partial.push( `${ list[ 0 ].path.slice( 0, list[ 0 ].path.lastIndexOf( '/' ) + 1 ) || '/' }: «${ list[ 0 ].kind }» — проверены ${ limit } из ${ list.length }` );
		}
	}

	for ( const item of queue ) {
		if ( result.stopped ) {
			break;
		}
		const r = await ask( `${ result.base }/${ encodePath( item.path ) }` );
		const row = { ...item, status: r.status, type: r.type, size: r.size, url: `${ result.base }/${ encodePath( item.path ) }` };
		if ( r.status === 200 || r.status === 206 ) {
			const none = await missingFor( item.path );
			if ( none.status !== 200 && none.status !== 206 ) {
				result.open.push( row );
			} else if ( /\.php$/i.test( item.path ) && item.onServer ) {
				// «Не найдено» и скрипт неотличимы по заголовкам — смотрит человек.
				result.unknown.push( row );
			} else if ( r.type !== none.type ) {
				result.open.push( row );
			} else if ( item.onServer ) {
				( r.type === 'text/html' ? result.closed : result.unknown ).push( row );
			}
		} else if ( ! CLOSED.has( r.status ) ) {
			result.unknown.push( row );
		} else if ( item.onServer ) {
			result.closed.push( row );
		}
		await watch( r, item.onServer ? row : null );
	}

	// Листинг: папки копий и папки, где лежат найденные файлы.
	const dirs = new Set( [ 'wp-content/uploads', ...BACKUP_DIRS ] );
	for ( const item of found.values() ) {
		if ( item.onServer && item.path.includes( '/' ) && ! VENDOR.test( item.path ) && ! /\.git\/|\.svn\//.test( item.path ) && dirs.size < 100 ) {
			dirs.add( item.path.slice( 0, item.path.lastIndexOf( '/' ) ) );
		}
	}
	for ( const dir of dirs ) {
		if ( result.stopped ) {
			break;
		}
		const r = await ask( `${ result.base }/${ encodePath( dir ) }/`, 8192 );
		const row = { path: `${ dir }/`, kind: 'листинг папки', severity: /^wp-content\/uploads(\/\d{4}(\/\d{2})?)?$/.test( dir ) ? 'minor' : 'major', onServer: true, status: r.status, type: r.type, size: null, url: `${ result.base }/${ encodePath( dir ) }/` };
		if ( r.status === 200 && LISTING.test( r.body ) ) {
			result.open.push( row );
		} else if ( r.status !== 200 && ! CLOSED.has( r.status ) ) {
			result.unknown.push( row );
		}
		await watch( r );
	}
	// Проверка кончилась на ответах 403 — убедиться, что это не блокировка.
	if ( ! result.stopped && forbidden && alive( control ) && ! await stillAlive() ) {
		stop( 'контрольный файл ядра перестал открываться — похоже, защита сайта блокирует запросы' );
	}

	const order = ( a, b ) => SEVERITY[ a.severity ] - SEVERITY[ b.severity ] || a.path.localeCompare( b.path );
	result.open.sort( order );
	result.closed.sort( order );
	result.unknown.sort( order );
	return result;
}

const sizeText = ( n ) => ( n === null ? '' : n > 1048576 ? ` · ${ ( n / 1048576 ).toFixed( 1 ) } МБ` : ` · ${ Math.ceil( n / 1024 ) } КБ` );

// Строки отчёта для консоли.
export function exposedReport( r ) {
	const lines = [];
	const cut = ( list, n, fmt ) => {
		list.slice( 0, n ).forEach( ( i ) => lines.push( fmt( i ) ) );
		list.length > n && lines.push( `  … ещё ${ list.length - n } — в JSON` );
	};
	const verdict = r.open.length ? '🔴 есть открытые файлы' : r.partial.length || r.unknown.length ? '🟡 открытых не найдено, проверка НЕПОЛНАЯ' : '🟢 открытых файлов нет';
	lines.push( `## Итог: ${ verdict }` );
	r.protected && lines.push( 'Сайт закрыт паролем (401): проверено, что видно без пароля. Прод проверяется отдельно.' );
	cut( r.open, 60, ( i ) => `  🔴 ${ i.severity } · ${ i.kind } · ${ i.path } · HTTP ${ i.status }${ sizeText( i.size ) }` );
	r.partial.forEach( ( p ) => lines.push( `  🟡 НЕ проверено полностью: ${ p }` ) );
	cut( r.unknown, 20, ( i ) => `  🟡 неясно · ${ i.kind } · ${ i.path } · HTTP ${ i.status ?? 'нет ответа' }` );
	const copies = r.closed.filter( ( i ) => i.severity === 'blocker' );
	if ( copies.length ) {
		lines.push( `Закрыты, но лежат в каталоге сайта (${ copies.length }) — держит только правило веб-сервера:` );
		cut( copies, 20, ( i ) => `  · ${ i.kind } · ${ i.path } · HTTP ${ i.status }` );
	}
	r.skipped.length && lines.push( `  · node_modules не проверялись (${ r.skipped.length }): ${ r.skipped.slice( 0, 5 ).join( ', ' ) }${ r.skipped.length > 5 ? ' …' : '' }` );
	lines.push( `Запросов: ${ r.requests }. Содержимое файлов не скачивалось.` );
	return lines;
}
