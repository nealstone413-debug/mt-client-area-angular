import {ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, effect, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {emailAddress} from '../../shared/form-validators';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {PortalStore} from '../../core/portal-store';
import {InlineLoader} from '../../shared/inline-loader';
import {RubPipe} from '../../shared/rub-pipe';
import type {PaymentMethod, TourBooking} from '../../../shared/portal.models';

@Component({
  selector: 'app-payments-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatIconModule,
    MatProgressBarModule,
    MatRippleModule,
    InlineLoader,
    RubPipe,
  ],
  template: `
    <div class="space-y-2">
      <!-- Header -->
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[var(--md-sys-color-on-surface)]">
            Онлайн-оплата
          </h2>
          <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
            Без комиссии · Мгновенный чек 54-ФЗ и обновление статуса в Bitrix24
          </p>
        </div>

        <div class="tabular-nums text-base">
          <span class="text-[var(--md-sys-color-on-surface-variant)]">Остаток к оплате: </span>
          <strong class="text-xl font-extrabold text-[var(--md-sys-color-tertiary)]">
            {{ store.totalRemainingBalance() | rub }}
          </strong>
        </div>
      </div>

      <!-- Two-Pane Layout (8px gutter between cards) -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
        <!-- Left: Payment Checkout Card (24dp / 32dp padding, 24dp section spacing) -->
        <section
          class="relative overflow-hidden lg:col-span-7 m3-surface-card p-6 sm:p-8 space-y-6"
          [attr.aria-busy]="submitting()"
        >
          @if (submitting()) {
            <div
              class="absolute inset-x-0 top-0 pointer-events-none"
              aria-label="Обработка онлайн-оплаты"
            >
              <mat-progress-bar mode="indeterminate" class="!h-1" />
            </div>
          }
          @if (store.unpaidTours().length === 0) {
            <div class="py-8 text-center space-y-4">
              <div class="w-16 h-16 mx-auto rounded-full bg-[var(--md-sys-color-success-container)] text-[var(--md-sys-color-on-success-container)] flex items-center justify-center">
                <mat-icon class="!text-[32px] !w-8 !h-8">verified</mat-icon>
              </div>
              <h3 class="font-display text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
                Все туры полностью оплачены
              </h3>
              <p class="text-base text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                Все электронные квитанции сохранены в истории справа и в подробной информации о соответствующих турах.
              </p>
              <button
                type="button"
                matRipple
                (click)="store.navigate('tours')"
                class="inline-flex items-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-semibold cursor-pointer"
              >
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">luggage</mat-icon>
                <span>Перейти к моим турам</span>
              </button>
            </div>
          } @else {
            @if (selectedPayTour(); as tour) {
              <div class="p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] space-y-4">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div class="text-base tabular-nums text-[var(--md-sys-color-primary)] font-semibold">
                      Договор {{ tour.contractNumber }}
                    </div>
                    <h3 class="mt-1 font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                      {{ tour.title }} · {{ tour.hotelName }}
                    </h3>
                  </div>
                  <div class="text-base tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                    Срок до {{ tour.paymentDueDate }}
                  </div>
                </div>

                @if (store.unpaidTours().length > 1) {
                  <mat-form-field appearance="outline" class="w-full" subscriptSizing="dynamic">
                    <mat-label>Договор к оплате</mat-label>
                    <mat-select [formControl]="paymentForm.controls.tourId">
                      @for (item of store.unpaidTours(); track item.id) {
                        <mat-option [value]="item.id">{{ item.title }} ({{ item.contractNumber }}) — {{ item.totalAmount - item.paidAmount | rub }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                }

                <div class="space-y-2">
                  <div class="flex items-baseline justify-between text-base tabular-nums">
                    <span class="text-[var(--md-sys-color-on-surface-variant)]">
                      Внесено {{ tour.paidAmount | rub }} из {{ tour.totalAmount | rub }}
                    </span>
                    <strong class="text-base text-[var(--md-sys-color-tertiary)]">
                      Остаток {{ remainingForSelected() | rub }}
                    </strong>
                  </div>
                  <div class="h-3 rounded-full bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
                    <div
                      class="h-full rounded-full bg-[var(--md-sys-color-primary)] transition-[width] duration-[var(--md-sys-motion-duration-medium2)]"
                      [style.width.%]="percentPaid(tour)"
                    ></div>
                  </div>
                </div>
              </div>
            }

            <form [formGroup]="paymentForm" (ngSubmit)="onSubmitPayment()" class="space-y-6">
              <mat-form-field appearance="outline" class="w-full" subscriptSizing="dynamic">
                <mat-label>Сумма к оплате</mat-label>
                <input matInput id="payment-amount" type="number" min="100" [max]="remainingForSelected()" step="100" formControlName="amount" class="tabular-nums" />
                <span matTextSuffix>₽</span>
                <mat-error>Укажите сумму от 100 ₽ до остатка по договору</mat-error>
              </mat-form-field>

              <mat-form-field appearance="outline" class="w-full" subscriptSizing="dynamic">
                <mat-label>E-mail для чека</mat-label>
                <input matInput id="payer-email" type="email" autocomplete="email" formControlName="payerEmail" />
                <mat-error>Укажите корректный email</mat-error>
              </mat-form-field>

              <!-- Payment Method Tiles (12dp gap, 20dp padding, 96dp height) -->
              <div class="space-y-3">
                <span class="block text-base font-semibold text-[var(--md-sys-color-on-surface)]">
                  Способ оплаты
                </span>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    matRipple
                    (click)="selectMethod('sbp')"
                    class="p-5 rounded-3xl text-left transition-colors cursor-pointer h-24 flex flex-col justify-between"
                    [class]="
                      method() === 'sbp'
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
                    (click)="selectMethod('card')"
                    class="p-5 rounded-3xl text-left transition-colors cursor-pointer h-24 flex flex-col justify-between"
                    [class]="
                      method() === 'card'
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

                  <button
                    type="button"
                    matRipple
                    (click)="selectMethod('mir_pay')"
                    class="p-5 rounded-3xl text-left transition-colors cursor-pointer h-24 flex flex-col justify-between"
                    [class]="
                      method() === 'mir_pay'
                        ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                        : 'bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] m3-state'
                    "
                  >
                    <mat-icon class="!text-[24px] !w-6 !h-6">contactless</mat-icon>
                    <div>
                      <div class="text-base font-bold leading-tight">Mir Pay</div>
                      <div class="text-xs opacity-80 mt-1">В одно касание</div>
                    </div>
                  </button>
                </div>
              </div>

              @if (submitError()) {
                <div
                  role="alert"
                  class="p-4 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-base font-medium flex items-center gap-2"
                >
                  <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0">error_outline</mat-icon>
                  <span>{{ submitError() }}</span>
                </div>
              }

              <button
                type="submit"
                matRipple
                [disabled]="submitting() || paymentForm.invalid"
                [attr.aria-busy]="submitting()"
                class="w-full inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-base font-bold m3-state disabled:opacity-[0.38] transition-colors cursor-pointer"
              >
                @if (submitting()) {
                  <app-inline-loader [size]="20" label="Проведение платежа" />
                  <span>Проводим платёж и формируем чек...</span>
                } @else {
                  <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">payments</mat-icon>
                  <span>Оплатить {{ (paymentForm.controls.amount.value || 0) | rub }}</span>
                }
              </button>
            </form>
          }
        </section>

        <!-- Right: Payment History Ledger (24dp / 32dp padding, 12dp item gap, 16dp item padding) -->
        <section class="lg:col-span-5 m3-surface-tonal p-6 sm:p-8 space-y-6">
          <div>
            <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
              История платежей
            </h3>
            <p class="text-base text-[var(--md-sys-color-on-surface-variant)] mt-1">
              Всего оплачено: <strong class="tabular-nums text-[var(--md-sys-color-on-surface)]">{{ store.totalPaidAmount() | rub }}</strong>
            </p>
          </div>

          <div class="space-y-2">
            @for (tx of store.payments(); track tx.id) {
              <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] flex items-start justify-between gap-4">
                <div class="min-w-0 space-y-1">
                  <div class="text-base font-bold text-[var(--md-sys-color-on-surface)] truncate">
                    {{ tx.tourTitle }}
                  </div>
                  <div class="text-base text-[var(--md-sys-color-on-surface-variant)]">
                    {{ tx.methodLabel }}
                  </div>
                  <div class="text-xs tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                    {{ tx.createdAt }} · {{ tx.receiptNumber }}
                  </div>
                </div>

                <div class="text-right shrink-0">
                  <div class="tabular-nums text-base font-extrabold text-[var(--md-sys-color-on-surface)]">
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
    payerEmail: new FormControl('a.morozov@example.ru', {
      nonNullable: true,
      validators: [emailAddress, Validators.maxLength(254)],
    }),
  });

  readonly selectedTourId = toSignal(this.paymentForm.controls.tourId.valueChanges, {initialValue: this.paymentForm.controls.tourId.value});

  readonly selectedPayTour = computed<TourBooking | null>(() => {
    const unpaid = this.store.unpaidTours();
    const chosenId = this.selectedTourId();
    return unpaid.find((t) => t.id === chosenId) ?? unpaid[0] ?? null;
  });

  readonly remainingForSelected = computed<number>(() => {
    const t = this.selectedPayTour();
    if (!t) return 0;
    return Math.max(0, t.totalAmount - t.paidAmount);
  });

  constructor() {
    const changeDetector = inject(ChangeDetectorRef);
    this.paymentForm.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
    this.paymentForm.controls.tourId.valueChanges.pipe(takeUntilDestroyed()).subscribe((id) => {
      const tour = this.store.unpaidTours().find((item) => item.id === id);
      if (tour) this.paymentForm.controls.amount.setValue(Math.max(0, tour.totalAmount - tour.paidAmount));
      this.submitError.set(null);
    });
    effect(() => {
      const remaining = this.remainingForSelected();
      const amount = this.paymentForm.controls.amount;
      amount.setValidators([Validators.required, Validators.min(100), Validators.max(remaining)]);
      amount.updateValueAndValidity({emitEvent: false});
      changeDetector.markForCheck();
    });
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
