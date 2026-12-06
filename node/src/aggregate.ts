import { getOption, setOption } from './store';
import { ARCHIVE_OPTION, LIVE_OPTION } from './stats';

/**
 * Result of a manual resync (triggered from the 'Products with errors' page).
 * Possible statuses: updated | unchanged | deleted | error | skipped | missing
 */
export interface ManualResult {
  id: number;
  status: string;
  message?: string;
}

interface DetailItem {
  id: number;
  name?: string;
  message?: string;
}

function asArray(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

function errorIndex(errors: any[], id: number): number {
  for (let i = 0; i < errors.length; i++) {
    if (Number(errors[i] && errors[i].id) === id) {
      return i;
    }
  }
  return -1;
}

function nameOf(entry: any, id: number): string {
  const name = entry && entry.name ? String(entry.name) : '';
  return name || '#' + id;
}

/**
 * After a manual resync, reconcile the 'last completed sync' archive with the live stats.
 * A product that was in the error list but is now fixed is removed from errors
 * and moved into the right bucket (updated/unchanged/deleted).
 *
 * total stays untouched so the buckets still add up to the window size.
 */
export async function applyManualResults(results: ManualResult[]): Promise<void> {
  if (!Array.isArray(results) || results.length === 0) {
    return;
  }

  const archive = await getOption<Record<string, any>>(ARCHIVE_OPTION);
  if (archive && archive.items && Array.isArray(archive.items.errors)) {
    if (patchArchive(archive, results)) {
      await setOption(ARCHIVE_OPTION, archive, false);
    }
  }

  const live = await getOption<Record<string, any>>(LIVE_OPTION);
  if (live && live.items && Array.isArray(live.items.errors)) {
    if (patchLive(live, results)) {
      await setOption(LIVE_OPTION, live, false);
    }
  }
}

function patchArchive(archive: Record<string, any>, results: ManualResult[]): boolean {
  const items = archive.items as Record<string, any>;
  const errors = asArray(items.errors);
  const counts = (archive.counts && typeof archive.counts === 'object') ? archive.counts : {};
  let changed = false;

  for (const result of results) {
    const id = Number(result.id);
    const index = errorIndex(errors, id);
    if (index === -1) {
      continue;
    }

    const current = errors[index];

    if (result.status === 'error') {
      const message = result.message || '';
      if (String(current.message || '') !== message) {
        errors[index] = { id, name: nameOf(current, id), message };
        changed = true;
      }
      continue;
    }

    // Product is no longer linked; it stays in the list with a clearer message.
    if (result.status === 'missing') {
      const message = result.message || 'این محصول دیگر به فروشگاهی وصل نیست.';
      if (String(current.message || '') !== message) {
        errors[index] = { id, name: nameOf(current, id), message };
        changed = true;
      }
      continue;
    }

    if (result.status === 'skipped') {
      continue;
    }

    errors.splice(index, 1);
    counts.error = Math.max(0, Number(counts.error || 0) - 1);

    if (result.status === 'updated') {
      counts.updated = Number(counts.updated || 0) + 1;
      items.updated = asArray(items.updated);
      items.updated.push({ id, name: nameOf(current, id) });
    } else if (result.status === 'unchanged') {
      counts.unchanged = Number(counts.unchanged || 0) + 1;
    } else if (result.status === 'deleted') {
      counts.deleted = Number(counts.deleted || 0) + 1;
      items.deleted = asArray(items.deleted);
      items.deleted.push({ id, name: nameOf(current, id) });
    }

    changed = true;
  }

  items.errors = errors;
  archive.counts = counts;

  return changed;
}

function patchLive(live: Record<string, any>, results: ManualResult[]): boolean {
  const items = live.items as Record<string, any>;
  const errors = asArray(items.errors);
  let changed = false;

  for (const result of results) {
    const id = Number(result.id);
    const index = errorIndex(errors, id);
    if (index === -1) {
      continue;
    }

    const current: DetailItem = errors[index];

    if (result.status === 'error') {
      const message = result.message || '';
      if (String(current.message || '') !== message) {
        errors[index] = { id, name: nameOf(current, id), message };
        changed = true;
      }
      continue;
    }

    if (result.status === 'missing') {
      const message = result.message || 'این محصول دیگر به فروشگاهی وصل نیست.';
      if (String(current.message || '') !== message) {
        errors[index] = { id, name: nameOf(current, id), message };
        changed = true;
      }
      continue;
    }

    if (result.status === 'skipped') {
      continue;
    }

    errors.splice(index, 1);
    live.errors = Math.max(0, Number(live.errors || 0) - 1);

    if (result.status === 'updated') {
      live.updated = Number(live.updated || 0) + 1;
      items.updated = asArray(items.updated);
      items.updated.push({ id, name: nameOf(current, id) });
    } else if (result.status === 'unchanged') {
      live.unchanged = Number(live.unchanged || 0) + 1;
    } else if (result.status === 'deleted') {
      live.deleted = Number(live.deleted || 0) + 1;
      items.deleted = asArray(items.deleted);
      items.deleted.push({ id, name: nameOf(current, id) });
    }

    changed = true;
  }

  items.errors = errors;

  return changed;
}