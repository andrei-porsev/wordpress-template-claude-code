/**
 * Проверка recon по SSH на поддельном сервере (ssh2 Server на 127.0.0.1, команды выполняет локальный sh):
 * один вход на весь запуск, node_modules не обходится и назван в отчёте, обрыв связи — «НЕ проверено», а не «чисто».
 * Там же — ssh-exec: вывод, код выхода, --stdin, стоп после двух отказов порта.
 * node .claude/skills/project-ops/tests/test-recon-ssh.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ssh2 from 'ssh2';
import { findCommand, parseFind } from '../scripts/exposed.mjs';

const SCRIPT = join( dirname( fileURLToPath( import.meta.url ) ), '..', 'scripts', 'recon.mjs' );
const base = join( tmpdir(), 'wp-template-test-recon-ssh' );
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
const check = ( name, ok ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }` );
	fails += ok ? 0 : 1;
};
const put = ( root, rel, text = 'x' ) => {
	mkdirSync( dirname( join( root, rel ) ), { recursive: true } );
	writeFileSync( join( root, rel ), text );
};

const EVIL = "<?php $x = 'eval(base64_decode($_POST[\"c\"]));';\n";
put( remote, 'wp-includes/version.php', "<?php\n$wp_version = '7.0.3';\n" );
put( remote, 'wp-admin/index.php', '<?php\n' );
put( remote, 'wp-content/themes/acme/style.css', '/*\nTheme Name: Acme\nVersion: 1.0\n*/\n' );
put( remote, 'wp-content/themes/acme/node_modules/dep/bad.php', EVIL );
put( remote, 'wp-content/themes/acme/node_modules/dep/dump.sql' );
put( remote, 'wp-content/plugins/acme-tools/acme-tools.php', '<?php\n/*\nPlugin Name: Acme Tools\nVersion: 1.0\n*/\n' );
put( remote, 'wp-content/mu-plugins/loader.php', EVIL );
put( remote, 'backup.sql' );

// Поиск открытых файлов: команда find по-настоящему.
const found = parseFind( spawnSync( sh, [ '-c', findCommand() ], { cwd: remote, encoding: 'utf8' } ).stdout );
check( 'find: копия найдена, node_modules пропущен и назван', found.complete && found.files.join() === 'backup.sql' && found.skipped.join() === 'wp-content/themes/acme/node_modules' );

let logins = 0;
let commands = [];
let dropAfter = Infinity;
const key = ssh2.utils.generateKeyPairSync( 'ed25519' ).private;
const server = new ssh2.Server( { hostKeys: [ key ] }, ( client ) => {
	client.on( 'error', () => {} );
	client.on( 'authentication', ( ctx ) => ctx.accept() );
	client.on( 'ready', () => {
		logins++;
		client.on( 'session', ( accept ) => {
			accept().on( 'exec', ( acceptExec, reject, info ) => {
				commands.push( info.command );
				const stream = acceptExec();
				if ( commands.length > dropAfter ) {
					client.end();
					return;
				}
				const p = spawn( sh, [ '-c', info.command ] );
				stream.pipe( p.stdin );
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

const cwd = remote.replace( /\\/g, '/' );
put( proj, '.vscode/sftp.json', JSON.stringify( { protocol: 'local', remotePath: cwd, ignore: [] } ) );
put( proj, '.vscode/ssh.json', JSON.stringify( { host: '127.0.0.1', port: server.address().port, username: 'u', password: 'p', cwd } ) );
put( proj, 'ACCESS.md', '- Публичный URL: https://fake.invalid\n' );

const run = () => new Promise( ( done ) => {
	logins = 0;
	commands = [];
	const p = spawn( process.execPath, [ SCRIPT, '--deep' ], { cwd: proj } );
	let text = '';
	p.stdout.on( 'data', ( d ) => ( text += d ) );
	p.stderr.on( 'data', ( d ) => ( text += d ) );
	p.on( 'close', ( code ) => done( { code, text } ) );
} );

const a = await run();
check( 'разведка идёт по SSH, код 0', /SSH \+ SFTP/.test( a.text ) && a.code === 0 );
check( `команд несколько (${ commands.length }), вход один (${ logins })`, commands.length > 5 && logins === 1 );
check( 'вредоносный mu-plugin найден', /🔴 вредоносные шаблоны: .*mu-plugins\/loader\.php/.test( a.text ) );
check( 'внутрь node_modules поиск не заходил', ! /bad\.php/.test( a.text ) );
check( 'node_modules назван непроверенным', /🟡 node_modules на сервере \(1\): wp-content\/themes\/acme\/node_modules/.test( a.text ) );

// Связь рвётся на каждой команде после проверки входа.
dropAfter = 1;
const b = await run();
check( 'обрыв связи: шаблоны НЕ проверены, не «не найдены»', /вредоносные шаблоны в wp-content: НЕ проверены/.test( b.text ) && ! /не найдены \(grep/.test( b.text ) );
check( 'обрыв связи назван в итоге', /🟡 SSH: без ответа/.test( b.text ) );

// ssh-exec: вывод, код выхода, ввод из файла, стоп после двух отказов порта.
dropAfter = Infinity;
const exec = ( ...args ) => new Promise( ( done ) => {
	const p = spawn( process.execPath, [ join( dirname( SCRIPT ), 'ssh-exec.mjs' ), ...args ], { cwd: proj } );
	let text = '';
	p.stdout.on( 'data', ( d ) => ( text += d ) );
	p.stderr.on( 'data', ( d ) => ( text += d ) );
	p.on( 'close', ( code ) => done( { code, text } ) );
} );
const ok = await exec( '--', 'echo привет; ls' );
check( 'ssh-exec: вывод из каталога сайта, код 0', ok.code === 0 && /привет/.test( ok.text ) && /wp-content/.test( ok.text ) );
const bad = await exec( '--', 'echo oops >&2; exit 3' );
check( 'ssh-exec: ошибка команды — код 1, stderr и exit 3', bad.code === 1 && /oops/.test( bad.text ) && /exit 3/.test( bad.text ) );
put( proj, 'draft.txt', 'текст черновика' );
const piped = await exec( '--stdin', 'draft.txt', '--', 'cat' );
check( 'ssh-exec: --stdin доходит до команды', piped.code === 0 && piped.text === 'текст черновика' );

await new Promise( ( r ) => server.close( r ) );
const r1 = await exec( 'test' );
const r2 = await exec( 'test' );
const r3 = await exec( 'test' );
check( 'порт отказал дважды — третий раз не подключаемся', /ECONNREFUSED/.test( r1.text ) && /ECONNREFUSED/.test( r2.text ) && /^Стоп: 2 раза подряд нет связи/.test( r3.text ) );

if ( fails ) {
	console.log( a.text, commands.join( '\n' ), b.text, ok.text, bad.text, piped.text, r1.text, r3.text );
}
console.log( fails ? `ПРОВАЛЕНО: ${ fails }` : 'Все проверки recon по SSH прошли' );
process.exit( fails ? 1 : 0 );
