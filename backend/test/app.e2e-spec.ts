import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AppService } from './../src/app.service.js';
import { PrismaService } from './../src/infrastructure/prisma.service.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  const service = {
    getProducts: vi.fn().mockResolvedValue([{ id: 'game' }]),
    getProduct: vi.fn().mockResolvedValue({ id: 'game' }),
    createConsentSession: vi.fn().mockResolvedValue({ id: 'consent' }),
    createCheckout: vi.fn().mockResolvedValue({ id: 'order', status: 'PENDING' }),
    getTransaction: vi.fn().mockResolvedValue({ id: 'order' }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AppService)
      .useValue(service)
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/api/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('routes product and consent requests to the service', async () => {
    await request(app.getHttpServer()).get('/api/products?platform=ps5').expect(200).expect([{ id: 'game' }]);
    expect(service.getProducts).toHaveBeenCalledWith('PS5');
    await request(app.getHttpServer()).get('/api/products/game').expect(200).expect({ id: 'game' });
    expect(service.getProduct).toHaveBeenCalledWith('game');
    await request(app.getHttpServer()).get('/api/checkout-consent').expect(200).expect({ id: 'consent' });
    expect(service.createConsentSession).toHaveBeenCalledOnce();
  });

  it('forwards checkout data and explicit refresh options', async () => {
    const body = { productId: 'game', quantity: 1 };
    await request(app.getHttpServer()).post('/api/checkouts').send(body).expect(201).expect({ id: 'order', status: 'PENDING' });
    expect(service.createCheckout).toHaveBeenCalledWith(body);
    await request(app.getHttpServer()).get('/api/checkouts/request/request-id?refresh=false').expect(404);
    await request(app.getHttpServer()).get('/api/transactions/order?refresh=true').expect(200);
    expect(service.getTransaction).toHaveBeenCalledWith('order', true);
  });

  it('documents the checkout request and transaction response in OpenAPI', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const checkout = document.paths['/api/checkouts']?.post;
    expect(checkout?.requestBody).toMatchObject({
      required: true,
      content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckoutRequestDoc' } } },
    });
    expect(document.components?.schemas?.CheckoutRequestDoc).toMatchObject({
      required: expect.arrayContaining([
        'orderId', 'productId', 'quantity', 'installments', 'expectedTotalInCents',
        'cardToken', 'consentSessionId', 'acceptedTerms', 'acceptedPersonalData', 'customer', 'delivery',
      ]),
      properties: {
        quantity: { type: 'integer', minimum: 1 },
        installments: { type: 'integer', minimum: 1, maximum: 36 },
        expectedTotalInCents: { type: 'integer', minimum: 1 },
        acceptedTerms: { type: 'boolean', enum: [true] },
        acceptedPersonalData: { type: 'boolean', enum: [true] },
        customer: { $ref: '#/components/schemas/CheckoutCustomerDoc' },
        delivery: { $ref: '#/components/schemas/CheckoutDeliveryDoc' },
      },
    });
    expect(checkout?.responses?.['201']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/TransactionResponseDoc' } } },
    });
    expect(checkout?.responses).toEqual(expect.objectContaining({ '400': expect.anything(), '409': expect.anything() }));
    expect(document.components?.schemas?.CheckoutCustomerDoc).toMatchObject({
      required: expect.arrayContaining(['name', 'email', 'phone', 'document']),
    });
    expect(document.components?.schemas?.CheckoutDeliveryDoc).toMatchObject({
      required: expect.arrayContaining(['address', 'city', 'region', 'postalCode']),
    });
    expect(document.components?.schemas?.TransactionResponseDoc).toMatchObject({
      required: expect.arrayContaining(['id', 'reference', 'status', 'totalInCents', 'currency']),
      properties: { status: { enum: expect.arrayContaining(['PENDING', 'INDETERMINATE', 'APPROVED', 'DECLINED', 'ERROR', 'VOIDED']) } },
    });
    expect(document.paths['/api/checkouts/request/{requestId}']).toBeUndefined();
    expect(document.paths['/api/transactions/{id}']?.get?.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'id', in: 'path', required: true }),
      expect.objectContaining({ name: 'refresh', in: 'query', required: false }),
    ]));
    for (const path of [
      '/api/health', '/api/products', '/api/products/{id}', '/api/checkout-consent',
      '/api/transactions/{id}',
    ]) {
      expect(document.paths[path]?.get?.responses?.['200']).toMatchObject({
        content: { 'application/json': { schema: expect.any(Object) } },
      });
    }
  });

  afterEach(async () => {
    await app.close();
  });
});
