import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {RubPipe} from '../../shared/rub-pipe';
import type {TourBooking} from '../../../shared/portal.models';

type TourFilter = 'upcoming' | 'completed';

@Component({
  selector: 'app-tours-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatRippleModule, RubPipe],
  template: `
    <div class="space-y-8">
      <!-- Spacious Header + Clean 2-Way Tonal Filter -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[var(--md-sys-color-on-surface)]">
            Мои туры
          </h2>
          <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)] mt-1">
            Статусы бронирований, рейсы и состав услуг из Bitrix24
          </p>
        </div>

        <div
          role="group"
          aria-label="Фильтр туров"
          class="inline-flex items-center p-1.5 rounded-full bg-[var(--md-sys-color-surface-container)] self-start sm:self-auto"
        >
          <button
            type="button"
            matRipple
            (click)="filter.set('upcoming')"
            class="min-h-[44px] px-5 py-2 rounded-full text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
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
            class="min-h-[44px] px-5 py-2 rounded-full text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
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

      <!-- Large Focused Tour Surfaces -->
      @if (filteredTours().length === 0) {
        <div class="m3-surface-card p-12 text-center space-y-4">
          <mat-icon class="!text-[44px] !w-11 !h-11 text-[var(--md-sys-color-on-surface-variant)]">luggage</mat-icon>
          <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
            Туров в этом разделе нет
          </h3>
          <button
            type="button"
            matRipple
            (click)="filter.set('upcoming')"
            class="min-h-[50px] px-6 py-3 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[15px] font-semibold cursor-pointer"
          >
            Показать предстоящие
          </button>
        </div>
      } @else {
        <div class="space-y-8">
          @for (tour of filteredTours(); track tour.id) {
            <article class="m3-surface-card overflow-hidden">
              <div class="grid grid-cols-1 lg:grid-cols-12 items-stretch">
                <!-- Media -->
                <div class="relative lg:col-span-4 min-h-[240px] bg-gradient-to-br from-[#164d55] to-[#0b2a2f]">
                  <img
                    [src]="tour.imageUrl"
                    [alt]="tour.hotelName"
                    referrerpolicy="no-referrer"
                    class="w-full h-full object-cover lg:absolute lg:inset-0"
                  />
                  <div
                    class="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent"
                    aria-hidden="true"
                  ></div>
                  <div class="absolute inset-x-0 bottom-0 p-6 text-white">
                    <div class="text-sm font-mono-num text-white/85">
                      {{ tour.contractNumber }}
                    </div>
                    <h3 class="mt-1 font-display text-2xl font-extrabold text-white">
                      {{ tour.title }}
                    </h3>
                    <p class="text-sm text-white/90 mt-1">
                      {{ tour.hotelName }} {{ tour.hotelStars }}★
                    </p>
                  </div>
                </div>

                <!-- Main Details -->
                <div class="lg:col-span-8 p-7 sm:p-8 flex flex-col justify-between gap-7">
                  <div class="space-y-5">
                    <div class="flex flex-wrap items-center justify-between gap-3">
                      <div
                        class="inline-flex items-center gap-2 text-base font-bold"
                        [class]="stageColorClass(tour)"
                      >
                        <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">{{ stageIcon(tour) }}</mat-icon>
                        <span>{{ tour.stageLabel }}</span>
                      </div>
                      <div class="text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                        {{ formatDateRange(tour.startDate, tour.endDate) }} · {{ tour.nights }} ночей
                      </div>
                    </div>

                    <div class="text-[15px] text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap gap-x-3 gap-y-1">
                      <span class="font-medium text-[var(--md-sys-color-on-surface)]">{{ tour.roomType }}</span>
                      <span aria-hidden="true">·</span>
                      <span>{{ tour.mealPlan }}</span>
                      <span aria-hidden="true">·</span>
                      <span>{{ tour.tourists.length }} чел.</span>
                    </div>

                    <!-- 4-Step Progress -->
                    <ol class="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
                      @for (step of tour.statusSteps; track step.key) {
                        <li class="flex flex-col gap-1.5">
                          <div class="flex items-center gap-2">
                            <span
                              class="w-7 h-7 rounded-full flex items-center justify-center shrink-0"
                              [class]="
                                step.completed
                                  ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                                  : step.current
                                    ? 'bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)]'
                                    : 'bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)]'
                              "
                            >
                              <mat-icon class="!text-[16px] !w-4 !h-4">
                                {{ step.completed ? 'check' : step.current ? 'more_horiz' : 'remove' }}
                              </mat-icon>
                            </span>
                            <span class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                              {{ step.dateLabel }}
                            </span>
                          </div>
                          <span class="text-sm font-medium text-[var(--md-sys-color-on-surface)]">
                            {{ step.label }}
                          </span>
                        </li>
                      }
                    </ol>
                  </div>

                  <!-- Cost & Spacious Tonal Action Buttons -->
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
                    <div class="space-y-0.5">
                      <div class="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                        Стоимость: <strong class="font-mono-num text-base text-[var(--md-sys-color-on-surface)]">{{ tour.totalAmount | rub }}</strong>
                      </div>
                      @if (tour.totalAmount > tour.paidAmount) {
                        <div class="text-sm font-semibold text-[var(--md-sys-color-tertiary)] font-mono-num">
                          К доплате: {{ tour.totalAmount - tour.paidAmount | rub }}
                        </div>
                      } @else {
                        <div class="text-sm font-semibold text-[var(--md-sys-color-success)]">
                          Оплачено полностью
                        </div>
                      }
                    </div>

                    <div class="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        matRipple
                        (click)="store.navigate('documents', tour.id)"
                        class="inline-flex items-center gap-2 min-h-[48px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-sm font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
                      >
                        <mat-icon class="!text-[20px] !w-5 !h-5">folder_open</mat-icon>
                        <span>Документы ({{ docsCountForTour(tour.id) }})</span>
                      </button>

                      @if (tour.totalAmount > tour.paidAmount) {
                        <button
                          type="button"
                          matRipple
                          (click)="store.navigate('payments', tour.id)"
                          class="inline-flex items-center gap-2 min-h-[48px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-sm font-semibold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                        >
                          <mat-icon class="!text-[20px] !w-5 !h-5">credit_card</mat-icon>
                          <span>Доплатить</span>
                        </button>
                      }

                      <button
                        type="button"
                        matRipple
                        (click)="toggleDetails(tour.id)"
                        [attr.aria-expanded]="isExpanded(tour.id)"
                        class="inline-flex items-center gap-1.5 min-h-[48px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-surface-container)] dark:bg-[var(--md-sys-color-surface-container-high)] text-sm font-semibold text-[var(--md-sys-color-on-surface)] hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
                      >
                        <span>{{ isExpanded(tour.id) ? 'Свернуть' : 'Перелёты и услуги' }}</span>
                        <mat-icon class="!text-[20px] !w-5 !h-5">
                          {{ isExpanded(tour.id) ? 'expand_less' : 'expand_more' }}
                        </mat-icon>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Borderless Tonal Expandable Itinerary Panel -->
              @if (isExpanded(tour.id)) {
                <div class="p-7 sm:p-8 bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] grid grid-cols-1 lg:grid-cols-12 gap-8">
                  <div class="lg:col-span-7 space-y-4">
                    <h4 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
                      Авиаперелёт
                    </h4>
                    <div class="space-y-3">
                      @for (flight of tour.flights; track flight.flightNumber) {
                        <div class="p-5 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div class="space-y-1">
                            <div class="text-sm font-semibold text-[var(--md-sys-color-primary)]">
                              {{ flight.direction === 'outbound' ? 'Туда' : 'Обратно' }} · {{ flight.airline }} {{ flight.flightNumber }}
                            </div>
                            <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">
                              {{ flight.departureCity }} ({{ flight.departureAirport }}) → {{ flight.arrivalCity }} ({{ flight.arrivalAirport }})
                            </div>
                            <div class="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                              Багаж: {{ flight.baggage }}
                            </div>
                          </div>
                          <div class="text-left sm:text-right font-mono-num text-sm text-[var(--md-sys-color-on-surface)] shrink-0 space-y-1">
                            <div>Вылет: <strong>{{ flight.departureDateTime }}</strong></div>
                            <div class="text-[var(--md-sys-color-on-surface-variant)]">Прилёт: {{ flight.arrivalDateTime }}</div>
                          </div>
                        </div>
                      }
                    </div>
                  </div>

                  <div class="lg:col-span-5 space-y-6">
                    <div class="space-y-3">
                      <h4 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
                        Трансфер и страхование
                      </h4>
                      <p class="text-[15px] text-[var(--md-sys-color-on-surface)] leading-relaxed">
                        {{ tour.transferInfo }}
                      </p>
                      <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
                        {{ tour.insuranceSummary }}
                      </p>
                    </div>

                    <div class="space-y-2.5">
                      <h4 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
                        Туристы по договору
                      </h4>
                      <ul class="space-y-1.5 text-[15px] text-[var(--md-sys-color-on-surface)]">
                        @for (person of tour.tourists; track person) {
                          <li class="flex items-center gap-2.5">
                            <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-primary)]">person</mat-icon>
                            <span>{{ person }}</span>
                          </li>
                        }
                      </ul>
                    </div>

                    <button
                      type="button"
                      matRipple
                      (click)="store.navigate('chat', tour.id)"
                      class="inline-flex items-center gap-2 min-h-[48px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      <mat-icon class="!text-[20px] !w-5 !h-5">chat</mat-icon>
                      <span>Спросить менеджера по этому туру</span>
                    </button>
                  </div>
                </div>
              }
            </article>
          }
        </div>
      }
    </div>
  `,
})
export class ToursView {
  readonly store = inject(PortalStore);

