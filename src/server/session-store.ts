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
    const columns = this.db.prepare('PRAGMA table_info(client_sessions)').all().map(row => String(row['name']));
    if (!columns.includes('subject')) this.db.exec('ALTER TABLE client_sessions ADD COLUMN subject TEXT');
    if (!columns.includes('binding')) this.db.exec('ALTER TABLE client_sessions ADD COLUMN binding TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS client_sessions_subject ON client_sessions(subject)');
  }
  private hash(token: string): string { return createHash('sha256').update(token).digest('hex'); }
  add(token: string, expiresAt: number, subject?: string, binding?: string): void {
    this.db.prepare('DELETE FROM client_sessions WHERE expires_at <= ?').run(Date.now());
    this.db.prepare('INSERT INTO client_sessions (token_hash, expires_at, subject, binding) VALUES (?, ?, ?, ?)').run(this.hash(token), expiresAt, subject ?? null, binding ?? null);
  }
  has(token: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM client_sessions WHERE token_hash = ? AND expires_at > ?').get(this.hash(token), Date.now()));
  }
  binding(token: string, subject: string): string | null {
    const row = this.db.prepare('SELECT binding FROM client_sessions WHERE token_hash = ? AND subject = ? AND expires_at > ?').get(this.hash(token), subject, Date.now());
    return typeof row?.['binding'] === 'string' ? row['binding'] : null;
  }
  deleteSubject(subject: string): void { this.db.prepare('DELETE FROM client_sessions WHERE subject = ?').run(subject); }
  deleteSubjectExceptBinding(subject: string, binding: string): void {
    this.db.prepare('DELETE FROM client_sessions WHERE subject = ? AND (binding IS NULL OR binding <> ?)').run(subject, binding);
  }
  delete(token: string): void { this.db.prepare('DELETE FROM client_sessions WHERE token_hash = ?').run(this.hash(token)); }
  close(): void { this.db.close(); }
}
