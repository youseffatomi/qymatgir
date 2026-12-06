<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * WordPress admin UI: meta box, product list, deletion history, and log.
 */
class QB_Admin {

	public function __construct() {
		add_action( 'add_meta_boxes', array( $this, 'add_product_meta_box' ) );
		add_action( 'save_post_product', array( $this, 'save_meta_box_data' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue_scripts' ) );
		add_action( 'admin_menu', array( $this, 'add_admin_menu' ) );
		add_action( 'load-toplevel_page_qb-products-list', array( $this, 'handle_bulk_unlink' ) );
		add_action( 'admin_notices', array( $this, 'maybe_show_config_notice' ) );

		add_action( 'wp_ajax_qb_unlink_product', array( $this, 'ajax_unlink_product' ) );
		add_action( 'wp_ajax_qb_clear_deleted_history', array( $this, 'ajax_clear_deleted_history' ) );
		add_action( 'wp_ajax_qb_clear_sync_log', array( $this, 'ajax_clear_sync_log' ) );
		add_action( 'wp_ajax_qb_get_tick_stats', array( $this, 'ajax_get_tick_stats' ) );
		add_action( 'wp_ajax_qb_resync_product', array( $this, 'ajax_resync_product' ) );
		add_action( 'wp_ajax_qb_resync_errors', array( $this, 'ajax_resync_errors' ) );
	}

	public function add_admin_menu() {
		add_menu_page(
			'محصولات قیمت‌گیر',
			'قیمت‌گیر',
			'manage_options',
			'qb-products-list',
			array( $this, 'render_admin_page' ),
			'dashicons-update',
			55
		);

		add_submenu_page(
			'qb-products-list',
			'محصولات حذف‌شده',
			'محصولات حذف‌شده',
			'manage_options',
			'qb-deleted-products',
			array( $this, 'render_deleted_products_page' )
		);

		add_submenu_page(
			'qb-products-list',
			'محصولات با خطا',
			'محصولات با خطا',
			'manage_options',
			'qb-sync-errors',
			array( $this, 'render_sync_errors_page' )
		);

		add_submenu_page(
			'qb-products-list',
			'گزارش بروزرسانی',
			'گزارش بروزرسانی',
			'manage_options',
			'qb-sync-log',
			array( $this, 'render_log_page' )
		);
	}

	private function require_list_table() {
		require_once QB_PLUGIN_DIR . 'includes/class-qb-list-table.php';
	}

	/**
	 * Notice shown when the Node service token is not configured.
	 */
	public function maybe_show_config_notice() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		if ( QB_Node_Client::is_configured() ) {
			return;
		}

		echo '<div class="notice notice-warning"><p><strong>قیمت‌گیر:</strong> برای کار کردن افزونه باید رمز سرویس بروزرسانی (<code>QB_NODE_TOKEN</code>) در فایل <code>wp-config.php</code> گذاشته شود. تا آن موقع قیمت محصول‌ها بروزرسانی نمی‌شود.</p></div>';
	}

	/**
	 * Handle the bulk 'unlink' action.
	 */
	public function handle_bulk_unlink() {
		$action = '';
		foreach ( array( 'action', 'action2' ) as $key ) {
			if ( isset( $_REQUEST[ $key ] ) && is_string( $_REQUEST[ $key ] ) && '-1' !== $_REQUEST[ $key ] && '' !== $_REQUEST[ $key ] ) {
				$action = sanitize_text_field( wp_unslash( $_REQUEST[ $key ] ) );
				break;
			}
		}

		if ( 'qb_unlink' !== $action ) {
			return;
		}

		check_admin_referer( 'bulk-products' );

		if ( ! current_user_can( 'edit_products' ) ) {
			wp_die( 'شما دسترسی لازم برای این کار را ندارید.' );
		}

		$ids      = isset( $_REQUEST['product'] ) ? array_filter( array_map( 'absint', (array) $_REQUEST['product'] ) ) : array();
		$redirect = add_query_arg( array( 'page' => 'qb-products-list' ), admin_url( 'admin.php' ) );

		if ( ! empty( $ids ) ) {
			foreach ( $ids as $id ) {
				foreach ( qb_meta_keys() as $meta_key ) {
					delete_post_meta( $id, $meta_key );
				}
			}
			$redirect = add_query_arg(
				array(
					'page'        => 'qb-products-list',
					'qb_unlinked' => count( $ids ),
				),
				admin_url( 'admin.php' )
			);
		}

		wp_safe_redirect( $redirect );
		exit;
	}

	public function add_product_meta_box() {
		add_meta_box( 'qb_product_meta', 'تعیین قیمت با قیمت گیر', array( $this, 'render_meta_box' ), 'product', 'side', 'high' );
	}

	public function render_meta_box( $post ) {
		wp_nonce_field( 'qb_save_meta', 'qb_meta_nonce' );

		$store_type   = get_post_meta( $post->ID, '_yf_qeymat_store_type', true );
		$store_url    = get_post_meta( $post->ID, '_yf_qeymat_store_url', true );
		$product_id   = get_post_meta( $post->ID, '_yf_qeymat_product_id', true );
		$porsant      = get_post_meta( $post->ID, '_yf_qeymat_porsant', true );
		$porsant_type = get_post_meta( $post->ID, '_yf_qeymat_porsant_type', true ) ?: 'add';
		$store_name   = get_post_meta( $post->ID, '_yf_qeymat_store_name', true );
		$last_update  = get_post_meta( $post->ID, '_yf_qeymat_last_update', true );
		?>
		<div class="qb-meta-wrapper" style="display: flex; flex-direction: column; gap: 10px;">
			<label><strong>انتخاب نوع فروشگاه:</strong></label>
			<select name="yf_qeymat_store_type" id="qb_store_type" style="width: 100%;">
				<option value="">انتخاب کنید...</option>
				<option value="basalam" <?php selected( $store_type, 'basalam' ); ?>>با سلام</option>
				<option value="digify" <?php selected( $store_type, 'digify' ); ?>>دیجی فای</option>
				<option value="pakhshefahim" <?php selected( $store_type, 'pakhshefahim' ); ?>>پخش فهیم</option>
				<option value="sazito" <?php selected( $store_type, 'sazito' ); ?>>سازیتو</option>
			</select>

			<div id="qb_url_wrapper" style="display: <?php echo in_array( $store_type, array( 'digify', 'sazito' ), true ) ? 'block' : 'none'; ?>;">
				<label><strong>آدرس سایت</strong></label>
				<input type="url" name="yf_qeymat_store_url" id="qb_store_url" value="<?php echo esc_attr( $store_url ); ?>" style="width: 100%;margin-top:5px">
			</div>

			<label><strong>شناسهٔ محصول در فروشگاه:</strong></label>
			<input type="text" name="yf_qeymat_product_id" id="qb_product_id" value="<?php echo esc_attr( $product_id ); ?>" style="width: 100%;">
			<p id="qb_sazito_hint" style="display: <?php echo 'sazito' === $store_type ? 'block' : 'none'; ?>; color: #0073aa; font-size: 12px; margin: -4px 0 0;">آدرس کامل محصول را وارد کنید</p>

			<div id="qb_store_name_wrapper" style="display: <?php echo 'pakhshefahim' === $store_type ? 'none' : 'block'; ?>;">
				<label><strong>نام فروشگاه:</strong></label>
				<input type="text" name="yf_qeymat_store_name" id="qb_store_name" value="<?php echo esc_attr( $store_name ); ?>" style="width: 100%;">
			</div>

			<label><strong>پورسانت (به تومان):</strong></label>
			<input type="number" name="yf_qeymat_porsant" id="qb_porsant" value="<?php echo esc_attr( $porsant ); ?>" style="width: 100%;">

			<div>
				<label><input type="radio" name="yf_qeymat_porsant_type" value="add" <?php checked( $porsant_type, 'add' ); ?>> اضافه شود</label><br>
				<label><input type="radio" name="yf_qeymat_porsant_type" value="sub" <?php checked( $porsant_type, 'sub' ); ?>> کم شود</label>
			</div>

			<?php if ( $last_update ) : ?>
				<p style="color: #0073aa; font-size: 12px;">آخرین بروزرسانی: <bdi dir="ltr"><?php echo esc_html( qb_datetime_shamsi( $last_update ) ); ?></bdi></p>
			<?php endif; ?>

			<button type="button" class="button button-primary" id="qb_fetch_price_btn" data-post_id="<?php echo esc_attr( $post->ID ); ?>">بروزرسانی قیمت</button>
			<div id="qb_fetch_result" style="margin-top: 5px;"></div>
		</div>
		<?php
	}

	public function save_meta_box_data( $post_id ) {
		if ( ! isset( $_POST['qb_meta_nonce'] ) || ! wp_verify_nonce( $_POST['qb_meta_nonce'], 'qb_save_meta' ) ) {
			return;
		}
		if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
			return;
		}
		if ( ! current_user_can( 'edit_product', $post_id ) ) {
			return;
		}

		$store_type = isset( $_POST['yf_qeymat_store_type'] ) ? sanitize_text_field( wp_unslash( $_POST['yf_qeymat_store_type'] ) ) : '';

		$fields = array(
			'yf_qeymat_store_type'   => '_yf_qeymat_store_type',
			'yf_qeymat_store_url'    => '_yf_qeymat_store_url',
			'yf_qeymat_product_id'   => '_yf_qeymat_product_id',
			'yf_qeymat_porsant'      => '_yf_qeymat_porsant',
			'yf_qeymat_porsant_type' => '_yf_qeymat_porsant_type',
			'yf_qeymat_store_name'   => '_yf_qeymat_store_name',
		);

		if ( ! empty( $store_type ) ) {
			$values = array();
			foreach ( $fields as $post_key => $meta_key ) {
				if ( isset( $_POST[ $post_key ] ) ) {
					$raw = wp_unslash( $_POST[ $post_key ] );
					// Sazito product URLs contain %XX sequences; they must not be stripped.
					$values[ $meta_key ] = ( 'sazito' === $store_type && 'yf_qeymat_product_id' === $post_key )
						? qb_sanitize_sazito_product_id( $raw )
						: sanitize_text_field( $raw );
				}
			}

			// Sazito doesn't expose the ID in its URL; convert the entered URL to a numeric ID.
			if ( 'sazito' === $store_type && ! empty( $values['_yf_qeymat_product_id'] ) ) {
				$values['_yf_qeymat_product_id'] = qb_resolve_sazito_product_id(
					isset( $values['_yf_qeymat_store_url'] ) ? $values['_yf_qeymat_store_url'] : '',
					$values['_yf_qeymat_product_id']
				);
			}

			// Pakhshe Fahim is single-brand; hide the store name field and use its default.
			$default_store_name = qb_default_store_name( $store_type );
			if ( '' !== $default_store_name ) {
				$values['_yf_qeymat_store_name'] = $default_store_name;
			}

			foreach ( $values as $meta_key => $value ) {
				update_post_meta( $post_id, $meta_key, $value );
			}

			if ( ! metadata_exists( 'post', $post_id, '_yf_qeymat_last_update' ) ) {
				update_post_meta( $post_id, '_yf_qeymat_last_update', '' );
			}
		} else {
			foreach ( $fields as $meta_key ) {
				delete_post_meta( $post_id, $meta_key );
			}
			delete_post_meta( $post_id, '_yf_qeymat_last_update' );
		}
	}

