import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Product, type Transaction } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutConflict, CheckoutRepository, InsufficientStock, PriceChanged, ProductNotFound } from './checkout-repository.js';
import type { CheckoutDetails } from './checkout-repository.js';

const product: Product = {
  id: 'game', name: 'Test', platform: 'PS5', description: 'Test', price: 100,
  stock: 2, imageUrl: '', createdAt: new Date(), updatedAt: new Date(),
};

const input: CheckoutDetails = {
  orderId: '00000000-0000-4000-8000-000000000001',
  productId: 'game', quantity: 1, installments: 1, expectedTotalInCents: 410000,
  termsTokenHash: 'terms', personalTokenHash: 'data',
  customer: { name: 'Test', email: 'test@example.test', phone: '123', document: '123' },
  delivery: { address: 'Test', city: 'Test', region: 'Test', postalCode: '123' },
};

const order: Transaction = {
  id: input.orderId, requestHash: 'hash',
  termsTokenHash: 'terms', personalTokenHash: 'data',
  providerId: null, status: 'INDETERMINATE', reservationStatus: 'RESERVED',
  amountInCents: 10000, baseFeeInCents: 250000, deliveryInCents: 150000, totalInCents: 410000,
  currency: 'COP', quantity: 1, installments: 1, productId: 'game', customer: input.customer,
  delivery: input.delivery, nextCheckAt: null, checkLeaseUntil: null, checkAttempts: 0,
  createdAt: new Date(), updatedAt: new Date(),
};

