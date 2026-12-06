import { config } from './config';
import { oauthAuthorization } from './oauth';

export interface WooAttribute {
  id?: number;
  name: string;
  options?: string[];
  position?: number;
  visible?: boolean;
  variation?: boolean;
}

export interface WooVariationAttribute {
  id?: number;
  name?: string;
  option: string;
}

export interface WooProduct {
  id: number;
  type: string;
  regular_price: string;
  sale_price: string;
  price: string;
  stock_quantity: number | null;
  manage_stock: boolean;
  stock_status: string;
  variations: number[];
  attributes: WooAttribute[];
}

export interface WooVariation {
  id: number;
  regular_price: string;
  sale_price: string;
  stock_quantity: number | null;
  manage_stock: boolean;
  attributes: WooVariationAttribute[];
}

export class WooError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'WooError';
    this.status = status;
  }
}

export class WooClient {
  private readonly base: string;
  private readonly secure: boolean;

  constructor() {
    this.base = `${config.wp.url}/wp-json/wc/v3`;
    this.secure = config.wp.url.startsWith('https://');
  }

  /** Read one product. */
  async getProduct(id: number): Promise<WooProduct> {
    return (await this.request('GET', `/products/${id}`)) as unknown as WooProduct;
  }

  /** Update a product (price/stock/type/attributes). */
  async updateProduct(id: number, data: Record<string, unknown>): Promise<WooProduct> {
    return (await this.request('PUT', `/products/${id}`, data)) as unknown as WooProduct;
  }

  /** All variations of a product (paginated). */
  async getVariations(parentId: number): Promise<WooVariation[]> {
    const all: WooVariation[] = [];
    let page = 1;

    for (;;) {
      const batch = (await this.request(
        'GET',
        `/products/${parentId}/variations?per_page=${config.wc.perPage}&status=any&page=${page}`,
      )) as unknown as WooVariation[];

      if (!Array.isArray(batch) || batch.length === 0) {
        break;
      }

      all.push(...batch);
      if (batch.length < config.wc.perPage) {
        break;
      }
      page += 1;
    }

    return all;
  }

  async createVariation(parentId: number, data: Record<string, unknown>): Promise<WooVariation> {
    return (await this.request('POST', `/products/${parentId}/variations`, data)) as unknown as WooVariation;
  }

  async updateVariation(
    parentId: number,
    variationId: number,
    data: Record<string, unknown>,
  ): Promise<WooVariation> {
    return (await this.request(
      'PUT',
      `/products/${parentId}/variations/${variationId}`,
      data,
    )) as unknown as WooVariation;
  }

  async deleteVariation(parentId: number, variationId: number): Promise<void> {
    await this.request('DELETE', `/products/${parentId}/variations/${variationId}?force=true`);
  }

  /** Check connection validity (for /ready and after applying changes). */
  async ping(): Promise<number> {
    const response = await this.raw('GET', '/products?per_page=1');
    return response.status;
  }

  private async request(method: string, path: string, body?: Record<string, unknown>): Promise<unknown> {
    const response = await this.raw(method, path, body);
    const text = await response.text();

    if (!response.ok) {
      let message = `WC ${response.status}`;
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.message) {
          message = `${response.status}: ${parsed.message}`;
        }
      } catch {
        // Non-JSON body; the HTTP status alone is enough.
      }
      throw new WooError(response.status, message);
    }

    if (!text) {
      return null;
    }

    return JSON.parse(text);
  }

  private async raw(method: string, path: string, body?: Record<string, unknown>): Promise<Response> {
    if (!config.wp.url || !config.wc.key || !config.wc.secret) {
      throw new WooError(0, 'تنظیمات ووکامرس کامل نیست (WP_URL / WC_KEY / WC_SECRET).');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.wc.timeoutMs);

    const headers: Record<string, string> = { Accept: 'application/json' };
    const url = this.base + path;

    if (this.secure) {
      headers.Authorization =
        'Basic ' + Buffer.from(`${config.wc.key}:${config.wc.secret}`).toString('base64');
    } else {
      // Over HTTP, WooCommerce only accepts OAuth1.
      headers.Authorization = oauthAuthorization(method, url, config.wc.key, config.wc.secret);
    }

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      return await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new WooError(0, `ارتباط با WooCommerce برقرار نشد: ${message}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
