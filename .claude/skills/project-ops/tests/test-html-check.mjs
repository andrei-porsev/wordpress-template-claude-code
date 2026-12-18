/**
 * Проверка html-check.mjs: аргументы, чужой домен — отказ, файл вне markup/ — отказ,
 * чистая страница — код 0, ошибки вложенности и повтор id — код 1 со строкой и куском кода.
 * Нужны vnu.jar и Java (install-deps.mjs).
 * node .claude/skills/project-ops/tests/test-html-check.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join( dirname( fileURLToPath( import.meta.url ) ), '..', 'scripts', 'html-check.mjs' );
const dir = join( tmpdir(), 'wp-template-test-html-check' );
rmSync( dir, { recursive: true, force: true } );
mkdirSync( join( dir, 'markup', 'pages' ), { recursive: true } );

let fails = 0;
const check = ( name, ok, detail = '' ) => {
	console.log( `${ ok ? 'OK  ' : 'FAIL' } ${ name }${ ok ? '' : ' — ' + detail }` );
	fails += ok ? 0 : 1;
};
const run = ( ...args ) => {
	const r = spawnSync( process.execPath, [ SCRIPT, ...args ], { cwd: dir, encoding: 'utf8', timeout: 300000 } );
	return { code: r.status, out: ( r.stdout + r.stderr ).trim() };
};
const page = ( body ) => `<!DOCTYPE html>\n<html lang="ru">\n<head>\n<meta charset="utf-8">\n<title>Тест</title>\n</head>\n<body>\n${ body }\n</body>\n</html>\n`;

writeFileSync( join( dir, 'ACCESS.md' ), '- Stage / dev URL: https://stage.example.test\n' );
writeFileSync( join( dir, 'markup', 'index.html' ), page( '<main><h1>Заголовок</h1><p>Текст</p></main>' ) );
writeFileSync( join( dir, 'markup', 'pages', 'bad.html' ), page( '<p class="x"><div>блок в абзаце</div></p>\n<span id="a"></span><span id="a"></span>' ) );
writeFileSync( join( dir, 'outside.html' ), page( '<p>вне</p>' ) );

let r = run();
check( '1 без аргументов — подсказка, код 2', r.code === 2 && /Что проверять/.test( r.out ), r.out );

r = run( 'https://evil.example.com/' );
check( '2 чужой домен — отказ', r.code === 2 && /не домен проекта/.test( r.out ), r.out );

r = run( 'markup', 'outside.html' );
check( '3 файл вне markup/ — отказ', r.code === 2 && /Не \.html из markup/.test( r.out ), r.out );

r = run( 'markup', 'markup/index.html' );
check( '4 чистая страница — код 0', r.code === 0 && /✓ markup\/index\.html/.test( r.out ) && /ошибок нет \(1 стр\.\)/.test( r.out ), r.out );

r = run( 'markup' );
check( '5 весь markup/ — ошибки, код 1', r.code === 1 && /✗ markup\/pages\/bad\.html — ошибок: \d+/.test( r.out ) && /✓ markup\/index\.html/.test( r.out ), r.out );
check( '5 строка и кусок кода в отчёте', /^\s+\d+:\d+\s+\S/m.test( r.out ) && /блок в абзаце|id="a"/.test( r.out ), r.out );
check( '5 повтор id найден', /Duplicate ID/i.test( r.out ), r.out );

rmSync( dir, { recursive: true, force: true } );
console.log( fails ? `\nПровалено: ${ fails }` : '\nВсе проверки прошли.' );
process.exit( fails ? 1 : 0 );
