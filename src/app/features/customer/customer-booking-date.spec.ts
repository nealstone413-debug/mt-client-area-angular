import {describe, expect, it} from 'vitest';
import {isPastBookingDate} from './customer-booking-date';

describe('tour archive date', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  it('archives past tours while keeping today and future tours current', () => {
    expect(isPastBookingDate('2021-08-21', now)).toBe(true);
    expect(isPastBookingDate('2026-12-17', now)).toBe(true);
    expect(isPastBookingDate('2026-12-18', now)).toBe(false);
    expect(isPastBookingDate('2027-01-01', now)).toBe(false);
  });
  it('does not classify missing or invalid dates as completed', () => {
    for (const date of [null, '', 'not-a-date', '2026-02-31']) expect(isPastBookingDate(date, now)).toBe(false);
  });
});
