'use client';

import * as React from 'react';
import { cn } from '@/lib/cn';

type Toast = { id: number; tone: 'error' | 'success' | 'info'; message: string };

const ToastContext = React.createContext<{
  push: (tone: Toast['tone'], message: string) => void;
}>({ push: () => {} });

export const useToast = () => React.useContext(ToastContext);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const next = React.useRef(0);

  const push = React.useCallback((tone: Toast['tone'], message: string) => {
    const id = next.current++;
    setToasts((prev) => [...prev, { id, tone, message }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6000);
  }, []);

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      {/* Rejections and confirmations are announced, not only shown (NFR-7). */}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2"
        data-print="hide"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              'pointer-events-auto rounded-md border px-3 py-2 text-xs shadow-lg',
              t.tone === 'error' && 'border-red-200 bg-red-50 text-[var(--color-danger)]',
              t.tone === 'success' && 'border-emerald-200 bg-emerald-50 text-[var(--color-okay)]',
              t.tone === 'info' && 'border-[var(--color-line)] bg-white text-[var(--color-ink)]',
            )}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
