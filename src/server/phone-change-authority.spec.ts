import {describe, expect, it} from 'vitest';
import {authorityWithPendingPhone} from './phone-change-authority';
import type {AuthoritySnapshot} from './session-authority';
const base: AuthoritySnapshot = {email: 'client@example.com', phone: '+79990000001', contactMethods: ['PHONE:+79990000001']};
const pending = {id: 'abcdefghijklmnopqrstuv', accountId: '87', contactId: '42', phone: '+79991234567', valueTypeId: 'MOBILE', expiresAt: 500, state: 'added' as const, crmValueId: 99, sessionHash: 'a'.repeat(64)};
const binding = (value: AuthoritySnapshot) => JSON.stringify(value);
const expected = binding(base);
const current = {...base, contactMethods: [...base.contactMethods, `PHONE:${pending.phone}`]};
describe('pending phone authority', () => {
  it('accepts only the exact pending addition over the original authority', () => {
    expect(authorityWithPendingPhone(current, pending, '87', '42', pending.sessionHash, expected, binding, 499)).toEqual(base);
    expect(authorityWithPendingPhone(current, pending, '87', '42', 'b'.repeat(64), expected, binding, 499)).toBeNull();
    expect(authorityWithPendingPhone(current, pending, '87', '43', pending.sessionHash, expected, binding, 499)).toBeNull();
    expect(authorityWithPendingPhone(current, pending, '87', '42', pending.sessionHash, expected, binding, 500)).toBeNull();
    expect(authorityWithPendingPhone(current, {...pending, crmValueId: undefined}, '87', '42', pending.sessionHash, expected, binding, 499)).toBeNull();
  });
  it('does not mask other credential changes', () => {
    expect(authorityWithPendingPhone({...current, email: 'new@example.com'}, pending, '87', '42', pending.sessionHash, expected, binding, 499)).toBeNull();
    expect(authorityWithPendingPhone({...current, contactMethods: [...current.contactMethods, 'PHONE:+79993333333']}, pending, '87', '42', pending.sessionHash, expected, binding, 499)).toBeNull();
    expect(authorityWithPendingPhone(base, pending, '87', '42', pending.sessionHash, expected, binding, 499)).toBeNull();
  });
});
