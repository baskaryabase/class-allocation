'use client';

import * as React from 'react';
import { Badge, Button, Sheet } from '@/components/ui/primitives';
import { eligibleTeachers, legalTargets } from '@/lib/domain/validate';
import { dayName, type AssignmentView, type DomainContext, type Slot } from '@/lib/domain/types';

/**
 * FR-14 / FR-15 / FR-16 and the keyboard equivalent of drag and drop
 * (NFR-7): every action available by pointer is available here.
 */
export function CellMenu({
  assignment,
  assignments,
  ctx,
  onClose,
  onReassign,
  onMove,
  onToggleLock,
  onDelete,
}: {
  assignment: AssignmentView;
  assignments: AssignmentView[];
  ctx: DomainContext;
  onClose: () => void;
  onReassign: (teacherId: string) => void;
  onMove: (slot: Slot) => void;
  onToggleLock: () => void;
  onDelete: () => void;
}) {
  const subject = ctx.subjects.get(assignment.subjectId);
  const classGroup = ctx.classGroups.get(assignment.classGroupId);

  const teachers = React.useMemo(
    () => eligibleTeachers(assignment, assignments, ctx),
    [assignment, assignments, ctx],
  );
  const targets = React.useMemo(
    () => legalTargets(assignment, assignments, ctx),
    [assignment, assignments, ctx],
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={`${subject?.name ?? assignment.subjectId} — ${classGroup?.name ?? assignment.classGroupId}`}
      description={`${dayName(assignment.day)}, period ${assignment.period}${assignment.locked ? ' · locked' : ''}`}
    >
      <div className="space-y-6">
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
            Teacher
          </h3>
          <ul className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)]">
            {teachers.map((t) => (
              <li key={t.teacherId} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="flex-1">
                  {t.name}
                  {t.teacherId === assignment.teacherId && (
                    <span className="ml-2">
                      <Badge tone="brand">current</Badge>
                    </span>
                  )}
                  {!t.legal && <span className="block text-xs text-[var(--color-muted)]">{t.reason}</span>}
                </span>
                <Button
                  size="sm"
                  disabled={!t.legal || t.teacherId === assignment.teacherId || assignment.locked}
                  onClick={() => onReassign(t.teacherId)}
                >
                  Assign
                </Button>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
            Move to a legal slot
          </h3>
          {assignment.locked ? (
            <p className="text-xs text-[var(--color-muted)]">
              This assignment is locked. Unlock it before moving it.
            </p>
          ) : targets.length === 0 ? (
            <p className="text-xs text-[var(--color-muted)]">No other slot in the week is legal for this cell.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {targets.map((slot) => {
                const current = slot.day === assignment.day && slot.period === assignment.period;
                return (
                  <Button
                    key={`${slot.day}:${slot.period}`}
                    size="sm"
                    variant={current ? 'primary' : 'secondary'}
                    disabled={current}
                    onClick={() => onMove(slot)}
                  >
                    {dayName(slot.day).slice(0, 3)} P{slot.period}
                  </Button>
                );
              })}
            </div>
          )}
        </section>

        <section className="flex gap-2 border-t border-[var(--color-line)] pt-4">
          <Button onClick={onToggleLock}>{assignment.locked ? 'Unlock' : 'Lock'} this assignment</Button>
          <Button
            variant="danger"
            onClick={() => {
              if (confirm('Delete this assignment? The requirement will show as unmet.')) onDelete();
            }}
          >
            Delete
          </Button>
        </section>
      </div>
    </Sheet>
  );
}
