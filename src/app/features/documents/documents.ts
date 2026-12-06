import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import {InlineLoader} from '../../shared/inline-loader';
import type {DocumentType, TravelDocument} from '../../../shared/portal.models';

@Component({
  selector: 'app-documents-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MatIconModule, MatRippleModule, InlineLoader],
  template: `
    <div class="space-y-2">
      <!-- Header -->
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[var(--md-sys-color-on-surface)]">
            Документы
          </h2>
          <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)] mt-1">
            Ваучеры, электронные авиабилеты, полисы и квитанции
          </p>
        </div>

        <div class="text-sm font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
          Готово: <strong class="text-base text-[var(--md-sys-color-on-surface)]">{{ store.readyDocumentsCount() }}</strong> из {{ store.documents().length }}
        </div>
      </div>

      <!-- M3 Search Bar (56dp height) & Tour Filter Chips (48dp height, 8dp gap) -->
      <div class="flex flex-col lg:flex-row lg:items-center gap-2">
        <div class="relative flex-1 max-w-xl">
          <mat-icon
            class="!text-[24px] !w-6 !h-6 text-[var(--md-sys-color-on-surface-variant)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
          >
            search
          </mat-icon>
          <input
            type="search"
            [formControl]="searchControl"
            placeholder="Найти ваучер, билет или договор..."
            aria-label="Поиск документов"
            class="m3-filled-input w-full h-14 pl-14 pr-4 !rounded-full text-[15px] placeholder:text-[var(--md-sys-color-on-surface-variant)]"
          />
        </div>

        <div
          role="group"
          aria-label="Фильтр по туру"
          class="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0"
        >
          <button
            type="button"
            matRipple
            (click)="tourFilter.set('all')"
            class="h-12 px-5 rounded-full text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            [class]="
              tourFilter() === 'all'
                ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                : 'bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
            "
          >
            Все туры
          </button>
          @for (tour of store.tours(); track tour.id) {
            <button
              type="button"
              matRipple
              (click)="tourFilter.set(tour.id)"
              class="h-12 px-5 rounded-full text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              [class]="
                tourFilter() === tour.id
                  ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                  : 'bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
              "
            >
              {{ tour.country }}
            </button>
          }
        </div>
      </div>

      <!-- Master-Detail Two-Pane Layout (8px gutter between cards) -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
        <!-- Document List (8px vertical gap between cards) -->
        <section class="lg:col-span-7 space-y-2">
          @if (filteredDocuments().length === 0) {
            <div class="m3-surface-card p-8 sm:p-12 text-center space-y-4">
              <mat-icon class="!text-[44px] !w-11 !h-11 text-[var(--md-sys-color-on-surface-variant)]">
                folder_off
              </mat-icon>
              <h3 class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                Документы не найдены
              </h3>
              <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)]">
                Попробуйте изменить запрос или показать все туры.
              </p>
              <button
                type="button"
                matRipple
                (click)="resetFilters()"
                class="h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold cursor-pointer"
              >
                Сбросить фильтры
              </button>
            </div>
          } @else {
            @for (doc of filteredDocuments(); track doc.id) {
              <div
                class="p-4 sm:p-5 rounded-3xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors"
                [class]="
                  activeDoc()?.id === doc.id
                    ? 'bg-[var(--md-sys-color-primary-container)]/55 dark:bg-[var(--md-sys-color-primary-container)]/40'
                    : 'm3-surface-card hover:bg-[var(--md-sys-color-surface-container-low)] dark:hover:bg-[var(--md-sys-color-surface-container-high)]'
                "
              >
                <button
                  type="button"
                  (click)="selectedDocId.set(doc.id)"
                  class="flex items-center gap-4 text-left min-w-0 flex-1 cursor-pointer"
                >
                  <div
                    class="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
                    [class]="
                      doc.status === 'ready'
                        ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                        : 'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]'
                    "
                  >
                    <mat-icon class="!text-[24px] !w-6 !h-6">{{ iconForDoc(doc.type) }}</mat-icon>
                  </div>
                  <div class="min-w-0">
                    <div class="text-base font-bold text-[var(--md-sys-color-on-surface)] leading-snug">
                      {{ doc.title }}
                    </div>
                    <div class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-2">
                      <span>{{ doc.tourTitle }}</span>
                      <span aria-hidden="true">·</span>
                      <span class="font-mono-num">{{ doc.fileFormat }} {{ doc.fileSize }}</span>
                    </div>
                  </div>
                </button>

                <div class="flex items-center justify-end shrink-0">
                  @if (doc.status === 'ready') {
                    <button
                      type="button"
                      matRipple
                      (click)="store.downloadDocument(doc)"
                      [disabled]="store.isDownloadingDocument(doc.id)"
                      [attr.aria-busy]="store.isDownloadingDocument(doc.id)"
                      class="inline-flex items-center gap-2 h-12 px-5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold hover:opacity-95 disabled:opacity-75 transition-opacity whitespace-nowrap cursor-pointer"
                    >
                      @if (store.isDownloadingDocument(doc.id)) {
                        <app-inline-loader [size]="18" label="Скачивание документа" />
                        <span>Загрузка...</span>
                      } @else {
                        <mat-icon class="!text-[20px] !w-5 !h-5">download</mat-icon>
                        <span>Скачать</span>
                      }
                    </button>
                  } @else {
                    <span class="inline-flex items-center gap-2 px-3 py-2 text-sm font-semibold text-[var(--md-sys-color-warning)]">
                      <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">schedule</mat-icon>
                      <span>Ожидается</span>
                    </span>
                  }
                </div>
              </div>
            }
          }
        </section>

        <!-- Preview Pane (24dp/32dp padding, 24dp section rhythm, 16dp details gap) -->
        <aside class="lg:col-span-5 m3-surface-tonal p-6 sm:p-8 lg:sticky lg:top-24 space-y-6">
          @if (activeDoc(); as doc) {
            <div class="flex items-start gap-4">
              <div class="w-14 h-14 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
                <mat-icon class="!text-[28px] !w-7 !h-7">{{ iconForDoc(doc.type) }}</mat-icon>
              </div>
              <div class="min-w-0">
                <div class="text-sm font-bold text-[var(--md-sys-color-tertiary)]">
                  {{ doc.typeLabel }}
                </div>
                <h3 class="mt-1 font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
                  {{ doc.title }}
                </h3>
              </div>
            </div>

            <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
              {{ doc.summary }}
            </p>

            <dl class="space-y-3 text-[15px]">
              <div class="flex justify-between gap-4">
                <dt class="text-[var(--md-sys-color-on-surface-variant)]">Договор</dt>
                <dd class="font-mono-num font-bold text-[var(--md-sys-color-on-surface)] text-right">{{ doc.contractNumber }}</dd>
              </div>
              @for (item of doc.details; track item.label) {
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--md-sys-color-on-surface-variant)]">{{ item.label }}</dt>
                  <dd class="font-semibold text-[var(--md-sys-color-on-surface)] text-right">{{ item.value }}</dd>
                </div>
              }
            </dl>

            <div class="flex flex-col gap-3">
              @if (doc.status === 'ready') {
                <button
                  type="button"
                  matRipple
                  (click)="store.downloadDocument(doc)"
                  [disabled]="store.isDownloadingDocument(doc.id)"
                  [attr.aria-busy]="store.isDownloadingDocument(doc.id)"
                  class="w-full inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[15px] font-semibold hover:opacity-95 disabled:opacity-75 transition-opacity cursor-pointer"
                >
                  @if (store.isDownloadingDocument(doc.id)) {
                    <app-inline-loader [size]="20" label="Скачивание файла" />
                    <span>Подготавливаем файл...</span>
                  } @else {
                    <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">download</mat-icon>
                    <span>Скачать файл ({{ doc.fileFormat }})</span>
                  }
                </button>
              } @else {
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('payments', doc.tourId)"
                  class="w-full inline-flex items-center justify-center gap-2 h-14 px-6 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-[15px] font-semibold hover:opacity-95 transition-opacity cursor-pointer"
                >
                  <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">credit_card</mat-icon>
                  <span>Перейти к оплате тура</span>
                </button>
              }

              <button
                type="button"
                matRipple
                (click)="store.navigate('chat', doc.tourId)"
                class="w-full inline-flex items-center justify-center gap-2 h-12 px-6 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer"
              >
                <mat-icon class="!text-[20px] !w-5 !h-5">forum</mat-icon>
                <span>Задать вопрос менеджеру</span>
              </button>
            </div>
          } @else {
            <p class="text-[15px] text-[var(--md-sys-color-on-surface-variant)]">
              Выберите любой документ из списка, чтобы увидеть реквизиты и скачать файл.
            </p>
          }
        </aside>
      </div>
    </div>
  `,
})
export class DocumentsView {
  readonly store = inject(PortalStore);

