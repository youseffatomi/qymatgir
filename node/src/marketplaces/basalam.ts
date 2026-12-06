import { MarketplaceError } from '../errors';
import { isSet, requestJson, toInteger, toNumber } from './http';
import { RawVariant } from './types';

const BASALAM_ENDPOINT = 'https://openapi.basalam.com/v1/products/';

interface BasalamProperty {
  property?: { title?: string };
  value?: { value?: unknown };
}

interface BasalamVariant {
  primary_price?: unknown;
  price?: unknown;
  inventory?: unknown;
  stock?: unknown;
  properties?: BasalamProperty[];
}

interface BasalamResponse {
  primary_price?: unknown;
  price?: unknown;
  inventory?: unknown;
  stock?: unknown;
  variants?: BasalamVariant[];
}

/**
 * Fetch prices from Basalam.
 * Basalam prices are in rials and are converted to tomans (÷ 10).
 */
export async function fetchBasalam(
  productId: string,
  _storeUrl: string,
  timeoutMs: number,
): Promise<RawVariant[]> {
  const url = BASALAM_ENDPOINT + encodeURIComponent(productId);
  const data = (await requestJson(url, timeoutMs, {
    Accept: 'application/json',
    prefer: '',
  })) as BasalamResponse | null;

  if (!data || typeof data !== 'object') {
    throw new MarketplaceError('transient', 'پاسخ خالی از با سلام رسید.');
  }

  const variants = Array.isArray(data.variants) ? data.variants : [];

  if (variants.length === 0) {
    const regularRial = toNumber(
      isSet(data.primary_price) ? data.primary_price : data.price,
      0,
    );
    const saleRial = toNumber(data.price, 0);
    const stock = toInteger(
      isSet(data.inventory) ? data.inventory : data.stock,
      0,
    );

    return [
      {
        regular: regularRial / 10,
        sale: saleRial / 10,
        stock,
        attrs: {},
      },
    ];
  }

  return variants.map((variant) => {
    const attrs: Record<string, string> = {};

    if (Array.isArray(variant.properties)) {
      for (const property of variant.properties) {
        const title = property?.property?.title;
        const value = property?.value?.value;
        if (title && value !== undefined && value !== null) {
          attrs[String(title)] = String(value);
        }
      }
    }

    const regularRial = toNumber(
      isSet(variant.primary_price) ? variant.primary_price : variant.price,
      0,
    );
    const saleRial = toNumber(variant.price, 0);
    const stock = toInteger(
      isSet(variant.inventory) ? variant.inventory : variant.stock,
      0,
    );

    return {
      regular: regularRial / 10,
      sale: saleRial / 10,
      stock,
      attrs,
    };
  });
}