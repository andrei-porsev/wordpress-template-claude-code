/**
 * Хук post-edit на поддельном сервере (ssh2 Server на 127.0.0.1: SFTP — папка, команды — локальный sh): один вход на правку,
 * откат, обрыв связи после заливки, хостинг без команд, SSH с другим логином.
 * Хуки — из HOOKS_DIR (по умолчанию .claude/hooks шаблона).
 * node .claude/skills/project-ops/tests/test-post-edit-ssh.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, cpSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ssh2 from 'ssh2';

const here = dirname( fileURLToPath( import.meta.url ) );
const opsDir = join( here, '..' );
const hooksDir = process.env.HOOKS_DIR || join( here, '..', '..', '..', 'hooks' );
const base = join( tmpdir(), 'wp-template-test-post-edit-ssh' );
const proj = join( base, 'project' );
const remote = join( base, 'remote' );
rmSync( base, { recursive: true, force: true } );

// На Windows sh — из Git: в PATH его может не быть.
function findSh() {
	if ( process.platform !== 'win32' ) {
		return 'sh';
	}
	const git = spawnSync( 'git', [ '--exec-path' ], { encoding: 'utf8' } ).stdout?.trim() || '';
	const sh = resolve( git, '..', '..', '..', 'bin', 'sh.exe' );
	return existsSync( sh ) ? sh : '';
}
const sh = findSh();
if ( ! sh ) {
	console.log( 'SKIP — нет sh (Git for Windows)' );
	process.exit( 0 );
}

let fails = 0;
const check = ( name, ok, detail = '' ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }${ ok ? '' : ' — ' + String( detail ).slice( 0, 500 ) }` );
	fails += ok ? 0 : 1;
};
const put = ( p, text ) => {
	mkdirSync( dirname( p ), { recursive: true } );
	writeFileSync( p, text );
};
const T = 'wp-content/themes/acme/';
const onServer = ( rel ) => ( existsSync( join( remote, rel ) ) ? readFileSync( join( remote, rel ), 'utf8' ) : null );

// «Сервер»: /site — папка remote.
const { STATUS_CODE: ST, flagsToString } = ssh2.utils.sftp;
const local = ( p ) => p.replace( /^\/site/, remote );
let logins = 0;
let shell = true;
const clients = new Set();

function serveSftp( sftp ) {
	const handles = new Map();
	let next = 0;
	const tryIt = ( id, fn ) => {
		try {
			fn();
		} catch ( e ) {
			sftp.status( id, e.code === 'ENOENT' ? ST.NO_SUCH_FILE : ST.FAILURE, e.message );
		}
	};
	const attrs = ( st ) => ( { mode: st.isDirectory() ? 0o40755 : 0o100644, uid: 0, gid: 0, size: st.size, atime: st.atimeMs / 1000, mtime: st.mtimeMs / 1000 } );
	const fd = ( h ) => handles.get( h.readUInt32BE( 0 ) );
	const stat = ( id, p ) => tryIt( id, () => sftp.attrs( id, attrs( statSync( local( p ) ) ) ) );
	const done = ( id ) => sftp.status( id, ST.OK );
	sftp.on( 'STAT', stat ).on( 'LSTAT', stat );
	sftp.on( 'FSTAT', ( id, h ) => tryIt( id, () => sftp.attrs( id, attrs( fstatSync( fd( h ) ) ) ) ) );
	sftp.on( 'SETSTAT', done ).on( 'FSETSTAT', done );
	sftp.on( 'REALPATH', ( id, p ) => sftp.name( id, [ { filename: p, longname: p, attrs: {} } ] ) );
	sftp.on( 'MKDIR', ( id, p ) => tryIt( id, () => {
		mkdirSync( local( p ) );
		done( id );
	} ) );
	sftp.on( 'REMOVE', ( id, p ) => tryIt( id, () => {
		unlinkSync( local( p ) );
		done( id );
	} ) );
	sftp.on( 'OPEN', ( id, p, flags ) => tryIt( id, () => {
		const h = Buffer.alloc( 4 );
		h.writeUInt32BE( ++next, 0 );
		handles.set( next, openSync( local( p ), flagsToString( flags ) ) );
		sftp.handle( id, h );
	} ) );
	sftp.on( 'READ', ( id, h, offset, length ) => tryIt( id, () => {
		const buf = Buffer.alloc( length );
		const n = readSync( fd( h ), buf, 0, length, offset );
		n ? sftp.data( id, buf.subarray( 0, n ) ) : sftp.status( id, ST.EOF );
	} ) );
	sftp.on( 'WRITE', ( id, h, offset, data ) => tryIt( id, () => {
		writeSync( fd( h ), data, 0, data.length, offset );
		done( id );
	} ) );
	sftp.on( 'CLOSE', ( id, h ) => tryIt( id, () => {
		closeSync( fd( h ) );
		done( id );
	} ) );
}

const server = new ssh2.Server( { hostKeys: [ ssh2.utils.generateKeyPairSync( 'ed25519' ).private ] }, ( client ) => {
	clients.add( client );
	client.on( 'error', () => {} );
	client.on( 'close', () => clients.delete( client ) );
	client.on( 'authentication', ( ctx ) => ctx.accept() );
	client.on( 'ready', () => {
		logins++;
		client.on( 'session', ( accept ) => {
			const session = accept();
			session.on( 'sftp', ( acceptSftp ) => serveSftp( acceptSftp() ) );
			session.on( 'exec', ( acceptExec, reject, info ) => {
				if ( ! shell ) {
					reject();
					return;
				}
				const stream = acceptExec();
				const p = spawn( sh, [ '-c', info.command.replace( `'/site'`, `'${ remote.replace( /\\/g, '/' ) }'` ) ] );
				p.stdout.on( 'data', ( d ) => stream.write( d ) );
				p.stderr.on( 'data', ( d ) => stream.stderr.write( d ) );
				p.on( 'close', ( code ) => {
					stream.exit( code ?? 1 );
					stream.end();
				} );
			} );
		} );
	} );
} );
await new Promise( ( r ) => server.listen( 0, '127.0.0.1', r ) );

// «Сайт»: fatal — пишет ошибку в debug.log, drop — ещё и рвёт SSH.
let siteMode = 'ok';
const site = createServer( ( req, res ) => {
	if ( siteMode !== 'ok' ) {
		appendFileSync( join( remote, 'wp-content', 'debug.log' ), '[new] PHP Fatal error: Uncaught Error in functions.php\n' );
	}
	if ( siteMode === 'drop' ) {
		clients.forEach( ( c ) => c.end() );
	}
	setTimeout( () => res.end( 'ok' ), 100 );
} );
await new Promise( ( r ) => site.listen( 0, '127.0.0.1', r ) );

mkdirSync( join( proj, '.claude', 'skills' ), { recursive: true } );
cpSync( hooksDir, join( proj, '.claude', 'hooks' ), { recursive: true } );
symlinkSync( opsDir, join( proj, '.claude', 'skills', 'project-ops' ), 'junction' );
put( join( proj, 'project-base', 'project.json' ), JSON.stringify( { stem: 'acme', themes: [ 'acme' ] } ) );
put( join( proj, 'ACCESS.md' ), `- Режим заливки: guarded-auto\n- Публичный URL: http://127.0.0.1:${ site.address().port }\n` );
const port = server.address().port;
const sftpJson = ( extra = {} ) => put( join( proj, '.vscode', 'sftp.json' ), JSON.stringify( { protocol: 'sftp', host: '127.0.0.1', port, username: 'u', password: 'p', remotePath: '/site', ignore: [], ...extra } ) );
const sshJson = ( data = {} ) => put( join( proj, '.vscode', 'ssh.json' ), JSON.stringify( data ) );
sftpJson();
sshJson();
put( join( remote, T, 'functions.php' ), '<?php // v1\n' );
put( join( remote, 'wp-content', 'debug.log' ), '[old] PHP Fatal error: старая\n' );

const nodeOnly = { PATH: dirname( process.execPath ), Path: dirname( process.execPath ) };
const edit = ( rel, text, env = {} ) => new Promise( ( done ) => {
	logins = 0;
	put( join( proj, rel ), text );
	const p = spawn( process.execPath, [ join( proj, '.claude', 'hooks', 'post-edit.mjs' ) ], { env: { ...process.env, CLAUDE_PROJECT_DIR: proj, ...env } } );
	let out = '';
	p.stdout.on( 'data', ( d ) => ( out += d ) );
	p.stderr.on( 'data', ( d ) => ( out += d ) );
	p.on( 'close', ( code ) => done( { code, out, logins } ) );
	p.stdin.end( JSON.stringify( { tool_name: 'Edit', tool_input: { file_path: join( proj, rel ), new_string: text }, tool_response: {}, session_id: 'test', cwd: proj } ) );
} );
const F = T + 'functions.php';
const hasPhp = spawnSync( 'php', [ '-v' ] ).status === 0;

let r = await edit( T + 'main.js', '// js\n' );
check( `JS: новый файл залит, вход один (${ r.logins })`, r.code === 0 && onServer( T + 'main.js' ) === '// js\n' && r.logins === 1, r.out );
if ( hasPhp ) {
	r = await edit( F, '<?php // v2\n' );
	check( `PHP: залит, вход один (${ r.logins })`, r.code === 0 && /v2/.test( onServer( F ) ) && r.logins === 1, r.out );
	let json = null;
	try {
		json = JSON.parse( r.out );
	} catch {
		// Лишний вывод в stdout ломает ответ хука.
	}
	check( 'ответ хука — чистый JSON', /Залито на сервер/.test( json?.hookSpecificOutput?.additionalContext ), r.out );

	r = await edit( F, '<?php // v3\n', nodeOnly );
	check( `PHP без локального php: залит, вход один (${ r.logins })`, r.code === 0 && /v3/.test( onServer( F ) ) && r.logins === 1, r.out );
	r = await edit( F, '<?php echo "x" \n', nodeOnly );
	check( `синтаксис проверен на сервере: откат, вход один (${ r.logins })`, r.code === 2 && /php -l на сервере/.test( r.out ) && /откачен/.test( r.out ) && /v3/.test( onServer( F ) ) && r.logins === 1, r.out );
}

siteMode = 'fatal';
r = await edit( F, '<?php // v4\n' );
check( `Fatal в debug.log: откат, вход один (${ r.logins })`, r.code === 2 && /debug\.log/.test( r.out ) && /откачен/.test( r.out ) && ! /v4/.test( onServer( F ) ) && r.logins === 1, r.out );
r = await edit( T + 'new.php', '<?php // новый\n' );
check( 'новый файл с Fatal: удалён с сервера', r.code === 2 && /откачен/.test( r.out ) && onServer( T + 'new.php' ) === null, r.out );

siteMode = 'drop';
r = await edit( F, '<?php // v5\n' );
check( `обрыв после заливки: переподключение и откат (входов ${ r.logins })`, r.code === 2 && /откачен/.test( r.out ) && ! /v5/.test( onServer( F ) ) && r.logins === 2, r.out );
siteMode = 'ok';

put( join( remote, F ), '<?php // правка клиента\n' );
r = await edit( F, '<?php // v6\n' );
check( 'изменён на сервере после сверки — стоп, правка клиента цела', r.code === 2 && /изменён после последней сверки/.test( r.out ) && /клиента/.test( onServer( F ) ), r.out );
rmSync( join( proj, '.claude', '.state', 'sync-sftp.json' ), { force: true } );

if ( hasPhp ) {
	shell = false;
	r = await edit( F, '<?php // v7\n' );
	check( `команды запрещены: залит, debug.log по SFTP, вход один (${ r.logins })`, r.code === 0 && /v7/.test( onServer( F ) ) && r.logins === 1, r.out );
	siteMode = 'fatal';
	r = await edit( F, '<?php // v8\n' );
	check( 'команды запрещены: Fatal найден по копии debug.log, откат', r.code === 2 && /v7/.test( onServer( F ) ), r.out );
	siteMode = 'ok';
	shell = true;

	sshJson( { host: '127.0.0.1', port, username: 'other', password: 'p', cwd: '/site' } );
	r = await edit( F, '<?php // v9\n' );
	check( `SSH с другим логином: два входа (${ r.logins })`, r.code === 0 && /v9/.test( onServer( F ) ) && r.logins === 2, r.out );
	sshJson();
}

sftpJson( { port: 1 } );
r = await edit( T + 'main.js', '// без связи\n' );
check( 'нет связи — стоп, ошибка названа', r.code === 2 && /нет связи с сервером/.test( r.out ) && /отказывает/.test( r.out ), r.out );
await edit( T + 'main.js', '// без связи 2\n' );
r = await edit( T + 'main.js', '// без связи 3\n' );
check( 'порт SFTP отказал дважды — третий раз не подключаемся', r.code === 2 && /Стоп: 2 раза подряд нет связи/.test( r.out ), r.out );

if ( ! hasPhp ) {
	console.log( 'SKIP — нет локального php: проверки синтаксиса не запускались' );
}
console.log( fails ? `ПРОВАЛЕНО: ${ fails }` : 'Все проверки post-edit по SSH прошли' );
process.exit( fails ? 1 : 0 );
