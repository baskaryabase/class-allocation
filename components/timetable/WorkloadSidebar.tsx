'use client';

import * as React from 'react';
import { Card } from '@/components/ui/primitives';
import { workloadSummary } from '@/lib/domain/validate';
import { cn } from '@/lib/cn';
import type { AssignmentView, DomainContext } from '@/lib/domain/types';

/** FR-23 -- assigned periods against maximum, sorted so outliers are at the top. */
export function WorkloadSidebar({
  assignments,
  ctx,
  onSelect,
}: {
  assignments: AssignmentView[];
  ctx: DomainContext;
  onSelect: (teacherId: string) => void;
}) {
  const rows = React.useMemo(() => workloadSummary(assignments, ctx), [assignments, ctx]);

  return (
    <Card title="Workload" description="Assigned periods against each teacher's weekly maximum">
      <ul className="divide-y divide-[var(--color-line)]">
        {rows.map((row) => {
          const over = row.assigned > row.max;
          const pct = Math.min(100, Math.round(row.utilisation * 100));
          return (
            <li key={row.teacherId}>
              <button
                type="button"
                onClick={() => onSelect(row.teacherId)}
                className="w-full px-4 py-2 text-left text-xs hover:bg-slate-50"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{row.name}</span>
                  <span className={cn('shrink-0 tabular-nums', over && 'text-[var(--color-danger)]')}>
                    {row.assigned}/{row.max}
                  </span>
                </span>
                <span className="mt-1 block h-1.5 w-full overflow-hidden rounded bg-slate-100">
                  <span
                    className={cn(
                      'block h-full rounded',
                      over ? 'bg-[var(--color-danger)]' : pct > 85 ? 'bg-[var(--color-warn)]' : 'bg-[var(--color-brand)]',
                    )}
                    style={{ width: `${Math.max(pct, row.assigned > 0 ? 4 : 0)}%` }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
