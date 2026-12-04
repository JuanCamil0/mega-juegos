import axios from 'axios';
import type { CardData } from '../store';
import { normalizedExpiry } from './formatters';
import type { CardErrorField, CardTokenizationProblem } from './formatters';

export interface ConsentSession {
  id: string;
  mode: 'wompi' | 'simulation';
  termsUrl: string;
  personalDataUrl: string;
}

export class CardTokenizationError extends Error {}

const cardFieldNames = new Map<string, CardErrorField>([
  ['number', 'number'], ['cvc', 'cvc'], ['exp_month', 'expMonth'],
  ['exp_year', 'expYear'], ['card_holder', 'cardHolder'],
]);

const cardFieldLabels: Record<CardErrorField, string> = {
  number: 'Número de tarjeta', cvc: 'Código de seguridad (CVC)',
  expMonth: 'Mes de vencimiento', expYear: 'Año de vencimiento',
  cardHolder: 'Nombre en la tarjeta', other: 'otros datos de la tarjeta',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function cardTokenizationProblem(error: unknown): CardTokenizationProblem {
  if (axios.isAxiosError(error)) {
    const data: unknown = error.response?.data;
    if (error.response?.status === 422 && isRecord(data) && isRecord(data.error) &&
        data.error.type === 'INPUT_VALIDATION_ERROR' && isRecord(data.error.messages)) {
      const fields = new Set(
        Object.entries(data.error.messages)
          .filter(([, messages]) => Array.isArray(messages) && messages.some((message) => typeof message === 'string' && message.trim()))
          .map(([field]) => cardFieldNames.get(field) ?? 'other'),
      );
      if (fields.size > 0) return { kind: 'fields', fields: Array.from(fields) };
    }
    if (error.response?.status === 422) {
      return { kind: 'message', message: 'No pudimos validar los datos de la tarjeta. Revisa la información e inténtalo nuevamente.' };
    }
    if (!error.response) {
      return { kind: 'message', message: 'No pudimos comunicarnos con el proveedor de pagos. Revisa tu conexión e inténtalo nuevamente.' };
    }
    return { kind: 'message', message: 'No pudimos procesar la tarjeta en este momento. Inténtalo más tarde.' };
  }
  if (error instanceof CardTokenizationError) return { kind: 'message', message: error.message };
  return { kind: 'message', message: 'No pudimos procesar los datos de la tarjeta. Inténtalo más tarde.' };
}

export function cardFieldErrorMessage(fields: CardErrorField[]): string {
  const label = fields.length === 1 ? 'el campo' : 'los campos';
  return `Hay un problema con ${label} ${fields.map((field) => cardFieldLabels[field]).join(', ')}. Edita los datos e inténtalo nuevamente.`;
}

export async function createCardToken(card: CardData, mode: ConsentSession['mode']): Promise<string> {
  if (mode === 'simulation') {
    return card.number.replace(/\D/g, '').startsWith('400000')
      ? 'simulation-declined'
      : 'simulation-approved';
  }

  const publicKey = import.meta.env.VITE_WOMPI_PUBLIC_KEY;
  if (!publicKey) throw new CardTokenizationError('Falta la llave pública de Wompi en el frontend.');
  const expiry = normalizedExpiry(card.expMonth, card.expYear);
  if (!expiry) throw new CardTokenizationError('La fecha de vencimiento no es válida.');
  const response = await axios.post(
    'https://api-sandbox.co.uat.wompi.dev/v1/tokens/cards',
    {
      number: card.number.replace(/\D/g, ''), cvc: card.cvc,
      exp_month: expiry.month, exp_year: expiry.year, card_holder: card.cardHolder,
    },
    { headers: { Authorization: `Bearer ${publicKey}` } },
  );
  const token: unknown = response.data?.data?.id;
  if (typeof token !== 'string' || !token) throw new CardTokenizationError('Wompi no devolvió un token de tarjeta válido.');
  return token;
}
