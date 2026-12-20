import type {CustomerBookingDetail, CustomerMoney} from '../shared/customer-detail.models';
import {type CustomerOverview, loadCustomerOverview} from './customer-overview';
import {readVibe} from './vibe-read';

type Row = Record<string, unknown>;
const FIELD = 'ufCrm_1670873443';
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
export async function loadManagerPhoto(value: unknown, request: typeof fetch): Promise<string | null> {
  try {
    const maxPhotoBytes = 5 * 1024 * 1024;
    const url = new URL(str(value));
    if (url.protocol !== 'https:' || url.hostname !== 'cdn-ru.bitrix24.ru' || url.port || url.username || url.password || url.search || url.hash || !/^\/b\d+\//.test(url.pathname)) return null;
    const response = await request(url, {signal: AbortSignal.timeout(5000), redirect: 'error'});
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxPhotoBytes) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const {done, value: chunk} = await reader.read();
        if (done) break;
        length += chunk.byteLength;
        if (length > maxPhotoBytes) return null;
        chunks.push(chunk);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    const bytes = Buffer.concat(chunks);
    const type = bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpeg' :
      bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png' :
      bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    return type ? `data:image/${type};base64,${bytes.toString('base64')}` : null;
  } catch { return null; }
}
const money = (value: unknown): CustomerMoney | null => {
  if (typeof value !== 'string') return null;
  const match = /^(-?\d+(?:\.\d+)?)\|([A-Z]{3})$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? {amount, currency: match[2]} : null;
};
const dealAmount = (value: unknown, currency: unknown): CustomerMoney | null => {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null;
  const amount = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(amount) ? {amount, currency} : null;
};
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

async function list(apiKey: string, path: string, params: Record<string, string>, request: typeof fetch, initialRows: Row[] = []): Promise<Row[]> {
  const rows: Row[] = [...initialRows];
  for (let page = 0; page < 100; page++) {
    const url = new URL(`https://vibecode.bitrix24.tech${path}`);
    for (const [k, v] of Object.entries({...params, limit: '50', withTotal: 'false', offset: String(rows.length)})) url.searchParams.set(k, v);
    const res = await readVibe(request, url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(25_000), redirect: 'error'});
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

interface BatchPage {rows: Row[]; more: boolean}
export async function loadRelatedFirstPages(apiKey: string, bookingId: string, request: typeof fetch): Promise<Record<'tourists' | 'services' | 'payments', BatchPage | null>> {
  const definitions = [
    {id: 'tourists', type: 157, fields: ['id','parentId2','title','ufCrm27_1675709281765','ufCrm27_1675709297351']},
    {id: 'services', type: 137, fields: ['id','parentId2','title','categoryId','ufCrm29_1654423422178','ufCrm29_1654424065475','ufCrm29_1654424147253', ...SERVICE_FIELDS.map(([key]) => key)]},
    {id: 'payments', type: 146, fields: ['id','parentId2','stageId','ufCrm51_1664552552396','ufCrm51_1675418498194']},
  ] as const;
  const calls = definitions.map(d => ({id: d.id, entity: 'items', action: 'list', params: {
    entityTypeId: d.type, filter: {parentId2: bookingId}, select: d.fields, limit: 50, withTotal: false,
  }}));
  const response = await readVibe(request, new URL('https://vibecode.bitrix24.tech/v1/batch'), {method: 'POST',
    headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2', 'Content-Type': 'application/json'},
    body: JSON.stringify({calls}), signal: AbortSignal.timeout(25_000), redirect: 'error'});
  if ([404, 405, 422].includes(response.status)) throw new Error('CRM_BATCH_UNSUPPORTED');
  if (!response.ok) throw new Error('CRM_BATCH_UNAVAILABLE');
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || !('success' in payload) || payload.success !== true ||
      !('data' in payload) || !payload.data || typeof payload.data !== 'object') throw new Error('CRM_BATCH_INVALID');
  const data = payload.data as Record<string, unknown>;
  if (!data['results'] || typeof data['results'] !== 'object' || Array.isArray(data['results']) ||
      !data['meta'] || typeof data['meta'] !== 'object' || Array.isArray(data['meta']) ||
      !data['errors'] || typeof data['errors'] !== 'object' || Array.isArray(data['errors'])) throw new Error('CRM_BATCH_INVALID');
  const results = data['results'] as Row, meta = data['meta'] as Row, errors = data['errors'] as Row;
  const output = {} as Record<'tourists' | 'services' | 'payments', BatchPage | null>;
  for (const d of definitions) {
    if (errors[d.id]) {
      if (d.id === 'payments') { output.payments = null; continue; }
      throw new Error('CRM_BATCH_PARTIAL');
    }
    const rows = results[d.id], info = meta[d.id];
    if (!Array.isArray(rows) || rows.some((r: unknown) => !r || typeof r !== 'object' || Array.isArray(r)) ||
        !info || typeof info !== 'object' || Array.isArray(info) || !('hasMore' in info) || typeof info.hasMore !== 'boolean' ||
        ('pageErrorSample' in info && info.pageErrorSample) || (info.hasMore && rows.length === 0)) throw new Error('CRM_BATCH_INVALID');
    output[d.id] = {rows: rows as Row[], more: info.hasMore};
  }
  return output;
}

