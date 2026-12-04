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

      const listener = (event: MediaQueryListEvent) => {
        this.systemDark.set(event.matches);
      };
      mq.addEventListener('change', listener);
      this.destroyRef.onDestroy(() => {
        mq.removeEventListener('change', listener);
      });
    }

    effect(() => {
      const resolved = this.mode();
      const pref = this.preference();
      if (isPlatformBrowser(this.platformId)) {
        const root = this.document.documentElement;
        root.classList.toggle('dark', resolved === 'dark');
        root.classList.toggle('light', resolved === 'light');
        root.style.colorScheme = resolved;
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, pref);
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
