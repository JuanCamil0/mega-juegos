export type Platform = 'PS5' | 'XBOX' | 'SWITCH';
export type TransactionStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'ERROR';

export interface Product {
  id: string;
  name: string;
  platform: Platform;
  description: string;
  price: number;
  stock: number;
  imageUrl: string;
}

export interface CheckoutRequest {
  productId: string;
  quantity: number;
  customer: {
    name: string;
    email: string;
    phone: string;
    document: string;
  };
  delivery: {
    address: string;
    city: string;
    region: string;
    postalCode: string;
  };
  cardToken: string;
}
