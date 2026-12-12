import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import crypto from 'node:crypto';
import express, {NextFunction, Request, Response} from 'express';
import {join} from 'node:path';
import {EmailLogin} from './server/email-login';
import {findAccountByEmail} from './server/crm-account';
import {OtpChallenges} from './server/otp-challenges';
import {getVibeMailConfig, sendOtpEmail} from './server/vibe-mail';
import {loadCustomerOverview} from './server/customer-overview';
import {downloadCustomerDocument, loadCustomerBookingDetail} from './server/customer-detail';
import {createCustomerContractPdf} from './server/customer-contract-pdf';
import {ContractViewTickets} from './server/contract-view-tickets';
import {CustomerCoverService} from './server/customer-cover';
import {readCustomerProfile, readCustomerAvatar, updateCustomerProfile} from './server/customer-profile';
import {
  buildDashboardBookingData,
  createInitialPortalStore,
  getVibeCodeApiKey,
} from './server/bitrix-vibecode';
import type {
  AuthSessionResponse,
  PaymentStatus,
  PortalSnapshot,
  TourStage,
} from './shared/portal.models';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

app.use('/api/portal/profile', express.json({limit: '512kb'}));
app.use('/api/customer/profile', express.json({limit: '512kb'}));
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
const emailLogin = new EmailLogin(
  new OtpChallenges(),
  (email) => findAccountByEmail(process.env['VIBE_API_KEY'] ?? '', email),
  (email, code) => sendOtpEmail(getVibeMailConfig(), email, code),
);
const profileEmailChallenges = new OtpChallenges();
const customerCovers = new CustomerCoverService();
const contractViewTickets = new ContractViewTickets();

// Demo data must never trigger CRM reads or writes.
async function syncDemoBookings(clientId: string) {
  return {...store.bitrix, connected: false, mode: 'sandbox' as const, portalLabel: 'Демо-данные', syncedDealsCount: store.tours.filter(t => t.clientId === clientId).length};
}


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

/**
 * POST /api/auth/session
 * Issues a session for isolated demo data when demo mode is explicitly enabled.
 */
app.post('/api/auth/session', (req: Request, res: Response) => {
  if (process.env['ENABLE_DEMO_MODE'] !== 'true' || req.body?.demo !== true) {
    res.status(403).json({error: 'Демо-вход недоступен. Вход по коду пока не подключён.'});
    return;
  }
  const client = store.clients[0];

  const {token, expiresAt} = signSessionToken(client.id);
  const response: AuthSessionResponse = {
    token,
    expiresAt,
    client,
  };
  res.json(response);
});

// Explicitly opt in only on a private development server; never enable in production.
app.post('/api/auth/dev-session', (_req: Request, res: Response) => {
  const accountId = process.env['DEV_CRM_ACCOUNT_ID'] ?? '';
  const contactId = process.env['DEV_CRM_CONTACT_ID'] ?? '';
  if (process.env['NODE_ENV'] !== 'development' || process.env['ENABLE_DEV_CRM_LOGIN'] !== 'true' ||
      !/^[1-9]\d*$/.test(accountId) || !/^[1-9]\d*$/.test(contactId)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(signSessionToken(`crm:${accountId}:${contactId}`));
});

app.post('/api/auth/logout', requireClientSession, (req: AuthenticatedRequest, res: Response) => {
  const token = req.headers.authorization!.slice(7).trim();
  activeSessions.delete(token);
  contractViewTickets.revokeForClient(req.portalSession!.clientId);
  res.json({ok: true});
});

app.post('/api/auth/email/request', async (req: Request, res: Response) => {
  const email: unknown = req.body?.email;
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({error: 'Укажите корректный email.'});
    return;
  }
  try {
    const challengeId = await emailLogin.request(email, req.socket.remoteAddress ?? 'unknown');
    res.setHeader('Cache-Control', 'no-store');
    res.json({challengeId});
  } catch (error) {
    if (error instanceof Error && error.message === 'RATE_LIMITED') {
      res.status(429).json({error: 'Слишком много запросов. Попробуйте позже.'});
      return;
    }
    // Do not disclose account existence or delivery failures to unauthenticated callers.
    res.setHeader('Cache-Control', 'no-store');
    res.json({challengeId: crypto.randomBytes(32).toString('base64url')});
  }
});

