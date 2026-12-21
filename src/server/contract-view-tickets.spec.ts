import {describe, expect, it} from 'vitest';
import {ContractViewTickets} from './contract-view-tickets';

describe('ContractViewTickets', () => {
  it('binds a ticket to the originating session and booking', () => {
    const store = new ContractViewTickets();
    const ticket = store.begin('crm:1:2', undefined, Date.now(), 'session-a', '15');
    expect(store.belongsTo(ticket.token, 'crm:1:2', 'session-a')).toBe(true);
    expect(store.belongsTo(ticket.token, 'crm:1:2', 'session-b')).toBe(false);
    expect(store.belongsTo(ticket.token, 'crm:1:3', 'session-a')).toBe(false);
    expect(store.bookingFor(ticket.token, 'crm:1:2', 'session-a')).toBe('15');
    store.revokeForClient('crm:1:2');
    expect(store.belongsTo(ticket.token, 'crm:1:2', 'session-a')).toBe(false);
  });
  it('tracks pending -> ready lifecycle with client-provided high-entropy token', () => {
    const store = new ContractViewTickets(60_000, 10, 90_000, 30_000);
    const requested = 'a'.repeat(43);
    const pending = store.begin('crm:1:2', requested, 1_000);

    expect(pending.token).toBe(requested);
    expect(store.getStatus(requested, 2_000)).toEqual({status: 'pending'});
    expect(store.read(requested, 2_000)).toBeNull();

    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const completed = store.complete(requested, pdf, 5_000);
    expect(completed?.expiresAt).toBe(65_000);
    expect(store.getStatus(requested, 10_000)).toEqual({status: 'ready'});
    expect(store.read(requested, 10_000)?.toString()).toBe('%PDF-');
  });

  it('refuses to overwrite an existing token on collision and rejects weak tokens', () => {
    const store = new ContractViewTickets(60_000, 10);
    const existing = 'b'.repeat(43);
    store.begin('crm:1:1', existing, 1_000);

    const collided = store.begin('crm:1:2', existing, 2_000);
    expect(collided.token).not.toBe(existing);
    expect(collided.token).toMatch(/^[A-Za-z0-9_-]{32,64}$/);

    const weak = store.begin('crm:1:2', 'too-short', 2_000);
    expect(weak.token).not.toBe('too-short');
    expect(weak.token).toMatch(/^[A-Za-z0-9_-]{32,64}$/);
  });

  it('surfaces localized error status on failure and expires it after error TTL', () => {
    const store = new ContractViewTickets(60_000, 10, 90_000, 5_000);
    const ticket = store.begin('crm:1:2', undefined, 1_000);
    store.fail(ticket.token, 'Не хватает данных', 2_000);

    expect(store.getStatus(ticket.token, 4_000)).toEqual({status: 'error', message: 'Не хватает данных'});
    expect(store.read(ticket.token, 4_000)).toBeNull();
    expect(store.getStatus(ticket.token, 7_000)).toEqual({status: 'missing'});
  });

  it('expires ready tickets after TTL and rejects malformed tokens', () => {
    const store = new ContractViewTickets(5_000, 10);
    const ticket = store.issue('crm:1:2', new Uint8Array([1, 2, 3]), 1_000);

    expect(store.read('../etc/passwd', 2_000)).toBeNull();
    expect(store.getStatus('short', 2_000)).toEqual({status: 'missing'});
    expect(store.read(ticket.token, 6_000)).toBeNull();
    expect(store.getStatus(ticket.token, 6_000)).toEqual({status: 'missing'});
  });

  it('revokes only tickets belonging to the logged-out client', () => {
    const store = new ContractViewTickets(60_000, 10);
    const first = store.issue('crm:1:10', new Uint8Array([1]), 1_000);
    const second = store.issue('crm:1:20', new Uint8Array([2]), 1_000);

    store.revokeForClient('crm:1:10');

    expect(store.read(first.token, 2_000)).toBeNull();
    expect(store.getStatus(first.token, 2_000)).toEqual({status: 'missing'});
    expect(store.read(second.token, 2_000)).not.toBeNull();
  });

  it('evicts the oldest ticket when max capacity is reached', () => {
    const store = new ContractViewTickets(60_000, 2);
    const a = store.issue('crm:1:1', new Uint8Array([1]), 1_000);
    const b = store.issue('crm:1:1', new Uint8Array([2]), 1_001);
    const c = store.issue('crm:1:1', new Uint8Array([3]), 1_002);

    expect(store.read(a.token, 2_000)).toBeNull();
    expect(store.read(b.token, 2_000)).not.toBeNull();
    expect(store.read(c.token, 2_000)).not.toBeNull();
  });
});
