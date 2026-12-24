import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Info,
  Network,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';

export type ConfirmVariant = 'primary' | 'danger' | 'warning';
export type ConfirmIcon = 'send' | 'trash' | 'warning' | 'network' | 'shield';

export interface ConfirmOptions {
  title: string;
  description: string;
  targetLabel?: string;
  targetSublabel?: string;
  note?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmVariant;
  icon?: ConfirmIcon;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export const ConfirmProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  const closeWith = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOptions(null);
    resolve?.(result);
  }, []);

  const confirm = useCallback<ConfirmFn>((opts) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setOptions(opts);
    });
  }, []);

  useEffect(() => {
    if (!options) return;

    // Focus Cancel on destructive actions for safety, Confirm on standard actions
    const focusTimer = window.setTimeout(() => {
      if (options.variant === 'danger') {
        cancelBtnRef.current?.focus();
      } else {
        confirmBtnRef.current?.focus();
      }
    }, 20);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeWith(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [options, closeWith]);

  const variant: ConfirmVariant = options?.variant ?? 'primary';

  const renderIcon = () => {
    const iconType: ConfirmIcon =
      options?.icon ??
      (variant === 'danger' ? 'trash' : variant === 'warning' ? 'warning' : 'send');

    const cls = 'h-5 w-5';
    switch (iconType) {
      case 'send':
        return <Send className={cls} />;
      case 'trash':
        return <Trash2 className={cls} />;
      case 'network':
        return <Network className={cls} />;
      case 'shield':
        return <ShieldAlert className={cls} />;
      case 'warning':
      default:
        return <AlertTriangle className={cls} />;
    }
  };

  const iconBadgeStyle: React.CSSProperties =
    variant === 'danger'
      ? {
          backgroundColor: 'rgba(225, 29, 72, 0.11)',
          borderColor: 'rgba(225, 29, 72, 0.25)',
          color: '#e11d48',
        }
      : variant === 'warning'
        ? {
            backgroundColor: 'rgba(217, 119, 6, 0.12)',
            borderColor: 'rgba(217, 119, 6, 0.28)',
            color: '#d97706',
          }
        : {
            backgroundColor: 'var(--ns-accent-soft)',
            borderColor: 'var(--ns-accent-border)',
            color: 'var(--ns-accent-text)',
          };

  const confirmBtnClass =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : variant === 'warning'
        ? 'bg-amber-600 hover:bg-amber-700 text-white'
        : 'ns-btn-accent';

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}

      {options && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ns-confirm-title"
          aria-describedby="ns-confirm-desc"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px] ns-backdrop-in"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeWith(false);
            }
          }}
        >
          <div
            className="w-full max-w-[440px] overflow-hidden rounded-2xl border shadow-2xl ns-modal-in"
            style={{
              backgroundColor: 'var(--ns-surface)',
              borderColor: 'var(--ns-border)',
            }}
          >
            <div className="p-6">
              <div className="flex items-start gap-3.5">
                <div
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
                  style={iconBadgeStyle}
                >
                  {renderIcon()}
                </div>

                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex items-start justify-between gap-2">
                    <h3
                      id="ns-confirm-title"
                      className="text-[15px] font-semibold leading-snug"
                      style={{ color: 'var(--ns-text)' }}
                    >
                      {options.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => closeWith(false)}
                      aria-label="Fechar"
                      className="-mr-1 -mt-1 rounded-lg p-1 transition-colors cursor-pointer"
                      style={{ color: 'var(--ns-text-muted)' }}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <p
                    id="ns-confirm-desc"
                    className="mt-1.5 text-sm leading-relaxed"
                    style={{ color: 'var(--ns-text-secondary)' }}
                  >
                    {options.description}
                  </p>
                </div>
              </div>

              {options.targetLabel && (
                <div
                  className="mt-4 rounded-xl border px-3.5 py-2.5"
                  style={{
                    backgroundColor: 'var(--ns-surface-alt)',
                    borderColor: 'var(--ns-border)',
                  }}
                >
                  <p
                    className="font-mono text-xs font-semibold break-all"
                    style={{ color: 'var(--ns-text)' }}
                  >
                    {options.targetLabel}
                  </p>
                  {options.targetSublabel && (
                    <p
                      className="mt-0.5 text-[11px]"
                      style={{ color: 'var(--ns-text-muted)' }}
                    >
                      {options.targetSublabel}
                    </p>
                  )}
                </div>
              )}

              {options.note && (
                <div
                  className="mt-3.5 flex items-start gap-2 text-xs leading-relaxed"
                  style={{ color: 'var(--ns-text-muted)' }}
                >
                  <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 opacity-80" />
                  <span>{options.note}</span>
                </div>
              )}
            </div>

            <div
              className="flex items-center justify-end gap-2.5 border-t px-6 py-3.5"
              style={{
                backgroundColor: 'var(--ns-surface-alt)',
                borderColor: 'var(--ns-border)',
              }}
            >
              <button
                ref={cancelBtnRef}
                type="button"
                onClick={() => closeWith(false)}
                className="rounded-xl border px-4 py-2 text-xs font-medium transition-colors cursor-pointer"
                style={{
                  backgroundColor: 'var(--ns-surface)',
                  borderColor: 'var(--ns-border-strong)',
                  color: 'var(--ns-text-secondary)',
                }}
              >
                {options.cancelLabel || 'Cancelar'}
              </button>

              <button
                ref={confirmBtnRef}
                type="button"
                onClick={() => closeWith(true)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${confirmBtnClass}`}
              >
                {options.confirmLabel || 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
};

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error('useConfirm deve ser usado dentro de ConfirmProvider');
  }
  return ctx;
}
