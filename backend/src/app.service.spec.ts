import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppService } from './app.service.js';
import { CheckoutConflict, CheckoutRepository, InsufficientStock, PriceChanged, ProductNotFound } from './infrastructure/checkout-repository.js';
import { PrismaService } from './infrastructure/prisma.service.js';
import { WompiClient } from './infrastructure/wompi-client.js';

const orderId = '00000000-0000-4000-8000-000000000001';
const order = {
  id: orderId, requestHash: 'hash', termsTokenHash: 'terms', personalTokenHash: 'data',
  providerId: null, status: 'INDETERMINATE' as const,
  reservationStatus: 'RESERVED' as const, amountInCents: 10000, baseFeeInCents: 250000,
  deliveryInCents: 150000, totalInCents: 410000, currency: 'COP', quantity: 1,
  installments: 1, productId: 'game', customer: {}, delivery: {},
  nextCheckAt: null, checkLeaseUntil: null, checkAttempts: 0, createdAt: new Date(), updatedAt: new Date(),
};

function request(consentSessionId: string) {
  return {
    orderId, productId: 'game', quantity: 1, installments: 1, expectedTotalInCents: 410000,
    cardToken: 'token-test', consentSessionId, acceptedTerms: true, acceptedPersonalData: true,
    customer: { name: 'Test', email: 'test@example.test', phone: '123', document: '123' },
    delivery: { address: 'Test', city: 'Test', region: 'Test', postalCode: '123' },
  };
}

async function service(mode: 'simulation' | 'wompi', database: object = {}) {
  vi.stubEnv('PAYMENT_MODE', mode);
  vi.stubEnv('WOMPI_API_URL', 'https://api-sandbox.co.uat.wompi.dev/v1');
  vi.stubEnv('WOMPI_PUBLIC_KEY', 'public-test');
  vi.stubEnv('WOMPI_PRIVATE_KEY', 'private-test');
  vi.stubEnv('WOMPI_INTEGRITY_SECRET', 'synthetic-secret');
  const module = await Test.createTestingModule({
    providers: [AppService, { provide: PrismaService, useValue: database }],
  }).compile();
  return module.get(AppService);
}

