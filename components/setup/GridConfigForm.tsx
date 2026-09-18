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

  React.useEffect(() => {
    setLabels((prev) => Array.from({ length: periods }, (_, i) => prev[i] ?? `P${i + 1}`));
  }, [periods]);

  return (
    <Card
      title="Grid shape"
      description="Teaching days and periods per day. Label a period Break or Lunch to mark it as non-teaching for the people reading the printed grid."
    >
      <form
        className="space-y-4 px-4 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save.call({ teachingDays: days, periodsPerDay: periods, periodLabels: labels } as never, {
            successMessage: 'Grid shape saved.',
          });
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
          <div className="flex items-end">
            <p className="pb-2 text-xs text-[var(--color-muted)]">
              {days * periods} periods per week per class group
            </p>
          </div>
        </div>

        <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
          <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">Period labels</legend>
          <div className="flex flex-wrap gap-2">
            {labels.map((label, i) => (
              <label key={i} className="text-xs text-[var(--color-muted)]">
                <span className="sr-only">Label for period {i + 1}</span>
                <Input
                  value={label}
                  className="w-24"
                  onChange={(e) => {
                    const next = [...labels];
                    next[i] = e.currentTarget.value;
                    setLabels(next);
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>

        <Button type="submit" variant="primary" disabled={save.pending}>
          Save grid shape
        </Button>
      </form>
    </Card>
  );
}
