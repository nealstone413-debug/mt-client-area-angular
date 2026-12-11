import {isPlatformBrowser} from '@angular/common';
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
  BitrixConnectionStatus,
  ChatMessage,
  CreatePaymentRequest,
  CreatePaymentResponse,
  DashboardBookingData,
  ManagerProfile,
  Payment,
  SendMessageRequest,
  Tour,
  TravelDocument,
  User,
} from './models/bitrix.models';
import {Bitrix24Service} from './services/bitrix24.service';

export type PortalSection = 'overview' | 'tours' | 'payments' | 'chat';

@Injectable({providedIn: 'root'})
export class PortalStore {
  private readonly bitrix24 = inject(Bitrix24Service);
  private readonly snackBar = inject(MatSnackBar);
  private readonly platformId = inject(PLATFORM_ID);

  readonly loading = signal<boolean>(true);
  readonly syncingBitrix = signal<boolean>(false);
  readonly externalBusy = signal<boolean>(false);
  readonly downloadingDocIds = signal<ReadonlySet<string>>(new Set());
  readonly error = signal<string | null>(null);
  readonly activeSection = signal<PortalSection>('overview');
  readonly selectedTourId = signal<string | null>(null);
  readonly detailTourId = signal<string | null>(null);
  readonly externalDetailTitle = signal<string | null>(null);
  readonly externalRemainingBalance = signal<number>(0);
  readonly paymentFocusTourId = signal<string | null>(null);

  readonly isBusy = computed<boolean>(
    () =>
      this.loading() ||
      this.syncingBitrix() ||
      this.externalBusy() ||
      this.downloadingDocIds().size > 0,
  );

  readonly client = signal<User | null>(null);
  readonly manager = signal<ManagerProfile | null>(null);
  readonly tours = signal<Tour[]>([]);
  readonly documents = signal<TravelDocument[]>([]);
  readonly payments = signal<Payment[]>([]);
  readonly messages = signal<ChatMessage[]>([]);
  readonly bitrix = signal<BitrixConnectionStatus | null>(null);

  readonly upcomingTour = computed<Tour | null>(() => {
    const all = this.tours();
    return (
      all.find((t) => t.stage === 'documents_ready') ??
      all.find((t) => t.stage !== 'completed') ??
      all[0] ??
      null
    );
  });

  readonly unpaidTours = computed<Tour[]>(() =>
    this.tours().filter((t) => t.totalAmount > t.paidAmount),
  );

  readonly totalRemainingBalance = computed<number>(() => {
    const toursBalance = this.tours().reduce(
      (sum, tour) => sum + Math.max(0, tour.totalAmount - tour.paidAmount),
      0,
    );
    return toursBalance > 0 ? toursBalance : this.externalRemainingBalance();
  });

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

  readonly selectedTour = computed<Tour | null>(() => {
    const id = this.selectedTourId();
    const list = this.tours();
    if (!id) return this.upcomingTour();
    return list.find((t) => t.id === id) ?? list[0] ?? null;
  });

  readonly detailTour = computed<Tour | null>(() => {
    const id = this.detailTourId();
    if (!id) return null;
    return this.tours().find((t) => t.id === id) ?? null;
  });

  readonly activeDetailTitle = computed<string | null>(() => {
    if (!this.detailTourId()) return null;
    return this.detailTour()?.title ?? this.externalDetailTitle();
  });

  private applyDashboardData(data: DashboardBookingData): void {
    this.externalBusy.set(false);
    this.externalDetailTitle.set(null);
    this.externalRemainingBalance.set(0);
    this.client.set(data.user);
    this.manager.set(data.manager);
    this.tours.set(data.tours);
    this.documents.set(data.documents);
    this.payments.set(data.payments);
    this.messages.set(data.messages);
    this.bitrix.set(data.bitrix);

    if (!this.selectedTourId() && data.tours.length > 0) {
      this.selectedTourId.set(data.upcomingTour?.id ?? data.tours[0].id);
    }
  }

  async startDemo(): Promise<void> {
    await firstValueFrom(this.bitrix24.authenticateSession({demo: true}));
    await this.initialize();
  }

  async initialize(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);

