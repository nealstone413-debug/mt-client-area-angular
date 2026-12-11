export interface CustomerBookingDetail {
  id: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  financials: {price: CustomerMoney | null; paid: CustomerMoney | null; balance: CustomerMoney | null};
  payments: {id: string; amount: number; date: string | null; status: 'held' | 'completed'}[] | null;
  tourists: {id: string; name: string}[];
  services: {id: string; title: string; categoryId: string | null; categoryName: string | null; hotel: string; meal: string; transferFrom: string; details: {label: string; value: string}[]}[];
  documents: {id: string; title: string}[];
}

export interface CustomerMoney { amount: number; currency: string; }
