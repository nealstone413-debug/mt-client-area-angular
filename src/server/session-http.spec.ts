import {createServer, type Server} from 'node:http';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';

vi.mock('@angular/ssr/node', () => ({
  AngularNodeAppEngine: class { handle() { return Promise.resolve(null); } },
  createNodeRequestHandler: (app: unknown) => app,
  isMainModule: () => false,
  writeResponseToNodeResponse: () => undefined,
}));
vi.mock('./openline-connector', () => ({validateVibeOAuthKey: async () => true, validateVibeAppClient: async () => true}));
vi.mock('./openline-oauth', () => ({OpenLineOAuthProvider: class { async getAccessToken() { return 'test-oauth'; } }, readBootstrapIdentity: () => null}));
vi.mock('./openline-store', () => ({OpenLineStore: class { close() { return undefined; } }}));
vi.mock('./openline-chat-service', () => ({OpenLineChatService: class {}}));

describe('CRM-backed client sessions over HTTP', () => {
  const nativeFetch = globalThis.fetch;
  let server: Server;
  let base: string;
  let email = 'first@example.com';
  let firstName = 'Name';
  let lastName = 'Client';
  let sentCode = '';
  let unavailable = false;
  let contactPhone = '+79991234567';
  let accountPhone = '+79991234567';
  let extraPhone: string | null = null;
  let rejectPhoneSms = false;
  let failAfterPhoneSave = false;
  let testDir = '';
  const page = (data: unknown) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));
  const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/v1/mail/messages') {
      sentCode = /\b\d{6}\b/.exec(String(JSON.parse(String(init?.body)).body))?.[0] ?? '';
      return new Response(JSON.stringify({success: true, data: {success: true}}));
    }
    if (url.pathname === '/v1/workflows/start') {
      sentCode = String(JSON.parse(String(init?.body)).parameters.sms_code);
      return new Response(JSON.stringify({success: true, data: {workflowId: 'test'}}));
    }
    if (url.pathname.endsWith('/crm.smartprocess1048.activity.sms.sendconfig')) return Response.json({result: {recipients: [{entityTypeId: 3, entityId: 42, phones: [contactPhone, ...(extraPhone ? [extraPhone] : [])]}], channels: [{id: 'rest', canUse: true, fromList: [{id: 'mango', name: '[MANGO OFFICE] SMS'}]}]}});
    if (url.pathname.endsWith('/crm.smartprocess1048.activity.sms.send')) {
      if (rejectPhoneSms) { rejectPhoneSms = false; return Response.json({error: {code: 'SEND_FAILED'}}, {status: 400}); }
      sentCode = /\b\d{6}\b/.exec(String(JSON.parse(String(init?.body)).fields.body))?.[0] ?? '';
      return Response.json({result: {item: {id: 7}}});
    }
    if (unavailable) return new Response('', {status: 503});
    if (url.pathname === '/v1/items/1048') {
      const match = url.searchParams.get('filter[ufCrm71Email]');
      const account = {id: 87, contactId: 42, contactIds: [42], ufCrm71Email: email, ufCrm71Phone: accountPhone, ufCrm71Name: firstName, ufCrm71LastName: lastName};
      return page(match && match !== email ? [] : [account]);
    }
    if (url.pathname === '/v1/items/1048/87' && init?.method === 'PATCH') {
      const values = JSON.parse(String(init.body));
      email = values.ufCrm71Email ?? email;
      firstName = values.ufCrm71Name ?? firstName;
      lastName = values.ufCrm71LastName ?? lastName;
      accountPhone = values.ufCrm71Phone ?? accountPhone;
      if (values.ufCrm71Phone && failAfterPhoneSave) { failAfterPhoneSave = false; throw new Error('timeout after save'); }
      return new Response(JSON.stringify({success: true}));
    }
    if (url.pathname === '/v1/contacts') {
      const number = url.searchParams.get('filter[phone]');
      return page(!number || [contactPhone, extraPhone].includes(number) ? [{id: 42}] : []);
    }
    if (url.pathname === '/v1/contacts/42') return page({id: 42, fm: [{typeId: 'EMAIL', value: 'contact@example.com'}, {typeId: 'PHONE', value: contactPhone}, ...(extraPhone ? [{typeId: 'PHONE', value: extraPhone}] : [])]});
    if (url.pathname.endsWith('/crm.contact.get')) return Response.json({result: {item: {id: 42, phone: [{id: 1, value: contactPhone, valueTypeId: 'WORK'}, ...(extraPhone ? [{id: 2, value: extraPhone, valueTypeId: 'MOBILE'}] : [])]}}});
    if (url.pathname.endsWith('/crm.contact.addfieldvalue')) { extraPhone = JSON.parse(String(init?.body)).value.value; return Response.json({result: true}); }
    if (url.pathname.endsWith('/crm.contact.deletefieldvalue')) { const value = JSON.parse(String(init?.body)).value; if (extraPhone === value.value && value.valueTypeId === 'MOBILE') extraPhone = null; return Response.json({result: true}); }
    throw new Error(`Unexpected upstream path: ${url.pathname}`);
  });
  const call = (path: string, init?: RequestInit) => nativeFetch(base + path, init);
  const login = async (address: string) => {
    const request = await call('/api/auth/email/request', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: address})});
    const {challengeId} = await request.json() as {challengeId: string};
    expect(sentCode).toMatch(/^\d{6}$/);
    const verify = await call('/api/auth/email/verify', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({challengeId, code: sentCode})});
    expect(verify.status).toBe(200);
    const cookie = verify.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toBeTruthy();
    return cookie!;
  };

  beforeAll(async () => {
    vi.stubEnv('VIBE_API_KEY', 'test-key'); vi.stubEnv('VIBECODE_API_KEY', 'test-app-key');
    vi.stubEnv('VIBE_MAIL_FROM', 'sender@example.com'); vi.stubEnv('VIBE_MAILBOX_ID', '1');
    testDir = mkdtempSync(join(tmpdir(), 'session-http-'));
    vi.stubEnv('OPENLINE_DB_PATH', join(testDir, 'chat.sqlite')); vi.stubEnv('APP_URL', ''); vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('OPENLINE_ENABLED', 'true'); vi.stubEnv('OPENLINE_OAUTH_MODE', 'managed');
    vi.stubEnv('OPENLINE_IDENTITY_SECRET', 'a'.repeat(32)); vi.stubEnv('OPENLINE_APPLICATION_TOKEN', 'test-token'); vi.stubEnv('OPENLINE_MEMBER_ID', 'test-member');
    vi.stubEnv('OPENLINE_BITRIX_CLIENT_ID', 'test-client'); vi.stubEnv('OPENLINE_BITRIX_CLIENT_SECRET', 'test-secret'); vi.stubEnv('OPENLINE_OAUTH_ENCRYPTION_KEY', 'test-key');
    vi.stubGlobal('fetch', mockFetch);
    const {reqHandler} = await import('../server');
    server = createServer(reqHandler as never);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No local server');
    base = `http://127.0.0.1:${address.port}`;
  }, 60_000);
  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (testDir) rmSync(testDir, {recursive: true, force: true});
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  });

  it('blocks changed identity, preserves newer sessions, and distinguishes CRM outage', async () => {
    const oldCookie = await login(email);
    expect((await call('/api/auth/current', {headers: {cookie: oldCookie}})).status).toBe(200);
    unavailable = true;
    expect((await call('/api/customer/bookings/15/contract', {headers: {cookie: oldCookie}})).status).toBe(503);
    unavailable = false;
    expect((await call('/api/auth/current', {headers: {cookie: oldCookie}})).status).toBe(200);
    email = 'new@example.com';
    const newCookie = await login(email);
    expect((await call('/api/auth/current', {headers: {cookie: oldCookie}})).status).toBe(401);
    expect((await call('/api/auth/current', {headers: {cookie: newCookie}})).status).toBe(200);
    expect((await call('/api/customer/bookings/15/chat/messages', {method: 'POST', headers: {cookie: oldCookie, 'content-type': 'application/json'}, body: '{}'})).status).toBe(401);
    const secondCookie = await login(email);
    expect((await call('/api/auth/logout-all', {method: 'POST', headers: {cookie: newCookie}})).status).toBe(200);
    expect((await call('/api/auth/current', {headers: {cookie: newCookie}})).status).toBe(401);
    expect((await call('/api/auth/current', {headers: {cookie: secondCookie}})).status).toBe(401);
    const thirdCookie = await login(email);
    contactPhone = '+79990000000';
    expect((await call('/api/customer/bookings/15/contract', {headers: {cookie: thirdCookie}})).status).toBe(401);
  });

  it('rejects unverified phone changes and rotates all sessions after a confirmed email change', async () => {
    email = 'third@example.com'; contactPhone = '+79991234567';
    const first = await login(email), second = await login(email);
    const denied = await call('/api/customer/profile', {method: 'PUT', headers: {cookie: first, 'content-type': 'application/json'}, body: JSON.stringify({fullName: 'Client Name', phone: '+79990000000', email})});
    expect(denied.status).toBe(400);
    expect(mockFetch.mock.calls.some(([input, init]) => String(input).endsWith('/v1/items/1048/87') && init?.method === 'PATCH')).toBe(false);
    const request = await call('/api/customer/profile/email-code', {method: 'POST', headers: {cookie: first, 'content-type': 'application/json'}, body: JSON.stringify({email: 'final@example.com'})});
    expect(request.status).toBe(200);
    const {challengeId} = await request.json() as {challengeId: string};
    const saved = await call('/api/customer/profile', {method: 'PUT', headers: {cookie: first, 'content-type': 'application/json'}, body: JSON.stringify({fullName: 'Client Name', phone: '+79991234567', email: 'final@example.com', challengeId, code: sentCode})});
    expect(saved.status).toBe(200);
    expect((await saved.json() as {sessionRenewed: boolean}).sessionRenewed).toBe(true);
    const rotated = saved.headers.get('set-cookie')?.split(';')[0];
    expect(rotated).toBeTruthy();
    expect((await call('/api/auth/current', {headers: {cookie: first}})).status).toBe(401);
    expect((await call('/api/auth/current', {headers: {cookie: second}})).status).toBe(401);
    expect((await call('/api/auth/current', {headers: {cookie: rotated!}})).status).toBe(200);
  });
  it('binds an SMS session to the verified contact phone', async () => {
    const methods = await call('/api/auth/methods');
    expect(methods.status).toBe(200);
    expect(await methods.json()).toEqual({phone: true, email: true});
    contactPhone = '+79991234567';
    extraPhone = '+79990000001';
    const request = await call('/api/auth/phone/request', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({phone: '+79991234567'})});
    expect(request.status).toBe(200);
    const {challengeId} = await request.json() as {challengeId: string};
    const verified = await call('/api/auth/phone/verify', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({challengeId, code: sentCode})});
    expect(verified.status).toBe(200);
    const sent = mockFetch.mock.calls.filter(([url]) => String(url).endsWith('/crm.smartprocess1048.activity.sms.send')).at(-1);
    expect(JSON.parse(String(sent?.[1]?.body)).fields.to).toBe('+79991234567');
    const cookie = verified.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toBeTruthy();
    contactPhone = '+79990000000';
    extraPhone = null;
    expect((await call('/api/customer/bookings/15/contract', {headers: {cookie: cookie!}})).status).toBe(401);
  });
  it('confirms a new number, preserves the old contact number, and revokes older sessions', async () => {
    email = 'phone@example.com'; contactPhone = '+79991234567'; accountPhone = contactPhone; extraPhone = null;
    const cookie = await login(email), otherCookie = await login(email);
    const requested = await call('/api/customer/profile/phone-code', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({phone: '+79998887766'})});
    expect(requested.status).toBe(200);
    const challenge = await requested.json() as {operationId: string; challengeId: string};
    expect(extraPhone).toBe('+79998887766');
    expect((await call('/api/auth/current', {headers: {cookie}})).status).toBe(200);
    expect((await call('/api/auth/current', {headers: {cookie: otherCookie}})).status).toBe(503);
    const wrong = await call('/api/customer/profile/phone-confirm', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({...challenge, code: '000000' === sentCode ? '000001' : '000000'})});
    expect(wrong.status).toBe(400);
    expect(accountPhone).toBe('+79991234567');
    const confirmed = await call('/api/customer/profile/phone-confirm', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({...challenge, code: sentCode})});
    expect(confirmed.status).toBe(200);
    expect(accountPhone).toBe('+79998887766');
    expect(contactPhone).toBe('+79991234567');
    expect(extraPhone).toBe('+79998887766');
    const renewed = confirmed.headers.get('set-cookie')?.split(';')[0];
    expect(renewed).toBeTruthy();
    expect((await call('/api/auth/current', {headers: {cookie}})).status).toBe(401);
    expect((await call('/api/auth/current', {headers: {cookie: otherCookie}})).status).toBe(401);
    expect((await call('/api/auth/current', {headers: {cookie: renewed!}})).status).toBe(200);
    const sentBefore = mockFetch.mock.calls.filter(([url]) => String(url).endsWith('/crm.smartprocess1048.activity.sms.send')).length;
    await call('/api/auth/phone/request', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({phone: contactPhone})});
    expect(mockFetch.mock.calls.filter(([url]) => String(url).endsWith('/crm.smartprocess1048.activity.sms.send'))).toHaveLength(sentBefore);
    const loginRequest = await call('/api/auth/phone/request', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({phone: accountPhone})});
    const smsChallenge = await loginRequest.json() as {challengeId: string};
    const lastSms = mockFetch.mock.calls.filter(([url]) => String(url).endsWith('/crm.smartprocess1048.activity.sms.send')).at(-1);
    expect(JSON.parse(String(lastSms?.[1]?.body)).fields.to).toBe(accountPhone);
    const loginResult = await call('/api/auth/phone/verify', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({challengeId: smsChallenge.challengeId, code: sentCode})});
    expect(loginResult.status).toBe(200);
  });
  it('cleans the temporary phone when SMS delivery is rejected', async () => {
    email = 'cleanup@example.com'; contactPhone = '+79991234567'; accountPhone = contactPhone; extraPhone = null;
    const cookie = await login(email); rejectPhoneSms = true;
    const result = await call('/api/customer/profile/phone-code', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({phone: '+79997776655'})});
    expect(result.status).toBe(503);
    expect(extraPhone).toBeNull();
    expect((await call('/api/auth/current', {headers: {cookie}})).status).toBe(200);
  });
  it('cancels the temporary phone without deleting the original contact phone', async () => {
    email = 'cancel@example.com'; contactPhone = '+79991234567'; accountPhone = contactPhone; extraPhone = null;
    const cookie = await login(email);
    const requested = await call('/api/customer/profile/phone-code', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({phone: '+79996665544'})});
    expect(requested.status).toBe(200);
    const challenge = await requested.json() as {operationId: string; challengeId: string};
    const cancelled = await call('/api/customer/profile/phone-cancel', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({operationId: challenge.operationId})});
    expect(cancelled.status).toBe(204);
    expect(extraPhone).toBeNull();
    expect(contactPhone).toBe('+79991234567');
    expect(accountPhone).toBe(contactPhone);
    expect((await call('/api/auth/current', {headers: {cookie}})).status).toBe(200);
  });
  it('resumes safely after the account update times out after saving', async () => {
    email = 'retry@example.com'; contactPhone = '+79991234567'; accountPhone = contactPhone; extraPhone = null;
    const cookie = await login(email);
    const requested = await call('/api/customer/profile/phone-code', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({phone: '+79995554433'})});
    expect(requested.status).toBe(200);
    const challenge = await requested.json() as {operationId: string; challengeId: string};
    failAfterPhoneSave = true;
    const payload = JSON.stringify({...challenge, code: sentCode});
    const first = await call('/api/customer/profile/phone-confirm', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: payload});
    expect(first.status).toBe(503);
    expect(accountPhone).toBe('+79995554433');
    const retry = await call('/api/customer/profile/phone-confirm', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: payload});
    expect(retry.status).toBe(200);
  });
});
