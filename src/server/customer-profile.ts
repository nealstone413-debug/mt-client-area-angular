import {createHash} from 'node:crypto';

type Row = Record<string, unknown>;
const root = 'https://vibecode.bitrix24.tech';
const field = 'ufCrm71Photo';
const clean = (v: unknown) => typeof v === 'string' ? v.trim() : '';

async function call(apiKey: string, url: URL | string, init: RequestInit, request: typeof fetch): Promise<Response> {
  const response = await request(url, {...init, headers: {...init.headers, 'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(15000), redirect: 'error'});
  if (!response.ok) throw new Error('CRM_UNAVAILABLE');
  return response;
}

export async function readCustomerProfile(apiKey: string, accountId: string, contactId: string, request: typeof fetch = fetch): Promise<{fullName: string; phone: string; email: string; photoId: string | null}> {
  if (!apiKey || !/^[1-9]\d*$/.test(accountId) || !/^[1-9]\d*$/.test(contactId)) throw new Error('INVALID_IDENTITY');
  const url = new URL(`${root}/v1/items/1048`);
  for (const [k,v] of Object.entries({'filter[id]': accountId, select: 'id,contactId,contactIds,ufCrm71Name,ufCrm71LastName,ufCrm71Phone,ufCrm71Email,ufCrm71Photo', limit: '2'})) url.searchParams.set(k,v);
  const payload: unknown = await (await call(apiKey,url,{},request)).json();
  if (typeof payload !== 'object' || !payload || !('success' in payload) || payload.success !== true || !('data' in payload) || !Array.isArray(payload.data) || payload.data.length !== 1 || !('meta' in payload) || typeof payload.meta !== 'object' || !payload.meta || !('hasMore' in payload.meta) || payload.meta.hasMore !== false) throw new Error('ACCOUNT_UNAVAILABLE');
  const a = payload.data[0] as Row;
  if (!a || String(a['id']) !== accountId) throw new Error('ACCOUNT_UNAVAILABLE');
  const ids = [a['contactId'], ...(Array.isArray(a['contactIds']) ? a['contactIds'] : [])].filter(Boolean).map(String);
  if (new Set(ids).size !== 1 || ids[0] !== contactId) throw new Error('ACCOUNT_UNAVAILABLE');
  const rawPhoto = a[field];
  const id = typeof rawPhoto === 'object' && rawPhoto !== null && 'id' in rawPhoto ? String(rawPhoto.id) : '';
  return {fullName: [clean(a['ufCrm71LastName']),clean(a['ufCrm71Name'])].filter(Boolean).join(' '), phone: clean(a['ufCrm71Phone']), email: clean(a['ufCrm71Email']), photoId: /^[1-9]\d*$/.test(id) ? id : null};
}

export async function readCustomerAvatar(apiKey: string, accountId: string, contactId: string, request: typeof fetch = fetch): Promise<{bytes: Buffer; type: string} | null> {
  const profile = await readCustomerProfile(apiKey,accountId,contactId,request);
  if (!profile.photoId) return null;
  const response = await call(apiKey,`${root}/v1/items/1048/${accountId}/files/${field}/${profile.photoId}/download`,{},request);
  if (Number(response.headers.get('content-length')) > 2_000_000) throw new Error('INVALID_AVATAR');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('INVALID_AVATAR');
  const chunks: Uint8Array[] = []; let length = 0;
  try { while (true) { const result = await reader.read(); if (result.done) break; length += result.value.length; if (length > 2_000_000) throw new Error('INVALID_AVATAR'); chunks.push(result.value); } }
  finally { await reader.cancel().catch(() => undefined); }
  const bytes = Buffer.concat(chunks);
  const type = bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])) ? 'image/jpeg' :
    bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' :
    bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WEBP' ? 'image/webp' : '';
  if (!type) throw new Error('INVALID_AVATAR');
  return {bytes, type};
}

export async function updateCustomerProfile(apiKey: string, accountId: string, contactId: string, input: {fullName: string; phone: string; avatar?: string | null; email?: string}, request: typeof fetch = fetch): Promise<void> {
  await readCustomerProfile(apiKey,accountId,contactId,request);
  const parts = input.fullName.trim().split(/\s+/); const fields: Row = {ufCrm71LastName: parts.shift(), ufCrm71Name: parts.join(' '), ufCrm71Phone: input.phone.trim()};
  if (input.email !== undefined) fields['ufCrm71Email'] = input.email.trim();
  let original: Buffer | null = null;
  if (typeof input.avatar === 'string') {
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input.avatar);
    if (!m) throw new Error('INVALID_AVATAR');
    const bytes = Buffer.from(m[2], 'base64');
    if (!bytes.length || bytes.length > 300000 || bytes.toString('base64') !== m[2]) throw new Error('INVALID_AVATAR');
    const valid = m[1] === 'jpeg' ? bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])) : m[1] === 'png' ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WEBP';
    if (!valid) throw new Error('INVALID_AVATAR');
    original = bytes; fields[field] = [`avatar.${m[1] === 'jpeg' ? 'jpg' : m[1]}`,m[2]];
  } else if (input.avatar === null) fields[field] = [];
  const response = await call(apiKey,`${root}/v1/items/1048/${accountId}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(fields)},request);
  const result: unknown = await response.json();
  if (typeof result !== 'object' || !result || !('success' in result) || result.success !== true) throw new Error('CRM_UNAVAILABLE');
  const fresh = await readCustomerProfile(apiKey,accountId,contactId,request);
  if (fresh.fullName !== input.fullName.trim().replace(/\s+/g,' ') || fresh.phone !== input.phone.trim() || (input.email !== undefined && fresh.email.toLowerCase() !== input.email.trim().toLowerCase())) throw new Error('SAVE_UNCONFIRMED');
  if (input.avatar === null && fresh.photoId) throw new Error('SAVE_UNCONFIRMED');
  if (original) { const saved = await readCustomerAvatar(apiKey,accountId,contactId,request); if (!saved || createHash('sha256').update(saved.bytes).digest('hex') !== createHash('sha256').update(original).digest('hex')) throw new Error('SAVE_UNCONFIRMED'); }
}
