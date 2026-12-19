import {DOCUMENT, isPlatformBrowser} from '@angular/common';
import {
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';

export type ThemeMode = 'light' | 'dark';
export type ThemePreference = ThemeMode | 'system';

const THEME_STORAGE_KEY = 'megapolus_m3_theme_pref';
const THEME_COLOR_LIGHT = '#f4f9f9';
const THEME_COLOR_DARK = '#0b1416';

@Injectable({providedIn: 'root'})
export class ThemeStore {
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  readonly preference = signal<ThemePreference>('light');
  private readonly systemDark = signal<boolean>(false);

  readonly mode = computed<ThemeMode>(() => {
    const pref = this.preference();
    if (pref === 'system') {
      return this.systemDark() ? 'dark' : 'light';
    }
    return pref;
  });

  readonly isDark = computed<boolean>(() => this.mode() === 'dark');

  constructor() {
    if (isPlatformBrowser(this.platformId) && typeof window !== 'undefined') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      this.systemDark.set(mq.matches);

      const saved = this.readSavedPreference();
      if (saved) {
        this.preference.set(saved);
      }

      const mediaListener = (event: MediaQueryListEvent) => {
        this.systemDark.set(event.matches);
      };
      mq.addEventListener('change', mediaListener);

      const storageListener = (event: StorageEvent) => {
        if (event.key !== THEME_STORAGE_KEY) return;
        const next = this.readSavedPreference();
        if (next && next !== this.preference()) {
          this.preference.set(next);
        }
      };
      window.addEventListener('storage', storageListener);

      this.destroyRef.onDestroy(() => {
        mq.removeEventListener('change', mediaListener);
        window.removeEventListener('storage', storageListener);
      });
    }

    effect(() => {
      const resolved = this.mode();
      const pref = this.preference();
      if (isPlatformBrowser(this.platformId)) {
        const root = this.document.documentElement;
        root.classList.toggle('dark', resolved === 'dark');
        root.classList.toggle('light', resolved === 'light');
        root.dataset['theme'] = resolved;
        root.style.colorScheme = resolved;
        const themeColorMeta = this.document.querySelector('meta[name="theme-color"]');
        if (themeColorMeta) {
          themeColorMeta.setAttribute(
            'content',
            resolved === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT,
          );
        }
        try {
          if (window.localStorage.getItem(THEME_STORAGE_KEY) !== pref) {
            window.localStorage.setItem(THEME_STORAGE_KEY, pref);
          }
        } catch {
          // Ignore storage quota or sandbox restrictions
        }
      }
    });
  }

  toggle(): void {
    const next: ThemeMode = this.isDark() ? 'light' : 'dark';
    this.preference.set(next);
  }

  setPreference(pref: ThemePreference): void {
    this.preference.set(pref);
  }

  private readSavedPreference(): ThemePreference | null {
    try {
      const value = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (value === 'dark' || value === 'light' || value === 'system') {
        return value;
      }
    } catch {
      // Ignore storage access restrictions
    }
    return null;
  }
}
