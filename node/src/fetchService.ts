import { config } from './config';
import { isRetryable, MarketplaceError } from './errors';
import { sleep } from './concurrency';
import { adapterFor, FetchItem, FetchResult, Variant } from './marketplaces';
import { calculateFinalPrice, normalizeSalePrice, PorsantType } from './priceCalculator';

/**
 * Read one item from the marketplace, apply the commission, and return the final result.
 */
export async function processItem(item: FetchItem): Promise<FetchResult> {
  const id = Number(item && item.id);

  try {
    if (!item || item.product_id === undefined || item.product_id === null || String(item.product_id) === '') {
      throw new MarketplaceError('permanent', 'شناسهٔ محصول در فروشگاه خالی است.');
    }

    const adapter = adapterFor(String(item.store_type || ''));
    const porsant = Number(item.porsant) || 0;
    const porsantType: PorsantType = item.porsant_type === 'sub' ? 'sub' : 'add';

    const rawVariants = await withRetry(() =>
      adapter(String(item.product_id), String(item.store_url || ''), config.timeoutMs),
    );

    if (!Array.isArray(rawVariants) || rawVariants.length === 0) {
      throw new MarketplaceError('transient', 'اطلاعات محصول از فروشگاه نرسید.');
    }

    const variants: Variant[] = rawVariants.map((raw) => {
      const regular = calculateFinalPrice(raw.regular, porsant, porsantType);
      const sale = calculateFinalPrice(raw.sale, porsant, porsantType);

      return {
        regular,
        sale: normalizeSalePrice(regular, sale),
        stock: raw.stock,
        attrs: raw.attrs,
      };
    });

    return { id, status: 'ok', variants };
  } catch (error) {
    if (error instanceof MarketplaceError) {
      if (error.type === 'not_found') {
        return { id, status: 'not_found' };
      }

      return {
        id,
        status: 'error',
        error_type: error.type,
        message: error.message,
      };
    }

    const message = error instanceof Error ? error.message : String(error);
    return { id, status: 'error', error_type: 'transient', message };
  }
}

/**
 * Retry with exponential backoff + jitter, while honoring Retry-After.
 * If Retry-After is too large (more than 60 seconds), we don't retry in this request;
 * it is deferred to the next sync.
 */
async function withRetry<T>(task: () => Promise<T>): Promise<T> {
  let attempt = 0;

  while (true) {
    attempt++;

    try {
      return await task();
    } catch (error) {
      if (!isRetryable(error) || attempt >= config.maxAttempts) {
        throw error;
      }

      const retryable = error as MarketplaceError;

      if (retryable.retryAfterMs !== undefined && retryable.retryAfterMs > 60000) {
        throw error;
      }

      let delay: number;

      if (retryable.retryAfterMs !== undefined) {
        delay = retryable.retryAfterMs;
      } else {
        delay = Math.min(config.baseDelayMs * Math.pow(2, attempt - 1), config.maxDelayMs);
      }

      const jitter = 0.8 + Math.random() * 0.4;
      delay = Math.max(0, Math.round(delay * jitter));

      if (delay > 0) {
        await sleep(delay);
      }
    }
  }
}