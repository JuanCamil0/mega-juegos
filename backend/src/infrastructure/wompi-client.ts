import { createHash } from 'node:crypto';
import axios, { type AxiosInstance } from 'axios';

export type WompiStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'ERROR' | 'VOIDED';

export interface AcceptanceDocument {
  token: string;
  permalink: string;
}

export interface AcceptanceDocuments {
  terms: AcceptanceDocument;
  personalData: AcceptanceDocument;
}

export interface WompiTransaction {
  id: string;
  reference: string;
  amountInCents: number;
  currency: string;
  status: WompiStatus;
}

interface WompiClientConfig {
  publicKey: string;
  privateKey: string;
  integritySecret: string;
  baseUrl: string;
}

export interface WompiPaymentRequest {
  reference: string;
  amountInCents: number;
  customerEmail: string;
  cardToken: string;
  installments: number;
  acceptance: AcceptanceDocuments;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readDocument(value: unknown): AcceptanceDocument {
  if (!isRecord(value) || typeof value.acceptance_token !== 'string' ||
      !value.acceptance_token || typeof value.permalink !== 'string') {
    throw new Error('Invalid acceptance document response from Wompi');
  }
  const url = new URL(value.permalink);
  if (url.protocol !== 'https:') throw new Error('Invalid acceptance document URL');
  return { token: value.acceptance_token, permalink: url.toString() };
}

function readTransaction(value: unknown): WompiTransaction {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id ||
      typeof value.reference !== 'string' || !value.reference ||
      !Number.isSafeInteger(value.amount_in_cents) ||
      typeof value.currency !== 'string' ||
      !['PENDING', 'APPROVED', 'DECLINED', 'ERROR', 'VOIDED'].includes(String(value.status))) {
    throw new Error('Invalid transaction response from Wompi');
  }
  return {
    id: value.id,
    reference: value.reference,
    amountInCents: Number(value.amount_in_cents),
    currency: value.currency,
    status: value.status as WompiStatus,
  };
}

export function wompiSignature(
  reference: string,
  amountInCents: number,
  integritySecret: string,
): string {
  return createHash('sha256')
    .update(`${reference}${amountInCents}COP${integritySecret}`, 'utf8')
    .digest('hex');
}

export class WompiClient {
  private readonly http: AxiosInstance;

  constructor(private readonly config: WompiClientConfig, http?: AxiosInstance) {
    this.http = http ?? axios.create({ baseURL: config.baseUrl, timeout: 15000 });
  }

  async getAcceptanceDocuments(): Promise<AcceptanceDocuments> {
    const response = await this.http.get<unknown>('/merchants/info', {
      headers: { 'x-merchant-public-key': this.config.publicKey },
    });
    if (!isRecord(response.data) || !isRecord(response.data.data)) {
      throw new Error('Invalid merchant response from Wompi');
    }
    return {
      terms: readDocument(response.data.data.presigned_acceptance),
      personalData: readDocument(response.data.data.presigned_personal_data_auth),
    };
  }

  async createTransaction(input: WompiPaymentRequest): Promise<WompiTransaction> {
    const response = await this.http.post<unknown>('/transactions', {
      acceptance_token: input.acceptance.terms.token,
      accept_personal_auth: input.acceptance.personalData.token,
      amount_in_cents: input.amountInCents,
      currency: 'COP',
      customer_email: input.customerEmail,
      payment_method: { type: 'CARD', token: input.cardToken, installments: input.installments },
      reference: input.reference,
      signature: wompiSignature(input.reference, input.amountInCents, this.config.integritySecret),
    }, { headers: { Authorization: `Bearer ${this.config.privateKey}` } });
    if (!isRecord(response.data)) throw new Error('Invalid transaction response from Wompi');
    return readTransaction(response.data.data);
  }

  async getTransaction(id: string): Promise<WompiTransaction> {
    const response = await this.http.get<unknown>(`/transactions/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${this.config.privateKey}` },
    });
    if (!isRecord(response.data)) throw new Error('Invalid transaction response from Wompi');
    return readTransaction(response.data.data);
  }
}
