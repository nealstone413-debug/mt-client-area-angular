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
      class="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-2"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ds-modal-title"
    >
      <!-- M3 Dialog: 24dp padding, 24dp vertical rhythm -->
      <div class="w-full max-w-2xl max-h-[88dvh] overflow-y-auto rounded-[28px] bg-[var(--md-sys-color-surface-container-lowest)] dark:bg-[var(--md-sys-color-surface-container)] shadow-xl p-6 space-y-6">
        <!-- Header -->
        <div class="flex items-start justify-between gap-4">
          <div class="space-y-2">
            <app-megapolus-logo [height]="32" />
            <h2 id="ds-modal-title" class="font-display text-xl font-bold text-[var(--md-sys-color-on-surface)]">
              Дизайн-система Material Design 3
            </h2>
            <p class="text-base text-[var(--md-sys-color-on-surface-variant)]">
              Тональная система Angular Material 21 и каноническая 4/8dp сетка отступов
            </p>
          </div>
          <button
            type="button"
            (click)="closed.emit()"
            aria-label="Закрыть окно дизайн-системы"
            class="h-12 w-12 rounded-full bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex items-center justify-center text-[var(--md-sys-color-on-surface)] cursor-pointer shrink-0"
          >
            <mat-icon class="!text-[24px] !w-6 !h-6">close</mat-icon>
          </button>
        </div>

        <!-- Theme Switcher (4dp track padding, 4dp gap, 48dp buttons) -->
        <section class="space-y-3">
          <h3 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
            Тема оформления
          </h3>
          <div
            role="group"
            aria-label="Выбор темы оформления"
            class="grid grid-cols-3 gap-1 p-1 rounded-full bg-[var(--md-sys-color-surface-container)] dark:bg-[var(--md-sys-color-surface-container-high)]"
          >
            @for (opt of themeOptions; track opt.id) {
              <button
                type="button"
                matRipple
                (click)="theme.setPreference(opt.id)"
                class="h-12 px-4 rounded-full text-base font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                [class]="
                  theme.preference() === opt.id
                    ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]'
                    : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                "
              >
                <mat-icon class="!text-[20px] !w-5 !h-5">{{ opt.icon }}</mat-icon>
                <span>{{ opt.label }}</span>
              </button>
            }
          </div>
        </section>

        <!-- Exact Brand Seeds from Logo (12dp grid gap, 16dp card padding) -->
        <section class="space-y-3">
          <h3 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
            Цвета логотипа
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            @for (seed of brandSeeds; track seed.hex) {
              <div class="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] dark:bg-[var(--md-sys-color-surface-container-high)] flex items-center gap-3">
                <span
                  class="w-12 h-12 rounded-2xl shrink-0"
                  [style.background-color]="seed.hex"
                ></span>
                <div class="min-w-0">
                  <div class="text-base font-bold text-[var(--md-sys-color-on-surface)] truncate">
                    {{ seed.name }}
                  </div>
                  <div class="font-mono-num text-base font-semibold text-[var(--md-sys-color-primary)] mt-1">
                    {{ seed.hex }}
                  </div>
                </div>
              </div>
            }
          </div>
        </section>

        <!-- Live M3 Tonal Roles -->
        <section class="space-y-3">
          <h3 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
            Тональные роли M3
          </h3>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
            @for (role of colorRoles; track role.cssVar) {
              <div
                class="p-4 rounded-2xl flex flex-col justify-between min-h-[88px]"
                [style.background-color]="'var(' + role.cssVar + ')'"
                [style.color]="'var(' + role.onCssVar + ')'"
              >
                <div class="text-base font-bold">{{ role.name }}</div>
                <div class="text-xs opacity-85 truncate">{{ role.description }}</div>
              </div>
            }
          </div>
        </section>

        <!-- Live Angular Material M3 Controls -->
        <section class="space-y-4">
          <h3 class="font-display text-base font-bold text-[var(--md-sys-color-on-surface)]">
            Компоненты Angular Material 3
          </h3>
          <div class="flex flex-wrap items-center gap-4">
            <button type="button" mat-flat-button (click)="theme.toggle()">
              <mat-icon>palette</mat-icon>
              Сменить тему
            </button>
            <mat-slide-toggle
              [checked]="theme.isDark()"
              (change)="theme.toggle()"
            >
              Тёмный режим
            </mat-slide-toggle>
          </div>
          <mat-progress-bar mode="determinate" [value]="72" />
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
    {name: 'Бирюза', hex: '#33BDB5', role: 'Штурвал и волны'},
    {name: 'Морской', hex: '#164D55', role: 'MEGAPOLUS'},
    {name: 'Золото', hex: '#FBC226', role: 'tours'},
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
      name: 'Secondary Container',
      cssVar: '--md-sys-color-secondary-container',
      onCssVar: '--md-sys-color-on-secondary-container',
      description: 'Тональные кнопки',
    },
    {
      name: 'Tertiary',
      cssVar: '--md-sys-color-tertiary',
      onCssVar: '--md-sys-color-on-tertiary',
      description: 'Оплата и статусы',
    },
    {
      name: 'Surface Low',
      cssVar: '--md-sys-color-surface-container-low',
      onCssVar: '--md-sys-color-on-surface',
      description: 'Навигация и поля',
    },
    {
      name: 'Surface High',
      cssVar: '--md-sys-color-surface-container-high',
      onCssVar: '--md-sys-color-on-surface',
      description: 'Акцентные блоки',
    },
  ];
}
