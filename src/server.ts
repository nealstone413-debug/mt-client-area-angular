import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import crypto from 'node:crypto';
import express, {NextFunction, Request, Response} from 'express';
import {join} from 'node:path';
import {
  buildDashboardBookingData,
  callBitrixMethod,
  createInitialPortalStore,
  getVibeCodeApiKey,
  probeVibeCodeGateway,
  syncClientBookingsWithBitrix,
} from './server/bitrix-vibecode';
import type {
  AuthSessionResponse,
  ChatMessage,
  CreatePaymentRequest,
  CreatePaymentResponse,
  Payment,
  PaymentMethod,
  PaymentStatus,
  PortalSnapshot,
  SendMessageRequest,
  SendMessageResponse,
  TourStage,
  TravelDocument,
} from './shared/portal.models';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

app.use('/api/portal/profile', express.json({limit: '512kb'}));
app.use(express.json({limit: '64kb'}));

// Derive internal client-session HMAC key automatically (no extra PORTAL_SESSION_SECRET required)
const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

function getSessionSigningKey(): Buffer {
  const vibeCodeKey = getVibeCodeApiKey();
  if (vibeCodeKey) {
    return crypto
      .createHash('sha256')
      .update(`megapolus-portal-session-v1:${vibeCodeKey}`)
      .digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

const store = createInitialPortalStore();
// Sessions are process-local, like the rest of the MVP store.
const activeSessions = new Map<string, number>();

interface VerifiedSession {
  clientId: string;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  portalSession?: VerifiedSession;
}

function signSessionToken(clientId: string): {token: string; expiresAt: string} {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({clientId, exp, nonce: crypto.randomBytes(16).toString('base64url')}), 'utf8').toString(
    'base64url',
  );
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');
  const token = `${payload}.${sig}`;
  for (const [existing, expiry] of activeSessions) {
    if (expiry <= Date.now()) activeSessions.delete(existing);
  }
  activeSessions.set(token, exp);
  return {token, expiresAt: new Date(exp).toISOString()};
}

function verifySessionToken(token: string): VerifiedSession | null {
  const expiry = activeSessions.get(token);
  if (!expiry || expiry <= Date.now()) {
    activeSessions.delete(token);
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (
    sigBuf.length !== expBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as VerifiedSession;
    if (
      typeof parsed.clientId !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function requireClientSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Требуется авторизация в личном кабинете.'});
    return;
  }
  const token = authHeader.slice(7).trim();
  const session = verifySessionToken(token);
  if (!session) {
    res
      .status(401)
      .json({error: 'Сессия недействительна или истекла. Войдите снова.'});
    return;
  }
  req.portalSession = session;
  next();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRub(amount: number): string {
  return `${new Intl.NumberFormat('ru-RU').format(amount)} ₽`;
}

function formatNowShort(): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}

/**
 * POST /api/auth/session
 * Issues a server-signed Bearer token for client access by contract code or default MVP client.
 */
app.post('/api/auth/session', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as {contractCode?: unknown; email?: unknown};
  const requestedCode =
    typeof body.contractCode === 'string'
      ? body.contractCode.trim().toUpperCase()
      : '';
  const requestedEmail =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

  let client = store.clients[0];

  if (requestedCode || requestedEmail) {
    const matched = store.clients.find(
      (c) =>
        (!requestedCode || c.contractCode.toUpperCase() === requestedCode) &&
        (!requestedEmail || c.email.toLowerCase() === requestedEmail),
    );
    if (!matched) {
      res.status(404).json({
        error:
          'Договор с указанными данными не найден. Используйте MPT-2026-4812 для демо-входа.',
      });
      return;
    }
    client = matched;
  }

  const {token, expiresAt} = signSessionToken(client.id);
  const response: AuthSessionResponse = {
    token,
    expiresAt,
    client,
  };
  res.json(response);
});

app.post('/api/auth/logout', requireClientSession, (req: AuthenticatedRequest, res: Response) => {
  const token = req.headers.authorization!.slice(7).trim();
  activeSessions.delete(token);
  res.json({ok: true});
});

const VALID_TOUR_STAGES = new Set<TourStage>([
  'booked',
  'confirmed',
  'awaiting_payment',
  'documents_ready',
  'completed',
]);

const VALID_PAYMENT_STATUSES = new Set<PaymentStatus>(['succeeded', 'pending']);

/**
 * GET /api/bitrix/status
 * Checks Bitrix24 VibeCode gateway status using server-side VIBECODE_API_KEY.
 */
app.get(
  '/api/bitrix/status',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const probe = await probeVibeCodeGateway();
    const clientTours = store.tours.filter((t) => t.clientId === clientId);

    store.bitrix = {
      connected: probe.connected,
      mode: probe.connected ? 'live' : 'sandbox',
      portalLabel: probe.portalLabel,
      lastSyncedAt: new Date().toISOString(),
      syncedDealsCount: Math.max(store.bitrix.syncedDealsCount, clientTours.length),
    };

    res.json(store.bitrix);
  },
);

/**
 * GET /api/bitrix/dashboard
 * Returns current booking data (User, Tours, Payments, Documents, Summary, Bitrix status) for the client dashboard.
 */
app.get(
  '/api/bitrix/dashboard',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    await syncClientBookingsWithBitrix(store, clientId);
    const dashboard = buildDashboardBookingData(store, clientId);
    if (!dashboard) {
      res.status(404).json({error: 'Профиль клиента не найден.'});
      return;
    }
    res.json(dashboard);
  },
);

