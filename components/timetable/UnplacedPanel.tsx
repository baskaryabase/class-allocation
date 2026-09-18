'use client';

import * as React from 'react';
import { Badge, Card } from '@/components/ui/primitives';
import { useUrlState } from '@/components/shell/useTabState';
import type { AppData } from '@/lib/view';

/**
 * FR-9 -- requirements the solver could not satisfy, each with its diagnosis
 * and a way to go and resolve it.
 */
export function UnplacedPanel({ data }: { data: AppData }) {
  const { set } = useUrlState();
  const total = data.unplaced.reduce((n, u) => n + u.periodsMissing, 0);

  if (data.unplaced.length === 0) {
    return (
      <Card title="Unplaced requirements">
        <p className="px-4 py-3 text-xs text-[var(--color-muted)]">
          Every required period is on the grid.
        </p>
      </Card>
    );
  }

  return (
    <Card
      title="Unplaced requirements"
      description={`${total} period${total === 1 ? '' : 's'} could not be placed`}
    >
      <ul className="divide-y divide-[var(--color-line)]">
        {data.unplaced.map((u) => {
          const subject = data.subjects.find((s) => s.id === u.subjectId);
          const classGroup = data.classGroups.find((c) => c.id === u.classGroupId);
          return (
            <li key={`${u.classGroupId}-${u.subjectId}`} className="px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <Badge tone="warn">{u.periodsMissing}×</Badge>
                <span className="font-medium">
                  {subject?.name ?? u.subjectId} · {classGroup?.name ?? u.classGroupId}
                </span>
              </div>
              <p className="mt-1 text-[var(--color-muted)]">{u.message}</p>
              <div className="mt-1.5 flex gap-2">
                <button
                  type="button"
                  className="text-[var(--color-brand)] underline"
                  onClick={() => set({ view: 'class', class: u.classGroupId })}
                >
                  Find a slot manually
                </button>
                {(u.reason.code === 'NO_QUALIFIED_TEACHER' ||
                  u.reason.code === 'ALL_QUALIFIED_AT_CAPACITY') && (
                  <button
                    type="button"
                    className="text-[var(--color-brand)] underline"
                    onClick={() => set({ tab: 'setup' })}
                  >
                    Adjust teachers
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
