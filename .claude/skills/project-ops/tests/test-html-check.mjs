/**
 * Проверка html-check.mjs: без выбранного способа — вопрос человеку, выбор пишется в WP_TEMPLATE_HOME,
 * аргументы, чужой домен — отказ, файл вне markup/ — отказ.
 * Реальная проверка (vnu.jar) — только в CI (переменная CI): там setup скачивает vnu.jar во временную папку,
 * Java — системная. На машине человека тест ничего не скачивает и в W3C не ходит.
 * node .claude/skills/project-ops/tests/test-html-check.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join( dirname( fileURLToPath( import.meta.url ) ), '..', 'scripts', 'html-check.mjs' );
const dir = join( tmpdir(), 'wp-template-test-html-check' );
const home = join( dir, '.home' );
rmSync( dir, { recursive: true, force: true } );
mkdirSync( join( dir, 'markup', 'pages' ), { recursive: true } );

let fails = 0;
const check = ( name, ok, detail = '' ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }${ ok ? '' : ' — ' + detail }` );
	fails += ok ? 0 : 1;
};
const run = ( ...args ) => {
	const r = spawnSync( process.execPath, [ SCRIPT, ...args ], { cwd: dir, encoding: 'utf8', timeout: 600000, env: { ...process.env, WP_TEMPLATE_HOME: home } } );
	return { code: r.status, out: ( r.stdout + r.stderr ).trim() };
};
const page = ( body ) => `<!DOCTYPE html>\n<html lang="ru">\n<head>\n<meta charset="utf-8">\n<title>Тест</title>\n</head>\n<body>\n${ body }\n</body>\n</html>\n`;

writeFileSync( join( dir, 'ACCESS.md' ), '- Stage / dev URL: https://stage.example.test\n' );
writeFileSync( join( dir, 'markup', 'index.html' ), page( '<main><h1>Заголовок</h1><p>Текст</p></main>' ) );
writeFileSync( join( dir, 'markup', 'pages', 'bad.html' ), page( '<p class="x"><div>блок в абзаце</div></p>\n<span id="a"></span><span id="a"></span>' ) );
writeFileSync( join( dir, 'outside.html' ), page( '<p>вне</p>' ) );

let r = run();
check( '1 без аргументов — подсказка, код 2', r.code === 2 && /Что делать/.test( r.out ), r.out );

r = run( 'markup' );
check( '2 способ не выбран — вопрос человеку, код 2', r.code === 2 && /Спросить человека/.test( r.out ) && /online/.test( r.out ) && /local/.test( r.out ), r.out );

r = run( 'mode', 'ftp' );
check( '3 неизвестный способ — отказ', r.code === 2 && /online или local/.test( r.out ), r.out );

r = run( 'mode', 'online' );
check( '4 выбор online записан', r.code === 0 && /Способ: online/.test( r.out ), r.out );

r = run( 'https://evil.example.com/' );
check( '5 чужой домен — отказ', r.code === 2 && /не домен проекта/.test( r.out ), r.out );

r = run( 'markup', 'outside.html' );
check( '6 файл вне markup/ — отказ', r.code === 2 && /Не \.html из markup/.test( r.out ), r.out );

r = run( 'mode', 'local' );
check( '7 выбор local: готовность или список «после да»', /Способ: local/.test( r.out ) && ( r.code === 0 || /только после «да»/.test( r.out ) ), r.out );

if ( process.env.CI ) {
	r = run( 'setup' );
	check( '8 setup — vnu.jar скачан', r.code === 0 && /vnu\.jar:/.test( r.out ), r.out );
	r = run( 'markup', 'markup/index.html' );
	check( '9 чистая страница — код 0', r.code === 0 && /✓ markup\/index\.html/.test( r.out ), r.out );
	r = run( 'markup' );
	check( '10 весь markup/ — ошибки, код 1', r.code === 1 && /✗ markup\/pages\/bad\.html — ошибок: \d+/.test( r.out ) && /✓ markup\/index\.html/.test( r.out ), r.out );
	check( '10 строка, кусок кода, повтор id', /^\s+\d+:\d+\s+\S/m.test( r.out ) && /Duplicate ID/i.test( r.out ), r.out );
} else {
	console.log( 'SKIP 8–10 реальная проверка vnu.jar — только в CI (ничего не скачиваем на машину человека)' );
}

rmSync( dir, { recursive: true, force: true } );
console.log( fails ? `\nПровалено: ${ fails }` : '\nВсе проверки прошли.' );
process.exit( fails ? 1 : 0 );
