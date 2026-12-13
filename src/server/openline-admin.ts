import {OpenLineStore} from './openline-store';
import {OpenLineOAuthProvider, readBootstrapIdentity} from './openline-oauth';
import {activateNewConnector, connectorIdAvailable, connectorStatus, openLineExternalId, registerNewConnector} from './openline-connector';
import {loadCustomerOverview} from './customer-overview';
import {OpenLineChatService} from './openline-chat-service';
import {createHmac} from 'node:crypto';

/** Run by an administrator on the server only; never prints credentials or message contents. */
async function main(): Promise<void> {
  const command = process.argv[2], env = process.env;
  if (!['status', 'register', 'activate', 'subscribe', 'verify', 'dialog-check', 'avatar-check'].includes(command ?? '')) throw new Error('INVALID_ADMIN_COMMAND');
  const dbPath = env['OPENLINE_DB_PATH'] ?? '', encryptionKey = env['OPENLINE_OAUTH_ENCRYPTION_KEY'] ?? '';
  const store = new OpenLineStore(dbPath);
  try {
    const identity = readBootstrapIdentity(store, encryptionKey);
    if (!identity) throw new Error('OAUTH_NOT_INITIALIZED');
    const provider = new OpenLineOAuthProvider(store, {clientId: env['OPENLINE_BITRIX_CLIENT_ID'] ?? '', clientSecret: env['OPENLINE_BITRIX_CLIENT_SECRET'] ?? '', encryptionKey, memberId: identity.memberId});
    const token = await provider.getAccessToken();
    if (command === 'avatar-check') {
      const accountId = env['OPENLINE_VERIFY_ACCOUNT_ID'] ?? '', contactId = env['OPENLINE_VERIFY_CONTACT_ID'] ?? '';
      const overview = await loadCustomerOverview(env['VIBE_API_KEY'] ?? '', accountId, contactId);
      if (!overview.bookings[0]) throw new Error('NOT_FOUND');
      const ext = openLineExternalId(env['OPENLINE_IDENTITY_SECRET'] ?? '', contactId, overview.bookings[0].id), expires = Math.floor(Date.now() / 1000) + 300;
      const sig = createHmac('sha256', env['OPENLINE_IDENTITY_SECRET'] ?? '').update(`chat-avatar:${ext}:${expires}`).digest('hex');
      const response = await fetch(`${env['OPENLINE_AVATAR_BASE_URL']}/api/openline/avatar/${ext}/${expires}/${sig}`, {signal: AbortSignal.timeout(15000), redirect: 'error'});
      console.log(JSON.stringify({avatarHttp: response.status, isImage: (response.headers.get('content-type') ?? '').startsWith('image/')}));
    }
    if (command === 'dialog-check') {
      const accountId = env['OPENLINE_VERIFY_ACCOUNT_ID'] ?? '', contactId = env['OPENLINE_VERIFY_CONTACT_ID'] ?? '';
      const overview = await loadCustomerOverview(env['VIBE_API_KEY'] ?? '', accountId, contactId);
      if (!overview.bookings[0]) throw new Error('NOT_FOUND');
      const ext = openLineExternalId(env['OPENLINE_IDENTITY_SECRET'] ?? '', contactId, overview.bookings[0].id);
      const chatId = store.latestBitrixChatId(ext);
      const response = await fetch('https://megapolus.bitrix24.ru/rest/imopenlines.dialog.get', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...(chatId ? {CHAT_ID: chatId} : {USER_CODE: `megapolus_cabinet|17|${ext}|${ext}`}), auth: token})});
      const data: unknown = await response.json();
      const row = data && typeof data === 'object' ? data as Record<string, unknown> : {};
      const result = row['result'] && typeof row['result'] === 'object' ? row['result'] as Record<string, unknown> : {};
      console.log(JSON.stringify({chatIdPresent: Boolean(chatId), status: response.status, error: row['error'], resultKeys: Object.keys(result), ownerPresent: Boolean(result['owner']), readMarkers: Array.isArray(result['readed_list']) ? result['readed_list'].length : null}));
    }
    if (command === 'verify') {
      const accountId = env['OPENLINE_VERIFY_ACCOUNT_ID'] ?? '', contactId = env['OPENLINE_VERIFY_CONTACT_ID'] ?? '', apiKey = env['VIBE_API_KEY'] ?? '';
      const overview = await loadCustomerOverview(apiKey, accountId, contactId);
      const chat = new OpenLineChatService({apiKey, identitySecret: env['OPENLINE_IDENTITY_SECRET'] ?? '', applicationToken: identity.applicationToken, memberId: identity.memberId}, store, () => provider.getAccessToken());
      const booking = overview.bookings[0];
      const messages = booking ? await chat.list({accountId, contactId}, booking.id) : [];
      const manager = booking ? await chat.manager({accountId, contactId}, booking.id) : null;
      console.log(JSON.stringify({crmReachable: true, bookings: overview.bookings.length, chatReady: await chat.ready(), historyRead: Boolean(booking), messages: messages.length, managerResolved: Boolean(manager), managerHasPhoto: Boolean(manager?.photoUrl)}));
    }
    if (command === 'status') {
      if (await connectorIdAvailable(token)) console.log('CONNECTOR_AVAILABLE');
      else console.log(JSON.stringify({connector: 'exists', ...await connectorStatus(token)}));
    }
    if (command === 'register') { await registerNewConnector(token, 'https://vibecode.bitrix24.tech/v1/bitrix-handler'); console.log('CONNECTOR_REGISTERED'); }
    if (command === 'activate') { await activateNewConnector(token); console.log('CONNECTOR_ACTIVATED'); }
    if (command === 'subscribe') {
      const appKey = env['VIBECODE_API_KEY'] ?? '';
      const serverId = env['OPENLINE_SERVER_ID'] ?? '';
      if (!appKey || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(serverId)) throw new Error('INVALID_OAUTH_CONFIGURATION');
      const login = await fetch('https://vibecode.bitrix24.tech/v1/oauth/placement-session', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({app_key: appKey, access_token: token, member_id: identity.memberId, domain: 'megapolus.bitrix24.ru'}), signal: AbortSignal.timeout(15000), redirect: 'error'});
      const session: unknown = await login.json();
      if (!login.ok || typeof session !== 'object' || session === null || !('access_token' in session) || typeof session.access_token !== 'string') throw new Error('PLATFORM_SESSION_UNAVAILABLE');
      const result = await fetch(`https://vibecode.bitrix24.tech/v1/infra/servers/${serverId}/event-subscriptions`, {
        method: 'POST', headers: {'Content-Type': 'application/json', 'X-Api-Key': appKey, Authorization: `Bearer ${session.access_token}`},
        body: JSON.stringify({event: 'ONIMCONNECTORMESSAGEADD', appPath: '/api/openline/events'}), signal: AbortSignal.timeout(20000), redirect: 'error',
      });
      const payload: unknown = await result.json();
      if (!result.ok || typeof payload !== 'object' || payload === null || !('success' in payload) || payload.success !== true) {
        const error = typeof payload === 'object' && payload !== null && 'error' in payload ? payload.error : null;
        const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
        throw new Error(typeof code === 'string' && /^[A-Z_]+$/.test(code) ? code : 'SUBSCRIPTION_UNAVAILABLE');
      }
      console.log('SUBSCRIPTION_ACTIVE');
    }
  } finally { store.close(); }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'ADMIN_OPERATION_FAILED');
  process.exitCode = 1;
});
