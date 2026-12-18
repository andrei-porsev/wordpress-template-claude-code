/**
 * HTML-валидатор W3C (Nu Html Checker, vnu.jar из npm vnu-jar) — только ошибки, без предупреждений (решение 062; skill qa → h-base.md).
 * Запуск из корня:
 *   node .claude/skills/project-ops/scripts/html-check.mjs <url…>              исходный HTML страниц с сервера (как его видит W3C, без JS)
 *   node .claude/skills/project-ops/scripts/html-check.mjs markup [файлы…]     .html вёрстки макета; без файлов — весь markup/
 * Адреса — только домены проекта из ACCESS.md и .vscode/local.json. Пароль stage — httpAuth из sftp-stage.json / sftp.json, в вывод не попадает.
 * Свой это код или чужой, скрипт не решает: чужое — «Принятые отступления» в project-base/qa/QA.md.
 * Java: JRE, которую vnu-jar скачивает при install-deps.mjs, или своя (JAVA_HOME, PATH). Код выхода: 0 — ошибок нет, 1 — есть, 2 — не запустился.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const skillDir = resolve( dirname( fileURLToPath( import.meta.url ) ), '..' );
const JAR = join( skillDir, 'node_modules', 'vnu-jar', 'build', 'dist', 'vnu.jar' );
const ACCESS_FIELDS = [ 'Публичный URL', 'Stage / dev URL', 'Локальный URL', 'Админка URL' ];
const root = process.cwd();

const fail = ( msg ) => {
	console.error( msg );
	process.exit( 2 );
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

// Адрес из ACCESS.md по полю; '' — нет.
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

// Java: JAVA_HOME, затем JRE, которую vnu-jar скачивает при установке (node_modules/.cache/vnu-jar/java), затем java из PATH.
function javaBin() {
	const exe = process.platform === 'win32' ? 'java.exe' : 'java';
	const home = process.env.JAVA_HOME && join( process.env.JAVA_HOME, 'bin', exe );
	if ( home && existsSync( home ) ) {
		return home;
	}
	const cache = join( skillDir, 'node_modules', '.cache', 'vnu-jar', 'java' );
	const dirs = existsSync( cache ) ? readdirSync( cache, { withFileTypes: true } ).filter( ( d ) => d.isDirectory() ) : [];
	const bundled = dirs.map( ( d ) => join( cache, d.name, 'bin', exe ) ).find( existsSync );
	return bundled || 'java';
}

// Страницы: [ { label, file } ] — label в отчёте, file — что отдаём vnu.
async function collect( args ) {
	if ( args[ 0 ] === 'markup' ) {
		const base = join( root, 'markup' );
		if ( ! existsSync( base ) ) {
			fail( 'Нет папки markup/ в корне проекта (запуск — из корня).' );
		}
		const files = args.length > 1 ? args.slice( 1 ).map( ( f ) => resolve( root, f ) ) : walkHtml( base );
		const outside = files.find( ( f ) => relative( base, f ).startsWith( '..' ) || ! f.endsWith( '.html' ) );
		if ( outside ) {
			fail( `Не .html из markup/: ${ relative( root, outside ) }` );
		}
		const missing = files.find( ( f ) => ! existsSync( f ) );
		if ( missing ) {
			fail( `Нет файла: ${ relative( root, missing ) }` );
		}
		if ( ! files.length ) {
			fail( 'В markup/ нет .html.' );
		}
		return files.map( ( f ) => ( { label: relative( root, f ).replace( /\\/g, '/' ), file: f } ) );
	}

	const urls = accessUrls();
	const hosts = new Set( Object.values( urls ).map( bareHost ) );
	const tmp = join( root, '.claude', '.state', 'html-check' );
	rmSync( tmp, { recursive: true, force: true } );
	mkdirSync( tmp, { recursive: true } );
	const pages = [];
	for ( const [ i, url ] of args.entries() ) {
		let host;
		try {
			host = bareHost( url );
		} catch {
			fail( `Не адрес: ${ url } (нужен полный, с https://; вёрстка — «markup»).` );
		}
		if ( ! hosts.has( host ) ) {
			fail( `${ host } — не домен проекта (${ [ ...hosts ].join( ', ' ) || 'URL в ACCESS.md не заполнены' }).` );
		}
		let res;
		try {
			res = await fetch( url, { headers: authFor( host, urls ), redirect: 'follow', signal: AbortSignal.timeout( 30000 ) } );
		} catch ( e ) {
			fail( `${ url } — нет ответа (${ String( e.message || e ).split( '\n' )[ 0 ] }).` );
		}
		if ( ! res.ok ) {
			fail( `${ url } — ответ ${ res.status }${ res.status === 401 ? ' (пароль stage: httpAuth в .vscode/sftp-stage.json)' : '' }.` );
		}
		const file = join( tmp, `page-${ i + 1 }.html` );
		writeFileSync( file, await res.text() );
		pages.push( { label: url, file } );
	}
	return pages;
}

const args = process.argv.slice( 2 ).filter( ( a ) => a !== '--' );
if ( ! args.length ) {
	fail( 'Что проверять: html-check.mjs <url…> | html-check.mjs markup [файлы…]' );
}
const pages = await collect( args );

if ( ! existsSync( JAR ) ) {
	fail( 'Нет vnu.jar. Один раз: node .claude/skills/project-ops/scripts/install-deps.mjs' );
}
const java = javaBin();
const ver = spawnSync( java, [ '-version' ], { encoding: 'utf8', shell: false } );
if ( ver.error || ver.status !== 0 ) {
	fail( 'Нет Java. vnu-jar скачивает её сам при установке: node .claude/skills/project-ops/scripts/install-deps.mjs; не скачал (сеть, антивирус) — человеку: winget install EclipseAdoptium.Temurin.21.JRE.' );
}

const r = spawnSync( java, [ '-jar', JAR, '--errors-only', '--format', 'json', '--stdout', ...pages.map( ( p ) => p.file ) ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300000 } );
let messages;
try {
	messages = JSON.parse( r.stdout ).messages || [];
} catch {
	fail( `vnu.jar не отработал: ${ `${ r.stderr || r.stdout || r.error?.message || '' }`.trim().split( '\n' ).slice( 0, 5 ).join( '\n' ) }` );
}

// vnu отдаёт адрес файла (file:/…); сопоставляем по имени пути.
const norm = ( s ) => decodeURIComponent( String( s ).replace( /^file:\/*/, '' ) ).replace( /\\/g, '/' ).toLowerCase();
const byPage = new Map( pages.map( ( p ) => [ p, [] ] ) );
const orphan = [];
for ( const m of messages ) {
	const page = pages.find( ( p ) => norm( m.url ).endsWith( norm( p.file ).replace( /^[a-z]:\//, '' ) ) );
	( page ? byPage.get( page ) : orphan ).push( m );
}

let total = 0;
for ( const [ page, list ] of byPage ) {
	const errors = list.filter( ( m ) => m.type === 'error' || m.type === 'non-document-error' );
	total += errors.length;
	console.log( `${ errors.length ? '✗' : '✓' } ${ page.label }${ errors.length ? ` — ошибок: ${ errors.length }` : '' }` );
	for ( const m of errors ) {
		console.log( `   ${ m.lastLine ?? '?' }:${ m.firstColumn ?? m.lastColumn ?? '?' }  ${ m.message }` );
		if ( m.extract ) {
			console.log( `      ${ m.extract.replace( /\s+/g, ' ' ).trim().slice( 0, 160 ) }` );
		}
	}
}
for ( const m of orphan ) {
	total += 1;
	console.log( `✗ ${ m.url || '?' }: ${ m.message }` );
}
const bad = [ ...byPage.values() ].filter( ( l ) => l.length ).length;
console.log( `\nИтог: ${ total ? `ошибок ${ total } на ${ bad } из ${ pages.length } стр.` : `ошибок нет (${ pages.length } стр.)` }. Ошибка из чужого кода (ядро, плагины, вставки) — отступление в project-base/qa/QA.md, не правка.` );
process.exit( total ? 1 : 0 );
