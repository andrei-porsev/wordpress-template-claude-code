/**
 * Проверка image-crop.mjs: общая область, запас на сдвиг, ширина файла, object-position, два кадра,
 * содержимое вырезанного файла, поворот EXIF, сниппет измерения из правила images, отказы.
 * node .claude/skills/project-ops/tests/test-image-crop.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname( fileURLToPath( import.meta.url ) );
const SCRIPT = join( here, '..', 'scripts', 'image-crop.mjs' );
const RULE = join( here, '..', '..', '..', 'rules', 'images.md' );
const sharp = ( await import( pathToFileURL( join( here, '..', 'node_modules', 'sharp', 'lib', 'index.js' ) ).href ) ).default;
const dir = join( tmpdir(), 'wp-template-test-image-crop' );
rmSync( dir, { recursive: true, force: true } );
mkdirSync( dir, { recursive: true } );

let fails = 0;
const check = ( name, ok, detail = '' ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }${ ok ? '' : ' — ' + detail }` );
	fails += ok ? 0 : 1;
};
const run = ( ...args ) => {
	const r = spawnSync( process.execPath, [ SCRIPT, ...args ], { cwd: dir, encoding: 'utf8' } );
	return { code: r.status, out: ( r.stdout + r.stderr ).trim() };
};

// Исходник 4000 × 2000: синий, в нём красная область 1000,500 2000 × 1000.
const src = join( dir, 'src.png' );
const solid = ( width, height, background ) => ( { create: { width, height, channels: 3, background } } );
await sharp( solid( 4000, 2000, { r: 0, g: 0, b: 255 } ) )
	.composite( [ { input: await sharp( solid( 2000, 1000, { r: 255, g: 0, b: 0 } ) ).png().toBuffer(), left: 1000, top: 500 } ] )
	.png().toFile( src );
const center = '1440=0.25,0.25,0.5,0.5,1000';

let r = run( 'plan', src, '--view', center );
check( '1 область по одному виду', /Нужная область: 2000 × 1000 от 1000, 500 — 25% площади/.test( r.out ), r.out );
check( '1 ширина файла с учётом плотности', /Ширина файла: 2000 px \(нужно 2000\)/.test( r.out ) && ! /ВНИМАНИЕ/.test( r.out ), r.out );

r = run( 'plan', src, '--view', center, '--shift', '0,50' );
check( '2 запас на сдвиг параллакса', /2000 × 1200 от 1000, 400/.test( r.out ), r.out );
r = run( 'plan', src, '--view', '1440=0,0,1,0.5,1440', '--shift', '0,60' );
check( '2 запаса не хватает — сказано', /на сдвиг параллакса не хватает/.test( r.out ), r.out );
r = run( 'plan', src, '--view', center, '--zoom', '1.5' );
check( '2 масштаб анимации — нужен крупнее файл', /нужно 3000/.test( r.out ) && /исходника не хватает/.test( r.out ), r.out );

r = run( 'plan', src, '--view', center, '--view', '1920=0.25,0.25,0.5,0.25,1920' );
check( '3 object-position для второго вида', /1440: object-position: 50% 50%/.test( r.out ) && /1920: object-position: 50% 0%/.test( r.out ), r.out );
r = run( 'plan', src, '--view', '1440=0,0.25,1,0.5,1440', '--view', '375=0.4,0,0.2,1,375' );
check( '3 разные кадры — совет <picture>', /Выгоднее два кадра.*вертикальный 800 × 2000.*375.*горизонтальный 4000 × 1000.*1440/.test( r.out ), r.out );

r = run( 'cut', src, '--view', center, '--out', join( dir, 'out', 'hero' ) );
const hero = join( dir, 'out', 'hero.webp' );
check( '4 файл WebP создан', r.code === 0 && existsSync( hero ), r.out );
const { data, info } = await sharp( readFileSync( hero ) ).removeAlpha().raw().toBuffer( { resolveWithObject: true } );
const px = ( x, y ) => [ ...data.subarray( ( y * info.width + x ) * 3, ( y * info.width + x ) * 3 + 3 ) ];
const red = ( [ a, , c ] ) => a > 200 && c < 60;
check( '4 вырезана нужная область', info.width === 2000 && info.height === 1000 && red( px( 5, 5 ) ) && red( px( 1994, 994 ) ), `${ info.width }×${ info.height } ${ px( 5, 5 ) }` );
r = run( 'cut', src, '--view', center, '--out', join( dir, 'out', 'set' ), '--format', 'avif', '--widths', '640,1440,9000' );
check( '4 набор ширин без увеличения', [ 640, 1440, 2000 ].every( ( w ) => existsSync( join( dir, 'out', `set-${ w }.avif` ) ) ), r.out );

// Поворот EXIF: файл 400 × 200 с orientation 6 браузер показывает как 200 × 400.
const turned = join( dir, 'turned.jpg' );
await sharp( solid( 400, 200, { r: 0, g: 0, b: 0 } ) ).jpeg().withMetadata( { orientation: 6 } ).toFile( turned );
r = run( 'cut', turned, '--view', '375=0,0,1,0.5,100', '--out', join( dir, 'out', 'turned' ) );
check( '5 поворот EXIF', /Исходник: 200 × 400/.test( r.out ) && /200 × 200/.test( r.out ) && r.code === 0, r.out );

const before = readFileSync( hero );
r = run( 'cut', hero, '--view', '1440=0,0,1,0.5,500', '--out', join( dir, 'out', 'hero' ) );
check( '6 исходник не перезаписан', r.code === 1 && before.equals( readFileSync( hero ) ), r.out );
r = run( 'plan', src, '--view', '1440=0.8,0,0.5,1,100' );
check( '6 вид за краем картинки — отказ', r.code === 1 && /--view/.test( r.out ), r.out );
r = run( 'plan', src, '--view', center, '--shfit', '0,5' );
check( '6 опечатка во флаге — отказ', r.code === 1 && /Неизвестный флаг/.test( r.out ), r.out );

// Сниппет правила — в настоящем браузере; браузера нет — пропуск, а не провал.
const code = readFileSync( RULE, 'utf8' ).match( /```js\r?\n([\s\S]*?)```/ )?.[ 1 ].trim().replace( /;$/, '' );
check( '7 сниппет в правиле есть', Boolean( code ) );
let browser = null;
const { chromium } = await import( pathToFileURL( join( here, '..', 'node_modules', 'playwright', 'index.mjs' ) ).href ).catch( () => ( {} ) );
for ( const channel of [ 'chrome', 'msedge', undefined ] ) {
	browser ||= await chromium?.launch( { channel } ).catch( () => null );
}
if ( ! browser || ! code ) {
	console.log( 'SKIP 7 сниппет в браузере — браузера нет' );
} else {
	const page = await browser.newPage( { viewport: { width: 1000, height: 800 } } );
	const url = `data:image/png;base64,${ ( await sharp( src ).resize( 1000 ).png().toBuffer() ).toString( 'base64' ) }`;
	const cover = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover';
	await page.setContent( `<style>body{margin:0}div{position:relative;width:500px;height:500px;overflow:hidden}</style>
		<div id="a"><img alt="" loading="lazy" src="${ url }" style="${ cover }"></div>
		<div id="b" style="background:url(${ url }) 0 0 / cover"></div>
		<div style="height:2000px"></div>
		<div id="c" style="width:1000px;height:250px"><img alt="" src="${ url }" style="position:absolute;top:-125px;left:0;width:1000px;height:500px"></div>` );
	const res = await page.evaluate( `( ${ code } )()` );
	const [ a, c ] = res.images;
	// 500 × 500 из 1000 × 500: видна середина, половина ширины.
	check( '7 img cover: видимая часть', a?.view === '1000=0.25,0,0.5,1,500', JSON.stringify( res ) );
	check( '7 первый экран с lazy — замечание', /lazy/.test( a?.note ), JSON.stringify( a ) );
	check( '7 обрезка предком с overflow', c?.view === '1000=0,0.25,1,0.5,1000', JSON.stringify( c ) );
	check( '7 ниже экрана без lazy — замечание', /lazy/.test( c?.note ), JSON.stringify( c ) );
	check( '7 фон в CSS найден', res.backgrounds.length === 1 && res.backgrounds[ 0 ].view === '1000=0,0,0.5,1,500', JSON.stringify( res.backgrounds ) );
	await browser.close();
}

rmSync( dir, { recursive: true, force: true } );
console.log( fails ? `ПРОВАЛЕНО: ${ fails }` : 'Все проверки image-crop прошли' );
process.exit( fails ? 1 : 0 );
