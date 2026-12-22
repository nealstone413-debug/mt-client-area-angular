import type {AuthoritySnapshot} from './session-authority';
import type {PhoneChange} from './phone-change-store';

/** Only suppress an exact, recorded temporary addition when the remaining binding is unchanged. */
export function authorityWithPendingPhone(current: AuthoritySnapshot, pending: PhoneChange | null, accountId: string, contactId: string, sessionHash: string, expectedBinding: string, binding: (snapshot: AuthoritySnapshot) => string, now: number): AuthoritySnapshot | null {
  if (!pending || !['added', 'verified'].includes(pending.state) || !pending.crmValueId || pending.accountId !== accountId || pending.contactId !== contactId || !pending.sessionHash || pending.sessionHash !== sessionHash || (pending.state !== 'verified' && pending.expiresAt <= now)) return null;
  const temporary = `PHONE:${pending.phone}`;
  if (!current.contactMethods.includes(temporary)) return null;
  if (pending.state === 'verified' && current.phone !== pending.previousPhone && current.phone !== pending.phone) return null;
  const baseline = {...current, phone: pending.state === 'verified' ? pending.previousPhone ?? '' : current.phone, contactMethods: current.contactMethods.filter(method => method !== temporary)};
  return binding(baseline) === expectedBinding ? baseline : null;
}