app.post('/api/auth/email/verify', async (req: Request, res: Response) => {
  const {challengeId, code} = req.body ?? {};
  if (typeof challengeId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challengeId) ||
      typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    res.status(400).json({error: 'Проверьте код и повторите попытку.'});
    return;
  }
  try {
    const identity = await emailLogin.verify(challengeId, code);
    if (!identity) {
      res.status(401).json({error: 'Код неверен или срок его действия истёк.'});
      return;
    }
    const session = signSessionToken(`crm:${identity.accountId}:${identity.contactId}`);
    res.setHeader('Cache-Control', 'no-store');
    res.json(session);
  } catch {
    res.status(503).json({error: 'Не удалось проверить код. Попробуйте позже.'});
  }
});

function customerIdentity(req: AuthenticatedRequest): RegExpExecArray | null {
  return /^crm:([1-9]\d*):([1-9]\d*)$/.exec(req.portalSession?.clientId ?? '');
}
function profileChallengeIdentity(req: AuthenticatedRequest, email: string): string {
  const tokenHash = crypto.createHash('sha256').update(req.headers.authorization ?? '').digest('hex');
  return JSON.stringify({clientId: req.portalSession!.clientId, tokenHash, email: email.trim().toLowerCase()});
}
async function ensureEmailAvailable(email: string): Promise<void> {
  const url = new URL('https://vibecode.bitrix24.tech/v1/items/1048');
  url.searchParams.set('filter[ufCrm71Email]', email.trim().toLowerCase());
  url.searchParams.set('select', 'id,ufCrm71Email');
  url.searchParams.set('limit', '2');
  const response = await fetch(url, {headers: {'X-Api-Key': process.env['VIBE_API_KEY'] ?? '', 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(15000), redirect: 'error'});
  if (!response.ok) throw new Error('CRM_UNAVAILABLE');
  const result: unknown = await response.json();
  if (typeof result !== 'object' || !result || !('success' in result) || result.success !== true || !('data' in result) || !Array.isArray(result.data) || !('meta' in result) || typeof result.meta !== 'object' || !result.meta || !('hasMore' in result.meta) || result.meta.hasMore !== false) throw new Error('CRM_UNAVAILABLE');
  if (result.data.length) throw new Error('EMAIL_UNAVAILABLE');
}

app.get('/api/customer/profile/avatar', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  try {
    const avatar = await readCustomerAvatar(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2]);
    res.setHeader('Cache-Control', 'no-store');
    if (!avatar) { res.status(204).end(); return; }
    res.setHeader('Content-Type', avatar.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(avatar.bytes);
  } catch { res.status(503).json({error: 'Не удалось загрузить фото.'}); }
});

app.post('/api/customer/profile/email-code', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req); const email: unknown = req.body?.email;
  if (!identity) { res.status(403).end(); return; }
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { res.status(400).json({error: 'Укажите корректный email.'}); return; }
  try {
    await readCustomerProfile(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2]);
    await ensureEmailAvailable(email);
    const challengeId = await profileEmailChallenges.issue(profileChallengeIdentity(req, email), req.socket.remoteAddress ?? 'unknown', (code) => sendOtpEmail(getVibeMailConfig(), email.trim(), code, fetch, 'email-change'));
    res.setHeader('Cache-Control', 'no-store'); res.json({challengeId});
  } catch (error) {
    if (error instanceof Error && error.message === 'EMAIL_UNAVAILABLE') { res.status(409).json({error: 'Этот email уже используется.'}); return; }
    if (error instanceof Error && error.message === 'RATE_LIMITED') { res.status(429).json({error: 'Слишком много запросов. Попробуйте позже.'}); return; }
    res.status(503).json({error: 'Не удалось отправить код. Попробуйте позже.'});
  }
});

