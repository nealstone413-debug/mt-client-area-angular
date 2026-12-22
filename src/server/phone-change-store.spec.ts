import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {PhoneChangeStore} from './phone-change-store';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true}); });
const example = {id: 'abcdefghijklmnopqrstuv', accountId: '87', contactId: '8229', phone: '+79991234567', valueTypeId: 'MOBILE', expiresAt: 500};

describe('phone change cleanup journal', () => {
  it('survives restart and retains expired work until it is explicitly removed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'phone-change-')); dirs.push(dir);
    const path = join(dir, 'journal.db');
    const first = new PhoneChangeStore(path, 'test-secret');
    first.reserve(example);
    expect(first.markAdded(example.id, 123)).toBe(true);
    first.close();
    expect(readFileSync(path).includes(Buffer.from(example.phone))).toBe(false);
    const restored = new PhoneChangeStore(path, 'test-secret');
    expect(restored.due(499)).toEqual([]);
    expect(restored.due(500)).toEqual([{...example, state: 'added', crmValueId: 123}]);
    expect(restored.due(600)).toHaveLength(1);
    restored.remove(example.id);
    expect(restored.due(600)).toEqual([]);
    restored.close();
  });
  it('allows only one pending operation per contact and enforces state transitions', () => {
    const store = new PhoneChangeStore(':memory:', 'test-secret');
    store.reserve(example);
    expect(() => store.reserve({...example, id: 'anotherabcdefghijklmn'})).toThrow('PHONE_CHANGE_ALREADY_PENDING');
    expect(store.transition(example.id, 'reserved', 'cleanup')).toBe(true);
    expect(store.markAdded(example.id, 123)).toBe(false);
    expect(() => store.transition(example.id, 'cleanup', 'added')).toThrow('INVALID_PHONE_CHANGE_TRANSITION');
    expect(store.due(1)).toHaveLength(1);
    store.close();
  });
  it('fails closed when opened with the wrong secret', () => {
    const dir = mkdtempSync(join(tmpdir(), 'phone-change-')); dirs.push(dir);
    const path = join(dir, 'journal.db');
    const first = new PhoneChangeStore(path, 'secret-one'); first.reserve(example); first.close();
    const second = new PhoneChangeStore(path, 'secret-two');
    expect(() => second.get(example.id)).toThrow('PHONE_CHANGE_STORAGE_CORRUPT');
    second.close();
  });
});
