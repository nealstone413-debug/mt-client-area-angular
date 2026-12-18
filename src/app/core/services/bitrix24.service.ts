import {HttpClient, HttpHeaders, HttpParams} from '@angular/common/http';
import {Injectable, computed, inject, signal} from '@angular/core';
import {Observable, catchError, finalize, firstValueFrom, of, shareReplay, switchMap, tap, throwError} from 'rxjs';
import {clearCustomerSwrSnapshot} from '../customer-swr-cache';
import type {CustomerBookingDetail} from '../../../shared/customer-detail.models';
import type {CustomerChatMessage} from '../../../shared/customer-chat.models';
import type {
  CreateCustomerPaymentLinkRequest,
  CreateCustomerPaymentLinkResponse,
  CustomerPaymentData,
  CustomerPaymentStatusResponse,
} from '../../../shared/customer-payment.models';
import type {
  AuthSessionResponse,
  BitrixConnectionStatus,
  CreatePaymentRequest,
  CreatePaymentResponse,
  DashboardBookingData,
  Payment,
  PaymentFilterParams,
  SendMessageRequest,
  SendMessageResponse,
  Tour,
  TourFilterParams,
  User,
} from '../models/bitrix.models';

export interface BitrixSessionCredentials {
  demo?: boolean;
}

/**
 * Angular service for connecting to the Bitrix24 CRM API via the authenticated server-side
 * VibeCode proxy. Credentials (VIBECODE_API_KEY) remain strictly on the server; client
 * requests authenticate with a server-signed Bearer session token.
 */
@Injectable({providedIn: 'root'})
export class Bitrix24Service {
  private readonly http = inject(HttpClient);

  private readonly sessionToken = signal<string | null>(null);
  readonly sessionCacheScope = signal<string | null>(null);
  private readonly cookieSession = 'cookie-session';
  private readonly coverRequests = new Map<string, Promise<string | null>>();
  private readonly coverUrls = new Set<string>();
  private coverSession = 0;

  private readonly bookingCacheTtlMs = 30_000;
  private readonly paymentDataCacheTtlMs = 20_000;
  private cacheEpoch = 0;
  private inFlightOverview: Observable<{profile: {fullName: string; email: string; phone: string}; bookings: {id: string; title: string; endDate?: string | null}[]}> | null = null;
  private readonly bookingCache = new Map<string, {value: CustomerBookingDetail; expiresAt: number}>();
  private readonly inFlightBookings = new Map<string, Observable<CustomerBookingDetail>>();
  private readonly paymentDataCache = new Map<string, {value: CustomerPaymentData; expiresAt: number}>();
  private readonly inFlightPaymentData = new Map<string, Observable<CustomerPaymentData>>();

  readonly connectionStatus = signal<BitrixConnectionStatus | null>(null);
  readonly isAuthenticated = computed(() => this.sessionToken() !== null);

