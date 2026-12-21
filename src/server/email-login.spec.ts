import {describe, expect, it, vi} from 'vitest';
import {EmailLogin} from './email-login';
import {OtpChallenges} from './otp-challenges';

describe('EmailLogin', () => {
  it('delivers a code and verifies the still-linked account once', async () => {
    const find = vi.fn().mockResolvedValue({accountId: '12', contactId: '34'});
    let delivered = '';
    const login = new EmailLogin(new OtpChallenges(), find, async (_email, code) => { delivered = code; });
    const challenge = await login.request(' Client@Example.com ', 'ip');
    expect(find).toHaveBeenCalledWith('client@example.com');
    await expect(login.verify(challenge, delivered)).resolves.toEqual({accountId: '12', contactId: '34', method: 'email', destination: 'client@example.com'});
    await expect(login.verify(challenge, delivered)).resolves.toBeNull();
  });

  it('does not deliver to an unknown account and denies changed ownership', async () => {
    const deliver = vi.fn().mockResolvedValue(undefined);
    const unknown = new EmailLogin(new OtpChallenges(), async () => null, deliver);
    await unknown.request('unknown@example.com', 'ip');
    expect(deliver).not.toHaveBeenCalled();
    const find = vi.fn().mockResolvedValueOnce({accountId: '1', contactId: '2'}).mockResolvedValueOnce({accountId: '1', contactId: '3'});
    let code = '';
    const login = new EmailLogin(new OtpChallenges(), find, async (_email, value) => { code = value; });
    const id = await login.request('client@example.com', 'ip');
    await expect(login.verify(id, code)).resolves.toBeNull();
  });
});
