import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {nonBlank} from '../../shared/form-validators';
import {TextFieldModule} from '@angular/cdk/text-field';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {ErrorStateMatcher, MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {InlineLoader} from '../../shared/inline-loader';

@Component({
  selector: 'app-chat-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TextFieldModule, MatFormFieldModule, MatInputModule, MatIconModule, MatRippleModule, InlineLoader],
  host: {
    class: 'flex-1 flex flex-col min-h-0 h-full overflow-hidden',
  },
  template: `
    <section
      aria-label="Чат с персональным менеджером"
      class="flex-1 flex flex-col min-h-0 h-full w-full overflow-hidden bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-background)]"
    >
      <!-- Pinned Top Bar: Manager Info & Call Action -->
      @if (store.manager(); as mgr) {
        <header class="shrink-0 z-10 bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container)]">
          <div class="w-full px-2 py-2 flex items-center justify-between gap-2">
            <div class="flex items-center gap-4 min-w-0">
              <img
                [src]="mgr.avatarUrl"
                [alt]="mgr.fullName"
                referrerpolicy="no-referrer"
                class="w-12 h-12 rounded-full object-cover shrink-0"
              />
              <div class="min-w-0">
                <h2 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)] truncate">
                  {{ mgr.fullName }}
                </h2>
                <p class="text-base text-[var(--md-sys-color-on-surface-variant)] truncate">
                  {{ mgr.role }} · Bitrix24
                </p>
              </div>
            </div>

            <a
              [href]="'tel:' + mgr.phone"
              aria-label="Позвонить менеджеру"
              class="inline-flex items-center justify-center gap-2 h-12 px-4 sm:px-5 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-base font-semibold m3-state whitespace-nowrap shrink-0"
            >
              <mat-icon class="!text-[20px] !w-5 !h-5">call</mat-icon>
              <span class="hidden sm:inline">Позвонить</span>
            </a>
          </div>
        </header>
      }

      <!-- Scrollable Chat Canvas (Exclusive Scroll Region) -->
      <div
        #scrollContainer
        class="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-background)]"
      >
        <div class="w-full px-2 py-2 space-y-2">
          <p role="status" class="text-sm text-[var(--md-sys-color-on-surface-variant)]">Чат с менеджером пока не подключён. Сообщения на экране демонстрационные.</p>
          @for (msg of store.messages(); track msg.id) {
            <div
              class="flex flex-col max-w-[86%] sm:max-w-[70%]"
              [class]="msg.sender === 'client' ? 'ml-auto items-end' : 'mr-auto items-start'"
            >
              <div class="text-xs text-[var(--md-sys-color-on-surface-variant)] mb-1 px-1 flex items-center gap-2">
                <span class="font-semibold">{{ msg.senderName }}</span>
                <span aria-hidden="true">·</span>
                <span class="tabular-nums">{{ msg.timestamp }}</span>
              </div>

              <div
                class="px-5 py-3 text-base leading-relaxed whitespace-pre-line"
                [class]="
                  msg.sender === 'client'
                    ? 'rounded-3xl rounded-tr-md bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                    : 'rounded-3xl rounded-tl-md bg-[var(--md-sys-color-surface-container)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]'
                "
              >
                {{ msg.text }}
              </div>
            </div>
          }

          @if (sending()) {
            <div
              role="status"
              aria-live="polite"
              class="flex flex-col max-w-[86%] sm:max-w-[70%] mr-auto items-start"
            >
              <div class="text-xs text-[var(--md-sys-color-on-surface-variant)] mb-1 px-1">
                {{ store.manager()?.fullName ?? 'Менеджер' }} · Bitrix24
              </div>
              <div class="px-5 py-3.5 rounded-3xl rounded-tl-md bg-[var(--md-sys-color-surface-container)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] inline-flex items-center gap-3">
                <span class="inline-flex items-center gap-1.5" aria-hidden="true">
                  <span class="w-2 h-2 rounded-full bg-[var(--md-sys-color-primary)] m3-typing-dot"></span>
                  <span class="w-2 h-2 rounded-full bg-[var(--md-sys-color-primary)] m3-typing-dot"></span>
                  <span class="w-2 h-2 rounded-full bg-[var(--md-sys-color-primary)] m3-typing-dot"></span>
                </span>
                <span class="text-base font-medium">Отправляем сообщение и ждём ответ...</span>
              </div>
            </div>
          }
        </div>
      </div>

      <!-- Pinned Bottom Bar: Message Input & Send Action -->
      <footer class="shrink-0 z-10 bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container)]">
        <div class="w-full px-2 py-2 space-y-2">
          <p role="status" class="text-sm text-[var(--md-sys-color-on-surface-variant)]">Чат с менеджером пока не подключён. Сообщения на экране демонстрационные.</p>
          <div class="flex items-center gap-2 overflow-x-auto pb-1">
            @for (prompt of quickPrompts; track prompt) {
              <button
                type="button"
                matRipple
                (click)="applyQuickPrompt(prompt)"
                class="h-10 px-4 rounded-full bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-primary-container)] hover:text-[var(--md-sys-color-on-primary-container)] text-base font-medium text-[var(--md-sys-color-on-surface)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {{ prompt }}
              </button>
            }
          </div>

          <form [formGroup]="chatForm" (ngSubmit)="onSend()" class="flex items-end gap-3">
            <mat-form-field appearance="outline" class="flex-1 min-w-0" subscriptSizing="dynamic">
              <mat-label>Сообщение менеджеру</mat-label>
              <textarea matInput cdkTextareaAutosize cdkAutosizeMinRows="1" cdkAutosizeMaxRows="4"
                formControlName="text" [errorStateMatcher]="messageErrorMatcher" (keydown.enter)="onEnterKey($event)"></textarea>
              @if (chatForm.controls.text.hasError('maxlength')) {
                <mat-error>Сообщение не должно превышать 2000 символов</mat-error>
              }
            </mat-form-field>
            <button
              type="submit"
              matRipple
              [disabled]="true"
              [attr.aria-busy]="sending()"
              aria-label="Отправить сообщение"
              class="h-14 px-5 sm:px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-semibold text-base inline-flex items-center justify-center gap-2 m3-state disabled:opacity-[0.38] transition-colors shrink-0 cursor-pointer"
            >
              @if (sending()) {
                <app-inline-loader [size]="20" label="Отправка сообщения" />
                <span class="hidden sm:inline">Отправка...</span>
              } @else {
                <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">send</mat-icon>
                <span class="hidden sm:inline">Отправить</span>
              }
            </button>
          </form>
        </div>
      </footer>
    </section>
  `,
})
export class ChatView {
  readonly store = inject(PortalStore);

  private readonly scrollContainer =
    viewChild<ElementRef<HTMLDivElement>>('scrollContainer');

  readonly sending = signal(false);
  readonly messageErrorMatcher: ErrorStateMatcher = {
    isErrorState: (control) => !!control?.hasError('maxlength'),
  };

  readonly quickPrompts = [
    'Уточнить время трансфера',
    'Помощь с IMUGA',
    'Вопрос по оплате',
  ];

  readonly chatForm = new FormGroup({
    tourId: new FormControl('', {nonNullable: true}),
    text: new FormControl('', {
      nonNullable: true,
      validators: [nonBlank, Validators.maxLength(2000)],
    }),
  });

  constructor() {
    const changeDetector = inject(ChangeDetectorRef);
    this.chatForm.events.pipe(takeUntilDestroyed()).subscribe(() => changeDetector.markForCheck());
    effect(() => {
      const count = this.store.messages().length;
      const isSending = this.sending();
      const el = this.scrollContainer()?.nativeElement;
      if ((count > 0 || isSending) && el) {
        queueMicrotask(() => {
          el.scrollTop = el.scrollHeight;
        });
      }
    });

    const selected = this.store.selectedTourId();
    if (selected) {
      this.chatForm.controls.tourId.setValue(selected);
    }
  }

  applyQuickPrompt(prompt: string): void {
    this.chatForm.controls.text.setValue(prompt);
  }

  onEnterKey(event: Event): void {
    const keyEvent = event as KeyboardEvent;
    if (!keyEvent.shiftKey) {
      keyEvent.preventDefault();
      void this.onSend();
    }
  }

  async onSend(): Promise<void> {
    const text = this.chatForm.controls.text.value.trim();
    if (!text || this.chatForm.invalid || this.sending()) return;

    this.sending.set(true);
    const tourId = this.chatForm.controls.tourId.value || undefined;
    const result = await this.store.sendMessage({text, tourId});
    this.sending.set(false);

    if (result.ok) {
      this.chatForm.controls.text.setValue('');
    } else if (result.error) {
      this.store.notify(result.error);
    }
  }
}
