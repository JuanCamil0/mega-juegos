import { CheckoutRequest, Product, TransactionStatus } from '../domain/checkout.js';

export interface CheckoutPorts {
  products: {
    findById(id: string): Product | undefined;
    reserve(id: string, quantity: number): boolean;
  };
  transactions: {
    create(transaction: Record<string, unknown>): Record<string, unknown>;
    update(id: string, changes: Record<string, unknown>): Record<string, unknown> | undefined;
  };
  payments: {
    pay(input: {
      amountInCents: number;
      reference: string;
      cardToken: string;
      customerEmail: string;
    }): Promise<{ providerId: string; status: TransactionStatus }>;
  };
}

export class CheckoutUseCase {
  constructor(private readonly ports: CheckoutPorts) {}

  async execute(request: CheckoutRequest) {
    if (!request.quantity || request.quantity < 1) {
      throw new Error('Quantity must be at least 1');
    }

    const product = this.ports.products.findById(request.productId);
    if (!product) throw new Error('Product not found');
    if (product.stock < request.quantity) throw new Error('Insufficient stock');

    const amountInCents = product.price * request.quantity * 100;
    const baseFeeInCents = 250000;
    const deliveryInCents = 150000;

    const transaction = this.ports.transactions.create({
      reference: `MEGA-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      status: 'PENDING',
      amountInCents,
      baseFeeInCents,
      deliveryInCents,
      totalInCents: amountInCents + baseFeeInCents + deliveryInCents,
      productId: request.productId,
      quantity: request.quantity,
      customer: request.customer,
      delivery: request.delivery,
    });

    try {
      const payment = await this.ports.payments.pay({
        amountInCents: amountInCents + baseFeeInCents + deliveryInCents,
        reference: String(transaction.reference),
        cardToken: request.cardToken,
        customerEmail: request.customer.email,
      });
      this.ports.transactions.update(String(transaction.id), {
        status: payment.status,
        providerId: payment.providerId,
      });
      if (payment.status === 'APPROVED') {
        if (!this.ports.products.reserve(request.productId, request.quantity)) {
          this.ports.transactions.update(String(transaction.id), { status: 'ERROR' });
        }
      }
      return this.ports.transactions.update(String(transaction.id), {});
    } catch {
      const failed = this.ports.transactions.update(String(transaction.id), {
        status: 'ERROR',
      });
      return failed;
    }
  }
}
