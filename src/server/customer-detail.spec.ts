import {describe, expect, it, vi} from 'vitest';
import {downloadCustomerDocument, loadCustomerBookingDetail, loadManagerPhoto} from './customer-detail';

const account = {id: 87, contactId: 8229, contactIds: [8229], ufCrm71Email: 'client@example.com'};
const booking = {id: 15, title: 'Путешествие', contactId: 8229, categoryId: 11};
const deal = {...booking, stageId: 'C11:7', ufCrm_1625731524: '2027-01-01', ufCrm_1625731552: '2027-01-08',
  amount: 144357, currency: 'RUB', ufCrm_1657185878132: '145200|RUB', ufCrm_1657035345335: '100000|RUB', ufCrm_1657035369942: '44089|RUB',
  ufCrm_1670873443: [{id: 99, url: 'https://secret.invalid'}, {id: 100}],
  ufCrm_1677344018905: {id: 101}, ufCrm_1668808431275: 'https://contract.invalid'};
const page = (data: unknown[]) => new Response(JSON.stringify({success: true, data, meta: {hasMore: false}}));
const requestForDetail = (record = deal) => vi.fn<typeof fetch>().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(page([booking])).mockResolvedValueOnce(page([record]))
  .mockResolvedValueOnce(page([{id: 5, parentId2: 15, ufCrm27_1675709281765: 'Иванова', ufCrm27_1675709297351: 'Анна'}]))
  .mockResolvedValueOnce(page([{id: 6, parentId2: 15, title: 'Отель', categoryId: 7, ufCrm29_1654423422178: 'Отель'}]))
  .mockResolvedValueOnce(page([{id: 7, name: 'Проживание'}]))
  .mockResolvedValueOnce(page([]));

describe('customer booking details', () => {
  it('accepts a manager photo larger than 512 KB while retaining the size bound', async () => {
    const bytes = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(930_000)]);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes));
    const value = await loadManagerPhoto('https://cdn-ru.bitrix24.ru/b17918838/photo.png', fetcher);
    expect(value?.startsWith('data:image/png;base64,')).toBe(true);
  });
  it('maps linked information without exposing CRM file URLs', async () => {
    const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', requestForDetail());
    expect(detail.stageId).toBe('C11:7');
    expect(detail.manager).toBeNull();
    expect(detail.tourists[0].name).toBe('Иванова Анна');
    expect(detail.services[0].hotel).toBe('Отель');
    expect(detail.services[0]).toMatchObject({categoryId: '7', categoryName: 'Проживание'});
    expect(detail.financials).toEqual({price: {amount: 144357, currency: 'RUB'}, paid: {amount: 100000, currency: 'RUB'}, balance: {amount: 44089, currency: 'RUB'}});
    expect(detail.documents).toEqual([{id: '99', title: 'Документ 1'}, {id: '100', title: 'Документ 2'}]);
    expect(JSON.stringify(detail)).not.toContain('secret.invalid');
    expect(JSON.stringify(detail)).not.toContain('contract.invalid');
  });

  it('uses the responsible employee of the owned booking and only exposes safe fields', async () => {
    const request = requestForDetail({...deal, assignedById: 25} as typeof deal)
      .mockResolvedValueOnce(new Response(JSON.stringify({success: true, data: {
        id: 25, name: 'Елена', lastName: 'Иванова', workPosition: 'Менеджер', workPhone: '+7 (495) 000-00-00',
        personalMobile: '+7 900 000 00 00', personalPhoto: 'https://cdn-ru.bitrix24.ru/b123/main/abc/photo.jpg',
      }})))
      .mockResolvedValueOnce(new Response(Buffer.from([137,80,78,71,13,10,26,10,0])));
    const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', request);
    expect(detail.manager).toEqual({fullName: 'Елена Иванова', position: 'Менеджер', phone: '+7 (495) 000-00-00', photoUrl: `data:image/png;base64,${Buffer.from([137,80,78,71,13,10,26,10,0]).toString('base64')}`});
    expect(JSON.stringify(detail.manager)).not.toContain('900');
    expect(String(request.mock.calls[7][0])).toContain('/v1/users/25');
    expect(request.mock.calls[8][1]?.headers).toBeUndefined();
  });

  it('keeps the booking available if the responsible employee cannot be verified', async () => {
    const request = requestForDetail({...deal, assignedById: 25} as typeof deal)
      .mockResolvedValueOnce(new Response(JSON.stringify({success: true, data: {id: 26, name: 'Не тот сотрудник'}})));
    const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', request);
    expect(detail.manager).toBeNull();
  });

  it('distinguishes zero from missing or malformed financial values', async () => {
    const request = requestForDetail({...deal, amount: 0, ufCrm_1657035345335: '', ufCrm_1657035369942: 'invalid'});
    const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', request);
    expect(detail.financials).toEqual({price: {amount: 0, currency: 'RUB'}, paid: null, balance: null});
  });

  it('does not fall back to an outdated price when the deal amount or currency is missing', async () => {
    for (const record of [{...deal, amount: null}, {...deal, currency: ''}, {...deal, amount: 'invalid'}]) {
      const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', requestForDetail(record as typeof deal));
      expect(detail.financials.price).toBeNull();
    }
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
    expect(String(request.mock.calls[7][0])).toBe('https://vibecode.bitrix24.tech/v1/deals/15/files/ufCrm_1670873443/99/download');
    const denied = requestForDetail();
    await expect(downloadCustomerDocument('key', '87', '8229', '15', '101', denied)).rejects.toThrow('NOT_FOUND');
    expect(denied).toHaveBeenCalledTimes(7);
  });

  it('keeps services and documents available if category lookup fails', async () => {
    const request = requestForDetail();
    request.mockReset().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(page([booking])).mockResolvedValueOnce(page([deal]))
      .mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([{id: 6, parentId2: 15, categoryId: 7}]))
      .mockRejectedValueOnce(new Error('unavailable'));
    const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', request);
    expect(detail.services[0]).toMatchObject({categoryId: '7', categoryName: null});
    expect(detail.documents).toHaveLength(2);
  });

  it('only exposes held and completed payments belonging to the booking', async () => {
    const request = requestForDetail();
    request.mockReset().mockResolvedValueOnce(page([account])).mockResolvedValueOnce(page([booking])).mockResolvedValueOnce(page([deal]))
      .mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([
        {id: 1, parentId2: 15, stageId: 'DT146_79:PREPARATION', ufCrm51_1664552552396: 100},
        {id: 2, parentId2: 15, stageId: 'DT146_79:SUCCESS', ufCrm51_1664552552396: 200},
        {id: 3, parentId2: 15, stageId: 'DT146_79:FAIL', ufCrm51_1664552552396: 300},
      ]));
    const detail = await loadCustomerBookingDetail('key', '87', '8229', '15', request);
    expect(detail.payments).toEqual([{id: '1', amount: 100, date: null, status: 'held'}, {id: '2', amount: 200, date: null, status: 'completed'}]);
    expect(detail.financials.paid).toEqual({amount: 100000, currency: 'RUB'});
  });
});
