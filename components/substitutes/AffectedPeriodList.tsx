'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { Badge, Card } from '@/components/ui/primitives';
import { affectedAssignments } from '@/lib/domain/substitute';
import { dayName, type AbsenceView, type DomainContext } from '@/lib/domain/types';
import { SubstituteRanking } from './SubstituteRanking';

/** FR-25 -- the periods needing cover, each expanding into ranked candidates. */
export function AffectedPeriodList({
  data,
  absence,
  ctx,
}: {
  data: AppData;
  absence: AbsenceView & { teacherName: string };
  ctx: DomainContext;
}) {
  const grid = data.published?.assignments ?? [];
  const affected = React.useMemo(
    () => affectedAssignments({ absence, day: data.dayForDate, grid, ctx }),
    [absence, data.dayForDate, grid, ctx],
  );
  const [expanded, setExpanded] = React.useState<string | null>(affected[0]?.id ?? null);

  return (
    <Card
      title={`Cover for ${absence.teacherName}`}
      description={`${dayName(data.dayForDate)} ${data.date} · ${affected.length} period${affected.length === 1 ? '' : 's'} to cover`}
    >
      {affected.length === 0 ? (
        <p className="px-4 py-3 text-xs text-[var(--color-muted)]">
          {absence.teacherName} has no scheduled periods on this date. Nothing needs cover.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-line)]">
          {affected.map((assignment) => {
            const substitution = data.substitutions.find((s) => s.assignmentId === assignment.id);
            const substitute = substitution ? ctx.teachers.get(substitution.substituteTeacherId) : undefined;
            const open = expanded === assignment.id;
            return (
              <li key={assignment.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-xs hover:bg-slate-50"
                  aria-expanded={open}
                  onClick={() => setExpanded(open ? null : assignment.id)}
                >
                  <span className="w-16 shrink-0 text-[var(--color-muted)]">
                    {data.grid.periodLabels[assignment.period - 1] ?? `P${assignment.period}`}
                  </span>
                  <span className="flex-1 font-medium">
                    {ctx.subjects.get(assignment.subjectId)?.name ?? assignment.subjectId} ·{' '}
                    {ctx.classGroups.get(assignment.classGroupId)?.name ?? assignment.classGroupId}
                  </span>
                  {substitute ? (
                    <Badge tone="okay">Covered by {substitute.name}</Badge>
                  ) : (
                    <Badge tone="warn">Needs cover</Badge>
                  )}
                  <span aria-hidden className="text-[var(--color-muted)]">
                    {open ? '▴' : '▾'}
                  </span>
                </button>
                {open && (
                  <div className="border-t border-[var(--color-line)] bg-slate-50/60 px-4 py-3">
                    <SubstituteRanking
                      data={data}
                      absence={absence}
                      assignment={assignment}
                      ctx={ctx}
                      currentSubstituteId={substitution?.substituteTeacherId}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
