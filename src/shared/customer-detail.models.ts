export interface CustomerBookingDetail {
  id: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  tourists: {id: string; name: string}[];
  services: {id: string; title: string; hotel: string; meal: string; transferFrom: string; details: {label: string; value: string}[]}[];
  documents: {id: string; title: string}[];
}
