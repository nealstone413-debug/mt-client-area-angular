import {TextFieldModule} from '@angular/cdk/text-field';
import {HttpErrorResponse} from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatRippleModule} from '@angular/material/core';
import {MatDialog} from '@angular/material/dialog';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatSelectModule} from '@angular/material/select';
import {firstValueFrom} from 'rxjs';
import type {CustomerBookingDetail, CustomerMoney} from '../../../shared/customer-detail.models';
import type {CustomerChatMessage} from '../../../shared/customer-chat.models';
import type {CustomerPaymentData} from '../../../shared/customer-payment.models';
import type {PaymentMethod} from '../../../shared/portal.models';
import {
  clearCustomerSwrSnapshot,
  readCustomerSwrSnapshot,
  writeCustomerSwrSnapshot,
} from '../../core/customer-swr-cache';
import {PortalStore} from '../../core/portal-store';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {ThemeStore} from '../../core/theme-store';
import {emailAddress} from '../../shared/form-validators';
import {InlineLoader} from '../../shared/inline-loader';
import {BookingCover} from './booking-cover';
import {bookingSteps, type BookingStep} from './customer-booking-steps';
import {isPastBookingDate} from './customer-booking-date';
import {preloadBookings} from './booking-preload';
import {chatFileIcon, chatFileKindLabel, chatImageMime, formatChatFileSize} from './chat-file-type';
import {PaymentSafetyDialog} from './payment-safety-dialog';

type TourFilter = 'upcoming' | 'completed';
type BookingStage = 'booked' | 'awaiting_payment' | 'confirmed' | 'documents_ready' | 'completed';

interface BookingCardItem {
  id: string;
  title: string;
  detail: CustomerBookingDetail | null;
  endDate: string | null;
  stage: BookingStage;
  stageLabel: string;
  completed: boolean;
  nights: number | null;
  daysUntilDeparture: number | null;
  hotelName: string;
  roomType: string;
  mealPlan: string;
  price: CustomerMoney | null;
  paid: CustomerMoney | null;
  balance: CustomerMoney | null;
  balanceAmount: number;
}

interface AggregatedPaymentItem {
  id: string;
  bookingId: string;
  bookingTitle: string;
  amount: number;
  date: string | null;
  status: 'held' | 'completed';
}

