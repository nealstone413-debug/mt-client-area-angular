import {createCipheriv, createDecipheriv, randomBytes, timingSafeEqual} from 'node:crypto';
import type {OpenLineStore} from './openline-store';

interface Pair {accessToken: string; refreshToken: string; expiresAt: number; memberId: string}
export interface BootstrapInstallation {tokens: Pair; applicationToken: string}
const isRow = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const validToken = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 8192 && !/[\r\n]/.test(v);
const equalSecret = (value: unknown, secret: string) => {
  if (typeof value !== 'string' || !secret) return false;
  const a = Buffer.from(value), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function parseOAuthInstallation(body: unknown, applicationToken: string, memberId: string, now = Date.now()): Pair {
  if (!isRow(body) || body['event'] !== 'ONAPPINSTALL' || !isRow(body['auth'])) throw new Error('INVALID_INSTALL_EVENT');
  const auth = body['auth'];
  const seconds = Number(auth['expires_in']);
  const timestamp = Number(body['ts']);
  if (!equalSecret(auth['application_token'], applicationToken) || !equalSecret(auth['member_id'], memberId) || auth['domain'] !== 'megapolus.bitrix24.ru' ||
    auth['client_endpoint'] !== 'https://megapolus.bitrix24.ru/rest/' || !validToken(auth['access_token']) || !validToken(auth['refresh_token']) ||
    !Number.isFinite(seconds) || seconds <= 0 || seconds > 86400 || !Number.isFinite(timestamp) || timestamp * 1000 > now + 60000 || timestamp * 1000 < now - 300000) throw new Error('INVALID_INSTALL_EVENT');
  return {accessToken: auth['access_token'], refreshToken: auth['refresh_token'], expiresAt: timestamp * 1000 + seconds * 1000, memberId};
}

/** Confirm the token belongs to this installed app on the fixed portal before accepting it. */
export async function verifyInstallationAccess(accessToken: string, clientId: string, request: typeof fetch = fetch): Promise<boolean> {
  if (!validToken(accessToken) || !clientId) return false;
  try {
    const response = await request('https://megapolus.bitrix24.ru/rest/app.info', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({auth: accessToken}), signal: AbortSignal.timeout(15000), redirect: 'error',
    });
    if (response.status >= 500 || response.status === 429) throw new Error('INSTALL_VERIFICATION_UNAVAILABLE');
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    if (!isRow(payload) || (!isRow(payload['result']) && !payload['error'])) throw new Error('INSTALL_VERIFICATION_UNAVAILABLE');
    return isRow(payload['result']) && payload['result']['CODE'] === clientId;
  } catch { throw new Error('INSTALL_VERIFICATION_UNAVAILABLE'); }
}

/** Preliminary validation only. The caller must enforce one-time use atomically and protect the bootstrap secret. */
export async function verifyBootstrapInstallation(body: unknown, suppliedSecret: string, expectedSecret: string, deadline: number, clientId: string, request: typeof fetch = fetch, now = Date.now()): Promise<BootstrapInstallation> {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(expectedSecret) || !equalSecret(suppliedSecret, expectedSecret)) throw new Error('INVALID_BOOTSTRAP_SECRET');
  if (!Number.isSafeInteger(deadline) || deadline <= now || deadline > now + 3600000) throw new Error('INVALID_BOOTSTRAP_DEADLINE');
  if (!isRow(body) || !isRow(body['auth'])) throw new Error('INVALID_INSTALL_EVENT');
  const auth = body['auth'];
  if (!validToken(auth['application_token']) || !validToken(auth['member_id'])) throw new Error('INVALID_INSTALL_EVENT');
  const applicationToken = auth['application_token'];
  const tokens = parseOAuthInstallation(body, applicationToken, auth['member_id'], now);
  if (!await verifyInstallationAccess(tokens.accessToken, clientId, request)) throw new Error('INVALID_INSTALL_EVENT');
  return {tokens, applicationToken};
}

export function readBootstrapIdentity(store: OpenLineStore, encryptionKey: string): {applicationToken: string; memberId: string} | null {
  const encrypted = store.oauthIdentity();
  if (!encrypted) return null;
  try {
    const key = Buffer.from(encryptionKey, 'base64'), bytes = Buffer.from(encrypted, 'base64');
    if (key.length !== 32 || bytes.length < 29) throw new Error();
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from('megapolus-openline-identity-v1'));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const value: unknown = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
    if (!isRow(value) || !validToken(value['applicationToken']) || !validToken(value['memberId'])) throw new Error();
    return {applicationToken: value['applicationToken'], memberId: value['memberId']};
  } catch { throw new Error('OAUTH_CREDENTIALS_INVALID'); }
}

