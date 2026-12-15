import {ChangeDetectionStrategy, Component, computed, inject, input} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {InlineLoader} from '../../shared/inline-loader';
import {RubPipe} from '../../shared/rub-pipe';
import type {DocumentType, TourBooking, TravelDocument} from '../../../shared/portal.models';

@Component({
  selector: 'app-tour-detail-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatRippleModule, InlineLoader, RubPipe],
  template: `
    @if (tour(); as t) {
      <div class="space-y-2 m3-section-fade">
        <!-- Back Navigation Row -->
        <div class="flex items-center justify-between gap-4">
          <button
            type="button"
            matRipple
            (click)="store.closeTourDetails()"
            class="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-[var(--md-sys-color-surface-container)] hover:bg-[var(--md-sys-color-surface-container-high)] text-base font-semibold text-[var(--md-sys-color-on-surface)] transition-colors whitespace-nowrap cursor-pointer"
          >
            <mat-icon class="!text-[20px] !w-5 !h-5">arrow_back</mat-icon>
            <span>К списку туров</span>
          </button>

        </div>

        <!-- 1. Tour Hero, Status Timeline & Payment Summary -->
        <section class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div class="relative lg:col-span-5 min-h-[260px] lg:min-h-[384px] bg-gradient-to-br from-[#164d55] to-[#0b2a2f]">
            <img
              [src]="t.imageUrl"
              [alt]="t.hotelName + ', ' + t.resort"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover lg:absolute lg:inset-0"
            />
            <div
              class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent"
              aria-hidden="true"
            ></div>
            <span
              class="absolute top-4 left-4 max-w-[calc(100%-2rem)] inline-flex items-center gap-2 min-h-8 pl-2 pr-3 rounded-lg text-base font-semibold shadow-sm"
              [class]="stageChipClass(t)"
            >
              <mat-icon class="!text-[18px] !w-[18px] !h-[18px] shrink-0">{{ stageIcon(t) }}</mat-icon>
              <span>{{ t.stageLabel }}</span>
            </span>
            <div class="absolute inset-x-0 bottom-0 p-6 text-white">
              <div class="text-base tabular-nums text-white/85">
                Договор {{ t.contractNumber }}
              </div>
              <h2 class="mt-2 font-display text-3xl font-extrabold text-white">
                {{ t.title }}
              </h2>
              <p class="mt-1 text-base text-white/90">
                {{ t.hotelName }} {{ t.hotelStars }}★ · {{ t.resort }}
              </p>
            </div>
          </div>

          <div class="lg:col-span-7 p-6 flex flex-col justify-between gap-6">
            <div class="space-y-6">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <span class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                  {{ formatDateRange(t.startDate, t.endDate) }} · {{ t.nights }} ночей
                </span>
              </div>

              <!-- 4-Step Booking Status Timeline -->
              <ol class="grid grid-cols-2 sm:grid-cols-4 gap-4">
                @for (step of t.statusSteps; track step.key) {
                  <li class="flex flex-col gap-2">
                    <div class="flex items-center gap-2">
                      <span
                        class="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                        [class]="
                          step.completed
                            ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                            : step.current
                              ? 'bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)]'
                              : 'bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)]'
                        "
                      >
                        <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">
                          {{ step.completed ? 'check' : step.current ? 'schedule' : 'radio_button_unchecked' }}
                        </mat-icon>
                      </span>
                      <span class="text-xs tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                        {{ step.dateLabel }}
                      </span>
                    </div>
                    <span class="text-base font-medium text-[var(--md-sys-color-on-surface)]">
                      {{ step.label }}
                    </span>
                  </li>
                }
              </ol>
            </div>

            <!-- Financial Summary + Actions -->
            <div class="space-y-4">
              <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex flex-wrap items-center justify-between gap-4">
                <div class="space-y-1">
                  <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Стоимость по договору</div>
                  <div class="font-display tabular-nums text-xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                    {{ t.totalAmount | rub }}
                  </div>
                </div>
                <div class="text-left sm:text-right space-y-1">
                  @if (t.totalAmount > t.paidAmount) {
                    <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                      Внесено {{ t.paidAmount | rub }} · срок до {{ t.paymentDueDate }}
                    </div>
                    <div class="font-display tabular-nums text-lg font-extrabold text-[var(--md-sys-color-tertiary)]">
                      К оплате {{ t.totalAmount - t.paidAmount | rub }}
                    </div>
                  } @else {
                    <div class="inline-flex items-center gap-2 text-base font-bold text-[var(--md-sys-color-success)]">
                      <mat-icon class="!text-[20px] !w-5 !h-5">check_circle</mat-icon>
                      <span>Оплачено 100%</span>
                    </div>
                  }
                </div>
              </div>

              <div class="flex flex-nowrap items-center gap-2">
                @if (t.totalAmount > t.paidAmount) {
                  <button
                    type="button"
                    matRipple
                    (click)="store.navigate('payments', t.id)"
                    class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-base font-semibold m3-state whitespace-nowrap cursor-pointer"
                  >
                    <mat-icon class="!text-[22px] !w-[22px] !h-[22px] shrink-0">credit_card</mat-icon>
                    <span class="truncate">Оплатить</span>
                  </button>
                }
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('chat', t.id)"
                  class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-base font-semibold m3-state whitespace-nowrap cursor-pointer"
                >
                  <mat-icon class="!text-[22px] !w-[22px] !h-[22px] shrink-0">forum</mat-icon>
                  <span class="truncate">Написать</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- 2. Documents for this Tour -->
        <section class="m3-surface-card p-6 space-y-6">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                Документы по туру
              </h3>
              <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                Ваучеры, маршрутные квитанции, полисы и договор {{ t.contractNumber }}
              </p>
            </div>
            <span class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
              Файлов: <strong class="text-[var(--md-sys-color-on-surface)]">{{ tourDocuments().length }}</strong>
            </span>
          </div>

          @if (tourDocuments().length === 0) {
            <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
              Документы по этому туру появятся здесь после подтверждения и оплаты.
            </p>
          } @else {
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
              @for (doc of tourDocuments(); track doc.id) {
                <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex items-center justify-between gap-4">
                  <div class="flex items-center gap-4 min-w-0">
                    <div
                      class="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
                      [class]="
                        doc.status === 'ready'
                          ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                          : 'bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)]'
                      "
                    >
                      <mat-icon class="!text-[24px] !w-6 !h-6">{{ iconForDoc(doc.type) }}</mat-icon>
                    </div>
                    <div class="min-w-0">
                      <div class="text-base font-bold text-[var(--md-sys-color-on-surface)] truncate">
                        {{ doc.title }}
                      </div>
                      <div class="mt-1 text-base text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-2">
                        <span>{{ doc.typeLabel }}</span>
                        <span aria-hidden="true">·</span>
                        <span class="tabular-nums">{{ doc.fileFormat }} {{ doc.fileSize }}</span>
                      </div>
                    </div>
                  </div>

                  @if (doc.status === 'ready') {
                    <button
                      type="button"
                      matRipple
                      (click)="store.downloadDocument(doc)"
                      [disabled]="store.isDownloadingDocument(doc.id)"
                      [attr.aria-busy]="store.isDownloadingDocument(doc.id)"
                      [attr.aria-label]="'Скачать ' + doc.title"
                      class="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state disabled:opacity-[0.38] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      @if (store.isDownloadingDocument(doc.id)) {
                        <app-inline-loader [size]="18" label="Скачивание документа" />
                        <span class="hidden sm:inline">Загрузка...</span>
                      } @else {
                        <mat-icon class="!text-[20px] !w-5 !h-5">download</mat-icon>
                        <span class="hidden sm:inline">Скачать</span>
                      }
                    </button>
                  } @else {
                    <span class="inline-flex items-center gap-1 text-base font-semibold text-[var(--md-sys-color-warning)] shrink-0">
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">schedule</mat-icon>
                      <span>Ожидается</span>
                    </span>
                  }
                </div>
              }
            </div>
          }
        </section>

        <!-- 3. Services, Flights & Tourists (Two-Pane Layout, 8px Gutter) -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
          <!-- Services & Flights -->
          <section class="lg:col-span-7 m3-surface-card p-6 space-y-6">
            <div>
              <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                Услуги и перелёты
              </h3>
              <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                Проживание, питание, авиаперелёт, трансфер и страхование
              </p>
            </div>

            <!-- Accommodation Summary -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] space-y-1">
                <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Номер и категория</div>
                <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">{{ t.roomType }}</div>
              </div>
              <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] space-y-1">
                <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Питание</div>
                <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">{{ t.mealPlan }}</div>
              </div>
            </div>

            <!-- Flights -->
            <div class="space-y-2">
              <h4 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
                Авиаперелёт
              </h4>
              @for (flight of t.flights; track flight.flightNumber) {
                <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div class="space-y-1">
                    <div class="text-base font-semibold text-[var(--md-sys-color-primary)]">
                      {{ flight.direction === 'outbound' ? 'Туда' : 'Обратно' }} · {{ flight.airline }} {{ flight.flightNumber }}
                    </div>
                    <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">
                      {{ flight.departureCity }} ({{ flight.departureAirport }}) → {{ flight.arrivalCity }} ({{ flight.arrivalAirport }})
                    </div>
                    <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                      Багаж: {{ flight.baggage }}
                    </div>
                  </div>
                  <div class="text-left sm:text-right tabular-nums text-base text-[var(--md-sys-color-on-surface)] shrink-0 space-y-1">
                    <div>Вылет: <strong>{{ flight.departureDateTime }}</strong></div>
                    <div class="text-[var(--md-sys-color-on-surface-variant)]">Прилёт: {{ flight.arrivalDateTime }}</div>
                  </div>
                </div>
              }
            </div>

            <!-- Transfer & Insurance -->
            <div class="space-y-4">
              <div class="space-y-1">
                <h4 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
                  Трансфер
                </h4>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
                  {{ t.transferInfo }}
                </p>
              </div>
              <div class="space-y-1">
                <h4 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
                  Страхование
                </h4>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
                  {{ t.insuranceSummary }}
                </p>
              </div>
            </div>
          </section>

          <!-- Tourists Roster -->
          <section class="lg:col-span-5 m3-surface-tonal p-6 space-y-6">
            <div>
              <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                Туристы
              </h3>
              <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                Включены в договор {{ t.contractNumber }} ({{ t.tourists.length }} чел.)
              </p>
            </div>

            <ul class="space-y-2">
              @for (person of t.tourists; track person; let i = $index) {
                <li class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] flex items-center gap-4">
                  <span class="w-10 h-10 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] font-display text-base font-bold flex items-center justify-center shrink-0">
                    {{ i + 1 }}
                  </span>
                  <div class="min-w-0">
                    <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">
                      {{ person }}
                    </div>
                    <div class="text-xs text-[var(--md-sys-color-on-surface-variant)] mt-1">
                      {{ i === 0 ? 'Заказчик и турист' : 'Турист по путёвке' }}
                    </div>
                  </div>
                </li>
              }
            </ul>
          </section>
        </div>
      </div>
    }
  `,
})
export class TourDetailView {
  readonly store = inject(PortalStore);
  readonly tour = input.required<TourBooking>();