	public function enqueue_scripts( $hook ) {
		global $post;

		$is_product_edit = ( 'post.php' === $hook || 'post-new.php' === $hook ) && isset( $post->post_type ) && 'product' === $post->post_type;

		// WordPress builds submenu hooks from sanitize_title(menu title), and the
		// Persian menu title doesn't match the slug; use the page parameter instead of the hook.
		$page           = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : '';
		$is_plugin_page = in_array( $page, array( 'qb-products-list', 'qb-deleted-products', 'qb-sync-errors', 'qb-sync-log' ), true );

		if ( ! $is_product_edit && ! $is_plugin_page ) {
			return;
		}

		// Asset version uses filemtime so CSS/JS changes appear in the browser without bumping the plugin version.
		$css_ver = QB_VERSION . '.' . (int) ( @filemtime( QB_PLUGIN_DIR . 'assets/admin.css' ) ?: 0 );
		$js_ver  = QB_VERSION . '.' . (int) ( @filemtime( QB_PLUGIN_DIR . 'assets/admin.js' ) ?: 0 );

		wp_enqueue_style( 'qb-admin-css', QB_PLUGIN_URL . 'assets/admin.css', array(), $css_ver );
		wp_enqueue_script( 'qb-admin-js', QB_PLUGIN_URL . 'assets/admin.js', array( 'jquery' ), $js_ver, true );

		wp_localize_script(
			'qb-admin-js',
			'qb_admin',
			array(
				'rest_url'   => esc_url_raw( rest_url( 'qeymat/v1/get-price' ) ),
				'rest_nonce' => wp_create_nonce( 'wp_rest' ),
				'ajax_url'   => admin_url( 'admin-ajax.php' ),
				'ajax_nonce' => wp_create_nonce( 'qb_ajax_nonce' ),
				'stats_poll' => (int) apply_filters( 'qb_stats_poll_interval', 15000 ),
			)
		);
	}

