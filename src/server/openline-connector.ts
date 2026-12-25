import {createHmac, timingSafeEqual} from 'node:crypto';
import {loadCustomerOverview} from './customer-overview';

const CONNECTOR = 'megapolus_cabinet';
const LINE = 17;
const PORTAL = 'megapolus.bitrix24.ru';
const ICON = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%3E%3Cpath%20fill%3D%22white%22%20d%3D%22M4%204h16v12H7l-3%203z%22%2F%3E%3C%2Fsvg%3E';
type Row = Record<string, unknown>;
const row = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const identifier = (value: unknown) => typeof value === 'string' && /^[1-9]\d*$/.test(value);
const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
function equalSecret(a: unknown, b: string): boolean {
  if (typeof a !== 'string' || !b) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** VibeCode's OAuth app key authenticates VibeCode; it is not a native Bitrix access token. */
export async function validateVibeOAuthKey(key: string, request: typeof fetch = fetch): Promise<boolean> {
  if (!key) return false;
  try {
    const response = await request('https://vibecode.bitrix24.tech/v1/me', {headers: {'X-Api-Key': key}, signal: AbortSignal.timeout(15000), redirect: 'error'});
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    if (!row(payload) || payload['success'] !== true || !row(payload['data'])) return false;
    const data = payload['data'];
    return data['type'] === 'oauth_app' && data['portal'] === PORTAL && data['accessMode'] === 'READWRITE' &&
      Array.isArray(data['scopes']) && data['scopes'].includes('imopenlines') && data['scopes'].includes('imconnector');
  } catch { return false; }
}

/** Confirm that the native Bitrix client ID belongs to the same VibeCode OAuth app. */
export async function validateVibeAppClient(appKey: string, personalKey: string, clientId: string, request: typeof fetch = fetch): Promise<boolean> {
  if (!appKey || !personalKey || !clientId) return false;
  try {
    const meResponse = await request('https://vibecode.bitrix24.tech/v1/me', {headers: {'X-Api-Key': appKey}, signal: AbortSignal.timeout(15000), redirect: 'error'});
    if (!meResponse.ok) return false;
    const me: unknown = await meResponse.json();
    if (!row(me) || me['success'] !== true || !row(me['data']) || !row(me['data']['app'])) return false;
    const appId = me['data']['app']['id'];
    if (typeof appId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(appId)) return false;
    const appResponse = await request(`https://vibecode.bitrix24.tech/v1/apps/${encodeURIComponent(appId)}`, {headers: {'X-Api-Key': personalKey}, signal: AbortSignal.timeout(15000), redirect: 'error'});
    if (!appResponse.ok) return false;
    const app: unknown = await appResponse.json();
    return row(app) && app['success'] === true && row(app['data']) && app['data']['bitrixClientId'] === clientId;
  } catch { return false; }
}

/** This creates parameters only; registering an ID already in use would update that connector. */
export function connectorRegistration(settingsUrl: string): Row {
  let url: URL;
  try { url = new URL(settingsUrl); } catch { throw new Error('INVALID_SETTINGS_URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search || url.hostname === 'localhost') throw new Error('INVALID_SETTINGS_URL');
  return {ID: CONNECTOR, NAME: 'Личный кабинет Megapolus Tours', ICON: {DATA_IMAGE: ICON, COLOR: '#0b6b67', SIZE: '90%', POSITION: 'center'},
    PLACEMENT_HANDLER: url.toString(), CHAT_GROUP: false, DEL_EXTERNAL_MESSAGES: false, EDIT_INTERNAL_MESSAGES: false,
    DEL_INTERNAL_MESSAGES: false, NEWSLETTER: false, NEED_SYSTEM_MESSAGES: false, NEED_SIGNATURE: true};
}

/** Read-only check: registering an existing ID would overwrite its settings. */
export async function connectorIdAvailable(accessToken: string, request: typeof fetch = fetch): Promise<boolean> {
  if (!validConnectorToken(accessToken)) throw new Error('MISSING_OAUTH_TOKEN');
  let response: Response;
  try {
    response = await request(`https://${PORTAL}/rest/imconnector.list`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({auth: accessToken}), signal: AbortSignal.timeout(15000), redirect: 'error',
    });
  } catch { throw new Error('CONNECTOR_INSPECTION_FAILED'); }
  if (!response.ok) throw new Error('CONNECTOR_INSPECTION_FAILED');
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error('CONNECTOR_INSPECTION_FAILED'); }
  if (row(payload) && Array.isArray(payload['result']) && payload['result'].length === 0) return true;
  if (!row(payload) || !row(payload['result']) || Object.values(payload['result']).some(value => typeof value !== 'string')) {
    throw new Error('CONNECTOR_INSPECTION_FAILED');
  }
  return !Object.prototype.hasOwnProperty.call(payload['result'], CONNECTOR);
}

async function connectorMutation(method: 'imconnector.register' | 'imconnector.activate', accessToken: string, parameters: Row, request: typeof fetch): Promise<void> {
  if (!validConnectorToken(accessToken)) throw new Error('MISSING_OAUTH_TOKEN');
  let response: Response;
  try {
    response = await request(`https://${PORTAL}/rest/${method}`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...parameters, auth: accessToken}), signal: AbortSignal.timeout(15000), redirect: 'error'});
  } catch { throw new Error('CONNECTOR_CHANGE_UNCERTAIN'); }
  if (response.status >= 500 || response.status === 429) throw new Error('CONNECTOR_CHANGE_UNCERTAIN');
  if (!response.ok) throw new Error('CONNECTOR_CHANGE_REJECTED');
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error('CONNECTOR_CHANGE_UNCERTAIN'); }
  if (!row(payload)) throw new Error('CONNECTOR_CHANGE_UNCERTAIN');
  if (payload['error']) throw new Error('CONNECTOR_CHANGE_REJECTED');
  const result = method === 'imconnector.register' && row(payload['result']) ? payload['result']['result'] : payload['result'];
  if (result === false) throw new Error('CONNECTOR_CHANGE_REJECTED');
  if (result !== true) throw new Error('CONNECTOR_CHANGE_UNCERTAIN');
}
const validConnectorToken = (value: string) => Boolean(value) && value.length <= 8192 && !/[\r\n]/.test(value);

