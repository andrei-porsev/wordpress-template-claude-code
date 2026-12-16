/**
 * Обрезка картинок под вёрстку (решение 071, правило images): общая видимая область по всем ширинам + запас на движение.
 *   node .claude/skills/project-ops/scripts/image-crop.mjs plan <исходник> --view <вид> [--view <вид> …] [--shift <x>,<y>] [--zoom <n>]
 *   node .claude/skills/project-ops/scripts/image-crop.mjs cut  <исходник> --view <вид> … --out <папка/имя> [--format webp|avif] [--quality <n>] [--widths 640,960,1440]
 * Вид — строка из сниппета правила images: <ширина окна>=<x>,<y>,<w>,<h>,<css>,
 *   где x, y, w, h — видимая часть в долях исходника (0–1), css — ширина этой части на странице в px.
 * --shift — сдвиг картинки при параллаксе в каждую сторону, CSS px; --zoom — наибольший масштаб в анимации (1.08).
 * --dpr — плотность экрана: по умолчанию 2 для окна до 1440, 1 для шире; --max — предел ширины файла (2560: больше WordPress уменьшает сам).
 * Исходник не меняется и не перезаписывается.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const QUALITY = { webp: 82, avif: 60 };
const MAX_WIDTH = 2560;
// Масштаб после обрезки отличается меньше чем на 1% — глазом не видно.
const SCALE_TOLERANCE = 0.01;
// Общая область больше самой крупной отдельной в 1.3 раза — телефону и десктопу выгоднее свои кадры.
const SPLIT_RATIO = 1.3;

// Разбор аргументов: --view повторяется, остальные флаги — с одним значением.
function parse( argv ) {
	const opts = { views: [], positional: [] };
	const known = [ 'shift', 'zoom', 'dpr', 'max', 'out', 'format', 'quality', 'widths' ];
	for ( let i = 0; i < argv.length; i++ ) {
		if ( ! argv[ i ].startsWith( '--' ) ) {
			opts.positional.push( argv[ i ] );
			continue;
		}
		const name = argv[ i ].slice( 2 );
		const value = argv[ ++i ];
		if ( value === undefined || ( name !== 'view' && ! known.includes( name ) ) ) {
			throw new Error( value === undefined ? `Нет значения у --${ name }` : `Неизвестный флаг --${ name }` );
		}
		if ( name === 'view' ) {
			opts.views.push( value );
		} else {
			opts[ name ] = value;
		}
	}
	return opts;
}

function positive( value, name ) {
	const n = Number( value );
	if ( ! Number.isFinite( n ) || n <= 0 ) {
		throw new Error( `--${ name }: нужно число больше 0, получено «${ value }»` );
	}
	return n;
}

function parseView( text, W, H ) {
	const m = text.match( /^(\d+)=([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)$/ );
	const [ width, x, y, w, h, css ] = m ? m.slice( 1 ).map( Number ) : [];
	if ( ! m || ! ( w > 0 && h > 0 && css > 0 ) || x + w > 1.001 || y + h > 1.001 ) {
		throw new Error( `--view «${ text }»: формат <ширина окна>=<x>,<y>,<w>,<h>,<css>, доли 0–1 внутри картинки` );
	}
	// Масштаб показа: CSS px на один px исходника.
	return { width, x: x * W, y: y * H, w: w * W, h: h * H, scale: css / ( w * W ) };
}

// Видимая часть плюс сдвиг параллакса, в px исходника; за край картинки не выходит.
function withShift( view, shift, W, H ) {
	const dx = shift[ 0 ] / view.scale;
	const dy = shift[ 1 ] / view.scale;
	const x0 = Math.max( 0, view.x - dx );
	const y0 = Math.max( 0, view.y - dy );
	const x1 = Math.min( W, view.x + view.w + dx );
	const y1 = Math.min( H, view.y + view.h + dy );
	// Полпикселя — округление долей в сниппете, а не нехватка.
	const short = view.x - dx < -0.5 || view.y - dy < -0.5 || view.x + view.w + dx > W + 0.5 || view.y + view.h + dy > H + 0.5;
	return { ...view, x: x0, y: y0, w: x1 - x0, h: y1 - y0, short };
}

function union( views, W, H ) {
	const x = Math.max( 0, Math.floor( Math.min( ...views.map( ( v ) => v.x ) ) + 0.01 ) );
	const y = Math.max( 0, Math.floor( Math.min( ...views.map( ( v ) => v.y ) ) + 0.01 ) );
	const right = Math.min( W, Math.ceil( Math.max( ...views.map( ( v ) => v.x + v.w ) ) - 0.01 ) );
	const bottom = Math.min( H, Math.ceil( Math.max( ...views.map( ( v ) => v.y + v.h ) ) - 0.01 ) );
	return { x, y, w: right - x, h: bottom - y };
}

// Как обрезанный кадр ляжет в тот же блок при object-fit: cover: масштаб и object-position.
function fit( view, crop ) {
	const boxW = view.w * view.scale;
	const boxH = view.h * view.scale;
	const scale = Math.max( boxW / crop.w, boxH / crop.h );
	const pos = ( center, start, size, box ) => {
		const free = size - box / scale;
		return free < 0.5 ? 50 : Math.round( Math.min( 1, Math.max( 0, ( center - start - box / scale / 2 ) / free ) ) * 1000 ) / 10;
	};
	return {
		scale,
		ratio: scale / view.scale,
		x: pos( view.x + view.w / 2, crop.x, crop.w, boxW ),
		y: pos( view.y + view.h / 2, crop.y, crop.h, boxH ),
	};
}

const kb = ( bytes ) => `${ Math.round( bytes / 1024 ) } КБ`;
const rect = ( r ) => `${ r.w } × ${ r.h } от ${ r.x }, ${ r.y }`;

async function main() {
	const [ cmd, ...rest ] = process.argv.slice( 2 );
	const opts = parse( rest );
	const file = opts.positional[ 0 ];
	if ( ! [ 'plan', 'cut' ].includes( cmd ) || ! file || ! opts.views.length ) {
		throw new Error( 'Команда: plan | cut <исходник> --view <ширина>=<x>,<y>,<w>,<h>,<css> … [--shift x,y] [--zoom n] [--out <папка/имя>] [--format webp|avif] [--widths …]' );
	}
	if ( ! existsSync( file ) ) {
		throw new Error( `Нет файла: ${ file }` );
	}
	const sharp = ( await import( 'sharp' ) ).default;
	const meta = await sharp( file ).metadata();
	if ( meta.format === 'svg' || ( meta.pages || 1 ) > 1 ) {
		throw new Error( 'SVG и анимация не обрезаются: SVG — правкой viewBox, анимация — видео.' );
	}
	// Поворот из EXIF: браузер показывает картинку уже повёрнутой, доли — от неё.
	const turned = ( meta.orientation || 1 ) >= 5;
	const W = turned ? meta.height : meta.width;
	const H = turned ? meta.width : meta.height;

	const shift = ( opts.shift || '0,0' ).split( ',' ).map( Number );
	if ( shift.length !== 2 || shift.some( ( n ) => ! Number.isFinite( n ) || n < 0 ) ) {
		throw new Error( '--shift: два числа через запятую, CSS px: 0,60' );
	}
	const zoom = positive( opts.zoom || 1, 'zoom' );
	const max = positive( opts.max || MAX_WIDTH, 'max' );
	const dprOf = ( width ) => ( opts.dpr ? positive( opts.dpr, 'dpr' ) : width <= 1440 ? 2 : 1 );

	const views = opts.views.map( ( v ) => withShift( parseView( v, W, H ), shift, W, H ) );
	const crop = union( views, W, H );
	const fits = views.map( ( v ) => ( { view: v, ...fit( v, crop ) } ) );
	// Ширина файла: самый требовательный вид, но не больше исходника и предела.
	const need = Math.ceil( Math.max( ...fits.map( ( f ) => crop.w * f.scale * zoom * dprOf( f.view.width ) ) ) - 0.01 );
	const target = Math.min( need, crop.w, max );

	const share = ( ( crop.w * crop.h ) / ( W * H ) ) * 100;
	console.log( `Исходник: ${ W } × ${ H }, ${ kb( statSync( file ).size ) }` );
	console.log( `Нужная область: ${ rect( crop ) } — ${ share.toFixed( 0 ) }% площади${ share > 95 ? ', обрезать почти нечего' : '' }` );
	console.log( `Ширина файла: ${ target } px (нужно ${ need })` );
	if ( crop.w < need ) {
		console.log( `ВНИМАНИЕ: исходника не хватает — ${ crop.w } px вместо ${ need }, на чётких экранах будет мягко: попросить исходник крупнее` );
	}
	if ( views.some( ( v ) => v.short ) ) {
		console.log( 'ВНИМАНИЕ: на сдвиг параллакса не хватает картинки — уменьшить сдвиг или взять исходник с запасом' );
	}
	console.log( 'После обрезки (object-fit: cover, блок = видимая часть + сдвиг):' );
	for ( const f of fits ) {
		const same = Math.abs( f.ratio - 1 ) <= SCALE_TOLERANCE;
		console.log( `  ${ f.view.width }: object-position: ${ f.x }% ${ f.y }%${ same ? '' : ` — масштаб ${ ( f.ratio * 100 ).toFixed( 0 ) }% от прежнего, кадр изменится: сверить` }` );
	}

	// Вертикальные и горизонтальные виды тянут область в разные стороны — выгоднее два кадра.
	const tall = views.filter( ( v ) => v.w < v.h );
	const wide = views.filter( ( v ) => v.w >= v.h );
	if ( tall.length && wide.length ) {
		const parts = [ union( tall, W, H ), union( wide, W, H ) ];
		const biggest = Math.max( ...parts.map( ( p ) => p.w * p.h ) );
		if ( crop.w * crop.h > biggest * SPLIT_RATIO ) {
			console.log( `Выгоднее два кадра (<picture>): вертикальный ${ rect( parts[ 0 ] ) } — виды ${ tall.map( ( v ) => v.width ).join( ', ' ) }; горизонтальный ${ rect( parts[ 1 ] ) } — виды ${ wide.map( ( v ) => v.width ).join( ', ' ) }` );
		}
	}
	if ( cmd === 'plan' ) {
		return;
	}

	const format = opts.format || 'webp';
	if ( ! opts.out || ! QUALITY[ format ] ) {
		throw new Error( opts.out ? '--format: webp или avif' : 'cut: нужен --out <папка/имя без расширения>' );
	}
	const quality = opts.quality ? positive( opts.quality, 'quality' ) : QUALITY[ format ];
	const widths = opts.widths
		? [ ...new Set( opts.widths.split( ',' ).map( ( w ) => Math.min( positive( w, 'widths' ), target ) ) ) ].sort( ( a, b ) => a - b )
		: [ target ];
	mkdirSync( dirname( resolve( opts.out ) ), { recursive: true } );
	console.log( 'Файлы:' );
	for ( const width of widths ) {
		const out = `${ opts.out }${ opts.widths ? `-${ width }` : '' }.${ format }`;
		if ( resolve( out ) === resolve( file ) ) {
			throw new Error( 'Выход совпадает с исходником: исходник не перезаписывается, задать другое имя.' );
		}
		const info = await sharp( file )
			.rotate()
			.extract( { left: crop.x, top: crop.y, width: crop.w, height: crop.h } )
			.resize( { width } )
			.toFormat( format, { quality } )
			.toFile( out );
		console.log( `  ${ out } — ${ info.width } × ${ info.height }, ${ kb( info.size ) }` );
	}
}

main().catch( ( err ) => {
	console.error( err instanceof Error ? err.message : String( err ) );
	process.exit( 1 );
} );
