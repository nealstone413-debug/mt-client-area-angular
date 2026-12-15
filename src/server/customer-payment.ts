import {createHash, createHmac, randomInt, timingSafeEqual} from 'node:crypto';
import type {
  CreateCustomerPaymentLinkResponse,
  CustomerPaymentData,
  CustomerPaymentMethod,
  CustomerPaymentStatusResponse,
  CustomerPaymentStatusState,
  CustomerPaymentSystem,
  PaymentGatewayMethod,
} from '../shared/customer-payment.models';
import {loadCustomerOverview} from './customer-overview';
import type {PaymentLinkStore, StoredPaymentLink} from './payment-link-store';

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const numericId = (value: unknown): string | null =>
  /^[1-9]\d*$/.test(String(value ?? '')) ? String(value) : null;
const cleanText = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

function contactField(row: Row | null, key: string): string {
  if (!row) return '';
  const raw = row[key];
  if (Array.isArray(raw)) {
    const first = raw.find((item: unknown) => isRow(item));
    return first && isRow(first) ? cleanText(first['value'] ?? first['VALUE']) : '';
  }
  return cleanText(raw);
}

function parseMoney(value: unknown): {amount: number; currency: string} | null {
  if (typeof value !== 'string') return null;
  const match = /^(-?\d+(?:\.\d+)?)\|([A-Z]{3})$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? {amount, currency: match[2]} : null;
}

const DEFAULT_ALLOWED_PAYMENT_HOSTS = [
  'megapolus-tours4.server.paykeeper.ru',
  'pay.alfabank.ru',
  'payment.alfabank.ru',
  'paysecurepayment.com',
  'alfa.rbsuat.com',
  'qr.nspk.ru',
  'sbp.nspk.ru',
];

