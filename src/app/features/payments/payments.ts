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
    <div class="space-y-8">
      <!-- Header -->
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[var(--md-sys-color-on-surface)]">
            Онлайн-оплата
          </h2>
          <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)] mt-1">
            Без комиссии · Мгновенный чек 54-ФЗ и обновление статуса в Bitrix24
          </p>
        </div>

        <div class="font-mono-num text-base">
          <span class="text-[var(--md-sys-color-on-surface-variant)]">Остаток к оплате: </span>
          <strong class="text-xl font-extrabold text-[var(--md-sys-color-tertiary)]">
            {{ store.totalRemainingBalance() | rub }}
          </strong>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <!-- Left: Large Borderless M3 Payment Surface -->
        <section class="lg:col-span-7 m3-surface-card p-7 sm:p-9 space-y-7">
          @if (store.unpaidTours().length === 0) {
            <div class="py-10 text-center space-y-4">
              <div class="w-16 h-16 mx-auto rounded-full bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)] flex items-center justify-center">
                <mat-icon class="!text-[34px] !w-8 !h-8">verified</mat-icon>
              </div>
              <h3 class="font-display text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                Все туры полностью оплачены
              </h3>
              <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                Все электронные квитанции сохранены в истории справа и в разделе «Документы».
              </p>
              <button
                type="button"
                matRipple
                (click)="store.navigate('documents')"
                class="inline-flex items-center gap-2 min-h-[52px] px-7 py-3 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[15px] font-semibold cursor-pointer"
              >
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">folder_open</mat-icon>
                <span>Открыть чеки и документы</span>
              </button>
            </div>
          } @else {
            <!-- Selected Tour Header & Progress -->
            @if (selectedPayTour(); as tour) {
              <div class="p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] space-y-4">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div class="text-sm font-mono-num text-[var(--md-sys-color-primary)] font-semibold">
                      Договор {{ tour.contractNumber }}
                    </div>
                    <h3 class="mt-1 font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                      {{ tour.title }} · {{ tour.hotelName }}
                    </h3>
                  </div>
                  <div class="text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                    Срок до {{ tour.paymentDueDate }}
                  </div>
                </div>

                @if (store.unpaidTours().length > 1) {
                  <select
                    aria-label="Выбрать договор к оплате"
                    [formControl]="paymentForm.controls.tourId"
                    class="m3-filled-input w-full min-h-[50px] px-4 py-2.5 text-[15px] font-medium"
                  >
                    @for (item of store.unpaidTours(); track item.id) {
                      <option [value]="item.id">
                        {{ item.title }} ({{ item.contractNumber }}) — {{ item.totalAmount - item.paidAmount | rub }}
                      </option>
                    }
                  </select>
                }

                <div class="space-y-2">
                  <div class="flex items-baseline justify-between text-sm font-mono-num">
                    <span class="text-[var(--md-sys-color-on-surface-variant)]">
                      Внесено {{ tour.paidAmount | rub }} из {{ tour.totalAmount | rub }}
                    </span>
                    <strong class="text-base text-[var(--md-sys-color-tertiary)]">
                      Остаток {{ remainingForSelected() | rub }}
                    </strong>
                  </div>
                  <div class="h-3 rounded-full bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
                    <div
                      class="h-full rounded-full bg-[var(--md-sys-color-primary)] transition-all duration-300"
                      [style.width.%]="percentPaid(tour)"
                    ></div>
                  </div>
                </div>
              </div>
            }

            <form [formGroup]="paymentForm" (ngSubmit)="onSubmitPayment()" class="space-y-7">
              <!-- Amount Field + 2 Large Tonal Presets -->
              <div class="space-y-3">
                <label for="payment-amount" class="block text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                  Сумма к оплате
                </label>
                <div class="relative">
                  <input
                    id="payment-amount"
                    type="number"
                    min="100"
                    [max]="remainingForSelected()"
                    step="100"
                    formControlName="amount"
                    class="m3-filled-input w-full min-h-[58px] px-5 pr-14 py-3 font-mono-num text-2xl font-extrabold"
                  />
                  <span class="absolute right-5 top-1/2 -translate-y-1/2 font-mono-num text-lg font-bold text-[var(--md-sys-color-on-surface-variant)]">
                    ₽
                  </span>
                </div>

                <div class="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    matRipple
                    (click)="setAmount(remainingForSelected())"
                    class="min-h-[44px] px-5 py-2 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    Весь остаток ({{ remainingForSelected() | rub }})
                  </button>
                  @if (remainingForSelected() >= 100000) {
                    <button
                      type="button"
                      matRipple
                      (click)="setAmount(halfRemaining())"
                      class="min-h-[44px] px-5 py-2 rounded-full bg-[var(--md-sys-color-surface-container)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      Половина ({{ halfRemaining() | rub }})
                    </button>
                  }
                </div>
              </div>

              <!-- 3 Large Borderless Tonal Payment Method Tiles -->
              <div class="space-y-3">
                <span class="block text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                  Способ оплаты
                </span>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <button
                    type="button"
                    matRipple
                    (click)="selectMethod('sbp')"
                    class="p-5 rounded-3xl text-left transition-all cursor-pointer min-h-[92px] flex flex-col justify-between"
                    [class]="
                      method() === 'sbp'
                        ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                        : 'bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:opacity-90'
                    "
                  >
                    <mat-icon class="!text-[26px] !w-[26px] !h-[26px]">qr_code_2</mat-icon>
                    <div>
                      <div class="text-base font-bold">СБП</div>
                      <div class="text-xs opacity-80">По QR-коду</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    matRipple
                    (click)="selectMethod('card')"
                    class="p-5 rounded-3xl text-left transition-all cursor-pointer min-h-[92px] flex flex-col justify-between"
                    [class]="
                      method() === 'card'
                        ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                        : 'bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:opacity-90'
                    "
                  >
                    <mat-icon class="!text-[26px] !w-[26px] !h-[26px]">credit_card</mat-icon>
                    <div>
                      <div class="text-base font-bold">Карта РФ</div>
                      <div class="text-xs opacity-80">МИР, Visa, MC</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    matRipple
                    (click)="selectMethod('mir_pay')"
                    class="p-5 rounded-3xl text-left transition-all cursor-pointer min-h-[92px] flex flex-col justify-between"
                    [class]="
                      method() === 'mir_pay'
                        ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                        : 'bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:opacity-90'
                    "
                  >
                    <mat-icon class="!text-[26px] !w-[26px] !h-[26px]">contactless</mat-icon>
                    <div>
                      <div class="text-base font-bold">Mir Pay</div>
                      <div class="text-xs opacity-80">В одно касание</div>
                    </div>
                  </button>
                </div>
              </div>

              @if (method() === 'card') {
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label for="card-last4" class="block text-sm font-medium text-[var(--md-sys-color-on-surface-variant)] mb-1.5">
                      Последние 4 цифры карты
                    </label>
                    <input
                      id="card-last4"
                      type="text"
                      maxlength="4"
                      inputmode="numeric"
                      formControlName="cardLast4"
                      placeholder="4821"
                      class="m3-filled-input w-full min-h-[52px] px-4 py-3 font-mono-num text-base"
                    />
                  </div>
                  <div>
                    <label for="payer-email" class="block text-sm font-medium text-[var(--md-sys-color-on-surface-variant)] mb-1.5">
                      E-mail для чека
                    </label>
                    <input
                      id="payer-email"
                      type="email"
                      formControlName="payerEmail"
                      class="m3-filled-input w-full min-h-[52px] px-4 py-3 text-base"
                    />
                  </div>
                </div>
              }

              @if (submitError()) {
                <div
                  role="alert"
                  class="p-4 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-sm font-medium flex items-center gap-2.5"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">error_outline</mat-icon>
                  <span>{{ submitError() }}</span>
                </div>
              }

              <button
                type="submit"
                matRipple
                [disabled]="submitting() || paymentForm.invalid"
                class="w-full inline-flex items-center justify-center gap-2.5 min-h-[58px] px-8 py-4 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-bold hover:opacity-95 disabled:opacity-50 active:scale-[0.99] transition-all cursor-pointer"
              >
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">
                  {{ submitting() ? 'hourglass_top' : 'payments' }}
                </mat-icon>
                <span>
                  {{ submitting() ? 'Проводим платёж...' : 'Оплатить ' + ((paymentForm.controls.amount.value || 0) | rub) }}
                </span>
              </button>
            </form>
          }
        </section>

        <!-- Right: Spacious Payment History Ledger -->
        <section class="lg:col-span-5 m3-surface-tonal p-7 sm:p-8 space-y-6">
          <div>
            <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
              История платежей
            </h3>
            <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] mt-1">
              Всего оплачено: <strong class="font-mono-num text-[var(--md-sys-color-on-surface)]">{{ store.totalPaidAmount() | rub }}</strong>
            </p>
          </div>

          <div class="space-y-3">
            @for (tx of store.payments(); track tx.id) {
              <div class="p-5 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] flex items-start justify-between gap-4">
                <div class="min-w-0 space-y-1">
                  <div class="text-[15px] font-bold text-[var(--md-sys-color-on-surface)] truncate">
                    {{ tx.tourTitle }}
                  </div>
                  <div class="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                    {{ tx.methodLabel }}
                  </div>
                  <div class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
                    {{ tx.createdAt }} · {{ tx.receiptNumber }}
                  </div>
                </div>

                <div class="text-right shrink-0">
                  <div class="font-mono-num text-base font-extrabold text-[var(--md-sys-color-on-surface)]">
                    {{ tx.amount | rub }}
                  </div>
                  <div class="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[var(--md-sys-color-success)]">
                    <mat-icon class="!text-[16px] !w-4 !h-4">check_circle</mat-icon>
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
