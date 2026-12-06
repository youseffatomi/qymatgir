export type PorsantType = 'add' | 'sub';

/**
 * Calculate the final price exactly as the previous plugin did:
 * base + porsant (add) or base - porsant (sub), with a floor of zero.
 */
export function calculateFinalPrice(base: number, porsant: number, type: PorsantType): number {
  if (!Number.isFinite(base) || base <= 0) {
    return 0;
  }

  const safePorsant = Number.isFinite(porsant) ? porsant : 0;
  const value = type === 'sub' ? base - safePorsant : base + safePorsant;

  return Math.max(0, value);
}

/**
 * If the sale price equals the regular price, there is no discount (empty string).
 */
export function normalizeSalePrice(regular: number, sale: number): number | '' {
  return regular === sale ? '' : sale;
}