import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';

@Component({
  selector: 'app-chat-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MatIconModule, MatRippleModule],
  template: `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <!-- Main Chat Surface (Borderless M3) -->
      <section
        aria-label="Чат с персональным менеджером"
        class="lg:col-span-8 m3-surface-card overflow-hidden flex flex-col h-[calc(100dvh-200px)] lg:h-[calc(100dvh-150px)] min-h-[520px]"
      >
        @if (store.manager(); as mgr) {
          <header class="px-6 py-5 flex items-center justify-between gap-4 bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)]">
            <div class="flex items-center gap-4 min-w-0">
              <img
                [src]="mgr.avatarUrl"
                [alt]="mgr.fullName"
                referrerpolicy="no-referrer"
                class="w-13 h-13 rounded-full object-cover shrink-0"
              />
              <div class="min-w-0">
                <h2 class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)] truncate">
                  {{ mgr.fullName }}
                </h2>
                <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] truncate">
                  {{ mgr.role }} · Bitrix24
                </p>
              </div>
            </div>

            <a
              [href]="'tel:' + mgr.phone"
              class="inline-flex items-center gap-2 min-h-[46px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-sm font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              <mat-icon class="!text-[20px] !w-5 !h-5">call</mat-icon>
              <span class="hidden sm:inline">Позвонить</span>
            </a>
          </header>
        }

        <!-- Message Stream -->
        <div
          #scrollContainer
          class="flex-1 overflow-y-auto px-6 py-6 space-y-5 bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)]"
        >
          @for (msg of store.messages(); track msg.id) {
            <div
              class="flex flex-col max-w-[86%] sm:max-w-[76%]"
              [class]="msg.sender === 'client' ? 'ml-auto items-end' : 'mr-auto items-start'"
            >
              <div class="text-xs text-[var(--md-sys-color-on-surface-variant)] mb-1.5 px-1 flex items-center gap-2">
                <span class="font-semibold">{{ msg.senderName }}</span>
                <span aria-hidden="true">·</span>
                <span class="font-mono-num">{{ msg.timestamp }}</span>
              </div>

              <div
                class="px-5 py-3.5 text-[15px] leading-relaxed whitespace-pre-line"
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
        </div>

        <!-- Composer -->
        <div class="p-5 bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] space-y-4">
          <!-- 3 Generous Tonal Quick Replies -->
          <div class="flex items-center gap-2.5 overflow-x-auto pb-1">
            @for (prompt of quickPrompts; track prompt) {
              <button
                type="button"
                matRipple
                (click)="applyQuickPrompt(prompt)"
                class="min-h-[40px] px-4 py-2 rounded-full bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] hover:bg-[var(--md-sys-color-primary-container)] hover:text-[var(--md-sys-color-on-primary-container)] text-sm font-medium text-[var(--md-sys-color-on-surface)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {{ prompt }}
              </button>
            }
          </div>

          <form [formGroup]="chatForm" (ngSubmit)="onSend()" class="flex items-end gap-3">
            <textarea
              formControlName="text"
              rows="2"
              placeholder="Напишите сообщение менеджеру..."
              aria-label="Текст сообщения менеджеру"
              (keydown.enter)="onEnterKey($event)"
              class="m3-filled-input !bg-[var(--md-sys-color-surface-container-lowest)] dark:!bg-[var(--md-sys-color-surface-container)] flex-1 min-h-[56px] max-h-[130px] px-5 py-3.5 text-[15px] placeholder:text-[var(--md-sys-color-on-surface-variant)] resize-none"
            ></textarea>
            <button
              type="submit"
              matRipple
              [disabled]="sending() || chatForm.invalid"
              aria-label="Отправить сообщение"
              class="min-h-[56px] px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-semibold text-[15px] inline-flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-50 transition-all shrink-0 cursor-pointer"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">{{ sending() ? 'hourglass_top' : 'send' }}</mat-icon>
              <span class="hidden sm:inline">Отправить</span>
            </button>
          </form>
        </div>
      </section>

      <!-- Single Consolidated Manager & Support Card -->
      @if (store.manager(); as mgr) {
        <aside class="lg:col-span-4 m3-surface-tonal p-7 sm:p-8 space-y-6">
          <div class="space-y-4">
            <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
              Сопровождение
            </h3>
            <dl class="space-y-3.5 text-[15px]">
              <div>
                <dt class="text-sm text-[var(--md-sys-color-on-surface-variant)]">Офис обслуживания</dt>
                <dd class="font-semibold text-[var(--md-sys-color-on-surface)] mt-0.5">{{ mgr.office }}</dd>
              </div>
              <div>
                <dt class="text-sm text-[var(--md-sys-color-on-surface-variant)]">График работы</dt>
                <dd class="font-semibold text-[var(--md-sys-color-on-surface)] mt-0.5">{{ mgr.workingHours }}</dd>
              </div>
              <div>
                <dt class="text-sm text-[var(--md-sys-color-on-surface-variant)]">Почта менеджера</dt>
                <dd class="mt-0.5">
                  <a
                    [href]="'mailto:' + mgr.email"
                    class="text-[var(--md-sys-color-primary)] hover:underline font-semibold"
                  >
                    {{ mgr.email }}
                  </a>
                </dd>
              </div>
            </dl>
          </div>

          <div class="p-5 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] space-y-2">
            <div class="flex items-center gap-2 text-base font-bold text-[var(--md-sys-color-on-surface)]">
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px] text-[var(--md-sys-color-tertiary)]">support_agent</mat-icon>
              <span>Экстренная линия 24/7</span>
            </div>
            <p class="text-sm text-[var(--md-sys-color-on-surface-variant)]">
              Срочная помощь в аэропорту или при заселении:
            </p>
            <a
              href="tel:+74956401899"
              class="inline-block font-mono-num text-lg font-extrabold text-[var(--md-sys-color-primary)] hover:underline"
            >
              +7 (495) 640-18-99
            </a>
          </div>
        </aside>
      }
    </div>
  `,
})
export class ChatView {
  readonly store = inject(PortalStore);

  private readonly scrollContainer =
    viewChild<ElementRef<HTMLDivElement>>('scrollContainer');

  readonly sending = signal(false);

  readonly quickPrompts = [
    'Уточнить время трансфера',
    'Помощь с IMUGA',
    'Вопрос по оплате',
  ];

  readonly chatForm = new FormGroup({
    tourId: new FormControl('', {nonNullable: true}),
    text: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(2000)],
    }),
  });

  constructor() {
    effect(() => {
      const count = this.store.messages().length;
      const el = this.scrollContainer()?.nativeElement;
      if (count > 0 && el) {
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
    if (!text || this.sending()) return;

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
