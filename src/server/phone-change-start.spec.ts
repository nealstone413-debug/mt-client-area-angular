import {describe, expect, it, vi} from 'vitest';
import {PhoneChangeStore} from './phone-change-store';
import {PhoneChangeRecovery} from './phone-change-recovery';
import {PhoneChangeStart} from './phone-change-start';
const input = {accountId: '87', contactId: '42', phone: '+79991234567', previousPhone: '+79990000001', sessionHash: 'a'.repeat(64), expectedBinding: 'b'.repeat(64), ip: 'test'};
function fixture() {
  const store = new PhoneChangeStore(':memory:', 'secret');
  const crm = {addTemporary: vi.fn(async () => ({id: 4, value: input.phone, valueTypeId: 'MOBILE'})), sendCode: vi.fn(async () => undefined), removeTemporary: vi.fn(async () => undefined)};
  let identity = '';
  const otp = {issue: vi.fn(async (value: string, _ip: string, send: (code: string) => Promise<void>) => {identity = value; await send('123456'); return 'challenge';}), verify: vi.fn((_id: string, code: string) => code === '123456' ? identity : null)};
  const recovery = new PhoneChangeRecovery(store, crm);
  return {store, crm, otp, service: new PhoneChangeStart(store, crm, otp, recovery, () => 100)};
}
describe('phone change preparation', () => {
  it('sends an OTP bound to the operation, number and initiating session', async () => {
    const f = fixture(); const result = await f.service.request(input);
    expect(f.crm.sendCode).toHaveBeenCalledWith('87', '42', input.phone, '123456');
    expect(f.service.verify(result.operationId, result.challengeId, '123456', 'b'.repeat(64))).toBe(false);
    expect(f.otp.verify).not.toHaveBeenCalled();
    expect(f.service.verify(result.operationId, result.challengeId, '999999', input.sessionHash)).toBe(false);
    expect(f.service.verify(result.operationId, result.challengeId, '123456', input.sessionHash)).toBe(true);
    f.store.close();
  });
  it('cleans the recorded number on a definite SMS rejection', async () => {
    const f = fixture(); f.crm.sendCode.mockRejectedValueOnce(new Error('PHONE_CHANGE_CRM_REJECTED'));
    await expect(f.service.request(input)).rejects.toThrow('PHONE_CHANGE_CRM_REJECTED');
    expect(f.crm.removeTemporary).toHaveBeenCalledWith('42', {id: 4, value: input.phone, valueTypeId: 'MOBILE'});
    expect(f.store.due(999999)).toEqual([]); f.store.close();
  });
  it('retains the journal when the CRM write outcome is unknown', async () => {
    const f = fixture(); f.crm.addTemporary.mockRejectedValueOnce(new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN'));
    await expect(f.service.request(input)).rejects.toThrow('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
    expect(f.store.due(999999)).toHaveLength(1);
    expect(f.crm.removeTemporary).not.toHaveBeenCalled(); f.store.close();
  });
  it('only lets the initiating session cancel its temporary number', async () => {
    const f = fixture(); const {operationId} = await f.service.request(input);
    expect(await f.service.cancel(operationId, 'b'.repeat(64))).toBe(false);
    expect(f.crm.removeTemporary).not.toHaveBeenCalled();
    expect(await f.service.cancel(operationId, input.sessionHash)).toBe(true);
    expect(f.store.get(operationId)).toBeNull();
    f.store.close();
  });
});