export interface BookingDetailCacheDeps {
  readonly loadOverview?: () => Promise<CustomerOverview>;
  readonly loadServiceCategories?: (fetcher: () => Promise<ReadonlyMap<string, string>>) => Promise<ReadonlyMap<string, string>>;
  readonly batchRelated?: boolean;
}

export async function loadCustomerBookingDetail(
  apiKey: string,
  accountId: string,
  contactId: string,
  bookingId: string,
  request: typeof fetch = fetch,
  cacheDeps?: BookingDetailCacheDeps,
): Promise<CustomerBookingDetail> {
  if (!/^[1-9]\d*$/.test(bookingId)) throw new Error('NOT_FOUND');
  const overview = cacheDeps?.loadOverview
    ? await cacheDeps.loadOverview()
    : await loadCustomerOverview(apiKey, accountId, contactId, request);
  if (!overview.bookings.some((booking) => booking.id === bookingId)) throw new Error('NOT_FOUND');
  const deals = await list(apiKey, '/v1/deals', {'filter[id]': bookingId,
    select: `id,title,stageId,assignedById,contactId,categoryId,amount,currency,ufCrm_1625731524,ufCrm_1625731552,ufCrm_1657035345335,ufCrm_1657035369942,${FIELD}`}, request);
  if (deals.length !== 1 || String(deals[0]['id']) !== bookingId || String(deals[0]['contactId']) !== contactId || String(deals[0]['categoryId']) !== '11') throw new Error('NOT_FOUND');
  const touristParams = {'filter[parentId2]': bookingId, select: 'id,parentId2,title,ufCrm27_1675709281765,ufCrm27_1675709297351'};
  const serviceParams = {'filter[parentId2]': bookingId, select: ['id','parentId2','title','categoryId','ufCrm29_1654423422178','ufCrm29_1654424065475','ufCrm29_1654424147253', ...SERVICE_FIELDS.map(([key]) => key)].join(',')};
  const paymentParams = {'filter[parentId2]': bookingId, select: 'id,parentId2,stageId,ufCrm51_1664552552396,ufCrm51_1675418498194'};
  let batch: Awaited<ReturnType<typeof loadRelatedFirstPages>> | null = null;
  if (cacheDeps?.batchRelated) {
    try { batch = await loadRelatedFirstPages(apiKey, bookingId, request); }
    catch (error) {
      // Only a definitive unsupported response allows fallback; do not amplify overload.
      if (!(error instanceof Error) || error.message !== 'CRM_BATCH_UNSUPPORTED') throw error;
    }
  }
  const finish = (path: string, params: Record<string, string>, page: BatchPage | null | undefined) =>
    page ? page.more ? list(apiKey, path, params, request, page.rows) : Promise.resolve(page.rows) : list(apiKey, path, params, request);
  const [tourists, services] = await Promise.all([
    finish('/v1/items/157', touristParams, batch?.tourists),
    finish('/v1/items/137', serviceParams, batch?.services),
  ]);
  for (const item of [...tourists, ...services]) if (String(item['parentId2']) !== bookingId || !/^[1-9]\d*$/.test(String(item['id']))) throw new Error('CRM_OWNERSHIP_MISMATCH');
  // Category names are optional metadata: an unavailable dictionary must not block
  // viewing the booking or downloading its documents.
  let categoryNames: ReadonlyMap<string, string> = new Map<string, string>();
  if (services.length) {
    const fetchCategories = async (): Promise<ReadonlyMap<string, string>> => {
      const map = new Map<string, string>();
      const categories = await list(apiKey, '/v1/categories/137', {select: 'id,name'}, request);
      for (const category of categories) {
        const id = String(category['id'] ?? '');
        const name = str(category['name']);
        if (/^\d+$/.test(id) && name) map.set(id, name);
      }
      return map;
    };
    try {
      categoryNames = cacheDeps?.loadServiceCategories
        ? await cacheDeps.loadServiceCategories(fetchCategories)
        : await fetchCategories();
    } catch { /* Services remain visible under an unspecified type. */ }
  }
  // Only these stages have been confirmed for this portal's payment pipeline.
  // A held amount is kept separate from a completed payment.
  let payments: CustomerBookingDetail['payments'] = null;
  try {
    if (batch && !batch.payments) throw new Error('CRM_BATCH_PAYMENT_UNAVAILABLE');
    const records = await finish('/v1/items/146', paymentParams, batch?.payments);
    for (const record of records) {
      if (String(record['parentId2']) !== bookingId || !/^[1-9]\d*$/.test(String(record['id']))) throw new Error('CRM_OWNERSHIP_MISMATCH');
    }
    payments = records.flatMap((record) => {
      const stage = record['stageId'];
      const status = stage === 'DT146_79:PREPARATION' ? 'held' : stage === 'DT146_79:SUCCESS' ? 'completed' : null;
      const rawAmount = record['ufCrm51_1664552552396'];
      const amount = typeof rawAmount === 'number' ? rawAmount : typeof rawAmount === 'string' && /^\d+(?:\.\d+)?$/.test(rawAmount.trim()) ? Number(rawAmount) : NaN;
      if (!status || !Number.isFinite(amount) || amount <= 0) return [];
      return [{id: String(record['id']), amount, date: date(record['ufCrm51_1675418498194']), status}];
    });
  } catch { /* Do not present an unavailable or unverified history as empty. */ }
  let manager: CustomerBookingDetail['manager'] = null;
  const managerId = String(deals[0]['assignedById'] ?? '');
  if (/^[1-9]\d*$/.test(managerId)) {
    try {
      const url = new URL(`https://vibecode.bitrix24.tech/v1/users/${managerId}`);
      url.searchParams.set('select', 'id,name,lastName,workPosition,workPhone,personalPhoto');
      const response = await request(url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(15_000), redirect: 'error'});
      if (!response.ok) throw new Error('CRM_UNAVAILABLE');
      const result: unknown = await response.json();
      if (typeof result !== 'object' || !result || !('success' in result) || result.success !== true || !('data' in result) || typeof result.data !== 'object' || !result.data || Array.isArray(result.data)) throw new Error('CRM_UNAVAILABLE');
      const employee = result.data as Row;
      if (String(employee['id']) !== managerId) throw new Error('CRM_UNAVAILABLE');
      const fullName = [str(employee['name']), str(employee['lastName'])].filter(Boolean).join(' ');
      const photoUrl = await loadManagerPhoto(employee['personalPhoto'], request);
      const workPhone = str(employee['workPhone']);
      const phone = /^[+\d\s()-]{7,32}$/.test(workPhone) && workPhone.replace(/\D/g, '').length >= 7 ? workPhone : '';
      if (fullName) manager = {fullName, position: str(employee['workPosition']), phone, photoUrl};
    } catch { /* A missing manager must not block booking details. */ }
  }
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
    id: bookingId, title: str(deals[0]['title']) || 'Бронирование', stageId: str(deals[0]['stageId']) || null,
    startDate: date(deals[0]['ufCrm_1625731524']), endDate: date(deals[0]['ufCrm_1625731552']),
    financials: {price: dealAmount(deals[0]['amount'], deals[0]['currency']), paid: money(deals[0]['ufCrm_1657035345335']), balance: money(deals[0]['ufCrm_1657035369942'])},
    payments, manager,
    tourists: tourists.map((t) => ({id: String(t['id']), name: [str(t['ufCrm27_1675709281765']), str(t['ufCrm27_1675709297351'])].filter(Boolean).join(' ') || str(t['title']) || 'Турист'})),
    services: services.map((s) => {
      const rawCategory = String(s['categoryId'] ?? '');
      const categoryId = /^\d+$/.test(rawCategory) ? rawCategory : null;
      return {id: String(s['id']), title: str(s['title']) || 'Услуга', categoryId,
        categoryName: categoryId === null ? null : categoryNames.get(categoryId) ?? null,
        hotel: str(s['ufCrm29_1654423422178']), meal: str(s['ufCrm29_1654424065475']), transferFrom: str(s['ufCrm29_1654424147253']),
        details: SERVICE_FIELDS.flatMap(([key, label]) => str(s[key]) ? [{label, value: str(s[key])}] : [])};
    }),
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
