/**
 * Одно подключение на несколько действий подряд: файлы и команды идут по нему же, если SSH и SFTP — один аккаунт.
 * Другой аккаунт SSH — второй вход при первой команде. Обрыв — одно переподключение с повтором действия.
 * Использует хук post-edit; в stdout ничего не пишет.
 */
import { isNetError } from './connect.mjs';
import { ensureDeps, fetchFile, isFtp, loadConfig, putFile, removeFile, withClient } from './remote.mjs';
import { execOn, loadSshConfig, openSsh } from './ssh-client.mjs';

const FILE_MS = 40000;
const EXEC_MS = 20000;
const CLOSE_MS = 3000;

const isLost = ( e ) => isNetError( e ) || /no sftp connection|not connected|unexpected (end|close) event|client is closed|связь с сервером потеряна|нет ответа за/i.test( String( e?.message || e ) );

function limit( promise, ms ) {
	let timer;
	const late = new Promise( ( resolve, reject ) => {
		timer = setTimeout( () => reject( new Error( `Нет ответа за ${ ms / 1000 } с` ) ), ms );
	} );
	return Promise.race( [ promise, late ] ).finally( () => clearTimeout( timer ) );
}

// Клиент файлов, открытый до close().
function openFiles( cfg ) {
	return new Promise( ( resolve, reject ) => {
		let release;
		const held = new Promise( ( r ) => {
			release = r;
		} );
		const done = withClient( cfg, ( api ) => {
			resolve( {
				api,
				close: () => {
					release();
					// Мёртвая связь не должна держать процесс.
					return limit( done, CLOSE_MS ).catch( () => api.conn?.destroy() );
				},
			} );
			return held;
		} );
		done.catch( reject );
	} );
}

// Конфиг SSH; null — SSH не настроен. У FTP без своего порта SSH взялся бы порт FTP.
function sshConfig( root, cfg ) {
	try {
		const ssh = loadSshConfig( root );
		return isFtp( cfg ) && ssh.host === cfg.host && ssh.port === Number( cfg.port || 21 ) ? null : ssh;
	} catch {
		return null;
	}
}

export async function openServer( root ) {
	ensureDeps();
	const cfg = loadConfig( root );
	let ssh = sshConfig( root, cfg );
	let files = await openFiles( cfg );
	let own = null;
	let retried = false;
	const shared = () => files.api.conn && ssh.host === cfg.host && ssh.port === Number( cfg.port || 22 ) && ssh.username === cfg.username;

	const run = async ( action ) => {
		try {
			return await action();
		} catch ( e ) {
			if ( retried || ! isLost( e ) ) {
				throw e;
			}
			retried = true;
			own?.end();
			own = null;
			await files.close();
			files = await openFiles( cfg );
			return action();
		}
	};

	return {
		// false — файла на сервере нет.
		fetch: ( rel, out ) => run( () => limit( fetchFile( files.api, cfg, rel, out ), FILE_MS ) ),
		put: ( local, rel ) => run( () => limit( putFile( files.api, cfg, root, local, rel ), FILE_MS ) ),
		remove: ( rel ) => run( () => limit( removeFile( files.api, cfg, root, rel ), FILE_MS ) ),
		// { code, out, err }; null — SSH нет или команды не выполняются. Только чтение: при обрыве команда повторяется.
		async exec( command ) {
			if ( ! ssh ) {
				return null;
			}
			try {
				return await run( async () => {
					if ( ! shared() ) {
						own = own || await openSsh( root, ssh );
					}
					return limit( execOn( own || files.api.conn, ssh, command, { timeout: EXEC_MS } ), EXEC_MS + 5000 );
				} );
			} catch {
				ssh = null;
				return null;
			}
		},
		async close() {
			own?.end();
			await files.close();
			own?.destroy();
		},
	};
}
