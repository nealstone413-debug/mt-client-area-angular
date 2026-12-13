import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import type {DatabaseSync as DatabaseSyncType} from 'node:sqlite';

const DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync as typeof DatabaseSyncType;

/** Store only token hashes; a durable path preserves revocation across restarts. */
export class SessionStore {
  private readonly db: DatabaseSyncType;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('CREATE TABLE IF NOT EXISTS client_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)');
  }
  private hash(token: string): string { return createHash('sha256').update(token).digest('hex'); }
  add(token: string, expiresAt: number): void {
    this.db.prepare('DELETE FROM client_sessions WHERE expires_at <= ?').run(Date.now());
    this.db.prepare('INSERT INTO client_sessions (token_hash, expires_at) VALUES (?, ?)').run(this.hash(token), expiresAt);
  }
  has(token: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM client_sessions WHERE token_hash = ? AND expires_at > ?').get(this.hash(token), Date.now()));
  }
  delete(token: string): void { this.db.prepare('DELETE FROM client_sessions WHERE token_hash = ?').run(this.hash(token)); }
  close(): void { this.db.close(); }
}
