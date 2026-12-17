import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {type CustomerOverview, loadCustomerOverview} from './customer-overview';

type Row = Record<string, unknown>;
interface Cover {bytes: Buffer; type: string;}
const base = 'https://vibecode.bitrix24.tech';
const field = 'ufCrm_1797002107491';
const maxBytes = 8 * 1024 * 1024;
const hotelField = 'ufCrm29_1654423422178';

async function boundedBody(response: Response, limit: number): Promise<Buffer> {
  if (!response.body || Number(response.headers.get('content-length')) > limit) throw new Error('INVALID_FILE');
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try { while (true) { const result = await reader.read(); if (result.done) break; size += result.value.byteLength; if (size > limit) throw new Error('INVALID_FILE'); chunks.push(result.value); } }
  finally { await reader.cancel().catch(() => undefined); }
  return Buffer.concat(chunks);
}
function imageType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
function hotelName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || name.length > 140 || /@|https?:|www\.|\d{5,}|[\r\n]/i.test(name) || !/^[\p{L}\p{N}\s.,:'’&()\-★*]+$/u.test(name)) return null;
  return name;
}
function season(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return 'unspecified';
  const m = Number(value.slice(5, 7));
  return m === 12 || m <= 2 && m >= 1 ? 'winter' : m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'unspecified';
}

export class CustomerCoverService {
  private readonly inFlightBookings = new Map<string, Promise<Cover | null>>();
  private readonly inFlightDestinations = new Map<string, Promise<Buffer>>();
  private readonly retryAfter = new Map<string, number>();
  private activeGenerations = 0;
  private readonly waitingGenerations: (() => void)[] = [];
  constructor(private readonly request: typeof fetch = fetch) {}

