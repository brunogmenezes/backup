import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'coffee' | 'dark';
export type AccentColor = 'blue' | 'emerald' | 'amber' | 'indigo' | 'slate' | 'rose';

interface ThemeContextValue {
  theme: ThemeMode;
  accent: AccentColor;
  setTheme: (t: ThemeMode) => void;
  setAccent: (a: AccentColor) => void;
}

const THEME_KEY = 'netsolutions_theme';
const ACCENT_KEY = 'netsolutions_accent';

export const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  previewBg: string;
  previewCard: string;
  previewBorder: string;
}> = [
  {
    id: 'light',
    label: 'Claro',
    previewBg: '#f4f6f9',
    previewCard: '#ffffff',
    previewBorder: '#cbd5e1',
  },
  {
    id: 'coffee',
    label: 'Café',
    previewBg: '#1c1613',
    previewCard: '#28201b',
    previewBorder: '#46372f',
  },
  {
    id: 'dark',
    label: 'Escuro',
    previewBg: '#0f141c',
    previewCard: '#171e29',
    previewBorder: '#2a3444',
  },
];

export const ACCENT_OPTIONS: Array<{
  id: AccentColor;
  label: string;
  swatch: string;
}> = [
  { id: 'blue', label: 'Azul', swatch: '#2563eb' },
  { id: 'emerald', label: 'Esmeralda', swatch: '#059669' },
  { id: 'amber', label: 'Caramelo', swatch: '#b45309' },
  { id: 'indigo', label: 'Índigo', swatch: '#4f46e5' },
  { id: 'slate', label: 'Grafite', swatch: '#475569' },
  { id: 'rose', label: 'Vinho', swatch: '#be123c' },
];

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): ThemeMode {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light' || saved === 'coffee' || saved === 'dark') return saved;
  return 'light';
}

function readInitialAccent(): AccentColor {
  const saved = localStorage.getItem(ACCENT_KEY);
  if (
    saved === 'blue' ||
    saved === 'emerald' ||
    saved === 'amber' ||
    saved === 'indigo' ||
    saved === 'slate' ||
    saved === 'rose'
  ) {
    return saved;
  }
  return 'blue';
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);
  const [accent, setAccentState] = useState<AccentColor>(readInitialAccent);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-accent', accent);
    if (theme === 'light') {
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
    }
    localStorage.setItem(THEME_KEY, theme);
    localStorage.setItem(ACCENT_KEY, accent);
  }, [theme, accent]);

  const setTheme = (t: ThemeMode) => setThemeState(t);
  const setAccent = (a: AccentColor) => setAccentState(a);

  return (
    <ThemeContext.Provider value={{ theme, accent, setTheme, setAccent }}>
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme deve ser usado dentro de ThemeProvider');
  return ctx;
}
