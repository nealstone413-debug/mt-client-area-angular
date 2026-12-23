import {describe, expect, it, vi} from 'vitest';
import {PhoneChangeStore} from './phone-change-store';
import {PhoneChangeRecovery} from './phone-change-recovery';

const initial = {id: 'abcdefghijklmnopqrstuv', accountId: '87', contactId: '8229', phone: '+79991234567', valueTypeId: 'MOBILE', expiresAt: 500};
describe('phone change recovery', () => {
  it('cleans the exact recorded CRM value only after expiry', async () => {
    const journal = new PhoneChangeStore(':memory:', 'secret'); journal.reserve(initial); journal.markAdded(initial.id, 123);
    const removeTemporary = vi.fn(async () => undefined); const worker = new PhoneChangeRecovery(journal, {removeTemporary});
    expect(await worker.run(499)).toEqual({cleaned: 0, retry: 0, needsReview: 0});
    expect(await worker.run(500)).toEqual({cleaned: 1, retry: 0, needsReview: 0});
    expect(removeTemporary).toHaveBeenCalledWith('8229', {id: 123, value: initial.phone, valueTypeId: 'MOBILE'});
    expect(journal.get(initial.id)).toBeNull(); journal.close();
  });
  it('does not erase uncertain or conflicting work', async () => {
    const journal = new PhoneChangeStore(':memory:', 'secret'); journal.reserve(initial);
    const removeTemporary = vi.fn(async () => { throw new Error('PHONE_CHANGE_CRM_CONFLICT'); });
    const worker = new PhoneChangeRecovery(journal, {removeTemporary});
    expect(await worker.run(500)).toEqual({cleaned: 0, retry: 0, needsReview: 1});
    expect(removeTemporary).not.toHaveBeenCalled();
    expect(journal.markAdded(initial.id, 123)).toBe(true);
    expect(await worker.run(500)).toEqual({cleaned: 0, retry: 0, needsReview: 1});
    expect(journal.get(initial.id)?.state).toBe('cleanup'); journal.close();
  });
  it('retains the journal for later retry after a transient CRM error', async () => {
    const journal = new PhoneChangeStore(':memory:', 'secret'); journal.reserve(initial); journal.markAdded(initial.id, 123);
    const removeTemporary = vi.fn().mockRejectedValueOnce(new Error('PHONE_CHANGE_CRM_UNAVAILABLE')).mockResolvedValueOnce(undefined);
    const worker = new PhoneChangeRecovery(journal, {removeTemporary});
    expect(await worker.run(500)).toEqual({cleaned: 0, retry: 1, needsReview: 0});
    expect(await worker.run(501)).toEqual({cleaned: 1, retry: 0, needsReview: 0}); journal.close();
  });
});
