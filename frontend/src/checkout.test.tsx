import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { normalizedExpiry } from './checkout/formatters';
import { checkoutActions, store } from './store';

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    isAxiosError: vi.fn(() => false),
  },
}));

const orderId = '00000000-0000-4000-8000-000000000001';
const product = {
  id: 'game', name: 'Juego de prueba', platform: 'PS5',
  description: 'Prueba', price: 100, stock: 2, imageUrl: '',
};
const pending = {
  id: orderId,
  reference: orderId,
  status: 'PENDING' as const, totalInCents: 410000, currency: 'COP',
};

async function openPaymentSummary() {
  store.dispatch(checkoutActions.selectProduct({ ...product, platform: 'PS5' }));
  store.dispatch(checkoutActions.setCard({
    number: '4242424242424242', cvc: '123', expMonth: '08', expYear: '2099', cardHolder: 'Test',
  }));
  store.dispatch(checkoutActions.setDelivery({
    name: 'Test', email: 'test@example.test', phone: '123', document: '123',
    address: 'Test', city: 'Test', region: 'Test', postalCode: '123',
  }));
  store.dispatch(checkoutActions.setStep('summary'));
  const view = render(<Provider store={store}><App /></Provider>);
  const checks = await screen.findAllByRole('checkbox');
  fireEvent.click(checks[0]);
  fireEvent.click(checks[1]);
  return view;
}

