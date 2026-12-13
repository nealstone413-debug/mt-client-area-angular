import {describe, expect, it, vi} from 'vitest';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {OpenLineStore} from './openline-store';
import {OpenLineOAuthProvider, parseOAuthInstallation, readBootstrapIdentity, verifyBootstrapInstallation, verifyInstallationAccess} from './openline-oauth';
const config = {clientId: 'client-id', clientSecret: 'client-secret', encryptionKey: Buffer.alloc(32, 7).toString('base64'), memberId: 'portal-member'};
const initial = {accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: Date.now() - 1000, memberId: 'portal-member'};
const success = {access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600, member_id: 'portal-member', client_endpoint: 'https://megapolus.bitrix24.ru/rest/'};

describe('open line OAuth token storage', () => {
  it('atomically stores the bootstrap identity and token pair only once and encrypts both', async () => {
    const store = new OpenLineStore(':memory:');
    try {
      const oauth = new OpenLineOAuthProvider(store, config);
      const tokens = {...initial, expiresAt: Date.now() + 3600000};
      expect(oauth.initializeBootstrap({tokens, applicationToken: 'app-token'})).toBe(true);
      expect(oauth.initializeBootstrap({tokens, applicationToken: 'different'})).toBe(false);
      expect(store.oauthIdentity()).not.toContain('app-token');
      expect(store.oauthRecord()?.ciphertext).not.toContain('old-refresh');
      expect(readBootstrapIdentity(store, config.encryptionKey)).toEqual({applicationToken: 'app-token', memberId: 'portal-member'});
      expect(() => readBootstrapIdentity(store, Buffer.alloc(32, 8).toString('base64'))).toThrow('OAUTH_CREDENTIALS_INVALID');
      expect(await oauth.getAccessToken()).toBe('old-access');
    } finally { store.close(); }
  });
  it('prevents bootstrap from replacing credentials written by another connection', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openline-bootstrap-'));
    const first = new OpenLineStore(join(dir, 'chat.sqlite'));
    const second = new OpenLineStore(join(dir, 'chat.sqlite'));
    try {
      const tokens = {...initial, expiresAt: Date.now() + 3600000};
      const a = new OpenLineOAuthProvider(first, config), b = new OpenLineOAuthProvider(second, config);
      expect(a.initializeBootstrap({tokens, applicationToken: 'first'})).toBe(true);
      expect(b.initializeBootstrap({tokens, applicationToken: 'second'})).toBe(false);
      expect(readBootstrapIdentity(second, config.encryptionKey)?.applicationToken).toBe('first');
    } finally { first.close(); second.close(); rmSync(dir, {recursive: true, force: true}); }
  });
  it('validates a short-lived bootstrap secret and Bitrix application before accepting initial data', async () => {
    const now = 1800000000000, secret = 'a'.repeat(43);
    const event = {event: 'ONAPPINSTALL', ts: String(now / 1000), auth: {application_token: 'app-token', member_id: 'portal-member', domain: 'megapolus.bitrix24.ru', client_endpoint: 'https://megapolus.bitrix24.ru/rest/', access_token: 'initial-access', refresh_token: 'initial-refresh', expires_in: '3600'}};
    const fake = (client: string) => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({result: {CODE: client}})));
    expect(await verifyBootstrapInstallation(event, secret, secret, now + 60000, 'client-id', fake('client-id'), now)).toMatchObject({applicationToken: 'app-token', tokens: {memberId: 'portal-member'}});
    await expect(verifyBootstrapInstallation(event, 'wrong', secret, now + 60000, 'client-id', fake('client-id'), now)).rejects.toThrow('INVALID_BOOTSTRAP_SECRET');
    await expect(verifyBootstrapInstallation(event, secret, secret, now, 'client-id', fake('client-id'), now)).rejects.toThrow('INVALID_BOOTSTRAP_DEADLINE');
    await expect(verifyBootstrapInstallation(event, secret, secret, now + 60000, 'client-id', fake('other'), now)).rejects.toThrow('INVALID_INSTALL_EVENT');
  });
  it('checks that the installation token belongs to the expected app on the fixed portal', async () => {
    const fake = (body: unknown, status = 200) => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), {status}));
    const valid = fake({result: {CODE: 'client-id'}});
    expect(await verifyInstallationAccess('token', 'client-id', valid)).toBe(true);
    expect(String(valid.mock.calls[0][0])).toBe('https://megapolus.bitrix24.ru/rest/app.info');
    expect(await verifyInstallationAccess('token', 'client-id', fake({result: {CODE: 'other'}}))).toBe(false);
    expect(await verifyInstallationAccess('token', 'client-id', fake({error: 'invalid_token'}, 401))).toBe(false);
    await expect(verifyInstallationAccess('token', 'client-id', fake({error: 'server_error'}, 503))).rejects.toThrow('INSTALL_VERIFICATION_UNAVAILABLE');
    await expect(verifyInstallationAccess('token', 'client-id', vi.fn<typeof fetch>().mockRejectedValue(new Error('timeout')))).rejects.toThrow('INSTALL_VERIFICATION_UNAVAILABLE');
  });
  it('accepts only a fresh installation event for the configured application and portal', () => {
    const now = 1800000000000;
    const event = {event: 'ONAPPINSTALL', ts: String(now / 1000), auth: {application_token: 'app-token', member_id: 'portal-member', domain: 'megapolus.bitrix24.ru', client_endpoint: 'https://megapolus.bitrix24.ru/rest/', access_token: 'initial-access', refresh_token: 'initial-refresh', expires_in: '3600'}};
    expect(parseOAuthInstallation(event, 'app-token', 'portal-member', now)).toEqual({accessToken: 'initial-access', refreshToken: 'initial-refresh', expiresAt: now + 3600000, memberId: 'portal-member'});
    expect(() => parseOAuthInstallation(event, 'wrong-token', 'portal-member', now)).toThrow('INVALID_INSTALL_EVENT');
    expect(() => parseOAuthInstallation(event, 'app-token', 'portal-member', now + 301000)).toThrow('INVALID_INSTALL_EVENT');
  });
  it('encrypts tokens, refreshes once, and persists rotated credentials', async () => {
    const store = new OpenLineStore(':memory:');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(success)));
    const oauth = new OpenLineOAuthProvider(store, config, fetcher);
    expect(oauth.initialize(initial)).toBe(true);
    expect(oauth.initialize(initial)).toBe(false);
    expect(store.oauthRecord()?.ciphertext).not.toContain('old-refresh');
    expect(await Promise.all([oauth.getAccessToken(), oauth.getAccessToken()])).toEqual(['new-access', 'new-access']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await new OpenLineOAuthProvider(store, config, fetcher).getAccessToken()).toBe('new-access');
    expect(store.oauthRecord()?.ciphertext).not.toContain('new-refresh');
    store.close();
  });
  it('does not retry a refresh after an ambiguous failure', async () => {
    const store = new OpenLineStore(':memory:'); const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('timeout'));
    const oauth = new OpenLineOAuthProvider(store, config, fetcher); oauth.initialize(initial);
    await expect(oauth.getAccessToken()).rejects.toThrow('OAUTH_REFRESH_UNAVAILABLE');
    expect(store.oauthRecord()?.state).toBe('uncertain');
    await expect(oauth.getAccessToken()).rejects.toThrow('OAUTH_UNAVAILABLE');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(oauth.initialize({...initial, accessToken: 'reinstalled-access', expiresAt: Date.now() + 3600000})).toBe(true);
    expect(await oauth.getAccessToken()).toBe('reinstalled-access');
    store.close();
  });
  it('prevents simultaneous token rotation across separate database connections', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openline-oauth-'));
    const firstStore = new OpenLineStore(join(dir, 'chat.sqlite'));
    const secondStore = new OpenLineStore(join(dir, 'chat.sqlite'));
    try {
      let release!: (response: Response) => void;
      const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise<Response>(resolve => { release = resolve; }));
      const first = new OpenLineOAuthProvider(firstStore, config, fetcher);
      const second = new OpenLineOAuthProvider(secondStore, config, fetcher);
      first.initialize(initial);
      const rotating = first.getAccessToken();
      await expect(second.getAccessToken()).rejects.toThrow('OAUTH_UNAVAILABLE');
      expect(fetcher).toHaveBeenCalledTimes(1);
      release(new Response(JSON.stringify(success)));
      expect(await rotating).toBe('new-access');
      expect(await second.getAccessToken()).toBe('new-access');
    } finally { firstStore.close(); secondStore.close(); rmSync(dir, {recursive: true, force: true}); }
  });
  it('rejects tokens for a different portal and does not expose secrets in errors', async () => {
    const store = new OpenLineStore(':memory:');
    const oauth = new OpenLineOAuthProvider(store, config, vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({...success, member_id: 'other'}))));
    expect(() => oauth.initialize({...initial, memberId: 'other'})).toThrow('OAUTH_CREDENTIALS_INVALID');
    oauth.initialize(initial);
    await expect(oauth.getAccessToken()).rejects.toThrow('OAUTH_REFRESH_UNAVAILABLE');
    expect(store.oauthRecord()?.state).toBe('uncertain'); store.close();
  });
});
