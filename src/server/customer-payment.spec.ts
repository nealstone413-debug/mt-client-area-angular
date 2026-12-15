import {createHash, createHmac} from 'node:crypto';
import {afterEach, describe, expect, it} from 'vitest';
import {
  CustomerPaymentService,
  buildPayKeeperCallbackReply,
  buildPreparedPaymentPayload,
  detectPaymentSystemFromCrmValue,
  isAllowedPaymentRedirectUrl,
  readCustomerPaymentConfig,
  resolvePaymentGatewayMethod,
  verifyAlfaBankChecksum,
  verifyPayKeeperCallbackKey,
  type CustomerPaymentConfig,
  type CustomerPaymentContext,
} from './customer-payment';
import {PaymentLinkStore} from './payment-link-store';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
}

function makeConfig(overrides: Partial<CustomerPaymentConfig> = {}): CustomerPaymentConfig {
  return {
    vibeApiKey: 'test-vibe-key',
    appUrl: 'https://portal.megapolus-tours.ru',
    defaultSystem: 'alpha',
    returnUrl: '',
    allowedRedirectHosts: ['megapolus-tours4.server.paykeeper.ru', 'pay.alfabank.ru'],
    paykeeper: {
      baseUrl: 'https://megapolus-tours4.server.paykeeper.ru',
      username: 'pk-user',
      password: 'pk-password',
      secretSeed: 'pk-secret-seed',
    },
    alfabank: {
      baseUrl: 'https://pay.alfabank.ru',
      token: 'alfa-secret-token',
      username: '',
      password: '',
      callbackSecret: 'alfa-callback-secret',
    },
    bitrixWebhookUrl: 'https://megapolus.bitrix24.ru/rest/1/test-hook/',
    bitrixAgreementId: '17',
    bitrixCrmEntityTypeId: '146',
    bitrixPaymentSourceAlfa: '7947',
    bitrixPaymentSourceSbp: '8013',
    ...overrides,
  };
}

function createCrmMockFetch(
  gatewayHandler: (url: URL, init?: RequestInit) => Promise<Response> | Response,
  bitrixCalls: {method: string; params: Record<string, string>}[] = [],
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);

    // VibeCode CRM mocks
    if (url.hostname === 'vibecode.bitrix24.tech') {
      if (url.pathname === '/v1/items/1048') {
        return jsonResponse({
          success: true,
          meta: {hasMore: false},
          data: [
            {
              id: '101',
              contactId: '55',
              contactIds: ['55'],
              ufCrm71Email: 'client@example.ru',
              ufCrm71Name: 'Андрей',
              ufCrm71LastName: 'Колдаев',
              ufCrm71Phone: '+79055447232',
            },
          ],
        });
      }
      if (url.pathname === '/v1/contacts/55') {
        return jsonResponse({
          success: true,
          data: {
            id: '55',
            name: 'Андрей',
            secondName: 'Владимирович',
            lastName: 'Колдаев',
            phone: [{value: '+79055447232'}],
            email: [{value: 'client@example.ru'}],
          },
        });
      }
      if (url.pathname === '/v1/deals') {
        const filterId = url.searchParams.get('filter[id]');
        if (filterId && filterId !== '4512') {
          return jsonResponse({success: true, meta: {hasMore: false}, data: []});
        }
        return jsonResponse({
          success: true,
          meta: {hasMore: false},
          data: [
            {
              id: '4512',
              title: 'AE10821002',
              contactId: '55',
              categoryId: '11',
              stageId: 'C11:PREPAYMENT_INVOICE',
              amount: 144357,
              currency: 'RUB',
              ufCrm_1625825804: '88',
              ufCrm_1657035345335: '100000|RUB',
              ufCrm_1657035369942: '44357|RUB',
            },
          ],
        });
      }
      if (url.pathname === '/v1/companies/88') {
        return jsonResponse({
          success: true,
          data: {
            id: '88',
            title: 'ООО Э-Холидейз',
            ufCrm_1656340698097: 'Общество с ограниченной ответственностью "Э-Холидейз"',
            phone: [{value: '+74950096699'}],
          },
        });
      }
      if (url.pathname === '/v1/requisites') {
        return jsonResponse({
          success: true,
          meta: {hasMore: false},
          data: [{entityId: '88', rqInn: '7709123456'}],
        });
      }
      return jsonResponse({success: true, meta: {hasMore: false}, data: []});
    }

    // Bitrix24 webhook side-effect collector
    if (url.hostname === 'megapolus.bitrix24.ru' && url.pathname.startsWith('/rest/')) {
      const method = url.pathname.split('/').filter(Boolean).pop() ?? '';
      const params = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
      bitrixCalls.push({method, params});
      return jsonResponse({result: true});
    }

    return gatewayHandler(url, init);
  }) as typeof fetch;
}

