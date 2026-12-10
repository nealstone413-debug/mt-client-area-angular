import {ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, output, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormControl, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatButtonToggleModule} from '@angular/material/button-toggle';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatIconModule} from '@angular/material/icon';
import {MatInputModule} from '@angular/material/input';
import {MegapolusLogo} from '../../shared/megapolus-logo';
import {emailAddress, nonBlank} from '../../shared/form-validators';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {firstValueFrom} from 'rxjs';

@Component({
  selector: 'app-auth',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MegapolusLogo],
  templateUrl: './auth.html',
  styleUrl: './auth.css',
})
export class AuthView {
  readonly demoRequested = output<void>();
  readonly signedIn = output<void>();
  private readonly api = inject(Bitrix24Service);
  readonly method = signal<'phone' | 'email'>('phone');
  readonly notice = signal(false);
  readonly pending = signal(false);
  readonly error = signal<string | null>(null);
  readonly challengeId = signal<string | null>(null);
  readonly code = new FormControl('', {nonNullable: true, validators: [Validators.required, Validators.pattern(/^\d{6}$/)]});
  readonly contact = new FormControl('', {nonNullable: true, validators: [nonBlank, Validators.pattern(/^[+\d\s()-]{7,32}$/)]});

  constructor() {
    const changeDetector = inject(ChangeDetectorRef);
    this.contact.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
  }

  setMethod(method: 'phone' | 'email'): void {
    if (method === this.method()) return;
    this.method.set(method);
    this.notice.set(false);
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
    if (this.pending()) return;
    if (this.contact.invalid) {
      this.contact.markAsTouched();
      return;
    }
    if (this.method() === 'phone') { this.notice.set(true); return; }
    this.pending.set(true);
    this.error.set(null);
    try {
      const response = await firstValueFrom(this.api.requestEmailCode(this.contact.value.trim()));
      this.challengeId.set(response.challengeId);
    } catch {
      this.error.set('Не удалось запросить код. Попробуйте позже.');
    } finally { this.pending.set(false); }
  }

  async verifyCode(): Promise<void> {
    const challengeId = this.challengeId();
    if (!challengeId || this.pending()) return;
    if (this.code.invalid) { this.code.markAsTouched(); return; }
    this.pending.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.verifyEmailCode(challengeId, this.code.value));
      this.signedIn.emit();
    } catch {
      this.error.set('Не удалось подтвердить код. Проверьте его или запросите новый.');
    } finally { this.pending.set(false); }
  }

  changeEmail(): void { this.challengeId.set(null); this.code.reset(''); this.error.set(null); }
}
