import {loadCustomerOverview} from './customer-overview';

type Row = Record<string, unknown>;
const id = (value: unknown): string | null => /^[1-9]\d*$/.test(String(value ?? '')) ? String(value) : null;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Server-only snapshot. Never return this object directly to the browser or logs. */
export interface ContractSourceData {
  deal: Row;
  contact: Row;
  requisite: Row;
  company: Row;
  manager: Row | null;
  addresses: Row[];
  tourists: Row[];
  services: Row[];
  policies: Row[];
}

export async function loadContractSource(apiKey: string, accountId: string, contactId: string, bookingId: string, request: typeof fetch = fetch): Promise<ContractSourceData> {
  if (!id(bookingId)) throw new Error('NOT_FOUND');
  const overview = await loadCustomerOverview(apiKey, accountId, contactId, request);
  if (!overview.bookings.some((booking) => booking.id === bookingId)) throw new Error('NOT_FOUND');
  const get = async (path: string, params: Record<string, string> = {}): Promise<unknown> => {
    const url = new URL(`https://vibecode.bitrix24.tech${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await request(url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(15_000), redirect: 'error'});
    if (!response.ok) throw new Error('CRM_UNAVAILABLE');
    const payload: unknown = await response.json();
    if (!isRow(payload) || payload['success'] !== true || !('data' in payload)) throw new Error('CRM_UNAVAILABLE');
    return payload;
  };
  const one = async (path: string): Promise<Row> => {
    const response = await get(path);
    if (!isRow(response) || !isRow(response['data'])) throw new Error('CRM_UNAVAILABLE');
    return response['data'];
  };
  const list = async (path: string, filter: Record<string, string>): Promise<Row[]> => {
    const rows: Row[] = [];
    for (let page = 0; page < 100; page++) {
      const response = await get(path, {...filter, limit: '100', offset: String(rows.length)});
      if (!isRow(response) || !Array.isArray(response['data']) || response['data'].some((row: unknown) => !isRow(row)) ||
        !isRow(response['meta']) || typeof response['meta']['hasMore'] !== 'boolean') throw new Error('CRM_UNAVAILABLE');
      const chunk = response['data'] as Row[];
      rows.push(...chunk);
      if (!response['meta']['hasMore']) return rows;
      if (!chunk.length) throw new Error('CRM_UNAVAILABLE');
    }
    throw new Error('CRM_UNAVAILABLE');
  };
  const deals = await list('/v1/deals', {'filter[id]': bookingId, select: 'id,title,contactId,categoryId,amount,currency,assignedById,ufCrm_1625825804,ufCrm_1660061620267,ufCrm_1657035345335,ufCrm_1657035369942,ufCrm_1649533909,ufCrm_1656345325274,ufCrm_1669664583968'});
  if (deals.length !== 1 || id(deals[0]['id']) !== bookingId || id(deals[0]['contactId']) !== contactId || String(deals[0]['categoryId']) !== '11') throw new Error('NOT_FOUND');
  const deal = deals[0];
  const companyId = id(deal['ufCrm_1625825804']);
  if (!companyId) throw new Error('CONTRACT_DATA_INCOMPLETE');
  const managerId = id(deal['assignedById']);
  const [contact, link, company, tourists, services, policies, manager] = await Promise.all([
    one(`/v1/contacts/${contactId}`), one(`/v1/requisite-links/2/${bookingId}`), one(`/v1/companies/${companyId}`),
    list('/v1/items/157', {'filter[ufCrm27_1676017437]': bookingId}), list('/v1/items/137', {'filter[parentId2]': bookingId}),
    list('/v1/items/173', {'filter[companyId]': companyId}),
    managerId ? one(`/v1/users/${managerId}`) : Promise.resolve(null),
  ]);
  if (id(contact['id']) !== contactId || id(company['id']) !== companyId || String(link['entityTypeId']) !== '2' || id(link['entityId']) !== bookingId) throw new Error('CRM_OWNERSHIP_MISMATCH');
  for (const row of tourists) if (!id(row['id']) || !Array.isArray(row['ufCrm27_1676017437']) || !row['ufCrm27_1676017437'].some((value: unknown) => String(value) === bookingId)) throw new Error('CRM_OWNERSHIP_MISMATCH');
  for (const row of services) if (!id(row['id']) || id(row['parentId2']) !== bookingId) throw new Error('CRM_OWNERSHIP_MISMATCH');
  for (const row of policies) if (!id(row['id']) || id(row['companyId']) !== companyId) throw new Error('CRM_OWNERSHIP_MISMATCH');
  if (manager && id(manager['id']) !== managerId) throw new Error('CRM_OWNERSHIP_MISMATCH');
  const requisiteId = id(link['requisiteId']);
  if (!requisiteId) throw new Error('CONTRACT_DATA_INCOMPLETE');
  const requisite = await one(`/v1/requisites/${requisiteId}`);
  if (id(requisite['id']) !== requisiteId || String(requisite['entityTypeId']) !== '3' || id(requisite['entityId']) !== contactId) throw new Error('CRM_OWNERSHIP_MISMATCH');
  const addresses = await list('/v1/addresses', {'filter[entityTypeId]': '8', 'filter[entityId]': requisiteId});
  if (addresses.some((row) => String(row['entityTypeId']) !== '8' || id(row['entityId']) !== requisiteId)) throw new Error('CRM_OWNERSHIP_MISMATCH');
  return {deal, contact, requisite, company, manager, addresses, tourists, services, policies};
}
