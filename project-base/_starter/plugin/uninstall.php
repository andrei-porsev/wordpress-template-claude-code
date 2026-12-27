<?php
/**
 * Removes plugin data when the plugin is deleted from the admin.
 *
 * @package CLTM
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'cltm_version' );
