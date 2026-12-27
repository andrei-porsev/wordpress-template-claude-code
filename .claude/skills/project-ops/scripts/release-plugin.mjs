/**
 * Выпуск своего плагина (решение 075): проверка готовности и сборка zip в dist/<slug>-<версия>.zip.
 * Запуск из корня:
 *   node .claude/skills/project-ops/scripts/release-plugin.mjs check <slug> [--wporg]
 *   node .claude/skills/project-ops/scripts/release-plugin.mjs build <slug> [--wporg]
 * --wporg — сборка для каталога wordpress.org: «Update URI» быть не должно; без флага — обязателен «Update URI: false».
 * Не попадают в zip: скрытые файлы, node_modules, тесты, конфиги проверок, архивы, дампы, ключи и строки <плагин>/.distignore (имя или путь, без масок).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const root = process.cwd();
const args = process.argv.slice( 2 );
const wporg = args.includes( '--wporg' );
const [ command, slug ] = args.filter( ( a ) => ! a.startsWith( '--' ) );

function fail( message ) {
	console.error( message );
	process.exit( 1 );
}

if ( ! [ 'check', 'build' ].includes( command ) || ! slug || args.some( ( a ) => a.startsWith( '--' ) && a !== '--wporg' ) ) {
	fail( 'Использование: release-plugin.mjs check|build <slug> [--wporg]' );
}

const projectPath = join( root, 'project-base', 'project.json' );
if ( ! existsSync( projectPath ) ) {
	fail( 'Нет project-base/project.json. Запускай из корня репозитория.' );
}
const project = JSON.parse( readFileSync( projectPath, 'utf8' ) );
if ( ! ( project.plugins || [] ).includes( slug ) ) {
	fail( `${ slug } — не свой плагин: нет в project.json → plugins.` );
}

const rel = `wp-content/plugins/${ slug }`;
const dir = join( root, rel );
const mainPath = join( dir, `${ slug }.php` );
const readmePath = join( dir, 'readme.txt' );
if ( ! existsSync( mainPath ) || ! existsSync( readmePath ) ) {
	fail( `Нужны ${ rel }/${ slug }.php и ${ rel }/readme.txt.` );
}

const errors = [];
const warnings = [];

const SKIP_NAMES = new Set( [ 'node_modules', 'tests', 'phpcs.xml', 'phpcs.xml.dist', 'phpunit.xml', 'phpunit.xml.dist', 'phpstan.neon', 'phpstan.neon.dist', 'Thumbs.db', 'desktop.ini' ] );
const SKIP_EXT = /\.(?:log|tmp|temp|bak|zip|sql|gz|psd|ai|fig|pem|key)$/i;
const distignorePath = join( dir, '.distignore' );
const distignore = existsSync( distignorePath )
	? readFileSync( distignorePath, 'utf8' ).split( /\r?\n/ ).map( ( l ) => l.trim().replace( /^\/+|\/+$/g, '' ) ).filter( ( l ) => l && ! l.startsWith( '#' ) )
	: [];
const mask = distignore.find( ( l ) => /[*?!]/.test( l ) );
if ( mask ) {
	fail( `.distignore: маски не поддерживаются — ${ mask }` );
}

// Файлы плагина для zip, пути относительно его папки. Содержимое vendor/ — без фильтра имён: «tests» там бывает частью библиотеки.
function walk( sub = '' ) {
	const out = [];
	for ( const e of readdirSync( join( dir, sub ), { withFileTypes: true } ) ) {
		const path = sub ? `${ sub }/${ e.name }` : e.name;
		const inVendor = path.startsWith( 'vendor/' );
		if ( e.name.startsWith( '.' ) || SKIP_EXT.test( e.name ) || ( ! inVendor && SKIP_NAMES.has( e.name ) ) || distignore.includes( path ) || distignore.includes( e.name ) ) {
			continue;
		}
		if ( e.isSymbolicLink() ) {
			errors.push( `${ path }: ссылка на другой файл или папку — в zip не кладётся` );
		} else if ( e.isDirectory() ) {
			out.push( ...walk( path ) );
		} else {
			out.push( path );
		}
	}
	return out.sort();
}

const main = readFileSync( mainPath, 'utf8' );
const readme = readFileSync( readmePath, 'utf8' );
const field = ( text, name ) => ( text.match( new RegExp( `^[ \\t/*#@]*${ name }:[ \\t]*(.*?)[ \\t]*\\r?$`, 'mi' ) ) || [] )[ 1 ] || '';
const header = ( name ) => field( main.slice( 0, 8192 ), name );
const readmeHead = readme.split( /^==[^=]/m )[ 0 ];
const meta = ( name ) => field( readmeHead, name );

const version = header( 'Version' );
const files = walk();

function checkMeta() {
	if ( ! /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test( slug ) ) {
		errors.push( `слаг ${ slug }: для каталога — только строчные латинские буквы, цифры и одиночные дефисы` );
	}
	const stem = String( project.stem || '' );
	if ( stem.replace( /[^a-z0-9]/gi, '' ).length < 4 ) {
		errors.push( `префикс «${ stem }» короче 4 знаков — каталог такой не принимает (project.json → stem)` );
	}
	for ( const name of [ 'Plugin Name', 'Description', 'Author', 'Requires at least', 'Requires PHP' ] ) {
		if ( ! header( name ) ) {
			errors.push( `${ slug }.php: нет заголовка «${ name }»` );
		}
	}
	if ( ! /^\d+\.\d+(?:\.\d+)?$/.test( version ) ) {
		errors.push( `${ slug }.php: Version «${ version }» — нужны цифры вида 1.2.0` );
	}
	if ( header( 'Text Domain' ) !== slug ) {
		errors.push( `${ slug }.php: Text Domain «${ header( 'Text Domain' ) }» не равен слагу` );
	}
	for ( const [ where, value ] of [ [ `${ slug }.php`, header( 'License' ) ], [ 'readme.txt', meta( 'License' ) ] ] ) {
		if ( ! /GPL/i.test( value ) ) {
			errors.push( `${ where }: License «${ value }» — нужна GPL-совместимая, по умолчанию GPL-2.0-or-later` );
		}
	}

	const updateUri = header( 'Update URI' );
	if ( wporg && updateUri ) {
		errors.push( `${ slug }.php: для каталога убрать «Update URI»` );
	}
	if ( ! wporg && updateUri !== 'false' ) {
		errors.push( `${ slug }.php: нужен «Update URI: false» — иначе плагин с таким же слагом из каталога придёт клиентам как обновление` );
	}

	const domainPath = header( 'Domain Path' ).replace( /^\/+/, '' );
	if ( domainPath && ! existsSync( join( dir, domainPath ) ) ) {
		errors.push( `${ slug }.php: Domain Path указывает на несуществующую папку ${ domainPath }` );
	}
}

function checkReadme() {
	if ( meta( 'Stable tag' ) !== version ) {
		errors.push( `readme.txt: Stable tag «${ meta( 'Stable tag' ) }» не равен Version «${ version }»` );
	}
	for ( const name of [ 'Requires at least', 'Requires PHP' ] ) {
		if ( meta( name ) !== header( name ) ) {
			errors.push( `readme.txt: ${ name } «${ meta( name ) }» не равен заголовку плагина «${ header( name ) }»` );
		}
	}
	if ( ! /^\d+\.\d+$/.test( meta( 'Tested up to' ) ) ) {
		errors.push( `readme.txt: Tested up to «${ meta( 'Tested up to' ) }» — нужна версия WordPress вида 6.8` );
	}
	if ( ! meta( 'Contributors' ) ) {
		errors.push( 'readme.txt: нет Contributors (логин на wordpress.org)' );
	}
	if ( meta( 'Tags' ).split( ',' ).filter( ( t ) => t.trim() ).length > 5 ) {
		errors.push( 'readme.txt: больше 5 тегов' );
	}
	const short = readmeHead.split( /\r?\n\s*\r?\n/ ).slice( 1 ).join( ' ' ).trim();
	if ( ! short || short.length > 150 ) {
		errors.push( `readme.txt: короткое описание — ${ short.length } знаков, нужно от 1 до 150` );
	}
	const changelog = readme.split( /^==\s*Changelog\s*==\s*$/mi )[ 1 ] || '';
	if ( ! changelog.split( /^==[^=]/m )[ 0 ].split( /\r?\n/ ).some( ( l ) => l.trim() === `= ${ version } =` ) ) {
		errors.push( `readme.txt: в Changelog нет записи «= ${ version } =»` );
	}
}

function checkCode() {
	const constant = main.match( /define\(\s*'(\w+_VERSION)'\s*,\s*'([^']*)'/ );
	if ( constant && constant[ 2 ] !== version ) {
		errors.push( `${ slug }.php: ${ constant[ 1 ] } «${ constant[ 2 ] }» не равна Version «${ version }»` );
	}

	const own = files.filter( ( f ) => ! f.startsWith( 'vendor/' ) );
	const starter = own.filter( ( f ) => /cltm/i.test( f ) || ( /\.(?:php|txt|js|css|scss|json|html)$/.test( f ) && /cltm/i.test( readFileSync( join( dir, f ), 'utf8' ) ) ) );
	if ( starter.length ) {
		errors.push( `остался префикс заготовки cltm: ${ starter.join( ', ' ) }` );
	}

	const installed = join( dir, 'vendor', 'composer', 'installed.json' );
	if ( existsSync( installed ) && JSON.parse( readFileSync( installed, 'utf8' ) ).dev === true ) {
		errors.push( 'vendor/ собран с пакетами разработки — composer install --no-dev' );
	}

	if ( spawnSync( 'php', [ '-v' ] ).status !== 0 ) {
		warnings.push( 'PHP локально нет — синтаксис не проверен' );
		return;
	}
	for ( const f of own.filter( ( f ) => f.endsWith( '.php' ) ) ) {
		const r = spawnSync( 'php', [ '-l', join( dir, f ) ], { encoding: 'utf8' } );
		if ( r.status !== 0 ) {
			errors.push( `${ f }: ${ ( r.stdout + r.stderr ).trim().split( /\r?\n/ )[ 0 ] }` );
		}
	}
}

// Версия уже выпущена (есть тег), а код с тех пор изменился — номер надо поднять.
function checkGit() {
	const git = ( ...a ) => spawnSync( 'git', a, { cwd: root, encoding: 'utf8' } );
	const status = git( 'status', '--porcelain', '--', rel );
	if ( status.status !== 0 ) {
		warnings.push( 'git недоступен — коммит и тег не сверены' );
		return;
	}
	if ( status.stdout.trim() ) {
		errors.push( 'в папке плагина есть незакоммиченное — zip должен совпадать с коммитом' );
	}
	const tag = `${ slug }-${ version }`;
	if ( git( 'rev-parse', '-q', '--verify', `refs/tags/${ tag }` ).status === 0 && git( 'diff', '--quiet', `refs/tags/${ tag }`, 'HEAD', '--', rel ).status !== 0 ) {
		errors.push( `версия ${ version } уже выпущена (тег ${ tag }), код изменился — поднять версию` );
	}
}

const CRC = new Uint32Array( 256 ).map( ( _, n ) => {
	for ( let k = 0; k < 8; k++ ) {
		n = n & 1 ? 0xedb88320 ^ ( n >>> 1 ) : n >>> 1;
	}
	return n;
} );
const crc32 = ( buf ) => ( buf.reduce( ( c, b ) => CRC[ ( c ^ b ) & 0xff ] ^ ( c >>> 8 ), 0xffffffff ) ^ 0xffffffff ) >>> 0;

// Дата в архиве постоянная: одинаковый код даёт одинаковый zip.
function zip( entries ) {
	const DOS_DATE = 0x21; // 1980-01-01
	const parts = [];
	const central = [];
	let offset = 0;
	for ( const { name, data } of entries ) {
		const nameBuf = Buffer.from( name, 'utf8' );
		const packed = deflateRawSync( data, { level: 9 } );
		const common = Buffer.alloc( 26 );
		common.writeUInt16LE( 20, 0 );
		common.writeUInt16LE( 0x800, 2 ); // имена в UTF-8
		common.writeUInt16LE( 8, 4 );
		common.writeUInt16LE( DOS_DATE, 8 );
		common.writeUInt32LE( crc32( data ), 10 );
		common.writeUInt32LE( packed.length, 14 );
		common.writeUInt32LE( data.length, 18 );
		common.writeUInt16LE( nameBuf.length, 22 );
		parts.push( Buffer.from( 'PK\x03\x04', 'latin1' ), common, nameBuf, packed );

		const tail = Buffer.alloc( 14 );
		tail.writeUInt32LE( ( 0o100644 << 16 ) >>> 0, 6 );
		tail.writeUInt32LE( offset, 10 );
		central.push( Buffer.from( 'PK\x01\x02\x14\x03', 'latin1' ), common, tail, nameBuf );
		offset += 30 + nameBuf.length + packed.length;
	}
	const dirBuf = Buffer.concat( central );
	const end = Buffer.alloc( 22 );
	end.write( 'PK\x05\x06', 0, 'latin1' );
	end.writeUInt16LE( entries.length, 8 );
	end.writeUInt16LE( entries.length, 10 );
	end.writeUInt32LE( dirBuf.length, 12 );
	end.writeUInt32LE( offset, 16 );
	return Buffer.concat( [ ...parts, dirBuf, end ] );
}

checkMeta();
checkReadme();
checkCode();
checkGit();

warnings.forEach( ( w ) => console.log( `⚠️ ${ w }` ) );
if ( errors.length ) {
	fail( `${ slug } ${ version }: не готов к выпуску\n${ errors.map( ( e ) => `- ${ e }` ).join( '\n' ) }` );
}
console.log( `OK ${ slug } ${ version }: ${ files.length } файлов, ${ wporg ? 'для каталога wordpress.org' : 'для установки из zip' }` );

if ( command === 'build' ) {
	const buf = zip( files.map( ( f ) => ( { name: `${ slug }/${ f }`, data: readFileSync( join( dir, f ) ) } ) ) );
	const out = `dist/${ slug }-${ version }${ wporg ? '-wporg' : '' }.zip`;
	mkdirSync( join( root, 'dist' ), { recursive: true } );
	writeFileSync( join( root, out ), buf );
	files.forEach( ( f ) => console.log( `  ${ f }` ) );
	const commit = execFileSync( 'git', [ 'rev-parse', '--short', 'HEAD' ], { cwd: root, encoding: 'utf8' } ).trim();
	console.log( `${ out } — ${ Math.ceil( buf.length / 1024 ) } КБ, коммит ${ commit }, sha256 ${ createHash( 'sha256' ).update( buf ).digest( 'hex' ).slice( 0, 16 ) }` );
	console.log( `После проверки zip на чистом сайте: git tag ${ slug }-${ version }` );
}
