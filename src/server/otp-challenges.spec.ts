import {describe, expect, it} from 'vitest';
import {OtpChallenges} from './otp-challenges';

describe('OtpChallenges', () => {
  it('accepts a delivered code once and binds it to the verified identity', async () => {
    const challenges = new OtpChallenges();
    let code = '';
    const id = await challenges.issue('account-1', 'ip-1', async (value) => { code = value; });
    expect(code).toMatch(/^\d{6}$/);
    expect(challenges.verify(id, code)).toBe('account-1');
    expect(challenges.verify(id, code)).toBeNull();
  });

  it('expires challenges and locks them after five failures', async () => {
    let time = 0;
    const challenges = new OtpChallenges(() => time);
    let code = '';
    const id = await challenges.issue('account-1', 'ip-1', async (value) => { code = value; });
    const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) expect(challenges.verify(id, wrong)).toBeNull();
    expect(challenges.verify(id, code)).toBeNull();
    const next = await challenges.issue('account-1', 'ip-1', async (value) => { code = value; });
    time += 5 * 60_000;
    expect(challenges.verify(next, code)).toBeNull();
  });

  it('limits repeated requests and invalidates a challenge if delivery fails', async () => {
    const challenges = new OtpChallenges();
    for (let i = 0; i < 3; i++) await challenges.issue('account-1', 'ip-1', async () => Promise.resolve());
    await expect(challenges.issue('account-1', 'ip-2', async () => Promise.resolve())).rejects.toThrow('RATE_LIMITED');
    await expect(challenges.issue('account-2', 'ip-1', async () => { throw new Error('delivery failed'); })).rejects.toThrow('delivery failed');
  });
});