function signAlfaCallback(params: Record<string, string>, secret: string): Record<string, string> {
  const payload = Object.keys(params)
    .filter((k) => k !== 'checksum')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((k) => `${k};${params[k]};`)
    .join('');
  const checksum = createHmac('sha256', secret).update(payload, 'utf8').digest('hex').toUpperCase();
  return {...params, checksum};
}

describe('customer-payment helpers', () => {
  it('maps client method and acquiring system to exact gateway methods', () => {
    expect(resolvePaymentGatewayMethod('card', 'psb')).toBe('paykeeper');
    expect(resolvePaymentGatewayMethod('sbp', 'psb')).toBe('paykeeperqr');
    expect(resolvePaymentGatewayMethod('card', 'alpha')).toBe('registerpreauth.do');
    expect(resolvePaymentGatewayMethod('sbp', 'alpha')).toBe('register.do');
  });

  it('detects acquiring system from explicit values and legacy auth length convention', () => {
    expect(detectPaymentSystemFromCrmValue('psb', 'alpha')).toBe('psb');
    expect(detectPaymentSystemFromCrmValue('PayKeeper ПСБ', 'alpha')).toBe('psb');
    expect(detectPaymentSystemFromCrmValue('Альфа-Банк', 'psb')).toBe('alpha');
    expect(detectPaymentSystemFromCrmValue('https://site.ru/?auth=123456789012345678901', 'alpha')).toBe('psb');
    expect(detectPaymentSystemFromCrmValue('https://site.ru/?auth=123456789012345678901234567', 'psb')).toBe('alpha');
    expect(detectPaymentSystemFromCrmValue('', 'alpha')).toBe('alpha');
  });

  it('validates redirect URLs against HTTPS payment host allowlist', () => {
    expect(isAllowedPaymentRedirectUrl('https://megapolus-tours4.server.paykeeper.ru/bill/12345/?pstype=psb')).toBe(true);
    expect(isAllowedPaymentRedirectUrl('https://pay.alfabank.ru/payment/merchants/sbersafe_sberid/payment_ru.html?mdOrder=abc')).toBe(true);
    expect(isAllowedPaymentRedirectUrl('https://paysecurepayment.com/payment/merchants/test/payment_ru.html')).toBe(true);
    expect(isAllowedPaymentRedirectUrl('https://paysecurepayment.com.evil.example/phish')).toBe(false);
    expect(isAllowedPaymentRedirectUrl('https://qr.nspk.ru/AD100000000000000000000000000000')).toBe(true);
    expect(isAllowedPaymentRedirectUrl('http://pay.alfabank.ru/insecure')).toBe(false);
    expect(isAllowedPaymentRedirectUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedPaymentRedirectUrl('https://127.0.0.1/steal')).toBe(false);
    expect(isAllowedPaymentRedirectUrl('https://evil.example.com/phish')).toBe(false);
  });

  it('verifies Alfa-Bank HMAC-SHA256 checksums and PayKeeper MD5 callback signatures', () => {
    const signedAlfa = signAlfaCallback(
      {mdOrder: 'alfa-order-123', operation: 'approved', status: '1', amount: '2500000'},
      'alfa-callback-secret',
    );
    expect(verifyAlfaBankChecksum(signedAlfa, 'alfa-callback-secret')).toBe(true);
    expect(verifyAlfaBankChecksum({...signedAlfa, amount: '100'}, 'alfa-callback-secret')).toBe(false);
    expect(verifyAlfaBankChecksum(signedAlfa, '')).toBe(false);

    const pkKey = createHash('md5')
      .update('inv-110000.00Иван ИвановAE10821002|4512pk-secret-seed', 'utf8')
      .digest('hex');
    expect(
      verifyPayKeeperCallbackKey(
        {id: 'inv-1', sum: '10000.00', clientid: 'Иван Иванов', orderid: 'AE10821002|4512', key: pkKey},
        'pk-secret-seed',
      ),
    ).toBe(true);
    expect(
      verifyPayKeeperCallbackKey(
        {id: 'inv-1', sum: '10000.00', clientid: 'Иван Иванов', orderid: 'AE10821002|4512', key: 'bad'},
        'pk-secret-seed',
      ),
    ).toBe(false);
    expect(buildPayKeeperCallbackReply('inv-1', 'pk-secret-seed')).toBe(
      `OK ${createHash('md5').update('inv-1pk-secret-seed', 'utf8').digest('hex')}`,
    );
  });

  it('builds 54-ФЗ PayKeeper service_name and Alfa-Bank orderBundle payloads', () => {
    const ctx: CustomerPaymentContext = {
      bookingId: '4512',
      voucherNumber: 'AE10821002',
      orderId: 'AE10821002|4512',
      itemName: 'Оплата туристского продукта по заявке № AE10821002',
      itemCode: 'AE10821002',
      clientDebt: 44357,
      currency: 'RUB',
      clientName: 'Колдаев Андрей Владимирович',
      clientPhone: '+79055447232',
      clientEmail: 'client@example.ru',
      supplierName: 'Общество с ограниченной ответственностью "Э-Холидейз"',
      supplierPhone: '+74950096699',
      supplierInn: '7709123456',
      paymentSystem: 'alpha',
    };

    const prepared = buildPreparedPaymentPayload(
      ctx,
      15000.5,
      'receipt@example.ru',
      'registerpreauth.do',
      'https://portal.megapolus-tours.ru/payment/return?bookingId=4512',
      new Date('2026-08-01T10:15:20Z'),
    );

    expect(prepared.amount).toBe(15000.5);
    expect(prepared.amountKopecks).toBe(1500050);
    expect(prepared.tildaOrderId).toBe('AE10821002');
    expect(prepared.bitrixDealId).toBe('4512');
    expect(prepared.expiryDay).toBe('2026-08-02');
    expect(prepared.expiryDate).toBe('2026-08-02T13:15:20');

    expect(prepared.serviceName.startsWith(';PKC|[')).toBe(true);
    expect(prepared.serviceName.endsWith('|;PKRP|{"agent":{"type":"other"}}|;')).toBe(true);
    const pkcSlice = prepared.serviceName.slice(5, prepared.serviceName.indexOf('|;PKRP|'));
    const pkcItems = JSON.parse(pkcSlice) as [{price: string; sum: string; supplier: {inn: string}}];
    expect(pkcItems[0].price).toBe('15000.5');
    expect(pkcItems[0].supplier.inn).toBe('7709123456');

    const bundle = JSON.parse(prepared.orderBundle) as {
      customerDetails: {email: string};
      agent: {agentType: string};
      cartItems: {items: [{itemAmount: string; itemAttributes: {attributes: {name: string; value: string}[]}}]};
    };
    expect(bundle.customerDetails.email).toBe('receipt@example.ru');
    expect(bundle.agent.agentType).toBe('7');
    expect(bundle.cartItems.items[0].itemAmount).toBe('1500050');
    expect(bundle.cartItems.items[0].itemAttributes.attributes).toContainEqual({
      name: 'supplier_info.inn',
      value: '7709123456',
    });
  });
});

