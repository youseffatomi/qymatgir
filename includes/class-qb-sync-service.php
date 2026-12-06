<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Lightweight WordPress-side helpers.
 *
 * In the new architecture, the Node service is the orchestrator: it handles all the sync
 * logic (reading the database, fetching, WooCommerce REST writes, and stats). This class
 * only handles what the Node service should not do — saving connection metadata from
 * the admin form and a few lightweight reads for display.
 */
class QB_Sync_Service {

	/** Option holding live sync stats (written by the Node service, read by admin). */
	const LIVE_OPTION = 'qb_sync_stats';

	/** Option holding the 'last completed sync' archive. */
	const LAST_CYCLE_OPTION = 'qb_last_completed_cycle';

	const CYCLE_HOURS = 12;

	/**
	 * Start of the current 12-hour window in site time (00:00 or 12:00).
	 *
	 * @return string 'Y-m-d H:i:s'
	 */
	public static function cycle_window_start() {
		$now        = (int) current_time( 'timestamp' );
		$start_hour = ( (int) date( 'G', $now ) < 12 ) ? 0 : 12;
		$start      = mktime(
			$start_hour,
			0,
			0,
			(int) date( 'n', $now ),
			(int) date( 'j', $now ),
			(int) date( 'Y', $now )
		);

		return date( 'Y-m-d H:i:s', $start );
	}

	/**
	 * End of the current 12-hour window in site time.
	 *
	 * @return string 'Y-m-d H:i:s'
	 */
	public static function cycle_window_end() {
		$start = self::cycle_window_start();

		return date( 'Y-m-d H:i:s', strtotime( $start ) + ( self::CYCLE_HOURS * HOUR_IN_SECONDS ) );
	}

	/**
	 * Read the 'last update' (the highest `_yf_qeymat_last_update` among linked products).
	 *
	 * @return int Timestamp, or 0 if no product has been updated.
	 */
	public function last_update_timestamp() {
		global $wpdb;

		$sql = $wpdb->prepare(
			"SELECT MAX(pm.meta_value)
			FROM {$wpdb->postmeta} pm
			INNER JOIN {$wpdb->posts} p ON p.ID = pm.post_id
			INNER JOIN {$wpdb->postmeta} st ON st.post_id = p.ID AND st.meta_key = %s AND st.meta_value IN ( 'basalam', 'digify', 'pakhshefahim', 'sazito' )
			WHERE pm.meta_key = %s AND p.post_type = 'product' AND p.post_status = 'publish'",
			'_yf_qeymat_store_type',
			'_yf_qeymat_last_update'
		);

		$max = $wpdb->get_var( $sql );
		if ( empty( $max ) ) {
			return 0;
		}

		return qb_mysql_to_timestamp( $max );
	}

	/**
	 * Number of published, linked products (store meta + a complete product ID).
	 *
	 * @return int
	 */
	public function count_linked() {
		$query = new WP_Query(
			array(
				'post_type'      => 'product',
				'post_status'    => 'publish',
				'posts_per_page' => 1,
				'fields'         => 'ids',
				'meta_query'     => array(
					'relation' => 'AND',
					array(
						'key'     => '_yf_qeymat_store_type',
						'value'   => array( 'basalam', 'digify', 'pakhshefahim', 'sazito' ),
						'compare' => 'IN',
					),
					array(
						'key'     => '_yf_qeymat_product_id',
						'value'   => '',
						'compare' => '!=',
					),
				),
			)
		);

		return (int) $query->found_posts;
	}

	/**
	 * Save connection metadata from the meta box / REST fields.
	 *
	 * @param int   $post_id
	 * @param array $fields
	 * @return void
	 */
	public function save_connection_meta( $post_id, array $fields ) {
		$map = array(
			'store_type'   => '_yf_qeymat_store_type',
			'store_url'    => '_yf_qeymat_store_url',
			'ext_id'       => '_yf_qeymat_product_id',
			'porsant'      => '_yf_qeymat_porsant',
			'porsant_type' => '_yf_qeymat_porsant_type',
			'store_name'   => '_yf_qeymat_store_name',
		);

		foreach ( $map as $input_key => $meta_key ) {
			if ( ! array_key_exists( $input_key, $fields ) ) {
				continue;
			}

			$value = $fields[ $input_key ];

			if ( 'store_url' === $input_key ) {
				$value = esc_url_raw( $value );
			} elseif ( 'porsant' === $input_key ) {
				$value = (string) (float) $value;
			} else {
				$value = sanitize_text_field( $value );
			}

			update_post_meta( $post_id, $meta_key, $value );
		}

		if ( '' === get_post_meta( $post_id, '_yf_qeymat_porsant_type', true ) ) {
			update_post_meta( $post_id, '_yf_qeymat_porsant_type', 'add' );
		}

		// Ensure last_update exists so the product appears in the sync rotation (empty string = oldest).
		if ( ! metadata_exists( 'post', $post_id, '_yf_qeymat_last_update' ) ) {
			update_post_meta( $post_id, '_yf_qeymat_last_update', '' );
		}
	}
}