/** A pre-existing identifier is never updated; uncertain outcomes require manual inspection. */
export async function registerNewConnector(accessToken: string, settingsUrl: string, request: typeof fetch = fetch): Promise<void> {
  const parameters = connectorRegistration(settingsUrl);
  if (!await connectorIdAvailable(accessToken, request)) throw new Error('CONNECTOR_ALREADY_EXISTS');
  await connectorMutation('imconnector.register', accessToken, parameters, request);
}

/** Use only after registration and the event receiver are ready; never modifies other connectors. */
export async function activateNewConnector(accessToken: string, request: typeof fetch = fetch): Promise<void> {
  await connectorMutation('imconnector.activate', accessToken, {CONNECTOR, LINE, ACTIVE: '1'}, request);
}

export async function connectorStatus(accessToken: string, request: typeof fetch = fetch): Promise<{active: boolean; configured: boolean; error: boolean}> {
  if (!validConnectorToken(accessToken)) throw new Error('MISSING_OAUTH_TOKEN');
  try {
    const response = await request(`https://${PORTAL}/rest/imconnector.status`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({CONNECTOR, LINE, auth: accessToken}), signal: AbortSignal.timeout(15000), redirect: 'error'});
    if (!response.ok) throw new Error();
    const payload: unknown = await response.json();
    if (!row(payload) || !row(payload['result'])) throw new Error();
    const result = payload['result'];
    if (String(result['LINE']) !== String(LINE) || result['CONNECTOR'] !== CONNECTOR || typeof result['STATUS'] !== 'boolean' || typeof result['CONFIGURED'] !== 'boolean' || typeof result['ERROR'] !== 'boolean') throw new Error();
    return {active: result['STATUS'], configured: result['CONFIGURED'], error: result['ERROR']};
  } catch { throw new Error('CONNECTOR_INSPECTION_FAILED'); }
}

