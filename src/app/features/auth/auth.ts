import {isPlatformBrowser} from '@angular/common';
import {ChangeDetectionStrategy, ChangeDetectorRef, Component, PLATFORM_ID, computed, inject, output, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormControl, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatRippleModule} from '@angular/material/core';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MegapolusLogo} from '../../shared/megapolus-logo';
import {emailAddress, nonBlank} from '../../shared/form-validators';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {ThemeStore} from '../../core/theme-store';
import {firstValueFrom} from 'rxjs';
import {InlineLoader} from '../../shared/inline-loader';

const CHALLENGE_STORAGE_KEY = 'mt-email-login-challenge';
const CHALLENGE_LIFETIME_MS = 5 * 60_000;
interface SavedChallenge { id: string; expiresAt: number; method: 'phone' | 'email'; }

@Component({
  selector: 'app-auth',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatRippleModule, MegapolusLogo, InlineLoader],
  templateUrl: './auth.html',
  styleUrl: './auth.css',
})
export class AuthView {
  readonly theme = inject(ThemeStore);
  readonly signedIn = output<void>();
  private readonly api = inject(Bitrix24Service);
  private readonly platformId = inject(PLATFORM_ID);
  private savedChallenge: SavedChallenge | null = null;
  private authMethodsRequest: Promise<{phone: boolean; email: boolean}> | null = null;
  readonly method = signal<'phone' | 'email'>('phone');
  readonly phoneAvailable = signal<boolean | null>(null);
  readonly phoneUnavailable = computed(() => this.method() === 'phone' && this.phoneAvailable() === false);
  readonly notice = signal(false);
  readonly pendingAction = signal<'request' | 'verify' | null>(null);
  readonly pending = computed(() => this.pendingAction() !== null);
  readonly busy = computed(() => this.pending());
  readonly progressLabel = computed(() => {
    if (this.pendingAction() === 'verify') return 'Проверка кода';
    return 'Отправка кода';
  });
  readonly error = signal<string | null>(null);
  readonly challengeId = signal<string | null>(null);
  readonly code = new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.pattern(/^\d{6}$/)]});
  readonly contact = new FormControl('', {nonNullable: true, validators: [nonBlank, Validators.pattern(/^[+\d\s()-]{7,32}$/)]});

  constructor() {
    const changeDetector = inject(ChangeDetectorRef);
    this.contact.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
    this.code.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
    this.savedChallenge = this.readSavedChallenge();
    if (isPlatformBrowser(this.platformId)) {
      void this.loadAuthMethods();
    }
  }

  private loadAuthMethods(): Promise<{phone: boolean; email: boolean}> {
    if (this.authMethodsRequest) return this.authMethodsRequest;
    this.authMethodsRequest = firstValueFrom(this.api.getAuthMethods())
      .then((methods) => {
        const phone = Boolean(methods?.phone);
        const email = Boolean(methods?.email);
        this.phoneAvailable.set(phone);
        if (!phone) {
          if (this.method() === 'phone' && !this.contact.dirty && !this.contact.value.trim() && !this.challengeId() && !this.busy() && email) {
            this.setMethod('email');
          } else if (this.method() === 'phone' && !this.challengeId()) {
            this.notice.set(true);
          }
        }
        return {phone, email};
      })
      .catch(() => ({phone: true, email: true}));
    return this.authMethodsRequest;
  }

  setMethod(method: 'phone' | 'email'): void {
    if (this.busy() || method === this.method()) return;
    this.method.set(method);
    this.notice.set(method === 'phone' && this.phoneAvailable() === false);
    this.challengeId.set(null);
    this.error.set(null);
    this.code.reset('');
    this.contact.reset('');
    this.contact.setValidators(method === 'phone'
      ? [nonBlank, Validators.pattern(/^[+\d\s()-]{7,32}$/)]
      : [nonBlank, emailAddress, Validators.maxLength(254)]);
    this.contact.updateValueAndValidity();
  }

  async requestCode(): Promise<void> {
    if (this.busy()) return;
    const method = this.method();
    if (method === 'phone') {
      if (this.phoneAvailable() === null && this.authMethodsRequest) {
        await this.authMethodsRequest;
      }
      if (this.phoneAvailable() === false) {
        this.notice.set(true);
        return;
      }
    }
    if (this.contact.invalid) {
      this.contact.markAsTouched();
      return;
    }
    this.pendingAction.set('request');
    this.error.set(null);
    const expiresAt = Date.now() + CHALLENGE_LIFETIME_MS;
    try {
      const response = await firstValueFrom(method === 'phone' ? this.api.requestPhoneCode(this.contact.value.trim()) : this.api.requestEmailCode(this.contact.value.trim()));
      this.saveChallenge({id: response.challengeId, expiresAt, method});
      this.challengeId.set(response.challengeId);
    } catch {
      this.error.set('Не удалось запросить код. Попробуйте позже.');
    } finally { this.pendingAction.set(null); }
  }

  async verifyCode(): Promise<void> {
    const challengeId = this.challengeId();
    if (!challengeId || this.busy()) return;
    if (this.code.invalid) { this.code.markAsTouched(); return; }
    this.pendingAction.set('verify');
    this.error.set(null);
    try {
      await firstValueFrom(this.method() === 'phone' ? this.api.verifyPhoneCode(challengeId, this.code.value) : this.api.verifyEmailCode(challengeId, this.code.value));
      this.clearSavedChallenge();
      this.signedIn.emit();
    } catch {
      this.error.set('Не удалось подтвердить код. Проверьте его или запросите новый.');
    } finally { this.pendingAction.set(null); }
  }

  changeEmail(): void {
    if (this.busy()) return;
    this.challengeId.set(null);
    this.code.reset('');
    this.error.set(null);
  }

  useExistingCode(): void {
    if (this.busy()) return;
    const saved = this.readSavedChallenge() ?? this.savedChallenge;
    if (!saved || saved.expiresAt <= Date.now()) {
      this.clearSavedChallenge();
      this.error.set('Действующий запрос кода не найден. Запросите новый код.');
      return;
    }
    this.setMethod(saved.method);
    this.challengeId.set(saved.id);
    this.code.reset('');
    this.error.set(null);
  }

  private readSavedChallenge(): SavedChallenge | null {
    if (!isPlatformBrowser(this.platformId)) return null;
    try {
      const raw = window.localStorage.getItem(CHALLENGE_STORAGE_KEY);
      if (!raw) return null;
      const value: unknown = JSON.parse(raw);
      if (typeof value !== 'object' || value === null || !('id' in value) ||
          typeof value.id !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.id) ||
          !('expiresAt' in value) || typeof value.expiresAt !== 'number' ||
          !Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now() ||
          value.expiresAt > Date.now() + CHALLENGE_LIFETIME_MS) {
        window.localStorage.removeItem(CHALLENGE_STORAGE_KEY);
        return null;
      }
      const method = 'method' in value ? value.method : 'email';
      if (method !== 'phone' && method !== 'email') return null;
      return {id: value.id, expiresAt: value.expiresAt, method};
    } catch { return null; }
  }

  private saveChallenge(challenge: SavedChallenge): void {
    this.savedChallenge = challenge;
    if (!isPlatformBrowser(this.platformId)) return;
    try { window.localStorage.setItem(CHALLENGE_STORAGE_KEY, JSON.stringify(challenge)); }
    catch { /* The current page can still use the in-memory challenge. */ }
  }

  private clearSavedChallenge(): void {
    this.savedChallenge = null;
    if (!isPlatformBrowser(this.platformId)) return;
    try { window.localStorage.removeItem(CHALLENGE_STORAGE_KEY); }
    catch { /* Storage may be unavailable in private browsing. */ }
  }
}
