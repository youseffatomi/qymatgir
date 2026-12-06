import { MarketplaceError, parseRetryAfter } from '../errors';

/**
 * Make a text request (HTML or raw JSON) with a timeout and map errors to retryable types.
 */
export async function requestText(
  url: string,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, { headers, signal: controller.signal });
  } catch (error) {
    const err = error as Error;
    if (err.name === 'AbortError') {
      throw new MarketplaceError('transient', 'فروشگاه دیر پاسخ داد و درخواست بی‌پاسخ ماند.');
    }
    throw new MarketplaceError('transient', 'ارتباط با فروشگاه برقرار نشد: ' + err.message);
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 404) {
    throw new MarketplaceError('not_found', 'محصول در فروشگاه مبدأ پیدا نشد.', 404);
  }

  if (response.status === 429) {
    throw new MarketplaceError(
      'ratelimited',
      'فروشگاه موقتاً اجازهٔ درخواست بیشتر نداد (۴۲۹).',
      429,
      parseRetryAfter(response.headers.get('retry-after')),
    );
  }

  if (response.status === 403) {
    throw new MarketplaceError(
      'ratelimited',
      'فروشگاه اجازهٔ دسترسی نداد (۴۰۳).',
      403,
      parseRetryAfter(response.headers.get('retry-after')),
    );
  }

  if (response.status >= 500) {
    throw new MarketplaceError(
      'transient',
      `فروشگاه موقتاً دچار مشکل شد (${response.status}).`,
      response.status,
      parseRetryAfter(response.headers.get('retry-after')),
    );
  }

  if (!response.ok) {
    throw new MarketplaceError('permanent', `پاسخ فروشگاه قابل استفاده نبود (${response.status}).`, response.status);
  }

  const text = await response.text();
  if (!text) {
    throw new MarketplaceError('transient', 'فروشگاه پاسخ خالی فرستاد.');
  }

  return text;
}

/**
 * Make a JSON request with a timeout and map errors to retryable types.
 */
export async function requestJson(
  url: string,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<any> {
  const text = await requestText(url, timeoutMs, headers);

  try {
    return JSON.parse(text);
  } catch {
    throw new MarketplaceError('permanent', 'پاسخ فروشگاه قابل خواندن نبود.');
  }
}

export function toNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/**
 * Equivalent to PHP's isset: only undefined and null count as 'not set'.
 */
export function isSet(value: unknown): boolean {
  return value !== undefined && value !== null;
}

export function toInteger(value: unknown, fallback = 0): number {
  const number = parseInt(String(value), 10);
  return Number.isFinite(number) ? number : fallback;
}
