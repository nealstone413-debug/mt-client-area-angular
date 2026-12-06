import {ChangeDetectionStrategy, Component, computed, inject} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {RubPipe} from '../../shared/rub-pipe';

@Component({
  selector: 'app-overview-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatRippleModule, RubPipe],
  template: `
    <div class="space-y-2">
      <!-- 1. Hero Surface (Upcoming Tour Summary & Direct Entry to Tour Details) -->
      @if (heroTour(); as tour) {
        <section
          aria-label="Ближайшее путешествие"
          class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
        >
          <div class="relative lg:col-span-5 min-h-[280px] lg:min-h-[400px] bg-gradient-to-br from-[#164d55] to-[#0b2a2f]">
            <img
              [src]="tour.imageUrl"
              [alt]="tour.hotelName + ', ' + tour.resort"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover lg:absolute lg:inset-0"
            />
            <div
              class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent"
              aria-hidden="true"
            ></div>
            <div class="absolute inset-x-0 bottom-0 p-6 sm:p-8 text-white">
              <p class="text-sm font-medium text-white/85">
                Договор {{ tour.contractNumber }} · {{ tour.nights }} ночей
              </p>
              <h2 class="mt-2 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                {{ tour.title }}
              </h2>
              <p class="mt-2 text-base text-white/90">
                {{ tour.hotelName }} {{ tour.hotelStars }}★ · {{ tour.roomType }}
              </p>
            </div>
          </div>

          <div class="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div class="space-y-6">
              <div class="flex flex-wrap items-center justify-between gap-4">
                <div class="inline-flex items-center gap-2 text-base font-bold text-[var(--md-sys-color-success)]">
                  <mat-icon class="!text-[24px] !w-6 !h-6">verified</mat-icon>
                  <span>{{ tour.stageLabel }}</span>
                </div>
                @if (tour.daysUntilDeparture !== null) {
                  <span class="font-display font-mono-num text-base font-bold text-[var(--md-sys-color-tertiary)]">
                    Вылет через {{ tour.daysUntilDeparture }} дн.
                  </span>
                }
              </div>

              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-[15px] text-[var(--md-sys-color-on-surface-variant)]">
                <span class="font-medium text-[var(--md-sys-color-on-surface)]">18 дек — 26 дек 2026</span>
                <span aria-hidden="true">·</span>
                <span>{{ tour.mealPlan }}</span>
                <span aria-hidden="true">·</span>
                <span>{{ tour.tourists.length }} туриста</span>
              </div>

              <!-- 4-Step Progress -->
              <ol class="grid grid-cols-2 sm:grid-cols-4 gap-4">
                @for (step of tour.statusSteps; track step.key) {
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
                      <span class="text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                        {{ step.dateLabel }}
                      </span>
                    </div>
                    <span
                      class="text-sm leading-snug"
                      [class]="
                        step.completed || step.current
                          ? 'font-semibold text-[var(--md-sys-color-on-surface)]'
                          : 'text-[var(--md-sys-color-on-surface-variant)]'
                      "
                    >
                      {{ step.label }}
                    </span>
                  </li>
                }
              </ol>
            </div>

            <!-- Flight Info + Primary Tour Detail CTA -->
            <div class="space-y-4">
              @if (tour.flights[0]; as outbound) {
                <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div class="text-[15px] font-semibold text-[var(--md-sys-color-on-surface)]">
                    {{ outbound.airline }} {{ outbound.flightNumber }} · {{ outbound.departureCity }} → {{ outbound.arrivalCity }}
                  </div>
                  <div class="text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                    {{ outbound.departureDateTime }} ({{ outbound.departureAirport }})
                  </div>
                </div>
              }

              <div class="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  matRipple
                  (click)="store.openTourDetails(tour.id)"
                  class="inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[15px] font-semibold hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">luggage</mat-icon>
                  <span>Детали тура и документы</span>
                </button>
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('tours')"
                  class="inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-[15px] font-semibold hover:opacity-92 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Все мои туры</span>
                  <mat-icon class="!text-[20px] !w-5 !h-5">arrow_forward</mat-icon>
                </button>
              </div>
            </div>
          </div>
        </section>
      }

      <!-- 2. Two-Pane Grid (8px gap between cards: Payment Action & Personal Manager) -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-stretch">
        @if (firstUnpaidTour(); as unpaid) {
          <section class="lg:col-span-7 m3-surface-tonal p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div class="space-y-2">
              <div class="flex items-center gap-2 text-sm font-bold text-[var(--md-sys-color-warning)]">
                <mat-icon class="!text-[20px] !w-5 !h-5">schedule</mat-icon>
                <span>Ожидает доплаты</span>
              </div>
              <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                {{ unpaid.title }}
              </h3>
              <p class="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {{ unpaid.hotelName }} · срок до {{ unpaid.paymentDueDate }}
              </p>
            </div>

            <div class="space-y-2">
              <div class="flex items-baseline justify-between text-sm">
                <span class="text-[var(--md-sys-color-on-surface-variant)]">Остаток по договору</span>
                <span class="font-display font-mono-num text-2xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                  {{ unpaid.totalAmount - unpaid.paidAmount | rub }}
                </span>
              </div>
              <div class="h-3 rounded-full bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
                <div
                  class="h-full rounded-full bg-[var(--md-sys-color-tertiary)] transition-all duration-300"
                  [style.width.%]="paymentPercent(unpaid.paidAmount, unpaid.totalAmount)"
                ></div>
              </div>
              <p class="text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                Внесено {{ unpaid.paidAmount | rub }} из {{ unpaid.totalAmount | rub }} ({{ paymentPercent(unpaid.paidAmount, unpaid.totalAmount) }}%)
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <button
                type="button"
                matRipple
                (click)="store.navigate('payments', unpaid.id)"
                class="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-[15px] font-semibold hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer"
              >
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">credit_card</mat-icon>
                <span>Внести оплату онлайн</span>
              </button>
              <button
                type="button"
                matRipple
                (click)="store.openTourDetails(unpaid.id)"
                class="inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface)] text-[15px] font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
              >
                <span>Открыть путёвку</span>
                <mat-icon class="!text-[20px] !w-5 !h-5">arrow_forward</mat-icon>
              </button>
            </div>
          </section>
        } @else {
          <section class="lg:col-span-7 m3-surface-tonal p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div class="space-y-2">
              <div class="inline-flex items-center gap-2 text-sm font-bold text-[var(--md-sys-color-success)]">
                <mat-icon class="!text-[20px] !w-5 !h-5">verified</mat-icon>
                <span>Все туры оплачены</span>
              </div>
              <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                Активные бронирования готовы
              </h3>
              <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)]">
                Откройте нужный тур в разделе «Мои туры», чтобы посмотреть ваучеры, авиабилеты, полисы и состав туристов.
              </p>
            </div>

            <div>
              <button
                type="button"
                matRipple
                (click)="store.navigate('tours')"
                class="inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[15px] font-semibold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
              >
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">luggage</mat-icon>
                <span>Перейти к моим турам</span>
              </button>
            </div>
          </section>
        }

        @if (store.manager(); as mgr) {
          <section class="lg:col-span-5 m3-surface-card p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div class="flex items-center gap-4">
              <img
                [src]="mgr.avatarUrl"
                [alt]="mgr.fullName"
                referrerpolicy="no-referrer"
                class="w-16 h-16 rounded-full object-cover shrink-0"
              />
              <div class="min-w-0">
                <div class="text-sm font-semibold text-[var(--md-sys-color-primary)]">
                  Персональный менеджер
                </div>
                <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)] truncate mt-1">
                  {{ mgr.fullName }}
                </h3>
                <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] truncate">
                  {{ mgr.workingHours }}
                </p>
              </div>
            </div>

            <div class="flex items-center gap-3">
              <button
                type="button"
                matRipple
                (click)="store.navigate('chat')"
                class="flex-1 inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-[15px] font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
              >
                <mat-icon class="!text-[20px] !w-5 !h-5">forum</mat-icon>
                <span>Написать в чат</span>
                @if (store.unreadMessagesCount() > 0) {
                  <span class="font-mono-num">({{ store.unreadMessagesCount() }})</span>
                }
              </button>
              <a
                [href]="'tel:' + mgr.phone"
                aria-label="Позвонить менеджеру"
                class="h-14 w-14 rounded-full bg-[var(--md-sys-color-surface-container)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] flex items-center justify-center hover:opacity-85 transition-opacity shrink-0"
              >
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">call</mat-icon>
              </a>
            </div>
          </section>
        }
      </div>
    </div>
  `,
})
export class OverviewView {
  readonly store = inject(PortalStore);

  readonly heroTour = computed(() => this.store.upcomingTour());

  readonly firstUnpaidTour = computed(
    () => this.store.unpaidTours()[0] ?? null,
  );

  paymentPercent(paid: number, total: number): number {
    if (total <= 0) return 100;
    return Math.min(100, Math.round((paid / total) * 100));
  }
}
