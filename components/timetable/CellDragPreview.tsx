'use client';

import type { AssignmentView, DomainContext } from '@/lib/domain/types';

/** The floating cell shown under the cursor or keyboard caret during a drag. */
export function CellDragPreview({
  assignment,
  ctx,
}: {
  assignment: AssignmentView;
  ctx: DomainContext;
}) {
  const subject = ctx.subjects.get(assignment.subjectId);
  const teacher = ctx.teachers.get(assignment.teacherId);
  return (
    <div className="pointer-events-none rounded border border-[var(--color-brand)] bg-white px-2 py-1 text-xs shadow-lg">
      <span className="block font-medium">{subject?.name ?? assignment.subjectId}</span>
      <span className="block text-[11px] text-[var(--color-muted)]">{teacher?.name ?? assignment.teacherId}</span>
    </div>
  );
}
