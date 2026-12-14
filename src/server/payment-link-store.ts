import {createRequire} from 'node:module';
import type {DatabaseSync as DatabaseSyncType} from 'node:sqlite';
import {closeSync, fchmodSync, openSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import type {CustomerPaymentStatusState, PaymentGatewayMethod} from '../shared/customer-payment.models';

// Resolve Node built-in sqlite dynamically so Angular's server bundler cannot confuse it with npm sqlite.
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
  payerEmail?: string;
  loggedAt: string;
}

export interface ReusablePaymentLink {
  paymentUrl: string;
  gatewayOrderId: string;
  gatewayQrId: string;
  loggedAt: string;
}

export interface StoredPaymentLink {
  id: number;
  orderRef: string;
  paymentMethod: PaymentGatewayMethod;
  dealId: string;
  contactId: string;
  amountKopecks: number;
  ok: boolean;
  paymentUrl: string;
  gatewayOrderId: string;
  gatewayQrId: string;
  payerEmail: string;
  loggedAt: string;
}

export interface PaymentCallbackEntry {
  dedupKey: string;
  gateway: 'alfabank' | 'paykeeper';
  gatewayOrderId: string;
  orderRef: string;
  operation: string;
  rawStatus: string;
  mappedStatus: CustomerPaymentStatusState;
  amountKopecks: number | null;
  status: 'accepted' | 'duplicate';
  processedAt: string;
}

export interface StoredPaymentCallback {
  dedupKey: string;
  gateway: 'alfabank' | 'paykeeper';
  gatewayOrderId: string;
  orderRef: string;
  operation: string;
  rawStatus: string;
  mappedStatus: CustomerPaymentStatusState;
  amountKopecks: number | null;
  processedAt: string;
}

const REUSE_TTL_MS = 24 * 60 * 60 * 1000;

function canonicalPath(path: string): string {
  let current = resolve(path);
  const missing: string[] = [];
  for (;;) {
    try { return join(realpathSync(current), ...missing.reverse()); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      missing.push(relative(parent, current));
      current = parent;
    }
  }
}

export function resolvePaymentDbPath(env: NodeJS.ProcessEnv, cwd = process.cwd()): string {
  const explicit = (env['PAYMENT_DB_PATH'] ?? '').trim();
  const openline = (env['OPENLINE_DB_PATH'] ?? '').trim();
  const candidate = explicit || (openline ? `${openline}.payments` : '');
  if (!candidate || !isAbsolute(candidate) || candidate.includes('\0')) return ':memory:';
  try {
    const target = canonicalPath(candidate);
    const roots = [join(cwd, 'public'), join(cwd, 'dist/app/browser')].map(canonicalPath);
    return roots.some(root => target === root || target.startsWith(root + sep)) ? ':memory:' : target;
  } catch { return ':memory:'; }
}

function mapStoredLink(row: Record<string, unknown>): StoredPaymentLink {
  return {
    id: Number(row['id'] ?? 0),
    orderRef: String(row['order_ref'] ?? ''),
    paymentMethod: String(row['payment_method'] ?? 'registerpreauth.do') as PaymentGatewayMethod,
    dealId: String(row['deal_id'] ?? ''),
    contactId: String(row['contact_id'] ?? ''),
    amountKopecks: Number(row['amount_kopecks'] ?? 0),
    ok: Number(row['ok']) === 1,
    paymentUrl: String(row['payment_url'] ?? ''),
    gatewayOrderId: String(row['gateway_order_id'] ?? ''),
    gatewayQrId: String(row['gateway_qr_id'] ?? ''),
    payerEmail: String(row['payer_email'] ?? ''),
    loggedAt: String(row['logged_at'] ?? ''),
  };
}

/** Persistent SQLite journal for payment links (24-hour idempotent reuse) and gateway status callbacks. */
export class PaymentLinkStore {
  private readonly db: DatabaseSyncType;

