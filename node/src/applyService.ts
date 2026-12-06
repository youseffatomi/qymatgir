import { FetchResult, Variant } from './marketplaces';
import { nowMysql, saleDateToRest } from './clock';
import { addDeletedHistory, addLog, deletePluginMeta, setLastUpdate } from './store';
import { titles } from './productRepo';
import { ProductSnapshot, VariationSnapshot, readProductSnapshot } from './productState';
import { WooAttribute, WooClient } from './wooClient';

export type ApplyStatus = 'updated' | 'unchanged' | 'deleted' | 'error' | 'skipped';

export interface ApplyOutcome {
  status: ApplyStatus;
  message?: string;
}

/**
 * Apply a fetch result to a product through WooCommerce REST (wc/v3).
 *
 * The 'did the price change?' comparison reads directly from the database (`productState`),
 * so an unchanged product makes no REST requests. Writes still go only through `wc/v3`,
 * the only writer of price, stock, and variations.
 *
 * The last_update cursor and internal records (log/history) are written straight to the database.
 */
export class ApplyService {
  constructor(private readonly woo: WooClient) {}

  async applyResult(
    productId: number,
    result: FetchResult,
    storeType: string,
    storeName: string,
  ): Promise<ApplyOutcome> {
    const status = String(result.status || 'error');

    if (status === 'not_found') {
      await this.handleDeleted(productId, storeType, storeName);
      return { status: 'deleted' };
    }

    // A deferred item must not move the cursor forward, so the next sync picks it first.
    if (status === 'skipped') {
      return { status: 'skipped' };
    }

    if (status !== 'ok' || !Array.isArray(result.variants) || result.variants.length === 0) {
      const message = result.message || 'سرویس بروزرسانی خطای نامشخصی داد.';
      await addLog(productId, 'error', storeType, message, result);
      // Move the cursor forward so one broken product doesn't stall the whole sync; it is retried next time.
      await setLastUpdate(productId);
      return { status: 'error', message };
    }

    const variants = result.variants;
    const hasAttrs = variants.some((variant) => variant.attrs && Object.keys(variant.attrs).length > 0);

    let changed: boolean;
    try {
      const snapshot = await readProductSnapshot(productId, { withVariations: hasAttrs });
      changed = hasAttrs
        ? await this.updateVariable(productId, variants, snapshot)
        : await this.updateSimple(productId, variants[0], snapshot);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await addLog(productId, 'error', storeType, 'قیمت در ووکامرس ذخیره نشد: ' + message);
      await setLastUpdate(productId);
      return { status: 'error', message };
    }

    await setLastUpdate(productId);
    // No log row for an unchanged product, to keep the log table light.
    if (changed) {
      await addLog(productId, 'info', storeType, 'قیمت و موجودی بروزرسانی شد.');
    }

    return { status: changed ? 'updated' : 'unchanged' };
  }

  private toPrice(value: unknown): string {
    if (value === '' || value === null || value === undefined) {
      return '';
    }

    let number = Number(value);
    if (!Number.isFinite(number)) {
      number = 0;
    }
    if (number < 0) {
      number = 0;
    }

    return String(number);
  }

  private priceEquals(a: string, b: string): boolean {
    const left = String(a ?? '');
    const right = String(b ?? '');
    if (left === '' || right === '') {
      return left === right;
    }
    return Math.abs(parseFloat(left) - parseFloat(right)) < 0.0001;
  }

  private async updateSimple(
    productId: number,
    variant: Variant,
    snapshot: ProductSnapshot,
  ): Promise<boolean> {
    const newRegular = this.toPrice(variant.regular);
    const newStock = Number(variant.stock) || 0;

    // WooCommerce discounts (sale_price and its dates) are never updated; only regular price and stock.
    const isVariable = snapshot.found && snapshot.type === 'variable';

    if (snapshot.found && !isVariable) {
      if (
        snapshot.manageStock &&
        this.priceEquals(snapshot.regular, newRegular) &&
        snapshot.stock === newStock
      ) {
        return false;
      }
    }

    await this.woo.updateProduct(productId, {
      type: 'simple',
      regular_price: newRegular,
      manage_stock: true,
      stock_quantity: newStock,
      stock_status: newStock > 0 ? 'instock' : 'outofstock',
    });

    return true;
  }

