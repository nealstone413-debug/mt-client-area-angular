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
    <div class="space-y-6">
      <!-- Dominant Hero Anchor: Next Upcoming Tour -->
      @if (heroTour(); as tour) {
        <section
          aria-label="Ближайшее путешествие"
          class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
        >
          <!-- Editorial Media Column -->
          <div class="relative lg:col-span-5 min-h-[240px] lg:min-h-[340px] bg-gradient-to-br from-[#164d55] to-[#0b2a2f]">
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
            <div class="absolute inset-x-0 bottom-0 p-6 text-white">
              <p class="text-xs font-medium text-white/85">
                Договор {{ tour.contractNumber }} · {{ tour.nights }} ночей
              </p>
              <h2 class="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                {{ tour.title }}
              </h2>
              <p class="mt-1 text-sm text-white/90">
                {{ tour.hotelName }} {{ tour.hotelStars }}★ · {{ tour.roomType }}
              </p>
            </div>
          </div>

          <!-- Status, Dates & Immediate Actions -->
          <div class="lg:col-span-7 p-6 sm:p-7 flex flex-col justify-between gap-6">
            <div>
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-success)]">
                  <mat-icon class="!text-[20px] !w-5 !h-5">verified</mat-icon>
                  <span>{{ tour.stageLabel }}</span>
                </div>
                @if (tour.daysUntilDeparture !== null) {
                  <span class="font-mono-num text-sm font-semibold text-[var(--md-sys-color-tertiary)]">
                    Вылет через {{ tour.daysUntilDeparture }} дн.
                  </span>
                }
              </div>

              <!-- Key Trip Facts Row (Unboxed Typography) -->
              <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                <span>18 дек — 26 дек 2026</span>
                <span aria-hidden="true">·</span>
                <span>{{ tour.mealPlan }}</span>
                <span aria-hidden="true">·</span>
                <span>{{ tour.tourists.length }} туриста</span>
              </div>

              <!-- Material 3 Horizontal Stage Stepper -->
              <div class="mt-6">
                <p class="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)] mb-3">
                  Этапы оформления путёвки (Bitrix24)
                </p>
                <ol class="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  @for (step of tour.statusSteps; track step.key) {
                    <li class="flex flex-col gap-1.5">
                      <div class="flex items-center gap-2">
                        <span
                          class="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
                          [class]="
                            step.completed
                              ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                              : step.current
                                ? 'bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)]'
                                : 'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]'
                          "
                        >
                          <mat-icon class="!text-[14px] !w-3.5 !h-3.5">
                            {{ step.completed ? 'check' : step.current ? 'schedule' : 'radio_button_unchecked' }}
                          </mat-icon>
                        </span>
                        <span class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                          {{ step.dateLabel }}
                        </span>
                      </div>
                      <span
                        class="text-xs leading-snug"
                        [class]="
                          step.completed || step.current
                            ? 'font-medium text-[var(--md-sys-color-on-surface)]'
                            : 'text-[var(--md-sys-color-on-surface-variant)]'
                        "
                      >
                        {{ step.label }}
                      </span>
                    </li>
                  }
                </ol>
              </div>
            </div>

            <!-- Flight Snippet & Primary CTA Row -->
            <div class="pt-5 border-t border-[var(--md-sys-color-outline-variant)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              @if (tour.flights[0]; as outbound) {
                <div class="text-sm">
                  <div class="font-medium text-[var(--md-sys-color-on-surface)]">
                    {{ outbound.airline }} {{ outbound.flightNumber }} · {{ outbound.departureCity }} → {{ outbound.arrivalCity }}
                  </div>
                  <div class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
                    {{ outbound.departureDateTime }} ({{ outbound.departureAirport }})
                  </div>
                </div>
              }

              <div class="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('documents', tour.id)"
                  class="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">folder_open</mat-icon>
                  <span>Документы к вылету</span>
                </button>
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('tours', tour.id)"
                  class="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-full border border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface)] text-sm font-medium hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Детали тура</span>
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">arrow_forward</mat-icon>
                </button>
              </div>
            </div>
          </div>
        </section>
      }

      <!-- 4-Column Full-Width KPI Summary Strip -->
      <section aria-label="Сводка по кабинету" class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          matRipple
          (click)="store.navigate('tours')"
          class="m3-surface-card p-5 text-left hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors cursor-pointer"
        >
          <div class="flex items-center justify-between text-[var(--md-sys-color-on-surface-variant)]">
            <span class="text-xs font-medium">Активные туры</span>
            <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-primary)]">flight_takeoff</mat-icon>
          </div>
          <div class="mt-2 font-display font-mono-num text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
            {{ activeToursCount() }}
          </div>
          <p class="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
            Всего поездок в истории: {{ store.tours().length }}
          </p>
        </button>

        <button
          type="button"
          matRipple
          (click)="store.navigate('documents')"
          class="m3-surface-card p-5 text-left hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors cursor-pointer"
        >
          <div class="flex items-center justify-between text-[var(--md-sys-color-on-surface-variant)]">
            <span class="text-xs font-medium">Готовые документы</span>
            <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-success)]">description</mat-icon>
          </div>
          <div class="mt-2 font-display font-mono-num text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
            {{ store.readyDocumentsCount() }} / {{ store.documents().length }}
          </div>
          <p class="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
            Ваучеры, билеты, полисы и чеки
          </p>
        </button>

        <button
          type="button"
          matRipple
          (click)="store.navigate('payments')"
          class="m3-surface-card p-5 text-left hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors cursor-pointer"
        >
          <div class="flex items-center justify-between text-[var(--md-sys-color-on-surface-variant)]">
            <span class="text-xs font-medium">Остаток к оплате</span>
            <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-tertiary)]">payments</mat-icon>
          </div>
          <div class="mt-2 font-display font-mono-num text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
            {{ store.totalRemainingBalance() | rub }}
          </div>
          <p class="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
            @if (store.totalRemainingBalance() > 0) {
              Доступна частичная оплата онлайн
            } @else {
              Все активные договоры оплачены
            }
          </p>
        </button>

        <button
          type="button"
          matRipple
          (click)="store.navigate('chat')"
          class="m3-surface-card p-5 text-left hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors cursor-pointer"
        >
          <div class="flex items-center justify-between text-[var(--md-sys-color-on-surface-variant)]">
            <span class="text-xs font-medium">Ваш менеджер</span>
            <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-primary)]">chat_bubble_outline</mat-icon>
          </div>
          <div class="mt-2 font-display text-lg font-bold text-[var(--md-sys-color-on-surface)] truncate">
            {{ store.manager()?.fullName }}
          </div>
          <p class="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
            @if (store.unreadMessagesCount() > 0) {
              <span class="font-semibold text-[var(--md-sys-color-tertiary)]">
                Новых сообщений: {{ store.unreadMessagesCount() }}
              </span>
            } @else {
              На связи в рабочие часы
            }
          </p>
        </button>
      </section>

      <!-- Two-Column Workspace: Instant Document Access + Payment / Concierge -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- Quick Documents Access (Core Emphasis) -->
        <section class="lg:col-span-7 m3-surface-card overflow-hidden">
          <div class="px-6 py-5 border-b border-[var(--md-sys-color-outline-variant)] flex items-center justify-between gap-4">
            <div>
              <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
                Быстрый доступ к документам
              </h3>
              <p class="text-xs text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
                Готовый комплект для ближайшего вылета на Мальдивы
              </p>
            </div>
            <button
              type="button"
              (click)="store.navigate('documents')"
              class="text-sm font-medium text-[var(--md-sys-color-primary)] hover:underline whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] px-2"
            >
              Все документы
            </button>
          </div>

          <div class="divide-y divide-[var(--md-sys-color-outline-variant)]">
            @for (doc of quickDocuments(); track doc.id) {
              <div class="px-6 py-4 flex items-center justify-between gap-4 hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors">
                <div class="flex items-start gap-3.5 min-w-0">
                  <div class="w-10 h-10 rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0 mt-0.5">
                    <mat-icon class="!text-[20px] !w-5 !h-5">{{ iconForDoc(doc.type) }}</mat-icon>
                  </div>
                  <div class="min-w-0">
                    <div class="text-sm font-semibold text-[var(--md-sys-color-on-surface)] truncate">
                      {{ doc.title }}
                    </div>
                    <div class="mt-0.5 text-xs text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-2">
                      <span>{{ doc.typeLabel }}</span>
                      <span aria-hidden="true">·</span>
                      <span class="font-mono-num">{{ doc.fileFormat }}, {{ doc.fileSize }}</span>
                      <span aria-hidden="true">·</span>
                      <span>{{ doc.updatedAt }}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  matRipple
                  (click)="store.downloadDocument(doc)"
                  [attr.aria-label]="'Скачать ' + doc.title"
                  class="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-full bg-[var(--md-sys-color-surface-container)] hover:bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-surface)] hover:text-[var(--md-sys-color-on-primary-container)] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <mat-icon class="!text-[16px] !w-4 !h-4">download</mat-icon>
                  <span>Скачать</span>
                </button>
              </div>
            }
          </div>
        </section>

        <!-- Right Column: Pending Payment Action + Personal Manager -->
        <div class="lg:col-span-5 space-y-6">
          @if (firstUnpaidTour(); as unpaid) {
            <section class="m3-surface-tonal p-6">
              <div class="flex items-center gap-2 text-xs font-semibold text-[var(--md-sys-color-warning)]">
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">schedule</mat-icon>
                <span>Ожидает доплаты по договору {{ unpaid.contractNumber }}</span>
              </div>
              <h3 class="mt-2 font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
                {{ unpaid.title }}
              </h3>
              <p class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                {{ unpaid.hotelName }} · Вылет 02 мая 2027
              </p>

              <!-- Progress bar -->
              <div class="mt-4">
                <div class="flex items-center justify-between text-xs mb-1.5">
                  <span class="text-[var(--md-sys-color-on-surface-variant)]">
                    Оплачено {{ unpaid.paidAmount | rub }} из {{ unpaid.totalAmount | rub }}
                  </span>
                  <span class="font-mono-num font-semibold text-[var(--md-sys-color-on-surface)]">
                    {{ paymentPercent(unpaid.paidAmount, unpaid.totalAmount) }}%
                  </span>
                </div>
                <div class="h-2 rounded-full bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
                  <div
                    class="h-full rounded-full bg-[var(--md-sys-color-tertiary)] transition-all duration-300"
                    [style.width.%]="paymentPercent(unpaid.paidAmount, unpaid.totalAmount)"
                  ></div>
                </div>
              </div>

              <div class="mt-5 flex items-center justify-between gap-4">
                <div>
                  <div class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Остаток до 15 мар 2027</div>
                  <div class="font-display font-mono-num text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                    {{ unpaid.totalAmount - unpaid.paidAmount | rub }}
                  </div>
                </div>
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('payments', unpaid.id)"
                  class="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-sm font-semibold hover:opacity-95 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">credit_card</mat-icon>
                  <span>Оплатить</span>
                </button>
              </div>
            </section>
          }

          <!-- Personal Manager Concierge Card -->
          @if (store.manager(); as mgr) {
            <section class="m3-surface-card p-6">
              <div class="flex items-center gap-4">
                <img
                  [src]="mgr.avatarUrl"
                  [alt]="mgr.fullName"
                  referrerpolicy="no-referrer"
                  class="w-14 h-14 rounded-full object-cover border border-[var(--md-sys-color-outline-variant)] shrink-0"
                />
                <div class="min-w-0">
                  <div class="text-xs font-medium text-[var(--md-sys-color-primary)]">
                    Персональный менеджер
                  </div>
                  <h3 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)] truncate">
                    {{ mgr.fullName }}
                  </h3>
                  <p class="text-xs text-[var(--md-sys-color-on-surface-variant)] truncate">
                    {{ mgr.workingHours }}
                  </p>
                </div>
              </div>

              @if (latestManagerMessage(); as lastMsg) {
                <p class="mt-4 text-sm text-[var(--md-sys-color-on-surface-variant)] line-clamp-3">
                  «{{ lastMsg.text }}»
                </p>
              }

              <div class="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('chat')"
                  class="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-sm font-semibold hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">forum</mat-icon>
                  <span>Открыть чат</span>
                </button>
                <a
                  [href]="'tel:' + mgr.phone"
                  class="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2.5 rounded-full border border-[var(--md-sys-color-outline-variant)] text-sm font-medium text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors whitespace-nowrap"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">call</mat-icon>
                  <span>Позвонить</span>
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

  readonly activeToursCount = computed(
    () => this.store.tours().filter((t) => t.stage !== 'completed').length,
  );

  readonly firstUnpaidTour = computed(
    () => this.store.unpaidTours()[0] ?? null,
  );

  readonly quickDocuments = computed<TravelDocument[]>(() => {
    const hero = this.heroTour();
    const docs = this.store.documents().filter((d) => d.status === 'ready');
    if (!hero) return docs.slice(0, 4);
    const heroDocs = docs.filter((d) => d.tourId === hero.id);
    return (heroDocs.length > 0 ? heroDocs : docs).slice(0, 4);
  });

  readonly latestManagerMessage = computed(() => {
    const list = this.store
      .messages()
      .filter((m) => m.sender === 'manager');
    return list[list.length - 1] ?? null;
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