	public function ajax_unlink_product() {
		check_ajax_referer( 'qb_ajax_nonce', 'nonce' );
		if ( ! current_user_can( 'edit_products' ) ) {
			wp_send_json_error( 'دسترسی غیرمجاز' );
		}

		$post_id = isset( $_POST['post_id'] ) ? absint( $_POST['post_id'] ) : 0;
		if ( ! $post_id ) {
			wp_send_json_error( 'شناسهٔ محصول نامعتبر است.' );
		}

		foreach ( qb_meta_keys() as $key ) {
			delete_post_meta( $post_id, $key );
		}

		wp_send_json_success( 'اتصال محصول حذف شد.' );
	}

	public function ajax_clear_deleted_history() {
		check_ajax_referer( 'qb_ajax_nonce', 'nonce' );
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json_error( 'دسترسی غیرمجاز' );
			return;
		}

		delete_option( 'qb_deleted_products_history' );
		wp_send_json_success( 'تاریخچه پاک شد.' );
	}

	public function ajax_clear_sync_log() {
		check_ajax_referer( 'qb_ajax_nonce', 'nonce' );
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json_error( 'دسترسی غیرمجاز' );
			return;
		}

		$cleared = QB_Log::clear();
		if ( ! $cleared ) {
			wp_send_json_error( 'گزارش پاک نشد. دسترسی به جدول گزارش را بررسی کنید.' );
		}

		wp_send_json_success( 'گزارش پاک شد.' );
	}

	public function render_admin_page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$this->require_list_table();

		$table = new QB_Products_List_Table();
		$table->prepare_items();
		?>
		<div class="wrap">
			<h1 class="wp-heading-inline">محصولات متصل به قیمت‌گیر</h1>
			<hr class="wp-header-end">

			<?php echo $this->render_cron_bar(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>

			<?php if ( isset( $_GET['qb_unlinked'] ) ) : ?>
				<div class="notice notice-success is-dismissible">
					<p><?php echo esc_html( sprintf( 'اتصال %d محصول حذف شد.', absint( $_GET['qb_unlinked'] ) ) ); ?></p>
				</div>
			<?php endif; ?>

			<?php echo $this->render_tick_stats(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>

			<form method="get">
				<input type="hidden" name="page" value="qb-products-list" />
				<?php
				$table->search_box( 'جستجوی محصول', 'qb-product-search' );
				$table->display();
				?>
			</form>
		</div>
		<?php
	}

	/**
	 * The 'Server scheduler' button and the URL/cron command modal.
	 *
	 * The real token is never printed; only the <TOKEN> placeholder is shown.
	 *
	 * @return string
	 */
	private function render_cron_bar() {
		$url  = rest_url( 'qeymat/v1/sync' );
		$host = strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );

		$cron_command = '0 0,12 * * * curl -s -m 120 -X POST -H "X-QB-Token: <TOKEN>" "' . $url . '" >/dev/null 2>&1';

		$is_local = in_array( $host, array( 'localhost', '127.0.0.1', '::1' ), true )
			|| '.local' === substr( $host, -6 )
			|| '.test' === substr( $host, -5 );

		$html  = '<div class="qb-cron-trigger">';
		$html .= '<button type="button" class="button qb-cron-open" aria-haspopup="dialog" aria-controls="qb_cron_modal">';
		$html .= '<span class="dashicons dashicons-clock" aria-hidden="true"></span>';
		$html .= 'دستورات کرون';
		$html .= '</button>';
		$html .= '</div>';

		$html .= '<dialog id="qb_cron_modal" class="qb-cron-modal" aria-labelledby="qb_cron_modal_title">';
		$html .= '<div class="qb-cron-modal__head">';
		$html .= '<div>';
		$html .= '<h2 id="qb_cron_modal_title">زمانبند سرور (کرون)</h2>';
		$html .= '<p class="qb-cron-modal__sub">اجرای خودکار هر ۱۲ ساعت — ساعت ۰۰:۰۰ و ۱۲:۰۰</p>';
		$html .= '</div>';
		$html .= '<button type="button" class="qb-cron-modal__close" aria-label="بستن">&times;</button>';
		$html .= '</div>';

		$html .= '<div class="qb-cron-modal__body">';
		$html .= $this->cron_field_html( 'آدرس فراخوانی', $url );
		$html .= $this->cron_field_html( 'دستور کرون (cPanel)', $cron_command );
		if ( $is_local ) {
			$html .= $this->cron_field_html( 'اجرا در ترمینال (لوکال)', 'curl.exe -X POST -H "X-QB-Token: <TOKEN>" "' . $url . '"' );
		}
		$html .= '</div>';

		$html .= '<p class="qb-cron-modal__note">به‌جای <code>&lt;TOKEN&gt;</code> مقدار <code>QB_NODE_TOKEN</code> را بگذارید.</p>';
		$html .= '</dialog>';

		return $html;
	}

	/**
	 * A code block inside the cron modal, with a copy button.
	 *
	 * @param string $label
	 * @param string $value
	 * @return string
	 */
	private function cron_field_html( $label, $value ) {
		$html  = '<div class="qb-cron-field">';
		$html .= '<span class="qb-cron-field__label">' . esc_html( $label ) . '</span>';
		$html .= '<div class="qb-cron-field__row">';
		$html .= '<code class="qb-cron-field__code" dir="ltr">' . esc_html( $value ) . '</code>';
		$html .= '<button type="button" class="button button-small qb-copy-btn" data-copy="' . esc_attr( $value ) . '">کپی</button>';
		$html .= '</div>';
		$html .= '</div>';

		return $html;
	}

	/**
	 * AJAX endpoint for refreshing the stats strip live.
	 *
	 * Only options and transients are read; no heavy queries are run.
	 *
	 * @return void
	 */
	public function ajax_get_tick_stats() {
		check_ajax_referer( 'qb_ajax_nonce', 'nonce' );

		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json_error( 'دسترسی غیرمجاز' );
		}

		// With a persistent object cache, stats must be read fresh.
		wp_cache_delete( QB_Sync_Service::LIVE_OPTION, 'options' );
		wp_cache_delete( QB_Sync_Service::LAST_CYCLE_OPTION, 'options' );
		wp_cache_delete( 'qb_last_error_resync', 'options' );

		$stats  = get_option( QB_Sync_Service::LIVE_OPTION );
		$resync = get_option( 'qb_last_error_resync' );

		wp_send_json_success(
			array(
				'inner'        => $this->render_tick_stats_inner(),
				'running'      => ( is_array( $stats ) && ! empty( $stats['running'] ) ),
				'window_start' => ( is_array( $stats ) && ! empty( $stats['window_start'] ) ) ? (string) $stats['window_start'] : '',
				'resync'       => array(
					'finished_at' => ( is_array( $resync ) && ! empty( $resync['finished_at'] ) ) ? (string) $resync['finished_at'] : '',
				),
			)
		);
	}

	/**
	 * Resync a single product (row button on the 'Products with errors' page).
	 *
	 * @return void
	 */
	public function ajax_resync_product() {
		check_ajax_referer( 'qb_ajax_nonce', 'nonce' );

		if ( ! current_user_can( 'edit_products' ) ) {
			wp_send_json_error( 'شما دسترسی لازم برای این کار را ندارید.' );
		}

		$identifier = isset( $_POST['identifier'] ) ? sanitize_text_field( wp_unslash( $_POST['identifier'] ) ) : '';
		if ( '' === $identifier ) {
			wp_send_json_error( 'شناسهٔ محصول مشخص نیست.' );
		}

		$result = QB_Node_Client::sync_one( $identifier );
		if ( is_wp_error( $result ) ) {
			wp_send_json_error( $result->get_error_message() );
		}

		// Refresh the 'last update' time right away.
		delete_transient( 'qb_last_update_ts' );

		wp_send_json_success(
			array(
				'status'       => isset( $result['status'] ) ? (string) $result['status'] : '',
				'still_linked' => ! empty( $result['still_linked'] ),
				'message'      => isset( $result['message'] ) ? (string) $result['message'] : '',
			)
		);
	}

	/**
	 * Start resyncing all failed products (a single request to the service).
	 *
	 * @return void
	 */
	public function ajax_resync_errors() {
		check_ajax_referer( 'qb_ajax_nonce', 'nonce' );

		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json_error( 'شما دسترسی لازم برای این کار را ندارید.' );
		}

		$result = QB_Node_Client::sync_errors();
		if ( is_wp_error( $result ) ) {
			wp_send_json_error( $result->get_error_message() );
		}

		// Re-read the 'last update' time when the background resync finishes.
		delete_transient( 'qb_last_update_ts' );

		wp_send_json_success( 'بازبررسی خطاها شروع شد. چند دقیقه بعد صفحه را دوباره باز کنید.' );
	}

	/**
	 * Stats strip shell (rendered on the server; AJAX then refreshes its contents).
	 *
	 * @return string
	 */
	private function render_tick_stats() {
		$interval = (int) apply_filters( 'qb_stats_poll_interval', 15000 );
		if ( $interval < 5000 ) {
			$interval = 5000;
		}

		return '<div id="qb_tick_stats" class="qb-tick-stats" data-poll="' . esc_attr( $interval ) . '">'
			. $this->render_tick_stats_inner()
			. '</div>';
	}

	/**
	 * Box at the top of the page: 'last completed sync' (archive) + live strip for the current sync.
	 *
	 * The Node service writes the stats to options; this file only reads and renders them.
	 *
	 * @return string
	 */
	private function render_tick_stats_inner() {
		$live    = get_option( QB_Sync_Service::LIVE_OPTION );
		$archive = get_option( QB_Sync_Service::LAST_CYCLE_OPTION );
		$running = is_array( $live ) && ! empty( $live['running'] );

		$has_archive = is_array( $archive ) && ! empty( $archive['window_start'] ) && ! empty( $archive['counts'] );
		$has_live    = is_array( $live ) && ! empty( $live['window_start'] );

		// While running, the top box only shows the live progress strip (no metrics/pills).
		if ( $running && $has_live ) {
			return $this->render_running_panel( $live );
		}

		// Empty state: no sync has been recorded yet.
		if ( ! $has_archive && ! $has_live ) {
			$service = class_exists( 'QB_Sync_Service' ) ? new QB_Sync_Service() : null;
			$linked  = $service ? $service->count_linked() : 0;
			$last_ts = $this->last_update_time();

			$html  = '<div class="qb-panel qb-panel--empty">';
			$html .= '<div class="qb-panel__top">';
			$html .= '<div class="qb-panel__title"><span class="qb-panel__eyebrow">وضعیت بروزرسانی</span><span class="qb-panel__window">هنوز اجرا نشده</span></div>';
			$html .= '<div class="qb-badges">';
			$html .= '<span class="qb-pill qb-pill--info">' . esc_html( self::last_update_label( $last_ts ) ) . '</span>';
			$html .= '<span class="qb-pill">محصولات متصل: ' . esc_html( number_format_i18n( $linked ) ) . '</span>';
			if ( $running ) {
				$html .= self::running_pill_html();
			}
			$html .= '</div></div></div>';

			return $html;
		}

		if ( $has_archive ) {
			return $this->render_archive_panel( $archive, $running, $live );
		}

		return $this->render_live_panel( $live );
	}

	/**
	 * Compact box for the 'running' state: just the live progress strip.
	 *
	 * @param array $live
	 * @return string
	 */
	private function render_running_panel( $live ) {
		return '<div class="qb-panel qb-panel--running">' . $this->render_live_strip( $live ) . '</div>';
	}

	/**
	 * The 'last completed sync' box with its counters.
	 *
	 * @param array      $archive
	 * @param bool       $running
	 * @param array|null $live
	 * @return string
	 */
	private function render_archive_panel( $archive, $running, $live ) {
		$counts    = is_array( $archive['counts'] ) ? $archive['counts'] : array();
		$updated   = isset( $counts['updated'] ) ? (int) $counts['updated'] : 0;
		$unchanged = isset( $counts['unchanged'] ) ? (int) $counts['unchanged'] : 0;
		$deleted   = isset( $counts['deleted'] ) ? (int) $counts['deleted'] : 0;
		$errors    = isset( $counts['error'] ) ? (int) $counts['error'] : 0;

		$start_label = self::window_time_label( $archive['window_start'], 0 );
		$end_label   = ! empty( $archive['window_end'] ) ? self::window_time_label( $archive['window_end'], -1 ) : '';
		$day_label   = ! empty( $archive['window_start'] ) ? qb_datetime_shamsi( $archive['window_start'], false ) : '';
		$last_ts     = $this->last_update_time();

		$html  = '<div class="qb-panel qb-panel--archive">';
		$html .= '<div class="qb-panel__top">';
		$html .= '<div class="qb-panel__title">';
		$html .= '<span class="qb-panel__eyebrow">آخرین بروزرسانی کامل</span>';
		$html .= '<span class="qb-panel__window"><bdi dir="ltr">' . esc_html( trim( $day_label . ' ' . $start_label . ' تا ' . $end_label ) ) . '</bdi></span>';
		$html .= '</div>';
		$html .= '<div class="qb-badges">';
		if ( $running ) {
			$html .= self::running_pill_html();
		}
		$html .= '<span class="qb-pill qb-pill--info">' . esc_html( self::last_update_label( $last_ts ) ) . '</span>';
		$html .= '</div></div>';

		$html .= '<div class="qb-metrics">';
		$html .= self::metric_html( $updated, 'بروزرسانی', 'ok' );
		$html .= self::metric_html( $unchanged, 'بدون تغییر', 'info' );
		$html .= self::metric_html( $deleted, 'حذف‌شده', $deleted > 0 ? 'err' : 'muted', $deleted > 0 ? admin_url( 'admin.php?page=qb-deleted-products' ) : '' );
		$html .= self::metric_html( $errors, 'خطا', $errors > 0 ? 'err' : 'muted', $errors > 0 ? admin_url( 'admin.php?page=qb-sync-errors' ) : '' );
		$html .= '</div>';

		if ( $running && is_array( $live ) && ! empty( $live['window_start'] ) ) {
			$html .= $this->render_live_strip( $live );
		}

		$incomplete = ( is_array( $live ) && isset( $live['incomplete'] ) ) ? (int) $live['incomplete'] : 0;
		if ( $incomplete > 0 ) {
			$html .= '<div class="qb-panel__foot"><span class="qb-chip qb-chip--warn">اتصال ناقص: ' . esc_html( number_format_i18n( $incomplete ) ) . '</span></div>';
		}

		$html .= $this->render_sync_alert( $live );
		$html .= '</div>';

		return $html;
	}

	/**
	 * Current sync box (when no archive has been recorded yet).
	 *
	 * @param array $live
	 * @return string
	 */
	private function render_live_panel( $live ) {
		$running  = ! empty( $live['running'] );
		$total    = isset( $live['total'] ) ? (int) $live['total'] : 0;
		$done     = self::stats_done( $live );
		$percent  = ( $total > 0 ) ? min( 100, (int) round( ( $done / $total ) * 100 ) ) : 0;
		$complete = ( $total > 0 && $done >= $total );

		$start_label = self::window_time_label( $live['window_start'], 0 );
		$end_label   = ! empty( $live['window_end'] ) ? self::window_time_label( $live['window_end'], -1 ) : '';
		$day_label   = ! empty( $live['window_start'] ) ? qb_datetime_shamsi( $live['window_start'], false ) : '';
		$last_ts     = $this->last_update_time();

		$html  = '<div class="qb-panel qb-panel--live">';
		$html .= '<div class="qb-panel__top">';
		$html .= '<div class="qb-panel__title">';
		$html .= '<span class="qb-panel__eyebrow">بروزرسانی ۱۲ ساعته</span>';
		$html .= '<span class="qb-panel__window"><bdi dir="ltr">' . esc_html( trim( $day_label . ' ' . $start_label . ' تا ' . $end_label ) ) . '</bdi></span>';
		$html .= '</div>';
		$html .= '<div class="qb-badges">';
		if ( $running ) {
			$html .= self::running_pill_html();
		} elseif ( $complete ) {
			$html .= '<span class="qb-pill qb-pill--done">بروزرسانی کامل شد</span>';
		}
		$html .= '<span class="qb-pill qb-pill--info">' . esc_html( self::last_update_label( $last_ts ) ) . '</span>';
		$html .= '</div></div>';

		$html .= '<div class="qb-metrics">';
		$html .= self::metric_html( isset( $live['updated'] ) ? (int) $live['updated'] : 0, 'بروزرسانی', 'ok' );
		$html .= self::metric_html( isset( $live['unchanged'] ) ? (int) $live['unchanged'] : 0, 'بدون تغییر', 'info' );
		$html .= self::metric_html( isset( $live['deleted'] ) ? (int) $live['deleted'] : 0, 'حذف‌شده', ! empty( $live['deleted'] ) ? 'err' : 'muted' );
		$html .= self::metric_html( isset( $live['errors'] ) ? (int) $live['errors'] : 0, 'خطا', ! empty( $live['errors'] ) ? 'err' : 'muted' );
		$html .= '</div>';

		$html .= '<div class="qb-progress' . ( $complete ? ' qb-progress--done' : '' ) . '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' . esc_attr( $percent ) . '">';
		$html .= '<span class="qb-progress__bar" style="width:' . esc_attr( $percent ) . '%"></span>';
		$html .= '</div>';
		$html .= '<div class="qb-progress__meta">';
		$html .= '<span>پیشرفت ' . esc_html( number_format_i18n( $done ) ) . ' از ' . esc_html( number_format_i18n( $total ) ) . '</span>';
		$html .= '<span>' . esc_html( number_format_i18n( $percent ) ) . '٪</span>';
		$html .= '</div>';

		$incomplete = isset( $live['incomplete'] ) ? (int) $live['incomplete'] : 0;
		if ( $incomplete > 0 ) {
			$html .= '<div class="qb-panel__foot"><span class="qb-chip qb-chip--warn">اتصال ناقص: ' . esc_html( number_format_i18n( $incomplete ) ) . '</span></div>';
		}

		$html .= $this->render_sync_alert( $live );
		$html .= '</div>';

		return $html;
	}

	/**
	 * Compact progress strip for the current sync (inside the archive box, only while running).
	 *
	 * @param array $live
	 * @return string
	 */
	private function render_live_strip( $live ) {
		$total   = isset( $live['total'] ) ? (int) $live['total'] : 0;
		$done    = self::stats_done( $live );
		$percent = ( $total > 0 ) ? min( 100, (int) round( ( $done / $total ) * 100 ) ) : 0;

		return '<div class="qb-live-strip">'
			. '<div class="qb-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' . esc_attr( $percent ) . '">'
			. '<span class="qb-progress__bar" style="width:' . esc_attr( $percent ) . '%"></span></div>'
			. '<div class="qb-progress__meta"><span>در حال بروزرسانی — بررسی ' . esc_html( number_format_i18n( $done ) ) . ' از ' . esc_html( number_format_i18n( $total ) ) . '</span>'
			. '<span>' . esc_html( number_format_i18n( $percent ) ) . '٪</span></div>'
			. '</div>';
	}

	/**
	 * Warning shown when two hours have passed since the window started and the sync isn't complete.
	 *
	 * @param array|null $live
	 * @return string
	 */
	private function render_sync_alert( $live ) {
		if ( ! is_array( $live ) || empty( $live['window_start'] ) ) {
			return '';
		}

		$running  = ! empty( $live['running'] );
		$total    = isset( $live['total'] ) ? (int) $live['total'] : 0;
		$done     = self::stats_done( $live );
		$complete = ( $total > 0 && $done >= $total );

		$window_start_ts   = qb_mysql_to_timestamp( $live['window_start'] );
		$minutes_in_window = ( time() - $window_start_ts ) / 60;

		if ( $total > 0 && ! $complete && ! $running && $minutes_in_window > 120 ) {
			return '<div class="qb-alert">این بروزرسانی هنوز کامل نشده ('
				. esc_html( number_format_i18n( $done ) ) . ' از ' . esc_html( number_format_i18n( $total ) )
				. '). زمان‌بند سرور و سرویس بروزرسانی را بررسی کنید.</div>';
		}

		return '';
	}

	/**
	 * Sum of the applied counters for a sync.
	 *
	 * @param array $stats
	 * @return int
	 */
	private static function stats_done( $stats ) {
		$updated   = isset( $stats['updated'] ) ? (int) $stats['updated'] : 0;
		$unchanged = isset( $stats['unchanged'] ) ? (int) $stats['unchanged'] : 0;
		$deleted   = isset( $stats['deleted'] ) ? (int) $stats['deleted'] : 0;
		$errors    = isset( $stats['errors'] ) ? (int) $stats['errors'] : 0;

		return $updated + $unchanged + $deleted + $errors;
	}

	/**
	 * One metric card in the stats strip (linked when an href is provided).
	 *
	 * @param int    $value
	 * @param string $label
	 * @param string $variant ok|info|warn|err|muted
	 * @param string $href
	 * @return string
	 */
	private static function metric_html( $value, $label, $variant, $href = '' ) {
		$inner = '<span class="qb-metric__value">' . esc_html( number_format_i18n( (int) $value ) ) . '</span>'
			. '<span class="qb-metric__label">' . esc_html( $label ) . '</span>';
		$class = 'qb-metric qb-metric--' . esc_attr( $variant );

		if ( '' !== $href ) {
			return '<a class="' . $class . ' qb-metric--link" href="' . esc_url( $href ) . '">' . $inner . '</a>';
		}

		return '<div class="' . $class . '">' . $inner . '</div>';
	}

	/**
	 * 'Last update' time with a short cache so polling doesn't run a heavy query every time.
	 *
	 * @return int Timestamp or 0
	 */
	private function last_update_time() {
		$cached = get_transient( 'qb_last_update_ts' );
		if ( false !== $cached ) {
			return (int) $cached;
		}

		$service = class_exists( 'QB_Sync_Service' ) ? new QB_Sync_Service() : null;
		$ts      = $service ? (int) $service->last_update_timestamp() : 0;

		set_transient( 'qb_last_update_ts', $ts, MINUTE_IN_SECONDS );

		return $ts;
	}

	/**
	 * Persian label for 'Last update'.
	 *
	 * @param int $timestamp
	 * @return string
	 */
	private static function last_update_label( $timestamp ) {
		$timestamp = (int) $timestamp;
		if ( $timestamp <= 0 ) {
			return 'آخرین بروزرسانی: هنوز انجام نشده';
		}

		return 'آخرین بروزرسانی: ' . "\xE2\x80\x8E" . qb_datetime_shamsi( $timestamp ) . "\xE2\x80\x8E" . ' (' . self::age_label( time() - $timestamp ) . ' پیش)';
	}

	/**
	 * Window time label in site time (minutes are shifted to show '23:59').
	 *
	 * @param string $mysql_date
	 * @param int    $offset_minutes
	 * @return string
	 */
	private static function window_time_label( $mysql_date, $offset_minutes = 0 ) {
		$dt = date_create( (string) $mysql_date, wp_timezone() );
		if ( ! $dt ) {
			return '';
		}

		if ( 0 !== (int) $offset_minutes ) {
			$sign = $offset_minutes > 0 ? '+' : '-';
			$dt->modify( $sign . abs( (int) $offset_minutes ) . ' minutes' );
		}

		return $dt->format( 'H:i' );
	}

	/**
	 * Human-readable time difference (independent of the WordPress locale).
	 *
	 * @param int $seconds
	 * @return string
	 */
	private static function age_label( $seconds ) {
		$seconds = max( 0, (int) $seconds );

		if ( $seconds < 60 ) {
			return 'لحظاتی';
		}

		$minutes = (int) floor( $seconds / 60 );
		if ( $minutes < 60 ) {
			return $minutes . ' دقیقه';
		}

		$hours = (int) floor( $minutes / 60 );
		if ( $hours < 24 ) {
			return $hours . ' ساعت';
		}

		return (int) floor( $hours / 24 ) . ' روز';
	}

	/**
	 * The 'syncing' pill with a pulsing dot.
	 *
	 * @return string
	 */
	private static function running_pill_html() {
		return '<span class="qb-pill qb-pill--live">در حال بروزرسانی<span class="qb-live-dot"></span></span>';
	}

	public function render_deleted_products_page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$history = get_option( 'qb_deleted_products_history', array() );
		?>
		<div class="wrap">
			<h1 class="wp-heading-inline">محصولات حذف‌شده از فروشگاه</h1>
			<hr class="wp-header-end">
			<p>این محصول‌ها دیگر در فروشگاه مبدأ (با سلام یا دیجی فای) پیدا نشدند؛ برای همین از بروزرسانی خودکار خارج شدند و ناموجود شدند.</p>
			<?php if ( empty( $history ) || ! is_array( $history ) ) : ?>
				<div class="notice notice-info inline"><p>هنوز محصولی حذف نشده است.</p></div>
			<?php else : ?>
				<p style="margin-bottom: 10px;">
					<button type="button" class="button button-secondary" id="qb_clear_deleted_btn" style="color:#d63638; border-color:#d63638;">پاک کردن تاریخچه</button>
				</p>
				<table class="wp-list-table widefat fixed striped">
					<thead>
						<tr>
							<th>نام محصول</th>
							<th>نوع فروشگاه</th>
							<th>نام فروشگاه</th>
							<th>تاریخ حذف</th>
						</tr>
					</thead>
					<tbody>
						<?php foreach ( $history as $entry ) : ?>
							<tr>
								<td>
									<a href="<?php echo esc_url( get_edit_post_link( $entry['product_id'] ) ); ?>">
										<?php echo esc_html( $entry['product_name'] ); ?>
									</a>
								</td>
								<td><?php echo esc_html( qb_store_type_label( $entry['store_type'] ) ); ?></td>
								<td><?php echo esc_html( $entry['store_name'] ? $entry['store_name'] : '-' ); ?></td>
								<td><bdi dir="ltr"><?php echo esc_html( qb_datetime_shamsi( $entry['deleted_at'] ) ); ?></bdi></td>
							</tr>
						<?php endforeach; ?>
					</tbody>
				</table>
			<?php endif; ?>
		</div>
		<?php
	}

	/**
	 * 'Products with errors' page: products that failed in the last completed sync,
	 * with single and bulk resync buttons.
	 */
	public function render_sync_errors_page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$archive   = get_option( QB_Sync_Service::LAST_CYCLE_OPTION );
		$errors    = ( is_array( $archive ) && isset( $archive['items']['errors'] ) && is_array( $archive['items']['errors'] ) ) ? $archive['items']['errors'] : array();
		$resync    = get_option( 'qb_last_error_resync' );
		?>
		<div class="wrap">
			<h1 class="wp-heading-inline">محصولات با خطا</h1>
			<hr class="wp-header-end">
			<p>این محصول‌ها در آخرین بروزرسانی کامل با مشکل روبه‌رو شدند.</p>

			<input type="hidden" id="qb_resync_baseline" value="<?php echo esc_attr( ( is_array( $resync ) && ! empty( $resync['finished_at'] ) ) ? (string) $resync['finished_at'] : '' ); ?>" />

			<?php echo $this->render_tick_stats(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>

			<?php if ( empty( $errors ) ) : ?>
				<div class="notice notice-success inline"><p>در آخرین بروزرسانی کامل، خطایی ثبت نشده است.</p></div>
			<?php else : ?>
				<p class="qb-resync-toolbar">
					<button type="button" class="button button-primary" id="qb_resync_errors_btn">بروزرسانی همهٔ این محصول‌ها</button>
					<span id="qb_resync_errors_msg" class="qb-resync-msg" role="status" aria-live="polite"></span>
				</p>

				<table id="qb_errors_table" class="wp-list-table widefat fixed striped">
					<thead>
						<tr>
							<th style="width:28%;">نام محصول</th>
							<th style="width:20%;">فروشگاه</th>
							<th>پیام خطا</th>
							<th style="width:16%;">وضعیت</th>
						</tr>
					</thead>
					<tbody>
						<?php foreach ( $errors as $item ) : ?>
							<?php
							$id          = isset( $item['id'] ) ? (int) $item['id'] : 0;
							$name        = ( isset( $item['name'] ) && '' !== (string) $item['name'] ) ? (string) $item['name'] : ( '#' . $id );
							$message     = isset( $item['message'] ) ? (string) $item['message'] : '';
							$store_type  = $id ? get_post_meta( $id, '_yf_qeymat_store_type', true ) : '';
							$store_name  = $id ? get_post_meta( $id, '_yf_qeymat_store_name', true ) : '';
							$store_url   = $id ? get_post_meta( $id, '_yf_qeymat_store_url', true ) : '';
							$store_label = $store_type ? qb_store_type_label( $store_type ) : '—';
							$store_extra = (string) $store_name;

							if ( $store_url ) {
								$host        = (string) wp_parse_url( $store_url, PHP_URL_HOST );
								$store_extra = ( $store_extra && $host ) ? ( $store_extra . ' · ' . $host ) : ( $store_extra ? $store_extra : $host );
							}
							?>
							<tr data-product-id="<?php echo esc_attr( $id ); ?>">
								<td>
									<?php if ( $id && get_edit_post_link( $id ) ) : ?>
										<a href="<?php echo esc_url( get_edit_post_link( $id ) ); ?>"><?php echo esc_html( $name ); ?></a>
									<?php else : ?>
										<?php echo esc_html( $name ); ?>
									<?php endif; ?>
								</td>
								<td>
									<span class="qb-store-type"><?php echo esc_html( $store_label ); ?></span>
									<?php if ( '' !== $store_extra ) : ?>
										<span style="display:block;color:#646970;font-size:12px;"><bdi dir="ltr"><?php echo esc_html( $store_extra ); ?></bdi></span>
									<?php endif; ?>
								</td>
								<td class="qb-error-message"><?php echo esc_html( '' !== $message ? $message : '—' ); ?></td>
								<td>
									<?php if ( $id ) : ?>
										<button type="button" class="button button-small qb-resync-btn" data-identifier="<?php echo esc_attr( $id ); ?>">بروزرسانی</button>
										<span class="qb-resync-status" role="status" aria-live="polite"></span>
									<?php endif; ?>
								</td>
							</tr>
						<?php endforeach; ?>
					</tbody>
				</table>
			<?php endif; ?>
		</div>
		<?php
	}

	public function render_log_page() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}

		$per_page = (int) apply_filters( 'qb_log_per_page', 50 );
		if ( $per_page < 1 ) {
			$per_page = 50;
		}

		$total = QB_Log::count_logs();
		$pages = max( 1, (int) ceil( $total / $per_page ) );

		$paged = isset( $_GET['paged'] ) ? absint( wp_unslash( $_GET['paged'] ) ) : 1;
		$paged = max( 1, min( $paged, $pages ) );

		$offset = ( $paged - 1 ) * $per_page;
		$rows   = QB_Log::get_logs( $per_page, $offset );

		$pagination = '';
		if ( $pages > 1 ) {
			$pagination = paginate_links(
				array(
					'base'      => add_query_arg(
						array(
							'page'  => 'qb-sync-log',
							'paged' => '%#%',
						),
						admin_url( 'admin.php' )
					),
					'format'    => '',
					'current'   => $paged,
					'total'     => $pages,
					'prev_text' => '‹',
					'next_text' => '›',
					'type'      => 'plain',
				)
			);
		}
		?>
		<div class="wrap">
			<h1 class="wp-heading-inline">گزارش بروزرسانی</h1>
			<hr class="wp-header-end">

			<p>
				<button type="button" class="button" id="qb_clear_log_btn" style="color:#d63638; border-color:#d63638;">پاک کردن گزارش</button>
			</p>

			<?php if ( empty( $rows ) ) : ?>
				<div class="notice notice-info inline"><p>هنوز گزارشی ثبت نشده است.</p></div>
			<?php else : ?>
				<p class="qb-log-summary">
					<?php
					echo esc_html(
						sprintf(
							'%1$s گزارش · صفحهٔ %2$s از %3$s',
							number_format_i18n( $total ),
							number_format_i18n( $paged ),
							number_format_i18n( $pages )
						)
					);
					?>
				</p>

				<?php if ( '' !== $pagination ) : ?>
					<div class="tablenav top">
						<div class="tablenav-pages" aria-label="صفحه‌بندی گزارش">
							<span class="displaying-num"><?php echo esc_html( number_format_i18n( $total ) ); ?> مورد</span>
							<?php echo $pagination; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
						</div>
					</div>
				<?php endif; ?>

				<table class="wp-list-table widefat fixed striped">
					<thead>
						<tr>
							<th style="width:150px;">تاریخ</th>
							<th style="width:80px;">سطح</th>
							<th style="width:90px;">محصول</th>
							<th style="width:100px;">فروشگاه</th>
							<th>پیام</th>
						</tr>
					</thead>
					<tbody>
						<?php foreach ( $rows as $row ) : ?>
							<tr>
								<td><bdi dir="ltr"><?php echo esc_html( qb_datetime_shamsi( $row->created_at ) ); ?></bdi></td>
								<td>
									<?php if ( 'error' === $row->level ) : ?>
										<span style="color:#d63638;font-weight:600;">خطا</span>
									<?php else : ?>
										<span style="color:#00a32a;">اطلاع</span>
									<?php endif; ?>
								</td>
								<td>
									<?php if ( $row->product_id ) : ?>
										<a href="<?php echo esc_url( get_edit_post_link( (int) $row->product_id ) ); ?>">#<?php echo (int) $row->product_id; ?></a>
									<?php else : ?>
										-
									<?php endif; ?>
								</td>
								<td><?php echo esc_html( qb_store_type_label( (string) $row->store_type ) ); ?></td>
								<td><?php echo esc_html( $row->message ); ?></td>
							</tr>
						<?php endforeach; ?>
					</tbody>
				</table>

				<?php if ( '' !== $pagination ) : ?>
					<div class="tablenav bottom">
						<div class="tablenav-pages" aria-label="صفحه‌بندی گزارش">
							<span class="displaying-num"><?php echo esc_html( number_format_i18n( $total ) ); ?> مورد</span>
							<?php echo $pagination; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
						</div>
					</div>
				<?php endif; ?>
			<?php endif; ?>
		</div>
		<?php
	}
}