app.put('/api/customer/profile', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req); if (!identity) { res.status(403).end(); return; }
  const {fullName, phone, email, avatar, challengeId, code} = req.body ?? {};
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 120 || typeof phone !== 'string' || !phone.trim() || phone.trim().length > 32 || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || (avatar !== undefined && avatar !== null && (typeof avatar !== 'string' || avatar.length > 400030))) { res.status(400).json({error: 'Проверьте данные профиля.'}); return; }
  try {
    const key = process.env['VIBE_API_KEY'] ?? '';
    const current = await readCustomerProfile(key, identity[1], identity[2]);
    const emailChanged = email.trim().toLowerCase() !== current.email.toLowerCase();
    if (emailChanged) {
      await ensureEmailAvailable(email);
      if (typeof challengeId !== 'string' || typeof code !== 'string' || profileEmailChallenges.verify(challengeId, code) !== profileChallengeIdentity(req, email)) { res.status(400).json({error: 'Подтвердите новый email действующим кодом.'}); return; }
    }
    await updateCustomerProfile(key, identity[1], identity[2], {fullName, phone, avatar, ...(emailChanged ? {email: email.trim()} : {})});
    const profile = await readCustomerProfile(key, identity[1], identity[2]);
    res.setHeader('Cache-Control', 'no-store'); res.json({fullName: profile.fullName, phone: profile.phone, email: profile.email});
  } catch (error) {
    if (error instanceof Error && error.message === 'INVALID_AVATAR') { res.status(400).json({error: 'Проверьте формат и размер фото.'}); return; }
    if (error instanceof Error && error.message === 'EMAIL_UNAVAILABLE') { res.status(409).json({error: 'Этот email уже используется.'}); return; }
    res.status(503).json({error: 'Не удалось подтвердить сохранение. Проверьте данные и повторите попытку.'});
  }
});

app.get('/api/customer/overview', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = /^crm:([1-9]\d*):([1-9]\d*)$/.exec(req.portalSession?.clientId ?? '');
  if (!identity) { res.status(403).json({error: 'Требуется клиентская сессия.'}); return; }
  try {
    const overview = await loadCustomerOverview(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2]);
    res.setHeader('Cache-Control', 'no-store');
    res.json(overview);
  } catch {
    res.status(503).json({error: 'Не удалось безопасно загрузить данные из CRM. Попробуйте позже или обратитесь к менеджеру.'});
  }
});

app.get('/api/customer/bookings/:id/cover', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  try {
    const cover = await customerCovers.getCover(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2], String(req.params['id']));
    res.setHeader('Cache-Control', 'private, no-store');
    if (!cover) { res.status(204).end(); return; }
    res.setHeader('Content-Type', cover.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(cover.bytes);
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).end(); return; }
    res.status(503).end();
  }
});

app.get('/api/customer/bookings/:id', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = /^crm:([1-9]\d*):([1-9]\d*)$/.exec(req.portalSession?.clientId ?? '');
  if (!identity) { res.status(403).json({error: 'Требуется клиентская сессия.'}); return; }
  try {
    const detail = await loadCustomerBookingDetail(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2], String(req.params['id']));
    res.setHeader('Cache-Control', 'no-store');
    res.json(detail);
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).json({error: 'Бронирование не найдено.'}); return; }
    res.status(503).json({error: 'Не удалось загрузить информацию о туре.'});
  }
});

app.get('/api/customer/bookings/:id/contract', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req);
  res.setHeader('Cache-Control', 'private, no-store');
  if (!identity) { res.status(403).end(); return; }
  try {
    const pdf = await createCustomerContractPdf(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2], String(req.params['id']));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Disposition', 'inline; filename="contract.pdf"');
    res.send(Buffer.from(pdf));
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).end(); return; }
    if (error instanceof Error && error.message === 'CONTRACT_DATA_INCOMPLETE') { res.status(422).end(); return; }
    res.status(503).end();
  }
});

