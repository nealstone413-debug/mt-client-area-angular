import {describe, expect, it, vi} from 'vitest';
import {acknowledgeVisibleMessages, activateNewConnector, connectorIdAvailable, connectorRegistration, connectorStatus, openLineExternalId, parseManagerMessages, prepareClientMessage, registerNewConnector, sendPreparedClientMessage, validateVibeAppClient, validateVibeOAuthKey} from './openline-connector';
const secret = 'x'.repeat(32);
const requestId = 'a7a05b9b-1a94-4ab0-9db5-67c4a1b2c3d4';
const page = (data: unknown[]) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));
const identity = {accountId: '87', contactId: '8229', bookingId: '15', requestId, text: '  Здравствуйте  '};
const crm = () => vi.fn<typeof fetch>().mockResolvedValueOnce(page([{id: 87, contactId: 8229, contactIds: [8229]}])).mockResolvedValueOnce(page([{id: 15, contactId: 8229, categoryId: 11}]));

describe('open line connector', () => {
  it('acknowledges the exact Bitrix message when it becomes visible', async () => {
    const external = openLineExternalId(secret, '8229', '15');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({result: {SUCCESS: true, DATA: []}})));
    await acknowledgeVisibleMessages('token', external, [{id: requestId, chatId: '12', messageId: '34'}], fetcher);
    const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(body.MESSAGES).toEqual([{im: {chat_id: '12', message_id: '34'}, message: {id: [requestId]}, chat: {id: external}}]);
    await expect(acknowledgeVisibleMessages('token', external, [{id: requestId, chatId: '12', messageId: '34'}], vi.fn<typeof fetch>().mockResolvedValue(new Response('{}')))).rejects.toThrow('RECEIPT_UNAVAILABLE');
  });
  it('checks that the configured native client belongs to the same VibeCode app', async () => {
    const mock = (client: string) => vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({success: true, data: {app: {id: 'app-123'}}}))).mockResolvedValueOnce(new Response(JSON.stringify({success: true, data: {bitrixClientId: client}})));
    expect(await validateVibeAppClient('app-key', 'personal-key', 'client-id', mock('client-id'))).toBe(true);
    expect(await validateVibeAppClient('app-key', 'personal-key', 'client-id', mock('different-client'))).toBe(false);
  });
  it('accepts only an OAuth app key for the correct portal with connector permissions', async () => {
    const app = {success: true, data: {type: 'oauth_app', portal: 'megapolus.bitrix24.ru', accessMode: 'READWRITE', scopes: ['imopenlines', 'imconnector']}};
    const fake = (body: unknown) => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body)));
    expect(await validateVibeOAuthKey('oauth-app-key', fake(app))).toBe(true);
    expect(await validateVibeOAuthKey('personal-key', fake({...app, data: {...app.data, type: 'personal'}}))).toBe(false);
    expect(await validateVibeOAuthKey('other-portal-key', fake({...app, data: {...app.data, portal: 'other.bitrix24.ru'}}))).toBe(false);
    expect(await validateVibeOAuthKey('read-only-key', fake({...app, data: {...app.data, accessMode: 'READONLY'}}))).toBe(false);
  });
  it('prepares a one-to-one connector without mutating Bitrix24', () => {
    expect(connectorRegistration('https://example.com/connector/settings')).toMatchObject({ID: 'megapolus_cabinet', CHAT_GROUP: false, EDIT_INTERNAL_MESSAGES: false});
    expect(() => connectorRegistration('http://localhost/settings')).toThrow('INVALID_SETTINGS_URL');
  });
  it('checks connector availability without modifying an existing connector', async () => {
    const fake = (body: unknown) => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body)));
    const free = fake({result: {telegram: 'Telegram'}});
    expect(await connectorIdAvailable('access-token', free)).toBe(true);
    expect(String(free.mock.calls[0][0])).toBe('https://megapolus.bitrix24.ru/rest/imconnector.list');
    expect(await connectorIdAvailable('access-token', fake({result: {megapolus_cabinet: 'Existing'}}))).toBe(false);
    expect(await connectorIdAvailable('access-token', fake({result: []}))).toBe(true);
    await expect(connectorIdAvailable('access-token', fake({error: 'ACCESS_DENIED'}))).rejects.toThrow('CONNECTOR_INSPECTION_FAILED');
    await expect(connectorIdAvailable('access-token', fake({result: ['unexpected']}))).rejects.toThrow('CONNECTOR_INSPECTION_FAILED');
    await expect(connectorIdAvailable('', free)).rejects.toThrow('MISSING_OAUTH_TOKEN');
  });
  it('registers only a new connector and activates only line 17', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({result: {telegram: 'Telegram'}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({result: {result: true}})))
      .mockResolvedValueOnce(new Response(JSON.stringify({result: true})));
    await registerNewConnector('access-token', 'https://example.com/settings', fetcher);
    await activateNewConnector('access-token', fetcher);
    expect(String(fetcher.mock.calls[1][0])).toContain('/imconnector.register');
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toMatchObject({CONNECTOR: 'megapolus_cabinet', LINE: 17, ACTIVE: '1'});
    const existing = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({result: {megapolus_cabinet: 'Existing'}})));
    await expect(registerNewConnector('access-token', 'https://example.com/settings', existing)).rejects.toThrow('CONNECTOR_ALREADY_EXISTS');
    expect(existing).toHaveBeenCalledTimes(1);
    const ambiguous = vi.fn<typeof fetch>().mockRejectedValue(new Error('timeout'));
    await expect(activateNewConnector('access-token', ambiguous)).rejects.toThrow('CONNECTOR_CHANGE_UNCERTAIN');
    expect(ambiguous).toHaveBeenCalledTimes(1);
  });
  it('checks connector status for the intended line', async () => {
    const mock = (line: number) => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({result: {LINE: line, CONNECTOR: 'megapolus_cabinet', ERROR: false, CONFIGURED: true, STATUS: true}})));
    expect(await connectorStatus('access-token', mock(17))).toEqual({active: true, configured: true, error: false});
    await expect(connectorStatus('access-token', mock(18))).rejects.toThrow('CONNECTOR_INSPECTION_FAILED');
  });
  it('isolates chats for different bookings and rejects weak secrets', () => {
    expect(openLineExternalId(secret, '8229', '15')).not.toBe(openLineExternalId(secret, '8229', '16'));
    expect(() => openLineExternalId('short', '8229', '15')).toThrow('INVALID_CHAT_IDENTITY');
  });
  it('checks booking ownership and prepares a stable idempotency identifier', async () => {
    const first = await prepareClientMessage('key', secret, identity, crm());
    const second = await prepareClientMessage('key', secret, identity, crm());
    expect(first).toEqual(second);
    expect(first.payload).toMatchObject({user: {id: first.externalChatId}, chat: {id: first.externalChatId}, message: {text: 'Здравствуйте'}});
    await expect(prepareClientMessage('key', secret, {...identity, bookingId: '16'}, crm())).rejects.toThrow('NOT_FOUND');
    await expect(prepareClientMessage('key', secret, {...identity, text: 'x'.repeat(2001)}, crm())).rejects.toThrow('INVALID_MESSAGE');
  });
  it('preserves profile name order when sending a message to Bitrix24', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(page([{id: 87, contactId: 8229, contactIds: [8229], ufCrm71LastName: 'Megapolus', ufCrm71Name: 'Tours'}])).mockResolvedValueOnce(page([{id: 15, contactId: 8229, categoryId: 11}]));
    const prepared = await prepareClientMessage('key', secret, identity, fetcher);
    expect([prepared.payload.user.name, prepared.payload.user.last_name].join(' ')).toBe('Megapolus Tours');
  });
  it('uses an OAuth request and refuses ambiguous or failed delivery', async () => {
    const prepared = await prepareClientMessage('key', secret, identity, crm());
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({result: {SUCCESS: true, DATA: {RESULT: [{SUCCESS: true}]}}})));
    await sendPreparedClientMessage('access-token', prepared, fetcher);
    expect(String(fetcher.mock.calls[0][0])).toBe('https://megapolus.bitrix24.ru/rest/imconnector.send.messages');
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({CONNECTOR: 'megapolus_cabinet', LINE: 17, MESSAGES: [prepared.payload]});
    await expect(sendPreparedClientMessage('access-token', prepared, vi.fn<typeof fetch>().mockRejectedValue(new Error('timeout')))).rejects.toThrow('DELIVERY_UNCERTAIN');
    await expect(sendPreparedClientMessage('access-token', prepared, vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({result: {SUCCESS: true, DATA: {RESULT: [{SUCCESS: false}]}}}))))).rejects.toThrow('DELIVERY_REJECTED');
  });
  it('accepts only authenticated events for this connector and line', () => {
    const external = openLineExternalId(secret, '8229', '15');
    const event = {event: 'ONIMCONNECTORMESSAGEADD', auth: {application_token: 'application-token', member_id: 'portal-member'}, data: {CONNECTOR: 'megapolus_cabinet', LINE: 17, MESSAGES: [{im: {chat_id: 4, message_id: 8}, chat: {id: external}, message: {text: 'Ответ менеджера'}}]}};
    expect(parseManagerMessages(event, 'application-token', 'portal-member')).toEqual([{externalChatId: external, bitrixChatId: '4', bitrixMessageId: '8', text: 'Ответ менеджера'}]);
    expect(() => parseManagerMessages(event, 'wrong-token', 'portal-member')).toThrow('INVALID_EVENT');
    expect(() => parseManagerMessages({...event, data: {...event.data, LINE: 18}}, 'application-token', 'portal-member')).toThrow('INVALID_EVENT');
  });
});
