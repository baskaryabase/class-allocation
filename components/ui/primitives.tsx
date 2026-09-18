'use client';

import * as React from 'react';
import { cn } from '@/lib/cn';

/**
 * Small accessible primitives in the shape shadcn/ui generates. Kept local so
 * the component set is auditable and has no runtime dependency beyond React.
 */

const buttonBase =
  'inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50';

const variants = {
  primary: 'bg-[var(--color-brand)] text-white hover:bg-blue-700',
  secondary: 'border border-[var(--color-line)] bg-white text-[var(--color-ink)] hover:bg-slate-50',
  ghost: 'text-[var(--color-muted)] hover:bg-slate-100 hover:text-[var(--color-ink)]',
  danger: 'border border-red-200 bg-white text-[var(--color-danger)] hover:bg-red-50',
} as const;

const sizes = { sm: 'h-7 px-2 text-xs', md: 'h-9 px-3', lg: 'h-10 px-4' } as const;

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
}) {
  return <button className={cn(buttonBase, variants[variant], sizes[size], className)} {...props} />;
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          'h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-sm placeholder:text-slate-400 disabled:bg-slate-50',
          'aria-[invalid=true]:border-[var(--color-danger)]',
          className,
        )}
        {...props}
      />
    );
  },
);

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...props }, ref) {
    return (
      <select
        ref={ref}
        className={cn(
          'h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2 text-sm',
          className,
        )}
        {...props}
      />
    );
  },
);

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  error?: string | undefined;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const errorId = error && htmlFor ? `${htmlFor}-error` : undefined;
  return (
    <div className={cn('space-y-1', className)}>
      <label htmlFor={htmlFor} className="block text-xs font-medium text-[var(--color-muted)]">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-slate-400">{hint}</p>}
      {error && (
        <p id={errorId} role="alert" className="text-xs text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-sm',
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-[var(--color-line)] px-4 py-3">
          <div>
            {title && <h2 className="text-sm font-semibold">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-[var(--color-muted)]">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: 'neutral' | 'danger' | 'warn' | 'okay' | 'brand';
  children: React.ReactNode;
  className?: string;
}) {
  const tones = {
    neutral: 'bg-slate-100 text-slate-700',
    danger: 'bg-red-50 text-[var(--color-danger)]',
    warn: 'bg-amber-50 text-[var(--color-warn)]',
    okay: 'bg-emerald-50 text-[var(--color-okay)]',
    brand: 'bg-blue-50 text-[var(--color-brand)]',
  } as const;
  return (
    <span
      className={cn('inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium', tones[tone], className)}
    >
      {children}
    </span>
  );
}

/** A right-hand side sheet, used for teacher availability (TDD 9.2). */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end" data-print="hide">
      <div className="absolute inset-0 bg-slate-900/20" onClick={onClose} aria-hidden />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative flex h-full w-full max-w-xl flex-col overflow-y-auto bg-white shadow-xl"
      >
        <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-[var(--color-line)] bg-white px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-[var(--color-muted)]">{description}</p>}
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            Close
          </Button>
        </header>
        <div className="flex-1 px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      {children && <p className="max-w-md text-xs text-[var(--color-muted)]">{children}</p>}
      {action}
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-[var(--color-muted)]" role="status">
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-[var(--color-brand)]" />
      {label}
    </span>
  );
}