  readonly tourDocuments = computed<TravelDocument[]>(() => {
    const id = this.tour().id;
    return this.store.documents().filter((d) => d.tourId === id);
  });

  stageChipClass(tour: TourBooking): string {
    switch (tour.stage) {
      case 'documents_ready':
      case 'confirmed':
        return 'bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)]';
      case 'awaiting_payment':
        return 'bg-[var(--md-sys-color-warning-container)] text-[var(--md-sys-color-on-warning-container)]';
      case 'completed':
        return 'bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface-variant)]';
      default:
        return 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]';
    }
  }

  stageIcon(tour: TourBooking): string {
    switch (tour.stage) {
      case 'documents_ready':
        return 'verified';
      case 'confirmed':
        return 'check_circle';
      case 'awaiting_payment':
        return 'schedule';
      case 'completed':
        return 'task_alt';
      default:
        return 'hourglass_top';
    }
  }

  iconForDoc(type: DocumentType): string {
    switch (type) {
      case 'voucher':
        return 'hotel';
      case 'flight_ticket':
        return 'airplane_ticket';
      case 'insurance':
        return 'health_and_safety';
      case 'contract':
        return 'gavel';
      case 'memo':
        return 'menu_book';
      case 'receipt':
        return 'receipt_long';
    }
  }

  formatDateRange(start: string, end: string): string {
    const fmt = new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const s = new Date(start);
    const e = new Date(end);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
      return `${start} — ${end}`;
    }
    return `${fmt.format(s)} — ${fmt.format(e)}`;
  }
}
