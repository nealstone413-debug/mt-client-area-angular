import {describe, expect, it, vi} from 'vitest';
import {readVibe} from './vibe-read';

describe('VibeCode read retry', () => {
  const url = new URL('https://vibecode.bitrix24.tech/v1/deals');
  it('retries a short queue rejection once', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({error: {code: 'QUEUE_OVERFLOW'}}), {status: 429, headers: {'Retry-After': '0'}})).mockResolvedValueOnce(new Response('{}'));
    expect((await readVibe(request, url, {})).status).toBe(200);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('does not retry long waits or method quarantine', async () => {
    for (const code of ['QUEUE_TIMEOUT', 'TIMEOUT_QUARANTINE', 'OPERATION_TIME_LIMIT']) {
      const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({error: {code, retryAfter: 300}}), {status: 429}));
      await expect(readVibe(request, url, {})).rejects.toThrow(`CRM_${code}`);
      expect(request).toHaveBeenCalledTimes(1);
    }
  });
});
