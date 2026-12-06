import crypto from 'crypto';
import express, { Request, Response } from 'express';
import { config } from './config';
import { mapLimit } from './concurrency';
import { processItem } from './fetchService';
import { ApplyService } from './applyService';
import { WooClient } from './wooClient';
import { isLinked } from './productRepo';
import { readSiteOffset } from './store';
import { setSiteOffset } from './clock';
import { isRunning, startSync, statsSnapshot } from './cycleRunner';
import { isResyncing, startErrorResync, syncOneByIdentifier } from './errorResync';
import { checkReady } from './ready';
import { FetchItem } from './marketplaces';
import { log, logError } from './logger';

export const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

const PUBLIC_PATHS = new Set(['/health', '/ready']);

// Auth: only loopback requests from WordPress, using the shared token.
app.use((req: Request, res: Response, next) => {
  if (PUBLIC_PATHS.has(req.path)) {
    return next();
  }

  if (!config.token) {
    return res.status(500).json({ error: 'QB_NODE_TOKEN on the node service is not configured.' });
  }

  const auth = req.headers.authorization || '';
  let provided = auth.startsWith('Bearer ') ? auth.slice(7) : '';

  if (!provided) {
    const header = req.headers['x-qb-token'];
    provided = Array.isArray(header) ? header[0] : header || '';
  }

  if (!provided || !safeEqual(provided, config.token)) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  return next();
});

app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'qeymat-begir-node', version: '2.0.0', running: isRunning() });
});

app.get('/ready', async (_req: Request, res: Response) => {
  try {
    const report = await checkReady();
    return res.status(report.ok ? 200 : 503).json(report);
  } catch (error) {
    logError('ready check failed', error);
    return res.status(500).json({ ok: false, error: 'internal error during ready check' });
  }
});

/**
 * Main route: one request → immediate acknowledgment, then the sync continues in the background.
 */
app.post('/sync', async (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const chunkSize = Number(body.chunk_size);

  if (isResyncing()) {
    return res.status(409).json({ started: false, reason: 'resync_running' });
  }

  let outcome: { started: boolean; reason?: string };
  try {
    outcome = await startSync({
      window_start: typeof body.window_start === 'string' ? body.window_start : undefined,
      window_end: typeof body.window_end === 'string' ? body.window_end : undefined,
      chunk_size: Number.isFinite(chunkSize) && chunkSize > 0 ? Math.floor(chunkSize) : undefined,
    });
  } catch (error) {
    logError('sync start failed', error);
    return res.status(500).json({ started: false, reason: 'error' });
  }

  if (!outcome.started) {
    return res.status(409).json({ started: false, reason: outcome.reason || 'locked' });
  }

  return res.status(202).json({ started: true, message: 'بروزرسانی در پسزمینه آغاز شد.' });
});

/** Current state (for troubleshooting; the UI reads from the database). */
app.get('/status', (_req: Request, res: Response) => {
  res.json({ running: isRunning(), stats: statsSnapshot() });
});

/** Fetch without writing: for debugging/testing only. */
app.post('/fetch-single', async (req: Request, res: Response) => {
  const item = (req.body || {}).item as FetchItem | undefined;
  if (!item || typeof item !== 'object' || item.id === undefined) {
    return res.status(400).json({ error: 'body.item is required' });
  }

  const result = await processItem(item);
  return res.json({ result });
});

/** Bulk fetch without writing: for debugging/testing only. */
app.post('/fetch-chunk', async (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const items = Array.isArray(body.items) ? (body.items as FetchItem[]) : [];

  if (items.length === 0) {
    return res.status(400).json({ error: 'body.items is required' });
  }
  if (items.length > 500) {
    return res.status(413).json({ error: 'too many items (max 500)' });
  }

  const valid = items.filter((item) => item && item.id !== undefined);
  const results = await mapLimit(valid, config.concurrency, (item) => processItem(item));
  return res.json({ results });
});

/**
 * Single resync: the identifier (ID or slug) comes from WordPress, and the service
 * looks it up in the database. The response is that product's result.
 */
app.post('/sync-one', async (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const identifier = (body.identifier !== undefined ? body.identifier : body.id !== undefined ? body.id : body.slug) as
    | string
    | number
    | undefined;

  if (identifier === undefined || identifier === null || String(identifier).trim() === '') {
    return res.status(400).json({ error: 'identifier is required' });
  }

  if (isRunning()) {
    return res.status(409).json({ started: false, reason: 'sync_running' });
  }

  if (isResyncing()) {
    return res.status(409).json({ started: false, reason: 'resync_running' });
  }

  try {
    const result = await syncOneByIdentifier(identifier);
    if (!result) {
      return res.status(404).json({ error: 'product_not_found' });
    }

    return res.json({ result });
  } catch (error) {
    logError('sync-one failed', error);
    return res.status(500).json({ error: 'internal error while syncing item' });
  }
});

/**
 * Resync all products that failed in the 'last completed sync'.
 * One request → immediate acknowledgment, then work continues in the background of the same process.
 */
app.post('/sync-errors', (_req: Request, res: Response) => {
  const outcome = startErrorResync();

  if (!outcome.started) {
    return res.status(409).json({ started: false, reason: outcome.reason || 'locked' });
  }

  return res.status(202).json({ started: true, message: 'بازبررسی خطاها آغاز شد.' });
});

/** Fetch and apply a product's price (meta box button). */
app.post('/sync-single', async (req: Request, res: Response) => {
  const item = (req.body || {}).item as FetchItem | undefined;

  if (!item || typeof item !== 'object' || item.id === undefined) {
    return res.status(400).json({ error: 'body.item is required' });
  }

  try {
    setSiteOffset(await readSiteOffset());

    const result = await processItem(item);
    const apply = new ApplyService(new WooClient());
    const outcome = await apply.applyResult(
      Number(item.id),
      result,
      String(item.store_type || ''),
      String((item as unknown as Record<string, unknown>).store_name || ''),
    );

    const stillLinked = await isLinked(Number(item.id));

    return res.json({
      result: {
        status: outcome.status,
        still_linked: stillLinked,
        message: outcome.message || '',
      },
    });
  } catch (error) {
    logError('sync-single failed', error);
    const message = error instanceof Error ? error.message : String(error);
    return res.status(500).json({ error: 'internal error while syncing item', message });
  }
});

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'not found' });
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((error: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  logError('unhandled error', error);
  res.status(500).json({ error: 'internal error' });
});

log('Node service configured', {
  concurrency: config.concurrency,
  timeoutMs: config.timeoutMs,
  chunkSize: config.chunkSize,
});
