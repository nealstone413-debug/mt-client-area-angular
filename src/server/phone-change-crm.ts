import {randomUUID} from 'node:crypto';
import {normalizeLoginPhone} from './crm-account';

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
export interface CrmPhone {id: number; value: string; valueTypeId: string}

/** REST 3.0 adapter. Never retry writes after an uncertain response. */
export class PhoneChangeCrm {
  constructor(private readonly token: () => Promise<string>, private readonly request: typeof fetch = fetch) {}
  private async call(method: string, params: Row, write = false): Promise<unknown> {
    const auth = await this.token();
    if (!auth) throw new Error('PHONE_CHANGE_CRM_UNAVAILABLE');
    let response: Response;
    try {
      response = await this.request(`https://megapolus.bitrix24.ru/rest/api/${method}`, {
        method: 'POST', headers: {'Content-Type': 'application/json', ...(write ? {'Idempotency-Key': randomUUID()} : {})},
        body: JSON.stringify({...params, auth}), signal: AbortSignal.timeout(15000), redirect: 'error',
      });
    } catch { throw new Error(write ? 'PHONE_CHANGE_CRM_OUTCOME_UNKNOWN' : 'PHONE_CHANGE_CRM_UNAVAILABLE'); }
    let data: unknown;
    try { data = await response.json(); } catch { throw new Error(write ? 'PHONE_CHANGE_CRM_OUTCOME_UNKNOWN' : 'PHONE_CHANGE_CRM_UNAVAILABLE'); }
    if (!response.ok || !isRow(data) || 'error' in data || !('result' in data)) throw new Error(response.status >= 500 && write ? 'PHONE_CHANGE_CRM_OUTCOME_UNKNOWN' : 'PHONE_CHANGE_CRM_REJECTED');
    return data['result'];
  }
  async phones(contactId: string): Promise<CrmPhone[]> {
    if (!/^[1-9]\d*$/.test(contactId)) throw new Error('INVALID_PHONE_CHANGE');
    const data = await this.call('crm.contact.get', {id: Number(contactId), select: ['id', 'phone']});
    if (!isRow(data) || !isRow(data['item']) || String(data['item']['id']) !== contactId || !Array.isArray(data['item']['phone'])) throw new Error('PHONE_CHANGE_CRM_UNAVAILABLE');
    return data['item']['phone'].map((value: unknown) => {
      if (!isRow(value) || !Number.isSafeInteger(value['id']) || typeof value['value'] !== 'string' || typeof value['valueTypeId'] !== 'string') throw new Error('PHONE_CHANGE_CRM_UNAVAILABLE');
      return {id: Number(value['id']), value: value['value'], valueTypeId: value['valueTypeId']};
    });
  }
  async addTemporary(contactId: string, phone: string, valueTypeId: string): Promise<CrmPhone> {
    if (normalizeLoginPhone(phone) !== phone || !/^[A-Z_]{1,32}$/.test(valueTypeId)) throw new Error('INVALID_PHONE_CHANGE');
    const before = await this.phones(contactId);
    if (before.some(item => normalizeLoginPhone(item.value) === phone)) throw new Error('PHONE_CHANGE_ALREADY_EXISTS');
    await this.call('crm.contact.addfieldvalue', {id: Number(contactId), fieldName: 'phone', value: {valueTypeId, value: phone}}, true);
    const after = await this.phones(contactId);
    const oldIds = new Set(before.map(item => item.id));
    const added = after.filter(item => !oldIds.has(item.id) && item.value === phone && item.valueTypeId === valueTypeId);
    if (added.length !== 1) throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
    return added[0];
  }
  async removeTemporary(contactId: string, expected: CrmPhone): Promise<void> {
    const before = await this.phones(contactId);
    const actual = before.find(item => item.id === expected.id);
    if (!actual) return;
    if (actual.value !== expected.value || actual.valueTypeId !== expected.valueTypeId || before.filter(item => item.value === expected.value && item.valueTypeId === expected.valueTypeId).length !== 1) throw new Error('PHONE_CHANGE_CRM_CONFLICT');
    // REST 3.0 matches both value and type, so an edited number is not deleted.
    await this.call('crm.contact.deletefieldvalue', {id: Number(contactId), fieldName: 'phone', value: {valueTypeId: expected.valueTypeId, value: expected.value}}, true);
    const after = await this.phones(contactId);
    if (after.some(item => item.id === expected.id)) throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
  }
  async sendCode(accountId: string, contactId: string, phone: string, code: string, purpose: 'change' | 'login' = 'change'): Promise<void> {
    if (!/^[1-9]\d*$/.test(accountId) || !/^[1-9]\d*$/.test(contactId) || normalizeLoginPhone(phone) !== phone || !/^\d{6}$/.test(code)) throw new Error('INVALID_PHONE_CHANGE');
    const config = await this.call('crm.smartprocess1048.activity.sms.sendconfig', {ownerId: Number(accountId)});
    if (!isRow(config) || !Array.isArray(config['recipients']) || !Array.isArray(config['channels'])) throw new Error('PHONE_CHANGE_CRM_UNAVAILABLE');
    const matching = config['recipients'].filter((item: unknown) => isRow(item) && item['entityTypeId'] === 3 && String(item['entityId']) === contactId && Array.isArray(item['phones']) && item['phones'].some((number: unknown) => typeof number === 'string' && normalizeLoginPhone(number) === phone));
    if (matching.length !== 1) throw new Error('PHONE_CHANGE_DESTINATION_UNAVAILABLE');
    const channel = config['channels'].find((item: unknown) => isRow(item) && item['id'] === 'rest' && item['canUse'] === true);
    if (!isRow(channel) || !Array.isArray(channel['fromList'])) throw new Error('PHONE_CHANGE_SMS_UNAVAILABLE');
    const providers = channel['fromList'].filter((item: unknown) => isRow(item) && typeof item['name'] === 'string' && item['name'].includes('[MANGO OFFICE') && typeof item['id'] === 'string');
    if (providers.length !== 1) throw new Error('PHONE_CHANGE_SMS_UNAVAILABLE');
    const body = purpose === 'login' ? `Код входа в личный кабинет Megapolus Tours: ${code}. Никому не сообщайте код.` : `Код подтверждения номера Megapolus Tours: ${code}. Никому не сообщайте код.`;
    const result = await this.call('crm.smartprocess1048.activity.sms.send', {fields: {ownerId: Number(accountId), body, to: phone, toEntityTypeId: 3, toEntityId: Number(contactId), senderId: 'rest', from: providers[0]['id']}}, true);
    if (!isRow(result) || !isRow(result['item']) || !Number.isSafeInteger(result['item']['id'])) throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
  }
}
