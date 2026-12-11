import {ChangeDetectionStrategy, Component, computed, inject, output, signal} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {firstValueFrom} from 'rxjs';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {PortalStore} from '../../core/portal-store';
import type {CustomerBookingDetail, CustomerMoney} from '../../../shared/customer-detail.models';

@Component({
  selector: 'app-customer-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule],
  template: `
    <div class="space-y-2">
      @if (loading()) { <mat-progress-bar mode="indeterminate" aria-label="Загрузка данных" /> }
      @if (error()) {
        <section class="m3-surface-card p-6 space-y-4" role="alert">
          <p>Не удалось загрузить данные. Попробуйте ещё раз или обратитесь к менеджеру.</p>
          <button mat-flat-button type="button" (click)="load()">Повторить</button>
          <button mat-button type="button" (click)="logoutRequested.emit()">Выйти</button>
        </section>
      } @else if (data(); as result) {
        @if (store.activeSection() === 'chat') {
          <section class="m3-surface-card p-6 space-y-4"><h2 class="font-display text-xl font-bold">Чат с менеджером</h2><p>Чат пока недоступен. Для связи обратитесь к вашему менеджеру.</p></section>
        } @else if (store.activeSection() === 'payments') {
          <section class="m3-surface-card p-6 space-y-6">
            <h2 class="font-display text-2xl font-bold">Оплата</h2>
            <p class="text-[var(--md-sys-color-on-surface-variant)]">Онлайн-оплата пока недоступна.</p>
            @if (detailLoading()) { <mat-progress-bar mode="indeterminate" aria-label="Загрузка информации об оплате" /> }
            @if (detailError()) { <p role="alert">Не удалось загрузить информацию об оплате. Попробуйте ещё раз.</p> }
            @if (result.bookings.length === 0) { <p>Туров пока нет.</p> }
            @for (booking of result.bookings; track booking.id) {
              <div class="m3-surface-tonal p-6 space-y-4">
                <h3 class="font-display text-lg font-bold">{{ booking.title }}</h3>
                <button mat-button type="button" (click)="openPayment(booking.id)" [disabled]="detailLoading()">История платежей <mat-icon>arrow_forward</mat-icon></button>
                @if (paymentDetail(); as paymentTour) {
                  @if (paymentTour.id === booking.id) {
                    @if (paymentTour.financials.price; as price) { <p>Стоимость: {{ formatMoney(price) }}</p> }
                    @if (paymentTour.financials.paid; as paid) { <p>Внесено: {{ formatMoney(paid) }}</p> }
                    @if (paymentTour.financials.balance; as balance) { <p>К оплате: {{ formatMoney(balance) }}</p> }
                    @if (financialsInconsistent(paymentTour.financials)) { <p role="status" class="text-[var(--md-sys-color-error)]">Данные об оплате уточняются. Пожалуйста, обратитесь к менеджеру.</p> }
                    @if (paymentTour.payments === null) { <p>Не удалось загрузить историю платежей. Попробуйте позже.</p> }
                    @else if (paymentTour.payments.length === 0) { <p>Платежей пока нет.</p> }
                    @else { <ul class="space-y-2">@for (payment of paymentTour.payments; track payment.id) {
                      <li class="m3-surface-card p-4 flex flex-wrap items-center justify-between gap-2"><span>{{ payment.status === 'held' ? 'Захолдирован' : 'Зачислен' }} @if (payment.date) { · {{ payment.date }} }</span><strong>{{ formatMoney({amount: payment.amount, currency: 'RUB'}) }}</strong></li>
                    }</ul> }
                  }
                }
              </div>
            }
          </section>
        } @else if (store.activeSection() === 'overview' || !detail() || !store.detailTourId()) {
          <div class="space-y-2">
            <div><h2 class="font-display text-2xl sm:text-3xl font-extrabold">{{ store.activeSection() === 'overview' ? 'Обзор' : 'Мои туры' }}</h2></div>
            @if (result.bookings.length === 0) {
              <section class="m3-surface-card p-6 text-center"><p>Туров пока нет.</p></section>
            } @else {
              <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                @for (booking of result.bookings; track booking.id; let first = $first) {
                  <article class="m3-surface-card overflow-hidden flex flex-col justify-between">
                    <div class="relative w-full h-56 sm:h-64 bg-gradient-to-br from-[#164d55] to-[#0b2a2f] flex items-end p-6">
                      <h3 class="font-display text-2xl font-extrabold text-white">{{ booking.title }}</h3>
                    </div>
                    <div class="p-6 flex flex-wrap items-center justify-between gap-4">
                      @if (first && overviewDetail(); as summary) {
                        <div class="space-y-1">
                          @if (summary.startDate || summary.endDate) { <p class="text-[var(--md-sys-color-on-surface-variant)]">{{ formatDateRange(summary.startDate, summary.endDate) }}</p> }
                          @if (summary.financials.price; as price) { <p class="font-display tabular-nums text-xl font-extrabold">{{ formatMoney(price) }}</p> }
                          @if (summary.financials.balance; as balance) { <p class="font-semibold text-[var(--md-sys-color-tertiary)]">К оплате {{ formatMoney(balance) }}</p> }
                        </div>
                      }
                      <button mat-flat-button type="button" (click)="openBooking(booking.id)" [disabled]="detailLoading()">Детали <mat-icon>arrow_forward</mat-icon></button>
                    </div>
                  </article>
                }
              </div>
            }
            @if (detailLoading()) { <mat-progress-bar mode="indeterminate" aria-label="Загрузка тура" /> }
            @if (detailError()) { <p role="alert">Не удалось загрузить информацию о туре. Попробуйте ещё раз.</p> }
          </div>
        } @else if (detail(); as tour) {
              <button mat-button type="button" (click)="closeBooking()" class="!h-12 !px-5 !rounded-full !bg-[var(--md-sys-color-surface-container)]"><mat-icon>arrow_back</mat-icon>К списку туров</button>
              <section class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch" aria-label="Детали бронирования">
                <div class="relative lg:col-span-5 min-h-[180px] lg:min-h-[240px] bg-gradient-to-br from-[#164d55] to-[#0b2a2f] flex items-end p-6">
                  <h1 class="font-display text-3xl font-extrabold text-white">{{ tour.title }}</h1>
                </div>
                <div class="lg:col-span-7 p-6 flex flex-col justify-between gap-6">
                  @if (tour.startDate || tour.endDate) { <p class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">{{ formatDateRange(tour.startDate, tour.endDate) }}</p> }
                  <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex flex-wrap items-center justify-between gap-4">
                    @if (tour.financials.price; as price) { <div class="space-y-1"><div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Стоимость</div><div class="font-display tabular-nums text-xl font-extrabold">{{ formatMoney(price) }}</div></div> }
                    <div class="text-left sm:text-right space-y-1">
                      @if (tour.financials.paid; as paid) { <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Внесено {{ formatMoney(paid) }}</div> }
                      @if (tour.financials.balance; as balance) { <div class="font-display tabular-nums text-lg font-extrabold text-[var(--md-sys-color-tertiary)]">К оплате {{ formatMoney(balance) }}</div> }
                      @if (!tour.financials.price && !tour.financials.paid && !tour.financials.balance) { <p>Информация об оплате пока недоступна.</p> }
                    </div>
                  </div>
                  @if (financialsInconsistent(tour.financials)) { <p role="status" class="text-[var(--md-sys-color-error)]">Данные об оплате уточняются. Пожалуйста, обратитесь к менеджеру.</p> }
                </div>
              </section>
                <section class="m3-surface-card p-6 space-y-6">
                  <h3 class="font-display text-lg font-bold">История платежей</h3>
                  @if (tour.payments === null) { <p>Не удалось загрузить историю платежей. Попробуйте позже.</p> }
                  @else if (tour.payments.length === 0) { <p>Платежей пока нет.</p> }
                  @else { <ul class="space-y-2">@for (payment of tour.payments; track payment.id) {
                    <li class="m3-surface-tonal p-4 flex flex-wrap items-center justify-between gap-2">
                      <div><p class="font-semibold">{{ payment.status === 'held' ? 'Захолдирован' : 'Зачислен' }}</p>
                        @if (payment.date) { <p class="text-[var(--md-sys-color-on-surface-variant)]">{{ payment.date }}</p> }</div>
                      <span class="font-bold tabular-nums">{{ formatMoney({amount: payment.amount, currency: 'RUB'}) }}</span>
                    </li>
                  }</ul> }
                </section>
              <section class="m3-surface-card p-6 space-y-4">
                <h2 class="font-display text-xl font-bold">Документы по туру</h2>
                @if (detailError()) { <p role="alert" class="text-[var(--md-sys-color-error)]">Не удалось скачать документ. Попробуйте ещё раз.</p> }
                @if (tour.documents.length) { <ul class="grid grid-cols-1 md:grid-cols-2 gap-2">@for (doc of tour.documents; track doc.id) {
                  <li class="m3-surface-tonal p-4 flex flex-wrap items-center justify-between gap-2"><span class="font-semibold">{{ doc.title }}</span><button mat-button type="button" (click)="download(tour.id, doc.id)" [disabled]="downloading()"><mat-icon>download</mat-icon>{{ downloading() ? 'Загрузка…' : 'Скачать' }}</button></li>
                }</ul> } @else { <p class="text-[var(--md-sys-color-on-surface-variant)]">Документы пока не загружены.</p> }
              </section>
              <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
                <section class="lg:col-span-7 min-w-0 m3-surface-card p-6 space-y-6" aria-label="Услуги и перелёты">
                  <div>
                    <h2 class="font-display text-xl sm:text-2xl font-bold">Услуги и перелёты</h2>
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">Проживание, питание, авиаперелёт, трансфер и страхование</p>
                  </div>
                  @if (serviceGroups().length) { @for (group of serviceGroups(); track group.key) {
                  <section class="space-y-2">
                    <h3 class="font-display text-base font-bold break-words">{{ group.name }}</h3>
                    <ul class="space-y-2">@for (service of group.services; track service.id) {
                    <li class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] min-w-0">
                      @if (isFlightGroup(group.name)) {
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
                          <div class="space-y-1 min-w-0 [overflow-wrap:anywhere]">
                            <h4 class="font-semibold text-[var(--md-sys-color-primary)]">{{ flightTitle(service) }}</h4>
                            @if (serviceValue(service, 'Город вылета') || serviceValue(service, 'Город прилёта')) {
                              <p class="font-bold">{{ serviceValue(service, 'Город вылета') || '—' }}@if (serviceValue(service, 'Аэропорт вылета')) { ({{ serviceValue(service, 'Аэропорт вылета') }}) } → {{ serviceValue(service, 'Город прилёта') || '—' }}@if (serviceValue(service, 'Аэропорт прилёта')) { ({{ serviceValue(service, 'Аэропорт прилёта') }}) }</p>
                            }
                          </div>
                          <div class="text-left sm:text-right tabular-nums text-base shrink-0 space-y-1">
                            @if (serviceValue(service, 'Вылет'); as departure) { <p>Вылет: <strong>{{ formatServiceValue(departure) }}</strong></p> }
                            @if (serviceValue(service, 'Прилёт'); as arrival) { <p class="text-[var(--md-sys-color-on-surface-variant)]">Прилёт: {{ formatServiceValue(arrival) }}</p> }
                          </div>
                        </div>
                        @for (item of service.details; track item.label) {
                          @if (!isFlightPrimaryField(item.label)) { <p class="mt-1 text-[var(--md-sys-color-on-surface-variant)] [overflow-wrap:anywhere]">{{ item.label }}: {{ formatServiceValue(item.value, item.label) }}</p> }
                        }
                      } @else if (isAccommodationGroup(group.name)) {
                        <div class="space-y-4 min-w-0 [overflow-wrap:anywhere]">
                          <h4 class="font-semibold">{{ service.hotel || service.title }}</h4>
                          @if (serviceValue(service, 'Категория номера') || service.meal) {
                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              @if (serviceValue(service, 'Категория номера'); as room) { <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-high)] dark:bg-[var(--md-sys-color-surface-container-highest)]"><p class="text-[var(--md-sys-color-on-surface-variant)]">Номер и категория</p><p class="font-bold mt-1">{{ room }}</p></div> }
                              @if (service.meal) { <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-high)] dark:bg-[var(--md-sys-color-surface-container-highest)]"><p class="text-[var(--md-sys-color-on-surface-variant)]">Питание</p><p class="font-bold mt-1">{{ service.meal }}</p></div> }
                            </div>
                          }
                          <dl class="text-[var(--md-sys-color-on-surface-variant)] space-y-1">
                            @for (item of service.details; track item.label) { @if (item.label !== 'Категория номера') { <div><dt class="inline">{{ item.label }}: </dt><dd class="inline">{{ formatServiceValue(item.value, item.label) }}</dd></div> } }
                          </dl>
                        </div>
                      } @else {
                      <div class="space-y-2"><h4 class="font-semibold break-words [overflow-wrap:anywhere]">{{ service.title }}</h4>
                      <dl class="text-[var(--md-sys-color-on-surface-variant)] space-y-1 min-w-0 [overflow-wrap:anywhere]">
                        @if (service.hotel) { <div><dt class="inline">Отель: </dt><dd class="inline">{{ service.hotel }}</dd></div> }
                        @if (service.meal) { <div><dt class="inline">Питание: </dt><dd class="inline">{{ service.meal }}</dd></div> }
                        @if (service.transferFrom) { <div><dt class="inline">Откуда: </dt><dd class="inline">{{ service.transferFrom }}</dd></div> }
                        @for (item of service.details; track item.label) { <div><dt class="inline">{{ item.label }}: </dt><dd class="inline">{{ formatServiceValue(item.value, item.label) }}</dd></div> }
                      </dl>
                      </div>
                      }
                    </li>
                    }</ul>
                  </section>
                  } } @else { <p>Нет данных об услугах.</p> }
                </section>
                <section class="lg:col-span-5 min-w-0 m3-surface-tonal p-6 space-y-6">
                  <h2 class="font-display text-xl sm:text-2xl font-bold">Туристы</h2>
                  @if (tour.tourists.length) { <ul class="space-y-2">@for (person of tour.tourists; track person.id; let i = $index) { <li class="m3-surface-card p-4 flex items-center gap-4 min-w-0"><span class="w-10 h-10 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">{{ i + 1 }}</span><span class="font-semibold min-w-0 [overflow-wrap:anywhere]">{{ person.name }}</span></li> }</ul> }
                  @else { <p>Нет данных о туристах.</p> }
                </section>
              </div>
        }
      }
    </div>
  `,
})
export class CustomerOverviewView {
  private readonly api = inject(Bitrix24Service);
  readonly store = inject(PortalStore);
  readonly logoutRequested = output<void>();
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly detail = signal<CustomerBookingDetail | null>(null);
  readonly paymentDetail = signal<CustomerBookingDetail | null>(null);
  readonly overviewDetail = signal<CustomerBookingDetail | null>(null);
  readonly serviceGroups = computed(() => {
    const groups = new Map<string, {key: string; name: string; services: CustomerBookingDetail['services']}>();
    for (const service of this.detail()?.services ?? []) {
      const key = service.categoryName !== null && service.categoryId !== null ? service.categoryId : 'unknown';
      let group = groups.get(key);
      if (!group) {
        group = {key, name: service.categoryName ?? 'Другие услуги', services: []};
        groups.set(key, group);
      }
      group.services.push(service);
    }
    const priority = (name: string): number => {
      const normalized = name.toLocaleLowerCase('ru-RU');
      if (normalized.includes('проживан')) return 0;
      if (normalized.includes('авиаперел') || normalized.includes('перелёт') || normalized.includes('перелет')) return 1;
      if (normalized.includes('трансфер')) return 2;
      if (normalized.includes('страхован')) return 3;
      return 4;
    };
    return [...groups.values()].sort((a, b) => priority(a.name) - priority(b.name));
  });
  readonly detailLoading = signal(false);
  readonly detailError = signal(false);
  readonly downloading = signal(false);
  readonly data = signal<Awaited<ReturnType<typeof this.fetchData>> | null>(null);

