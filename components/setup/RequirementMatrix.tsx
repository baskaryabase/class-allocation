'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { upsertRequirement } from '@/app/actions/master-data';
import { useAction } from '@/components/shell/useAction';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { rebuildContext } from '@/lib/view';
import { eligibleFor } from '@/lib/domain/context';

/**
 * FR-4 -- class groups as rows, subjects as columns, periods-per-week in each
 * cell, with a row total against the available periods per week so
 * over-subscription is visible before generation (TDD 9.2, risk 3).
 */
export function RequirementMatrix({ data }: { data: AppData }) {
  const save = useAction(upsertRequirement);
  const capacity = data.grid.teachingDays * data.grid.periodsPerDay;

  const byCell = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const r of data.requirements) map.set(`${r.classGroupId}|${r.subjectId}`, r.periodsPerWeek);
    return map;
  }, [data.requirements]);

  const rowTotal = (classGroupId: string) =>
    data.subjects.reduce((n, s) => n + (byCell.get(`${classGroupId}|${s.id}`) ?? 0), 0);

  const columnTotal = (subjectId: string) =>
    data.classGroups.reduce((n, c) => n + (byCell.get(`${c.id}|${subjectId}`) ?? 0), 0);

  const ctx = React.useMemo(() => rebuildContext(data), [data]);

  /**
   * H7 -- who could actually take this class for this subject. A requirement
   * whose cell has nobody is unplaceable, and saying so here is far cheaper
   * than discovering it in the unplaced panel after generating.
   */
  const eligible = React.useCallback(
    (classGroupId: string, subjectId: string) => eligibleFor(ctx, subjectId, classGroupId),
    [ctx],
  );

  /** Periods a subject's qualified teachers can collectively deliver. */
  const subjectCapacity = (subjectId: string) =>
    data.teachers
      .filter((t) => t.active && t.subjectIds.includes(subjectId))
      .reduce((n, t) => {
        const blocked = data.unavailability.filter((u) => u.teacherId === t.id).length;
        return n + Math.min(t.maxPeriodsPerWeek, capacity - blocked);
      }, 0);

  if (data.classGroups.length === 0 || data.subjects.length === 0) {
    return (
      <Card title="Curriculum requirements">
        <EmptyState title="Add subjects and class groups first">
          The matrix is class groups down the side and subjects across the top.
        </EmptyState>
      </Card>
    );
  }

  return (
    <Card
      title="Curriculum requirements"
      description={`Periods per week. Each class has ${capacity} periods available; a red total means the class is over-subscribed, and a red cell means no active teacher is both qualified for that subject and assigned to that class.`}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            Required periods per week for each class group and subject
          </caption>
          <thead>
            <tr className="border-b border-[var(--color-line)] text-xs text-[var(--color-muted)]">
              <th scope="col" className="sticky left-0 bg-white px-4 py-2 text-left font-medium">
                Class group
              </th>
              {data.subjects.map((s) => (
                <th key={s.id} scope="col" className="px-2 py-2 text-center font-medium">
                  <span className="block font-mono">{s.code}</span>
                </th>
              ))}
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Total
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-line)]">
            {data.classGroups.map((c) => {
              const total = rowTotal(c.id);
              return (
                <tr key={c.id}>
                  <th scope="row" className="sticky left-0 bg-white px-4 py-1.5 text-left font-normal">
                    {c.name}
                  </th>
                  {data.subjects.map((s) => {
                    const value = byCell.get(`${c.id}|${s.id}`) ?? 0;
                    const unstaffed = value > 0 && eligible(c.id, s.id).length === 0;
                    return (
                      <td key={s.id} className="px-1 py-1 text-center">
                        <input
                          type="number"
                          min={0}
                          max={capacity}
                          defaultValue={value}
                          aria-label={`${c.name}, ${s.name}, periods per week${
                            unstaffed ? ' — no eligible teacher' : ''
                          }`}
                          title={
                            unstaffed
                              ? `No active teacher is both qualified for ${s.name} and assigned to ${c.name}.`
                              : undefined
                          }
                          className={cn(
                            'h-8 w-14 rounded border border-[var(--color-line)] text-center text-sm',
                            value === 0 && 'text-slate-300',
                            unstaffed && 'border-[var(--color-danger)] bg-red-50 text-[var(--color-danger)]',
                          )}
                          onBlur={(e) => {
                            // Hold the element, not the event: React releases
                            // currentTarget when the handler returns, and the
                            // restore below runs after an await.
                            const field = e.currentTarget;
                            const next = Number(field.value);
                            if (next === value || Number.isNaN(next)) return;
                            void save
                              .call({
                                classGroupId: c.id,
                                subjectId: s.id,
                                periodsPerWeek: next,
                              } as never)
                              .then((result) => {
                                // The action rejects an over-subscription;
                                // restore the previous value so the cell never
                                // shows a number that was not saved.
                                if (result === undefined) field.value = String(value);
                              });
                          }}
                        />
                      </td>
                    );
                  })}
                  <td className="px-4 py-1.5 text-right">
                    <span
                      className={cn(
                        'font-medium',
                        total > capacity && 'text-[var(--color-danger)]',
                        total === capacity && 'text-[var(--color-warn)]',
                      )}
                    >
                      {total} / {capacity}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t-2 border-[var(--color-line)] text-xs">
            <tr>
              <th scope="row" className="sticky left-0 bg-white px-4 py-2 text-left font-medium">
                Demand / teacher capacity
              </th>
              {data.subjects.map((s) => {
                const demand = columnTotal(s.id);
                const supply = subjectCapacity(s.id);
                return (
                  <td key={s.id} className="px-1 py-2 text-center">
                    {demand === 0 ? (
                      <span className="text-slate-300">—</span>
                    ) : demand > supply ? (
                      <Badge tone="danger">
                        {demand}/{supply}
                      </Badge>
                    ) : (
                      <span className="text-[var(--color-muted)]">
                        {demand}/{supply}
                      </span>
                    )}
                  </td>
                );
              })}
              <td className="px-4 py-2 text-right font-medium">
                {data.requirements.reduce((n, r) => n + r.periodsPerWeek, 0)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}
