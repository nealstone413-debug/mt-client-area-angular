import type {ChatAttachment} from './chat-attachment';
import {loadCustomerOverview} from './customer-overview';
import {createHmac, timingSafeEqual} from 'node:crypto';
import {loadManagerPhoto} from './customer-detail';
import {readCustomerAvatar} from './customer-profile';
import {acknowledgeVisibleMessages, openLineExternalId, parseManagerMessages, prepareClientMessage, sendPreparedClientMessage} from './openline-connector';
import type {OpenLineStore, StoredChatMessage} from './openline-store';

export interface OpenLineIdentity {accountId: string; contactId: string}
export interface OpenLineConfig {apiKey: string; identitySecret: string; applicationToken: string; memberId: string; publicBaseUrl?: string}
export interface ChatManagerProfile {fullName: string; position: string; photoUrl: string | null}
export interface ChatSnapshot {messages: StoredChatMessage[]; manager: ChatManagerProfile | null}

const OWNERSHIP_CACHE_TTL_MS = 15_000;
// Assignment changes are not delivered by the connector as message events.
// Poll the owner while a stream is open; cache the much larger profile/photo separately.
const MANAGER_CACHE_TTL_MS = 5_000;
const MANAGER_PROFILE_CACHE_TTL_MS = 60_000;
const MANAGER_PHOTO_RETRY_TTL_MS = 10_000;
const MANAGER_COLD_WAIT_MS = 1_200;
const HISTORY_RECONCILE_COOLDOWN_MS = 8_000;
const MAX_CACHE_ENTRIES = 500;
const MAX_LISTENERS_PER_CHAT = 10;
const MAX_TOTAL_LISTENERS = 500;

function managersEqual(a: ChatManagerProfile | null, b: ChatManagerProfile | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.fullName === b.fullName && a.position === b.position && a.photoUrl === b.photoUrl;
}

export class OpenLineChatService {
  private readonly managers = new Map<string, {until: number; value: ChatManagerProfile | null}>();
  private readonly managersInFlight = new Map<string, Promise<ChatManagerProfile | null>>();
  private readonly managerProfiles = new Map<string, {until: number; value: ChatManagerProfile}>();
  private readonly ownedBookings = new Map<string, {until: number; bookings: Set<string>}>();
  private readonly ownershipInFlight = new Map<string, Promise<Set<string>>>();
  private readonly historyChecks = new Map<string, number>();
  private readonly historiesInFlight = new Set<string>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private totalListeners = 0;

  constructor(private readonly config: OpenLineConfig, private readonly store: OpenLineStore,
    private readonly getAccessToken: () => Promise<string>, private readonly request: typeof fetch = fetch) {}

  async ready(): Promise<boolean> {
    try { return Boolean(await this.getAccessToken()); } catch { return false; }
  }

  private setBounded<K, V>(map: Map<K, V>, key: K, value: V): void {
    if (map.has(key)) map.delete(key);
    else if (map.size >= MAX_CACHE_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, value);
  }

  private async loadOwnedBookings(identity: OpenLineIdentity): Promise<Set<string>> {
    const key = `${identity.accountId}:${identity.contactId}`;
    const cached = this.ownedBookings.get(key);
    if (cached && cached.until > Date.now()) return cached.bookings;
    const existing = this.ownershipInFlight.get(key);
    if (existing) return existing;
    const job = loadCustomerOverview(this.config.apiKey, identity.accountId, identity.contactId, this.request)
      .then(overview => {
        const bookings = new Set(overview.bookings.map(booking => booking.id));
        this.setBounded(this.ownedBookings, key, {until: Date.now() + OWNERSHIP_CACHE_TTL_MS, bookings});
        return bookings;
      })
      .finally(() => { this.ownershipInFlight.delete(key); });
    this.ownershipInFlight.set(key, job);
    return job;
  }

  async verifyAccess(identity: OpenLineIdentity, bookingId: string): Promise<string> {
    const bookings = await this.loadOwnedBookings(identity);
    if (!bookings.has(bookingId)) throw new Error('NOT_FOUND');
    return openLineExternalId(this.config.identitySecret, identity.contactId, bookingId);
  }

