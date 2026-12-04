import axios, { type AxiosRequestConfig, type AxiosResponse } from 'axios';
import { describe, expect, it } from 'vitest';
import { WompiClient, wompiSignature } from './wompi-client.js';

const config = {
  publicKey: 'public-test',
  privateKey: 'private-test',
  integritySecret: 'synthetic-secret',
  baseUrl: 'https://sandbox.example.test/v1',
};

function mockClient(respond: (request: AxiosRequestConfig) => unknown) {
  return new WompiClient(config, axios.create({
    adapter: async (request) => ({
      config: request,
      data: respond(request),
      status: 200,
      statusText: 'OK',
      headers: {},
    } satisfies AxiosResponse),
  }));
}

describe('WompiClient', () => {
  it('creates the SHA-256 integrity signature from the exact required fields', () => {
    expect(wompiSignature('order-1', 50000, 'synthetic-secret'))
      .toBe('3d5478adb06dce6ac9cfa100faed7eba63ff6c02e118d02b310633ccae5420e6');
  });

  it('fetches both acceptance documents with the public key', async () => {
    const client = mockClient((request) => {
      expect(request.url).toBe('/merchants/info');
      expect(request.headers?.['x-merchant-public-key']).toBe(config.publicKey);
      return { data: {
        presigned_acceptance: { acceptance_token: 'terms', permalink: 'https://example.test/terms' },
        presigned_personal_data_auth: { acceptance_token: 'data', permalink: 'https://example.test/data' },
      } };
    });

    await expect(client.getAcceptanceDocuments()).resolves.toEqual({
      terms: { token: 'terms', permalink: 'https://example.test/terms' },
      personalData: { token: 'data', permalink: 'https://example.test/data' },
    });
  });

  it('sends the signed transaction with both tokens and the requested installments', async () => {
    const client = mockClient((request) => {
      expect(request.headers?.Authorization).toBe('Bearer private-test');
      expect(JSON.parse(String(request.data))).toEqual({
        acceptance_token: 'terms',
        accept_personal_auth: 'data',
        amount_in_cents: 50000,
        currency: 'COP',
        customer_email: 'test@example.test',
        payment_method: { type: 'CARD', token: 'card-token', installments: 36 },
        reference: 'order-1',
        signature: wompiSignature('order-1', 50000, config.integritySecret),
      });
      return { data: { id: 'provider-1', reference: 'order-1', amount_in_cents: 50000, currency: 'COP', status: 'PENDING' } };
    });

    const result = await client.createTransaction({
      reference: 'order-1',
      amountInCents: 50000,
      customerEmail: 'test@example.test',
      cardToken: 'card-token',
      installments: 36,
      acceptance: {
        terms: { token: 'terms', permalink: 'https://example.test/terms' },
        personalData: { token: 'data', permalink: 'https://example.test/data' },
      },
    });
    expect(result.id).toBe('provider-1');
    expect(result.status).toBe('PENDING');
  });

  it('rejects unknown provider states instead of interpreting them as pending', async () => {
    const client = mockClient(() => ({ data: {
      id: 'provider-1', reference: 'order-1', amount_in_cents: 50000, currency: 'COP', status: 'UNKNOWN',
    } }));
    await expect(client.getTransaction('provider-1')).rejects.toThrow('Invalid transaction response');
  });
});
