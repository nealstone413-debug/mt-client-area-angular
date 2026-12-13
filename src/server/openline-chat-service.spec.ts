import {describe, expect, it, vi} from 'vitest';
import {OpenLineStore} from './openline-store';
import {OpenLineChatService} from './openline-chat-service';
import {openLineExternalId} from './openline-connector';
const config = {apiKey: 'key', identitySecret: 's'.repeat(32), applicationToken: 'app-token', memberId: 'member'};
const identity = {accountId: '87', contactId: '8229'};
const requestId = 'a7a05b9b-1a94-4ab0-9db5-67c4a1b2c3d4';
const page = (data: unknown[]) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));
function mockCrm(fail = false) {
  return vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
    if (url.pathname === '/v1/deals') return page([{id: 15, contactId: 8229, categoryId: 11}]);
    if (url.pathname === '/rest/imconnector.send.messages') {
      if (fail) throw new Error('timeout');
      return new Response(JSON.stringify({result: {SUCCESS: true, DATA: {RESULT: [{SUCCESS: true}]}}}));
    }
    throw new Error('Unexpected request');
  });
}

describe('open line chat service', () => {
  it('recovers missed manager replies without importing client or system messages', async () => {
    const store = new OpenLineStore(':memory:');
    const external = openLineExternalId(config.identitySecret, '8229', '15');
    store.reserve({externalId: external, ...identity, bookingId: '15', requestId, text: 'Текст'});
    store.recordManagerMessages([{externalChatId: external, bitrixChatId: '4', bitrixMessageId: '8', text: 'Сохранённый ответ'}]);
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      if (url.pathname === '/v1/deals') return page([{id: 15, contactId: 8229, categoryId: 11}]);
      if (url.pathname === '/v1/openlines/sessions/history') return new Response(JSON.stringify({success: true, data: {chatId: 4,
        users: [{id: 1, connector: false, type: 'user'}, {id: 2, connector: true, type: 'extranet'}], messages: [
          {id: 8, chatId: 4, senderId: 1, text: 'Другое представление', date: '2026-12-13T12:00:00Z'},
          {id: 9, chatId: 4, senderId: 1, text: 'Пропущенный ответ', date: '2026-12-13T12:01:00Z'},
          {id: 10, chatId: 4, senderId: 2, text: 'Клиент', date: '2026-12-13T12:02:00Z'},
          {id: 11, chatId: 4, senderId: 0, text: 'Система', date: '2026-12-13T12:03:00Z'},
        ]}}));
      throw new Error('Unexpected request');
    });
    try {
      const service = new OpenLineChatService(config, store, async () => 'token', fetcher);
      await service.list(identity, '15');
      await vi.waitFor(() => expect(store.list(external, '87', '8229', '15').some(message => message.text === 'Пропущенный ответ')).toBe(true));
      const messages = store.list(external, '87', '8229', '15');
      expect(messages.filter(message => message.sender === 'manager')).toHaveLength(2);
      expect(messages.some(message => message.text === 'Клиент' || message.text === 'Система')).toBe(false);
      expect(store.recordManagerMessages([{externalChatId: external, bitrixChatId: '4', bitrixMessageId: '9', text: '[b]Менеджер:[/b] [br]Пропущенный ответ'}])).toBe(0);
      expect(store.list(external, '87', '8229', '15').filter(message => message.sender === 'manager')).toHaveLength(2);
      expect(() => store.recordManagerMessages([{externalChatId: external, bitrixChatId: '4', bitrixMessageId: '9', text: 'Другое'}])).toThrow('EVENT_ID_CONFLICT');
    } finally { store.close(); }
  });
  it('rejects a history response for a different Bitrix chat', async () => {
    const store = new OpenLineStore(':memory:');
    const external = openLineExternalId(config.identitySecret, '8229', '15');
    store.reserve({externalId: external, ...identity, bookingId: '15', requestId, text: 'Текст'});
    store.rememberBitrixChat(external, '4');
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      if (url.pathname === '/v1/deals') return page([{id: 15, contactId: 8229, categoryId: 11}]);
      if (url.pathname === '/v1/openlines/sessions/history') return new Response(JSON.stringify({success: true, data: {chatId: 5, users: [{id: 1, connector: false, type: 'user'}], messages: [{id: 9, chatId: 5, senderId: 1, text: 'Чужая переписка', date: '2026-12-13T12:00:00Z'}]}}));
      throw new Error('Unexpected request');
    });
    try {
      const service = new OpenLineChatService(config, store, async () => 'token', fetcher);
      await service.list(identity, '15');
      await vi.waitFor(() => expect(fetcher.mock.calls.some(call => String(call[0]).includes('/sessions/history'))).toBe(true));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(store.list(external, '87', '8229', '15').filter(message => message.sender === 'manager')).toHaveLength(0);
    } finally { store.close(); }
  });
  it('creates a short-lived signed avatar URL without exposing client identifiers', async () => {
    const store = new OpenLineStore(':memory:'), fetcher = mockCrm();
    try {
      const service = new OpenLineChatService({...config, publicBaseUrl: 'https://example.com'}, store, async () => 'oauth-token', fetcher);
      expect((await service.send(identity, '15', requestId, 'Текст')).status).toBe('sent');
      const call = fetcher.mock.calls.find(c => String(c[0]).includes('imconnector.send.messages'))!;
      const url = new URL(JSON.parse(String(call[1]?.body)).MESSAGES[0].user.picture.url);
      expect(url.origin).toBe('https://example.com');
      expect(url.pathname).not.toContain('8229');
      const parts = url.pathname.split('/');
      expect(await service.avatar(parts[4], '1', parts[6])).toBeNull();
      expect(await service.avatar(parts[4], parts[5], '0'.repeat(64))).toBeNull();
    } finally { store.close(); }
  });
  it('persists both sides once, returns only messages for an owned booking', async () => {
    const store = new OpenLineStore(':memory:'); const fetcher = mockCrm();
    const service = new OpenLineChatService(config, store, async () => 'oauth-token', fetcher);
    const first = await service.send(identity, '15', requestId, 'Здравствуйте');
    expect(first.status).toBe('sent');
    expect(await service.send(identity, '15', requestId, 'Здравствуйте')).toEqual(first);
    expect(fetcher.mock.calls.filter(c => String(c[0]).includes('imconnector.send.messages'))).toHaveLength(1);
    const event = {event: 'ONIMCONNECTORMESSAGEADD', auth: {application_token: 'app-token', member_id: 'member'}, data: {CONNECTOR: 'megapolus_cabinet', LINE: '17', MESSAGES: [{im: {chat_id: '4', message_id: '8'}, chat: {id: openLineExternalId(config.identitySecret, '8229', '15')}, message: {text: 'Ответ'}}]}};
    expect(service.receive(event)).toBe(1); expect(service.receive(event)).toBe(0);
    expect((await service.list(identity, '15')).map(m => m.text)).toEqual(['Здравствуйте', 'Ответ']);
    await expect(service.list(identity, '16')).rejects.toThrow('NOT_FOUND');
    store.close();
  });
  it('does not resend a message after an ambiguous timeout', async () => {
    const store = new OpenLineStore(':memory:'); const fetcher = mockCrm(true);
    const service = new OpenLineChatService(config, store, async () => 'oauth-token', fetcher);
    expect((await service.send(identity, '15', requestId, 'Текст')).status).toBe('uncertain');
    expect((await service.send(identity, '15', requestId, 'Текст')).status).toBe('uncertain');
    expect(fetcher.mock.calls.filter(c => String(c[0]).includes('imconnector.send.messages'))).toHaveLength(1);
    store.close();
  });
});
