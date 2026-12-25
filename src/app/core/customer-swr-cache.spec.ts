import {describe, expect, it} from 'vitest';
import type {CustomerBookingDetail} from '../../shared/customer-detail.models';
import {
  clearCustomerSwrSnapshot,
  readCustomerSwrSnapshot,
  writeCustomerSwrSnapshot,
} from './customer-swr-cache';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

const sampleDetail: CustomerBookingDetail = {
  id: '101',
  title: 'Мальдивы',
  stageId: 'C11:WON',
  startDate: '2026-12-20',
  endDate: '2026-12-28',
  financials: {
    price: {amount: 250000, currency: 'RUB'},
    paid: {amount: 100000, currency: 'RUB'},
    balance: {amount: 150000, currency: 'RUB'},
  },
  payments: [{id: '1', amount: 100000, date: '2026-11-01', status: 'completed'}],
  manager: {
    fullName: 'Елена Смирнова',
    position: 'Менеджер',
    phone: '+79991112233',
    photoUrl: 'data:image/jpeg;base64,AAAA',
  },
  tourists: [{id: '5', fullName: 'Иван Иванов', birthDate: '1990-01-01', citizenship: 'RU'}],
  services: [
    {
      id: '9',
      title: 'Отель',
      categoryId: '1',
      categoryName: 'Проживание',
      hotel: 'Sun Island',
      meal: 'AI',
      resort: 'Атолл Ари',
      details: [],
    },
  ],
  documents: [{id: '77', title: 'Ваучер.pdf'}],
};

describe('customer-swr-cache', () => {
  it('strips sensitive fields before storing and restores clean summary for matching scope', () => {
    const storage = createMemoryStorage();
    writeCustomerSwrSnapshot(
      'scope-user-a',
      {
        profile: {fullName: 'Иван Иванов', email: 'ivan@example.com', phone: '+79990001122'},
        bookings: [{id: '101', title: 'Мальдивы'}],
      },
      {'101': sampleDetail},
      {now: 10_000, ttlMs: 60_000, storage},
    );

    const raw = storage.getItem('megapolus.customer.swr.v1') ?? '';
    expect(raw).not.toContain('ivan@example.com');
    expect(raw).not.toContain('+79990001122');
    expect(raw).not.toContain('+79991112233');
    expect(raw).not.toContain('1990-01-01');
    expect(raw).not.toContain('Ваучер.pdf');
    expect(raw).not.toContain('data:image/jpeg');
    expect(raw).not.toContain('Елена Смирнова');

    const restored = readCustomerSwrSnapshot('scope-user-a', {now: 20_000, storage});
    expect(restored).not.toBeNull();
    expect(restored?.overview.profile.fullName).toBe('Иван Иванов');
    expect(restored?.overview.profile.email).toBe('');
    expect(restored?.bookingDetails['101']?.tourists).toEqual([]);
    expect(restored?.bookingDetails['101']?.documents).toEqual([]);
    expect(restored?.bookingDetails['101']?.financials.balance?.amount).toBe(150000);
    expect(restored?.bookingDetails['101']?.manager).toBeNull();
  });

  it('does not expose a manager saved in an older snapshot before CRM refresh', () => {
    const storage = createMemoryStorage();
    writeCustomerSwrSnapshot('scope-user-a', {profile: {fullName: 'Клиент', email: '', phone: ''}, bookings: [{id: '101', title: 'Тур'}]}, {'101': sampleDetail}, {now: 10_000, ttlMs: 60_000, storage});
    const legacy = JSON.parse(storage.getItem('megapolus.customer.swr.v1')!);
    legacy.bookingDetails['101'].manager = sampleDetail.manager;
    storage.setItem('megapolus.customer.swr.v1', JSON.stringify(legacy));
    expect(readCustomerSwrSnapshot('scope-user-a', {now: 20_000, storage})?.bookingDetails['101']?.manager).toBeNull();
  });

  it('rejects and purges snapshots belonging to a different session scope or past TTL', () => {
    const storage = createMemoryStorage();
    writeCustomerSwrSnapshot(
      'scope-user-a',
      {profile: {fullName: 'User A', email: '', phone: ''}, bookings: []},
      {},
      {now: 10_000, ttlMs: 5_000, storage},
    );

    expect(readCustomerSwrSnapshot('scope-user-b', {now: 11_000, storage})).toBeNull();
    expect(storage.getItem('megapolus.customer.swr.v1')).toBeNull();

    writeCustomerSwrSnapshot(
      'scope-user-a',
      {profile: {fullName: 'User A', email: '', phone: ''}, bookings: []},
      {},
      {now: 10_000, ttlMs: 5_000, storage},
    );
    expect(readCustomerSwrSnapshot('scope-user-a', {now: 16_000, storage})).toBeNull();
    expect(storage.getItem('megapolus.customer.swr.v1')).toBeNull();
  });

  it('clears snapshot on explicit logout cleanup', () => {
    const storage = createMemoryStorage();
    writeCustomerSwrSnapshot(
      'scope-user-a',
      {profile: {fullName: 'User A', email: '', phone: ''}, bookings: []},
      {},
      {storage},
    );
    clearCustomerSwrSnapshot(storage);
    expect(storage.getItem('megapolus.customer.swr.v1')).toBeNull();
  });
});
