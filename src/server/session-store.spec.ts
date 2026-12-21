import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {SessionStore} from './session-store';

describe('client sessions', () => {
  it('survives a restart and retains logout and expiry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'portal-sessions-'));
    try {
      const path = join(dir, 'sessions.sqlite');
      const first = new SessionStore(path);
      first.add('active-token', Date.now() + 60_000);
      first.add('expired-token', Date.now() - 1);
      first.close();
      const second = new SessionStore(path);
      expect(second.has('active-token')).toBe(true);
      expect(second.has('expired-token')).toBe(false);
      second.delete('active-token');
      second.close();
      const third = new SessionStore(path);
      expect(third.has('active-token')).toBe(false);
      third.close();
    } finally { rmSync(dir, {recursive: true, force: true}); }
  });
  it('revokes old bindings without deleting a newly authenticated session', () => {
    const store = new SessionStore(':memory:');
    try {
      const expiry = Date.now() + 60_000;
      store.add('old-a', expiry, 'subject-a', 'old');
      store.add('old-b', expiry, 'subject-a', 'old');
      store.add('new', expiry, 'subject-a', 'new');
      store.add('other', expiry, 'subject-b', 'old');
      store.deleteSubjectExceptBinding('subject-a', 'new');
      expect(store.has('old-a')).toBe(false); expect(store.has('old-b')).toBe(false);
      expect(store.binding('new', 'subject-a')).toBe('new');
      expect(store.has('other')).toBe(true);
      store.deleteSubject('subject-a');
      expect(store.has('new')).toBe(false); expect(store.has('other')).toBe(true);
    } finally { store.close(); }
  });
});
