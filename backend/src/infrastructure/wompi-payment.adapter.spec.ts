import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WompiPaymentAdapter } from './wompi-payment.adapter.js';

const payment = { amountInCents: 50000, reference: 'order-test', cardToken: 'card-test', customerEmail: 'test@example.test' };

describe('legacy WompiPaymentAdapter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('simulates approved and declined results when credentials are absent', async () => {
    vi.stubEnv('WOMPI_PRIVATE_KEY', '');
    vi.stubEnv('WOMPI_ACCEPTANCE_TOKEN', '');
    const adapter = new WompiPaymentAdapter();
    await expect(adapter.pay(payment)).resolves.toMatchObject({ status: 'APPROVED' });
    await expect(adapter.pay({ ...payment, cardToken: 'sandbox-declined' })).resolves.toMatchObject({ status: 'DECLINED' });
  });

  it.each([
    ['APPROVED', 'APPROVED'],
    ['DECLINED', 'DECLINED'],
    ['PENDING', 'PENDING'],
  ] as const)('maps provider status %s to %s', async (providerStatus, expectedStatus) => {
    vi.stubEnv('WOMPI_PRIVATE_KEY', 'synthetic-private');
    vi.stubEnv('WOMPI_ACCEPTANCE_TOKEN', 'synthetic-acceptance');
    vi.stubEnv('WOMPI_API_URL', 'https://sandbox.example.test/v1');
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { id: 'provider-id', status: providerStatus } } });

    await expect(new WompiPaymentAdapter().pay(payment)).resolves.toEqual({ providerId: 'provider-id', status: expectedStatus });
    expect(post).toHaveBeenCalledWith(
      'https://sandbox.example.test/v1/transactions',
      expect.objectContaining({ reference: payment.reference, amount_in_cents: 50000 }),
      { headers: { Authorization: 'Bearer synthetic-private' } },
    );
  });
});