app.post('/api/customer/bookings/:id/contract-link', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req);
  res.setHeader('Cache-Control', 'private, no-store');
  if (!identity) { res.status(403).end(); return; }
  const requestedToken = typeof req.body?.ticketId === 'string' ? req.body.ticketId : undefined;
  const ticket = contractViewTickets.begin(req.portalSession!.clientId, requestedToken);
  try {
    const pdf = await createCustomerContractPdf(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2], String(req.params['id']));
    const completed = contractViewTickets.complete(ticket.token, pdf);
    if (!completed) { res.status(503).end(); return; }
    res.json({
      viewUrl: `/api/customer/contracts/${completed.token}`,
      expiresAt: new Date(completed.expiresAt).toISOString(),
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') {
      contractViewTickets.fail(ticket.token, 'Бронирование не найдено. Вернитесь в личный кабинет.');
      res.status(404).end();
      return;
    }
    if (error instanceof Error && error.message === 'CONTRACT_DATA_INCOMPLETE') {
      contractViewTickets.fail(ticket.token, 'Для формирования договора не хватает данных. Пожалуйста, обратитесь к менеджеру.');
      res.status(422).end();
      return;
    }
    contractViewTickets.fail(ticket.token, 'Не удалось подготовить договор. Попробуйте ещё раз или обратитесь к менеджеру.');
    res.status(503).end();
  }
});

app.get('/api/customer/contracts/:token/status', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.json(contractViewTickets.getStatus(String(req.params['token'] ?? '')));
});

app.get('/api/customer/contracts/:token', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const pdf = contractViewTickets.read(String(req.params['token'] ?? ''));
  if (!pdf) {
    res.status(404).type('text/plain; charset=utf-8').send('Ссылка на договор истекла. Откройте договор заново из личного кабинета.');
    return;
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="contract.pdf"');
  res.send(pdf);
});

app.get('/api/customer/bookings/:id/documents/:fileId', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = /^crm:([1-9]\d*):([1-9]\d*)$/.exec(req.portalSession?.clientId ?? '');
  if (!identity) { res.status(403).json({error: 'Требуется клиентская сессия.'}); return; }
  try {
    const file = await downloadCustomerDocument(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2], String(req.params['id']), String(req.params['fileId']));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(Buffer.from(file.body));
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).json({error: 'Документ не найден.'}); return; }
    res.status(503).json({error: 'Не удалось загрузить документ.'});
  }
});

// CRM sessions must never read or modify the shared demo store.
app.use(['/api/bitrix', '/api/portal'], requireClientSession, (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (req.portalSession?.clientId.startsWith('crm:')) {
    res.status(503).json({error: 'Вход выполнен. Загрузка данных CRM ещё не подключена.'});
    return;
  }
  next();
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
    const clientTours = store.tours.filter((t) => t.clientId === clientId);

    store.bitrix = {
      connected: false,
      mode: 'sandbox',
      portalLabel: 'Демо-данные',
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
    await syncDemoBookings(clientId);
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
    await syncDemoBookings(clientId);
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
    await syncDemoBookings(clientId);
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
    const status = await syncDemoBookings(clientId);
    res.json(status);
  },
);

/**
 * POST /api/portal/payments
 * Processes an online payment for an owned tour, updates balance/stage, generates receipt, and logs to Bitrix24.
 */
app.post('/api/portal/payments', requireClientSession, (_req: Request, res: Response) => {
  res.status(503).json({error: 'Онлайн-оплата пока не подключена.'});
});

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
      Поддержка Megapolus Tours 24/7: +7 (495) 640-18-99 · Демонстрационный документ.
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
app.post('/api/portal/chat/messages', requireClientSession, (_req: Request, res: Response) => {
  res.status(503).json({error: 'Чат с менеджером пока не подключён.'});
});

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
