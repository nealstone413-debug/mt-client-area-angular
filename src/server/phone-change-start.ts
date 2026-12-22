import {randomBytes} from 'node:crypto';
import type {PhoneChangeStore} from './phone-change-store';
import type {PhoneChangeRecovery} from './phone-change-recovery';
import type {CrmPhone} from './phone-change-crm';

interface PhoneCrm {
  addTemporary(contactId: string, phone: string, type: string): Promise<CrmPhone>;
  sendCode(accountId: string, contactId: string, phone: string, code: string): Promise<void>;
}
interface Challenge {
  issue(identity: string, ip: string, deliver: (code: string) => Promise<void>): Promise<string>;
  verify(id: string, code: string): string | null;
}

/** Preparation only: caller must complete CRM synchronization before treating a phone as verified. */
export class PhoneChangeStart {
  constructor(private readonly store: PhoneChangeStore, private readonly crm: PhoneCrm, private readonly otp: Challenge, private readonly recovery: PhoneChangeRecovery, private readonly now: () => number = Date.now) {}
  async request(input: {accountId: string; contactId: string; phone: string; previousPhone: string; sessionHash: string; expectedBinding: string; ip: string}): Promise<{operationId: string; challengeId: string}> {
    const operationId = randomBytes(32).toString('base64url');
    const expiresAt = this.now() + 5 * 60_000;
    this.store.reserve({id: operationId, accountId: input.accountId, contactId: input.contactId, phone: input.phone, previousPhone: input.previousPhone, valueTypeId: 'MOBILE', expiresAt, sessionHash: input.sessionHash, expectedBinding: input.expectedBinding});
    try {
      const identity = JSON.stringify({operationId, sessionHash: input.sessionHash, phone: input.phone});
      const challengeId = await this.otp.issue(identity, input.ip, async code => {
        const created = await this.crm.addTemporary(input.contactId, input.phone, 'MOBILE');
        if (!this.store.markAdded(operationId, created.id)) throw new Error('PHONE_CHANGE_JOURNAL_CONFLICT');
        await this.crm.sendCode(input.accountId, input.contactId, input.phone, code);
      });
      return {operationId, challengeId};
    } catch (error) {
      const record = this.store.get(operationId);
      if (record?.state === 'added') {
        this.store.transition(operationId, 'added', 'cleanup');
        await this.recovery.run(this.now());
      }
      // A write with an unknown outcome must remain journalled for review.
      else if (record?.state === 'reserved' && error instanceof Error && ['INVALID_PHONE_CHANGE', 'PHONE_CHANGE_ALREADY_EXISTS', 'PHONE_CHANGE_CRM_REJECTED', 'RATE_LIMITED'].includes(error.message)) this.store.remove(operationId);
      throw error;
    }
  }
  verify(operationId: string, challengeId: string, code: string, sessionHash: string): boolean {
    const pending = this.store.get(operationId);
    if (!pending || pending.state !== 'added' || pending.expiresAt <= this.now() || pending.sessionHash !== sessionHash) return false;
    const expected = JSON.stringify({operationId, sessionHash, phone: pending.phone});
    return this.otp.verify(challengeId, code) === expected && this.store.markVerified(operationId);
  }
  async cancel(operationId: string, sessionHash: string): Promise<boolean> {
    const pending = this.store.get(operationId);
    if (!pending || pending.sessionHash !== sessionHash) return false;
    // An unconfirmed write has no trustworthy CRM value ID and needs review.
    if (pending.state === 'reserved' || !pending.crmValueId) throw new Error('PHONE_CHANGE_REVIEW_REQUIRED');
    if (pending.state === 'added' && !this.store.transition(operationId, 'added', 'cleanup')) throw new Error('PHONE_CHANGE_JOURNAL_CONFLICT');
    await this.recovery.run(this.now());
    if (this.store.get(operationId)) throw new Error('PHONE_CHANGE_CLEANUP_PENDING');
    return true;
  }
}
