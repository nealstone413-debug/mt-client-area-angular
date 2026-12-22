import {
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import {MatSnackBar} from '@angular/material/snack-bar';
import {firstValueFrom} from 'rxjs';
import type {
  BitrixConnectionStatus,
  ChatMessage,
  ManagerProfile,
  Payment,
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

  async logout(allDevices = false): Promise<void> {
    await firstValueFrom(allDevices ? this.bitrix24.logoutAll() : this.bitrix24.logout());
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
  async confirmCustomerPhone(operationId: string, challengeId: string, code: string): Promise<string> {
    const updated = await firstValueFrom(this.bitrix24.confirmProfilePhoneCode(operationId, challengeId, code));
    this.client.update(client => client ? {...client, phone: updated.phone} : null);
    this.notify('Номер телефона подтверждён');
    return updated.phone;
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

  notify(message: string): void {
    this.snackBar.open(message, 'Закрыть', {
      duration: 4200,
      horizontalPosition: 'end',
      verticalPosition: 'bottom',
      panelClass: ['mp-snackbar'],
    });
  }
}