describe('checkout repository guards', () => {
  let db: PrismaClient;
  let repository: CheckoutRepository;

  beforeEach(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: 'postgresql://test:test@localhost:5432/test' }) });
    repository = new CheckoutRepository(db);
    vi.spyOn(db.transaction, 'findUnique').mockResolvedValue(null);
    vi.spyOn(db.product, 'findUnique').mockResolvedValue(product);
    vi.spyOn(db.product, 'updateMany').mockResolvedValue({ count: 1 });
    vi.spyOn(db, '$transaction').mockImplementation(async (work) => {
      if (typeof work !== 'function') throw new Error('Expected interactive transaction');
      return work(db);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.$disconnect();
  });

  it('rejects missing products, changed prices and insufficient stock before creating an order', async () => {
    vi.spyOn(db.product, 'findUnique').mockResolvedValueOnce(null);
    await expect(repository.reserve(input)).rejects.toBeInstanceOf(ProductNotFound);
    await expect(repository.reserve({ ...input, expectedTotalInCents: 1 })).rejects.toBeInstanceOf(PriceChanged);
    vi.spyOn(db.product, 'updateMany').mockResolvedValueOnce({ count: 0 });
    await expect(repository.reserve(input)).rejects.toBeInstanceOf(InsufficientStock);
  });

  it('rejects an unsafe amount before reserving inventory', async () => {
    vi.spyOn(db.product, 'findUnique').mockResolvedValueOnce({ ...product, price: 2147483647 });
    const updateMany = vi.spyOn(db.product, 'updateMany');
    await expect(repository.reserve(input)).rejects.toThrow('Invalid transaction amount');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('rejects reusing a request id with different order details', async () => {
    vi.spyOn(db.transaction, 'findUnique').mockResolvedValueOnce(order);
    const updateMany = vi.spyOn(db.product, 'updateMany');
    await expect(repository.reserve(input)).rejects.toBeInstanceOf(CheckoutConflict);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('creates an order using the server-calculated total after stock is reserved', async () => {
    const create = vi.spyOn(db.transaction, 'create').mockResolvedValue(order);
    const updateMany = vi.spyOn(db.product, 'updateMany');
    const result = await repository.reserve(input);
    expect(result.created).toBe(true);
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      id: input.orderId, productId: 'game', quantity: 1, totalInCents: 410000,
    }) });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'game', stock: { gte: 1 } }, data: { stock: { decrement: 1 } },
    });
  });

  it('returns an existing order when looking up its local id', async () => {
    const findUnique = vi.spyOn(db.transaction, 'findUnique').mockResolvedValueOnce(order);
    await expect(repository.findById(order.id)).resolves.toEqual(order);
    expect(findUnique).toHaveBeenCalledWith({ where: { id: order.id } });
  });

  it.each(['PENDING', 'APPROVED', 'DECLINED'] as const)(
    'updates the reservation correctly when the provider reports %s', async (status) => {
      const reservationStatus: Transaction['reservationStatus'] = status === 'APPROVED' ? 'CONFIRMED' : status === 'DECLINED' ? 'RELEASED' : 'RESERVED';
      const updated = { ...order, status, reservationStatus, providerId: 'provider-id' };
      vi.spyOn(db.transaction, 'findUniqueOrThrow').mockResolvedValueOnce(order).mockResolvedValueOnce(updated);
      const updateOrder = vi.spyOn(db.transaction, 'updateMany').mockResolvedValue({ count: 1 });
      const updateProduct = vi.spyOn(db.product, 'update').mockResolvedValue(product);
      const result = await repository.applyProviderResult(order.id, {
        id: 'provider-id', reference: order.id, amountInCents: order.totalInCents, currency: 'COP', status,
      });

      expect(result).toEqual(updated);
      expect(updateOrder).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status, reservationStatus, providerId: 'provider-id' }),
      }));
      if (status === 'DECLINED') {
        expect(updateProduct).toHaveBeenCalledWith({ where: { id: 'game' }, data: { stock: { increment: 1 } } });
      } else {
        expect(updateProduct).not.toHaveBeenCalled();
      }
    },
  );

  it('rejects mismatched provider details without modifying inventory', async () => {
    vi.spyOn(db.transaction, 'findUniqueOrThrow').mockResolvedValue(order);
    const updateOrder = vi.spyOn(db.transaction, 'updateMany');
    await expect(repository.applyProviderResult(order.id, {
      id: 'provider-id', reference: 'different-order', amountInCents: order.totalInCents, currency: 'COP', status: 'APPROVED',
    })).rejects.toThrow('Wompi transaction does not match the order');
    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('does not undo a finalized order when a later provider status arrives', async () => {
    const finalized = { ...order, status: 'APPROVED' as const, reservationStatus: 'CONFIRMED' as const, providerId: 'provider-id' };
    vi.spyOn(db.transaction, 'findUniqueOrThrow').mockResolvedValue(finalized);
    const updateOrder = vi.spyOn(db.transaction, 'updateMany');
    await expect(repository.applyProviderResult(order.id, {
      id: 'provider-id', reference: order.id, amountInCents: order.totalInCents, currency: 'COP', status: 'DECLINED',
    })).resolves.toEqual(finalized);
    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('does not release inventory twice when a failure was already finalized', async () => {
    vi.spyOn(db.transaction, 'findUniqueOrThrow').mockResolvedValue({ ...order, status: 'ERROR', reservationStatus: 'RELEASED' });
    vi.spyOn(db.transaction, 'updateMany').mockResolvedValue({ count: 0 });
    const updateProduct = vi.spyOn(db.product, 'update');
    await expect(repository.failBeforeCreation(order.id)).resolves.toMatchObject({ status: 'ERROR', reservationStatus: 'RELEASED' });
    expect(updateProduct).not.toHaveBeenCalled();
  });

  it('releases reserved stock only when a definite pre-creation failure changes the order', async () => {
    vi.spyOn(db.transaction, 'findUniqueOrThrow')
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce({ ...order, status: 'ERROR', reservationStatus: 'RELEASED' });
    vi.spyOn(db.transaction, 'updateMany').mockResolvedValue({ count: 1 });
    const updateProduct = vi.spyOn(db.product, 'update').mockResolvedValue(product);
    await expect(repository.failBeforeCreation(order.id)).resolves.toMatchObject({ status: 'ERROR', reservationStatus: 'RELEASED' });
    expect(updateProduct).toHaveBeenCalledWith({ where: { id: 'game' }, data: { stock: { increment: 1 } } });
  });
});
