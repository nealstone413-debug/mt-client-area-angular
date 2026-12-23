import {createCipheriv, createDecipheriv, createHash, randomBytes} from 'node:crypto';
import {closeSync, fchmodSync, openSync} from 'node:fs';
import {createRequire} from 'node:module';
import {isAbsolute} from 'node:path';
import type {DatabaseSync as DatabaseSyncType} from 'node:sqlite';

const DatabaseSync = createRequire(import.meta.url)('node:' + 'sqlite').DatabaseSync as typeof DatabaseSyncType;
export type PhoneChangeState = 'reserved' | 'added' | 'verified' | 'cleanup';
export interface PhoneChange {id: string; accountId: string; contactId: string; phone: string; valueTypeId: string; expiresAt: number; state: PhoneChangeState; crmValueId?: number; sessionHash?: string; previousPhone?: string; expectedBinding?: string}

/** A durable cleanup journal. Keep entries until CRM has confirmed cleanup or completion. */
export class PhoneChangeStore {
  private readonly db: DatabaseSyncType;
  private readonly key: Buffer;
  constructor(path: string, secret: string) {
    if (!secret || (path !== ':memory:' && (!isAbsolute(path) || path.includes('\0')))) throw new Error('PHONE_CHANGE_STORAGE_NOT_CONFIGURED');
    this.key = createHash('sha256').update('megapolus-phone-change-v1:').update(secret).digest();
    if (path !== ':memory:') { const fd = openSync(path, 'a', 0o600); try { fchmodSync(fd, 0o600); } finally { closeSync(fd); } }
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS phone_changes (
        id TEXT PRIMARY KEY, contact_id TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('reserved','added','verified','cleanup')), payload TEXT NOT NULL
      ); CREATE INDEX IF NOT EXISTS phone_changes_expiration ON phone_changes(expires_at);`);
  }
  private seal(id: string, value: object): string {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(id));
    return Buffer.concat([iv, cipher.update(JSON.stringify(value), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
  }
  private open(id: string, payload: string): Omit<PhoneChange, 'id' | 'state' | 'expiresAt'> {
    const bytes = Buffer.from(payload, 'base64');
    if (bytes.length < 29) throw new Error('PHONE_CHANGE_STORAGE_CORRUPT');
    const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(id)); cipher.setAuthTag(bytes.subarray(bytes.length - 16));
    try { return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString('utf8')); }
    catch { throw new Error('PHONE_CHANGE_STORAGE_CORRUPT'); }
  }
  reserve(change: Omit<PhoneChange, 'state'>): void {
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(change.id) || !/^[1-9]\d*$/.test(change.accountId) || !/^[1-9]\d*$/.test(change.contactId) || !/^\+[1-9]\d{9,14}$/.test(change.phone) || !/^[A-Z_]{1,32}$/.test(change.valueTypeId) || !Number.isSafeInteger(change.expiresAt) || (change.sessionHash !== undefined && !/^[a-f0-9]{64}$/.test(change.sessionHash))) throw new Error('INVALID_PHONE_CHANGE');
    const {id, expiresAt, ...payload} = change;
    try { this.db.prepare("INSERT INTO phone_changes(id,contact_id,expires_at,state,payload) VALUES(?,?,?,'reserved',?)").run(id, change.contactId, expiresAt, this.seal(id, payload)); }
    catch (error) { if ((error as Error).message.includes('UNIQUE constraint failed')) throw new Error('PHONE_CHANGE_ALREADY_PENDING'); throw error; }
  }
  get(id: string): PhoneChange | null {
    const row = this.db.prepare('SELECT id,expires_at,state,payload FROM phone_changes WHERE id=?').get(id);
    if (!row) return null;
    return {id: String(row['id']), expiresAt: Number(row['expires_at']), state: row['state'] as PhoneChangeState, ...this.open(id, String(row['payload']))};
  }
  getForContact(contactId: string): PhoneChange | null {
    const row = this.db.prepare('SELECT id FROM phone_changes WHERE contact_id=?').get(contactId);
    return row ? this.get(String(row['id'])) : null;
  }
  verified(): PhoneChange[] {
    return this.db.prepare("SELECT id FROM phone_changes WHERE state='verified'").all().map(row => this.get(String(row['id']))!);
  }
  due(now: number): PhoneChange[] {
    const rows = this.db.prepare("SELECT id FROM phone_changes WHERE (expires_at<=? AND state IN ('reserved','added')) OR state='cleanup' ORDER BY expires_at").all(now);
    return rows.map(row => this.get(String(row['id']))!);
  }
  /** Persist the CRM value id before any automatic deletion may be attempted. */
  markAdded(id: string, crmValueId: number): boolean {
    if (!Number.isSafeInteger(crmValueId) || crmValueId < 1) throw new Error('INVALID_PHONE_CHANGE');
    const change = this.get(id);
    if (!change || change.state !== 'reserved') return false;
    const payload = {accountId: change.accountId, contactId: change.contactId, phone: change.phone, valueTypeId: change.valueTypeId, previousPhone: change.previousPhone, sessionHash: change.sessionHash, expectedBinding: change.expectedBinding};
    return Number(this.db.prepare("UPDATE phone_changes SET state='added',payload=? WHERE id=? AND state='reserved'").run(this.seal(id, {...payload, crmValueId}), id).changes) === 1;
  }
  markVerified(id: string): boolean {
    return Number(this.db.prepare("UPDATE phone_changes SET state='verified' WHERE id=? AND state='added'").run(id).changes) === 1;
  }
  transition(id: string, from: PhoneChangeState, to: PhoneChangeState): boolean {
    const allowed = (from === 'reserved' || from === 'added') && to === 'cleanup';
    if (!allowed) throw new Error('INVALID_PHONE_CHANGE_TRANSITION');
    return Number(this.db.prepare('UPDATE phone_changes SET state=? WHERE id=? AND state=?').run(to, id, from).changes) === 1;
  }
  remove(id: string): void { this.db.prepare('DELETE FROM phone_changes WHERE id=?').run(id); }
  close(): void { this.db.close(); }
}
