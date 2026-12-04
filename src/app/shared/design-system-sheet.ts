import {ChangeDetectionStrategy, Component, inject, output} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MatRippleModule} from '@angular/material/core';
import {MatIconModule} from '@angular/material/icon';
import {MatProgressBarModule} from '@angular/material/progress-bar';
import {MatSlideToggleModule} from '@angular/material/slide-toggle';
import {ThemePreference, ThemeStore} from '../core/theme-store';
import {MegapolusLogo} from './megapolus-logo';

interface BrandSeedToken {
  name: string;
  token: string;
  hex: string;
  role: string;
}

interface ColorRoleSwatch {
  name: string;
  cssVar: string;
  onCssVar: string;
  description: string;
}

@Component({
  selector: 'app-design-system-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatRippleModule,
    MatSlideToggleModule,
    MegapolusLogo,
  ],
  template: `
    <div
      class="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ds-modal-title"
    >
      <div class="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-[24px] bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] shadow-xl p-6 space-y-6">
        <!-- Header -->
        <div class="flex items-start justify-between gap-4 border-b border-[var(--md-sys-color-outline-variant)] pb-4">
          <div class="space-y-1.5">
            <app-megapolus-logo [height]="28" />
            <h2 id="ds-modal-title" class="font-display text-lg font-bold text-[var(--md-sys-color-on-surface)]">
              Дизайн-система Material Design 3
            </h2>
            <p class="text-xs text-[var(--md-sys-color-on-surface-variant)]">
              Токены Angular Material 21 на базе официальных цветов логотипа Megapolus Tours
            </p>
          </div>
          <button
            type="button"
            (click)="closed.emit()"
            aria-label="Закрыть окно дизайн-системы"
            class="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-low)] cursor-pointer shrink-0"
          >
            <mat-icon class="!text-[20px] !w-5 !h-5">close</mat-icon>
          </button>
        </div>

        <!-- Theme Switcher (Light / Dark / System) -->
        <section class="space-y-2.5">
          <div class="flex items-center justify-between gap-3">
            <h3 class="font-display text-sm font-bold text-[var(--md-sys-color-on-surface)]">
              Цветовая тема интерфейса
            </h3>
            <span class="text-xs font-mono-num text-[var(--md-sys-color-on-surface-variant)]">
              Активна: {{ theme.isDark() ? 'Тёмная' : 'Светлая' }}
            </span>
          </div>

          <div
            role="group"
            aria-label="Выбор темы оформления"
            class="grid grid-cols-3 gap-2 p-1 rounded-2xl bg-[var(--md-sys-color-surface-container)] border border-[var(--md-sys-color-outline-variant)]"
          >
            @for (opt of themeOptions; track opt.id) {
              <button
                type="button"
                matRipple
                (click)="theme.setPreference(opt.id)"
                class="min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                [class]="
                  theme.preference() === opt.id
                    ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                    : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                "
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">{{ opt.icon }}</mat-icon>
                <span>{{ opt.label }}</span>
              </button>
            }
          </div>
        </section>

        <!-- Exact Brand Seeds from Logo -->
        <section class="space-y-3">
          <h3 class="font-display text-sm font-bold text-[var(--md-sys-color-on-surface)]">
            Исходные цвета логотипа (Brand Seeds)
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            @for (seed of brandSeeds; track seed.hex) {
              <div class="p-3.5 rounded-2xl border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] flex items-center gap-3">
                <span
                  class="w-10 h-10 rounded-xl border border-black/10 shrink-0"
                  [style.background-color]="seed.hex"
                ></span>
                <div class="min-w-0">
                  <div class="text-xs font-bold text-[var(--md-sys-color-on-surface)] truncate">
                    {{ seed.name }}
                  </div>
                  <div class="font-mono-num text-xs text-[var(--md-sys-color-primary)]">
                    {{ seed.hex }}
                  </div>
                  <div class="text-[11px] text-[var(--md-sys-color-on-surface-variant)] truncate">
                    {{ seed.role }}
                  </div>
                </div>
              </div>
            }
          </div>
        </section>

        <!-- Live M3 System Color Tokens -->
        <section class="space-y-3">
          <h3 class="font-display text-sm font-bold text-[var(--md-sys-color-on-surface)]">
            Адаптивные M3-роли (--mat-sys-* / --md-sys-color-*)
          </h3>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            @for (role of colorRoles; track role.cssVar) {
              <div
                class="p-3.5 rounded-2xl border border-[var(--md-sys-color-outline-variant)] flex flex-col justify-between min-h-[78px]"
                [style.background-color]="'var(' + role.cssVar + ')'"
                [style.color]="'var(' + role.onCssVar + ')'"
              >
                <div class="text-xs font-bold">{{ role.name }}</div>
                <div class="text-[11px] opacity-85 font-mono-num truncate">{{ role.description }}</div>
              </div>
            }
          </div>
        </section>

        <!-- Live Angular Material M3 Components Verification -->
        <section class="space-y-3 pt-2 border-t border-[var(--md-sys-color-outline-variant)]">
          <h3 class="font-display text-sm font-bold text-[var(--md-sys-color-on-surface)]">
            Компоненты Angular Material 3
          </h3>
          <div class="flex flex-wrap items-center gap-3">
            <button type="button" mat-flat-button (click)="theme.toggle()">
              <mat-icon>palette</mat-icon>
              Основная кнопка (Filled)
            </button>
            <button type="button" mat-stroked-button (click)="closed.emit()">
              Контурная (Outlined)
            </button>
            <mat-slide-toggle
              [checked]="theme.isDark()"
              (change)="theme.toggle()"
            >
              Тёмный режим
            </mat-slide-toggle>
          </div>
          <div class="pt-1">
            <mat-progress-bar mode="determinate" [value]="72" />
          </div>
        </section>
      </div>
    </div>
  `,
})
export class DesignSystemSheet {
  readonly theme = inject(ThemeStore);
  readonly closed = output<void>();

