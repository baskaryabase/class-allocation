'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { updateGridConfig } from '@/app/actions/master-data';
import { useAction } from '@/components/shell/useAction';
import { Button, Card, Field, Input } from '@/components/ui/primitives';

/** FR-5 -- configure the grid shape. */
export function GridConfigForm({ data }: { data: AppData }) {
  const save = useAction(updateGridConfig);
  const [days, setDays] = React.useState(data.grid.teachingDays);
  const [periods, setPeriods] = React.useState(data.grid.periodsPerDay);
  const [labels, setLabels] = React.useState<string[]>(data.grid.periodLabels);
  const [free, setFree] = React.useState<number[]>(data.grid.nonTeachingPeriods);
  const [dailyLimit, setDailyLimit] = React.useState<string>(
    data.grid.maxPeriodsPerDay == null ? '' : String(data.grid.maxPeriodsPerDay),
  );

  React.useEffect(() => {
    setLabels((prev) => Array.from({ length: periods }, (_, i) => prev[i] ?? `P${i + 1}`));
    setFree((prev) => prev.filter((p) => p <= periods));
  }, [periods]);

  const teachingPeriods = periods - free.length;

  return (
    <Card
      title="Grid shape"
      description="Teaching days and periods per day. Label a period Break or Lunch to mark it as non-teaching for the people reading the printed grid."
    >
      <form
        className="space-y-4 px-4 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save.call(
            {
              teachingDays: days,
              periodsPerDay: periods,
              periodLabels: labels,
              nonTeachingPeriods: free,
              maxPeriodsPerDay: dailyLimit === '' ? null : Number(dailyLimit),
            } as never,
            { successMessage: 'Grid shape saved.' },
          );
        }}
      >
        <div className="flex flex-wrap gap-4">
          <Field
            label="Teaching days"
            htmlFor="teachingDays"
            error={save.fieldErrors.teachingDays?.[0]}
            className="w-40"
          >
            <Input
              id="teachingDays"
              type="number"
              min={1}
              max={7}
              value={days}
              onChange={(e) => setDays(Number(e.currentTarget.value))}
            />
          </Field>
          <Field
            label="Periods per day"
            htmlFor="periodsPerDay"
            error={save.fieldErrors.periodsPerDay?.[0]}
            className="w-40"
          >
            <Input
              id="periodsPerDay"
              type="number"
              min={1}
              max={14}
              value={periods}
              onChange={(e) => setPeriods(Number(e.currentTarget.value))}
            />
          </Field>
          <Field
            label="Max periods per teacher per day"
            htmlFor="maxPeriodsPerDay"
            error={save.fieldErrors.maxPeriodsPerDay?.[0]}
            hint="Leave blank for no limit"
            className="w-52"
          >
            <Input
              id="maxPeriodsPerDay"
              type="number"
              min={1}
              max={14}
              placeholder="No limit"
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.currentTarget.value)}
            />
          </Field>
          <div className="flex items-end">
            <p className="pb-2 text-xs text-[var(--color-muted)]">
              {days * teachingPeriods} teaching periods per week per class group
              {free.length > 0 && (
                <span className="block text-slate-400">
                  {free.length} non-teaching period{free.length === 1 ? '' : 's'} a day excluded
                </span>
              )}
            </p>
          </div>
        </div>

        <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
          <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">Periods</legend>
          <p className="pb-2 text-xs text-slate-400">
            Name each period, and untick any that carries no teaching. Break and lunch periods are left
            empty for every class group and the solver never places in them.
          </p>
          <div className="flex flex-wrap gap-3">
            {labels.map((label, i) => {
              const period = i + 1;
              const teaching = !free.includes(period);
              return (
                <div key={i} className="w-28 space-y-1">
                  <label className="block text-xs text-[var(--color-muted)]">
                    <span className="sr-only">Label for period {period}</span>
                    <Input
                      value={label}
                      className={teaching ? undefined : 'bg-slate-50 text-[var(--color-muted)]'}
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
          {save.fieldErrors.nonTeachingPeriods && (
            <p className="pt-1 text-xs text-[var(--color-danger)]">
              {save.fieldErrors.nonTeachingPeriods[0]}
            </p>
          )}
        </fieldset>

        <Button type="submit" variant="primary" disabled={save.pending}>
          Save grid shape
        </Button>
      </form>
    </Card>
  );
}
