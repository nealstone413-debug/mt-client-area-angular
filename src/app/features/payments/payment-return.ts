import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {firstValueFrom} from 'rxjs';
import type {CustomerPaymentStatusResponse} from '../../../shared/customer-payment.models';
import type {PortalSection} from '../../core/portal-store';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {ThemeStore} from '../../core/theme-store';
import {InlineLoader} from '../../shared/inline-loader';
import {MegapolusLogo} from '../../shared/megapolus-logo';

export type PaymentReturnAuthState = 'checking' | 'authenticated' | 'guest';

@Component({
  selector: 'app-payment-return',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatProgressBarModule, MatRippleModule, InlineLoader, MegapolusLogo],
  template: `
    <div class="min-h-dvh flex flex-col bg-[var(--md-sys-color-background)] text-[var(--md-sys-color-on-background)]">
      <!-- Top Bar -->
      <header class="sticky top-0 z-20 h-16 flex items-center bg-[var(--md-sys-color-background)]/90 backdrop-blur-md">
        <div class="w-full max-w-[760px] mx-auto px-4 flex items-center justify-between gap-3">
          <button
            type="button"
            (click)="portalRequested.emit({section: 'overview'})"
            class="flex items-center cursor-pointer focus-visible:rounded-xl"
            aria-label="Megapolus Tours — в личный кабинет"
          >
            <app-megapolus-logo [height]="36" />
          </button>

          <button
            type="button"
            matRipple
            (click)="theme.toggle()"
            [attr.aria-label]="theme.isDark() ? 'Включить светлую тему' : 'Включить тёмную тему'"
            class="m3-state h-11 w-11 rounded-full bg-[var(--md-sys-color-surface-container)] flex items-center justify-center text-[var(--md-sys-color-on-surface)] cursor-pointer"
          >
            <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">
              {{ theme.isDark() ? 'light_mode' : 'dark_mode' }}
            </mat-icon>
          </button>
        </div>
      </header>

      <!-- Main Status Card -->
      <main class="flex-1 w-full max-w-[760px] mx-auto px-4 py-6 sm:py-10 flex items-start sm:items-center justify-center">
        <section
          class="relative overflow-hidden w-full m3-surface-card p-6 sm:p-8 space-y-6"
          aria-live="polite"
          [attr.aria-busy]="isBusy()"
        >
          @if (refreshing()) {
            <div class="absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true">
              <mat-progress-bar mode="indeterminate" class="!h-1" />
            </div>
          }
          @if (authState() === 'checking' || loading()) {
            <div class="flex flex-col items-center text-center py-6 space-y-4 m3-fade-in">
              <div class="w-16 h-16 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center">
                <app-inline-loader [size]="28" label="Проверяем статус оплаты" />
              </div>
              <div class="space-y-1.5">
                <h1 class="font-display text-2xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                  Проверяем статус оплаты
                </h1>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                  Запрашиваем подтверждение от платёжного шлюза. Пожалуйста, подождите несколько секунд.
                </p>
              </div>
            </div>
          } @else if (authState() === 'guest') {
            <div class="flex flex-col items-center text-center space-y-4 m3-content-reveal">
              <div class="w-16 h-16 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] flex items-center justify-center">
                <mat-icon class="!text-[32px] !w-8 !h-8">lock_open</mat-icon>
              </div>
              <div class="space-y-2">
                <h1 class="font-display text-2xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                  Войдите, чтобы проверить оплату
                </h1>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                  Вы вернулись с платёжной страницы. Для защиты ваших данных детали платежа и статус бронирования доступны после входа в личный кабинет.
                </p>
              </div>
              <div class="pt-2 flex flex-wrap items-center justify-center gap-3 w-full">
                <button
                  type="button"
                  matRipple
                  (click)="loginRequested.emit()"
                  class="m3-state h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5">login</mat-icon>
                  Войти в личный кабинет
                </button>
              </div>
            </div>
          } @else if (errorMessage(); as error) {
            <div class="flex flex-col items-center text-center space-y-4 m3-content-reveal">
              <div class="w-16 h-16 rounded-full bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] flex items-center justify-center">
                <mat-icon class="!text-[32px] !w-8 !h-8">receipt_long</mat-icon>
              </div>
              <div class="space-y-2">
                <h1 class="font-display text-2xl font-extrabold text-[var(--md-sys-color-on-surface)]">
                  Не удалось получить статус платежа
                </h1>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                  {{ error }}
                </p>
              </div>
              <div class="pt-2 flex flex-wrap items-center justify-center gap-3 w-full">
                <button
                  type="button"
                  matRipple
                  (click)="refreshStatus()"
                  class="m3-state h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5">refresh</mat-icon>
                  Проверить снова
                </button>
                <button
                  type="button"
                  matRipple
                  (click)="portalRequested.emit({section: 'payments'})"
                  class="m3-state h-12 px-6 rounded-full bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  В раздел оплаты
                </button>
              </div>
            </div>
          } @else if (result(); as data) {
            <!-- Status Hero -->
            <div class="flex flex-col sm:flex-row sm:items-center gap-4 m3-content-reveal">
              <div
                class="w-16 h-16 rounded-full flex items-center justify-center shrink-0"
                [class]="badgeSurfaceClass()"
              >
                <mat-icon class="!text-[32px] !w-8 !h-8">{{ statusIcon() }}</mat-icon>
              </div>
              <div class="min-w-0 space-y-1">
                <span class="text-xs font-bold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                  {{ statusEyebrow() }}
                </span>
                <h1 class="font-display text-2xl sm:text-[26px] leading-tight font-extrabold text-[var(--md-sys-color-on-surface)]">
                  {{ statusTitle() }}
                </h1>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                  {{ data.message }}
                </p>
              </div>
            </div>

            <!-- Payment Details Grid -->
            <dl class="rounded-3xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] p-5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 m3-content-reveal">
              <div>
                <dt class="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">Заявка / путёвка</dt>
                <dd class="mt-0.5 text-base font-bold text-[var(--md-sys-color-on-surface)] tabular-nums">
                  № {{ data.voucherNumber }}
                </dd>
              </div>
              <div>
                <dt class="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">Сумма платежа</dt>
                <dd class="mt-0.5 text-base font-bold text-[var(--md-sys-color-on-surface)] tabular-nums">
                  {{ formatRub(data.amount) }}
                </dd>
              </div>
              <div>
                <dt class="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">Способ оплаты</dt>
                <dd class="mt-0.5 text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                  {{ data.method === 'sbp' ? 'СБП (QR-код)' : 'Банковская карта' }}
                </dd>
              </div>
              <div>
                <dt class="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">Эквайринг</dt>
                <dd class="mt-0.5 text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                  {{ data.paymentSystem === 'psb' ? 'PayKeeper (ПСБ)' : 'Альфа-Банк' }}
                </dd>
              </div>
              @if (data.payerEmail) {
                <div class="sm:col-span-2">
                  <dt class="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">E-mail для электронного чека (54-ФЗ)</dt>
                  <dd class="mt-0.5 text-base font-semibold text-[var(--md-sys-color-on-surface)] break-all">
                    {{ data.payerEmail }}
                  </dd>
                </div>
              }
              @if (data.gatewayOrderId) {
                <div class="sm:col-span-2">
                  <dt class="text-xs font-medium text-[var(--md-sys-color-on-surface-variant)]">Идентификатор операции в банке</dt>
                  <dd class="mt-0.5 text-sm font-mono text-[var(--md-sys-color-on-surface-variant)] break-all">
                    {{ data.gatewayOrderId }}
                  </dd>
                </div>
              }
            </dl>

            @if (data.status === 'pending' && autoRetryPending()) {
              <div class="flex items-center gap-2.5 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                <app-inline-loader [size]="16" label="Повторная проверка статуса" />
                <span>Обновим статус автоматически через пару секунд…</span>
              </div>
            }

            <!-- Actions -->
            <div class="flex flex-wrap items-center gap-3 pt-1">
              @if (data.status === 'failed') {
                <button
                  type="button"
                  matRipple
                  (click)="portalRequested.emit({section: 'payments', bookingId: data.bookingId})"
                  class="m3-state h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5">credit_card</mat-icon>
                  Попробовать оплатить снова
                </button>
              } @else {
                <button
                  type="button"
                  matRipple
                  (click)="portalRequested.emit({section: 'tours', bookingId: data.bookingId})"
                  class="m3-state h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5">luggage</mat-icon>
                  Вернуться к бронированию
                </button>
              }

              @if (data.status === 'pending' || data.status === 'held') {
                <button
                  type="button"
                  matRipple
                  [disabled]="refreshing()"
                  [attr.aria-busy]="refreshing()"
                  (click)="refreshStatus()"
                  class="m3-state h-12 px-5 rounded-full bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] text-base font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  @if (refreshing()) {
                    <app-inline-loader [size]="18" label="Обновление статуса" [decorative]="true" />
                    <span>Обновляем…</span>
                  } @else {
                    <mat-icon class="!text-[20px] !w-5 !h-5">refresh</mat-icon>
                    <span>Обновить статус</span>
                  }
                </button>
              }

              <button
                type="button"
                matRipple
                (click)="portalRequested.emit({section: 'chat', bookingId: data.bookingId})"
                class="m3-state h-12 px-5 rounded-full text-[var(--md-sys-color-primary)] hover:bg-[var(--md-sys-color-surface-container-low)] dark:hover:bg-[var(--md-sys-color-surface-container-high)] text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <mat-icon class="!text-[20px] !w-5 !h-5">forum</mat-icon>
                Написать менеджеру
              </button>
            </div>
          }
        </section>
      </main>
    </div>
  `,
})
export class PaymentReturnView {
  private readonly api = inject(Bitrix24Service);
  private readonly destroyRef = inject(DestroyRef);
  readonly theme = inject(ThemeStore);