  constructor(path: string) {
    if (path !== ':memory:' && (!isAbsolute(path) || path.includes(String.fromCharCode(0)))) {
      throw new Error('INVALID_PAYMENT_DATABASE_PATH');
    }
    if (path !== ':memory:') {
      const fd = openSync(path, 'a', 0o600);
      try { fchmodSync(fd, 0o600); } finally { closeSync(fd); }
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
        payer_email TEXT NOT NULL DEFAULT '',
        logged_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS payment_links_lookup
        ON payment_links_log(order_ref, contact_id, payment_method, amount_kopecks, id);
      CREATE INDEX IF NOT EXISTS payment_links_gateway_lookup
        ON payment_links_log(gateway_order_id, contact_id, id);
      CREATE INDEX IF NOT EXISTS payment_links_contact_deal_lookup
        ON payment_links_log(contact_id, deal_id, id);
      CREATE TABLE IF NOT EXISTS payment_callbacks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dedup_key TEXT NOT NULL,
        gateway TEXT NOT NULL,
        gateway_order_id TEXT NOT NULL,
        order_ref TEXT NOT NULL DEFAULT '',
        operation TEXT NOT NULL DEFAULT '',
        raw_status TEXT NOT NULL DEFAULT '',
        mapped_status TEXT NOT NULL,
        amount_kopecks INTEGER,
        status TEXT NOT NULL CHECK(status IN ('accepted', 'duplicate')),
        processed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS payment_callbacks_dedup_lookup
        ON payment_callbacks(dedup_key, status);
      CREATE INDEX IF NOT EXISTS payment_callbacks_order_lookup
        ON payment_callbacks(gateway_order_id, order_ref, id);`);

    // Safe migration for pre-existing payment_links_log databases missing payer_email.
    const cols = this.db.prepare('PRAGMA table_info(payment_links_log)').all() as {name?: string}[];
    if (!cols.some((c) => c.name === 'payer_email')) {
      this.db.exec(`ALTER TABLE payment_links_log ADD COLUMN payer_email TEXT NOT NULL DEFAULT ''`);
    }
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
    if (!paymentUrl || !Number.isFinite(loggedMs) || loggedMs > nowMs || loggedMs + REUSE_TTL_MS <= nowMs) {
      return null;
    }
    try {
      const url = new URL(paymentUrl);
      if (url.protocol !== 'https:' || url.username || url.password) return null;
    } catch { return null; }
    return {
      paymentUrl,
      gatewayOrderId: String(row['gateway_order_id'] ?? ''),
      gatewayQrId: String(row['gateway_qr_id'] ?? ''),
      loggedAt,
    };
  }

  findByGatewayOrderId(gatewayOrderId: string, contactId?: string): StoredPaymentLink | null {
    const trimmed = gatewayOrderId.trim();
    if (!trimmed) return null;
    const row = contactId
      ? this.db
          .prepare(
            `SELECT * FROM payment_links_log
             WHERE gateway_order_id = ? AND contact_id = ? AND ok = 1
             ORDER BY id DESC LIMIT 1`,
          )
          .get(trimmed, contactId)
      : this.db
          .prepare(
            `SELECT * FROM payment_links_log
             WHERE gateway_order_id = ? AND ok = 1
             ORDER BY id DESC LIMIT 1`,
          )
          .get(trimmed);
    return row ? mapStoredLink(row as Record<string, unknown>) : null;
  }

  findLatestForContact(contactId: string, bookingId?: string): StoredPaymentLink | null {
    const row = bookingId
      ? this.db
          .prepare(
            `SELECT * FROM payment_links_log
             WHERE contact_id = ? AND deal_id = ? AND ok = 1
             ORDER BY id DESC LIMIT 1`,
          )
          .get(contactId, bookingId)
      : this.db
          .prepare(
            `SELECT * FROM payment_links_log
             WHERE contact_id = ? AND ok = 1
             ORDER BY id DESC LIMIT 1`,
          )
          .get(contactId);
    return row ? mapStoredLink(row as Record<string, unknown>) : null;
  }

  record(entry: PaymentLinkLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO payment_links_log(
          order_ref, payment_method, deal_id, contact_id, amount_kopecks,
          ok, payment_url, gateway_order_id, gateway_qr_id, payer_email, logged_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        entry.payerEmail ?? '',
        entry.loggedAt,
      );
  }

  hasAcceptedCallback(dedupKey: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 AS found FROM payment_callbacks WHERE dedup_key = ? AND status = 'accepted' LIMIT 1`)
      .get(dedupKey);
    return Boolean(row);
  }

  recordCallback(entry: PaymentCallbackEntry): void {
    this.db
      .prepare(
        `INSERT INTO payment_callbacks(
          dedup_key, gateway, gateway_order_id, order_ref, operation,
          raw_status, mapped_status, amount_kopecks, status, processed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.dedupKey,
        entry.gateway,
        entry.gatewayOrderId,
        entry.orderRef,
        entry.operation,
        entry.rawStatus,
        entry.mappedStatus,
        entry.amountKopecks,
        entry.status,
        entry.processedAt,
      );
  }

  findLatestAcceptedCallback(gatewayOrderId: string, orderRef?: string): StoredPaymentCallback | null {
    const byOrder = gatewayOrderId.trim()
      ? this.db
          .prepare(
            `SELECT dedup_key, gateway, gateway_order_id, order_ref, operation, raw_status, mapped_status, amount_kopecks, processed_at
             FROM payment_callbacks
             WHERE gateway_order_id = ? AND status = 'accepted'
             ORDER BY id DESC LIMIT 1`,
          )
          .get(gatewayOrderId.trim())
      : undefined;

    const row =
      byOrder ??
      (orderRef?.trim()
        ? this.db
            .prepare(
              `SELECT dedup_key, gateway, gateway_order_id, order_ref, operation, raw_status, mapped_status, amount_kopecks, processed_at
               FROM payment_callbacks
               WHERE order_ref = ? AND status = 'accepted'
               ORDER BY id DESC LIMIT 1`,
            )
            .get(orderRef.trim())
        : undefined);

    if (!row) return null;
    const record = row as Record<string, unknown>;
    return {
      dedupKey: String(record['dedup_key'] ?? ''),
      gateway: String(record['gateway'] ?? 'alfabank') as 'alfabank' | 'paykeeper',
      gatewayOrderId: String(record['gateway_order_id'] ?? ''),
      orderRef: String(record['order_ref'] ?? ''),
      operation: String(record['operation'] ?? ''),
      rawStatus: String(record['raw_status'] ?? ''),
      mappedStatus: String(record['mapped_status'] ?? 'pending') as CustomerPaymentStatusState,
      amountKopecks: record['amount_kopecks'] == null ? null : Number(record['amount_kopecks']),
      processedAt: String(record['processed_at'] ?? ''),
    };
  }
}
