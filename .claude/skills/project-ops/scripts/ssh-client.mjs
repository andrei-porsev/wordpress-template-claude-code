/**
 * SSH-подключение: конфиг (.vscode/ssh.json, пустые поля — из sftp.json), вход с лимитами connect.mjs, команды по открытому соединению.
 * Используют ssh-exec.mjs (одна команда) и recon.mjs (одно соединение на всю разведку). Пароль в stdout / stderr не пишем.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertAuthAllowed, checkKeyFile, diagnose, hostKeyError, hostVerifier, recordAuth, recordFailure } from './connect.mjs';

function readJson( path ) {
	if ( ! existsSync( path ) ) {
		return {};
	}
	let raw = JSON.parse( readFileSync( path, 'utf8' ) );
	if ( Array.isArray( raw ) ) {
		raw = raw[ 0 ] || {};
	}
	return raw;
}

function pick( ...vals ) {
	for ( const v of vals ) {
		if ( v !== undefined && v !== null && String( v ).trim() !== '' ) {
			return v;
		}
	}
	return '';
}

export function loadSshConfig( root ) {
	const ssh = readJson( join( root, '.vscode', process.env.SSH_CONFIG || 'ssh.json' ) );
	const sftp = readJson( join( root, '.vscode', process.env.SFTP_CONFIG || 'sftp.json' ) );
	const cfg = {
		host: pick( ssh.host, sftp.host ),
		port: Number( pick( ssh.port, sftp.port, 22 ) ),
		username: pick( ssh.username, sftp.username ),
		password: pick( ssh.password, sftp.password ),
		privateKeyPath: pick( ssh.privateKeyPath, sftp.privateKeyPath ),
		passphrase: pick( ssh.passphrase, sftp.passphrase ),
		cwd: pick( ssh.cwd, sftp.remotePath, '/' ),
		wpCli: pick( ssh.wpCli, 'wp' ),
		readyTimeout: Number( pick( ssh.connectTimeout, sftp.connectTimeout, 20000 ) ),
	};
	if ( ! cfg.host ) {
		throw new Error( 'Нет host — заполни .vscode/ssh.json или sftp.json и ACCESS.md.' );
	}
	if ( ! cfg.username ) {
		throw new Error( 'Нет username — заполни ssh.json / sftp.json.' );
	}
	if ( ! cfg.password && ! cfg.privateKeyPath ) {
		throw new Error( 'Нет password и нет privateKeyPath.' );
	}
	return cfg;
}

function authOpts( cfg ) {
	const opts = {
		host: cfg.host,
		port: cfg.port,
		username: cfg.username,
		readyTimeout: cfg.readyTimeout,
	};
	if ( cfg.privateKeyPath ) {
		opts.privateKey = readFileSync( cfg.privateKeyPath );
		if ( cfg.passphrase ) {
			opts.passphrase = cfg.passphrase;
		}
	} else {
		opts.password = cfg.password;
	}
	return opts;
}

export function shQuote( s ) {
	return `'${ String( s ).replace( /'/g, `'\\''` ) }'`;
}

// Проверка входа: каталог и WP-CLI.
export const SSH_PROBE = ( cfg ) => [
	'pwd',
	`if command -v ${ cfg.wpCli } >/dev/null 2>&1; then echo WP-CLI:yes; ${ cfg.wpCli } --info | head -n 5; else echo WP-CLI:no; fi`,
].join( '; ' );

// Вход; закрывает соединение вызывающий — conn.end().
export async function openSsh( root, cfg ) {
	const keyProblem = checkKeyFile( cfg );
	if ( keyProblem ) {
		throw new Error( keyProblem );
	}
	assertAuthAllowed( root, cfg );
	const { Client } = await import( 'ssh2' );
	const hk = {};
	let ready = false;
	return new Promise( ( resolve, reject ) => {
		const conn = new Client();
		conn.on( 'ready', () => {
			ready = true;
			recordAuth( root, cfg, true );
			resolve( conn );
		} );
		// Обработчик остаётся и после входа: без него обрыв связи роняет процесс.
		conn.on( 'error', ( e ) => {
			if ( hk.hostKeyChanged ) {
				reject( hostKeyError( cfg, hk ) );
				return;
			}
			// Обрыв после входа — не попытка входа.
			if ( ! ready ) {
				recordFailure( root, cfg, e );
			}
			const why = diagnose( e, cfg );
			reject( new Error( why ? `${ e.message } — ${ why }` : e.message ) );
		} );
		conn.connect( { ...authOpts( cfg ), hostVerifier: hostVerifier( root, cfg, hk ) } );
	} );
}

// Команда в каталоге сайта: { code, out, err }; code — undefined, если канал закрылся без кода выхода. timeout (мс) — прервать и отклонить.
export function execOn( conn, cfg, command, { input = null, timeout = 0 } = {} ) {
	return new Promise( ( resolve, reject ) => {
		let timer = null;
		const onLost = ( e ) => finish( () => reject( e instanceof Error ? e : new Error( 'Связь с сервером потеряна' ) ) );
		const finish = ( done ) => {
			clearTimeout( timer );
			conn.off( 'error', onLost );
			conn.off( 'close', onLost );
			done();
		};
		conn.on( 'error', onLost );
		conn.on( 'close', onLost );
		conn.exec( `cd ${ shQuote( cfg.cwd ) } && ${ command }`, ( err, stream ) => {
			if ( err ) {
				finish( () => reject( err ) );
				return;
			}
			const out = [];
			const errOut = [];
			stream.on( 'data', ( d ) => out.push( d ) );
			stream.stderr.on( 'data', ( d ) => errOut.push( d ) );
			if ( input ) {
				stream.end( input );
			}
			if ( timeout ) {
				timer = setTimeout( () => {
					stream.close();
					finish( () => reject( new Error( `Команда не ответила за ${ timeout / 1000 } с` ) ) );
				}, timeout );
			}
			stream.on( 'close', ( code ) => finish( () => {
				resolve( { code, out: Buffer.concat( out ).toString( 'utf8' ), err: Buffer.concat( errOut ).toString( 'utf8' ) } );
			} ) );
		} );
	} );
}
