import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import crypto from 'node:crypto';
import express, {NextFunction, Request, Response} from 'express';
import {readFile} from 'node:fs/promises';
import {isAbsolute, resolve, sep} from 'node:path';
import {join} from 'node:path';
import {EmailLogin} from './server/email-login';
import {findAccountByEmail, findAccountByPhone, normalizeLoginPhone} from './server/crm-account';
import {SmsLogin} from './server/sms-login';
import {PhoneChangeCrm} from './server/phone-change-crm';
import {PhoneChangeStore} from './server/phone-change-store';
import {PhoneChangeStart} from './server/phone-change-start';
import {PhoneChangeRecovery} from './server/phone-change-recovery';
import {authorityWithPendingPhone} from './server/phone-change-authority';
import {finishPhoneChange} from './server/phone-change-account';
import {SmsChallenges} from './server/sms-challenges';
import {OtpChallenges} from './server/otp-challenges';
import {getVibeMailConfig, sendOtpEmail} from './server/vibe-mail';
import {loadCustomerOverview} from './server/customer-overview';
import {downloadCustomerDocument, loadCustomerBookingDetail} from './server/customer-detail';
import {createCustomerContractPdf} from './server/customer-contract-pdf';
import {ContractViewTickets} from './server/contract-view-tickets';
import {CustomerCoverService} from './server/customer-cover';
import {SessionStore} from './server/session-store';
import {readSessionAuthority, SessionAuthority, type AuthoritySnapshot} from './server/session-authority';
import {isTrustedSessionOrigin} from './server/request-origin';
import {parseChatAttachment} from './server/chat-attachment';
import {OpenLineChatService} from './server/openline-chat-service';
import {validateVibeAppClient, validateVibeOAuthKey} from './server/openline-connector';
import {OpenLineOAuthProvider, parseOAuthInstallation, readBootstrapIdentity, verifyBootstrapInstallation, verifyInstallationAccess} from './server/openline-oauth';
import {readCustomerProfile, readCustomerAvatar, updateCustomerProfile} from './server/customer-profile';
import {CustomerCrmCache, matchesIfNoneMatch} from './server/customer-cache';
import {CustomerPaymentService, readCustomerPaymentConfig} from './server/customer-payment';
import {PaymentLinkStore, resolvePaymentDbPath} from './server/payment-link-store';
import {DiagnosticLog} from './server/diagnostic-log';
import {getVibeCodeApiKey} from './server/bitrix-vibecode';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

app.use(/^\/api\/customer\/bookings\/[^/]+\/chat\/messages$/, express.json({limit: '14mb'}));
app.use('/api/customer/profile', express.json({limit: '512kb'}));
app.use('/api/payments/callbacks', express.urlencoded({extended: false, limit: '32kb'}));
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

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;
const SESSION_COOKIE = 'megapolus_session';
function getSessionCookieOptions(req: Request) {
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const appUrl = (process.env['APP_URL'] ?? '').trim();
  const isHttps =
    req.secure ||
    forwardedProto === 'https' ||
    process.env['NODE_ENV'] === 'production' ||
    appUrl.startsWith('https://');
  return isHttps
    ? {httpOnly: true, secure: true, sameSite: 'none' as const, partitioned: true, path: '/'}
    : {httpOnly: true, secure: false, sameSite: 'lax' as const, path: '/'};
}

// In production keep revocation and active sessions on the persistent volume.
const sessionDbPath = process.env['OPENLINE_DB_PATH'];
const activeSessions = new SessionStore(sessionDbPath && isAbsolute(sessionDbPath) ? `${sessionDbPath}.sessions` : ':memory:');
const phoneChangePath = resolvePaymentDbPath({PAYMENT_DB_PATH: sessionDbPath ? `${sessionDbPath}.phone-change` : ''});
const phoneChangeSecret = process.env['SMS_OTP_SECRET'] || process.env['VIBE_API_KEY'] || '';
const phoneChangeStore = phoneChangeSecret && (process.env['NODE_ENV'] !== 'production' || phoneChangePath !== ':memory:') ? new PhoneChangeStore(phoneChangePath, phoneChangeSecret) : null;
const emailLogin = new EmailLogin(
  new OtpChallenges(),
  (email) => findAccountByEmail(process.env['VIBE_API_KEY'] ?? '', email),
  (email, code) => sendOtpEmail(getVibeMailConfig(), email, code),
);
function resolveSmsOtpPath(): string {
  const configuredPath = process.env['SMS_OTP_DB_PATH'] || (sessionDbPath ? `${sessionDbPath}.sms-otp` : '');
  return resolvePaymentDbPath({PAYMENT_DB_PATH: configuredPath});
}
function isSmsStorageConfigured(): boolean {
  return process.env['NODE_ENV'] !== 'production' || resolveSmsOtpPath() !== ':memory:';
}
async function isPhoneLoginConfigured(): Promise<boolean> {
  if (!process.env['VIBE_API_KEY'] || !isSmsStorageConfigured()) return false;
  const runtime = await getOpenLineService();
  return Boolean(runtime?.oauth);
}
function isEmailLoginConfigured(): boolean {
  try { getVibeMailConfig(); return true; } catch { return false; }
}
let smsLogin: SmsLogin | null = null;
function getSmsLogin(): SmsLogin {
  if (smsLogin) return smsLogin;
  const path = resolveSmsOtpPath();
  const secret = process.env['SMS_OTP_SECRET'] || process.env['VIBE_API_KEY'] || '';
  if (!isSmsStorageConfigured()) throw new Error('SMS_STORAGE_NOT_CONFIGURED');
  smsLogin = new SmsLogin(new SmsChallenges(path, secret),
    phone => findAccountByPhone(process.env['VIBE_API_KEY'] ?? '', phone),
    async (identity, code, phone) => {
      const runtime = await getOpenLineService();
      // Workflow 1443 selects a contact number automatically and cannot guarantee
      // that it matches the login number when the contact has multiple phones.
      if (!runtime?.oauth) throw new Error('SMS_NOT_CONFIGURED');
      await new PhoneChangeCrm(() => runtime.oauth!.getAccessToken()).sendCode(identity.accountId, identity.contactId, phone, code, 'login');
    });
  return smsLogin;
}
const profileEmailChallenges = new OtpChallenges();
const customerCovers = new CustomerCoverService();
const customerCache = new CustomerCrmCache();
const paymentLinkStore = new PaymentLinkStore(resolvePaymentDbPath(process.env));
let diagnosticLog: DiagnosticLog | null = null;
try {
  const path = process.env['ERROR_LOG_DB_PATH'] || (sessionDbPath ? `${sessionDbPath}.errors` : '');
  diagnosticLog = new DiagnosticLog(resolvePaymentDbPath({PAYMENT_DB_PATH: path}));
} catch { console.warn('Diagnostic log unavailable'); }

app.use('/api', (req, res, next) => {
  const started = Date.now(), requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', requestId);
  let recorded = false;
  const record = (aborted: boolean) => {
    if (recorded) return;
    recorded = true;
    const durationMs = Date.now() - started;
    if (!aborted && res.statusCode < 400 && durationMs < 20_000 && !res.locals['diagnosticReason']) return;
    const route = typeof req.route?.path === 'string' && req.route.path.startsWith('/api/') ? req.route.path : '/api/*';
    try { diagnosticLog?.record({requestId, method: req.method, route, status: aborted ? 499 : res.statusCode, durationMs,
      reason: String(res.locals['diagnosticReason'] || (aborted ? 'connection_closed' : durationMs >= 20_000 && res.statusCode < 400 ? 'slow_request' : 'http_error'))}); }
    catch { console.warn('Diagnostic log write failed'); }
  };
  res.on('finish', () => record(false));
  res.on('close', () => record(!res.writableFinished));
  next();
});
function getCustomerPaymentService(): CustomerPaymentService {
  return new CustomerPaymentService(readCustomerPaymentConfig(process.env), paymentLinkStore);
}