/**
 * GET /api/bitrix/user
 * Returns the authenticated client User profile synchronized with Bitrix24 CRM Contact.
 */
app.get(
  '/api/bitrix/user',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const user = store.clients.find((c) => c.id === clientId);
    if (!user) {
      res.status(404).json({error: 'Профиль клиента не найден.'});
      return;
    }
    res.json(user);
  },
);

// MVP profile changes are retained in the in-memory store for this server session.
app.put('/api/portal/profile', requireClientSession, (req: AuthenticatedRequest, res: Response) => {
  const client = store.clients.find((item) => item.id === req.portalSession!.clientId);
  if (!client) { res.status(404).json({error: 'Профиль клиента не найден.'}); return; }
  const {fullName, phone, email, avatarUrl} = req.body ?? {};
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 120 ||
      typeof phone !== 'string' || !phone.trim() || phone.trim().length > 32 ||
      typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      (avatarUrl !== null && (typeof avatarUrl !== 'string' || avatarUrl.length > 400030 || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatarUrl)))) {
    res.status(400).json({error: 'Проверьте данные профиля и формат фотографии.'}); return;
  }
  client.fullName = fullName.trim();
  const names = client.fullName.split(/\s+/);
  client.shortName = names.length > 1 ? `${names[0]} ${names[names.length - 1]}` : names[0];
  client.phone = phone.trim();
  client.email = email.trim();
  client.avatarUrl = avatarUrl ?? undefined;
  client.profileEdited = true;
  res.json(client);
});

/**
 * GET /api/bitrix/tours
 * Returns owned Tour bookings for the authenticated client with optional stage/active filters.
 */
app.get(
  '/api/bitrix/tours',
  requireClientSession,
  (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const rawStage =
      typeof req.query['stage'] === 'string' ? req.query['stage'].trim() : '';
    const activeOnly = req.query['activeOnly'] === 'true';

    if (rawStage && !VALID_TOUR_STAGES.has(rawStage as TourStage)) {
      res.status(400).json({error: 'Некорректный фильтр этапа бронирования.'});
      return;
    }

    let tours = store.tours.filter((t) => t.clientId === clientId);
    if (rawStage) {
      tours = tours.filter((t) => t.stage === rawStage);
    }
    if (activeOnly) {
      tours = tours.filter((t) => t.stage !== 'completed');
    }

    res.json(tours);
  },
);

/**
 * GET /api/bitrix/tours/:id
 * Returns a single Tour booking owned by the authenticated client.
 */
