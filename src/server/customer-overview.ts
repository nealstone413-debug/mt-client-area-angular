import {readVibe} from './vibe-read';

export interface CustomerOverview {
  profile: {fullName: string; email: string; phone: string};
  bookings: {id: string; title: string; endDate: string | null}[];
}

type Row = Record<string, unknown>;

export async function loadCustomerOverview(apiKey: string, accountId: string, contactId: string, request: typeof fetch = fetch): Promise<CustomerOverview> {
  if (!apiKey || !/^[1-9]\d*$/.test(accountId) || !/^[1-9]\d*$/.test(contactId)) throw new Error('INVALID_IDENTITY');
  const list = async (path: string, params: Record<string, string>): Promise<{rows: Row[]; more: boolean}> => {
    const url = new URL(`https://vibecode.bitrix24.tech${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await readVibe(request, url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(25_000)});
    if (!response.ok) throw new Error('CRM_UNAVAILABLE');
    const payload: unknown = await response.json();
    if (typeof payload !== 'object' || payload === null || !('success' in payload) || payload.success !== true ||
        !('data' in payload) || !Array.isArray(payload.data) || !('meta' in payload) ||
        typeof payload.meta !== 'object' || payload.meta === null || !('hasMore' in payload.meta) ||
        typeof payload.meta.hasMore !== 'boolean' || payload.data.some((r: unknown) => typeof r !== 'object' || r === null || Array.isArray(r))) {
      throw new Error('CRM_UNAVAILABLE');
    }
    return {rows: payload.data as Row[], more: payload.meta.hasMore};
  };
  const accounts = await list('/v1/items/1048', {
    'filter[id]': accountId, select: 'id,contactId,contactIds,ufCrm71Email,ufCrm71Name,ufCrm71LastName,ufCrm71Phone', limit: '2',
  });
  const account = accounts.rows[0];
  if (accounts.more || accounts.rows.length !== 1 || String(account['id']) !== accountId) throw new Error('ACCOUNT_UNAVAILABLE');
  const ids = [account['contactId'], ...(Array.isArray(account['contactIds']) ? account['contactIds'] : [])].filter(Boolean).map(String);
  if (new Set(ids).size !== 1 || ids[0] !== contactId) throw new Error('ACCOUNT_UNAVAILABLE');
  const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
  const profile = {fullName: [str(account['ufCrm71LastName']), str(account['ufCrm71Name'])].filter(Boolean).join(' '),
    email: str(account['ufCrm71Email']), phone: str(account['ufCrm71Phone'])};
  const bookings: CustomerOverview['bookings'] = [];
  let offset = 0;
  for (let page = 0; page < 100; page++) {
    const result = await list('/v1/deals', {'filter[contactId]': contactId, 'filter[categoryId]': '11',
      select: 'id,title,contactId,categoryId,ufCrm_1625731552', limit: '50', withTotal: 'false', offset: String(offset)});
    for (const deal of result.rows) {
      if (String(deal['contactId']) !== contactId || String(deal['categoryId']) !== '11' || !/^[1-9]\d*$/.test(String(deal['id']))) throw new Error('CRM_OWNERSHIP_MISMATCH');
      const endDate = str(deal['ufCrm_1625731552']);
      bookings.push({id: String(deal['id']), title: str(deal['title']) || 'Бронирование',
        endDate: /^\d{4}-\d{2}-\d{2}/.test(endDate) ? endDate.slice(0, 10) : null});
    }
    if (!result.more) return {profile, bookings};
    if (!result.rows.length) throw new Error('CRM_PAGINATION_ERROR');
    offset += result.rows.length;
  }
  throw new Error('CRM_PAGINATION_LIMIT');
}
