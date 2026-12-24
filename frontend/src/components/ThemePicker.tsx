import React, { useState } from 'react';
import { Sun, Moon, Coffee, Palette, Check } from 'lucide-react';
import {
  ACCENT_OPTIONS,
  THEME_OPTIONS,
  ThemeMode,
  useTheme,
} from '../context/ThemeContext';

const THEME_ICONS: Record<ThemeMode, React.FC<{ className?: string }>> = {
  light: Sun,
  coffee: Coffee,
  dark: Moon,
};

export const ThemePicker: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { theme, accent, setTheme, setAccent } = useTheme();
  const [openColors, setOpenColors] = useState(false);

  if (compact) {
    return (
      <div className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1">
        {THEME_OPTIONS.map((opt) => {
          const Icon = THEME_ICONS[opt.id];
          const active = theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTheme(opt.id)}
              title={`Tema ${opt.label}`}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer ${
                active
                  ? 'ns-btn-accent'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Aparência
        </span>
        <button
          type="button"
          onClick={() => setOpenColors((v) => !v)}
          title="Personalizar cor de destaque"
          className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400 hover:text-white cursor-pointer"
        >
          <Palette className="h-3 w-3" />
          Cores
        </button>
      </div>

      {/* 3 Theme Buttons: Claro | Café | Escuro */}
      <div className="grid grid-cols-3 gap-1">
        {THEME_OPTIONS.map((opt) => {
          const Icon = THEME_ICONS[opt.id];
          const active = theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTheme(opt.id)}
              className={`flex flex-col items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium transition-all cursor-pointer ${
                active
                  ? 'ns-nav-active'
                  : 'border-transparent text-slate-400 hover:bg-slate-800/40 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>

      {/* 6 Accent Swatches */}
      {openColors && (
        <div className="pt-1 border-t border-slate-800">
          <div className="flex items-center justify-between gap-1.5 pt-1.5">
            {ACCENT_OPTIONS.map((opt) => {
              const selected = accent === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAccent(opt.id)}
                  title={opt.label}
                  style={{ backgroundColor: opt.swatch }}
                  className={`flex h-6 w-6 items-center justify-center rounded-full transition-transform cursor-pointer ${
                    selected ? 'scale-110 ring-2 ring-offset-2 ring-slate-400' : 'opacity-80 hover:opacity-100'
                  }`}
                >
                  {selected && <Check className="h-3 w-3 text-white" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
