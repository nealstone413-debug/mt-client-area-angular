export type CustomerPaymentMethod = 'sbp' | 'card';
export type CustomerPaymentSystem = 'alpha' | 'psb';
export type PaymentGatewayMethod = 'paykeeper' | 'paykeeperqr' | 'registerpreauth.do' | 'register.do';
export type CustomerPaymentStatusState = 'paid' | 'held' | 'pending' | 'failed';

export interface CustomerPaymentData {
  bookingId: string;
  voucherNumber: string;
  orderId: string;
  itemName: string;
  amount: number;
  maxAmount: number;
  currency: string;
  clientName: string;
  clientEmail: string;
  paymentSystem: CustomerPaymentSystem;
  availableMethods: CustomerPaymentMethod[];
  configured: boolean;
}

export interface CreateCustomerPaymentLinkRequest {
  amount: number;
  method: CustomerPaymentMethod;
  payerEmail?: string;
}

export interface CreateCustomerPaymentLinkResponse {
  redirectUrl: string;
  reused: boolean;
  gatewayMethod: PaymentGatewayMethod;
  orderId: string;
  amount: number;
  expiresAt: string;
}

export interface CustomerPaymentStatusResponse {
  status: CustomerPaymentStatusState;
  bookingId: string;
  voucherNumber: string;
  orderRef: string;
  gatewayOrderId: string;
  paymentSystem: CustomerPaymentSystem;
  method: CustomerPaymentMethod;
  amount: number;
  currency: string;
  payerEmail: string;
  checkedAt: string;
  message: string;
  receiptIssued?: boolean;
}
