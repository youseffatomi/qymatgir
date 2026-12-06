<?php
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! class_exists( 'WP_List_Table' ) ) {
	require_once ABSPATH . 'wp-admin/includes/class-wp-list-table.php';
}

/**
 * List table for products linked to Qeymat Begir (using the default WordPress style).
 */
class QB_Products_List_Table extends WP_List_Table {

	const PER_PAGE = 20;

	public function __construct() {
		parent::__construct(
			array(
				'singular' => 'product',
				'plural'   => 'products',
				'ajax'     => false,
			)
		);
	}

	public function get_columns() {
		return array(
			'cb'           => '<input type="checkbox" />',
			'name'         => 'نام محصول',
			'store_name'   => 'نام فروشگاه',
			'store_type'   => 'نوع فروشگاه',
			'stock_status' => 'وضعیت موجودی',
			'last_update'  => 'آخرین بروزرسانی',
		);
	}

	protected function get_sortable_columns() {
		return array(
			'name'        => array( 'title', false ),
			'last_update' => array( 'last_update', true ),
		);
	}

	protected function get_bulk_actions() {
		return array(
			'qb_unlink' => 'حذف اتصال (توقف بروزرسانی)',
		);
	}

	public function prepare_items() {
		$this->_column_headers = array( $this->get_columns(), array(), $this->get_sortable_columns() );

		$per_page     = self::PER_PAGE;
		$current_page = $this->get_pagenum();

		$search     = isset( $_REQUEST['s'] ) ? sanitize_text_field( wp_unslash( $_REQUEST['s'] ) ) : '';
		$store_name = isset( $_REQUEST['qb_store_name'] ) ? sanitize_text_field( wp_unslash( $_REQUEST['qb_store_name'] ) ) : '';
		$orderby    = isset( $_REQUEST['orderby'] ) ? sanitize_text_field( wp_unslash( $_REQUEST['orderby'] ) ) : 'date';
		$order      = ( isset( $_REQUEST['order'] ) && 'ASC' === strtoupper( $_REQUEST['order'] ) ) ? 'ASC' : 'DESC';

		$meta_query   = array( 'relation' => 'AND' );
		$meta_query[] = array(
			'key'     => '_yf_qeymat_store_type',
			'value'   => array( 'basalam', 'digify', 'pakhshefahim', 'sazito' ),
			'compare' => 'IN',
		);

		if ( $store_name ) {
			$meta_query[] = array(
				'key'     => '_yf_qeymat_store_name',
				'value'   => $store_name,
				'compare' => '=',
			);
		}

		$args = array(
			'post_type'      => 'product',
			'post_status'    => 'publish',
			'posts_per_page' => $per_page,
			'paged'          => $current_page,
			'meta_query'     => $meta_query,
		);

		if ( $search ) {
			$args['s'] = $search;
		}

		if ( 'last_update' === $orderby ) {
			$args['meta_key'] = '_yf_qeymat_last_update';
			$args['orderby']  = 'meta_value';
			$args['order']    = $order;
		} else {
			$args['orderby'] = ( 'title' === $orderby ) ? 'title' : 'date';
			$args['order']   = $order;
		}

		$query       = new WP_Query( $args );
		$this->items = $query->posts;

		$this->set_pagination_args(
			array(
				'total_items' => $query->found_posts,
				'per_page'    => $per_page,
				'total_pages' => $query->max_num_pages,
			)
		);
	}

	protected function column_cb( $item ) {
		return sprintf( '<input type="checkbox" name="product[]" value="%d" />', $item->ID );
	}

	public function column_name( $item ) {
		$edit_link = get_edit_post_link( $item->ID );
		$title     = '' !== $item->post_title ? $item->post_title : '(بدون عنوان)';

		$actions = array(
			'edit'   => '<a href="' . esc_url( $edit_link ) . '">ویرایش</a>',
			'unlink' => '<a href="' . esc_url( $this->get_unlink_url( $item->ID ) ) . '" style="color:#d63638;" onclick="return confirm(\'اتصال این محصول قطع شود؟ بروزرسانی خودکارش متوقف می‌شود.\');">حذف اتصال</a>',
		);

		return '<strong><a class="row-title" href="' . esc_url( $edit_link ) . '">' . esc_html( $title ) . '</a></strong>'
			. $this->row_actions( $actions );
	}