/** Stable identifiers must use the same long-lived secret across server instances and restarts. */
export function openLineExternalId(secret: string, contactId: string, bookingId: string): string {
  if (Buffer.byteLength(secret) < 32 || !identifier(contactId) || !identifier(bookingId)) throw new Error('INVALID_CHAT_IDENTITY');
  return `mpt_${createHmac('sha256', secret).update(`${contactId}:${bookingId}`).digest('hex')}`;
}

export interface ClientMessage {contactId: string; accountId: string; bookingId: string; requestId: string; text: string; hasAttachment?: boolean}
export interface PreparedConnectorMessage {
  connector: string;
  line: number;
  externalChatId: string;
  messageId: string;
  payload: {user: {id: string; name?: string; last_name?: string; email?: string; phone?: string; picture?: {url: string}}; chat: {id: string; name?: string}; message: {id: string; text: string; files?: {url: string; name: string}[]}};
}

/** Must be preceded by authentication; re-check ownership on every request. */
export async function prepareClientMessage(apiKey: string, secret: string, input: ClientMessage, request: typeof fetch = fetch): Promise<PreparedConnectorMessage> {
  if (!identifier(input.bookingId) || !identifier(input.contactId) || !identifier(input.accountId) || !uuid(input.requestId) || typeof input.text !== 'string') throw new Error('INVALID_MESSAGE');
  const message = input.text.trim();
  if ((!message && !input.hasAttachment) || message.length > 2000) throw new Error('INVALID_MESSAGE');
  const overview = await loadCustomerOverview(apiKey, input.accountId, input.contactId, request);
  const booking = overview.bookings.find(item => item.id === input.bookingId);
  if (!booking) throw new Error('NOT_FOUND');
  const externalChatId = openLineExternalId(secret, input.contactId, input.bookingId);
  const messageId = `mpt_${createHmac('sha256', secret).update(`${externalChatId}:${input.requestId.toLowerCase()}`).digest('hex')}`;
  const [firstName, ...remainingName] = overview.profile.fullName.split(/\s+/);
  const user: PreparedConnectorMessage['payload']['user'] = {id: externalChatId};
  const validName = (value: string | undefined) => value && /^[\p{L} '\u2019-]{1,25}$/u.test(value) ? value : undefined;
  if (validName(firstName)) user.name = firstName;
  const lastName = remainingName.join(' ');
  if (validName(lastName)) user.last_name = lastName;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(overview.profile.email)) user.email = overview.profile.email;
  if (/^\+?[\d\s()-]{7,32}$/.test(overview.profile.phone) && overview.profile.phone.replace(/\D/g, '').length >= 7) user.phone = overview.profile.phone;
  // Both IDs are per booking: Bitrix groups one-to-one connector conversations by user.id.
  return {connector: CONNECTOR, line: LINE, externalChatId, messageId,
    payload: {user, chat: {id: externalChatId, name: booking.title.slice(0, 200)}, message: {id: messageId, text: message}}};
}

/** No automatic retry: an interrupted call may have been delivered by Bitrix24. */
export async function sendPreparedClientMessage(accessToken: string, prepared: PreparedConnectorMessage, request: typeof fetch = fetch): Promise<string | null> {
  if (!accessToken || prepared.connector !== CONNECTOR || prepared.line !== LINE || !/^mpt_[a-f0-9]{64}$/.test(prepared.externalChatId) || prepared.payload.user.id !== prepared.externalChatId || prepared.payload.chat.id !== prepared.externalChatId || prepared.payload.message.id !== prepared.messageId || !/^mpt_[a-f0-9]{64}$/.test(prepared.messageId) || (!prepared.payload.message.text.trim() && !prepared.payload.message.files?.length) || prepared.payload.message.text.length > 2000) throw new Error('INVALID_MESSAGE');
  let response: Response;
  try {
    response = await request(`https://${PORTAL}/rest/imconnector.send.messages`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({CONNECTOR, LINE, MESSAGES: [prepared.payload], auth: accessToken}), signal: AbortSignal.timeout(15000), redirect: 'error'});
  } catch { throw new Error('DELIVERY_UNCERTAIN'); }
  if (!response.ok) throw new Error(response.status >= 500 ? 'DELIVERY_UNCERTAIN' : 'DELIVERY_REJECTED');
  let result: unknown;
  try { result = await response.json(); } catch { throw new Error('DELIVERY_UNCERTAIN'); }
  if (!row(result) || !row(result['result'])) throw new Error('DELIVERY_UNCERTAIN');
  if (result['result']['SUCCESS'] === false) throw new Error('DELIVERY_REJECTED');
  if (result['result']['SUCCESS'] !== true || !row(result['result']['DATA'])) throw new Error('DELIVERY_UNCERTAIN');
  const entries = result['result']['DATA']['RESULT'];
  if (!Array.isArray(entries) || entries.length !== 1 || !row(entries[0]) || typeof entries[0]['SUCCESS'] !== 'boolean') throw new Error('DELIVERY_UNCERTAIN');
  if (!entries[0]['SUCCESS']) throw new Error('DELIVERY_REJECTED');
  const session = entries[0]['session'];
  const chatId = row(session) ? String(session['CHAT_ID'] ?? '') : '';
  return identifier(chatId) ? chatId : null;
}

