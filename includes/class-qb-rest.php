<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The plugin's custom REST routes.
 *
 * - POST qeymat/v1/sync       : cPanel cron entry point; only triggers the Node service.
 * - POST qeymat/v1/tick       : old cron name; same behavior (kept for existing cron jobs).
 * - POST qeymat/v1/get-price  : Meta box button; guarded by nonce + capability.
 */
class QB_REST {

	public function __construct() {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes() {
		$sync_args = array(
			'limit' => array(
				'type'              => 'integer',
				'required'          => false,
				'sanitize_callback' => 'absint',
			),
		);

		register_rest_route(
			'qeymat/v1',
			'/sync',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'handle_sync' ),
				'permission_callback' => array( $this, 'check_token' ),
				'args'                => $sync_args,
			)
		);

		// Old name; kept so existing cron jobs don't break.
		register_rest_route(
			'qeymat/v1',
			'/tick',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'handle_sync' ),
				'permission_callback' => array( $this, 'check_token' ),
				'args'                => $sync_args,
			)
		);

		register_rest_route(
			'qeymat/v1',
			'/get-price',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'handle_get_price' ),
				'permission_callback' => array( $this, 'check_admin' ),
			)
		);
	}

	/**
	 * Check the shared token for the cron route.
	 *
	 * @param WP_REST_Request $request
	 * @return true|WP_Error
	 */
	public function check_token( $request ) {
		$expected = defined( 'QB_NODE_TOKEN' ) ? (string) QB_NODE_TOKEN : '';
		if ( '' === $expected ) {
			return new WP_Error( 'qb_token_not_configured', 'رمز سرویس بروزرسانی (QB_NODE_TOKEN) در wp-config.php گذاشته نشده است.', array( 'status' => 500 ) );
		}

		$provided = $request->get_header( 'x_qb_token' );

		if ( ! $provided ) {
			$auth = (string) $request->get_header( 'authorization' );
			if ( 0 === stripos( $auth, 'Bearer ' ) ) {
				$provided = substr( $auth, 7 );
			}
		}

		if ( ! $provided ) {
			$provided = (string) $request->get_param( 'token' );
		}

		if ( '' === (string) $provided || ! hash_equals( $expected, (string) $provided ) ) {
			return new WP_Error( 'qb_forbidden', 'رمز دسترسی درست نیست.', array( 'status' => 403 ) );
		}

		return true;
	}

	/**
	 * Check admin access for the meta box button.
	 *
	 * @param WP_REST_Request $request
	 * @return true|WP_Error
	 */
	public function check_admin( $request ) {
		if ( ! is_user_logged_in() ) {
			return new WP_Error( 'qb_unauthenticated', 'برای این کار باید وارد شوید.', array( 'status' => 401 ) );
		}

		if ( ! current_user_can( 'edit_products' ) ) {
			return new WP_Error( 'qb_forbidden', 'شما دسترسی لازم برای این کار را ندارید.', array( 'status' => 403 ) );
		}

		return true;
	}

	/**
	 * Sync trigger: sends a request to the Node service and returns immediately.
	 *
	 * The Node service reads the database, fetches data, and writes through WooCommerce REST.
	 *
	 * @param WP_REST_Request $request
	 * @return WP_REST_Response|WP_Error
	 */
	public function handle_sync( $request ) {
		$body = array();
		$limit = $request->get_param( 'limit' );
		if ( $limit ) {
			$body['chunk_size'] = max( 1, absint( $limit ) );
		}

		$result = QB_Node_Client::trigger_sync( $body );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		return rest_ensure_response( $result );
	}

	/**
	 * Fetch the price of one product from the meta box button.
	 *
	 * Connection metadata is saved in WordPress, but fetching and writing to the product are
	 * done by the Node service (the only writer of price and stock).
	 *
	 * @param WP_REST_Request $request
	 * @return WP_REST_Response|WP_Error
	 */
	public function handle_get_price( $request ) {
		$post_id = absint( $request->get_param( 'post_id' ) );
		if ( ! $post_id || 'product' !== get_post_type( $post_id ) ) {
			return new WP_Error( 'qb_invalid_product', 'شناسهٔ محصول نامعتبر است.', array( 'status' => 400 ) );
		}

		if ( ! current_user_can( 'edit_product', $post_id ) ) {
			return new WP_Error( 'qb_forbidden', 'شما دسترسی لازم برای ویرایش این محصول را ندارید.', array( 'status' => 403 ) );
		}

		$fields = array(
			'store_type'   => sanitize_text_field( (string) $request->get_param( 'store_type' ) ),
			'store_url'    => esc_url_raw( (string) $request->get_param( 'store_url' ) ),
			'ext_id'       => sanitize_text_field( (string) $request->get_param( 'ext_id' ) ),
			'porsant'      => (string) floatval( $request->get_param( 'porsant' ) ),
			'porsant_type' => 'sub' === $request->get_param( 'porsant_type' ) ? 'sub' : 'add',
			'store_name'   => sanitize_text_field( (string) $request->get_param( 'store_name' ) ),
		);

		//sanitize_text_field strips %XX sequences from the Sazito product URL; read it again.
		if ( 'sazito' === $fields['store_type'] ) {
			$fields['ext_id'] = qb_sanitize_sazito_product_id( (string) $request->get_param( 'ext_id' ) );
		}

		// Pakhshe Fahim is single-brand; use its default store name.
		$default_store_name = qb_default_store_name( $fields['store_type'] );
		if ( '' !== $default_store_name ) {
			$fields['store_name'] = $default_store_name;
		}

		if ( '' === $fields['store_type'] || '' === $fields['ext_id'] ) {
			return new WP_Error( 'qb_missing_data', 'نوع فروشگاه و شناسهٔ محصول در فروشگاه را پر کنید.', array( 'status' => 400 ) );
		}

		if ( in_array( $fields['store_type'], array( 'digify', 'sazito' ), true ) && '' === trim( (string) $fields['store_url'] ) ) {
			return new WP_Error( 'qb_missing_url', 'برای دیجی فای و سازیتو، آدرس سایت فروشگاه را وارد کنید.', array( 'status' => 400 ) );
		}

		// Sazito: convert the full product URL to a numeric ID so the Node service always gets an ID.
		if ( 'sazito' === $fields['store_type'] ) {
			$fields['ext_id'] = qb_resolve_sazito_product_id( $fields['store_url'], $fields['ext_id'] );
		}

		$service = new QB_Sync_Service();
		$service->save_connection_meta( $post_id, $fields );

		$item = array(
			'id'           => $post_id,
			'store_type'   => $fields['store_type'],
			'store_url'    => $fields['store_url'],
			'product_id'   => $fields['ext_id'],
			'porsant'      => (float) $fields['porsant'],
			'porsant_type' => $fields['porsant_type'],
			'store_name'   => $fields['store_name'],
		);

		$result = QB_Node_Client::sync_single( $item );
		if ( is_wp_error( $result ) ) {
			return $result;
		}

		if ( is_array( $result ) ) {
			$result['ext_id'] = $fields['ext_id'];
		}

		return rest_ensure_response( $result );
	}
}
