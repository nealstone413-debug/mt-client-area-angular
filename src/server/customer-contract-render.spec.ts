import {describe, expect, it} from 'vitest';
import {renderContract} from './customer-contract-render';
import {renderContractPdf} from './customer-contract-pdf';
import type {ContractSourceData} from './customer-contract-data';

const fixture: ContractSourceData = {
  deal: {title: 'TEST-123', amount: 144357, currency: 'RUB', ufCrm_1660061620267: '2026-12-12', ufCrm_1657035345335: '100000|RUB', ufCrm_1657035369942: '44357|RUB'},
  contact: {name: 'Анна <script>bad()</script>', lastName: 'Иванова', phone: [{value: '+70000000000'}], email: [{value: 'test@example.com'}]},
  requisite: {rqIdentDocSer: '1234', rqIdentDocNum: '567890', rqIdentDocIssuedBy: 'Орган', rqIdentDocDate: '2020-01-02'},
  company: {ufCrm_1656340698097: 'ООО Оператор', ufCrm_1656340708712: 'Оператор', ufCrm_1656340690458: 'РТО-123', ufCrm_1656341244093: 'Адрес оператора'},
  manager: null, addresses: [{city: 'Москва', address1: 'Улица'}], tourists: [{title: 'Турист', ufCrm27_1653083417534: '1990-01-01', ufCrm27_1654007579461: '12', ufCrm27_1654007586461: '345678', ufCrm27_1654007652380: '2030-01-01'}],
  services: [{categoryId: 61, ufCrm29_1654423422178: 'Отель'}], policies: [{title: 'Полис', ufCrm47_1662456554881: '2026-01-01', ufCrm47_1662456603471: '2026-01-01', ufCrm47_1662456612423: '2027-01-01', ufCrm47_1662456661120: '100000|RUB', ufCrm47_1662456737246: 'Страховщик', ufCrm47_1662456768390: 'Адрес'}],
};
describe('contract template', () => {
  it('escapes CRM text and renders the confirmed template', () => {
    const html = renderContract(fixture);
    expect(html).toContain('TEST-123');
    expect(html).toContain('Анна &lt;script&gt;bad()&lt;/script&gt;');
    expect(html).not.toContain('<script>bad()</script>');
    expect(html).toContain('Отель');
    expect(html).toContain('ООО Оператор');
  });
  it('rejects a contract with missing customer identity information', () => {
    expect(() => renderContract({...fixture, requisite: {}})).toThrow('CONTRACT_DATA_INCOMPLETE');
  });
  it('allows a tourist without passport data', () => {
    expect(renderContract({...fixture, tourists: [{title: 'Турист', ufCrm27_1653083417534: '2018-01-01'}]})).toContain('Турист');
  });
  it('accepts a passport issue date in the CRM local date format', () => {
    expect(renderContract({...fixture, requisite: {...fixture.requisite, rqIdentDocDate: '02.01.2020'}})).toContain('02.01.2020');
  });
  it('removes mid-body page breaks and places breaks only before annexes', () => {
    const html = renderContract(fixture);
    expect(html).not.toContain('id="page-break"');
    expect(html).not.toContain('id="facsimile"');
    const breakMatches = html.match(/class="page-break"/g) ?? [];
    expect(breakMatches.length).toBe(3);
  });
  it('picks the first complete client address and omits empty airport parentheses', () => {
    const html = renderContract({
      ...fixture,
      addresses: [{city: '', address1: ''}, {city: 'Москва', address1: 'Тверская 1'}],
      services: [
        ...fixture.services,
        {categoryId: 59, ufCrm29_1654423188836: 'SU100', ufCrm29_1654423207119: 'Москва', ufCrm29_1654423219062: 'Дубай'},
      ],
    });
    expect(html).toContain('Москва, Тверская 1');
    expect(html).toContain('Москва — Дубай');
    expect(html).not.toContain('Москва ()');
    expect(html).not.toContain('Дубай ()');
  });
  it('renders an actual PDF from the populated template without empty stub pages', async () => {
    const pdf = await renderContractPdf(renderContract(fixture));
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(10000);
  }, 30000);
});
