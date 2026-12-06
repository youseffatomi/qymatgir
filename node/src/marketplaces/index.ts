import { MarketplaceError } from '../errors';
import { fetchBasalam } from './basalam';
import { fetchDigify } from './digify';
import { fetchPakhshefahim } from './pakhshefahim';
import { fetchSazito } from './sazito';
import { Adapter } from './types';

export function adapterFor(storeType: string): Adapter {
  switch (storeType) {
    case 'basalam':
      return fetchBasalam;
    case 'digify':
      return fetchDigify;
    case 'pakhshefahim':
      return fetchPakhshefahim;
    case 'sazito':
      return fetchSazito;
    default:
      throw new MarketplaceError('permanent', `نوع فروشگاه پشتیبانی نمی‌شود: ${storeType}`);
  }
}

export * from './types';
