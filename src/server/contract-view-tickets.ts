import crypto from 'node:crypto';

export interface ContractViewTicket {
  readonly token: string;
  readonly expiresAt: number;
}

export type ContractTicketStatus =
  | {readonly status: 'pending'}
  | {readonly status: 'ready'}
  | {readonly status: 'error'; readonly message: string}
  | {readonly status: 'missing'};

interface StoredContractEntry {
  readonly clientId: string;
  readonly sessionKey: string | null;
  readonly bookingId: string | null;
  state: 'pending' | 'ready' | 'error';
  pdf: Buffer | null;
  errorMessage: string | null;
  expiresAt: number;
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const DEFAULT_PENDING_TTL_MS = 90 * 1000;
const DEFAULT_READY_TTL_MS = 2 * 60 * 1000;
const DEFAULT_ERROR_TTL_MS = 60 * 1000;
const DEFAULT_MAX_ENTRIES = 50;

/**
 * In-memory short-lived opaque tickets coordinating contract PDF generation
 * between an authenticated portal session and a separate browser tab without
 * exposing session tokens or PII in URLs or relying on cross-tab browser APIs.
 */
export class ContractViewTickets {
  private readonly entries = new Map<string, StoredContractEntry>();

  constructor(
    private readonly readyTtlMs: number = DEFAULT_READY_TTL_MS,
    private readonly maxEntries: number = DEFAULT_MAX_ENTRIES,
    private readonly pendingTtlMs: number = DEFAULT_PENDING_TTL_MS,
    private readonly errorTtlMs: number = DEFAULT_ERROR_TTL_MS,
  ) {}

  /**
   * Registers a pending generation ticket. Accepts an optional client-generated
   * high-entropy token only if it matches the strict format and does not collide
   * with an existing ticket.
   */
  begin(clientId: string, requestedToken?: string, now: number = Date.now(), sessionKey?: string, bookingId?: string): ContractViewTicket {
    this.purgeExpired(now);
    this.evictIfFull();

    const useRequested = typeof requestedToken === 'string'
      && TOKEN_PATTERN.test(requestedToken)
      && !this.entries.has(requestedToken);
    const token = useRequested ? requestedToken : crypto.randomBytes(32).toString('base64url');
    const expiresAt = now + this.pendingTtlMs;
    this.entries.set(token, {
      clientId,
      sessionKey: sessionKey ?? null,
      bookingId: bookingId ?? null,
      state: 'pending',
      pdf: null,
      errorMessage: null,
      expiresAt,
    });
    return {token, expiresAt};
  }

  belongsTo(token: string, clientId: string, sessionKey: string, now = Date.now()): boolean {
    if (!TOKEN_PATTERN.test(token)) return false;
    const entry = this.entries.get(token);
    return !!entry && entry.expiresAt > now && entry.clientId === clientId && entry.sessionKey === sessionKey;
  }

  bookingFor(token: string, clientId: string, sessionKey: string): string | null {
    return this.belongsTo(token, clientId, sessionKey) ? this.entries.get(token)?.bookingId ?? null : null;
  }

  complete(token: string, pdf: Uint8Array, now: number = Date.now()): ContractViewTicket | null {
    const entry = this.entries.get(token);
    if (!entry) return null;
    entry.state = 'ready';
    entry.pdf = Buffer.from(pdf);
    entry.errorMessage = null;
    entry.expiresAt = now + this.readyTtlMs;
    return {token, expiresAt: entry.expiresAt};
  }

  fail(token: string, message: string, now: number = Date.now()): void {
    const entry = this.entries.get(token);
    if (!entry) return;
    entry.state = 'error';
    entry.pdf = null;
    entry.errorMessage = message;
    entry.expiresAt = now + this.errorTtlMs;
  }

  issue(clientId: string, pdf: Uint8Array, now: number = Date.now()): ContractViewTicket {
    const ticket = this.begin(clientId, undefined, now);
    return this.complete(ticket.token, pdf, now) ?? ticket;
  }

  getStatus(token: string, now: number = Date.now()): ContractTicketStatus {
    if (!TOKEN_PATTERN.test(token)) return {status: 'missing'};
    const entry = this.entries.get(token);
    if (!entry) return {status: 'missing'};
    if (entry.expiresAt <= now) {
      this.entries.delete(token);
      return {status: 'missing'};
    }
    if (entry.state === 'ready') return {status: 'ready'};
    if (entry.state === 'error') {
      return {
        status: 'error',
        message: entry.errorMessage ?? 'Не удалось подготовить договор. Попробуйте ещё раз или обратитесь к менеджеру.',
      };
    }
    return {status: 'pending'};
  }

  read(token: string, now: number = Date.now()): Buffer | null {
    if (!TOKEN_PATTERN.test(token)) return null;
    const entry = this.entries.get(token);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.entries.delete(token);
      return null;
    }
    if (entry.state !== 'ready' || !entry.pdf) return null;
    return entry.pdf;
  }

  revokeForClient(clientId: string): void {
    for (const [token, entry] of this.entries) {
      if (entry.clientId === clientId) {
        this.entries.delete(token);
      }
    }
  }

  private evictIfFull(): void {
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }
  }

  private purgeExpired(now: number): void {
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(token);
      }
    }
  }
}