app.get(
  '/api/bitrix/tours/:id',
  requireClientSession,
  (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const rawId = String(req.params['id'] ?? '');

    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(rawId)) {
      res.status(400).json({error: 'Некорректный идентификатор тура.'});
      return;
    }

    const tour = store.tours.find(
      (t) => t.id === rawId && t.clientId === clientId,
    );
    if (!tour) {
      res.status(404).json({error: 'Бронирование не найдено.'});
      return;
    }

    res.json(tour);
  },
);

/**
 * GET /api/bitrix/payments
 * Returns owned Payment transactions for the authenticated client with optional tourId/status filters.
 */
app.get(
  '/api/bitrix/payments',
  requireClientSession,
  (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const rawTourId =
      typeof req.query['tourId'] === 'string' ? req.query['tourId'].trim() : '';
    const rawStatus =
      typeof req.query['status'] === 'string' ? req.query['status'].trim() : '';

    if (rawTourId && !/^[a-zA-Z0-9_-]{1,64}$/.test(rawTourId)) {
      res.status(400).json({error: 'Некорректный идентификатор тура.'});
      return;
    }
    if (rawStatus && !VALID_PAYMENT_STATUSES.has(rawStatus as PaymentStatus)) {
      res.status(400).json({error: 'Некорректный фильтр статуса оплаты.'});
      return;
    }

    let payments = store.payments.filter((p) => p.clientId === clientId);
    if (rawTourId) {
      payments = payments.filter((p) => p.tourId === rawTourId);
    }
    if (rawStatus) {
      payments = payments.filter((p) => p.status === rawStatus);
    }

    res.json(payments);
  },
);

/**
 * POST /api/bitrix/sync
 * Performs a live sync with Bitrix24 CRM via VibeCode and returns refreshed DashboardBookingData.
 */
app.post(
  '/api/bitrix/sync',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    await syncClientBookingsWithBitrix(store, clientId);
    const dashboard = buildDashboardBookingData(store, clientId);
    if (!dashboard) {
      res.status(404).json({error: 'Профиль клиента не найден.'});
      return;
    }
    res.json(dashboard);
  },
);

/**
 * GET /api/portal/snapshot
 * Returns authenticated client portal data synchronized with Bitrix24 CRM / VibeCode status.
 */
app.get(
  '/api/portal/snapshot',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    await syncClientBookingsWithBitrix(store, clientId);
    const dashboard = buildDashboardBookingData(store, clientId);
    if (!dashboard) {
      res.status(404).json({error: 'Профиль клиента не найден.'});
      return;
    }

    const snapshot: PortalSnapshot = {
      client: dashboard.user,
      manager: dashboard.manager,
      tours: dashboard.tours,
      documents: dashboard.documents,
      payments: dashboard.payments,
      messages: dashboard.messages,
      bitrix: dashboard.bitrix,
    };
    res.json(snapshot);
  },
);

/**
 * POST /api/portal/bitrix/sync
 * Performs an on-demand sync check against VibeCode Bitrix24 gateway (/v1/me & crm.deal.list).
 */
app.post(
  '/api/portal/bitrix/sync',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const status = await syncClientBookingsWithBitrix(store, clientId);
    res.json(status);
  },
);

/**
 * POST /api/portal/payments
 * Processes an online payment for an owned tour, updates balance/stage, generates receipt, and logs to Bitrix24.
 */