export interface ManagerMessage {externalChatId: string; bitrixChatId: string; bitrixMessageId: string; text: string; hasFiles?: boolean; files?: {id: string; name: string}[]}
export async function acknowledgeVisibleMessages(accessToken: string, externalChatId: string, messages: {id: string; chatId: string; messageId: string}[], request: typeof fetch = fetch): Promise<void> {
  if (!validConnectorToken(accessToken) || !/^mpt_[a-f0-9]{64}$/.test(externalChatId) || !messages.length || messages.length > 100 || messages.some(m => !uuid(m.id) || !identifier(m.chatId) || !identifier(m.messageId))) throw new Error('INVALID_MESSAGE');
  const response = await request(`https://${PORTAL}/rest/imconnector.send.status.delivery`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({CONNECTOR, LINE, MESSAGES: messages.map(m => ({im: {chat_id: m.chatId, message_id: m.messageId}, message: {id: [m.id]}, chat: {id: externalChatId}})), auth: accessToken}), signal: AbortSignal.timeout(15000), redirect: 'error'});
  if (!response.ok) throw new Error('RECEIPT_UNAVAILABLE');
  const payload: unknown = await response.json();
  if (!row(payload) || !row(payload['result']) || payload['result']['SUCCESS'] !== true) throw new Error('RECEIPT_UNAVAILABLE');
}
/** Validate the signed installation identity before decoding any message. Persist before acknowledging delivery. */
export function parseManagerMessages(body: unknown, applicationToken: string, memberId: string): ManagerMessage[] {
  if (!row(body) || body['event'] !== 'ONIMCONNECTORMESSAGEADD' || !row(body['auth']) || !equalSecret(body['auth']['application_token'], applicationToken) || !equalSecret(body['auth']['member_id'], memberId) || !row(body['data'])) throw new Error('INVALID_EVENT');
  const data = body['data'];
  if (data['CONNECTOR'] !== CONNECTOR || String(data['LINE']) !== String(LINE) || !Array.isArray(data['MESSAGES']) || !data['MESSAGES'].length || data['MESSAGES'].length > 100) throw new Error('INVALID_EVENT');
  return data['MESSAGES'].map((entry: unknown) => {
    if (!row(entry) || !row(entry['im']) || !row(entry['chat']) || !row(entry['message'])) throw new Error('INVALID_EVENT');
    const externalChatId = entry['chat']['id'];
    const bitrixChatId = String(entry['im']['chat_id'] ?? '');
    const bitrixMessageId = String(entry['im']['message_id'] ?? '');
    const message = entry['message']['text'] ?? '';
    const files = entry['message']['files'];
    const hasFiles = files != null && (Array.isArray(files) ? files.length > 0 : row(files) ? Object.keys(files).length > 0 : files !== '');
    if (typeof externalChatId !== 'string' || !/^mpt_[a-f0-9]{64}$/.test(externalChatId) || !identifier(bitrixChatId) || !identifier(bitrixMessageId) || typeof message !== 'string' || (!message.trim() && !hasFiles) || message.length > 10000) throw new Error('INVALID_EVENT');
    return {externalChatId, bitrixChatId, bitrixMessageId, text: message, ...(hasFiles ? {hasFiles: true} : {})};
  });
}
