import {createServer, type Server} from 'node:http';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';

vi.mock('@angular/ssr/node', () => ({
  AngularNodeAppEngine: class { handle() { return Promise.resolve(null); } },
  createNodeRequestHandler: (app: unknown) => app,
  isMainModule: () => false,
  writeResponseToNodeResponse: () => undefined,
}));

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
    if (unavailable) return new Response('', {status: 503});
    if (url.pathname === '/v1/items/1048') {
      const match = url.searchParams.get('filter[ufCrm71Email]');
      const account = {id: 87, contactId: 42, contactIds: [42], ufCrm71Email: email, ufCrm71Phone: '+79991234567', ufCrm71Name: firstName, ufCrm71LastName: lastName};
      return page(match && match !== email ? [] : [account]);
    }
    if (url.pathname === '/v1/items/1048/87' && init?.method === 'PATCH') {
      const values = JSON.parse(String(init.body));
      email = values.ufCrm71Email ?? email;
      firstName = values.ufCrm71Name;
      lastName = values.ufCrm71LastName;
      return new Response(JSON.stringify({success: true}));
    }
    if (url.pathname === '/v1/contacts') return page([{id: 42}]);
    if (url.pathname === '/v1/contacts/42') return page({id: 42, fm: [{typeId: 'EMAIL', value: 'contact@example.com'}, {typeId: 'PHONE', value: contactPhone}]});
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
    vi.stubEnv('OPENLINE_DB_PATH', ''); vi.stubEnv('APP_URL', ''); vi.stubEnv('NODE_ENV', 'test');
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
    contactPhone = '+79991234567';
    const request = await call('/api/auth/phone/request', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({phone: '+79991234567'})});
    expect(request.status).toBe(200);
    const {challengeId} = await request.json() as {challengeId: string};
    const verified = await call('/api/auth/phone/verify', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({challengeId, code: sentCode})});
    expect(verified.status).toBe(200);
    const cookie = verified.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toBeTruthy();
    contactPhone = '+79990000000';
    expect((await call('/api/customer/bookings/15/contract', {headers: {cookie: cookie!}})).status).toBe(401);
  });
});