	public function column_store_name( $item ) {
		$value = get_post_meta( $item->ID, '_yf_qeymat_store_name', true );
		return esc_html( $value ? $value : '-' );
	}

	public function column_store_type( $item ) {
		$type = get_post_meta( $item->ID, '_yf_qeymat_store_type', true );
		return esc_html( qb_store_type_label( $type ) );
	}

	public function column_stock_status( $item ) {
		return self::get_stock_status_html( $item->ID );
	}

	public function column_last_update( $item ) {
		$updated = get_post_meta( $item->ID, '_yf_qeymat_last_update', true );
		return $updated ? '<bdi dir="ltr">' . esc_html( qb_datetime_shamsi( $updated ) ) . '</bdi>' : '-';
	}

	protected function extra_tablenav( $which ) {
		if ( 'top' !== $which ) {
			return;
		}

		$store_name = isset( $_REQUEST['qb_store_name'] ) ? sanitize_text_field( wp_unslash( $_REQUEST['qb_store_name'] ) ) : '';
		$stores     = $this->get_store_names();
		?>
		<div class="alignleft actions">
			<select name="qb_store_name">
				<option value="">همه فروشگاه‌ها</option>
				<?php foreach ( $stores as $name ) : ?>
					<option value="<?php echo esc_attr( $name ); ?>" <?php selected( $store_name, $name ); ?>><?php echo esc_html( $name ); ?></option>
				<?php endforeach; ?>
			</select>
			<?php submit_button( 'فیلتر', '', '', false, array( 'id' => 'qb-filter-submit' ) ); ?>
		</div>
		<?php
	}

	private function get_store_names() {
		global $wpdb;

		$sql = "
			SELECT DISTINCT sn.meta_value
			FROM {$wpdb->postmeta} sn
			INNER JOIN {$wpdb->postmeta} st
				ON st.post_id = sn.post_id
				AND st.meta_key = '_yf_qeymat_store_type'
				AND st.meta_value IN ('basalam', 'digify', 'pakhshefahim', 'sazito')
			INNER JOIN {$wpdb->posts} p
				ON p.ID = sn.post_id
				AND p.post_type = 'product'
				AND p.post_status = 'publish'
			WHERE sn.meta_key = '_yf_qeymat_store_name'
				AND sn.meta_value <> ''
			ORDER BY sn.meta_value ASC
		";

		$names = $wpdb->get_col( $sql );
		return is_array( $names ) ? $names : array();
	}

	public function no_items() {
		echo 'محصولی پیدا نشد.';
	}

	private function get_unlink_url( $id ) {
		$url = add_query_arg(
			array(
				'page'    => 'qb-products-list',
				'action'  => 'qb_unlink',
				'product' => $id,
			),
			admin_url( 'admin.php' )
		);

		return wp_nonce_url( $url, 'bulk-products' );
	}

	public static function get_stock_status_html( $post_id ) {
		$product = wc_get_product( $post_id );
		if ( ! $product ) {
			return '<span style="color:#999;">-</span>';
		}

		if ( $product->is_type( 'variable' ) ) {
			$children = $product->get_children();
			if ( empty( $children ) ) {
				return '<span style="color:#d63638;font-weight:600;">ناموجود</span>';
			}
			$in_stock = false;
			foreach ( $children as $child_id ) {
				$child = wc_get_product( $child_id );
				if ( $child && 'instock' === $child->get_stock_status() ) {
					$in_stock = true;
					break;
				}
			}
			return $in_stock
				? '<span style="color:#00a32a;font-weight:600;">موجود</span>'
				: '<span style="color:#d63638;font-weight:600;">ناموجود</span>';
		}

		$status = $product->get_stock_status();
		if ( 'instock' === $status ) {
			$qty   = $product->get_stock_quantity();
			$label = $qty ? "موجود ({$qty})" : 'موجود';
			return '<span style="color:#00a32a;font-weight:600;">' . $label . '</span>';
		} elseif ( 'onbackorder' === $status ) {
			return '<span style="color:#dba617;font-weight:600;">پیش‌سفارش</span>';
		}

		return '<span style="color:#d63638;font-weight:600;">ناموجود</span>';
	}
}
