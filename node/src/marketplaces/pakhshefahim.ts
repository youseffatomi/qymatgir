import { MarketplaceError } from '../errors';
import { requestText, toInteger, toNumber } from './http';
import { RawVariant } from './types';

const PAKHSHEFAHIM_BASE = 'https://pakhshefahim.ir';

interface PakhshefahimVariant {
  Color?: unknown;
  Size?: unknown;
  Quantity?: unknown;
  Price?: unknown;
  State?: unknown;
}

/**
 * Fetch prices from Pakhshe Fahim (pakhshefahim.ir).
 *
 * This site runs on ASP.NET Core and has no JSON API; product data is rendered as JS
 * variables (`productVariants`, etc.) inside the page.
 * Endpoint: {base}/Product/Details/{id}
 * Prices are already in tomans and have no discount.
 */
export async function fetchPakhshefahim(
  productId: string,
  _storeUrl: string,
  timeoutMs: number,
): Promise<RawVariant[]> {
  const id = String(productId).trim();
  if (!id) {
    throw new MarketplaceError('permanent', 'شناسهٔ محصول پخش فهیم خالی است.');
  }

  const url = `${PAKHSHEFAHIM_BASE}/Product/Details/${encodeURIComponent(id)}`;
  const html = await requestText(url, timeoutMs, {
    Accept: 'text/html',
  });

  const variants = extractVariants(html);
  const fallbackPrice = extractNumber(html, 'fallbackProductPrice');
  const fallbackQuantity = extractNumber(html, 'fallbackAvailableQuantity');
  const productOutOfStock = extractBoolean(html, 'productOutOfStock');

  if (variants.length === 0) {
    // Product without variations: use the page's default price and stock.
    if (fallbackPrice <= 0) {
      throw new MarketplaceError('permanent', 'اطلاعات محصول از پخش فهیم دریافت نشد.');
    }

    return [
      {
        regular: fallbackPrice,
        sale: fallbackPrice,
        stock: productOutOfStock ? 0 : fallbackQuantity,
        attrs: {},
      },
    ];
  }

  // Group by (color, size) and take the first row for each combination,
  // the same way the site itself does with .find().
  const seen = new Set<string>();
  const result: RawVariant[] = [];

  for (const variant of variants) {
    const color = variant.Color === undefined || variant.Color === null ? '' : String(variant.Color);
    const size = variant.Size === undefined || variant.Size === null ? '' : String(variant.Size);
    const key = color + '\u0000' + size;

    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    const attrs: Record<string, string> = {};
    if (color !== '') {
      attrs['رنگ'] = color;
    }
    if (size !== '') {
      attrs['سایز'] = size;
    }

    const price = toNumber(variant.Price, 0);
    const regular = price > 0 ? price : fallbackPrice;
    const quantity = toInteger(variant.Quantity, 0);
    const enabled = variant.State !== false;
    const stock = enabled && quantity > 0 && !productOutOfStock ? quantity : 0;

    result.push({
      regular,
      sale: regular, // No discount; commission turns this into ''.
      stock,
      attrs,
    });
  }

  return result;
}

/**
 * Extracts the `var productVariants = [...]` array from the HTML.
 */
function extractVariants(html: string): PakhshefahimVariant[] {
  const match = html.match(/var\s+productVariants\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (!match) {
    return [];
  }

  try {
    const parsed = JSON.parse(match[1]);
    return Array.isArray(parsed) ? (parsed as PakhshefahimVariant[]) : [];
  } catch {
    return [];
  }
}

/**
 * Read a JS numeric variable such as `var fallbackProductPrice = 3200000;`.
 */
function extractNumber(html: string, name: string): number {
  const match = html.match(new RegExp('var\\s+' + name + '\\s*=\\s*(-?[\\d.]+)'));
  return match ? toNumber(match[1], 0) : 0;
}

/**
 * Read a JS boolean variable such as `var productOutOfStock = false;`.
 */
function extractBoolean(html: string, name: string): boolean {
  const match = html.match(new RegExp('var\\s+' + name + '\\s*=\\s*(true|false)'));
  return match ? match[1] === 'true' : false;
}
