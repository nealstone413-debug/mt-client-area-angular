export type TourStage =
  | 'booked'
  | 'confirmed'
  | 'awaiting_payment'
  | 'documents_ready'
  | 'completed';

export type DocumentType =
  | 'voucher'
  | 'flight_ticket'
  | 'insurance'
  | 'contract'
  | 'memo'
  | 'receipt';

export type PaymentMethod = 'card' | 'sbp' | 'mir_pay';

export type PaymentStatus = 'succeeded' | 'pending';

/**
 * Client account model mapped from Bitrix24 Contact (`crm.contact`).
 */
export interface User {
  id: string;
  fullName: string;
  shortName: string;
  avatarUrl?: string;
  profileEdited?: boolean;
  email: string;
  phone: string;
  contractCode: string;
  loyaltyLevel: string;
  bonusPoints: number;
  bitrixContactId: string;
}

/**
 * Backward-compatible alias for User.
 */
export type ClientProfile = User;

export interface ManagerProfile {
  id: string;
  fullName: string;
  role: string;
  office: string;
  phone: string;
  email: string;
  workingHours: string;
  avatarUrl: string;
  bitrixUserId: string;
  isOnline: boolean;
}

export interface TourStageStep {
  key: TourStage;
  label: string;
  completed: boolean;
  current: boolean;
  dateLabel?: string;
}

export interface FlightSegment {
  direction: 'outbound' | 'return';
  airline: string;
  flightNumber: string;
  departureCity: string;
  departureAirport: string;
  departureDateTime: string;
  arrivalCity: string;
  arrivalAirport: string;
  arrivalDateTime: string;
  baggage: string;
}

/**
 * Tour booking model mapped from Bitrix24 Deal (`crm.deal`).
 */
export interface Tour {
  id: string;
  clientId: string;
  bitrixDealId: string;
  contractNumber: string;
  title: string;
  country: string;
  resort: string;
  hotelName: string;
  hotelStars: number;
  roomType: string;
  mealPlan: string;
  startDate: string;
  endDate: string;
  nights: number;
  daysUntilDeparture: number | null;
  tourists: string[];
  stage: TourStage;
  stageLabel: string;
  statusSteps: TourStageStep[];
  totalAmount: number;
  paidAmount: number;
  currency: 'RUB';
  paymentDueDate: string;
  imageUrl: string;
  transferInfo: string;
  insuranceSummary: string;
  flights: FlightSegment[];
}

/**
 * Backward-compatible alias for Tour.
 */
export type TourBooking = Tour;

export interface TravelDocument {
  id: string;
  clientId: string;
  tourId: string;
  tourTitle: string;
  contractNumber: string;
  type: DocumentType;
  typeLabel: string;
  title: string;
  fileFormat: 'PDF' | 'HTML';
  fileSize: string;
  status: 'ready' | 'pending';
  updatedAt: string;
  summary: string;
  details: {label: string; value: string}[];
}

/**
 * Payment record model synchronized with Bitrix24 Deal payments & timeline.
 */
export interface Payment {
  id: string;
  clientId: string;
  tourId: string;
  tourTitle: string;
  contractNumber: string;
  amount: number;
  currency: 'RUB';
  method: PaymentMethod;
  methodLabel: string;
  status: PaymentStatus;
  createdAt: string;
  receiptNumber: string;
  cardLast4?: string;
  bitrixSynced: boolean;
}

/**
 * Backward-compatible alias for Payment.
 */
export type PaymentTransaction = Payment;

export interface ChatMessage {
  id: string;
  clientId: string;
  sender: 'client' | 'manager';
  senderName: string;
  text: string;
  timestamp: string;
  tourRef?: string;
  read: boolean;
  syncedToBitrix: boolean;
}

export interface BitrixConnectionStatus {
  connected: boolean;
  mode: 'live' | 'sandbox';
  portalLabel: string;
  lastSyncedAt: string;
  syncedDealsCount: number;
}

/**
 * Backward-compatible alias for BitrixConnectionStatus.
 */
export type BitrixSyncState = BitrixConnectionStatus;

export interface DashboardBookingSummary {
  totalToursCount: number;
  activeToursCount: number;
  totalPaidAmount: number;
  totalRemainingBalance: number;
  readyDocumentsCount: number;
  unreadMessagesCount: number;
}

/**
 * Aggregated client dashboard payload returned by the Bitrix24 API connector.
 */
export interface DashboardBookingData {
  user: User;
  manager: ManagerProfile;
  tours: Tour[];
  activeTours: Tour[];
  upcomingTour: Tour | null;
  documents: TravelDocument[];
  payments: Payment[];
  messages: ChatMessage[];
  summary: DashboardBookingSummary;
  bitrix: BitrixConnectionStatus;
}

export interface TourFilterParams {
  stage?: TourStage;
  activeOnly?: boolean;
}

export interface PaymentFilterParams {
  tourId?: string;
  status?: PaymentStatus;
}

export interface PortalSnapshot {
  client: User;
  manager: ManagerProfile;
  tours: Tour[];
  documents: TravelDocument[];
  payments: Payment[];
  messages: ChatMessage[];
  bitrix: BitrixConnectionStatus;
}

export interface AuthSessionResponse {
  token: string;
  expiresAt: string;
  client: User;
}

export interface CreatePaymentRequest {
  tourId: string;
  amount: number;
  method: PaymentMethod;
  cardLast4?: string;
  payerEmail?: string;
}

export interface CreatePaymentResponse {
  transaction: Payment;
  receiptDocument: TravelDocument;
  updatedTour: Tour;
}

export interface SendMessageRequest {
  text: string;
  tourId?: string;
}

export interface SendMessageResponse {
  clientMessage: ChatMessage;
  managerReply?: ChatMessage;
}
