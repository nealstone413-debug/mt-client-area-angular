import {createRequire} from 'node:module';
import type {DatabaseSync as DatabaseSyncType} from 'node:sqlite';
import {closeSync, openSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {ChatAttachment} from './chat-attachment';
import type {ManagerMessage} from './openline-connector';

// Angular's server bundler strips the node: prefix from static imports on some versions.
// Resolve the Node 24 built-in at runtime so it cannot be confused with the npm sqlite package.
const sqliteModule = 'node:' + 'sqlite';
const {DatabaseSync} = createRequire(import.meta.url)(sqliteModule) as typeof import('node:sqlite');

type Status = 'sending' | 'sent' | 'rejected' | 'uncertain' | 'received';
export interface StoredChatMessage {id: string; text: string; sender: 'client' | 'manager'; status: Status; createdAt: string; attachment?: {name: string}; attachments?: {id: string; name: string}[]; attachmentsPending?: boolean}
const validId = (value: string) => /^[1-9]\d*$/.test(value);
const validExternalId = (value: string) => /^mpt_[a-f0-9]{64}$/.test(value);
const validUuid = (value: string) => /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);

/** Configure an absolute path on a durable volume. Never serve this file as a static asset. */
export class OpenLineStore {
  private readonly db: DatabaseSyncType;
  constructor(path: string) {
    if (path !== ':memory:' && (!isAbsolute(path) || path.includes(String.fromCharCode(0)))) throw new Error('INVALID_CHAT_DATABASE_PATH');
    if (path !== ':memory:') closeSync(openSync(path, 'a', 0o600));
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS conversations (
        external_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, contact_id TEXT NOT NULL, booking_id TEXT NOT NULL,
        UNIQUE(contact_id, booking_id)
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(external_id),
        sender TEXT NOT NULL CHECK(sender IN ('client','manager')), request_id TEXT,
        bitrix_message_id TEXT UNIQUE, bitrix_chat_id TEXT, text TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('sending','sent','rejected','uncertain','received')),
        created_at TEXT NOT NULL, UNIQUE(conversation_id, request_id)
      );
      CREATE INDEX IF NOT EXISTS chat_messages_order ON messages(conversation_id, created_at, id);
      CREATE TABLE IF NOT EXISTS chat_attachments (message_id TEXT PRIMARY KEY REFERENCES messages(id), name TEXT NOT NULL, mime_type TEXT NOT NULL, hash TEXT NOT NULL, bytes BLOB NOT NULL);`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS oauth_credentials (
      id INTEGER PRIMARY KEY CHECK(id = 1), ciphertext TEXT NOT NULL,
      revision INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('ready','refreshing','uncertain','invalid'))
    ); CREATE TABLE IF NOT EXISTS oauth_identity (id INTEGER PRIMARY KEY CHECK(id = 1), ciphertext TEXT NOT NULL);`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS read_receipts (message_id TEXT PRIMARY KEY REFERENCES messages(id));
      CREATE TABLE IF NOT EXISTS recovered_messages (message_id TEXT PRIMARY KEY REFERENCES messages(id));
      CREATE TABLE IF NOT EXISTS bitrix_chat_links (conversation_id TEXT PRIMARY KEY REFERENCES conversations(external_id), chat_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS client_chat_files (id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id), name TEXT NOT NULL, mime_type TEXT NOT NULL, hash TEXT NOT NULL, bytes TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS manager_chat_files (id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id), bitrix_file_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(message_id, bitrix_file_id));
      CREATE TABLE IF NOT EXISTS pending_manager_files (message_id TEXT PRIMARY KEY REFERENCES messages(id));`);
  }
  close(): void { this.db.close(); }
  oauthRecord(): {ciphertext: string; revision: number; state: string} | null {
    const value = this.db.prepare('SELECT ciphertext, revision, state FROM oauth_credentials WHERE id = 1').get();
    return value ? {ciphertext: String(value['ciphertext']), revision: Number(value['revision']), state: String(value['state'])} : null;
  }
  oauthIdentity(): string | null {
    const value = this.db.prepare('SELECT ciphertext FROM oauth_identity WHERE id = 1').get();
    return value ? String(value['ciphertext']) : null;
  }
  conversationOwner(externalId: string): {accountId: string; contactId: string} | null {
    if (!validExternalId(externalId)) return null;
    const value = this.db.prepare('SELECT account_id,contact_id FROM conversations WHERE external_id=?').get(externalId);
    return value ? {accountId: String(value['account_id']), contactId: String(value['contact_id'])} : null;
  }
  latestBitrixChatId(externalId: string): string | null {
    if (!validExternalId(externalId)) return null;
    const value = this.db.prepare("SELECT bitrix_chat_id FROM messages WHERE conversation_id=? AND bitrix_chat_id IS NOT NULL ORDER BY rowid DESC LIMIT 1").get(externalId) ??
      this.db.prepare('SELECT chat_id AS bitrix_chat_id FROM bitrix_chat_links WHERE conversation_id=?').get(externalId);
    const id = String(value?.['bitrix_chat_id'] ?? '');
    return validId(id) ? id : null;
  }
  rememberBitrixChat(externalId: string, chatId: string): void {
    if (!validExternalId(externalId) || !validId(chatId)) throw new Error('INVALID_CHAT_IDENTITY');
    this.db.prepare('INSERT INTO bitrix_chat_links(conversation_id,chat_id) VALUES (?,?) ON CONFLICT(conversation_id) DO UPDATE SET chat_id=excluded.chat_id').run(externalId, chatId);
  }
  bootstrapOAuth(identity: string, credentials: string): boolean {
    return this.transaction(() => {
      if (this.oauthRecord() || this.oauthIdentity()) return false;
      this.db.prepare('INSERT INTO oauth_identity(id, ciphertext) VALUES (1, ?)').run(identity);
      this.db.prepare("INSERT INTO oauth_credentials(id, ciphertext, revision, state) VALUES (1, ?, 1, 'ready')").run(credentials);
      return true;
    });
  }
  initializeOAuth(ciphertext: string): boolean {
    const result = this.db.prepare("INSERT INTO oauth_credentials(id, ciphertext, revision, state) VALUES (1, ?, 1, 'ready') ON CONFLICT DO NOTHING").run(ciphertext);
    return Number(result.changes) === 1;
  }
  recoverOAuth(ciphertext: string): boolean {
    const result = this.db.prepare("UPDATE oauth_credentials SET ciphertext = ?, revision = revision + 1, state = 'ready' WHERE id = 1 AND state IN ('uncertain', 'invalid')").run(ciphertext);
    return Number(result.changes) === 1;
  }
  claimOAuthRefresh(revision: number): boolean {
    return Number(this.db.prepare("UPDATE oauth_credentials SET state = 'refreshing' WHERE id = 1 AND revision = ? AND state = 'ready'").run(revision).changes) === 1;
  }
  finishOAuthRefresh(revision: number, state: 'ready' | 'uncertain' | 'invalid', ciphertext: string): void {
    const result = this.db.prepare("UPDATE oauth_credentials SET state = ?, ciphertext = ?, revision = revision + 1 WHERE id = 1 AND revision = ? AND state = 'refreshing'").run(state, ciphertext, revision);
    if (Number(result.changes) !== 1) throw new Error('OAUTH_STATE_CONFLICT');
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  reserve(input: {externalId: string; accountId: string; contactId: string; bookingId: string; requestId: string; text: string; attachment?: ChatAttachment; attachments?: ChatAttachment[]}): {id: string; status: Status; created: boolean} {
    const message = input.text.trim();
    const files = input.attachments ?? (input.attachment ? [input.attachment] : []);
    if (files.length > 5 || files.reduce((sum, file) => sum + file.bytes.length, 0) > 10 * 1024 * 1024) throw new Error('INVALID_ATTACHMENT');
    if (!validExternalId(input.externalId) || !validId(input.accountId) || !validId(input.contactId) || !validId(input.bookingId) || !validUuid(input.requestId) || (!message && !files.length) || message.length > 2000) throw new Error('INVALID_MESSAGE');
    return this.transaction(() => {
      this.db.prepare('INSERT INTO conversations(external_id, account_id, contact_id, booking_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').run(input.externalId, input.accountId, input.contactId, input.bookingId);
      const conversation = this.db.prepare('SELECT account_id, contact_id, booking_id FROM conversations WHERE external_id = ?').get(input.externalId);
      if (!conversation || conversation['account_id'] !== input.accountId || conversation['contact_id'] !== input.contactId || conversation['booking_id'] !== input.bookingId) throw new Error('CHAT_IDENTITY_MISMATCH');
      const requestId = input.requestId.toLowerCase();
      const existing = this.db.prepare('SELECT id, text, status FROM messages WHERE conversation_id = ? AND request_id = ?').get(input.externalId, requestId);
      if (existing) {
        const previous = [...this.db.prepare('SELECT hash,name FROM chat_attachments WHERE message_id=?').all(existing['id'] as string), ...this.db.prepare('SELECT hash,name FROM client_chat_files WHERE message_id=? ORDER BY rowid').all(existing['id'] as string)];
        if (existing['text'] !== message || previous.length !== files.length || previous.some((item, index) => item['hash'] !== files[index].hash || item['name'] !== files[index].name)) throw new Error('IDEMPOTENCY_CONFLICT');
        return {id: String(existing['id']), status: existing['status'] as Status, created: false};
      }
      const id = randomUUID();
      this.db.prepare("INSERT INTO messages(id, conversation_id, sender, request_id, text, status, created_at) VALUES (?, ?, 'client', ?, ?, 'sending', ?)").run(id, input.externalId, requestId, message, new Date().toISOString());
      for (const file of files) this.db.prepare('INSERT INTO client_chat_files(id,message_id,name,mime_type,hash,bytes) VALUES (?,?,?,?,?,?)').run(randomUUID(), id, file.name, file.type, file.hash, file.bytes.toString('base64'));
      return {id, status: 'sending', created: true};
    });
  }
  finish(id: string, status: 'sent' | 'rejected' | 'uncertain'): void {
    if (!validUuid(id)) throw new Error('INVALID_MESSAGE');
    const result = this.db.prepare("UPDATE messages SET status = ? WHERE id = ? AND sender = 'client' AND status = 'sending'").run(status, id);
    if (Number(result.changes) !== 1) throw new Error('INVALID_MESSAGE_STATE');
  }
  recordManagerMessages(messages: ManagerMessage[]): number {
    return this.transaction(() => {
      let created = 0;
      for (const message of messages) {
        if (!validExternalId(message.externalChatId) || !validId(message.bitrixMessageId) || !validId(message.bitrixChatId) || (!message.text.trim() && !message.hasFiles && !message.files?.length) || message.text.length > 10000) throw new Error('INVALID_EVENT');
        if (!this.db.prepare('SELECT external_id FROM conversations WHERE external_id = ?').get(message.externalChatId)) throw new Error('UNKNOWN_CHAT');
        const prior = this.db.prepare('SELECT id, conversation_id, bitrix_chat_id, text FROM messages WHERE bitrix_message_id = ?').get(message.bitrixMessageId);
        if (prior) {
          if (prior['conversation_id'] !== message.externalChatId || prior['bitrix_chat_id'] !== message.bitrixChatId) throw new Error('EVENT_ID_CONFLICT');
          const recovered = this.db.prepare('SELECT message_id FROM recovered_messages WHERE message_id=?').get(prior['id'] as string);
          if (prior['text'] !== message.text) {
            if (!recovered) throw new Error('EVENT_ID_CONFLICT');
            this.db.prepare('UPDATE messages SET text=? WHERE id=?').run(message.text, prior['id'] as string);
          }
          if (recovered) this.db.prepare('DELETE FROM recovered_messages WHERE message_id=?').run(prior['id'] as string);
          continue;
        }
        const id = randomUUID();
        this.db.prepare("INSERT INTO messages(id, conversation_id, sender, bitrix_message_id, bitrix_chat_id, text, status, created_at) VALUES (?, ?, 'manager', ?, ?, ?, 'received', ?)").run(id, message.externalChatId, message.bitrixMessageId, message.bitrixChatId, message.text, new Date().toISOString());
        if (message.hasFiles) this.db.prepare('INSERT INTO pending_manager_files(message_id) VALUES (?)').run(id);
        created++;
      }
      return created;
    });
  }
  /** Reconcile missed text replies from an authorised CRM history without overwriting callbacks. */
  recordRecoveredManagerMessages(messages: (ManagerMessage & {createdAt: string})[]): number {
    return this.transaction(() => {
      let created = 0;
      for (const message of messages) {
        if (!validExternalId(message.externalChatId) || !validId(message.bitrixMessageId) || !validId(message.bitrixChatId) || (!message.text.trim() && !message.files?.length) || message.text.length > 10000 || !Number.isFinite(Date.parse(message.createdAt))) throw new Error('INVALID_EVENT');
        if (!this.db.prepare('SELECT external_id FROM conversations WHERE external_id = ?').get(message.externalChatId)) throw new Error('UNKNOWN_CHAT');
        const prior = this.db.prepare('SELECT id,conversation_id,bitrix_chat_id FROM messages WHERE bitrix_message_id = ?').get(message.bitrixMessageId);
        if (prior) {
          if (prior['conversation_id'] !== message.externalChatId || prior['bitrix_chat_id'] !== message.bitrixChatId) throw new Error('EVENT_ID_CONFLICT');
          created += this.recordManagerFiles(String(prior['id']), message.files ?? []);
          continue;
        }
        const id = randomUUID();
        this.db.prepare("INSERT INTO messages(id, conversation_id, sender, bitrix_message_id, bitrix_chat_id, text, status, created_at) VALUES (?, ?, 'manager', ?, ?, ?, 'received', ?)")
          .run(id, message.externalChatId, message.bitrixMessageId, message.bitrixChatId, message.text, new Date(message.createdAt).toISOString());
        this.db.prepare('INSERT INTO recovered_messages(message_id) VALUES (?)').run(id);
        this.recordManagerFiles(id, message.files ?? []);
        created++;
      }
      return created;
    });
  }
  private recordManagerFiles(messageId: string, files: {id: string; name: string}[]): number {
    let count = 0;
    for (const file of files) {
      if (!validId(file.id) || !file.name || file.name.length > 120) throw new Error('INVALID_EVENT');
      const result = this.db.prepare('INSERT INTO manager_chat_files(id,message_id,bitrix_file_id,name) VALUES (?,?,?,?) ON CONFLICT(message_id,bitrix_file_id) DO NOTHING').run(randomUUID(), messageId, file.id, file.name);
      count += Number(result.changes);
    }
    if (files.length) this.db.prepare('DELETE FROM pending_manager_files WHERE message_id=?').run(messageId);
    return count;
  }
  managerAttachment(id: string, externalId: string): {id: string; name: string} | null {
    if (!validUuid(id) || !validExternalId(externalId)) return null;
    const file = this.db.prepare("SELECT f.bitrix_file_id,f.name FROM manager_chat_files f JOIN messages m ON m.id=f.message_id WHERE f.id=? AND m.conversation_id=? AND m.sender='manager'").get(id, externalId);
    return file ? {id: String(file['bitrix_file_id']), name: String(file['name'])} : null;
  }
  clientAttachments(messageId: string): {id: string; name: string}[] {
    return this.db.prepare('SELECT id,name FROM client_chat_files WHERE message_id=? ORDER BY rowid').all(messageId).map(file => ({id: String(file['id']), name: String(file['name'])}));
  }
  attachment(id: string, externalId?: string): {name: string; type: string; bytes: Buffer} | null {
    if (!validUuid(id) || (externalId !== undefined && !validExternalId(externalId))) return null;
    const value = this.db.prepare('SELECT a.name,a.mime_type,a.bytes FROM chat_attachments a JOIN messages m ON m.id=a.message_id WHERE a.message_id=? AND (? IS NULL OR m.conversation_id=?)').get(id, externalId ?? null, externalId ?? null) ?? this.db.prepare('SELECT a.name,a.mime_type,a.bytes FROM client_chat_files a JOIN messages m ON m.id=a.message_id WHERE a.id=? AND (? IS NULL OR m.conversation_id=?)').get(id, externalId ?? null, externalId ?? null);
    return value ? {name: String(value['name']), type: String(value['mime_type']), bytes: Buffer.from(String(value['bytes']), 'base64')} : null;
  }
  list(externalId: string, accountId: string, contactId: string, bookingId: string): StoredChatMessage[] {
    if (!validExternalId(externalId) || !validId(accountId) || !validId(contactId) || !validId(bookingId)) throw new Error('INVALID_CHAT_IDENTITY');
    // A process may have exited after Bitrix accepted a message but before it saved the response.
    // Never resend automatically; expose its outcome as uncertain after the request timeout.
    const cutoff = new Date(Date.now() - 120_000).toISOString();
    this.db.prepare(`UPDATE messages SET status = 'uncertain' WHERE conversation_id = ? AND status = 'sending' AND created_at < ?
      AND EXISTS (SELECT 1 FROM conversations c WHERE c.external_id = messages.conversation_id AND c.account_id = ? AND c.contact_id = ? AND c.booking_id = ?)`)
      .run(externalId, cutoff, accountId, contactId, bookingId);
    return this.db.prepare(`SELECT id, text, sender, status, created_at, attachment_name FROM (
      SELECT m.rowid AS sequence, m.id, m.text, m.sender, m.status, m.created_at, (SELECT a.name FROM chat_attachments a WHERE a.message_id=m.id) AS attachment_name FROM messages m
      JOIN conversations c ON c.external_id = m.conversation_id
      WHERE c.external_id = ? AND c.account_id = ? AND c.contact_id = ? AND c.booking_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT 500
    ) ORDER BY created_at, sequence`).all(externalId, accountId, contactId, bookingId)
      .map(r => {
        const id = String(r['id']);
        const attachments = [...this.clientAttachments(id), ...this.db.prepare('SELECT id,name FROM manager_chat_files WHERE message_id=? ORDER BY rowid').all(id).map(file => ({id: String(file['id']), name: String(file['name'])}))];
        const attachmentsPending = Boolean(this.db.prepare('SELECT 1 FROM pending_manager_files WHERE message_id=?').get(id));
        return {id, text: String(r['text']), sender: r['sender'] as 'client' | 'manager', status: r['status'] as Status, createdAt: String(r['created_at']), ...(r['attachment_name'] ? {attachment: {name: String(r['attachment_name'])}} : {}), ...(attachments.length ? {attachments} : {}), ...(attachmentsPending ? {attachmentsPending: true} : {})};
      });
  }
  pendingReceipts(externalId: string, accountId: string, contactId: string, bookingId: string, ids: string[]): {id: string; chatId: string; messageId: string}[] {
    if (!validExternalId(externalId) || !validId(accountId) || !validId(contactId) || !validId(bookingId) || ids.length > 100 || ids.some(id => !validUuid(id))) throw new Error('INVALID_MESSAGE');
    if (!ids.length) return [];
    return this.db.prepare(`SELECT m.id,m.bitrix_chat_id,m.bitrix_message_id FROM messages m JOIN conversations c ON c.external_id=m.conversation_id
      WHERE c.external_id=? AND c.account_id=? AND c.contact_id=? AND c.booking_id=? AND m.sender='manager'
      AND m.id IN (${ids.map(() => '?').join(',')}) AND NOT EXISTS (SELECT 1 FROM read_receipts r WHERE r.message_id=m.id)`)
      .all(externalId,accountId,contactId,bookingId,...ids).map(r => ({id:String(r['id']),chatId:String(r['bitrix_chat_id']),messageId:String(r['bitrix_message_id'])}));
  }
  confirmReceipts(ids: string[]): void {
    this.transaction(() => { for (const id of ids) this.db.prepare('INSERT OR IGNORE INTO read_receipts(message_id) VALUES (?)').run(id); });
  }
}
