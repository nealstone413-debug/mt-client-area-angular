import {loadCustomerOverview} from './customer-overview';
import {createHmac, timingSafeEqual} from 'node:crypto';
import {loadManagerPhoto} from './customer-detail';
import {readCustomerAvatar} from './customer-profile';
import {acknowledgeVisibleMessages, openLineExternalId, parseManagerMessages, prepareClientMessage, sendPreparedClientMessage} from './openline-connector';
import type {OpenLineStore, StoredChatMessage} from './openline-store';

export interface OpenLineIdentity {accountId: string; contactId: string}
export interface OpenLineConfig {apiKey: string; identitySecret: string; applicationToken: string; memberId: string; publicBaseUrl?: string}

export class OpenLineChatService {
  private readonly managers = new Map<string, {until: number; value: {fullName: string; position: string; photoUrl: string | null} | null}>();
  private readonly historyChecks = new Map<string, number>();
  private readonly historiesInFlight = new Set<string>();
  constructor(private readonly config: OpenLineConfig, private readonly store: OpenLineStore,
    private readonly getAccessToken: () => Promise<string>, private readonly request: typeof fetch = fetch) {}

  async ready(): Promise<boolean> {
    try { return Boolean(await this.getAccessToken()); } catch { return false; }
  }

  async list(identity: OpenLineIdentity, bookingId: string): Promise<StoredChatMessage[]> {
    const overview = await loadCustomerOverview(this.config.apiKey, identity.accountId, identity.contactId, this.request);
    if (!overview.bookings.some(booking => booking.id === bookingId)) throw new Error('NOT_FOUND');
    const externalId = openLineExternalId(this.config.identitySecret, identity.contactId, bookingId);
    void this.reconcileHistory(externalId);
    return this.store.list(externalId, identity.accountId, identity.contactId, bookingId);
  }

  /** CRM history provides a recovery path for replies whose managed event exhausted its retries. */
  private async reconcileHistory(externalId: string): Promise<void> {
    const chatId = this.store.latestBitrixChatId(externalId);
    if (!chatId || this.historiesInFlight.has(externalId) || (this.historyChecks.get(externalId) ?? 0) > Date.now()) return;
    this.historiesInFlight.add(externalId);
    this.historyChecks.set(externalId, Date.now() + 30000);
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
      const recovered = data['messages'].flatMap((value: unknown) => {
        if (!value || typeof value !== 'object') return [];
        const message = value as Record<string, unknown>, id = String(message['id'] ?? ''), senderId = String(message['senderId'] ?? '');
        const text = message['text'], date = message['date'], params = message['params'];
        const hasAttachments = params && typeof params === 'object' && Object.keys(params).some(key => /file|attach/i.test(key));
        if (!/^[1-9]\d*$/.test(id) || String(message['chatId']) !== chatId || !employees.has(senderId) || typeof text !== 'string' || !text.trim() || text.length > 10000 || typeof date !== 'string' || !Number.isFinite(Date.parse(date)) || hasAttachments) return [];
        return [{externalChatId: externalId, bitrixChatId: chatId, bitrixMessageId: id, text, createdAt: date}];
      });
      this.store.recordRecoveredManagerMessages(recovered);
    } catch { /* Real-time callbacks remain primary; retry history on the next refresh. */ }
    finally { this.historiesInFlight.delete(externalId); }
  }

  async send(identity: OpenLineIdentity, bookingId: string, requestId: string, text: string): Promise<{id: string; status: string}> {
    const prepared = await prepareClientMessage(this.config.apiKey, this.config.identitySecret, {...identity, bookingId, requestId, text}, this.request);
    // Check credentials before reserving a message so an unavailable provider cannot create a false pending item.
    const token = await this.getAccessToken();
    if (!token) throw new Error('CHAT_UNAVAILABLE');
    const entry = this.store.reserve({externalId: prepared.externalChatId, ...identity, bookingId, requestId, text});
    if (!entry.created) return {id: entry.id, status: entry.status};
    try {
      if (this.config.publicBaseUrl) {
        const base = new URL(this.config.publicBaseUrl);
        if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('INVALID_PUBLIC_URL');
        const expires = Math.floor(Date.now() / 1000) + 300;
        const signature = createHmac('sha256', this.config.identitySecret).update(`chat-avatar:${prepared.externalChatId}:${expires}`).digest('hex');
        prepared.payload.user.picture = {url: `${base.origin}/api/openline/avatar/${prepared.externalChatId}/${expires}/${signature}`};
      }
      const chatId = await sendPreparedClientMessage(token, prepared, this.request);
      if (chatId) this.store.rememberBitrixChat(prepared.externalChatId, chatId);
      this.store.finish(entry.id, 'sent');
      return {id: entry.id, status: 'sent'};
    } catch (error) {
      const status = error instanceof Error && error.message === 'DELIVERY_REJECTED' ? 'rejected' : 'uncertain';
      this.store.finish(entry.id, status);
      return {id: entry.id, status};
    }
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
    return this.store.recordManagerMessages(messages);
  }
  async markVisible(identity: OpenLineIdentity, bookingId: string, ids: string[]): Promise<void> {
    const overview = await loadCustomerOverview(this.config.apiKey, identity.accountId, identity.contactId, this.request);
    if (!overview.bookings.some(booking => booking.id === bookingId)) throw new Error('NOT_FOUND');
    const externalId = openLineExternalId(this.config.identitySecret, identity.contactId, bookingId);
    const pending = this.store.pendingReceipts(externalId, identity.accountId, identity.contactId, bookingId, ids);
    if (!pending.length) return;
    await acknowledgeVisibleMessages(await this.getAccessToken(), externalId, pending, this.request);
    this.store.confirmReceipts(pending.map(item => item.id));
  }
  async manager(identity: OpenLineIdentity, bookingId: string): Promise<{fullName: string; position: string; photoUrl: string | null} | null> {
    const overview = await loadCustomerOverview(this.config.apiKey, identity.accountId, identity.contactId, this.request);
    if (!overview.bookings.some(booking => booking.id === bookingId)) throw new Error('NOT_FOUND');
    const externalId = openLineExternalId(this.config.identitySecret, identity.contactId, bookingId);
    const cached = this.managers.get(externalId);
    if (cached && cached.until > Date.now()) return cached.value;
    try {
      const token = await this.getAccessToken();
      const chatId = this.store.latestBitrixChatId(externalId);
      const response = await this.request('https://megapolus.bitrix24.ru/rest/imopenlines.dialog.get', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...(chatId ? {CHAT_ID: chatId} : {USER_CODE: `megapolus_cabinet|17|${externalId}|${externalId}`}), auth: token}), signal: AbortSignal.timeout(10000), redirect: 'error'});
      if (!response.ok) return null;
      const body: unknown = await response.json();
      if (!body || typeof body !== 'object' || !('result' in body) || !body.result || typeof body.result !== 'object' || !('owner' in body.result)) return null;
      const managerId = String(body.result.owner);
      if (!/^[1-9]\d*$/.test(managerId)) return null;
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
      this.managers.set(externalId, {until: Date.now() + 30000, value});
      return value;
    } catch { return null; }
  }
}
