/**
 * Сайт только с FTP ("sftp.config": "sftp-ftp.json", host в sftp.json пустой) на поддельном FTP-сервере (127.0.0.1, папка remote):
 * разведка, открытые файлы, проверка сессии и заливка берут sftp-ftp.json; по соединению — один запрос за раз.
 * node .claude/skills/project-ops/tests/test-ftp.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = join( dirname( fileURLToPath( import.meta.url ) ), '..', 'scripts' );
const base = join( tmpdir(), 'wp-template-test-ftp' );
const proj = join( base, 'project' );
const remote = join( base, 'remote' );
rmSync( base, { recursive: true, force: true } );

let fails = 0;
const check = ( name, ok, detail = '' ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }${ ok ? '' : ' — ' + String( detail ).slice( 0, 700 ) }` );
	fails += ok ? 0 : 1;
};
const put = ( root, rel, text = 'x' ) => {
	mkdirSync( dirname( join( root, rel ) ), { recursive: true } );
	writeFileSync( join( root, rel ), text );
};

// «Сервер»: /httpdocs — папка remote.
let logins = 0;
let overlaps = 0;
const local = ( p ) => p.replace( /^\/httpdocs/, remote );
const ftp = createServer( ( sock ) => {
	let cwd = '/';
	let busy = false;
	let data = null;
	const say = ( line ) => sock.write( `${ line }\r\n` );
	const at = ( arg ) => posix.resolve( cwd, arg || '.' );
	const isDir = ( p ) => p === '/' || ( existsSync( local( p ) ) && statSync( local( p ) ).isDirectory() );
	const transfer = async ( fn ) => {
		busy = true;
		say( '150 ok' );
		await fn( await data );
		busy = false;
		say( '226 done' );
	};
	const commands = {
		USER: () => say( '331 password' ),
		PASS: () => {
			logins++;
			say( '230 ok' );
		},
		FEAT: () => say( '211 none' ),
		PWD: () => say( `257 "${ cwd }"` ),
		CWD: ( arg ) => {
			if ( ! isDir( at( arg ) ) ) {
				say( '550 no such directory' );
				return;
			}
			cwd = at( arg );
			say( '250 ok' );
		},
		MKD: ( arg ) => {
			mkdirSync( local( at( arg ) ), { recursive: true } );
			say( '257 ok' );
		},
		DELE: ( arg ) => {
			unlinkSync( local( at( arg ) ) );
			say( '250 ok' );
		},
		EPSV: () => {
			const pasv = createServer();
			data = new Promise( ( r ) => pasv.once( 'connection', ( c ) => {
				pasv.close();
				c.on( 'error', () => {} );
				r( c );
			} ) );
			pasv.listen( 0, '127.0.0.1', () => say( `229 ok (|||${ pasv.address().port }|)` ) );
		},
		LIST: ( arg ) => {
			const dir = at( arg.replace( /^-\S+\s*/, '' ) );
			if ( ! isDir( dir ) ) {
				say( '550 no such directory' );
				return;
			}
			const names = dir === '/' ? [ 'httpdocs' ] : readdirSync( local( dir ) );
			const lines = names.map( ( n ) => {
				const st = statSync( local( posix.join( dir, n ) ) );
				return `${ st.isDirectory() ? 'd' : '-' }rwxr-xr-x 1 u g ${ st.size } Jan 10 2026 ${ n }\r\n`;
			} );
			transfer( ( c ) => new Promise( ( r ) => c.end( lines.join( '' ), r ) ) );
		},
		RETR: ( arg ) => {
			if ( ! existsSync( local( at( arg ) ) ) || isDir( at( arg ) ) ) {
				say( '550 no such file' );
				return;
			}
			transfer( ( c ) => new Promise( ( r ) => c.end( readFileSync( local( at( arg ) ) ), r ) ) );
		},
		STOR: ( arg ) => {
			const file = local( at( arg ) );
			transfer( ( c ) => new Promise( ( r ) => {
				const chunks = [];
				c.on( 'data', ( d ) => chunks.push( d ) );
				c.on( 'end', () => {
					writeFileSync( file, Buffer.concat( chunks ) );
					c.end();
					r();
				} );
			} ) );
		},
		QUIT: () => sock.end( '221 bye\r\n' ),
	};
	sock.on( 'error', () => {} );
	sock.on( 'data', ( chunk ) => {
		for ( const line of chunk.toString().split( '\r\n' ).filter( Boolean ) ) {
			overlaps += busy ? 1 : 0;
			const [ , cmd, arg ] = line.match( /^(\S+)\s?(.*)$/ );
			const known = commands[ cmd.toUpperCase() ];
			known ? known( arg ) : say( /^(TYPE|STRU|OPTS|NOOP)$/i.test( cmd ) ? '200 ok' : '502 unknown' );
		}
	} );
	say( '220 ready' );
} );
await new Promise( ( r ) => ftp.listen( 0, '127.0.0.1', r ) );

