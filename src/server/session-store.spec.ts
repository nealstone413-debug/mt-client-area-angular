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
});
