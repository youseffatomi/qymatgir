import { MarketplaceError } from '../errors';
import { isSet, requestJson, requestText, toInteger, toNumber } from './http';
import { RawVariant } from './types';

/**
 * 'Unlimited' stock (when the seller doesn't manage stock) is written to WooCommerce as
 * this fixed number so the whole manage_stock=true design stays unchanged.
 */
const UNMANAGED_STOCK = 1000;

interface SazitoAttribute {
  name?: unknown;
  value?: unknown;
}

interface SazitoVariant {
  price?: unknown;
  raw_price?: unknown;
  stock_number?: unknown;
  is_stock_managed?: unknown;
  enabled?: unknown;
  product_attributes?: SazitoAttribute[];
}

interface SazitoResponse {
  result?: {
    product?: {
      product_variants?: SazitoVariant[];
    };
  };
}

/**
 * Fetch prices from stores built with the Sazito site builder.
 * Endpoint: {store_url}/api/v1/products/{id}
 * Prices are already in tomans.
 */
/**
 * Extracts the numeric ID from a full Sazito product URL or slug.
 * Sazito does not put the ID in the page URL, but its HTML page carries it in
 * window.__PRELOADED_STATE__ (as entity_id).
 */
async function resolveSazitoId(
  value: string,
  base: string,
  timeoutMs: number,
): Promise<string> {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return trimmed;
  }

  let path = trimmed;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      path = new URL(trimmed).pathname;
    }
  } catch {
    // An invalid value is left as-is so the error boundary stays clear.
  }

  path = path.split(/[?#]/)[0];
  let slug = path;
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // An encoded slug is invalid; use it anyway.
  }
  slug = slug.replace(/^\/+|\/+$/g, '').replace(/^product\//i, '');
  if (slug.includes('/')) {
    slug = slug.split('/').pop() || slug;
  }
  slug = slug.trim();
  if (!slug) {
    return trimmed;
  }

  const html = await requestText(`${base}/product/${encodeURIComponent(slug)}`, timeoutMs, {
    Accept: 'text/html',
  });
  const match =
    html.match(/"entity_name"\s*:\s*"product"\s*,\s*"entity_id"\s*:\s*(\d+)/) ||
    html.match(/"themePageEntityId"\s*:\s*(\d+)/);

  if (!match) {
    throw new MarketplaceError('permanent', 'آدرس محصول در سازیتو قابل تشخیص نیست.');
  }

  return match[1];
}

export async function fetchSazito(
  productId: string,
  storeUrl: string,
  timeoutMs: number,
): Promise<RawVariant[]> {
  if (!storeUrl || !storeUrl.trim()) {
    throw new MarketplaceError('permanent', 'برای سازیتو، آدرس سایت فروشگاه لازم است.');
  }

  let base = storeUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) {
    base = 'https://' + base.replace(/^\/+/, '');
  }
  const resolvedId = await resolveSazitoId(productId, base, timeoutMs);
  const url = `${base}/api/v1/products/${encodeURIComponent(resolvedId)}`;

  let data: SazitoResponse | null;
  try {
    data = (await requestJson(url, timeoutMs, {
      Accept: 'application/json',
    })) as SazitoResponse | null;
  } catch (error) {
    // Sazito returns 400, not 404, for a missing/invalid product.
    if (error instanceof MarketplaceError && (error.type === 'not_found' || error.status === 400)) {
      throw new MarketplaceError('not_found', 'محصول در فروشگاه سازیتو پیدا نشد.', 404);
    }
    throw error;
  }

  const variants = data?.result?.product?.product_variants;

  if (!Array.isArray(variants) || variants.length === 0) {
    throw new MarketplaceError('transient', 'اطلاعات محصول از سازیتو دریافت نشد.');
  }

  return variants.map((variant) => {
    const attrs: Record<string, string> = {};

    if (Array.isArray(variant.product_attributes)) {
      for (const attribute of variant.product_attributes) {
        // Sazito attribute names/values have extra spaces; they need trimming.
        const name = isSet(attribute?.name) ? String(attribute.name).trim() : '';
        const value = isSet(attribute?.value) ? String(attribute.value).trim() : '';
        if (name && value) {
          attrs[name] = value;
        }
      }
    }

    const rawPrice = toNumber(variant.raw_price, 0);
    const price = toNumber(variant.price, 0);
    const regular = rawPrice > 0 ? rawPrice : price;
    const sale = price;

    let stock: number;
    if (variant.enabled === false) {
      stock = 0;
    } else if (variant.is_stock_managed === true) {
      stock = toInteger(variant.stock_number, 0);
    } else {
      stock = UNMANAGED_STOCK;
    }

    return { regular, sale, stock, attrs };
  });
}
