import {ChangeDetectionStrategy, Component, DestroyRef, inject, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {MAT_DIALOG_DATA, MatDialogModule} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {Bitrix24Service} from '../../core/services/bitrix24.service';
import {chatImageMime, chatFileMime} from './chat-file-type';


@Component({
  selector: 'app-chat-file-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatIconModule],
  template: `
    <div class="flex flex-col max-h-[calc(100dvh-32px)] text-[var(--md-sys-color-on-surface)]">
      <header class="flex items-center gap-3 p-5 pb-3">
        <h2 id="chat-file-title" class="font-display text-lg font-bold min-w-0 flex-1 break-all">{{ data.name }}</h2>
        <button type="button" mat-dialog-close aria-label="Закрыть просмотр файла" class="h-11 w-11 rounded-full shrink-0 flex items-center justify-center bg-[var(--md-sys-color-surface-container-high)]"><mat-icon>close</mat-icon></button>
      </header>
      <div class="overflow-auto px-5 py-3 min-h-28 flex items-center justify-center">
        @if (loading()) { <p role="status">Загружаем файл…</p> }
        @else if (error()) { <p role="alert">{{ error() }}</p> }
        @else if (imageUrl(); as url) { <img [src]="url" [alt]="data.name" (error)="error.set('Не удалось показать изображение. Файл можно сохранить.')" class="max-w-full max-h-[65dvh] object-contain rounded-xl" /> }
        @else { <p class="text-center text-[var(--md-sys-color-on-surface-variant)]">Для просмотра этого файла сохраните его или откройте в другом приложении.</p> }
      </div>
      <footer class="flex flex-wrap gap-2 justify-end p-5 pt-3">
        <button type="button" mat-dialog-close class="h-12 px-5 rounded-full text-[var(--md-sys-color-primary)]">Вернуться в чат</button>
        @if (file()) { <button type="button" (click)="saveFile()" class="h-12 px-5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] inline-flex items-center gap-2"><mat-icon>ios_share</mat-icon>Поделиться или сохранить</button> }
      </footer>
    </div>
  `,
})
export class ChatFileDialog {
  readonly data = inject<{bookingId: string; id: string; name: string}>(MAT_DIALOG_DATA);
  private readonly api = inject(Bitrix24Service);
  private readonly destroyRef = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly imageUrl = signal<string | null>(null);
  readonly file = signal<File | null>(null);
  private imageObjectUrl: string | null = null;
  private downloadObjectUrl: string | null = null;
  private destroyed = false;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      if (this.imageObjectUrl) URL.revokeObjectURL(this.imageObjectUrl);
      if (this.downloadObjectUrl) URL.revokeObjectURL(this.downloadObjectUrl);
    });
    this.api.getCustomerChatFile(this.data.bookingId, this.data.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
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
        } catch { if (!this.destroyed) this.error.set('Не удалось открыть файл. Попробуйте ещё раз.'); }
        finally { if (!this.destroyed) this.loading.set(false); }
      },
      error: () => { this.error.set('Не удалось загрузить файл. Попробуйте ещё раз.'); this.loading.set(false); },
    });
  }
  async saveFile(): Promise<void> {
    const file = this.file();
    if (!file) return;
    let canShare = false;
    try { canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({files: [file]}); } catch { /* Use the download fallback. */ }
    if (canShare) {
      try { await navigator.share({files: [file], title: file.name}); }
      catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) this.error.set('Не удалось открыть меню сохранения файла.'); }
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