// Fail closed unless all credentials and a durable database are explicitly configured.
interface OpenLineRuntime {chat: OpenLineChatService; oauth: OpenLineOAuthProvider | null; applicationToken: string; memberId: string}
let openLineService: OpenLineRuntime | null = null;
let openLineInitializing: Promise<OpenLineRuntime | null> | null = null;
async function getOpenLineService(): Promise<OpenLineRuntime | null> {
  if (openLineService) return openLineService;
  if (openLineInitializing) return openLineInitializing;
  openLineInitializing = initializeOpenLineService();
  try { openLineService = await openLineInitializing; return openLineService; }
  finally { openLineInitializing = null; }
}
async function initializeOpenLineService(): Promise<OpenLineRuntime | null> {
  const env = process.env;
  const dbPath = env['OPENLINE_DB_PATH'] ?? '';
  const tokenPath = env['OPENLINE_OAUTH_TOKEN_FILE'] ?? '';
  const secret = env['OPENLINE_IDENTITY_SECRET'] ?? '';
  let appToken = env['OPENLINE_APPLICATION_TOKEN'] ?? '';
  let memberId = env['OPENLINE_MEMBER_ID'] ?? '';
  const managed = env['OPENLINE_OAUTH_MODE'] === 'managed';
  const publicRoot = resolve('public') + sep;
  const browserRoot = resolve('dist/app/browser') + sep;
  if (env['OPENLINE_ENABLED'] !== 'true' || !isAbsolute(dbPath) || (!managed && !isAbsolute(tokenPath)) || resolve(dbPath).startsWith(publicRoot) || resolve(dbPath).startsWith(browserRoot) || Buffer.byteLength(secret) < 32 || !env['VIBE_API_KEY'] || !env['VIBECODE_API_KEY']) return null;
  if (managed && (!env['OPENLINE_BITRIX_CLIENT_ID'] || !env['OPENLINE_BITRIX_CLIENT_SECRET'] || !env['OPENLINE_OAUTH_ENCRYPTION_KEY'])) return null;
  try {
    if (!await validateVibeOAuthKey(env['VIBECODE_API_KEY'])) return null;
    if (managed && !await validateVibeAppClient(env['VIBECODE_API_KEY'], env['VIBE_API_KEY'], env['OPENLINE_BITRIX_CLIENT_ID']!)) return null;
    const {OpenLineStore} = await import('./server/openline-store');
    const store = new OpenLineStore(dbPath);
    if (!appToken && !memberId && managed) {
      const identity = readBootstrapIdentity(store, env['OPENLINE_OAUTH_ENCRYPTION_KEY']!);
      appToken = identity?.applicationToken ?? '';
      memberId = identity?.memberId ?? '';
    }
    if (!appToken || !memberId) { store.close(); return null; }
    let oauth: OpenLineOAuthProvider | null = null;
    if (managed) {
      try { oauth = new OpenLineOAuthProvider(store, {clientId: env['OPENLINE_BITRIX_CLIENT_ID']!, clientSecret: env['OPENLINE_BITRIX_CLIENT_SECRET']!, encryptionKey: env['OPENLINE_OAUTH_ENCRYPTION_KEY']!, memberId}); }
      catch { store.close(); return null; }
    }
    const provider = oauth;
    const chat = new OpenLineChatService({apiKey: env['VIBE_API_KEY'], identitySecret: secret, applicationToken: appToken, memberId, publicBaseUrl: env['OPENLINE_AVATAR_BASE_URL']}, store, async () => {
      if (provider) return provider.getAccessToken();
      try { const token = (await readFile(tokenPath, 'utf8')).trim(); return token.length <= 8192 ? token : ''; } catch { return ''; }
    });
    return {chat, oauth, applicationToken: appToken, memberId};
  } catch { return null; }
}
interface PhoneChangeRuntime {crm: PhoneChangeCrm; start: PhoneChangeStart; recovery: PhoneChangeRecovery}
let phoneChangeRuntime: PhoneChangeRuntime | null = null;
let phoneChangeInitializing: Promise<PhoneChangeRuntime> | null = null;
async function getPhoneChangeRuntime(): Promise<PhoneChangeRuntime> {
  if (phoneChangeRuntime) return phoneChangeRuntime;
  if (phoneChangeInitializing) return phoneChangeInitializing;
  phoneChangeInitializing = initializePhoneChangeRuntime();
  try { phoneChangeRuntime = await phoneChangeInitializing; return phoneChangeRuntime; }
  finally { phoneChangeInitializing = null; }
}
async function initializePhoneChangeRuntime() {
  if (!phoneChangeStore) throw new Error('PHONE_CHANGE_STORAGE_NOT_CONFIGURED');
  const runtime = await getOpenLineService();
  if (!runtime?.oauth) throw new Error('SMS_NOT_CONFIGURED');
  const crm = new PhoneChangeCrm(() => runtime.oauth!.getAccessToken());
  const recovery = new PhoneChangeRecovery(phoneChangeStore, crm);
  const otp = new SmsChallenges(phoneChangePath === ':memory:' ? ':memory:' : `${phoneChangePath}.otp`, phoneChangeSecret);
  return {crm, recovery, start: new PhoneChangeStart(phoneChangeStore, crm, otp, recovery)};
}
if (phoneChangeStore) {
  const cleanup = async () => {
    try {
      if (phoneChangeStore.due(Date.now()).length) {
        const {recovery} = await getPhoneChangeRuntime();
        const result = await recovery.run(Date.now());
        if (result.needsReview) {
          const review = phoneChangeStore.due(Date.now()).map(item => ({operationId: item.id, accountId: item.accountId, contactId: item.contactId, state: item.state}));
          console.warn('Phone change cleanup requires review:', review);
        }
        if (result.cleaned) sessionAuthority.invalidate();
      }
      for (const pending of phoneChangeStore.verified()) {
        try { await completeVerifiedPhoneChange(pending.id); }
        catch { console.warn('Verified phone change requires retry'); }
      }
    } catch { console.warn('Phone change cleanup unavailable'); }
  };
  const timer = setInterval(() => { void cleanup(); }, 60000); timer.unref();
  setImmediate(() => { void cleanup(); });
}
const contractViewTickets = new ContractViewTickets();
const sessionAuthority = new SessionAuthority(getSessionSigningKey, (account, contact) =>
  readSessionAuthority(process.env['VIBE_API_KEY'] ?? '', account, contact));

interface VerifiedSession {
  clientId: string;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  portalSession?: VerifiedSession;
  portalSessionToken?: string;
}

function signSessionToken(clientId: string, snapshot: AuthoritySnapshot): {token: string; expiresAt: string} {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({clientId, exp, nonce: crypto.randomBytes(16).toString('base64url')}), 'utf8').toString(
    'base64url',
  );
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');
  const token = `${payload}.${sig}`;
  activeSessions.add(token, exp, sessionAuthority.subject(clientId), sessionAuthority.binding(clientId, snapshot));
  return {token, expiresAt: new Date(exp).toISOString()};
}

