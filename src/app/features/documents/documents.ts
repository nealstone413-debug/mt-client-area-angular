import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {PortalStore} from '../../core/portal-store';
import type {DocumentType, TravelDocument} from '../../../shared/portal.models';

type DocTypeFilter = 'all' | 'trip_pack' | 'contract_receipt';

@Component({
  selector: 'app-documents-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, MatIconModule, MatRippleModule],
  template: `
    <div class="space-y-6">
      <!-- Header -->
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 class="font-display text-xl sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)]">
            Документы по турам
          </h2>
          <p class="text-sm text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
            Ваучеры, электронные билеты, страховые полисы, договоры и квитанции — в один клик
          </p>
        </div>

        <div class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
          Готово к скачиванию: <strong class="text-[var(--md-sys-color-on-surface)]">{{ store.readyDocumentsCount() }}</strong> из {{ store.documents().length }}
        </div>
      </div>

      <!-- Search & Filter Controls -->
      <div class="m3-surface-card p-4 sm:p-5 space-y-4">
        <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <!-- M3 Search Bar -->
          <div class="md:col-span-6 relative">
            <mat-icon
              class="!text-[20px] !w-5 !h-5 text-[var(--md-sys-color-on-surface-variant)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            >
              search
            </mat-icon>
            <input
              type="search"
              [formControl]="searchControl"
              placeholder="Поиск по названию, номеру договора или рейсу..."
              aria-label="Поиск документов"
              class="w-full min-h-[44px] pl-11 pr-4 py-2 rounded-full bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-sm text-[var(--md-sys-color-on-surface)] placeholder:text-[var(--md-sys-color-on-surface-variant)] focus:border-[var(--md-sys-color-primary)] focus:outline-none transition-colors"
            />
          </div>

          <!-- Type Segmented Filter -->
          <div class="md:col-span-6 flex flex-wrap items-center justify-start md:justify-end gap-2">
            <div
              role="group"
              aria-label="Тип документа"
              class="inline-flex items-center p-1 rounded-full bg-[var(--md-sys-color-surface-container)] border border-[var(--md-sys-color-outline-variant)]"
            >
              <button
                type="button"
                (click)="typeFilter.set('all')"
                class="min-h-[36px] px-3.5 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                [class]="
                  typeFilter() === 'all'
                    ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                    : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                "
              >
                Все типы
              </button>
              <button
                type="button"
                (click)="typeFilter.set('trip_pack')"
                class="min-h-[36px] px-3.5 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                [class]="
                  typeFilter() === 'trip_pack'
                    ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                    : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                "
              >
                В дорогу
              </button>
              <button
                type="button"
                (click)="typeFilter.set('contract_receipt')"
                class="min-h-[36px] px-3.5 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                [class]="
                  typeFilter() === 'contract_receipt'
                    ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                    : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                "
              >
                Договоры и чеки
              </button>
            </div>
          </div>
        </div>

        <!-- Interactive Tour Filter Buttons -->
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            (click)="tourFilter.set('all')"
            class="min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer"
            [class]="
              tourFilter() === 'all'
                ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] border-[var(--md-sys-color-primary)]'
                : 'bg-transparent text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)] hover:text-[var(--md-sys-color-on-surface)]'
            "
          >
            Все договоры
          </button>
          @for (tour of store.tours(); track tour.id) {
            <button
              type="button"
              (click)="tourFilter.set(tour.id)"
              class="min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer"
              [class]="
                tourFilter() === tour.id
                  ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] border-[var(--md-sys-color-primary)]'
                  : 'bg-transparent text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)] hover:text-[var(--md-sys-color-on-surface)]'
              "
            >
              {{ tour.title }} ({{ tour.contractNumber }})
            </button>
          }
        </div>
      </div>

      <!-- Document List + Inline Preview Split -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section class="lg:col-span-7 m3-surface-card overflow-hidden">
          @if (filteredDocuments().length === 0) {
            <div class="p-10 text-center">
              <mat-icon class="!text-[36px] !w-9 !h-9 text-[var(--md-sys-color-on-surface-variant)]">
                folder_off
              </mat-icon>
              <h3 class="mt-3 font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
                Документы по заданному фильтру не найдены
              </h3>
              <p class="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                Попробуйте очистить строку поиска или выбрать все договоры.
              </p>
              <button
                type="button"
                (click)="resetFilters()"
                class="mt-4 min-h-[42px] px-5 py-2 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-xs font-semibold cursor-pointer"
              >
                Сбросить фильтры
              </button>
            </div>
          } @else {
            <div class="divide-y divide-[var(--md-sys-color-outline-variant)]">
              @for (doc of filteredDocuments(); track doc.id) {
                <div
                  class="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors"
                  [class]="
                    activeDoc()?.id === doc.id
                      ? 'bg-[var(--md-sys-color-surface-container-low)]'
                      : 'hover:bg-[var(--md-sys-color-surface-container-low)]/60'
                  "
                >
                  <button
                    type="button"
                    (click)="selectedDocId.set(doc.id)"
                    class="flex items-start gap-3.5 text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div
                      class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
                      [class]="
                        doc.status === 'ready'
                          ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]'
                          : 'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]'
                      "
                    >
                      <mat-icon class="!text-[20px] !w-5 !h-5">{{ iconForDoc(doc.type) }}</mat-icon>
                    </div>
                    <div class="min-w-0">
                      <div class="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">
                        {{ doc.title }}
                      </div>
                      <div class="mt-0.5 text-xs text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{{ doc.tourTitle }}</span>
                        <span aria-hidden="true">·</span>
                        <span class="font-mono-num">{{ doc.contractNumber }}</span>
                        <span aria-hidden="true">·</span>
                        <span class="font-mono-num">{{ doc.fileFormat }} {{ doc.fileSize }}</span>
                      </div>
                      <div class="mt-1 flex items-center gap-1.5 text-xs font-medium">
                        @if (doc.status === 'ready') {
                          <mat-icon class="!text-[14px] !w-3.5 !h-3.5 text-[var(--md-sys-color-success)]">check_circle</mat-icon>
                          <span class="text-[var(--md-sys-color-success)]">Готов · {{ doc.updatedAt }}</span>
                        } @else {
                          <mat-icon class="!text-[14px] !w-3.5 !h-3.5 text-[var(--md-sys-color-warning)]">schedule</mat-icon>
                          <span class="text-[var(--md-sys-color-warning)]">{{ doc.updatedAt }}</span>
                        }
                      </div>
                    </div>
                  </button>

                  <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      (click)="selectedDocId.set(doc.id)"
                      class="min-h-[40px] px-3.5 py-2 rounded-full border border-[var(--md-sys-color-outline-variant)] text-xs font-medium text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container)] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Детали
                    </button>
                    @if (doc.status === 'ready') {
                      <button
                        type="button"
                        matRipple
                        (click)="store.downloadDocument(doc)"
                        class="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-xs font-semibold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                      >
                        <mat-icon class="!text-[16px] !w-4 !h-4">download</mat-icon>
                        <span>Скачать</span>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          }
        </section>

        <!-- Document Preview Panel -->
        <aside class="lg:col-span-5 m3-surface-card p-6 lg:sticky lg:top-20">
          @if (activeDoc(); as doc) {
            <div class="flex items-start justify-between gap-3">
              <div>
                <div class="text-xs font-semibold text-[var(--md-sys-color-tertiary)]">
                  {{ doc.typeLabel }}
                </div>
                <h3 class="mt-1 font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
                  {{ doc.title }}
                </h3>
              </div>
              <div class="w-10 h-10 rounded-xl bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-primary)] flex items-center justify-center shrink-0">
                <mat-icon class="!text-[20px] !w-5 !h-5">{{ iconForDoc(doc.type) }}</mat-icon>
              </div>
            </div>

            <p class="mt-3 text-sm text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
              {{ doc.summary }}
            </p>

            <dl class="mt-5 divide-y divide-[var(--md-sys-color-outline-variant)] border-y border-[var(--md-sys-color-outline-variant)] text-sm">
              <div class="py-3 flex justify-between gap-4">
                <dt class="text-[var(--md-sys-color-on-surface-variant)]">Договор</dt>
                <dd class="font-mono-num font-semibold text-[var(--md-sys-color-on-surface)] text-right">{{ doc.contractNumber }}</dd>
              </div>
              <div class="py-3 flex justify-between gap-4">
                <dt class="text-[var(--md-sys-color-on-surface-variant)]">Тур</dt>
                <dd class="font-medium text-[var(--md-sys-color-on-surface)] text-right">{{ doc.tourTitle }}</dd>
              </div>
              @for (item of doc.details; track item.label) {
                <div class="py-3 flex justify-between gap-4">
                  <dt class="text-[var(--md-sys-color-on-surface-variant)]">{{ item.label }}</dt>
                  <dd class="font-medium text-[var(--md-sys-color-on-surface)] text-right">{{ item.value }}</dd>
                </div>
              }
            </dl>

            <div class="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              @if (doc.status === 'ready') {
                <button
                  type="button"
                  matRipple
                  (click)="store.downloadDocument(doc)"
                  class="flex-1 inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-sm font-semibold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">download</mat-icon>
                  <span>Скачать документ</span>
                </button>
              } @else {
                <button
                  type="button"
                  matRipple
                  (click)="store.navigate('payments', doc.tourId)"
                  class="flex-1 inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-full bg-[var(--md-sys-color-tertiary)] text-[var(--md-sys-color-on-tertiary)] text-sm font-semibold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                >
                  <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">credit_card</mat-icon>
                  <span>Перейти к оплате тура</span>
                </button>
              }
              <button
                type="button"
                (click)="store.navigate('chat', doc.tourId)"
                class="inline-flex items-center justify-center gap-1.5 min-h-[46px] px-4 py-2.5 rounded-full border border-[var(--md-sys-color-outline-variant)] text-sm font-medium text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-low)] transition-colors whitespace-nowrap cursor-pointer"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">help_outline</mat-icon>
                <span>Вопрос</span>
              </button>
            </div>
          } @else {
            <p class="text-sm text-[var(--md-sys-color-on-surface-variant)]">
              Выберите любой документ из списка слева, чтобы посмотреть реквизиты и скачать файл.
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
  readonly typeFilter = signal<DocTypeFilter>('all');
  readonly tourFilter = signal<string>('all');
  readonly selectedDocId = signal<string | null>(null);

  constructor() {
    this.searchControl.valueChanges.subscribe((value) => {
      this.searchQuery.set(value.trim().toLowerCase());
    });

    // If navigated from a specific tour, pre-focus that tour's documents
    const focusId = this.store.selectedTourId();
    if (focusId && this.store.activeSection() === 'documents') {
      // Keep 'all' unless user explicitly filtered, or keep all visible with first doc selected
      const matching = this.store.documents().find((d) => d.tourId === focusId);
      if (matching) {
        this.selectedDocId.set(matching.id);
      }
    }
  }

  readonly filteredDocuments = computed<TravelDocument[]>(() => {
    const query = this.searchQuery();
    const typeMode = this.typeFilter();
    const tourId = this.tourFilter();

    return this.store.documents().filter((doc) => {
      if (tourId !== 'all' && doc.tourId !== tourId) return false;

      if (typeMode === 'trip_pack') {
        if (
          doc.type !== 'voucher' &&
          doc.type !== 'flight_ticket' &&
          doc.type !== 'insurance' &&
          doc.type !== 'memo'
        ) {
          return false;
        }
      } else if (typeMode === 'contract_receipt') {
        if (doc.type !== 'contract' && doc.type !== 'receipt') {
          return false;
        }
      }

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
    this.typeFilter.set('all');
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
