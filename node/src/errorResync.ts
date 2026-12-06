import { config } from './config';
import { mapLimit } from './concurrency';
import { processItem } from './fetchService';
import { ApplyService } from './applyService';
import { WooClient } from './wooClient';
import { getItem, isLinked, resolveProductId } from './productRepo';
import { applyManualResults, ManualResult } from './aggregate';
import { addLog, getOption, readSiteOffset, setOption } from './store';
import { nowMysql, setSiteOffset } from './clock';
import { ARCHIVE_OPTION } from './stats';
import { isRunning } from './cycleRunner';
import { log, logError } from './logger';

/** Option holding the last manual error resync result (light, autoload=false). */
export const RESYNC_OPTION = 'qb_last_error_resync';

export interface ResyncResult {
  id: number;
  status: string;
  still_linked: boolean;
  message: string;
}

interface ArchiveShape {
  items?: { errors?: Array<{ id?: number; name?: string; message?: string }> };
}

let resyncing = false;

export function isResyncing(): boolean {
  return resyncing;
}

/**
 * Reads one product, fetches its price from the marketplace, and writes it to WooCommerce.
 * All errors are converted into structured results so one broken product can't stop the rest.
 */
async function syncOne(id: number): Promise<ResyncResult> {
  try {
    const item = await getItem(id);
    if (!item) {
      return {
        id,
        status: 'missing',
        still_linked: false,
        message: 'این محصول دیگر به فروشگاهی وصل نیست.',
      };
    }

    const result = await processItem(item);
    const apply = new ApplyService(new WooClient());
    const outcome = await apply.applyResult(item.id, result, item.store_type, item.store_name);
    const stillLinked = await isLinked(id);

    return {
      id,
      status: outcome.status,
      still_linked: stillLinked,
      message: outcome.message || '',
    };
  } catch (error) {
    logError('error-resync item failed', { id, error });
    const message = error instanceof Error ? error.message : String(error);
    return { id, status: 'error', still_linked: true, message };
  }
}

function toManual(results: ResyncResult[]): ManualResult[] {
  return results.map((item) => ({ id: item.id, status: item.status, message: item.message }));
}

/**
 * Single resync: looks up the identifier (ID or slug) in the database and only
 * updates it. A null result means the product was not found.
 */
export async function syncOneByIdentifier(identifier: string | number): Promise<ResyncResult | null> {
  setSiteOffset(await readSiteOffset());

  const id = await resolveProductId(identifier);
  if (!id) {
    return null;
  }

  const result = await syncOne(id);
  await applyManualResults(toManual([result]));

  log('manual resync: single', { id, status: result.status });
  return result;
}

/**
 * Start resyncing all failures from the 'last completed sync' in the background.
 * One request; all the work happens in the service, which returns immediately.
 */
export function startErrorResync(): { started: boolean; reason?: string } {
  if (isRunning()) {
    return { started: false, reason: 'sync_running' };
  }
  if (resyncing) {
    return { started: false, reason: 'locked' };
  }

  resyncing = true;

  setImmediate(() => {
    runErrorResync()
      .catch((error) => logError('error resync crashed', error))
      .finally(() => {
        resyncing = false;
      });
  });

  return { started: true };
}

async function runErrorResync(): Promise<void> {
  setSiteOffset(await readSiteOffset());

  const archive = await getOption<ArchiveShape>(ARCHIVE_OPTION);
  const errors = archive && archive.items && Array.isArray(archive.items.errors) ? archive.items.errors : [];
  const ids = errors
    .map((entry) => Number(entry && entry.id))
    .filter((id) => Number.isInteger(id) && id > 0);

  const startedAt = nowMysql();
  const results = await mapLimit(ids, config.concurrency, (id) => syncOne(id));

  await applyManualResults(toManual(results));

  const counts = { updated: 0, unchanged: 0, deleted: 0, still_error: 0, missing: 0 };
  for (const result of results) {
    if (result.status === 'updated') {
      counts.updated++;
    } else if (result.status === 'unchanged') {
      counts.unchanged++;
    } else if (result.status === 'deleted') {
      counts.deleted++;
    } else if (result.status === 'missing') {
      counts.missing++;
    } else {
      counts.still_error++;
    }
  }

  await setOption(
    RESYNC_OPTION,
    {
      started_at: startedAt,
      finished_at: nowMysql(),
      total: ids.length,
      counts,
      results: results.map((item) => ({ id: item.id, status: item.status, message: item.message })),
    },
    false,
  );

  await addLog(
    0,
    'info',
    '',
    `بازبررسی خطاها — بررسی: ${ids.length}، بروزرسانی: ${counts.updated}، بدون تغییر: ${counts.unchanged}، حذف‌شده: ${counts.deleted}، هنوز خطا: ${counts.still_error}، بدون اتصال: ${counts.missing}`,
  );

  log('error resync finished', counts);
}