  readonly authState = input<PaymentReturnAuthState>('checking');
  readonly orderId = input<string | null>(null);
  readonly bookingId = input<string | null>(null);

  readonly portalRequested = output<{section: PortalSection; bookingId?: string}>();
  readonly loginRequested = output<void>();

  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly autoRetryPending = signal(false);
  readonly result = signal<CustomerPaymentStatusResponse | null>(null);
  readonly errorMessage = signal<string | null>(null);

  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private autoRetryDone = false;

  readonly isBusy = computed(() => this.authState() === 'checking' || this.loading() || this.refreshing());

  readonly statusIcon = computed(() => {
    switch (this.result()?.status) {
      case 'paid': return 'check_circle';
      case 'held': return 'verified_user';
      case 'failed': return 'error_outline';
      default: return 'schedule';
    }
  });

  readonly badgeSurfaceClass = computed(() => {
    switch (this.result()?.status) {
      case 'paid':
        return 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]';
      case 'held':
        return 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]';
      case 'failed':
        return 'bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]';
      default:
        return 'bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)]';
    }
  });

  readonly statusEyebrow = computed(() => {
    switch (this.result()?.status) {
      case 'paid': return 'Оплата подтверждена';
      case 'held': return 'Средства заблокированы';
      case 'failed': return 'Платёж не выполнен';
      default: return 'Обработка платежа';
    }
  });

  readonly statusTitle = computed(() => {
    switch (this.result()?.status) {
      case 'paid': return 'Платёж успешно принят';
      case 'held': return 'Сумма захолдирована на карте';
      case 'failed': return 'Оплата не завершилась';
      default: return 'Ожидаем подтверждение банка';
    }
  });

  constructor() {
    this.destroyRef.onDestroy(() => this.clearRetryTimer());
    effect(() => {
      const state = this.authState();
      const orderId = this.orderId();
      const bookingId = this.bookingId();
      if (state === 'authenticated') {
        this.autoRetryDone = false;
        void this.loadStatus(orderId, bookingId, false);
      } else {
        this.clearRetryTimer();
        this.autoRetryPending.set(false);
        this.result.set(null);
        this.errorMessage.set(null);
      }
    });
  }

  refreshStatus(): void {
    this.clearRetryTimer();
    this.autoRetryPending.set(false);
    void this.loadStatus(this.orderId(), this.bookingId(), true);
  }

  formatRub(amount: number): string {
    return new Intl.NumberFormat('ru-RU', {
      style: 'currency',
      currency: 'RUB',
      maximumFractionDigits: 2,
    }).format(amount);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private async loadStatus(orderId: string | null, bookingId: string | null, isRefresh: boolean): Promise<void> {
    if (isRefresh) {
      this.refreshing.set(true);
    } else {
      this.loading.set(true);
    }
    this.errorMessage.set(null);

    try {
      const data = await firstValueFrom(
        this.api.getCustomerPaymentStatus({orderId, bookingId}),
      );
      this.result.set(data);
      if (data.status === 'pending' && !this.autoRetryDone) {
        this.autoRetryDone = true;
        this.autoRetryPending.set(true);
        this.clearRetryTimer();
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.autoRetryPending.set(false);
          void this.loadStatus(orderId, bookingId, true);
        }, 3000);
      }
    } catch (error: unknown) {
      const msg = (error as {error?: {error?: unknown}})?.error?.error;
      this.errorMessage.set(
        typeof msg === 'string'
          ? msg
          : 'Не удалось получить подтверждение от банка. Проверьте раздел оплаты в личном кабинете.',
      );
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }
}
