import {createHash} from 'node:crypto';
import type {CustomerBookingDetail} from '../shared/customer-detail.models';
import type {CustomerPaymentData} from '../shared/customer-payment.models';
import type {CustomerOverview} from './customer-overview';

export interface CachedMedia {
  readonly bytes: Buffer;
  readonly type: string;
  readonly etag: string;
}

interface CacheEntry<V> {
  readonly value: V;
  readonly expiresAt: number;
  readonly sizeBytes: number;
}

interface TtlLruCacheOptions<V> {
  readonly maxEntries: number;
  readonly defaultTtlMs: number;
  readonly maxTotalBytes?: number;
  readonly sizeOf?: (value: V) => number;
  readonly now?: () => number;
}

/**
 * Bounded in-memory TTL + LRU cache with in-flight request coalescing and
 * generation-guarded invalidation (prevents a slow in-flight load from
 * repopulating stale data after an explicit mutation/invalidation).
 */
export class TtlLruCache<V> {
  private readonly entries = new Map<string, CacheEntry<V>>();
  private readonly inFlight = new Map<string, Promise<V>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly maxTotalBytes: number;
  private readonly sizeOf: (value: V) => number;
  private readonly now: () => number;
  private totalBytes = 0;
  private generation = 0;

  constructor(options: TtlLruCacheOptions<V>) {
    this.maxEntries = Math.max(1, options.maxEntries);
    this.defaultTtlMs = Math.max(1, options.defaultTtlMs);
    this.maxTotalBytes = options.maxTotalBytes ?? Number.POSITIVE_INFINITY;
    this.sizeOf = options.sizeOf ?? (() => 0);
    this.now = options.now ?? (() => Date.now());
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.removeEntry(key, entry);
      return undefined;
    }
    // Refresh LRU position.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs = this.defaultTtlMs): void {
    const sizeBytes = Math.max(0, this.sizeOf(value));
    if (sizeBytes > this.maxTotalBytes) {
      this.delete(key);
      return;
    }
    const existing = this.entries.get(key);
    if (existing) {
      this.removeEntry(key, existing);
    }
    const expiresAt = this.now() + Math.max(1, ttlMs);
    this.entries.set(key, {value, expiresAt, sizeBytes});
    this.totalBytes += sizeBytes;
    this.evictIfNeeded();
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<V>,
    options?: {ttlMs?: number; shouldCache?: (value: V) => boolean},
  ): Promise<V> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const existingJob = this.inFlight.get(key);
    if (existingJob) return existingJob;

    const startGeneration = this.generation;
    const job = (async () => {
      const value = await loader();
      const shouldCache = options?.shouldCache ? options.shouldCache(value) : true;
      if (shouldCache && this.generation === startGeneration) {
        this.set(key, value, options?.ttlMs ?? this.defaultTtlMs);
      }
      return value;
    })();

    this.inFlight.set(key, job);
    try {
      return await job;
    } finally {
      if (this.inFlight.get(key) === job) {
        this.inFlight.delete(key);
      }
    }
  }

  delete(key: string): void {
    this.generation++;
    const entry = this.entries.get(key);
    if (entry) this.removeEntry(key, entry);
    this.inFlight.delete(key);
  }

  deleteByPrefix(prefix: string): void {
    this.generation++;
    for (const [key, entry] of this.entries) {
      if (key.startsWith(prefix)) {
        this.removeEntry(key, entry);
      }
    }
    for (const key of this.inFlight.keys()) {
      if (key.startsWith(prefix)) {
        this.inFlight.delete(key);
      }
    }
  }

  clear(): void {
    this.generation++;
    this.entries.clear();
    this.inFlight.clear();
    this.totalBytes = 0;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  private removeEntry(key: string, entry: CacheEntry<V>): void {
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.sizeBytes);
  }

  private evictIfNeeded(): void {
    const currentNow = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= currentNow) {
        this.removeEntry(key, entry);
      }
    }
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxTotalBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      if (oldest) this.removeEntry(oldestKey, oldest);
    }
  }
}

export function computeStrongEtag(bytes: Buffer, contentType: string): string {
  const hash = createHash('sha256').update(contentType).update('\0').update(bytes).digest('base64url').slice(0, 27);
  return `"${hash}"`;
}

export function matchesIfNoneMatch(headerValue: string | string[] | undefined, etag: string): boolean {
  if (!headerValue) return false;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  if (!raw.trim()) return false;
  const normalizedTarget = stripWeakPrefix(etag.trim());
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    if (candidate === '*') return true;
    if (stripWeakPrefix(candidate) === normalizedTarget) return true;
  }
  return false;
}

function stripWeakPrefix(tag: string): string {
  return tag.startsWith('W/') ? tag.slice(2).trim() : tag;
}

export interface CustomerCrmCacheOptions {
  readonly now?: () => number;
  readonly overviewTtlMs?: number;
  readonly bookingTtlMs?: number;
  readonly paymentDataTtlMs?: number;
  readonly serviceCategoriesTtlMs?: number;
  readonly coverTtlMs?: number;
  readonly avatarTtlMs?: number;
}

/**
 * Per-account isolated server-side CRM and media cache for the customer cabinet.
 * Every user-scoped entry is prefixed with `acct:<accountId>:<contactId>:` so
 * authenticated sessions can never share cached responses across accounts.
 */
