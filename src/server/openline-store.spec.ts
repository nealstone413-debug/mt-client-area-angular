import {afterEach, describe, expect, it, vi} from 'vitest';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {OpenLineStore} from './openline-store';
import {openLineExternalId} from './openline-connector';

const dirs: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const path of dirs.splice(0)) rmSync(path, {recursive: true, force: true}); });
const externalId = openLineExternalId('s'.repeat(32), '8229', '15');
const input = {externalId, accountId: '87', contactId: '8229', bookingId: '15', requestId: 'a7a05b9b-1a94-4ab0-9db5-67c4a1b2c3d4', text: 'Здравствуйте'};
const reply = {externalChatId: externalId, bitrixChatId: '12', bitrixMessageId: '34', text: 'Ответ менеджера'};

describe('persistent open line store', () => {
  it('selects only visible manager messages belonging to the authorised booking', () => {
    const db = new OpenLineStore(':memory:');
    try {
      const sent = db.reserve(input); db.recordManagerMessages([reply]);
      const manager = db.list(externalId, '87', '8229', '15').find(m => m.sender === 'manager')!;
      expect(db.pendingReceipts(externalId, '88', '8229', '15', [manager.id])).toEqual([]);
      expect(db.pendingReceipts(externalId, '87', '8229', '15', [sent.id, manager.id])).toEqual([{id: manager.id, chatId: '12', messageId: '34'}]);
      db.confirmReceipts([manager.id]);
      expect(db.pendingReceipts(externalId, '87', '8229', '15', [manager.id])).toEqual([]);
    } finally { db.close(); }
  });
  it('preserves messages across restarts and isolates accounts and bookings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openline-test-')); dirs.push(dir);
    const path = join(dir, 'messages.sqlite');
    let db = new OpenLineStore(path);
    const sent = db.reserve(input); db.finish(sent.id, 'sent');
    expect(db.recordManagerMessages([reply])).toBe(1);
    db.close(); db = new OpenLineStore(path);
    expect(db.list(externalId, '87', '8229', '15').map(v => [v.sender, v.status])).toEqual([['client', 'sent'], ['manager', 'received']]);
    expect(db.list(externalId, '88', '8229', '15')).toEqual([]);
    expect(db.list(externalId, '87', '8229', '16')).toEqual([]);
    db.close();
  });
  it('makes retries and callback replays idempotent without concealing conflicts', () => {
    const db = new OpenLineStore(':memory:');
    const first = db.reserve(input);
    expect(db.reserve(input)).toEqual({id: first.id, status: 'sending', created: false});
    expect(() => db.reserve({...input, text: 'Другое'})).toThrow('IDEMPOTENCY_CONFLICT');
    expect(db.recordManagerMessages([reply])).toBe(1);
    expect(db.recordManagerMessages([reply])).toBe(0);
    expect(() => db.recordManagerMessages([{...reply, text: 'Другое'}])).toThrow('EVENT_ID_CONFLICT');
    db.finish(first.id, 'uncertain');
    expect(db.reserve(input).status).toBe('uncertain');
    db.close();
  });
  it('rejects unknown chats and rolls back a batch with invalid entries', () => {
    const db = new OpenLineStore(':memory:'); db.reserve(input);
    const unknown = {...reply, externalChatId: openLineExternalId('s'.repeat(32), '8229', '16'), bitrixMessageId: '35'};
    expect(() => db.recordManagerMessages([reply, unknown])).toThrow('UNKNOWN_CHAT');
    expect(db.list(externalId, '87', '8229', '15')).toHaveLength(1);
    db.close();
  });
  it('marks an abandoned send as uncertain without retrying it', () => {
    vi.useFakeTimers();
    const db = new OpenLineStore(':memory:');
    const first = db.reserve(input);
    vi.advanceTimersByTime(121000);
    expect(db.list(externalId, '87', '8229', '15')[0].status).toBe('uncertain');
    expect(db.reserve(input)).toEqual({id: first.id, status: 'uncertain', created: false});
    db.close();
  });
});
