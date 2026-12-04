import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { CheckoutRepository, type CheckoutDetails } from '../src/infrastructure/checkout-repository.js';
import { AppService } from '../src/app.service.js';
import { PrismaService } from '../src/infrastructure/prisma.service.js';
import { WompiClient } from '../src/infrastructure/wompi-client.js';

const connectionString = process.env.TEST_DATABASE_URL;

describe.skipIf(!connectionString)('checkout reservations with PostgreSQL', () => {
  const productId = `checkout-test-${randomUUID()}`;
  let db: PrismaClient;
  let repository: CheckoutRepository;

  function details(): CheckoutDetails {
    return {
      orderId: randomUUID(), productId, quantity: 1, installments: 1,
      expectedTotalInCents: 410000, termsTokenHash: randomUUID(), personalTokenHash: randomUUID(),
      customer: { name: 'Test', email: 'test@example.test', phone: '123', document: '123' },
      delivery: { address: 'Test', city: 'Test', region: 'Test', postalCode: '123' },
    };
  }

  beforeAll(async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    repository = new CheckoutRepository(db);
    await db.product.create({ data: {
      id: productId, name: 'Test', platform: 'PS5', description: 'Test', price: 100, stock: 1, imageUrl: '',
    } });
  });

  beforeEach(async () => {
    await db.product.update({ where: { id: productId }, data: { stock: 1 } });
  });

  afterAll(async () => {
    if (db) {
      await db.transaction.deleteMany({ where: { productId } });
      await db.product.deleteMany({ where: { id: productId } });
      await db.$disconnect();
    }
  });

  it('reserves the last unit only once under concurrent orders', async () => {
    const results = await Promise.allSettled([repository.reserve(details()), repository.reserve(details())]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);
  });

  it('returns the same order for concurrent requests with the same idempotency key', async () => {
    const request = details();
    const results = await Promise.all([repository.reserve(request), repository.reserve(request)]);
    expect(results[0].transaction.id).toBe(request.orderId);
    expect(results[0].transaction.id).toBe(results[1].transaction.id);
    expect(results[0].transaction).not.toHaveProperty('reference');
    expect(results[0].transaction).not.toHaveProperty('legacyRequestId');
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);
  });

  it('creates and recovers an order through the API using one client-generated ID', async () => {
    vi.stubEnv('PAYMENT_MODE', 'simulation');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .compile();
    const app = module.createNestApplication();
    try {
      await app.init();
      const consent = await request(app.getHttpServer()).get('/api/checkout-consent').expect(200);
      const orderId = randomUUID();
      const body = {
        orderId, productId, quantity: 1, installments: 1, expectedTotalInCents: 410000,
        cardToken: 'simulation-approved', consentSessionId: consent.body.id,
        acceptedTerms: true, acceptedPersonalData: true,
        customer: { name: 'Test', email: 'test@example.test', phone: '123', document: '123' },
        delivery: { address: 'Test', city: 'Test', region: 'Test', postalCode: '123' },
      };
      const created = await request(app.getHttpServer()).post('/api/checkouts').send(body).expect(201);
      expect(created.body).toMatchObject({ id: orderId, reference: orderId, status: 'APPROVED' });
      expect(created.body).not.toHaveProperty('requestId');
      const retry = await request(app.getHttpServer()).post('/api/checkouts').send(body).expect(201);
      expect(retry.body.id).toBe(orderId);
      await request(app.getHttpServer()).post('/api/checkouts').send({ ...body, quantity: 2 }).expect(409);
      const stored = await request(app.getHttpServer()).get(`/api/transactions/${orderId}?refresh=false`).expect(200);
      expect(stored.body).toEqual(created.body);
      expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);

      await request(app.getHttpServer()).get(`/api/checkouts/request/${orderId}`).expect(404);
      await request(app.getHttpServer()).get(`/api/transactions/${randomUUID()}?refresh=false`).expect(404);
    } finally {
      await app.close();
      vi.unstubAllEnvs();
    }
  });

  it('releases a declined reservation only once and keeps approved stock sold', async () => {
    const order = (await repository.reserve(details())).transaction;
    const result = {
      id: randomUUID(), reference: order.id, amountInCents: order.totalInCents,
      currency: 'COP', status: 'DECLINED' as const,
    };
    await Promise.all([repository.applyProviderResult(order.id, result), repository.applyProviderResult(order.id, result)]);
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(1);

    const approved = (await repository.reserve(details())).transaction;
    const approvedResult = { ...result, id: randomUUID(), reference: approved.id, status: 'APPROVED' as const };
    await repository.applyProviderResult(approved.id, approvedResult);
    await repository.applyProviderResult(approved.id, { ...approvedResult, status: 'VOIDED' });
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);
  });

  it('does not reuse acceptance tokens for a different order', async () => {
    await db.product.update({ where: { id: productId }, data: { stock: 2 } });
    const first = details();
    await repository.reserve(first);
    await expect(repository.reserve({
      ...details(), termsTokenHash: first.termsTokenHash, personalTokenHash: first.personalTokenHash,
    })).rejects.toThrow('Acceptance already used');
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(1);
  });

  it('retains the reservation and does not send a second payment after a lost response', async () => {
    vi.stubEnv('PAYMENT_MODE', 'wompi');
    vi.stubEnv('WOMPI_API_URL', 'https://api-sandbox.co.uat.wompi.dev/v1');
    vi.stubEnv('WOMPI_PUBLIC_KEY', 'public-test');
    vi.stubEnv('WOMPI_PRIVATE_KEY', 'private-test');
    vi.stubEnv('WOMPI_INTEGRITY_SECRET', 'synthetic-secret');
    vi.spyOn(WompiClient.prototype, 'getAcceptanceDocuments').mockResolvedValue({
      terms: { token: `header.e30.${randomUUID()}`, permalink: 'https://example.test/terms' },
      personalData: { token: `header.e30.${randomUUID()}`, permalink: 'https://example.test/data' },
    });
    const send = vi.spyOn(WompiClient.prototype, 'createTransaction').mockRejectedValue(new Error('response lost'));
    const module = await Test.createTestingModule({
      providers: [AppService, { provide: PrismaService, useValue: db }],
    }).compile();
    try {
      const app = module.get(AppService);
      const consent = await app.createConsentSession();
      const input = {
        ...details(), consentSessionId: consent.id, cardToken: 'card-test',
        acceptedTerms: true, acceptedPersonalData: true,
      };
      const first = await app.createCheckout(input);
      const second = await app.createCheckout(input);
      expect(first.status).toBe('INDETERMINATE');
      expect(second.id).toBe(first.id);
      expect(send).toHaveBeenCalledTimes(1);
      const stored = await db.transaction.findUniqueOrThrow({ where: { id: first.id } });
      expect(stored.reservationStatus).toBe('RESERVED');
      expect(stored.providerId).toBeNull();
      expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);
    } finally {
      await module.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it('reconciles an indeterminate order only when the provider details match', async () => {
    const order = (await repository.reserve(details())).transaction;
    const provider = {
      id: randomUUID(), reference: order.id, amountInCents: order.totalInCents,
      currency: 'COP', status: 'APPROVED' as const,
    };

    await expect(repository.applyProviderResult(order.id, {
      ...provider, reference: randomUUID(),
    })).rejects.toThrow('Wompi transaction does not match the order');
    await expect(repository.applyProviderResult(order.id, {
      ...provider, amountInCents: provider.amountInCents + 1,
    })).rejects.toThrow('Wompi transaction does not match the order');
    await expect(repository.applyProviderResult(order.id, {
      ...provider, currency: 'USD',
    })).rejects.toThrow('Wompi transaction does not match the order');
    const stillUncertain = await db.transaction.findUniqueOrThrow({ where: { id: order.id } });
    expect(stillUncertain.status).toBe('INDETERMINATE');
    expect(stillUncertain.reservationStatus).toBe('RESERVED');
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);

    const resolved = await repository.applyProviderResult(order.id, provider);
    expect(resolved.status).toBe('APPROVED');
    expect(resolved.reservationStatus).toBe('CONFIRMED');
    expect(resolved.providerId).toBe(provider.id);
    await repository.applyProviderResult(order.id, provider);
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);
  });

  it('automatically reconciles a pending payment without a client status request', async () => {
    vi.stubEnv('PAYMENT_MODE', 'wompi');
    vi.stubEnv('WOMPI_API_URL', 'https://api-sandbox.co.uat.wompi.dev/v1');
    vi.stubEnv('WOMPI_PUBLIC_KEY', 'public-test');
    vi.stubEnv('WOMPI_PRIVATE_KEY', 'private-test');
    vi.stubEnv('WOMPI_INTEGRITY_SECRET', 'synthetic-secret');
    const module = await Test.createTestingModule({
      providers: [AppService, { provide: PrismaService, useValue: db }],
    }).compile();
    try {
      const order = (await repository.reserve(details())).transaction;
      const provider = {
        id: randomUUID(), reference: order.id, amountInCents: order.totalInCents,
        currency: 'COP', status: 'PENDING' as const,
      };
      await repository.applyProviderResult(order.id, provider);
      await db.transaction.update({ where: { id: order.id }, data: { nextCheckAt: new Date(0) } });
      const fetchStatus = vi.spyOn(WompiClient.prototype, 'getTransaction')
        .mockResolvedValue({ ...provider, status: 'APPROVED' });

      await module.get(AppService)['reconcilePending']();
      const stored = await db.transaction.findUniqueOrThrow({ where: { id: order.id } });
      expect(fetchStatus).toHaveBeenCalledWith(provider.id);
      expect(stored.status).toBe('APPROVED');
      expect(stored.reservationStatus).toBe('CONFIRMED');
      expect(stored.nextCheckAt).toBeNull();
      expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);
    } finally {
      await module.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it('backs off failed reconciliation, pauses after five failures and resumes after a manual check', async () => {
    vi.stubEnv('PAYMENT_MODE', 'wompi');
    vi.stubEnv('WOMPI_API_URL', 'https://api-sandbox.co.uat.wompi.dev/v1');
    vi.stubEnv('WOMPI_PUBLIC_KEY', 'public-test');
    vi.stubEnv('WOMPI_PRIVATE_KEY', 'private-test');
    vi.stubEnv('WOMPI_INTEGRITY_SECRET', 'synthetic-secret');
    const fetchStatus = vi.spyOn(WompiClient.prototype, 'getTransaction').mockRejectedValue(new Error('unavailable'));
    const module = await Test.createTestingModule({
      providers: [AppService, { provide: PrismaService, useValue: db }],
    }).compile();
    try {
      const app = module.get(AppService);
      const order = (await repository.reserve(details())).transaction;
      const provider = {
        id: randomUUID(), reference: order.id, amountInCents: order.totalInCents,
        currency: 'COP', status: 'PENDING' as const,
      };
      await repository.applyProviderResult(order.id, provider);

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await db.transaction.update({ where: { id: order.id }, data: { nextCheckAt: new Date(0) } });
        const stale = await db.transaction.findUniqueOrThrow({ where: { id: order.id } });
        const start = Date.now();
        await app['reconcilePending']();
        const updated = await db.transaction.findUniqueOrThrow({ where: { id: order.id } });
        expect(updated.checkAttempts).toBe(attempt);
        expect(updated.reservationStatus).toBe('RESERVED');
        if (attempt === 1) {
          const staleDb = {
            transaction: {
              findMany: vi.fn().mockResolvedValue([stale]),
              updateMany: db.transaction.updateMany.bind(db.transaction),
            },
            $transaction: db.$transaction.bind(db),
          };
          const secondModule = await Test.createTestingModule({
            providers: [AppService, { provide: PrismaService, useValue: staleDb }],
          }).compile();
          try {
            await secondModule.get(AppService)['reconcilePending']();
            expect(fetchStatus).toHaveBeenCalledTimes(1);
          } finally {
            await secondModule.close();
          }
        }
        if (attempt < 5) {
          expect(updated.nextCheckAt!.getTime()).toBeGreaterThanOrEqual(start + 30000 * 2 ** (attempt - 1));
        } else {
          expect(updated.nextCheckAt).toBeNull();
        }
      }

      const callsBeforeRead = fetchStatus.mock.calls.length;
      const paused = await app.getTransaction(order.id, false);
      expect(paused.syncError).toContain('pausó');
      expect(fetchStatus).toHaveBeenCalledTimes(callsBeforeRead);
      await db.transaction.update({
        where: { id: order.id }, data: { checkLeaseUntil: new Date(Date.now() + 60000) },
      });
      const busy = await app.getTransaction(order.id, true);
      expect(busy.syncError).toContain('en curso');
      expect(fetchStatus).toHaveBeenCalledTimes(callsBeforeRead);
      await db.transaction.update({ where: { id: order.id }, data: { checkLeaseUntil: null } });
      fetchStatus.mockResolvedValue(provider);
      await app.getTransaction(order.id, true);
      const resumed = await db.transaction.findUniqueOrThrow({ where: { id: order.id } });
      expect(resumed.checkAttempts).toBe(0);
      expect(resumed.nextCheckAt).not.toBeNull();
      expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(0);
    } finally {
      await module.close();
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });
});
