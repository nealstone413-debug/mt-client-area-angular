import {chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {PaymentLinkStore, resolvePaymentDbPath, type PaymentLinkLogEntry} from './payment-link-store';

const created = Date.parse('2026-01-01T12:00:00.000Z');
const entry: PaymentLinkLogEntry = {orderRef: 'tour-123', paymentMethod: 'paykeeper', dealId: '123', contactId: '7', amountKopecks: 12345,
  ok: true, paymentUrl: 'https://example.com/payment', gatewayOrderId: 'invoice', gatewayQrId: '', loggedAt: new Date(created).toISOString()};

describe('payment link journal', () => {
  it('reuses the latest matching successful link for less than 24 hours', () => {
    const store = new PaymentLinkStore(':memory:');
    try {
      store.record(entry);
      expect(store.findReusable(entry.orderRef, entry.contactId, entry.paymentMethod, entry.amountKopecks, created + 86_399_999)?.paymentUrl).toBe(entry.paymentUrl);
      expect(store.findReusable(entry.orderRef, entry.contactId, entry.paymentMethod, entry.amountKopecks, created + 86_400_000)).toBeNull();
      expect(store.findReusable(entry.orderRef, '8', entry.paymentMethod, entry.amountKopecks, created)).toBeNull();
      expect(store.findReusable(entry.orderRef, entry.contactId, 'paykeeperqr', entry.amountKopecks, created)).toBeNull();
      expect(store.findReusable(entry.orderRef, entry.contactId, entry.paymentMethod, entry.amountKopecks + 1, created)).toBeNull();
      expect(store.findReusable(entry.orderRef, entry.contactId, entry.paymentMethod, entry.amountKopecks, created - 1)).toBeNull();
      store.record({...entry, ok: false, paymentUrl: '', loggedAt: new Date(created + 1).toISOString()});
      expect(store.findReusable(entry.orderRef, entry.contactId, entry.paymentMethod, entry.amountKopecks, created + 2)).toBeNull();
      store.record({...entry, paymentUrl: 'http://example.com/payment', loggedAt: new Date(created + 3).toISOString()});
      expect(store.findReusable(entry.orderRef, entry.contactId, entry.paymentMethod, entry.amountKopecks, created + 4)).toBeNull();
    } finally { store.close(); }
  });

  it('keeps records and restricts an existing file after reopening', () => {
    const dir = mkdtempSync(join(tmpdir(), 'payment-db-'));
    try {
      const path = join(dir, 'payments.sqlite');
      writeFileSync(path, ''); chmodSync(path, 0o666);
      const first = new PaymentLinkStore(path); first.record(entry); first.close();
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const second = new PaymentLinkStore(path);
      expect(second.findReusable(entry.orderRef, entry.contactId, entry.paymentMethod, entry.amountKopecks, created)?.gatewayOrderId).toBe('invoice');
      second.close();
    } finally { rmSync(dir, {recursive: true, force: true}); }
  });

  it('selects a private absolute path and rejects public paths and symlinks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'payment-path-'));
    try {
      mkdirSync(join(dir, 'public'));
      mkdirSync(join(dir, 'dist/app/browser'), {recursive: true});
      symlinkSync(join(dir, 'public'), join(dir, 'public-alias'));
      expect(resolvePaymentDbPath({}, dir)).toBe(':memory:');
      expect(resolvePaymentDbPath({OPENLINE_DB_PATH: join(dir, 'chat.sqlite')}, dir)).toBe(join(dir, 'chat.sqlite.payments'));
      expect(resolvePaymentDbPath({PAYMENT_DB_PATH: 'relative.sqlite', OPENLINE_DB_PATH: join(dir, 'chat.sqlite')}, dir)).toBe(':memory:');
      for (const path of [join(dir, 'public/db'), join(dir, 'public-alias/db'), join(dir, 'dist/app/browser/db')]) {
        expect(resolvePaymentDbPath({PAYMENT_DB_PATH: path}, dir)).toBe(':memory:');
      }
    } finally { rmSync(dir, {recursive: true, force: true}); }
  });
});
