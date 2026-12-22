import type {PhoneChangeStore} from './phone-change-store';
import type {CrmPhone} from './phone-change-crm';

export interface PhoneChangeCleanupCrm {
  removeTemporary(contactId: string, value: CrmPhone): Promise<void>;
}
export interface CleanupSummary {cleaned: number; retry: number; needsReview: number}

/** Retain the journal whenever ownership or the CRM outcome cannot be proved. */
export class PhoneChangeRecovery {
  private running: Promise<CleanupSummary> | null = null;
  constructor(private readonly store: PhoneChangeStore, private readonly crm: PhoneChangeCleanupCrm) {}
  run(now: number): Promise<CleanupSummary> {
    if (this.running) return this.running;
    this.running = this.clean(now).finally(() => { this.running = null; });
    return this.running;
  }
  private async clean(now: number): Promise<CleanupSummary> {
    const result = {cleaned: 0, retry: 0, needsReview: 0};
    for (const change of this.store.due(now)) {
      if (!change.crmValueId) { result.needsReview++; continue; }
      if (change.state !== 'cleanup' && !this.store.transition(change.id, change.state, 'cleanup')) { result.retry++; continue; }
      try {
        await this.crm.removeTemporary(change.contactId, {id: change.crmValueId, value: change.phone, valueTypeId: change.valueTypeId});
        this.store.remove(change.id);
        result.cleaned++;
      } catch (error) {
        if (error instanceof Error && error.message === 'PHONE_CHANGE_CRM_CONFLICT') result.needsReview++;
        else result.retry++;
      }
    }
    return result;
  }
}