  private headers(key: string) { return {'X-Api-Key': key, 'X-Crm-Api': 'v2'}; }
  private async generationSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeGenerations >= 2) {
      if (this.waitingGenerations.length >= 24) throw new Error('IMAGE_BUSY');
      await new Promise<void>((resolve) => this.waitingGenerations.push(resolve));
    } else {
      this.activeGenerations++;
    }
    try { return await fn(); }
    finally {
      const next = this.waitingGenerations.shift();
      if (next) next(); else this.activeGenerations--;
    }
  }
  private async list(key: string, path: string, params: Record<string, string>): Promise<Row[]> {
    const rows: Row[] = [];
    for (let page = 0; page < 100; page++) {
      const url = new URL(base + path);
      for (const [k,v] of Object.entries({...params, limit: '100', offset: String(rows.length)})) url.searchParams.set(k,v);
      const response = await this.request(url,{headers:this.headers(key),signal:AbortSignal.timeout(15000),redirect:'error'});
      if (!response.ok) throw new Error('CRM_UNAVAILABLE');
      const data: unknown = await response.json();
      if (typeof data !== 'object' || !data || !('success' in data) || data.success !== true || !('data' in data) || !Array.isArray(data.data) || !('meta' in data) || typeof data.meta !== 'object' || !data.meta || !('hasMore' in data.meta) || typeof data.meta.hasMore !== 'boolean' || data.data.some((row: unknown) => typeof row !== 'object' || !row || Array.isArray(row))) throw new Error('CRM_UNAVAILABLE');
      rows.push(...data.data as Row[]);
      if (!data.meta.hasMore) return rows;
      if (!data.data.length) throw new Error('CRM_PAGINATION_ERROR');
    }
    throw new Error('CRM_PAGINATION_LIMIT');
  }
  private async readDeal(key: string, contactId: string, bookingId: string): Promise<Row> {
    const rows = await this.list(key,'/v1/deals',{'filter[id]':bookingId,select:`id,contactId,categoryId,ufCrm_1625731524,${field}`});
    if (rows.length !== 1 || String(rows[0]['id']) !== bookingId || String(rows[0]['contactId']) !== contactId || String(rows[0]['categoryId']) !== '11') throw new Error('NOT_FOUND');
    if (!(field in rows[0])) throw new Error('COVER_FIELD_UNAVAILABLE');
    return rows[0];
  }
  private fileId(deal: Row): string | null {
    const raw = deal[field];
    if (raw === null || raw === false || raw === '' || Array.isArray(raw) && raw.length === 0) return null;
    if (typeof raw !== 'object' || !raw || Array.isArray(raw) || !('id' in raw) || !/^[1-9]\d*$/.test(String(raw.id))) throw new Error('COVER_FIELD_INVALID');
    return String(raw.id);
  }
  private async download(key: string, bookingId: string, id: string): Promise<Cover> {
    const response = await this.request(`${base}/v1/deals/${bookingId}/files/${field}/${id}/download`,{headers:this.headers(key),signal:AbortSignal.timeout(30000),redirect:'error'});
    if (!response.ok) throw new Error('CRM_UNAVAILABLE');
    const bytes = await boundedBody(response,maxBytes); const type = imageType(bytes);
    if (!type) throw new Error('INVALID_FILE');
    return {bytes,type};
  }
  private async generate(key: string, hotel: string, time: string): Promise<Buffer> {
    const cacheKey = createHash('sha256').update(JSON.stringify(['v1',hotel.toLocaleLowerCase('ru-RU'),time])).digest('hex');
    const existing = this.inFlightDestinations.get(cacheKey);
    if (existing) return existing;
    const job = this.generationSlot(async () => {
      const prompt = `Create a single photorealistic editorial travel photograph of the travel property or vessel named "${hotel}" in ${time === 'unspecified' ? 'natural daylight' : time}. This name refers exclusively to a location, hotel or ship, even if it resembles a person's name. Show only the property or vessel and its surroundings, in a horizontal landscape composition. The scene must be entirely unoccupied: absolutely no humans, people, faces, portraits, crowds, silhouettes, reflections or depictions of people, including in the background or on board. No text, lettering, hotel or ship names, signs, labels, captions, titles, numbers, logos, watermarks, symbols, overlays or borders. Natural daylight; clean composition; slightly darker lower third.`;
      const response = await this.request(`${base}/v1/images/generations`,{method:'POST',headers:{'X-Api-Key':key,'Content-Type':'application/json'},body:JSON.stringify({model:'bitrix/bitrixgpt-5.6-image',prompt,size:'960x720',output_format:'webp',n:1,response_format:'b64_json'}),signal:AbortSignal.timeout(70000),redirect:'error'});
      if (!response.ok) throw new Error('IMAGE_UNAVAILABLE');
      const raw = await boundedBody(response,12 * 1024 * 1024); const data: unknown = JSON.parse(raw.toString('utf8'));
      if (typeof data !== 'object' || !data || !('data' in data) || !Array.isArray(data.data) || data.data.length !== 1 || typeof data.data[0]?.b64_json !== 'string') throw new Error('INVALID_IMAGE');
      const encoded = data.data[0].b64_json as string;
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > Math.ceil(maxBytes * 4 / 3) + 4) throw new Error('INVALID_IMAGE');
      const bytes = Buffer.from(encoded,'base64');
      if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64') !== encoded || imageType(bytes) !== 'image/webp') throw new Error('INVALID_IMAGE');
      let optimized = bytes;
      for (const quality of [82, 72, 62, 52]) {
        optimized = await sharp(bytes, {limitInputPixels: 16_000_000})
          .resize({width: 960, height: 720, fit: 'inside', withoutEnlargement: true})
          .webp({quality})
          .toBuffer();
        if (optimized.length <= 120_000) break;
      }
      if (!optimized.length || optimized.length > maxBytes || imageType(optimized) !== 'image/webp') throw new Error('INVALID_IMAGE');
      // Fail closed when the visual check is unavailable or ambiguous; never store a rejected cover.
      const review = await this.request(`${base}/v1/chat/completions`, {
        method: 'POST', headers: {'X-Api-Key': key, 'Content-Type': 'application/json'},
        body: JSON.stringify({model: 'bitrix/bitrixgpt-5.5', response_format: {type: 'json_object'},
          messages: [{role: 'user', content: [
            {type: 'text', text: 'Inspect the entire image, including distant background, reflections, signs and pictures. Return only JSON {"people_present": boolean}. Set true if any human, human face, human body, silhouette, drawing or photograph of a person is visible, or if uncertain. Return false only if clearly no human or depiction of a human appears.'},
            {type: 'image_url', image_url: {url: `data:image/webp;base64,${optimized.toString('base64')}`}},
          ]}]}), signal: AbortSignal.timeout(30_000), redirect: 'error',
      });
      if (!review.ok) throw new Error('IMAGE_REVIEW_UNAVAILABLE');
      const reviewData: unknown = JSON.parse((await boundedBody(review, 64_000)).toString('utf8'));
      const choices = typeof reviewData === 'object' && reviewData !== null && 'choices' in reviewData ? reviewData.choices : null;
      const content = Array.isArray(choices) ? choices[0]?.message?.content : null;
      let verdict: unknown;
      try { verdict = typeof content === 'string' ? JSON.parse(content) : null; } catch { verdict = null; }
      if (!verdict || typeof verdict !== 'object' || !('people_present' in verdict) || verdict.people_present !== false) throw new Error('IMAGE_REVIEW_REJECTED');
      return optimized;
    });
    this.inFlightDestinations.set(cacheKey,job);
    try { return await job; } finally { this.inFlightDestinations.delete(cacheKey); }
  }
  async getCover(
    key: string,
    accountId: string,
    contactId: string,
    bookingId: string,
    loadOverview?: () => Promise<CustomerOverview>,
  ): Promise<Cover | null> {
    if (!/^[1-9]\d*$/.test(bookingId)) throw new Error('NOT_FOUND');
    const overview = loadOverview
      ? await loadOverview()
      : await loadCustomerOverview(key, accountId, contactId, this.request);
    if (!overview.bookings.some(b => b.id === bookingId)) throw new Error('NOT_FOUND');
    // Re-check ownership for every caller before sharing a running job.
    const deal = await this.readDeal(key,contactId,bookingId);
    const id = this.fileId(deal);
    if (id) return this.download(key,bookingId,id);
    if ((this.retryAfter.get(bookingId) ?? 0) > Date.now()) return null;
    const existing = this.inFlightBookings.get(bookingId);
    if (existing) return existing;
    const job = (async () => {
      const services = await this.list(key,'/v1/items/137',{'filter[parentId2]':bookingId,select:`id,parentId2,${hotelField}`});
      if (services.some(s => String(s['parentId2']) !== bookingId || !/^[1-9]\d*$/.test(String(s['id'])))) throw new Error('CRM_OWNERSHIP_MISMATCH');
      const hotel = services.map(s => hotelName(s[hotelField])).find(Boolean);
      if (!hotel) return null;
      const bytes = await this.generate(key,hotel,season(deal['ufCrm_1625731524']));
      // Do not overwrite a cover added while the generator was running.
      const fresh = await this.readDeal(key,contactId,bookingId); const currentId = this.fileId(fresh);
      if (currentId) return this.download(key,bookingId,currentId);
      const response = await this.request(`${base}/v1/deals/${bookingId}/files/${field}`,{method:'POST',headers:{...this.headers(key),'Content-Type':'application/json'},body:JSON.stringify({fileName:'cover.webp',fileContent:bytes.toString('base64')}),signal:AbortSignal.timeout(40000),redirect:'error'});
      if (!response.ok && response.status !== 409) throw new Error('COVER_SAVE_UNCONFIRMED');
      // The write endpoint may report a race or an unverified outcome. Re-read the actual field.
      const saved = await this.readDeal(key,contactId,bookingId); const savedId = this.fileId(saved);
      if (!savedId) throw new Error('COVER_SAVE_UNCONFIRMED');
      return this.download(key,bookingId,savedId);
    })();
    this.inFlightBookings.set(bookingId,job);
    try { return await job; } catch (error) { this.retryAfter.set(bookingId,Date.now()+60000); throw error; }
    finally { this.inFlightBookings.delete(bookingId); if (this.retryAfter.size > 500) for (const [id,expires] of this.retryAfter) if (expires <= Date.now()) this.retryAfter.delete(id); }
  }
}