describe('checkout orchestration', () => {
  beforeEach(() => {
    vi.spyOn(CheckoutRepository.prototype, 'findById').mockResolvedValue(null);
    vi.spyOn(CheckoutRepository.prototype, 'reserve').mockResolvedValue({ transaction: order, created: true });
    vi.spyOn(CheckoutRepository.prototype, 'failBeforeCreation').mockResolvedValue({ ...order, status: 'ERROR' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('uses the explicitly selected simulation and passes the result to the reservation transition', async () => {
    const apply = vi.spyOn(CheckoutRepository.prototype, 'applyProviderResult')
      .mockResolvedValue({ ...order, status: 'APPROVED', reservationStatus: 'CONFIRMED' });
    const app = await service('simulation');
    const consent = await app.createConsentSession();
    const result = await app.createCheckout(request(consent.id));

    expect(result.status).toBe('APPROVED');
    expect(result.reference).toBe(orderId);
    expect(apply).toHaveBeenCalledWith(orderId, expect.objectContaining({
      reference: orderId, amountInCents: 410000, status: 'APPROVED',
    }));
    expect(result).not.toHaveProperty('customer');
  });

  it('uses the local order id as the provider reference and preserves it in the API response', async () => {
    vi.spyOn(WompiClient.prototype, 'getAcceptanceDocuments').mockResolvedValue({
      terms: { token: 'header.e30.signature', permalink: 'https://example.test/terms' },
      personalData: { token: 'header.e30.other', permalink: 'https://example.test/data' },
    });
    const create = vi.spyOn(WompiClient.prototype, 'createTransaction').mockResolvedValue({
      id: 'provider-id', reference: orderId, amountInCents: 410000, currency: 'COP', status: 'PENDING',
    });
    vi.spyOn(CheckoutRepository.prototype, 'applyProviderResult').mockResolvedValue({
      ...order, status: 'PENDING', providerId: 'provider-id',
    });
    const app = await service('wompi');
    const consent = await app.createConsentSession();
    const result = await app.createCheckout(request(consent.id));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ reference: orderId }));
    expect(result).toMatchObject({ id: orderId, reference: orderId, status: 'PENDING' });
  });

  it('retains the reservation when a Wompi creation response is lost', async () => {
    vi.spyOn(WompiClient.prototype, 'getAcceptanceDocuments').mockResolvedValue({
      terms: { token: 'header.e30.signature', permalink: 'https://example.test/terms' },
      personalData: { token: 'header.e30.other', permalink: 'https://example.test/data' },
    });
    const create = vi.spyOn(WompiClient.prototype, 'createTransaction').mockRejectedValue(new Error('network failure'));
    const apply = vi.spyOn(CheckoutRepository.prototype, 'applyProviderResult');
    const release = vi.spyOn(CheckoutRepository.prototype, 'failBeforeCreation');
    const app = await service('wompi');
    const consent = await app.createConsentSession();
    const result = await app.createCheckout(request(consent.id));

    expect(result.status).toBe('INDETERMINATE');
    expect(create).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('rejects invalid installments and missing consent before reserving inventory', async () => {
    const app = await service('simulation');
    const consent = await app.createConsentSession();
    const reserve = vi.spyOn(CheckoutRepository.prototype, 'reserve');
    await expect(app.createCheckout({ ...request(consent.id), installments: 37 })).rejects.toThrow();
    await expect(app.createCheckout({ ...request(consent.id), acceptedTerms: false })).rejects.toThrow();
    expect(reserve).not.toHaveBeenCalled();
  });

  it('returns an existing request without initiating another payment', async () => {
    vi.spyOn(CheckoutRepository.prototype, 'findById').mockResolvedValue(order);
    vi.spyOn(CheckoutRepository.prototype, 'reserve').mockResolvedValue({ transaction: order, created: false });
    const create = vi.spyOn(WompiClient.prototype, 'createTransaction');
    const app = await service('simulation');
    const result = await app.createCheckout(request(randomUUID()));
    expect(result.id).toBe(orderId);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    { quantity: 0 },
    { quantity: 1.5 },
    { installments: 0 },
    { installments: 37 },
    { expectedTotalInCents: 0 },
    { orderId: 'not-a-uuid' },
    { productId: '' },
    { cardToken: '' },
    { acceptedPersonalData: false },
    { customer: { name: '', email: 'test@example.test', phone: '123', document: '123' } },
    { customer: { name: 'Test', email: 'invalid', phone: '123', document: '123' } },
  ])('rejects invalid checkout input before reserving: %s', async (invalid) => {
    const app = await service('simulation');
    const consent = await app.createConsentSession();
    const reserve = vi.spyOn(CheckoutRepository.prototype, 'reserve');
    await expect(app.createCheckout({ ...request(consent.id), ...invalid })).rejects.toThrow();
    expect(reserve).not.toHaveBeenCalled();
  });

  it.each([
    [new InsufficientStock(), 'Inventario insuficiente'],
    [new ProductNotFound(), 'Producto no disponible'],
    [new PriceChanged(), 'El precio cambió'],
    [new CheckoutConflict(), 'Identificador de compra ya utilizado'],
  ])('reports reservation errors without requesting payment', async (failure, message) => {
    vi.spyOn(CheckoutRepository.prototype, 'reserve').mockRejectedValue(failure);
    const create = vi.spyOn(WompiClient.prototype, 'createTransaction');
    const app = await service('simulation');
    const consent = await app.createConsentSession();
    await expect(app.createCheckout(request(consent.id))).rejects.toThrow(message);
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects expired consent before reserving stock', async () => {
    const app = await service('simulation');
    const consent = await app.createConsentSession();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60 * 1000);
    await expect(app.createCheckout(request(consent.id))).rejects.toThrow('La aceptación expiró');
    const reserve = vi.spyOn(CheckoutRepository.prototype, 'reserve');
    expect(reserve).not.toHaveBeenCalled();
  });

  it('rejects expired and malformed provider consent tokens', async () => {
    const getDocuments = vi.spyOn(WompiClient.prototype, 'getAcceptanceDocuments');
    const app = await service('wompi');
    const token = (payload: unknown) => `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
    const docs = (terms: string) => ({
      terms: { token: terms, permalink: 'https://example.test/terms' },
      personalData: { token: token({}), permalink: 'https://example.test/data' },
    });
    getDocuments.mockResolvedValueOnce(docs(token({ exp: Math.floor(Date.now() / 1000) - 1 })));
    await expect(app.createConsentSession()).rejects.toThrow('expired acceptance documents');
    getDocuments.mockResolvedValueOnce(docs(token({ exp: 'invalid' })));
    await expect(app.createConsentSession()).rejects.toThrow('Invalid acceptance token expiration');
    getDocuments.mockResolvedValueOnce(docs('invalid-token'));
    await expect(app.createConsentSession()).rejects.toThrow('Invalid acceptance token');
  });

  it('releases a reservation after an explicit provider authentication rejection', async () => {
    vi.spyOn(WompiClient.prototype, 'getAcceptanceDocuments').mockResolvedValue({
      terms: { token: 'header.e30.signature', permalink: 'https://example.test/terms' },
      personalData: { token: 'header.e30.other', permalink: 'https://example.test/data' },
    });
    vi.spyOn(WompiClient.prototype, 'createTransaction').mockRejectedValue({
      isAxiosError: true, response: { status: 401 },
    });
    const release = vi.spyOn(CheckoutRepository.prototype, 'failBeforeCreation');
    const app = await service('wompi');
    const consent = await app.createConsentSession();
    expect((await app.createCheckout(request(consent.id))).status).toBe('ERROR');
    expect(release).toHaveBeenCalledWith(orderId);
  });

  it('leaves the payment indeterminate if saving a provider response fails', async () => {
    vi.spyOn(CheckoutRepository.prototype, 'applyProviderResult').mockRejectedValue(new Error('database unavailable'));
    const release = vi.spyOn(CheckoutRepository.prototype, 'failBeforeCreation');
    const app = await service('simulation');
    const consent = await app.createConsentSession();
    expect((await app.createCheckout(request(consent.id))).status).toBe('INDETERMINATE');
    expect(release).not.toHaveBeenCalled();
  });

  it('validates product platform and reports missing products', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: 'game' }]);
    const findUnique = vi.fn().mockResolvedValueOnce({ id: 'game' }).mockResolvedValueOnce(null);
    const app = await service('simulation', { product: { findMany, findUnique } });
    await expect(app.getProducts('PS5')).resolves.toEqual([{ id: 'game' }]);
    expect(findMany).toHaveBeenCalledWith({ where: { platform: 'PS5' } });
    expect(() => app.getProducts('invalid')).toThrow('Plataforma inválida');
    await expect(app.getProduct('game')).resolves.toEqual({ id: 'game' });
    await expect(app.getProduct('missing')).rejects.toThrow('Producto no encontrado');
  });

  it('returns stored status without contacting Wompi when refresh is disabled', async () => {
    vi.spyOn(CheckoutRepository.prototype, 'findById').mockResolvedValue({ ...order, status: 'PENDING', providerId: 'provider-id' });
    const fetch = vi.spyOn(WompiClient.prototype, 'getTransaction');
    const app = await service('wompi');
    expect((await app.getTransaction(orderId, false)).status).toBe('PENDING');
    expect(fetch).not.toHaveBeenCalled();
    await expect(app.getTransaction('invalid')).rejects.toThrow('Transacción no encontrada');
  });

  it('does not make overlapping manual provider queries', async () => {
    vi.spyOn(CheckoutRepository.prototype, 'findById').mockResolvedValue({ ...order, status: 'PENDING', providerId: 'provider-id' });
    const fetch = vi.spyOn(WompiClient.prototype, 'getTransaction');
    const app = await service('wompi', { transaction: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) } });
    expect(await app.getTransaction(orderId, true)).toMatchObject({ status: 'PENDING', syncError: expect.stringContaining('en curso') });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns not found for a valid order ID that does not exist', async () => {
    vi.spyOn(CheckoutRepository.prototype, 'findById').mockResolvedValue(null);
    const app = await service('simulation');
    await expect(app.getTransaction(randomUUID(), false)).rejects.toThrow('Transacción no encontrada');
  });

  it('updates a pending payment from the provider and releases the query lease', async () => {
    const pending = { ...order, status: 'PENDING' as const, providerId: 'provider-id' };
    vi.spyOn(CheckoutRepository.prototype, 'findById').mockResolvedValue(pending);
    const provider = { id: 'provider-id', reference: order.id, amountInCents: 410000, currency: 'COP', status: 'APPROVED' as const };
    vi.spyOn(WompiClient.prototype, 'getTransaction').mockResolvedValue(provider);
    vi.spyOn(CheckoutRepository.prototype, 'applyProviderResult').mockResolvedValue({
      ...pending, status: 'APPROVED', reservationStatus: 'CONFIRMED',
    });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const app = await service('wompi', { transaction: { updateMany } });
    expect(await app.getTransaction(orderId, true)).toMatchObject({ status: 'APPROVED' });
    expect(updateMany).toHaveBeenCalledTimes(2);
  });

  it('retains the pending status when the provider cannot be queried', async () => {
    const pending = { ...order, status: 'PENDING' as const, providerId: 'provider-id' };
    vi.spyOn(CheckoutRepository.prototype, 'findById').mockResolvedValue(pending);
    vi.spyOn(WompiClient.prototype, 'getTransaction').mockRejectedValue(new Error('provider unavailable'));
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const app = await service('wompi', { transaction: { updateMany } });
    expect(await app.getTransaction(orderId, true)).toMatchObject({
      status: 'PENDING', syncError: expect.stringContaining('sigue pendiente'),
    });
    expect(updateMany).toHaveBeenCalledTimes(2);
  });

  it('schedules a retry when automatic reconciliation cannot reach the provider', async () => {
    const pending = { ...order, status: 'PENDING' as const, providerId: 'provider-id', checkAttempts: 0 };
    const findMany = vi.fn().mockResolvedValue([pending]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    vi.spyOn(WompiClient.prototype, 'getTransaction').mockRejectedValue(new Error('provider unavailable'));
    const app = await service('wompi', { transaction: { findMany, updateMany } });
    await app['reconcilePending']();
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ checkAttempts: 1, nextCheckAt: expect.any(Date), checkLeaseUntil: null }),
    }));
  });
});
