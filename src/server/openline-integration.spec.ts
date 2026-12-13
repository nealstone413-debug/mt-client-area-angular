import {describe, expect, it, vi} from 'vitest';
import {OpenLineStore} from './openline-store';
import {OpenLineChatService} from './openline-chat-service';
import {OpenLineOAuthProvider, parseOAuthInstallation} from './openline-oauth';
import {openLineExternalId} from './openline-connector';
const secret = 's'.repeat(32), memberId = 'test-member', applicationToken = 'test-application';
const key = Buffer.alloc(32, 9).toString('base64');
const page = (data: unknown[]) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));

describe('chat and OAuth integration with simulated Bitrix24', () => {
  it('verifies installation, rotates credentials, sends once and persists manager reply', async () => {
    const store = new OpenLineStore(':memory:');
    const request = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.hostname === 'oauth.bitrix.info') return new Response(JSON.stringify({access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600, member_id: memberId, client_endpoint: 'https://megapolus.bitrix24.ru/rest/'}));
      if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      if (url.pathname === '/v1/deals') return page([{id: 15, contactId: 8229, categoryId: 11}]);
      if (url.pathname === '/rest/imconnector.send.messages') return new Response(JSON.stringify({result: {SUCCESS: true, DATA: {RESULT: [{SUCCESS: true}]}}}));
      throw new Error('Unexpected request');
    });
    const oauth = new OpenLineOAuthProvider(store, {clientId: 'id', clientSecret: 'secret', encryptionKey: key, memberId}, request);
    const now = Date.now();
    const event = {event: 'ONAPPINSTALL', ts: String(Math.floor(now / 1000)), auth: {application_token: applicationToken, member_id: memberId, domain: 'megapolus.bitrix24.ru', client_endpoint: 'https://megapolus.bitrix24.ru/rest/', access_token: 'initial-access', refresh_token: 'initial-refresh', expires_in: '1'}};
    expect(oauth.initialize(parseOAuthInstallation(event, applicationToken, memberId, now))).toBe(true);
    const service = new OpenLineChatService({apiKey: 'key', identitySecret: secret, applicationToken, memberId}, store, () => oauth.getAccessToken(), request);
    const identity = {accountId: '87', contactId: '8229'}, requestId = 'a7a05b9b-1a94-4ab0-9db5-67c4a1b2c3d4';
    expect((await service.send(identity, '15', requestId, 'Здравствуйте')).status).toBe('sent');
    expect((await service.send(identity, '15', requestId, 'Здравствуйте')).status).toBe('sent');
    const callback = {event: 'ONIMCONNECTORMESSAGEADD', auth: {application_token: applicationToken, member_id: memberId}, data: {CONNECTOR: 'megapolus_cabinet', LINE: 17, MESSAGES: [{im: {chat_id: 4, message_id: 8}, chat: {id: openLineExternalId(secret, '8229', '15')}, message: {text: 'Ответ менеджера'}}]}};
    expect(service.receive(callback)).toBe(1);
    expect(service.receive(callback)).toBe(0);
    expect((await service.list(identity, '15')).map(m => m.text)).toEqual(['Здравствуйте', 'Ответ менеджера']);
    expect(request.mock.calls.filter(c => String(c[0]).includes('imconnector.send.messages'))).toHaveLength(1);
    expect(store.oauthRecord()?.ciphertext).not.toContain('refresh');
    store.close();
  });
});