app.post(
  '/api/portal/payments',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const body = (req.body ?? {}) as Partial<CreatePaymentRequest>;

    if (
      typeof body.tourId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(body.tourId)
    ) {
      res.status(400).json({error: 'Некорректный идентификатор тура.'});
      return;
    }

    const allowedMethods: PaymentMethod[] = ['card', 'sbp', 'mir_pay'];
    if (!body.method || !allowedMethods.includes(body.method)) {
      res.status(400).json({error: 'Выбран неподдерживаемый способ оплаты.'});
      return;
    }

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 100 || !Number.isInteger(amount)) {
      res
        .status(400)
        .json({error: 'Сумма платежа должна быть целым числом от 100 ₽.'});
      return;
    }

    const tour = store.tours.find(
      (t) => t.id === body.tourId && t.clientId === clientId,
    );
    if (!tour) {
      res.status(404).json({error: 'Бронирование не найдено.'});
      return;
    }

    const remaining = Math.max(0, tour.totalAmount - tour.paidAmount);
    if (remaining <= 0) {
      res.status(400).json({error: 'Этот тур уже полностью оплачен.'});
      return;
    }
    if (amount > remaining) {
      res.status(400).json({
        error: `Сумма превышает остаток к оплате (${formatRub(remaining)}).`,
      });
      return;
    }

    const sanitizedLast4 =
      typeof body.cardLast4 === 'string' && /^\d{4}$/.test(body.cardLast4)
        ? body.cardLast4
        : undefined;

    const methodLabels: Record<PaymentMethod, string> = {
      card: sanitizedLast4
        ? `Банковская карта ···· ${sanitizedLast4}`
        : 'Банковская карта МИР / Visa / MC',
      sbp: 'СБП (Система быстрых платежей)',
      mir_pay: 'Mir Pay (Онлайн)',
    };

    const receiptNumber = `ЧК-2026-${Math.floor(90000 + Math.random() * 9000)}`;
    const nowFormatted = formatNowShort();

    // Attempt Bitrix24 CRM timeline sync via VibeCode gateway
    const bitrixCall = await callBitrixMethod('crm.timeline.comment.add', {
      fields: {
        ENTITY_ID: tour.bitrixDealId.replace(/\D/g, ''),
        ENTITY_TYPE: 'deal',
        COMMENT: `Клиент внёс онлайн-оплату ${formatRub(amount)} (${methodLabels[body.method]}). Квитанция ${receiptNumber}.`,
      },
    });

    tour.paidAmount += amount;
    const fullyPaid = tour.paidAmount >= tour.totalAmount;

    if (fullyPaid && tour.stage === 'awaiting_payment') {
      tour.stage = 'confirmed';
      tour.stageLabel = 'Оплачен 100% · Готовим документы';
      tour.statusSteps = tour.statusSteps.map((step) => {
        if (step.key === 'awaiting_payment') {
          return {
            ...step,
            label: 'Оплачено 100%',
            completed: true,
            current: false,
            dateLabel: 'Сегодня',
          };
        }
        if (step.key === 'documents_ready') {
          return {...step, current: true, dateLabel: 'В выпуске'};
        }
        return step;
      });

      // Mark pending voucher as preparing/ready if desired or update status note
      const pendingVoucher = store.documents.find(
        (d) =>
          d.tourId === tour.id &&
          d.clientId === clientId &&
          d.status === 'pending',
      );
      if (pendingVoucher) {
        pendingVoucher.updatedAt = 'Выпускается менеджером';
        pendingVoucher.summary =
          'Оплата 100% получена. Менеджер оформляет финальный ваучер отеля.';
      }
    }

    const transaction: Payment = {
      id: `pay-${Date.now()}`,
      clientId,
      tourId: tour.id,
      tourTitle: tour.title,
      contractNumber: tour.contractNumber,
      amount,
      currency: 'RUB',
      method: body.method,
      methodLabel: methodLabels[body.method],
      status: 'succeeded',
      createdAt: nowFormatted,
      receiptNumber,
      cardLast4: sanitizedLast4,
      bitrixSynced: bitrixCall.ok || store.bitrix.mode === 'sandbox',
    };

    const receiptDocument: TravelDocument = {
      id: `doc-rcp-${Date.now()}`,
      clientId,
      tourId: tour.id,
      tourTitle: tour.title,
      contractNumber: tour.contractNumber,
      type: 'receipt',
      typeLabel: 'Квитанция об онлайн-оплате',
      title: `Чек ${receiptNumber} · ${formatRub(amount)}`,
      fileFormat: 'HTML',
      fileSize: '48 КБ',
      status: 'ready',
      updatedAt: 'Сегодня',
      summary: `Электронная квитанция об оплате по договору ${tour.contractNumber} (${methodLabels[body.method]}).`,
      details: [
        {label: 'Номер квитанции', value: receiptNumber},
        {label: 'Договор', value: tour.contractNumber},
        {label: 'Сумма платежа', value: formatRub(amount)},
        {label: 'Способ оплаты', value: methodLabels[body.method]},
        {
          label: 'Остаток по договору',
          value: formatRub(Math.max(0, tour.totalAmount - tour.paidAmount)),
        },
      ],
    };

    store.payments.unshift(transaction);
    store.documents.unshift(receiptDocument);

    const response: CreatePaymentResponse = {
      transaction,
      receiptDocument,
      updatedTour: tour,
    };
    res.status(201).json(response);
  },
);

