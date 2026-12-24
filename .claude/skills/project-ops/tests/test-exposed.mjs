/**
 * Проверка recon.mjs --exposed на поддельном сайте (протокол local + HTTP-сервер на 127.0.0.1), без интернета.
 * node .claude/skills/project-ops/tests/test-exposed.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, findCommand, parseFind, walkSite } from '../scripts/exposed.mjs';

const SCRIPT = join( dirname( fileURLToPath( import.meta.url ) ), '..', 'scripts', 'recon.mjs' );
const base = join( tmpdir(), 'wp-template-test-exposed' );
const proj = join( base, 'project' );
const remote = join( base, 'remote' );
rmSync( base, { recursive: true, force: true } );

const put = ( root, rel, text = 'x' ) => {
	mkdirSync( dirname( join( root, rel ) ), { recursive: true } );
	writeFileSync( join( root, rel ), text );
};
let fails = 0;
const check = ( name, ok ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }` );
	fails += ok ? 0 : 1;
};

// Классификация.
const sev = ( path ) => classify( path )?.severity || null;
const cases = {
	'wp-content/updraft/backup_2026-11-01-0300_Site_a1b2c3-db.gz': 'blocker',
	'wp-content/ai1wm-backups/site-20261101.wpress': 'blocker',
	'wp-content/uploads/2026/11/dump.sql.gz': 'blocker',
	'site.zip': 'blocker',
	'wp-config.php~': 'blocker',
	'.wp-config.php.swp': 'blocker',
	'wp-config.php': null,
	'wp-config-sample.php': null,
	'.env': 'blocker',
	'.env.example': null,
	'.git/HEAD': 'blocker',
	'.vscode/sftp.json': 'blocker',
	'installer.php': 'blocker',
	'wp-content/plugins/woo/includes/class-installer.php': null,
	'wp-content/debug.log': 'major',
	'error_log': 'major',
	'wp-content/updraft/log.a1b2c3.txt': 'major',
	'wp-content/themes/acme.zip': 'major',
	'wp-content/themes/acme/plugins/slider.zip': null,
	'wp-content/plugins/acme/schema.sql': 'minor',
	'wp-content/uploads/2026/11/catalog.zip': 'minor',
	'wp-content/cache/page/index.html.gz': null,
	'sitemap.xml.gz': null,
	'wp-content/uploads/2026/11/photo.jpg': null,
};
for ( const [ path, want ] of Object.entries( cases ) ) {
	check( `класс ${ path } → ${ want }`, sev( path ) === want );
}
const cut = parseFind( './a.sql\n./b.zip' );
const full = parseFind( './a.sql\r\nCLAUDE-FIND-END' );
check( 'find: обрыв виден по метке', ! cut.complete && full.complete && full.files.join() === 'a.sql' );
check( 'find: метка в команде', findCommand().includes( 'CLAUDE-FIND-END' ) );

// «Сайт»: updraft закрыт, остальное отдаётся; mode меняет поведение сервера.
put( remote, 'wp-includes/images/blank.gif' );
put( remote, 'index.php', '<?php' );
put( remote, 'wp-content/updraft/backup_2026-11-01-0300_Site_a1b2c3-db.gz' );
put( remote, 'wp-content/backups-dup-lite/20261101_site_[f00]_archive.zip', 'y'.repeat( 5000 ) );
put( remote, 'wp-content/debug.log', 'PHP Warning' );
put( remote, '.git/HEAD', 'ref' );
for ( let i = 0; i < 12; i++ ) {
	put( remote, `wp-content/uploads/wc-logs/fatal-${ i }.log` );
}
let mode = 'normal';
let sawAuth = false;
let active = 0;
let maxActive = 0;
let served = 0;
const bigReads = [];
const server = createServer( ( req, res ) => {
	const path = decodeURIComponent( new URL( req.url, 'http://x' ).pathname );
	sawAuth ||= Boolean( req.headers.authorization || req.headers.cookie );
	const send = ( code, type, body = '', more = {} ) => res.writeHead( code, { 'content-type': type, ...more } ).end( body );
	served++;
	maxActive = Math.max( maxActive, ++active );
	res.on( 'close', () => active-- );
	// Защита сайта: после 5 запросов отвечает 403 на всё.
	if ( mode === 'ban' && served > 5 ) {
		return send( 403, 'text/html' );
	}
	if ( mode === 'busy' && served > 5 ) {
		return send( 429, 'text/html' );
	}
	if ( mode === 'auth' ) {
		return send( 401, 'text/html' );
	}
	if ( mode === 'blocked' ) {
		return send( 403, 'text/html' );
	}
	if ( path.startsWith( '/wp-content/updraft/' ) ) {
		return send( 403, 'text/html' );
	}
	const file = join( remote, path );
	if ( existsSync( file ) && statSync( file ).isFile() ) {
		if ( ! req.headers.range ) {
			bigReads.push( path );
		}
		return send( 206, 'application/octet-stream', 'x', { 'content-range': `bytes 0-0/${ statSync( file ).size }` } );
	}
	if ( path === '/wp-content/backups-dup-lite/' ) {
		return send( 200, 'text/html', '<html><head><title>Index of /wp-content/backups-dup-lite/</title>' );
	}
	if ( path === '/wp-config.php.bak' ) {
		return send( 302, 'text/html', '', { location: '/' } );
	}
	return mode === 'soft404' ? send( 200, 'text/html', 'Not found' ) : send( 404, 'text/html' );
} );
await new Promise( ( r ) => server.listen( 0, '127.0.0.1', r ) );

put( proj, '.vscode/sftp.json', JSON.stringify( { protocol: 'local', remotePath: remote.replace( /\\/g, '/' ), ignore: [], httpAuth: { user: 'u', password: 'p' } } ) );
put( proj, 'ACCESS.md', `- Публичный URL: http://127.0.0.1:${ server.address().port }\n` );

const run = ( report = 'exposed-local.json' ) => new Promise( ( done ) => {
	const p = spawn( process.execPath, [ SCRIPT, '--exposed', '--pause=5' ], { cwd: proj } );
	let text = '';
	p.stdout.on( 'data', ( d ) => ( text += d ) );
	p.stderr.on( 'data', ( d ) => ( text += d ) );
	p.on( 'close', ( code ) => {
		const file = join( proj, '.claude', '.state', 'reports', report );
		done( { code, text, json: existsSync( file ) ? JSON.parse( readFileSync( file, 'utf8' ) ) : null } );
	} );
} );
const has = ( list, part ) => list.some( ( i ) => i.path.includes( part ) );

const a = await run();
check( 'копия Duplicator (скобки в имени) открыта, размер виден', a.json.open.some( ( i ) => i.path.includes( '[f00]' ) && i.severity === 'blocker' && i.size === 5000 ) );
check( 'копия UpdraftPlus закрыта и названа', has( a.json.closed, 'updraft' ) && ! has( a.json.open, 'updraft' ) && /лежат в каталоге сайта/.test( a.text ) );
check( 'debug.log и .git открыты', has( a.json.open, 'debug.log' ) && has( a.json.open, '.git/HEAD' ) );
check( 'листинг папки копий найден', a.json.open.some( ( i ) => i.kind === 'листинг папки' && i.severity === 'major' ) );
check( 'редирект на главную — закрыто', ! has( a.json.open, 'wp-config.php.bak' ) );
check( 'большая группа: сказано, сколько проверено', /проверены 10 из 12/.test( a.text ) );
check( 'итог 🔴', /Итог: 🔴/.test( a.text ) && a.code === 0 );
check( 'пароль и cookies не отправлены', ! sawAuth );
check( 'файлы целиком не запрашивались', bigReads.length === 0 );

check( 'запросы идут по одному', maxActive === 1 );
check( 'обычный 403 на папку копий не останавливает проверку', ! a.json.stopped );

mode = 'ban';
served = 0;
const ban = await run();
check( 'блокировка посреди проверки: остановка и НЕПОЛНАЯ', ban.json.stopped && ban.json.partial.some( ( p ) => /остановлена/.test( p ) ) );
check( 'ответы блокировки не записаны в «закрыто»', ban.json.closed.length === 0 && ban.json.unknown.length > 0 );
check( `после блокировки запросов мало (${ served })`, served < 25 );

mode = 'busy';
served = 0;
const busy = await run();
check( `429 — остановка (${ served } запросов)`, busy.json.stopped && served < 15 );

mode = 'soft404';
const b = await run();
check( 'ответ 200 на любой адрес — нет ложных находок', b.json.open.length === a.json.open.length );

mode = 'auth';
const c = await run();
check( 'stage за паролем: 401 — закрыто, с пояснением', c.json.open.length === 0 && c.json.protected && /закрыт паролем/.test( c.text ) );

mode = 'blocked';
const d = await run();
check( 'контрольный файл закрыт — НЕПОЛНАЯ, не «чисто»', /НЕПОЛНАЯ/.test( d.text ) && ! /🟢/.test( d.text ) );

mode = 'normal';
put( proj, '.vscode/sftp.json', JSON.stringify( { protocol: 'sftp', host: '', ignore: [] } ) );
put( proj, '.vscode/ssh.json', '{}' );
const e = await run( 'exposed-prod.json' );
check( 'без доступа к серверу: типовые адреса и пометка', has( e.json.open, 'debug.log' ) && /только типовые адреса/.test( e.text ) );

// Обход без find: темп по протоколу, node_modules назван.
for ( const [ protocol, want ] of [ [ 'ftp', 1 ], [ 'sftp', 4 ] ] ) {
	let now = 0;
	let top = 0;
	const dirs = { '/site': [ 'a', 'b', 'c', 'd', 'e', 'f', 'node_modules' ] };
	const walked = await walkSite( {
		async list( path ) {
			top = Math.max( top, ++now );
			await new Promise( ( r ) => setTimeout( r, 5 ) );
			now--;
			return ( dirs[ path ] || [] ).map( ( name ) => ( { name, type: 'd' } ) );
		},
	}, { protocol, remotePath: '/site' } );
	check( `обход ${ protocol }: запросов сразу — ${ want }`, top === want && walked.complete && walked.skipped.join() === 'node_modules' );
}

server.close();
if ( fails ) {
	console.log( a.text, ban.text, busy.text, b.text, c.text, d.text, e.text );
}
console.log( fails ? `ПРОВАЛЕНО: ${ fails }` : 'Все проверки exposed прошли' );
process.exit( fails ? 1 : 0 );
