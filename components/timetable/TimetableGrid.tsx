'use client';

import * as React from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { cn } from '@/lib/cn';
import { dayName, slotKey, type AssignmentView, type DomainContext, type Slot, type SubstitutionView, type Violation } from '@/lib/domain/types';
import type { AppData } from '@/lib/view';
import type { ViewMode } from './TimetableTab';
import { Badge } from '@/components/ui/primitives';

/**
 * FR-21 / FR-22 -- one grid component, two data sources. A semantic <table>
 * with periods as rows and days as columns, keyboard-navigable throughout
 * (NFR-7).
 */
export function TimetableGrid({
  data,
  assignments,
  ctx,
  view,
  classGroupId,
  teacherId,
  violations,
  legalTargets,
  dragging,
  focusSlot,
  onOpenMenu,
  onToggleLock,
  substitutions,
  readOnly,
  versionId,
  dayHeadings,
  caption,
}: {
  data: AppData;
  assignments: AssignmentView[];
  ctx: DomainContext;
  view: ViewMode;
  classGroupId: string | undefined;
  teacherId: string | undefined;
  violations: Violation[];
  legalTargets: Set<string> | null;
  dragging: AssignmentView | null;
  focusSlot: Slot | null;
  onOpenMenu: (assignment: AssignmentView) => void;
  onToggleLock: (assignment: AssignmentView) => void;
  substitutions: SubstitutionView[];
  /** True while an effective date is shown: covers are overlays, not edits. */
  readOnly: boolean;
  /**
   * Published on the grid as `data-version-id`. Regenerating a draft replaces
   * every assignment id, so a caller that holds an id from the previous
   * version needs a way to tell that the swap has landed -- the E2E suite
   * waits on this rather than on a sleep.
   */
  versionId: string | undefined;
  /**
   * Column headings, when the days are not the weekly Monday..Friday -- a
   * special day is one dated column.
   */
  dayHeadings?: string[];
  /** Overrides the visible title and the table caption. */
  caption?: string;
}) {
  const days = Array.from({ length: data.grid.teachingDays }, (_, i) => i + 1);
  const periods = Array.from({ length: data.grid.periodsPerDay }, (_, i) => i + 1);

  const visible = React.useMemo(
    () =>
      view === 'class'
        ? assignments.filter((a) => a.classGroupId === classGroupId)
        : assignments.filter((a) => a.teacherId === teacherId),
    [assignments, view, classGroupId, teacherId],
  );

  const bySlot = React.useMemo(() => {
    const map = new Map<string, AssignmentView>();
    for (const a of visible) map.set(slotKey(a), a);
    return map;
  }, [visible]);

  const violationsByAssignment = React.useMemo(() => {
    const map = new Map<string, Violation[]>();
    for (const v of violations) {
      for (const id of v.assignmentIds) {
        const list = map.get(id);
        if (list) list.push(v);
        else map.set(id, [v]);
      }
    }
    return map;
  }, [violations]);

  const substituted = React.useMemo(
    () => new Map(substitutions.map((s) => [s.assignmentId, s.substituteTeacherId])),
    [substitutions],
  );

  const subject =
    view === 'class'
      ? (data.classGroups.find((c) => c.id === classGroupId)?.name ?? 'Class')
      : (data.teachers.find((t) => t.id === teacherId)?.name ?? 'Teacher');
  const title = caption ? `${subject} — ${caption}` : subject;
  const heading = (day: number) => dayHeadings?.[day - 1] ?? dayName(day);

  const blockedForTeacher = React.useMemo(
    () => (view === 'teacher' && teacherId ? (ctx.unavailableByTeacher.get(teacherId) ?? new Set<string>()) : new Set<string>()),
    [view, teacherId, ctx],
  );

  return (
    <div
      className="overflow-hidden rounded-lg border border-[var(--color-line)] bg-white shadow-sm"
      data-version-id={versionId ?? 'none'}
    >
      <span className="print-title">
        {caption ? title : `${title} — weekly timetable${data.draft ? ' (draft)' : ''}`}
      </span>
      <table className="w-full table-fixed border-collapse text-xs">
        <caption className="sr-only">
          {caption
            ? `${caption} for ${subject}. Rows are periods.`
            : `Weekly timetable for ${subject}. Rows are periods, columns are days.`}{' '}
          {readOnly
            ? 'This timetable is read-only.'
            : 'Each cell is focusable: press Space to pick up an assignment, arrow keys to move it, Space again to drop, and Enter to open the cell menu.'}
        </caption>
        <thead>
          <tr className="border-b border-[var(--color-line)] bg-slate-50 text-[var(--color-muted)]">
            <th scope="col" className="w-20 px-2 py-2 text-left font-medium">
              Period
            </th>
            {days.map((day) => (
              <th key={day} scope="col" className="px-2 py-2 text-left font-medium">
                {heading(day)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {periods.map((period) => {
            const nonTeaching = data.grid.nonTeachingPeriods.includes(period);
            return (
            <tr
              key={period}
              className={cn(
                'border-b border-[var(--color-line)] last:border-0',
                nonTeaching && 'bg-slate-50',
              )}
            >
              <th scope="row" className="px-2 py-1 text-left align-top font-normal text-[var(--color-muted)]">
                <span className="block font-medium text-[var(--color-ink)]">
                  {data.grid.periodLabels[period - 1] ?? `P${period}`}
                </span>
                {nonTeaching && <span className="block text-[10px] text-slate-400">no teaching</span>}
              </th>
              {nonTeaching ? (
                // H8 -- one spanning cell rather than empty droppables: there
                // is nothing to place here, for any class group.
                <td
                  colSpan={days.length}
                  className="border-l border-[var(--color-line)] px-2 py-2 text-[11px] text-slate-400"
                >
                  {data.grid.periodLabels[period - 1] ?? `Period ${period}`} — no teaching scheduled
                </td>
              ) : (
              days.map((day) => {
                const key = `${day}:${period}`;
                const assignment = bySlot.get(key);
                return (
                  <GridCell
                    key={key}
                    slot={{ day, period }}
                    assignment={assignment}
                    ctx={ctx}
                    violations={assignment ? (violationsByAssignment.get(assignment.id) ?? []) : []}
                    droppable={legalTargets === null || legalTargets.has(key)}
                    dragActive={dragging !== null}
                    isDragSource={dragging?.id === assignment?.id}
                    autoFocus={focusSlot?.day === day && focusSlot?.period === period}
                    teacherBlocked={blockedForTeacher.has(key)}
                    substituteTeacherId={assignment ? substituted.get(assignment.id) : undefined}
                    dayHeading={heading(day)}
                    view={view}
                    readOnly={readOnly}
                    onOpenMenu={onOpenMenu}
                    onToggleLock={onToggleLock}
                  />
                );
              })
              )}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function GridCell({
  slot,
  assignment,
  ctx,
  violations,
  droppable,
  dragActive,
  isDragSource,
  autoFocus,
  teacherBlocked,
  substituteTeacherId,
  dayHeading,
  view,
  readOnly,
  onOpenMenu,
  onToggleLock,
}: {
  slot: Slot;
  assignment: AssignmentView | undefined;
  ctx: DomainContext;
  violations: Violation[];
  droppable: boolean;
  dragActive: boolean;
  isDragSource: boolean;
  autoFocus: boolean;
  teacherBlocked: boolean;
  substituteTeacherId: string | undefined;
  dayHeading: string;
  view: ViewMode;
  readOnly: boolean;
  onOpenMenu: (assignment: AssignmentView) => void;
  onToggleLock: (assignment: AssignmentView) => void;
}) {
  const id = slotKey(slot);
  const { setNodeRef, isOver } = useDroppableCell(id, droppable);
  const hasError = violations.some((v) => v.severity === 'ERROR');

  return (
    <td
      ref={setNodeRef}
      className={cn(
        'h-16 border-l border-[var(--color-line)] p-1 align-top transition-colors',
        // FR-17 -- illegal targets are dimmed and non-droppable during a drag.
        dragActive && !droppable && 'bg-slate-100 opacity-40',
        isOver && droppable && 'bg-blue-50 ring-2 ring-inset ring-[var(--color-brand)]',
        teacherBlocked && !assignment && 'bg-[repeating-linear-gradient(45deg,#f8fafc,#f8fafc_4px,#f1f5f9_4px,#f1f5f9_8px)]',
      )}
      aria-label={`${dayHeading} period ${slot.period}`}
    >
      {assignment ? (
        <DraggableCell
          assignment={assignment}
          ctx={ctx}
          hasError={hasError}
          violations={violations}
          isDragSource={isDragSource}
          autoFocus={autoFocus}
          substituteTeacherId={substituteTeacherId}
          view={view}
          readOnly={readOnly}
          onOpenMenu={onOpenMenu}
          onToggleLock={onToggleLock}
        />
      ) : (
        <span className="block px-1 text-[11px] text-slate-300">
          {teacherBlocked ? 'unavailable' : 'free'}
        </span>
      )}
    </td>
  );
}

function useDroppableCell(id: string, enabled: boolean) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !enabled });
  return { setNodeRef, isOver };
}

function DraggableCell({
  assignment,
  ctx,
  hasError,
  violations,
  isDragSource,
  autoFocus,
  substituteTeacherId,
  view,
  readOnly,
  onOpenMenu,
  onToggleLock,
}: {
  assignment: AssignmentView;
  ctx: DomainContext;
  hasError: boolean;
  violations: Violation[];
  isDragSource: boolean;
  autoFocus: boolean;
  substituteTeacherId: string | undefined;
  view: ViewMode;
  readOnly: boolean;
  onOpenMenu: (assignment: AssignmentView) => void;
  onToggleLock: (assignment: AssignmentView) => void;
}) {
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: assignment.id,
    disabled: assignment.locked || readOnly,
  });
  const ref = React.useRef<HTMLDivElement | null>(null);
  const { onKeyDown: dndKeyDown, ...dragListeners } = listeners ?? {};

  React.useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const subject = ctx.subjects.get(assignment.subjectId);
  const teacher = ctx.teachers.get(substituteTeacherId ?? assignment.teacherId);
  const classGroup = ctx.classGroups.get(assignment.classGroupId);

  return (
    <div
      ref={(node) => {
        setNodeRef(node);
        ref.current = node;
      }}
      {...attributes}
      {...dragListeners}
      tabIndex={0}
      onKeyDown={(e) => {
        // Enter opens the cell menu: the keyboard equivalent of every
        // pointer-only affordance (NFR-7). Space belongs to @dnd-kit's
        // keyboard sensor, which is configured to claim Space alone, so its
        // handler still has to be called rather than replaced.
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (!readOnly) onOpenMenu(assignment);
          return;
        }
        dndKeyDown?.(e);
      }}
      onPointerDown={(e) => {
        // @dnd-kit's pointer sensor prevents the default mousedown, which
        // also suppresses the focus a click would normally give the cell.
        // Focus it explicitly so a pointer user can carry on by keyboard.
        ref.current?.focus();
        dragListeners.onPointerDown?.(e);
      }}
      role="button"
      aria-roledescription={
        readOnly ? 'assignment' : assignment.locked ? 'locked assignment' : 'draggable assignment'
      }
      aria-label={[
        subject?.name ?? assignment.subjectId,
        view === 'class' ? `taught by ${teacher?.name ?? assignment.teacherId}` : `for ${classGroup?.name ?? assignment.classGroupId}`,
        assignment.locked ? 'locked' : null,
        substituteTeacherId ? 'covered by a substitute' : null,
        hasError ? `violation: ${violations.find((v) => v.severity === 'ERROR')?.message}` : null,
        readOnly ? null : 'press Enter for options',
      ]
        .filter(Boolean)
        .join(', ')}
      className={cn(
        'group relative h-full rounded border bg-white px-1.5 py-1 text-left shadow-sm',
        readOnly ? 'cursor-default' : 'cursor-grab',
        hasError ? 'border-[var(--color-danger)] ring-1 ring-[var(--color-danger)]' : 'border-[var(--color-line)]',
        assignment.locked && 'cursor-default bg-slate-50',
        isDragSource && 'opacity-30',
      )}
    >
      <span
        className="absolute inset-y-0 left-0 w-1 rounded-l"
        style={{ background: subject?.colorHex ?? '#94a3b8' }}
        aria-hidden
      />
      <span className="block truncate pl-1 font-medium">{subject?.code ?? assignment.subjectId}</span>
      <span className="block truncate pl-1 text-[11px] text-[var(--color-muted)]">
        {view === 'class' ? (teacher?.name ?? assignment.teacherId) : (classGroup?.name ?? assignment.classGroupId)}
      </span>
      {substituteTeacherId && (
        <span className="absolute right-1 top-1">
          <Badge tone="brand">cover</Badge>
        </span>
      )}
      {!readOnly && (
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        title={assignment.locked ? 'Unlock this assignment' : 'Lock this assignment'}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleLock(assignment);
        }}
        className={cn(
          'absolute bottom-0.5 right-0.5 rounded px-1 text-[10px]',
          assignment.locked
            ? 'text-[var(--color-ink)]'
            : 'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100',
        )}
      >
        {assignment.locked ? 'locked' : 'lock'}
      </button>
      )}
    </div>
  );
}
