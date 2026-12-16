import {createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';
import {closeSync, fchmodSync, openSync} from 'node:fs';
import {createRequire} from 'node:module';
import type {DatabaseSync as DatabaseSyncType} from 'node:sqlite';
import {isAbsolute} from 'node:path';

const {DatabaseSync} = createRequire(import.meta.url)('node:' + 'sqlite') as typeof import('node:sqlite');
const TTL = 5 * 60_000;
const HOUR = 60 * 60_000;

/** Encrypted SMS challenges and keyed rate-limit identifiers persist across restarts. */
export class SmsChallenges {
  private readonly db: DatabaseSyncType;
  private readonly key: Buffer;
  constructor(path: string, secret: string, private readonly now: () => number = Date.now) {
    if (!secret || (path !== ':memory:' && (!isAbsolute(path) || path.includes('\0')))) throw new Error('SMS_STORAGE_NOT_CONFIGURED');
    this.key = createHash('sha256').update('megapolus-sms-otp-v1:').update(secret).digest();
    if (path !== ':memory:') {
      const fd = openSync(path, 'a', 0o600);
      try { fchmodSync(fd, 0o600); } finally { closeSync(fd); }
    }
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS sms_challenges (id TEXT PRIMARY KEY, identity BLOB NOT NULL, digest BLOB NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS sms_requests (rate_key TEXT NOT NULL, requested_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sms_requests_lookup ON sms_requests(rate_key, requested_at);`);
  }

  close(): void { this.db.close(); }
  private hash(value: string): Buffer { return createHmac('sha256', this.key).update(value).digest(); }
  private encrypt(value: string): Buffer {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
  }
  private decrypt(value: Uint8Array): string {
    const bytes = Buffer.from(value), decipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }

  async issue(identity: string, ip: string, deliver: (code: string) => Promise<void>): Promise<string> {
    const now = this.now(), id = randomBytes(32).toString('base64url');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const phone = (() => { try { const parsed = JSON.parse(identity); return typeof parsed.phone === 'string' ? parsed.phone : identity; } catch { return identity; } })();
    const keys = [this.hash(`phone:${phone}`).toString('hex'), this.hash(`ip:${ip}`).toString('hex')];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM sms_challenges WHERE expires <= ?').run(now);
      this.db.prepare('DELETE FROM sms_requests WHERE requested_at <= ?').run(now - HOUR);
      for (const [index, key] of keys.entries()) {
        const row = this.db.prepare('SELECT COUNT(*) AS count FROM sms_requests WHERE rate_key = ?').get(key);
        if (Number(row?.['count'] ?? 0) >= (index === 0 ? 3 : 15)) throw new Error('RATE_LIMITED');
      }
      for (const key of keys) this.db.prepare('INSERT INTO sms_requests (rate_key, requested_at) VALUES (?, ?)').run(key, now);
      this.db.prepare('INSERT INTO sms_challenges (id, identity, digest, expires) VALUES (?, ?, ?, ?)').run(id, this.encrypt(identity).toString('base64'), this.hash(`${id}:${code}`).toString('base64'), now + TTL);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    try { await deliver(code); return id; }
    catch (error) { this.db.prepare('DELETE FROM sms_challenges WHERE id = ?').run(id); throw error; }
  }

  verify(id: string, code: string): string | null {
    const now = this.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT identity, digest, expires, attempts FROM sms_challenges WHERE id = ?').get(id);
      if (!row || Number(row['expires']) <= now) {
        this.db.prepare('DELETE FROM sms_challenges WHERE id = ?').run(id); this.db.exec('COMMIT'); return null;
      }
      const valid = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(String(row['digest']), 'base64'), this.hash(`${id}:${code}`));
      const attempts = Number(row['attempts']) + 1;
      if (valid || attempts >= 5) this.db.prepare('DELETE FROM sms_challenges WHERE id = ?').run(id);
      else this.db.prepare('UPDATE sms_challenges SET attempts = ? WHERE id = ?').run(attempts, id);
      const identity = valid ? this.decrypt(Buffer.from(String(row['identity']), 'base64')) : null;
      this.db.exec('COMMIT'); return identity;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