const DEFAULT_ALLOWED_HOST_SUFFIXES = [
  '.server.paykeeper.ru',
  '.alfabank.ru',
  '.nspk.ru',
];

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function validateExternalHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || isPrivateOrLocalHostname(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isAllowedPaymentRedirectUrl(rawUrl: string, extraHosts: string[] = []): boolean {
  const parsed = validateExternalHttpsUrl(rawUrl);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  const allowedExact = new Set([
    ...DEFAULT_ALLOWED_PAYMENT_HOSTS,
    ...extraHosts.map((h) => h.trim().toLowerCase()).filter(Boolean),
  ]);
  if (allowedExact.has(host)) return true;
  return DEFAULT_ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

/** Maps client payment method + acquiring system to direct gateway method. */
export function resolvePaymentGatewayMethod(
  method: CustomerPaymentMethod,
  system: CustomerPaymentSystem,
): PaymentGatewayMethod {
  if (system === 'psb') {
    return method === 'sbp' ? 'paykeeperqr' : 'paykeeper';
  }
  return method === 'sbp' ? 'register.do' : 'registerpreauth.do';
}

export function gatewayMethodToClientMethod(method: PaymentGatewayMethod): CustomerPaymentMethod {
  return method === 'paykeeperqr' || method === 'register.do' ? 'sbp' : 'card';
}

export function gatewayMethodToSystem(method: PaymentGatewayMethod): CustomerPaymentSystem {
  return method === 'paykeeper' || method === 'paykeeperqr' ? 'psb' : 'alpha';
}

/** Detects payment system from legacy auth token length or explicit CRM field value. */
export function detectPaymentSystemFromCrmValue(raw: string, fallback: CustomerPaymentSystem): CustomerPaymentSystem {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return fallback;
  if (normalized === 'psb' || normalized === 'paykeeper' || normalized.includes('paykeeper') || normalized.includes('псб')) {
    return 'psb';
  }
  if (normalized === 'alpha' || normalized === 'alfa' || normalized.includes('альфа') || normalized.includes('alfa')) {
    return 'alpha';
  }
  const authMatch = /[?&]auth=([A-Za-z0-9_-]+)/.exec(raw) ?? (/^[A-Za-z0-9_-]{21,28}$/.test(raw.trim()) ? [raw.trim(), raw.trim()] : null);
  if (authMatch) {
    const len = authMatch[1].length;
    if (len === 21 || len === 22) return 'psb';
    if (len === 27 || len === 28) return 'alpha';
  }
  return fallback;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || left.length !== right.length || !/^[0-9a-f]+$/.test(left) || !/^[0-9a-f]+$/.test(right)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
}

/** Verifies Alfa-Bank symmetric HMAC-SHA256 callback checksum over sorted key;value; parameters. */
export function verifyAlfaBankChecksum(params: Record<string, string>, secret: string): boolean {
  const key = secret.trim();
  const provided = cleanText(params['checksum']);
  if (!key || !provided) return false;
  const payload = Object.keys(params)
    .filter((k) => k !== 'checksum')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((k) => `${k};${params[k] ?? ''};`)
    .join('');
  const expected = createHmac('sha256', key).update(payload, 'utf8').digest('hex').toUpperCase();
  return timingSafeHexEqual(provided, expected);
}

function formatPayKeeperSum(rawSum: string): string {
  const numeric = Number(rawSum.replace(',', '.'));
  return Number.isFinite(numeric) ? numeric.toFixed(2) : rawSum.trim();
}

/** Verifies PayKeeper POST callback signature: md5(id + sum.toFixed(2) + clientid + orderid + secretSeed). */
export function verifyPayKeeperCallbackKey(params: Record<string, string>, secretSeed: string): boolean {
  const seed = secretSeed.trim();
  const provided = cleanText(params['key']);
  const id = cleanText(params['id']);
  if (!seed || !provided || !id) return false;
  const formattedSum = formatPayKeeperSum(cleanText(params['sum']));
  const rawSum = cleanText(params['sum']);
  const clientId = cleanText(params['clientid']);
  const orderId = cleanText(params['orderid']);
  const expectedFormatted = createHash('md5')
    .update(`${id}${formattedSum}${clientId}${orderId}${seed}`, 'utf8')
    .digest('hex');
  if (timingSafeHexEqual(provided, expectedFormatted)) return true;
  if (rawSum && rawSum !== formattedSum) {
    const expectedRaw = createHash('md5')
      .update(`${id}${rawSum}${clientId}${orderId}${seed}`, 'utf8')
      .digest('hex');
    return timingSafeHexEqual(provided, expectedRaw);
  }
  return false;
}

/** Builds the standard PayKeeper POST callback acknowledgement body: "OK <md5(id + secretSeed)>". */
export function buildPayKeeperCallbackReply(paymentId: string, secretSeed: string): string {
  const digest = createHash('md5').update(`${paymentId.trim()}${secretSeed.trim()}`, 'utf8').digest('hex');
  return `OK ${digest}`;
}

export interface CustomerPaymentContext {
  bookingId: string;
  voucherNumber: string;
  orderId: string;
  itemName: string;
  itemCode: string;
  clientDebt: number;
  currency: string;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  supplierName: string;
  supplierPhone: string;
  supplierInn: string;
  paymentSystem: CustomerPaymentSystem;
}

export interface CustomerPaymentConfig {
  vibeApiKey: string;
  modeSupported?: boolean;
  appUrl: string;
  defaultSystem: CustomerPaymentSystem;
  systemCrmField?: string;
  returnUrl: string;
  allowedRedirectHosts: string[];
  paykeeper: {
    baseUrl: string;
    username: string;
    password: string;
    secretSeed: string;
  };
  alfabank: {
    baseUrl: string;
    token: string;
    username: string;
    password: string;
    callbackSecret: string;
  };
  bitrixWebhookUrl: string;
  bitrixAgreementId: string;
  bitrixCrmEntityTypeId: string;
  bitrixPaymentSourceAlfa: string;
  bitrixPaymentSourceSbp: string;
}

export function readCustomerPaymentConfig(env: NodeJS.ProcessEnv = process.env): CustomerPaymentConfig {
  const rawSystem = (env['PAYMENT_SYSTEM'] ?? '').trim().toLowerCase();
  const paykeeperConfigured = Boolean(env['PAYKEEPER_USER']?.trim() && env['PAYKEEPER_PASSWORD']?.trim());
  const alfaConfigured = Boolean(
    env['ALFABANK_TOKEN']?.trim() || (env['ALFABANK_USERNAME']?.trim() && env['ALFABANK_PASSWORD']?.trim()),
  );
  const defaultSystem: CustomerPaymentSystem =
    rawSystem === 'psb' || rawSystem === 'paykeeper'
      ? 'psb'
      : rawSystem === 'alpha' || rawSystem === 'alfa'
        ? 'alpha'
        : paykeeperConfigured && !alfaConfigured
          ? 'psb'
          : 'alpha';

  const extraHosts = (env['PAYMENT_ALLOWED_REDIRECT_HOSTS'] ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);

  const pkBase = (env['PAYKEEPER_BASE_URL'] ?? 'https://megapolus-tours4.server.paykeeper.ru').trim().replace(/\/+$/, '');
  const alfaBase = (env['ALFABANK_API_BASE_URL'] ?? 'https://pay.alfabank.ru').trim().replace(/\/+$/, '');
  const pkParsed = validateExternalHttpsUrl(pkBase);
  const alfaParsed = validateExternalHttpsUrl(alfaBase);
  if (pkParsed) extraHosts.push(pkParsed.hostname);
  if (alfaParsed) extraHosts.push(alfaParsed.hostname);

  const appUrlRaw = (env['APP_URL'] ?? '').trim();
  const appUrl = appUrlRaw && appUrlRaw !== 'MY_APP_URL' ? appUrlRaw.replace(/\/+$/, '') : '';

  return {
    vibeApiKey: (env['VIBE_API_KEY'] ?? '').trim(),
    modeSupported: !env['PAYMENT_MODE']?.trim() || env['PAYMENT_MODE'].trim().toLowerCase() === 'direct',
    appUrl,
    defaultSystem,
    systemCrmField: (env['PAYMENT_SYSTEM_CRM_FIELD'] ?? '').trim().replace(/^UF_CRM_/i, 'ufCrm_') || 'ufCrm_1797277310',
    returnUrl: (env['PAYMENT_RETURN_URL'] ?? '').trim(),
    allowedRedirectHosts: extraHosts,
    paykeeper: {
      baseUrl: pkBase,
      username: (env['PAYKEEPER_USER'] ?? '').trim(),
      password: (env['PAYKEEPER_PASSWORD'] ?? '').trim(),
      secretSeed: (env['PAYKEEPER_SECRET_SEED'] ?? '').trim(),
    },
    alfabank: {
      baseUrl: alfaBase,
      token: (env['ALFABANK_TOKEN'] ?? '').trim(),
      username: (env['ALFABANK_USERNAME'] ?? '').trim(),
      password: (env['ALFABANK_PASSWORD'] ?? '').trim(),
      callbackSecret: (env['ALFABANK_CALLBACK_SECRET'] ?? '').trim(),
    },
    bitrixWebhookUrl: (env['PAYMENT_BITRIX_WEBHOOK_URL'] ?? '').trim().replace(/\/?$/, '/'),
    bitrixAgreementId: (env['PAYMENT_BITRIX_AGREEMENT_ID'] ?? '17').trim() || '17',
    bitrixCrmEntityTypeId: (env['PAYMENT_BITRIX_ENTITY_TYPE_ID'] ?? '146').trim() || '146',
    bitrixPaymentSourceAlfa: (env['PAYMENT_BITRIX_SOURCE_ALFA'] ?? '7947').trim() || '7947',
    bitrixPaymentSourceSbp: (env['PAYMENT_BITRIX_SOURCE_SBP'] ?? '8013').trim() || '8013',
  };
}

function formatMoscowParts(date: Date): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour') === '24' ? '00' : pick('hour'),
    minute: pick('minute'),
    second: pick('second'),
  };
}

export interface PreparedPaymentPayload {
  gatewayMethod: PaymentGatewayMethod;
  debtText: string;
  amount: number;
  amountKopecks: number;
  orderId: string;
  tildaOrderId: string;
  bitrixDealId: string;
  orderNumber: string;
  description: string;
  returnUrl: string;
  expiryDate: string;
  expiryDay: string;
  serviceName: string;
  orderBundle: string;
  clientEmail: string;
  clientPhone: string;
  clientName: string;
  itemName: string;
  itemCode: string;
  supplierName: string;
  supplierPhone: string;
  supplierInn: string;
}

