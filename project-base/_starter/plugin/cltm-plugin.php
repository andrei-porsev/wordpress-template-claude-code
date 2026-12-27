<?php
/**
 * Plugin Name:       CLTM Plugin
 * Description:       One sentence about what the plugin does.
 * Version:           0.1.0
 * Requires at least: 6.8
 * Requires PHP:      8.1
 * Author:            CLTM Author
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Update URI:        false
 * Text Domain:       cltm-plugin
 *
 * @package CLTM
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'CLTM_VERSION', '0.1.0' );
define( 'CLTM_FILE', __FILE__ );
define( 'CLTM_DIR', plugin_dir_path( __FILE__ ) );

require_once CLTM_DIR . 'includes/upgrade.php';

register_activation_hook( __FILE__, 'cltm_upgrade' );
add_action( 'plugins_loaded', 'cltm_upgrade' );
