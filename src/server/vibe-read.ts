/** Retry only explicitly rejected read requests; never use for CRM or payment writes. */
export async function readVibe(request: typeof fetch, url: URL, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await request(url, init);
    if (response.status !== 429) return response;
    let error: unknown;
    try { error = (await response.clone().json())?.error; } catch { /* no structured code */ }
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    const allowed = ['QUEUE_OVERFLOW', 'QUEUE_TIMEOUT', 'OPERATION_TIME_LIMIT', 'TIMEOUT_QUARANTINE'];
    if (!allowed.includes(code)) throw new Error('CRM_RATE_LIMITED');
    const header = response.headers.get('retry-after');
    const bodyDelay = typeof error === 'object' && error !== null && 'retryAfter' in error ? Number(error.retryAfter) : NaN;
    const seconds = header === null ? bodyDelay : Number(header);
    // Do not hold a user request for long waits, or occupy the five-minute recovery probe.
    if (attempt > 0 || !['QUEUE_OVERFLOW', 'QUEUE_TIMEOUT'].includes(code) || !Number.isFinite(seconds) || seconds < 0 || seconds > 2) {
      throw new Error(`CRM_${code}`);
    }
    await new Promise<void>(resolve => setTimeout(resolve, seconds * 1000 + Math.random() * 250));
    if (init.signal?.aborted) throw new Error('CRM_READ_ABORTED');
  }
}
