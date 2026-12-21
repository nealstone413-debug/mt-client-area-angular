import {createHmac} from 'node:crypto';
import {normalizeLoginPhone} from './crm-account';

type Row = Record<string, unknown>;
const row = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const normalizeEmail = (v: unknown) => typeof v === 'string' ? v.trim().toLowerCase() : '';
const normalizePhone = (v: unknown) => typeof v === 'string' ? normalizeLoginPhone(v) ?? v.trim() : '';

export interface AuthoritySnapshot {email: string; phone: string; contactMethods: string[]}

/** A missing or relinked account is distinct from an unavailable/invalid CRM response. */
export async function readSessionAuthority(apiKey: string, accountId: string, contactId: string, request: typeof fetch = fetch): Promise<AuthoritySnapshot | null> {
  const base = 'https://vibecode.bitrix24.tech';
  const get = async (url: URL): Promise<Row | null> => {
    const res = await request(url, {headers: {'X-Api-Key': apiKey, 'X-Crm-Api': 'v2', 'Cache-Control': 'no-cache'}, signal: AbortSignal.timeout(15_000), redirect: 'error'});
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('AUTHORITY_UNAVAILABLE');
    const data: unknown = await res.json();
    if (!row(data) || data['success'] !== true || !('data' in data)) throw new Error('AUTHORITY_UNAVAILABLE');
    return data;
  };
  const url = new URL(`${base}/v1/items/1048`);
  for (const [k,v] of Object.entries({'filter[id]': accountId, select: 'id,contactId,contactIds,ufCrm71Email,ufCrm71Phone', limit: '2'})) url.searchParams.set(k,v);
  const accountResponse = await get(url);
  if (!accountResponse) return null;
  if (!Array.isArray(accountResponse['data']) || !row(accountResponse['meta']) || accountResponse['meta']['hasMore'] !== false) throw new Error('AUTHORITY_UNAVAILABLE');
  const accounts = accountResponse['data'];
  if (accounts.length === 0) return null;
  if (accounts.length !== 1 || !row(accounts[0]) || String(accounts[0]['id']) !== accountId) throw new Error('AUTHORITY_UNAVAILABLE');
  const account = accounts[0];
  const ids = [account['contactId'], ...(Array.isArray(account['contactIds']) ? account['contactIds'] : [])].filter(Boolean).map(String);
  if (new Set(ids).size !== 1 || ids[0] !== contactId) return null;
  if (!('ufCrm71Email' in account) || !('ufCrm71Phone' in account)) throw new Error('AUTHORITY_UNAVAILABLE');
  const contactResponse = await get(new URL(`${base}/v1/contacts/${contactId}`));
  if (!contactResponse) return null;
  const contact = contactResponse['data'];
  if (!row(contact) || String(contact['id']) !== contactId || !Array.isArray(contact['fm'])) throw new Error('AUTHORITY_UNAVAILABLE');
  const methods: string[] = [];
  for (const item of contact['fm']) {
    if (!row(item)) throw new Error('AUTHORITY_UNAVAILABLE');
    if (item['typeId'] === 'EMAIL' || item['typeId'] === 'PHONE') {
      if (typeof item['value'] !== 'string') throw new Error('AUTHORITY_UNAVAILABLE');
      const value = item['typeId'] === 'EMAIL' ? normalizeEmail(item['value']) : normalizePhone(item['value']);
      if (value) methods.push(`${item['typeId']}:${value}`);
    }
  }
  return {email: normalizeEmail(account['ufCrm71Email']), phone: normalizePhone(account['ufCrm71Phone']), contactMethods: [...new Set(methods)].sort()};
}

/** Shared short-lived cache; never serve stale authority on an upstream failure. */
export class SessionAuthority {
  private readonly cache = new Map<string, {until: number; value: AuthoritySnapshot | null}>();
  private readonly pending = new Map<string, {epoch: number; job: Promise<AuthoritySnapshot | null>}>();
  private epoch = 0;
  constructor(private readonly key: () => Buffer, private readonly loader: (account: string, contact: string) => Promise<AuthoritySnapshot | null>, private readonly now: () => number = Date.now) {}
  subject(clientId: string): string { return createHmac('sha256', this.key()).update(`session-subject:${clientId}`).digest('hex'); }
  binding(clientId: string, value: AuthoritySnapshot): string { return createHmac('sha256', this.key()).update(JSON.stringify(['session-binding-v1', clientId, value])).digest('hex'); }
  invalidate(): void { this.epoch++; this.cache.clear(); }
  async current(accountId: string, contactId: string, force = false): Promise<AuthoritySnapshot | null> {
    const id = `${accountId}:${contactId}`;
    const cached = this.cache.get(id);
    if (!force && cached && cached.until > this.now()) return cached.value;
    const epoch = this.epoch;
    const old = this.pending.get(id);
    const job = old?.epoch === epoch ? old.job : this.loader(accountId, contactId);
    if (!old || old.epoch !== epoch) this.pending.set(id, {epoch, job});
    try {
      const value = await job;
      if (epoch !== this.epoch) return this.current(accountId, contactId, true);
      if (this.cache.size >= 500 && !this.cache.has(id)) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(id, {until: this.now() + 10_000, value});
      return value;
    } finally { if (this.pending.get(id)?.job === job) this.pending.delete(id); }
  }
}
