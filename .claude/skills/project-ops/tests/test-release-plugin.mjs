/**
 * Проверка release-plugin на каркасе _starter/plugin: заготовка без замен не проходит, готовый плагин собирается в исправный zip.
 * node .claude/skills/project-ops/tests/test-release-plugin.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';

const here = dirname( fileURLToPath( import.meta.url ) );
const SCRIPT = join( here, '..', 'scripts', 'release-plugin.mjs' );
const STARTER = join( here, '..', '..', '..', '..', 'project-base', '_starter', 'plugin' );
const proj = mkdtempSync( join( tmpdir(), 'wp-template-test-release-' ) );
const slug = 'acme-delivery';
const dir = join( proj, 'wp-content', 'plugins', slug );

let fails = 0;
const check = ( name, ok, detail = '' ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }${ ok ? '' : ' — ' + detail }` );
	fails += ok ? 0 : 1;
};
const run = ( ...args ) => {
	const r = spawnSync( process.execPath, [ SCRIPT, ...args ], { cwd: proj, encoding: 'utf8' } );
	return { code: r.status, out: ( r.stdout + r.stderr ).trim() };
};
const git = ( ...args ) => spawnSync( 'git', [ '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args ], { cwd: proj, encoding: 'utf8' } );
const commit = () => ( git( 'add', '-A' ), git( 'commit', '-qm', 'x' ) );
const put = ( path, text ) => {
	mkdirSync( dirname( join( dir, path ) ), { recursive: true } );
	writeFileSync( join( dir, path ), text );
};
const edit = ( path, from, to ) => put( path, readFileSync( join( dir, path ), 'utf8' ).replaceAll( from, to ) );
// Правка → ожидаемая ошибка → возврат к прежнему коммиту.
const expectError = ( name, change, re, ...flags ) => {
	const base = git( 'rev-parse', 'HEAD' ).stdout.trim();
	change();
	commit();
	const r = run( 'check', slug, ...flags );
	check( name, r.code === 1 && re.test( r.out ), r.out );
	git( 'reset', '-q', '--hard', base );
};

mkdirSync( join( proj, 'project-base' ), { recursive: true } );
const project = ( stem ) => writeFileSync( join( proj, 'project-base', 'project.json' ), JSON.stringify( { stem, plugins: [ slug ] } ) );
project( 'acmedel' );
git( 'init', '-q' );

const fill = ( text ) => text
	.replaceAll( 'cltm-wporg-username', 'acme' ).replaceAll( 'cltm-tag', 'delivery' ).replaceAll( 'cltm-wp-version', '6.8' )
	.replaceAll( 'cltm-plugin', slug ).replaceAll( 'CLTM Plugin', 'Acme Delivery' ).replaceAll( 'CLTM Author', 'Acme' )
	.replaceAll( 'CLTM', 'ACMEDEL' ).replaceAll( 'cltm', 'acmedel' );
const FILES = { 'cltm-plugin.php': `${ slug }.php`, 'includes/upgrade.php': 'includes/upgrade.php', 'uninstall.php': 'uninstall.php', 'readme.txt': 'readme.txt' };

for ( const [ from, to ] of Object.entries( FILES ) ) {
	put( to, readFileSync( join( STARTER, from ), 'utf8' ) );
}
commit();
let r = run( 'check', slug );
check( 'каркас без замен — отказ', r.code === 1 && /cltm/.test( r.out ), r.out );

for ( const [ from, to ] of Object.entries( FILES ) ) {
	put( to, fill( readFileSync( join( STARTER, from ), 'utf8' ) ) );
}
put( 'src/index.js', 'export {};\n' );
put( 'tests/test.php', '<?php\n' );
put( 'node_modules/x/i.js', '1' );
put( '.env', 'SECRET=1' );
put( 'dump.sql', 'x' );
put( 'docs/note.txt', 'x' );
put( '.distignore', '# не для пользователей\n/docs\n' );
commit();

r = run( 'build', slug );
const zipPath = join( proj, 'dist', `${ slug }-0.1.0.zip` );
check( 'каркас после замен — собран', r.code === 0 && existsSync( zipPath ), r.out );

// Чтение zip по центральному каталогу.
const entries = {};
let crcOk = true;
if ( existsSync( zipPath ) ) {
	const b = readFileSync( zipPath );
	const end = b.length - 22;
	let p = b.readUInt32LE( end + 16 );
	for ( let i = 0; i < b.readUInt16LE( end + 10 ); i++ ) {
		const len = b.readUInt16LE( p + 28 );
		const name = b.toString( 'utf8', p + 46, p + 46 + len );
		const local = b.readUInt32LE( p + 42 );
		const start = local + 30 + b.readUInt16LE( local + 26 ) + b.readUInt16LE( local + 28 );
		entries[ name ] = inflateRawSync( b.subarray( start, start + b.readUInt32LE( p + 20 ) ) );
		crcOk &&= crc32( entries[ name ] ) === b.readUInt32LE( p + 16 );
		p += 46 + len;
	}
}
const names = Object.keys( entries );
check( 'zip — всё в папке слага, исходники сборки на месте', names.length === 5 && names.every( ( n ) => n.startsWith( `${ slug }/` ) ) && names.includes( `${ slug }/src/index.js` ), names.join( ', ' ) );
check( 'zip — содержимое и CRC', crcOk && String( entries[ `${ slug }/${ slug }.php` ] ) === readFileSync( join( dir, `${ slug }.php` ), 'utf8' ) );

const first = existsSync( zipPath ) && readFileSync( zipPath );
run( 'build', slug );
check( 'повторная сборка — тот же zip', first && first.equals( readFileSync( zipPath ) ) );

rmSync( join( proj, 'dist' ), { recursive: true, force: true } );
expectError( 'версия в readme отстала', () => edit( 'readme.txt', 'Stable tag: 0.1.0', 'Stable tag: 0.0.9' ), /Stable tag/ );
expectError( 'нет записи в changelog', () => edit( 'readme.txt', '= 0.1.0 =', '= 0.0.9 =' ), /Changelog/ );
expectError( 'константа версии отстала', () => edit( `${ slug }.php`, "'0.1.0'", "'0.0.9'" ), /ACMEDEL_VERSION/ );
expectError( 'нет Update URI — отказ для клиентов', () => edit( `${ slug }.php`, ' * Update URI:        false\n', '' ), /Update URI/ );
expectError( 'Update URI — отказ для каталога', () => {}, /Update URI/, '--wporg' );
expectError( 'text-domain не равен слагу', () => edit( `${ slug }.php`, 'Text Domain:       acme-delivery', 'Text Domain:       acme' ), /Text Domain/ );
expectError( 'короткий префикс', () => project( 'acm' ), /короче 4/ );

put( 'uncommitted.txt', 'x' );
r = run( 'check', slug );
check( 'незакоммиченное — отказ', r.code === 1 && /незакоммиченное/.test( r.out ), r.out );
rmSync( join( dir, 'uncommitted.txt' ) );

git( 'tag', `${ slug }-0.1.0` );
r = run( 'check', slug );
check( 'выпущенная версия без изменений — можно собрать снова', r.code === 0, r.out );
expectError( 'код изменился после выпуска — поднять версию', () => put( 'new.txt', 'x' ), /уже выпущена/ );

r = run( 'check', 'other-plugin' );
check( 'чужой плагин — отказ', r.code === 1 && /не свой/.test( r.out ), r.out );

rmSync( proj, { recursive: true, force: true } );
console.log( fails ? `\nПровалено: ${ fails }` : '\nВсе проверки release-plugin прошли' );
process.exit( fails ? 1 : 0 );
