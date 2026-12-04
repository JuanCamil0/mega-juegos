import { describe, expect, it } from 'vitest';
import { products, reserveProduct } from './memory-store.js';

describe('legacy in-memory inventory', () => {
  it('reserves available units and rejects insufficient or missing products', () => {
    const product = products[0];
    const initialStock = product.stock;
    try {
      expect(reserveProduct(product.id, 1)).toBe(true);
      expect(product.stock).toBe(initialStock - 1);
      expect(reserveProduct(product.id, initialStock)).toBe(false);
      expect(reserveProduct('missing-product', 1)).toBe(false);
    } finally {
      product.stock = initialStock;
    }
  });
});
