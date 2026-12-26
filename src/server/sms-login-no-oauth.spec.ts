import {createServer, type Server} from 'node:http';
import {afterAll, beforeAll, expect, it, vi} from 'vitest';

vi.mock('@angular/ssr/node', () => ({AngularNodeAppEngine: class { handle() { return Promise.resolve(null); } }, createNodeRequestHandler: (app: unknown) => app, isMainModule: () => false, writeResponseToNodeResponse: () => undefined}));

let server: Server;
let base: string;
const nativeFetch = globalThis.fetch;
const page = (data: unknown) => Response.json({success: true, data, meta: {hasMore: false}});
const request = vi.fn<typeof fetch>(async input => {
  const url = new URL(String(input));
  if (url.pathname === '/v1/contacts') return page([{id: 42}]);
  if (url.pathname === '/v1/contacts/42') return page({id: 42, fm: [{typeId: 'PHONE', value: '+79991234567'}, {typeId: 'PHONE', value: '+79990000000'}]});
  if (url.pathname === '/v1/items/1048') return page([{id: 87, contactId: 42, contactIds: [42], ufCrm71Phone: '+79991234567'}]);
  throw new Error('Unexpected upstream request');
});
beforeAll(async () => {
  vi.stubEnv('VIBE_API_KEY', 'test-key'); vi.stubEnv('OPENLINE_ENABLED', 'false'); vi.stubEnv('OPENLINE_DB_PATH', ''); vi.stubEnv('NODE_ENV', 'test');
  vi.stubGlobal('fetch', request);
  const {reqHandler} = await import('../server');
  server = createServer(reqHandler as never);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test address');
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
});
it('does not send a login code through an unaddressed workflow when OAuth is unavailable', async () => {
  const response = await nativeFetch(`${base}/api/auth/phone/request`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({phone: '+79991234567'})});
  expect(response.status).toBe(200);
  expect((await response.json() as {challengeId: string}).challengeId).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(request.mock.calls.some(([url]) => String(url).includes('/workflows/start'))).toBe(false);
});

it('reports phone login unavailable when OAuth is not configured', async () => {
  const response = await nativeFetch(`${base}/api/auth/methods`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({phone: false, email: false});
});
