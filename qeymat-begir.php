<?php
/**
 * Plugin Name: قیمت گیر
 * Plugin URI: https://www.yousoffatomi.ir
 * Description:بروزرسانی قیمت محصولات از سایت های دیگر (باسلام/دیجی فای /پخش فهیم / سازیتو) 
 * Version: 2.0.0
 * Author: یوسف فاطومی
 * Author URI: https://www.yousoffatomi.ir
 * Text Domain: qeymat-gir
 * Requires at least: 6.0
 * WC requires at least: 8.0
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'QB_VERSION', '2.0.0' );
define( 'QB_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'QB_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

require_once QB_PLUGIN_DIR . 'includes/class-qb-log.php';
require_once QB_PLUGIN_DIR . 'includes/class-qb-node-client.php';
require_once QB_PLUGIN_DIR . 'includes/class-qb-sync-service.php';
require_once QB_PLUGIN_DIR . 'includes/class-qb-rest.php';
require_once QB_PLUGIN_DIR . 'includes/class-qb-admin.php';

/**
 * List of the plugin's meta keys (identical to the previous version).
 *
 * @return string[]
 */
function qb_meta_keys() {
	return array(
		'_yf_qeymat_store_type',
		'_yf_qeymat_store_url',
		'_yf_qeymat_product_id',
		'_yf_qeymat_porsant',
		'_yf_qeymat_porsant_type',
		'_yf_qeymat_store_name',
		'_yf_qeymat_last_update',
	);
}

/**
 * Persian label for a store type.
 *
 * @param string $type
 * @return string
 */
function qb_store_type_label( $type ) {
	if ( 'basalam' === $type ) {
		return 'با سلام';
	}
	if ( 'digify' === $type ) {
		return 'دیجی فای';
	}
	if ( 'pakhshefahim' === $type ) {
		return 'پخش فهیم';
	}
	if ( 'sazito' === $type ) {
		return 'سازیتو';
	}
	return $type;
}

/**
 * Default store name for single-brand marketplaces.
 *
 * @param string $type Store type.
 * @return string Default name, or an empty string.
 */
function qb_default_store_name( $type ) {
	return 'pakhshefahim' === $type ? 'پخش فهیم' : '';
}

/**
 * Sanitize the Sazito product ID field without losing %XX sequences in URLs.
 *
 * WordPress's sanitize_text_field strips percent-encoded sequences such as %D8%BB.
 * This helper preserves them by temporarily replacing the % sign.
 *
 * @param string $value
 * @return string
 */
function qb_sanitize_sazito_product_id( $value ) {
	$value = (string) $value;
	if ( false === strpos( $value, '%' ) ) {
		return sanitize_text_field( $value );
	}

	$token = '__QBPCT__';
	return str_replace( $token, '%', sanitize_text_field( str_replace( '%', $token, $value ) ) );
}

/**
 * Convert a full Sazito product URL or slug to a numeric ID.
 *
 * Sazito neither puts the ID in the URL nor shows it on the page, but the HTML
 * product page carries it in window.__PRELOADED_STATE__. A numeric value is
 * returned as-is; if extraction fails, the original value is kept.
 *
 * @param string $store_url Store site URL.
 * @param string $value     Full URL, slug, or numeric product ID.
 * @return string Numeric ID, or the original input if it cannot be resolved.
 */
function qb_resolve_sazito_product_id( $store_url, $value ) {
	$value = trim( (string) $value );
	if ( '' === $value || ctype_digit( $value ) ) {
		return $value;
	}

	$path  = $value;
	$parts = wp_parse_url( $value );
	if ( is_array( $parts ) && isset( $parts['path'] ) ) {
		$path = $parts['path'];
	}

	$slug = trim( rawurldecode( $path ), '/' );
	$slug = trim( (string) preg_replace( '#^product/#i', '', $slug ), '/' );
	if ( '' === $slug ) {
		return $value;
	}

	$base = rtrim( trim( (string) $store_url ), '/' );
	if ( '' === $base ) {
		return $value;
	}
	if ( 0 !== stripos( $base, 'http://' ) && 0 !== stripos( $base, 'https://' ) ) {
		$base = 'https://' . $base;
	}

	$response = wp_remote_get(
		$base . '/product/' . rawurlencode( $slug ),
		array(
			'timeout' => 10,
			'headers' => array( 'Accept' => 'text/html' ),
		)
	);

	if ( is_wp_error( $response ) || 200 !== (int) wp_remote_retrieve_response_code( $response ) ) {
		return $value;
	}

	$html = (string) wp_remote_retrieve_body( $response );
	if ( preg_match( '/"entity_name"\s*:\s*"product"\s*,\s*"entity_id"\s*:\s*(\d+)/', $html, $matches ) ) {
		return $matches[1];
	}
	if ( preg_match( '/"themePageEntityId"\s*:\s*(\d+)/', $html, $matches ) ) {
		return $matches[1];
	}

	return $value;
}

/**
 * Convert a Gregorian date to Jalali.
 *
 * @param int $gy Gregorian year.
 * @param int $gm Gregorian month (1 to 12).
 * @param int $gd Gregorian day.
 * @return int[] Jalali [year, month, day].
 */
