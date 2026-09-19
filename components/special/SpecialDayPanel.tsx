'use client';

import * as React from 'react';
import type { AppData, SpecialDayDetail } from '@/lib/view';
import { specialDayGrid } from '@/lib/view';
import { buildContext } from '@/lib/domain/context';
import { idleParticipants } from '@/lib/domain/specialDay';
import { Badge, Button, Card, EmptyState, Spinner } from '@/components/ui/primitives';
import { ViolationBanner } from '@/components/shell/ViolationBanner';
import { TimetableGrid } from '@/components/timetable/TimetableGrid';
import { useAction } from '@/components/shell/useAction';
import {
  discardSpecialDayDraft,
  generateSpecialDayDraft,
  publishSpecialDay,
} from '@/app/actions/special-days';
import type { DomainContext } from '@/lib/domain/types';

/**
 * One special day: what will be taught, the generated grid, and the
 * publish decision. The grid is the ordinary TimetableGrid over a one-day
 * context, so it looks and behaves like the weekly one.
 */
export function SpecialDayPanel({
  data,
  day,
  onEdit,
}: {
  data: AppData;
  day: SpecialDayDetail;
  onEdit: () => void;
}) {
  const generate = useAction(generateSpecialDayDraft);
  const publish = useAction(publishSpecialDay);
  const discard = useAction(discardSpecialDayDraft);

  const [classGroupId, setClassGroupId] = React.useState(day.classGroupIds[0]);

  React.useEffect(() => {
    setClassGroupId(day.classGroupIds[0]);
  }, [day.id, day.classGroupIds]);

  // The one-day context this day is rendered and validated against: only the
  // people taking part, so the grid's own eligibility checks are right.
  const ctx: DomainContext = React.useMemo(
    () =>
      buildContext({
        grid: {
          teachingDays: 1,
          periodsPerDay: day.periodsPerDay,
          nonTeachingPeriods: day.nonTeachingPeriods,
        },
        teachers: data.teachers.filter((t) => day.teacherIds.includes(t.id)),
        subjects: data.subjects,
        classGroups: data.classGroups.filter((c) => day.classGroupIds.includes(c.id)),
        unavailability: [],
      }),
    [data.teachers, data.subjects, data.classGroups, day],
  );

  const assignments = day.draft?.assignments ?? day.published?.assignments ?? [];
  const isDraft = day.draft !== null;
  const blocking = day.violations.filter((v) => v.severity === 'ERROR').length;
  const idle = idleParticipants(day, assignments, ctx);

  const gridData: AppData = React.useMemo(
    () => ({ ...data, grid: specialDayGrid(day) }),
    [data, day],
  );

  return (
    <div className="space-y-3">
      <Card
        title={`${day.date}${day.label ? ` — ${day.label}` : ''}`}
        description={`${day.classGroupIds.length} class group${day.classGroupIds.length === 1 ? '' : 's'} · ${day.teacherIds.length} teacher${day.teacherIds.length === 1 ? '' : 's'} · ${day.capacity} teaching period${day.capacity === 1 ? '' : 's'}`}
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={onEdit}>
              Edit day
            </Button>
            {generate.pending ? (
              <Spinner label="Generating…" />
            ) : (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  void generate.call({ specialDayId: day.id } as never, {
                    successMessage: 'Draft generated for this day.',
                  })
                }
              >
                {isDraft ? 'Regenerate' : 'Generate'}
              </Button>
            )}
            {isDraft && (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={publish.pending || blocking > 0}
                  title={blocking > 0 ? 'Resolve every blocking violation before publishing' : undefined}
                  onClick={() =>
                    void publish.call({ specialDayId: day.id } as never, {
                      successMessage: 'Special day published.',
                    })
                  }
                >
                  Publish
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={discard.pending}
                  onClick={() => {
                    if (confirm('Discard this draft?')) {
                      void discard.call({ specialDayId: day.id } as never, {
                        successMessage: 'Draft discarded.',
                      });
                    }
                  }}
                >
                  Discard
                </Button>
              </>
            )}
          </div>
        }
      >
        <div className="space-y-3 px-4 py-3">
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
              What will be taught
            </h3>
            {day.plan.length === 0 ? (
              <p className="text-xs text-[var(--color-muted)]">
                The attending class groups have no curriculum requirements to draw on. Add requirements in
                Setup first.
              </p>
            ) : (
              <>
                <p className="mb-1.5 text-xs text-slate-400">
                  Derived from each class&apos;s curriculum, prioritising the subjects it is furthest behind
                  on in the published weekly timetable.
                </p>
                <ul className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)] text-xs">
                  {day.plan.map((item) => (
                    <li
                      key={`${item.classGroupId}-${item.subjectId}`}
                      className="flex items-center gap-2 px-3 py-1.5"
                    >
                      <span className="w-28 shrink-0 text-[var(--color-muted)]">
                        {data.classGroups.find((c) => c.id === item.classGroupId)?.name ?? item.classGroupId}
                      </span>
                      <span className="flex-1 font-medium">
                        {data.subjects.find((s) => s.id === item.subjectId)?.name ?? item.subjectId}
                      </span>
                      <Badge>{item.periods}×</Badge>
                      <span className="w-52 shrink-0 text-right text-[var(--color-muted)]">
                        {item.rationale}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {idle.length > 0 && assignments.length > 0 && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-[var(--color-warn)]">
              Coming in with nothing to teach: {idle.map((t) => t.name).join(', ')}. Either give their
              subjects periods, or take them off the day.
            </p>
          )}
        </div>
      </Card>

      {assignments.length === 0 ? (
        <Card title="Timetable">
          <EmptyState title="Not generated yet">
            Generate a draft to fill this day from the plan above, then publish it.
          </EmptyState>
        </Card>
      ) : (
        <>
          <ViolationBanner violations={day.violations} />

          {day.unplaced.length > 0 && (
            <Card title="Unplaced" description="Periods the solver could not fill on this day">
              <ul className="divide-y divide-[var(--color-line)]">
                {day.unplaced.map((u) => (
                  <li key={`${u.classGroupId}-${u.subjectId}`} className="px-4 py-2 text-xs">
                    <span className="font-medium">
                      {data.subjects.find((s) => s.id === u.subjectId)?.name ?? u.subjectId} ·{' '}
                      {data.classGroups.find((c) => c.id === u.classGroupId)?.name ?? u.classGroupId}
                    </span>
                    <p className="mt-0.5 text-[var(--color-muted)]">{u.message}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <div className="flex items-center gap-2" data-print="hide">
            <label className="text-xs text-[var(--color-muted)]">
              Class group
              <select
                className="ml-2 h-8 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm"
                value={classGroupId ?? ''}
                onChange={(e) => setClassGroupId(e.currentTarget.value)}
              >
                {day.classGroupIds.map((id) => (
                  <option key={id} value={id}>
                    {data.classGroups.find((c) => c.id === id)?.name ?? id}
                  </option>
                ))}
              </select>
            </label>
            <Button size="sm" className="ml-auto" onClick={() => window.print()}>
              Print
            </Button>
          </div>

          <div data-print="grid">
            <TimetableGrid
              data={gridData}
              assignments={assignments}
              ctx={ctx}
              view="class"
              classGroupId={classGroupId}
              teacherId={undefined}
              violations={day.violations}
              legalTargets={null}
              dragging={null}
              focusSlot={null}
              substitutions={[]}
              // Editing a special day happens by regenerating it: its plan is
              // derived, so a hand-moved cell would be silently rewritten.
              readOnly
              versionId={day.draft?.versionId ?? day.published?.versionId}
              dayHeadings={[`${day.date}${day.label ? ` — ${day.label}` : ''}`]}
              caption={`Special day ${day.date}`}
              onOpenMenu={() => {}}
              onToggleLock={() => {}}
            />
          </div>
        </>
      )}
    </div>
  );
}
