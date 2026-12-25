import {describe, expect, it, vi} from 'vitest';
import {OpenLineStore} from './openline-store';
import {OpenLineChatService} from './openline-chat-service';
import {parseChatAttachment} from './chat-attachment';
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
  it('delivers a customer attachment through a temporary signed URL and restricts downloads to its chat', async () => {
    const store = new OpenLineStore(':memory:'), fetcher = mockCrm();
    try {
      const service = new OpenLineChatService({...config, publicBaseUrl: 'https://example.com'}, store, async () => 'token', fetcher);
      const file = parseChatAttachment({name: 'ticket.pdf', data: Buffer.from('%PDF-test').toString('base64')});
      const sent = await service.send(identity, '15', requestId, '', file);
      expect(sent.status).toBe('sent');
      expect(await service.send(identity, '15', requestId, '', file)).toEqual(sent);
      const call = fetcher.mock.calls.find(c => String(c[0]).includes('imconnector.send.messages'))!;
      const payload = JSON.parse(String(call[1]?.body)).MESSAGES[0].message;
      expect(payload.files[0].name).toBe('ticket.pdf');
      const parts = new URL(payload.files[0].url).pathname.split('/');
      expect(service.deliveryAttachment(parts[4], parts[5], parts[6])?.bytes.toString()).toBe('%PDF-test');
      expect(service.deliveryAttachment(parts[4], parts[5], '0'.repeat(64))).toBeNull();
      expect(service.deliveryAttachment(parts[4], '1', parts[6])).toBeNull();
      const fileId = (await service.list(identity, '15'))[0].attachments![0].id;
      expect((await service.attachment(identity, '15', fileId))?.name).toBe('ticket.pdf');
      await expect(service.attachment(identity, '16', fileId)).rejects.toThrow('NOT_FOUND');
      expect((await service.list(identity, '15'))[0].attachments![0].name).toBe('ticket.pdf');
      expect(fetcher.mock.calls.filter(c => String(c[0]).includes('imconnector.send.messages'))).toHaveLength(1);
      const other = parseChatAttachment({name: 'ticket.pdf', data: Buffer.from('%PDF-other').toString('base64')});
      await expect(service.send(identity, '15', requestId, '', other)).rejects.toThrow('IDEMPOTENCY_CONFLICT');
    } finally { store.close(); }
  });
  it('rechecks CRM booking ownership on every attachment download', async () => {
    const store = new OpenLineStore(':memory:'); let owned = true;
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      if (url.pathname === '/v1/deals') return page(owned ? [{id: 15, contactId: 8229, categoryId: 11}] : []);
      if (url.pathname === '/rest/imconnector.send.messages') return new Response(JSON.stringify({result: {SUCCESS: true, DATA: {RESULT: [{SUCCESS: true}]}}}));
      throw new Error('Unexpected request');
    });
    try {
      const service = new OpenLineChatService({...config, publicBaseUrl: 'https://example.com'}, store, async () => 'token', fetcher);
      const file = parseChatAttachment({name: 'ticket.pdf', data: Buffer.from('%PDF-test').toString('base64')});
      const sent = await service.send(identity, '15', requestId, '', file);
      const fileId = (await service.list(identity, '15'))[0].attachments![0].id;
      expect((await service.attachment(identity, '15', fileId))?.name).toBe('ticket.pdf');
      owned = false;
      await expect(service.attachment(identity, '15', fileId)).rejects.toThrow('NOT_FOUND');
    } finally { store.close(); }
  });
  it('sends multiple files in one message, preserves order and deduplicates retries', async () => {
    const store = new OpenLineStore(':memory:'), fetcher = mockCrm();
    try {
      const service = new OpenLineChatService({...config, publicBaseUrl: 'https://example.com'}, store, async () => 'token', fetcher);
      const files = ['a.pdf', 'b.pdf'].map(name => parseChatAttachment({name, data: Buffer.from('%PDF-test').toString('base64')}));
      const result = await service.send(identity, '15', requestId, 'Файлы', files);
      expect(await service.send(identity, '15', requestId, 'Файлы', files)).toEqual(result);
      const call = fetcher.mock.calls.find(c => String(c[0]).includes('imconnector.send.messages'))!;
      const uploaded = JSON.parse(String(call[1]?.body)).MESSAGES[0].message.files;
      expect(uploaded.map((f: {name: string}) => f.name)).toEqual(['a.pdf', 'b.pdf']);
      const messages = await service.list(identity, '15');
      expect(messages[0].attachments?.map(f => f.name)).toEqual(['a.pdf', 'b.pdf']);
      for (const file of messages[0].attachments!) expect((await service.attachment(identity, '15', file.id))?.bytes.toString()).toBe('%PDF-test');
      await expect(service.send(identity, '15', requestId, 'Файлы', [...files].reverse())).rejects.toThrow('IDEMPOTENCY_CONFLICT');
    } finally { store.close(); }
  });
  it('accepts Word and Excel signatures but rejects mismatched extensions', () => {
    const zip = (marker: string) => Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]), Buffer.from('[Content_Types].xml' + marker)]).toString('base64');
    expect(parseChatAttachment({name: 'a.docx', data: zip('word/document.xml')}).type).toContain('wordprocessingml');
    expect(parseChatAttachment({name: 'a.xlsx', data: zip('xl/workbook.xml')}).type).toContain('spreadsheetml');
    expect(parseChatAttachment({name: 'a.xls', data: Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]).toString('base64')}).type).toBe('application/vnd.ms-excel');
    expect(() => parseChatAttachment({name: 'a.xlsx', data: zip('word/document.xml')})).toThrow('INVALID_ATTACHMENT');
  });
  it('rejects invalid and oversized attachments', () => {
    expect(() => parseChatAttachment({name: 'x.pdf', data: Buffer.from('<script>').toString('base64')})).toThrow('INVALID_ATTACHMENT');
    expect(() => parseChatAttachment({name: 'x.pdf', data: Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64')})).toThrow('INVALID_ATTACHMENT');
    expect(() => parseChatAttachment({name: 'x.pdf', data: '!!'})).toThrow('INVALID_ATTACHMENT');
  });
  it('recovers manager files from the authenticated chat history and authorizes their download', async () => {
    const store = new OpenLineStore(':memory:');
    const external = openLineExternalId(config.identitySecret, '8229', '15');
    store.reserve({externalId: external, ...identity, bookingId: '15', requestId, text: 'Вопрос'});
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      if (url.pathname === '/v1/deals') return page([{id: 15, contactId: 8229, categoryId: 11}]);
      if (url.pathname === '/v1/openlines/sessions/history') return new Response(JSON.stringify({success: true, data: {chatId: 4,
        users: [{id: 1, connector: false, type: 'user'}],
        messages: [{id: 8, chatId: 4, senderId: 1, text: '', date: '2026-12-13T12:00:00Z', params: {fileId: [92, 93]}}],
        files: [{id: 92, chatId: 4, authorId: 1, status: 'done', name: 'ticket.pdf'}, {id: 93, chatId: 5, authorId: 1, status: 'done', name: 'private.pdf'}]}}));
      if (url.pathname === '/v1/files/92/download') return new Response('%PDF-ticket');
      throw new Error('Unexpected request');
    });
    try {
      const service = new OpenLineChatService(config, store, async () => 'token', fetcher);
      const event = {event: 'ONIMCONNECTORMESSAGEADD', auth: {application_token: 'app-token', member_id: 'member'}, data: {CONNECTOR: 'megapolus_cabinet', LINE: '17', MESSAGES: [{im: {chat_id: '4', message_id: '8'}, chat: {id: external}, message: {text: '', files: [{id: '92'}]}}]}};
      expect(service.receive(event)).toBe(1);
      await vi.waitFor(() => expect(store.list(external, '87', '8229', '15').find(m => m.sender === 'manager')?.attachments).toHaveLength(1));
      const message = store.list(external, '87', '8229', '15').find(m => m.sender === 'manager')!;
      expect(message.attachmentsPending).toBeUndefined();
      expect(message.attachments?.[0].name).toBe('ticket.pdf');
      const fileId = message.attachments![0].id;
      expect((await service.attachment(identity, '15', fileId))?.bytes.toString()).toBe('%PDF-ticket');
      expect(store.managerAttachment(fileId, openLineExternalId(config.identitySecret, '8229', '16'))).toBeNull();
      await expect(service.attachment(identity, '16', fileId)).rejects.toThrow('NOT_FOUND');
    } finally { store.close(); }
  });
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
  it('notifies subscribers immediately on client send, manager callback, and history recovery', async () => {
    const store = new OpenLineStore(':memory:');
    const external = openLineExternalId(config.identitySecret, '8229', '15');
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      if (url.pathname === '/v1/deals') return page([{id: 15, contactId: 8229, categoryId: 11}]);
      if (url.pathname === '/rest/imconnector.send.messages') return new Response(JSON.stringify({result: {SUCCESS: true, DATA: {RESULT: [{SUCCESS: true, session: {CHAT_ID: '4'}}]}}}));
      if (url.pathname === '/rest/imopenlines.dialog.get') return new Response(JSON.stringify({result: {}}));
      if (url.pathname === '/v1/openlines/sessions/history') return new Response(JSON.stringify({success: true, data: {chatId: 4,
        users: [{id: 1, connector: false, type: 'user'}],
        messages: [{id: 20, chatId: 4, senderId: 1, text: 'Восстановленное сообщение', date: new Date(Date.now() + 60_000).toISOString()}]}}));
      throw new Error('Unexpected request');
    });
    try {
      const service = new OpenLineChatService(config, store, async () => 'oauth-token', fetcher);
      const listener = vi.fn();
      const unsubscribe = service.subscribe(external, listener);
      expect(unsubscribe).not.toBeNull();

      await service.send(identity, '15', requestId, 'Привет');
      expect(listener).toHaveBeenCalledTimes(2); // reserve + finish

      const event = {event: 'ONIMCONNECTORMESSAGEADD', auth: {application_token: 'app-token', member_id: 'member'}, data: {CONNECTOR: 'megapolus_cabinet', LINE: '17', MESSAGES: [{im: {chat_id: '4', message_id: '8'}, chat: {id: external}, message: {text: 'Ответ'}}]}};
      service.receive(event);
      expect(listener).toHaveBeenCalledTimes(3);

      service.triggerReconcile(external);
      await vi.waitFor(() => expect(listener.mock.calls.length).toBeGreaterThanOrEqual(4));
      expect(service.readCachedSnapshot(identity, '15').messages.map(m => m.text)).toEqual(['Привет', 'Ответ', 'Восстановленное сообщение']);

      unsubscribe?.();
    } finally { store.close(); }
  });
  it('deduplicates ownership checks and caches empty manager lookups across snapshots', async () => {
    const store = new OpenLineStore(':memory:');
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 8229, contactIds: [8229]}]);
      if (url.pathname === '/v1/deals') return page([{id: 15, contactId: 8229, categoryId: 11}]);
      if (url.pathname === '/rest/imopenlines.dialog.get') return new Response(JSON.stringify({result: {}}));
      throw new Error('Unexpected request');
    });
    try {
      const service = new OpenLineChatService(config, store, async () => 'oauth-token', fetcher);
      const first = await service.snapshot(identity, '15');
      const second = await service.snapshot(identity, '15');
      expect(first.manager).toBeNull();
      expect(second.manager).toBeNull();
      expect(fetcher.mock.calls.filter(c => String(c[0]).includes('/v1/items/1048'))).toHaveLength(1);
      expect(fetcher.mock.calls.filter(c => String(c[0]).includes('/v1/deals'))).toHaveLength(1);
      expect(fetcher.mock.calls.filter(c => String(c[0]).includes('imopenlines.dialog.get'))).toHaveLength(1);
      await expect(service.snapshot(identity, '999')).rejects.toThrow('NOT_FOUND');
    } finally { store.close(); }
  });
  it('notifies an open chat when a manager accepts it without sending a message', async () => {
    const store = new OpenLineStore(':memory:');
    const external = openLineExternalId(config.identitySecret, '8229', '15');
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    let owner: number | null = null;
    const photo = Buffer.from([0xff, 0xd8, 0xff, 0x01]);
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/rest/imopenlines.dialog.get') return new Response(JSON.stringify({result: {owner}}));
      if (url.pathname === '/v1/users/7') return new Response(JSON.stringify({success: true, data: {id: 7, name: 'Анна', lastName: 'Иванова', personalPhoto: 'https://cdn-ru.bitrix24.ru/b123/photo.jpg'}}));
      if (url.hostname === 'cdn-ru.bitrix24.ru') return new Response(photo);
      throw new Error('Unexpected request');
    });
    try {
      const service = new OpenLineChatService(config, store, async () => 'token', fetcher);
      const listener = vi.fn();
      const unsubscribe = service.subscribe(external, listener);
      service.triggerManagerRefresh(external);
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(service.readCachedSnapshot(identity, '15').manager).toBeNull();
      owner = 7;
      now += 5_001;
      service.triggerManagerRefresh(external);
      await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
      expect(service.readCachedSnapshot(identity, '15').manager).toEqual({fullName: 'Анна Иванова', position: '', photoUrl: `data:image/jpeg;base64,${photo.toString('base64')}`});
      now += 5_001;
      service.triggerManagerRefresh(external);
      await vi.waitFor(() => expect(fetcher.mock.calls.filter(c => String(c[0]).includes('imopenlines.dialog.get'))).toHaveLength(3));
      expect(fetcher.mock.calls.filter(c => String(c[0]).includes('/v1/users/7'))).toHaveLength(1);
      expect(fetcher.mock.calls.filter(c => String(c[0]).includes('cdn-ru.bitrix24.ru'))).toHaveLength(1);
      unsubscribe?.();
    } finally { clock.mockRestore(); store.close(); }
  });
});
