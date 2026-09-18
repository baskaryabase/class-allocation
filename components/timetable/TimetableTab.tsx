'use client';

import * as React from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import type { AppData } from '@/lib/view';
import { rebuildContext } from '@/lib/view';
import { useUrlState } from '@/components/shell/useTabState';
import { useAction } from '@/components/shell/useAction';
import { ViolationBanner } from '@/components/shell/ViolationBanner';
import { Button, Card, EmptyState, Select, Spinner } from '@/components/ui/primitives';
import { TimetableGrid } from './TimetableGrid';
import { CellDragPreview } from './CellDragPreview';
import { UnplacedPanel } from './UnplacedPanel';
import { WorkloadSidebar } from './WorkloadSidebar';
import { DraftDiffPanel } from './DraftDiffPanel';
import { CellMenu } from './CellMenu';
import { legalTargets, validateTimetable } from '@/lib/domain/validate';
import { dayName, slotKey, type AssignmentView, type Slot, type Violation } from '@/lib/domain/types';
import {
  deleteAssignment,
  generateDraft,
  moveAssignment,
  publishDraft,
  reassignTeacher,
  setAssignmentLock,
  discardDraft,
} from '@/app/actions/timetable';
import { exportCsv } from '@/app/actions/export';
import { applySubstitutions } from '@/lib/domain/substitute';

export type ViewMode = 'class' | 'teacher';

const describeSlot = (id: string) => {
  const [day, period] = id.split(':').map(Number);
  return day && period ? `${dayName(day)} period ${period}` : id;
};

