import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ArrowLeft, ShoppingBag } from 'lucide-react';
import axios from 'axios';
import './App.css';
import { checkoutActions } from './store';
import type { AppDispatch, CardData, CheckoutTransaction, Product, RootState } from './store';
import { cardCaretPosition, luhnValid, normalizedExpiry } from './checkout/formatters';
import type { CardErrorField } from './checkout/formatters';
import { cardFieldErrorMessage, cardTokenizationProblem, createCardToken } from './checkout/payment';
import type { ConsentSession } from './checkout/payment';
import { CatalogScreen, DetailsScreen, StatusScreen, SummaryScreen } from './checkout/CheckoutScreens';

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

function isDetailsValid(card: CardData, delivery: RootState['checkout']['delivery']) {
  const digits = card.number.replace(/\D/g, '');
  return digits.length >= 13 && digits.length <= 16 && luhnValid(card.number) &&
    /^\d{3,4}$/.test(card.cvc) && Boolean(normalizedExpiry(card.expMonth, card.expYear)) &&
    Boolean(card.cardHolder.trim()) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(delivery.email) &&
    [delivery.name, delivery.phone, delivery.document, delivery.address, delivery.city,
      delivery.region, delivery.postalCode].every((value) => Boolean(value.trim()));
}

export default function App() {
  const dispatch = useDispatch<AppDispatch>();
  const checkout = useSelector((state: RootState) => state.checkout);
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogError, setCatalogError] = useState('');
  const [error, setError] = useState('');
  const [cardFieldErrors, setCardFieldErrors] = useState<CardErrorField[]>([]);
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState<ConsentSession | null>(null);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPersonalData, setAcceptedPersonalData] = useState(false);
  const [consentAttempt, setConsentAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  const refreshVersion = useRef(0);
  const submitInFlight = useRef(false);
  const cardInputRef = useRef<HTMLInputElement>(null);
  const pendingCardCaret = useRef<number | null>(null);

  const transactionId = checkout.transaction?.id;
  const transactionStatus = checkout.transaction?.status;
  const unresolved = transactionStatus === 'PENDING' || transactionStatus === 'INDETERMINATE';
  const submittingPayment = transactionStatus === 'INDETERMINATE' && loading;
  const validDetails = isDetailsValid(checkout.card, checkout.delivery);
  const displayedError = [error, cardFieldErrors.length ? cardFieldErrorMessage(cardFieldErrors) : '']
    .filter(Boolean).join(' ');

  useLayoutEffect(() => {
    if (pendingCardCaret.current !== null && cardInputRef.current) {
      cardInputRef.current.setSelectionRange(pendingCardCaret.current, pendingCardCaret.current);
      pendingCardCaret.current = null;
    }
  });

  useEffect(() => {
    axios.get<Product[]>(`${apiUrl}/api/products`, { params: { platform: checkout.platform } })
      .then((response) => { setProducts(response.data); setCatalogError(''); })
      .catch(() => { setProducts([]); setCatalogError('No pudimos consultar el catálogo y su inventario.'); });
  }, [checkout.platform, checkout.step]);

  useEffect(() => {
    if (checkout.step !== 'summary') return;
    let active = true;
    axios.get<ConsentSession>(`${apiUrl}/api/checkout-consent`)
      .then((response) => { if (active) setConsent(response.data); })
      .catch(() => { if (active) setError('No pudimos obtener los documentos de aceptación.'); });
    return () => { active = false; };
  }, [checkout.step, consentAttempt]);

  const refreshTransaction = useCallback(async (manual = false) => {
    if (!transactionId || refreshInFlight.current) return;
    refreshInFlight.current = true;
    const version = refreshVersion.current;
    setRefreshing(true);
    try {
      const response = await axios.get<CheckoutTransaction>(`${apiUrl}/api/transactions/${transactionId}`, {
        params: { refresh: manual ? 'true' : 'false' },
      });
      if (version !== refreshVersion.current) return;
      dispatch(checkoutActions.setTransaction(response.data));
      setError(response.data.syncError ?? '');
    } catch {
      if (version === refreshVersion.current) {
        setError('No pudimos confirmar el estado. No intentes otro pago hasta verificar esta compra.');
      }
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }, [dispatch, transactionId]);

  useEffect(() => {
    if (checkout.step !== 'status' || !unresolved || loading) return;
    const initial = window.setTimeout(() => { void refreshTransaction(); }, 0);
    const timer = window.setInterval(() => { void refreshTransaction(); }, 5000);
    return () => {
      refreshVersion.current += 1;
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [checkout.step, unresolved, loading, refreshTransaction]);

  const visibleProducts = useMemo(
    () => products.filter((product) => product.platform === checkout.platform),
    [products, checkout.platform],
  );

  const updateCardField = (field: keyof CardData, value: string) => {
    dispatch(checkoutActions.setCard({ [field]: value }));
    setCardFieldErrors((previous) => previous.filter((invalidField) => invalidField !== field));
  };

  const updateCardNumber = (input: HTMLInputElement, value: string, digitsBeforeCaret: number) => {
    const normalized = value.replace(/\D/g, '').slice(0, 16);
    const position = cardCaretPosition(Math.min(digitsBeforeCaret, normalized.length));
    const previous = checkout.card.number.replace(/\D/g, '').slice(0, 16);
    if (normalized !== previous) {
      pendingCardCaret.current = position;
      updateCardField('number', normalized);
    } else {
      input.value = normalized.replace(/(\d{4})(?=\d)/g, '$1 ');
      input.setSelectionRange(position, position);
    }
  };

  const handleCardNumberChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const cursor = input.selectionStart ?? input.value.length;
    updateCardNumber(input, input.value, input.value.slice(0, cursor).replace(/\D/g, '').length);
  };

  const handleCardNumberKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const start = input.selectionStart;
    if (start === null || start !== input.selectionEnd) return;
    const digits = input.value.replace(/\D/g, '');
    const countBeforeCaret = input.value.slice(0, start).replace(/\D/g, '').length;
    if (event.key === 'Backspace' && input.value[start - 1] === ' ' && countBeforeCaret > 0) {
      event.preventDefault();
      const index = countBeforeCaret - 1;
      updateCardNumber(input, digits.slice(0, index) + digits.slice(index + 1), index);
    } else if (event.key === 'Delete' && input.value[start] === ' ' && countBeforeCaret < digits.length) {
      event.preventDefault();
      updateCardNumber(input, digits.slice(0, countBeforeCaret) + digits.slice(countBeforeCaret + 1), countBeforeCaret);
    }
  };

  const resetCheckout = () => {
    setError('');
    setCardFieldErrors([]);
    dispatch(checkoutActions.resetFlow());
  };

  const handleDetailsSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!validDetails) return;
    setConsent(null);
    setAcceptedTerms(false);
    setAcceptedPersonalData(false);
    setError('');
    dispatch(checkoutActions.setStep('summary'));
  };

  const submitPayment = async () => {
    const product = checkout.selectedProduct;
    if (!product || !consent || !acceptedTerms || !acceptedPersonalData || submitInFlight.current) return;
    submitInFlight.current = true;
    setLoading(true);
    setError('');
    setCardFieldErrors([]);
    let sent = false;
    try {
      const cardToken = await createCardToken(checkout.card, consent.mode);
      dispatch(checkoutActions.clearCard());
      const orderId = crypto.randomUUID();
      const totalInCents = (product.price * checkout.quantity + 2500 + 1500) * 100;
      dispatch(checkoutActions.setTransaction({ id: orderId, reference: null, status: 'INDETERMINATE', totalInCents, currency: 'COP' }));
      sent = true;
      const response = await axios.post<CheckoutTransaction>(`${apiUrl}/api/checkouts`, {
        orderId, productId: product.id, quantity: checkout.quantity, installments: checkout.installments,
        expectedTotalInCents: totalInCents, cardToken, consentSessionId: consent.id,
        acceptedTerms, acceptedPersonalData,
        customer: { name: checkout.delivery.name, email: checkout.delivery.email,
          phone: checkout.delivery.phone, document: checkout.delivery.document },
        delivery: { address: checkout.delivery.address, city: checkout.delivery.city,
          region: checkout.delivery.region, postalCode: checkout.delivery.postalCode },
      });
      refreshVersion.current += 1;
      setError(response.data.syncError ?? '');
      dispatch(checkoutActions.setTransaction(response.data));
    } catch (requestError) {
      if (sent && axios.isAxiosError(requestError) && requestError.response &&
          (requestError.response.status === 400 ||
           (requestError.response.status === 409 && requestError.response.data?.message === 'Inventario insuficiente'))) {
        dispatch(checkoutActions.clearTransaction());
        setError('No se creó la compra. Revisa los datos y vuelve a ingresar la tarjeta.');
      } else if (sent) {
        setError('No pudimos confirmar el resultado. No intentes otro pago hasta verificar esta compra.');
      } else {
        const problem = cardTokenizationProblem(requestError);
        if (problem.kind === 'fields') setCardFieldErrors(problem.fields);
        else setError(problem.message);
      }
    } finally {
      setLoading(false);
      submitInFlight.current = false;
    }
  };

  const product = checkout.selectedProduct;
  const subtotal = product ? product.price * checkout.quantity : 0;
  const baseFee = 2500;
  const deliveryFee = 1500;

  return <main className="app-shell">
    <header className="topbar">
      <button className="brand" onClick={resetCheckout} disabled={unresolved || loading} aria-label="Ir al catálogo">
        <span className="brand-mark"><ShoppingBag size={20} /></span><span>MEGA JUEGOS</span>
      </button>
      {checkout.step !== 'catalog' && !unresolved && !loading && <button className="icon-button" onClick={resetCheckout} aria-label="Volver"><ArrowLeft size={20} /></button>}
    </header>

    {checkout.step === 'catalog' && <CatalogScreen platform={checkout.platform} products={visibleProducts} error={catalogError}
      onPlatformChange={(platform) => dispatch(checkoutActions.setPlatform(platform))}
      onSelectProduct={(selected) => dispatch(checkoutActions.selectProduct(selected))} />}
    {checkout.step === 'details' && product && <DetailsScreen product={product} quantity={checkout.quantity}
      installments={checkout.installments} card={checkout.card} delivery={checkout.delivery} valid={validDetails}
      validationMessage={validDetails ? '' : 'Completa todos los datos y usa una tarjeta válida.'}
      error={displayedError} cardInputRef={cardInputRef}
      onQuantityChange={(quantity) => dispatch(checkoutActions.setQuantity(quantity))}
      onInstallmentsChange={(installments) => dispatch(checkoutActions.setInstallments(installments))}
      onCardChange={updateCardField}
      onDeliveryChange={(field, value) => dispatch(checkoutActions.setDelivery({ [field]: value }))}
      onCardNumberChange={handleCardNumberChange} onCardNumberKeyDown={handleCardNumberKeyDown}
      onSubmit={handleDetailsSubmit} />}
    {checkout.step === 'summary' && product && <SummaryScreen product={product} quantity={checkout.quantity}
      subtotal={subtotal} baseFee={baseFee} deliveryFee={deliveryFee} consent={consent}
      acceptedTerms={acceptedTerms} acceptedPersonalData={acceptedPersonalData} error={displayedError} loading={loading}
      onAcceptTerms={setAcceptedTerms} onAcceptPersonalData={setAcceptedPersonalData}
      onRetryConsent={() => { setError(''); setConsent(null); setAcceptedTerms(false); setAcceptedPersonalData(false); setConsentAttempt((attempt) => attempt + 1); }}
      onPay={() => { void submitPayment(); }} onEdit={() => dispatch(checkoutActions.setStep('details'))} />}
    {checkout.step === 'status' && <StatusScreen transaction={checkout.transaction} unresolved={unresolved}
      submitting={submittingPayment} refreshing={refreshing} error={displayedError}
      onRefresh={() => { void refreshTransaction(true); }} onReset={resetCheckout} />}
  </main>;
}
