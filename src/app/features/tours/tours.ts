import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {RubPipe} from '../../shared/rub-pipe';
import type {TourBooking} from '../../../shared/portal.models';

type TourFilter = 'all' | 'upcoming' | 'completed';

@Component({
  selector: 'app-tours-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatRippleModule, RubPipe],
  template: `
    <div class="space-y-6">
      <!-- Filter Bar -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
            Мои туры и статусы бронирований
          </h2>
          <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
            Актуальные этапы сделок, перелёты и услуги напрямую из Bitrix24 CRM
          </p>
        </div>

        <!-- M3 Segmented Button Group -->
        <div
          role="group"
          aria-label="Фильтр туров"
          class="inline-flex items-center p-1 rounded-full bg-[var(--md-sys-color-surface-container)] border border-[var(--md-sys-color-outline-variant)] self-start sm:self-auto"
        >
          <button
            type="button"
            (click)="filter.set('all')"
            class="min-h-[38px] px-4 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            [class]="
              filter() === 'all'
                ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
            "
          >
            Все ({{ store.tours().length }})
          </button>
          <button
            type="button"
            (click)="filter.set('upcoming')"
            class="min-h-[38px] px-4 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            [class]="
              filter() === 'upcoming'
                ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
            "
          >
            Предстоящие
          </button>
          <button
            type="button"
            (click)="filter.set('completed')"
            class="min-h-[38px] px-4 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            [class]="
              filter() === 'completed'
                ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
            "
          >
            Архив
          </button>
        </div>
      </div>

      <!-- Tour Cards List -->
      @if (filteredTours().length === 0) {
        <div class="m3-surface-card p-10 text-center">
          <mat-icon class="!text-[36px] !w-9 !h-9 text-[var(--md-sys-color-on-surface-variant)]">luggage</mat-icon>
          <h3 class="mt-3 font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
            Туров в этой категории пока нет
          </h3>
          <p class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">
            Переключите фильтр или напишите менеджеру для подбора новой поездки.
          </p>
          <button
            type="button"
            (click)="filter.set('all')"
            class="mt-4 min-h-[44px] px-5 py-2 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold cursor-pointer"
          >
            Показать все туры
          </button>
        </div>
      } @else {
        <div class="space-y-6">
          @for (tour of filteredTours(); track tour.id) {
            <article class="m3-surface-card overflow-hidden">
              <!-- Top Summary Band -->
              <div class="grid grid-cols-1 lg:grid-cols-12 items-stretch">
                <div class="relative lg:col-span-4 min-h-[210px] bg-gradient-to-br from-[#164d55] to-[#0b2a2f]">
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
                  <div class="absolute inset-x-0 bottom-0 p-5 text-white">
                    <div class="text-xs font-mono-num text-white/85">
                      {{ tour.contractNumber }} · Bitrix24 {{ tour.bitrixDealId }}
                    </div>
                    <h3 class="mt-1 font-display text-xl font-bold text-white">
                      {{ tour.title }}
                    </h3>
                    <p class="text-xs text-white/90 mt-0.5">
                      {{ tour.hotelName }} {{ tour.hotelStars }}★
                    </p>
                  </div>
                </div>

                <div class="lg:col-span-8 p-6 flex flex-col justify-between gap-5">
                  <div>
                    <div class="flex flex-wrap items-center justify-between gap-3">
                      <div
                        class="inline-flex items-center gap-2 text-sm font-semibold"
                        [class]="stageColorClass(tour)"
                      >
                        <mat-icon class="!text-[20px] !w-5 !h-5">{{ stageIcon(tour) }}</mat-icon>
                        <span>{{ tour.stageLabel }}</span>
                      </div>
                      <div class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                        {{ formatDateRange(tour.startDate, tour.endDate) }} · {{ tour.nights }} ночей
                      </div>
                    </div>

                    <div class="mt-3 text-sm text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap gap-x-3 gap-y-1">
                      <span>{{ tour.roomType }}</span>
                      <span aria-hidden="true">·</span>
                      <span>{{ tour.mealPlan }}</span>
                      <span aria-hidden="true">·</span>
                      <span>Гости: {{ tour.tourists.length }}</span>
                    </div>

                    <!-- Stage Timeline -->
                    <ol class="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[var(--md-sys-color-outline-variant)]">
                      @for (step of tour.statusSteps; track step.key) {
                        <li class="flex flex-col gap-1">
                          <div class="flex items-center gap-2">
                            <span
                              class="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                              [class]="
                                step.completed
                                  ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                                  : step.current
                                    ? 'bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)]'
                                    : 'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]'
                              "
                            >
                              <mat-icon class="!text-[12px] !w-3 !h-3">
                                {{ step.completed ? 'check' : step.current ? 'more_horiz' : 'remove' }}
                              </mat-icon>
                            </span>
                            <span class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                              {{ step.dateLabel }}
                            </span>
                          </div>
                          <span class="text-xs font-medium text-[var(--md-sys-color-on-surface)]">
                            {{ step.label }}
                          </span>
                        </li>
                      }
                    </ol>
                  </div>

                  <!-- Financial Summary & Actions -->
                  <div class="pt-4 border-t border-[var(--md-sys-color-outline-variant)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <div>
                        <span class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Стоимость: </span>
                        <span class="font-mono-num text-sm font-bold text-[var(--md-sys-color-on-surface)]">
                          {{ tour.totalAmount | rub }}
                        </span>
                      </div>
                      @if (tour.totalAmount > tour.paidAmount) {
                        <div>
                          <span class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Остаток: </span>
                          <span class="font-mono-num text-sm font-bold text-[var(--md-sys-color-tertiary)]">
                            {{ tour.totalAmount - tour.paidAmount | rub }}
                          </span>
                        </div>
                      } @else {
                        <span class="text-xs font-semibold text-[var(--md-sys-color-success)]">
                          Оплачено 100%
                        </span>
                      }
                    </div>

                    <div class="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        matRipple
                        (click)="store.navigate('documents', tour.id)"
                        class="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
                      >
                        <mat-icon class="!text-[16px] !w-4 !h-4">folder_open</mat-icon>
                        <span>Документы ({{ docsCountForTour(tour.id) }})</span>
                      </button>

                      @if (tour.totalAmount > tour.paidAmount) {
                        <button
                          type="button"
                          matRipple
                          (click)="store.navigate('payments', tour.id)"
                          class="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-xs font-semibold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                        >
                          <mat-icon class="!text-[16px] !w-4 !h-4">credit_card</mat-icon>
                          <span>Доплатить</span>
                        </button>
                      }

                      <button
                        type="button"
                        (click)="toggleDetails(tour.id)"
                        [attr.aria-expanded]="isExpanded(tour.id)"
                        class="inline-flex items-center gap-1 min-h-[42px] px-3.5 py-2 rounded-full border border-[var(--md-sys-color-outline-variant)] text-xs font-medium text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <span>{{ isExpanded(tour.id) ? 'Свернуть' : 'Перелёты и состав' }}</span>
                        <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">
                          {{ isExpanded(tour.id) ? 'expand_less' : 'expand_more' }}
                        </mat-icon>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Expandable Flights, Transfer, Insurance & Tourists -->
              @if (isExpanded(tour.id)) {
                <div class="p-6 bg-[var(--md-sys-color-surface-container-low)] border-t border-[var(--md-sys-color-outline-variant)] grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <!-- Flights -->
                  <div class="lg:col-span-7 space-y-3">
                    <h4 class="font-display text-sm font-bold text-[var(--md-sys-color-on-surface)]">
                      Авиаперелёт
                    </h4>
                    <div class="divide-y divide-[var(--md-sys-color-outline-variant)] border border-[var(--md-sys-color-outline-variant)] rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] overflow-hidden">
                      @for (flight of tour.flights; track flight.flightNumber) {
                        <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div class="text-xs font-medium text-[var(--md-sys-color-primary)]">
                              {{ flight.direction === 'outbound' ? 'Туда' : 'Обратно' }} · {{ flight.airline }} {{ flight.flightNumber }}
                            </div>
                            <div class="mt-1 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                              {{ flight.departureCity }} ({{ flight.departureAirport }}) → {{ flight.arrivalCity }} ({{ flight.arrivalAirport }})
                            </div>
                            <div class="mt-0.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                              Багаж: {{ flight.baggage }}
                            </div>
                          </div>
                          <div class="text-left sm:text-right font-mono-num text-xs text-[var(--md-sys-color-on-surface)] shrink-0">
                            <div>Вылет: <strong>{{ flight.departureDateTime }}</strong></div>
                            <div class="text-[var(--md-sys-color-on-surface-variant)] mt-0.5">Прилёт: {{ flight.arrivalDateTime }}</div>
                          </div>
                        </div>
                      }
                    </div>
                  </div>

                  <!-- Services & Tourists -->
                  <div class="lg:col-span-5 space-y-4">
                    <div>
                      <h4 class="font-display text-sm font-bold text-[var(--md-sys-color-on-surface)]">
                        Трансфер и страховка
                      </h4>
                      <dl class="mt-2 space-y-2 text-sm">
                        <div>
                          <dt class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Трансфер</dt>
                          <dd class="text-[var(--md-sys-color-on-surface)]">{{ tour.transferInfo }}</dd>
                        </div>
                        <div>
                          <dt class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Страхование</dt>
                          <dd class="text-[var(--md-sys-color-on-surface)]">{{ tour.insuranceSummary }}</dd>
                        </div>
                      </dl>
                    </div>

                    <div class="pt-3 border-t border-[var(--md-sys-color-outline-variant)]">
                      <h4 class="font-display text-sm font-bold text-[var(--md-sys-color-on-surface)]">
                        Туристы по договору
                      </h4>
                      <ul class="mt-2 space-y-1 text-sm text-[var(--md-sys-color-on-surface)]">
                        @for (person of tour.tourists; track person) {
                          <li class="flex items-center gap-2">
                            <mat-icon class="!text-[16px] !w-4 !h-4 text-[var(--md-sys-color-on-surface-variant)]">person</mat-icon>
                            <span>{{ person }}</span>
                          </li>
                        }
                      </ul>
                    </div>

                    <button
                      type="button"
                      (click)="store.navigate('chat', tour.id)"
                      class="inline-flex items-center gap-2 min-h-[40px] text-sm font-semibold text-[var(--md-sys-color-primary)] hover:underline cursor-pointer"
                    >
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">chat</mat-icon>
                      <span>Задать вопрос менеджеру по этому туру</span>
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

  readonly filter = signal<TourFilter>('all');
  readonly expandedIds = signal<Set<string>>(new Set(['tour-maldives-4812']));

  readonly filteredTours = computed<TourBooking[]>(() => {
    const all = this.store.tours();
    const mode = this.filter();
    if (mode === 'upcoming') {
      return all.filter((t) => t.stage !== 'completed');
    }
    if (mode === 'completed') {
      return all.filter((t) => t.stage === 'completed');
    }
    return all;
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