function verifySessionToken(token: string): VerifiedSession | null {
  if (!activeSessions.has(token)) return null;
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
      !/^crm:[1-9]\d*:[1-9]\d*$/.test(parsed.clientId) ||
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

async function checkSessionAuthority(token: string, force = false): Promise<'valid' | 'invalid' | 'unavailable'> {
  const session = verifySessionToken(token);
  if (!session) return 'invalid';
  const match = /^crm:([1-9]\d*):([1-9]\d*)$/.exec(session.clientId)!;
  const subject = sessionAuthority.subject(session.clientId);
  const expected = activeSessions.binding(token, subject);
  // Sessions issued before authority binding cannot establish which credentials were verified.
  if (!expected) { activeSessions.delete(token); return 'invalid'; }
  try {
    const pending = phoneChangeStore?.getForContact(match[2]) ?? null;
    const current = await sessionAuthority.current(match[1], match[2], force || !!pending);
    if (!verifySessionToken(token)) return 'invalid';
    const currentBinding = current ? sessionAuthority.binding(session.clientId, current) : null;
    if (!currentBinding || currentBinding !== expected) {
      if (current && pending && pending.accountId === match[1]) {
        if (pending.state === 'reserved' || pending.state === 'cleanup' || (pending.state === 'added' && pending.expiresAt <= Date.now())) return 'unavailable';
        const sessionHash = crypto.createHash('sha256').update(token).digest('hex');
        const candidate = authorityWithPendingPhone(current, pending, match[1], match[2], pending.sessionHash ?? '', expected, snapshot => sessionAuthority.binding(session.clientId, snapshot), Date.now());
        if (candidate) return pending.sessionHash === sessionHash ? 'valid' : 'unavailable';
      }
      if (currentBinding) activeSessions.deleteSubjectExceptBinding(subject, currentBinding);
      else activeSessions.deleteSubject(subject);
      sessionAuthority.invalidate();
      contractViewTickets.revokeForClient(session.clientId);
      customerCache.invalidateProfile(match[1], match[2]);
      customerCache.invalidateAccountFinancials(match[1], match[2]);
      return 'invalid';
    }
    return 'valid';
  } catch { return 'unavailable'; }
}

async function requireClientSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  const cookie = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${SESSION_COOKIE}=`));
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : cookie?.slice(SESSION_COOKIE.length + 1) ?? '';
  if (!token) {
    res.locals['diagnosticReason'] = 'missing_session';
    res.status(401).json({error: 'Требуется авторизация в личном кабинете.'});
    return;
  }
  if (cookie && !authHeader && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const fetchSite = req.get('Sec-Fetch-Site');
    const origin = req.get('Origin');
    const appUrl = (process.env['APP_URL'] ?? '').trim();
    const configuredOrigin =
      process.env['OPENLINE_AVATAR_BASE_URL'] ||
      (appUrl && appUrl !== 'MY_APP_URL' ? appUrl : undefined);
    const host = req.get('X-Forwarded-Host')?.split(',')[0]?.trim() || req.get('Host');
    if (!isTrustedSessionOrigin({fetchSite, origin, configuredOrigin, host, production: process.env['NODE_ENV'] === 'production'})) {
      res.locals['diagnosticReason'] = 'origin_rejected';
      console.warn('Client session request rejected: origin check', {fetchSite: fetchSite ?? 'missing', originProvided: Boolean(origin)});
      res.status(403).json({error: 'Запрос отклонён.'});
      return;
    }
  }
  const session = verifySessionToken(token);
  if (!session) {
    res.locals['diagnosticReason'] = 'invalid_session';
    res
      .status(401)
      .json({error: 'Сессия недействительна или истекла. Войдите снова.'});
    return;
  }
  const path = req.path;
  if (path === '/api/auth/logout') {
    req.portalSession = session;
    req.portalSessionToken = token;
    next();
    return;
  }
  const sensitive = !['GET', 'HEAD', 'OPTIONS'].includes(req.method) || /\/(?:documents|payment-data|contract)(?:\/|$)/.test(path) || /\/chat\/files\//.test(path) || /\/contracts\/[^/]+$/.test(path);
  const authority = await checkSessionAuthority(token, sensitive);
  if (authority === 'invalid') {
    res.locals['diagnosticReason'] = 'session_authority_changed';
    res.status(401).json({error: 'Данные для входа изменились. Войдите снова.'});
    return;
  }
  if (authority === 'unavailable') {
    res.locals['diagnosticReason'] = 'session_authority_unavailable';
    res.status(503).json({error: 'Не удалось проверить доступ. Попробуйте позже.'});
    return;
  }
  req.portalSession = session;
  req.portalSessionToken = token;
  next();
}

function sessionCacheScope(clientId: string): string {
  return crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(`megapolus-swr-scope-v1:${clientId}`)
    .digest('base64url')
    .slice(0, 22);
}

app.get('/api/auth/current', requireClientSession, (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    expiresAt: new Date(req.portalSession!.exp).toISOString(),
    cacheScope: sessionCacheScope(req.portalSession!.clientId),
  });
});

app.post('/api/auth/upgrade', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  if (!req.headers.authorization?.startsWith('Bearer ') || !req.portalSession!.clientId.startsWith('crm:')) { res.status(403).end(); return; }
  const match = customerIdentity(req)!;
  const snapshot = await sessionAuthority.current(match[1], match[2]);
  if (!snapshot) { res.status(401).end(); return; }
  const nextSession = signSessionToken(req.portalSession!.clientId, snapshot);
  activeSessions.delete(req.portalSessionToken!);
  res.setHeader('Cache-Control', 'no-store');
  res.cookie(SESSION_COOKIE, nextSession.token, {...getSessionCookieOptions(req), maxAge: SESSION_TTL_MS});
  res.json({
    expiresAt: nextSession.expiresAt,
    cacheScope: sessionCacheScope(req.portalSession!.clientId),
  });
});

// Explicitly opt in only on a private development server; never enable in production.
app.post('/api/auth/dev-session', async (_req: Request, res: Response) => {
  const accountId = process.env['DEV_CRM_ACCOUNT_ID'] ?? '';
  const contactId = process.env['DEV_CRM_CONTACT_ID'] ?? '';
  if (process.env['NODE_ENV'] !== 'development' || process.env['ENABLE_DEV_CRM_LOGIN'] !== 'true' ||
      !/^[1-9]\d*$/.test(accountId) || !/^[1-9]\d*$/.test(contactId)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const devClientId = `crm:${accountId}:${contactId}`;
  try {
    const snapshot = await sessionAuthority.current(accountId, contactId, true);
    if (!snapshot) { res.status(401).end(); return; }
    const session = signSessionToken(devClientId, snapshot);
    res.cookie(SESSION_COOKIE, session.token, {...getSessionCookieOptions(_req), maxAge: SESSION_TTL_MS});
    res.json({...session, cacheScope: sessionCacheScope(devClientId)});
  } catch { res.status(503).end(); }
});

app.post('/api/auth/logout', requireClientSession, (req: AuthenticatedRequest, res: Response) => {
  activeSessions.delete(req.portalSessionToken!);
  res.clearCookie(SESSION_COOKIE, getSessionCookieOptions(req));
  contractViewTickets.revokeForClient(req.portalSession!.clientId);
  res.json({ok: true});
});

app.post('/api/auth/logout-all', requireClientSession, (req: AuthenticatedRequest, res: Response) => {
  activeSessions.deleteSubject(sessionAuthority.subject(req.portalSession!.clientId));
  sessionAuthority.invalidate();
  contractViewTickets.revokeForClient(req.portalSession!.clientId);
  res.clearCookie(SESSION_COOKIE, getSessionCookieOptions(req));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ok: true});
});

app.get('/api/auth/methods', async (_req: Request, res: Response) => {
  const [phone, email] = [await isPhoneLoginConfigured(), isEmailLoginConfigured()];
  res.setHeader('Cache-Control', 'no-store');
  res.json({phone, email});
});

app.post('/api/auth/phone/request', async (req: Request, res: Response) => {
  const phone: unknown = req.body?.phone;
  if (typeof phone !== 'string' || !normalizeLoginPhone(phone)) { res.status(400).json({error: 'Укажите корректный телефон.'}); return; }
  try {
    const challengeId = await getSmsLogin().request(phone, req.socket.remoteAddress ?? 'unknown');
    res.setHeader('Cache-Control', 'no-store'); res.json({challengeId});
  } catch (error) {
    if (error instanceof Error && error.message === 'RATE_LIMITED') { res.status(429).json({error: 'Слишком много запросов. Попробуйте позже.'}); return; }
    const code = error instanceof Error && [
      'CRM_NOT_CONFIGURED',
      'CRM_UNAVAILABLE',
      'SMS_NOT_CONFIGURED',
      'SMS_STORAGE_NOT_CONFIGURED',
      'SMS_DELIVERY_FAILED',
      'PHONE_CHANGE_CRM_UNAVAILABLE',
      'PHONE_CHANGE_CRM_REJECTED',
      'PHONE_CHANGE_CRM_OUTCOME_UNKNOWN',
      'PHONE_CHANGE_DESTINATION_UNAVAILABLE',
      'PHONE_CHANGE_SMS_UNAVAILABLE',
    ].includes(error.message) ? error.message : 'UNAVAILABLE';
    res.locals['diagnosticReason'] = code;
    if (code !== 'SMS_NOT_CONFIGURED' || process.env['OPENLINE_ENABLED'] === 'true') {
      console.warn('SMS login request failed:', code);
    }
    res.setHeader('Cache-Control', 'no-store'); res.json({challengeId: crypto.randomBytes(32).toString('base64url')});
  }
});

app.post('/api/auth/phone/verify', async (req: Request, res: Response) => {
  const {challengeId, code} = req.body ?? {};
  if (typeof challengeId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challengeId) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    res.status(400).json({error: 'Проверьте код и повторите попытку.'}); return;
  }
  try {
    const identity = await getSmsLogin().verify(challengeId, code);
    if (!identity) { res.status(401).json({error: 'Код неверен или срок его действия истёк.'}); return; }
    const clientId = `crm:${identity.accountId}:${identity.contactId}`;
    const snapshot = await sessionAuthority.current(identity.accountId, identity.contactId, true);
    const phoneMethods = snapshot?.contactMethods.filter(method => method.startsWith('PHONE:')) ?? [];
    if (!snapshot || snapshot.phone !== identity.destination || !phoneMethods.includes(`PHONE:${identity.destination}`)) {
      res.status(401).json({error: 'Данные для входа изменились. Запросите новый код.'}); return;
    }
    const session = signSessionToken(clientId, snapshot);
    res.setHeader('Cache-Control', 'no-store');
    res.cookie(SESSION_COOKIE, session.token, {...getSessionCookieOptions(req), maxAge: SESSION_TTL_MS});
    res.json({expiresAt: session.expiresAt, cacheScope: sessionCacheScope(clientId)});
  } catch { res.status(503).json({error: 'Не удалось проверить код. Попробуйте позже.'}); }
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
      console.warn('Email login request rate limited');
      res.status(429).json({error: 'Слишком много запросов. Попробуйте позже.'});
      return;
    }
    const code = error instanceof Error && ['CRM_NOT_CONFIGURED', 'CRM_UNAVAILABLE', 'MAIL_NOT_CONFIGURED', 'MAIL_DELIVERY_FAILED'].includes(error.message) ? error.message : 'UNAVAILABLE';
    res.locals['diagnosticReason'] = code;
    console.warn('Email login request failed:', code);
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
    const clientId = `crm:${identity.accountId}:${identity.contactId}`;
    const snapshot = await sessionAuthority.current(identity.accountId, identity.contactId, true);
    if (!snapshot || snapshot.email !== identity.destination) { res.status(401).json({error: 'Данные для входа изменились. Запросите новый код.'}); return; }
    const session = signSessionToken(clientId, snapshot);
    res.setHeader('Cache-Control', 'no-store');
    res.cookie(SESSION_COOKIE, session.token, {...getSessionCookieOptions(req), maxAge: SESSION_TTL_MS});
    res.json({expiresAt: session.expiresAt, cacheScope: sessionCacheScope(clientId)});
  } catch {
    res.status(503).json({error: 'Не удалось проверить код. Попробуйте позже.'});
  }
});

function customerIdentity(req: AuthenticatedRequest): RegExpExecArray | null {
  return /^crm:([1-9]\d*):([1-9]\d*)$/.exec(req.portalSession?.clientId ?? '');
}
function profileChallengeIdentity(req: AuthenticatedRequest, email: string): string {
  const tokenHash = crypto.createHash('sha256').update(req.portalSessionToken ?? '').digest('hex');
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
async function ensurePhoneAvailable(phone: string, allowedContact?: string): Promise<void> {
  const url = new URL('https://vibecode.bitrix24.tech/v1/contacts');
  url.searchParams.set('filter[phone]', phone); url.searchParams.set('select', 'id'); url.searchParams.set('limit', '3');
  const response = await fetch(url, {headers: {'X-Api-Key': process.env['VIBE_API_KEY'] ?? '', 'X-Crm-Api': 'v2'}, signal: AbortSignal.timeout(15000), redirect: 'error'});
  if (!response.ok) throw new Error('CRM_UNAVAILABLE');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('success' in result) || result.success !== true || !('data' in result) || !Array.isArray(result.data) || !('meta' in result) || !result.meta || typeof result.meta !== 'object' || !('hasMore' in result.meta) || result.meta.hasMore !== false) throw new Error('CRM_UNAVAILABLE');
  if (allowedContact ? result.data.length !== 1 || String(result.data[0]?.id) !== allowedContact : result.data.length !== 0) throw new Error('PHONE_UNAVAILABLE');
}
const phoneCompletionJobs = new Map<string, Promise<AuthoritySnapshot>>();
function completeVerifiedPhoneChange(operationId: string): Promise<AuthoritySnapshot> {
  const existing = phoneCompletionJobs.get(operationId);
  if (existing) return existing;
  const job = (async () => {
    const pending = phoneChangeStore?.get(operationId);
    if (!pending || pending.state !== 'verified' || !pending.crmValueId || !pending.previousPhone || !pending.expectedBinding || !pending.sessionHash) throw new Error('PHONE_CHANGE_CRM_CONFLICT');
    const clientId = `crm:${pending.accountId}:${pending.contactId}`;
    sessionAuthority.invalidate();
    const current = await sessionAuthority.current(pending.accountId, pending.contactId, true);
    if (!current || !authorityWithPendingPhone(current, pending, pending.accountId, pending.contactId, pending.sessionHash, pending.expectedBinding, snapshot => sessionAuthority.binding(clientId, snapshot), Date.now())) throw new Error('PHONE_CHANGE_CRM_CONFLICT');
    const runtime = await getPhoneChangeRuntime();
    const phones = await runtime.crm.phones(pending.contactId);
    if (!phones.some(item => item.id === pending.crmValueId && item.value === pending.phone && item.valueTypeId === pending.valueTypeId)) throw new Error('PHONE_CHANGE_CRM_CONFLICT');
    await ensurePhoneAvailable(pending.phone, pending.contactId);
    await finishPhoneChange(process.env['VIBE_API_KEY'] ?? '', pending.accountId, pending.contactId, pending.previousPhone, pending.phone);
    sessionAuthority.invalidate();
    const result = await sessionAuthority.current(pending.accountId, pending.contactId, true);
    if (!result || result.phone !== pending.phone || !result.contactMethods.includes(`PHONE:${pending.phone}`) || !authorityWithPendingPhone(result, pending, pending.accountId, pending.contactId, pending.sessionHash, pending.expectedBinding, snapshot => sessionAuthority.binding(clientId, snapshot), Date.now())) throw new Error('PHONE_CHANGE_CRM_OUTCOME_UNKNOWN');
    contractViewTickets.revokeForClient(clientId);
    customerCache.invalidateProfile(pending.accountId, pending.contactId);
    phoneChangeStore!.remove(operationId);
    return result;
  })();
  phoneCompletionJobs.set(operationId, job);
  void job.finally(() => { if (phoneCompletionJobs.get(operationId) === job) phoneCompletionJobs.delete(operationId); }).catch(() => undefined);
  return job;
}

app.get('/api/customer/profile/avatar', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  try {
    const avatar = await customerCache.getAvatar(
      identity[1],
      identity[2],
      () => readCustomerAvatar(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2]),
    );
    res.setHeader('Vary', 'Cookie, Authorization');
    if (!avatar) {
      res.setHeader('Cache-Control', 'private, no-cache');
      res.status(204).end();
      return;
    }
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('ETag', avatar.etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (matchesIfNoneMatch(req.headers['if-none-match'], avatar.etag)) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', avatar.type);
    res.send(avatar.bytes);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({error: 'Не удалось загрузить фото.'});
  }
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

app.post('/api/customer/profile/phone-code', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req), raw: unknown = req.body?.phone;
  const phone = typeof raw === 'string' ? normalizeLoginPhone(raw) : null;
  if (!identity) { res.status(403).end(); return; }
  if (!phone) { res.status(400).json({error: 'Укажите корректный телефон.'}); return; }
  try {
    const profile = await readCustomerProfile(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2]);
    const previousPhone = normalizeLoginPhone(profile.phone);
    if (!previousPhone || previousPhone === phone) { res.status(400).json({error: 'Укажите новый номер телефона.'}); return; }
    await ensurePhoneAvailable(phone);
    const runtime = await getPhoneChangeRuntime();
    const expectedBinding = activeSessions.binding(req.portalSessionToken!, sessionAuthority.subject(req.portalSession!.clientId));
    if (!expectedBinding) throw new Error('PHONE_CHANGE_SESSION_INVALID');
    const result = await runtime.start.request({accountId: identity[1], contactId: identity[2], phone, previousPhone, expectedBinding, sessionHash: crypto.createHash('sha256').update(req.portalSessionToken!).digest('hex'), ip: req.socket.remoteAddress ?? 'unknown'});
    sessionAuthority.invalidate();
    res.setHeader('Cache-Control', 'no-store'); res.json(result);
  } catch (error) {
    sessionAuthority.invalidate();
    if (error instanceof Error && ['PHONE_UNAVAILABLE', 'PHONE_CHANGE_ALREADY_PENDING', 'PHONE_CHANGE_ALREADY_EXISTS'].includes(error.message)) { res.status(409).json({error: 'Номер уже используется или ожидает подтверждения.'}); return; }
    if (error instanceof Error && error.message === 'RATE_LIMITED') { res.status(429).json({error: 'Слишком много запросов. Попробуйте позже.'}); return; }
    res.status(503).json({error: 'Не удалось отправить код. Попробуйте позже.'});
  }
});

app.post('/api/customer/profile/phone-confirm', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req); const {operationId, challengeId, code} = req.body ?? {};
  if (!identity) { res.status(403).end(); return; }
  if (typeof operationId !== 'string' || typeof challengeId !== 'string' || typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(operationId) || !/^[A-Za-z0-9_-]{43}$/.test(challengeId) || !/^\d{6}$/.test(code)) { res.status(400).json({error: 'Проверьте код и повторите попытку.'}); return; }
  try {
    if (!phoneChangeStore) throw new Error('PHONE_CHANGE_STORAGE_NOT_CONFIGURED');
    const sessionHash = crypto.createHash('sha256').update(req.portalSessionToken!).digest('hex');
    const runtime = await getPhoneChangeRuntime();
    let pending = phoneChangeStore.get(operationId);
    if (!pending || pending.accountId !== identity[1] || pending.contactId !== identity[2] || pending.sessionHash !== sessionHash) { res.status(400).json({error: 'Запрос подтверждения не найден.'}); return; }
    if (pending.state === 'added' && !runtime.start.verify(operationId, challengeId, code, sessionHash)) { res.status(400).json({error: 'Код неверен или срок его действия истёк.'}); return; }
    pending = phoneChangeStore.get(operationId);
    if (!pending || pending.state !== 'verified' || !pending.crmValueId || !pending.previousPhone) throw new Error('PHONE_CHANGE_CRM_CONFLICT');
    const snapshot = await completeVerifiedPhoneChange(operationId);
    const replacement = signSessionToken(req.portalSession!.clientId, snapshot);
    activeSessions.deleteSubjectExceptBinding(sessionAuthority.subject(req.portalSession!.clientId), sessionAuthority.binding(req.portalSession!.clientId, snapshot));
    res.cookie(SESSION_COOKIE, replacement.token, {...getSessionCookieOptions(req), maxAge: SESSION_TTL_MS});
    res.setHeader('Cache-Control', 'no-store'); res.json({phone: pending.phone, sessionRenewed: true});
  } catch {
    sessionAuthority.invalidate();
    res.status(503).json({error: 'Не удалось подтвердить сохранение. Попробуйте ещё раз.'});
  }
});

app.post('/api/customer/profile/phone-cancel', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req), operationId: unknown = req.body?.operationId;
  if (!identity) { res.status(403).end(); return; }
  if (typeof operationId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(operationId)) { res.status(400).end(); return; }
  try {
    const pending = phoneChangeStore?.get(operationId);
    if (!pending || pending.accountId !== identity[1] || pending.contactId !== identity[2]) { res.status(404).end(); return; }
    const runtime = await getPhoneChangeRuntime();
    const cancelled = await runtime.start.cancel(operationId, crypto.createHash('sha256').update(req.portalSessionToken!).digest('hex'));
    sessionAuthority.invalidate();
    if (!cancelled) { res.status(404).end(); return; }
    res.setHeader('Cache-Control', 'no-store'); res.status(204).end();
  } catch { sessionAuthority.invalidate(); res.status(503).json({error: 'Не удалось отменить запрос. Попробуйте позже.'}); }
});

app.put('/api/customer/profile', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req); if (!identity) { res.status(403).end(); return; }
  const {fullName, phone, email, avatar, challengeId, code} = req.body ?? {};
  if (typeof fullName !== 'string' || !fullName.trim() || fullName.trim().length > 120 || typeof phone !== 'string' || !phone.trim() || phone.trim().length > 32 || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || (avatar !== undefined && avatar !== null && (typeof avatar !== 'string' || avatar.length > 400030))) { res.status(400).json({error: 'Проверьте данные профиля.'}); return; }
  try {
    const key = process.env['VIBE_API_KEY'] ?? '';
    const current = await readCustomerProfile(key, identity[1], identity[2]);
    const canonicalPhone = (value: string) => normalizeLoginPhone(value) ?? value.trim();
    if (canonicalPhone(phone) !== canonicalPhone(current.phone)) {
      res.status(400).json({error: 'Для изменения телефона обратитесь к вашему менеджеру.'}); return;
    }
    const emailChanged = email.trim().toLowerCase() !== current.email.toLowerCase();
    if (emailChanged) {
      await ensureEmailAvailable(email);
      if (typeof challengeId !== 'string' || typeof code !== 'string' || profileEmailChallenges.verify(challengeId, code) !== profileChallengeIdentity(req, email)) { res.status(400).json({error: 'Подтвердите новый email действующим кодом.'}); return; }
    }
    await updateCustomerProfile(key, identity[1], identity[2], {fullName, phone, avatar, ...(emailChanged ? {email: email.trim()} : {})});
    customerCache.invalidateProfile(identity[1], identity[2]);
    if (emailChanged) {
      activeSessions.deleteSubject(sessionAuthority.subject(req.portalSession!.clientId));
      sessionAuthority.invalidate();
      contractViewTickets.revokeForClient(req.portalSession!.clientId);
      const snapshot = await sessionAuthority.current(identity[1], identity[2], true);
      if (!snapshot || snapshot.email !== email.trim().toLowerCase()) { res.status(401).json({error: 'Войдите снова с новым email.'}); return; }
      const replacement = signSessionToken(req.portalSession!.clientId, snapshot);
      res.cookie(SESSION_COOKIE, replacement.token, {...getSessionCookieOptions(req), maxAge: SESSION_TTL_MS});
    }
    const profile = await readCustomerProfile(key, identity[1], identity[2]);
    res.setHeader('Cache-Control', 'no-store'); res.json({fullName: profile.fullName, phone: profile.phone, email: profile.email, sessionRenewed: emailChanged});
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
    const overview = await customerCache.getOverview(
      identity[1],
      identity[2],
      () => loadCustomerOverview(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2]),
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(overview);
  } catch (error) {
    res.locals['diagnosticReason'] = error instanceof Error && /^CRM_[A-Z0-9_]{1,60}$/.test(error.message) ? error.message : error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'upstream_timeout' : 'overview_load_failed';
    res.status(503).json({error: 'Не удалось безопасно загрузить данные из CRM. Попробуйте позже или обратитесь к менеджеру.'});
  }
});

app.get('/api/customer/bookings/:id/cover', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  const bookingId = String(req.params['id']);
  try {
    const key = process.env['VIBE_API_KEY'] ?? '';
    const cover = await customerCache.getCover(identity[1], identity[2], bookingId, () =>
      customerCovers.getCover(key, identity[1], identity[2], bookingId, () =>
        customerCache.getOverview(identity[1], identity[2], () =>
          loadCustomerOverview(key, identity[1], identity[2]),
        ),
      ),
    );
    res.setHeader('Vary', 'Cookie, Authorization');
    if (!cover) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(204).end();
      return;
    }
    res.setHeader('Cache-Control', 'private, max-age=86400, stale-while-revalidate=604800');
    res.setHeader('ETag', cover.etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (matchesIfNoneMatch(req.headers['if-none-match'], cover.etag)) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', cover.type);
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
  const bookingId = String(req.params['id']);
  try {
    const key = process.env['VIBE_API_KEY'] ?? '';
    const detail = await customerCache.getBookingDetail(identity[1], identity[2], bookingId, () =>
      loadCustomerBookingDetail(key, identity[1], identity[2], bookingId, fetch, {
        loadOverview: () =>
          customerCache.getOverview(identity[1], identity[2], () =>
            loadCustomerOverview(key, identity[1], identity[2]),
          ),
        loadServiceCategories: (fetcher) => customerCache.getServiceCategories(fetcher),
        batchRelated: true,
      }),
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(detail);
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).json({error: 'Бронирование не найдено.'}); return; }
    res.locals['diagnosticReason'] = error instanceof Error && /^[A-Z][A-Z0-9_]{1,60}$/.test(error.message) ? error.message : error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'upstream_timeout' : 'booking_load_failed';
    res.status(503).json({error: 'Не удалось загрузить информацию о туре.'});
  }
});

app.get('/api/customer/bookings/:id/chat/messages', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  const chat = await getOpenLineService();
  if (!chat) { res.status(503).json({error: 'Чат пока не подключён.'}); return; }
  if (!await chat.chat.ready()) { res.status(503).json({error: 'Чат пока не подключён.'}); return; }
  try {
    const who = {accountId: identity[1], contactId: identity[2]}, bookingId = String(req.params['id']);
    res.json(await chat.chat.snapshot(who, bookingId));
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).end(); return; }
    res.status(503).json({error: 'Не удалось загрузить переписку.'});
  }
});

app.get('/api/customer/bookings/:id/chat/stream', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store, no-transform');
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  const sessionToken = req.portalSessionToken ?? '';
  const chat = await getOpenLineService();
  if (!chat) { res.status(503).json({error: 'Чат пока не подключён.'}); return; }
  if (!await chat.chat.ready()) { res.status(503).json({error: 'Чат пока не подключён.'}); return; }
  const who = {accountId: identity[1], contactId: identity[2]}, bookingId = String(req.params['id']);
  let externalId: string;
  try {
    externalId = await chat.chat.verifyAccess(who, bookingId);
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).end(); return; }
    res.status(503).json({error: 'Не удалось подключить обновления чата.'});
    return;
  }

  let closed = false;
  let lastPayload = '';
  let syncTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let unsubscribe: (() => void) | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    if (!res.writableEnded) res.end();
  };

  let pushPending = false;
  const pushSync = async (force = false) => {
    if (closed || res.writableEnded) return;
    if (!verifySessionToken(sessionToken)) { cleanup(); return; }
    if (pushPending) return;
    pushPending = true;
    try {
      const authority = await checkSessionAuthority(sessionToken);
      if (closed || res.writableEnded) return;
      if (authority !== 'valid') {
        if (authority === 'invalid') res.write('event: session-expired\ndata: {}\n\n');
        cleanup();
        return;
      }
      await chat.chat.verifyAccess(who, bookingId);
      if (closed || res.writableEnded || !verifySessionToken(sessionToken)) { cleanup(); return; }
      const serialized = JSON.stringify(chat.chat.readCachedSnapshot(who, bookingId));
      if (!force && serialized === lastPayload) return;
      lastPayload = serialized;
      res.write(`event: sync\ndata: ${serialized}\n\n`);
    } catch { cleanup(); }
    finally { pushPending = false; }
  };

  unsubscribe = chat.chat.subscribe(externalId, () => { void pushSync(false); });
  if (!unsubscribe) { res.status(503).json({error: 'Превышен лимит активных подключений чата.'}); return; }

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('error', cleanup);

  void pushSync(true);
  chat.chat.triggerReconcile(externalId);
  chat.chat.triggerManagerRefresh(externalId);

  // Check the manager assignment independently of messages while the chat is open.
  // The service deduplicates requests and caches profiles and photos.
  syncTimer = setInterval(() => {
    void pushSync(false);
    chat.chat.triggerManagerRefresh(externalId);
  }, 3_000);
  // Keepalive ping, session validity enforcement, and Bitrix history fallback recovery.
  heartbeatTimer = setInterval(() => {
    if (closed || res.writableEnded) return;
    if (!verifySessionToken(sessionToken)) { cleanup(); return; }
    try {
      res.write(': keepalive\n\n');
      chat.chat.triggerReconcile(externalId);
      chat.chat.triggerManagerRefresh(externalId);
    } catch { cleanup(); }
  }, 10_000);
});

app.post('/api/customer/bookings/:id/chat/messages', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  const chat = await getOpenLineService();
  if (!chat) { res.status(503).json({error: 'Чат пока не подключён.'}); return; }
  if (!req.body || typeof req.body.text !== 'string' || typeof req.body.requestId !== 'string') { res.status(400).end(); return; }
  try {
    const values = req.body.attachments ?? (req.body.attachment ? [req.body.attachment] : []);
    if (!Array.isArray(values) || values.length > 5) throw new Error('INVALID_ATTACHMENT');
    const attachments = values.map(parseChatAttachment);
    const result = await chat.chat.send({accountId: identity[1], contactId: identity[2]}, String(req.params['id']), req.body.requestId, req.body.text, attachments);
    res.status(result.status === 'uncertain' || result.status === 'sending' ? 202 : 200).json(result);
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).end(); return; }
    if (error instanceof Error && (error.message === 'INVALID_MESSAGE' || error.message === 'INVALID_ATTACHMENT')) { res.status(400).end(); return; }
    if (error instanceof Error && error.message === 'IDEMPOTENCY_CONFLICT') { res.status(409).end(); return; }
    console.warn('Chat send failed before delivery', error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'UNKNOWN');
    res.status(503).json({error: 'Не удалось отправить сообщение.'});
  }
});

app.post('/api/customer/bookings/:id/chat/read', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const identity = customerIdentity(req), ids: unknown = req.body?.ids;
  if (!identity) { res.status(403).end(); return; }
  if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string')) { res.status(400).end(); return; }
  const runtime = await getOpenLineService();
  if (!runtime) { res.status(503).end(); return; }
  try { await runtime.chat.markVisible({accountId: identity[1], contactId: identity[2]}, String(req.params['id']), ids); res.status(204).end(); }
  catch (error) { res.status(error instanceof Error && error.message === 'NOT_FOUND' ? 404 : error instanceof Error && error.message === 'INVALID_MESSAGE' ? 400 : 503).end(); }
});

function sendChatFile(res: Response, file: {name: string; type: string; bytes: Buffer} | null): void {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  if (!file) { res.status(404).end(); return; }
  res.setHeader('Content-Disposition', `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
  res.type(file.type).send(file.bytes);
}
app.get('/api/customer/bookings/:id/chat/files/:fileId', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  const identity = customerIdentity(req), runtime = await getOpenLineService();
  if (!identity || !runtime) { res.status(404).end(); return; }
  try { sendChatFile(res, await runtime.chat.attachment({accountId: identity[1], contactId: identity[2]}, String(req.params['id']), String(req.params['fileId']))); }
  catch (error) {
    if (error instanceof Error && error.message === 'CHAT_FILE_TOO_LARGE') { res.status(413).json({error: 'Файл слишком большой для скачивания.'}); return; }
    if (error instanceof Error && error.message === 'CHAT_FILE_UNAVAILABLE') { res.status(503).json({error: 'Файл временно недоступен.'}); return; }
    res.status(404).end();
  }
});
app.get('/api/openline/file/:id/:expires/:signature', async (req: Request, res: Response) => {
  const runtime = await getOpenLineService();
  if (!runtime) { res.status(404).end(); return; }
  sendChatFile(res, runtime.chat.deliveryAttachment(String(req.params['id']), String(req.params['expires']), String(req.params['signature'])));
});

