import {OtpChallenges} from './otp-challenges';
import type {CrmIdentity} from './crm-account';

/** Coordinates a verified account and delivery. The caller must establish an isolated CRM-backed session. */
export class EmailLogin {
  constructor(
    private readonly challenges: OtpChallenges,
    private readonly find: (email: string) => Promise<CrmIdentity | null>,
    private readonly deliver: (email: string, code: string) => Promise<void>,
  ) {}

  async request(email: string, ip: string): Promise<string> {
    const normalized = email.trim().toLowerCase();
    const identity = await this.find(normalized);
    const bound = JSON.stringify({email: normalized, identity});
    // Issue a dummy challenge for missing or ambiguous accounts without sending a message.
    return this.challenges.issue(bound, ip, async (code) => {
      if (identity) await this.deliver(normalized, code);
    });
  }

  async verify(challengeId: string, code: string): Promise<(CrmIdentity & {method: 'email'; destination: string}) | null> {
    const bound = this.challenges.verify(challengeId, code);
    if (!bound) return null;
    const parsed = JSON.parse(bound) as {email: string; identity: CrmIdentity | null};
    if (!parsed.identity) return null;
    const current = await this.find(parsed.email);
    if (!current || current.accountId !== parsed.identity.accountId || current.contactId !== parsed.identity.contactId) return null;
    return {...current, method: 'email', destination: parsed.email};
  }
}
