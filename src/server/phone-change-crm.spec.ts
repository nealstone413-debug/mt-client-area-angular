import {describe, expect, it, vi} from 'vitest';
import {PhoneChangeCrm} from './phone-change-crm';

interface Item {id: number; value: string; valueTypeId: string}
function fixture() {
  let phones: Item[] = [{id: 1, value: '+79990000001', valueTypeId: 'WORK'}];
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const method = String(input).split('/').pop();
    const body = JSON.parse(String(init?.body));
    if (method === 'crm.contact.get') return Response.json({result: {item: {id: 42, phone: phones}}});
    if (method === 'crm.contact.addfieldvalue') { phones = [...phones, {id: 2, ...body.value}]; return Response.json({result: true}); }
    if (method === 'crm.contact.deletefieldvalue') { phones = phones.filter(p => p.value !== body.value.value || p.valueTypeId !== body.value.valueTypeId); return Response.json({result: true}); }
    throw new Error('unexpected method');
  });
  return {fetcher, crm: new PhoneChangeCrm(async () => 'token', fetcher), get phones() {return phones;}, set phones(value: Item[]) {phones = value;}};
}

describe('phone change CRM adapter', () => {
  it('adds and removes only the verified temporary field while preserving existing phones', async () => {
    const f = fixture();
    const temporary = await f.crm.addTemporary('42', '+79991234567', 'MOBILE');
    expect(temporary.id).toBe(2);
    expect(f.phones).toHaveLength(2);
    await f.crm.removeTemporary('42', temporary);
    expect(f.phones).toEqual([{id: 1, value: '+79990000001', valueTypeId: 'WORK'}]);
    expect(f.fetcher.mock.calls.filter(([url]) => String(url).endsWith('deletefieldvalue'))).toHaveLength(1);
  });
  it('does not add an existing phone or delete a changed value', async () => {
    const f = fixture();
    await expect(f.crm.addTemporary('42', '+79990000001', 'MOBILE')).rejects.toThrow('PHONE_CHANGE_ALREADY_EXISTS');
    f.phones = [{id: 2, value: '+79991234568', valueTypeId: 'MOBILE'}];
    await expect(f.crm.removeTemporary('42', {id: 2, value: '+79991234567', valueTypeId: 'MOBILE'})).rejects.toThrow('PHONE_CHANGE_CRM_CONFLICT');
    expect(f.fetcher.mock.calls.filter(([url]) => String(url).endsWith('deletefieldvalue'))).toHaveLength(0);
  });
  it('does not retry a write with an unknown outcome', async () => {
    const f = fixture();
    f.fetcher.mockImplementationOnce(async () => Response.json({result: {item: {id: 42, phone: f.phones}}}));
    f.fetcher.mockImplementationOnce(async () => { throw new Error('timeout'); });
    await expect(f.crm.addTemporary('42', '+79991234567', 'MOBILE')).rejects.toThrow('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });
  it('does not erase a number edited between the read and deletion', async () => {
    let phone = '+79991234567';
    const request = vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('crm.contact.get')) return Response.json({result: {item: {id: 42, phone: [{id: 2, value: phone, valueTypeId: 'MOBILE'}]}}});
      phone = '+79991234568';
      const requested = JSON.parse(String(init?.body)).value.value;
      if (phone !== requested) return Response.json({error: {code: 'CRM_FIELD_VALUE_NOT_FOUND'}}, {status: 400});
      throw new Error('must not delete');
    });
    const crm = new PhoneChangeCrm(async () => 'token', request);
    await expect(crm.removeTemporary('42', {id: 2, value: '+79991234567', valueTypeId: 'MOBILE'})).rejects.toThrow('PHONE_CHANGE_CRM_REJECTED');
    expect(phone).toBe('+79991234568');
  });
  it('sends only to the explicitly selected contact and number through MANGO', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({result: {recipients: [{entityTypeId: 3, entityId: 42, phones: ['+79991234567']}], channels: [{id: 'rest', canUse: true, fromList: [{id: 'mango', name: '[MANGO OFFICE Виртуальная АТС] Отправить СМС'}]}]}}))
      .mockResolvedValueOnce(Response.json({result: {item: {id: 7}}}));
    const crm = new PhoneChangeCrm(async () => 'token', request);
    await crm.sendCode('87', '42', '+79991234567', '123456');
    const body = JSON.parse(String(request.mock.calls[1][1]?.body));
    expect(body.fields).toMatchObject({to: '+79991234567', toEntityId: 42, toEntityTypeId: 3, from: 'mango'});
  });
  it('refuses to send when the number is not on the intended contact', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({result: {recipients: [{entityTypeId: 3, entityId: 99, phones: ['+79991234567']}], channels: []}}));
    const crm = new PhoneChangeCrm(async () => 'token', request);
    await expect(crm.sendCode('87', '42', '+79991234567', '123456')).rejects.toThrow('PHONE_CHANGE_DESTINATION_UNAVAILABLE');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
