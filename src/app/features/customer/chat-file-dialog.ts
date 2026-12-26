import {ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal} from '@angular/core';
import {MatRippleModule} from '@angular/material/core';
import {MAT_DIALOG_DATA, MatDialogModule} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import type {Subscription} from 'rxjs';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {InlineLoader} from '../../shared/inline-loader';
import {
  chatFileIcon,
  chatFileKindLabel,
  chatFileMime,
  chatImageMime,
  formatChatFileSize,
} from './chat-file-type';

@Component({
  selector: 'app-chat-file-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatIconModule, MatRippleModule, InlineLoader],
  template: `
    <div class="flex flex-col max-h-[calc(100dvh-32px)] overflow-hidden text-[var(--md-sys-color-on-surface)]">
      <!-- Fixed M3 Dialog Header -->
      <header class="shrink-0 px-6 pt-6 pb-4 flex items-start justify-between gap-4">
        <div class="flex items-start gap-3.5 min-w-0">
          <div
            class="w-11 h-11 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">{{ fileIcon() }}</mat-icon>
          </div>
          <div class="min-w-0">
            <h2
              id="chat-file-title"
              tabindex="-1"
              class="font-display text-lg sm:text-xl font-bold leading-snug text-[var(--md-sys-color-on-surface)] break-words [overflow-wrap:anywhere] outline-none"
            >
              {{ data.name }}
            </h2>
            <p class="mt-0.5 text-sm text-[var(--md-sys-color-on-surface-variant)] tabular-nums">
              {{ fileKindLabel() }}@if (fileSizeLabel(); as size) { <span aria-hidden="true">·</span> {{ size }} }
            </p>
          </div>
        </div>

        <button
          type="button"
          matRipple
          mat-dialog-close
          aria-label="Закрыть просмотр файла"
          class="h-11 w-11 rounded-full bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] inline-flex items-center justify-center shrink-0 overflow-hidden m3-state cursor-pointer"
        >
          <mat-icon class="!text-[22px] !w-[22px] !h-[22px]" aria-hidden="true">close</mat-icon>
        </button>
      </header>

      <!-- Scrollable M3 Dialog Body with Hairline Dividers -->
      <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain border-y border-[var(--md-sys-color-outline-variant)] px-6 py-5 flex items-center justify-center">
        @if (loading()) {
          <div
            role="status"
            aria-busy="true"
            class="w-full py-6 flex flex-col items-center justify-center gap-4 m3-fade-in"
          >
            <div class="w-full max-w-md h-44 rounded-2xl m3-skeleton-tonal" aria-hidden="true"></div>
            <div class="inline-flex items-center gap-2.5 text-sm font-semibold text-[var(--md-sys-color-on-surface-variant)]">
              <app-inline-loader [size]="18" label="Загрузка файла" [decorative]="true" />
              <span>Загружаем файл…</span>
            </div>
          </div>
        } @else if (error(); as message) {
          <div
            role="alert"
            class="w-full rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] p-4 flex flex-wrap items-center justify-between gap-3 m3-content-reveal"
          >
            <div class="flex items-start gap-2.5 min-w-0 flex-1">
              <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0 mt-0.5" aria-hidden="true">error_outline</mat-icon>
              <span class="text-sm sm:text-base font-medium">{{ message }}</span>
            </div>
            @if (!file()) {
              <button
                type="button"
                matRipple
                (click)="loadFile()"
                class="inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-[var(--md-sys-color-error)] text-[var(--md-sys-color-on-error)] text-sm font-semibold overflow-hidden m3-state whitespace-nowrap cursor-pointer shrink-0"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]" aria-hidden="true">refresh</mat-icon>
                <span>Повторить</span>
              </button>
            }
          </div>
        } @else if (imageUrl(); as url) {
          <div class="w-full rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] p-2 flex items-center justify-center overflow-hidden m3-content-reveal">
            <img
              [src]="url"
              [alt]="data.name"
              referrerpolicy="no-referrer"
              (error)="onImageError()"
              class="max-w-full max-h-[60dvh] object-contain rounded-xl m3-media-reveal"
            />
          </div>
        } @else {
          <div class="w-full rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] p-6 flex flex-col items-center text-center gap-3 m3-content-reveal">
            <div
              class="w-14 h-14 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center"
              aria-hidden="true"
            >
              <mat-icon class="!text-[28px] !w-7 !h-7">{{ fileIcon() }}</mat-icon>
            </div>
            <div class="space-y-1 max-w-md">
              <p class="text-base font-semibold text-[var(--md-sys-color-on-surface)] break-words [overflow-wrap:anywhere]">
                {{ data.name }}
              </p>
              <p class="text-sm text-[var(--md-sys-color-on-surface-variant)]">
                Для просмотра этого файла сохраните его или откройте в другом приложении.
              </p>
            </div>
          </div>
        }
      </div>

      <!-- Fixed M3 Dialog Actions Footer -->
      <footer class="shrink-0 px-6 py-4 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          matRipple
          mat-dialog-close
          class="inline-flex items-center justify-center h-11 px-5 rounded-full text-[var(--md-sys-color-primary)] text-sm sm:text-base font-semibold overflow-hidden m3-state whitespace-nowrap cursor-pointer"
        >
          Вернуться в чат
        </button>
        @if (file()) {
          <button
            type="button"
            matRipple
            (click)="saveFile()"
            class="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm sm:text-base font-semibold overflow-hidden m3-state whitespace-nowrap cursor-pointer m3-content-reveal"
          >
            <mat-icon class="!text-[20px] !w-5 !h-5 shrink-0" aria-hidden="true">ios_share</mat-icon>
            <span>Поделиться или сохранить</span>
          </button>
        }
      </footer>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
    `,
  ],
})
export class ChatFileDialog {
  readonly data = inject<{bookingId: string; id: string; name: string}>(MAT_DIALOG_DATA);
  private readonly api = inject(Bitrix24Service);
  private readonly destroyRef = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly imageUrl = signal<string | null>(null);
  readonly file = signal<File | null>(null);
  readonly fileIcon = computed(() => chatFileIcon(this.data.name, Boolean(this.imageUrl())));
  readonly fileKindLabel = computed(() => chatFileKindLabel(this.data.name, Boolean(this.imageUrl())));
  readonly fileSizeLabel = computed(() => {
    const current = this.file();
    return current ? formatChatFileSize(current.size) : '';
  });
  private imageObjectUrl: string | null = null;
  private downloadObjectUrl: string | null = null;
  private activeLoadSub: Subscription | null = null;
  private destroyed = false;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.activeLoadSub?.unsubscribe();
      if (this.imageObjectUrl) URL.revokeObjectURL(this.imageObjectUrl);
      if (this.downloadObjectUrl) URL.revokeObjectURL(this.downloadObjectUrl);
    });
    this.loadFile();
  }

  loadFile(): void {
    this.activeLoadSub?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.file.set(null);
    this.imageUrl.set(null);
    if (this.imageObjectUrl) {
      URL.revokeObjectURL(this.imageObjectUrl);
      this.imageObjectUrl = null;
    }

    this.activeLoadSub = this.api.getCustomerChatFile(this.data.bookingId, this.data.id).subscribe({
      next: async blob => {
        try {
          const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
          if (this.destroyed) return;
          const mime = chatImageMime(bytes);
          this.file.set(new File([blob], this.data.name, {type: mime ?? chatFileMime(bytes, this.data.name)}));
          if (mime) {
            this.imageObjectUrl = URL.createObjectURL(new Blob([blob], {type: mime}));
            this.imageUrl.set(this.imageObjectUrl);
          }
        } catch {
          if (!this.destroyed) this.error.set('Не удалось открыть файл. Попробуйте ещё раз.');
        } finally {
          if (!this.destroyed) this.loading.set(false);
        }
      },
      error: () => {
        if (!this.destroyed) {
          this.error.set('Не удалось загрузить файл. Попробуйте ещё раз.');
          this.loading.set(false);
        }
      },
    });
  }

  onImageError(): void {
    this.imageUrl.set(null);
    this.error.set('Не удалось показать изображение. Файл можно сохранить.');
  }

  async saveFile(): Promise<void> {
    const file = this.file();
    if (!file) return;
    let canShare = false;
    try {
      canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({files: [file]});
    } catch { /* Use the download fallback. */ }
    if (canShare) {
      try {
        await navigator.share({files: [file], title: file.name});
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          this.error.set('Не удалось открыть меню сохранения файла.');
        }
      }
      return;
    }
    if (this.downloadObjectUrl) URL.revokeObjectURL(this.downloadObjectUrl);
    this.downloadObjectUrl = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = this.downloadObjectUrl;
    link.download = file.name;
    link.target = '_blank';
    link.rel = 'noopener';
    link.click();
  }
}
