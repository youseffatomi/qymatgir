export type FetchErrorType = 'transient' | 'ratelimited' | 'permanent' | 'not_found';

/**
 * A typed error from the marketplace layer so the retry policy can decide what to do.
 */
export class MarketplaceError extends Error {
  public readonly type: FetchErrorType;
  public readonly status?: number;
  public readonly retryAfterMs?: number;

  constructor(type: FetchErrorType, message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = 'MarketplaceError';
    this.type = type;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function isRetryable(error: unknown): error is MarketplaceError {
  return (
    error instanceof MarketplaceError &&
    (error.type === 'transient' || error.type === 'ratelimited')
  );
}

/**
 * Convert a Retry-After header value to milliseconds.
 * Both seconds and HTTP dates are supported.
 */
export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  const date = Date.parse(value);
  if (Number.isFinite(date)) {
    return Math.max(0, date - Date.now());
  }

  return undefined;
}