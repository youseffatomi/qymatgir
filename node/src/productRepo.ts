import { q, one, table } from './db';

export interface SyncItem {
  id: number;
  store_type: string;
  store_url: string;
  product_id: string;
  porsant: number;
  porsant_type: string;
  store_name: string;
  last_update: string;
}

const ELIGIBLE_JOINS = `
  FROM ${table('posts')} p
  JOIN ${table('postmeta')} st ON st.post_id = p.ID AND st.meta_key = '_yf_qeymat_store_type' AND st.meta_value IN ('basalam','digify','pakhshefahim','sazito')
  JOIN ${table('postmeta')} ext ON ext.post_id = p.ID AND ext.meta_key = '_yf_qeymat_product_id' AND ext.meta_value <> ''
  LEFT JOIN ${table('postmeta')} su ON su.post_id = p.ID AND su.meta_key = '_yf_qeymat_store_url'
  LEFT JOIN ${table('postmeta')} po ON po.post_id = p.ID AND po.meta_key = '_yf_qeymat_porsant'
  LEFT JOIN ${table('postmeta')} pt ON pt.post_id = p.ID AND pt.meta_key = '_yf_qeymat_porsant_type'
  LEFT JOIN ${table('postmeta')} sn ON sn.post_id = p.ID AND sn.meta_key = '_yf_qeymat_store_name'
  LEFT JOIN ${table('postmeta')} lu ON lu.post_id = p.ID AND lu.meta_key = '_yf_qeymat_last_update'
`;

interface RawItem {
  id: number | string;
  store_type: string;
  store_url: string | null;
  product_id: string;
  porsant: string | null;
  porsant_type: string | null;
  store_name: string | null;
  last_update: string | null;
}

/** Pick the next chunk: oldest last_update first, skipping anything synced after the run cursor. */
export async function fetchChunk(cursor: string, limit: number): Promise<SyncItem[]> {
  const rows = await q<RawItem>(
    `SELECT p.ID AS id, st.meta_value AS store_type, su.meta_value AS store_url,
            ext.meta_value AS product_id, po.meta_value AS porsant, pt.meta_value AS porsant_type,
            sn.meta_value AS store_name, COALESCE(lu.meta_value,'') AS last_update
     ${ELIGIBLE_JOINS}
     WHERE p.post_type = 'product' AND p.post_status = 'publish'
       AND COALESCE(lu.meta_value,'') < ?
     ORDER BY COALESCE(lu.meta_value,'') ASC, p.ID ASC
     LIMIT ?`,
    [cursor, limit],
  );

  return rows.map((row) => ({
    id: Number(row.id),
    store_type: String(row.store_type || ''),
    store_url: String(row.store_url || ''),
    product_id: String(row.product_id || ''),
    porsant: Number(row.porsant || 0),
    porsant_type: String(row.porsant_type || 'add'),
    store_name: String(row.store_name || ''),
    last_update: String(row.last_update || ''),
  }));
}

/**
 * Count syncable products. When a cursor is given, only products not synced after the cursor
 * (usually the start of this run) are counted (same filter as fetchChunk).
 * That way the progress denominator and the archive total match the actual work done in this run.
 */
export async function countEligible(cursor?: string): Promise<number> {
  if (cursor) {
    const row = await one<{ c: number }>(
      `SELECT COUNT(DISTINCT p.ID) AS c ${ELIGIBLE_JOINS}
       WHERE p.post_type = 'product' AND p.post_status = 'publish'
         AND COALESCE(lu.meta_value,'') < ?`,
      [cursor],
    );
    return row ? Number(row.c) : 0;
  }

  const row = await one<{ c: number }>(
    `SELECT COUNT(DISTINCT p.ID) AS c ${ELIGIBLE_JOINS}
     WHERE p.post_type = 'product' AND p.post_status = 'publish'`,
  );
  return row ? Number(row.c) : 0;
}

/** Number of published products that have store meta (including incomplete links). */
export async function countTyped(): Promise<number> {
  const row = await one<{ c: number }>(
    `SELECT COUNT(DISTINCT p.ID) AS c
     FROM ${table('posts')} p
     JOIN ${table('postmeta')} st ON st.post_id = p.ID AND st.meta_key = '_yf_qeymat_store_type' AND st.meta_value IN ('basalam','digify','pakhshefahim','sazito')
     WHERE p.post_type = 'product' AND p.post_status = 'publish'`,
  );
  return row ? Number(row.c) : 0;
}

