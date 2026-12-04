import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('checkout recovery from local storage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('restores a checkout with an order ID', async () => {
    localStorage.setItem('mega-juegos-checkout', JSON.stringify({
      step: 'status',
      transaction: {
        id: 'existing-order-id', reference: null, status: 'INDETERMINATE',
        totalInCents: 410000, currency: 'COP',
      },
    }));
    const { store } = await import('./store');
    expect(store.getState().checkout.step).toBe('status');
    expect(store.getState().checkout.transaction?.id).toBe('existing-order-id');
  });

  it('does not restore historical checkout state without an order ID', async () => {
    localStorage.setItem('mega-juegos-checkout', JSON.stringify({
      step: 'status',
      transaction: {
        id: null, requestId: 'legacy-request-id', reference: null, status: 'INDETERMINATE',
        totalInCents: 410000, currency: 'COP',
      },
    }));
    const { store, checkoutActions } = await import('./store');
    expect(store.getState().checkout.step).toBe('catalog');
    expect(store.getState().checkout.transaction).toBeNull();
    store.dispatch(checkoutActions.setPlatform('PS5'));
    expect(JSON.parse(localStorage.getItem('mega-juegos-checkout') ?? '{}').transaction).toBeNull();
  });
});
