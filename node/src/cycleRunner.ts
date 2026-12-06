import { config } from './config';
import { currentWindowEnd, currentWindowStart, nowMysql, setSiteOffset } from './clock';
import { mapLimit } from './concurrency';
import { processItem } from './fetchService';
import { ApplyService } from './applyService';
import { WooClient, WooError } from './wooClient';
import { countEligible, countTyped, fetchChunk, titles } from './productRepo';
import { addLog, readSiteOffset, setLastUpdate } from './store';
import { FetchResult } from './marketplaces';
import { Stats } from './stats';
import { log, logError } from './logger';

export interface SyncOptions {
  window_start?: string;
  window_end?: string;
  chunk_size?: number;
}

let running = false;
let currentStats: Stats | null = null;

export function isRunning(): boolean {
  return running;
}

export function statsSnapshot() {
  return currentStats ? currentStats.toArray() : null;
}

/**
 * Start a sync in the background. Returns immediately; the loop continues in the same process.
 *
 * Product selection is based on 'the start of this run', not the 12-hour window,
 * so a product updated manually is still checked again in the next full sync.
 * Frequency and timing are up to the server scheduler (there is no window guard);
 * only the in-memory lock prevents concurrent runs.
 */
export async function startSync(options: SyncOptions): Promise<{ started: boolean; reason?: string }> {
  if (running) {
    return { started: false, reason: 'locked' };
  }

  // Take the lock immediately so concurrent calls are rejected one after another.
  running = true;

  try {
    const offset = await readSiteOffset();
    setSiteOffset(offset);
  } catch (error) {
    running = false;
    throw error;
  }

  // Flush the 202 response first, then start the work.
  setImmediate(() => {
    runSync(options)
      .catch((error) => logError('sync crashed', error))
      .finally(() => {
        running = false;
      });
  });

  return { started: true };
}

async function runSync(options: SyncOptions): Promise<void> {
  const offset = await readSiteOffset();
  setSiteOffset(offset);

  const windowStart = options.window_start || currentWindowStart();
  const windowEnd = options.window_end || currentWindowEnd();
  const chunkSize = options.chunk_size && options.chunk_size > 0 ? options.chunk_size : config.chunkSize;

  // Selection is based on the start of this run. Anything synced before this moment
  // is checked again, even if it was only a few minutes ago.
  const runStart = nowMysql();

  const eligibleAll = await countEligible();
  const typed = await countTyped();
  // Progress denominator = products older than this run's start (same filter as fetchChunk).
  const total = await countEligible(runStart);
  const incomplete = Math.max(0, typed - eligibleAll);

  const stats = new Stats();
  stats.begin(windowStart, windowEnd, total, incomplete);
  currentStats = stats;
  await stats.persist();

  const woo = new WooClient();
  const apply = new ApplyService(woo);
  const seen = new Set<number>();

  log('sync started', { windowStart, windowEnd, runStart, total, incomplete, chunkSize });

  for (;;) {
    const chunk = await fetchChunk(runStart, chunkSize);
    if (chunk.length === 0) {
      break;
    }

    // Guard against an infinite loop if the cursor didn't advance.
    if (chunk.every((item) => seen.has(item.id))) {
      logError('sync halted: chunk repeated without progress');
      break;
    }
    chunk.forEach((item) => seen.add(item.id));

    const results = await mapLimit(chunk, config.concurrency, (item) => processItem(item));
    const byId = new Map<number, FetchResult>();
    for (const result of results) {
      byId.set(Number(result.id), result);
    }

    for (const item of chunk) {
      const result = byId.get(item.id);

      if (!result) {
        stats.record(item.id, 'error', 'نتیجهٔ این محصول از سرویس بروزرسانی برنگشت.');
        continue;
      }

      try {
        const outcome = await apply.applyResult(item.id, result, item.store_type, item.store_name);
        stats.record(item.id, outcome.status, outcome.message);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        // If WooCommerce is unavailable, continuing the sync is pointless and risky.
        if (error instanceof WooError && (error.status === 0 || error.status === 401 || error.status === 403)) {
          await addLog(0, 'error', '', 'بروزرسانی متوقف شد: ووکامرس در دسترس نبود — ' + message);
          stats.heartbeat();
          stats.markFinished();
          await stats.finalize();
          logError('sync aborted: woocommerce unavailable', message);
          return;
        }

        logError('apply failed', { id: item.id, error: message });
        await addLog(item.id, 'error', item.store_type, 'خطای پیش‌بینی‌نشده در ذخیرهٔ قیمت: ' + message);
        stats.record(item.id, 'error', message);
        // Move the cursor forward so this product isn't picked again in the same sync.
        await setLastUpdate(item.id);
      }
    }

    stats.finishChunk();
    await stats.persist();
  }

  stats.markFinished();
  await stats.finalize();

  const done = stats.toArray();
  await addLog(
    0,
    'info',
    '',
    `پایان بروزرسانی — بررسی: ${done.processed}، بروزرسانی: ${done.updated}، بدون تغییر: ${done.unchanged}، حذفشده: ${done.deleted}، خطا: ${done.errors}، موکول: ${done.deferred}`,
  );

  log('sync finished', done);
}