export class CustomerCrmCache {
  private readonly overviews: TtlLruCache<CustomerOverview>;
  private readonly bookings: TtlLruCache<CustomerBookingDetail>;
  private readonly paymentData: TtlLruCache<CustomerPaymentData>;
  private readonly serviceCategories: TtlLruCache<ReadonlyMap<string, string>>;
  private readonly covers: TtlLruCache<CachedMedia | null>;
  private readonly avatars: TtlLruCache<CachedMedia | null>;

  constructor(options: CustomerCrmCacheOptions = {}) {
    const now = options.now ?? (() => Date.now());
    this.overviews = new TtlLruCache<CustomerOverview>({
      maxEntries: 200,
      defaultTtlMs: options.overviewTtlMs ?? 45_000,
      now,
    });
    this.bookings = new TtlLruCache<CustomerBookingDetail>({
      maxEntries: 600,
      defaultTtlMs: options.bookingTtlMs ?? 60_000,
      now,
    });
    this.paymentData = new TtlLruCache<CustomerPaymentData>({
      maxEntries: 300,
      defaultTtlMs: options.paymentDataTtlMs ?? 20_000,
      now,
    });
    this.serviceCategories = new TtlLruCache<ReadonlyMap<string, string>>({
      maxEntries: 4,
      defaultTtlMs: options.serviceCategoriesTtlMs ?? 10 * 60_000,
      now,
    });
    this.covers = new TtlLruCache<CachedMedia | null>({
      maxEntries: 120,
      defaultTtlMs: options.coverTtlMs ?? 15 * 60_000,
      maxTotalBytes: 16 * 1024 * 1024,
      sizeOf: (item) => item?.bytes.byteLength ?? 0,
      now,
    });
    this.avatars = new TtlLruCache<CachedMedia | null>({
      maxEntries: 150,
      defaultTtlMs: options.avatarTtlMs ?? 5 * 60_000,
      maxTotalBytes: 4 * 1024 * 1024,
      sizeOf: (item) => item?.bytes.byteLength ?? 0,
      now,
    });
  }

  private accountPrefix(accountId: string, contactId: string): string {
    return `acct:${accountId}:${contactId}:`;
  }

  getOverview(
    accountId: string,
    contactId: string,
    loader: () => Promise<CustomerOverview>,
  ): Promise<CustomerOverview> {
    return this.overviews.getOrLoad(`${this.accountPrefix(accountId, contactId)}overview`, loader);
  }

  getBookingDetail(
    accountId: string,
    contactId: string,
    bookingId: string,
    loader: () => Promise<CustomerBookingDetail>,
  ): Promise<CustomerBookingDetail> {
    return this.bookings.getOrLoad(
      `${this.accountPrefix(accountId, contactId)}booking:${bookingId}`,
      loader,
    );
  }

  getPaymentData(
    accountId: string,
    contactId: string,
    bookingId: string,
    loader: () => Promise<CustomerPaymentData>,
  ): Promise<CustomerPaymentData> {
    return this.paymentData.getOrLoad(
      `${this.accountPrefix(accountId, contactId)}payment:${bookingId}`,
      loader,
    );
  }

  getServiceCategories(
    loader: () => Promise<ReadonlyMap<string, string>>,
  ): Promise<ReadonlyMap<string, string>> {
    return this.serviceCategories.getOrLoad('crm:service-categories:137', loader, {
      shouldCache: (map) => map.size > 0,
    });
  }

  getCover(
    accountId: string,
    contactId: string,
    bookingId: string,
    loader: () => Promise<{bytes: Buffer; type: string} | null>,
  ): Promise<CachedMedia | null> {
    return this.covers.getOrLoad(
      `${this.accountPrefix(accountId, contactId)}cover:${bookingId}`,
      async () => {
        const result = await loader();
        if (!result) return null;
        return {
          bytes: result.bytes,
          type: result.type,
          etag: computeStrongEtag(result.bytes, result.type),
        };
      },
      {
        // Do not long-cache absent covers so newly generated/uploaded covers appear promptly.
        shouldCache: (media) => media !== null,
      },
    );
  }

  getAvatar(
    accountId: string,
    contactId: string,
    loader: () => Promise<{bytes: Buffer; type: string} | null>,
  ): Promise<CachedMedia | null> {
    return this.avatars.getOrLoad(
      `${this.accountPrefix(accountId, contactId)}avatar`,
      async () => {
        const result = await loader();
        if (!result) return null;
        return {
          bytes: result.bytes,
          type: result.type,
          etag: computeStrongEtag(result.bytes, result.type),
        };
      },
    );
  }

  /** Invalidates profile-derived data (overview, avatar, payment metadata) for one account. */
  invalidateProfile(accountId: string, contactId: string): void {
    const prefix = this.accountPrefix(accountId, contactId);
    this.overviews.deleteByPrefix(prefix);
    this.avatars.deleteByPrefix(prefix);
    this.paymentData.deleteByPrefix(prefix);
  }

  /** Invalidates financial & booking data (overview, bookings, payment metadata) for one account. */
  invalidateAccountFinancials(accountId: string, contactId: string): void {
    const prefix = this.accountPrefix(accountId, contactId);
    this.overviews.deleteByPrefix(prefix);
    this.bookings.deleteByPrefix(prefix);
    this.paymentData.deleteByPrefix(prefix);
  }

  /** Invalidates all cached CRM financial/booking snapshots (used on verified bank webhooks). */
  invalidateAllFinancials(): void {
    this.overviews.clear();
    this.bookings.clear();
    this.paymentData.clear();
  }

  clearAll(): void {
    this.overviews.clear();
    this.bookings.clear();
    this.paymentData.clear();
    this.serviceCategories.clear();
    this.covers.clear();
    this.avatars.clear();
  }
}
