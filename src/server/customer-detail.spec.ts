import {describe, expect, it, vi} from 'vitest';
import {downloadCustomerDocument, loadCustomerBookingDetail} from './customer-detail';

const account = {id: 87, contactId: 8229, contactIds: [8229], ufCrm71Email: 'client@example.com'};
const booking = {id: 15, title: 'Путешествие', contactId: 8229, categoryId: 11};
const deal = {...booking, ufCrm_1625731524: '2027-01-01', ufCrm_1625731552: '2027-01-08',
  ufCrm_1670873443: [{id: 99, url: 'https://secret.invalid'}, {id: 100}],
  ufCrm_1677344018905: {id: 101}, ufCrm_1668808431275: 'https://contract.invalid'};
const page = (data: unknown[]) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));
const requestForDetail = (record = deal) => vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(page([booking])).mockResolvedValueOnce(page([record]))
  .mockResolvedValueOnce(page([{id: 5, parentId2: 15, ufCrm27_1675709281765: 'Иванова', ufCrm27_1675709297351: 'Анна'}]))
  .mockResolvedValueOnce(page([{id: 6, parentId2: 15, title: 'Проживание', ufCrm29_1654423422178: 'Отель'}]));

describe('customer booking details', () => {
  it('maps linked information without exposing CRM file URLs', async () => {
    const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', requestForDetail());
    expect(detail.tourists[0].name).toBe('Иванова Анна');
    expect(detail.services[0].hotel).toBe('Отель');
    expect(detail.documents).toEqual([{id: '99', title: 'Документ 1'}, {id: '100', title: 'Документ 2'}]);
    expect(JSON.stringify(detail)).not.toContain('secret.invalid');
    expect(JSON.stringify(detail)).not.toContain('contract.invalid');
  });

  it('handles an empty document field without treating contracts as tour documents', async () => {
    for (const empty of [[], null, false, '']) {
      const request = requestForDetail({...deal, ufCrm_1670873443: empty} as unknown as typeof deal);
      const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', request);
      expect(detail.documents).toEqual([]);
    }
  });

  it('does not silently treat an unavailable or malformed document field as empty', async () => {
    const missing = {...deal} as Partial<typeof deal>;
    delete missing.ufCrm_1670873443;
    await expect(loadCustomerBookingDetail('key', '87', '8229', '15', requestForDetail(missing as typeof deal))).rejects.toThrow('CRM_DOCUMENT_FIELD_UNAVAILABLE');
    await expect(loadCustomerBookingDetail('key', '87', '8229', '15', requestForDetail({...deal, ufCrm_1670873443: [{id: 'bad'}]}))).rejects.toThrow('CRM_DOCUMENT_FIELD_INVALID');
  });

  it('denies foreign bookings and mismatched child records', async () => {
    const foreign = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(page([booking]));
    await expect(loadCustomerBookingDetail('key', '87', '8229', '16', foreign)).rejects.toThrow('NOT_FOUND');
    expect(foreign).toHaveBeenCalledTimes(2);
    const mismatch = vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(page([booking])).mockResolvedValueOnce(page([deal]))
      .mockResolvedValueOnce(page([{id: 5, parentId2: 16}])).mockResolvedValueOnce(page([]));
    await expect(loadCustomerBookingDetail('key', '87', '8229', '15', mismatch)).rejects.toThrow('CRM_OWNERSHIP_MISMATCH');
  });

  it('downloads only an attached file via the fixed CRM endpoint', async () => {
    const request = requestForDetail().mockResolvedValueOnce(new Response('test', {headers: {'content-type': 'application/pdf'}}));
    const result = await downloadCustomerDocument('key', '87', '8229', '15', '99', request);
    expect(result.filename).toBe('document.pdf');
    expect(new TextDecoder().decode(result.body)).toBe('test');
    expect(String(request.mock.calls[5][0])).toBe('https://vibecode.bitrix24.tech/v1/deals/15/files/ufCrm_1670873443/99/download');
    const denied = requestForDetail();
    await expect(downloadCustomerDocument('key', '87', '8229', '15', '101', denied)).rejects.toThrow('NOT_FOUND');
    expect(denied).toHaveBeenCalledTimes(5);
  });
});
