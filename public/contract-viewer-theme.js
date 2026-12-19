(() => {
  const THEME_STORAGE_KEY = 'megapolus_m3_theme_pref';
  const darkQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

  function readQueryTheme() {
    try {
      const value = new URLSearchParams(window.location.search).get('theme');
      if (value === 'light' || value === 'dark') return value;
    } catch {
      // Ignore query parsing errors
    }
    return null;
  }

  function readStoredPreference() {
    try {
      const value = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (value === 'light' || value === 'dark' || value === 'system') return value;
    } catch {
      // Ignore restricted storage access
    }
    return null;
  }

  function resolveFromPreference(pref) {
    if (pref === 'dark') return 'dark';
    if (pref === 'light') return 'light';
    if (pref === 'system') return darkQuery?.matches ? 'dark' : 'light';
    return null;
  }

  function applyTheme(mode) {
    const resolved = mode === 'dark' ? 'dark' : 'light';
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    root.classList.toggle('light', resolved === 'light');
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
  }

  const initialMode =
    readQueryTheme() ??
    resolveFromPreference(readStoredPreference()) ??
    'light';
  applyTheme(initialMode);

  window.addEventListener('storage', (event) => {
    if (event.key !== THEME_STORAGE_KEY) return;
    const next = resolveFromPreference(readStoredPreference());
    if (next) applyTheme(next);
  });

  if (darkQuery && typeof darkQuery.addEventListener === 'function') {
    darkQuery.addEventListener('change', (event) => {
      if (readStoredPreference() === 'system') {
        applyTheme(event.matches ? 'dark' : 'light');
      }
    });
  }
})();
