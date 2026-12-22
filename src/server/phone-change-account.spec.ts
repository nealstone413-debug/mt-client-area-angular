import {describe, expect, it, vi} from 'vitest';
import {finishPhoneChange} from './phone-change-account';

function fixture(initial: string) {
  let phone = initial;
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/v1/items/1048/87' && init?.method === 'PATCH') { phone = JSON.parse(String(init.body)).ufCrm71Phone; return Response.json({success: true}); }
    if (url.pathname === '/v1/items/1048') return Response.json({success: true, data: [{id: 87, contactId: 42, contactIds: [42], ufCrm71Name: 'Name', ufCrm71LastName: 'Client', ufCrm71Email: 'client@example.com', ufCrm71Phone: phone}], meta: {hasMore: false}});
    throw new Error('unexpected');
  });
  return {request, get phone() {return phone;}};
}
describe('finish verified phone change', () => {
  it('updates and rereads the account phone', async () => {
    const f = fixture('+79990000001');
    await finishPhoneChange('key', '87', '42', '+79990000001', '+79991234567', f.request);
    expect(f.phone).toBe('+79991234567');
    expect(f.request.mock.calls.filter(([,init]) => init?.method === 'PATCH')).toHaveLength(1);
  });
  it('does not overwrite a changed value and does not repeat a completed update', async () => {
    const conflict = fixture('+79993333333');
    await expect(finishPhoneChange('key', '87', '42', '+79990000001', '+79991234567', conflict.request)).rejects.toThrow('PHONE_CHANGE_CRM_CONFLICT');
    expect(conflict.request.mock.calls.filter(([,init]) => init?.method === 'PATCH')).toHaveLength(0);
    const completed = fixture('+79991234567');
    await finishPhoneChange('key', '87', '42', '+79990000001', '+79991234567', completed.request);
    expect(completed.request.mock.calls.filter(([,init]) => init?.method === 'PATCH')).toHaveLength(0);
  });
});
