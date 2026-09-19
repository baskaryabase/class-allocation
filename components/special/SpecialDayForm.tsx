'use client';

import * as React from 'react';
import type { AppData, SpecialDayDetail } from '@/lib/view';
import { useAction } from '@/components/shell/useAction';
import { Button, Field, Input, Sheet } from '@/components/ui/primitives';
import { createSpecialDay, deleteSpecialDay, updateSpecialDay } from '@/app/actions/special-days';

/** Who comes in, and what shape the day is. */
export function SpecialDayForm({
  data,
  day,
  onClose,
  onSaved,
}: {
  data: AppData;
  day: SpecialDayDetail | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const create = useAction(createSpecialDay);
  const update = useAction(updateSpecialDay);
  const remove = useAction(deleteSpecialDay);
  const pending = create.pending || update.pending;
  const errors = day ? update.fieldErrors : create.fieldErrors;

  const [date, setDate] = React.useState(day?.date ?? '');
  const [label, setLabel] = React.useState(day?.label ?? '');
  const [periods, setPeriods] = React.useState(day?.periodsPerDay ?? 4);
  const [labels, setLabels] = React.useState<string[]>(day?.periodLabels ?? ['P1', 'P2', 'P3', 'P4']);
  const [free, setFree] = React.useState<number[]>(day?.nonTeachingPeriods ?? []);
  const [classGroupIds, setClassGroupIds] = React.useState<string[]>(day?.classGroupIds ?? []);
  const [teacherIds, setTeacherIds] = React.useState<string[]>(day?.teacherIds ?? []);

  React.useEffect(() => {
    setLabels((prev) => Array.from({ length: periods }, (_, i) => prev[i] ?? `P${i + 1}`));
    setFree((prev) => prev.filter((p) => p <= periods));
  }, [periods]);

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const activeTeachers = data.teachers.filter((t) => t.active);
  const teachingPeriods = periods - free.length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = {
      ...(day ? { id: day.id } : {}),
      date,
      label: label || undefined,
      periodsPerDay: periods,
      periodLabels: labels,
      nonTeachingPeriods: free,
      classGroupIds,
      teacherIds,
    };
    const saved = day
      ? await update.call(input as never, { successMessage: 'Special day updated.' })
      : await create.call(input as never, { successMessage: 'Special day added.' });
    if (saved) {
      onSaved((saved as { id: string }).id);
      onClose();
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={day ? `Edit ${day.date}` : 'Add a special day'}
      description="Only the class groups and teachers you choose take part. Weekly availability does not apply — coming in is opt-in — but an absence recorded for the date still does."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="flex flex-wrap gap-3">
          <Field label="Date" htmlFor="sd-date" error={errors.date?.[0]} className="w-44">
            <Input
              id="sd-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.currentTarget.value)}
              required
            />
          </Field>
          <Field label="Label (optional)" htmlFor="sd-label" className="flex-1 min-w-48">
            <Input
              id="sd-label"
              value={label}
              placeholder="Exam revision Saturday"
              onChange={(e) => setLabel(e.currentTarget.value)}
            />
          </Field>
          <Field label="Periods" htmlFor="sd-periods" error={errors.periodsPerDay?.[0]} className="w-28">
            <Input
              id="sd-periods"
              type="number"
              min={1}
              max={14}
              value={periods}
              onChange={(e) => setPeriods(Number(e.currentTarget.value))}
            />
          </Field>
        </div>

        <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
          <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">
            Periods ({teachingPeriods} teaching)
          </legend>
          <div className="flex flex-wrap gap-3">
            {labels.map((value, i) => {
              const period = i + 1;
              const teaching = !free.includes(period);
              return (
                <div key={i} className="w-24 space-y-1">
                  <label className="block text-xs text-[var(--color-muted)]">
                    <span className="sr-only">Label for period {period}</span>
                    <Input
                      value={value}
                      onChange={(e) => {
                        const next = [...labels];
                        next[i] = e.currentTarget.value;
                        setLabels(next);
                      }}
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-[var(--color-muted)]">
                    <input
                      type="checkbox"
                      checked={teaching}
                      aria-label={`Period ${period} is a teaching period`}
                      onChange={(e) => {
                        // Read the event before the updater runs: React
                        // releases currentTarget once the handler returns,
                        // and a state updater executes during the next
                        // render, by which time it is null.
                        const teachingNow = e.currentTarget.checked;
                        setFree((prev) =>
                          teachingNow
                            ? prev.filter((p) => p !== period)
                            : [...prev, period].sort((a, b) => a - b),
                        );
                      }}
                    />
                    Teaching
                  </label>
                </div>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
          <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">
            Class groups attending
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {data.classGroups.map((c) => (
              <label key={c.id} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={classGroupIds.includes(c.id)}
                  onChange={() => setClassGroupIds((prev) => toggle(prev, c.id))}
                />
                {c.name}
              </label>
            ))}
          </div>
          {errors.classGroupIds && (
            <p className="pt-1 text-xs text-[var(--color-danger)]">{errors.classGroupIds[0]}</p>
          )}
        </fieldset>

        <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
          <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">Teachers coming in</legend>
          <div className="mb-1.5 flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setTeacherIds(activeTeachers.map((t) => t.id))}
            >
              Select all
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setTeacherIds([])}>
              Clear
            </Button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {activeTeachers.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={teacherIds.includes(t.id)}
                  onChange={() => setTeacherIds((prev) => toggle(prev, t.id))}
                />
                {t.name}
              </label>
            ))}
          </div>
          {errors.teacherIds && (
            <p className="pt-1 text-xs text-[var(--color-danger)]">{errors.teacherIds[0]}</p>
          )}
        </fieldset>

        <div className="flex items-center gap-2">
          <Button type="submit" variant="primary" disabled={pending}>
            {day ? 'Save changes' : 'Add special day'}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {day && (
            <Button
              type="button"
              variant="danger"
              className="ml-auto"
              disabled={remove.pending}
              onClick={async () => {
                if (!confirm(`Delete the special day on ${day.date} and any timetable for it?`)) return;
                const done = await remove.call({ specialDayId: day.id } as never, {
                  successMessage: 'Special day deleted.',
                });
                if (done) onClose();
              }}
            >
              Delete this day
            </Button>
          )}
        </div>
        {day && (
          <p className="text-xs text-slate-400">
            Changing who takes part discards this day&apos;s draft, since it was generated for a different
            set of people.
          </p>
        )}
      </form>
    </Sheet>
  );
}
