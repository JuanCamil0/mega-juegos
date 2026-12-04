import { describe, expect, it } from 'vitest';
import { luhnValid } from './checkout/formatters';

describe('luhnValid', () => {
  it('accepts a valid Visa test number', () => {
    expect(luhnValid('4242 4242 4242 4242')).toBe(true);
  });

  it('rejects an invalid card number', () => {
    expect(luhnValid('4242 4242 4242 4241')).toBe(false);
  });
});
