import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  computed,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {emailAddress, nonBlank} from './shared/form-validators';
import {MatButtonModule} from '@angular/material/button';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatTooltipModule} from '@angular/material/tooltip';
import {PortalSection, PortalStore} from './core/portal-store';
import {ThemeStore} from './core/theme-store';
import {AuthView} from './features/auth/auth';
import {CustomerOverviewView} from './features/customer/customer-overview';
import {PaymentReturnView, type PaymentReturnAuthState} from './features/payments/payment-return';
import {DesignSystemSheet} from './shared/design-system-sheet';
import {InlineLoader} from './shared/inline-loader';
import {MegapolusLogo} from './shared/megapolus-logo';
import {Bitrix24Service} from './core/services/bitrix24.service';
import {firstValueFrom} from 'rxjs';

interface NavDestination {
  id: PortalSection;
  label: string;
  shortLabel: string;
  icon: string;
}

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    AuthView,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    MatProgressBarModule,
    MatRippleModule,
    MatTooltipModule,
    InlineLoader,
    MegapolusLogo,
    DesignSystemSheet,
    PaymentReturnView,
    CustomerOverviewView,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly store = inject(PortalStore);
  readonly theme = inject(ThemeStore);
  private readonly api = inject(Bitrix24Service);

  readonly sessionChecking = signal(true);
  readonly sessionCheckError = signal(false);
  readonly showAuth = signal(true);
  readonly isPaymentReturn = signal(false);
  readonly paymentReturnAuthState = signal<PaymentReturnAuthState>('checking');
  readonly paymentReturnOrderId = signal<string | null>(null);
  readonly paymentReturnBookingId = signal<string | null>(null);
  readonly showAccountModal = signal(false);
  readonly accountModalClosing = signal(false);
  readonly showDesignSystemModal = signal(false);
  readonly isNavExpanded = signal(false);
  readonly accountSubmitting = signal(false);
  readonly codeRequesting = signal(false);
  readonly accountError = signal<string | null>(null);
  readonly emailChallengeId = signal<string | null>(null);
  readonly emailCode = new FormControl('', {nonNullable: true, validators: [Validators.pattern(/^\d{6}$/)]});
  readonly phoneChallenge = signal<{operationId: string; challengeId: string} | null>(null);
  readonly phoneCode = new FormControl('', {nonNullable: true, validators: [Validators.pattern(/^\d{6}$/)]});
  readonly avatarChanged = signal(false);
  private originalEmail = '';
  private originalPhone = '';
  private returnAfterLogin = false;
  private accountCloseTimer: ReturnType<typeof setTimeout> | null = null;

  readonly avatarPreview = signal<string | null>(null);
  readonly accountForm = new FormGroup({
    fullName: new FormControl('', {nonNullable: true, validators: [nonBlank, Validators.maxLength(120)]}),
    phone: new FormControl('', {nonNullable: true, validators: [nonBlank, Validators.maxLength(32)]}),
    email: new FormControl('', {nonNullable: true, validators: [nonBlank, emailAddress, Validators.maxLength(254)]}),
  });

  constructor() {
    const changeDetector = inject(ChangeDetectorRef);
    const destroyRef = inject(DestroyRef);
    this.accountForm.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
    this.emailCode.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
    this.phoneCode.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
    this.accountForm.controls.email.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => { this.emailChallengeId.set(null); this.emailCode.reset(''); });
    this.accountForm.controls.phone.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => { this.phoneChallenge.set(null); this.phoneCode.reset(''); });
    destroyRef.onDestroy(() => this.clearAccountCloseTimer());
    afterNextRender(() => {
      const normalizedPath = window.location.pathname.replace(/\/+$/, '');
      if (normalizedPath === '/payment/return') {
        const params = new URLSearchParams(window.location.search);
        this.paymentReturnOrderId.set(params.get('orderId') ?? params.get('mdOrder'));
        this.paymentReturnBookingId.set(params.get('bookingId'));
        this.isPaymentReturn.set(true);
        this.paymentReturnAuthState.set('checking');
      }
      void this.checkSession();
      const sessionTimer = window.setInterval(() => {
        if (this.showAuth() || this.sessionChecking() || this.sessionCheckError() || document.visibilityState !== 'visible') return;
        void firstValueFrom(this.api.checkCurrentSession()).catch((error: unknown) => {
          if ((error as {status?: number})?.status === 401) void this.logout();
        });
      }, 15_000);
      destroyRef.onDestroy(() => window.clearInterval(sessionTimer));
    });
  }

  async checkSession(): Promise<void> {
    this.sessionChecking.set(true);
    this.sessionCheckError.set(false);
    try {
      let restored = await firstValueFrom(this.api.restoreAuthenticatedSession());
      if (!restored) {
        try { await firstValueFrom(this.api.startDevelopmentSession()); restored = true; }
        catch (error) { if ((error as {status?: number})?.status !== 404) throw error; }
      }
      if (this.isPaymentReturn()) this.paymentReturnAuthState.set(restored ? 'authenticated' : 'guest');
      else if (restored) this.openCustomer();
      this.sessionChecking.set(false);
    } catch {
      this.sessionCheckError.set(true);
      this.sessionChecking.set(false);
    }
  }

  readonly navItems: NavDestination[] = [
    {id: 'overview', label: 'Обзор', shortLabel: 'Обзор', icon: 'home'},
    {id: 'tours', label: 'Мои туры', shortLabel: 'Туры', icon: 'luggage'},
    {id: 'payments', label: 'Оплата', shortLabel: 'Оплата', icon: 'payments'},
    {id: 'chat', label: 'Чат', shortLabel: 'Чат', icon: 'forum'},
  ];

  readonly currentTitle = computed(() => {
    const active = this.store.activeSection();
    return this.navItems.find((item) => item.id === active)?.label ?? 'Обзор';
  });

  readonly clientInitials = computed(() => {
    const name = this.store.client()?.shortName ?? 'АМ';
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
  });

  openCustomer(): void {
    this.store.loading.set(false);
    this.sessionChecking.set(false);
    if (this.returnAfterLogin) {
      this.returnAfterLogin = false;
      this.showAuth.set(false);
      this.isPaymentReturn.set(true);
      this.paymentReturnAuthState.set('authenticated');
      return;
    }
    this.showAuth.set(false);
  }

  openLoginFromPaymentReturn(): void {
    this.returnAfterLogin = true;
    this.isPaymentReturn.set(false);
    this.showAuth.set(true);
  }

  exitPaymentReturn(target: {section: PortalSection; bookingId?: string}): void {
    this.returnAfterLogin = false;
    this.isPaymentReturn.set(false);
    this.api.invalidateCustomerCaches();
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }
    if (this.paymentReturnAuthState() === 'authenticated') {
        this.store.loading.set(false);
      this.showAuth.set(false);
      this.store.navigate(target.section);
    } else {
      this.showAuth.set(true);
    }
  }

  selectNav(section: PortalSection): void {
    this.store.navigate(section);
  }

  toggleNavExpanded(): void {
    this.isNavExpanded.update((expanded) => !expanded);
  }

  openAccountModal(): void {
    const client = this.store.client();
    if (!client) return;
    this.clearAccountCloseTimer();
    this.accountModalClosing.set(false);
    this.accountForm.reset({fullName: client.fullName, phone: client.phone, email: client.email});
    this.originalEmail = client.email.trim().toLowerCase();
    this.originalPhone = client.phone.trim();
    this.emailChallengeId.set(null);
    this.emailCode.reset('');
    this.phoneChallenge.set(null);
    this.phoneCode.reset('');
    this.avatarChanged.set(false);
    this.avatarPreview.set(client.avatarUrl ?? null);
    this.codeRequesting.set(false);
    this.accountError.set(null);
    this.showAccountModal.set(true);
  }

  async logout(allDevices = false): Promise<void> {
    if (this.accountSubmitting() || this.codeRequesting()) return;
    this.accountSubmitting.set(true);
    this.accountError.set(null);
    try {
      await this.store.logout(allDevices);
      this.clearAccountCloseTimer();
      this.accountForm.reset();
      this.avatarPreview.set(null);
      this.accountModalClosing.set(false);
      this.showAccountModal.set(false);
      this.showDesignSystemModal.set(false);
      this.showAuth.set(true);
    } catch {
      this.accountError.set('Не удалось завершить сессию. Проверьте подключение и повторите попытку.');
    } finally {
      this.accountSubmitting.set(false);
    }
  }

  closeAccountModal(force = false): void {
    if ((!force && (this.accountSubmitting() || this.codeRequesting())) || !this.showAccountModal() || this.accountModalClosing()) return;
    const pendingPhone = this.phoneChallenge();
    if (pendingPhone) {
      this.phoneChallenge.set(null);
      void firstValueFrom(this.api.cancelProfilePhoneCode(pendingPhone.operationId)).catch(() => undefined);
    }
    this.accountModalClosing.set(true);
    this.clearAccountCloseTimer();
    this.accountCloseTimer = setTimeout(() => {
      this.accountCloseTimer = null;
      this.showAccountModal.set(false);
      this.accountModalClosing.set(false);
    }, 150);
  }

  private clearAccountCloseTimer(): void {
    if (this.accountCloseTimer !== null) {
      clearTimeout(this.accountCloseTimer);
      this.accountCloseTimer = null;
    }
  }

  onAvatarSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 300000) {
      this.accountError.set('Выберите JPG, PNG или WebP размером до 300 КБ.');
      input.value = '';
      return;
    }
    this.accountError.set(null);
    const reader = new FileReader();
    reader.onload = () => { if (typeof reader.result === 'string') { this.avatarPreview.set(reader.result); this.avatarChanged.set(true); } };
    reader.onerror = () => this.accountError.set('Не удалось прочитать фотографию.');
    reader.readAsDataURL(file);
    input.value = '';
  }

  async saveProfile(): Promise<void> {
    if (this.accountForm.invalid || this.accountSubmitting() || this.codeRequesting()) return;
    const values = this.accountForm.getRawValue();
    if (!values.fullName.trim() || !values.phone.trim()) {
      this.accountError.set('Заполните ФИО и телефон.');
      return;
    }
    this.accountSubmitting.set(true);
    this.accountError.set(null);
    try {
      const emailChanged = values.email.trim().toLowerCase() !== this.originalEmail;
      if (this.phoneChanged()) { this.accountError.set('Подтвердите новый номер кодом из SMS.'); return; }
      if (emailChanged && (!this.emailChallengeId() || !/^\d{6}$/.test(this.emailCode.value))) {
        this.accountError.set('Подтвердите новый email кодом из письма.');
        return;
      }
      await this.store.saveCustomerProfile({...values,
        ...(this.avatarChanged() ? {avatar: this.avatarPreview()} : {}),
        ...(emailChanged ? {challengeId: this.emailChallengeId()!, code: this.emailCode.value} : {})});
      this.closeAccountModal(true);
    } catch (error: unknown) {
      const message = (error as {error?: {error?: unknown}})?.error?.error;
      this.accountError.set(typeof message === 'string' ? message : 'Не удалось сохранить профиль. Попробуйте ещё раз.');
      if (this.emailChanged() && (error as {status?: number})?.status === 503) {
        this.emailChallengeId.set(null);
        this.emailCode.reset('');
      }
    } finally {
      this.accountSubmitting.set(false);
    }
  }

  emailChanged(): boolean {
    return this.accountForm.controls.email.value.trim().toLowerCase() !== this.originalEmail;
  }
  phoneChanged(): boolean { return this.accountForm.controls.phone.value.trim() !== this.originalPhone; }

  async requestPhoneCode(): Promise<void> {
    if (this.accountSubmitting() || this.codeRequesting() || this.accountForm.controls.phone.invalid) return;
    this.codeRequesting.set(true); this.accountError.set(null);
    try { this.phoneChallenge.set(await firstValueFrom(this.api.requestProfilePhoneCode(this.accountForm.controls.phone.value.trim()))); this.phoneCode.reset(''); }
    catch (error: unknown) { const message = (error as {error?: {error?: unknown}})?.error?.error; this.accountError.set(typeof message === 'string' ? message : 'Не удалось отправить код. Попробуйте позже.'); }
    finally { this.codeRequesting.set(false); }
  }
  async confirmPhoneCode(): Promise<void> {
    const challenge = this.phoneChallenge();
    if (!challenge || !/^\d{6}$/.test(this.phoneCode.value) || this.accountSubmitting() || this.codeRequesting()) return;
    this.codeRequesting.set(true); this.accountError.set(null);
    try {
      const phone = await this.store.confirmCustomerPhone(challenge.operationId, challenge.challengeId, this.phoneCode.value);
      this.originalPhone = phone; this.accountForm.controls.phone.setValue(phone); this.phoneChallenge.set(null); this.phoneCode.reset('');
      // Email verification was bound to the session that has just been replaced.
      this.emailChallengeId.set(null); this.emailCode.reset('');
    } catch (error: unknown) { const message = (error as {error?: {error?: unknown}})?.error?.error; this.accountError.set(typeof message === 'string' ? message : 'Не удалось подтвердить номер. Попробуйте позже.'); }
    finally { this.codeRequesting.set(false); }
  }
  async cancelPhoneCode(): Promise<void> {
    const challenge = this.phoneChallenge();
    if (!challenge || this.accountSubmitting() || this.codeRequesting()) return;
    this.codeRequesting.set(true); this.accountError.set(null);
    try { await firstValueFrom(this.api.cancelProfilePhoneCode(challenge.operationId)); this.phoneChallenge.set(null); this.phoneCode.reset(''); }
    catch (error: unknown) { const message = (error as {error?: {error?: unknown}})?.error?.error; this.accountError.set(typeof message === 'string' ? message : 'Не удалось отменить запрос. Попробуйте позже.'); }
    finally { this.codeRequesting.set(false); }
  }

  async requestProfileCode(): Promise<void> {
    if (this.accountSubmitting() || this.codeRequesting() || this.accountForm.controls.email.invalid) return;
    this.codeRequesting.set(true); this.accountError.set(null);
    try { this.emailChallengeId.set((await firstValueFrom(this.api.requestProfileEmailCode(this.accountForm.controls.email.value.trim()))).challengeId); this.emailCode.reset(''); }
    catch (error: unknown) { const message = (error as {error?: {error?: unknown}})?.error?.error; this.accountError.set(typeof message === 'string' ? message : 'Не удалось отправить код. Попробуйте позже.'); }
    finally { this.codeRequesting.set(false); }
  }
}
