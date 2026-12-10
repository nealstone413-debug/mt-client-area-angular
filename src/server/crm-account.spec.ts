import {describe, expect, it, vi} from 'vitest';
import {findAccountByEmail} from './crm-account';

function mockResult(data: unknown[], hasMore = false) {
  return vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({success: true, data, meta: {hasMore}})));
}

describe('findAccountByEmail', () => {
  it('requires a unique matching account with one explicit contact', async () => {
    const request = mockResult([{id: 12, ufCrm71Email: 'client@example.com', contactId: 34, contactIds: [34]}]);
    await expect(findAccountByEmail('key', 'CLIENT@example.com', request)).resolves.toEqual({accountId: '12', contactId: '34'});
    expect(request.mock.calls[0][1]?.headers).toMatchObject({'X-Crm-Api': 'v2'});
  });

  it('denies ambiguous, incomplete, mismatched or unlinked accounts', async () => {
    const row = {id: 12, ufCrm71Email: 'client@example.com', contactId: 34};
    for (const request of [mockResult([row, row]), mockResult([row], true), mockResult([{...row, contactId: null}]),
      mockResult([{...row, contactIds: [35]}]), mockResult([{...row, ufCrm71Email: 'other@example.com'}])]) {
      await expect(findAccountByEmail('key', 'client@example.com', request)).resolves.toBeNull();
    }
  });

  it('does not convert CRM errors into an empty result', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('', {status: 503}));
    await expect(findAccountByEmail('key', 'client@example.com', request)).rejects.toThrow('CRM_UNAVAILABLE');
  });
});
