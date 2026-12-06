import { q, one, table } from './db';
import { phpMaybeUnserialize } from './php';

/**
 * Read a product's current state directly from the WordPress/WooCommerce database.
 *
 * Only `SELECT`s on `posts`/`postmeta`/term tables and WooCommerce attribute tables;
 * this module never writes. It replaces WooCommerce REST reads in the comparison
 * path, so an unchanged product makes no REST requests.
 */

export interface VariationSnapshot {
  id: number;
  regular: string;
  sale: string;
  /** WooCommerce sale start/end dates; carried over when a variation is rebuilt. */
  saleDatesFrom: string;
  saleDatesTo: string;
  /** 'yes' means the variation is listed on the amazing-offers page. */
  specialOffers: string;
  /** 'yes' means the variation is listed in the amazing-offers slider. */
  insliderSpecialOffers: string;
  /** Term slug of the amazing-offers category ('' means not set). */
  offProductCat: string;
  stock: number;
  manageStock: boolean;
  /** null means the attributes couldn't be reconstructed; the product is treated as changed. */
  attrs: Record<string, string> | null;
}

export interface ProductSnapshot {
  found: boolean;
  type: string;
  regular: string;
  sale: string;
  stock: number;
  manageStock: boolean;
  stockStatus: string;
  variations: VariationSnapshot[];
  variationsResolved: boolean;
}

export interface SnapshotOptions {
  /** Only read variations when needed (variable or deleted product). */
  withVariations?: boolean;
}

interface AttributeDefinition {
  label: string;
  isTaxonomy: boolean;
}

function emptySnapshot(): ProductSnapshot {
  return {
    found: false,
    type: 'simple',
    regular: '',
    sale: '',
    stock: 0,
    manageStock: false,
    stockStatus: '',
    variations: [],
    variationsResolved: true,
  };
}

/** `_manage_stock` is usually yes/no; 1/true is accepted too, just in case. */
function toBool(value: string | undefined): boolean {
  const normalized = String(value ?? '').trim().toLowerCase();
  return normalized === 'yes' || normalized === '1' || normalized === 'true';
}

function toStock(value: string | undefined): number {
  const number = Number(String(value ?? '').trim());
  return Number.isFinite(number) ? number : 0;
}

/** `_product_attributes` is a PHP-serialized array. */
function parseAttributes(raw: string | undefined): Map<string, AttributeDefinition> {
  const result = new Map<string, AttributeDefinition>();
  if (!raw) {
    return result;
  }

  let parsed: unknown;
  try {
    parsed = phpMaybeUnserialize(raw);
  } catch {
    return result;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return result;
  }

  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') {
      continue;
    }
    const definition = value as Record<string, unknown>;
    const isTaxonomy = Number(definition.is_taxonomy) === 1 || definition.is_taxonomy === true;
    result.set(String(key), {
      label: String(definition.name || key),
      isTaxonomy,
    });
  }

  return result;
}

/** Map of `pa_<name>` → human label from the WooCommerce attribute tables. */
async function loadTaxonomyLabels(): Promise<Map<string, string>> {
  const rows = await q<{ attribute_name: string; attribute_label: string }>(
    `SELECT attribute_name, attribute_label FROM ${table('woocommerce_attribute_taxonomies')}`,
  );

  const labels = new Map<string, string>();
  for (const row of rows) {
    const name = String(row.attribute_name || '').toLowerCase();
    if (!name) {
      continue;
    }
    labels.set('pa_' + name, String(row.attribute_label || name));
  }
  return labels;
}

/** Map of `taxonomy\0slug` → term name (for taxonomy attributes). */
async function loadTermNames(taxonomies: string[]): Promise<Map<string, string>> {
  if (taxonomies.length === 0) {
    return new Map();
  }

  const placeholders = taxonomies.map(() => '?').join(',');
  const rows = await q<{ taxonomy: string; slug: string; name: string }>(
    `SELECT tt.taxonomy, t.slug, t.name
     FROM ${table('terms')} t
     JOIN ${table('term_taxonomy')} tt ON tt.term_id = t.term_id
     WHERE tt.taxonomy IN (${placeholders})`,
    taxonomies,
  );

  const names = new Map<string, string>();
  for (const row of rows) {
    names.set(String(row.taxonomy).toLowerCase() + '\u0000' + String(row.slug), String(row.name));
  }
  return names;
}