/** Product names for the archive cards (one read query). */
export async function titles(ids: number[]): Promise<Record<number, string>> {
  const unique = Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0)));
  if (unique.length === 0) {
    return {};
  }

  const placeholders = unique.map(() => '?').join(',');
  const rows = await q<{ ID: number; post_title: string }>(
    `SELECT ID, post_title FROM ${table('posts')} WHERE ID IN (${placeholders})`,
    unique,
  );

  const out: Record<number, string> = {};
  for (const row of rows) {
    out[Number(row.ID)] = String(row.post_title || '');
  }
  return out;
}

/** A single product (for the meta box). */
export async function getItem(productId: number): Promise<SyncItem | null> {
  const rows = await q<RawItem>(
    `SELECT p.ID AS id, st.meta_value AS store_type, su.meta_value AS store_url,
            ext.meta_value AS product_id, po.meta_value AS porsant, pt.meta_value AS porsant_type,
            sn.meta_value AS store_name, COALESCE(lu.meta_value,'') AS last_update
     ${ELIGIBLE_JOINS}
     WHERE p.ID = ? AND p.post_type = 'product' AND p.post_status = 'publish'
     LIMIT 1`,
    [productId],
  );

  if (rows.length === 0) {
    return null;
  }

  const row = rows[0];
  return {
    id: Number(row.id),
    store_type: String(row.store_type || ''),
    store_url: String(row.store_url || ''),
    product_id: String(row.product_id || ''),
    porsant: Number(row.porsant || 0),
    porsant_type: String(row.porsant_type || 'add'),
    store_name: String(row.store_name || ''),
    last_update: String(row.last_update || ''),
  };
}

/**
 * Resolve a WordPress product ID from an input identifier.
 * A numeric input is treated as an ID; anything else is treated as a slug (post_name).
 */
export async function resolveProductId(identifier: string | number): Promise<number | null> {
  const raw = String(identifier === undefined || identifier === null ? '' : identifier).trim();
  if (raw === '') {
    return null;
  }

  if (/^\d+$/.test(raw)) {
    const row = await one<{ ID: number }>(
      `SELECT ID FROM ${table('posts')} WHERE ID = ? AND post_type = 'product' LIMIT 1`,
      [Number(raw)],
    );
    return row ? Number(row.ID) : null;
  }

  const row = await one<{ ID: number }>(
    `SELECT ID FROM ${table('posts')} WHERE post_name = ? AND post_type = 'product' LIMIT 1`,
    [raw],
  );
  return row ? Number(row.ID) : null;
}

/** Is the product still linked to the plugin? */
export async function isLinked(productId: number): Promise<boolean> {
  const row = await one<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM ${table('postmeta')} st
     JOIN ${table('postmeta')} ext ON ext.post_id = st.post_id AND ext.meta_key = '_yf_qeymat_product_id' AND ext.meta_value <> ''
     WHERE st.post_id = ? AND st.meta_key = '_yf_qeymat_store_type' AND st.meta_value IN ('basalam','digify','pakhshefahim','sazito')`,
    [productId],
  );
  return !!row && Number(row.c) > 0;
}

/** Highest _yf_qeymat_last_update among linked products (timestamp). */
export async function lastUpdateTimestamp(): Promise<number> {
  const row = await one<{ m: string | null }>(
    `SELECT MAX(lu.meta_value) AS m
     FROM ${table('postmeta')} lu
     JOIN ${table('posts')} p ON p.ID = lu.post_id
     JOIN ${table('postmeta')} st ON st.post_id = p.ID AND st.meta_key = '_yf_qeymat_store_type' AND st.meta_value IN ('basalam','digify','pakhshefahim','sazito')
     WHERE lu.meta_key = '_yf_qeymat_last_update' AND p.post_type = 'product' AND p.post_status = 'publish'`,
  );

  const value = row && row.m ? String(row.m) : '';
  if (!value) {
    return 0;
  }
  const ms = Date.parse(value.replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

export function metaKeys(): string[] {
  return [
    '_yf_qeymat_store_type',
    '_yf_qeymat_store_url',
    '_yf_qeymat_product_id',
    '_yf_qeymat_porsant',
    '_yf_qeymat_porsant_type',
    '_yf_qeymat_store_name',
    '_yf_qeymat_last_update',
  ];
}
