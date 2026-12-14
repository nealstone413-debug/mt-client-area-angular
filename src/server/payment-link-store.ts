import {createRequire} from 'node:module';
import type {DatabaseSync as DatabaseSyncType} from 'node:sqlite';
import {closeSync, openSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import type {PaymentGatewayMethod} from '../shared/customer-payment.models';

// Resolve Node 24 built-in sqlite dynamically so Angular's server bundler cannot confuse it with npm sqlite.
const sqliteModule = 'node:' + 'sqlite';
const {DatabaseSync} = createRequire(import.meta.url)(sqliteModule) as typeof import('node:sqlite');

export interface PaymentLinkLogEntry {
  orderRef: string;
  paymentMethod: PaymentGatewayMethod;
  dealId: string;
  contactId: string;
  amountKopecks: number;
  ok: boolean;
  paymentUrl: string;
  gatewayOrderId: string;
  gatewayQrId: string;
  loggedAt: string;
}

export interface ReusablePaymentLink {
  paymentUrl: string;
  gatewayOrderId: string;
  gatewayQrId: string;
  loggedAt: string;
}

const REUSE_TTL_MS = 24 * 60 * 60 * 1000;

/** Persistent journal for generated payment links with 24-hour idempotent reuse (ported from n8n payment_links_log). */
export class PaymentLinkStore {
  private readonly db: DatabaseSyncType;

  constructor(path: string) {
    if (path !== ':memory:' && (!isAbsolute(path) || path.includes(String.fromCharCode(0)))) {
      throw new Error('INVALID_PAYMENT_DATABASE_PATH');
    }
    if (path !== ':memory:') {
      closeSync(openSync(path, 'a', 0o600));
    }
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS payment_links_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_ref TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        deal_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        amount_kopecks INTEGER NOT NULL,
        ok INTEGER NOT NULL CHECK(ok IN (0, 1)),
        payment_url TEXT NOT NULL,
        gateway_order_id TEXT NOT NULL,
        gateway_qr_id TEXT NOT NULL,
        logged_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS payment_links_lookup
        ON payment_links_log(order_ref, contact_id, payment_method, amount_kopecks, id);`);
  }

  close(): void {
    this.db.close();
  }

  findReusable(
    orderRef: string,
    contactId: string,
    paymentMethod: PaymentGatewayMethod,
    amountKopecks: number,
    nowMs = Date.now(),
  ): ReusablePaymentLink | null {
    const row = this.db
      .prepare(
        `SELECT ok, payment_url, gateway_order_id, gateway_qr_id, logged_at
         FROM payment_links_log
         WHERE order_ref = ? AND contact_id = ? AND payment_method = ? AND amount_kopecks = ?
         ORDER BY id DESC LIMIT 1`,
      )
      .get(orderRef, contactId, paymentMethod, amountKopecks);

    if (!row || Number(row['ok']) !== 1) return null;
    const paymentUrl = String(row['payment_url'] ?? '');
    const loggedAt = String(row['logged_at'] ?? '');
    const loggedMs = Date.parse(loggedAt);
    if (!paymentUrl || !Number.isFinite(loggedMs) || loggedMs + REUSE_TTL_MS <= nowMs) {
      return null;
    }
    return {
      paymentUrl,
      gatewayOrderId: String(row['gateway_order_id'] ?? ''),
      gatewayQrId: String(row['gateway_qr_id'] ?? ''),
      loggedAt,
    };
  }

  record(entry: PaymentLinkLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO payment_links_log(
          order_ref, payment_method, deal_id, contact_id, amount_kopecks,
          ok, payment_url, gateway_order_id, gateway_qr_id, logged_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.orderRef,
        entry.paymentMethod,
        entry.dealId,
        entry.contactId,
        entry.amountKopecks,
        entry.ok ? 1 : 0,
        entry.paymentUrl,
        entry.gatewayOrderId,
        entry.gatewayQrId,
        entry.loggedAt,
      );
  }
}