async function readVariations(
  productId: number,
  attributes: Map<string, AttributeDefinition>,
): Promise<{ items: VariationSnapshot[]; resolved: boolean }> {
  const posts = await q<{ ID: number }>(
    `SELECT ID FROM ${table('posts')}
     WHERE post_parent = ? AND post_type = 'product_variation' AND post_status <> 'trash'
     ORDER BY ID`,
    [productId],
  );

  if (posts.length === 0) {
    return { items: [], resolved: true };
  }

  const ids = posts.map((post) => Number(post.ID));
  const placeholders = ids.map(() => '?').join(',');
  const rows = await q<{ post_id: number; meta_key: string; meta_value: string | null }>(
    `SELECT post_id, meta_key, meta_value FROM ${table('postmeta')}
     WHERE post_id IN (${placeholders})
       AND (meta_key IN ('_regular_price','_sale_price','_sale_price_dates_from','_sale_price_dates_to','_stock','_manage_stock','special_offers','inslider_special_offers','off_product_cat')
            OR LEFT(meta_key, 10) = 'attribute_')`,
    ids,
  );

  const grouped = new Map<number, Map<string, string>>();
  for (const id of ids) {
    grouped.set(id, new Map<string, string>());
  }
  for (const row of rows) {
    grouped.get(Number(row.post_id))?.set(String(row.meta_key), String(row.meta_value ?? ''));
  }

  // Taxonomy attributes (`attribute_pa_*`) for resolving a slug to a term name.
  const taxonomies = new Set<string>();
  for (const row of rows) {
    const key = String(row.meta_key);
    if (key.startsWith('attribute_pa_')) {
      taxonomies.add(key.slice('attribute_'.length));
    }
  }

  let taxonomyLabels = new Map<string, string>();
  let termNames = new Map<string, string>();
  if (taxonomies.size > 0) {
    taxonomyLabels = await loadTaxonomyLabels();
    termNames = await loadTermNames(Array.from(taxonomies));
  }

  const items: VariationSnapshot[] = [];
  let resolved = true;

  for (const id of ids) {
    const meta = grouped.get(id) || new Map<string, string>();
    const attrs: Record<string, string> = {};
    let variationResolved = true;

    for (const [key, rawValue] of meta) {
      if (!key.startsWith('attribute_')) {
        continue;
      }

      const option = String(rawValue ?? '');
      // WooCommerce REST omits empty values from attributes.
      if (option === '') {
        continue;
      }

      const suffix = key.slice('attribute_'.length);
      const definition = attributes.get(suffix);
      if (!definition) {
        variationResolved = false;
        continue;
      }

      if (definition.isTaxonomy) {
        const label = taxonomyLabels.get(suffix.toLowerCase()) || definition.label;
        const defaultValue = termNames.get(suffix.toLowerCase() + '\u0000' + option);
        if (defaultValue === undefined) {
          variationResolved = false;
          continue;
        }
        attrs[label] = defaultValue;
      } else {
        attrs[definition.label] = option;
      }
    }

    if (!variationResolved) {
      resolved = false;
    }

    items.push({
      id,
      regular: String(meta.get('_regular_price') ?? ''),
      sale: String(meta.get('_sale_price') ?? ''),
      saleDatesFrom: String(meta.get('_sale_price_dates_from') ?? ''),
      saleDatesTo: String(meta.get('_sale_price_dates_to') ?? ''),
      specialOffers: String(meta.get('special_offers') ?? ''),
      insliderSpecialOffers: String(meta.get('inslider_special_offers') ?? ''),
      offProductCat: String(meta.get('off_product_cat') ?? ''),
      stock: toStock(meta.get('_stock')),
      manageStock: toBool(meta.get('_manage_stock')),
      attrs: variationResolved ? attrs : null,
    });
  }

  return { items, resolved };
}

/**
 * Current state of a product. If it doesn't exist (or is in the trash), it returns
 * `found: false`, which is the equivalent of a 404 from WooCommerce REST.
 */
export async function readProductSnapshot(
  id: number,
  options: SnapshotOptions = {},
): Promise<ProductSnapshot> {
  const product = await one<{ post_type: string; post_status: string }>(
    `SELECT post_type, post_status FROM ${table('posts')} WHERE ID = ? LIMIT 1`,
    [id],
  );

  if (!product || product.post_type !== 'product' || product.post_status === 'trash') {
    return emptySnapshot();
  }

  const metaRows = await q<{ meta_key: string; meta_value: string | null }>(
    `SELECT meta_key, meta_value FROM ${table('postmeta')}
     WHERE post_id = ? AND meta_key IN
       ('_regular_price','_sale_price','_stock','_manage_stock','_stock_status','_product_attributes')`,
    [id],
  );

  const meta = new Map<string, string>();
  for (const row of metaRows) {
    meta.set(String(row.meta_key), String(row.meta_value ?? ''));
  }

  const typeRow = await one<{ slug: string }>(
    `SELECT t.slug
     FROM ${table('term_relationships')} tr
     JOIN ${table('term_taxonomy')} tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
     JOIN ${table('terms')} t ON t.term_id = tt.term_id
     WHERE tr.object_id = ? AND tt.taxonomy = 'product_type'
     LIMIT 1`,
    [id],
  );

  const snapshot: ProductSnapshot = {
    found: true,
    type: typeRow && typeRow.slug ? String(typeRow.slug) : 'simple',
    regular: String(meta.get('_regular_price') ?? ''),
    sale: String(meta.get('_sale_price') ?? ''),
    stock: toStock(meta.get('_stock')),
    manageStock: toBool(meta.get('_manage_stock')),
    stockStatus: String(meta.get('_stock_status') ?? ''),
    variations: [],
    variationsResolved: true,
  };

  if (options.withVariations) {
    const variations = await readVariations(id, parseAttributes(meta.get('_product_attributes')));
    snapshot.variations = variations.items;
    snapshot.variationsResolved = variations.resolved;
  }

  return snapshot;
}