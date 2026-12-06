import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {RubPipe} from '../../shared/rub-pipe';
import type {TourBooking} from '../../../shared/portal.models';
import {TourDetailView} from './tour-detail';

type TourFilter = 'upcoming' | 'completed';

@Component({
  selector: 'app-tours-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatRippleModule, RubPipe, TourDetailView],
  template: `
    @if (store.detailTour(); as activeDetail) {
      <app-tour-detail-view [tour]="activeDetail" />
    } @else {
      <div class="space-y-2">
        <!-- Header + M3 Segmented Filter -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[var(--md-sys-color-on-surface)]">
              Мои туры
            </h2>
            <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
              Сначала показаны туры, требующие внимания, затем ближайшие поездки
            </p>
          </div>

          <div
            role="group"
            aria-label="Фильтр туров"
            class="inline-flex items-center gap-1 p-1 rounded-full bg-[var(--md-sys-color-surface-container)] self-start sm:self-auto"
          >
            <button
              type="button"
              matRipple
              (click)="filter.set('upcoming')"
              class="h-12 px-5 rounded-full text-base font-semibold transition-colors whitespace-nowrap cursor-pointer"
              [class]="
                filter() === 'upcoming'
                  ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                  : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
              "
            >
              Предстоящие ({{ upcomingCount() }})
            </button>
            <button
              type="button"
              matRipple
              (click)="filter.set('completed')"
              class="h-12 px-5 rounded-full text-base font-semibold transition-colors whitespace-nowrap cursor-pointer"
              [class]="
                filter() === 'completed'
                  ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                  : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
              "
            >
              Архив ({{ completedCount() }})
            </button>
          </div>
        </div>

        <!-- Concise Tour Overview Cards Grid (Core Summary Only) -->
        @if (filteredTours().length === 0) {
          <div class="m3-surface-card p-8 sm:p-12 text-center space-y-4">
            <mat-icon class="!text-[44px] !w-11 !h-11 text-[var(--md-sys-color-on-surface-variant)]">luggage</mat-icon>
            <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
              Туров в этом разделе нет
            </h3>
            <button
              type="button"
              matRipple
              (click)="filter.set('upcoming')"
              class="h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold cursor-pointer"
            >
              Показать предстоящие
            </button>
          </div>
        } @else {
          <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
            @for (tour of filteredTours(); track tour.id) {
              <article
                class="m3-surface-card overflow-hidden flex flex-col justify-between m3-card-interactive"
              >
                <!-- Clickable Cover Media -->
                <button
                  type="button"
                  (click)="store.openTourDetails(tour.id)"
                  class="relative block w-full h-56 sm:h-64 text-left bg-gradient-to-br from-[#164d55] to-[#0b2a2f] overflow-hidden cursor-pointer"
                >
                  <img
                    [src]="tour.imageUrl"
                    [alt]="tour.hotelName"
                    referrerpolicy="no-referrer"
                    class="w-full h-full object-cover"
                  />
                  <div
                    class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent"
                    aria-hidden="true"
                  ></div>
                  <!-- M3 assist chip: tour status -->
                  <span
                    class="absolute top-3 left-3 inline-flex items-center gap-2 h-8 pl-2 pr-3 rounded-lg text-base font-semibold shadow-sm"
                    [class]="stageChipClass(tour)"
                  >
                    <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">{{ stageIcon(tour) }}</mat-icon>
                    <span>{{ tour.stageLabel }}</span>
                  </span>
                  <div class="absolute inset-x-0 bottom-0 p-6 text-white">
                    <div class="text-base font-mono-num text-white/85">
                      {{ tour.contractNumber }}
                    </div>
                    <h3 class="mt-1 font-display text-2xl font-extrabold text-white">
                      {{ tour.title }}
                    </h3>
                    <p class="mt-1 text-base text-white/90 truncate">
                      {{ tour.hotelName }} {{ tour.hotelStars }}★
                    </p>
                  </div>
                </button>

                <!-- Concise Summary Body (Status, Dates, Cost, Single CTA) -->
                <div class="p-6 flex-1 flex flex-col justify-between gap-6">
                  <div class="space-y-3">
                    <div class="text-base text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span class="font-mono-num text-[var(--md-sys-color-on-surface)] font-medium">
                        {{ formatDateRange(tour.startDate, tour.endDate) }}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{{ tour.nights }} ночей</span>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-4">
                    <div class="space-y-1">
                      <div class="font-display font-mono-num text-xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                        {{ tour.totalAmount | rub }}
                      </div>
                      @if (tour.totalAmount > tour.paidAmount) {
                        <div class="text-base font-semibold text-[var(--md-sys-color-tertiary)] font-mono-num">
                          К доплате {{ tour.totalAmount - tour.paidAmount | rub }}
                        </div>
                      } @else {
                        <div class="text-base font-semibold text-[var(--md-sys-color-success)]">
                          Оплачено полностью
                        </div>
                      }
                    </div>

                    <button
                      type="button"
                      matRipple
                      (click)="store.openTourDetails(tour.id)"
                      class="inline-flex items-center gap-2 h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Подробнее</span>
                      <mat-icon class="!text-[20px] !w-5 !h-5">arrow_forward</mat-icon>
                    </button>
                  </div>
                </div>
              </article>
            }
          </div>
        }
      </div>
    }
  `,
})
export class ToursView {
  readonly store = inject(PortalStore);

