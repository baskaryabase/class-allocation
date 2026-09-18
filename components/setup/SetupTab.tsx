'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { SubjectTable } from './SubjectTable';
import { TeacherTable } from './TeacherTable';
import { ClassTable } from './ClassTable';
import { RequirementMatrix } from './RequirementMatrix';
import { GridConfigForm } from './GridConfigForm';
import { Card } from '@/components/ui/primitives';

/**
 * TDD 9.5 -- with no master data this shows a guided first-run sequence
 * rather than four empty tables.
 */
export function SetupTab({ data }: { data: AppData }) {
  const steps = [
    { label: 'Add subjects', done: data.subjects.length > 0, hint: 'What the school teaches.' },
    {
      label: 'Add teachers',
      done: data.teachers.length > 0,
      hint: 'With the subjects each one is qualified to teach.',
    },
    { label: 'Add class groups', done: data.classGroups.length > 0, hint: 'The cohorts taught together.' },
    {
      label: 'Set curriculum requirements',
      done: data.requirements.length > 0,
      hint: 'How many periods a week of each subject each class needs.',
    },
  ];
  const firstRun = steps.some((s) => !s.done);
  const nextStep = steps.findIndex((s) => !s.done);

  return (
    <div className="space-y-4">
      {firstRun && (
        <Card title="First run" description="Four steps, in order. Each one unlocks the next.">
          <ol className="divide-y divide-[var(--color-line)]">
            {steps.map((step, i) => (
              <li key={step.label} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span
                  className={
                    step.done
                      ? 'flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-xs text-[var(--color-okay)]'
                      : i === nextStep
                        ? 'flex h-5 w-5 items-center justify-center rounded-full bg-blue-100 text-xs text-[var(--color-brand)]'
                        : 'flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-xs text-slate-400'
                  }
                  aria-hidden
                >
                  {step.done ? '✓' : i + 1}
                </span>
                <span className={step.done ? 'text-[var(--color-muted)] line-through' : 'font-medium'}>
                  {step.label}
                </span>
                <span className="text-xs text-[var(--color-muted)]">{step.hint}</span>
                {i === nextStep && (
                  <span className="ml-auto text-xs font-medium text-[var(--color-brand)]">Start here</span>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <SubjectTable data={data} />
        <ClassTable data={data} />
      </div>

      <TeacherTable data={data} />
      <RequirementMatrix data={data} />
      <GridConfigForm data={data} />
    </div>
  );
}
