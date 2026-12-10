export interface CrmIdentity {
  accountId: string;
  contactId: string;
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
