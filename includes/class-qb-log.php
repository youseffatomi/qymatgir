<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Sync log table: ${prefix}qb_sync_log
 *
 * It is purely additive and never touches any other part of the WooCommerce schema.
 */
class QB_Log {

	const TABLE_SUFFIX = 'qb_sync_log';

	/**
	 * Full table name, including the site prefix.
	 *
	 * @return string
	 */
	public static function table_name() {
		global $wpdb;
		return $wpdb->prefix . self::TABLE_SUFFIX;
	}

	public static function table_exists() {
		global $wpdb;

		$table = self::table_name();
		$found = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );

		return $found === $table;
	}

	/**
	 * Create/update the table with dbDelta. Called on activation and when the version changes.
	 *
	 * @return void
	 */
	public static function install() {
		global $wpdb;

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$table   = self::table_name();
		$charset = $wpdb->get_charset_collate();

		$sql = "CREATE TABLE {$table} (
			id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
			created_at DATETIME NOT NULL,
			product_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
			level VARCHAR(16) NOT NULL DEFAULT 'info',
			store_type VARCHAR(32) NOT NULL DEFAULT '',
			message TEXT NULL,
			context LONGTEXT NULL,
			PRIMARY KEY  (id),
			KEY product_id (product_id),
			KEY created_at (created_at)
		) {$charset};";

		dbDelta( $sql );
	}

	/**
	 * Add a log row.
	 *
	 * @param int    $product_id
	 * @param string $level      info|error
	 * @param string $store_type
	 * @param string $message
	 * @param mixed  $context
	 * @return void
	 */
	public static function add( $product_id, $level, $store_type, $message, $context = null ) {
		global $wpdb;

		// If the table is missing for any reason, create it once in this request.
		static $ensured = false;
		if ( ! $ensured ) {
			$ensured = true;
			if ( ! self::table_exists() ) {
				self::install();
			}
		}

		if ( is_array( $message ) || is_object( $message ) ) {
			$message = wp_json_encode( $message );
		}

		$wpdb->insert(
			self::table_name(),
			array(
				'created_at' => current_time( 'mysql' ),
				'product_id' => (int) $product_id,
				'level'      => ( 'error' === $level ) ? 'error' : 'info',
				'store_type' => (string) $store_type,
				'message'    => (string) $message,
				'context'    => ( null === $context ) ? null : wp_json_encode( $context ),
			),
			array( '%s', '%d', '%s', '%s', '%s', '%s' )
		);
	}

	/**
	 * Total number of log rows.
	 *
	 * @return int
	 */
	public static function count_logs() {
		global $wpdb;

		if ( ! self::table_exists() ) {
			return 0;
		}

		$table = self::table_name();

		return (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table}" );
	}

	/**
	 * Read logs, newest first, with pagination.
	 *
	 * @param int $limit
	 * @param int $offset
	 * @return array
	 */
	public static function get_logs( $limit = 200, $offset = 0 ) {
		global $wpdb;

		$limit  = max( 1, min( 2000, (int) $limit ) );
		$offset = max( 0, (int) $offset );
		$table  = self::table_name();

		return $wpdb->get_results(
			$wpdb->prepare( "SELECT * FROM {$table} ORDER BY id DESC LIMIT %d OFFSET %d", $limit, $offset )
		);
	}

	/**
	 * Clear the entire log.
	 *
	 * @return void
	 */
	public static function clear() {
		if ( ! self::table_exists() ) {
			return true;
		}

		global $wpdb;
		$table = self::table_name();

		return false !== $wpdb->query( "DELETE FROM {$table}" );
	}
}