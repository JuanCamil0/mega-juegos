import type { CardData, CheckoutTransaction } from '../store';

export type CardErrorField = keyof CardData | 'other';
export type CardTokenizationProblem =
  | { kind: 'fields'; fields: CardErrorField[] }
  | { kind: 'message'; message: string };

export function luhnValid(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 13) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export function normalizedExpiry(month: string, year: string, now = new Date()) {
  if (!/^\d{2}$/.test(month) || !/^(\d{2}|\d{4})$/.test(year)) return null;
  const numericMonth = Number(month);
  const numericYear = year.length === 2 ? 2000 + Number(year) : Number(year);
  if (numericMonth < 1 || numericMonth > 12 || numericYear < 2000 || numericYear > 2099 ||
      numericYear < now.getFullYear() ||
      (numericYear === now.getFullYear() && numericMonth < now.getMonth() + 1)) return null;
  return { month, year: String(numericYear).slice(-2) };
}

export function cardBrand(number: string) {
  const digits = number.replace(/\D/g, '');
  if (/^4/.test(digits)) return 'VISA';
  const firstFour = Number(digits.slice(0, 4));
  if (/^5[1-5]/.test(digits) || (digits.length >= 4 && firstFour >= 2221 && firstFour <= 2720)) return 'MASTERCARD';
  return 'CARD';
}

export function formatCardNumber(value: string) {
  return value.replace(/\D/g, '').slice(0, 16).replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function cardCaretPosition(digitCount: number) {
  return digitCount === 0 ? 0 : digitCount + Math.floor((digitCount - 1) / 4);
}

export function getSpanishStatus(status?: CheckoutTransaction['status'] | null): string {
  switch (status) {
    case 'PENDING': return 'PENDIENTE';
    case 'APPROVED': return 'APROBADA';
    case 'DECLINED': return 'RECHAZADA';
    case 'VOIDED': return 'ANULADA';
    default: return 'ERROR';
  }
}

export const money = (value: number) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(value);