  readonly filter = signal<TourFilter>('upcoming');
  readonly expandedIds = signal<Set<string>>(new Set(['tour-maldives-4812']));

  readonly upcomingCount = computed(
    () => this.store.tours().filter((t) => t.stage !== 'completed').length,
  );

  readonly completedCount = computed(
    () => this.store.tours().filter((t) => t.stage === 'completed').length,
  );

  readonly filteredTours = computed<TourBooking[]>(() => {
    const all = this.store.tours();
    if (this.filter() === 'upcoming') {
      return all.filter((t) => t.stage !== 'completed');
    }
    return all.filter((t) => t.stage === 'completed');
  });

  isExpanded(id: string): boolean {
    return this.expandedIds().has(id) || this.store.selectedTourId() === id;
  }

  toggleDetails(id: string): void {
    if (this.store.selectedTourId() === id) {
      this.store.selectedTourId.set(null);
    }
    this.expandedIds.update((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  docsCountForTour(tourId: string): number {
    return this.store.documents().filter((d) => d.tourId === tourId).length;
  }

  stageColorClass(tour: TourBooking): string {
    switch (tour.stage) {
      case 'documents_ready':
      case 'confirmed':
        return 'text-[var(--md-sys-color-success)]';
      case 'awaiting_payment':
        return 'text-[var(--md-sys-color-warning)]';
      case 'completed':
        return 'text-[var(--md-sys-color-on-surface-variant)]';
      default:
        return 'text-[var(--md-sys-color-primary)]';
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
