import { useCallback, useEffect, useState } from 'react';

/**
 * Tema del panel: 'system' | 'light' | 'dark'.
 * Persistencia local versionada bajo la clave sdkbot.ui.v1 (solo preferencias,
 * nunca secretos). Respeta prefers-color-scheme cuando el tema es 'system'.
 */
export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'sdkbot.ui.v1';
const VALID: ThemePreference[] = ['system', 'light', 'dark'];

function readStoredTheme(): ThemePreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return 'system';
    const parsed = JSON.parse(raw) as { theme?: unknown };
    return VALID.includes(parsed.theme as ThemePreference) ? (parsed.theme as ThemePreference) : 'system';
  } catch {
    return 'system';
  }
}

function persistTheme(theme: ThemePreference) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, version: 1 }));
  } catch {
    /* almacenamiento no disponible: el tema sigue aplicándose en memoria */
  }
}

function resolvedTheme(theme: ThemePreference): 'light' | 'dark' {
  if (theme === 'system') {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return theme;
}

function applyTheme(theme: ThemePreference) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  const resolved = resolvedTheme(theme);
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0f1714' : '#f1f5f3');
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemePreference>(() =>
    typeof window === 'undefined' ? 'system' : readStoredTheme()
  );

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    persistTheme(next);
  }, []);

  return { theme, setTheme, resolvedTheme: resolvedTheme(theme) };
}