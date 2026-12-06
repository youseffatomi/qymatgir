import { MarketplaceError } from '../errors';
import { isSet, requestJson, toInteger, toNumber } from './http';
import { RawVariant } from './types';

interface DigifyOptionValue {
  option?: { name?: string };
  value?: unknown;
}

interface DigifyVariant {
  primary_cost?: unknown;
  cost?: unknown;
  stock?: unknown;
  option_values?: DigifyOptionValue[];
}

interface DigifyResponse {
  variants?: DigifyVariant[];
}

/**
 * Fetch prices from Digify.
 * Endpoint: {store_url}/backend/customer/product/s/{id}/
 * Prices are already in tomans.
 */
export async function fetchDigify(
  productId: string,
  storeUrl: string,
  timeoutMs: number,
): Promise<RawVariant[]> {
  if (!storeUrl || !storeUrl.trim()) {
    throw new MarketplaceError('permanent', 'برای دیجی فای، آدرس سایت فروشگاه لازم است.');
  }

  const base = storeUrl.trim().replace(/\/+$/, '');
  const url = `${base}/backend/customer/product/s/${encodeURIComponent(productId)}/`;

  const data = (await requestJson(url, timeoutMs, {
    Accept: 'application/json',
  })) as DigifyResponse | null;

  if (!data || !Array.isArray(data.variants)) {
    throw new MarketplaceError('transient', 'اطلاعات محصول از دیجی فای دریافت نشد.');
  }

  return data.variants.map((variant) => {
    const attrs: Record<string, string> = {};

    if (Array.isArray(variant.option_values)) {
      for (const option of variant.option_values) {
        const name = option?.option?.name;
        const value = option?.value;
        if (name && value !== undefined && value !== null) {
          attrs[String(name)] = String(value);
        }
      }
    }

    const regular = toNumber(
      isSet(variant.primary_cost) ? variant.primary_cost : variant.cost,
      0,
    );
    const sale = toNumber(variant.cost, 0);
    const stock = toInteger(variant.stock, 0);

    return { regular, sale, stock, attrs };
  });
}