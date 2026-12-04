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
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <!-- Main Chat Column -->
      <section
        aria-label="Чат с персональным менеджером"
        class="lg:col-span-8 m3-surface-card overflow-hidden flex flex-col h-[calc(100dvh-210px)] lg:h-[calc(100dvh-160px)] min-h-[480px]"
      >
        <!-- Manager Chat Header -->
        @if (store.manager(); as mgr) {
          <header class="px-5 py-4 border-b border-[var(--md-sys-color-outline-variant)] flex items-center justify-between gap-4 bg-[var(--md-sys-color-surface-container-lowest)]">
            <div class="flex items-center gap-3.5 min-w-0">
              <img
                [src]="mgr.avatarUrl"
                [alt]="mgr.fullName"
                referrerpolicy="no-referrer"
                class="w-11 h-11 rounded-full object-cover border border-[var(--md-sys-color-outline-variant)] shrink-0"
              />
              <div class="min-w-0">
                <h2 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)] truncate">
                  {{ mgr.fullName }}
                </h2>
                <p class="text-xs text-[var(--md-sys-color-on-surface-variant)] truncate">
                  {{ mgr.role }} · Диалог синхронизирован с Bitrix24
                </p>
              </div>
            </div>

            <a
              [href]="'tel:' + mgr.phone"
              class="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-full border border-[var(--md-sys-color-outline-variant)] text-xs font-semibold text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors whitespace-nowrap shrink-0"
            >
              <mat-icon class="!text-[16px] !w-4 !h-4 text-[var(--md-sys-color-primary)]">call</mat-icon>
              <span class="hidden sm:inline">{{ mgr.phone }}</span>
              <span class="sm:hidden">Позвонить</span>
            </a>
          </header>
        }

        <!-- Scrollable Message History -->
        <div
          #scrollContainer
          class="flex-1 overflow-y-auto px-5 py-5 space-y-4 bg-[var(--md-sys-color-surface)]"
        >
          @for (msg of store.messages(); track msg.id) {
            <div
              class="flex flex-col max-w-[85%] sm:max-w-[75%]"
              [class]="msg.sender === 'client' ? 'ml-auto items-end' : 'mr-auto items-start'"
            >
              <div class="text-[11px] text-[var(--md-sys-color-on-surface-variant)] mb-1 px-1 flex items-center gap-2">
                <span class="font-medium">{{ msg.senderName }}</span>
                <span aria-hidden="true">·</span>
                <span class="font-mono-num">{{ msg.timestamp }}</span>
                @if (msg.tourRef) {
                  <span aria-hidden="true">·</span>
                  <span class="font-mono-num text-[var(--md-sys-color-primary)]">{{ msg.tourRef }}</span>
                }
              </div>

              <div
                class="px-4 py-3 text-sm leading-relaxed whitespace-pre-line"
                [class]="
                  msg.sender === 'client'
                    ? 'rounded-2xl rounded-tr-sm bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                    : 'rounded-2xl rounded-tl-sm bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface)]'
                "
              >
                {{ msg.text }}
              </div>
            </div>
          }
        </div>

        <!-- Quick Prompts & Message Composer -->
        <div class="p-4 border-t border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-lowest)] space-y-3">
          <!-- Interactive Quick Topic Buttons -->
          <div class="flex items-center gap-2 overflow-x-auto pb-1">
            @for (prompt of quickPrompts; track prompt) {
              <button
                type="button"
                (click)="applyQuickPrompt(prompt)"
                class="min-h-[34px] px-3 py-1.5 rounded-lg border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] hover:bg-[var(--md-sys-color-primary-container)] hover:text-[var(--md-sys-color-on-primary-container)] text-xs font-medium text-[var(--md-sys-color-on-surface-variant)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {{ prompt }}
              </button>
            }
          </div>

          <form [formGroup]="chatForm" (ngSubmit)="onSend()" class="space-y-2.5">
            <div class="flex items-center gap-2">
              <label for="chat-tour-context" class="text-xs text-[var(--md-sys-color-on-surface-variant)] whitespace-nowrap">
                По туру:
              </label>
              <select
                id="chat-tour-context"
                formControlName="tourId"
                class="min-h-[34px] px-2.5 py-1 rounded-lg bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-xs font-medium text-[var(--md-sys-color-on-surface)] focus:border-[var(--md-sys-color-primary)] focus:outline-none max-w-full truncate"
              >
                <option value="">Общий вопрос</option>
                @for (tour of store.tours(); track tour.id) {
                  <option [value]="tour.id">{{ tour.title }} ({{ tour.contractNumber }})</option>
                }
              </select>
            </div>

            <div class="flex items-end gap-2.5">
              <textarea
                formControlName="text"
                rows="2"
                placeholder="Напишите сообщение менеджеру..."
                aria-label="Текст сообщения менеджеру"
                (keydown.enter)="onEnterKey($event)"
                class="flex-1 min-h-[46px] max-h-[120px] px-4 py-2.5 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-sm text-[var(--md-sys-color-on-surface)] placeholder:text-[var(--md-sys-color-on-surface-variant)] focus:border-[var(--md-sys-color-primary)] focus:outline-none resize-none"
              ></textarea>
              <button
                type="submit"
                matRipple
                [disabled]="sending() || chatForm.invalid"
                aria-label="Отправить сообщение"
                class="min-h-[46px] min-w-[46px] px-4 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-semibold text-sm inline-flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50 transition-all shrink-0 cursor-pointer"
              >
                <mat-icon class="!text-[20px] !w-5 !h-5">{{ sending() ? 'hourglass_top' : 'send' }}</mat-icon>
                <span class="hidden sm:inline">Отправить</span>
              </button>
            </div>
          </form>
        </div>
      </section>

      <!-- Side Concierge Info Card -->
      @if (store.manager(); as mgr) {
        <aside class="lg:col-span-4 space-y-4">
          <div class="m3-surface-card p-6 space-y-4">
            <h3 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
              Контакты сопровождения
            </h3>
            <dl class="space-y-3 text-sm">
              <div>
                <dt class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Персональный менеджер</dt>
                <dd class="font-semibold text-[var(--md-sys-color-on-surface)]">{{ mgr.fullName }}</dd>
              </div>
              <div>
                <dt class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Офис обслуживания</dt>
                <dd class="text-[var(--md-sys-color-on-surface)]">{{ mgr.office }}</dd>
              </div>
              <div>
                <dt class="text-xs text-[var(--md-sys-color-on-surface-variant)]">График работы</dt>
                <dd class="text-[var(--md-sys-color-on-surface)]">{{ mgr.workingHours }}</dd>
              </div>
              <div>
                <dt class="text-xs text-[var(--md-sys-color-on-surface-variant)]">Электронная почта</dt>
                <dd>
                  <a
                    [href]="'mailto:' + mgr.email"
                    class="text-[var(--md-sys-color-primary)] hover:underline font-medium"
                  >
                    {{ mgr.email }}
                  </a>
                </dd>
              </div>
            </dl>
          </div>

          <div class="m3-surface-tonal p-5 space-y-2">
            <div class="flex items-center gap-2 text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
              <mat-icon class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-tertiary)]">support_agent</mat-icon>
              <span>Экстренная линия 24/7</span>
            </div>
            <p class="text-xs text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
              Если вы уже находитесь в аэропорту или на курорте и требуется срочная помощь с рейсом или заселением:
            </p>
            <a
              href="tel:+74956401899"
              class="inline-block font-mono-num text-base font-bold text-[var(--md-sys-color-primary)] hover:underline"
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
    'Помощь с декларацией IMUGA',
    'Вопрос по оплате и чекам',
    'Заказать печатные документы',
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
      // Auto-scroll to bottom when messages update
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
