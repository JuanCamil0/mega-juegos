import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react';
import { PaymentMastercard, PaymentVisa } from '@tabler/payments-react';
import { CheckCircle2, Clock3, CreditCard, Minus, Plus, ShieldCheck, XCircle } from 'lucide-react';
import type { CardData, CheckoutTransaction, DeliveryData, Platform, Product } from '../store';
import type { ConsentSession } from './payment';
import { cardBrand, formatCardNumber, getSpanishStatus, money } from './formatters';

export function CatalogScreen({ platform, products, error, onPlatformChange, onSelectProduct }: {
  platform: Platform; products: Product[]; error: string;
  onPlatformChange: (platform: Platform) => void; onSelectProduct: (product: Product) => void;
}) {
  return <section className="catalog">
    <div className="catalog-heading"><div><span className="eyebrow">CATÁLOGO 2026</span><h1>Encuentra tu próxima aventura</h1></div></div>
    <nav className="platform-tabs" aria-label="Plataformas">
      {(['PS5', 'XBOX', 'SWITCH'] as const).map((item) => <button key={item} className={platform === item ? 'active' : ''} onClick={() => onPlatformChange(item)}>
        {item === 'SWITCH' ? 'Nintendo Switch' : item === 'PS5' ? 'PlayStation 5' : 'Xbox Series'}
      </button>)}
    </nav>
    {error && <p className="validation-note" role="alert">{error}</p>}
    <div className="product-grid">{products.map((item, index) => <article className="product-card" key={item.id}>
      <div className={`cover cover-${index % 3}`}><span className="platform-chip">{item.platform}</span><strong>{item.name}</strong></div>
      <div className="product-info"><p className="stock">{item.stock} unidades disponibles</p><h2>{item.name}</h2><p className="description">{item.description}</p>
        <div className="card-footer"><strong>{money(item.price)}</strong><button disabled={item.stock === 0} onClick={() => onSelectProduct(item)}><CreditCard size={17} /> Pagar</button></div>
      </div>
    </article>)}</div>
  </section>;
}