app.get('/api/openline/avatar/:id/:expires/:signature', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const runtime = await getOpenLineService();
  if (!runtime) { res.status(404).end(); return; }
  try {
    const avatar = await runtime.chat.avatar(String(req.params['id']), String(req.params['expires']), String(req.params['signature']));
    if (!avatar) { res.status(404).end(); return; }
    res.type(avatar.type).send(avatar.bytes);
  } catch { res.status(503).end(); }
});

// Bitrix24 sends application/x-www-form-urlencoded events; authentication is inside the event body.
app.post('/api/openline/events', express.urlencoded({extended: true, limit: '64kb', parameterLimit: 1000}), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const chat = await getOpenLineService();
  if (!chat) { res.status(503).end(); return; }
  try { chat.chat.receive(req.body); res.status(200).end(); }
  catch (error) {
    if (error instanceof Error && error.message === 'INVALID_EVENT') { res.status(403).end(); return; }
    res.status(503).end();
  }
});

// Disabled by default. The random path is a temporary bearer secret: do not log it.
app.post('/api/openline/oauth/bootstrap/:secret', express.urlencoded({extended: true, limit: '64kb', parameterLimit: 1000}), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const env = process.env, dbPath = env['OPENLINE_DB_PATH'] ?? '', deadline = Number(env['OPENLINE_BOOTSTRAP_DEADLINE']);
  const encryptionKey = env['OPENLINE_OAUTH_ENCRYPTION_KEY'] ?? '', clientId = env['OPENLINE_BITRIX_CLIENT_ID'] ?? '', clientSecret = env['OPENLINE_BITRIX_CLIENT_SECRET'] ?? '';
  if (env['OPENLINE_BOOTSTRAP_ENABLED'] !== 'true' || env['OPENLINE_OAUTH_MODE'] !== 'managed' || !isAbsolute(dbPath) || resolve(dbPath).startsWith(resolve('public') + sep) || resolve(dbPath).startsWith(resolve('dist/app/browser') + sep) || !clientId || !clientSecret || !encryptionKey || !env['VIBE_API_KEY'] || !env['VIBECODE_API_KEY']) { res.status(404).end(); return; }
  console.info('OpenLine installation callback received');
  try {
    const installation = await verifyBootstrapInstallation(req.body, String(req.params['secret']), env['OPENLINE_BOOTSTRAP_SECRET'] ?? '', deadline, clientId);
    if (!await validateVibeOAuthKey(env['VIBECODE_API_KEY']) || !await validateVibeAppClient(env['VIBECODE_API_KEY'], env['VIBE_API_KEY'], clientId)) { res.status(503).end(); return; }
    const {OpenLineStore} = await import('./server/openline-store');
    const store = new OpenLineStore(dbPath);
    try {
      const oauth = new OpenLineOAuthProvider(store, {clientId, clientSecret, encryptionKey, memberId: installation.tokens.memberId});
      if (!oauth.initializeBootstrap(installation)) { console.warn('OpenLine installation callback already processed'); res.status(409).end(); return; }
      console.info('OpenLine installation credentials saved');
      res.status(200).end();
    } finally { store.close(); }
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const invalid = ['INVALID_INSTALL_EVENT', 'INVALID_BOOTSTRAP_SECRET', 'INVALID_BOOTSTRAP_DEADLINE'].includes(code);
    console.warn('OpenLine installation callback failed:', invalid ? code : 'INSTALLATION_UNAVAILABLE');
    if (invalid) { res.status(403).end(); return; }
    res.status(503).end();
  }
});