@Component({
  selector: 'app-customer-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    TextFieldModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatIconModule,
    MatRippleModule,
    MatProgressBarModule,
    InlineLoader,
    BookingCover,
  ],
  host: {
    '[class]':
      "store.activeSection() === 'chat' ? 'flex-1 flex flex-col min-h-0 h-full overflow-hidden' : 'block'",
  },
  template: `
    @if (loading()) {
      <!-- M3 Initial Loading Skeleton -->
      <div
        class="space-y-2"
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-label="Загрузка личного кабинета"
      >
        <div class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          <div class="lg:col-span-5 min-h-[260px] lg:min-h-[384px] m3-skeleton"></div>
          <div class="lg:col-span-7 p-6 flex flex-col justify-between gap-6">
            <div class="space-y-4">
              <div class="flex items-center gap-3 text-base font-semibold text-[var(--md-sys-color-primary)]">
                <app-inline-loader [size]="20" label="Загружаем данные из Bitrix24" [decorative]="true" />
                <span>Загружаем актуальные бронирования и документы...</span>
              </div>
              <div class="h-8 w-2/3 rounded-xl m3-skeleton"></div>
              <div class="h-5 w-1/2 rounded-lg m3-skeleton"></div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                <div class="h-14 rounded-2xl m3-skeleton"></div>
                <div class="h-14 rounded-2xl m3-skeleton"></div>
                <div class="h-14 rounded-2xl m3-skeleton"></div>
                <div class="h-14 rounded-2xl m3-skeleton"></div>
              </div>
            </div>
            <div class="flex flex-wrap gap-3">
              <div class="h-14 w-48 rounded-full m3-skeleton"></div>
              <div class="h-14 w-40 rounded-full m3-skeleton"></div>
            </div>
          </div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-2">
          <div class="lg:col-span-7 m3-surface-card p-6 space-y-3">
            <div class="h-6 w-48 rounded-lg m3-skeleton"></div>
            <div class="h-20 rounded-2xl m3-skeleton"></div>
            <div class="h-20 rounded-2xl m3-skeleton"></div>
          </div>
          <div class="lg:col-span-5 space-y-2">
            <div class="h-[200px] rounded-3xl m3-skeleton"></div>
            <div class="h-[148px] rounded-3xl m3-skeleton"></div>
          </div>
        </div>
      </div>
    } @else if (error()) {
      <!-- M3 Centered Error Card -->
      <div role="alert" class="m3-surface-card p-6 max-w-lg mx-auto text-center space-y-4">
        <mat-icon class="!text-[48px] !w-12 !h-12 text-[var(--md-sys-color-error)]">cloud_off</mat-icon>
        <h2 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
          Не удалось загрузить данные
        </h2>
        <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
          Не удалось безопасно загрузить данные из CRM. Попробуйте ещё раз или обратитесь к менеджеру.
        </p>
        <div class="flex flex-wrap items-center justify-center gap-2 pt-2">
          <button
            type="button"
            matRipple
            (click)="load()"
            class="h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state cursor-pointer"
          >
            Повторить попытку
          </button>
          <button
            type="button"
            matRipple
            (click)="logoutRequested.emit()"
            class="h-12 px-6 rounded-full text-[var(--md-sys-color-primary)] text-base font-semibold m3-state cursor-pointer"
          >
            Выйти
          </button>
        </div>
      </div>
    } @else if (data(); as result) {
      @switch (store.activeSection()) {
        <!-- ===================== 1. OVERVIEW (matches OverviewView) ===================== -->
        @case ('overview') {
          <div class="space-y-2 m3-section-fade">
            @if (detailError()) {
              <div
                role="alert"
                class="p-4 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-base font-medium flex items-center gap-2"
              >
                <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">error_outline</mat-icon>
                <span>Не удалось загрузить информацию о туре. Попробуйте ещё раз.</span>
              </div>
            }

            @if (heroBooking(); as hero) {
              <section
                aria-label="Ближайшее путешествие"
                class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
              >
                <div class="relative lg:col-span-5 min-h-[280px] lg:min-h-[400px] bg-gradient-to-br from-[#164d55] via-[#0e6d6a] to-[#0b2a2f] overflow-hidden">
                  <app-booking-cover [bookingId]="hero.id" />
                  <div
                    class="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-[#33bdb5]/20 blur-2xl pointer-events-none"
                    aria-hidden="true"
                  ></div>
                  <div
                    class="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent"
                    aria-hidden="true"
                  ></div>

                  <!-- M3 Assist Chip: tour status -->
                  <span
                    class="absolute top-4 left-4 inline-flex items-center gap-2 h-8 pl-2 pr-3 rounded-lg text-base font-semibold shadow-sm"
                    [class]="stageChipClass(hero.stage)"
                  >
                    <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">{{ stageIcon(hero.stage) }}</mat-icon>
                    <span>{{ hero.stageLabel }}</span>
                  </span>

                  <div class="absolute inset-x-0 bottom-0 p-6 text-white">
                    <p class="text-base font-medium text-white/85 tabular-nums">
                      Бронирование №{{ hero.title }}@if (hero.nights !== null) { · {{ hero.nights }} {{ pluralRu(hero.nights, 'ночь', 'ночи', 'ночей') }} }
                    </p>
                    <h2 class="mt-2 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                      {{ hero.title }}
                    </h2>
                    @if (hero.hotelName || hero.roomType) {
                      <p class="mt-2 text-base text-white/90">
                        {{ hero.hotelName }}@if (hero.hotelName && hero.roomType) { · }{{ hero.roomType }}
                      </p>
                    }
                  </div>
                </div>

                <div class="lg:col-span-7 p-6 flex flex-col justify-between gap-6">
                  <div class="space-y-6">
                    <div class="flex flex-wrap items-center justify-between gap-4">
                      @if (hero.daysUntilDeparture !== null) {
                        <span class="tabular-nums text-base font-bold text-[var(--md-sys-color-tertiary)]">
                          @if (hero.daysUntilDeparture === 0) {
                            Вылет сегодня
                          } @else {
                            Вылет через {{ hero.daysUntilDeparture }} дн.
                          }
                        </span>
                      }
                    </div>

                    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-base text-[var(--md-sys-color-on-surface-variant)]">
                      @if (hero.detail && (hero.detail.startDate || hero.detail.endDate)) {
                        <span class="font-medium tabular-nums text-[var(--md-sys-color-on-surface)]">
                          {{ formatDateRange(hero.detail.startDate, hero.detail.endDate) }}
                        </span>
                      }
                      @if (hero.mealPlan) {
                        @if (hero.detail && (hero.detail.startDate || hero.detail.endDate)) { <span aria-hidden="true">·</span> }
                        <span>{{ hero.mealPlan }}</span>
                      }
                      @if (hero.detail && hero.detail.tourists.length > 0) {
                        @if ((hero.detail.startDate || hero.detail.endDate) || hero.mealPlan) { <span aria-hidden="true">·</span> }
                        <span>{{ hero.detail.tourists.length }} {{ pluralRu(hero.detail.tourists.length, 'турист', 'туриста', 'туристов') }}</span>
                      }
                    </div>

                    <!-- 4-Step Progress derived from real CRM fields -->
                    <ol class="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      @for (step of statusSteps(hero.detail); track step.key) {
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
                          <span
                            class="text-base leading-snug"
                            [class.ml-2]="step.key === 'payment'"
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

                  <!-- Primary Tour Detail CTA -->
                  <div class="flex flex-nowrap items-center gap-2">
                    <button
                      type="button"
                      matRipple
                      (click)="openBooking(hero.id)"
                      [disabled]="detailLoading()"
                      [attr.aria-busy]="openingBookingId() === hero.id"
                      class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state disabled:opacity-[0.38] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      @if (openingBookingId() === hero.id) {
                        <app-inline-loader [size]="20" label="Загрузка деталей тура" [decorative]="true" />
                        <span class="truncate">Загрузка...</span>
                      } @else {
                        <mat-icon class="!text-[22px] !w-[22px] !h-[22px] shrink-0">luggage</mat-icon>
                        <span class="truncate">Подробнее</span>
                      }
                    </button>
                    <button
                      type="button"
                      matRipple
                      (click)="store.navigate('tours')"
                      class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-base font-semibold m3-state whitespace-nowrap cursor-pointer"
                    >
                      <span class="truncate">Все туры</span>
                      <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">arrow_forward</mat-icon>
                    </button>
                  </div>
                </div>
              </section>
            } @else {
              <section class="m3-surface-card p-6 text-center space-y-4">
                <mat-icon class="!text-[44px] !w-11 !h-11 text-[var(--md-sys-color-on-surface-variant)]">luggage</mat-icon>
                <h2 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                  Активных бронирований пока нет
                </h2>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                  Как только менеджер оформит тур в CRM, он автоматически появится в вашем личном кабинете.
                </p>
              </section>
            }

            <!-- 2. Two-Pane Grid (Payment Action & Personal Manager Support) -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-stretch">
              @if (firstUnpaidBooking(); as unpaid) {
                <section class="lg:col-span-7 m3-surface-tonal p-6 flex flex-col justify-between gap-6">
                  <div class="space-y-2">
                    <div class="flex items-center gap-2 text-base font-bold text-[var(--md-sys-color-warning)]">
                      <mat-icon class="!text-[20px] !w-5 !h-5">schedule</mat-icon>
                      <span>Ожидает доплаты</span>
                    </div>
                    <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                      {{ unpaid.title }}
                    </h3>
                    @if (unpaid.hotelName || (unpaid.detail && (unpaid.detail.startDate || unpaid.detail.endDate))) {
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                        @if (unpaid.hotelName) { {{ unpaid.hotelName }} }@if (unpaid.hotelName && unpaid.detail && (unpaid.detail.startDate || unpaid.detail.endDate)) { · }@if (unpaid.detail && (unpaid.detail.startDate || unpaid.detail.endDate)) { {{ formatDateRange(unpaid.detail.startDate, unpaid.detail.endDate) }} }
                      </p>
                    }
                  </div>

                  <div class="space-y-2">
                    @if (unpaid.balance; as balance) {
                      <div class="flex items-baseline justify-between text-base">
                        <span class="text-[var(--md-sys-color-on-surface-variant)]">К оплате</span>
                        <span class="font-display tabular-nums text-2xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                          {{ formatMoney(balance) }}
                        </span>
                      </div>
                    }
                    @if (unpaid.price && unpaid.paid) {
                      <div class="h-3 rounded-full bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
                        <div
                          class="h-full rounded-full bg-[var(--md-sys-color-tertiary)] transition-[width] duration-[var(--md-sys-motion-duration-medium2)]"
                          [style.width.%]="paymentPercent(unpaid.price, unpaid.paid)"
                        ></div>
                      </div>
                      <p class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                        Внесено {{ formatMoney(unpaid.paid) }} из {{ formatMoney(unpaid.price) }} ({{ paymentPercent(unpaid.price, unpaid.paid) }}%)
                      </p>
                    }
                    @if (unpaid.detail && financialsInconsistent(unpaid.detail.financials)) {
                      <p role="status" class="text-sm font-medium text-[var(--md-sys-color-error)]">
                        Данные об оплате уточняются. Пожалуйста, обратитесь к менеджеру.
                      </p>
                    }
                  </div>

                  <div class="flex flex-nowrap items-center gap-2">
                    <button
                      type="button"
                      matRipple
                      (mouseenter)="prefetchPaymentData(unpaid.id)"
                      (focus)="prefetchPaymentData(unpaid.id)"
                      (click)="goToPayments(unpaid.id)"
                      class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-base font-semibold m3-state transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <mat-icon class="!text-[22px] !w-[22px] !h-[22px] shrink-0">credit_card</mat-icon>
                      <span class="truncate">Оплатить</span>
                    </button>
                    <button
                      type="button"
                      matRipple
                      (click)="openBooking(unpaid.id)"
                      [disabled]="detailLoading()"
                      [attr.aria-busy]="openingBookingId() === unpaid.id"
                      class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-base font-semibold m3-state disabled:opacity-[0.38] whitespace-nowrap cursor-pointer"
                    >
                      @if (openingBookingId() === unpaid.id) {
                        <app-inline-loader [size]="20" label="Загрузка деталей тура" [decorative]="true" />
                        <span class="truncate">Загрузка...</span>
                      } @else {
                        <span class="truncate">Подробнее</span>
                        <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">arrow_forward</mat-icon>
                      }
                    </button>
                  </div>
                </section>
              } @else {
                <section class="lg:col-span-7 m3-surface-tonal p-6 flex flex-col justify-between gap-6">
                  <div class="space-y-2">
                    <div class="inline-flex items-center gap-2 text-base font-bold text-[var(--md-sys-color-success)]">
                      <mat-icon class="!text-[20px] !w-5 !h-5">verified</mat-icon>
                      <span>{{ result.bookings.length === 0 ? 'Кабинет готов к работе' : hasKnownFinancials() ? 'Задолженности по турам нет' : bookingDetailsLoading() ? 'Загружаем данные об оплате' : 'Данные об оплате уточняются' }}</span>
                    </div>
                    <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                      {{ result.bookings.length > 0 ? 'Активные бронирования готовы' : 'Ваши будущие поездки' }}
                    </h3>
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                      Откройте нужный тур в разделе «Мои туры», чтобы посмотреть ваучеры, авиабилеты, полисы и состав туристов.
                    </p>
                  </div>

                  <div>
                    <button
                      type="button"
                      matRipple
                      (click)="store.navigate('tours')"
                      class="inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state whitespace-nowrap cursor-pointer"
                    >
                      <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">luggage</mat-icon>
                      <span>Перейти к моим турам</span>
                    </button>
                  </div>
                </section>
              }

              <section class="lg:col-span-5 m3-surface-card p-6 flex flex-col justify-between gap-6">
                <div class="flex items-center gap-4">
                  @if (heroBooking()?.detail?.manager?.photoUrl; as photo) {
                    <img [src]="photo" alt="" referrerpolicy="no-referrer" class="w-16 h-16 rounded-full object-cover shrink-0 m3-media-reveal" />
                  } @else {
                    <div class="w-16 h-16 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
                      <mat-icon class="!text-[30px] !w-[30px] !h-[30px]">support_agent</mat-icon>
                    </div>
                  }
                  <div class="min-w-0">
                    <div class="text-base font-semibold text-[var(--md-sys-color-primary)]">
                      Персональный менеджер
                    </div>
                    <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)] truncate mt-1">
                      {{ heroBooking()?.detail?.manager?.fullName || 'Данные менеджера уточняются' }}
                    </h3>
                    @if (heroBooking()?.detail?.manager?.position; as position) {
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)] truncate">{{ position }}</p>
                    }
                  </div>
                </div>

                <div class="flex items-center gap-3">
                  <button
                    type="button"
                    matRipple
                    (click)="store.navigate('chat')"
                    class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-3 sm:px-6 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-base font-semibold m3-state whitespace-nowrap cursor-pointer"
                  >
                    <mat-icon class="!text-[20px] !w-5 !h-5">forum</mat-icon>
                    <span class="truncate">Чат с менеджером</span>
                  </button>
                  @if (heroBooking()?.detail?.manager?.phone; as phone) {
                    <a [href]="'tel:' + phone" matRipple aria-label="Позвонить менеджеру" class="w-14 h-14 rounded-full bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface)] inline-flex items-center justify-center shrink-0 m3-state">
                      <mat-icon>call</mat-icon>
                    </a>
                  }
                </div>
              </section>
            </div>
          </div>
        }

        <!-- ===================== 2. TOURS / TOUR DETAIL (matches ToursView & TourDetailView) ===================== -->
        @case ('tours') {
          @if (activeDetail(); as tour) {
              <!-- Tour Detail View (matches TourDetailView 1-to-1) -->
              <div class="space-y-2 m3-section-fade">
                <!-- Back Navigation Row -->
                <div class="flex items-center justify-between gap-4">
                  <button
                    type="button"
                    matRipple
                    (click)="closeBooking()"
                    class="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-[var(--md-sys-color-surface-container)] hover:bg-[var(--md-sys-color-surface-container-high)] text-base font-semibold text-[var(--md-sys-color-on-surface)] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <mat-icon class="!text-[20px] !w-5 !h-5">arrow_back</mat-icon>
                    <span>К списку туров</span>
                  </button>
                </div>

                <!-- 1. Tour Hero, Status Timeline & Payment Summary -->
                <section class="m3-surface-card overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch" aria-label="Детали бронирования">
                  <div class="relative lg:col-span-5 min-h-[260px] lg:min-h-[384px] bg-gradient-to-br from-[#164d55] via-[#0e6d6a] to-[#0b2a2f] overflow-hidden">
                    <app-booking-cover [bookingId]="tour.id" />
                    <div
                      class="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-[#33bdb5]/20 blur-2xl pointer-events-none"
                      aria-hidden="true"
                    ></div>
                    <div
                      class="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent"
                      aria-hidden="true"
                    ></div>
                    <span
                      class="absolute top-4 left-4 max-w-[calc(100%-2rem)] inline-flex items-center gap-2 min-h-8 pl-2 pr-3 rounded-lg text-base font-semibold shadow-sm"
                      [class]="stageChipClass(bookingStage(tour))"
                    >
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px] shrink-0">{{ stageIcon(bookingStage(tour)) }}</mat-icon>
                      <span>{{ stageLabel(bookingStage(tour)) }}</span>
                    </span>
                    <div class="absolute inset-x-0 bottom-0 p-6 text-white">
                      <div class="text-base tabular-nums text-white/85">
                        Бронирование №{{ tour.title }}
                      </div>
                      <h2 class="mt-2 font-display text-3xl font-extrabold text-white">
                        {{ tour.title }}
                      </h2>
                      @if (hotelSummary(tour).hotelName) {
                        <p class="mt-1 text-base text-white/90">
                          {{ hotelSummary(tour).hotelName }}
                        </p>
                      }
                    </div>
                  </div>

                  <div class="lg:col-span-7 p-6 flex flex-col justify-between gap-6">
                    <div class="space-y-6">
                      <div class="flex flex-wrap items-center justify-between gap-3">
                        @if (tour.startDate || tour.endDate) {
                          <span class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                            {{ formatDateRange(tour.startDate, tour.endDate) }}@if (nightsCount(tour.startDate, tour.endDate); as nights) { · {{ nights }} {{ pluralRu(nights, 'ночь', 'ночи', 'ночей') }} }
                          </span>
                        }
                      </div>

                      <!-- 4-Step Booking Status Timeline -->
                      <ol class="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        @for (step of statusSteps(tour); track step.key) {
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
                            <span class="text-base font-medium text-[var(--md-sys-color-on-surface)]" [class.ml-2]="step.key === 'payment'">
                              {{ step.label }}
                            </span>
                          </li>
                        }
                      </ol>
                    </div>

                    <!-- Financial Summary + Actions -->
                    <div class="space-y-4">
                      <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex flex-wrap items-center justify-between gap-4">
                        @if (tour.financials.price; as price) {
                          <div class="space-y-1">
                            <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Стоимость по договору</div>
                            <div class="font-display tabular-nums text-xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                              {{ formatMoney(price) }}
                            </div>
                          </div>
                        }
                        <div class="text-left sm:text-right space-y-1">
                          @if (tour.financials.balance && tour.financials.balance.amount > 0) {
                            @if (tour.financials.paid; as paid) {
                              <div class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                                Внесено {{ formatMoney(paid) }}
                              </div>
                            }
                            <div class="font-display tabular-nums text-lg font-extrabold text-[var(--md-sys-color-tertiary)]">
                              К оплате {{ formatMoney(tour.financials.balance) }}
                            </div>
                          } @else if (tour.financials.paid && tour.financials.paid.amount > 0) {
                            <div class="inline-flex items-center gap-2 text-base font-bold text-[var(--md-sys-color-success)]">
                              <mat-icon class="!text-[20px] !w-5 !h-5">check_circle</mat-icon>
                              <span>Оплачено 100%</span>
                            </div>
                          } @else if (!tour.financials.price && !tour.financials.paid && !tour.financials.balance) {
                            <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">Информация об оплате пока недоступна.</p>
                          }
                        </div>
                      </div>

                      @if (financialsInconsistent(tour.financials)) {
                        <p role="status" class="text-sm font-medium text-[var(--md-sys-color-error)]">
                          Данные об оплате уточняются. Пожалуйста, обратитесь к менеджеру.
                        </p>
                      }

                      <div class="flex flex-nowrap items-center gap-2">
                        @if (tour.financials.balance && tour.financials.balance.amount > 0) {
                          <button
                            type="button"
                            matRipple
                            (mouseenter)="prefetchPaymentData(tour.id)"
                            (focus)="prefetchPaymentData(tour.id)"
                            (click)="goToPayments(tour.id)"
                            class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-base font-semibold m3-state whitespace-nowrap cursor-pointer"
                          >
                            <mat-icon class="!text-[22px] !w-[22px] !h-[22px] shrink-0">credit_card</mat-icon>
                            <span class="truncate">Оплатить</span>
                          </button>
                        }
                        <button
                          type="button"
                          matRipple
                          (click)="store.navigate('chat', tour.id)"
                          class="flex-1 min-w-0 inline-flex items-center justify-center gap-2 h-14 px-4 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-base font-semibold m3-state whitespace-nowrap cursor-pointer"
                        >
                          <mat-icon class="!text-[22px] !w-[22px] !h-[22px] shrink-0">forum</mat-icon>
                          <span class="truncate">Написать</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                <!-- 2. Documents for this Tour (matches TourDetailView) -->
                <section class="m3-surface-card p-6 space-y-6">
                  <div class="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                        Документы по туру
                      </h3>
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                        Ваучеры, маршрутные квитанции, полисы и договор бронирования №{{ tour.title }}
                      </p>
                    </div>
                    <span class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                      Файлов: <strong class="text-[var(--md-sys-color-on-surface)]">{{ tour.documents.length }}</strong>
                    </span>
                  </div>

                  <div class="flex flex-wrap items-center gap-3">
                    <button type="button" matRipple (click)="downloadContract(tour.id)" [disabled]="contractLoading()" [attr.aria-busy]="contractLoading()" class="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state disabled:opacity-[0.38] cursor-pointer">
                      @if (contractLoading()) { <app-inline-loader [size]="18" label="Подготовка договора" [decorative]="true" /><span>Подготовка договора...</span> }
                      @else { <mat-icon class="!text-[20px] !w-5 !h-5">open_in_new</mat-icon><span>Открыть договор</span> }
                    </button>
                    @if (readyContractUrl(); as contractUrl) {
                      <a [href]="contractUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-full border border-[var(--md-sys-color-outline)] text-[var(--md-sys-color-primary)] text-base font-semibold m3-state m3-content-reveal">
                        <mat-icon class="!text-[20px] !w-5 !h-5">description</mat-icon>
                        <span>Открыть в новой вкладке</span>
                      </a>
                    }
                  </div>
                  @if (contractError(); as message) { <p role="alert" class="text-[var(--md-sys-color-error)] text-base m3-content-reveal">{{ message }}</p> }

                  @if (downloadError()) {
                    <div
                      role="alert"
                      class="p-4 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-base font-medium flex items-center gap-2 m3-content-reveal"
                    >
                      <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">error_outline</mat-icon>
                      <span>Не удалось скачать документ. Попробуйте ещё раз.</span>
                    </div>
                  }

                  @if (tour.documents.length === 0) {
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                      Документы по этому туру появятся здесь после подтверждения и загрузки менеджером.
                    </p>
                  } @else {
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      @for (doc of tour.documents; track doc.id) {
                        <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex items-center justify-between gap-4">
                          <div class="flex items-center gap-4 min-w-0">
                            <div class="w-12 h-12 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
                              <mat-icon class="!text-[24px] !w-6 !h-6">description</mat-icon>
                            </div>
                            <div class="min-w-0">
                              <div class="text-base font-bold text-[var(--md-sys-color-on-surface)] truncate">
                                {{ doc.title }}
                              </div>
                              <div class="mt-1 text-base text-[var(--md-sys-color-on-surface-variant)]">
                                Документ бронирования
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            matRipple
                            (click)="download(tour.id, doc.id)"
                            [disabled]="isDownloadingDoc(doc.id)"
                            [attr.aria-busy]="isDownloadingDoc(doc.id)"
                            [attr.aria-label]="'Скачать ' + doc.title"
                            class="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state disabled:opacity-[0.38] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            @if (isDownloadingDoc(doc.id)) {
                              <app-inline-loader [size]="18" label="Скачивание документа" [decorative]="true" />
                              <span class="hidden sm:inline">Загрузка...</span>
                            } @else {
                              <mat-icon class="!text-[20px] !w-5 !h-5">download</mat-icon>
                              <span class="hidden sm:inline">Скачать</span>
                            }
                          </button>
                        </div>
                      }
                    </div>
                  }
                </section>

                <!-- 3. Services, Flights & Tourists (Two-Pane Layout, matches TourDetailView) -->
                <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
                  <section class="lg:col-span-7 min-w-0 m3-surface-card p-6 space-y-6" aria-label="Услуги и перелёты">
                    <div>
                      <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                        Услуги и перелёты
                      </h3>
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                        Проживание, питание, авиаперелёт, трансфер и страхование
                      </p>
                    </div>

                    @if (serviceGroups().length) {
                      @for (group of serviceGroups(); track group.key) {
                        <section class="space-y-2">
                          <h4 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)] break-words">
                            {{ group.name }}
                          </h4>
                          <ul class="space-y-2">
                            @for (service of group.services; track service.id) {
                              <li class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] min-w-0">
                                @if (isFlightGroup(group.name)) {
                                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
                                    <div class="space-y-1 min-w-0 [overflow-wrap:anywhere]">
                                      <h5 class="text-base font-semibold text-[var(--md-sys-color-primary)]">
                                        {{ flightTitle(service) }}
                                      </h5>
                                      @if (serviceValue(service, 'Город вылета') || serviceValue(service, 'Город прилёта')) {
                                        <p class="text-base font-bold text-[var(--md-sys-color-on-surface)]">
                                          {{ serviceValue(service, 'Город вылета') || '—' }}@if (serviceValue(service, 'Аэропорт вылета')) { ({{ serviceValue(service, 'Аэропорт вылета') }}) } → {{ serviceValue(service, 'Город прилёта') || '—' }}@if (serviceValue(service, 'Аэропорт прилёта')) { ({{ serviceValue(service, 'Аэропорт прилёта') }}) }
                                        </p>
                                      }
                                    </div>
                                    <div class="text-left sm:text-right tabular-nums text-base text-[var(--md-sys-color-on-surface)] shrink-0 space-y-1">
                                      @if (serviceValue(service, 'Вылет'); as departure) {
                                        <p>Вылет: <strong>{{ formatServiceValue(departure) }}</strong></p>
                                      }
                                      @if (serviceValue(service, 'Прилёт'); as arrival) {
                                        <p class="text-[var(--md-sys-color-on-surface-variant)]">Прилёт: {{ formatServiceValue(arrival) }}</p>
                                      }
                                    </div>
                                  </div>
                                  @for (item of service.details; track item.label) {
                                    @if (!isFlightPrimaryField(item.label)) {
                                      <p class="mt-1 text-base text-[var(--md-sys-color-on-surface-variant)] [overflow-wrap:anywhere]">
                                        {{ item.label }}: {{ formatServiceValue(item.value, item.label) }}
                                      </p>
                                    }
                                  }
                                } @else if (isAccommodationGroup(group.name)) {
                                  <div class="space-y-4 min-w-0 [overflow-wrap:anywhere]">
                                    <h5 class="text-base font-bold text-[var(--md-sys-color-on-surface)]">
                                      {{ service.hotel || service.title }}
                                    </h5>
                                    @if (serviceValue(service, 'Категория номера') || service.meal) {
                                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        @if (serviceValue(service, 'Категория номера'); as room) {
                                          <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] space-y-1">
                                            <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Номер и категория</div>
                                            <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">{{ room }}</div>
                                          </div>
                                        }
                                        @if (service.meal) {
                                          <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] space-y-1">
                                            <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">Питание</div>
                                            <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">{{ service.meal }}</div>
                                          </div>
                                        }
                                      </div>
                                    }
                                    <dl class="text-base text-[var(--md-sys-color-on-surface-variant)] space-y-1">
                                      @for (item of service.details; track item.label) {
                                        @if (item.label !== 'Категория номера') {
                                          <div>
                                            <dt class="inline">{{ item.label }}: </dt>
                                            <dd class="inline text-[var(--md-sys-color-on-surface)]">{{ formatServiceValue(item.value, item.label) }}</dd>
                                          </div>
                                        }
                                      }
                                    </dl>
                                  </div>
                                } @else {
                                  <div class="space-y-2">
                                    <h5 class="text-base font-bold text-[var(--md-sys-color-on-surface)] break-words [overflow-wrap:anywhere]">
                                      {{ service.title }}
                                    </h5>
                                    <dl class="text-base text-[var(--md-sys-color-on-surface-variant)] space-y-1 min-w-0 [overflow-wrap:anywhere]">
                                      @if (service.hotel) {
                                        <div><dt class="inline">Отель: </dt><dd class="inline text-[var(--md-sys-color-on-surface)]">{{ service.hotel }}</dd></div>
                                      }
                                      @if (service.meal) {
                                        <div><dt class="inline">Питание: </dt><dd class="inline text-[var(--md-sys-color-on-surface)]">{{ service.meal }}</dd></div>
                                      }
                                      @if (service.transferFrom) {
                                        <div><dt class="inline">Откуда: </dt><dd class="inline text-[var(--md-sys-color-on-surface)]">{{ service.transferFrom }}</dd></div>
                                      }
                                      @for (item of service.details; track item.label) {
                                        <div><dt class="inline">{{ item.label }}: </dt><dd class="inline text-[var(--md-sys-color-on-surface)]">{{ formatServiceValue(item.value, item.label) }}</dd></div>
                                      }
                                    </dl>
                                  </div>
                                }
                              </li>
                            }
                          </ul>
                        </section>
                      }
                    } @else {
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">Нет данных об услугах.</p>
                    }
                  </section>

                  <!-- Tourists Roster -->
                  <section class="lg:col-span-5 min-w-0 m3-surface-tonal p-6 space-y-6">
                    <div>
                      <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                        Туристы
                      </h3>
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                        Включены в бронирование №{{ tour.title }} ({{ tour.tourists.length }} чел.)
                      </p>
                    </div>

                    @if (tour.tourists.length) {
                      <ul class="space-y-2">
                        @for (person of tour.tourists; track person.id; let i = $index) {
                          <li class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] flex items-center gap-4 min-w-0">
                            <span class="w-10 h-10 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] font-display text-base font-bold flex items-center justify-center shrink-0">
                              {{ i + 1 }}
                            </span>
                            <div class="min-w-0">
                              <div class="text-base font-bold text-[var(--md-sys-color-on-surface)] [overflow-wrap:anywhere]">
                                {{ person.name }}
                              </div>
                              <div class="text-xs text-[var(--md-sys-color-on-surface-variant)] mt-1">
                                Турист по путёвке
                              </div>
                            </div>
                          </li>
                        }
                      </ul>
                    } @else {
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">Нет данных о туристах.</p>
                    }
                  </section>
                </div>

                <!-- 4. Payment History for this Booking -->
                <section class="m3-surface-card p-6 space-y-6">
                  <div class="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                        История платежей
                      </h3>
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                        Поступления по бронированию №{{ tour.title }}
                      </p>
                    </div>
                    @if (tour.financials.paid; as paid) {
                      <span class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                        Внесено: <strong class="text-[var(--md-sys-color-on-surface)]">{{ formatMoney(paid) }}</strong>
                      </span>
                    }
                  </div>

                  @if (tour.payments === null) {
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                      Не удалось загрузить историю платежей. Попробуйте позже.
                    </p>
                  } @else if (tour.payments.length === 0) {
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                      Платежей по этому бронированию пока нет.
                    </p>
                  } @else {
                    <ul class="grid grid-cols-1 md:grid-cols-2 gap-2">
                      @for (payment of tour.payments; track payment.id) {
                        <li class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex items-start justify-between gap-4">
                          <div class="min-w-0 space-y-1">
                            <div class="text-base font-bold text-[var(--md-sys-color-on-surface)]">
                              Платёж №{{ payment.id }}
                            </div>
                            @if (payment.date) {
                              <div class="text-xs tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                                {{ formatSingleDate(payment.date) }}
                              </div>
                            }
                          </div>
                          <div class="text-right shrink-0">
                            <div class="tabular-nums text-base font-extrabold text-[var(--md-sys-color-on-surface)]">
                              {{ formatMoney({amount: payment.amount, currency: 'RUB'}) }}
                            </div>
                            <div
                              class="mt-1 inline-flex items-center gap-1 text-xs font-semibold"
                              [class]="payment.status === 'held' ? 'text-[var(--md-sys-color-warning)]' : 'text-[var(--md-sys-color-success)]'"
                            >
                              <mat-icon class="!text-[16px] !w-4 !h-4">
                                {{ payment.status === 'held' ? 'schedule' : 'check_circle' }}
                              </mat-icon>
                              <span>{{ payment.status === 'held' ? 'Захолдирован' : 'Зачислен' }}</span>
                            </div>
                          </div>
                        </li>
                      }
                    </ul>
                  }
                </section>
              </div>
          } @else {
            <!-- Tours List View (matches ToursView 1-to-1) -->
            <div class="space-y-2 m3-section-fade">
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
                    (click)="tourFilter.set('upcoming')"
                    class="h-12 px-5 rounded-full text-base font-semibold transition-colors whitespace-nowrap cursor-pointer"
                    [class]="
                      tourFilter() === 'upcoming'
                        ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                        : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                    "
                  >
                    Предстоящие ({{ upcomingCount() }})
                  </button>
                  <button
                    type="button"
                    matRipple
                    (click)="tourFilter.set('completed')"
                    class="h-12 px-5 rounded-full text-base font-semibold transition-colors whitespace-nowrap cursor-pointer"
                    [class]="
                      tourFilter() === 'completed'
                        ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                        : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                    "
                  >
                    Архив ({{ completedCount() }})
                  </button>
                </div>
              </div>

              @if (detailError()) {
                <div
                  role="alert"
                  class="p-4 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-base font-medium flex items-center gap-2"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">error_outline</mat-icon>
                  <span>Не удалось загрузить информацию о туре. Попробуйте ещё раз.</span>
                </div>
              }

              @if (filteredBookingCards().length === 0) {
                <div class="m3-surface-card p-6 text-center space-y-4">
                  <mat-icon class="!text-[44px] !w-11 !h-11 text-[var(--md-sys-color-on-surface-variant)]">luggage</mat-icon>
                  <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                    {{ result.bookings.length === 0 ? 'Туров пока нет' : 'Туров в этом разделе нет' }}
                  </h3>
                  @if (result.bookings.length > 0 && tourFilter() === 'completed') {
                    <button
                      type="button"
                      matRipple
                      (click)="tourFilter.set('upcoming')"
                      class="h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state cursor-pointer"
                    >
                      Показать предстоящие
                    </button>
                  }
                </div>
              } @else {
                <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                  @for (card of filteredBookingCards(); track card.id) {
                    <article class="m3-surface-card overflow-hidden flex flex-col justify-between m3-card-interactive">
                      <!-- Clickable Cover Media -->
                      <button
                        type="button"
                        (mouseenter)="prefetchBooking(card.id)"
                        (focus)="prefetchBooking(card.id)"
                        (click)="openBooking(card.id)"
                        [disabled]="detailLoading()"
                        class="relative block w-full h-56 sm:h-64 text-left bg-gradient-to-br from-[#164d55] via-[#0e6d6a] to-[#0b2a2f] overflow-hidden cursor-pointer disabled:cursor-wait"
                      >
                        <app-booking-cover [bookingId]="card.id" />
                        <div
                          class="absolute -right-10 -top-10 w-44 h-44 rounded-full bg-[#33bdb5]/20 blur-2xl pointer-events-none"
                          aria-hidden="true"
                        ></div>
                        <div
                          class="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent"
                          aria-hidden="true"
                        ></div>
                        <!-- M3 Assist Chip: tour status -->
                        <span
                          class="absolute top-3 left-3 inline-flex items-center gap-2 h-8 pl-2 pr-3 rounded-lg text-base font-semibold shadow-sm"
                          [class]="stageChipClass(card.stage)"
                        >
                          <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">{{ stageIcon(card.stage) }}</mat-icon>
                          <span>{{ card.stageLabel }}</span>
                        </span>
                        <div class="absolute inset-x-0 bottom-0 p-6 text-white">
                          <div class="text-base tabular-nums text-white/85">
                            Бронирование №{{ card.title }}
                          </div>
                          <h3 class="mt-1 font-display text-2xl font-extrabold text-white">
                            {{ card.title }}
                          </h3>
                          @if (card.hotelName) {
                            <p class="mt-1 text-base text-white/90 truncate">
                              {{ card.hotelName }}
                            </p>
                          }
                        </div>
                      </button>

                      <!-- Concise Summary Body -->
                      <div class="p-6 flex-1 flex flex-col justify-between gap-6">
                        <div class="space-y-3">
                          @if (card.detail && (card.detail.startDate || card.detail.endDate)) {
                            <div class="text-base text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span class="tabular-nums text-[var(--md-sys-color-on-surface)] font-medium">
                                {{ formatDateRange(card.detail.startDate, card.detail.endDate) }}
                              </span>
                              @if (card.nights !== null) {
                                <span aria-hidden="true">·</span>
                                <span>{{ card.nights }} {{ pluralRu(card.nights, 'ночь', 'ночи', 'ночей') }}</span>
                              }
                            </div>
                          }
                        </div>

                        <div class="flex flex-wrap items-center justify-between gap-4">
                          <div class="space-y-1">
                            @if (card.price; as price) {
                              <div class="font-display tabular-nums text-xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                                {{ formatMoney(price) }}
                              </div>
                            }
                            @if (card.balance && card.balance.amount > 0) {
                              <div class="text-base font-semibold text-[var(--md-sys-color-tertiary)] tabular-nums">
                                К оплате {{ formatMoney(card.balance) }}
                              </div>
                            } @else if (card.paid && card.paid.amount > 0) {
                              <div class="text-base font-semibold text-[var(--md-sys-color-success)]">
                                Оплачено полностью
                              </div>
                            }
                          </div>

                          <button
                            type="button"
                            matRipple
                            (mouseenter)="prefetchBooking(card.id)"
                            (focus)="prefetchBooking(card.id)"
                            (click)="openBooking(card.id)"
                            [disabled]="detailLoading()"
                            [attr.aria-busy]="openingBookingId() === card.id"
                            class="inline-flex items-center gap-2 h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state disabled:opacity-[0.38] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            @if (openingBookingId() === card.id) {
                              <app-inline-loader [size]="18" label="Загрузка деталей тура" [decorative]="true" />
                              <span>Загрузка...</span>
                            } @else {
                              <span>Подробнее</span>
                              <mat-icon class="!text-[20px] !w-5 !h-5">arrow_forward</mat-icon>
                            }
                          </button>
                        </div>
                      </div>
                    </article>
                  }
                </div>
              }
            </div>
          }
        }

        <!-- ===================== 3. PAYMENTS (matches PaymentsView) ===================== -->
        @case ('payments') {
          <div class="space-y-2 m3-section-fade">
            <!-- Header -->
            <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                  Онлайн-оплата
                </h2>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                  @if (paymentData()?.configured === false) {
                    Онлайн-оплата временно недоступна — платёжный шлюз не настроен. Отображаются актуальные данные из CRM.
                  } @else {
                    Укажите сумму и способ оплаты — откроется защищённая страница банка.
                  }
                </p>
              </div>

              @if (totalRemainingMoney(); as remainingTotal) {
                <div class="tabular-nums text-base">
                  <span class="text-[var(--md-sys-color-on-surface-variant)]">К оплате: </span>
                  <strong class="text-xl font-extrabold text-[var(--md-sys-color-tertiary)]">
                    {{ formatMoney(remainingTotal) }}
                  </strong>
                </div>
              }
            </div>

            <!-- Two-Pane Layout (matches PaymentsView 1-to-1) -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
              <!-- Left: Payment Summary & Checkout Form -->
              <section
                class="relative overflow-hidden lg:col-span-7 m3-surface-card p-6 space-y-6"
                [attr.aria-busy]="paymentCardBusy()"
              >
                @if (paymentCardBusy()) {
                  <div class="absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true">
                    <mat-progress-bar mode="indeterminate" class="!h-1" />
                  </div>
                }
                @if (result.bookings.length === 0) {
                  <div class="py-8 text-center space-y-4">
                    <div class="w-16 h-16 mx-auto rounded-full bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface-variant)] flex items-center justify-center">
                      <mat-icon class="!text-[32px] !w-8 !h-8">luggage</mat-icon>
                    </div>
                    <h3 class="font-display text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                      Туров пока нет
                    </h3>
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                      После оформления бронирования здесь появится график оплат и список поступлений.
                    </p>
                  </div>
                } @else if (unpaidBookingCards().length === 0) {
                  <div class="py-8 text-center space-y-4">
                    <div
                      class="w-16 h-16 mx-auto rounded-full flex items-center justify-center"
                      [class]="
                        hasKnownFinancials()
                          ? 'bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)]'
                          : 'bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface-variant)]'
                      "
                    >
                      <mat-icon class="!text-[32px] !w-8 !h-8">{{ hasKnownFinancials() ? 'verified' : 'schedule' }}</mat-icon>
                    </div>
                    <h3 class="font-display text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                      {{ hasKnownFinancials() ? 'Все туры полностью оплачены' : bookingDetailsLoading() ? 'Загружаем данные об оплате' : 'Информация об оплате уточняется' }}
                    </h3>
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                      {{
                        hasKnownFinancials()
                          ? 'Все поступления по вашим турам отражены в истории справа и в деталях соответствующих бронирований.'
                          : bookingDetailsLoading() ? 'Пожалуйста, подождите: данные по турам загружаются.' : 'Суммы к оплате по вашим бронированиям пока недоступны в CRM. Для уточнения обратитесь к менеджеру.'
                      }}
                    </p>
                    <button
                      type="button"
                      matRipple
                      (click)="store.navigate('tours')"
                      class="inline-flex items-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold m3-state cursor-pointer"
                    >
                      <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">luggage</mat-icon>
                      <span>Перейти к моим турам</span>
                    </button>
                  </div>
                } @else {
                  @if (selectedPayBooking(); as payCard) {
                    <div class="p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] space-y-4">
                      <div class="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div class="text-base tabular-nums text-[var(--md-sys-color-primary)] font-semibold">
                            Бронирование №{{ payCard.title }}
                          </div>
                          <h3 class="mt-1 font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                            {{ payCard.title }}@if (payCard.hotelName) { · {{ payCard.hotelName }} }
                          </h3>
                        </div>
                        @if (payCard.detail && (payCard.detail.startDate || payCard.detail.endDate)) {
                          <div class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                            {{ formatDateRange(payCard.detail.startDate, payCard.detail.endDate) }}
                          </div>
                        }
                      </div>

                      @if (unpaidBookingCards().length > 1) {
                        <mat-form-field appearance="outline" class="w-full" subscriptSizing="dynamic">
                          <mat-label>Договор к оплате</mat-label>
                          <mat-select [formControl]="paymentForm.controls.bookingId">
                            @for (item of unpaidBookingCards(); track item.id) {
                              <mat-option [value]="item.id">
                                {{ item.title }}@if (item.balance; as bal) { — {{ formatMoney(bal) }} }
                              </mat-option>
                            }
                          </mat-select>
                        </mat-form-field>
                      }

                      @if (isPaymentDataPending(payCard.id)) {
                        <p
                          class="min-h-6 flex items-center gap-2 text-base text-[var(--md-sys-color-on-surface-variant)]"
                          role="status"
                          aria-busy="true"
                        >
                          <span>Заказчик:</span>
                          <span
                            class="inline-block h-4 w-44 sm:w-56 rounded-md m3-skeleton-tonal"
                            aria-hidden="true"
                          ></span>
                          <span class="sr-only">Загрузка данных заказчика</span>
                        </p>
                      } @else if (paymentData(); as payment) {
                        @if (payment.bookingId === payCard.id && payment.clientName) {
                          <p class="min-h-6 text-base text-[var(--md-sys-color-on-surface-variant)] m3-content-reveal">Заказчик: <strong class="text-[var(--md-sys-color-on-surface)]">{{ payment.clientName }}</strong></p>
                        }
                      }
                      <div class="space-y-2">
                        <div class="flex flex-wrap items-baseline justify-between gap-2 text-base tabular-nums">
                          @if (payCard.paid && payCard.price) {
                            <span class="text-[var(--md-sys-color-on-surface-variant)]">
                              Внесено {{ formatMoney(payCard.paid) }} из {{ formatMoney(payCard.price) }}
                            </span>
                          }
                          @if (payCard.balance; as bal) {
                            <strong class="text-base text-[var(--md-sys-color-tertiary)]">
                              К оплате {{ formatMoney(bal) }}
                            </strong>
                          }
                        </div>
                        @if (payCard.price && payCard.paid) {
                          <div class="h-3 rounded-full bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
                            <div
                              class="h-full rounded-full bg-[var(--md-sys-color-primary)] transition-[width] duration-[var(--md-sys-motion-duration-medium2)]"
                              [style.width.%]="paymentPercent(payCard.price, payCard.paid)"
                            ></div>
                          </div>
                        }
                        @if (payCard.detail && financialsInconsistent(payCard.detail.financials)) {
                          <p role="status" class="text-sm font-medium text-[var(--md-sys-color-error)]">
                            Данные об оплате уточняются. Пожалуйста, обратитесь к менеджеру.
                          </p>
                        }
                      </div>
                    </div>

                    <form [formGroup]="paymentForm" (ngSubmit)="submitCustomerPayment()" class="space-y-6">
                      <mat-form-field appearance="outline" class="w-full" subscriptSizing="dynamic">
                        <mat-label>Сумма к оплате</mat-label>
                        <input
                          matInput
                          type="number"
                          min="1"
                          [max]="paymentMaxAmount()"
                          step="any"
                          formControlName="amount"
                          class="tabular-nums"
                        />
                        <span matTextSuffix>{{ currencySymbol(payCard.balance?.currency ?? 'RUB') }}</span>
                        <mat-error>
                          Укажите сумму от 1 {{ currencySymbol(payCard.balance?.currency ?? 'RUB') }} до остатка по бронированию
                        </mat-error>
                      </mat-form-field>

                      <mat-form-field appearance="outline" class="w-full" subscriptSizing="dynamic">
                        <mat-label>E-mail для чека</mat-label>
                        <input matInput type="email" autocomplete="email" formControlName="payerEmail" />
                        <mat-error>Укажите корректный e-mail для получения чека</mat-error>
                      </mat-form-field>

                      <!-- Payment Method Tiles (matches PaymentsView) -->
                      <div class="space-y-3">
                        <span class="block text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                          Способ оплаты
                        </span>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            matRipple
                            [disabled]="paymentSubmitting()"
                            (click)="selectPaymentMethod('sbp')"
                            class="p-5 rounded-3xl text-left transition-colors cursor-pointer h-24 flex flex-col justify-between disabled:opacity-[0.6]"
                            [class]="
                              paymentMethod() === 'sbp'
                                ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                                : 'bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] m3-state'
                            "
                          >
                            <mat-icon class="!text-[24px] !w-6 !h-6">qr_code_2</mat-icon>
                            <div>
                              <div class="text-base font-bold leading-tight">СБП</div>
                              <div class="text-xs opacity-80 mt-1">По QR-коду</div>
                            </div>
                          </button>

                          <button
                            type="button"
                            matRipple
                            [disabled]="paymentSubmitting()"
                            (click)="selectPaymentMethod('card')"
                            class="p-5 rounded-3xl text-left transition-colors cursor-pointer h-24 flex flex-col justify-between disabled:opacity-[0.6]"
                            [class]="
                              paymentMethod() === 'card'
                                ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                                : 'bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] m3-state'
                            "
                          >
                            <mat-icon class="!text-[24px] !w-6 !h-6">credit_card</mat-icon>
                            <div>
                              <div class="text-base font-bold leading-tight">Карта РФ</div>
                              <div class="text-xs opacity-80 mt-1">МИР, Visa, MC</div>
                            </div>
                          </button>
                        </div>
                      </div>

                      @if (paymentDataError()) {
                        <div
                          role="alert"
                          class="p-4 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-base font-medium flex flex-wrap items-center justify-between gap-3 m3-content-reveal"
                        >
                          <span class="flex items-center gap-2">
                            <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">error_outline</mat-icon>
                            <span>Не удалось загрузить платёжные реквизиты.</span>
                          </span>
                          <button
                            type="button"
                            matRipple
                            (click)="retryPaymentData()"
                            class="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-[var(--md-sys-color-error)] text-[var(--md-sys-color-on-error)] text-sm font-semibold whitespace-nowrap cursor-pointer"
                          >
                            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">refresh</mat-icon>
                            <span>Повторить</span>
                          </button>
                        </div>
                      }

                      @if (paymentSubmitError()) {
                        <div
                          role="alert"
                          class="p-4 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-base font-medium flex items-center gap-2 m3-content-reveal"
                        >
                          <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">error_outline</mat-icon>
                          <span>{{ paymentSubmitError() }}</span>
                        </div>
                      }

                      @if (readyPaymentUrl(); as payUrl) {
                        <div
                          role="status"
                          class="p-4 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-base font-medium flex flex-wrap items-center justify-between gap-3 m3-content-reveal"
                        >
                          <span class="flex items-center gap-2">
                            <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">open_in_new</mat-icon>
                            <span>Ссылка на оплату готова. Если переход не начался автоматически:</span>
                          </span>
                          <a
                            [href]="payUrl"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold whitespace-nowrap"
                          >
                            <span>Перейти к оплате</span>
                            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">arrow_forward</mat-icon>
                          </a>
                        </div>
                      }

                      <button
                        type="submit"
                        matRipple
                        [disabled]="
                          paymentSubmitting() ||
                          isPaymentDataPending(payCard.id) ||
                          paymentForm.invalid ||
                          paymentMaxAmount() <= 0 ||
                          !paymentData()?.configured ||
                          paymentData()?.bookingId !== payCard.id ||
                          (payCard.detail ? financialsInconsistent(payCard.detail.financials) : false)
                        "
                        [attr.aria-busy]="paymentSubmitting() || isPaymentDataPending(payCard.id)"
                        class="w-full inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-bold m3-state disabled:opacity-[0.38] transition-colors cursor-pointer"
                      >
                        @if (paymentSubmitting()) {
                          <app-inline-loader [size]="20" label="Формирование ссылки на оплату" [decorative]="true" />
                          <span>Формируем ссылку на оплату...</span>
                        } @else if (isPaymentDataPending(payCard.id)) {
                          <app-inline-loader [size]="20" label="Подготовка данных оплаты" [decorative]="true" />
                          <span>Загружаем данные для оплаты...</span>
                        } @else {
                          <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">payments</mat-icon>
                          <span>
                            Оплатить {{ formatMoney({amount: paymentForm.controls.amount.value || 0, currency: payCard.balance?.currency ?? 'RUB'}) }}
                          </span>
                        }
                      </button>
                      <div class="text-center">
                        <button
                          type="button"
                          matRipple
                          (click)="openPaymentSafety()"
                          class="inline-flex max-w-full min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold leading-5 text-[var(--md-sys-color-primary)] overflow-hidden m3-state cursor-pointer"
                        >
                          <mat-icon class="!text-[18px] !w-[18px] !h-[18px] shrink-0" aria-hidden="true">verified_user</mat-icon>
                          <span class="text-left sm:text-center">
                            Правила оплаты, безопасность платежей и конфиденциальность
                          </span>
                        </button>
                      </div>
                    </form>
                  }
                }
              </section>

              <!-- Right: Payment History Ledger (matches PaymentsView 1-to-1) -->
              <section class="lg:col-span-5 m3-surface-tonal p-6 space-y-6">
                <div>
                  <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                    История платежей
                  </h3>
                  @if (totalPaidMoney(); as paidTotal) {
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
                      Всего оплачено: <strong class="tabular-nums text-[var(--md-sys-color-on-surface)]">{{ formatMoney(paidTotal) }}</strong>
                    </p>
                  }
                </div>

                @if (hasUnavailablePaymentHistory()) {
                  <p role="status" class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                    Не удалось загрузить историю платежей по части бронирований. Попробуйте позже.
                  </p>
                }

                @if (aggregatedPayments().length === 0) {
                  @if (!hasUnavailablePaymentHistory()) {
                    <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                      Платежей пока нет.
                    </p>
                  }
                } @else {
                  <div class="space-y-2">
                    @for (tx of aggregatedPayments(); track tx.bookingId + ':' + tx.id) {
                      <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] flex items-start justify-between gap-4">
                        <div class="min-w-0 space-y-1">
                          <div class="text-base font-bold text-[var(--md-sys-color-on-surface)] truncate">
                            {{ tx.bookingTitle }}
                          </div>
                          <div class="text-xs tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                            @if (tx.date) { {{ formatSingleDate(tx.date) }} · }Платёж №{{ tx.id }}
                          </div>
                        </div>

                        <div class="text-right shrink-0">
                          <div class="tabular-nums text-base font-extrabold text-[var(--md-sys-color-on-surface)]">
                            {{ formatMoney({amount: tx.amount, currency: 'RUB'}) }}
                          </div>
                          <div
                            class="mt-1 inline-flex items-center gap-1 text-xs font-semibold"
                            [class]="tx.status === 'held' ? 'text-[var(--md-sys-color-warning)]' : 'text-[var(--md-sys-color-success)]'"
                          >
                            <mat-icon class="!text-[16px] !w-4 !h-4">
                              {{ tx.status === 'held' ? 'schedule' : 'check_circle' }}
                            </mat-icon>
                            <span>{{ tx.status === 'held' ? 'Захолдирован' : 'Зачислен' }}</span>
                          </div>
                        </div>
                      </div>
                    }
                  </div>
                }
              </section>
            </div>
          </div>
        }

        <!-- ===================== 4. CHAT (matches ChatView full-height shell) ===================== -->
        @case ('chat') {
          <section
            aria-label="Чат с персональным менеджером"
            (dragenter)="onChatDragEnter($event)"
            (dragover)="onChatDragOver($event)"
            (dragleave)="onChatDragLeave($event)"
            (drop)="onChatDrop($event)"
            class="relative flex-1 flex flex-col min-h-0 h-full w-full overflow-hidden bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-background)] m3-section-fade"
          >
            @if (chatDragActive()) {
              <div
                aria-hidden="true"
                class="absolute inset-0 z-30 flex items-center justify-center p-6 bg-[color-mix(in_srgb,var(--md-sys-color-surface-container-lowest)_88%,transparent)] dark:bg-[color-mix(in_srgb,var(--md-sys-color-background)_88%,transparent)] backdrop-blur-[4px] pointer-events-none m3-fade-in"
              >
                <div class="max-w-sm w-full rounded-3xl border-2 border-dashed border-[var(--md-sys-color-primary)] bg-[color-mix(in_srgb,var(--md-sys-color-primary-container)_35%,var(--md-sys-color-surface-container-lowest))] dark:bg-[color-mix(in_srgb,var(--md-sys-color-primary-container)_45%,var(--md-sys-color-surface-container))] px-6 py-8 text-center flex flex-col items-center gap-3 m3-attachment-enter">
                  <div class="w-14 h-14 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center">
                    <mat-icon class="!text-[28px] !w-7 !h-7">upload_file</mat-icon>
                  </div>
                  <p class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
                    Перетащите файлы сюда
                  </p>
                  <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] tabular-nums">
                    PDF, JPG, PNG, WebP, DOCX, XLS, XLSX · до 5 файлов, до 10 МБ
                  </p>
                </div>
              </div>
            }

            <!-- Pinned Top Bar -->
            <header class="shrink-0 z-10 bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container)]">
              <div class="w-full px-2 py-2 flex items-center justify-between gap-2">
                <div class="flex items-center gap-4 min-w-0">
                  @if (chatState() === 'loading' && !chatManager()) {
                    <div class="w-12 h-12 rounded-full m3-skeleton-tonal shrink-0" aria-hidden="true"></div>
                    <div class="min-w-0 space-y-2 py-0.5" aria-busy="true">
                      <div class="h-5 w-40 rounded-md m3-skeleton-tonal" aria-hidden="true"></div>
                      <div class="h-4 w-28 rounded-md m3-skeleton-tonal" aria-hidden="true"></div>
                      <span class="sr-only">Загружаем данные менеджера</span>
                    </div>
                  } @else {
                    @if (chatManager()?.photoUrl; as photo) { <img [src]="photo" alt="" referrerpolicy="no-referrer" class="w-12 h-12 rounded-full object-cover shrink-0 m3-media-reveal" /> }
                    @else { <div class="w-12 h-12 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0 m3-fade-in"><mat-icon class="!text-[24px] !w-6 !h-6" aria-hidden="true">support_agent</mat-icon></div> }
                    <div class="min-w-0 m3-content-reveal">
                      <h2 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)] truncate">
                        {{ chatManager()?.fullName || 'Ожидаем менеджера' }}
                      </h2>
                      <p class="text-base text-[var(--md-sys-color-on-surface-variant)] truncate">
                        {{ chatManager()?.position || 'Megapolus Tours' }}
                      </p>
                    </div>
                  }
                </div>
              </div>
            </header>

            <!-- Scrollable Chat Canvas -->
            <div #chatScrollContainer class="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-background)] p-4" aria-live="polite" (scroll)="scheduleAcknowledgeVisibleChatMessages()">
              @if (!chatBookingId()) {
                <p role="status" class="text-center text-[var(--md-sys-color-on-surface-variant)]">Переписка станет доступна, когда появится путёвка.</p>
              } @else if (chatState() === 'loading') {
                <div role="status" aria-busy="true" class="flex flex-col gap-3 py-2 m3-fade-in">
                  <span class="sr-only">Загружаем переписку…</span>
                  <div class="flex items-end gap-2 self-start max-w-[78%]" aria-hidden="true">
                    <span class="w-8 h-8 rounded-full m3-skeleton shrink-0"></span>
                    <div class="h-14 w-56 sm:w-72 rounded-3xl m3-skeleton"></div>
                  </div>
                  <div class="flex items-end gap-2 self-end max-w-[72%]" aria-hidden="true">
                    <div class="h-12 w-44 sm:w-60 rounded-3xl m3-skeleton"></div>
                    <span class="w-8 h-8 rounded-full m3-skeleton shrink-0"></span>
                  </div>
                  <div class="flex items-end gap-2 self-start max-w-[82%]" aria-hidden="true">
                    <span class="w-8 h-8 rounded-full m3-skeleton shrink-0"></span>
                    <div class="h-20 w-64 sm:w-80 rounded-3xl m3-skeleton"></div>
                  </div>
                </div>
              } @else if (chatState() === 'unavailable') {
                <div class="max-w-md mx-auto text-center space-y-3 py-8 m3-content-reveal">
                  <mat-icon class="!text-[32px] !w-8 !h-8 text-[var(--md-sys-color-primary)]">forum</mat-icon>
                  <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">Чат с менеджером пока недоступен</h3>
                  <p role="status" class="text-base text-[var(--md-sys-color-on-surface-variant)]">Попробуйте позже или свяжитесь с вашим менеджером.</p>
                </div>
              } @else if (!chatMessages().length) {
                <p class="text-center text-[var(--md-sys-color-on-surface-variant)] m3-content-reveal">Здесь появится переписка по выбранной путёвке.</p>
              } @else {
                <div class="flex flex-col gap-3 m3-content-reveal">
                  @for (message of chatMessages(); track message.id) {
                    <div class="flex items-end gap-2 max-w-[95%] sm:max-w-[82%] m3-message-enter" [class.self-end]="message.sender === 'client'" [class.self-start]="message.sender === 'manager'">
                      @if (message.sender === 'manager') {
                        @if (chatManager()?.photoUrl; as photo) {
                          <img [src]="photo" alt="" referrerpolicy="no-referrer" class="w-8 h-8 rounded-full object-cover shrink-0 m3-media-reveal" />
                        } @else {
                          <span class="w-8 h-8 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0" aria-hidden="true">
                            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">person</mat-icon>
                          </span>
                        }
                      }
                      <div
                        class="rounded-3xl px-4 py-3 min-w-0 max-w-full"
                        [attr.data-chat-message]="message.sender === 'manager' ? message.id : null"
                        [class]="message.sender === 'client' ? 'rounded-br-lg bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]' : 'rounded-bl-lg bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface)]'"
                      >
                        @if (message.text) {
                          <p class="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{{ message.sender === 'manager' ? chatMessageText(message.text) : message.text }}</p>
                        }
                        @if (message.attachment; as attachment) {
                          <div class="flex flex-col gap-2" [class.mt-2]="!!message.text">
                            @if (!message.id.startsWith('local:')) {
                              <button
                                type="button"
                                matRipple
                                (click)="openChatFile(message.id, attachment.name)"
                                [attr.aria-label]="'Открыть ' + attachment.name"
                                class="min-h-12 w-full px-3 py-2 rounded-2xl flex items-center gap-3 text-left overflow-hidden m3-state transition-colors cursor-pointer"
                                [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_14%,transparent)] text-[var(--md-sys-color-on-primary)]' : 'bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]'"
                              >
                                <span
                                  class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                  [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_18%,transparent)]' : 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'"
                                  aria-hidden="true"
                                >
                                  <mat-icon class="!text-[20px] !w-5 !h-5">{{ chatFileIconName(attachment.name) }}</mat-icon>
                                </span>
                                <span class="min-w-0 flex-1">
                                  <span class="block text-sm font-semibold leading-snug break-words [overflow-wrap:anywhere]">{{ attachment.name }}</span>
                                  <span
                                    class="block text-xs mt-0.5"
                                    [class]="message.sender === 'client' ? 'opacity-85' : 'text-[var(--md-sys-color-on-surface-variant)]'"
                                  >
                                    {{ chatFileKind(attachment.name) }} · Открыть
                                  </span>
                                </span>
                                <mat-icon class="!text-[18px] !w-[18px] !h-[18px] opacity-80 shrink-0" aria-hidden="true">open_in_new</mat-icon>
                              </button>
                            } @else {
                              <div
                                class="min-h-12 w-full px-3 py-2 rounded-2xl flex items-center gap-3"
                                [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_14%,transparent)] text-[var(--md-sys-color-on-primary)]' : 'bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]'"
                              >
                                <span
                                  class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                  [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_18%,transparent)]' : 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'"
                                  aria-hidden="true"
                                >
                                  <app-inline-loader [size]="18" label="Отправка файла" [decorative]="true" />
                                </span>
                                <span class="min-w-0 flex-1">
                                  <span class="block text-sm font-semibold leading-snug break-words [overflow-wrap:anywhere]">{{ attachment.name }}</span>
                                  <span
                                    class="block text-xs mt-0.5"
                                    [class]="message.sender === 'client' ? 'opacity-85' : 'text-[var(--md-sys-color-on-surface-variant)]'"
                                  >
                                    Отправляется…
                                  </span>
                                </span>
                              </div>
                            }
                          </div>
                        }
                        @if (message.attachments?.length) {
                          <div class="flex flex-col gap-2" [class.mt-2]="!!message.text || !!message.attachment">
                            @for (file of message.attachments ?? []; track file.id) {
                              @if (file.id.startsWith('local:')) {
                                <div
                                  class="min-h-12 w-full px-3 py-2 rounded-2xl flex items-center gap-3"
                                  [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_14%,transparent)] text-[var(--md-sys-color-on-primary)]' : 'bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]'"
                                >
                                  <span
                                    class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                    [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_18%,transparent)]' : 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'"
                                    aria-hidden="true"
                                  >
                                    <app-inline-loader [size]="18" label="Отправка файла" [decorative]="true" />
                                  </span>
                                  <span class="min-w-0 flex-1">
                                    <span class="block text-sm font-semibold leading-snug break-words [overflow-wrap:anywhere]">{{ file.name }}</span>
                                    <span
                                      class="block text-xs mt-0.5"
                                      [class]="message.sender === 'client' ? 'opacity-85' : 'text-[var(--md-sys-color-on-surface-variant)]'"
                                    >
                                      Отправляется…
                                    </span>
                                  </span>
                                </div>
                              } @else {
                                <button
                                  type="button"
                                  matRipple
                                  (click)="openChatFile(file.id, file.name)"
                                  [attr.aria-label]="'Открыть ' + file.name"
                                  class="min-h-12 w-full px-3 py-2 rounded-2xl flex items-center gap-3 text-left overflow-hidden m3-state transition-colors cursor-pointer"
                                  [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_14%,transparent)] text-[var(--md-sys-color-on-primary)]' : 'bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]'"
                                >
                                  <span
                                    class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                    [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_18%,transparent)]' : 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'"
                                    aria-hidden="true"
                                  >
                                    <mat-icon class="!text-[20px] !w-5 !h-5">{{ chatFileIconName(file.name) }}</mat-icon>
                                  </span>
                                  <span class="min-w-0 flex-1">
                                    <span class="block text-sm font-semibold leading-snug break-words [overflow-wrap:anywhere]">{{ file.name }}</span>
                                    <span
                                      class="block text-xs mt-0.5"
                                      [class]="message.sender === 'client' ? 'opacity-85' : 'text-[var(--md-sys-color-on-surface-variant)]'"
                                    >
                                      {{ chatFileKind(file.name) }} · Открыть
                                    </span>
                                  </span>
                                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px] opacity-80 shrink-0" aria-hidden="true">open_in_new</mat-icon>
                                </button>
                              }
                            }
                          </div>
                        }
                        @if (message.attachmentsPending) {
                          <div
                            class="mt-2 px-3 py-2 rounded-2xl inline-flex items-center gap-2.5 text-sm m3-fade-in"
                            [class]="message.sender === 'client' ? 'bg-[color-mix(in_srgb,var(--md-sys-color-on-primary)_14%,transparent)]' : 'bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]'"
                          >
                            <app-inline-loader [size]="16" label="Загрузка вложения" [decorative]="true" />
                            <span>Вложение загружается…</span>
                          </div>
                        }
                        @if (message.sender === 'client' && message.status !== 'sent') {
                          <p class="inline-flex items-center gap-1 text-xs mt-1.5 opacity-90">
                            <mat-icon class="!text-[14px] !w-3.5 !h-3.5" aria-hidden="true">
                              {{ message.status === 'rejected' ? 'error_outline' : 'schedule' }}
                            </mat-icon>
                            <span>{{ chatMessageStatus(message.status) }}</span>
                          </p>
                        }
                      </div>
                      @if (message.sender === 'client') {
                        @if (store.client()?.avatarUrl; as photo) {
                          <img [src]="photo" alt="" referrerpolicy="no-referrer" class="w-8 h-8 rounded-full object-cover shrink-0 m3-media-reveal" />
                        } @else {
                          <span class="w-8 h-8 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0" aria-hidden="true">
                            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">person</mat-icon>
                          </span>
                        }
                      }
                    </div>
                  }
                </div>
              }
            </div>

            <!-- Pinned Bottom Composer Bar (matches ChatView) -->
            <footer class="shrink-0 z-10 bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container)]">
              <div class="w-full px-2 py-2 space-y-2">
                @if (bookingCards().length) {
                  <mat-form-field appearance="outline" class="w-full" subscriptSizing="dynamic">
                    <mat-label>Путёвка</mat-label>
                    <mat-select [value]="chatBookingId()" (selectionChange)="selectChatBooking($event.value)">
                      @for (booking of bookingCards(); track booking.id) {
                        <mat-option [value]="booking.id">{{ booking.title }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                }
                @if (chatSendError(); as message) {
                  <div
                    role="alert"
                    class="rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] px-4 py-2.5 text-sm font-medium flex items-center justify-between gap-3 m3-content-reveal"
                  >
                    <div class="flex items-start gap-2.5 min-w-0">
                      <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0 mt-0.5" aria-hidden="true">error_outline</mat-icon>
                      <span class="break-words">{{ message }}</span>
                    </div>
                    <button
                      type="button"
                      matRipple
                      (click)="chatSendError.set(null)"
                      aria-label="Скрыть сообщение об ошибке"
                      class="h-9 w-9 rounded-full inline-flex items-center justify-center shrink-0 overflow-hidden m3-state cursor-pointer"
                    >
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px]" aria-hidden="true">close</mat-icon>
                    </button>
                  </div>
                }

                @if (chatAttachments().length) {
                  <div class="space-y-1.5 m3-content-reveal" aria-label="Прикреплённые файлы">
                    <div class="flex items-center justify-between gap-2 px-1 text-xs tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                      <span>Прикреплено {{ chatAttachments().length }} из 5 · {{ chatAttachmentsTotalSize() }}</span>
                      @if (chatAttachments().length > 1) {
                        <button
                          type="button"
                          matRipple
                          (click)="clearChatAttachments()"
                          [disabled]="chatSending()"
                          class="h-7 px-2.5 rounded-full text-xs font-semibold text-[var(--md-sys-color-primary)] overflow-hidden m3-state disabled:opacity-[0.38] whitespace-nowrap cursor-pointer"
                        >
                          Очистить
                        </button>
                      }
                    </div>
                    <div class="flex flex-wrap gap-2">
                      @for (file of chatAttachments(); track $index; let index = $index) {
                        <div class="inline-flex items-center gap-2.5 max-w-full rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container-high)] pl-2 pr-1.5 py-1.5 shadow-[var(--md-sys-elevation-level1)] m3-attachment-enter">
                          @if (chatAttachmentPreview(file); as thumbUrl) {
                            <img
                              [src]="thumbUrl"
                              alt=""
                              referrerpolicy="no-referrer"
                              class="w-10 h-10 rounded-xl object-cover shrink-0 m3-media-reveal"
                            />
                          } @else {
                            <div
                              class="w-10 h-10 rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0"
                              aria-hidden="true"
                            >
                              <mat-icon class="!text-[20px] !w-5 !h-5">{{ chatFileIconName(file.name) }}</mat-icon>
                            </div>
                          }
                          <div class="min-w-0 max-w-[160px] sm:max-w-[220px]">
                            <div class="text-sm font-semibold text-[var(--md-sys-color-on-surface)] truncate leading-snug">
                              {{ file.name }}
                            </div>
                            <div class="text-xs tabular-nums text-[var(--md-sys-color-on-surface-variant)] truncate">
                              {{ chatFileKind(file.name, !!chatAttachmentPreview(file)) }} · {{ chatFileSize(file.size) }}
                            </div>
                          </div>
                          <button
                            type="button"
                            matRipple
                            (click)="removeChatFile(index)"
                            [disabled]="chatSending()"
                            [attr.aria-label]="'Убрать ' + file.name"
                            class="h-10 w-10 rounded-full text-[var(--md-sys-color-on-surface-variant)] inline-flex items-center justify-center shrink-0 overflow-hidden m3-state disabled:opacity-[0.38] cursor-pointer"
                          >
                            <mat-icon class="!text-[20px] !w-5 !h-5" aria-hidden="true">close</mat-icon>
                          </button>
                        </div>
                      }
                    </div>
                  </div>
                }

                <form [formGroup]="chatForm" (ngSubmit)="sendChatMessage()" class="flex items-end gap-2.5 sm:gap-3">
                  <input #chatFile type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xls,.xlsx" class="hidden" (change)="selectChatFile($event)" />
                  <button
                    type="button"
                    matRipple
                    (click)="chatFile.click()"
                    [disabled]="chatState() !== 'available' || chatSending() || chatAttachments().length >= 5"
                    [attr.aria-label]="chatAttachments().length ? 'Прикрепить файл (выбрано ' + chatAttachments().length + ' из 5)' : 'Прикрепить файл'"
                    title="Прикрепить файл"
                    class="h-14 w-14 shrink-0 inline-flex items-center justify-center rounded-full overflow-hidden m3-state disabled:opacity-[0.38] transition-colors cursor-pointer"
                    [class]="chatAttachments().length ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]' : 'bg-[var(--md-sys-color-surface-container-high)] dark:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)]'"
                  >
                    <mat-icon class="!text-[22px] !w-[22px] !h-[22px]" aria-hidden="true">attach_file</mat-icon>
                  </button>
                  <mat-form-field appearance="outline" class="flex-1 min-w-0" subscriptSizing="dynamic">
                    <mat-label>Сообщение менеджеру</mat-label>
                    <textarea
                      matInput
                      cdkTextareaAutosize
                      cdkAutosizeMinRows="1"
                      cdkAutosizeMaxRows="4"
                      formControlName="text"
                    ></textarea>
                    @if (chatForm.controls.text.hasError('maxlength')) {
                      <mat-error>Сообщение должно содержать не более 2000 символов</mat-error>
                    }
                  </mat-form-field>
                  <button
                    type="submit"
                    matRipple
                    [disabled]="chatState() !== 'available' || chatSending() || chatForm.invalid || (!chatForm.controls.text.value.trim() && !chatAttachments().length)"
                    [attr.aria-busy]="chatSending()"
                    aria-label="Отправить сообщение"
                    class="h-14 px-5 sm:px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-semibold text-base inline-flex items-center justify-center gap-2 overflow-hidden m3-state disabled:opacity-[0.38] transition-colors shrink-0 cursor-pointer"
                  >
                    @if (chatSending()) {
                      <app-inline-loader [size]="20" label="Отправка сообщения" [decorative]="true" />
                      <span class="hidden sm:inline">Отправка...</span>
                    } @else {
                      <mat-icon class="!text-[22px] !w-[22px] !h-[22px]" aria-hidden="true">send</mat-icon>
                      <span class="hidden sm:inline">Отправить</span>
                    }
                  </button>
                </form>
              </div>
            </footer>
          </section>
        }
      }
    }
  `,
})
export class CustomerOverviewView {
  private readonly api = inject(Bitrix24Service);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly theme = inject(ThemeStore);
  readonly store = inject(PortalStore);

