import {readCustomerProfile} from './customer-profile';
import {normalizeLoginPhone} from './crm-account';

/** A verified change may be resumed after a timeout, but never overwrites a different CRM value. */
export async function finishPhoneChange(apiKey: string, accountId: string, contactId: string, previousPhone: string, nextPhone: string, request: typeof fetch = fetch): Promise<void> {
  if (!apiKey || normalizeLoginPhone(previousPhone) !== previousPhone || normalizeLoginPhone(nextPhone) !== nextPhone) throw new Error('INVALID_PHONE_CHANGE');
  const current = await readCustomerProfile(apiKey, accountId, contactId, request);
  const actual = normalizeLoginPhone(current.phone);
  if (actual === nextPhone) return;
  if (actual !== previousPhone) throw new Error('PHONE_CHANGE_CRM_CONFLICT');
  let response: Response;
  try { response = await request(`https://vibecode.bitrix24.tech/v1/items/1048/${accountId}`, {method: 'PATCH', headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2', 'Content-Type': 'application/json'}, body: JSON.stringify({ufCrm71Phone: nextPhone}), signal: AbortSignal.timeout(15000), redirect: 'error'}); }
  catch { throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN'); }
  if (!response.ok) throw new Error(response.status >= 500 ? 'PHONE_CHANGE_CRM_OUTCOME_UNKNOWN' : 'PHONE_CHANGE_CRM_REJECTED');
  let result: unknown;
  try { result = await response.json(); } catch { throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN'); }
  if (!result || typeof result !== 'object' || !('success' in result) || result.success !== true) throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
  if (normalizeLoginPhone((await readCustomerProfile(apiKey, accountId, contactId, request)).phone) !== nextPhone) throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
}
