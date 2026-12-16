import {describe, expect, it} from 'vitest';
import {
  computeStrongEtag,
  CustomerCrmCache,
  matchesIfNoneMatch,
  TtlLruCache,
} from './customer-cache';

describe('TtlLruCache', () => {
  it('coalesces concurrent loads and serves cached results within TTL', async () => {
    let clock = 1_000;
    let calls = 0;
    const cache = new TtlLruCache<string>({maxEntries: 10, defaultTtlMs: 5_000, now: () => clock});

    const loader = async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return `v-${calls}`;
    };

    const [a, b, c] = await Promise.all([
      cache.getOrLoad('k1', loader),
      cache.getOrLoad('k1', loader),
      cache.getOrLoad('k1', loader),
    ]);
    expect(calls).toBe(1);
    expect([a, b, c]).toEqual(['v-1', 'v-1', 'v-1']);

    clock += 4_000;
    expect(await cache.getOrLoad('k1', loader)).toBe('v-1');
    expect(calls).toBe(1);

    clock += 2_000;
    expect(await cache.getOrLoad('k1', loader)).toBe('v-2');
    expect(calls).toBe(2);
  });

  it('evicts least-recently-used entries and respects byte budgets', () => {
    const clock = 1_000;
    const cache = new TtlLruCache<Buffer>({
      maxEntries: 5,
      defaultTtlMs: 10_000,
      maxTotalBytes: 10,
      sizeOf: (buf) => buf.byteLength,
      now: () => clock,
    });

    cache.set('a', Buffer.alloc(4));
    cache.set('b', Buffer.alloc(4));
    // Touch 'a' so 'b' becomes least-recently-used.
    expect(cache.get('a')?.byteLength).toBe(4);
    cache.set('c', Buffer.alloc(4));

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')?.byteLength).toBe(4);
    expect(cache.get('c')?.byteLength).toBe(4);
    expect(cache.bytes).toBe(8);
  });

  it('does not repopulate cache with stale in-flight data after invalidation', async () => {
    const cache = new TtlLruCache<string>({maxEntries: 10, defaultTtlMs: 10_000});
    let resolveLoad!: (value: string) => void;
    const pending = cache.getOrLoad(
      'acct:1:2:overview',
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    cache.deleteByPrefix('acct:1:2:');
    resolveLoad('stale-value');
    expect(await pending).toBe('stale-value');
    expect(cache.get('acct:1:2:overview')).toBeUndefined();
  });
});

describe('CustomerCrmCache & ETag helpers', () => {
  it('isolates cached entries strictly by accountId and contactId', async () => {
    const cache = new CustomerCrmCache();
    let calls = 0;

    const first = await cache.getOverview('10', '100', async () => {
      calls++;
      return {profile: {fullName: 'Alice', email: 'a@example.com', phone: '+7000'}, bookings: []};
    });
    const second = await cache.getOverview('20', '200', async () => {
      calls++;
      return {profile: {fullName: 'Bob', email: 'b@example.com', phone: '+7111'}, bookings: []};
    });

    expect(calls).toBe(2);
    expect(first.profile.fullName).toBe('Alice');
    expect(second.profile.fullName).toBe('Bob');

    cache.invalidateProfile('10', '100');
    const refreshedFirst = await cache.getOverview('10', '100', async () => {
      calls++;
      return {profile: {fullName: 'Alice Updated', email: 'a@example.com', phone: '+7000'}, bookings: []};
    });
    const cachedSecond = await cache.getOverview('20', '200', async () => {
      calls++;
      return {profile: {fullName: 'Should Not Run', email: '', phone: ''}, bookings: []};
    });

    expect(calls).toBe(3);
    expect(refreshedFirst.profile.fullName).toBe('Alice Updated');
    expect(cachedSecond.profile.fullName).toBe('Bob');
  });

  it('computes deterministic ETags and matches If-None-Match headers', () => {
    const body = Buffer.from('sample-webp-bytes');
    const etag = computeStrongEtag(body, 'image/webp');
    expect(etag).toMatch(/^"[A-Za-z0-9_-]+"$/);
    expect(computeStrongEtag(body, 'image/png')).not.toBe(etag);

    expect(matchesIfNoneMatch(etag, etag)).toBe(true);
    expect(matchesIfNoneMatch(`W/${etag}`, etag)).toBe(true);
    expect(matchesIfNoneMatch(`"other", ${etag}`, etag)).toBe(true);
    expect(matchesIfNoneMatch('*', etag)).toBe(true);
    expect(matchesIfNoneMatch('"different"', etag)).toBe(false);
    expect(matchesIfNoneMatch(undefined, etag)).toBe(false);
  });

  it('does not cache null covers so newly generated covers are served immediately', async () => {
    const cache = new CustomerCrmCache();
    let attempt = 0;

    const first = await cache.getCover('1', '2', '99', async () => {
      attempt++;
      return null;
    });
    expect(first).toBeNull();

    const second = await cache.getCover('1', '2', '99', async () => {
      attempt++;
      return {bytes: Buffer.from('img'), type: 'image/webp'};
    });
    expect(attempt).toBe(2);
    expect(second?.type).toBe('image/webp');
    expect(second?.etag).toBeTruthy();

    const third = await cache.getCover('1', '2', '99', async () => {
      attempt++;
      return {bytes: Buffer.from('new'), type: 'image/webp'};
    });
    expect(attempt).toBe(2);
    expect(third?.etag).toBe(second?.etag);
  });
});
