export interface CrmIdentity {
  accountId: string;
  contactId: string;
}

/** Canonical international number; Russian domestic 8/10-digit numbers use +7. */
export function normalizeLoginPhone(value: string): string | null {
  const text = value.trim();
  if (!/^(?:\+)?[\d\s()-]{7,32}$/.test(text)) return null;
  let digits = text.replace(/\D/g, '');
  if (!text.startsWith('+') && digits.length === 10) digits = `7${digits}`;
  else if (!text.startsWith('+') && digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  return /^[1-9]\d{9,14}$/.test(digits) ? `+${digits}` : null;
}

/** Reject ambiguous contacts, multiple destination phones and ambiguous account links. */
export async function findAccountByPhone(apiKey: string, phone: string, request: typeof fetch = fetch): Promise<CrmIdentity | null> {
  if (!apiKey) throw new Error('CRM_NOT_CONFIGURED');
  const normalized = normalizeLoginPhone(phone);
  if (!normalized) return null;
  const get = async (path: string, params: Record<string, string> = {}) => {
    const url = new URL(`https://vibecode.bitrix24.tech${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await request(url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(15_000)});
    if (!response.ok) throw new Error('CRM_UNAVAILABLE');
    const json: unknown = await response.json();
    if (!json || typeof json !== 'object' || !('success' in json) || json.success !== true || !('data' in json)) throw new Error('CRM_UNAVAILABLE');
    return json as {data: unknown; meta?: {hasMore?: boolean}};
  };
  const contacts = await get('/v1/contacts', {'filter[phone]': normalized, select: 'id', limit: '3'});
  if (!Array.isArray(contacts.data) || contacts.data.length !== 1 || contacts.meta?.hasMore !== false) return null;
  const contactId = String(contacts.data[0]?.id ?? '');
  if (!/^[1-9]\d*$/.test(contactId)) return null;
  const contact = (await get(`/v1/contacts/${contactId}`)).data;
  if (!contact || typeof contact !== 'object' || !('id' in contact) || String(contact.id) !== contactId || !('fm' in contact) || !Array.isArray(contact.fm)) return null;
  const numbers = contact.fm.filter((item: unknown) => item && typeof item === 'object' && 'typeId' in item && item.typeId === 'PHONE')
    .map((item: {value?: unknown}) => typeof item.value === 'string' ? normalizeLoginPhone(item.value) : null);
  if (!numbers.length || numbers.some((number: string | null) => number !== normalized)) return null;
  const accounts = await get('/v1/items/1048', {'filter[contactId]': contactId, select: 'id,contactId,contactIds,ufCrm71Phone', limit: '3'});
  if (!Array.isArray(accounts.data) || accounts.data.length !== 1 || accounts.meta?.hasMore !== false) return null;
  const account = accounts.data[0];
  if (!account || typeof account !== 'object' || !/^[1-9]\d*$/.test(String(account.id ?? '')) ||
      typeof account.ufCrm71Phone !== 'string' || normalizeLoginPhone(account.ufCrm71Phone) !== normalized) return null;
  const ids = [account.contactId, ...(Array.isArray(account.contactIds) ? account.contactIds : [])].filter(Boolean).map(String);
  if (new Set(ids).size !== 1 || ids[0] !== contactId) return null;
  return {accountId: String(account.id), contactId};
}

/** Only an explicitly linked, uniquely matched contact may be used for a customer session. */
export async function findAccountByEmail(apiKey: string, email: string, request: typeof fetch = fetch): Promise<CrmIdentity | null> {
  if (!apiKey) throw new Error('CRM_NOT_CONFIGURED');
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || /[\r\n]/.test(normalized)) return null;
  const url = new URL('https://vibecode.bitrix24.tech/v1/items/1048');
  url.searchParams.set('filter[ufCrm71Email]', normalized);
  url.searchParams.set('select', 'id,contactId,contactIds,ufCrm71Email');
  url.searchParams.set('limit', '3');
  const response = await request(url, {
    headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'},
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('CRM_UNAVAILABLE');
  const result: unknown = await response.json();
  if (typeof result !== 'object' || result === null || !('success' in result) || result.success !== true ||
      !('data' in result) || !Array.isArray(result.data)) throw new Error('CRM_UNAVAILABLE');
  if (!('meta' in result) || typeof result.meta !== 'object' || result.meta === null ||
      !('hasMore' in result.meta) || result.meta.hasMore !== false) return null;
  if (result.data.length !== 1) return null;
  const row: unknown = result.data[0];
  if (typeof row !== 'object' || row === null || !('id' in row) || !('ufCrm71Email' in row) ||
      typeof row.ufCrm71Email !== 'string' || row.ufCrm71Email.trim().toLowerCase() !== normalized) return null;
  const accountId = String(row.id);
  if (!/^[1-9]\d*$/.test(accountId)) return null;
  const ids: unknown[] = [];
  if ('contactId' in row && row.contactId) ids.push(row.contactId);
  if ('contactIds' in row && Array.isArray(row.contactIds)) ids.push(...row.contactIds);
  const contacts = [...new Set(ids.map(String))];
  if (contacts.length !== 1 || !/^[1-9]\d*$/.test(contacts[0])) return null;
  return {accountId, contactId: contacts[0]};
}
