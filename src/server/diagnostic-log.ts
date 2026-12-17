import {closeSync, fchmodSync, openSync} from 'node:fs';
import {createRequire} from 'node:module';
import type {DatabaseSync as DatabaseSyncType} from 'node:sqlite';
import {isAbsolute} from 'node:path';

const {DatabaseSync} = createRequire(import.meta.url)('node:' + 'sqlite') as typeof import('node:sqlite');

/** Metadata only: never store query strings, request bodies, cookies, tokens or CRM identifiers. */
export class DiagnosticLog {
  private readonly db: DatabaseSyncType;
  private writes = 0;
  constructor(path: string) {
    if (path !== ':memory:' && (!isAbsolute(path) || path.includes('\0'))) throw new Error('INVALID_DIAGNOSTIC_LOG_PATH');
    if (path !== ':memory:') { const fd = openSync(path, 'a', 0o600); try { fchmodSync(fd, 0o600); } finally { closeSync(fd); } }
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS request_errors (id INTEGER PRIMARY KEY, occurred_at INTEGER NOT NULL, request_id TEXT NOT NULL, method TEXT NOT NULL, route TEXT NOT NULL, status INTEGER NOT NULL, duration_ms INTEGER NOT NULL, reason TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS request_errors_time ON request_errors(occurred_at);`);
    this.prune();
  }
  record(entry: {requestId: string; method: string; route: string; status: number; durationMs: number; reason: string}): void {
    const safe = (s: string, max: number) => s.replace(/[^a-zA-Z0-9_:/.*-]/g, '').slice(0, max);
    this.db.prepare('INSERT INTO request_errors (occurred_at, request_id, method, route, status, duration_ms, reason) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(Date.now(), safe(entry.requestId, 40), safe(entry.method, 10), safe(entry.route, 100), entry.status, Math.max(0, Math.round(entry.durationMs)), safe(entry.reason, 80));
    if (++this.writes % 256 === 0) this.prune();
  }
  private prune(): void {
    this.db.prepare('DELETE FROM request_errors WHERE occurred_at < ?').run(Date.now() - 30 * 24 * 60 * 60_000);
    this.db.exec('DELETE FROM request_errors WHERE id <= (SELECT id FROM request_errors ORDER BY id DESC LIMIT 1 OFFSET 99999)');
  }
  close(): void { this.db.close(); }
}