// Installation events are authenticated before a token pair is stored; existing credentials are never overwritten.
app.post('/api/openline/oauth/install', express.urlencoded({extended: true, limit: '64kb', parameterLimit: 1000}), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const runtime = await getOpenLineService();
  if (!runtime?.oauth) { res.status(503).end(); return; }
  try {
    const tokens = parseOAuthInstallation(req.body, runtime.applicationToken, runtime.memberId);
    if (!await verifyInstallationAccess(tokens.accessToken, process.env['OPENLINE_BITRIX_CLIENT_ID'] ?? '')) { res.status(403).end(); return; }
    runtime.oauth.initialize(tokens);
    res.status(200).end();
  } catch (error) {
    if (error instanceof Error && error.message === 'INVALID_INSTALL_EVENT') { res.status(403).end(); return; }
    res.status(503).end();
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
  const sessionKey = crypto.createHash('sha256').update(req.portalSessionToken!).digest('hex');
  const ticket = contractViewTickets.begin(req.portalSession!.clientId, requestedToken, Date.now(), sessionKey, String(req.params['id']));
  try {
    const pdf = await createCustomerContractPdf(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2], String(req.params['id']));
    const authority = await checkSessionAuthority(req.portalSessionToken!, true);
    if (authority !== 'valid') {
      contractViewTickets.revokeForClient(req.portalSession!.clientId);
      res.status(authority === 'invalid' ? 401 : 503).end(); return;
    }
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

app.get('/api/customer/contracts/:token/status', requireClientSession, (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const ticket = String(req.params['token'] ?? '');
  const key = crypto.createHash('sha256').update(req.portalSessionToken!).digest('hex');
  if (!contractViewTickets.belongsTo(ticket, req.portalSession!.clientId, key)) { res.json({status: 'missing'}); return; }
  res.json(contractViewTickets.getStatus(ticket));
});

app.get('/api/customer/contracts/:token', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const ticket = String(req.params['token'] ?? '');
  const key = crypto.createHash('sha256').update(req.portalSessionToken!).digest('hex');
  const bookingId = contractViewTickets.bookingFor(ticket, req.portalSession!.clientId, key);
  const pdf = bookingId ? contractViewTickets.read(ticket) : null;
  if (!pdf) {
    res.status(404).type('text/plain; charset=utf-8').send('Ссылка на договор истекла. Откройте договор заново из личного кабинета.');
    return;
  }
  try {
    const identity = customerIdentity(req)!;
    const overview = await loadCustomerOverview(process.env['VIBE_API_KEY'] ?? '', identity[1], identity[2]);
    if (!overview.bookings.some(booking => booking.id === bookingId) || !verifySessionToken(req.portalSessionToken!)) { res.status(404).end(); return; }
  } catch { res.status(503).end(); return; }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="contract.pdf"');
  res.send(pdf);
});

app.get('/api/customer/bookings/:id/payment-data', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  const bookingId = String(req.params['id']);
  try {
    const data = await customerCache.getPaymentData(identity[1], identity[2], bookingId, () =>
      getCustomerPaymentService().getPaymentData(
        {accountId: identity[1], contactId: identity[2]},
        bookingId,
      ),
    );
    res.json(data);
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') { res.status(404).end(); return; }
    res.status(503).json({error: 'Не удалось загрузить данные для оплаты.'});
  }
});