function qb_gregorian_to_jalali( $gy, $gm, $gd ) {
	$g_d_m = array( 0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334 );
	$gy2   = ( $gm > 2 ) ? ( $gy + 1 ) : $gy;
	$days  = 355666 + ( 365 * $gy ) + (int) ( ( $gy2 + 3 ) / 4 ) - (int) ( ( $gy2 + 99 ) / 100 ) + (int) ( ( $gy2 + 399 ) / 400 ) + $gd + $g_d_m[ $gm - 1 ];
	$jy    = -1595 + ( 33 * (int) ( $days / 12053 ) );
	$days %= 12053;
	$jy   += 4 * (int) ( $days / 1461 );
	$days %= 1461;
	if ( $days > 365 ) {
		$jy  += (int) ( ( $days - 1 ) / 365 );
		$days = ( $days - 1 ) % 365;
	}
	if ( $days < 186 ) {
		$jm = 1 + (int) ( $days / 31 );
		$jd = 1 + ( $days % 31 );
	} else {
		$jm = 7 + (int) ( ( $days - 186 ) / 30 );
		$jd = 1 + ( ( $days - 186 ) % 30 );
	}

	return array( $jy, $jm, $jd );
}

/**
 * Display a date/time in the Solar Hijri calendar with Latin digits (Y/m/d H:i).
 *
 * The input can be a timestamp or a MySQL string in site time. If WP-Parsidate
 * is active, conversion is left to it to avoid converting twice.
 *
 * @param int|string $value     Unix timestamp or 'Y-m-d H:i:s'.
 * @param bool       $with_time Whether to include the time in the output.
 * @return string
 */
function qb_datetime_shamsi( $value, $with_time = true ) {
	$timestamp = null;

	if ( is_int( $value ) || ( is_string( $value ) && '' !== $value && ctype_digit( $value ) ) ) {
		$timestamp = (int) $value;
	}

	if ( null !== $timestamp && $timestamp > 0 ) {
		$dt = date_create( '@' . $timestamp );
		if ( $dt ) {
			$dt->setTimezone( wp_timezone() );
		}
	} else {
		$dt = date_create( (string) $value, wp_timezone() );
	}

	if ( ! $dt ) {
		return '';
	}

	if ( function_exists( 'jdate' ) ) {
		// The last 'en' argument keeps Latin digits (wp-parsidate).
		return jdate( $with_time ? 'Y/m/d H:i' : 'Y/m/d', $dt->getTimestamp(), '', 'en' );
	}

	list( $jy, $jm, $jd ) = qb_gregorian_to_jalali( (int) $dt->format( 'Y' ), (int) $dt->format( 'n' ), (int) $dt->format( 'j' ) );

	$out = sprintf( '%04d/%02d/%02d', $jy, $jm, $jd );
	if ( $with_time ) {
		$out .= ' ' . $dt->format( 'H:i' );
	}

	return $out;
}

/**
 * Convert a MySQL date string in site time to a real Unix timestamp.
 *
 * WordPress sets PHP's default timezone to UTC, so the site timezone must be applied
 * explicitly during parsing, otherwise the result is off by the site offset.
 *
 * @param string $mysql_date 'Y-m-d H:i:s' in site time.
 * @return int Timestamp, or 0 if invalid.
 */
function qb_mysql_to_timestamp( $mysql_date ) {
	$mysql_date = (string) $mysql_date;
	if ( '' === $mysql_date ) {
		return 0;
	}

	$dt = date_create( $mysql_date, wp_timezone() );
	if ( ! $dt ) {
		return 0;
	}

	return (int) $dt->getTimestamp();
}

class YF_Qeymat_Begir {
	/** @var YF_Qeymat_Begir|null */
	private static $instance = null;

	public static function get_instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	private function __construct() {
		register_activation_hook( __FILE__, array( $this, 'activate' ) );
		register_deactivation_hook( __FILE__, array( $this, 'deactivate' ) );
		add_action( 'plugins_loaded', array( $this, 'init' ) );
	}

	public function init() {
		if ( ! class_exists( 'WooCommerce' ) ) {
			return;
		}

		// Create/update the log table.
		if ( get_option( 'qb_db_version' ) !== QB_VERSION ) {
			QB_Log::install();
			update_option( 'qb_db_version', QB_VERSION );
		}

		new QB_Admin();
		new QB_REST();
	}

	public function activate() {
		// Remove the old plugin's cron and Action Scheduler actions.
		wp_clear_scheduled_hook( 'qb_twicedaily_sync_event' );
		if ( function_exists( 'as_unschedule_all_actions' ) ) {
			as_unschedule_all_actions( '', array(), 'yf_qeymat_sync_group' );
		}

		QB_Log::install();
		update_option( 'qb_db_version', QB_VERSION );
	}

	public function deactivate() {
		wp_clear_scheduled_hook( 'qb_twicedaily_sync_event' );
		if ( function_exists( 'as_unschedule_all_actions' ) ) {
			as_unschedule_all_actions( '', array(), 'yf_qeymat_sync_group' );
		}
	}
}

YF_Qeymat_Begir::get_instance();
