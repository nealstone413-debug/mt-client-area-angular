import {ChangeDetectionStrategy, Component, computed, inject} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {RubPipe} from '../../shared/rub-pipe';
import type {DocumentType, TravelDocument} from '../../../shared/portal.models';

@Component({
  selector: 'app-overview-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatRippleModule, RubPipe],
  template: `
    <div class="space-y-8">
      <!-- 1. Dominant Focal Anchor: Next Upcoming Tour (Borderless M3 Elevated Surface) -->
      @if (heroTour(); as tour) {
        <section
          aria-label="Ближайшее путешествие"
          class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
        >
          <!-- Editorial Media Column -->
          <div class="relative lg:col-span-5 min-h-[280px] lg:min-h-[410px] bg-gradient-to-br from-[#164d55] to-[#0b2a2f]">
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
            <div class="absolute inset-x-0 bottom-0 p-7 sm:p-8 text-white">
              <p class="text-sm font-medium text-white/85">
                Договор {{ tour.contractNumber }} · {{ tour.nights }} ночей
              </p>
              <h2 class="mt-1.5 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                {{ tour.title }}
              </h2>
              <p class="mt-1.5 text-base text-white/90">
                {{ tour.hotelName }} {{ tour.hotelStars }}★ · {{ tour.roomType }}
              </p>
            </div>
          </div>

          <!-- Status, Timeline & Large Primary Actions -->
          <div class="lg:col-span-7 p-7 sm:p-9 flex flex-col justify-between gap-8">
            <div class="space-y-6">
              <div class="flex flex-wrap items-center justify-between gap-4">
                <div class="inline-flex items-center gap-2.5 text-base font-bold text-[var(--md-sys-color-success)]">
                  <mat-icon class="!text-[24px] !w-6 !h-6">verified</mat-icon>
                  <span>{{ tour.stageLabel }}</span>
                </div>
                @if (tour.daysUntilDeparture !== null) {
                  <span class="font-display font-mono-num text-base font-bold text-[var(--md-sys-color-tertiary)]">
                    Вылет через {{ tour.daysUntilDeparture }} дн.
                  </span>
                }
              </div>

              <!-- Unboxed Key Trip Facts -->
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-[15px] text-[var(--md-sys-color-on-surface-variant)]">
                <span class="font-medium text-[var(--md-sys-color-on-surface)]">18 дек — 26 дек 2026</span>
                <span aria-hidden="true">·</span>
                <span>{{ tour.mealPlan }}</span>
                <span aria-hidden="true">·</span>
                <span>{{ tour.tourists.length }} туриста</span>
              </div>

              <!-- Clean Spacious 4-Stage Progress -->
              <ol class="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
                @for (step of tour.statusSteps; track step.key) {
                  <li class="flex flex-col gap-2">
                    <div class="flex items-center gap-2.5">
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

            <!-- Flight Info + Large Filled & Tonal CTAs (Zero Outlined Buttons) -->
            <div class="space-y-5">
              @if (tour.flights[0]; as outbound) {
                <div class="p-4 sm:p-5 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div class="text-[15px] font-semibold text-[var(--md-sys-color-on-surface)]">
                    {{ outbound.airline }} {{ outbound.flightNumber }} · {{ outbound.departureCity }} → {{ outbound.arrivalCity }}
                  </div>
                  <div class="text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                    {{ outbound.departureDateTime }} ({{ outbound.departureAirport }})
                  </div>
                </div>
              }

              <div class="flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('documents', tour.id)"
                  class="inline-flex items-center justify-center gap-2.5 min-h-[54px] px-7 py-3.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[15px] font-semibold hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">folder_open</mat-icon>
                  <span>Документы к вылету</span>
                </button>
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('tours', tour.id)"
                  class="inline-flex items-center justify-center gap-2 min-h-[54px] px-6 py-3.5 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-[15px] font-semibold hover:opacity-92 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Все детали тура</span>
                  <mat-icon class="!text-[20px] !w-5 !h-5">arrow_forward</mat-icon>
                </button>
              </div>
            </div>
          </div>
        </section>
      }

      <!-- 2. Two Large Balanced Workspace Blocks (Documents + Payment/Concierge) -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <!-- Left: Essential Departure Documents (Top 3 Large Tactile Rows) -->
        <section class="lg:col-span-7 m3-surface-card p-7 sm:p-8 space-y-6">
          <div class="flex items-center justify-between gap-4">
            <div>
              <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                Главные документы
              </h3>
              <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] mt-1">
                Готовый пакет для вылета на Мальдивы · {{ store.readyDocumentsCount() }} файлов доступно
              </p>
            </div>
            <button
              type="button"
              matRipple
              (click)="store.navigate('documents')"
              class="min-h-[44px] px-4 rounded-full text-sm font-semibold text-[var(--md-sys-color-primary)] hover:bg-[var(--md-sys-color-primary-container)]/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Все документы
            </button>
          </div>

          <div class="space-y-3">
            @for (doc of quickDocuments(); track doc.id) {
              <div class="p-4 sm:p-5 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex items-center justify-between gap-4">
                <div class="flex items-center gap-4 min-w-0">
                  <div class="w-12 h-12 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
                    <mat-icon class="!text-[24px] !w-6 !h-6">{{ iconForDoc(doc.type) }}</mat-icon>
                  </div>
                  <div class="min-w-0">
                    <div class="text-[15px] font-semibold text-[var(--md-sys-color-on-surface)] truncate">
                      {{ doc.title }}
                    </div>
                    <div class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-2">
                      <span>{{ doc.typeLabel }}</span>
                      <span aria-hidden="true">·</span>
                      <span class="font-mono-num">{{ doc.fileFormat }}, {{ doc.fileSize }}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  matRipple
                  (click)="store.downloadDocument(doc)"
                  [attr.aria-label]="'Скачать ' + doc.title"
                  class="inline-flex items-center gap-2 min-h-[46px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-sm font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5">download</mat-icon>
                  <span class="hidden sm:inline">Скачать</span>
                </button>
              </div>
            }
          </div>
        </section>

        <!-- Right: Priority Payment Surface + Personal Manager Card -->
        <div class="lg:col-span-5 space-y-6">
          @if (firstUnpaidTour(); as unpaid) {
            <section class="m3-surface-tonal p-7 sm:p-8 space-y-5">
              <div class="flex items-center gap-2 text-sm font-bold text-[var(--md-sys-color-warning)]">
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">schedule</mat-icon>
                <span>Ожидает доплаты</span>
              </div>

              <div>
                <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                  {{ unpaid.title }}
                </h3>
                <p class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                  {{ unpaid.hotelName }} · до 15 мар 2027
                </p>
              </div>

              <div>
                <div class="flex items-baseline justify-between text-sm mb-2">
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
                <p class="mt-2 text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                  Внесено {{ unpaid.paidAmount | rub }} из {{ unpaid.totalAmount | rub }} ({{ paymentPercent(unpaid.paidAmount, unpaid.totalAmount) }}%)
                </p>
              </div>

              <button
                type="button"
                matRipple
                (click)="store.navigate('payments', unpaid.id)"
                class="w-full inline-flex items-center justify-center gap-2.5 min-h-[54px] px-6 py-3.5 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-[15px] font-semibold hover:opacity-95 active:scale-[0.98] transition-all cursor-pointer"
              >
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">credit_card</mat-icon>
                <span>Внести оплату онлайн</span>
              </button>
            </section>
          }

          @if (store.manager(); as mgr) {
            <section class="m3-surface-card p-7 space-y-5">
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
                  <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)] truncate">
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
                  class="flex-1 inline-flex items-center justify-center gap-2 min-h-[50px] px-5 py-3 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-[15px] font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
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
                  class="min-h-[50px] min-w-[50px] rounded-full bg-[var(--md-sys-color-surface-container)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] flex items-center justify-center hover:opacity-85 transition-opacity shrink-0"
                >
                  <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">call</mat-icon>
                </a>
              </div>
            </section>
          }
        </div>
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

  readonly quickDocuments = computed<TravelDocument[]>(() => {
    const hero = this.heroTour();
    const docs = this.store.documents().filter((d) => d.status === 'ready');
    if (!hero) return docs.slice(0, 3);
    const heroDocs = docs.filter((d) => d.tourId === hero.id);
    return (heroDocs.length > 0 ? heroDocs : docs).slice(0, 3);
  });

  paymentPercent(paid: number, total: number): number {
    if (total <= 0) return 100;
    return Math.min(100, Math.round((paid / total) * 100));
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
}