app.post('/api/customer/bookings/:id/payment-link', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  const body = req.body as Record<string, unknown> | undefined;
  const amount = typeof body?.['amount'] === 'number'
    ? body['amount']
    : typeof body?.['amount'] === 'string'
      ? Number(body['amount'].replace(/[\s\u00A0\u202F]/g, '').replace(',', '.'))
      : NaN;
  const method = body?.['method'];
  const payerEmail = typeof body?.['payerEmail'] === 'string' ? body['payerEmail'] : undefined;
  if ((method !== 'sbp' && method !== 'card') || !Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({error: 'Укажите корректную сумму и способ оплаты.'});
    return;
  }
  const forwardedFor = req.get('cf-connecting-ip') || req.get('x-forwarded-for')?.split(',')[0]?.trim() || req.ip || '';
  const refererUrl = req.get('referer') ?? '';
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.protocol;
  const hostHeader = req.get('host') ?? '';
  const requestOrigin = hostHeader ? `${forwardedProto}://${hostHeader}` : '';
  try {
    const result = await getCustomerPaymentService().createPaymentLink(
      {accountId: identity[1], contactId: identity[2]},
      String(req.params['id']),
      {amount, method, payerEmail, refererUrl, requestOrigin, clientIp: forwardedFor},
    );
    res.json(result);
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN';
    if (code === 'NOT_FOUND') { res.status(404).json({error: 'Бронирование не найдено.'}); return; }
    if (code === 'INVALID_PAYMENT_AMOUNT') { res.status(400).json({error: 'Сумма оплаты должна быть больше 0 и не превышать остаток по бронированию.'}); return; }
    if (code === 'INVALID_PAYMENT_EMAIL') { res.status(400).json({error: 'Укажите корректный e-mail для получения чека.'}); return; }
    if (code === 'UNSUPPORTED_CURRENCY') { res.status(400).json({error: 'Онлайн-оплата доступна только для бронирований в рублях.'}); return; }
    if (code === 'BOOKING_ALREADY_PAID') { res.status(409).json({error: 'Бронирование уже полностью оплачено.'}); return; }
    if (code === 'PAYMENT_GATEWAY_NOT_CONFIGURED') { res.status(503).json({error: 'Платёжный шлюз пока не настроен на сервере. Обратитесь к менеджеру.'}); return; }
    res.status(503).json({error: 'Не удалось сформировать ссылку на оплату. Попробуйте ещё раз или обратитесь к менеджеру.'});
  }
});

