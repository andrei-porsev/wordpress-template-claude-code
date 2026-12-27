<?php
/**
 * Data upgrades between plugin versions.
 *
 * @package CLTM
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Runs data upgrade steps once per version. Activation hooks do not fire on update, so it also runs on plugins_loaded.
 *
 * @return void
 */
function cltm_upgrade() {
	$installed = (string) get_option( 'cltm_version', '' );

	if ( CLTM_VERSION === $installed ) {
		return;
	}

	update_option( 'cltm_version', CLTM_VERSION );
}