  private async updateVariable(
    productId: number,
    variants: Variant[],
    snapshot: ProductSnapshot,
  ): Promise<boolean> {
    if (
      snapshot.found &&
      snapshot.type === 'variable' &&
      snapshot.variationsResolved &&
      this.variableMatches(snapshot, variants)
    ) {
      return false;
    }

    // Collect all attributes and their values from the marketplace response.
    const apiAttrs: Record<string, string[]> = {};
    for (const variant of variants) {
      for (const [key, value] of Object.entries(variant.attrs || {})) {
        const name = String(key);
        if (!apiAttrs[name]) {
          apiAttrs[name] = [];
        }
        const option = String(value);
        if (!apiAttrs[name].includes(option)) {
          apiAttrs[name].push(option);
        }
      }
    }

    const attributes: WooAttribute[] = [];
    let position = 0;
    for (const [name, options] of Object.entries(apiAttrs)) {
      attributes.push({ name, options, position: position++, visible: true, variation: true });
    }

    await this.woo.updateProduct(productId, { type: 'variable', attributes });

    // Previous variation data (discount, dates, flags) is carried over during rebuild.
    const preserved = new Map<string, VariationSnapshot[]>();
    const unresolved = snapshot.variations.filter(
      (variation) => !variation.attrs || Object.keys(variation.attrs).length === 0,
    );
    for (const variation of snapshot.variations) {
      if (!variation.attrs) {
        continue;
      }
      const signature = this.attrsSignature(variation.attrs);
      const list = preserved.get(signature) || [];
      list.push(variation);
      preserved.set(signature, list);
    }

    // If no old variation has usable attribute values, order is the only matching signal.
    const orderOnly = snapshot.variations.length > 0 && unresolved.length === snapshot.variations.length;

    const takePreserved = (signature: string, index: number): VariationSnapshot | undefined => {
      const list = preserved.get(signature);
      if (list && list.length > 0) {
        return list.shift();
      }
      return orderOnly ? unresolved[index] : undefined;
    };

    // Delete the old variations (IDs from the database) and recreate them.
    for (const variation of snapshot.variations) {
      await this.woo.deleteVariation(productId, variation.id);
    }

    for (let index = 0; index < variants.length; index++) {
      const variant = variants[index];
      const regular = this.toPrice(variant.regular);
      const stock = Number(variant.stock) || 0;

      const variationAttrs = Object.entries(variant.attrs || {}).map(([name, option]) => ({
        name: String(name),
        option: String(option),
      }));

      const data: Record<string, unknown> = {
        regular_price: regular,
        manage_stock: true,
        stock_quantity: stock,
        stock_status: stock > 0 ? 'instock' : 'outofstock',
        attributes: variationAttrs,
      };

      const previous = takePreserved(this.attrsSignature(variant.attrs || {}), index);
      // Keep the 'amazing offers' flags of the matching old variation.
      // A brand-new variation (no match) stays off.
      if (previous) {
        const metaData: Array<{ key: string; value: string }> = [];
        if ('yes' === previous.specialOffers) {
          metaData.push({ key: 'special_offers', value: 'yes' });
        }
        if ('yes' === previous.insliderSpecialOffers) {
          metaData.push({ key: 'inslider_special_offers', value: 'yes' });
        }
        // Keep the amazing-offers category (term slug) of the matching old variation.
        if ('' !== previous.offProductCat) {
          metaData.push({ key: 'off_product_cat', value: previous.offProductCat });
        }
        if (metaData.length > 0) {
          data.meta_data = metaData;
        }
      }

      if (previous && '' !== previous.sale) {
        data.sale_price = previous.sale;
        // wc/v3 uses different field names and formats than postmeta.
        const from = saleDateToRest(previous.saleDatesFrom);
        const to = saleDateToRest(previous.saleDatesTo);
        if (from) {
          data.date_on_sale_from = from;
        }
        if (to) {
          data.date_on_sale_to = to;
        }
      }

      await this.woo.createVariation(productId, data);
    }

    return true;
  }

  private variableMatches(snapshot: ProductSnapshot, variants: Variant[]): boolean {
    const existing = snapshot.variations;
    if (existing.length !== variants.length) {
      return false;
    }

    const current: Record<string, { regular: number; stock: number }> = {};
    for (const variation of existing) {
      if (!variation.manageStock || !variation.attrs) {
        return false;
      }
      const signature = this.attrsSignature(variation.attrs);
      current[signature] = {
        regular: parseFloat(String(variation.regular || '0')) || 0,
        stock: variation.stock,
      };
    }

    for (const variant of variants) {
      const signature = this.attrsSignature(variant.attrs || {});
      if (!(signature in current)) {
        return false;
      }

      const regular = this.toPrice(variant.regular);
      const regularFloat = regular === '' ? 0 : parseFloat(regular);
      const stock = Number(variant.stock) || 0;
      const row = current[signature];

      if (Math.abs(row.regular - regularFloat) > 0.0001) {
        return false;
      }
      if (row.stock !== stock) {
        return false;
      }
    }

    return true;
  }

  private attrsSignature(attrs: Record<string, string>): string {
    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(attrs)) {
      const name = String(key).replace(/^attribute_/, '').toLowerCase().trim();
      if (name) {
        normalized[name] = String(value);
      }
    }
    return this.signature(normalized);
  }

  private signature(attrs: Record<string, string>): string {
    const sorted = Object.keys(attrs)
      .sort()
      .map((key) => `${key}=${attrs[key]}`);
    return sorted.join('|');
  }

  private async handleDeleted(productId: number, storeType: string, storeName: string): Promise<void> {
    const snapshot = await readProductSnapshot(productId, { withVariations: true });

    if (snapshot.found) {
      await this.woo.updateProduct(productId, {
        stock_status: 'outofstock',
        stock_quantity: 0,
        manage_stock: true,
      });

      if (snapshot.type === 'variable') {
        for (const variation of snapshot.variations) {
          await this.woo.updateVariation(productId, variation.id, {
            stock_status: 'outofstock',
            stock_quantity: 0,
            manage_stock: true,
          });
        }
      }
    }

    const titleMap = await titles([productId]);
    const productName = titleMap[productId] || '(محصول حذف شده)';

    await addDeletedHistory({
      product_id: productId,
      product_name: productName,
      store_type: storeType,
      store_name: storeName,
      deleted_at: nowMysql(),
      reason: 'product_not_found',
    });

    await addLog(productId, 'info', storeType, 'محصول در فروشگاه مبدأ پیدا نشد؛ ناموجود شد و از بروزرسانی خودکار خارج شد.');

    // Delete all plugin meta → product leaves the sync rotation.
    await deletePluginMeta(productId);
  }
}