app.get('/api/customer/payments/status', requireClientSession, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const identity = customerIdentity(req);
  if (!identity) { res.status(403).end(); return; }
  const orderId = typeof req.query['orderId'] === 'string'
    ? req.query['orderId']
    : typeof req.query['mdOrder'] === 'string'
      ? req.query['mdOrder']
      : undefined;
  const bookingId = typeof req.query['bookingId'] === 'string' ? req.query['bookingId'] : undefined;
  try {
    const status = await getCustomerPaymentService().getPaymentStatus(
      {accountId: identity[1], contactId: identity[2]},
      {orderId, bookingId},
    );
    if (status.status !== 'pending') {
      customerCache.invalidateAccountFinancials(identity[1], identity[2]);
    }
    res.json(status);
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN';
    if (code === 'INVALID_PAYMENT_QUERY') { res.status(400).json({error: 'Некорректные параметры проверки оплаты.'}); return; }
    if (code === 'PAYMENT_NOT_FOUND') { res.status(404).json({error: 'Запись о платеже не найдена.'}); return; }
    res.status(503).json({error: 'Не удалось проверить статус оплаты. Попробуйте обновить через несколько секунд.'});
  }
});

const handleAlfaCallbackRoute = (req: Request, res: Response): void => {
  res.setHeader('Cache-Control', 'no-store');
  const source: Record<string, unknown> =
    req.method === 'GET'
      ? (req.query as Record<string, unknown>)
      : isObjectBody(req.body) && Object.keys(req.body).length > 0
        ? req.body
        : (req.query as Record<string, unknown>);
  try {
    const result = getCustomerPaymentService().handleAlfaBankCallback(source);
    if (!result.duplicate) customerCache.invalidateAllFinancials();
    res.status(200).type('text/plain; charset=utf-8').send('OK');
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN';
    if (code === 'CALLBACK_NOT_CONFIGURED') { res.status(503).end(); return; }
    if (code === 'INVALID_CALLBACK_SIGNATURE') { res.status(403).end(); return; }
    res.status(400).end();
  }
};

