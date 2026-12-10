import type {CustomerBookingDetail} from '../shared/customer-detail.models';
import {loadCustomerOverview} from './customer-overview';

type Row = Record<string, unknown>;
const FIELD = 'ufCrm_1670873443';
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
const SERVICE_FIELDS: [string, string][] = [
  ['ufCrm29_1654423188836', 'Рейс'], ['ufCrm29_1654423207119', 'Город вылета'],
  ['ufCrm29_1654423262508', 'Аэропорт вылета'], ['ufCrm29_1654423219062', 'Город прилёта'],
  ['ufCrm29_1654423276919', 'Аэропорт прилёта'], ['ufCrm29_1654423107691', 'Вылет'],
  ['ufCrm29_1654423150306', 'Прилёт'], ['ufCrm29_1654423472053', 'Категория номера'],
  ['ufCrm29_1654423482175', 'Размещение'], ['ufCrm29_1654423363321', 'Заезд'],
  ['ufCrm29_1654423373014', 'Выезд'], ['ufCrm29_1676551878054', 'Тип трансфера'],
  ['ufCrm29_1654424158275', 'Куда'], ['ufCrm29_1654424170484', 'Транспорт'],
  ['ufCrm29_1654462053192', 'Франшиза'], ['ufCrm29_1654462066330', 'Сумма покрытия'],
];

async function list(apiKey: string, path: string, params: Record<string, string>, request: typeof fetch): Promise<Row[]> {
  const rows: Row[] = [];
  for (let page = 0; page < 100; page++) {
    const url = new URL(`https://vibecode.bitrix24.tech${path}`);
    for (const [k, v] of Object.entries({...params, limit: '100', offset: String(rows.length)})) url.searchParams.set(k, v);
    const res = await request(url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(15_000), redirect: 'error'});
    if (!res.ok) throw new Error('CRM_UNAVAILABLE');
    const p: unknown = await res.json();
    if (typeof p !== 'object' || p === null || !('success' in p) || p.success !== true || !('data' in p) || !Array.isArray(p.data) ||
        !('meta' in p) || typeof p.meta !== 'object' || p.meta === null || !('hasMore' in p.meta) || typeof p.meta.hasMore !== 'boolean' ||
        p.data.some((r: unknown) => typeof r !== 'object' || r === null || Array.isArray(r))) throw new Error('CRM_UNAVAILABLE');
    rows.push(...p.data as Row[]);
    if (!p.meta.hasMore) return rows;
    if (!p.data.length) throw new Error('CRM_PAGINATION_ERROR');
  }
  throw new Error('CRM_PAGINATION_LIMIT');
}

export async function loadCustomerBookingDetail(apiKey: string, accountId: string, contactId: string, bookingId: string, request: typeof fetch = fetch): Promise<CustomerBookingDetail> {
  if (!/^[1-9]\d*$/.test(bookingId)) throw new Error('NOT_FOUND');
  const overview = await loadCustomerOverview(apiKey, accountId, contactId, request);
  if (!overview.bookings.some((booking) => booking.id === bookingId)) throw new Error('NOT_FOUND');
  const deals = await list(apiKey, '/v1/deals', {'filter[id]': bookingId,
    select: `id,title,contactId,categoryId,ufCrm_1625731524,ufCrm_1625731552,${FIELD}`}, request);
  if (deals.length !== 1 || String(deals[0]['id']) !== bookingId || String(deals[0]['contactId']) !== contactId || String(deals[0]['categoryId']) !== '11') throw new Error('NOT_FOUND');
  const [tourists, services] = await Promise.all([
    list(apiKey, '/v1/items/157', {'filter[parentId2]': bookingId, select: 'id,parentId2,title,ufCrm27_1675709281765,ufCrm27_1675709297351'}, request),
    list(apiKey, '/v1/items/137', {'filter[parentId2]': bookingId, select: ['id','parentId2','title','categoryId','ufCrm29_1654423422178','ufCrm29_1654424065475','ufCrm29_1654424147253', ...SERVICE_FIELDS.map(([key]) => key)].join(',')}, request),
  ]);
  for (const item of [...tourists, ...services]) if (String(item['parentId2']) !== bookingId || !/^[1-9]\d*$/.test(String(item['id']))) throw new Error('CRM_OWNERSHIP_MISMATCH');
  if (!(FIELD in deals[0])) throw new Error('CRM_DOCUMENT_FIELD_UNAVAILABLE');
  const rawDocs = deals[0][FIELD];
  if (rawDocs !== null && rawDocs !== false && rawDocs !== '' && !Array.isArray(rawDocs)) throw new Error('CRM_DOCUMENT_FIELD_INVALID');
  const docs: CustomerBookingDetail['documents'] = [];
  const seen = new Set<string>();
  for (const doc of Array.isArray(rawDocs) ? rawDocs : []) {
    if (typeof doc !== 'object' || doc === null || !('id' in doc) || !/^[1-9]\d*$/.test(String(doc.id))) throw new Error('CRM_DOCUMENT_FIELD_INVALID');
    const id = String(doc.id);
    if (!seen.has(id)) { seen.add(id); docs.push({id, title: `Документ ${docs.length + 1}`}); }
  }
  return {
    id: bookingId, title: str(deals[0]['title']) || 'Бронирование',
    startDate: date(deals[0]['ufCrm_1625731524']), endDate: date(deals[0]['ufCrm_1625731552']),
    tourists: tourists.map((t) => ({id: String(t['id']), name: [str(t['ufCrm27_1675709281765']), str(t['ufCrm27_1675709297351'])].filter(Boolean).join(' ') || str(t['title']) || 'Турист'})),
    services: services.map((s) => ({id: String(s['id']), title: str(s['title']) || 'Услуга', hotel: str(s['ufCrm29_1654423422178']), meal: str(s['ufCrm29_1654424065475']), transferFrom: str(s['ufCrm29_1654424147253']),
      details: SERVICE_FIELDS.flatMap(([key, label]) => str(s[key]) ? [{label, value: str(s[key])}] : [])})),
    documents: docs,
  };
}

export async function downloadCustomerDocument(apiKey: string, accountId: string, contactId: string, bookingId: string, fileId: string, request: typeof fetch = fetch): Promise<{body: Uint8Array; type: string; filename: string}> {
  if (!/^[1-9]\d*$/.test(fileId)) throw new Error('NOT_FOUND');
  const detail = await loadCustomerBookingDetail(apiKey, accountId, contactId, bookingId, request);
  if (!detail.documents.some((doc) => doc.id === fileId)) throw new Error('NOT_FOUND');
  const url = `https://vibecode.bitrix24.tech/v1/deals/${bookingId}/files/${FIELD}/${fileId}/download`;
  const response = await request(url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(30_000), redirect: 'error'});
  if (!response.ok || !response.body) throw new Error('CRM_UNAVAILABLE');
  const maxBytes = 25 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('FILE_TOO_LARGE');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new Error('FILE_TOO_LARGE');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const extensions: Record<string, string> = {
    'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/msword': 'doc', 'image/jpeg': 'jpg', 'image/png': 'png', 'application/zip': 'zip',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  };
  return {body, type: 'application/octet-stream', filename: `document.${extensions[type] ?? 'bin'}`};
}
