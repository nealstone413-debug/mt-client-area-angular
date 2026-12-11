import type {CustomerBookingDetail} from '../../../shared/customer-detail.models';

export interface BookingStep {
  key: string;
  label: string;
  dateLabel: string;
  completed: boolean;
  current: boolean;
}

/** CRM stages are portal-specific; cancellation and unknown stages do not imply earlier progress. */
export function bookingSteps(detail: CustomerBookingDetail | null): BookingStep[] {
  const stage = detail?.stageId ?? '';
  const activeStages = ['C11:NEW', 'C11:7', 'C11:2', 'C11:5', 'C11:WON'];
  const stageKnown = activeStages.includes(stage);
  const booked = ['C11:7', 'C11:2', 'C11:5', 'C11:WON'].includes(stage);
  const confirmed = ['C11:2', 'C11:5', 'C11:WON'].includes(stage);
  const issued = ['C11:5', 'C11:WON'].includes(stage);
  const price = detail?.financials.price;
  const paid = detail?.financials.paid;
  const balance = detail?.financials.balance;
  const paymentKnown = !!price && !!paid && price.amount > 0 && paid.amount >= 0 && price.currency === paid.currency && (!balance || balance.currency === price.currency);
  const paidInFull = !!paymentKnown && paid!.amount >= price!.amount && (!balance || balance.amount <= 0);
  const paymentUncertain = !!paymentKnown && !!balance &&
    ((paid!.amount >= price!.amount && balance.amount > 0) || (paid!.amount < price!.amount && balance.amount <= 0));
  const paymentDue = !!paymentKnown && !paidInFull && !paymentUncertain;
  return [
    {key: 'booked', label: 'Бронирование', dateLabel: booked ? 'Готово' : stageKnown ? 'Ожидается' : 'Уточняется', completed: booked, current: stage === 'C11:NEW'},
    {key: 'confirmed', label: 'Подтверждение', dateLabel: confirmed ? 'Готово' : stageKnown ? 'Ожидается' : 'Уточняется', completed: confirmed, current: stage === 'C11:7'},
    {key: 'payment', label: 'Оплата', dateLabel: paidInFull ? 'Оплачено' : paymentDue ? 'К оплате' : 'Уточняется', completed: paidInFull, current: stageKnown && confirmed && paymentDue},
    {key: 'documents', label: 'Документы', dateLabel: issued ? 'Выданы' : stageKnown ? 'Ожидаются' : 'Уточняется', completed: issued, current: stage === 'C11:2' && paidInFull},
  ];
}
