export interface FetchItem {
  id: number;
  store_type: string;
  store_url?: string;
  product_id: string;
  porsant?: number | string;
  porsant_type?: string;
}

export interface RawVariant {
  regular: number;
  sale: number;
  stock: number;
  attrs: Record<string, string>;
}

export interface Variant {
  regular: number;
  sale: number | '';
  stock: number;
  attrs: Record<string, string>;
}

export type FetchStatus = 'ok' | 'not_found' | 'error' | 'skipped';

export interface FetchResult {
  id: number;
  status: FetchStatus;
  variants?: Variant[];
  error_type?: string;
  message?: string;
}

export type Adapter = (
  productId: string,
  storeUrl: string,
  timeoutMs: number,
) => Promise<RawVariant[]>;