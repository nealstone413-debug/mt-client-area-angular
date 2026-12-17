import {mkdtempSync, rmSync, statSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {DiagnosticLog} from './diagnostic-log';

const {DatabaseSync} = createRequire(import.meta.url)('node:sqlite');
describe('diagnostic log', () => {
  it('persists bounded metadata with private permissions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'diagnostics-')), path = join(dir, 'log.sqlite');
    try {
      const log = new DiagnosticLog(path);
      log.record({requestId: 'test-id', method: 'GET', route: '/api/customer/bookings/:id', status: 503, durationMs: 1200, reason: 'CRM_UNAVAILABLE'});
      log.close();
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const db = new DatabaseSync(path, {readOnly: true});
      const row = db.prepare('SELECT * FROM request_errors').get();
      expect(row).toMatchObject({route: '/api/customer/bookings/:id', status: 503, reason: 'CRM_UNAVAILABLE'});
      db.close();
    } finally { rmSync(dir, {recursive: true, force: true}); }
  });
});
