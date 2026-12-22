import {normalizeLoginPhone, type CrmIdentity} from './crm-account';

interface SmsChallenges {
  issue(identity: string, ip: string, deliver: (code: string) => Promise<void>): Promise<string>;
  verify(id: string, code: string): string | null;
}

export class SmsLogin {
  constructor(private readonly challenges: SmsChallenges,
    private readonly find: (phone: string) => Promise<CrmIdentity | null>,
    private readonly deliver: (identity: CrmIdentity, code: string, phone: string) => Promise<void>) {}

  async request(phone: string, ip: string): Promise<string> {
    const normalized = normalizeLoginPhone(phone);
    if (!normalized) throw new Error('INVALID_PHONE');
    const identity = await this.find(normalized);
    return this.challenges.issue(JSON.stringify({phone: normalized, identity}), ip, async code => {
      if (identity) await this.deliver(identity, code, normalized);
    });
  }

  async verify(id: string, code: string): Promise<(CrmIdentity & {method: 'phone'; destination: string}) | null> {
    const bound = this.challenges.verify(id, code);
    if (!bound) return null;
    const {phone, identity} = JSON.parse(bound) as {phone: string; identity: CrmIdentity | null};
    if (!identity) return null;
    const current = await this.find(phone);
    return current?.accountId === identity.accountId && current.contactId === identity.contactId ? {...current, method: 'phone', destination: phone} : null;
  }
}

export async function startSmsWorkflow(apiKey: string, identity: CrmIdentity, code: string, request: typeof fetch = fetch, destination?: string): Promise<void> {
  if (!apiKey || !/^[1-9]\d*$/.test(identity.accountId) || !/^\d{6}$/.test(code)) throw new Error('SMS_NOT_CONFIGURED');
  const phone = destination === undefined ? undefined : normalizeLoginPhone(destination);
  if (destination !== undefined && !phone) throw new Error('INVALID_PHONE');
  const response = await request('https://vibecode.bitrix24.tech/v1/workflows/start', {
    method: 'POST', headers: {'X-Api-Key': apiKey, 'Content-Type': 'application/json'},
    body: JSON.stringify({templateId: 1443, documentId: ['crm', 'Bitrix\\Crm\\Integration\\BizProc\\Document\\Dynamic', `DYNAMIC_1048_${identity.accountId}`], parameters: {sms_code: code, ...(phone ? {sms_phone: phone} : {})}}),
    signal: AbortSignal.timeout(15_000), redirect: 'error',
  });
  if (!response.ok) throw new Error('SMS_DELIVERY_FAILED');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('success' in result) || result.success !== true) throw new Error('SMS_DELIVERY_FAILED');
}