function isObjectBody(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

app.post('/api/payments/callbacks/alfabank', handleAlfaCallbackRoute);
app.get('/api/payments/callbacks/alfabank', handleAlfaCallbackRoute);

app.post('/api/payments/callbacks/paykeeper', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const source: Record<string, unknown> = isObjectBody(req.body) ? req.body : {};
  try {
    const result = getCustomerPaymentService().handlePayKeeperCallback(source);
    if (!result.duplicate) customerCache.invalidateAllFinancials();
    res.status(200).type('text/plain; charset=utf-8').send(result.reply);
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN';
    if (code === 'CALLBACK_NOT_CONFIGURED') { res.status(503).end(); return; }
    if (code === 'INVALID_CALLBACK_SIGNATURE') { res.status(403).end(); return; }
    res.status(400).end();
  }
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

// Unknown API routes must not fall through to the Angular application.
app.use('/api', (_req: Request, res: Response) => { res.status(404).json({error: 'Маршрут не найден.'}); });

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    setHeaders: (res, path) => {
      if (
        path.endsWith('/sw.js') ||
        path.endsWith('/manifest.webmanifest') ||
        path.endsWith('/offline.html') ||
        path.endsWith('/theme-init.js') ||
        path.endsWith('/contract-viewer.html') ||
        path.endsWith('/contract-viewer.mjs') ||
        path.endsWith('/presentation.html') ||
        path.endsWith('/megapolus-presentation-static.zip')
      ) {
        res.setHeader('Cache-Control', 'no-cache');
      }
      if (path.endsWith('/megapolus-presentation-static.zip')) {
        res.setHeader('Content-Disposition', 'attachment; filename="megapolus-presentation-static.zip"');
      }
    },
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