/**
 * GET /api/portal/documents/:id/download
 * Streams a formatted, XSS-escaped printable HTML travel document with strict ownership and ID checks.
 */
app.get(
  '/api/portal/documents/:id/download',
  requireClientSession,
  (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const rawId = String(req.params['id'] ?? '');

    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(rawId)) {
      res.status(400).json({error: 'Некорректный идентификатор документа.'});
      return;
    }

    const doc = store.documents.find(
      (d) => d.id === rawId && d.clientId === clientId,
    );
    if (!doc) {
      res.status(404).json({error: 'Документ не найден.'});
      return;
    }
    if (doc.status !== 'ready') {
      res
        .status(409)
        .json({error: 'Документ ещё формируется и пока недоступен для скачивания.'});
      return;
    }

    const client = store.clients.find((c) => c.id === clientId);
    const detailsRows = doc.details
      .map(
        (row) =>
          `<tr><td style="padding:10px 12px;color:#4a5969;border-bottom:1px solid #e2e8f0;width:40%">${escapeHtml(row.label)}</td><td style="padding:10px 12px;font-weight:600;color:#101923;border-bottom:1px solid #e2e8f0">${escapeHtml(row.value)}</td></tr>`,
      )
      .join('');

    const htmlDocument = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(doc.title)} — Megapolus Tours</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;background:#f4f9f9;margin:0;padding:32px;color:#0f1a1d">
  <div style="max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #cadadd;border-radius:16px;padding:36px">
    <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #33bdb5;padding-bottom:16px;margin-bottom:24px">
      <div>
        <div style="font-size:20px;font-weight:800;color:#164d55">MEGAPOLUS <span style="color:#d49b00">tours</span></div>
        <div style="font-size:12px;color:#3c4c50;margin-top:2px">Туристическое агентство · Личный кабинет клиента</div>
      </div>
      <div style="text-align:right;font-size:12px;color:#3c4c50">
        <div>Договор: <strong>${escapeHtml(doc.contractNumber)}</strong></div>
        <div>Обновлён: ${escapeHtml(doc.updatedAt)}</div>
      </div>
    </div>
    <div style="font-size:12px;color:#8a5e00;font-weight:600;margin-bottom:6px">${escapeHtml(doc.typeLabel)}</div>
    <h1 style="font-size:22px;margin:0 0 12px 0;color:#101923">${escapeHtml(doc.title)}</h1>
    <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 24px 0">${escapeHtml(doc.summary)}</p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:24px">
      <tr>
        <td style="padding:10px 12px;color:#4a5969;border-bottom:1px solid #e2e8f0;width:40%">Клиент</td>
        <td style="padding:10px 12px;font-weight:600;color:#101923;border-bottom:1px solid #e2e8f0">${escapeHtml(client?.fullName ?? '')}</td>
      </tr>
      <tr>
        <td style="padding:10px 12px;color:#4a5969;border-bottom:1px solid #e2e8f0">Тур</td>
        <td style="padding:10px 12px;font-weight:600;color:#101923;border-bottom:1px solid #e2e8f0">${escapeHtml(doc.tourTitle)}</td>
      </tr>
      ${detailsRows}
    </table>
    <div style="font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:16px">
      Поддержка Megapolus Tours 24/7: +7 (495) 640-18-99 · Документ сформирован из CRM Bitrix24.
    </div>
  </div>
</body>
</html>`;

    const safeFilename = `${doc.id.replace(/[^a-zA-Z0-9_-]/g, '')}.html`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFilename}"`,
    );
    res.send(htmlDocument);
  },
);

/**
 * POST /api/portal/chat/messages
 * Appends a client message, syncs to Bitrix24 CRM timeline via VibeCode when connected, and returns reply.
 */