  openPaymentSafety(): void {
    if (this.dialog.getDialogById('payment-safety-dialog')) return;
    this.dialog.open(PaymentSafetyDialog, {
      id: 'payment-safety-dialog',
      width: 'min(calc(100vw - 24px), 680px)',
      maxWidth: '680px',
      maxHeight: 'calc(100dvh - 32px)',
      panelClass: 'mp-safety-dialog',
      backdropClass: 'mp-dialog-backdrop',
      ariaLabelledBy: 'payment-safety-title',
      autoFocus: 'first-heading',
      restoreFocus: true,
      enterAnimationDuration: '250ms',
      exitAnimationDuration: '150ms',
    });
  }
  readonly logoutRequested = output<void>();

  readonly loading = signal(false);
  readonly revalidating = signal(false);
  readonly error = signal(false);
  readonly detail = signal<CustomerBookingDetail | null>(null);
  readonly bookingDetails = signal<Record<string, CustomerBookingDetail>>({});
  readonly bookingDetailsLoading = signal(false);
  private readonly verifiedBookingIds = signal<ReadonlySet<string>>(new Set());
  private loadGeneration = 0;
  private swrSummaryOnlyIds = new Set<string>();
  readonly detailLoading = signal(false);
  readonly openingBookingId = signal<string | null>(null);
  readonly detailError = signal(false);
  readonly downloadError = signal(false);
  readonly contractLoading = signal(false);
  readonly contractError = signal<string | null>(null);
  readonly readyContractUrl = signal<string | null>(null);
  private readyContractTimer: number | null = null;
  readonly downloadingDocIds = signal<ReadonlySet<string>>(new Set());
  readonly tourFilter = signal<TourFilter>('upcoming');
  readonly paymentMethod = signal<PaymentMethod>('sbp');
  readonly paymentData = signal<CustomerPaymentData | null>(null);
  readonly paymentDataLoading = signal(false);
  readonly paymentDataError = signal(false);
  readonly paymentSubmitting = signal(false);
  readonly paymentSubmitError = signal<string | null>(null);
  readonly readyPaymentUrl = signal<string | null>(null);
  private readonly readyPaymentLinks = new Map<string, {url: string; expiresAt: number}>();
  private readyPaymentTimer: ReturnType<typeof setTimeout> | null = null;
  private paymentDataGen = 0;
  private lastPaymentBookingId = '';
  readonly data = signal<Awaited<ReturnType<typeof this.fetchData>> | null>(null);

