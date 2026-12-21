import {describe, expect, it, vi} from 'vitest';
import {readSessionAuthority, SessionAuthority, type AuthoritySnapshot} from './session-authority';

const account = {id: 87, contactId: 42, contactIds: [42], ufCrm71Email: 'User@Example.com', ufCrm71Phone: '8 (999) 123-45-67'};
const contact = {id: 42, fm: [{typeId: 'PHONE', value: '+7 999 123-45-67'}, {typeId: 'EMAIL', value: 'user@example.com'}]};
const response = (data: unknown, meta?: unknown) => new Response(JSON.stringify({success: true, data, ...(meta ? {meta} : {})}));

describe('CRM session authority', () => {
  it('normalizes account and contact data and detects changes in either', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response([account], {hasMore: false})).mockResolvedValueOnce(response(contact));
    const snapshot = await readSessionAuthority('key', '87', '42', fetcher);
    expect(snapshot).toEqual({email: 'user@example.com', phone: '+79991234567', contactMethods: ['EMAIL:user@example.com', 'PHONE:+79991234567']});
    const authority = new SessionAuthority(() => Buffer.alloc(32, 1), async () => snapshot);
    const original = authority.binding('crm:87:42', snapshot!);
    expect(authority.binding('crm:87:42', {...snapshot!, email: 'new@example.com'})).not.toBe(original);
    expect(authority.binding('crm:87:42', {...snapshot!, phone: '+79990000000'})).not.toBe(original);
    expect(authority.binding('crm:87:42', {...snapshot!, contactMethods: []})).not.toBe(original);
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain('user@example.com');
  });
  it('treats missing or relinked accounts as invalid and CRM failure as unavailable', async () => {
    const missing = vi.fn<typeof fetch>().mockResolvedValue(response([], {hasMore: false}));
    await expect(readSessionAuthority('key', '87', '42', missing)).resolves.toBeNull();
    const relinked = vi.fn<typeof fetch>().mockResolvedValue(response([{...account, contactId: 43, contactIds: [43]}], {hasMore: false}));
    await expect(readSessionAuthority('key', '87', '42', relinked)).resolves.toBeNull();
    const failed = vi.fn<typeof fetch>().mockResolvedValue(new Response('', {status: 503}));
    await expect(readSessionAuthority('key', '87', '42', failed)).rejects.toThrow('AUTHORITY_UNAVAILABLE');
    const missingContact = vi.fn<typeof fetch>().mockResolvedValueOnce(response([account], {hasMore: false})).mockResolvedValueOnce(new Response('', {status: 404}));
    await expect(readSessionAuthority('key', '87', '42', missingContact)).resolves.toBeNull();
  });
  it('expires and bypasses cache without serving stale values after failures', async () => {
    let now = 1000;
    const original: AuthoritySnapshot = {email: 'a@example.com', phone: '', contactMethods: []};
    const loader = vi.fn().mockResolvedValueOnce(original).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({...original, email: 'b@example.com'});
    const authority = new SessionAuthority(() => Buffer.alloc(32, 1), loader, () => now);
    expect(await authority.current('87', '42')).toEqual(original);
    expect(await authority.current('87', '42')).toEqual(original);
    await expect(authority.current('87', '42', true)).rejects.toThrow('offline');
    now += 10_001;
    expect((await authority.current('87', '42'))?.email).toBe('b@example.com');
  });
  it('does not reuse a stale in-flight lookup after invalidation', async () => {
    let resolveOld!: (value: AuthoritySnapshot) => void;
    const old: AuthoritySnapshot = {email: 'old@example.com', phone: '', contactMethods: []};
    const fresh: AuthoritySnapshot = {email: 'new@example.com', phone: '', contactMethods: []};
    const loader = vi.fn().mockImplementationOnce(() => new Promise<AuthoritySnapshot>(resolve => { resolveOld = resolve; })).mockResolvedValueOnce(fresh);
    const authority = new SessionAuthority(() => Buffer.alloc(32, 1), loader);
    const first = authority.current('87', '42');
    authority.invalidate();
    resolveOld(old);
    expect(await first).toEqual(fresh);
    expect(await authority.current('87', '42')).toEqual(fresh);
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
