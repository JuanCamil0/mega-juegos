import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  let appController: AppController;
  const service = {
    getProducts: vi.fn().mockResolvedValue([]),
    getProduct: vi.fn().mockResolvedValue({ id: 'game' }),
    createConsentSession: vi.fn().mockResolvedValue({ id: 'consent' }),
    createCheckout: vi.fn().mockResolvedValue({ id: 'order' }),
    getTransaction: vi.fn().mockResolvedValue({ id: 'order' }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [{ provide: AppService, useValue: service }],
    }).compile();
    appController = moduleRef.get(AppController);
  });

  it('returns an API health response', () => {
    expect(appController.health()).toEqual({ status: 'ok' });
  });

  it('returns products from the service', async () => {
    await expect(appController.getProducts()).resolves.toEqual([]);
  });

  it('normalizes the platform and forwards product and consent requests', async () => {
    await appController.getProducts('ps5');
    expect(service.getProducts).toHaveBeenCalledWith('PS5');
    await expect(appController.getProduct('game')).resolves.toEqual({ id: 'game' });
    await expect(appController.getCheckoutConsent()).resolves.toEqual({ id: 'consent' });
  });

  it('forwards checkout and refresh options', async () => {
    const body = { productId: 'game' };
    await appController.createCheckout(body);
    expect(service.createCheckout).toHaveBeenCalledWith(body);
    await appController.getTransaction('order');
    expect(service.getTransaction).toHaveBeenCalledWith('order', true);
  });
});