describe('checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.dispatch(checkoutActions.resetFlow());
    vi.stubEnv('VITE_WOMPI_PUBLIC_KEY', 'public-test');
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(orderId);
    vi.mocked(axios.isAxiosError).mockReturnValue(false);
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/api/products')) return { data: [product] };
      if (url.endsWith('/api/checkout-consent')) return { data: {
        id: '00000000-0000-4000-8000-000000000003', mode: 'wompi',
        termsUrl: 'https://example.test/terms', personalDataUrl: 'https://example.test/data',
      } };
      return { data: pending };
    });
    vi.mocked(axios.post).mockImplementation(async (url) => (
      url.includes('/tokens/cards') ? { data: { data: { id: 'token-test' } } } : { data: pending }
    ));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('normalizes two- and four-digit years and rejects expired or invalid dates', () => {
    const now = new Date(2026, 11, 1);
    expect(normalizedExpiry('08', '2028', now)).toEqual({ month: '08', year: '28' });
    expect(normalizedExpiry('08', '28', now)).toEqual({ month: '08', year: '28' });
    expect(normalizedExpiry('11', '26', now)).toBeNull();
    expect(normalizedExpiry('13', '28', now)).toBeNull();
  });

  it('formats typed and pasted card numbers and limits them to 16 digits', () => {
    store.dispatch(checkoutActions.selectProduct({ ...product, platform: 'PS5' }));
    const { unmount } = render(<Provider store={store}><App /></Provider>);
    const input = screen.getByLabelText(/Número de tarjeta/) as HTMLInputElement;
    for (const digit of '42424242424242429') {
      fireEvent.change(input, { target: { value: input.value + digit } });
    }
    expect(input.value).toBe('4242 4242 4242 4242');
    expect(store.getState().checkout.card.number).toBe('4242424242424242');
    fireEvent.change(input, { target: { value: '4111--1111 1111-1111 9999' } });
    expect(input.value).toBe('4111 1111 1111 1111');
    expect(store.getState().checkout.card.number).toBe('4111111111111111');
    unmount();
  });

  it('keeps the cursor usable when deleting around a formatting space', () => {
    store.dispatch(checkoutActions.selectProduct({ ...product, platform: 'PS5' }));
    const { unmount } = render(<Provider store={store}><App /></Provider>);
    const input = screen.getByLabelText(/Número de tarjeta/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '42424242' } });
    input.focus();
    input.setSelectionRange(2, 2);
    fireEvent.change(input, { target: { value: '42942 4242', selectionStart: 3, selectionEnd: 3 } });
    expect(input.value).toBe('4294 2424 2');
    expect(input.selectionStart).toBe(3);

    fireEvent.change(input, { target: { value: '42424242' } });
    input.setSelectionRange(5, 5);
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(input.value).toBe('4244 242');
    expect(input.selectionStart).toBe(3);

    fireEvent.change(input, { target: { value: '42424242' } });
    input.setSelectionRange(4, 4);
    fireEvent.keyDown(input, { key: 'Delete' });
    expect(input.value).toBe('4242 242');
    expect(input.selectionStart).toBe(4);
    unmount();
  });

  it('shows accessible brand icons only for recognized Visa and Mastercard prefixes', () => {
    store.dispatch(checkoutActions.selectProduct({ ...product, platform: 'PS5' }));
    const { unmount } = render(<Provider store={store}><App /></Provider>);
    const input = screen.getByLabelText(/Número de tarjeta/);
    expect(screen.getByRole('img', { name: 'Marca de tarjeta no identificada' }).querySelector('svg')).toBeTruthy();
    fireEvent.change(input, { target: { value: '4' } });
    expect(screen.getByRole('img', { name: 'Marca de tarjeta: VISA' }).querySelector('svg')).toBeTruthy();
    for (const prefix of ['51', '55', '2221', '2720']) {
      fireEvent.change(input, { target: { value: prefix } });
      expect(screen.getByRole('img', { name: 'Marca de tarjeta: MASTERCARD' }).querySelector('svg')).toBeTruthy();
    }
    for (const prefix of ['2220', '2721']) {
      fireEvent.change(input, { target: { value: prefix } });
      expect(screen.getByRole('img', { name: 'Marca de tarjeta no identificada' }).querySelector('svg')).toBeTruthy();
    }
    unmount();
  });

  it('requires both consents and sends the selected installments without card data to the backend', async () => {
    const interval = vi.spyOn(window, 'setInterval');
    const { unmount } = render(<Provider store={store}><App /></Provider>);
    await screen.findByRole('heading', { name: 'Juego de prueba' });
    fireEvent.click(screen.getByRole('button', { name: /pagar/i }));
    fireEvent.change(screen.getByLabelText(/Número de tarjeta/), { target: { value: '4242 4242 4242 4242' } });
    fireEvent.change(screen.getByLabelText('Nombre en la tarjeta'), { target: { value: 'Cliente de prueba' } });
    fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '08' } });
    fireEvent.change(screen.getByLabelText('Año'), { target: { value: '2099' } });
    fireEvent.change(screen.getByLabelText('CVC'), { target: { value: '123' } });
    fireEvent.change(screen.getByLabelText('Número de cuotas'), { target: { value: '36' } });
    fireEvent.change(screen.getByLabelText('Nombre completo'), { target: { value: 'Cliente' } });
    fireEvent.change(screen.getByLabelText('Documento'), { target: { value: '123' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'test@example.test' } });
    fireEvent.change(screen.getByLabelText('Teléfono'), { target: { value: '3001234567' } });
    fireEvent.change(screen.getByLabelText('Dirección'), { target: { value: 'Calle 1' } });
    fireEvent.change(screen.getByLabelText('Ciudad'), { target: { value: 'Bogotá' } });
    fireEvent.change(screen.getByLabelText('Departamento'), { target: { value: 'Cundinamarca' } });
    fireEvent.change(screen.getByLabelText('Código postal'), { target: { value: '110111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ver resumen' }));

    const checks = await screen.findAllByRole('checkbox');
    const pay = screen.getByRole('button', { name: /Pagar/ }) as HTMLButtonElement;
    expect(pay.disabled).toBe(true);
    fireEvent.click(checks[0]);
    expect(pay.disabled).toBe(true);
    fireEvent.click(checks[1]);
    expect(pay.disabled).toBe(false);
    fireEvent.click(pay);

    await screen.findByText('Estamos verificando tu pago');
    await waitFor(() => expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(2));
    expect(vi.mocked(axios.post).mock.calls[0][1]).toMatchObject({
      number: '4242424242424242', exp_month: '08', exp_year: '99',
    });
    const body = vi.mocked(axios.post).mock.calls[1][1];
    expect(body).toMatchObject({ orderId, installments: 36, cardToken: 'token-test', expectedTotalInCents: 410000 });
    expect(JSON.stringify(body)).not.toContain('4242');
    expect(JSON.stringify(body)).not.toContain('"cvc"');
    expect(localStorage.getItem('mega-juegos-checkout')).not.toContain('4242');
    expect(localStorage.getItem('mega-juegos-checkout')).not.toContain('token-test');
    expect(store.getState().checkout.card.cvc).toBe('');
    await waitFor(() => expect(interval).toHaveBeenCalledWith(expect.any(Function), 5000));
    unmount();
  });

  it('updates a pending payment manually and stops the polling interval on approval', async () => {
    store.dispatch(checkoutActions.setTransaction(pending));
    const clear = vi.spyOn(window, 'clearInterval');
    const { unmount } = render(<Provider store={store}><App /></Provider>);
    await screen.findByText('Estamos verificando tu pago');
    await waitFor(() => expect(vi.mocked(axios.get)).toHaveBeenCalledWith(
      expect.stringContaining('/api/transactions/'),
      { params: { refresh: 'false' } },
    ));
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/api/products')) return { data: [product] };
      return { data: { ...pending, status: 'APPROVED' } };
    });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Consultar estado' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Consultar estado' }));
    await screen.findByText('¡Pago aprobado!');
    expect(vi.mocked(axios.get)).toHaveBeenCalledWith(
      expect.stringContaining('/api/transactions/'),
      { params: { refresh: 'true' } },
    );
    expect(clear).toHaveBeenCalled();
    unmount();
  });

  it('does not query the status before checkout creation finishes', async () => {
    let resolveCheckout!: (value: { data: unknown }) => void;
    const checkoutResponse = new Promise<{ data: unknown }>((resolve) => { resolveCheckout = resolve; });
    vi.mocked(axios.post).mockImplementation(async (url) => (
      url.includes('/tokens/cards') ? { data: { data: { id: 'token-test' } } } : checkoutResponse
    ));
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/api/products')) return { data: [product] };
      if (url.endsWith('/api/checkout-consent')) return { data: {
        id: '00000000-0000-4000-8000-000000000003', mode: 'wompi',
        termsUrl: 'https://example.test/terms', personalDataUrl: 'https://example.test/data',
      } };
      throw new Error('Checkout is not yet available');
    });
    store.dispatch(checkoutActions.selectProduct({ ...product, platform: 'PS5' }));
    store.dispatch(checkoutActions.setCard({
      number: '4242424242424242', cvc: '123', expMonth: '08', expYear: '2099', cardHolder: 'Test',
    }));
    store.dispatch(checkoutActions.setDelivery({
      name: 'Test', email: 'test@example.test', phone: '123', document: '123',
      address: 'Test', city: 'Test', region: 'Test', postalCode: '123',
    }));
    store.dispatch(checkoutActions.setStep('summary'));
    const { unmount } = render(<Provider store={store}><App /></Provider>);
    const checks = await screen.findAllByRole('checkbox');
    fireEvent.click(checks[0]);
    fireEvent.click(checks[1]);
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    await screen.findByRole('heading', { name: 'Enviando pago...' });
    expect(screen.queryByText('TRANSACCIÓN INDETERMINATE')).toBeNull();
    expect((screen.getByRole('button', { name: 'Consultar estado' }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(vi.mocked(axios.get).mock.calls.some(([url]) => url.includes('/api/transactions/'))).toBe(false);
    expect(store.getState().checkout.transaction?.id).toBe(orderId);
    expect(localStorage.getItem('mega-juegos-checkout')).toContain(orderId);
    await act(async () => {
      resolveCheckout({ data: { ...pending, status: 'APPROVED' } });
      await checkoutResponse;
    });
    await screen.findByText('¡Pago aprobado!');
    expect(screen.queryByText(/No pudimos confirmar el estado/)).toBeNull();
    unmount();
  });

  it.each(['error', 'pending'] as const)('ignores a stale %s status response after approval', async (outcome) => {
    let resolveStatus!: (value: { data: unknown }) => void;
    let rejectStatus!: (reason: Error) => void;
    const statusResponse = new Promise<{ data: unknown }>((resolve, reject) => {
      resolveStatus = resolve;
      rejectStatus = reject;
    });
    vi.mocked(axios.get).mockImplementation(async (url) => (
      url.endsWith('/api/products') ? { data: [product] } : statusResponse
    ));
    store.dispatch(checkoutActions.setTransaction(pending));
    const { unmount } = render(<Provider store={store}><App /></Provider>);
    await waitFor(() => expect(vi.mocked(axios.get)).toHaveBeenCalledWith(
      expect.stringContaining('/api/transactions/'),
      { params: { refresh: 'false' } },
    ));
    await act(async () => {
      store.dispatch(checkoutActions.setTransaction({ ...pending, status: 'APPROVED' }));
    });
    await screen.findByText('¡Pago aprobado!');
    await act(async () => {
      if (outcome === 'error') rejectStatus(new Error('Delayed failure'));
      else resolveStatus({ data: pending });
      await statusResponse.catch(() => undefined);
    });
    expect(screen.getByText('¡Pago aprobado!')).toBeTruthy();
    expect(screen.queryByText(/No pudimos confirmar el estado/)).toBeNull();
    unmount();
  });

  it('shows a friendly card number message for Wompi validation errors', async () => {
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    vi.mocked(axios.post).mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 422'), {
      response: { status: 422, data: { error: {
        type: 'INPUT_VALIDATION_ERROR',
        messages: { number: ['El número de tarjeta usado no es aceptado en el ambiente de pruebas.'] },
      } } },
    }));
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Hay un problema con el campo Número de tarjeta. Edita los datos e inténtalo nuevamente.');
    expect(alert.textContent).not.toContain('422');
    expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(1);
    expect(store.getState().checkout.transaction).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Editar datos' }));
    expect(screen.getByRole('alert').textContent).toContain('Número de tarjeta');
    expect(store.getState().checkout.card.number).toBe('4242424242424242');
    fireEvent.change(screen.getByLabelText(/Número de tarjeta/), { target: { value: '4242 4242 4242 4242x' } });
    expect(screen.getByRole('alert').textContent).toContain('Número de tarjeta');
    fireEvent.change(screen.getByLabelText('Nombre en la tarjeta'), { target: { value: 'Another Test' } });
    expect(screen.getByRole('alert').textContent).toContain('Número de tarjeta');
    fireEvent.change(screen.getByLabelText(/Número de tarjeta/), { target: { value: '123' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: 'Ver resumen' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Número de tarjeta/), { target: { value: '4111111111111111' } });
    expect((screen.getByRole('button', { name: 'Ver resumen' }) as HTMLButtonElement).disabled).toBe(false);
    unmount();
  });

  it('clears only the validation errors for card fields that are edited', async () => {
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    vi.mocked(axios.post).mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 422'), {
      response: { status: 422, data: { error: { type: 'INPUT_VALIDATION_ERROR', messages: {
        number: ['invalid'], cvc: ['invalid'], exp_month: ['invalid'],
        exp_year: ['invalid'], card_holder: ['invalid'], unknown_field: ['invalid'],
      } } } },
    }));
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Editar datos' }));

    fireEvent.change(screen.getByLabelText('CVC'), { target: { value: '321' } });
    expect(screen.getByRole('alert').textContent).not.toContain('Código de seguridad');
    expect(screen.getByRole('alert').textContent).toContain('Número de tarjeta');
    fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '09' } });
    expect(screen.getByRole('alert').textContent).not.toContain('Mes de vencimiento');
    fireEvent.change(screen.getByLabelText('Año'), { target: { value: '2098' } });
    expect(screen.getByRole('alert').textContent).not.toContain('Año de vencimiento');
    fireEvent.change(screen.getByLabelText('Nombre en la tarjeta'), { target: { value: 'Another Test' } });
    expect(screen.getByRole('alert').textContent).not.toContain('Nombre en la tarjeta');
    fireEvent.change(screen.getByLabelText(/Número de tarjeta/), { target: { value: '4111111111111111' } });
    expect(screen.getByRole('alert').textContent)
      .toBe('Hay un problema con el campo otros datos de la tarjeta. Edita los datos e inténtalo nuevamente.');
    fireEvent.click(screen.getByRole('button', { name: 'Ir al catálogo' }));
    await screen.findByRole('heading', { name: 'Juego de prueba' });
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect(screen.queryByRole('alert')).toBeNull();
    unmount();
  });

  it.each([
    {
      messages: { cvc: ['invalid'], exp_year: ['invalid'], unknown_field: ['provider details'] },
      expected: 'Hay un problema con los campos Código de seguridad (CVC), Año de vencimiento, otros datos de la tarjeta. Edita los datos e inténtalo nuevamente.',
    },
    {
      messages: null,
      expected: 'No pudimos validar los datos de la tarjeta. Revisa la información e inténtalo nuevamente.',
    },
  ])('handles multiple or malformed validation fields without exposing provider details', async ({ messages, expected }) => {
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    vi.mocked(axios.post).mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 422'), {
      response: { status: 422, data: { error: { type: 'INPUT_VALIDATION_ERROR', messages } } },
    }));
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect((await screen.findByRole('alert')).textContent).toBe(expected);
    expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('shows a friendly connection message when card tokenization cannot reach Wompi', async () => {
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    vi.mocked(axios.post).mockRejectedValueOnce(new Error('Network Error'));
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect((await screen.findByRole('alert')).textContent)
      .toBe('No pudimos comunicarnos con el proveedor de pagos. Revisa tu conexión e inténtalo nuevamente.');
    expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('does not expose HTTP codes or provider details for other tokenization errors', async () => {
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    vi.mocked(axios.post).mockRejectedValueOnce(Object.assign(new Error('Request failed with status code 503'), {
      response: { status: 503, data: { error: 'provider details' } },
    }));
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect((await screen.findByRole('alert')).textContent)
      .toBe('No pudimos procesar la tarjeta en este momento. Inténtalo más tarde.');
    expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Editar datos' }));
    fireEvent.change(screen.getByLabelText(/Número de tarjeta/), { target: { value: '4111111111111111' } });
    expect(screen.getByRole('alert').textContent)
      .toBe('No pudimos procesar la tarjeta en este momento. Inténtalo más tarde.');
    unmount();
  });

  it('keeps a failed checkout submission uncertain rather than treating it as a card error', async () => {
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    vi.mocked(axios.post).mockImplementation(async (url) => {
      if (url.includes('/tokens/cards')) return { data: { data: { id: 'token-test' } } };
      throw Object.assign(new Error('Request failed with status code 422'), {
        response: { status: 422, data: { error: { type: 'INPUT_VALIDATION_ERROR', messages: { number: ['invalid'] } } } },
      });
    });
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/api/products')) return { data: [product] };
      if (url.endsWith('/api/checkout-consent')) return { data: {
        id: '00000000-0000-4000-8000-000000000003', mode: 'wompi',
        termsUrl: 'https://example.test/terms', personalDataUrl: 'https://example.test/data',
      } };
      return new Promise(() => {});
    });
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect((await screen.findByRole('alert')).textContent)
      .toBe('No pudimos confirmar el resultado. No intentes otro pago hasta verificar esta compra.');
    expect(screen.getByRole('heading', { name: 'Resultado por confirmar' })).toBeTruthy();
    expect(screen.queryByText('TRANSACCIÓN INDETERMINATE')).toBeNull();
    expect(store.getState().checkout.transaction?.status).toBe('INDETERMINATE');
    expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('recovers a lost checkout response using the client-generated order ID', async () => {
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    vi.mocked(axios.post).mockImplementation(async (url) => {
      if (url.includes('/tokens/cards')) return { data: { data: { id: 'token-test' } } };
      throw new Error('Checkout response was lost');
    });
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    await waitFor(() => expect(vi.mocked(axios.get)).toHaveBeenCalledWith(
      expect.stringContaining(`/api/transactions/${orderId}`),
      { params: { refresh: 'false' } },
    ));
    await waitFor(() => expect(store.getState().checkout.transaction?.status).toBe('PENDING'));
    expect(store.getState().checkout.transaction?.id).toBe(orderId);
    expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('shows an uncertain result when the backend returns an indeterminate transaction', async () => {
    vi.mocked(axios.post).mockImplementation(async (url) => (
      url.includes('/tokens/cards')
        ? { data: { data: { id: 'token-test' } } }
        : { data: { ...pending, status: 'INDETERMINATE' } }
    ));
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/api/products')) return { data: [product] };
      if (url.endsWith('/api/checkout-consent')) return { data: {
        id: '00000000-0000-4000-8000-000000000003', mode: 'wompi',
        termsUrl: 'https://example.test/terms', personalDataUrl: 'https://example.test/data',
      } };
      return new Promise(() => {});
    });
    const { unmount } = await openPaymentSummary();
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    await screen.findByRole('heading', { name: 'Resultado por confirmar' });
    expect(store.getState().checkout.transaction?.status).toBe('INDETERMINATE');
    expect(screen.queryByText('TRANSACCIÓN INDETERMINATE')).toBeNull();
    unmount();
  });
});