// «Сайт»: отдаёт файлы папки, кроме PHP.
const site = createHttp( ( req, res ) => {
	const file = join( remote, decodeURIComponent( req.url.split( '?' )[ 0 ] ) );
	const open = existsSync( file ) && statSync( file ).isFile();
	res.writeHead( open ? 200 : 404 );
	res.end( open && ! file.endsWith( '.php' ) && req.method !== 'HEAD' ? readFileSync( file ) : '' );
} );
await new Promise( ( r ) => site.listen( 0, '127.0.0.1', r ) );

const T = 'wp-content/themes/acme/';
put( remote, 'wp-config.php', '<?php\n' );
put( remote, 'wp-includes/version.php', "<?php\n$wp_version = '7.0.3';\n" );
put( remote, 'wp-admin/index.php', '<?php\n' );
put( remote, T + 'style.css', '/*\nTheme Name: Acme\nVersion: 1.0\n*/\n' );
put( remote, T + 'functions.php', '<?php // сервер\n' );
put( remote, 'wp-content/plugins/acme-tools/acme-tools.php', '<?php\n/*\nPlugin Name: Acme Tools\nVersion: 1.0\n*/\n' );
put( remote, 'wp-content/uploads/2026/shell.php', '<?php\n' );
put( remote, 'backup.sql', 'CREATE TABLE wp_users;\n' );

put( proj, '.vscode/sftp.json', JSON.stringify( { host: '', protocol: 'sftp', username: '', password: '', remotePath: '/', ignore: [] } ) );
put( proj, '.vscode/ssh.json', '{}' );
put( proj, '.vscode/settings.json', '{\n\t// FTP\n\t"sftp.config": "sftp-ftp.json"\n}\n' );
put( proj, '.vscode/sftp-ftp.json', JSON.stringify( {
	host: '127.0.0.1', protocol: 'ftp', port: ftp.address().port, username: 'u', password: 'ftp-secret', remotePath: '/httpdocs',
	ignore: [ '/*', '!/wp-content', '/wp-content/*', '!/wp-content/themes', '/wp-content/themes/*', '!/wp-content/themes/acme' ],
} ) );
put( proj, 'ACCESS.md', `- Публичный URL: http://127.0.0.1:${ site.address().port }\n` );

let all = '';
const run = ( script, ...args ) => new Promise( ( done ) => {
	logins = 0;
	const p = spawn( process.execPath, [ join( scripts, script ), ...args ], { cwd: proj } );
	let text = '';
	p.stdout.on( 'data', ( d ) => ( text += d ) );
	p.stderr.on( 'data', ( d ) => ( text += d ) );
	p.on( 'close', ( code ) => {
		all += text;
		done( { code, text } );
	} );
} );

let r = await run( 'connect-check.mjs' );
check( 'connect-check: FTP, WordPress найден', r.code === 0 && /FTP: да/.test( r.text ) && /WordPress найден/.test( r.text ), r.text );

r = await run( 'recon.mjs' );
check( `разведка идёт по FTP, вход один (${ logins })`, r.code === 0 && /# Разведка \(прод\): 127\.0\.0\.1 · ftp/.test( r.text ) && logins === 1, r.text );
check( 'разведка: тема и плагин найдены', /тема acme 1\.0/.test( r.text ) && /acme-tools 1\.0/.test( r.text ), r.text );
check( 'разведка: PHP в uploads найден', /shell\.php/.test( r.text ), r.text );

r = await run( 'recon.mjs', '--exposed', '--pause=0' );
check( 'открытые файлы: список получен по FTP, копия базы найдена', r.code === 0 && /список — ftp/.test( r.text ) && /backup\.sql/.test( r.text ), r.text );

r = await run( 'session-check.mjs' );
check( 'проверка сессии идёт по FTP', /## Сервер \(прод\): 127\.0\.0\.1 · ftp/.test( r.text ) && /Свой код:/.test( r.text ), r.text );

r = await run( 'sftp-sync.mjs', 'sync-down' );
check( 'sync-down: файлы темы скачаны', r.code === 0 && existsSync( join( proj, T, 'functions.php' ) ), r.text );
put( proj, T + 'inc/new.php', '<?php // новый\n' );
r = await run( 'sftp-sync.mjs', 'upload', T + 'inc/new.php' );
check( 'upload: файл в новой папке залит', r.code === 0 && existsSync( join( remote, T, 'inc/new.php' ) ), r.text );
r = await run( 'sftp-sync.mjs', 'remove', T + 'inc/new.php' );
check( 'remove: файл удалён', r.code === 0 && ! existsSync( join( remote, T, 'inc/new.php' ) ), r.text );

check( 'запросов поверх незавершённой передачи нет', overlaps === 0, overlaps );
check( 'пароль в вывод не попал', ! all.includes( 'ftp-secret' ) );

// Без "sftp.config" — прежний sftp.json.
put( proj, '.vscode/settings.json', '{}' );
r = await run( 'recon.mjs' );
check( 'без sftp.config разведка берёт sftp.json (host пустой — отказ)', r.code !== 0 && /host пустой/.test( r.text ) && logins === 0, r.text );

console.log( fails ? `ПРОВАЛЕНО: ${ fails }` : 'Все проверки FTP прошли' );
process.exit( fails ? 1 : 0 );