  subscribe(externalId: string, listener: () => void): (() => void) | null {
    if (this.totalListeners >= MAX_TOTAL_LISTENERS) return null;
    let bucket = this.listeners.get(externalId);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(externalId, bucket);
    }
    if (bucket.size >= MAX_LISTENERS_PER_CHAT) return null;
    bucket.add(listener);
    this.totalListeners++;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const current = this.listeners.get(externalId);
      if (current?.delete(listener)) {
        this.totalListeners = Math.max(0, this.totalListeners - 1);
        if (current.size === 0) this.listeners.delete(externalId);
      }
    };
  }

  private notify(externalId: string): void {
    const bucket = this.listeners.get(externalId);
    if (!bucket || bucket.size === 0) return;
    for (const listener of [...bucket]) {
      try { listener(); } catch { /* Ignore failing stream callbacks. */ }
    }
  }

  readCachedSnapshot(identity: OpenLineIdentity, bookingId: string): ChatSnapshot {
    const externalId = openLineExternalId(this.config.identitySecret, identity.contactId, bookingId);
    const messages = this.store.list(externalId, identity.accountId, identity.contactId, bookingId);
    const manager = this.managers.get(externalId)?.value ?? null;
    return {messages, manager};
  }

  triggerReconcile(externalId: string): void {
    void this.reconcileHistory(externalId);
  }

  triggerManagerRefresh(externalId: string): void {
    const cached = this.managers.get(externalId);
    if (!cached || cached.until <= Date.now()) void this.refreshManager(externalId);
  }

  async snapshot(identity: OpenLineIdentity, bookingId: string): Promise<ChatSnapshot> {
    const externalId = await this.verifyAccess(identity, bookingId);
    void this.reconcileHistory(externalId);
    const messages = this.store.list(externalId, identity.accountId, identity.contactId, bookingId);
    const cached = this.managers.get(externalId);
    if (cached) {
      if (cached.until <= Date.now()) void this.refreshManager(externalId);
      return {messages, manager: cached.value};
    }
    const lookup = this.refreshManager(externalId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const manager = await Promise.race([
      lookup,
      new Promise<ChatManagerProfile | null>(resolve => {
        timer = setTimeout(() => resolve(null), MANAGER_COLD_WAIT_MS);
      }),
    ]);
    if (timer) clearTimeout(timer);
    return {messages, manager};
  }

  async list(identity: OpenLineIdentity, bookingId: string): Promise<StoredChatMessage[]> {
    const externalId = await this.verifyAccess(identity, bookingId);
    void this.reconcileHistory(externalId);
    return this.store.list(externalId, identity.accountId, identity.contactId, bookingId);
  }

  /** CRM history provides a recovery path for replies whose managed event exhausted its retries. */
  private async reconcileHistory(externalId: string): Promise<void> {
    const chatId = this.store.latestBitrixChatId(externalId);
    if (!chatId || this.historiesInFlight.has(externalId) || (this.historyChecks.get(externalId) ?? 0) > Date.now()) return;
    this.historiesInFlight.add(externalId);
    this.setBounded(this.historyChecks, externalId, Date.now() + HISTORY_RECONCILE_COOLDOWN_MS);
    try {
      const response = await this.request('https://vibecode.bitrix24.tech/v1/openlines/sessions/history', {method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Api-Key': this.config.apiKey}, body: JSON.stringify({chatId}), signal: AbortSignal.timeout(10000), redirect: 'error'});
      if (!response.ok || Number(response.headers.get('content-length')) > 2_000_000) return;
      const raw = await response.text();
      if (raw.length > 2_000_000) return;
      const body: unknown = JSON.parse(raw);
      if (!body || typeof body !== 'object' || !('success' in body) || body.success !== true || !('data' in body) || !body.data || typeof body.data !== 'object') return;
      const data = body.data as Record<string, unknown>;
      if (String(data['chatId']) !== chatId || !Array.isArray(data['users']) || !Array.isArray(data['messages']) || data['messages'].length > 5000) return;
      const employees = new Set(data['users'].flatMap((value: unknown) => {
        if (!value || typeof value !== 'object') return [];
        const user = value as Record<string, unknown>, id = String(user['id'] ?? '');
        return user['connector'] === false && user['type'] === 'user' && /^[1-9]\d*$/.test(id) ? [id] : [];
      }));
      // IDs from message params are accepted only when the same authenticated history also
      // identifies the file as belonging to this chat and its employee sender.
      const historyFiles = Array.isArray(data['files']) && data['files'].length <= 5000 ? data['files'] : [];
      const recovered = data['messages'].flatMap((value: unknown) => {
        if (!value || typeof value !== 'object') return [];
        const message = value as Record<string, unknown>, id = String(message['id'] ?? ''), senderId = String(message['senderId'] ?? '');
        const text = message['text'], date = message['date'], params = message['params'];
        if (!/^[1-9]\d*$/.test(id) || String(message['chatId']) !== chatId || !employees.has(senderId) || typeof text !== 'string' || text.length > 10000 || typeof date !== 'string' || !Number.isFinite(Date.parse(date))) return [];
        const ids = params && typeof params === 'object' && !Array.isArray(params) ? ((params as Record<string, unknown>)['fileId'] ?? (params as Record<string, unknown>)['FILE_ID']) : null;
        const fileIds = Array.isArray(ids) && ids.length <= 20 ? ids.map(String).filter(value => /^[1-9]\d*$/.test(value)) : [];
        const files = fileIds.flatMap(fileId => {
          const candidate = historyFiles.find((f: unknown) => f && typeof f === 'object' && String((f as Record<string, unknown>)['id']) === fileId) as Record<string, unknown> | undefined;
          if (!candidate || String(candidate['chatId']) !== chatId || String(candidate['authorId']) !== senderId || candidate['status'] !== 'done' || typeof candidate['name'] !== 'string') return [];
          // eslint-disable-next-line no-control-regex
          const name = candidate['name'].replace(/[\x00-\x1f\x7f/\\]/g, '_').trim().slice(0, 120);
          return name ? [{id: fileId, name}] : [];
        });
        if (!text.trim() && !files.length) return [];
        return [{externalChatId: externalId, bitrixChatId: chatId, bitrixMessageId: id, text, createdAt: date, files}];
      });
      const recoveredCount = this.store.recordRecoveredManagerMessages(recovered);
      if (recoveredCount > 0) {
        if (this.managers.get(externalId)?.value === null) {
          this.managers.delete(externalId);
          void this.refreshManager(externalId);
        }
        this.notify(externalId);
      }
    } catch { /* Real-time callbacks remain primary; retry history on the next refresh. */ }
    finally { this.historiesInFlight.delete(externalId); }
  }

  async send(identity: OpenLineIdentity, bookingId: string, requestId: string, text: string, attachment?: ChatAttachment | ChatAttachment[]): Promise<{id: string; status: string}> {
    const files = Array.isArray(attachment) ? attachment : attachment ? [attachment] : [];
    if (files.length && !this.config.publicBaseUrl) throw new Error('CHAT_UNAVAILABLE');
    const prepared = await prepareClientMessage(this.config.apiKey, this.config.identitySecret, {...identity, bookingId, requestId, text, hasAttachment: files.length > 0}, this.request);
    // Check credentials before reserving a message so an unavailable provider cannot create a false pending item.
    const token = await this.getAccessToken();
    if (!token) throw new Error('CHAT_UNAVAILABLE');
    const entry = this.store.reserve({externalId: prepared.externalChatId, ...identity, bookingId, requestId, text, attachments: files});
    if (!entry.created) return {id: entry.id, status: entry.status};
    this.notify(prepared.externalChatId);
    try {
      if (this.config.publicBaseUrl) {
        const base = new URL(this.config.publicBaseUrl);
        if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('INVALID_PUBLIC_URL');
        const expires = Math.floor(Date.now() / 1000) + 300;
        const signature = createHmac('sha256', this.config.identitySecret).update(`chat-avatar:${prepared.externalChatId}:${expires}`).digest('hex');
        prepared.payload.user.picture = {url: `${base.origin}/api/openline/avatar/${prepared.externalChatId}/${expires}/${signature}`};
      }
      if (files.length) {
        const base = new URL(this.config.publicBaseUrl!);
        if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('INVALID_PUBLIC_URL');
        const expires = Math.floor(Date.now() / 1000) + 300;
        prepared.payload.message.files = this.store.clientAttachments(entry.id).map(file => {
          const signature = createHmac('sha256', this.config.identitySecret).update(`chat-file:${file.id}:${expires}`).digest('hex');
          return {name: file.name, url: `${base.origin}/api/openline/file/${file.id}/${expires}/${signature}`};
        });
      }
      const chatId = await sendPreparedClientMessage(token, prepared, this.request);
      if (chatId) {
        this.store.rememberBitrixChat(prepared.externalChatId, chatId);
        if (this.managers.get(prepared.externalChatId)?.value === null) {
          this.managers.delete(prepared.externalChatId);
          void this.refreshManager(prepared.externalChatId);
        }
      }
      this.store.finish(entry.id, 'sent');
      this.notify(prepared.externalChatId);
      return {id: entry.id, status: 'sent'};
    } catch (error) {
      const status = error instanceof Error && error.message === 'DELIVERY_REJECTED' ? 'rejected' : 'uncertain';
      this.store.finish(entry.id, status);
      this.notify(prepared.externalChatId);
      return {id: entry.id, status};
    }
  }
  async attachment(identity: OpenLineIdentity, bookingId: string, id: string) {
    // Downloads must reflect current CRM ownership even if the chat snapshot cache is warm.
    const overview = await loadCustomerOverview(this.config.apiKey, identity.accountId, identity.contactId, this.request);
    if (!overview.bookings.some(booking => booking.id === bookingId)) throw new Error('NOT_FOUND');
    const externalId = openLineExternalId(this.config.identitySecret, identity.contactId, bookingId);
    const local = this.store.attachment(id, externalId);
    if (local) return local;
    const file = this.store.managerAttachment(id, externalId);
    if (!file) return null;
    const response = await this.request(`https://vibecode.bitrix24.tech/v1/files/${file.id}/download`, {
      headers: {'X-Api-Key': this.config.apiKey}, signal: AbortSignal.timeout(30000), redirect: 'error',
    });
    const limit = 20 * 1024 * 1024;
    if (!response.ok || !response.body) throw new Error('CHAT_FILE_UNAVAILABLE');
    if (Number(response.headers.get('content-length')) > limit) throw new Error('CHAT_FILE_TOO_LARGE');
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        size += result.value.length;
        if (size > limit) { await reader.cancel(); throw new Error('CHAT_FILE_TOO_LARGE'); }
        chunks.push(result.value);
      }
    } finally { reader.releaseLock(); }
    return {name: file.name, type: 'application/octet-stream', bytes: Buffer.concat(chunks, size)};
  }
  deliveryAttachment(id: string, expiresText: string, signature: string) {
    const expires = Number(expiresText), now = Math.floor(Date.now() / 1000);
    if (!/^\d{1,12}$/.test(expiresText) || !Number.isSafeInteger(expires) || expires < now || expires > now + 300 || !/^[a-f0-9]{64}$/.test(signature)) return null;
    const expected = createHmac('sha256', this.config.identitySecret).update(`chat-file:${id}:${expires}`).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return null;
    return this.store.attachment(id);
  }
  async avatar(externalId: string, expiresText: string, signature: string): Promise<{bytes: Buffer; type: string} | null> {
    const expires = Number(expiresText), now = Math.floor(Date.now() / 1000);
    if (!/^mpt_[a-f0-9]{64}$/.test(externalId) || !/^\d{1,12}$/.test(expiresText) || !Number.isSafeInteger(expires) || expires < now || expires > now + 300 || !/^[a-f0-9]{64}$/.test(signature)) return null;
    const expected = createHmac('sha256', this.config.identitySecret).update(`chat-avatar:${externalId}:${expires}`).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return null;
    const owner = this.store.conversationOwner(externalId);
    if (!owner) return null;
    return readCustomerAvatar(this.config.apiKey, owner.accountId, owner.contactId, this.request);
  }

  receive(body: unknown): number {
    const messages = parseManagerMessages(body, this.config.applicationToken, this.config.memberId);
    const created = this.store.recordManagerMessages(messages);
    for (const message of messages) if (message.hasFiles) this.historyChecks.delete(message.externalChatId);
    const touched = new Set(messages.map(message => message.externalChatId));
    for (const externalId of touched) {
      if (this.managers.get(externalId)?.value === null) {
        this.managers.delete(externalId);
        void this.refreshManager(externalId);
      }
      this.notify(externalId);
      void this.reconcileHistory(externalId);
    }
    return created;
  }
  async markVisible(identity: OpenLineIdentity, bookingId: string, ids: string[]): Promise<void> {
    const externalId = await this.verifyAccess(identity, bookingId);
    const pending = this.store.pendingReceipts(externalId, identity.accountId, identity.contactId, bookingId, ids);
    if (!pending.length) return;
    await acknowledgeVisibleMessages(await this.getAccessToken(), externalId, pending, this.request);
    this.store.confirmReceipts(pending.map(item => item.id));
  }
  async manager(identity: OpenLineIdentity, bookingId: string): Promise<ChatManagerProfile | null> {
    const externalId = await this.verifyAccess(identity, bookingId);
    const cached = this.managers.get(externalId);
    if (cached && cached.until > Date.now()) return cached.value;
    return this.refreshManager(externalId);
  }

  private refreshManager(externalId: string): Promise<ChatManagerProfile | null> {
    const existing = this.managersInFlight.get(externalId);
    if (existing) return existing;
    const previous = this.managers.get(externalId)?.value ?? null;
    const job = this.fetchManager(externalId)
      .then(value => {
        this.setBounded(this.managers, externalId, {until: Date.now() + MANAGER_CACHE_TTL_MS, value});
        if (!managersEqual(previous, value)) this.notify(externalId);
        return value;
      })
      .finally(() => { this.managersInFlight.delete(externalId); });
    this.managersInFlight.set(externalId, job);
    return job;
  }

  private async fetchManager(externalId: string): Promise<ChatManagerProfile | null> {
    try {
      const token = await this.getAccessToken();
      if (!token) return null;
      const chatId = this.store.latestBitrixChatId(externalId);
      const response = await this.request('https://megapolus.bitrix24.ru/rest/imopenlines.dialog.get', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...(chatId ? {CHAT_ID: chatId} : {USER_CODE: `megapolus_cabinet|17|${externalId}|${externalId}`}), auth: token}), signal: AbortSignal.timeout(10000), redirect: 'error'});
      if (!response.ok) return null;
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object' || !('result' in body) || !body.result || typeof body.result !== 'object' || !('owner' in body.result)) return null;
      const managerId = String(body.result.owner);
      if (!/^[1-9]\d*$/.test(managerId)) return null;
      const cachedProfile = this.managerProfiles.get(managerId);
      if (cachedProfile && cachedProfile.until > Date.now()) return cachedProfile.value;
      const url = new URL(`https://vibecode.bitrix24.tech/v1/users/${managerId}`);
      url.searchParams.set('select', 'id,name,lastName,workPosition,personalPhoto');
      const userResponse = await this.request(url, {headers: {'X-Api-Key': this.config.apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(10000), redirect: 'error'});
      if (!userResponse.ok) return null;
      const result: unknown = await userResponse.json();
      if (!result || typeof result !== 'object' || !('success' in result) || result.success !== true || !('data' in result) || !result.data || typeof result.data !== 'object') return null;
      const user = result.data as Record<string, unknown>;
      if (String(user['id']) !== managerId) return null;
      const clean = (value: unknown) => typeof value === 'string' ? value.trim() : '';
      const fullName = [clean(user['name']), clean(user['lastName'])].filter(Boolean).join(' ');
      if (!fullName) return null;
      const value = {fullName, position: clean(user['workPosition']), photoUrl: await loadManagerPhoto(user['personalPhoto'], this.request)};
      this.setBounded(this.managerProfiles, managerId, {value, until: Date.now() + (value.photoUrl ? MANAGER_PROFILE_CACHE_TTL_MS : MANAGER_PHOTO_RETRY_TTL_MS)});
      return value;
    } catch { return null; }
  }
}
