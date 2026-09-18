'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { Badge, Button, Spinner } from '@/components/ui/primitives';
import { useAction } from '@/components/shell/useAction';
import { assignSubstitute, getSubstituteCandidates, removeSubstitution } from '@/app/actions/substitutes';
import { rankSubstitutes } from '@/lib/domain/substitute';
import type { AbsenceView, AssignmentView, DomainContext, RankedSubstitute } from '@/lib/domain/types';

/**
 * FR-25 / FR-26 -- ranked candidates showing qualification, that day's load
 * and a one-click assign. The ranking is computed on the client for instant
 * display and re-fetched from the server, which is authoritative.
 */
export function SubstituteRanking({
  data,
  absence,
  assignment,
  ctx,
  currentSubstituteId,
}: {
  data: AppData;
  absence: AbsenceView;
  assignment: AssignmentView;
  ctx: DomainContext;
  currentSubstituteId: string | undefined;
}) {
  const fetchCandidates = useAction(getSubstituteCandidates);
  const assign = useAction(assignSubstitute);
  const remove = useAction(removeSubstitution);

  const local = React.useMemo(
    () =>
      rankSubstitutes(assignment, {
        absence,
        day: data.dayForDate,
        grid: data.published?.assignments ?? [],
        existingSubstitutions: data.substitutions.filter((s) => s.assignmentId !== assignment.id),
        otherAbsences: data.absences.filter((a) => a.id !== absence.id),
        ctx,
      }),
    [assignment, absence, data, ctx],
  );

  const [candidates, setCandidates] = React.useState<RankedSubstitute[]>(local);

  React.useEffect(() => {
    setCandidates(local);
    void fetchCandidates
      .call({ absenceId: absence.id, assignmentId: assignment.id } as never)
      .then((server) => {
        if (server) setCandidates(server);
      });
    // Re-fetch when the period or the date's substitutions change.
  }, [absence.id, assignment.id, data.substitutions.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (candidates.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted)]">
        Nobody is free in this period. Every other teacher is teaching, unavailable, absent or at their weekly
        maximum.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {fetchCandidates.pending && <Spinner label="Checking availability…" />}
      <ul className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)] bg-white">
        {candidates.map((c) => (
          <li key={c.teacherId} className="flex items-start gap-2 px-3 py-2 text-xs">
            <span className="flex-1">
              <span className="flex items-center gap-1.5 font-medium">
                {c.teacherName}
                {c.qualified ? <Badge tone="okay">qualified</Badge> : <Badge tone="warn">not qualified</Badge>}
                {c.teacherId === currentSubstituteId && <Badge tone="brand">assigned</Badge>}
              </span>
              <span className="mt-0.5 block text-[var(--color-muted)]">
                {c.reasons.join(' · ')} · week {c.weeklyLoad}/{c.maxPeriodsPerWeek}
              </span>
            </span>
            {c.teacherId === currentSubstituteId ? (
              <Button
                size="sm"
                variant="danger"
                disabled={remove.pending}
                onClick={() =>
                  void remove.call({ assignmentId: assignment.id, date: absence.date } as never, {
                    successMessage: 'Cover removed.',
                  })
                }
              >
                Remove
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                disabled={assign.pending}
                onClick={() =>
                  void assign.call(
                    { absenceId: absence.id, assignmentId: assignment.id, teacherId: c.teacherId } as never,
                    { successMessage: `${c.teacherName} assigned to cover.` },
                  )
                }
              >
                Assign
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
