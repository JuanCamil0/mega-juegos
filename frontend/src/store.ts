import { configureStore, createSlice } from '@reduxjs/toolkit';
import type { PayloadAction } from '@reduxjs/toolkit';

export type Platform = 'PS5' | 'XBOX' | 'SWITCH';

export interface Product {
  id: string;
  name: string;
  platform: Platform;
  description: string;
  price: number;
  stock: number;
  imageUrl: string;
}

export interface CardData {
  number: string;
  cvc: string;
  expMonth: string;
  expYear: string;
  cardHolder: string;
}

export type TransactionStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'ERROR' | 'VOIDED' | 'INDETERMINATE';

export interface CheckoutTransaction {
  id: string;
  reference: string | null;
  status: TransactionStatus;
  totalInCents: number;
  currency: string;
  syncError?: string;
}

export interface DeliveryData {
  name: string;
  email: string;
  phone: string;
  document: string;
  address: string;
  city: string;
  region: string;
  postalCode: string;
}

interface CheckoutState {
  platform: Platform;
  selectedProduct: Product | null;
  quantity: number;
  installments: number;
  step: 'catalog' | 'details' | 'summary' | 'status';
  delivery: DeliveryData;
  card: CardData;
  transaction: CheckoutTransaction | null;
}

const saved = typeof localStorage !== 'undefined'
  ? localStorage.getItem('mega-juegos-checkout')
  : null;
  
const parsed = saved ? JSON.parse(saved) : null;
const savedTransaction: CheckoutTransaction | null = parsed?.transaction ?? null;
const restoredTransaction: CheckoutTransaction | null =
  savedTransaction && typeof savedTransaction.id === 'string' && savedTransaction.id
    ? {
      id: savedTransaction.id,
      reference: savedTransaction.reference,
      status: savedTransaction.status,
      totalInCents: savedTransaction.totalInCents,
      currency: savedTransaction.currency,
      ...(savedTransaction.syncError ? { syncError: savedTransaction.syncError } : {}),
    }
    : null;

const initialState: CheckoutState = {
  platform: 'PS5',
  selectedProduct: parsed?.selectedProduct ?? null,
  quantity: parsed?.quantity ?? 1,
  installments: parsed?.installments ?? 1,
  step: parsed?.step === 'status' && restoredTransaction ? 'status' : 'catalog',
  delivery: {
    name: '',
    email: '',
    phone: '',
    document: '',
    address: '',
    city: '',
    region: '',
    postalCode: '',
  },
  card: { number: '', cvc: '', expMonth: '', expYear: '', cardHolder: '' },
  transaction: restoredTransaction,
};

const checkoutSlice = createSlice({
  name: 'checkout',
  initialState,
  reducers: {
    setPlatform(state, action: PayloadAction<Platform>) {
      state.platform = action.payload;
    },
    selectProduct(state, action: PayloadAction<Product>) {
      state.selectedProduct = action.payload;
      state.quantity = 1;
      state.step = 'details';
    },
    setQuantity(state, action: PayloadAction<number>) {
      state.quantity = Math.max(1, action.payload);
    },
    setInstallments(state, action: PayloadAction<number>) {
      state.installments = action.payload;
    },
    setCard(state, action: PayloadAction<Partial<CardData>>) {
      state.card = { ...state.card, ...action.payload };
    },
    setDelivery(state, action: PayloadAction<Partial<DeliveryData>>) {
      state.delivery = { ...state.delivery, ...action.payload };
    },
    setStep(state, action: PayloadAction<CheckoutState['step']>) {
      state.step = action.payload;
    },
    setTransaction(state, action: PayloadAction<CheckoutTransaction>) {
      state.transaction = action.payload;
      state.step = 'status';
    },
    clearCard(state) {
      state.card = { ...initialState.card };
    },
    clearTransaction(state) {
      state.transaction = null;
      state.step = 'details';
    },
    resetFlow(state) {
      state.selectedProduct = null;
      state.quantity = 1;
      state.installments = 1;
      state.step = 'catalog';
      state.transaction = null;
      state.card = initialState.card;
      state.delivery = initialState.delivery;
      localStorage.removeItem('mega-juegos-checkout');
    },
  },
});

export const checkoutActions = checkoutSlice.actions;

export const store = configureStore({
  reducer: { checkout: checkoutSlice.reducer },
});

store.subscribe(() => {
  if (typeof localStorage === 'undefined') return;
  const state = store.getState().checkout;
  localStorage.setItem(
    'mega-juegos-checkout',
    JSON.stringify({
      platform: state.platform,
      selectedProduct: state.selectedProduct,
      quantity: state.quantity,
      installments: state.installments,
      step: state.step,
      transaction: state.transaction,
    }),
  );
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