describe('CustomerPaymentService', () => {
  const stores: PaymentLinkStore[] = [];
  const createStore = () => {
    const store = new PaymentLinkStore(':memory:');
    stores.push(store);
    return store;
  };

  afterEach(() => {
    while (stores.length) stores.pop()?.close();
  });

  it('creates PayKeeper card & SBP links, appends pstype, and reuses active 24h links', async () => {
    const bitrixCalls: {method: string; params: Record<string, string>}[] = [];
    let tokenCalls = 0;
    let invoiceCalls = 0;
    const mockFetch = createCrmMockFetch((url, init) => {
      if (url.pathname === '/info/settings/token/') {
        tokenCalls++;
        expect((init?.headers as Record<string, string>)['Authorization']).toMatch(/^Basic /);
        return jsonResponse({token: 'pk-csrf-token'});
      }
      if (url.pathname === '/change/invoice/preview/') {
        invoiceCalls++;
        const form = new URLSearchParams(String(init?.body ?? ''));
        expect(form.get('token')).toBe('pk-csrf-token');
        expect(form.get('orderid')).toBe('AE10821002|4512');
        expect(form.get('service_name')).toContain('7709123456');
        return jsonResponse({invoice_url: `https://megapolus-tours4.server.paykeeper.ru/bill/inv-${invoiceCalls}/`});
      }
      return jsonResponse({error: 'unexpected'}, 404);
    }, bitrixCalls);

    const service = new CustomerPaymentService(makeConfig({defaultSystem: 'psb'}), createStore(), mockFetch);
    const identity = {accountId: '101', contactId: '55'};

    const first = await service.createPaymentLink(identity, '4512', {
      amount: 10000,
      method: 'card',
      payerEmail: 'buyer@example.ru',
    });
    expect(first.reused).toBe(false);
    expect(first.gatewayMethod).toBe('paykeeper');
    expect(first.redirectUrl).toBe('https://megapolus-tours4.server.paykeeper.ru/bill/inv-1/?pstype=psb');
    expect(tokenCalls).toBe(1);
    expect(invoiceCalls).toBe(1);

    const second = await service.createPaymentLink(identity, '4512', {
      amount: 10000,
      method: 'card',
      payerEmail: 'buyer@example.ru',
    });
    expect(second.reused).toBe(true);
    expect(second.redirectUrl).toBe(first.redirectUrl);
    expect(tokenCalls).toBe(1);
    expect(invoiceCalls).toBe(1);

    const sbp = await service.createPaymentLink(identity, '4512', {
      amount: 10000,
      method: 'sbp',
      payerEmail: 'buyer@example.ru',
    });
    expect(sbp.reused).toBe(false);
    expect(sbp.gatewayMethod).toBe('paykeeperqr');
    expect(sbp.redirectUrl).toBe('https://megapolus-tours4.server.paykeeper.ru/bill/inv-2/?pstype=sbp_default');

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(bitrixCalls.some((c) => c.method === 'userconsent.consent.add')).toBe(true);
    expect(bitrixCalls.some((c) => c.method === 'crm.timeline.comment.add')).toBe(true);
  });

  it('keeps gateways disabled for an unsupported legacy mode even with credentials', () => {
    const config = readCustomerPaymentConfig({PAYMENT_MODE: 'unsupported', ALFABANK_TOKEN: 'test-token', PAYKEEPER_USER: 'user', PAYKEEPER_PASSWORD: 'password'});
    const service = new CustomerPaymentService(config, createStore());
    expect(service.isConfiguredFor('alpha')).toBe(false);
    expect(service.isConfiguredFor('psb')).toBe(false);
  });

  it('uses the current CRM list selection and rejects unrecognized values', async () => {
    let selected: number | null = 9391;
    const fallback = createCrmMockFetch(() => jsonResponse({error: 'unexpected'}, 404));
    const request: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      if (url.pathname === '/v1/deals/fields') return jsonResponse({success: true, data: {fields: {ufCrm_1797277310: {type: 'enumeration', items: [{ID: '9391', VALUE: 'ПСБ / PayKeeper'}, {ID: '9393', VALUE: 'Альфа-Банк'}]}}}});
      const response = await fallback(input, init);
      if (url.hostname === 'vibecode.bitrix24.tech' && url.pathname === '/v1/deals' && url.searchParams.get('filter[id]')) {
        const payload = await response.json() as {data: Record<string, unknown>[]};
        payload.data[0]['ufCrm_1797277310'] = selected;
        return jsonResponse(payload);
      }
      return response;
    };
    const service = new CustomerPaymentService(makeConfig({systemCrmField: 'ufCrm_1797277310', defaultSystem: 'alpha'}), createStore(), request);
    const identity = {accountId: '101', contactId: '55'};
    expect((await service.getPaymentData(identity, '4512')).paymentSystem).toBe('psb');
    selected = 9393;
    expect((await service.getPaymentData(identity, '4512')).paymentSystem).toBe('alpha');
    selected = null;
    expect((await service.getPaymentData(identity, '4512')).paymentSystem).toBe('psb');
    selected = 9999;
    await expect(service.getPaymentData(identity, '4512')).rejects.toThrow('PAYMENT_SYSTEM_UNAVAILABLE');
  });

  it('sends Alfa-Bank login and password in query parameters for card and SBP requests', async () => {
    const paths: string[] = [];
    const mockFetch = createCrmMockFetch((url, init) => {
      paths.push(url.pathname);
      expect(url.searchParams.get('userName')).toBe('login+test');
      expect(url.searchParams.get('password')).toBe('password&test');
      const form = new URLSearchParams(String(init?.body ?? ''));
      expect(form.has('userName')).toBe(false);
      expect(form.has('password')).toBe(false);
      if (url.pathname.endsWith('get.do')) return jsonResponse({qrId: 'qr', payload: 'https://qr.nspk.ru/test'});
      return jsonResponse({orderId: 'order', formUrl: 'https://pay.alfabank.ru/payment/test'});
    });
    const config = makeConfig({alfabank: {baseUrl: 'https://pay.alfabank.ru', token: '', username: 'login+test', password: 'password&test', callbackSecret: ''}});
    const service = new CustomerPaymentService(config, createStore(), mockFetch);
    const identity = {accountId: '101', contactId: '55'};
    await service.createPaymentLink(identity, '4512', {amount: 1000, method: 'card', payerEmail: 'buyer@example.ru'});
    await service.createPaymentLink(identity, '4512', {amount: 1000, method: 'sbp', payerEmail: 'buyer@example.ru'});
    expect(paths).toEqual(['/payment/rest/registerPreAuth.do', '/payment/rest/register.do', '/payment/rest/sbp/c2b/qr/dynamic/get.do']);
  });

  it('creates Alfa-Bank card pre-auth link with default /payment/return returnUrl and logs CRM item 7947', async () => {
    const bitrixCalls: {method: string; params: Record<string, string>}[] = [];
    const mockFetch = createCrmMockFetch((url, init) => {
      expect(url.pathname).toBe('/payment/rest/registerPreAuth.do');
      const form = new URLSearchParams(String(init?.body ?? ''));
      expect(form.get('token')).toBe('alfa-secret-token');
      expect(form.get('amount')).toBe('2500000');
      expect(form.get('taxSystem')).toBe('2');
      expect(form.get('returnUrl')).toBe('https://portal.megapolus-tours.ru/payment/return?bookingId=4512');
      return jsonResponse({
        orderId: 'alfa-order-123',
        formUrl: 'https://paysecurepayment.com/payment/merchants/test/payment_ru.html?mdOrder=alfa-order-123',
      });
    }, bitrixCalls);

    const service = new CustomerPaymentService(makeConfig({defaultSystem: 'alpha'}), createStore(), mockFetch);
    const result = await service.createPaymentLink(
      {accountId: '101', contactId: '55'},
      '4512',
      {amount: 25000, method: 'card', payerEmail: 'buyer@example.ru'},
    );

    expect(result.gatewayMethod).toBe('registerpreauth.do');
    expect(result.redirectUrl).toContain('paysecurepayment.com');

    await new Promise((resolve) => setTimeout(resolve, 10));
    const itemCall = bitrixCalls.find((c) => c.method === 'crm.item.add');
    expect(itemCall?.params['entityTypeId']).toBe('146');
    expect(itemCall?.params['fields[ufCrm51_1664551459571]']).toBe('7947');
    expect(itemCall?.params['fields[title]']).toBe('alfa-order-123');
  });

  it('creates Alfa-Bank SBP QR link via register.do + dynamic QR and logs CRM item 8013', async () => {
    const bitrixCalls: {method: string; params: Record<string, string>}[] = [];
    const mockFetch = createCrmMockFetch((url, init) => {
      if (url.pathname === '/payment/rest/register.do') {
        return jsonResponse({orderId: 'sbp-order-777'});
      }
      if (url.pathname === '/payment/rest/sbp/c2b/qr/dynamic/get.do') {
        const form = new URLSearchParams(String(init?.body ?? ''));
        expect(form.get('mdOrder')).toBe('sbp-order-777');
        return jsonResponse({
          qrId: 'QR-999',
          payload: 'https://qr.nspk.ru/AD100055555555555555555555555555',
        });
      }
      return jsonResponse({error: 'unexpected'}, 404);
    }, bitrixCalls);

    const service = new CustomerPaymentService(makeConfig({defaultSystem: 'alpha'}), createStore(), mockFetch);
    const result = await service.createPaymentLink(
      {accountId: '101', contactId: '55'},
      '4512',
      {amount: 44357, method: 'sbp', payerEmail: 'buyer@example.ru'},
    );

    expect(result.gatewayMethod).toBe('register.do');
    expect(result.redirectUrl).toBe('https://qr.nspk.ru/AD100055555555555555555555555555');

    await new Promise((resolve) => setTimeout(resolve, 10));
    const itemCall = bitrixCalls.find((c) => c.method === 'crm.item.add');
    expect(itemCall?.params['fields[ufCrm51_1664551459571]']).toBe('8013');
    expect(itemCall?.params['fields[ufCrm51_1667341876]']).toBe('QR-999');
    expect(itemCall?.params['fields[ufCrm51_1667489483999]']).toBe('sbp-order-777');
    expect(itemCall?.params['fields[ufCrm51_1667522402103]']).toBe('1');
  });

  it('checks read-only Alfa-Bank status via getOrderStatusExtended.do and handles signed callbacks with deduplication', async () => {
    const store = createStore();
    const calledPaths: string[] = [];
    const mockFetch = createCrmMockFetch((url) => {
      calledPaths.push(url.pathname);
      if (url.pathname === '/payment/rest/registerPreAuth.do') {
        return jsonResponse({
          orderId: 'alfa-order-555',
          formUrl: 'https://pay.alfabank.ru/payment/merchants/test/payment_ru.html?mdOrder=alfa-order-555',
        });
      }
      if (url.pathname === '/payment/rest/getOrderStatusExtended.do') {
        return jsonResponse({orderStatus: 1, errorCode: '0'});
      }
      return jsonResponse({error: 'unexpected'}, 404);
    });

    const service = new CustomerPaymentService(makeConfig({defaultSystem: 'alpha'}), store, mockFetch);
    const identity = {accountId: '101', contactId: '55'};

    await service.createPaymentLink(identity, '4512', {
      amount: 12000,
      method: 'card',
      payerEmail: 'buyer@example.ru',
    });

    // Read-only gateway check returns 'held' for orderStatus=1
    const status = await service.getPaymentStatus(identity, {orderId: 'alfa-order-555'});
    expect(status.status).toBe('held');
    expect(status.amount).toBe(12000);
    expect(status.payerEmail).toBe('buyer@example.ru');
    expect(calledPaths).toContain('/payment/rest/getOrderStatusExtended.do');
    expect(calledPaths.some((p) => p.includes('deposit') || p.includes('reverse'))).toBe(false);

    // Other customer cannot inspect this payment
    await expect(
      service.getPaymentStatus({accountId: '999', contactId: '99'}, {orderId: 'alfa-order-555'}),
    ).rejects.toThrow('PAYMENT_NOT_FOUND');

    // Signed Alfa-Bank callback updates recorded state to 'paid' and deduplicates repeats
    const signedDeposited = signAlfaCallback(
      {mdOrder: 'alfa-order-555', operation: 'deposited', status: '1', amount: '1200000'},
      'alfa-callback-secret',
    );
    expect(service.handleAlfaBankCallback(signedDeposited)).toEqual({accepted: true, duplicate: false});
    expect(service.handleAlfaBankCallback(signedDeposited)).toEqual({accepted: true, duplicate: true});

    const afterCallback = await service.getPaymentStatus(identity, {orderId: 'alfa-order-555'});
    expect(afterCallback.status).toBe('paid');

    // Forged callback is rejected
    expect(() =>
      service.handleAlfaBankCallback({...signedDeposited, checksum: 'DEADBEEF'}),
    ).toThrow('INVALID_CALLBACK_SIGNATURE');
  });

  it('checks read-only PayKeeper status + receipt metadata and handles signed POST callbacks', async () => {
    const store = createStore();
    const mockFetch = createCrmMockFetch((url) => {
      if (url.pathname === '/info/settings/token/') {
        return jsonResponse({token: 'pk-token'});
      }
      if (url.pathname === '/change/invoice/preview/') {
        return jsonResponse({invoice_url: 'https://megapolus-tours4.server.paykeeper.ru/bill/inv-88/'});
      }
      if (url.pathname === '/info/invoice/byid/') {
        return jsonResponse({status: 'paid', paymentid: 'pay-88'});
      }
      if (url.pathname === '/info/options/byid/') {
        return jsonResponse({fop_receipt_key: 'RCPT-2026-88'});
      }
      return jsonResponse({error: 'unexpected'}, 404);
    });

    const service = new CustomerPaymentService(makeConfig({defaultSystem: 'psb'}), store, mockFetch);
    const identity = {accountId: '101', contactId: '55'};

    await service.createPaymentLink(identity, '4512', {
      amount: 15000,
      method: 'sbp',
      payerEmail: 'buyer@example.ru',
    });

    const status = await service.getPaymentStatus(identity, {bookingId: '4512'});
    expect(status.status).toBe('paid');
    expect(status.paymentSystem).toBe('psb');
    expect(status.method).toBe('sbp');
    expect(status.receiptIssued).toBe(true);

    const key = createHash('md5')
      .update('inv-8815000.00Колдаев АндрейAE10821002|4512pk-secret-seed', 'utf8')
      .digest('hex');
    const cb1 = service.handlePayKeeperCallback({
      id: 'inv-88',
      sum: '15000.00',
      clientid: 'Колдаев Андрей',
      orderid: 'AE10821002|4512',
      key,
    });
    expect(cb1.duplicate).toBe(false);
    expect(cb1.reply).toBe(buildPayKeeperCallbackReply('inv-88', 'pk-secret-seed'));

    const cb2 = service.handlePayKeeperCallback({
      id: 'inv-88',
      sum: '15000.00',
      clientid: 'Колдаев Андрей',
      orderid: 'AE10821002|4512',
      key,
    });
    expect(cb2.duplicate).toBe(true);
  });

  it('enforces ownership, balance cap, email validation, and redirect host allowlist', async () => {
    const untrustedGateway = createCrmMockFetch(() =>
      jsonResponse({orderId: 'x', formUrl: 'https://evil.example.com/phish'}),
    );
    const service = new CustomerPaymentService(makeConfig({defaultSystem: 'alpha'}), createStore(), untrustedGateway);
    const identity = {accountId: '101', contactId: '55'};

    await expect(
      service.createPaymentLink(identity, '9999', {amount: 1000, method: 'card', payerEmail: 'a@b.ru'}),
    ).rejects.toThrow('NOT_FOUND');

    await expect(
      service.createPaymentLink(identity, '4512', {amount: 999999, method: 'card', payerEmail: 'a@b.ru'}),
    ).rejects.toThrow('INVALID_PAYMENT_AMOUNT');

    await expect(
      service.createPaymentLink(identity, '4512', {amount: 1000, method: 'card', payerEmail: 'not-an-email'}),
    ).rejects.toThrow('INVALID_PAYMENT_EMAIL');

    await expect(
      service.createPaymentLink(identity, '4512', {amount: 1000, method: 'card', payerEmail: 'a@b.ru'}),
    ).rejects.toThrow('PAYMENT_GATEWAY_ERROR');
  });
});
