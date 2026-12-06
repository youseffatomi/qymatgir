import 'dotenv/config';

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const value = parseInt(raw, 10);
  return Number.isFinite(value) ? value : fallback;
}

function floatEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const value = parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function strEnv(name: string, fallback = ''): string {
  const raw = process.env[name];
  return raw === undefined ? fallback : raw;
}

export const config = {
  host: strEnv('QB_NODE_HOST', '127.0.0.1'),
  port: intEnv('QB_NODE_PORT', 3100),
  token: strEnv('QB_NODE_TOKEN'),
  concurrency: Math.max(1, intEnv('QB_FETCH_CONCURRENCY', 10)),
  timeoutMs: Math.max(1000, intEnv('QB_FETCH_TIMEOUT_MS', 20000)),
  maxAttempts: Math.max(1, intEnv('QB_FETCH_MAX_ATTEMPTS', 3)),
  baseDelayMs: Math.max(0, intEnv('QB_FETCH_BASE_DELAY_MS', 2000)),
  maxDelayMs: Math.max(0, intEnv('QB_FETCH_MAX_DELAY_MS', 30000)),
  chunkSize: Math.max(1, intEnv('QB_SYNC_CHUNK_SIZE', 50)),

  db: {
    host: strEnv('DB_HOST', '127.0.0.1'),
    port: intEnv('DB_PORT', 3306),
    user: strEnv('DB_USER'),
    password: strEnv('DB_PASSWORD'),
    name: strEnv('DB_NAME'),
    prefix: strEnv('DB_PREFIX', 'wp_'),
    connectionLimit: Math.max(1, intEnv('DB_POOL', 4)),
  },

  wp: {
    url: strEnv('WP_URL').replace(/\/+$/, ''),
    gmtOffset: floatEnv('WP_GMT_OFFSET', 0),
    timeoutMs: Math.max(1000, intEnv('WP_TIMEOUT_MS', 15000)),
  },

  wc: {
    key: strEnv('WC_KEY'),
    secret: strEnv('WC_SECRET'),
    timeoutMs: Math.max(1000, intEnv('WC_TIMEOUT_MS', 20000)),
    perPage: Math.max(1, intEnv('WC_PER_PAGE', 100)),
  },
};

export function isDbConfigured(): boolean {
  return '' !== config.db.user && '' !== config.db.name;
}

export function isWcConfigured(): boolean {
  return '' !== config.wc.key && '' !== config.wc.secret && '' !== config.wp.url;
}
