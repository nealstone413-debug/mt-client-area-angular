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

export interface ClientProfile {
  id: string;
  fullName: string;
  shortName: string;
  email: string;
  phone: string;
  contractCode: string;
  loyaltyLevel: string;
  bonusPoints: number;
  bitrixContactId: string;
}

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

export interface TourBooking {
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

export interface PaymentTransaction {
  id: string;
  clientId: string;
  tourId: string;
  tourTitle: string;
  contractNumber: string;
  amount: number;
  currency: 'RUB';
  method: PaymentMethod;
  methodLabel: string;
  status: 'succeeded' | 'pending';
  createdAt: string;
  receiptNumber: string;
  cardLast4?: string;
  bitrixSynced: boolean;
}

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

export interface BitrixSyncState {
  connected: boolean;
  mode: 'live' | 'sandbox';
  portalLabel: string;
  lastSyncedAt: string;
  syncedDealsCount: number;
}

export interface PortalSnapshot {
  client: ClientProfile;
  manager: ManagerProfile;
  tours: TourBooking[];
  documents: TravelDocument[];
  payments: PaymentTransaction[];
  messages: ChatMessage[];
  bitrix: BitrixSyncState;
}

export interface AuthSessionResponse {
  token: string;
  expiresAt: string;
  client: ClientProfile;
}

export interface CreatePaymentRequest {
  tourId: string;
  amount: number;
  method: PaymentMethod;
  cardLast4?: string;
  payerEmail?: string;
}

export interface CreatePaymentResponse {
  transaction: PaymentTransaction;
  receiptDocument: TravelDocument;
  updatedTour: TourBooking;
}

export interface SendMessageRequest {
  text: string;
  tourId?: string;
}

export interface SendMessageResponse {
  clientMessage: ChatMessage;
  managerReply?: ChatMessage;
}