app.post(
  '/api/portal/chat/messages',
  requireClientSession,
  async (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    const body = (req.body ?? {}) as Partial<SendMessageRequest>;

    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    if (!rawText || rawText.length > 2000) {
      res
        .status(400)
        .json({error: 'Сообщение должно содержать от 1 до 2000 символов.'});
      return;
    }

    const client = store.clients.find((c) => c.id === clientId);
    if (!client) {
      res.status(404).json({error: 'Профиль клиента не найден.'});
      return;
    }

    let tourRef: string | undefined;
    let bitrixDealNumericId: string | undefined;
    if (typeof body.tourId === 'string' && body.tourId.trim()) {
      const ownedTour = store.tours.find(
        (t) => t.id === body.tourId && t.clientId === clientId,
      );
      if (ownedTour) {
        tourRef = ownedTour.contractNumber;
        bitrixDealNumericId = ownedTour.bitrixDealId.replace(/\D/g, '');
      }
    }

    const bitrixCall = await callBitrixMethod('crm.timeline.comment.add', {
      fields: {
        ENTITY_ID: bitrixDealNumericId ?? '94812',
        ENTITY_TYPE: 'deal',
        COMMENT: `Сообщение клиента из ЛК (${client.shortName}): ${rawText}`,
      },
    });

    const clientMessage: ChatMessage = {
      id: `msg-${Date.now()}`,
      clientId,
      sender: 'client',
      senderName: client.shortName,
      text: rawText,
      timestamp: formatNowShort(),
      tourRef,
      read: true,
      syncedToBitrix: bitrixCall.ok || store.bitrix.mode === 'sandbox',
    };
    store.messages.push(clientMessage);

    // Mark prior manager messages as read
    for (const msg of store.messages) {
      if (msg.clientId === clientId && msg.sender === 'manager') {
        msg.read = true;
      }
    }

    // Contextual automated confirmation from manager concierge in MVP mode
    const lower = rawText.toLowerCase();
    let replyText =
      'Приняла ваше сообщение в работу и зафиксировала обращение в Bitrix24. Уточню детали у партнёров и отвечу вам в течение 10 минут.';
    if (lower.includes('трансфер') || lower.includes('самол')) {
      replyText =
        'Проверила заявку на трансфер в бронировании — встречающая сторона подтвердила подачу к времени прилёта. Если потребуется детское кресло или доп. багаж, напишите, я добавлю примечание.';
    } else if (lower.includes('оплат') || lower.includes('чек') || lower.includes('сбп')) {
      replyText =
        'Оплату можно провести онлайн картой, через СБП или Mir Pay в разделе «Оплата». Чек и обновление баланса по договору сразу появятся в личном кабинете и в CRM Bitrix24.';
    } else if (lower.includes('виз') || lower.includes('документ') || lower.includes('ваучер')) {
      replyText =
        'Все актуальные ваучеры, маршрутные квитанции и страховые полисы доступны для скачивания в подробной информации о вашей путёвке в разделе «Мои туры». Если понадобится печатный экземпляр с синей печатью — подготовим в офисе на Тверской.';
    }

    const managerReply: ChatMessage = {
      id: `msg-${Date.now() + 1}`,
      clientId,
      sender: 'manager',
      senderName: store.manager.fullName,
      text: replyText,
      timestamp: formatNowShort(),
      tourRef,
      read: true,
      syncedToBitrix: bitrixCall.ok || store.bitrix.mode === 'sandbox',
    };
    store.messages.push(managerReply);

    const response: SendMessageResponse = {
      clientMessage,
      managerReply,
    };
    res.status(201).json(response);
  },
);

/**
 * POST /api/portal/chat/read
 * Marks all manager messages as read.
 */
app.post(
  '/api/portal/chat/read',
  requireClientSession,
  (req: AuthenticatedRequest, res: Response) => {
    const clientId = req.portalSession!.clientId;
    for (const msg of store.messages) {
      if (msg.clientId === clientId && msg.sender === 'manager') {
        msg.read = true;
      }
    }
    res.json({ok: true});
  },
);

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }
    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
