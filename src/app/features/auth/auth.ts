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

@Component({
  selector: 'app-auth',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MegapolusLogo],
  templateUrl: './auth.html',
  styleUrl: './auth.css',
})
export class AuthView {
  readonly demoRequested = output<void>();
  readonly method = signal<'phone' | 'email'>('phone');
  readonly notice = signal(false);
  readonly contact = new FormControl('', {nonNullable: true, validators: [nonBlank, Validators.pattern(/^[+\d\s()-]{7,32}$/)]});

  constructor() {
    const changeDetector = inject(ChangeDetectorRef);
    this.contact.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
  }

  setMethod(method: 'phone' | 'email'): void {
    if (method === this.method()) return;
    this.method.set(method);
    this.notice.set(false);
    this.contact.reset('');
    this.contact.setValidators(method === 'phone'
      ? [nonBlank, Validators.pattern(/^[+\d\s()-]{7,32}$/)]
      : [nonBlank, emailAddress, Validators.maxLength(254)]);
    this.contact.updateValueAndValidity();
  }

  requestCode(): void {
    if (this.contact.invalid) {
      this.contact.markAsTouched();
      return;
    }
    this.notice.set(true);
  }
}
