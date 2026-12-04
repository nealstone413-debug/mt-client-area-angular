import {ChangeDetectionStrategy, Component, computed, effect, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {RubPipe} from '../../shared/rub-pipe';
import type {PaymentMethod, TourBooking} from '../../../shared/portal.models';

@Component({
  selector: 'app-payments-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MatIconModule, MatRippleModule, RubPipe],
  template: `
    <div class="space-y-6">
      <!-- Header -->
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
            Онлайн-оплата и история платежей
          </h2>
          <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
            Без комиссии · Мгновенное зачисление по договору и передача статуса в Bitrix24
          </p>
        </div>

        <div class="flex items-baseline gap-4 font-mono-num text-sm">
          <div>
            <span class="text-[var(--md-sys-color-on-surface-variant)]">Оплачено: </span>
            <strong class="text-[var(--md-sys-color-on-surface)]">{{ store.totalPaidAmount() | rub }}</strong>
          </div>
          <div>
            <span class="text-[var(--md-sys-color-on-surface-variant)]">Остаток: </span>
            <strong class="text-[var(--md-sys-color-tertiary)]">{{ store.totalRemainingBalance() | rub }}</strong>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- Left: Online Payment Checkout Form -->
        <section class="lg:col-span-7 m3-surface-card p-6 space-y-6">
          @if (store.unpaidTours().length === 0) {
            <div class="py-8 text-center">
              <div class="w-14 h-14 mx-auto rounded-full bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)] flex items-center justify-center">
                <mat-icon class="!text-[28px] !w-7 !h-7">verified</mat-icon>
              </div>
              <h3 class="mt-4 font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
                Все туры полностью оплачены
              </h3>
              <p class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                Задолженности по вашим активным договорам нет. Все электронные чеки доступны в истории справа и в разделе «Документы».
              </p>
              <button
                type="button"
                (click)="store.navigate('documents')"
                class="mt-5 inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold cursor-pointer"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">folder_open</mat-icon>
                <span>Открыть чеки и документы</span>
              </button>
            </div>
          } @else {
            <div>
              <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
                Внести оплату по договору
              </h3>
              <p class="text-xs text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
                Можно оплатить остаток целиком или внести удобную часть суммы
              </p>
            </div>

            <!-- Tour selector (when multiple unpaid tours exist or show active unpaid tour) -->
            <div class="space-y-2">
              <label for="payment-tour-select" class="block text-xs font-semibold text-[var(--md-sys-color-on-surface-variant)]">
                Договор к оплате
              </label>
              <select
                id="payment-tour-select"
                [formControl]="paymentForm.controls.tourId"
                class="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-sm font-medium text-[var(--md-sys-color-on-surface)] focus:border-[var(--md-sys-color-primary)] focus:outline-none"
              >
                @for (tour of store.unpaidTours(); track tour.id) {
                  <option [value]="tour.id">
                    {{ tour.title }} ({{ tour.contractNumber }}) — остаток {{ tour.totalAmount - tour.paidAmount | rub }}
                  </option>
                }
              </select>
            </div>

            @if (selectedPayTour(); as tour) {
              <!-- Selected Tour Balance Progress -->
              <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]">
                <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span class="font-semibold text-[var(--md-sys-color-on-surface)]">{{ tour.hotelName }}</span>
                  <span class="font-mono-num text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    Срок до {{ tour.paymentDueDate }}
                  </span>
                </div>
                <div class="mt-2.5 flex items-baseline justify-between text-xs font-mono-num">
                  <span class="text-[var(--md-sys-color-on-surface-variant)]">
                    Внесено {{ tour.paidAmount | rub }} из {{ tour.totalAmount | rub }}
                  </span>
                  <span class="font-bold text-[var(--md-sys-color-tertiary)]">
                    Остаток {{ remainingForSelected() | rub }}
                  </span>
                </div>
                <div class="mt-2 h-2 rounded-full bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
                  <div
                    class="h-full rounded-full bg-[var(--md-sys-color-primary)] transition-all duration-300"
                    [style.width.%]="percentPaid(tour)"
                  ></div>
                </div>
              </div>
            }

            <form [formGroup]="paymentForm" (ngSubmit)="onSubmitPayment()" class="space-y-5">
              <!-- Amount Input + Quick Presets -->
              <div class="space-y-2.5">
                <label for="payment-amount" class="block text-xs font-semibold text-[var(--md-sys-color-on-surface-variant)]">
                  Сумма платежа (₽)
                </label>
                <div class="relative">
                  <input
                    id="payment-amount"
                    type="number"
                    min="100"
                    [max]="remainingForSelected()"
                    step="100"
                    formControlName="amount"
                    class="w-full min-h-[48px] px-4 pr-12 py-2.5 rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] font-mono-num text-lg font-bold text-[var(--md-sys-color-on-surface)] focus:border-[var(--md-sys-color-primary)] focus:outline-none"
                  />
                  <span class="absolute right-4 top-1/2 -translate-y-1/2 font-mono-num text-sm font-semibold text-[var(--md-sys-color-on-surface-variant)]">
                    ₽
                  </span>
                </div>

                <!-- Quick Preset Buttons -->
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    (click)="setAmount(remainingForSelected())"
                    class="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[var(--md-sys-color-outline-variant)] text-xs font-medium text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container)] transition-colors cursor-pointer"
                  >
                    Весь остаток ({{ remainingForSelected() | rub }})
                  </button>
                  @if (remainingForSelected() >= 100000) {
                    <button
                      type="button"
                      (click)="setAmount(halfRemaining())"
                      class="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[var(--md-sys-color-outline-variant)] text-xs font-medium text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container)] transition-colors cursor-pointer"
                    >
                      50% ({{ halfRemaining() | rub }})
                    </button>
                  }
                  @if (remainingForSelected() >= 50000) {
                    <button
                      type="button"
                      (click)="setAmount(50000)"
                      class="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[var(--md-sys-color-outline-variant)] text-xs font-medium text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container)] transition-colors cursor-pointer"
                    >
                      50 000 ₽
                    </button>
                  }
                </div>
              </div>

              <!-- Payment Method Selector -->
              <div class="space-y-2.5">
                <span class="block text-xs font-semibold text-[var(--md-sys-color-on-surface-variant)]">
                  Способ оплаты
                </span>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    (click)="selectMethod('sbp')"
                    class="p-3.5 rounded-2xl border text-left transition-all cursor-pointer min-h-[68px]"
                    [class]="
                      method() === 'sbp'
                        ? 'border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)]/45'
                        : 'border-[var(--md-sys-color-outline-variant)] hover:bg-[var(--md-sys-color-surface-container-low)]'
                    "
                  >
                    <div class="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-primary)]">qr_code_2</mat-icon>
                      <span>СБП</span>
                    </div>
                    <p class="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      Быстрая оплата по QR
                    </p>
                  </button>

                  <button
                    type="button"
                    (click)="selectMethod('card')"
                    class="p-3.5 rounded-2xl border text-left transition-all cursor-pointer min-h-[68px]"
                    [class]="
                      method() === 'card'
                        ? 'border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)]/45'
                        : 'border-[var(--md-sys-color-outline-variant)] hover:bg-[var(--md-sys-color-surface-container-low)]'
                    "
                  >
                    <div class="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-primary)]">credit_card</mat-icon>
                      <span>Карта РФ</span>
                    </div>
                    <p class="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      МИР, Visa, Mastercard
                    </p>
                  </button>

                  <button
                    type="button"
                    (click)="selectMethod('mir_pay')"
                    class="p-3.5 rounded-2xl border text-left transition-all cursor-pointer min-h-[68px]"
                    [class]="
                      method() === 'mir_pay'
                        ? 'border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)]/45'
                        : 'border-[var(--md-sys-color-outline-variant)] hover:bg-[var(--md-sys-color-surface-container-low)]'
                    "
                  >
                    <div class="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                      <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-primary)]">contactless</mat-icon>
                      <span>Mir Pay</span>
                    </div>
                    <p class="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                      Оплата в 1 касание
                    </p>
                  </button>
                </div>
              </div>

              <!-- Dynamic Method Details -->
              @if (method() === 'card') {
                <div class="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
                  <div class="sm:col-span-6">
                    <label for="card-last4" class="block text-xs font-medium text-[var(--md-sys-color-on-surface-variant)] mb-1">
                      Последние 4 цифры карты (демо-шлюз)
                    </label>
                    <input
                      id="card-last4"
                      type="text"
                      maxlength="4"
                      inputmode="numeric"
                      formControlName="cardLast4"
                      placeholder="4821"
                      class="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] font-mono-num text-sm text-[var(--md-sys-color-on-surface)] focus:border-[var(--md-sys-color-primary)] focus:outline-none"
                    />
                  </div>
                  <div class="sm:col-span-6">
                    <label for="payer-email" class="block text-xs font-medium text-[var(--md-sys-color-on-surface-variant)] mb-1">
                      E-mail для электронного чека
                    </label>
                    <input
                      id="payer-email"
                      type="email"
                      formControlName="payerEmail"
                      class="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-sm text-[var(--md-sys-color-on-surface)] focus:border-[var(--md-sys-color-primary)] focus:outline-none"
                    />
                  </div>
                </div>
              } @else if (method() === 'sbp') {
                <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] flex items-center gap-4">
                  <div class="w-16 h-16 rounded-xl bg-white p-2 border border-slate-200 flex items-center justify-center shrink-0">
                    <mat-icon class="!text-[40px] !w-10 !h-10 text-slate-900">qr_code_2</mat-icon>
                  </div>
                  <div class="text-xs text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
                    <div class="font-semibold text-sm text-[var(--md-sys-color-on-surface)]">
                      Оплата через Систему быстрых платежей
                    </div>
                    После нажатия кнопки подтвердите перевод в приложении вашего банка. Квитанция сразу сохранится в личном кабинете.
                  </div>
                </div>
              } @else {
                <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  Безопасная токенизированная оплата через Mir Pay без ввода реквизитов карты.
                </div>
              }

              @if (submitError()) {
                <div
                  role="alert"
                  class="p-3.5 rounded-xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-xs font-medium flex items-center gap-2"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px] shrink-0">error_outline</mat-icon>
                  <span>{{ submitError() }}</span>
                </div>
              }

              <div class="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="flex items-center gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                  <mat-icon class="!text-[16px] !w-4 !h-4 text-[var(--md-sys-color-success)]">lock</mat-icon>
                  <span>Защищённое соединение · 54-ФЗ фискальный чек</span>
                </div>

                <button
                  type="submit"
                  matRipple
                  [disabled]="submitting() || paymentForm.invalid"
                  class="inline-flex items-center justify-center gap-2 min-h-[48px] px-7 py-3 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold hover:opacity-95 disabled:opacity-50 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">
                    {{ submitting() ? 'hourglass_top' : 'payments' }}
                  </mat-icon>
                  <span>
                    {{ submitting() ? 'Проводим платёж...' : 'Оплатить ' + ((paymentForm.controls.amount.value || 0) | rub) }}
                  </span>
                </button>
              </div>
            </form>
          }
        </section>

        <!-- Right: Payment History Ledger -->
        <section class="lg:col-span-5 m3-surface-card overflow-hidden">
          <div class="px-6 py-5 border-b border-[var(--md-sys-color-outline-variant)] flex items-center justify-between">
            <div>
              <h3 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
                История операций
              </h3>
              <p class="text-xs text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
                Все проведённые платежи по договорам
              </p>
            </div>
            <span class="font-mono-num text-xs text-[var(--md-sys-color-on-surface-variant)]">
              {{ store.payments().length }} оп.
            </span>
          </div>

          <div class="divide-y divide-[var(--md-sys-color-outline-variant)]">
            @for (tx of store.payments(); track tx.id) {
              <div class="px-6 py-4 flex items-start justify-between gap-4">
                <div class="min-w-0">
                  <div class="text-sm font-semibold text-[var(--md-sys-color-on-surface)] truncate">
                    {{ tx.tourTitle }}
                  </div>
                  <div class="mt-0.5 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    {{ tx.methodLabel }}
                  </div>
                  <div class="mt-1 text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-2">
                    <span>{{ tx.createdAt }}</span>
                    <span aria-hidden="true">·</span>
                    <span>{{ tx.receiptNumber }}</span>
                  </div>
                </div>

                <div class="text-right shrink-0">
                  <div class="font-mono-num text-sm font-bold text-[var(--md-sys-color-on-surface)]">
                    {{ tx.amount | rub }}
                  </div>
                  <div class="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[var(--md-sys-color-success)]">
                    <mat-icon class="!text-[14px] !w-3.5 !h-3.5">check_circle</mat-icon>
                    <span>Зачислен</span>
                  </div>
                </div>
              </div>
            }
          </div>
        </section>
      </div>
    </div>
  `,
})
export class PaymentsView {
  readonly store = inject(PortalStore);

  readonly method = signal<PaymentMethod>('sbp');
  readonly submitting = signal<boolean>(false);
  readonly submitError = signal<string | null>(null);

  readonly paymentForm = new FormGroup({
    tourId: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    amount: new FormControl<number>(50000, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(100)],
    }),
    cardLast4: new FormControl('4821', {
      nonNullable: true,
      validators: [Validators.pattern(/^\d{4}$/)],
    }),
    payerEmail: new FormControl('a.morozov@example.ru', {
      nonNullable: true,
      validators: [Validators.email],
    }),
  });

  readonly selectedPayTour = computed<TourBooking | null>(() => {
    const unpaid = this.store.unpaidTours();
    const chosenId = this.paymentForm.controls.tourId.value;
    return unpaid.find((t) => t.id === chosenId) ?? unpaid[0] ?? null;
  });

  readonly remainingForSelected = computed<number>(() => {
    const t = this.selectedPayTour();
    if (!t) return 0;
    return Math.max(0, t.totalAmount - t.paidAmount);
  });

  readonly halfRemaining = computed<number>(() =>
    Math.max(100, Math.round(this.remainingForSelected() / 2)),
  );

  constructor() {
    effect(() => {
      const unpaid = this.store.unpaidTours();
      const focus = this.store.paymentFocusTourId();
      const clientEmail = this.store.client()?.email;

      if (clientEmail && !this.paymentForm.controls.payerEmail.dirty) {
        this.paymentForm.controls.payerEmail.setValue(clientEmail);
      }

      if (unpaid.length > 0) {
        const target = unpaid.find((t) => t.id === focus) ?? unpaid[0];
        if (this.paymentForm.controls.tourId.value !== target.id) {
          this.paymentForm.controls.tourId.setValue(target.id);
          const rem = Math.max(0, target.totalAmount - target.paidAmount);
          this.paymentForm.controls.amount.setValue(rem);
        }
      }
    });
  }

  selectMethod(next: PaymentMethod): void {
    this.method.set(next);
    this.submitError.set(null);
  }

  setAmount(value: number): void {
    this.paymentForm.controls.amount.setValue(Math.max(100, Math.round(value)));
    this.submitError.set(null);
  }

  percentPaid(tour: TourBooking): number {
    if (tour.totalAmount <= 0) return 100;
    return Math.min(100, Math.round((tour.paidAmount / tour.totalAmount) * 100));
  }

  async onSubmitPayment(): Promise<void> {
    if (this.submitting() || this.paymentForm.invalid) return;
    const tour = this.selectedPayTour();
    if (!tour) return;

    const amount = Math.round(Number(this.paymentForm.controls.amount.value));
    const remaining = Math.max(0, tour.totalAmount - tour.paidAmount);
    if (!Number.isFinite(amount) || amount < 100 || amount > remaining) {
      this.submitError.set(
        `Укажите сумму от 100 ₽ до ${new Intl.NumberFormat('ru-RU').format(remaining)} ₽.`,
      );
      return;
    }

    this.submitting.set(true);
    this.submitError.set(null);

    const result = await this.store.submitPayment({
      tourId: tour.id,
      amount,
      method: this.method(),
      cardLast4:
        this.method() === 'card'
          ? this.paymentForm.controls.cardLast4.value
          : undefined,
      payerEmail: this.paymentForm.controls.payerEmail.value,
    });

    this.submitting.set(false);
    if (!result.ok) {
      this.submitError.set(result.error ?? 'Ошибка при проведении платежа.');
      return;
    }

    const updatedRemaining = Math.max(
      0,
      (result.response?.updatedTour.totalAmount ?? 0) -
        (result.response?.updatedTour.paidAmount ?? 0),
    );
    if (updatedRemaining > 0) {
      this.paymentForm.controls.amount.setValue(updatedRemaining);
    }
  }
}