export function DetailsScreen({ product, quantity, installments, card, delivery, valid, validationMessage, error, onQuantityChange, onInstallmentsChange, onCardChange, onDeliveryChange, onCardNumberChange, onCardNumberKeyDown, cardInputRef, onSubmit }: {
  product: Product; quantity: number; installments: number; card: CardData; delivery: DeliveryData;
  valid: boolean; validationMessage: string; error: string; cardInputRef: React.RefObject<HTMLInputElement | null>;
  onQuantityChange: (quantity: number) => void; onInstallmentsChange: (count: number) => void;
  onCardChange: (field: keyof CardData, value: string) => void;
  onDeliveryChange: (field: keyof DeliveryData, value: string) => void;
  onCardNumberChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onCardNumberKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const brand = cardBrand(card.number);
  return <section className="checkout-page"><div className="modal-panel details-panel">
    <div className="panel-heading"><div><span className="eyebrow">PASO 2 DE 3</span><h1>Datos de pago y envío</h1></div><ShieldCheck className="secure-icon" /></div>
    <form onSubmit={onSubmit}>
      <div className="quantity-row"><div><strong>{product.name}</strong><span>{money(product.price)} por unidad</span></div><div className="quantity-control">
        <button type="button" onClick={() => onQuantityChange(quantity - 1)}><Minus size={16} /></button><strong>{quantity}</strong><button type="button" onClick={() => onQuantityChange(Math.min(product.stock, quantity + 1))}><Plus size={16} /></button>
      </div></div>
      <h2 className="section-title">Tarjeta de crédito</h2>
      <label>Número de tarjeta<div className="card-input"><input ref={cardInputRef} inputMode="numeric" autoComplete="cc-number" placeholder="4242 4242 4242 4242" value={formatCardNumber(card.number)} onChange={onCardNumberChange} onKeyDown={onCardNumberKeyDown} />
        <span className="card-brand" role="img" aria-label={brand === 'CARD' ? 'Marca de tarjeta no identificada' : `Marca de tarjeta: ${brand}`}>
          {brand === 'VISA' ? <PaymentVisa size={24} aria-hidden="true" /> : brand === 'MASTERCARD' ? <PaymentMastercard size={24} aria-hidden="true" /> : <CreditCard size={22} aria-hidden="true" />}
        </span></div></label>
      <label>Nombre en la tarjeta<input value={card.cardHolder} autoComplete="cc-name" placeholder="Como aparece en la tarjeta" onChange={(event) => onCardChange('cardHolder', event.target.value)} /></label>
      <div className="field-row"><label>Mes<input inputMode="numeric" maxLength={2} value={card.expMonth} placeholder="12" onChange={(event) => onCardChange('expMonth', event.target.value)} /></label>
        <label>Año<input inputMode="numeric" maxLength={4} value={card.expYear} placeholder="2029" onChange={(event) => onCardChange('expYear', event.target.value)} /></label>
        <label>CVC<input inputMode="numeric" maxLength={4} value={card.cvc} placeholder="123" onChange={(event) => onCardChange('cvc', event.target.value)} /></label></div>
      <label>Número de cuotas<select value={installments} onChange={(event) => onInstallmentsChange(Number(event.target.value))}>{Array.from({ length: 36 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count}</option>)}</select></label>
      <h2 className="section-title">Información de envío</h2>
      <div className="field-row"><label>Nombre completo<input value={delivery.name} autoComplete="name" onChange={(event) => onDeliveryChange('name', event.target.value)} /></label><label>Documento<input value={delivery.document} onChange={(event) => onDeliveryChange('document', event.target.value)} /></label></div>
      <div className="field-row"><label>Email<input type="email" value={delivery.email} autoComplete="email" onChange={(event) => onDeliveryChange('email', event.target.value)} /></label><label>Teléfono<input value={delivery.phone} autoComplete="tel" onChange={(event) => onDeliveryChange('phone', event.target.value)} /></label></div>
      <label>Dirección<input value={delivery.address} autoComplete="street-address" onChange={(event) => onDeliveryChange('address', event.target.value)} /></label>
      <div className="field-row three"><label>Ciudad<input value={delivery.city} onChange={(event) => onDeliveryChange('city', event.target.value)} /></label><label>Departamento<input value={delivery.region} onChange={(event) => onDeliveryChange('region', event.target.value)} /></label><label>Código postal<input value={delivery.postalCode} onChange={(event) => onDeliveryChange('postalCode', event.target.value)} /></label></div>
      {validationMessage && <p className="validation-note">{validationMessage}</p>}{error && <p className="validation-note" role="alert">{error}</p>}
      <button className="primary-button" type="submit" disabled={!valid}>Ver resumen</button>
    </form>
  </div></section>;
}

export function SummaryScreen({ product, quantity, subtotal, baseFee, deliveryFee, consent, acceptedTerms, acceptedPersonalData, error, loading, onAcceptTerms, onAcceptPersonalData, onRetryConsent, onPay, onEdit }: {
  product: Product; quantity: number; subtotal: number; baseFee: number; deliveryFee: number;
  consent: ConsentSession | null; acceptedTerms: boolean; acceptedPersonalData: boolean;
  error: string; loading: boolean; onAcceptTerms: (accepted: boolean) => void;
  onAcceptPersonalData: (accepted: boolean) => void; onRetryConsent: () => void;
  onPay: () => void; onEdit: () => void;
}) {
  const total = subtotal + baseFee + deliveryFee;
  return <section className="checkout-page"><div className="backdrop-layer"><div className="summary-sheet">
    <span className="eyebrow">RESUMEN DE COMPRA</span><h1>Confirma tu pedido</h1>
    <div className="summary-product"><div className="summary-cover">{product.name}</div><div><strong>{product.name}</strong><span>{quantity} × {money(product.price)}</span></div></div>
    <div className="totals"><div><span>Productos</span><strong>{money(subtotal)}</strong></div><div><span>Tarifa base</span><strong>{money(baseFee)}</strong></div><div><span>Envío</span><strong>{money(deliveryFee)}</strong></div><div className="total"><span>Total</span><strong>{money(total)}</strong></div></div>
    {consent && <div className="consent-section">{consent.mode === 'simulation' && <p>Simulación local: no se realiza un cobro real.</p>}
      <label><input type="checkbox" checked={acceptedTerms} onChange={(event) => onAcceptTerms(event.target.checked)} /><span>Acepto los <a href={consent.termsUrl} target="_blank" rel="noreferrer">términos de Wompi</a>.</span></label>
      <label><input type="checkbox" checked={acceptedPersonalData} onChange={(event) => onAcceptPersonalData(event.target.checked)} /><span>Autorizo el <a href={consent.personalDataUrl} target="_blank" rel="noreferrer">tratamiento de datos personales</a>.</span></label>
    </div>}
    {!consent && error && <button className="text-button" type="button" onClick={onRetryConsent}>Volver a consultar los documentos</button>}
    {error && <p className="validation-note" role="alert">{error}</p>}
    <button className="primary-button" onClick={onPay} disabled={loading || !consent || !acceptedTerms || !acceptedPersonalData}>{loading ? 'Procesando...' : `Pagar ${money(total)}`}</button>
    <button className="text-button" onClick={onEdit}>Editar datos</button>
  </div></div></section>;
}

export function StatusScreen({ transaction, unresolved, submitting, refreshing, error, onRefresh, onReset }: {
  transaction: CheckoutTransaction | null; unresolved: boolean; submitting: boolean; refreshing: boolean;
  error: string; onRefresh: () => void; onReset: () => void;
}) {
  const status = transaction?.status;
  return <section className="status-page"><div className={`status-card ${unresolved ? 'pending' : status === 'APPROVED' ? 'approved' : 'declined'}`}>
    {unresolved ? <Clock3 size={56} /> : status === 'APPROVED' ? <CheckCircle2 size={56} /> : <XCircle size={56} />}
    <span className="eyebrow">{submitting ? 'ENVIANDO PAGO' : status === 'INDETERMINATE' ? 'RESULTADO POR CONFIRMAR' : `TRANSACCIÓN ${getSpanishStatus(status)}`}</span>
    <h1>{submitting ? 'Enviando pago...' : status === 'INDETERMINATE' ? 'Resultado por confirmar' : unresolved ? 'Estamos verificando tu pago' : status === 'APPROVED' ? '¡Pago aprobado!' : 'El pago no pudo completarse'}</h1>
    <p>{submitting ? 'Estamos enviando tu pago. No cierres esta página ni intentes pagar de nuevo.' : unresolved ? 'El resultado aún no está confirmado. No intentes otro pago hasta verificar esta compra.' : status === 'APPROVED' ? 'Tu pedido está confirmado y la compra fue registrada.' : 'La transacción terminó sin aprobación. Puedes iniciar una nueva compra.'}</p>
    <div className="status-reference"><span>Referencia</span><strong>{String(transaction?.reference ?? transaction?.id ?? 'Sin referencia')}</strong></div>
    {error && <p className="validation-note" role="alert">{error}</p>}
    {unresolved ? <button className="primary-button" onClick={onRefresh} disabled={refreshing || submitting}>{refreshing ? 'Consultando...' : 'Consultar estado'}</button>
      : <button className="primary-button" onClick={onReset}>Volver al catálogo</button>}
  </div></section>;
}