  readonly filter = signal<TourFilter>('upcoming');

  readonly upcomingCount = computed(
    () => this.store.tours().filter((t) => t.stage !== 'completed').length,
  );

  readonly completedCount = computed(
    () => this.store.tours().filter((t) => t.stage === 'completed').length,
  );

  readonly filteredTours = computed<TourBooking[]>(() => {
    const all = this.store.tours();
    const subset =
      this.filter() === 'upcoming'
        ? all.filter((t) => t.stage !== 'completed')
        : all.filter((t) => t.stage === 'completed');

    return [...subset].sort((a, b) => this.compareByAttentionPriority(a, b));
  });

  private attentionScore(tour: TourBooking): number {
    const hasRemainingBalance = tour.totalAmount > tour.paidAmount;
    const isImminentDeparture =
      tour.stage !== 'completed' &&
      tour.daysUntilDeparture !== null &&
      tour.daysUntilDeparture <= 7;

    let baseScore = 0;
    if (tour.stage === 'awaiting_payment' || hasRemainingBalance) {
      baseScore = 400;
    } else if (tour.stage === 'documents_ready') {
      baseScore = 300;
    } else if (tour.stage === 'confirmed') {
      baseScore = 200;
    } else if (tour.stage === 'booked') {
      baseScore = 100;
    }

    return baseScore + (isImminentDeparture ? 150 : 0);
  }

  private parseTimestamp(isoDate: string, fallback: number): number {
    const parsed = Date.parse(isoDate);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private compareByAttentionPriority(a: TourBooking, b: TourBooking): number {
    if (a.stage === 'completed' && b.stage === 'completed') {
      return (
        this.parseTimestamp(b.endDate, 0) - this.parseTimestamp(a.endDate, 0)
      );
    }

    const scoreDiff = this.attentionScore(b) - this.attentionScore(a);
    if (scoreDiff !== 0) {
      return scoreDiff;
    }

    if (a.totalAmount > a.paidAmount && b.totalAmount > b.paidAmount) {
      const dueDiff =
        this.parseTimestamp(a.paymentDueDate, Number.MAX_SAFE_INTEGER) -
        this.parseTimestamp(b.paymentDueDate, Number.MAX_SAFE_INTEGER);
      if (dueDiff !== 0) {
        return dueDiff;
      }
      const balanceDiff =
        b.totalAmount - b.paidAmount - (a.totalAmount - a.paidAmount);
      if (balanceDiff !== 0) {
        return balanceDiff;
      }
    }

    const aDays = a.daysUntilDeparture ?? Number.MAX_SAFE_INTEGER;
    const bDays = b.daysUntilDeparture ?? Number.MAX_SAFE_INTEGER;
    if (aDays !== bDays) {
      return aDays - bDays;
    }

    return (
      this.parseTimestamp(a.startDate, Number.MAX_SAFE_INTEGER) -
      this.parseTimestamp(b.startDate, Number.MAX_SAFE_INTEGER)
    );
  }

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
