import { exec, one, table } from './db';
import { nowMysql } from './clock';
import { phpMaybeUnserialize, phpSerialize } from './php';

const META_KEYS = [
  '_yf_qeymat_store_type',
  '_yf_qeymat_store_url',
  '_yf_qeymat_product_id',
  '_yf_qeymat_porsant',
  '_yf_qeymat_porsant_type',
  '_yf_qeymat_store_name',
  '_yf_qeymat_last_update',
];

/** Read a WordPress option (with unserialization). */
export async function getOption<T = unknown>(name: string): Promise<T | null> {
  const row = await one<{ option_value: string }>(
    `SELECT option_value FROM ${table('options')} WHERE option_name = ? LIMIT 1`,
    [name],
  );

  if (!row) {
    return null;
  }

  return phpMaybeUnserialize(row.option_value) as T;
}

/** Write/update an option in WordPress's serialized format (autoload off by default). */
export async function setOption(name: string, value: unknown, autoload = false): Promise<void> {
  const serialized = phpSerialize(value);

  await exec(
    `INSERT INTO ${table('options')} (option_name, option_value, autoload)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE option_value = VALUES(option_value), autoload = VALUES(autoload)`,
    [name, serialized, autoload ? 'yes' : 'no'],
  );
}

/** Update a product's last_update cursor (internal plugin metadata). */
export async function setLastUpdate(productId: number, value?: string): Promise<void> {
  const next = value === undefined ? nowMysql() : value;
  const result = await exec(
    `UPDATE ${table('postmeta')} SET meta_value = ? WHERE post_id = ? AND meta_key = '_yf_qeymat_last_update'`,
    [next, productId],
  );

  if (result.affectedRows === 0) {
    // The new value may equal the old one (affectedRows is 0 even though the row exists).
    const existing = await one<{ c: number }>(
      `SELECT COUNT(*) AS c FROM ${table('postmeta')} WHERE post_id = ? AND meta_key = '_yf_qeymat_last_update'`,
      [productId],
    );

    if (!existing || Number(existing.c) === 0) {
      await exec(
        `INSERT INTO ${table('postmeta')} (post_id, meta_key, meta_value) VALUES (?, '_yf_qeymat_last_update', ?)`,
        [productId, next],
      );
    }
  }
}

/** Remove all plugin meta from a product (takes it out of the sync rotation). */
export async function deletePluginMeta(productId: number): Promise<void> {
  const placeholders = META_KEYS.map(() => '?').join(',');
  await exec(
    `DELETE FROM ${table('postmeta')} WHERE post_id = ? AND meta_key IN (${placeholders})`,
    [productId, ...META_KEYS],
  );
}

/** Add a row to the sync log table. */
export async function addLog(
  productId: number,
  level: 'info' | 'error',
  storeType: string,
  message: string,
  context?: unknown,
): Promise<void> {
  await exec(
    `INSERT INTO ${table('qb_sync_log')} (created_at, product_id, level, store_type, message, context)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [nowMysql(), productId, level, storeType, message, context === undefined ? null : JSON.stringify(context)],
  );
}

export interface DeletedHistoryEntry {
  product_id: number;
  product_name: string;
  store_type: string;
  store_name: string;
  deleted_at: string;
  reason: string;
}

/** Add a deleted product to the history (max 50 entries, same option as before). */
export async function addDeletedHistory(entry: DeletedHistoryEntry): Promise<void> {
  const history = (await getOption<DeletedHistoryEntry[]>('qb_deleted_products_history')) || [];
  const list = Array.isArray(history) ? history : [];

  list.unshift(entry);
  await setOption('qb_deleted_products_history', list.slice(0, 50), true);
}

/** Site time offset from WordPress options (hours; half-hours are supported). */
export async function readSiteOffset(): Promise<number> {
  const gmt = await getOption<unknown>('gmt_offset');
  if (gmt !== null && gmt !== undefined && `${gmt}` !== '') {
    const value = parseFloat(String(gmt));
    if (Number.isFinite(value)) {
      return value;
    }
  }

  const zone = await getOption<unknown>('timezone_string');
  if (typeof zone === 'string' && zone) {
    return offsetForTimeZone(zone);
  }

  return 0;
}

function offsetForTimeZone(timeZone: string): number {
  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = formatter.formatToParts(now);
    const map: Record<string, number> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = parseInt(part.value, 10);
      }
    }
    const asUtc = Date.UTC(map.year, (map.month || 1) - 1, map.day || 1, map.hour || 0, map.minute || 0, map.second || 0);
    return Math.round(((asUtc - now.getTime()) / 3600000) * 2) / 2;
  } catch {
    return 0;
  }
}
