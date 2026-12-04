import { describe, expect, it, vi } from 'vitest';
import { CheckoutUseCase } from './checkout.use-case.js';

describe('CheckoutUseCase', () => {
  const product = {
    id: 'ps5-1',
    name: 'Test game',
    platform: 'PS5' as const,
    description: 'Test',
    price: 100000,
    stock: 2,
    imageUrl: '',
  };

  it('creates a pending transaction and updates it when approved', async () => {
    const reserve = vi.fn(() => true);
    let stored = { id: 'tx-1', reference: 'MEGA-TEST', status: 'PENDING' };
    const update = vi.fn((id: string, changes: Record<string, unknown>) => {
      stored = { ...stored, id, ...changes };
      return stored;
    });
    const useCase = new CheckoutUseCase({
      products: { findById: () => product, reserve },
      transactions: {
        create: (value) => ({ id: 'tx-1', reference: 'MEGA-TEST', ...value }),
        update,
      },
      payments: {
        pay: vi.fn(async () => ({ providerId: 'provider-1', status: 'APPROVED' as const })),
      },
    });

    const result = await useCase.execute({
      productId: product.id,
      quantity: 1,
      cardToken: 'sandbox-approved',
      customer: { name: 'Ana', email: 'ana@example.com', phone: '3000000000', document: '123' },
      delivery: { address: 'Calle 1', city: 'Bogota', region: 'Cundinamarca', postalCode: '110111' },
    });

    expect(result?.status).toBe('APPROVED');
    expect(reserve).toHaveBeenCalledWith(product.id, 1);
  });

  it('rejects quantities above available stock', async () => {
    const useCase = new CheckoutUseCase({
      products: { findById: () => product, reserve: () => true },
      transactions: {
        create: (value) => ({ id: 'tx-1', reference: 'MEGA-TEST', ...value }),
        update: (id) => ({ id }),
      },
      payments: { pay: vi.fn(async () => ({ providerId: 'provider-1', status: 'APPROVED' as const })) },
    });

    await expect(useCase.execute({
      productId: product.id,
      quantity: 3,
      cardToken: 'sandbox-approved',
      customer: { name: 'Ana', email: 'ana@example.com', phone: '3000000000', document: '123' },
      delivery: { address: 'Calle 1', city: 'Bogota', region: 'Cundinamarca', postalCode: '110111' },
    })).rejects.toThrow('Insufficient stock');
  });
});
