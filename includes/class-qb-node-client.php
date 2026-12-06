<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Server-side HTTP client for talking to the Node service.
 *
 * The Node service only listens on loopback; this class is its only consumer.
 * It is never called directly from the browser, and the Node token never reaches the browser.
 *
 * In the new architecture, WordPress is only the 'trigger': it sends a request to the
 * Node service, which reads the database, fetches data, writes through WooCommerce REST,
 * and saves the stats. WordPress itself runs no heavy sync logic.
 */
class QB_Node_Client {

	/**
	 * Base URL of the Node service.
	 *
	 * @return string
	 */
	public static function base_url() {
		$url = defined( 'QB_NODE_API_URL' ) ? QB_NODE_API_URL : 'http://127.0.0.1:3100';
		return rtrim( $url, '/' );
	}

	/**
	 * Shared token.
	 *
	 * @return string
	 */
	public static function token() {
		return defined( 'QB_NODE_TOKEN' ) ? (string) QB_NODE_TOKEN : '';
	}

	/**
	 * Is the Node service configured?
	 *
	 * @return bool
	 */
	public static function is_configured() {
		return '' !== self::token();
	}

	/**
	 * Start a full sync in the Node service.
	 *
	 * The Node service returns 202 immediately and carries on in the background,
	 * so this call is fast and does not wait for the sync to finish.
	 *
	 * @param array $body Optional body, e.g. array( 'chunk_size' => 50 ).
	 * @return array|WP_Error
	 */
	public static function trigger_sync( array $body = array() ) {
		// A 409 means the previous sync is still running; it's not an error.
		return self::request( '/sync', $body, 20, array( 409 ) );
	}

	/**
	 * Fetch and apply the price of one product (meta box button).
	 *
	 * @param array $item
	 * @return array|WP_Error
	 */
	public static function sync_single( array $item ) {
		$data = self::request( '/sync-single', array( 'item' => $item ), 60 );
		if ( is_wp_error( $data ) ) {
			return $data;
		}

		if ( ! isset( $data['result'] ) || ! is_array( $data['result'] ) ) {
			return new WP_Error( 'qb_bad_node_response', 'پاسخ سرویس بروزرسانی قابل خواندن نبود.' );
		}

		return $data['result'];
	}

	/**
	 * Resync a single product by identifier (ID or slug).
	 *
	 * The Node service itself looks up the identifier in the database; WordPress only sends it.
	 *
	 * @param string|int $identifier
	 * @return array|WP_Error
	 */
	public static function sync_one( $identifier ) {
		$data = self::request( '/sync-one', array( 'identifier' => (string) $identifier ), 60, array( 404, 409 ) );
		if ( is_wp_error( $data ) ) {
			return $data;
		}

		if ( isset( $data['result'] ) && is_array( $data['result'] ) ) {
			return $data['result'];
		}

		if ( isset( $data['reason'] ) && 'sync_running' === $data['reason'] ) {
			return new WP_Error( 'qb_sync_running', 'الان یک بروزرسانی کامل در جریان است؛ چند دقیقه بعد دوباره امتحان کنید.' );
		}

		if ( isset( $data['reason'] ) && 'resync_running' === $data['reason'] ) {
			return new WP_Error( 'qb_resync_running', 'یک بازبررسی خطاها همین حالا در جریان است؛ چند دقیقه بعد دوباره امتحان کنید.' );
		}

		if ( isset( $data['error'] ) && 'product_not_found' === $data['error'] ) {
			return new WP_Error( 'qb_product_not_found', 'محصولی با این شناسه پیدا نشد.' );
		}

		return new WP_Error( 'qb_bad_node_response', 'پاسخ سرویس بروزرسانی قابل خواندن نبود.' );
	}

	/**
	 * Start resyncing all failed products from the last completed sync.
	 *
	 * @return true|WP_Error
	 */
	public static function sync_errors() {
		$data = self::request( '/sync-errors', array(), 30, array( 409 ) );
		if ( is_wp_error( $data ) ) {
			return $data;
		}

		if ( ! empty( $data['started'] ) ) {
			return true;
		}

		$reason = isset( $data['reason'] ) ? (string) $data['reason'] : '';
		if ( 'sync_running' === $reason ) {
			return new WP_Error( 'qb_sync_running', 'الان یک بروزرسانی کامل در جریان است؛ چند دقیقه بعد دوباره امتحان کنید.' );
		}

		return new WP_Error( 'qb_resync_locked', 'یک بازبررسی خطاها همین حالا در جریان است.' );
	}

	/**
	 * Make an HTTP call to the Node service.
	 *
	 * @param string $path
	 * @param array  $body
	 * @param int    $timeout
	 * @param int[]  $accept_codes Non-2xx codes that should be treated as valid responses.
	 * @return array|WP_Error
	 */
	private static function request( $path, array $body, $timeout, array $accept_codes = array() ) {
		$token = self::token();
		if ( '' === $token ) {
			return new WP_Error( 'qb_node_not_configured', 'رمز سرویس بروزرسانی (QB_NODE_TOKEN) در wp-config.php گذاشته نشده است.' );
		}

		$args = array(
			'timeout'     => (int) $timeout,
			'headers'     => array(
				'Content-Type'  => 'application/json',
				'Authorization' => 'Bearer ' . $token,
				'X-QB-Token'    => $token,
			),
			'body'        => wp_json_encode( $body ),
			'data_format' => 'body',
		);

		$response = wp_remote_post( self::base_url() . $path, $args );

		if ( is_wp_error( $response ) ) {
			return new WP_Error( 'qb_node_unreachable', 'به سرویس بروزرسانی وصل نشدیم: ' . $response->get_error_message() );
		}

		$code = (int) wp_remote_retrieve_response_code( $response );
		$raw  = wp_remote_retrieve_body( $response );
		$data = json_decode( $raw, true );

		if ( $code < 200 || $code >= 300 ) {
			if ( in_array( $code, $accept_codes, true ) && is_array( $data ) ) {
				return $data;
			}

			$message = ( is_array( $data ) && isset( $data['error'] ) ) ? $data['error'] : $raw;
			return new WP_Error( 'qb_node_http_' . $code, 'خطای سرویس بروزرسانی (' . $code . '): ' . wp_strip_all_tags( (string) $message ) );
		}

		if ( ! is_array( $data ) ) {
			return new WP_Error( 'qb_node_bad_json', 'پاسخ سرویس بروزرسانی قابل خواندن نبود.' );
		}

		return $data;
	}
}
