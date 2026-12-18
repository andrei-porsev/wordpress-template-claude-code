/**
 * HTML-валидатор W3C (Nu Html Checker) — только ошибки, без предупреждений (решение 062; skill qa → h-base.md).
 * Способ выбирает человек, один раз на машину (~/.wp-template/html-check.json):
 *   online — сервис validator.w3.org/nu: ставить ничего не нужно, HTML страницы уходит в W3C;
 *   local  — vnu.jar на этой машине: нужны Java 11+ (ставит человек или агент после «да») и `setup` (тоже после «да»).
 * Запуск из корня:
 *   node .claude/skills/project-ops/scripts/html-check.mjs mode [online|local]     без аргумента — выбранный способ и готовность
 *   node .claude/skills/project-ops/scripts/html-check.mjs setup                   скачать vnu.jar в ~/.wp-template/vnu/ (npm, без скриптов установки)
 *   node .claude/skills/project-ops/scripts/html-check.mjs <url…>                  исходный HTML страниц с сервера (как его видит W3C, без JS)
 *   node .claude/skills/project-ops/scripts/html-check.mjs markup [файлы…]         .html вёрстки макета; без файлов — весь markup/
 * Адреса — только домены проекта из ACCESS.md и .vscode/local.json. Пароль stage — httpAuth из sftp-stage.json / sftp.json, в вывод не попадает.
 * Свой это код или чужой, скрипт не решает: чужое — «Принятые отступления» в project-base/qa/QA.md.
 * Код выхода: 0 — ошибок нет, 1 — есть, 2 — не проверено (способ не выбран или не готов, нет ответа).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { homeDir, readHome, writeHome } from './home.mjs';

const VNU_VERSION = '26.12.17';
const ONLINE = 'https://validator.w3.org/nu/?out=json';
const ACCESS_FIELDS = [ 'Публичный URL', 'Stage / dev URL', 'Локальный URL', 'Админка URL' ];
const JAVA_HINT = 'Java 11+ — поставить самому (например, Temurin JRE с adoptium.net) или разрешить агенту: winget install EclipseAdoptium.Temurin.21.JRE; затем перезапустить приложение.';
const root = process.cwd();
const vnuDir = () => join( homeDir(), 'vnu' );
const jarPath = () => join( vnuDir(), 'node_modules', 'vnu-jar', 'build', 'dist', 'vnu.jar' );

const stop = ( msg, code = 2 ) => {
	console.error( msg );
	process.exit( code );
};
const readJson = ( path ) => {
	try {
		const raw = JSON.parse( readFileSync( path, 'utf8' ) );
		return Array.isArray( raw ) ? raw[ 0 ] || {} : raw;
	} catch {
		return {};
	}
};
const bareHost = ( url ) => new URL( url ).hostname.toLowerCase().replace( /^www\./, '' );

// Java: JAVA_HOME, затем PATH. Сама не ставится.
function javaBin() {
	const exe = process.platform === 'win32' ? 'java.exe' : 'java';
	const home = process.env.JAVA_HOME && join( process.env.JAVA_HOME, 'bin', exe );
	const bin = home && existsSync( home ) ? home : 'java';
	const r = spawnSync( bin, [ '-version' ], { encoding: 'utf8' } );
	const m = `${ r.stderr || '' }${ r.stdout || '' }`.match( /version "(\d+)(?:\.(\d+))?/ );
	const major = m ? ( m[ 1 ] === '1' ? Number( m[ 2 ] ) : Number( m[ 1 ] ) ) : 0;
	return { bin, major, ok: ! r.error && r.status === 0 && major >= 11 };
}

function localReady() {
	const java = javaBin();
	const jar = existsSync( jarPath() );
	const todo = [];
	if ( ! java.ok ) {
		todo.push( java.major ? `Java ${ java.major } — нужна 11+. ${ JAVA_HINT }` : `Нет Java. ${ JAVA_HINT }` );
	}
	if ( ! jar ) {
		todo.push( `Нет vnu.jar (~32 МБ). После «да» человека: node .claude/skills/project-ops/scripts/html-check.mjs setup` );
	}
	return { java, jar, todo };
}

const ASK = 'Способ проверки не выбран. Спросить человека:\n'
	+ '  online — сервис W3C (validator.w3.org/nu): ставить ничего не нужно, HTML страниц уходит в W3C (и со stage под паролем);\n'
	+ '  local  — на этой машине: данные не уходят, нужны Java 11+ и vnu.jar (~32 МБ) — ставятся только с его разрешения.\n'
	+ 'Ответ записать: node .claude/skills/project-ops/scripts/html-check.mjs mode online|local';

function cmdMode( value ) {
	if ( value ) {
		if ( ! [ 'online', 'local' ].includes( value ) ) {
			stop( 'Способ: online или local.' );
		}
		writeHome( 'html-check.json', { mode: value, date: new Date().toISOString() } );
	}
	const mode = readHome( 'html-check.json' )?.mode;
	if ( ! mode ) {
		stop( ASK );
	}
	if ( mode === 'online' ) {
		console.log( 'Способ: online — validator.w3.org/nu, HTML страниц уходит в W3C.' );
		return;
	}
	const ready = localReady();
	console.log( `Способ: local. Java: ${ ready.java.ok ? `${ ready.java.major } (${ ready.java.bin })` : 'нет' }. vnu.jar: ${ ready.jar ? jarPath() : 'нет' }.` );
	if ( ready.todo.length ) {
		stop( `Не готово (ставится только после «да» человека):\n  — ${ ready.todo.join( '\n  — ' ) }` );
	}
}

function cmdSetup() {
	if ( existsSync( jarPath() ) ) {
		console.log( `vnu.jar уже есть: ${ jarPath() }` );
		return;
	}
	mkdirSync( vnuDir(), { recursive: true } );
	const pkg = join( vnuDir(), 'package.json' );
	if ( ! existsSync( pkg ) ) {
		writeFileSync( pkg, JSON.stringify( { private: true, description: 'vnu.jar для html-check.mjs' }, null, '\t' ) + '\n' );
	}
	// --ignore-scripts: установщик пакета иначе сам скачивает Java.
	const r = spawnSync( 'npm', [ 'install', `vnu-jar@${ VNU_VERSION }`, '--save-exact', '--ignore-scripts', '--no-fund', '--no-audit' ], { cwd: vnuDir(), stdio: 'inherit', shell: true } );
	if ( r.status !== 0 || ! existsSync( jarPath() ) ) {
		stop( 'vnu.jar не скачан (сеть, антивирус). Повторить позже или выбрать online.' );
	}
	console.log( `vnu.jar: ${ jarPath() }` );
	if ( ! javaBin().ok ) {
		console.log( `Ещё нужна Java. ${ JAVA_HINT }` );
	}
}

// Адреса проекта из ACCESS.md по полю и .vscode/local.json.
function accessUrls() {
	const path = join( root, 'ACCESS.md' );
	const found = {};
	if ( existsSync( path ) ) {
		for ( const line of readFileSync( path, 'utf8' ).split( '\n' ) ) {
			const field = ACCESS_FIELDS.find( ( f ) => line.trim().startsWith( `- ${ f }:` ) );
			const m = field && line.match( /https?:\/\/[^\s`()]+/ );
			if ( m ) {
				found[ field ] = m[ 0 ];
			}
		}
	}
	const local = readJson( join( root, '.vscode', 'local.json' ) );
	if ( local.url ) {
		found.local = local.url;
	}
	return found;
}

// Пароль каталога для хоста: stage — из sftp-stage.json, остальное — из sftp.json.
function authFor( host, urls ) {
	const stage = urls[ 'Stage / dev URL' ];
	const file = stage && bareHost( stage ) === host ? 'sftp-stage.json' : 'sftp.json';
	const a = readJson( join( root, '.vscode', file ) ).httpAuth;
	return a?.user ? { Authorization: 'Basic ' + Buffer.from( `${ a.user }:${ a.password || '' }` ).toString( 'base64' ) } : {};
}

function walkHtml( dir, acc = [] ) {
	for ( const e of readdirSync( dir, { withFileTypes: true } ) ) {
		const p = join( dir, e.name );
		if ( e.isDirectory() && e.name !== 'node_modules' && ! e.name.startsWith( '.' ) ) {
			walkHtml( p, acc );
		} else if ( e.isFile() && e.name.endsWith( '.html' ) ) {
			acc.push( p );
		}
	}
	return acc;
}

// Страницы: [ { label, html } ].
async function collect( args ) {
	if ( args[ 0 ] === 'markup' ) {
		const base = join( root, 'markup' );
		if ( ! existsSync( base ) ) {
			stop( 'Нет папки markup/ в корне проекта (запуск — из корня).' );
		}
		const files = args.length > 1 ? args.slice( 1 ).map( ( f ) => resolve( root, f ) ) : walkHtml( base );
		const outside = files.find( ( f ) => relative( base, f ).startsWith( '..' ) || ! f.endsWith( '.html' ) );
		if ( outside ) {
			stop( `Не .html из markup/: ${ relative( root, outside ) }` );
		}
		const missing = files.find( ( f ) => ! existsSync( f ) );
		if ( missing ) {
			stop( `Нет файла: ${ relative( root, missing ) }` );
		}
		if ( ! files.length ) {
			stop( 'В markup/ нет .html.' );
		}
		return files.map( ( f ) => ( { label: relative( root, f ).replace( /\\/g, '/' ), html: readFileSync( f, 'utf8' ) } ) );
	}

	const urls = accessUrls();
	const hosts = new Set( Object.values( urls ).map( bareHost ) );
	const pages = [];
	for ( const url of args ) {
		let host;
		try {
			host = bareHost( url );
		} catch {
			stop( `Не адрес: ${ url } (нужен полный, с https://; вёрстка — «markup»).` );
		}
		if ( ! hosts.has( host ) ) {
			stop( `${ host } — не домен проекта (${ [ ...hosts ].join( ', ' ) || 'URL в ACCESS.md не заполнены' }).` );
		}
		let res;
		try {
			res = await fetch( url, { headers: authFor( host, urls ), redirect: 'follow', signal: AbortSignal.timeout( 30000 ) } );
		} catch ( e ) {
			stop( `${ url } — нет ответа (${ String( e.message || e ).split( '\n' )[ 0 ] }).` );
		}
		if ( ! res.ok ) {
			stop( `${ url } — ответ ${ res.status }${ res.status === 401 ? ' (пароль stage: httpAuth в .vscode/sftp-stage.json)' : '' }.` );
		}
		pages.push( { label: url, html: await res.text() } );
	}
	return pages;
}

const isError = ( m ) => m.type === 'error' || m.type === 'non-document-error';

// Локально: один запуск vnu.jar на все страницы, файлы во временной папке состояния.
function runLocal( pages, ready ) {
	const tmp = join( root, '.claude', '.state', 'html-check' );
	mkdirSync( tmp, { recursive: true } );
	const files = pages.map( ( p, i ) => {
		const f = join( tmp, `page-${ i + 1 }.html` );
		writeFileSync( f, p.html );
		return f;
	} );
	const r = spawnSync( ready.java.bin, [ '-jar', jarPath(), '--errors-only', '--format', 'json', '--stdout', ...files ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300000 } );
	let messages;
	try {
		messages = JSON.parse( r.stdout ).messages || [];
	} catch {
		stop( `vnu.jar не отработал: ${ `${ r.stderr || r.stdout || r.error?.message || '' }`.trim().split( '\n' ).slice( 0, 5 ).join( '\n' ) }` );
	}
	// vnu отдаёт адрес файла (file:/…) — сопоставляем по имени.
	return pages.map( ( p, i ) => messages.filter( ( m ) => isError( m ) && decodeURIComponent( String( m.url ) ).replace( /\\/g, '/' ).endsWith( `/page-${ i + 1 }.html` ) ) );
}

// Онлайн: по запросу на страницу, с паузой — сервис W3C просит не частить.
async function runOnline( pages ) {
	const out = [];
	for ( const [ i, p ] of pages.entries() ) {
		if ( i ) {
			await new Promise( ( r ) => setTimeout( r, 1500 ) );
		}
		let res;
		try {
			res = await fetch( ONLINE, { method: 'POST', body: p.html, headers: { 'Content-Type': 'text/html; charset=utf-8', 'User-Agent': 'wp-template-html-check' }, signal: AbortSignal.timeout( 60000 ) } );
		} catch ( e ) {
			stop( `validator.w3.org — нет ответа (${ String( e.message || e ).split( '\n' )[ 0 ] }).` );
		}
		if ( ! res.ok ) {
			stop( `validator.w3.org — ответ ${ res.status }${ res.status === 429 || res.status === 503 ? ' (лимит сервиса — повторить позже или способ local)' : '' }.` );
		}
		out.push( ( ( await res.json() ).messages || [] ).filter( isError ) );
	}
	return out;
}

const args = process.argv.slice( 2 ).filter( ( a ) => a !== '--' );
if ( ! args.length ) {
	stop( 'Что делать: mode [online|local] | setup | <url…> | markup [файлы…]' );
}
if ( args[ 0 ] === 'mode' ) {
	cmdMode( args[ 1 ] );
	process.exit( 0 );
}
if ( args[ 0 ] === 'setup' ) {
	cmdSetup();
	process.exit( 0 );
}

const mode = readHome( 'html-check.json' )?.mode;
if ( ! mode ) {
	stop( ASK );
}
const ready = mode === 'local' ? localReady() : null;
if ( ready?.todo.length ) {
	stop( `Способ local не готов (ставится только после «да» человека; или выбрать online):\n  — ${ ready.todo.join( '\n  — ' ) }` );
}
const pages = await collect( args );
const results = mode === 'local' ? runLocal( pages, ready ) : await runOnline( pages );

let total = 0;
for ( const [ i, page ] of pages.entries() ) {
	const errors = results[ i ];
	total += errors.length;
	console.log( `${ errors.length ? '✗' : '✓' } ${ page.label }${ errors.length ? ` — ошибок: ${ errors.length }` : '' }` );
	for ( const m of errors ) {
		console.log( `   ${ m.lastLine ?? '?' }:${ m.firstColumn ?? m.lastColumn ?? '?' }  ${ m.message }` );
		if ( m.extract ) {
			console.log( `      ${ m.extract.replace( /\s+/g, ' ' ).trim().slice( 0, 160 ) }` );
		}
	}
}
const bad = results.filter( ( l ) => l.length ).length;
console.log( `\nИтог (${ mode }): ${ total ? `ошибок ${ total }, страниц с ошибками ${ bad } из ${ pages.length }` : `ошибок нет, страниц ${ pages.length }` }. Ошибка из чужого кода (ядро, плагины, вставки) — отступление в project-base/qa/QA.md, не правка.` );
process.exit( total ? 1 : 0 );
