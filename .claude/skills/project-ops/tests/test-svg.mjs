/**
 * Проверка svg.mjs: иконка остаётся SVG, тяжёлый SVG проигрывает растру, --animate оставляет SVG и id,
 * скрипты вычищаются, внешние ссылки — отказ, растр внутри SVG замечен, исходник цел.
 * node .claude/skills/project-ops/tests/test-svg.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join( dirname( fileURLToPath( import.meta.url ) ), '..', 'scripts', 'svg.mjs' );
const dir = join( tmpdir(), 'wp-template-test-svg' );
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
const file = ( name, body, head = '' ) => {
	const path = join( dir, name );
	writeFileSync( path, `<?xml version="1.0"?>\n<!-- Generator: Test -->\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"${ head }>\n${ body }\n</svg>` );
	return path;
};
const out = ( name ) => join( dir, 'out', name );

const icon = file( 'icon.svg', '<metadata>editor</metadata><g id="wheel"><circle id="rim" cx="50" cy="50" r="40" fill="#123456"/></g><g id="dot"><circle cx="50" cy="50" r="10" fill="#ffffff"/></g>' );
const original = readFileSync( icon, 'utf8' );
let r = run( icon, '--width', '400', '--out', out( 'icon.svg' ) );
check( '1 простая иконка — SVG', r.code === 0 && /Брать: SVG/.test( r.out ) && existsSync( out( 'icon.svg' ) ), r.out );
const clean = existsSync( out( 'icon.svg' ) ) ? readFileSync( out( 'icon.svg' ), 'utf8' ) : '';
check( '1 мусор убран, viewBox на месте', ! /metadata|Generator|<\?xml/.test( clean ) && /viewBox="0 0 100 100"/.test( clean ), clean );
check( '1 исходник не изменён', readFileSync( icon, 'utf8' ) === original );

// Тысячи случайных мелких фигур: вектор тяжелее растра маленького размера.
let seed = 7;
const rnd = ( n ) => ( seed = ( seed * 16807 ) % 2147483647 ) % n;
const noise = Array.from( { length: 5000 }, () => `<circle cx="${ rnd( 10000 ) / 100 }" cy="${ rnd( 10000 ) / 100 }" r="${ rnd( 300 ) / 100 }" fill="rgb(${ rnd( 256 ) },${ rnd( 256 ) },${ rnd( 256 ) })"/>` ).join( '\n' );
const heavy = file( 'heavy.svg', noise );
r = run( heavy, '--width', '60', '--out', out( 'heavy.svg' ) );
check( '2 тяжёлый SVG — растр, файл не записан', /Брать: (PNG|WebP|JPEG) — SVG тяжелее/.test( r.out ) && ! existsSync( out( 'heavy.svg' ) ), r.out );
r = run( heavy, '--width', '60', '--out', out( 'heavy.svg' ), '--animate' );
check( '2 --animate — SVG при любом весе', /Брать: SVG — нужен для анимации/.test( r.out ) && existsSync( out( 'heavy.svg' ) ), r.out );

r = run( icon, '--width', '400', '--out', out( 'anim.svg' ), '--animate' );
const anim = existsSync( out( 'anim.svg' ) ) ? readFileSync( out( 'anim.svg' ), 'utf8' ) : '';
check( '3 --animate сохраняет id и группы', /<g id="wheel">/.test( anim ) && /id="rim"/.test( anim ) && /id="dot"/.test( anim ) && /<circle/.test( anim ), anim );

r = run( file( 'script.svg', '<script>alert(1)</script><rect width="50" height="50" onclick="alert(1)"/>' ), '--width', '100', '--out', out( 'script.svg' ) );
check( '4 скрипт вычищен', r.code === 0 && ! /script|onclick|alert/.test( readFileSync( out( 'script.svg' ), 'utf8' ) ), r.out );
r = run( file( 'ext.svg', '<rect width="50" height="50"/><image width="10" height="10" xlink:href="https://example.com/a.png"/>' ), '--width', '100', '--out', out( 'ext.svg' ) );
check( '4 внешняя ссылка — отказ', r.code === 1 && /внешний файл/.test( r.out ) && ! existsSync( out( 'ext.svg' ) ), r.out );
const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
r = run( file( 'photo.svg', `<image width="100" height="100" xlink:href="data:image/png;base64,${ dot }"/>` ), '--width', '100' );
check( '5 растр внутри SVG — замечание', /внутри SVG растровая картинка/.test( r.out ), r.out );

// Экспорт редактора: чужие пространства имён, длинные дроби, флаги дуги слитно с числом, градиент по id.
const editor = file( 'Editor file.svg', '<sodipodi:namedview id="v"><inkscape:grid/></sodipodi:namedview><defs><linearGradient id="a"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><g id="Layer_1" inkscape:label="Layer"><path id="p" d="M10.123456 10.0004.5 L90.98765 50 A20.55555 20.55555 0 0150.99996 90z" fill="url(#a)"/></g><g></g>', ' xmlns:sodipodi="http://s" xmlns:inkscape="http://i"' );
r = run( editor, '--width', '200', '--out', out( 'editor.svg' ) );
const ed = existsSync( out( 'editor.svg' ) ) ? readFileSync( out( 'editor.svg' ), 'utf8' ) : r.out;
check( '7 данные редактора и пустые группы убраны', ! /sodipodi|inkscape|Layer|<g><\/g>|id="p"/.test( ed ), ed );
check( '7 id градиента с префиксом файла, ссылка совпадает', /id="Editor-file-a"/.test( ed ) && /url\(#Editor-file-a\)/.test( ed ), ed );
check( '7 округление не склеивает числа', /M10\.123 10\.0\.5 L90\.988/.test( ed ) && /0 0150\.999 90z/.test( ed ), ed );
r = run( join( dir, 'entity.svg' ), '--width', '10' );
check( '7 нет файла — понятный отказ', r.code === 1 && /Нет файла/.test( r.out ), r.out );

r = run( icon, '--width', '400', '--out', icon );
check( '6 исходник не перезаписывается', r.code === 1 && readFileSync( icon, 'utf8' ) === original, r.out );
r = run( icon );
check( '6 без --width — подсказка', r.code === 1 && /Команда/.test( r.out ), r.out );

rmSync( dir, { recursive: true, force: true } );
console.log( fails ? `ПРОВАЛЕНО: ${ fails }` : 'Все проверки svg прошли' );
process.exit( fails ? 1 : 0 );