export function TimetableTab({ data, hasMasterData }: { data: AppData; hasMasterData: boolean }) {
  const { get, set } = useUrlState();
  const ctx = React.useMemo(() => rebuildContext(data), [data]);

  const view: ViewMode = get('view') === 'teacher' ? 'teacher' : 'class';
  const classGroupId = get('class') ?? data.classGroups[0]?.id;
  const teacherId = get('teacher') ?? data.teachers.find((t) => t.active)?.id;
  const showDate = get('date') !== undefined;

  const isDraft = data.draft !== null;
  const version = data.draft ?? data.published;

  // Optimistic edits: the move is applied immediately and the Server Action
  // reconciles; a rejection reverts the cell and raises a toast (TDD 9.3).
  const [optimistic, applyOptimistic] = React.useOptimistic(
    version?.assignments ?? [],
    (state: AssignmentView[], patch: { id: string; changes: Partial<AssignmentView> } | { remove: string }) =>
      'remove' in patch
        ? state.filter((a) => a.id !== patch.remove)
        : state.map((a) => (a.id === patch.id ? { ...a, ...patch.changes } : a)),
  );

  const assignments = showDate
    ? applySubstitutions(optimistic, data.substitutions)
    : optimistic;

  // Client-side validation is an optimisation only; the server is the
  // authority (NFR-2). It runs synchronously to keep feedback under 100 ms.
  const violations: Violation[] = React.useMemo(
    () => validateTimetable(assignments, ctx, data.requirements),
    [assignments, ctx, data.requirements],
  );

  const generate = useAction(generateDraft);
  const publish = useAction(publishDraft);
  const discard = useAction(discardDraft);
  const move = useAction(moveAssignment);
  const reassign = useAction(reassignTeacher);
  const remove = useAction(deleteAssignment);
  const lock = useAction(setAssignmentLock);
  const csv = useAction(exportCsv);

  /**
   * An optimistic patch is only honoured inside a transition -- React discards
   * one applied outside it, which would delay every edit to the server round
   * trip and lose the sub-100 ms feedback of NFR-1. The action is awaited
   * inside the same transition so the optimistic value survives until the
   * revalidated data arrives, and a rejection reverts the cell on its own.
   */
  const edit = React.useCallback(
    (
      patch: { id: string; changes: Partial<AssignmentView> } | { remove: string },
      run: () => Promise<unknown>,
    ) => {
      React.startTransition(async () => {
        applyOptimistic(patch);
        await run();
      });
    },
    [applyOptimistic],
  );

  const [dragging, setDragging] = React.useState<AssignmentView | null>(null);
  const [legal, setLegal] = React.useState<Set<string> | null>(null);
  const [menuFor, setMenuFor] = React.useState<AssignmentView | null>(null);
  const [focusSlot, setFocusSlot] = React.useState<Slot | null>(null);

  const describe = React.useCallback(
    (id: string | number) => {
      const a = assignments.find((x) => x.id === id);
      if (!a) return 'the assignment';
      return `${ctx.subjects.get(a.subjectId)?.name ?? a.subjectId} for ${
        ctx.classGroups.get(a.classGroupId)?.name ?? a.classGroupId
      }`;
    },
    [assignments, ctx],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    // NFR-7 -- the keyboard sensor is why @dnd-kit was chosen. It claims
    // Space alone; Enter stays free to open the cell menu.
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );

  function onDragStart(event: DragStartEvent) {
    if (showDate) return;
    const assignment = assignments.find((a) => a.id === event.active.id);
    if (!assignment) return;
    setDragging(assignment);
    // FR-17 -- compute the legal target set once, at drag start.
    setLegal(new Set(legalTargets(assignment, assignments, ctx).map(slotKey)));
  }

  function onDragEnd(event: DragEndEvent) {
    const assignment = dragging;
    setDragging(null);
    setLegal(null);
    if (!assignment || !event.over) return;

    const [day, period] = String(event.over.id).split(':').map(Number);
    if (!day || !period) return;
    if (assignment.day === day && assignment.period === period) return;

    edit({ id: assignment.id, changes: { day, period } }, () =>
      move.call({ assignmentId: assignment.id, day, period } as never),
    );
  }

  if (!hasMasterData) {
    return (
      <Card title="Timetable">
        <EmptyState
          title="Set up the school first"
          action={
            <Button variant="primary" onClick={() => set({ tab: 'setup' })}>
              Go to Setup
            </Button>
          }
        >
          A timetable needs subjects, teachers, class groups and curriculum requirements before it can be
          generated.
        </EmptyState>
      </Card>
    );
  }

  const canGenerate = data.requirements.length > 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" data-print="hide">
        <div className="flex items-center gap-1 rounded-md border border-[var(--color-line)] bg-white p-0.5">
          {(['class', 'teacher'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              onClick={() => set({ view: mode })}
              className={
                view === mode
                  ? 'rounded px-2.5 py-1 text-xs font-medium bg-slate-100'
                  : 'rounded px-2.5 py-1 text-xs text-[var(--color-muted)] hover:bg-slate-50'
              }
            >
              {mode === 'class' ? 'Class view' : 'Teacher view'}
            </button>
          ))}
        </div>

        {view === 'class' ? (
          <Select
            aria-label="Class group"
            className="w-48"
            value={classGroupId ?? ''}
            onChange={(e) => set({ class: e.currentTarget.value })}
          >
            {data.classGroups.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        ) : (
          <Select
            aria-label="Teacher"
            className="w-56"
            value={teacherId ?? ''}
            onChange={(e) => set({ teacher: e.currentTarget.value })}
          >
            {data.teachers
              .filter((t) => t.active)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </Select>
        )}

        {/* FR-27 -- picking a date shows the effective timetable for it, with
            that date's substitutions applied over the published grid. */}
        <label className="flex items-center gap-1.5 text-xs text-[var(--color-muted)]">
          <span>Effective date</span>
          <input
            type="date"
            value={get('date') ?? ''}
            onChange={(e) => set({ date: e.currentTarget.value || undefined })}
            className="h-9 rounded-md border border-[var(--color-line)] bg-white px-2 text-sm"
          />
        </label>
        {showDate && (
          <button
            type="button"
            className="text-xs text-[var(--color-brand)] underline"
            onClick={() => set({ date: undefined })}
          >
            Clear
          </button>
        )}

        <div className="ml-auto flex items-center gap-2">
          {generate.pending ? (
            <Spinner label="Generating…" />
          ) : (
            <Button
              variant="primary"
              disabled={!canGenerate}
              title={canGenerate ? undefined : 'Add at least one curriculum requirement first'}
              onClick={() =>
                void generate.call({} as never, {
                  successMessage: 'Draft generated. Review the diff, then publish.',
                })
              }
            >
              {isDraft ? 'Regenerate draft' : 'Generate draft'}
            </Button>
          )}

          {isDraft && (
            <>
              <Button
                variant="primary"
                disabled={publish.pending || violations.some((v) => v.severity === 'ERROR')}
                title={
                  violations.some((v) => v.severity === 'ERROR')
                    ? 'Resolve every blocking violation before publishing'
                    : undefined
                }
                onClick={() =>
                  void publish.call({ versionId: data.draft!.versionId } as never, {
                    successMessage: 'Draft published. It is now the live timetable.',
                  })
                }
              >
                Publish draft
              </Button>
              <Button
                variant="danger"
                disabled={discard.pending}
                onClick={() => {
                  if (confirm('Discard this draft? The published timetable is unaffected.')) {
                    void discard.call({ versionId: data.draft!.versionId } as never, {
                      successMessage: 'Draft discarded.',
                    });
                  }
                }}
              >
                Discard
              </Button>
            </>
          )}

          <Button
            disabled={!version || csv.pending}
            onClick={async () => {
              if (!version) return;
              const text = await csv.call({ versionId: version.versionId, view } as never);
              if (typeof text !== 'string') return;
              const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `timetable-${view}-${new Date().toISOString().slice(0, 10)}.csv`;
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            Export CSV
          </Button>
          <Button onClick={() => window.print()}>Print</Button>
        </div>
      </div>

      {showDate && (
        <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-[var(--color-brand)]">
          Showing the effective timetable for {get('date')}: {data.substitutions.length} substitution
          {data.substitutions.length === 1 ? '' : 's'} applied over the published grid. Editing is disabled
          while a date is selected, because a cover is an overlay, not a change to the timetable.
        </p>
      )}

      <div data-print="hide">
        <ViolationBanner
          violations={violations}
          onFocusViolation={(v) => {
            if (!v.slot) return;
            if (v.classGroupId) set({ view: 'class', class: v.classGroupId });
            else if (v.teacherId) set({ view: 'teacher', teacher: v.teacherId });
            setFocusSlot(v.slot);
          }}
        />
      </div>

      {isDraft && data.published && (
        <div data-print="hide">
          <DraftDiffPanel
            data={data}
            draft={assignments}
            classGroupId={view === 'class' ? classGroupId : undefined}
          />
        </div>
      )}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
        <DndContext
          // A stable id keeps @dnd-kit's aria-describedby ids identical on the
          // server and the client; its default counter is per-render and
          // produces a hydration mismatch on every cell.
          id="timetable-dnd"
          sensors={sensors}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          accessibility={{
            announcements: {
              onDragStart: ({ active }) => `Picked up ${describe(active.id)}. Use the arrow keys to choose a slot, then press Space to drop.`,
              onDragOver: ({ over }) => (over ? `Now over ${describeSlot(String(over.id))}.` : 'Not over a legal slot.'),
              onDragEnd: ({ over }) =>
                over ? `Dropped in ${describeSlot(String(over.id))}.` : 'Cancelled: not a legal slot.',
              onDragCancel: () => 'Cancelled. The assignment stayed where it was.',
            },
          }}
        >
          <div data-print="grid">
            <TimetableGrid
              data={data}
              assignments={assignments}
              ctx={ctx}
              view={view}
              classGroupId={classGroupId}
              teacherId={teacherId}
              violations={violations}
              legalTargets={legal}
              dragging={dragging}
              focusSlot={focusSlot}
              readOnly={showDate}
              versionId={version?.versionId}
              onOpenMenu={setMenuFor}
              onToggleLock={(a) =>
                edit({ id: a.id, changes: { locked: !a.locked } }, () =>
                  lock.call({ assignmentId: a.id, locked: !a.locked } as never),
                )
              }
              substitutions={showDate ? data.substitutions : []}
            />
          </div>
          <DragOverlay dropAnimation={null}>
            {dragging && <CellDragPreview assignment={dragging} ctx={ctx} />}
          </DragOverlay>
        </DndContext>

        <div className="space-y-3" data-print="hide">
          <UnplacedPanel data={data} />
          <WorkloadSidebar assignments={assignments} ctx={ctx} onSelect={(id) => set({ view: 'teacher', teacher: id })} />
        </div>
      </div>

      {menuFor && (
        <CellMenu
          assignment={menuFor}
          assignments={assignments}
          ctx={ctx}
          onClose={() => setMenuFor(null)}
          onReassign={(nextTeacherId) => {
            const target = menuFor;
            setMenuFor(null);
            edit({ id: target.id, changes: { teacherId: nextTeacherId } }, () =>
              reassign.call({ assignmentId: target.id, teacherId: nextTeacherId } as never),
            );
          }}
          onMove={(slot) => {
            const target = menuFor;
            setMenuFor(null);
            edit({ id: target.id, changes: slot }, () =>
              move.call({ assignmentId: target.id, ...slot } as never),
            );
          }}
          onToggleLock={() => {
            const target = menuFor;
            setMenuFor(null);
            edit({ id: target.id, changes: { locked: !target.locked } }, () =>
              lock.call({ assignmentId: target.id, locked: !target.locked } as never),
            );
          }}
          onDelete={() => {
            const target = menuFor;
            setMenuFor(null);
            edit({ remove: target.id }, () => remove.call({ assignmentId: target.id } as never));
          }}
        />
      )}
    </div>
  );
}
