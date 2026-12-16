/**
 * SVG: очистка, сжатие и выбор формата по весу (решение 071, правило images).
 *   node .claude/skills/project-ops/scripts/svg.mjs <исходник.svg> --width <ширина на странице, px> [--out <файл.svg>] [--animate]
 * Сравнивается то, что скачает посетитель: SVG после gzip против сжатых PNG, JPEG и WebP той же картинки в двойной плотности.
 * --animate — SVG анимируется или красится из CSS: формат остаётся SVG при любом весе, id, классы и группы сохраняются.
 * Без --out — только сравнение. Исходник не меняется.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const DPR = 2;
// Средняя разница каналов (0–255) до и после очистки: выше — картинка испорчена.
const MAX_DIFF = 1;

function parse( argv ) {
	const opts = { file: null, width: 0, out: null, animate: false };
	for ( let i = 0; i < argv.length; i++ ) {
		if ( argv[ i ] === '--animate' ) {
			opts.animate = true;
		} else if ( argv[ i ] === '--width' ) {
			opts.width = Number( argv[ ++i ] );
		} else if ( argv[ i ] === '--out' ) {
			opts.out = argv[ ++i ];
		} else if ( argv[ i ].startsWith( '--' ) || opts.file ) {
			throw new Error( `Лишний аргумент: ${ argv[ i ] }` );
		} else {
			opts.file = argv[ i ];
		}
	}
	if ( ! opts.file || ! ( opts.width > 0 ) ) {
		throw new Error( 'Команда: <исходник.svg> --width <ширина на странице, px> [--out <файл.svg>] [--animate]' );
	}
	return opts;
}

// Части SVG: комментарии, служебное, теги с атрибутами, текст.
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*>|<\/?[a-zA-Z][^\s/>]*(?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*\s*\/?>|[^<]+/g;
const ATTR = /([^\s=>/]+)\s*=\s*("[^"]*"|'[^']*')/g;
// Префиксы, нужные браузеру; остальные — данные редактора (Inkscape, Sketch, Illustrator).
const PREFIXES = [ 'xlink', 'xml', 'xmlns', 'svg' ];
const DROP_TAGS = [ 'metadata', 'script' ];
const DROP_ATTRS = [ 'version', 'baseProfile', 'enable-background', 'xml:space', 'data-name' ];
// Координаты; transform, opacity и прочее не округляются.
const COORDS = [ 'd', 'points', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'stroke-width' ];

// Меняются только цифры после точки: целая часть в path бывает склеена с флагами дуги («01.5»).
function round( value, digits ) {
	return value.replace( /\.(\d+)(?![\deE])/g, ( all, frac ) => {
		if ( frac.length <= digits ) {
			return all;
		}
		const n = Math.min( 10 ** digits - 1, Math.round( Number( '0.' + frac ) * 10 ** digits ) );
		return '.' + ( String( n ).padStart( digits, '0' ).replace( /0+$/, '' ) || '0' );
	} );
}

// Очистка без внешних пакетов: вид не меняется, результат потом сверяется по пикселям.
function cleanSvg( source, prefix, animate ) {
	const text = source.replace( /^﻿/, '' );
	const tokens = text.match( TOKEN ) || [];
	if ( tokens.join( '' ) !== text ) {
		throw new Error( 'SVG не разобран (сущности DOCTYPE или ошибка разметки) — пересохранить в редакторе как обычный SVG.' );
	}
	const box = Number( ( text.match( /viewBox\s*=\s*["']\s*\S+?[\s,]+\S+?[\s,]+([\d.]+)/ ) || [] )[ 1 ] ) || 100;
	const digits = box <= 100 ? 3 : box <= 1000 ? 2 : 1;
	const hasText = /<text\b/.test( text );
	// Стили и SMIL ссылаются на id по-своему — тогда id не трогать.
	const keepIds = animate || /<(style|animate\w*|set)\b/.test( text );
	const used = new Set( [ ...text.matchAll( /url\(\s*["']?#([^)"']+)|href\s*=\s*["']#([^"']+)/g ) ].map( ( m ) => m[ 1 ] || m[ 2 ] ) );
	for ( const m of text.matchAll( /aria-(?:labelledby|describedby)\s*=\s*["']([^"']+)/g ) ) {
		m[ 1 ].split( /\s+/ ).forEach( ( id ) => used.add( id ) );
	}

	const attribute = ( name, quoted ) => {
		const ns = name.includes( ':' ) ? name.split( ':' ) : null;
		if ( DROP_ATTRS.includes( name ) || /^on/i.test( name ) || ( ns && ( ! PREFIXES.includes( ns[ 0 ] ) || ( ns[ 0 ] === 'xmlns' && ! PREFIXES.includes( ns[ 1 ] ) ) ) ) ) {
			return '';
		}
		const q = quoted[ 0 ];
		let value = quoted.slice( 1, -1 );
		if ( COORDS.includes( name ) ) {
			value = round( value.replace( /\s+/g, ' ' ).trim(), digits );
		}
		if ( ! keepIds ) {
			if ( name === 'id' ) {
				return used.has( value ) ? ' id=' + q + prefix + '-' + value + q : '';
			}
			if ( /^aria-(labelledby|describedby)$/.test( name ) ) {
				value = value.split( /\s+/ ).map( ( id ) => prefix + '-' + id ).join( ' ' );
			}
			value = value.replace( /url\((\s*["']?)#/g, 'url($1#' + prefix + '-' );
			if ( /^(xlink:)?href$/.test( name ) ) {
				value = value.replace( /^#/, '#' + prefix + '-' );
			}
		}
		return ' ' + name + '=' + q + value + q;
	};

	let out = '';
	let skip = null;
	let depth = 0;
	let raw = false;
	for ( const token of tokens ) {
		const tag = token.match( /^<(\/?)([a-zA-Z][^\s/>]*)/ );
		const closed = token.endsWith( '/>' );
		if ( skip ) {
			if ( tag && tag[ 2 ] === skip && ! closed ) {
				depth += tag[ 1 ] ? -1 : 1;
				skip = depth ? skip : null;
			}
			continue;
		}
		if ( ! tag ) {
			if ( token.startsWith( '<![CDATA[' ) || ( ! token.startsWith( '<' ) && ( raw || hasText || token.trim() ) ) ) {
				out += token;
			}
			continue;
		}
		const name = tag[ 2 ];
		if ( DROP_TAGS.includes( name ) || ( name.includes( ':' ) && name.split( ':' )[ 0 ] !== 'svg' ) ) {
			if ( ! closed && ! tag[ 1 ] ) {
				skip = name;
				depth = 1;
			}
			continue;
		}
		if ( tag[ 1 ] ) {
			raw = false;
			out += '</' + name + '>';
			continue;
		}
		raw = name === 'style' && ! closed;
		const attrs = [ ...token.slice( tag[ 0 ].length ).matchAll( ATTR ) ].map( ( m ) => attribute( m[ 1 ], m[ 2 ] ) ).join( '' );
		out += '<' + name + attrs + ( closed ? '/>' : '>' );
	}
	// Пустые группы и пары тегов; при анимации группы остаются.
	for ( let was = ''; was !== out && ! animate; ) {
		was = out;
		out = out.replace( /<(g|defs)(?![^>]*\sid=)(?:\s[^>]*)?(?:\/>|><\/\1>)/g, '' );
	}
	out = out.replace( /<(path|circle|ellipse|rect|line|polygon|polyline|stop|use|image)((?:\s[^>]*[^/>])?)><\/\1>/g, '<$1$2/>' );
	return ( out.includes( 'xlink:href' ) ? out : out.replace( /\sxmlns:xlink=("[^"]*"|'[^']*')/, '' ) ).trim();
}

// Ссылки наружу и скрипты, которые пережили очистку.
function unsafe( svg ) {
	const found = [];
	if ( /<script|\son\w+\s*=|javascript:/i.test( svg ) ) {
		found.push( 'скрипт' );
	}
	if ( /<foreignObject/i.test( svg ) ) {
		found.push( 'foreignObject' );
	}
	if ( /(?:href\s*=\s*["']|url\(\s*["']?|@import\s+["'])\s*(?:https?:)?\/\//i.test( svg ) ) {
		found.push( 'ссылка на внешний файл' );
	}
	return found;
}

const size = ( bytes ) => ( bytes < 10240 ? `${ ( bytes / 1024 ).toFixed( 1 ) } КБ` : `${ Math.round( bytes / 1024 ) } КБ` );

async function main() {
	const opts = parse( process.argv.slice( 2 ) );
	if ( ! existsSync( opts.file ) ) {
		throw new Error( `Нет файла: ${ opts.file }` );
	}
	if ( opts.out && resolve( opts.out ) === resolve( opts.file ) ) {
		throw new Error( 'Выход совпадает с исходником: исходник не перезаписывается, задать другое имя.' );
	}
	const sharp = ( await import( 'sharp' ) ).default;
	const source = readFileSync( opts.file, 'utf8' );

	const prefix = basename( opts.file ).replace( /\.svg$/i, '' ).replace( /[^a-z0-9]+/gi, '-' ).replace( /^(?![a-z])/i, 'i' );
	const clean = cleanSvg( source, prefix, opts.animate );

	const bad = unsafe( clean );
	if ( bad.length ) {
		throw new Error( `После очистки осталось: ${ bad.join( ', ' ) } — на сайт не ставить, убрать в исходнике.` );
	}

	const target = Math.round( opts.width * DPR );
	const meta = await sharp( Buffer.from( source ) ).metadata();
	// Плотность под нужную ширину, иначе растр из мелкого viewBox мылится; 1–2400 — безопасные пределы.
	const density = Math.min( 2400, Math.max( 1, ( 72 * target ) / meta.width ) );
	const render = ( svg ) => sharp( Buffer.from( svg ), { density } ).resize( { width: target } ).toColourspace( 'srgb' ).ensureAlpha();

	const [ before, after ] = await Promise.all( [ source, clean ].map( ( s ) => render( s ).raw().toBuffer( { resolveWithObject: true } ) ) );
	let diff = before.data.length === after.data.length ? 0 : Infinity;
	for ( let i = 0; diff !== Infinity && i < before.data.length; i++ ) {
		diff += Math.abs( before.data[ i ] - after.data[ i ] );
	}
	if ( diff / before.data.length > MAX_DIFF ) {
		throw new Error( 'Очистка изменила вид картинки — взять исходник у дизайнера или чистить вручную.' );
	}

	const { isOpaque } = await sharp( after.data, { raw: after.info } ).stats();
	const rasters = {
		PNG: await render( clean ).png( { compressionLevel: 9, palette: true, quality: 90 } ).toBuffer(),
		WebP: await render( clean ).webp( { quality: 82 } ).toBuffer(),
	};
	if ( isOpaque ) {
		rasters.JPEG = await render( clean ).removeAlpha().jpeg( { quality: 82, mozjpeg: true } ).toBuffer();
	}
	const gz = gzipSync( clean, { level: 9 } ).length;
	const [ best, data ] = Object.entries( rasters ).sort( ( a, b ) => a[ 1 ].length - b[ 1 ].length )[ 0 ];
	const embedded = /<image\b[^>]*href\s*=\s*["']data:image\/(?!svg)/i.test( clean );

	console.log( `SVG: ${ size( Buffer.byteLength( source ) ) } → ${ size( Buffer.byteLength( clean ) ) } после очистки, ${ size( gz ) } по сети (gzip)` );
	console.log( `Растр после сжатия, ${ target } px: ${ Object.entries( rasters ).map( ( [ n, b ] ) => `${ n } ${ size( b.length ) }` ).join( ', ' ) }` );
	if ( embedded ) {
		console.log( 'ВНИМАНИЕ: внутри SVG растровая картинка — это фото в обёртке, масштаб и вес как у растра' );
	}
	if ( /<text\b/i.test( clean ) ) {
		console.log( 'ВНИМАНИЕ: в SVG живой текст — без шрифта вид изменится: перевести в кривые' );
	}
	const svgWins = opts.animate || gz <= data.length;
	console.log( opts.animate ? 'Брать: SVG — нужен для анимации или цвета из CSS' : `Брать: ${ svgWins ? 'SVG' : `${ best } — SVG тяжелее в ${ ( gz / data.length ).toFixed( 1 ) } раза` }` );
	if ( opts.out && ! svgWins ) {
		console.log( 'Файл SVG не записан: выгоднее растр' );
	} else if ( opts.out ) {
		mkdirSync( dirname( resolve( opts.out ) ), { recursive: true } );
		writeFileSync( opts.out, clean );
		console.log( `Файл: ${ opts.out }` );
	}
}

main().catch( ( err ) => {
	console.error( err instanceof Error ? err.message : String( err ) );
	process.exit( 1 );
} );
