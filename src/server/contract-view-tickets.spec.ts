import {describe, expect, it} from 'vitest';
import {ContractViewTickets} from './contract-view-tickets';

describe('ContractViewTickets', () => {
  it('issues an opaque token and returns the stored PDF while valid', () => {
    const store = new ContractViewTickets(60_000, 10);
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const ticket = store.issue('crm:1:2', pdf, 1_000);

    expect(ticket.token).toMatch(/^[A-Za-z0-9_-]{32,64}$/);
    expect(ticket.expiresAt).toBe(61_000);
    expect(store.read(ticket.token, 30_000)?.toString()).toBe('%PDF-');
  });

  it('expires tickets after TTL and rejects malformed tokens', () => {
    const store = new ContractViewTickets(5_000, 10);
    const ticket = store.issue('crm:1:2', new Uint8Array([1, 2, 3]), 1_000);

    expect(store.read('../etc/passwd', 2_000)).toBeNull();
    expect(store.read('short', 2_000)).toBeNull();
    expect(store.read(ticket.token, 6_000)).toBeNull();
  });

  it('revokes only tickets belonging to the logged-out client', () => {
    const store = new ContractViewTickets(60_000, 10);
    const first = store.issue('crm:1:10', new Uint8Array([1]), 1_000);
    const second = store.issue('crm:1:20', new Uint8Array([2]), 1_000);

    store.revokeForClient('crm:1:10');

    expect(store.read(first.token, 2_000)).toBeNull();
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
