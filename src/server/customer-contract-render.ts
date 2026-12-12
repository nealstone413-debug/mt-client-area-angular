import {JSDOM} from 'jsdom';
import {CONTRACT_TEMPLATE, CONTRACT_LOGO, CONTRACT_FACSIMILE} from './contract-template';
import type {ContractSourceData} from './customer-contract-data';

type Row = Record<string, unknown>;
const text = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const field = (row: Row | null, key: string) => row ? text(row[key]) : '';
const date = (value: unknown): string => {
  const s = text(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(s);
  const local = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  const parts = iso ? [iso[3], iso[2], iso[1]] : local ? [local[1], local[2], local[3]] : null;
  if (!parts) return '';
  const [day, month, year] = parts.map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day ? parts.join('.') : '';
};
const dateTime = (value: unknown): string => { const s = text(value); const d = date(s); const t = /T(\d{2}:\d{2})/.exec(s); return [d, t?.[1]].filter(Boolean).join(' '); };
const joined = (...items: string[]) => items.filter(Boolean).join(', ');
const money = (value: unknown) => text(value).split('|')[0];
function contactValue(row: Row, key: string): string {
  const raw = row[key];
  if (Array.isArray(raw)) { const item = raw.find((v: unknown) => typeof v === 'object' && v !== null); return item && typeof item === 'object' ? text((item as Row)['value'] ?? (item as Row)['VALUE']) : ''; }
  return text(raw);
}

export function renderContract(source: ContractSourceData): string {
  const {deal, contact, requisite, company, tourists, services, policies, addresses, manager} = source;
  const fullName = [field(contact, 'lastName'), field(contact, 'name'), field(contact, 'secondName')].filter(Boolean).join(' ');
  const legalName = field(company, 'ufCrm_1656340698097');
  if (!field(deal, 'title') || !date(deal['ufCrm_1660061620267']) || deal['amount'] == null || !field(deal, 'currency') || !fullName || !field(requisite, 'rqIdentDocSer') || !field(requisite, 'rqIdentDocNum') || !field(requisite, 'rqIdentDocIssuedBy') || !date(requisite['rqIdentDocDate']) || !legalName || !field(company, 'ufCrm_1656340690458') || !field(company, 'ufCrm_1656341244093') || !tourists.length || !services.length || !policies.length) throw new Error('CONTRACT_DATA_INCOMPLETE');
  if (!contactValue(contact, 'phone') || !contactValue(contact, 'email') || !addresses.some(a => field(a, 'city') && field(a, 'address1')) || !field(company, 'ufCrm_1656340708712') ||
    !money(deal['ufCrm_1657035345335']) || !money(deal['ufCrm_1657035369942']) || tourists.some(t => !field(t, 'title') || !date(t['ufCrm27_1653083417534'])) ||
    policies.some(p => !field(p, 'title') || !date(p['ufCrm47_1662456554881']) || !date(p['ufCrm47_1662456603471']) || !date(p['ufCrm47_1662456612423']) || !money(p['ufCrm47_1662456661120']) || !field(p, 'ufCrm47_1662456737246') || !field(p, 'ufCrm47_1662456768390')) ||
    services.some(s => !['59','61','63','65','67','69','71'].includes(String(s['categoryId'])))) throw new Error('CONTRACT_DATA_INCOMPLETE');
  const dom = new JSDOM(CONTRACT_TEMPLATE);
  const document = dom.window.document;
  const setId = (id: string, value: string) => { const target = document.getElementById(id); if (!target) throw new Error('CONTRACT_TEMPLATE_INVALID'); target.textContent = value; };
  const setName = (name: string, value: string) => document.querySelectorAll(`[name="${name}"]`).forEach((el) => {el.textContent = value;});
  const img = document.getElementById('logo'); if (!img) throw new Error('CONTRACT_TEMPLATE_INVALID'); img.setAttribute('src', CONTRACT_LOGO);
  document.querySelectorAll('img[name="facsimile"]').forEach(el => el.setAttribute('src', CONTRACT_FACSIMILE));
  setName('title', field(deal, 'title')); setName('issueDate', date(deal['ufCrm_1660061620267']));
  setName('clientFullName', fullName); setName('clientShortName', [field(contact, 'lastName'), field(contact, 'name').slice(0,1) ? `${field(contact, 'name').slice(0,1)}.` : '', field(contact, 'secondName').slice(0,1) ? `${field(contact, 'secondName').slice(0,1)}.` : ''].filter(Boolean).join(' '));
  setName('clientPhone', contactValue(contact, 'phone')); setName('touroperatorFullLegalName', legalName);
  setName('touristsFullNames', tourists.map(t => field(t,'title')).filter(Boolean).join(', '));
  setId('currentDate', new Intl.DateTimeFormat('ru-RU', {timeZone:'Europe/Moscow'}).format(new Date()));
  setId('nationalPassport', `Паспорт ${field(requisite,'rqIdentDocSer')} № ${field(requisite,'rqIdentDocNum')} Выдан ${field(requisite,'rqIdentDocIssuedBy')} ${date(requisite['rqIdentDocDate'])} ${field(requisite,'rqIdentDocDepCode')}`.trim());
  const address = addresses.find((a) => field(a, 'city') && field(a, 'address1')) ?? addresses[0];
  setId('clientAddress', address ? joined(field(address,'city'),field(address,'address1'),field(address,'address2')) : '');
  setId('clientEmail', contactValue(contact,'email')); setId('managerFullName', manager ? [field(manager,'lastName'),field(manager,'name')].filter(Boolean).join(' ') : '');
  setId('dealStage', field(deal,'ufCrm_1669664583968')); setId('clientPrice', money(deal['amount'])); setId('clientPayment', money(deal['ufCrm_1657035345335'])); setId('clientDebt', money(deal['ufCrm_1657035369942']));
  setId('fullPaymentDate', date(deal['ufCrm_1649533909'])); setId('notes', field(deal,'ufCrm_1656345325274'));
  setId('touroperatorName', field(company,'ufCrm_1656340708712')); setId('touroperatorPhysicalAddress', field(company,'ufCrm_1656341244093'));
  setId('touroperatorContactDetails', joined(contactValue(company,'phone'),contactValue(company,'email'),contactValue(company,'web'))); setId('touroperatorRegistryNumber', field(company,'ufCrm_1656340690458'));
  const add = (id: string, rows: string[][]) => { const table = document.getElementById(id); if (!table || table.tagName !== 'TABLE') throw new Error('CONTRACT_TEMPLATE_INVALID'); const body = table.querySelector('tbody') ?? table; for (const cells of rows) {const tr = document.createElement('tr'); for (const value of cells) {const td = document.createElement('td'); td.textContent = value; tr.append(td);} body.append(tr);} };
  add('Tourists-Info', tourists.map((t,i)=>[String(i+1),field(t,'title'),date(t['ufCrm27_1653083417534']),[field(t,'ufCrm27_1654007579461'),field(t,'ufCrm27_1654007586461')].filter(Boolean).join(' '),date(t['ufCrm27_1654007652380'])]));
  add('Touroperator-Policy-Info', policies.map((p,i)=>[String(i+1),field(p,'title'),date(p['ufCrm47_1662456554881']),[date(p['ufCrm47_1662456603471']),date(p['ufCrm47_1662456612423'])].filter(Boolean).join(' — '),money(p['ufCrm47_1662456661120']),field(p,'ufCrm47_1662456737246'),field(p,'ufCrm47_1662456768390')]));
  const category = (n: number) => services.filter(s => String(s['categoryId']) === String(n));
  const period = (s: Row) => [date(s['ufCrm29_1653470326313']),date(s['ufCrm29_1653470334040'])].filter(Boolean).join(' — ');
  const airportPoint = (city: string, code: string) => (city && code ? `${city} (${code})` : city || code);
  for (const [categoryId, table] of [[65,'Insurance-Info'],[69,'Visa-Info']] as const) add(table, category(categoryId).map((s,i)=>[String(i+1),field(s,'ufCrm29_1676457475261') || field(s,'title'),field(s,'ufCrm29_1676812335587'),period(s),field(s,'ufCrm29_1653470435197')]));
  add('Flight-Info', category(59).map(s=>[field(s,'ufCrm29_1654423188836'),[airportPoint(field(s,'ufCrm29_1654423207119'),field(s,'ufCrm29_1654423262508')),airportPoint(field(s,'ufCrm29_1654423219062'),field(s,'ufCrm29_1654423276919'))].filter(Boolean).join(' — '),field(s,'ufCrm29_1654423289160'),field(s,'ufCrm29_1653470435197'),dateTime(s['ufCrm29_1654423107691']),dateTime(s['ufCrm29_1654423150306'])]));
  add('Hotel-Info', category(61).map((s,i)=>[String(i+1),field(s,'ufCrm29_1676812335587'),field(s,'ufCrm29_1654423402958'),field(s,'ufCrm29_1654423422178'),joined(field(s,'ufCrm29_1654423472053'),field(s,'ufCrm29_1654423482175'),field(s,'ufCrm29_1676473269231'),field(s,'ufCrm29_1676473449302')),field(s,'ufCrm29_1654424065475'),date(s['ufCrm29_1654423363321']),date(s['ufCrm29_1654423373014'])]));
  add('Transfer-Info', category(63).map(s=>[field(s,'ufCrm29_1676457475261') || field(s,'title'),date(s['ufCrm29_1653470326313']),field(s,'ufCrm29_1654424170484')]));
  add('Excursion-Info', category(67).map(s=>[field(s,'title'),date(s['ufCrm29_1653470326313']),field(s,'ufCrm29_1654424313725')]));
  add('Add-Service-Info', category(71).map(s=>[field(s,'title'),field(s,'ufCrm29_1653470435197')]));

  normalizeContractPagination(document);

  const style = document.createElement('style');
  style.textContent = [
    '@page { size: A4; margin: 10mm 10mm 8mm; }',
    'html, body { margin: 0; padding: 0; }',
    '#contract, #contract * { font-family: "Times New Roman", "Liberation Serif", "DejaVu Serif", Times, serif !important; }',
    '#contract > p { margin: 3.5pt 0; orphans: 3; widows: 3; }',
    '#contract > p.keep-with-next { margin-top: 7pt; margin-bottom: 3pt; }',
    '#contract > p.keep-with-next strong { line-height: 1.35 !important; }',
    '#contract .page-break { break-after: page; page-break-after: always; height: 0; margin: 0; padding: 0; }',
    '#contract .keep-with-next { break-after: avoid; page-break-after: avoid; }',
    '#contract .section-table-label { display: block; margin: 6pt 0 2pt; break-after: avoid; page-break-after: avoid; }',
    '#contract .touroperator-info { break-inside: avoid; page-break-inside: avoid; }',
    '#contract .touroperator-info p { margin: 2pt 0; }',
    '#contract .signature-block { break-inside: avoid; page-break-inside: avoid; }',
    '#contract table.with-border { border-collapse: collapse; margin-bottom: 4pt; }',
    '#contract table.with-border td { padding: 2px 5px; vertical-align: top; border: 1px solid #000; }',
    '#contract table.no-border td { border: none; padding-left: 0; }',
    '#contract tr { break-inside: avoid; page-break-inside: avoid; }',
    '#notes { display: inline-block; min-height: 12pt; }',
  ].join('\n');
  document.head.append(style);
  return '<!doctype html>'+document.documentElement.outerHTML;
}

function normalizeContractPagination(document: Document): void {
  const contract = document.getElementById('contract');
  if (!contract) return;

  // Remove stray trailing <br> elements after #contract that can create an empty last page.
  for (const sibling of Array.from(document.body.children)) {
    if (sibling.tagName === 'BR') sibling.remove();
  }
  // Remove leading <br> at the top of #contract so the logo header aligns with the page margin.
  if (contract.firstElementChild?.tagName === 'BR') {
    contract.firstElementChild.remove();
  }

  // Deduplicate facsimile image ids while keeping name="facsimile".
  contract.querySelectorAll('img[name="facsimile"]').forEach((el) => el.removeAttribute('id'));

  // Remove hardcoded mid-body page breaks; keep breaks only before standalone annexes.
  const annexStartRe = /^(Приложение\s*№\s*[12]|ЛИСТ\s+БРОНИРОВАНИЯ)/i;
  for (const marker of Array.from(contract.querySelectorAll('[id="page-break"]'))) {
    let next = marker.nextElementSibling;
    while (next && next.tagName === 'BR') {
      const toRemove = next;
      next = next.nextElementSibling;
      toRemove.remove();
    }
    const nextText = (next?.textContent ?? '').trim();
    if (annexStartRe.test(nextText)) {
      marker.removeAttribute('id');
      marker.removeAttribute('style');
      marker.className = 'page-break';
      if (marker.previousElementSibling?.tagName === 'BR') {
        marker.previousElementSibling.remove();
      }
    } else {
      marker.remove();
    }
  }

  // Ensure Приложение №2 starts cleanly on a new page so its signature block is never orphaned.
  for (const p of Array.from(contract.querySelectorAll(':scope > p'))) {
    const label = (p.textContent ?? '').trim();
    if (/^Приложение\s*№\s*2$/i.test(label)) {
      if (p.previousElementSibling?.tagName === 'BR') {
        p.previousElementSibling.remove();
      }
      if (!p.previousElementSibling?.classList.contains('page-break')) {
        const brk = document.createElement('div');
        brk.className = 'page-break';
        p.parentNode?.insertBefore(brk, p);
      }
      break;
    }
  }

  // Remove redundant top-level <br> spacers between block paragraphs in the contract body.
  for (const br of Array.from(contract.querySelectorAll(':scope > br'))) {
    const prevTag = br.previousElementSibling?.tagName;
    const nextTag = br.nextElementSibling?.tagName;
    if (prevTag === 'P' && nextTag === 'P') {
      br.remove();
    }
  }

  // Keep section headings attached to the content that follows them.
  for (const p of Array.from(contract.querySelectorAll(':scope > p'))) {
    const strong = p.querySelector('strong');
    const fullText = (p.textContent ?? '').replace(/\s+/g, ' ').trim();
    const strongText = (strong?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (fullText && strongText && fullText === strongText) {
      p.classList.add('keep-with-next');
    }
  }

  // Keep booking-sheet table captions attached to their tables and remove excessive <br> gaps.
  for (const table of Array.from(contract.querySelectorAll(':scope > table.with-border'))) {
    const prev = table.previousElementSibling;
    if (prev && (prev.tagName === 'P' || prev.tagName === 'SPAN')) {
      prev.classList.add('section-table-label');
      if (prev.previousElementSibling?.tagName === 'BR') {
        prev.previousElementSibling.remove();
      }
    }
  }

  // Keep signature / requisites tables intact so stamps and signature lines never split across pages.
  for (const table of Array.from(contract.querySelectorAll(':scope > table.no-border'))) {
    if (table.querySelector('img[name="facsimile"]')) {
      table.classList.add('signature-block');
    }
  }
}
