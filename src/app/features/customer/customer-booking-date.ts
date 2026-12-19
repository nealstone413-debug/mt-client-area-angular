export function isPastBookingDate(
  endDate: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!endDate || !/^\d{4}-\d{2}-\d{2}/.test(endDate)) return false;
  const endMs = Date.parse(`${endDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(endMs)) return false;
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return endMs < todayUtc;
}
