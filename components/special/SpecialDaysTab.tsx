'use client';

import * as React from 'react';
import type { AppData, SpecialDayDetail } from '@/lib/view';
import { useUrlState } from '@/components/shell/useTabState';
import { Badge, Button, Card, EmptyState } from '@/components/ui/primitives';
import { SpecialDayForm } from './SpecialDayForm';
import { SpecialDayPanel } from './SpecialDayPanel';
import { dayName } from '@/lib/domain/types';

/**
 * Special days -- a one-off teaching day outside the weekly grid, such as a
 * working Saturday. Attendance is explicit on both sides: only the chosen
 * class groups come in, and only the chosen teachers.
 */
export function SpecialDaysTab({ data }: { data: AppData }) {
  const { get, set } = useUrlState();
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState<SpecialDayDetail | null>(null);

  const selectedId = get('day');
  const selected = data.specialDays.find((d) => d.id === selectedId) ?? data.specialDays[0];

  const ready = data.classGroups.length > 0 && data.teachers.some((t) => t.active);

  return (
    <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card
          title="Special days"
          description="A one-off day outside the weekly grid"
          actions={
            <Button size="sm" variant="primary" disabled={!ready} onClick={() => setCreating(true)}>
              Add a day
            </Button>
          }
        >
          {!ready ? (
            <EmptyState title="Set up the school first">
              A special day needs class groups and teachers to invite.
            </EmptyState>
          ) : data.specialDays.length === 0 ? (
            <EmptyState title="No special days">
              Add one for a working Saturday or a revision day, choose who comes in, and generate its
              timetable.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {data.specialDays.map((day) => {
                const isSelected = day.id === selected?.id;
                const errors = day.violations.filter((v) => v.severity === 'ERROR').length;
                return (
                  <li key={day.id}>
                    <button
                      type="button"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => set({ day: day.id })}
                      className={
                        isSelected
                          ? 'w-full bg-slate-50 px-4 py-2.5 text-left text-xs'
                          : 'w-full px-4 py-2.5 text-left text-xs hover:bg-slate-50'
                      }
                    >
                      <span className="flex items-center gap-2">
                        <span className="flex-1 font-medium">
                          {day.date}
                          <span className="ml-1.5 font-normal text-[var(--color-muted)]">
                            {dayName(weekdayOf(day.date))}
                          </span>
                        </span>
                        {day.published ? (
                          <Badge tone="okay">published</Badge>
                        ) : day.draft ? (
                          <Badge tone="warn">draft</Badge>
                        ) : (
                          <Badge>not generated</Badge>
                        )}
                        {errors > 0 && <Badge tone="danger">{errors}</Badge>}
                      </span>
                      <span className="mt-0.5 block text-[var(--color-muted)]">
                        {day.label ? `${day.label} · ` : ''}
                        {day.classGroupIds.length} class
                        {day.classGroupIds.length === 1 ? '' : 'es'} · {day.teacherIds.length} teacher
                        {day.teacherIds.length === 1 ? '' : 's'} · {day.capacity} teaching period
                        {day.capacity === 1 ? '' : 's'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div>
        {selected ? (
          <SpecialDayPanel data={data} day={selected} onEdit={() => setEditing(selected)} />
        ) : (
          <Card title="Special day">
            <EmptyState title="Nothing selected">
              Add a special day to generate a timetable for it.
            </EmptyState>
          </Card>
        )}
      </div>

      {(creating || editing) && (
        <SpecialDayForm
          data={data}
          day={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={(id) => set({ day: id })}
        />
      )}
    </div>
  );
}

/** 1 = Monday, matching the grid's day indices. */
function weekdayOf(isoDate: string): number {
  const jsDay = new Date(`${isoDate}T00:00:00.000Z`).getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}
