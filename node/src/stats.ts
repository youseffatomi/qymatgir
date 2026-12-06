import { nowMysql } from './clock';
import { setOption } from './store';
import { titles } from './productRepo';
import { ApplyStatus } from './applyService';

export interface DetailItem {
  id: number;
  name: string;
  message?: string;
}

export interface SyncStats {
  running: boolean;
  started_at: string;
  finished_at: string;
  window_start: string;
  window_end: string;
  total: number;
  incomplete: number;
  processed: number;
  updated: number;
  unchanged: number;
  deleted: number;
  errors: number;
  deferred: number;
  skipped: number;
  chunks: number;
  last_at: string;
  items: {
    updated: DetailItem[];
    errors: DetailItem[];
    deleted: DetailItem[];
  };
}

export const LIVE_OPTION = 'qb_sync_stats';
export const ARCHIVE_OPTION = 'qb_last_completed_cycle';

/**
 * Cumulative counters for one sync. Reset at the start, accumulated between chunks,
 * and saved to the option at the end (even if nothing was done).
 */
export class Stats {
  private running = false;
  private startedAt = '';
  private finishedAt = '';
  private windowStart = '';
  private windowEnd = '';
  private total = 0;
  private incomplete = 0;
  private processed = 0;
  private updated = 0;
  private unchanged = 0;
  private deleted = 0;
  private errors = 0;
  private deferred = 0;
  private skipped = 0;
  private chunks = 0;
  private lastAt = '';

  private updatedIds: number[] = [];
  private errorItems: Array<{ id: number; message: string }> = [];
  private deletedIds: number[] = [];

  begin(windowStart: string, windowEnd: string, total: number, incomplete: number): void {
    this.running = true;
    this.startedAt = nowMysql();
    this.finishedAt = '';
    this.windowStart = windowStart;
    this.windowEnd = windowEnd;
    this.total = total;
    this.incomplete = incomplete;
    this.processed = 0;
    this.updated = 0;
    this.unchanged = 0;
    this.deleted = 0;
    this.errors = 0;
    this.deferred = 0;
    this.skipped = 0;
    this.chunks = 0;
    this.lastAt = this.startedAt;
    this.updatedIds = [];
    this.errorItems = [];
    this.deletedIds = [];
  }

  record(id: number, status: ApplyStatus, message?: string): void {
    this.processed++;
    this.lastAt = nowMysql();

    switch (status) {
      case 'updated':
        this.updated++;
        this.updatedIds.push(id);
        break;
      case 'unchanged':
        this.unchanged++;
        break;
      case 'deleted':
        this.deleted++;
        this.deletedIds.push(id);
        break;
      case 'skipped':
        this.deferred++;
        break;
      default:
        this.errors++;
        this.errorItems.push({ id, message: message || '' });
        break;
    }
  }

  heartbeat(): void {
    this.lastAt = nowMysql();
  }

  finishChunk(): void {
    this.chunks++;
    this.heartbeat();
  }

  markFinished(): void {
    this.running = false;
    this.finishedAt = nowMysql();
  }

  get done(): number {
    return this.updated + this.unchanged + this.deleted + this.errors;
  }

  get isComplete(): boolean {
    return this.total > 0 && this.done >= this.total;
  }

  private buildItems(): SyncStats['items'] {
    return {
      updated: this.updatedIds.map((id) => ({ id, name: '' })),
      errors: this.errorItems.map((item) => ({ id: item.id, name: '', message: item.message })),
      deleted: this.deletedIds.map((id) => ({ id, name: '' })),
    };
  }

  toArray(): SyncStats {
    return {
      running: this.running,
      started_at: this.startedAt,
      finished_at: this.finishedAt,
      window_start: this.windowStart,
      window_end: this.windowEnd,
      total: this.total,
      incomplete: this.incomplete,
      processed: this.processed,
      updated: this.updated,
      unchanged: this.unchanged,
      deleted: this.deleted,
      errors: this.errors,
      deferred: this.deferred,
      skipped: this.skipped,
      chunks: this.chunks,
      last_at: this.lastAt,
      items: this.buildItems(),
    };
  }

  /** Save the current state to the option (no product names; light and fast). */
  async persist(): Promise<void> {
    await setOption(LIVE_OPTION, this.toArray(), false);
  }

  /** Save the final state with product names + the 'last completed sync' archive. */
  async finalize(): Promise<void> {
    const counts = {
      updated: this.updated,
      unchanged: this.unchanged,
      deleted: this.deleted,
      error: this.errors,
    };

    const ids = [...this.updatedIds, ...this.errorItems.map((item) => item.id), ...this.deletedIds];
    const nameMap = await titles(ids);
    const name = (id: number): string => nameMap[id] || `#${id}`;

    const items = {
      updated: this.updatedIds.map((id) => ({ id, name: name(id) })),
      errors: this.errorItems.map((item) => ({ id: item.id, name: name(item.id), message: item.message })),
      deleted: this.deletedIds.map((id) => ({ id, name: name(id) })),
    };

    await setOption(
      LIVE_OPTION,
      {
        ...this.toArray(),
        items,
      },
      false,
    );

    // The 'last completed sync' archive is rewritten at the end of every successful full sync
    // so the panel always shows the latest run (frequency is up to the server scheduler).
    await setOption(
      ARCHIVE_OPTION,
      {
        window_start: this.windowStart,
        window_end: this.windowEnd,
        completed_at: this.finishedAt,
        total: this.total,
        counts,
        items,
      },
      false,
    );
  }
}
