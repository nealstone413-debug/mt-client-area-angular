/** Load summaries independently, without flooding the portal's shared queue. */
export async function preloadBookings<T>(
  ids: readonly string[], load: (id: string) => Promise<T>,
  onResult: (id: string, result: PromiseSettledResult<T>) => void,
  isCurrent: () => boolean, concurrency = 3,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (isCurrent() && next < ids.length) {
      const id = ids[next++];
      let result: PromiseSettledResult<T>;
      try { result = {status: 'fulfilled', value: await load(id)}; }
      catch (reason) { result = {status: 'rejected', reason}; }
      if (isCurrent()) onResult(id, result);
    }
  };
  await Promise.all(Array.from({length: Math.min(ids.length, Math.max(1, concurrency))}, worker));
}