  readonly themeOptions: {id: ThemePreference; label: string; icon: string}[] = [
    {id: 'light', label: 'Светлая', icon: 'light_mode'},
    {id: 'dark', label: 'Тёмная', icon: 'dark_mode'},
    {id: 'system', label: 'Системная', icon: 'contrast'},
  ];

  readonly brandSeeds: BrandSeedToken[] = [
    {
      name: 'Бирюза лагуны',
      token: '--mp-brand-turquoise',
      hex: '#33BDB5',
      role: 'Штурвал и волны',
    },
    {
      name: 'Глубокий морской',
      token: '--mp-brand-marine',
      hex: '#164D55',
      role: 'MEGAPOLUS',
    },
    {
      name: 'Солнечное золото',
      token: '--mp-brand-gold',
      hex: '#FBC226',
      role: 'tours / акценты',
    },
  ];

  readonly colorRoles: ColorRoleSwatch[] = [
    {
      name: 'Primary',
      cssVar: '--md-sys-color-primary',
      onCssVar: '--md-sys-color-on-primary',
      description: 'Основные действия',
    },
    {
      name: 'Primary Container',
      cssVar: '--md-sys-color-primary-container',
      onCssVar: '--md-sys-color-on-primary-container',
      description: 'Активные разделы',
    },
    {
      name: 'Secondary',
      cssVar: '--md-sys-color-secondary',
      onCssVar: '--md-sys-color-on-secondary',
      description: 'Морской акцент',
    },
    {
      name: 'Tertiary',
      cssVar: '--md-sys-color-tertiary',
      onCssVar: '--md-sys-color-on-tertiary',
      description: 'Оплата и статусы',
    },
    {
      name: 'Tertiary Container',
      cssVar: '--md-sys-color-tertiary-container',
      onCssVar: '--md-sys-color-on-tertiary-container',
      description: 'Тональные акценты',
    },
    {
      name: 'Surface Container',
      cssVar: '--md-sys-color-surface-container',
      onCssVar: '--md-sys-color-on-surface',
      description: 'Структурный фон',
    },
  ];
}