  constructor() { void this.load(); }
  formatMoney(value: CustomerMoney): string {
    return new Intl.NumberFormat('ru-RU', {style: 'currency', currency: value.currency}).format(value.amount);
  }
  isFlightGroup(name: string): boolean {
    const normalized = name.toLocaleLowerCase('ru-RU');
    return normalized.includes('авиаперел') || normalized.includes('перелёт') || normalized.includes('перелет');
  }
  isAccommodationGroup(name: string): boolean {
    return name.toLocaleLowerCase('ru-RU').includes('проживан');
  }
  serviceValue(service: CustomerBookingDetail['services'][number], label: string): string {
    return service.details.find((item) => item.label === label)?.value ?? '';
  }
  flightTitle(service: CustomerBookingDetail['services'][number]): string {
    return service.title.split('/')[0].trim() || 'Авиаперелёт';
  }
  isFlightPrimaryField(label: string): boolean {
    return ['Рейс', 'Город вылета', 'Аэропорт вылета', 'Город прилёта', 'Аэропорт прилёта', 'Вылет', 'Прилёт'].includes(label);
  }
  formatServiceValue(value: string, label = ''): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?$/.exec(value);
    if (!match) return value;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (Number.isNaN(date.getTime())) return value;
    const formatted = new Intl.DateTimeFormat('ru-RU', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}).format(date);
    return label === 'Заезд' || label === 'Выезд' || (match[4] === '00' && match[5] === '00') ? formatted : `${formatted}, ${match[4]}:${match[5]}`;
  }
  formatDateRange(start: string | null, end: string | null): string {
    const format = (value: string | null) => {
      if (!value) return '—';
      const parsed = new Date(`${value}T00:00:00Z`);
      return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('ru-RU', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}).format(parsed);
    };
    return `${format(start)} — ${format(end)}`;
  }
  financialsInconsistent(financials: CustomerBookingDetail['financials']): boolean {
    const {price, paid, balance} = financials;
    return !!price && !!paid && !!balance && price.currency === paid.currency && paid.currency === balance.currency &&
      Math.abs(price.amount - paid.amount - balance.amount) >= 0.01;
  }
  private fetchData() { return firstValueFrom(this.api.getCustomerOverview()); }
  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try {
      const data = await this.fetchData();
      this.data.set(data);
      const name = data.profile.fullName;
      this.store.client.set({id: 'customer', fullName: name, shortName: name || 'Клиент', email: data.profile.email,
        phone: data.profile.phone, contractCode: '', loyaltyLevel: '', bonusPoints: 0, bitrixContactId: ''});
      this.overviewDetail.set(null);
      if (data.bookings[0]) {
        try {
          const firstTour = await firstValueFrom(this.api.getCustomerBooking(data.bookings[0].id));
          this.overviewDetail.set(firstTour);
          this.paymentDetail.set(firstTour);
        } catch { /* The list remains usable if the summary is temporarily unavailable. */ }
      }
    }
    catch { this.error.set(true); }
    finally { this.loading.set(false); }
  }

  async openBooking(id: string): Promise<void> {
    if (this.detailLoading()) return;
    this.detailLoading.set(true); this.detailError.set(false); this.detail.set(null);
    try {
      this.detail.set(await firstValueFrom(this.api.getCustomerBooking(id)));
      this.store.openTourDetails(id);
    }
    catch { this.detailError.set(true); }
    finally { this.detailLoading.set(false); }
  }

  closeBooking(): void {
    this.detail.set(null);
    this.detailError.set(false);
    this.store.closeTourDetails();
  }

  async openPayment(id: string): Promise<void> {
    if (this.detailLoading()) return;
    this.detailLoading.set(true);
    this.detailError.set(false);
    this.paymentDetail.set(null);
    try { this.paymentDetail.set(await firstValueFrom(this.api.getCustomerBooking(id))); }
    catch { this.detailError.set(true); }
    finally { this.detailLoading.set(false); }
  }

  async download(bookingId: string, fileId: string): Promise<void> {
    if (this.downloading()) return;
    this.downloading.set(true); this.detailError.set(false);
    try {
      const response = await firstValueFrom(this.api.downloadCustomerDocument(bookingId, fileId));
      if (!response.body) throw new Error('Empty document');
      const match = /filename="(document\.(?:pdf|docx|doc|jpg|png|zip|xlsx|bin))"/.exec(response.headers.get('content-disposition') ?? '');
      const url = URL.createObjectURL(response.body);
      const link = document.createElement('a'); link.href = url; link.download = match?.[1] ?? 'document.bin';
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { this.detailError.set(true); }
    finally { this.downloading.set(false); }
  }
}
