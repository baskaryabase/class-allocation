'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { rebuildContext } from '@/lib/view';
import { AbsenceForm } from './AbsenceForm';
import { AffectedPeriodList } from './AffectedPeriodList';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { affectedAssignments } from '@/lib/domain/substitute';
import { dayName } from '@/lib/domain/types';
import { useUrlState } from '@/components/shell/useTabState';
import { useAction } from '@/components/shell/useAction';
import { deleteAbsence } from '@/app/actions/substitutes';

/**
 * TDD 9.4 -- select a date and an absent teacher; the app lists the periods
 * that teacher is scheduled to teach that day, each expanding into ranked
 * candidates.
 */
export function SubstitutesTab({ data }: { data: AppData }) {
  const { set } = useUrlState();
  const ctx = React.useMemo(() => rebuildContext(data), [data]);
  const removeAbsence = useAction(deleteAbsence);
  const grid = data.published?.assignments ?? [];
  const outsideWeek = data.dayForDate > data.grid.teachingDays;

  return (
    <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
      <div className="space-y-4">
        <AbsenceForm data={data} onDateChange={(date) => set({ date })} />

        <Card
          title="Absences on this date"
          description={`${dayName(data.dayForDate)}, ${data.date}`}
        >
          {data.absences.length === 0 ? (
            <EmptyState title="Nobody is marked absent">
              Record an absence above to see the periods that need cover.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {data.absences.map((a) => {
                const affected = affectedAssignments({
                  absence: a,
                  day: data.dayForDate,
                  grid,
                  ctx,
                });
                const covered = affected.filter((x) =>
                  data.substitutions.some((s) => s.assignmentId === x.id),
                ).length;
                return (
                  <li key={a.id} className="px-4 py-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="flex-1 font-medium">{a.teacherName}</span>
                      <Badge tone={covered === affected.length ? 'okay' : 'warn'}>
                        {covered}/{affected.length} covered
                      </Badge>
                      <button
                        type="button"
                        className="text-[var(--color-brand)] underline"
                        disabled={removeAbsence.pending}
                        onClick={() => {
                          if (confirm(`Remove ${a.teacherName}'s absence and any cover assigned for it?`)) {
                            void removeAbsence.call({ absenceId: a.id } as never);
                          }
                        }}
                      >
                        Remove
                      </button>
                    </div>
                    <p className="mt-0.5 text-[var(--color-muted)]">
                      {a.allDay ? 'All day' : `Periods ${a.periods.join(', ')}`}
                      {a.reason ? ` · ${a.reason}` : ''}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="space-y-4">
        {!data.published ? (
          <Card title="Cover">
            <EmptyState title="No published timetable">
              Substitute cover applies to the live timetable. Publish one first.
            </EmptyState>
          </Card>
        ) : outsideWeek ? (
          <Card title="Cover">
            <EmptyState title="Not a teaching day">
              {data.date} falls outside the configured {data.grid.teachingDays}-day school week.
            </EmptyState>
          </Card>
        ) : data.absences.length === 0 ? (
          <Card title="Cover">
            <EmptyState title="Nothing to cover">
              Record an absence to see each affected period and its ranked substitutes.
            </EmptyState>
          </Card>
        ) : (
          data.absences.map((absence) => (
            <AffectedPeriodList key={absence.id} data={data} absence={absence} ctx={ctx} />
          ))
        )}
      </div>
    </div>
  );
}