  private restoreSession(): string | null {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      const value = JSON.parse(sessionStorage.getItem('megapolus.session') ?? 'null');
      if (typeof value?.token === 'string' && Date.parse(value.expiresAt) > Date.now()) return value.token;
      sessionStorage.removeItem('megapolus.session');
    } catch { /* Storage may be unavailable in private browsing. */ }
    return null;
  }

  private saveCookieSession(cacheScope?: string): void {
    this.sessionToken.set(this.cookieSession);
    this.sessionCacheScope.set(typeof cacheScope === 'string' && cacheScope ? cacheScope : null);
    try { sessionStorage.removeItem('megapolus.session'); } catch { /* Storage may be unavailable. */ }
  }

  restoreAuthenticatedSession(): Observable<boolean> {
    const legacy = this.restoreSession();
    const request = legacy
      ? this.http.post<{expiresAt: string; cacheScope?: string}>('/api/auth/upgrade', {}, {headers: new HttpHeaders({Authorization: `Bearer ${legacy}`})}).pipe(
          catchError(() => this.http.get<{expiresAt: string; cacheScope?: string}>('/api/auth/current')),
        )
      : this.http.get<{expiresAt: string; cacheScope?: string}>('/api/auth/current');
    return request.pipe(
      tap((session) => this.saveCookieSession(session?.cacheScope)),
      switchMap(() => of(true)),
      catchError(() => {
        this.sessionCacheScope.set(null);
        clearCustomerSwrSnapshot();
        return of(false);
      }),
    );
  }

  private buildAuthHeaders(token: string): HttpHeaders {
    return token === this.cookieSession ? new HttpHeaders() : new HttpHeaders({Authorization: `Bearer ${token}`});
  }

  /**
   * Acquires a server-signed client session token (by contract code/email or default MVP client).
   */
  authenticateSession(
    credentials: BitrixSessionCredentials = {},
  ): Observable<AuthSessionResponse> {
    return this.http
      .post<AuthSessionResponse>('/api/auth/session', credentials)
      .pipe(
        tap((session) => {
          this.sessionToken.set(session.token);
          this.sessionCacheScope.set(null);
          clearCustomerSwrSnapshot();
        }),
      );
  }

  requestEmailCode(email: string): Observable<{challengeId: string}> {
    return this.http.post<{challengeId: string}>('/api/auth/email/request', {email});
  }

  requestPhoneCode(phone: string): Observable<{challengeId: string}> {
    return this.http.post<{challengeId: string}>('/api/auth/phone/request', {phone});
  }

  verifyPhoneCode(challengeId: string, code: string): Observable<{expiresAt: string; cacheScope?: string}> {
    return this.http.post<{expiresAt: string; cacheScope?: string}>('/api/auth/phone/verify', {challengeId, code})
      .pipe(tap((session) => this.saveCookieSession(session?.cacheScope)));
  }

  startDevelopmentSession(): Observable<{token: string; expiresAt: string; cacheScope?: string}> {
    return this.http.post<{token: string; expiresAt: string; cacheScope?: string}>('/api/auth/dev-session', {})
      .pipe(tap((session) => {
        this.sessionToken.set(session.token);
        this.sessionCacheScope.set(typeof session.cacheScope === 'string' && session.cacheScope ? session.cacheScope : null);
      }));
  }

  verifyEmailCode(challengeId: string, code: string): Observable<{expiresAt: string; cacheScope?: string}> {
    return this.http.post<{expiresAt: string; cacheScope?: string}>('/api/auth/email/verify', {challengeId, code})
      .pipe(tap((session) => this.saveCookieSession(session?.cacheScope)));
  }

  getCustomerOverview(): Observable<{profile: {fullName: string; email: string; phone: string}; bookings: {id: string; title: string; endDate?: string | null}[]}> {
    if (this.inFlightOverview) return this.inFlightOverview;
    const epoch = this.cacheEpoch;
    const request$ = this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get<{profile: {fullName: string; email: string; phone: string}; bookings: {id: string; title: string; endDate?: string | null}[]}>(
          '/api/customer/overview',
          {headers: this.buildAuthHeaders(token)},
        ),
      ),
      finalize(() => {
        if (this.cacheEpoch === epoch && this.inFlightOverview === request$) {
          this.inFlightOverview = null;
        }
      }),
      shareReplay(1),
    );
    this.inFlightOverview = request$;
    return request$;
  }

  getCachedBooking(id: string): CustomerBookingDetail | null {
    const entry = this.bookingCache.get(id);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.bookingCache.delete(id);
      return null;
    }
    return entry.value;
  }

  getCustomerBooking(id: string, options?: {force?: boolean}): Observable<CustomerBookingDetail> {
    if (!options?.force) {
      const cached = this.getCachedBooking(id);
      if (cached) return of(cached);
      const existing = this.inFlightBookings.get(id);
      if (existing) return existing;
    }
    const epoch = this.cacheEpoch;
    const request$ = this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get<CustomerBookingDetail>(
          `/api/customer/bookings/${encodeURIComponent(id)}`,
          {headers: this.buildAuthHeaders(token)},
        ),
      ),
      tap((detail) => {
        if (this.cacheEpoch === epoch) {
          this.bookingCache.set(id, {value: detail, expiresAt: Date.now() + this.bookingCacheTtlMs});
        }
      }),
      finalize(() => {
        if (this.cacheEpoch === epoch && this.inFlightBookings.get(id) === request$) {
          this.inFlightBookings.delete(id);
        }
      }),
      shareReplay(1),
    );
    this.inFlightBookings.set(id, request$);
    return request$;
  }

  prefetchCustomerBooking(id: string): void {
    if (!id || !this.sessionToken() || this.getCachedBooking(id) || this.inFlightBookings.has(id)) return;
    this.getCustomerBooking(id).subscribe({error: () => undefined});
  }

  getCustomerChat(bookingId: string): Observable<{messages: CustomerChatMessage[]; manager: {fullName: string; position: string; photoUrl: string | null} | null}> {
    return this.ensureAuthenticated().pipe(switchMap(token => this.http.get<{messages: CustomerChatMessage[]; manager: {fullName: string; position: string; photoUrl: string | null} | null}>(
      `/api/customer/bookings/${encodeURIComponent(bookingId)}/chat/messages`, {headers: this.buildAuthHeaders(token)},
    )));
  }

  openCustomerChatStream(
    bookingId: string,
    handlers: {
      onOpen?: () => void;
      onSync: (data: {messages: CustomerChatMessage[]; manager: {fullName: string; position: string; photoUrl: string | null} | null}) => void;
      onError?: (status: number | null) => void;
    },
  ): () => void {
    const controller = new AbortController();
    const token = this.sessionToken();
    if (!token || typeof fetch === 'undefined') {
      queueMicrotask(() => handlers.onError?.(401));
      return () => controller.abort();
    }

    const headers: Record<string, string> = {Accept: 'text/event-stream'};
    if (token !== this.cookieSession) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    void (async () => {
      try {
        const response = await fetch(`/api/customer/bookings/${encodeURIComponent(bookingId)}/chat/stream`, {
          method: 'GET',
          headers,
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          if (!controller.signal.aborted) handlers.onError?.(response.status || null);
          return;
        }
        handlers.onOpen?.();

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const processFrame = (frame: string) => {
          let eventType = 'message';
          const dataLines: string[] = [];
          for (const rawLine of frame.split('\n')) {
            const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
          }
          if (eventType !== 'sync' || !dataLines.length) return;
          try {
            const parsed = JSON.parse(dataLines.join('\n')) as {
              messages: CustomerChatMessage[];
              manager: {fullName: string; position: string; photoUrl: string | null} | null;
            };
            if (Array.isArray(parsed?.messages)) {
              handlers.onSync(parsed);
            }
          } catch { /* Ignore malformed frames. */ }
        };

        while (!controller.signal.aborted) {
          const {done, value} = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, {stream: true}).replace(/\r\n/g, '\n');
          let separator = buffer.indexOf('\n\n');
          while (separator !== -1) {
            const frame = buffer.slice(0, separator);
            buffer = buffer.slice(separator + 2);
            if (frame.trim()) processFrame(frame);
            separator = buffer.indexOf('\n\n');
          }
        }
        if (!controller.signal.aborted) handlers.onError?.(null);
      } catch {
        if (!controller.signal.aborted) handlers.onError?.(null);
      }
    })();

    return () => controller.abort();
  }

  markCustomerChatRead(bookingId: string, ids: string[]): Observable<void> {
    return this.ensureAuthenticated().pipe(switchMap(token => this.http.post<void>(
      `/api/customer/bookings/${encodeURIComponent(bookingId)}/chat/read`, {ids}, {headers: this.buildAuthHeaders(token)},
    )));
  }

  sendCustomerChatMessage(bookingId: string, requestId: string, text: string): Observable<{id: string; status: string}> {
    return this.ensureAuthenticated().pipe(switchMap(token => this.http.post<{id: string; status: string}>(
      `/api/customer/bookings/${encodeURIComponent(bookingId)}/chat/messages`, {requestId, text}, {headers: this.buildAuthHeaders(token)},
    )));
  }

  getCustomerCover(id: string): Promise<string | null> {
    const existing = this.coverRequests.get(id);
    if (existing) return existing;
    const session = this.coverSession;
    const job = firstValueFrom(this.ensureAuthenticated().pipe(switchMap((token) => this.http.get(
      `/api/customer/bookings/${encodeURIComponent(id)}/cover`,
      {headers: this.buildAuthHeaders(token), responseType: 'blob'},
    )))).then((blob) => {
      if (!blob?.size || session !== this.coverSession) return null;
      const url = URL.createObjectURL(blob);
      this.coverUrls.add(url);
      return url;
    }).catch(() => null).then((url) => {
      if (!url && session === this.coverSession) this.coverRequests.delete(id);
      return url;
    });
    this.coverRequests.set(id, job);
    return job;
  }

  getCustomerAvatar(): Observable<Blob> {
    return this.ensureAuthenticated().pipe(switchMap((token) => this.http.get('/api/customer/profile/avatar', {headers: this.buildAuthHeaders(token), responseType: 'blob'})));
  }

  requestProfileEmailCode(email: string): Observable<{challengeId: string}> {
    return this.ensureAuthenticated().pipe(switchMap((token) => this.http.post<{challengeId: string}>('/api/customer/profile/email-code', {email}, {headers: this.buildAuthHeaders(token)})));
  }

  updateCustomerProfile(profile: {fullName: string; phone: string; email: string; avatar?: string | null; challengeId?: string; code?: string}): Observable<{fullName: string; phone: string; email: string}> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) => this.http.put<{fullName: string; phone: string; email: string}>('/api/customer/profile', profile, {headers: this.buildAuthHeaders(token)})),
      tap(() => this.invalidateCustomerCaches()),
    );
  }

  downloadCustomerDocument(bookingId: string, fileId: string) {
    return this.ensureAuthenticated().pipe(switchMap((token) => this.http.get(
      `/api/customer/bookings/${encodeURIComponent(bookingId)}/documents/${encodeURIComponent(fileId)}`,
      {headers: this.buildAuthHeaders(token), observe: 'response', responseType: 'blob'},
    )));
  }

  downloadCustomerContract(bookingId: string) {
    return this.ensureAuthenticated().pipe(switchMap((token) => this.http.get(
      `/api/customer/bookings/${encodeURIComponent(bookingId)}/contract`,
      {headers: this.buildAuthHeaders(token), observe: 'response', responseType: 'blob'},
    )));
  }

  createCustomerContractLink(bookingId: string, ticketId?: string): Observable<{viewUrl: string; expiresAt: string}> {
    return this.ensureAuthenticated().pipe(switchMap((token) => this.http.post<{viewUrl: string; expiresAt: string}>(
      `/api/customer/bookings/${encodeURIComponent(bookingId)}/contract-link`,
      ticketId ? {ticketId} : {},
      {headers: this.buildAuthHeaders(token)},
    )));
  }

  getCachedPaymentData(bookingId: string): CustomerPaymentData | null {
    const entry = this.paymentDataCache.get(bookingId);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.paymentDataCache.delete(bookingId);
      return null;
    }
    return entry.value;
  }

  getCustomerPaymentData(bookingId: string, options?: {force?: boolean}): Observable<CustomerPaymentData> {
    if (!options?.force) {
      const cached = this.getCachedPaymentData(bookingId);
      if (cached) return of(cached);
      const existing = this.inFlightPaymentData.get(bookingId);
      if (existing) return existing;
    }
    const epoch = this.cacheEpoch;
    const request$ = this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get<CustomerPaymentData>(
          `/api/customer/bookings/${encodeURIComponent(bookingId)}/payment-data`,
          {headers: this.buildAuthHeaders(token)},
        ),
      ),
      tap((data) => {
        if (this.cacheEpoch === epoch) {
          this.paymentDataCache.set(bookingId, {
            value: data,
            expiresAt: Date.now() + this.paymentDataCacheTtlMs,
          });
        }
      }),
      finalize(() => {
        if (this.cacheEpoch === epoch && this.inFlightPaymentData.get(bookingId) === request$) {
          this.inFlightPaymentData.delete(bookingId);
        }
      }),
      shareReplay(1),
    );
    this.inFlightPaymentData.set(bookingId, request$);
    return request$;
  }

  prefetchCustomerPaymentData(bookingId: string): void {
    if (!bookingId || !this.sessionToken() || this.getCachedPaymentData(bookingId) || this.inFlightPaymentData.has(bookingId)) return;
    this.getCustomerPaymentData(bookingId).subscribe({error: () => undefined});
  }

  createCustomerPaymentLink(
    bookingId: string,
    payload: CreateCustomerPaymentLinkRequest,
  ): Observable<CreateCustomerPaymentLinkResponse> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.post<CreateCustomerPaymentLinkResponse>(
          `/api/customer/bookings/${encodeURIComponent(bookingId)}/payment-link`,
          payload,
          {headers: this.buildAuthHeaders(token)},
        ),
      ),
      tap(() => {
        this.paymentDataCache.delete(bookingId);
      }),
    );
  }

  getCustomerPaymentStatus(params: {orderId?: string | null; bookingId?: string | null}): Observable<CustomerPaymentStatusResponse> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) => {
        let httpParams = new HttpParams();
        if (params.orderId) httpParams = httpParams.set('orderId', params.orderId);
        if (params.bookingId) httpParams = httpParams.set('bookingId', params.bookingId);
        return this.http.get<CustomerPaymentStatusResponse>('/api/customer/payments/status', {
          headers: this.buildAuthHeaders(token),
          params: httpParams,
        });
      }),
      tap((status) => {
        if (status.status !== 'pending') {
          this.invalidateCustomerCaches();
        }
      }),
    );
  }

  invalidateCustomerCaches(): void {
    this.cacheEpoch++;
    this.inFlightOverview = null;
    this.bookingCache.clear();
    this.inFlightBookings.clear();
    this.paymentDataCache.clear();
    this.inFlightPaymentData.clear();
    clearCustomerSwrSnapshot();
  }

  /**
   * Ensures a valid in-memory Bearer token is available before calling protected Bitrix24 endpoints.
   */
  ensureAuthenticated(): Observable<string> {
    const existing = this.sessionToken();
    if (existing) {
      return of(existing);
    }
    return throwError(() => new Error('Требуется вход в личный кабинет.'));
  }

  /**
   * Clears the in-memory client session token and all cached customer data.
   */
  clearSession(): void {
    this.sessionToken.set(null);
    this.sessionCacheScope.set(null);
    try { sessionStorage.removeItem('megapolus.session'); } catch { /* Storage may be unavailable. */ }
    this.invalidateCustomerCaches();
    this.coverSession++;
    for (const url of this.coverUrls) URL.revokeObjectURL(url);
    this.coverUrls.clear();
    this.coverRequests.clear();
  }

  logout(): Observable<{ok: boolean}> {
    const token = this.sessionToken();
    if (!token) return of({ok: true});
    return this.http.post<{ok: boolean}>('/api/auth/logout', {}, {
      headers: this.buildAuthHeaders(token),
    }).pipe(
      catchError((error: unknown) => {
        if ((error as {status?: number})?.status === 401) {
          return of({ok: true});
        }
        return throwError(() => error);
      }),
      tap(() => {
        this.clearSession();
        this.connectionStatus.set(null);
      }),
    );
  }

  /**
   * Probes Bitrix24 VibeCode connectivity (/v1/me via server proxy).
   */
  getConnectionStatus(): Observable<BitrixConnectionStatus> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get<BitrixConnectionStatus>('/api/bitrix/status', {
          headers: this.buildAuthHeaders(token),
        }),
      ),
      tap((status) => this.connectionStatus.set(status)),
    );
  }

  /**
   * Fetches aggregated current booking data (User, Tours, Payments, Documents, Summary, Bitrix status)
   * for the client dashboard.
   */
  getDashboardBookingData(): Observable<DashboardBookingData> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get<DashboardBookingData>('/api/bitrix/dashboard', {
          headers: this.buildAuthHeaders(token),
        }),
      ),
      tap((data) => this.connectionStatus.set(data.bitrix)),
    );
  }

  /**
   * Fetches the authenticated client User profile synchronized with Bitrix24 Contacts.
   */
  getCurrentUser(): Observable<User> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get<User>('/api/bitrix/user', {
          headers: this.buildAuthHeaders(token),
        }),
      ),
    );
  }

  updateProfile(profile: {fullName: string; phone: string; email: string; avatarUrl: string | null}): Observable<User> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) => this.http.put<User>('/api/portal/profile', profile, {
        headers: this.buildAuthHeaders(token),
      })),
    );
  }

  /**
   * Fetches current Tour bookings for the authenticated client with optional stage/active filters.
   */
  getCurrentTours(filters?: TourFilterParams): Observable<Tour[]> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) => {
        let params = new HttpParams();
        if (filters?.stage) {
          params = params.set('stage', filters.stage);
        }
        if (filters?.activeOnly) {
          params = params.set('activeOnly', 'true');
        }
        return this.http.get<Tour[]>('/api/bitrix/tours', {
          headers: this.buildAuthHeaders(token),
          params,
        });
      }),
    );
  }

  /**
   * Fetches a single Tour booking by ID for the authenticated client.
   */
  getTourById(tourId: string): Observable<Tour> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get<Tour>(
          `/api/bitrix/tours/${encodeURIComponent(tourId)}`,
          {
            headers: this.buildAuthHeaders(token),
          },
        ),
      ),
    );
  }

  /**
   * Fetches client Payment transactions with optional tourId or status filters.
   */
  getPayments(filters?: PaymentFilterParams): Observable<Payment[]> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) => {
        let params = new HttpParams();
        if (filters?.tourId) {
          params = params.set('tourId', filters.tourId);
        }
        if (filters?.status) {
          params = params.set('status', filters.status);
        }
        return this.http.get<Payment[]>('/api/bitrix/payments', {
          headers: this.buildAuthHeaders(token),
          params,
        });
      }),
    );
  }

  /**
   * Triggers an on-demand Bitrix24 CRM synchronization and returns refreshed dashboard booking data.
   */
  syncBookings(): Observable<DashboardBookingData> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.post<DashboardBookingData>(
          '/api/bitrix/sync',
          {},
          {
            headers: this.buildAuthHeaders(token),
          },
        ),
      ),
      tap((data) => this.connectionStatus.set(data.bitrix)),
    );
  }

  /**
   * Submits an online payment for an owned tour and records it in Bitrix24 CRM.
   */
  createPayment(
    payload: CreatePaymentRequest,
  ): Observable<CreatePaymentResponse> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.post<CreatePaymentResponse>('/api/portal/payments', payload, {
          headers: this.buildAuthHeaders(token),
        }),
      ),
    );
  }

  /**
   * Downloads an owned travel document as a Blob.
   */
  downloadDocumentBlob(documentId: string): Observable<Blob> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.get(
          `/api/portal/documents/${encodeURIComponent(documentId)}/download`,
          {
            headers: this.buildAuthHeaders(token),
            responseType: 'blob',
          },
        ),
      ),
    );
  }

  /**
   * Sends a client chat message and logs it to the Bitrix24 deal timeline.
   */
  sendChatMessage(payload: SendMessageRequest): Observable<SendMessageResponse> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.post<SendMessageResponse>(
          '/api/portal/chat/messages',
          payload,
          {
            headers: this.buildAuthHeaders(token),
          },
        ),
      ),
    );
  }

  /**
   * Marks all manager chat messages as read.
   */
  markChatMessagesRead(): Observable<{ok: boolean}> {
    return this.ensureAuthenticated().pipe(
      switchMap((token) =>
        this.http.post<{ok: boolean}>(
          '/api/portal/chat/read',
          {},
          {
            headers: this.buildAuthHeaders(token),
          },
        ),
      ),
    );
  }
}