/** Builds PayKeeper 54-ФЗ service_name and Alfa-Bank orderBundle payloads directly without N8N. */
export function buildPreparedPaymentPayload(
  ctx: CustomerPaymentContext,
  amount: number,
  payerEmail: string,
  gatewayMethod: PaymentGatewayMethod,
  returnUrl: string,
  now = new Date(),
): PreparedPaymentPayload {
  const normalizedAmount = Number(amount.toFixed(2));
  const debtText = String(normalizedAmount);
  const amountKopecks = Math.round(normalizedAmount * 100);
  const orderId = ctx.orderId;
  const parts = orderId.split('|');
  const tildaOrderId = parts[0] || ctx.bookingId;
  const bitrixDealId = parts.slice(1).join('|') || ctx.bookingId;

  const nowMsk = formatMoscowParts(now);
  const tomorrowMsk = formatMoscowParts(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  const randomSuffix = String(randomInt(100, 1000));
  const orderNumber = `${tildaOrderId}-${nowMsk.hour}${nowMsk.minute}${nowMsk.second}${randomSuffix}`;
  const expiryDay = `${tomorrowMsk.year}-${tomorrowMsk.month}-${tomorrowMsk.day}`;
  const expiryDate = `${expiryDay}T${tomorrowMsk.hour}:${tomorrowMsk.minute}:${tomorrowMsk.second}`;

  const supplier = {
    phones: [ctx.supplierPhone],
    inn: ctx.supplierInn,
    name: ctx.supplierName,
  };

  const serviceItem = {
    item_type: 'service',
    payment_type: 'full',
    name: ctx.itemName,
    price: debtText,
    quantity: '1',
    tax: 'none',
    sum: debtText,
    supplier,
  };
  const serviceName = `;PKC|${JSON.stringify([serviceItem])}|;PKRP|${JSON.stringify({agent: {type: 'other'}})}|;`;

  const attributes = [
    {name: 'agent_info.type', value: '7'},
    {name: 'paymentMethod', value: '4'},
    {name: 'paymentObject', value: '4'},
    {name: 'supplier_info.phones', value: supplier.phones[0]},
    {name: 'supplier_info.name', value: supplier.name},
    {name: 'supplier_info.inn', value: supplier.inn},
  ];
  const orderBundle = JSON.stringify({
    customerDetails: {email: payerEmail},
    cartItems: {
      items: [
        {
          positionId: '1',
          name: ctx.itemName,
          quantity: {value: '1', measure: '255'},
          itemAmount: String(amountKopecks),
          itemCode: ctx.itemCode,
          itemPrice: String(amountKopecks),
          tax: {taxType: 0},
          itemAttributes: {attributes},
        },
      ],
    },
    agent: {agentType: '7'},
  });

  return {
    gatewayMethod,
    debtText,
    amount: normalizedAmount,
    amountKopecks,
    orderId,
    tildaOrderId,
    bitrixDealId,
    orderNumber,
    description: `Оплата заявки № ${orderId}`,
    returnUrl,
    expiryDate,
    expiryDay,
    serviceName,
    orderBundle,
    clientEmail: payerEmail,
    clientPhone: ctx.clientPhone,
    clientName: ctx.clientName,
    itemName: ctx.itemName,
    itemCode: ctx.itemCode,
    supplierName: ctx.supplierName,
    supplierPhone: ctx.supplierPhone,
    supplierInn: ctx.supplierInn,
  };
}

function statusMessageFor(status: CustomerPaymentStatusState, method: CustomerPaymentMethod): string {
  switch (status) {
    case 'paid':
      return 'Оплата подтверждена банком. Данные в личном кабинете обновляются автоматически.';
    case 'held':
      return 'Сумма успешно заблокирована на карте. Списание произойдёт после подтверждения бронирования менеджером.';
    case 'failed':
      return 'Платёж не завершён или отклонён банком. Средства не списаны — вы можете повторить попытку.';
    case 'pending':
      return method === 'sbp'
        ? 'Ожидаем подтверждение перевода по СБП от банка. Обычно это занимает несколько секунд.'
        : 'Проверяем статус платежа в банке. Обычно подтверждение занимает до одной минуты.';
  }
}

export function mapAlfaBankOperationToStatus(operation: string, rawStatus: string): CustomerPaymentStatusState | null {
  const op = operation.trim().toLowerCase();
  const ok = rawStatus.trim() === '1';
  if (op === 'deposited') return ok ? 'paid' : 'failed';
  if (op === 'approved') return ok ? 'held' : 'failed';
  if (op === 'declinedbytimeout' || op === 'reversed' || op === 'refunded') return 'failed';
  return null;
}

export class CustomerPaymentService {
  constructor(
    private readonly config: CustomerPaymentConfig,
    private readonly store: PaymentLinkStore,
    private readonly request: typeof fetch = fetch,
  ) {}

  isConfiguredFor(system: CustomerPaymentSystem): boolean {
    if (this.config.modeSupported === false) return false;
    if (system === 'psb') {
      return Boolean(
        validateExternalHttpsUrl(this.config.paykeeper.baseUrl) &&
          this.config.paykeeper.username &&
          this.config.paykeeper.password,
      );
    }
    return Boolean(
      validateExternalHttpsUrl(this.config.alfabank.baseUrl) &&
        (this.config.alfabank.token || (this.config.alfabank.username && this.config.alfabank.password)),
    );
  }

  resolveReturnUrl(bookingId: string, requestOrigin?: string): string {
    const explicit = validateExternalHttpsUrl(this.config.returnUrl);
    if (explicit) {
      explicit.searchParams.set('bookingId', bookingId);
      return explicit.toString();
    }
    const candidateOrigin = this.config.appUrl || (requestOrigin ?? '').trim();
    const parsedOrigin = validateExternalHttpsUrl(candidateOrigin);
    if (parsedOrigin) {
      const url = new URL('/payment/return', parsedOrigin.origin);
      url.searchParams.set('bookingId', bookingId);
      return url.toString();
    }
    return `https://megapolus-tours.ru/payment/return?bookingId=${encodeURIComponent(bookingId)}`;
  }

  async loadContext(
    identity: {accountId: string; contactId: string},
    bookingId: string,
  ): Promise<CustomerPaymentContext> {
    if (!numericId(bookingId)) throw new Error('NOT_FOUND');
    const overview = await loadCustomerOverview(
      this.config.vibeApiKey,
      identity.accountId,
      identity.contactId,
      this.request,
    );
    if (!overview.bookings.some((b) => b.id === bookingId)) {
      throw new Error('NOT_FOUND');
    }

    const vibeGet = async (path: string, params: Record<string, string> = {}): Promise<unknown> => {
      const url = new URL(`https://vibecode.bitrix24.tech${path}`);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      const res = await this.request(url, {
        headers: {'X-Api-Key': this.config.vibeApiKey, 'X-Crm-Api': 'v2'},
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
      if (!res.ok) throw new Error('CRM_UNAVAILABLE');
      const payload: unknown = await res.json();
      if (!isRow(payload) || payload['success'] !== true || !('data' in payload)) {
        throw new Error('CRM_UNAVAILABLE');
      }
      return payload['data'];
    };

    const selectFields = [
      'id',
      'title',
      'contactId',
      'categoryId',
      'amount',
      'currency',
      'ufCrm_1625825804',
      'ufCrm_1657035345335',
      'ufCrm_1657035369942',
    ];
    if (this.config.systemCrmField && /^[A-Za-z0-9_]+$/.test(this.config.systemCrmField)) {
      selectFields.push(this.config.systemCrmField);
    }

    const dealList = await vibeGet('/v1/deals', {
      'filter[id]': bookingId,
      select: selectFields.join(','),
      limit: '2',
    });
    if (!Array.isArray(dealList) || dealList.length !== 1 || !isRow(dealList[0])) {
      throw new Error('NOT_FOUND');
    }
    const deal = dealList[0];
    if (
      numericId(deal['id']) !== bookingId ||
      numericId(deal['contactId']) !== identity.contactId ||
      String(deal['categoryId']) !== '11'
    ) {
      throw new Error('NOT_FOUND');
    }

    const balanceMoney = parseMoney(deal['ufCrm_1657035369942']);
    const clientDebt = balanceMoney ? Math.max(0, Number(balanceMoney.amount.toFixed(2))) : 0;
    const currency = balanceMoney?.currency ?? (cleanText(deal['currency']) || 'RUB');
    const voucherNumber = cleanText(deal['title']) || bookingId;
    const companyId = numericId(deal['ufCrm_1625825804']);

    const [contactRaw, companyRaw, companyRequisitesRaw] = await Promise.all([
      vibeGet(`/v1/contacts/${identity.contactId}`).catch(() => null),
      companyId ? vibeGet(`/v1/companies/${companyId}`).catch(() => null) : Promise.resolve(null),
      companyId
        ? vibeGet('/v1/requisites', {
            'filter[entityTypeId]': '4',
            'filter[entityId]': companyId,
            limit: '10',
          }).catch(() => [])
        : Promise.resolve([]),
    ]);

    const contact = isRow(contactRaw) && numericId(contactRaw['id']) === identity.contactId ? contactRaw : null;
    const company = isRow(companyRaw) && numericId(companyRaw['id']) === companyId ? companyRaw : null;
    const companyRequisites = Array.isArray(companyRequisitesRaw)
      ? companyRequisitesRaw.filter((r): r is Row => isRow(r) && numericId(r['entityId']) === companyId)
      : [];

    const clientName =
      [cleanText(contact?.['lastName']), cleanText(contact?.['name']), cleanText(contact?.['secondName'])]
        .filter(Boolean)
        .join(' ') || overview.profile.fullName;
    const clientPhone = contactField(contact, 'phone') || overview.profile.phone;
    const clientEmail = contactField(contact, 'email') || overview.profile.email;

    const supplierName =
      cleanText(company?.['ufCrm_1656340698097']) ||
      cleanText(company?.['ufCrm_1656340708712']) ||
      cleanText(company?.['title']);
    const supplierPhone = contactField(company, 'phone');
    const supplierInn =
      companyRequisites.map((r) => cleanText(r['rqInn'])).find((inn) => /^\d{10,12}$/.test(inn)) ?? '';

    const fieldValue = this.config.systemCrmField ? deal[this.config.systemCrmField] : null;
    const rawSystemField = typeof fieldValue === 'string' || typeof fieldValue === 'number' ? String(fieldValue).trim() : '';
    let paymentSystem: CustomerPaymentSystem = this.config.systemCrmField === 'ufCrm_1797277310' ? 'psb' : this.config.defaultSystem;
    if (fieldValue != null && typeof fieldValue !== 'string' && typeof fieldValue !== 'number') throw new Error('PAYMENT_SYSTEM_UNAVAILABLE');
    if (rawSystemField) {
      let label = rawSystemField;
      if (/^\d+$/.test(rawSystemField)) {
        const metadata = await vibeGet('/v1/deals/fields');
        const fields = isRow(metadata) && isRow(metadata['fields']) ? metadata['fields'] : null;
        const field = fields && this.config.systemCrmField ? fields[this.config.systemCrmField] : null;
        const options = isRow(field) && Array.isArray(field['items']) ? field['items'] : [];
        const match = options.filter((item: unknown) => isRow(item) && String(item['ID']) === rawSystemField);
        if (match.length !== 1 || !isRow(match[0])) throw new Error('PAYMENT_SYSTEM_UNAVAILABLE');
        label = cleanText(match[0]['VALUE']);
      }
      const normalized = label.toLowerCase();
      if (normalized === 'psb' || normalized === 'paykeeper' || normalized.includes('paykeeper') || normalized.includes('псб')) paymentSystem = 'psb';
      else if (normalized === 'alpha' || normalized === 'alfa' || normalized.includes('альфа') || normalized.includes('alfa')) paymentSystem = 'alpha';
      else throw new Error('PAYMENT_SYSTEM_UNAVAILABLE');
    }

    return {
      bookingId,
      voucherNumber,
      orderId: `${voucherNumber}|${bookingId}`,
      itemName: `Оплата туристского продукта по заявке № ${voucherNumber}`,
      itemCode: voucherNumber,
      clientDebt,
      currency,
      clientName,
      clientPhone,
      clientEmail,
      supplierName,
      supplierPhone,
      supplierInn,
      paymentSystem,
    };
  }

  async getPaymentData(
    identity: {accountId: string; contactId: string},
    bookingId: string,
  ): Promise<CustomerPaymentData> {
    const ctx = await this.loadContext(identity, bookingId);
    return {
      bookingId: ctx.bookingId,
      voucherNumber: ctx.voucherNumber,
      orderId: ctx.orderId,
      itemName: ctx.itemName,
      amount: ctx.clientDebt,
      maxAmount: ctx.clientDebt,
      currency: ctx.currency,
      clientName: ctx.clientName,
      clientEmail: ctx.clientEmail,
      paymentSystem: ctx.paymentSystem,
      availableMethods: ['sbp', 'card'],
      configured: this.isConfiguredFor(ctx.paymentSystem),
    };
  }

  async createPaymentLink(
    identity: {accountId: string; contactId: string},
    bookingId: string,
    input: {
      amount: number;
      method: CustomerPaymentMethod;
      payerEmail?: string;
      refererUrl?: string;
      requestOrigin?: string;
      clientIp?: string;
    },
  ): Promise<CreateCustomerPaymentLinkResponse> {
    if (input.method !== 'sbp' && input.method !== 'card') {
      throw new Error('INVALID_PAYMENT_REQUEST');
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new Error('INVALID_PAYMENT_AMOUNT');
    }

    const ctx = await this.loadContext(identity, bookingId);
    if (ctx.clientDebt <= 0) {
      throw new Error('BOOKING_ALREADY_PAID');
    }
    const requestedAmount = Number(input.amount.toFixed(2));
    if (requestedAmount < 1 || requestedAmount > ctx.clientDebt + 0.001) {
      throw new Error('INVALID_PAYMENT_AMOUNT');
    }
    if (ctx.currency !== 'RUB') {
      throw new Error('UNSUPPORTED_CURRENCY');
    }

    const payerEmail = (input.payerEmail?.trim() || ctx.clientEmail).trim();
    if (!payerEmail || payerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) {
      throw new Error('INVALID_PAYMENT_EMAIL');
    }

    if (!this.isConfiguredFor(ctx.paymentSystem)) {
      throw new Error('PAYMENT_GATEWAY_NOT_CONFIGURED');
    }

    const gatewayMethod = resolvePaymentGatewayMethod(input.method, ctx.paymentSystem);
    const returnUrl = this.resolveReturnUrl(ctx.bookingId, input.requestOrigin);
    const prepared = buildPreparedPaymentPayload(
      ctx,
      requestedAmount,
      payerEmail,
      gatewayMethod,
      returnUrl,
    );

    // 1. Check 24-hour reusable payment link log.
    const reusable = this.store.findReusable(
      prepared.orderId,
      identity.contactId,
      prepared.gatewayMethod,
      prepared.amountKopecks,
    ) ?? this.store.findReusable(ctx.voucherNumber, identity.contactId, prepared.gatewayMethod, prepared.amountKopecks);
    if (reusable && isAllowedPaymentRedirectUrl(reusable.paymentUrl, this.config.allowedRedirectHosts)) {
      this.store.record({
        orderRef: prepared.orderId,
        paymentMethod: prepared.gatewayMethod,
        dealId: prepared.bitrixDealId,
        contactId: identity.contactId,
        amountKopecks: prepared.amountKopecks,
        ok: true,
        paymentUrl: reusable.paymentUrl,
        gatewayOrderId: reusable.gatewayOrderId,
        gatewayQrId: reusable.gatewayQrId,
        payerEmail,
        loggedAt: reusable.loggedAt,
      });
      return {
        redirectUrl: reusable.paymentUrl,
        reused: true,
        gatewayMethod: prepared.gatewayMethod,
        orderId: prepared.orderId,
        amount: prepared.amount,
        expiresAt: new Date(Date.parse(reusable.loggedAt) + 24 * 60 * 60 * 1000).toISOString(),
      };
    }

    // 2. Direct gateway call (PayKeeper, Alfa-Bank Card Pre-Auth, or Alfa-Bank SBP).
    void this.recordBitrixConsent(prepared, input.refererUrl ?? '', input.clientIp ?? '');

    let gatewayResult: GatewayCallResult;
    if (prepared.gatewayMethod === 'paykeeper' || prepared.gatewayMethod === 'paykeeperqr') {
      gatewayResult = await this.createViaPayKeeper(prepared);
    } else if (prepared.gatewayMethod === 'registerpreauth.do') {
      gatewayResult = await this.createViaAlfaBankCard(prepared);
    } else {
      gatewayResult = await this.createViaAlfaBankSbp(prepared);
    }

    const loggedAt = new Date().toISOString();
    this.store.record({
      orderRef: prepared.orderId,
      paymentMethod: prepared.gatewayMethod,
      dealId: prepared.bitrixDealId,
      contactId: identity.contactId,
      amountKopecks: prepared.amountKopecks,
      ok: gatewayResult.ok,
      paymentUrl: gatewayResult.url,
      gatewayOrderId: gatewayResult.gatewayOrderId,
      gatewayQrId: gatewayResult.gatewayQrId,
      payerEmail,
      loggedAt,
    });

    void this.logBitrixOutcome(prepared, gatewayResult);

    if (!gatewayResult.ok) {
      throw new Error('PAYMENT_GATEWAY_ERROR');
    }

    return {
      redirectUrl: gatewayResult.url,
      reused: false,
      gatewayMethod: prepared.gatewayMethod,
      orderId: prepared.orderId,
      amount: prepared.amount,
      expiresAt: new Date(Date.parse(loggedAt) + 24 * 60 * 60 * 1000).toISOString(),
    };
  }

  /**
   * Read-only payment status verification for PAYMENT_RETURN_URL (/payment/return).
   * Never triggers capture/deposit or refund/reverse gateway calls.
   */
  async getPaymentStatus(
    identity: {accountId: string; contactId: string},
    query: {orderId?: string; bookingId?: string},
  ): Promise<CustomerPaymentStatusResponse> {
    const rawOrderId = (query.orderId ?? '').trim();
    const rawBookingId = (query.bookingId ?? '').trim();

    if (rawOrderId && !/^[A-Za-z0-9_-]{1,128}$/.test(rawOrderId)) {
      throw new Error('INVALID_PAYMENT_QUERY');
    }
    if (rawBookingId && !numericId(rawBookingId)) {
      throw new Error('INVALID_PAYMENT_QUERY');
    }

    let stored: StoredPaymentLink | null = null;
    if (rawOrderId) {
      stored = this.store.findByGatewayOrderId(rawOrderId, identity.contactId);
    }
    if (!stored && rawBookingId) {
      stored = this.store.findLatestForContact(identity.contactId, rawBookingId);
    }
    if (!stored && !rawOrderId && !rawBookingId) {
      stored = this.store.findLatestForContact(identity.contactId);
    }
    if (!stored) {
      throw new Error('PAYMENT_NOT_FOUND');
    }

    const paymentSystem = gatewayMethodToSystem(stored.paymentMethod);
    const method = gatewayMethodToClientMethod(stored.paymentMethod);
    const voucherNumber = stored.orderRef.split('|')[0] || stored.dealId;
    const amount = Number((stored.amountKopecks / 100).toFixed(2));
    const checkedAt = new Date().toISOString();

    // 1. Check accepted webhook callback record first.
    const callbackRecord = this.store.findLatestAcceptedCallback(stored.gatewayOrderId, stored.orderRef);
    let status: CustomerPaymentStatusState = callbackRecord?.mappedStatus ?? 'pending';
    let receiptIssued: boolean | undefined;

    // 2. If not yet final (or PayKeeper needs receipt check), perform read-only gateway status check.
    if (status === 'pending' && stored.gatewayOrderId) {
      if (paymentSystem === 'alpha') {
        const alfa = await this.checkAlfaBankStatus(stored.gatewayOrderId);
        if (alfa) status = alfa.status;
      } else {
        const pk = await this.checkPayKeeperStatus(stored.gatewayOrderId);
        if (pk) {
          status = pk.status;
          receiptIssued = pk.receiptIssued;
        }
      }
    }

    return {
      status,
      bookingId: stored.dealId,
      voucherNumber,
      orderRef: stored.orderRef,
      gatewayOrderId: stored.gatewayOrderId,
      paymentSystem,
      method,
      amount,
      currency: 'RUB',
      payerEmail: stored.payerEmail,
      checkedAt,
      message: statusMessageFor(status, method),
      ...(receiptIssued !== undefined ? {receiptIssued} : {}),
    };
  }

  /**
   * Handles incoming Alfa-Bank signed status callbacks (read-only recording + deduplication).
   * Strictly excludes any capture (deposit.do) or refund (reverse.do) operations.
   */
  handleAlfaBankCallback(rawParams: Record<string, unknown>): {accepted: boolean; duplicate: boolean} {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawParams)) {
      if (typeof v === 'string' || typeof v === 'number') {
        params[k] = String(v);
      }
    }

    if (!this.config.alfabank.callbackSecret) {
      throw new Error('CALLBACK_NOT_CONFIGURED');
    }
    if (!verifyAlfaBankChecksum(params, this.config.alfabank.callbackSecret)) {
      throw new Error('INVALID_CALLBACK_SIGNATURE');
    }

    const mdOrder = cleanText(params['mdOrder']);
    const operation = cleanText(params['operation']);
    const rawStatus = cleanText(params['status']);
    if (!mdOrder || !operation) {
      throw new Error('INVALID_CALLBACK_PAYLOAD');
    }

    const mappedStatus = mapAlfaBankOperationToStatus(operation, rawStatus) ?? 'pending';
    const dedupKey = `alfa|${mdOrder}|${operation}|${rawStatus}`;
    const stored = this.store.findByGatewayOrderId(mdOrder);
    const amountRaw = Number(params['amount']);
    const amountKopecks = Number.isFinite(amountRaw) && amountRaw > 0 ? Math.round(amountRaw) : (stored?.amountKopecks ?? null);
    const processedAt = new Date().toISOString();

    if (this.store.hasAcceptedCallback(dedupKey)) {
      this.store.recordCallback({
        dedupKey,
        gateway: 'alfabank',
        gatewayOrderId: mdOrder,
        orderRef: stored?.orderRef ?? cleanText(params['orderNumber']),
        operation,
        rawStatus,
        mappedStatus,
        amountKopecks,
        status: 'duplicate',
        processedAt,
      });
      return {accepted: true, duplicate: true};
    }

    this.store.recordCallback({
      dedupKey,
      gateway: 'alfabank',
      gatewayOrderId: mdOrder,
      orderRef: stored?.orderRef ?? cleanText(params['orderNumber']),
      operation,
      rawStatus,
      mappedStatus,
      amountKopecks,
      status: 'accepted',
      processedAt,
    });
    return {accepted: true, duplicate: false};
  }

  /**
   * Handles incoming PayKeeper signed POST notifications (read-only recording + deduplication).
   * Strictly excludes any capture or refund API calls.
   */
  handlePayKeeperCallback(rawParams: Record<string, unknown>): {reply: string; duplicate: boolean} {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawParams)) {
      if (typeof v === 'string' || typeof v === 'number') {
        params[k] = String(v);
      }
    }

    const secretSeed = this.config.paykeeper.secretSeed;
    if (!secretSeed) {
      throw new Error('CALLBACK_NOT_CONFIGURED');
    }
    if (!verifyPayKeeperCallbackKey(params, secretSeed)) {
      throw new Error('INVALID_CALLBACK_SIGNATURE');
    }

    const id = cleanText(params['id']);
    const orderRef = cleanText(params['orderid']);
    const rawStage = cleanText(params['status'] || params['stage'] || 'paid').toLowerCase();
    const sumNum = Number(cleanText(params['sum']).replace(',', '.'));
    const amountKopecks = Number.isFinite(sumNum) && sumNum > 0 ? Math.round(sumNum * 100) : null;

    let mappedStatus: CustomerPaymentStatusState = 'paid';
    if (rawStage === 'authorized' || rawStage === 'held' || rawStage === 'stuck') {
      mappedStatus = 'held';
    } else if (rawStage === 'failed' || rawStage === 'refunded' || rawStage === 'reversed' || rawStage === 'canceled') {
      mappedStatus = 'failed';
    } else if (rawStage === 'pending' || rawStage === 'obtained') {
      mappedStatus = 'pending';
    }

    const dedupKey = `pk|${id}|${rawStage}`;
    const processedAt = new Date().toISOString();
    const reply = buildPayKeeperCallbackReply(id, secretSeed);

    if (this.store.hasAcceptedCallback(dedupKey)) {
      this.store.recordCallback({
        dedupKey,
        gateway: 'paykeeper',
        gatewayOrderId: id,
        orderRef,
        operation: 'post_notification',
        rawStatus: rawStage,
        mappedStatus,
        amountKopecks,
        status: 'duplicate',
        processedAt,
      });
      return {reply, duplicate: true};
    }

    this.store.recordCallback({
      dedupKey,
      gateway: 'paykeeper',
      gatewayOrderId: id,
      orderRef,
      operation: 'post_notification',
      rawStatus: rawStage,
      mappedStatus,
      amountKopecks,
      status: 'accepted',
      processedAt,
    });
    return {reply, duplicate: false};
  }

  /** Read-only Alfa-Bank status check via /payment/rest/getOrderStatusExtended.do. */
  private async checkAlfaBankStatus(gatewayOrderId: string): Promise<{status: CustomerPaymentStatusState} | null> {
    if (!this.isConfiguredFor('alpha')) return null;
    const req = this.buildAlfaRequest('/payment/rest/getOrderStatusExtended.do', {orderId: gatewayOrderId});
    if (!req) return null;
    try {
      const response = await this.request(req.url, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: req.body,
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
      if (!response.ok) return null;
      const body: unknown = await response.json();
      if (!isRow(body)) return null;
      const orderStatus = cleanText(body['orderStatus']);
      // Alfa-Bank orderStatus: 0=created, 1=pre-authorized (held), 2=deposited (paid), 3=reversed, 4=refunded, 5=ACS auth, 6=declined
      if (orderStatus === '2') return {status: 'paid'};
      if (orderStatus === '1') return {status: 'held'};
      if (orderStatus === '3' || orderStatus === '4' || orderStatus === '6') return {status: 'failed'};
      if (orderStatus === '0' || orderStatus === '5') return {status: 'pending'};
      return null;
    } catch {
      return null;
    }
  }

  /** Read-only PayKeeper status check via /info/invoice/byid/ and /info/options/byid/. */
  private async checkPayKeeperStatus(
    gatewayOrderId: string,
  ): Promise<{status: CustomerPaymentStatusState; receiptIssued?: boolean} | null> {
    if (!this.isConfiguredFor('psb')) return null;
    const base = validateExternalHttpsUrl(this.config.paykeeper.baseUrl);
    if (!base) return null;
    const basicAuth = `Basic ${Buffer.from(`${this.config.paykeeper.username}:${this.config.paykeeper.password}`, 'utf8').toString('base64')}`;

    try {
      const invoiceUrl = new URL('/info/invoice/byid/', base.origin);
      invoiceUrl.searchParams.set('id', gatewayOrderId);
      const invoiceRes = await this.request(invoiceUrl, {
        method: 'GET',
        headers: {Authorization: basicAuth},
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
      if (invoiceRes.ok) {
        const body: unknown = await invoiceRes.json();
        if (isRow(body)) {
          const raw = cleanText(body['status']).toLowerCase();
          if (raw === 'paid' || raw === 'success') {
            let receiptIssued: boolean | undefined;
            const paymentId = cleanText(body['paymentid']) || gatewayOrderId;
            try {
              const optUrl = new URL('/info/options/byid/', base.origin);
              optUrl.searchParams.set('id', paymentId);
              const optRes = await this.request(optUrl, {
                method: 'GET',
                headers: {Authorization: basicAuth},
                signal: AbortSignal.timeout(10_000),
                redirect: 'error',
              });
              if (optRes.ok) {
                const optBody: unknown = await optRes.json();
                if (isRow(optBody)) {
                  receiptIssued = Boolean(cleanText(optBody['fop_receipt_key']));
                }
              }
            } catch { /* Receipt metadata is optional. */ }
            return {status: 'paid', receiptIssued};
          }
          if (raw === 'authorized' || raw === 'stuck') return {status: 'held'};
          if (raw === 'expired' || raw === 'canceled' || raw === 'failed' || raw === 'refunded') {
            return {status: 'failed'};
          }
          if (raw === 'sent' || raw === 'created' || raw === 'pending') return {status: 'pending'};
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  private async createViaPayKeeper(prepared: PreparedPaymentPayload): Promise<GatewayCallResult> {
    const isQr = prepared.gatewayMethod === 'paykeeperqr';
    const kind = isQr ? 'PayKeeper через СБП' : 'PayKeeper банковской картой';
    const base = validateExternalHttpsUrl(this.config.paykeeper.baseUrl);
    if (!base) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};

    const basicAuth = `Basic ${Buffer.from(`${this.config.paykeeper.username}:${this.config.paykeeper.password}`, 'utf8').toString('base64')}`;
    try {
      const tokenRes = await this.request(`${base.origin}/info/settings/token/`, {
        method: 'GET',
        headers: {Authorization: basicAuth},
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      });
      if (!tokenRes.ok) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
      const tokenBody: unknown = await tokenRes.json();
      const token = isRow(tokenBody) ? cleanText(tokenBody['token']) : '';
      if (!token) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};

      const form = new URLSearchParams({
        pay_amount: prepared.debtText,
        clientid: prepared.clientName,
        client_email: prepared.clientEmail,
        client_phone: prepared.clientPhone,
        orderid: prepared.orderId,
        expiry: prepared.expiryDay,
        lang: 'ru',
        service_name: prepared.serviceName,
        token,
      });
      const invoiceRes = await this.request(`${base.origin}/change/invoice/preview/`, {
        method: 'POST',
        headers: {
          Authorization: basicAuth,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      });
      if (!invoiceRes.ok) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
      const invoiceBody: unknown = await invoiceRes.json();
      const invoiceUrl = isRow(invoiceBody) ? cleanText(invoiceBody['invoice_url']) : '';
      if (!invoiceUrl || !isAllowedPaymentRedirectUrl(invoiceUrl, this.config.allowedRedirectHosts)) {
        return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
      }
      const parsedInvoice = new URL(invoiceUrl);
      parsedInvoice.searchParams.set('pstype', isQr ? 'sbp_default' : 'psb');
      const finalUrl = parsedInvoice.toString();
      const gatewayOrderId = parsedInvoice.pathname.split('/').filter(Boolean).pop() ?? '';
      return {
        ok: true,
        url: finalUrl,
        baseUrl: invoiceUrl,
        gatewayOrderId,
        gatewayQrId: '',
        kind,
      };
    } catch {
      return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
    }
  }

  private buildAlfaRequest(path: string, params: Record<string, string>): {url: string; body: string} | null {
    const base = validateExternalHttpsUrl(this.config.alfabank.baseUrl);
    if (!base) return null;
    const url = new URL(path, base.origin);
    const form = new URLSearchParams(params);
    if (this.config.alfabank.token) {
      form.set('token', this.config.alfabank.token);
    } else if (this.config.alfabank.username && this.config.alfabank.password) {
      url.searchParams.set('userName', this.config.alfabank.username);
      url.searchParams.set('password', this.config.alfabank.password);
    } else {
      return null;
    }
    return {url: url.toString(), body: form.toString()};
  }

  private async createViaAlfaBankCard(prepared: PreparedPaymentPayload): Promise<GatewayCallResult> {
    const kind = 'Альфа-Банк с холдированием';
    const req = this.buildAlfaRequest('/payment/rest/registerPreAuth.do', {
      orderNumber: prepared.orderNumber,
      description: prepared.description,
      amount: String(prepared.amountKopecks),
      returnUrl: prepared.returnUrl,
      email: prepared.clientEmail,
      phone: prepared.clientPhone,
      taxSystem: '2',
      expirationDate: prepared.expiryDate,
      orderBundle: prepared.orderBundle,
    });
    if (!req) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};

    try {
      const response = await this.request(req.url, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: req.body,
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      });
      if (!response.ok) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
      const body: unknown = await response.json();
      const formUrl = isRow(body) ? cleanText(body['formUrl']) : '';
      const orderId = isRow(body) ? cleanText(body['orderId']) : '';
      if (!formUrl || !isAllowedPaymentRedirectUrl(formUrl, this.config.allowedRedirectHosts)) {
        return {ok: false, url: '', baseUrl: '', gatewayOrderId: orderId, gatewayQrId: '', kind};
      }
      return {ok: true, url: formUrl, baseUrl: formUrl, gatewayOrderId: orderId, gatewayQrId: '', kind};
    } catch {
      return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
    }
  }

  private async createViaAlfaBankSbp(prepared: PreparedPaymentPayload): Promise<GatewayCallResult> {
    const kind = 'СБП Альфа-Банк';
    const registerReq = this.buildAlfaRequest('/payment/rest/register.do', {
      orderNumber: prepared.orderNumber,
      description: prepared.description,
      amount: String(prepared.amountKopecks),
      returnUrl: prepared.returnUrl,
      email: prepared.clientEmail,
      phone: prepared.clientPhone,
      taxSystem: '2',
      expirationDate: prepared.expiryDate,
      orderBundle: prepared.orderBundle,
    });
    if (!registerReq) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};

    try {
      const regRes = await this.request(registerReq.url, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: registerReq.body,
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      });
      if (!regRes.ok) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
      const regBody: unknown = await regRes.json();
      const orderId = isRow(regBody) ? cleanText(regBody['orderId']) : '';
      if (!orderId) return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};

      const qrReq = this.buildAlfaRequest('/payment/rest/sbp/c2b/qr/dynamic/get.do', {
        mdOrder: orderId,
      });
      if (!qrReq) return {ok: false, url: '', baseUrl: '', gatewayOrderId: orderId, gatewayQrId: '', kind};

      const qrRes = await this.request(qrReq.url, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: qrReq.body,
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      });
      if (!qrRes.ok) return {ok: false, url: '', baseUrl: '', gatewayOrderId: orderId, gatewayQrId: '', kind};
      const qrBody: unknown = await qrRes.json();
      const payloadUrl = isRow(qrBody) ? cleanText(qrBody['payload']) : '';
      const qrId = isRow(qrBody) ? cleanText(qrBody['qrId']) : '';
      if (!payloadUrl || !isAllowedPaymentRedirectUrl(payloadUrl, this.config.allowedRedirectHosts)) {
        return {ok: false, url: '', baseUrl: '', gatewayOrderId: orderId, gatewayQrId: qrId, kind};
      }
      return {ok: true, url: payloadUrl, baseUrl: payloadUrl, gatewayOrderId: orderId, gatewayQrId: qrId, kind};
    } catch {
      return {ok: false, url: '', baseUrl: '', gatewayOrderId: '', gatewayQrId: '', kind};
    }
  }

  private bitrixWebhookEndpoint(method: string): string | null {
    const raw = this.config.bitrixWebhookUrl;
    if (!raw) return null;
    const parsed = validateExternalHttpsUrl(raw);
    if (!parsed || parsed.hostname !== 'megapolus.bitrix24.ru' || !parsed.pathname.startsWith('/rest/')) {
      return null;
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/?$/, '/')}${method}`;
  }

  private async postBitrixWebhook(method: string, params: Record<string, string>): Promise<void> {
    const endpoint = this.bitrixWebhookEndpoint(method);
    if (!endpoint) return;
    try {
      await this.request(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
    } catch { /* CRM logging must never block or fail the client payment link. */ }
  }

  private async recordBitrixConsent(
    prepared: PreparedPaymentPayload,
    refererUrl: string,
    clientIp: string,
  ): Promise<void> {
    await this.postBitrixWebhook('userconsent.consent.add', {
      agreement_id: this.config.bitrixAgreementId,
      url: refererUrl,
      origin_id: prepared.tildaOrderId,
      originator_id: prepared.clientEmail,
      ip: clientIp,
    });
  }

  private async logBitrixOutcome(
    prepared: PreparedPaymentPayload,
    result: GatewayCallResult,
  ): Promise<void> {
    const comment = result.ok
      ? `Клиент выбрал способ оплаты ${result.kind}. Адрес ссылки на форму оплаты: ${result.baseUrl || result.url}`
      : 'В процессе формирования ссылки на форму оплаты произошла ошибка. Клиент не смог оплатить путевку.';

    await this.postBitrixWebhook('crm.timeline.comment.add', {
      'fields[ENTITY_ID]': prepared.bitrixDealId,
      'fields[ENTITY_TYPE]': 'deal',
      'fields[COMMENT]': comment,
    });

    if (!result.ok) return;

    if (prepared.gatewayMethod === 'registerpreauth.do') {
      await this.postBitrixWebhook('crm.item.add', {
        entityTypeId: this.config.bitrixCrmEntityTypeId,
        'fields[ufCrm51_1664551459571]': this.config.bitrixPaymentSourceAlfa,
        'fields[ufCrm51_1664552552396]': prepared.debtText,
        'fields[parentId2]': prepared.bitrixDealId,
        'fields[title]': result.gatewayOrderId,
      });
    } else if (prepared.gatewayMethod === 'register.do') {
      await this.postBitrixWebhook('crm.item.add', {
        entityTypeId: this.config.bitrixCrmEntityTypeId,
        'fields[ufCrm51_1664551459571]': this.config.bitrixPaymentSourceSbp,
        'fields[ufCrm51_1664552552396]': prepared.debtText,
        'fields[parentId2]': prepared.bitrixDealId,
        'fields[title]': result.gatewayOrderId,
        'fields[ufCrm51_1667341876]': result.gatewayQrId,
        'fields[ufCrm51_1667489483999]': result.gatewayOrderId,
        'fields[ufCrm51_1667522402103]': '1',
      });
    }
  }
}

interface GatewayCallResult {
  ok: boolean;
  url: string;
  baseUrl: string;
  gatewayOrderId: string;
  gatewayQrId: string;
  kind: string;
}
