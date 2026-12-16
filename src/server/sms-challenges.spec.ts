import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {SmsChallenges} from './sms-challenges';

describe('persistent SMS challenges', () => {
  it('retains codes, attempts and request limits across restarts without storing plaintext', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sms-otp-'));
    const path = join(dir, 'sms.sqlite');
    const identity = JSON.stringify({phone: '+79991234567', identity: {accountId: '87', contactId: '42'}});
    let code = '';
    try {
      let store = new SmsChallenges(path, 'test-secret');
      const id = await store.issue(identity, 'ip', async value => { code = value; });
      expect(store.verify(id, 'abcdef')).toBeNull();
      store.close();
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(readFileSync(path).includes(Buffer.from('+79991234567'))).toBe(false);
      expect(readFileSync(path).includes(Buffer.from(code))).toBe(false);
      store = new SmsChallenges(path, 'test-secret');
      expect(store.verify(id, code)).toBe(identity);
      expect(store.verify(id, code)).toBeNull();
      for (let i = 0; i < 2; i++) await store.issue(identity, 'ip', async () => undefined);
      store.close();
      store = new SmsChallenges(path, 'test-secret');
      await expect(store.issue(identity, 'ip', async () => undefined)).rejects.toThrow('RATE_LIMITED');
      store.close();
    } finally { rmSync(dir, {recursive: true, force: true}); }
  });

  it('enforces five attempts even across restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sms-attempt-')), path = join(dir, 'db');
    try {
      let code = '', store = new SmsChallenges(path, 'secret');
      const id = await store.issue('identity', 'ip', async value => { code = value; });
      const wrong = code === '000000' ? '000001' : '000000';
      for (let i = 0; i < 3; i++) expect(store.verify(id, wrong)).toBeNull();
      store.close(); store = new SmsChallenges(path, 'secret');
      expect(store.verify(id, wrong)).toBeNull();
      expect(store.verify(id, wrong)).toBeNull();
      expect(store.verify(id, code)).toBeNull();
      store.close();
    } finally { rmSync(dir, {recursive: true, force: true}); }
  });
});
