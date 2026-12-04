import axios from 'axios';
import { TransactionStatus } from '../domain/checkout.js';

export class WompiPaymentAdapter {
  async pay(input: {
    amountInCents: number;
    reference: string;
    cardToken: string;
    customerEmail: string;
  }): Promise<{ providerId: string; status: TransactionStatus }> {
    const privateKey = process.env.WOMPI_PRIVATE_KEY;
    const baseUrl = process.env.WOMPI_API_URL ?? 'https://api-sandbox.co.uat.wompi.dev/v1';
    const acceptanceToken = process.env.WOMPI_ACCEPTANCE_TOKEN;

    if (!privateKey || !acceptanceToken) {
      const approved = input.cardToken && !input.cardToken.endsWith('-declined');
      return {
        providerId: `sandbox-${Date.now()}`,
        status: approved ? 'APPROVED' : 'DECLINED',
      };
    }

    const response = await axios.post(
      `${baseUrl}/transactions`,
      {
        amount_in_cents: input.amountInCents,
        currency: 'COP',
        customer_email: input.customerEmail,
        payment_method: {
          type: 'CARD',
          installments: 1,
          token: input.cardToken,
        },
        reference: input.reference,
      },
      { headers: { Authorization: `Bearer ${privateKey}` } },
    );

    const data = response.data?.data;
    const providerStatus = data?.status;
    const status: TransactionStatus =
      providerStatus === 'APPROVED'
        ? 'APPROVED'
        : providerStatus === 'DECLINED'
          ? 'DECLINED'
          : 'PENDING';

    return { providerId: String(data?.id ?? ''), status };
  }
}
