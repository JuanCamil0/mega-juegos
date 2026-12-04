import { createHash } from 'node:crypto';
import { Prisma, PrismaClient, type Transaction } from '@prisma/client';
import type { WompiTransaction } from './wompi-client.js';

export interface CheckoutDetails {
  orderId: string;
  productId: string;
  quantity: number;
  installments: number;
  expectedTotalInCents: number;
  termsTokenHash: string;
  personalTokenHash: string;
  customer: { name: string; email: string; phone: string; document: string };
  delivery: { address: string; city: string; region: string; postalCode: string };
}

export class CheckoutConflict extends Error {}
export class InsufficientStock extends Error {}
export class ProductNotFound extends Error {}
export class PriceChanged extends Error {}

function requestHash(input: CheckoutDetails): string {
  return createHash('sha256').update(JSON.stringify({
    productId: input.productId,
    quantity: input.quantity,
    installments: input.installments,
    expectedTotalInCents: input.expectedTotalInCents,
    customer: input.customer,
    delivery: input.delivery,
  })).digest('hex');
}

export class CheckoutRepository {
  constructor(private readonly db: PrismaClient) {}

  async findById(id: string): Promise<Transaction | null> {
    return this.db.transaction.findUnique({ where: { id } });
  }

  async reserve(input: CheckoutDetails): Promise<{ transaction: Transaction; created: boolean }> {
    const hash = requestHash(input);
    const existing = await this.findById(input.orderId);
    if (existing) {
      if (existing.requestHash !== hash) throw new CheckoutConflict('Order ID already used for a different checkout');
      return { transaction: existing, created: false };
    }

    try {
      return await this.db.$transaction(async (db) => {
        const product = await db.product.findUnique({ where: { id: input.productId } });
        if (!product) throw new ProductNotFound('Product not found');
        const amountInCents = product.price * input.quantity * 100;
        const totalInCents = amountInCents + 250000 + 150000;
        if (!Number.isSafeInteger(totalInCents) || totalInCents > 2147483647 || totalInCents <= 0) {
          throw new Error('Invalid transaction amount');
        }
        if (totalInCents !== input.expectedTotalInCents) {
          throw new PriceChanged('The displayed total no longer matches the catalog');
        }
        const reserved = await db.product.updateMany({
          where: { id: input.productId, stock: { gte: input.quantity } },
          data: { stock: { decrement: input.quantity } },
        });
        if (reserved.count !== 1) throw new InsufficientStock('Insufficient stock');
        const transaction = await db.transaction.create({ data: {
          id: input.orderId,
          requestHash: hash,
          termsTokenHash: input.termsTokenHash,
          personalTokenHash: input.personalTokenHash,
          amountInCents,
          baseFeeInCents: 250000,
          deliveryInCents: 150000,
          totalInCents,
          productId: product.id,
          quantity: input.quantity,
          installments: input.installments,
          customer: input.customer,
          delivery: input.delivery,
        } });
        return { transaction, created: true };
      });
    } catch (error) {
      if (error instanceof InsufficientStock ||
          (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        const duplicate = await this.findById(input.orderId);
        if (duplicate) {
          if (duplicate.requestHash !== hash) throw new CheckoutConflict('Order ID already used for a different checkout');
          return { transaction: duplicate, created: false };
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          throw new CheckoutConflict('Acceptance already used; obtain new documents');
        }
      }
      throw error;
    }
  }

  async applyProviderResult(id: string, result: WompiTransaction): Promise<Transaction> {
    return this.db.$transaction(async (db) => {
      const current = await db.transaction.findUniqueOrThrow({ where: { id } });
      if (result.reference !== current.id || result.amountInCents !== current.totalInCents ||
          result.currency !== current.currency || (current.providerId && current.providerId !== result.id)) {
        throw new Error('Wompi transaction does not match the order');
      }
      if (current.reservationStatus !== 'RESERVED') return current;
      const final = result.status !== 'PENDING';
      const reservationStatus = result.status === 'APPROVED' ? 'CONFIRMED' : final ? 'RELEASED' : 'RESERVED';
      const updated = await db.transaction.updateMany({
        where: {
          id, reservationStatus: 'RESERVED', status: { in: ['PENDING', 'INDETERMINATE'] },
          OR: [{ providerId: null }, { providerId: result.id }],
        },
        data: {
          providerId: result.id,
          status: result.status,
          reservationStatus,
          checkAttempts: 0,
          checkLeaseUntil: null,
          nextCheckAt: final ? null : new Date(Date.now() + 5000),
        },
      });
      if (updated.count && reservationStatus === 'RELEASED') {
        await db.product.update({ where: { id: current.productId }, data: { stock: { increment: current.quantity } } });
      }
      return db.transaction.findUniqueOrThrow({ where: { id } });
    });
  }

  async failBeforeCreation(id: string): Promise<Transaction> {
    return this.db.$transaction(async (db) => {
      const current = await db.transaction.findUniqueOrThrow({ where: { id } });
      const updated = await db.transaction.updateMany({
        where: { id, providerId: null, status: 'INDETERMINATE', reservationStatus: 'RESERVED' },
        data: { status: 'ERROR', reservationStatus: 'RELEASED' },
      });
      if (updated.count) {
        await db.product.update({ where: { id: current.productId }, data: { stock: { increment: current.quantity } } });
      }
      return db.transaction.findUniqueOrThrow({ where: { id } });
    });
  }
}
