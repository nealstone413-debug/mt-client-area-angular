import {isPlatformBrowser} from '@angular/common';
import {HttpClient, HttpHeaders} from '@angular/common/http';
import {
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import {MatSnackBar} from '@angular/material/snack-bar';
import {firstValueFrom} from 'rxjs';
import type {
  AuthSessionResponse,
  BitrixSyncState,
  ChatMessage,
  ClientProfile,
  CreatePaymentRequest,
  CreatePaymentResponse,
  ManagerProfile,
  PaymentTransaction,
  PortalSnapshot,
  SendMessageRequest,
  SendMessageResponse,
  TourBooking,
  TravelDocument,
} from '../../shared/portal.models';

export type PortalSection =
  | 'overview'
  | 'tours'
  | 'documents'
  | 'payments'
  | 'chat';

@Injectable({providedIn: 'root'})
export class PortalStore {
  private readonly http = inject(HttpClient);
  private readonly snackBar = inject(MatSnackBar);
  private readonly platformId = inject(PLATFORM_ID);

  // Kept strictly in memory (never persisted to localStorage/sessionStorage)
  private readonly authToken = signal<string | null>(null);

  readonly loading = signal<boolean>(true);
  readonly syncingBitrix = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly activeSection = signal<PortalSection>('overview');
  readonly selectedTourId = signal<string | null>(null);
  readonly paymentFocusTourId = signal<string | null>(null);

  readonly client = signal<ClientProfile | null>(null);
  readonly manager = signal<ManagerProfile | null>(null);
  readonly tours = signal<TourBooking[]>([]);
  readonly documents = signal<TravelDocument[]>([]);
  readonly payments = signal<PaymentTransaction[]>([]);
  readonly messages = signal<ChatMessage[]>([]);
  readonly bitrix = signal<BitrixSyncState | null>(null);

  readonly upcomingTour = computed<TourBooking | null>(() => {
    const all = this.tours();
    return (
      all.find((t) => t.stage === 'documents_ready') ??
      all.find((t) => t.stage !== 'completed') ??
      all[0] ??
      null
    );
  });

  readonly unpaidTours = computed<TourBooking[]>(() =>
    this.tours().filter((t) => t.totalAmount > t.paidAmount),
  );

  readonly totalRemainingBalance = computed<number>(() =>
    this.tours().reduce(
      (sum, tour) => sum + Math.max(0, tour.totalAmount - tour.paidAmount),
      0,
    ),
  );

  readonly totalPaidAmount = computed<number>(() =>
    this.tours().reduce((sum, tour) => sum + tour.paidAmount, 0),
  );

  readonly readyDocumentsCount = computed<number>(
    () => this.documents().filter((d) => d.status === 'ready').length,
  );

  readonly unreadMessagesCount = computed<number>(
    () =>
      this.messages().filter((m) => m.sender === 'manager' && !m.read).length,
  );

  readonly selectedTour = computed<TourBooking | null>(() => {
    const id = this.selectedTourId();
    const list = this.tours();
    if (!id) return this.upcomingTour();
    return list.find((t) => t.id === id) ?? list[0] ?? null;
  });

  private authHeaders(): HttpHeaders {
    const token = this.authToken();
    return token
      ? new HttpHeaders({Authorization: `Bearer ${token}`})
      : new HttpHeaders();
  }

  async initialize(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);

    try {
      if (!this.authToken()) {
        const session = await firstValueFrom(
          this.http.post<AuthSessionResponse>('/api/auth/session', {}),
        );
        this.authToken.set(session.token);
      }

      const snapshot = await firstValueFrom(
        this.http.get<PortalSnapshot>('/api/portal/snapshot', {
          headers: this.authHeaders(),
        }),
      );

      this.client.set(snapshot.client);
      this.manager.set(snapshot.manager);
      this.tours.set(snapshot.tours);
      this.documents.set(snapshot.documents);
      this.payments.set(snapshot.payments);
      this.messages.set(snapshot.messages);
      this.bitrix.set(snapshot.bitrix);

      if (!this.selectedTourId() && snapshot.tours.length > 0) {
        this.selectedTourId.set(snapshot.tours[0].id);
      }
    } catch {
      this.error.set(
        'Не удалось загрузить данные личного кабинета. Проверьте подключение и повторите попытку.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async signInByContract(
    contractCode: string,
    email: string,
  ): Promise<{ok: boolean; message?: string}> {
    try {
      const session = await firstValueFrom(
        this.http.post<AuthSessionResponse>('/api/auth/session', {
          contractCode,
          email,
        }),
      );
      this.authToken.set(session.token);
      await this.initialize();
      this.notify(`Вы вошли по договору ${session.client.contractCode}`);
      return {ok: true};
    } catch (err: unknown) {
      const serverMsg =
        typeof err === 'object' &&
        err !== null &&
        'error' in err &&
        typeof (err as {error?: {error?: string}}).error?.error === 'string'
          ? (err as {error: {error: string}}).error.error
          : 'Не удалось подтвердить номер договора.';
      return {ok: false, message: serverMsg};
    }
  }

  navigate(section: PortalSection, tourId?: string): void {
    this.activeSection.set(section);
    if (tourId) {
      this.selectedTourId.set(tourId);
      if (section === 'payments') {
        this.paymentFocusTourId.set(tourId);
      }
    }
    if (section === 'chat' && this.unreadMessagesCount() > 0) {
      void this.markMessagesAsRead();
    }
  }

  async syncWithBitrix(): Promise<void> {
    if (this.syncingBitrix()) return;
    this.syncingBitrix.set(true);
    try {
      const updated = await firstValueFrom(
        this.http.post<BitrixSyncState>(
          '/api/portal/bitrix/sync',
          {},
          {headers: this.authHeaders()},
        ),
      );
      this.bitrix.set(updated);
      this.notify(
        updated.connected
          ? `Синхронизировано с ${updated.portalLabel}`
          : 'Данные обновлены в демо-контуре Bitrix24',
      );
    } catch {
      this.notify('Не удалось связаться с шлюзом Bitrix24');
    } finally {
      this.syncingBitrix.set(false);
    }
  }

  async submitPayment(
    payload: CreatePaymentRequest,
  ): Promise<{ok: boolean; response?: CreatePaymentResponse; error?: string}> {
    try {
      const response = await firstValueFrom(
        this.http.post<CreatePaymentResponse>('/api/portal/payments', payload, {
          headers: this.authHeaders(),
        }),
      );

      this.tours.update((list) =>
        list.map((t) =>
          t.id === response.updatedTour.id ? response.updatedTour : t,
        ),
      );
      this.payments.update((list) => [response.transaction, ...list]);
      this.documents.update((list) => [response.receiptDocument, ...list]);

      this.notify(
        `Платёж ${new Intl.NumberFormat('ru-RU').format(response.transaction.amount)} ₽ зачислен. Чек ${response.transaction.receiptNumber} добавлен в «Документы».`,
      );
      return {ok: true, response};
    } catch (err: unknown) {
      const serverMsg =
        typeof err === 'object' &&
        err !== null &&
        'error' in err &&
        typeof (err as {error?: {error?: string}}).error?.error === 'string'
          ? (err as {error: {error: string}}).error.error
          : 'Не удалось провести платёж. Попробуйте снова.';
      return {ok: false, error: serverMsg};
    }
  }

  async downloadDocument(doc: TravelDocument): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    if (doc.status !== 'ready') {
      this.notify('Документ ещё формируется менеджером');
      return;
    }

    try {
      const blob = await firstValueFrom(
        this.http.get(`/api/portal/documents/${encodeURIComponent(doc.id)}/download`, {
          headers: this.authHeaders(),
          responseType: 'blob',
        }),
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${doc.contractNumber}-${doc.type}.html`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.notify(`Документ «${doc.title}» сохранён`);
    } catch {
      this.notify('Не удалось скачать документ. Повторите попытку.');
    }
  }

  async sendMessage(
    payload: SendMessageRequest,
  ): Promise<{ok: boolean; error?: string}> {
    try {
      const response = await firstValueFrom(
        this.http.post<SendMessageResponse>('/api/portal/chat/messages', payload, {
          headers: this.authHeaders(),
        }),
      );
      this.messages.update((list) => {
        const next = list.map((m) => ({...m, read: true}));
        next.push(response.clientMessage);
        if (response.managerReply) {
          next.push(response.managerReply);
        }
        return next;
      });
      return {ok: true};
    } catch (err: unknown) {
      const serverMsg =
        typeof err === 'object' &&
        err !== null &&
        'error' in err &&
        typeof (err as {error?: {error?: string}}).error?.error === 'string'
          ? (err as {error: {error: string}}).error.error
          : 'Не удалось отправить сообщение.';
      return {ok: false, error: serverMsg};
    }
  }

  async markMessagesAsRead(): Promise<void> {
    this.messages.update((list) =>
      list.map((m) => (m.sender === 'manager' ? {...m, read: true} : m)),
    );
    try {
      await firstValueFrom(
        this.http.post(
          '/api/portal/chat/read',
          {},
          {headers: this.authHeaders()},
        ),
      );
    } catch {
      // Non-blocking read receipt
    }
  }

  notify(message: string): void {
    this.snackBar.open(message, 'Закрыть', {
      duration: 4200,
      horizontalPosition: 'end',
      verticalPosition: 'bottom',
      panelClass: ['mp-snackbar'],
    });
  }
}