    try {
      const dashboard = await firstValueFrom(
        this.bitrix24.getDashboardBookingData(),
      );
      this.applyDashboardData(dashboard);
    } catch (error: unknown) {
      this.error.set(
        typeof error === 'object' && error !== null && 'error' in error &&
        typeof (error as {error?: {error?: unknown}}).error?.error === 'string'
          ? (error as {error: {error: string}}).error.error
          : 'Не удалось загрузить данные личного кабинета. Проверьте подключение и повторите попытку.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async logout(): Promise<void> {
    await firstValueFrom(this.bitrix24.logout());
    this.client.set(null);
    this.manager.set(null);
    this.tours.set([]);
    this.documents.set([]);
    this.payments.set([]);
    this.messages.set([]);
    this.bitrix.set(null);
    this.selectedTourId.set(null);
    this.detailTourId.set(null);
    this.externalDetailTitle.set(null);
    this.externalRemainingBalance.set(0);
    this.externalBusy.set(false);
    this.paymentFocusTourId.set(null);
    this.activeSection.set('overview');
    this.error.set(null);
    this.loading.set(false);
  }

  async updateProfile(profile: {fullName: string; phone: string; email: string; avatarUrl: string | null}): Promise<void> {
    const client = await firstValueFrom(this.bitrix24.updateProfile(profile));
    this.client.set(client);
    this.notify('Профиль сохранён');
  }

  async loadCustomerAvatar(): Promise<void> {
    const originalClient = this.client();
    const blob = await firstValueFrom(this.bitrix24.getCustomerAvatar());
    if (!blob.size) return;
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Invalid image'));
      reader.onerror = () => reject(new Error('Invalid image'));
      reader.readAsDataURL(blob);
    });
    this.client.update((client) => client && client === originalClient ? {...client, avatarUrl: data} : client);
  }

  async saveCustomerProfile(profile: {fullName: string; phone: string; email: string; avatar?: string | null; challengeId?: string; code?: string}): Promise<void> {
    const updated = await firstValueFrom(this.bitrix24.updateCustomerProfile(profile));
    this.client.update((client) => client ? {...client, ...updated, shortName: updated.fullName, ...(profile.avatar !== undefined ? {avatarUrl: profile.avatar ?? undefined} : {})} : null);
    this.notify('Профиль сохранён');
  }

  navigate(section: PortalSection, tourId?: string): void {
    this.activeSection.set(section);
    if (section === 'tours') {
      this.detailTourId.set(tourId ?? null);
      if (!tourId) {
        this.externalDetailTitle.set(null);
      }
    } else {
      this.detailTourId.set(null);
      this.externalDetailTitle.set(null);
    }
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

  openTourDetails(tourId: string, detailTitle?: string): void {
    this.activeSection.set('tours');
    this.selectedTourId.set(tourId);
    this.detailTourId.set(tourId);
    this.externalDetailTitle.set(detailTitle ?? null);
  }

  closeTourDetails(): void {
    this.detailTourId.set(null);
    this.externalDetailTitle.set(null);
  }

  async syncWithBitrix(): Promise<void> {
    if (this.syncingBitrix()) return;
    this.syncingBitrix.set(true);
    try {
      const refreshed = await firstValueFrom(this.bitrix24.syncBookings());
      this.applyDashboardData(refreshed);
      this.notify(
        refreshed.bitrix.connected
          ? `Синхронизировано с ${refreshed.bitrix.portalLabel}`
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
        this.bitrix24.createPayment(payload),
      );

      this.tours.update((list) =>
        list.map((t) =>
          t.id === response.updatedTour.id ? response.updatedTour : t,
        ),
      );
      this.payments.update((list) => [response.transaction, ...list]);
      this.documents.update((list) => [response.receiptDocument, ...list]);

      this.notify(
        `Платёж ${new Intl.NumberFormat('ru-RU').format(response.transaction.amount)} ₽ зачислен. Чек ${response.transaction.receiptNumber} добавлен в детали тура.`,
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

  isDownloadingDocument(docId: string): boolean {
    return this.downloadingDocIds().has(docId);
  }

  async downloadDocument(doc: TravelDocument): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    if (doc.status !== 'ready') {
      this.notify('Документ ещё формируется менеджером');
      return;
    }
    if (this.downloadingDocIds().has(doc.id)) {
      return;
    }

    this.downloadingDocIds.update((prev) => {
      const next = new Set(prev);
      next.add(doc.id);
      return next;
    });

    try {
      const blob = await firstValueFrom(
        this.bitrix24.downloadDocumentBlob(doc.id),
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
    } finally {
      this.downloadingDocIds.update((prev) => {
        const next = new Set(prev);
        next.delete(doc.id);
        return next;
      });
    }
  }

  async sendMessage(
    payload: SendMessageRequest,
  ): Promise<{ok: boolean; error?: string}> {
    try {
      const response = await firstValueFrom(
        this.bitrix24.sendChatMessage(payload),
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
      await firstValueFrom(this.bitrix24.markChatMessagesRead());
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
