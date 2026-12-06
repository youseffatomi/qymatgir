import { config } from './config';
import { ping } from './db';
import { WooClient } from './wooClient';

export interface ReadyCheck {
  ok: boolean;
  prefix?: string;
  url?: string;
  error?: string;
}

export interface ReadyReport {
  ok: boolean;
  checks: Record<string, ReadyCheck>;
}

/**
 * Deep check of the Node service's connection to the database, WordPress, and WooCommerce.
 * It returns no secrets — only the status of each check and any error message.
 */
export async function checkReady(): Promise<ReadyReport> {
  const checks: Record<string, ReadyCheck> = {};

  // 1) Node shared token.
  checks.node_token = config.token
    ? { ok: true }
    : { ok: false, error: 'رمز سرویس بروزرسانی (QB_NODE_TOKEN) در .env تنظیم نشده است.' };

  // 2) Database.
  if (!config.db.user || !config.db.name) {
    checks.db = { ok: false, error: 'DB_USER یا DB_NAME در .env تنظیم نشده است.' };
  } else {
    try {
      await ping();
      checks.db = { ok: true, prefix: config.db.prefix };
    } catch (error) {
      checks.db = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // 3) WordPress.
  if (!config.wp.url) {
    checks.wordpress = { ok: false, error: 'WP_URL در .env تنظیم نشده است.' };
  } else {
    try {
      const response = await fetch(`${config.wp.url}/wp-json/`);
      checks.wordpress = {
        ok: response.status < 500,
        url: config.wp.url,
        error: response.status < 500 ? undefined : `وضعیت HTTP ${response.status}`,
      };
    } catch (error) {
      checks.wordpress = { ok: false, url: config.wp.url, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // 4) WooCommerce (Consumer Key/Secret validity).
  if (!config.wc.key || !config.wc.secret) {
    checks.woocommerce = { ok: false, error: 'WC_KEY یا WC_SECRET در .env تنظیم نشده است.' };
  } else if (!config.wp.url) {
    checks.woocommerce = { ok: false, error: 'برای بررسی WooCommerce ابتدا WP_URL لازم است.' };
  } else {
    try {
      const status = await new WooClient().ping();
      checks.woocommerce = { ok: status === 200, error: status === 200 ? undefined : `وضعیت HTTP ${status}` };
    } catch (error) {
      checks.woocommerce = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  const ok = Object.values(checks).every((check) => check.ok);
  return { ok, checks };
}
