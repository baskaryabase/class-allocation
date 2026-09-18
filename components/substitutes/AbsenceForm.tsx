'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { recordAbsence } from '@/app/actions/substitutes';
import { useAction } from '@/components/shell/useAction';
import { Button, Card, Field, Input, Select } from '@/components/ui/primitives';

/** FR-24 -- mark a teacher absent for a date, for all or selected periods. */
export function AbsenceForm({ data, onDateChange }: { data: AppData; onDateChange: (date: string) => void }) {
  const record = useAction(recordAbsence);
  const [teacherId, setTeacherId] = React.useState(data.teachers.find((t) => t.active)?.id ?? '');
  const [allDay, setAllDay] = React.useState(true);
  const [periods, setPeriods] = React.useState<number[]>([]);
  const [reason, setReason] = React.useState('');

  const periodList = Array.from({ length: data.grid.periodsPerDay }, (_, i) => i + 1);

  return (
    <Card title="Record an absence" description="Cover is a date-scoped overlay; the base timetable is never changed.">
      <form
        className="space-y-3 px-4 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          void record.call(
            {
              teacherId,
              date: data.date,
              allDay,
              periods: allDay ? [] : periods,
              reason: reason || undefined,
            } as never,
            { successMessage: 'Absence recorded.' },
          );
        }}
      >
        <Field label="Date" htmlFor="absence-date" error={record.fieldErrors.date?.[0]}>
          <Input
            id="absence-date"
            type="date"
            value={data.date}
            onChange={(e) => onDateChange(e.currentTarget.value)}
            required
          />
        </Field>

        <Field label="Teacher" htmlFor="absence-teacher" error={record.fieldErrors.teacherId?.[0]}>
          <Select
            id="absence-teacher"
            value={teacherId}
            onChange={(e) => setTeacherId(e.currentTarget.value)}
            required
          >
            {data.teachers
              .filter((t) => t.active)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </Select>
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-[var(--color-muted)]">Extent</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" checked={allDay} onChange={() => setAllDay(true)} name="extent" /> Whole day
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" checked={!allDay} onChange={() => setAllDay(false)} name="extent" /> Selected
            periods
          </label>
          {!allDay && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {periodList.map((p) => {
                const on = periods.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPeriods((prev) => (on ? prev.filter((x) => x !== p) : [...prev, p].sort((a, b) => a - b)))}
                    className={
                      on
                        ? 'rounded border border-[var(--color-brand)] bg-blue-50 px-2 py-1 text-xs text-[var(--color-brand)]'
                        : 'rounded border border-[var(--color-line)] px-2 py-1 text-xs hover:bg-slate-50'
                    }
                  >
                    {data.grid.periodLabels[p - 1] ?? `P${p}`}
                  </button>
                );
              })}
            </div>
          )}
          {record.fieldErrors.periods && (
            <p className="text-xs text-[var(--color-danger)]">{record.fieldErrors.periods[0]}</p>
          )}
        </fieldset>

        <Field label="Reason (optional)" htmlFor="absence-reason">
          <Input id="absence-reason" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
        </Field>

        <Button type="submit" variant="primary" disabled={record.pending || !teacherId}>
          Record absence
        </Button>
      </form>
    </Card>
  );
}
