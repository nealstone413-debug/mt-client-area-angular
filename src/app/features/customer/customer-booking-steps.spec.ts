import {describe, expect, it} from 'vitest';
import type {CustomerBookingDetail} from '../../../shared/customer-detail.models';
import {bookingSteps} from './customer-booking-steps';

const detail: CustomerBookingDetail = {
  id: '1', title: 'Тур', stageId: 'C11:7', startDate: null, endDate: null,
  financials: {price: {amount: 100, currency: 'RUB'}, paid: {amount: 50, currency: 'RUB'}, balance: {amount: 50, currency: 'RUB'}},
  payments: [], manager: null, tourists: [], services: [], documents: [{id: '1', title: 'Файл'}],
};

describe('booking progress', () => {
  it('uses the requested order and stage rather than the presence of files', () => {
    const result = bookingSteps(detail);
    expect(result.map((step) => step.label)).toEqual(['Бронирование', 'Подтверждение', 'Оплата', 'Документы']);
    expect(result.map((step) => step.completed)).toEqual([true, false, false, false]);
    expect(result[1].current).toBe(true);
  });
  it('treats later successful CRM stages as completing earlier stages', () => {
    for (const stageId of ['C11:5', 'C11:WON']) {
      const result = bookingSteps({...detail, stageId, documents: []});
      expect(result.map((step) => step.completed)).toEqual([true, true, false, true]);
    }
  });
  it('marks full payment independently from the CRM stage', () => {
    const paid = {...detail, financials: {price: {amount: 100, currency: 'RUB'}, paid: {amount: 100, currency: 'RUB'}, balance: {amount: 0, currency: 'RUB'}}};
    expect(bookingSteps(paid)[2].completed).toBe(true);
    expect(bookingSteps({...paid, financials: {...paid.financials, balance: {amount: 10, currency: 'RUB'}}})[2]).toMatchObject({completed: false, dateLabel: 'Уточняется'});
  });
  it('does not infer completion from missing data or cancelled CRM stages', () => {
    expect(bookingSteps(null).every((step) => !step.completed && !step.current)).toBe(true);
    const result = bookingSteps({...detail, stageId: 'C11:LOSE', financials: {price: null, paid: null, balance: null}});
    expect(result.every((step) => !step.completed && !step.current)).toBe(true);
    expect(result.map((step) => step.dateLabel)).toEqual(['Уточняется', 'Уточняется', 'Уточняется', 'Уточняется']);
  });
});