  readonly searchControl = new FormControl('', {nonNullable: true});
  readonly searchQuery = signal('');
  readonly tourFilter = signal<string>('all');
  readonly selectedDocId = signal<string | null>(null);

  constructor() {
    this.searchControl.valueChanges.subscribe((value) => {
      this.searchQuery.set(value.trim().toLowerCase());
    });

    const focusId = this.store.selectedTourId();
    if (focusId && this.store.activeSection() === 'documents') {
      const matching = this.store.documents().find((d) => d.tourId === focusId);
      if (matching) {
        this.selectedDocId.set(matching.id);
      }
    }
  }

  readonly filteredDocuments = computed<TravelDocument[]>(() => {
    const query = this.searchQuery();
    const tourId = this.tourFilter();

    return this.store.documents().filter((doc) => {
      if (tourId !== 'all' && doc.tourId !== tourId) return false;
      if (query) {
        const haystack =
          `${doc.title} ${doc.typeLabel} ${doc.tourTitle} ${doc.contractNumber} ${doc.summary}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  });

  readonly activeDoc = computed<TravelDocument | null>(() => {
    const list = this.filteredDocuments();
    const currentId = this.selectedDocId();
    if (currentId) {
      const found = list.find((d) => d.id === currentId);
      if (found) return found;
    }
    return list[0] ?? null;
  });

  resetFilters(): void {
    this.searchControl.setValue('');
    this.searchQuery.set('');
    this.tourFilter.set('all');
  }

  iconForDoc(type: DocumentType): string {
    switch (type) {
      case 'voucher':
        return 'hotel';
      case 'flight_ticket':
        return 'airplane_ticket';
      case 'insurance':
        return 'health_and_safety';
      case 'contract':
        return 'gavel';
      case 'memo':
        return 'menu_book';
      case 'receipt':
        return 'receipt_long';
    }
  }
}
