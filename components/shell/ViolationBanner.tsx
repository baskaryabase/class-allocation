'use client';

import * as React from 'react';
import { Badge, Button } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { Violation } from '@/lib/domain/types';

/**
 * TDD 9.3 -- sticky, collapsed to a count, expanding to a list. Each entry
 * focuses its offending cell on click.
 */
export function ViolationBanner({
  violations,
  onFocusViolation,
}: {
  violations: Violation[];
  onFocusViolation?: (violation: Violation) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const errors = violations.filter((v) => v.severity === 'ERROR');
  const warnings = violations.filter((v) => v.severity === 'WARNING');

  if (violations.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-[var(--color-okay)]">
        <span aria-hidden>✓</span> No constraint violations. This timetable can be published.
      </div>
    );
  }

  return (
    <div
      className={cn(
        'rounded-md border text-xs',
        errors.length > 0 ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50',
      )}
    >
      <div className="flex items-center justify-between gap-3 px-3 py-2">
        <div className="flex items-center gap-2" role="status" aria-live="polite">
          {errors.length > 0 && <Badge tone="danger">{errors.length} blocking</Badge>}
          {warnings.length > 0 && <Badge tone="warn">{warnings.length} warning{warnings.length === 1 ? '' : 's'}</Badge>}
          <span className={errors.length > 0 ? 'text-[var(--color-danger)]' : 'text-[var(--color-warn)]'}>
            {errors.length > 0
              ? 'Publication is blocked until every blocking violation is resolved.'
              : 'Warnings do not block publication.'}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="violation-list"
        >
          {open ? 'Hide' : 'Show'} details
        </Button>
      </div>
      {open && (
        <ul id="violation-list" className="max-h-64 space-y-1 overflow-y-auto border-t border-black/5 px-3 py-2">
          {violations.map((v, i) => (
            <li key={`${v.code}-${i}`} className="flex items-start gap-2">
              <Badge tone={v.severity === 'ERROR' ? 'danger' : 'warn'}>{v.code}</Badge>
              <span className="flex-1">{v.message}</span>
              {onFocusViolation && v.slot && (
                <button
                  type="button"
                  className="shrink-0 text-[var(--color-brand)] underline"
                  onClick={() => onFocusViolation(v)}
                >
                  Go to cell
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
