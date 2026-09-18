'use client';

import * as React from 'react';
import { setUnavailability } from '@/app/actions/master-data';
import { useAction } from '@/components/shell/useAction';
import { Button, Sheet } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { dayName, type TeacherView } from '@/lib/domain/types';

/**
 * FR-6 -- a clickable day x period grid with whole-day and whole-period
 * toggles. Unavailability is negative: a cell is available unless blocked
 * (TDD 6.3).
 */
export function AvailabilityGrid({
  teacher,
  grid,
  unavailability,
  onClose,
}: {
  teacher: TeacherView;
  grid: { teachingDays: number; periodsPerDay: number; periodLabels: string[] };
  unavailability: Array<{ day: number; period: number }>;
  onClose: () => void;
}) {
  const save = useAction(setUnavailability);
  const [blocked, setBlocked] = React.useState<Set<string>>(
    () => new Set(unavailability.map((u) => `${u.day}:${u.period}`)),
  );

  const days = Array.from({ length: grid.teachingDays }, (_, i) => i + 1);
  const periods = Array.from({ length: grid.periodsPerDay }, (_, i) => i + 1);

  const toggle = (day: number, period: number) =>
    setBlocked((prev) => {
      const next = new Set(prev);
      const key = `${day}:${period}`;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const toggleDay = (day: number) =>
    setBlocked((prev) => {
      const next = new Set(prev);
      const allBlocked = periods.every((p) => next.has(`${day}:${p}`));
      for (const p of periods) {
        if (allBlocked) next.delete(`${day}:${p}`);
        else next.add(`${day}:${p}`);
      }
      return next;
    });

  const togglePeriod = (period: number) =>
    setBlocked((prev) => {
      const next = new Set(prev);
      const allBlocked = days.every((d) => next.has(`${d}:${period}`));
      for (const d of days) {
        if (allBlocked) next.delete(`${d}:${period}`);
        else next.add(`${d}:${period}`);
      }
      return next;
    });

  async function commit() {
    const slots = [...blocked].map((key) => {
      const [day, period] = key.split(':').map(Number);
      return { day: day!, period: period! };
    });
    const result = await save.call({ teacherId: teacher.id, slots } as never, {
      successMessage: `Availability saved for ${teacher.name}.`,
    });
    if (result !== undefined) onClose();
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Availability — ${teacher.name}`}
      description="Click a cell to block it. Teachers are available by default; only exceptions are stored."
    >
      <table className="w-full border-collapse text-xs">
        <caption className="sr-only">
          Availability grid for {teacher.name}. Each button toggles one period.
        </caption>
        <thead>
          <tr>
            <th scope="col" className="w-20 p-1 text-left font-medium text-[var(--color-muted)]">
              Period
            </th>
            {days.map((day) => (
              <th key={day} scope="col" className="p-1 font-medium">
                <button
                  type="button"
                  className="w-full rounded px-1 py-0.5 hover:bg-slate-100"
                  onClick={() => toggleDay(day)}
                  title={`Toggle the whole of ${dayName(day)}`}
                >
                  {dayName(day).slice(0, 3)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {periods.map((period) => (
            <tr key={period}>
              <th scope="row" className="p-1 text-left font-normal text-[var(--color-muted)]">
                <button
                  type="button"
                  className="w-full rounded px-1 py-0.5 text-left hover:bg-slate-100"
                  onClick={() => togglePeriod(period)}
                  title={`Toggle period ${period} across the week`}
                >
                  {grid.periodLabels[period - 1] ?? `P${period}`}
                </button>
              </th>
              {days.map((day) => {
                const isBlocked = blocked.has(`${day}:${period}`);
                return (
                  <td key={day} className="p-0.5">
                    <button
                      type="button"
                      aria-pressed={isBlocked}
                      aria-label={`${dayName(day)} period ${period}: ${isBlocked ? 'unavailable' : 'available'}`}
                      onClick={() => toggle(day, period)}
                      className={cn(
                        'h-8 w-full rounded border text-[11px] transition-colors',
                        isBlocked
                          ? 'border-red-200 bg-red-50 text-[var(--color-danger)]'
                          : 'border-[var(--color-line)] bg-white hover:bg-slate-50',
                      )}
                    >
                      {isBlocked ? 'blocked' : ''}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-4 flex items-center gap-2">
        <Button variant="primary" onClick={commit} disabled={save.pending}>
          Save availability
        </Button>
        <Button variant="ghost" onClick={() => setBlocked(new Set())}>
          Clear all blocks
        </Button>
        <span className="ml-auto text-xs text-[var(--color-muted)]">
          {blocked.size} of {grid.teachingDays * grid.periodsPerDay} periods blocked
        </span>
      </div>
    </Sheet>
  );
}