  readonly paymentForm = new FormGroup({
    bookingId: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    amount: new FormControl<number>(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1)],
    }),
    payerEmail: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, emailAddress, Validators.maxLength(254)],
    }),
  });

  readonly chatScrollContainer = viewChild<ElementRef<HTMLElement>>('chatScrollContainer');
  readonly chatForm = new FormGroup({
    text: new FormControl('', {nonNullable: true, validators: [Validators.maxLength(2000)]}),
  });
  readonly chatMessages = signal<CustomerChatMessage[]>([]);
  readonly chatAttachments = signal<File[]>([]);
  readonly chatAttachmentPreviews = signal<ReadonlyMap<File, string>>(new Map());
  readonly chatDragActive = signal(false);
  readonly chatAttachmentsTotalSize = computed(() =>
    formatChatFileSize(this.chatAttachments().reduce((sum, file) => sum + file.size, 0)),
  );
  readonly chatState = signal<'loading' | 'available' | 'unavailable'>('loading');
  readonly chatSending = signal(false);
  readonly chatSendError = signal<string | null>(null);
  private chatDragDepth = 0;
  private chatComponentDestroyed = false;
  private readonly refreshingChats = new Set<string>();
  private readonly queuedChatRefreshes = new Set<string>();
  private readonly acknowledgedChatIds = new Set<string>();
  private readonly acknowledgingChatIds = new Set<string>();
  private chatServerMessages: CustomerChatMessage[] = [];
  private chatOptimisticMessages: {
    tempId: string;
    bookingId: string;
    text: string;
    status: CustomerChatMessage['status'];
    createdAt: string;
    resolvedId: string | null;
    knownIdsAtSend: Set<string>;
    attachments?: {id: string; name: string}[];
  }[] = [];
  private chatGeneration = 0;
  private chatHasLoaded = false;
  private chatConsecutiveErrors = 0;
  private chatAckTimer: number | null = null;
  private pendingChatRequest: {bookingId: string; text: string; id: string; files: File[]} | null = null;
  private previousChatBookingId: string | null = null;

  readonly bookingCards = computed<BookingCardItem[]>(() => {
    const bookings = this.data()?.bookings ?? [];
    const details = this.bookingDetails();
    return bookings.map((booking) => {
      const detail = details[booking.id] ?? null;
      const endDate = booking.endDate !== undefined ? booking.endDate : detail?.endDate ?? null;
      const stage = this.bookingStage(detail, endDate);
      const summary = this.hotelSummary(detail);
      const balance = detail?.financials.balance ?? null;
      return {
        id: booking.id,
        title: detail?.title || booking.title,
        detail,
        endDate,
        stage,
        stageLabel: detail || stage === 'completed' ? this.stageLabel(stage) : 'Данные уточняются',
        completed: stage === 'completed',
        nights: detail ? this.nightsCount(detail.startDate, detail.endDate) : null,
        daysUntilDeparture: detail ? this.daysUntilDeparture(detail.startDate) : null,
        hotelName: summary.hotelName,
        roomType: summary.roomType,
        mealPlan: summary.mealPlan,
        price: detail?.financials.price ?? null,
        paid: detail?.financials.paid ?? null,
        balance,
        balanceAmount: balance && balance.amount > 0 ? balance.amount : 0,
      };
    });
  });

  readonly upcomingCount = computed(
    () => this.bookingCards().filter((card) => !card.completed).length,
  );

  readonly completedCount = computed(
    () => this.bookingCards().filter((card) => card.completed).length,
  );

  readonly filteredBookingCards = computed<BookingCardItem[]>(() => {
    const subset =
      this.tourFilter() === 'upcoming'
        ? this.bookingCards().filter((card) => !card.completed)
        : this.bookingCards().filter((card) => card.completed);

    return [...subset].sort((a, b) => this.compareCardsByPriority(a, b));
  });

  readonly heroBooking = computed<BookingCardItem | null>(() => {
    const all = this.bookingCards();
    return (
      all.find((card) => card.stage === 'documents_ready') ??
      all.find((card) => !card.completed) ??
      all[0] ??
      null
    );
  });

  readonly chatBookingId = computed(() => {
    const selected = this.store.selectedTourId();
    return this.bookingCards().some((booking) => booking.id === selected) ? selected : this.heroBooking()?.id ?? '';
  });

  readonly chatManager = signal<{fullName: string; position: string; photoUrl: string | null} | null>(null);

  chatMessageStatus(status: CustomerChatMessage['status']): string {
    return status === 'rejected' ? 'Не отправлено' : status === 'uncertain' ? 'Доставка уточняется' : 'Отправляется';
  }

  private isChatNearBottom(): boolean {
    const el = this.chatScrollContainer()?.nativeElement;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }

  private scrollChatToBottom(): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    requestAnimationFrame(() => {
      const el = this.chatScrollContainer()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
      this.acknowledgeVisibleChatMessages();
    });
  }

  private mergeChatMessages(bookingId: string, serverMessages: CustomerChatMessage[]): CustomerChatMessage[] {
    const serverIds = new Set(serverMessages.map(m => m.id));
    const claimedServerIds = new Set<string>();
    const remainingOptimistic: typeof this.chatOptimisticMessages = [];

    for (const item of this.chatOptimisticMessages) {
      if (item.bookingId !== bookingId) continue;
      if (item.resolvedId && serverIds.has(item.resolvedId)) continue;
      if (!item.resolvedId) {
        const matched = serverMessages.find(
          m =>
            m.sender === 'client' &&
            m.text === item.text && JSON.stringify(m.attachments?.map(f => f.name) ?? []) === JSON.stringify(item.attachments?.map(f => f.name) ?? []) &&
            !item.knownIdsAtSend.has(m.id) &&
            !claimedServerIds.has(m.id),
        );
        if (matched) {
          claimedServerIds.add(matched.id);
          continue;
        }
      }
      remainingOptimistic.push(item);
    }

    this.chatOptimisticMessages = remainingOptimistic;
    const optimisticAsMessages: CustomerChatMessage[] = remainingOptimistic.map(item => ({
      id: item.resolvedId ?? item.tempId,
      text: item.text,
      sender: 'client',
      status: item.status,
      createdAt: item.createdAt,
      attachments: item.attachments,
    }));
    return [...serverMessages, ...optimisticAsMessages];
  }

  private applyChatSnapshot(
    bookingId: string,
    generation: number,
    data: {messages: CustomerChatMessage[]; manager: {fullName: string; position: string; photoUrl: string | null} | null},
  ): void {
    if (generation !== this.chatGeneration || this.store.activeSection() !== 'chat' || this.chatBookingId() !== bookingId) {
      return;
    }
    const wasLoaded = this.chatHasLoaded;
    const shouldAutoScroll = !wasLoaded || this.isChatNearBottom();
    const prevMessages = this.chatMessages();
    const prevLastId = prevMessages[prevMessages.length - 1]?.id ?? null;

    this.chatHasLoaded = true;
    this.chatConsecutiveErrors = 0;
    this.chatServerMessages = data.messages;
    const merged = this.mergeChatMessages(bookingId, data.messages);
    this.chatMessages.set(merged);
    if (data.manager !== null || !wasLoaded) {
      this.chatManager.set(data.manager);
    }
    this.chatState.set('available');

    const nextLastId = merged[merged.length - 1]?.id ?? null;
    if (shouldAutoScroll && (!wasLoaded || merged.length > prevMessages.length || nextLastId !== prevLastId)) {
      this.scrollChatToBottom();
    } else if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(() => this.acknowledgeVisibleChatMessages());
    }
  }

  chatFileIconName(name: string, isImage = false): string {
    return chatFileIcon(name, isImage);
  }

  chatFileKind(name: string, isImage = false): string {
    return chatFileKindLabel(name, isImage);
  }

  chatFileSize(bytes: number): string {
    return formatChatFileSize(bytes);
  }

  chatAttachmentPreview(file: File): string | null {
    return this.chatAttachmentPreviews().get(file) ?? null;
  }

  private addChatFiles(selected: File[]): void {
    if (!selected.length) return;
    const files = [...this.chatAttachments(), ...selected];
    if (files.length > 5 || files.some(file => file.size === 0 || file.size > 5 * 1024 * 1024 || !/\.(pdf|jpe?g|png|webp|docx|xls|xlsx)$/i.test(file.name)) || files.reduce((sum, file) => sum + file.size, 0) > 10 * 1024 * 1024) {
      this.chatSendError.set('Можно прикрепить до 5 файлов: PDF, JPG, PNG, WebP, DOCX, XLS или XLSX, до 5 МБ каждый и до 10 МБ всего.');
      return;
    }
    this.chatAttachments.set(files);
    this.chatSendError.set(null);
    for (const file of selected) {
      if (/\.(jpe?g|png|webp)$/i.test(file.name)) {
        void this.loadChatAttachmentPreview(file);
      }
    }
  }

  private async loadChatAttachmentPreview(file: File): Promise<void> {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    try {
      const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      if (this.chatComponentDestroyed || !this.chatAttachments().includes(file)) return;
      const mime = chatImageMime(bytes);
      if (!mime) return;
      const url = URL.createObjectURL(new Blob([file], {type: mime}));
      if (this.chatComponentDestroyed || !this.chatAttachments().includes(file)) {
        URL.revokeObjectURL(url);
        return;
      }
      this.chatAttachmentPreviews.update(current => {
        const next = new Map(current);
        const existing = next.get(file);
        if (existing) URL.revokeObjectURL(existing);
        next.set(file, url);
        return next;
      });
    } catch { /* Non-fatal: fallback to file icon tile. */ }
  }

  private pruneChatAttachmentPreviews(activeFiles: readonly File[]): void {
    const active = new Set(activeFiles);
    const current = this.chatAttachmentPreviews();
    let changed = false;
    const next = new Map<File, string>();
    for (const [file, url] of current.entries()) {
      if (active.has(file)) {
        next.set(file, url);
      } else {
        URL.revokeObjectURL(url);
        changed = true;
      }
    }
    if (changed) this.chatAttachmentPreviews.set(next);
  }

  selectChatFile(event: Event): void {
    const input = event.target as HTMLInputElement, selected = Array.from(input.files ?? []);
    input.value = '';
    this.addChatFiles(selected);
  }

  onChatDragEnter(event: DragEvent): void {
    if (this.chatState() !== 'available' || this.chatSending() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.chatDragDepth++;
    this.chatDragActive.set(true);
  }

  onChatDragOver(event: DragEvent): void {
    if (this.chatState() !== 'available' || this.chatSending() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  onChatDragLeave(event: DragEvent): void {
    if (!this.chatDragActive()) return;
    event.preventDefault();
    this.chatDragDepth = Math.max(0, this.chatDragDepth - 1);
    if (this.chatDragDepth === 0) this.chatDragActive.set(false);
  }

  onChatDrop(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.chatDragDepth = 0;
    this.chatDragActive.set(false);
    if (this.chatState() !== 'available' || this.chatSending()) return;
    this.addChatFiles(Array.from(event.dataTransfer.files ?? []));
  }

  removeChatFile(index: number): void {
    this.chatAttachments.update(files => {
      const next = files.filter((_, i) => i !== index);
      this.pruneChatAttachmentPreviews(next);
      return next;
    });
  }

  clearChatAttachments(): void {
    if (this.chatSending()) return;
    this.chatAttachments.set([]);
    this.pruneChatAttachmentPreviews([]);
  }

  async openChatFile(id: string, name: string): Promise<void> {
    const bookingId = this.chatBookingId();
    if (!bookingId || this.dialog.getDialogById('chat-file-dialog')) return;
    try {
      const {ChatFileDialog} = await import('./chat-file-dialog');
      if (this.chatBookingId() !== bookingId || this.dialog.getDialogById('chat-file-dialog')) return;
      this.dialog.open(ChatFileDialog, {
        id: 'chat-file-dialog',
        data: {bookingId, id, name},
        width: 'min(calc(100vw - 24px), 680px)',
        maxWidth: '680px',
        maxHeight: 'calc(100dvh - 32px)',
        panelClass: 'mp-safety-dialog',
        backdropClass: 'mp-dialog-backdrop',
        ariaLabelledBy: 'chat-file-title',
        autoFocus: 'first-heading',
        restoreFocus: true,
        enterAnimationDuration: '250ms',
        exitAnimationDuration: '150ms',
      });
    } catch { this.chatSendError.set('Не удалось открыть файл. Попробуйте ещё раз.'); }
  }
  private async encodeChatFile(file: File): Promise<{name: string; data: string}> {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result.split(',')[1] ?? '') : reject(new Error('FILE_READ_FAILED'));
      reader.onerror = () => reject(new Error('FILE_READ_FAILED'));
      reader.readAsDataURL(file);
    });
    return {name: file.name, data};
  }
  async sendChatMessage(): Promise<void> {
    const bookingId = this.chatBookingId();
    const text = this.chatForm.controls.text.value.trim();
    const files = this.chatAttachments();
    if (!bookingId || this.chatState() !== 'available' || this.chatSending() || this.chatForm.invalid || (!text && !files.length)) return;
    const previous = this.pendingChatRequest;
    const request = previous?.bookingId === bookingId && previous.text === text && previous.files === files ? previous : {bookingId, text, files, id: crypto.randomUUID()};
    this.pendingChatRequest = request;
    this.chatSending.set(true);
    this.chatSendError.set(null);

    const tempId = `local:${request.id}`;
    const optimisticEntry = {
      tempId,
      bookingId,
      text,
      status: 'sending' as CustomerChatMessage['status'],
      createdAt: new Date().toISOString(),
      resolvedId: null as string | null,
      knownIdsAtSend: new Set(this.chatServerMessages.map(m => m.id)),
      attachments: files.map((file, index) => ({id: `local:${request.id}:${index}`, name: file.name})),
    };
    this.chatOptimisticMessages = [
      ...this.chatOptimisticMessages.filter(item => item.tempId !== tempId),
      optimisticEntry,
    ];
    this.chatMessages.set(this.mergeChatMessages(bookingId, this.chatServerMessages));
    this.chatForm.controls.text.reset();
    this.scrollChatToBottom();

    const sendGeneration = this.chatGeneration;
    try {
      const encodedFiles = await Promise.all(files.map(file => this.encodeChatFile(file)));
      const result = await firstValueFrom(this.api.sendCustomerChatMessage(bookingId, request.id, text, encodedFiles));
      if (sendGeneration !== this.chatGeneration || this.chatBookingId() !== bookingId) return;
      const status = (['sending', 'sent', 'rejected', 'uncertain'].includes(result.status)
        ? result.status
        : 'uncertain') as CustomerChatMessage['status'];

      this.chatOptimisticMessages = this.chatOptimisticMessages.map(item =>
        item.tempId === tempId ? {...item, resolvedId: result.id, status} : item,
      );
      this.chatMessages.set(this.mergeChatMessages(bookingId, this.chatServerMessages));

      const alreadySynced = this.chatServerMessages.some(m => m.id === result.id && m.status === status);
      if (status === 'sent' || status === 'uncertain' || status === 'sending') {
        if (this.chatAttachments() === files) {
          this.chatAttachments.set([]);
          this.pruneChatAttachmentPreviews([]);
        }
        this.pendingChatRequest = null;
        if (!alreadySynced) void this.refreshChat(bookingId, sendGeneration, true);
      } else {
        this.pendingChatRequest = null;
        if (!this.chatForm.controls.text.value.trim()) this.chatForm.controls.text.setValue(text);
        this.chatSendError.set('Сообщение не отправлено. Попробуйте позже.');
        if (!alreadySynced) void this.refreshChat(bookingId, sendGeneration, true);
      }
    } catch {
      if (sendGeneration === this.chatGeneration && this.chatBookingId() === bookingId) {
        this.chatOptimisticMessages = this.chatOptimisticMessages.filter(item => item.tempId !== tempId);
        this.chatMessages.set(this.mergeChatMessages(bookingId, this.chatServerMessages));
        if (!this.chatForm.controls.text.value.trim()) {
          this.chatForm.controls.text.setValue(text);
        }
        this.chatSendError.set('Не удалось проверить отправку. Повторите попытку позже.');
      }
    } finally {
      this.chatSending.set(false);
    }
  }

  private async refreshChat(bookingId: string, generation = this.chatGeneration, force = false): Promise<void> {
    if (this.refreshingChats.has(bookingId)) {
      if (force) this.queuedChatRefreshes.add(bookingId);
      return;
    }
    this.refreshingChats.add(bookingId);
    try {
      const data = await firstValueFrom(this.api.getCustomerChat(bookingId));
      this.applyChatSnapshot(bookingId, generation, data);
    } catch (error) {
      if (generation === this.chatGeneration && this.store.activeSection() === 'chat' && this.chatBookingId() === bookingId) {
        this.chatConsecutiveErrors++;
        const isNotFound = error instanceof HttpErrorResponse && error.status === 404;
        if (!this.chatHasLoaded || isNotFound || this.chatConsecutiveErrors >= 3) {
          this.chatState.set('unavailable');
        }
      }
    } finally {
      this.refreshingChats.delete(bookingId);
      if (this.queuedChatRefreshes.delete(bookingId) && generation === this.chatGeneration && this.store.activeSection() === 'chat' && this.chatBookingId() === bookingId) {
        void this.refreshChat(bookingId, generation, false);
      }
    }
  }

  chatMessageText(text: string): string {
    return text.replace(/\[br\s*\/?\]/gi, '\n').replace(/\[\/?(?:b|i|u|s)\]/gi, '');
  }

  scheduleAcknowledgeVisibleChatMessages(): void {
    if (typeof window === 'undefined') return;
    if (this.chatAckTimer !== null) window.clearTimeout(this.chatAckTimer);
    this.chatAckTimer = window.setTimeout(() => {
      this.chatAckTimer = null;
      this.acknowledgeVisibleChatMessages();
    }, 150);
  }

  acknowledgeVisibleChatMessages(): void {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible' || this.store.activeSection() !== 'chat') return;
    const bookingId = this.chatBookingId();
    if (!bookingId) return;
    const ids = Array.from(document.querySelectorAll<HTMLElement>('[data-chat-message]'))
      .filter(element => {
        const rect = element.getBoundingClientRect(), parent = element.closest('[aria-live]')?.getBoundingClientRect();
        return Boolean(parent && rect.height > 0 && rect.bottom > parent.top && rect.top < parent.bottom && rect.bottom > 0 && rect.top < window.innerHeight);
      })
      .map(element => element.dataset['chatMessage'])
      .filter((id): id is string => typeof id === 'string' && id.length > 0 && !this.acknowledgedChatIds.has(id) && !this.acknowledgingChatIds.has(id))
      .slice(0, 100);
    if (!ids.length) return;
    for (const id of ids) this.acknowledgingChatIds.add(id);
    this.api.markCustomerChatRead(bookingId, ids).subscribe({
      next: () => {
        for (const id of ids) {
          this.acknowledgingChatIds.delete(id);
          this.acknowledgedChatIds.add(id);
        }
      },
      error: () => {
        for (const id of ids) this.acknowledgingChatIds.delete(id);
      },
    });
  }

  selectChatBooking(id: string): void {
    if (!this.bookingCards().some((booking) => booking.id === id) || this.chatBookingId() === id) return;
    this.store.selectedTourId.set(id);
    this.chatForm.controls.text.reset();
  }

  readonly unpaidBookingCards = computed<BookingCardItem[]>(() =>
    this.bookingCards().filter((card) => card.balanceAmount > 0),
  );

  readonly firstUnpaidBooking = computed<BookingCardItem | null>(
    () => this.unpaidBookingCards()[0] ?? null,
  );

  readonly selectedPaymentBookingId = signal<string>('');

  readonly selectedPayBooking = computed<BookingCardItem | null>(() => {
    const unpaid = this.unpaidBookingCards();
    const chosenId = this.selectedPaymentBookingId();
    return unpaid.find((card) => card.id === chosenId) ?? unpaid[0] ?? null;
  });

  readonly paymentCardBusy = computed<boolean>(() => {
    if (this.paymentSubmitting()) return true;
    const selected = this.selectedPayBooking();
    return selected ? this.isPaymentDataPending(selected.id) : false;
  });

  readonly paymentMaxAmount = computed<number>(() => {
    const selected = this.selectedPayBooking();
    if (!selected) return 0;
    const loaded = this.paymentData();
    if (loaded && loaded.bookingId === selected.id && loaded.maxAmount > 0) {
      return loaded.maxAmount;
    }
    return selected.balanceAmount;
  });

  isPaymentDataPending(bookingId: string): boolean {
    if (!bookingId) return false;
    return (
      this.paymentDataLoading() ||
      (!this.paymentDataError() && this.paymentData()?.bookingId !== bookingId)
    );
  }

  retryPaymentData(): void {
    const selected = this.selectedPayBooking();
    if (!selected || this.paymentDataLoading()) return;
    void this.loadPaymentData(selected.id, true);
  }

  prefetchBooking(id: string): void {
    if (!id || this.bookingDetails()[id]) return;
    this.api.prefetchCustomerBooking(id);
  }

  prefetchPaymentData(bookingId: string): void {
    if (!bookingId) return;
    this.api.prefetchCustomerPaymentData(bookingId);
  }

  readonly totalRemainingMoney = computed<CustomerMoney | null>(() => {
    if (!this.hasKnownFinancials()) return null;
    const unpaid = this.unpaidBookingCards();
    if (!unpaid.length) {
      const hasAnyCurrency = this.bookingCards().find((c) => c.price || c.paid || c.balance);
      return hasAnyCurrency ? {amount: 0, currency: hasAnyCurrency.price?.currency ?? hasAnyCurrency.paid?.currency ?? 'RUB'} : null;
    }
    const currencies = new Set(unpaid.map((c) => c.balance?.currency ?? 'RUB'));
    if (currencies.size !== 1) return null;
    const currency = [...currencies][0];
    const amount = unpaid.reduce((sum, c) => sum + c.balanceAmount, 0);
    return {amount, currency};
  });

  readonly totalPaidMoney = computed<CustomerMoney | null>(() => {
    if (this.bookingCards().some(card => !card.detail || card.paid === null)) return null;
    const paidItems = this.bookingCards()
      .map((c) => c.paid)
      .filter((paid): paid is CustomerMoney => paid !== null);
    if (!paidItems.length) return null;
    const currencies = new Set(paidItems.map((p) => p.currency));
    if (currencies.size !== 1) return null;
    return {
      amount: paidItems.reduce((sum, p) => sum + p.amount, 0),
      currency: paidItems[0].currency,
    };
  });

  readonly aggregatedPayments = computed<AggregatedPaymentItem[]>(() => {
    const items: AggregatedPaymentItem[] = [];
    for (const card of this.bookingCards()) {
      const payments = card.detail?.payments;
      if (!payments) continue;
      for (const payment of payments) {
        items.push({
          id: payment.id,
          bookingId: card.id,
          bookingTitle: card.title,
          amount: payment.amount,
          date: payment.date,
          status: payment.status,
        });
      }
    }
    return items.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  });

  readonly activeDetail = computed<CustomerBookingDetail | null>(() =>
    this.store.detailTourId() ? this.detail() : null,
  );

  readonly hasKnownFinancials = computed<boolean>(() =>
    this.bookingCards().length > 0 && this.bookingCards().every((c) => c.balance !== null && this.verifiedBookingIds().has(c.id)),
  );

  readonly hasUnavailablePaymentHistory = computed<boolean>(() =>
    this.bookingCards().some((card) => card.detail !== null && card.detail.payments === null),
  );

  readonly serviceGroups = computed(() => {
    const groups = new Map<string, {key: string; name: string; services: CustomerBookingDetail['services']}>();
    for (const service of this.activeDetail()?.services ?? []) {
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

  constructor() {
    effect((onCleanup) => {
      const section = this.store.activeSection();
      const bookingId = this.chatBookingId();
      if (section !== 'chat' || !bookingId || typeof window === 'undefined') return;

      const generation = ++this.chatGeneration;
      this.chatHasLoaded = false;
      this.chatConsecutiveErrors = 0;
      this.chatServerMessages = [];
      this.chatOptimisticMessages = [];
      this.chatMessages.set([]);
      this.chatManager.set(null);
      this.chatState.set('loading');
      this.chatSendError.set(null);

      let disposed = false;
      let streamConnected = false;
      let retryDelayMs = 1_000;
      let retryTimer: number | null = null;
      let closeStream: (() => void) | null = null;

      const clearRetry = () => {
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
      };

      const connectStream = () => {
        if (disposed || generation !== this.chatGeneration) return;
        clearRetry();
        closeStream?.();
        closeStream = this.api.openCustomerChatStream(bookingId, {
          onOpen: () => {
            if (disposed || generation !== this.chatGeneration) return;
            streamConnected = true;
            retryDelayMs = 1_000;
          },
          onSync: (data) => {
            if (disposed || generation !== this.chatGeneration) return;
            streamConnected = true;
            retryDelayMs = 1_000;
            this.applyChatSnapshot(bookingId, generation, data);
          },
          onSessionExpired: () => {
            if (!disposed && generation === this.chatGeneration) this.logoutRequested.emit();
          },
          onError: (status) => {
            if (disposed || generation !== this.chatGeneration) return;
            streamConnected = false;
            if (status === 404 || status === 401 || status === 403) {
              if (status === 401) { this.logoutRequested.emit(); return; }
              if (!this.chatHasLoaded) this.chatState.set('unavailable');
              return;
            }
            if (!this.chatHasLoaded) {
              void this.refreshChat(bookingId, generation, false);
            }
            const delay = retryDelayMs;
            retryDelayMs = Math.min(retryDelayMs * 2, 15_000);
            retryTimer = window.setTimeout(connectStream, delay);
          },
        });
      };

      connectStream();

      // Lightweight fallback poll only when the live SSE stream is disconnected.
      const fallbackTimer = window.setInterval(() => {
        if (!disposed && !streamConnected && document.visibilityState === 'visible') {
          void this.refreshChat(bookingId, generation, false);
        }
      }, 10_000);

      const onVisibilityChange = () => {
        if (disposed || document.visibilityState !== 'visible') return;
        if (!streamConnected) {
          retryDelayMs = 1_000;
          connectStream();
          void this.refreshChat(bookingId, generation, false);
        } else {
          this.acknowledgeVisibleChatMessages();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      onCleanup(() => {
        disposed = true;
        clearRetry();
        window.clearInterval(fallbackTimer);
        if (this.chatAckTimer !== null) {
          window.clearTimeout(this.chatAckTimer);
          this.chatAckTimer = null;
        }
        document.removeEventListener('visibilitychange', onVisibilityChange);
        closeStream?.();
        closeStream = null;
      });
    });
    effect(() => {
      const id = this.chatBookingId();
      if (this.previousChatBookingId && id !== this.previousChatBookingId) {
        this.chatForm.controls.text.reset();
        this.chatAttachments.set([]);
        this.pruneChatAttachmentPreviews([]);
        this.chatDragDepth = 0;
        this.chatDragActive.set(false);
      }
      this.previousChatBookingId = id;
    });
    const changeDetector = inject(ChangeDetectorRef);
    this.paymentForm.events.pipe(takeUntilDestroyed()).subscribe(() => {
      this.refreshReadyPaymentUrl();
      changeDetector.markForCheck();
    });

    effect(() => {
      this.store.externalBusy.set(
        this.loading() ||
          this.revalidating() ||
          this.detailLoading() ||
          this.contractLoading() ||
          this.paymentSubmitting() ||
          this.downloadingDocIds().size > 0,
      );
    });

    effect(() => {
      const totalBalance = this.unpaidBookingCards().reduce((sum, c) => sum + c.balanceAmount, 0);
      this.store.externalRemainingBalance.set(totalBalance);
    });

    // Clear active CRM detail whenever navigation leaves detail mode (e.g. clicking breadcrumb or nav tab)
    effect(() => {
      const activeDetailId = this.store.detailTourId();
      if (!activeDetailId) {
        this.detail.set(null);
        this.downloadError.set(false);
        this.clearReadyContractUrl();
      }
    });

    // Keep amount validator max bound aligned with the live CRM remaining balance
    effect(() => {
      const maxAmount = this.paymentMaxAmount();
      const amountControl = this.paymentForm.controls.amount;
      amountControl.setValidators([Validators.required, Validators.min(1), Validators.max(Math.max(1, maxAmount))]);
      amountControl.updateValueAndValidity({emitEvent: false});
      changeDetector.markForCheck();
    });

    // Keep selected payment booking synchronized with store.paymentFocusTourId and unpaid bookings
    effect(() => {
      const unpaid = this.unpaidBookingCards();
      const focusId = this.store.paymentFocusTourId();
      const email = this.data()?.profile.email ?? '';
      if (email && !this.paymentForm.controls.payerEmail.dirty && this.paymentForm.controls.payerEmail.value !== email) {
        this.paymentForm.controls.payerEmail.setValue(email, {emitEvent: false});
      }
      if (unpaid.length > 0) {
        const target =
          unpaid.find((c) => c.id === focusId) ??
          unpaid.find((c) => c.id === this.selectedPaymentBookingId()) ??
          unpaid[0];
        if (this.selectedPaymentBookingId() !== target.id) {
          this.selectedPaymentBookingId.set(target.id);
        }
        if (this.paymentForm.controls.bookingId.value !== target.id) {
          this.paymentForm.controls.bookingId.setValue(target.id, {emitEvent: false});
        }
        if (this.lastPaymentBookingId !== target.id) {
          this.lastPaymentBookingId = target.id;
          this.paymentForm.controls.amount.setValue(target.balanceAmount, {emitEvent: false});
          this.paymentForm.controls.amount.markAsPristine();
          this.paymentDataError.set(false);
          this.paymentSubmitError.set(null);
          this.readyPaymentUrl.set(null);
        }
      }
    });

    // Load live payment metadata (acquiring system, exact CRM debt, email) when opening Payments
    effect(() => {
      const section = this.store.activeSection();
      const selected = this.selectedPayBooking();
      if (section !== 'payments' || !selected) return;
      void this.loadPaymentData(selected.id);
    });

    const bookingIdSub = this.paymentForm.controls.bookingId.valueChanges.subscribe((id) => {
      this.selectedPaymentBookingId.set(id);
      this.lastPaymentBookingId = id;
      this.paymentDataError.set(false);
      this.paymentSubmitError.set(null);
      this.readyPaymentUrl.set(null);
      const target = this.unpaidBookingCards().find((c) => c.id === id);
      if (target) {
        this.paymentForm.controls.amount.setValue(target.balanceAmount, {emitEvent: false});
        this.paymentForm.controls.amount.markAsPristine();
      }
      this.refreshReadyPaymentUrl();
    });

    this.destroyRef.onDestroy(() => {
      this.chatComponentDestroyed = true;
      this.pruneChatAttachmentPreviews([]);
      this.loadGeneration++;
      bookingIdSub.unsubscribe();
      this.cancelIdlePaymentPrefetch();
      if (this.readyPaymentTimer !== null) clearTimeout(this.readyPaymentTimer);
      this.clearReadyContractUrl();
      this.store.externalBusy.set(false);
      this.store.externalDetailTitle.set(null);
      this.store.externalRemainingBalance.set(0);
    });

    void this.load();
  }

  private idlePrefetchCancel: (() => void) | null = null;

  private cancelIdlePaymentPrefetch(): void {
    this.idlePrefetchCancel?.();
    this.idlePrefetchCancel = null;
  }

  private scheduleIdlePaymentPrefetch(bookingId: string | undefined): void {
    this.cancelIdlePaymentPrefetch();
    if (!bookingId || typeof window === 'undefined') return;
    const run = () => {
      this.idlePrefetchCancel = null;
      this.api.prefetchCustomerPaymentData(bookingId);
    };
    const idleApi = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof idleApi.requestIdleCallback === 'function') {
      const id = idleApi.requestIdleCallback(run, {timeout: 2_000});
      this.idlePrefetchCancel = () => idleApi.cancelIdleCallback?.(id);
    } else {
      const id = window.setTimeout(run, 400);
      this.idlePrefetchCancel = () => window.clearTimeout(id);
    }
  }

  private fetchData() {
    return firstValueFrom(this.api.getCustomerOverview());
  }

  async load(): Promise<void> {
    const generation = ++this.loadGeneration;
    const isCurrent = () => generation === this.loadGeneration && scope === this.api.sessionCacheScope();
    this.verifiedBookingIds.set(new Set());
    this.error.set(false);
    this.detailError.set(false);

    const scope = this.api.sessionCacheScope();
    let hydratedFromSwr = false;
    if (!this.data()) {
      const snapshot = readCustomerSwrSnapshot(scope);
      if (snapshot) {
        hydratedFromSwr = true;
        this.data.set(snapshot.overview);
        this.bookingDetails.set(snapshot.bookingDetails);
        this.swrSummaryOnlyIds = new Set(Object.keys(snapshot.bookingDetails));
        const cachedName = snapshot.overview.profile.fullName;
        this.store.client.update((prev) => ({
          id: 'customer',
          fullName: cachedName,
          shortName: cachedName || 'Клиент',
          email: prev?.email ?? '',
          phone: prev?.phone ?? '',
          avatarUrl: prev?.avatarUrl,
          contractCode: '',
          loyaltyLevel: '',
          bonusPoints: 0,
          bitrixContactId: '',
        }));
        void this.store.loadCustomerAvatar().catch(() => undefined);
        this.loading.set(false);
        this.revalidating.set(true);
      }
    }

    if (!hydratedFromSwr) {
      this.loading.set(true);
    } else {
      this.revalidating.set(true);
    }

    try {
      const data = await this.fetchData();
      if (!isCurrent()) return;
      this.data.set(data);
      const name = data.profile.fullName;
      this.store.client.update((prev) => ({
        id: 'customer',
        fullName: name,
        shortName: name || 'Клиент',
        email: data.profile.email,
        phone: data.profile.phone,
        avatarUrl: prev?.avatarUrl,
        contractCode: '',
        loyaltyLevel: '',
        bonusPoints: 0,
        bitrixContactId: '',
      }));
      void this.store.loadCustomerAvatar().catch(() => undefined);

      // Show the CRM summary immediately; fill cards in small, independently rendered batches.
      const ownedIds = new Set(data.bookings.map(booking => booking.id));
      this.bookingDetails.update(details => Object.fromEntries(Object.entries(details).filter(([id]) => ownedIds.has(id))));
      const toPreload = [...data.bookings].sort((a, b) =>
        Number(isPastBookingDate(a.endDate ?? null)) - Number(isPastBookingDate(b.endDate ?? null)),
      ).slice(0, 12);
      this.loading.set(false);
      this.bookingDetailsLoading.set(toPreload.length > 0);
      await preloadBookings(toPreload.map(booking => booking.id),
        id => firstValueFrom(this.api.getCustomerBooking(id)),
        (_id, result) => {
          if (result.status !== 'fulfilled') return;
          const detail = result.value;
          this.swrSummaryOnlyIds.delete(detail.id);
          this.bookingDetails.update(details => ({...details, [detail.id]: detail}));
          this.verifiedBookingIds.update(ids => new Set([...ids, detail.id]));
          if (this.firstUnpaidBooking()) this.scheduleIdlePaymentPrefetch(this.firstUnpaidBooking()?.id);
        }, isCurrent);
      if (!isCurrent()) return;
      writeCustomerSwrSnapshot(scope, data, this.bookingDetails());
    } catch (err: unknown) {
      if (!isCurrent()) return;
      if (err instanceof HttpErrorResponse && err.status === 401) {
        clearCustomerSwrSnapshot();
        this.logoutRequested.emit();
        return;
      }
      if (hydratedFromSwr) {
        this.store.notify('Показаны сохранённые данные — не удалось обновить из CRM');
      } else {
        this.error.set(true);
      }
    } finally {
      if (isCurrent()) {
        this.loading.set(false);
        this.revalidating.set(false);
        this.bookingDetailsLoading.set(false);
      }
    }
  }

  async openBooking(id: string): Promise<void> {
    if (this.detailLoading()) return;
    this.detailError.set(false);
    this.downloadError.set(false);
    this.contractError.set(null);

    const localDetail = this.swrSummaryOnlyIds.has(id) ? null : this.bookingDetails()[id];
    const cached = localDetail ?? this.api.getCachedBooking(id);
    if (cached) {
      this.swrSummaryOnlyIds.delete(id);
      this.verifiedBookingIds.update(ids => new Set([...ids, id]));
      if (!localDetail) {
        this.bookingDetails.update((prev) => ({...prev, [cached.id]: cached}));
      }
      this.detail.set(cached);
      this.store.openTourDetails(id, cached.title);
      return;
    }

    this.detailLoading.set(true);
    this.openingBookingId.set(id);
    try {
      const loaded = await firstValueFrom(this.api.getCustomerBooking(id));
      this.swrSummaryOnlyIds.delete(loaded.id);
      this.verifiedBookingIds.update(ids => new Set([...ids, loaded.id]));
      this.bookingDetails.update((prev) => ({...prev, [loaded.id]: loaded}));
      this.detail.set(loaded);
      this.store.openTourDetails(id, loaded.title);
    } catch {
      this.detailError.set(true);
    } finally {
      this.detailLoading.set(false);
      this.openingBookingId.set(null);
    }
  }

  closeBooking(): void {
    this.detail.set(null);
    this.detailError.set(false);
    this.downloadError.set(false);
    this.contractError.set(null);
    this.clearReadyContractUrl();
    this.store.closeTourDetails();
  }

  private clearReadyContractUrl(): void {
    if (this.readyContractTimer !== null) {
      window.clearTimeout(this.readyContractTimer);
      this.readyContractTimer = null;
    }
    this.readyContractUrl.set(null);
  }

  private setReadyContractUrl(url: string, expiresAtIso?: string): void {
    this.clearReadyContractUrl();
    this.readyContractUrl.set(url);
    const parsedExpiry = expiresAtIso ? Date.parse(expiresAtIso) : Number.NaN;
    const ttlMs = Number.isFinite(parsedExpiry) ? Math.max(5000, parsedExpiry - Date.now()) : 115000;
    this.readyContractTimer = window.setTimeout(() => {
      this.readyContractTimer = null;
      this.readyContractUrl.set(null);
    }, ttlMs);
  }

  goToPayments(bookingId: string): void {
    this.selectedPaymentBookingId.set(bookingId);
    this.store.navigate('payments', bookingId);
  }

  selectPaymentMethod(method: PaymentMethod): void {
    if (this.paymentSubmitting()) return;
    this.paymentMethod.set(method);
    this.paymentSubmitError.set(null);
    this.refreshReadyPaymentUrl();
  }

  private paymentLinkKey(bookingId: string, method: PaymentMethod, amount: number, email: string): string {
    return JSON.stringify([bookingId, method, Math.round(amount * 100), email.trim().toLowerCase()]);
  }

  private refreshReadyPaymentUrl(): void {
    if (this.readyPaymentTimer !== null) clearTimeout(this.readyPaymentTimer);
    this.readyPaymentTimer = null;
    const key = this.paymentLinkKey(this.paymentForm.controls.bookingId.value, this.paymentMethod(), Number(this.paymentForm.controls.amount.value), this.paymentForm.controls.payerEmail.value);
    const entry = this.readyPaymentLinks.get(key);
    const remaining = entry ? entry.expiresAt - Date.now() : 0;
    if (!entry || remaining <= 0 || this.paymentForm.invalid) {
      if (entry && remaining <= 0) this.readyPaymentLinks.delete(key);
      this.readyPaymentUrl.set(null);
      return;
    }
    this.readyPaymentUrl.set(entry.url);
    this.readyPaymentTimer = setTimeout(() => this.refreshReadyPaymentUrl(), remaining);
  }

  private applyLoadedPaymentData(loaded: CustomerPaymentData): void {
    this.paymentData.set(loaded);
    this.paymentDataError.set(false);
    if (loaded.clientEmail && !this.paymentForm.controls.payerEmail.dirty) {
      this.paymentForm.controls.payerEmail.setValue(loaded.clientEmail, {emitEvent: false});
    }
    if (loaded.amount > 0 && !this.paymentForm.controls.amount.dirty) {
      this.paymentForm.controls.amount.setValue(loaded.amount, {emitEvent: false});
    }
  }

  private async loadPaymentData(bookingId: string, force = false): Promise<void> {
    const gen = ++this.paymentDataGen;
    if (!force) {
      const cached = this.api.getCachedPaymentData(bookingId);
      if (cached) {
        this.paymentDataLoading.set(false);
        this.applyLoadedPaymentData(cached);
        return;
      }
    }
    this.paymentDataLoading.set(true);
    this.paymentDataError.set(false);
    try {
      const loaded = await firstValueFrom(this.api.getCustomerPaymentData(bookingId, {force}));
      if (gen !== this.paymentDataGen || this.selectedPayBooking()?.id !== bookingId) return;
      this.applyLoadedPaymentData(loaded);
    } catch {
      if (gen === this.paymentDataGen) {
        this.paymentData.set(null);
        this.paymentDataError.set(true);
      }
    } finally {
      if (gen === this.paymentDataGen) {
        this.paymentDataLoading.set(false);
      }
    }
  }

  async submitCustomerPayment(): Promise<void> {
    const booking = this.selectedPayBooking();
    if (this.paymentSubmitting() || !booking) return;
    if (!this.paymentData()?.configured || this.paymentData()?.bookingId !== booking.id) {
      this.paymentSubmitError.set('Онлайн-оплата временно недоступна. Пожалуйста, обратитесь к менеджеру.');
      return;
    }
    this.paymentForm.markAllAsTouched();
    if (this.paymentForm.invalid) return;

    const amount = Number(this.paymentForm.controls.amount.value);
    const payerEmail = this.paymentForm.controls.payerEmail.value.trim();
    const method = this.paymentMethod();
    if (!Number.isFinite(amount) || amount < 1 || amount > this.paymentMaxAmount() + 0.001) {
      this.paymentSubmitError.set('Проверьте сумму оплаты: она не должна превышать остаток по бронированию.');
      return;
    }

    this.paymentSubmitting.set(true);
    this.paymentSubmitError.set(null);
    this.readyPaymentUrl.set(null);
    try {
      const response = await firstValueFrom(
        this.api.createCustomerPaymentLink(booking.id, {
          amount,
          method,
          payerEmail,
        }),
      );
      let parsed: URL;
      try {
        parsed = new URL(response.redirectUrl);
      } catch {
        throw new Error('INVALID_REDIRECT_URL');
      }
      if (parsed.protocol !== 'https:') {
        throw new Error('INVALID_REDIRECT_URL');
      }
      const expiresAt = Date.parse(response.expiresAt);
      if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
        this.readyPaymentLinks.set(this.paymentLinkKey(booking.id, method, amount, payerEmail), {url: parsed.href, expiresAt});
        this.refreshReadyPaymentUrl();
      }
      window.location.assign(parsed.href);
    } catch (error) {
      const code =
        error instanceof HttpErrorResponse && error.error && typeof error.error === 'object'
          ? String((error.error as {error?: unknown}).error ?? '')
          : '';
      this.paymentSubmitError.set(this.paymentErrorMessage(code));
    } finally {
      this.paymentSubmitting.set(false);
    }
  }

  private paymentErrorMessage(code: string): string {
    switch (code) {
      case 'PAYMENT_GATEWAY_NOT_CONFIGURED':
        return 'Онлайн-оплата временно недоступна — платёжный шлюз не настроен.';
      case 'INVALID_PAYMENT_AMOUNT':
        return 'Указана некорректная сумма оплаты. Проверьте остаток по бронированию.';
      case 'INVALID_PAYMENT_EMAIL':
        return 'Укажите корректный e-mail для получения чека.';
      case 'BOOKING_ALREADY_PAID':
        return 'По данному бронированию задолженность отсутствует.';
      case 'UNSUPPORTED_CURRENCY':
        return 'Онлайн-оплата доступна только для бронирований в рублях (₽).';
      default:
        return 'Не удалось сформировать ссылку на оплату. Попробуйте ещё раз или обратитесь к менеджеру.';
    }
  }

  isDownloadingDoc(fileId: string): boolean {
    return this.downloadingDocIds().has(fileId);
  }

  private createContractTicketId(): string {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async downloadContract(bookingId: string): Promise<void> {
    if (this.contractLoading()) return;
    const ticketId = this.createContractTicketId();
    // Open the waiting tab synchronously during the user click so popup blockers permit it.
    const themeMode = this.theme.mode() === 'dark' ? 'dark' : 'light';
    const preview = window.open(
      `/contract-viewer.html?theme=${themeMode}#${encodeURIComponent(ticketId)}`,
      '_blank',
    );
    this.contractLoading.set(true);
    this.contractError.set(null);
    this.clearReadyContractUrl();
    try {
      const {viewUrl, expiresAt} = await firstValueFrom(this.api.createCustomerContractLink(bookingId, ticketId));
      if (!/^\/api\/customer\/contracts\/[A-Za-z0-9_-]{32,64}$/.test(viewUrl)) {
        throw new Error('Invalid contract URL');
      }
      const absoluteUrl = new URL(viewUrl, window.location.origin).href;
      if (preview && !preview.closed) {
        try {
          preview.location.replace(absoluteUrl);
          preview.focus();
        } catch {
          // The opened tab polls /api/customer/contracts/:token/status and redirects itself.
        }
      } else if (!preview) {
        // Expose a direct 1-click link in case the browser blocked the popup window.
        this.setReadyContractUrl(viewUrl, expiresAt);
      }
    } catch (error) {
      const message = error instanceof HttpErrorResponse && error.status === 422
        ? 'Для формирования договора не хватает данных. Пожалуйста, обратитесь к менеджеру.'
        : 'Не удалось подготовить договор. Попробуйте ещё раз или обратитесь к менеджеру.';
      if (preview && !preview.closed) {
        try { preview.close(); } catch { /* viewer tab displays the server error on next poll */ }
      }
      this.contractError.set(message);
    } finally {
      this.contractLoading.set(false);
    }
  }

  async download(bookingId: string, fileId: string): Promise<void> {
    if (this.downloadingDocIds().has(fileId)) return;
    this.downloadError.set(false);
    this.downloadingDocIds.update((prev) => {
      const next = new Set(prev);
      next.add(fileId);
      return next;
    });
    try {
      const response = await firstValueFrom(this.api.downloadCustomerDocument(bookingId, fileId));
      if (!response.body) throw new Error('Empty document');
      const match = /filename="(document\.(?:pdf|docx|doc|jpg|png|zip|xlsx|bin))"/.exec(
        response.headers.get('content-disposition') ?? '',
      );
      const url = URL.createObjectURL(response.body);
      const link = document.createElement('a');
      link.href = url;
      link.download = match?.[1] ?? 'document.bin';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.store.notify('Документ сохранён');
    } catch {
      this.downloadError.set(true);
    } finally {
      this.downloadingDocIds.update((prev) => {
        const next = new Set(prev);
        next.delete(fileId);
        return next;
      });
    }
  }

  formatMoney(value: CustomerMoney): string {
    return new Intl.NumberFormat('ru-RU', {
      style: 'currency',
      currency: value.currency,
      maximumFractionDigits: value.amount % 1 === 0 ? 0 : 2,
    }).format(value.amount);
  }

  currencySymbol(currency: string): string {
    switch (currency) {
      case 'RUB':
        return '₽';
      case 'USD':
        return '$';
      case 'EUR':
        return '€';
      default:
        return currency;
    }
  }

  pluralRu(count: number, one: string, few: string, many: string): string {
    const abs = Math.abs(count) % 100;
    const mod10 = abs % 10;
    if (abs >= 11 && abs <= 19) return many;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
  }

  nightsCount(start: string | null, end: string | null): number | null {
    if (!start || !end) return null;
    const s = Date.parse(`${start}T00:00:00Z`);
    const e = Date.parse(`${end}T00:00:00Z`);
    if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
    const diff = Math.round((e - s) / 86_400_000);
    return diff > 0 ? diff : null;
  }

  daysUntilDeparture(start: string | null): number | null {
    if (!start) return null;
    const startMs = Date.parse(`${start}T00:00:00Z`);
    if (!Number.isFinite(startMs)) return null;
    const now = new Date();
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const diff = Math.round((startMs - todayUtc) / 86_400_000);
    return diff >= 0 ? diff : null;
  }

  bookingStage(detail: CustomerBookingDetail | null, endDate = detail?.endDate ?? null): BookingStage {
    if (isPastBookingDate(endDate)) return 'completed';
    if (!detail) return 'booked';
    if (detail.financials.balance && detail.financials.balance.amount > 0) return 'awaiting_payment';
    if (detail.documents.length > 0) return 'documents_ready';
    if (detail.financials.paid && detail.financials.paid.amount > 0) return 'confirmed';
    return 'booked';
  }

  stageLabel(stage: BookingStage): string {
    switch (stage) {
      case 'documents_ready':
        return 'Документы готовы';
      case 'confirmed':
        return 'Оплачено';
      case 'awaiting_payment':
        return 'Ожидает доплаты';
      case 'completed':
        return 'Завершён';
      default:
        return 'Забронировано';
    }
  }

  stageChipClass(stage: BookingStage): string {
    switch (stage) {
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

  stageIcon(stage: BookingStage): string {
    switch (stage) {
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

  hotelSummary(detail: CustomerBookingDetail | null): {hotelName: string; roomType: string; mealPlan: string} {
    if (!detail) return {hotelName: '', roomType: '', mealPlan: ''};
    const accommodation =
      detail.services.find((s) => s.categoryName && this.isAccommodationGroup(s.categoryName)) ??
      detail.services.find((s) => Boolean(s.hotel));
    if (!accommodation) return {hotelName: '', roomType: '', mealPlan: ''};
    return {
      hotelName: accommodation.hotel || accommodation.title,
      roomType: this.serviceValue(accommodation, 'Категория номера'),
      mealPlan: accommodation.meal,
    };
  }

  statusSteps(detail: CustomerBookingDetail | null): BookingStep[] {
    return bookingSteps(detail);
  }

  paymentPercent(price: CustomerMoney, paid: CustomerMoney): number {
    if (price.amount <= 0) return 100;
    return Math.min(100, Math.max(0, Math.round((paid.amount / price.amount) * 100)));
  }

  private compareCardsByPriority(a: BookingCardItem, b: BookingCardItem): number {
    if (a.completed && b.completed) {
      return (b.endDate ?? '').localeCompare(a.endDate ?? '');
    }
    const score = (item: BookingCardItem): number => {
      let base = 100;
      if (item.stage === 'awaiting_payment' || item.balanceAmount > 0) base = 400;
      else if (item.stage === 'documents_ready') base = 300;
      else if (item.stage === 'confirmed') base = 200;
      if (item.daysUntilDeparture !== null && item.daysUntilDeparture <= 7) base += 150;
      return base;
    };
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    const aDays = a.daysUntilDeparture ?? Number.MAX_SAFE_INTEGER;
    const bDays = b.daysUntilDeparture ?? Number.MAX_SAFE_INTEGER;
    if (aDays !== bDays) return aDays - bDays;
    return (a.detail?.startDate ?? '9999').localeCompare(b.detail?.startDate ?? '9999');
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
    return [
      'Рейс',
      'Город вылета',
      'Аэропорт вылета',
      'Город прилёта',
      'Аэропорт прилёта',
      'Вылет',
      'Прилёт',
    ].includes(label);
  }

  formatServiceValue(value: string, label = ''): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?$/.exec(value);
    if (!match) return value;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (Number.isNaN(date.getTime())) return value;
    const formatted = new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date);
    return label === 'Заезд' || label === 'Выезд' || (match[4] === '00' && match[5] === '00')
      ? formatted
      : `${formatted}, ${match[4]}:${match[5]}`;
  }

  formatSingleDate(value: string | null): string {
    if (!value) return '—';
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(parsed.getTime())
      ? value
      : new Intl.DateTimeFormat('ru-RU', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(parsed);
  }

  formatDateRange(start: string | null, end: string | null): string {
    return `${this.formatSingleDate(start)} — ${this.formatSingleDate(end)}`;
  }

  financialsInconsistent(financials: CustomerBookingDetail['financials']): boolean {
    const {price, paid, balance} = financials;
    return (
      !!price &&
      !!paid &&
      !!balance &&
      price.currency === paid.currency &&
      paid.currency === balance.currency &&
      Math.abs(price.amount - paid.amount - balance.amount) >= 0.01
    );
  }
}
