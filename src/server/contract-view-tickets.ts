import crypto from 'node:crypto';

export interface ContractViewTicket {
  readonly token: string;
  readonly expiresAt: number;
}

interface StoredContractEntry {
  readonly clientId: string;
  readonly pdf: Buffer;
  readonly expiresAt: number;
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const DEFAULT_TTL_MS = 2 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 50;

/**
 * In-memory short-lived opaque tickets for opening generated contract PDFs inline
 * in a separate browser tab without exposing session tokens or PII in URLs.
 */
export class ContractViewTickets {
  private readonly entries = new Map<string, StoredContractEntry>();

  constructor(
    private readonly ttlMs: number = DEFAULT_TTL_MS,
    private readonly maxEntries: number = DEFAULT_MAX_ENTRIES,
  ) {}

  issue(clientId: string, pdf: Uint8Array, now: number = Date.now()): ContractViewTicket {
    this.purgeExpired(now);
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }

    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = now + this.ttlMs;
    this.entries.set(token, {
      clientId,
      pdf: Buffer.from(pdf),
      expiresAt,
    });
    return {token, expiresAt};
  }

  read(token: string, now: number = Date.now()): Buffer | null {
    if (!TOKEN_PATTERN.test(token)) return null;
    const entry = this.entries.get(token);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.entries.delete(token);
      return null;
    }
    return entry.pdf;
  }

  revokeForClient(clientId: string): void {
    for (const [token, entry] of this.entries) {
      if (entry.clientId === clientId) {
        this.entries.delete(token);
      }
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
