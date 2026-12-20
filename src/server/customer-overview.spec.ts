import {describe, expect, it, vi} from 'vitest';
import {loadCustomerOverview} from './customer-overview';

const account = {id: 87, contactId: 8229, contactIds: [8229], ufCrm71Email: 'client@example.com', ufCrm71Name: 'Анна', ufCrm71LastName: 'Иванова'};
const deal = {id: 15, title: 'Путешествие', contactId: 8229, categoryId: 11};
const result = (data: unknown[], hasMore = false) => new Response(JSON.stringify({success: true, data, meta: {hasMore}}));

describe('loadCustomerOverview', () => {
  it('returns only the linked profile and paginates owned bookings', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(result([account])).mockResolvedValueOnce(result([deal], true)).mockResolvedValueOnce(result([{...deal, id: 16}]));
    const data = await loadCustomerOverview('key', '87', '8229', request);
    expect(data.profile.fullName).toBe('Иванова Анна');
    expect(data.bookings.map((x) => x.id)).toEqual(['15', '16']);
    expect(new URL(String(request.mock.calls[2][0])).searchParams.get('offset')).toBe('1');
    const params = new URL(String(request.mock.calls[1][0])).searchParams;
    expect(params.get('limit')).toBe('50');
    expect(params.get('withTotal')).toBe('false');
  });

  it('refuses a changed contact or any foreign booking', async () => {
    const wrongAccount = vi.fn<typeof fetch>().mockResolvedValueOnce(result([{...account, contactId: 1, contactIds: [1]}]));
    await expect(loadCustomerOverview('key', '87', '8229', wrongAccount)).rejects.toThrow('ACCOUNT_UNAVAILABLE');
    const foreignDeal = vi.fn<typeof fetch>().mockResolvedValueOnce(result([account])).mockResolvedValueOnce(result([{...deal, contactId: 1}]));
    await expect(loadCustomerOverview('key', '87', '8229', foreignDeal)).rejects.toThrow('CRM_OWNERSHIP_MISMATCH');
  });

  it('reports CRM errors rather than treating them as an empty list', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('', {status: 503}));
    await expect(loadCustomerOverview('key', '87', '8229', request)).rejects.toThrow('CRM_UNAVAILABLE');
  });

  it('includes the end date in the initial summary for every booking', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(result([account])).mockResolvedValueOnce(result([
      {...deal, ufCrm_1625731552: '2021-08-21T03:00:00+03:00'},
      {...deal, id: 16, ufCrm_1625731552: null},
    ]));
    const overview = await loadCustomerOverview('key', '87', '8229', request);
    expect(overview.bookings.map((booking) => booking.endDate)).toEqual(['2021-08-21', null]);
    expect(new URL(String(request.mock.calls[1][0])).searchParams.get('select')).toContain('ufCrm_1625731552');
  });
});
