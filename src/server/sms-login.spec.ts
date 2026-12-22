import {describe, expect, it, vi} from 'vitest';
import {findAccountByPhone, normalizeLoginPhone} from './crm-account';
import {OtpChallenges} from './otp-challenges';
import {SmsLogin, startSmsWorkflow} from './sms-login';

const identity = {accountId: '87', contactId: '42'};
const response = (data: unknown, meta = {hasMore: false}) => new Response(JSON.stringify({success: true, data, meta}));

describe('SMS login', () => {
  it('normalizes domestic phones and rejects invalid input', () => {
    expect(normalizeLoginPhone('8 (999) 123-45-67')).toBe('+79991234567');
    expect(normalizeLoginPhone('+7 999 123 45 67')).toBe('+79991234567');
    expect(normalizeLoginPhone('abc')).toBeNull();
  });

  it('requires one linked account and its login phone among the contact numbers', async () => {
    let extraPhone = false;
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/contacts') return response([{id: 42}]);
      if (url.pathname === '/v1/contacts/42') return response({id: 42, fm: [{typeId: 'PHONE', value: '+79991234567'}, ...(extraPhone ? [{typeId: 'PHONE', value: '+79990000000'}] : [])]});
      return response([{id: 87, contactId: 42, contactIds: [42], ufCrm71Phone: '8 (999) 123-45-67'}]);
    };
    await expect(findAccountByPhone('key', '+7 999 123 45 67', fetcher)).resolves.toEqual(identity);
    extraPhone = true;
    await expect(findAccountByPhone('key', '+79991234567', fetcher)).resolves.toEqual(identity);
    await expect(findAccountByPhone('key', '+79990000000', fetcher)).resolves.toBeNull();
  });

  it('uses a one-time code and rechecks identity at verification', async () => {
    let sent = '';
    const find = vi.fn(async () => identity as typeof identity | null);
    let destination = '';
    const login = new SmsLogin(new OtpChallenges(), find, async (_id, code, phone) => { sent = code; destination = phone; });
    const id = await login.request('89991234567', 'ip');
    expect(sent).toMatch(/^\d{6}$/);
    expect(destination).toBe('+79991234567');
    await expect(login.verify(id, sent)).resolves.toEqual({...identity, method: 'phone', destination: '+79991234567'});
    await expect(login.verify(id, sent)).resolves.toBeNull();
    const another = await login.request('89991234567', 'ip');
    find.mockResolvedValue(null);
    await expect(login.verify(another, sent)).resolves.toBeNull();
  });

  it('does not send a code when an account cannot be matched', async () => {
    const deliver = vi.fn();
    const login = new SmsLogin(new OtpChallenges(), async () => null, deliver);
    const challenge = await login.request('89991234567', 'ip');
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(deliver).not.toHaveBeenCalled();
    await expect(login.verify(challenge, '123456')).resolves.toBeNull();
  });

  it('starts the configured workflow for the linked account', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(response({workflowId: 'wf'}));
    await startSmsWorkflow('key', identity, '123456', request);
    const body = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(body).toEqual({templateId: 1443, documentId: ['crm', 'Bitrix\\Crm\\Integration\\BizProc\\Document\\Dynamic', 'DYNAMIC_1048_87'], parameters: {sms_code: '123456'}});
  });

  it('passes a normalized destination for a future verified phone change', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(response({workflowId: 'wf'}));
    await startSmsWorkflow('key', identity, '123456', request, '8 (999) 123-45-67');
    const body = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(body.parameters).toEqual({sms_code: '123456', sms_phone: '+79991234567'});
    await expect(startSmsWorkflow('key', identity, '123456', request, 'invalid')).rejects.toThrow('INVALID_PHONE');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
