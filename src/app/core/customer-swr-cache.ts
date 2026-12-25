import type {CustomerBookingDetail} from '../../shared/customer-detail.models';

export interface CustomerOverviewSnapshot {
  readonly profile: {fullName: string; email: string; phone: string};
  readonly bookings: {id: string; title: string; endDate?: string | null}[];
}

export interface CustomerSwrSnapshot {
  readonly overview: CustomerOverviewSnapshot;
  readonly bookingDetails: Record<string, CustomerBookingDetail>;
  readonly savedAt: number;
}

interface StoredSwrEnvelope {
  readonly v: 1;
  readonly scope: string;
  readonly savedAt: number;
  readonly expiresAt: number;
  readonly overview: CustomerOverviewSnapshot;
  readonly bookingDetails: Record<string, CustomerBookingDetail>;
}

const STORAGE_KEY = 'megapolus.customer.swr.v1';
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_BOOKINGS = 12;

function getStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) return override;
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * Strips personal contact details, tourist lists, document references, and base64
 * manager details before saving a lightweight overview/tours summary to sessionStorage.
 */
function sanitizeBookingSummary(detail: CustomerBookingDetail): CustomerBookingDetail {
  return {
    id: detail.id,
    title: detail.title,
    stageId: detail.stageId,
    startDate: detail.startDate,
    endDate: detail.endDate,
    financials: detail.financials,
    payments: detail.payments,
    manager: null,
    tourists: [],
    services: detail.services,
    documents: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readCustomerSwrSnapshot(
  scope: string | null,
  options?: {now?: number; storage?: Storage | null},
): CustomerSwrSnapshot | null {
  const storage = getStorage(options?.storage);
  if (!storage || !scope) return null;

  let raw: string | null = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed['v'] !== 1) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    const now = options?.now ?? Date.now();
    const storedScope = parsed['scope'];
    const expiresAt = parsed['expiresAt'];
    const savedAt = parsed['savedAt'];
    if (
      typeof storedScope !== 'string' ||
      storedScope !== scope ||
      typeof expiresAt !== 'number' ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= now ||
      typeof savedAt !== 'number' ||
      !Number.isFinite(savedAt)
    ) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }

    const overview = parsed['overview'];
    const bookingDetails = parsed['bookingDetails'];
    if (
      !isRecord(overview) ||
      !isRecord(overview['profile']) ||
      typeof overview['profile']['fullName'] !== 'string' ||
      !Array.isArray(overview['bookings']) ||
      !isRecord(bookingDetails)
    ) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }

    const bookings = overview['bookings'].filter(
      (item): item is {id: string; title: string; endDate?: string | null} =>
        isRecord(item) && typeof item['id'] === 'string' && typeof item['title'] === 'string',
    );
    // Older snapshots omitted dates, so they cannot classify cards before revalidation.
    if (bookings.some((booking) => booking.endDate === undefined)) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }

    return {
      overview: {
        profile: {
          fullName: overview['profile']['fullName'],
          email: '',
          phone: '',
        },
        bookings,
      },
      // Older snapshots may contain a manager from an earlier CRM assignment.
      // Do not present it until the currently displayed booking is refreshed.
      bookingDetails: Object.fromEntries(
        Object.entries(bookingDetails).filter(([, detail]) => isRecord(detail))
          .map(([id, detail]) => [id, {...detail as Record<string, unknown>, manager: null}]),
      ) as unknown as Record<string, CustomerBookingDetail>,
      savedAt,
    };
  } catch {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      /* Storage may be unavailable. */
    }
    return null;
  }
}

export function writeCustomerSwrSnapshot(
  scope: string | null,
  overview: CustomerOverviewSnapshot,
  bookingDetails: Record<string, CustomerBookingDetail>,
  options?: {now?: number; ttlMs?: number; storage?: Storage | null},
): void {
  const storage = getStorage(options?.storage);
  if (!storage || !scope) return;

  const now = options?.now ?? Date.now();
  const ttlMs = Math.max(1_000, options?.ttlMs ?? DEFAULT_TTL_MS);

  const sanitizedBookings = overview.bookings
    .slice(0, 50)
    .map((booking) => ({id: booking.id, title: booking.title, endDate: booking.endDate ?? null}));

  const sanitizedDetails: Record<string, CustomerBookingDetail> = {};
  let count = 0;
  for (const [id, detail] of Object.entries(bookingDetails)) {
    if (count >= MAX_CACHED_BOOKINGS) break;
    sanitizedDetails[id] = sanitizeBookingSummary(detail);
    count++;
  }

  const envelope: StoredSwrEnvelope = {
    v: 1,
    scope,
    savedAt: now,
    expiresAt: now + ttlMs,
    overview: {
      profile: {
        fullName: overview.profile.fullName,
        email: '',
        phone: '',
      },
      bookings: sanitizedBookings,
    },
    bookingDetails: sanitizedDetails,
  };

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    /* Ignore quota exceeded or private browsing errors. */
  }
}

export function clearCustomerSwrSnapshot(storageOverride?: Storage | null): void {
  const storage = getStorage(storageOverride);
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    /* Storage may be unavailable. */
  }
}