/** Encrypted credentials are shared through the same durable, transactional database as the chat. */
export class OpenLineOAuthProvider {
  private readonly encryptionKey: Buffer;
  private running: Promise<string> | null = null;
  constructor(private readonly store: OpenLineStore, private readonly options: {clientId: string; clientSecret: string; encryptionKey: string; memberId: string}, private readonly request: typeof fetch = fetch) {
    this.encryptionKey = Buffer.from(options.encryptionKey, 'base64');
    if (!options.clientId || !options.clientSecret || !options.memberId || this.encryptionKey.length !== 32) throw new Error('INVALID_OAUTH_CONFIGURATION');
  }
  private encrypt(value: Pair): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    cipher.setAAD(Buffer.from('megapolus-openline-oauth-v1'));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  }
  private decrypt(value: string): Pair {
    try {
      const bytes = Buffer.from(value, 'base64');
      if (bytes.length < 29) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from('megapolus-openline-oauth-v1'));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const parsed: unknown = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
      if (!isRow(parsed) || !validToken(parsed['accessToken']) || !validToken(parsed['refreshToken']) || typeof parsed['expiresAt'] !== 'number' || !Number.isFinite(parsed['expiresAt']) || parsed['memberId'] !== this.options.memberId) throw new Error();
      return {accessToken: parsed['accessToken'], refreshToken: parsed['refreshToken'], expiresAt: parsed['expiresAt'], memberId: this.options.memberId};
    } catch { throw new Error('OAUTH_CREDENTIALS_INVALID'); }
  }
  /** Call only with an installation payload whose application token and member ID have been verified. */
  initialize(tokens: Pair): boolean {
    if (!validToken(tokens.accessToken) || !validToken(tokens.refreshToken) || tokens.memberId !== this.options.memberId || !Number.isFinite(tokens.expiresAt) || tokens.expiresAt <= 0) throw new Error('OAUTH_CREDENTIALS_INVALID');
    const encrypted = this.encrypt(tokens);
    return this.store.initializeOAuth(encrypted) || this.store.recoverOAuth(encrypted);
  }
  /** Atomically install the identity and token pair once; never overwrites a previous installation. */
  initializeBootstrap(installation: BootstrapInstallation): boolean {
    const {tokens, applicationToken} = installation;
    if (!validToken(applicationToken) || !validToken(tokens.accessToken) || !validToken(tokens.refreshToken) || tokens.memberId !== this.options.memberId || !Number.isFinite(tokens.expiresAt) || tokens.expiresAt <= Date.now()) throw new Error('OAUTH_CREDENTIALS_INVALID');
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    cipher.setAAD(Buffer.from('megapolus-openline-identity-v1'));
    const data = Buffer.concat([cipher.update(JSON.stringify({applicationToken, memberId: tokens.memberId}), 'utf8'), cipher.final()]);
    const identity = Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
    return this.store.bootstrapOAuth(identity, this.encrypt(tokens));
  }
  async getAccessToken(): Promise<string> {
    if (this.running) return this.running;
    this.running = this.getOrRefresh();
    try { return await this.running; } finally { this.running = null; }
  }
  private async getOrRefresh(): Promise<string> {
    const record = this.store.oauthRecord();
    if (!record || record.state !== 'ready') throw new Error('OAUTH_UNAVAILABLE');
    const previous = this.decrypt(record.ciphertext);
    if (previous.expiresAt > Date.now() + 90000) return previous.accessToken;
    if (!this.store.claimOAuthRefresh(record.revision)) throw new Error('OAUTH_REFRESH_BUSY');
    let terminalState: 'uncertain' | 'invalid' = 'uncertain';
    try {
      const url = new URL('https://oauth.bitrix.info/oauth/token/');
      url.search = new URLSearchParams({grant_type: 'refresh_token', client_id: this.options.clientId, client_secret: this.options.clientSecret, refresh_token: previous.refreshToken}).toString();
      const response = await this.request(url, {signal: AbortSignal.timeout(20000), redirect: 'error'});
      let data: unknown;
      try { data = await response.json(); } catch { throw new Error('OAUTH_REFRESH_UNCERTAIN'); }
      if (!response.ok || !isRow(data) || data['error']) {
        if (isRow(data) && data['error'] === 'invalid_grant') terminalState = 'invalid';
        throw new Error('OAUTH_REFRESH_FAILED');
      }
      const seconds = Number(data['expires_in']);
      if (!validToken(data['access_token']) || !validToken(data['refresh_token']) || !Number.isFinite(seconds) || seconds <= 0 || seconds > 86400 || data['member_id'] !== this.options.memberId || data['client_endpoint'] !== 'https://megapolus.bitrix24.ru/rest/') throw new Error('OAUTH_REFRESH_UNCERTAIN');
      const next: Pair = {accessToken: data['access_token'], refreshToken: data['refresh_token'], expiresAt: Date.now() + seconds * 1000, memberId: this.options.memberId};
      this.store.finishOAuthRefresh(record.revision, 'ready', this.encrypt(next));
      return next.accessToken;
    } catch {
      // A timeout may follow a successful token rotation. Do not retry an old refresh token automatically.
      this.store.finishOAuthRefresh(record.revision, terminalState, record.ciphertext);
      throw new Error('OAUTH_REFRESH_UNAVAILABLE');
    }
  }
}
