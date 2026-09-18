'use client';

import * as React from 'react';
import { Badge, Card } from '@/components/ui/primitives';
import { diffGrids, diffSummary } from '@/lib/domain/diff';
import { dayName, type AssignmentView } from '@/lib/domain/types';
import type { AppData } from '@/lib/view';

/**
 * FR-10 -- the draft alongside the published timetable with a per-cell diff
 * before committing. A generated timetable never silently becomes live.
 */
export function DraftDiffPanel({
  data,
  draft,
  classGroupId,
}: {
  data: AppData;
  draft: AssignmentView[];
  classGroupId: string | undefined;
}) {
  const [open, setOpen] = React.useState(false);
  const published = data.published?.assignments ?? [];
  const diffs = React.useMemo(() => diffGrids(published, draft, classGroupId), [published, draft, classGroupId]);
  const changed = diffs.filter((d) => d.kind !== 'unchanged');
  const summary = diffSummary(diffs);

  const name = (id: string, kind: 'subject' | 'teacher') =>
    kind === 'subject'
      ? (data.subjects.find((s) => s.id === id)?.code ?? id)
      : (data.teachers.find((t) => t.id === id)?.name ?? id);

  return (
    <Card
      title="Draft vs published"
      description={
        classGroupId
          ? `${data.classGroups.find((c) => c.id === classGroupId)?.name ?? 'This class'} only`
          : 'All class groups'
      }
      actions={
        <button
          type="button"
          className="text-xs text-[var(--color-brand)] underline"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {open ? 'Hide' : 'Show'} {changed.length} change{changed.length === 1 ? '' : 's'}
        </button>
      }
    >
      <div className="flex flex-wrap gap-2 px-4 py-2 text-xs">
        <Badge tone="okay">{summary.added} added</Badge>
        <Badge tone="warn">{summary.changed} changed</Badge>
        <Badge tone="danger">{summary.removed} removed</Badge>
        <Badge>{summary.unchanged} unchanged</Badge>
      </div>
      {open && changed.length > 0 && (
        <ul className="max-h-56 divide-y divide-[var(--color-line)] overflow-y-auto border-t border-[var(--color-line)] text-xs">
          {changed.map((d, i) => (
            <li key={i} className="flex items-baseline gap-2 px-4 py-1.5">
              <span className="w-28 shrink-0 text-[var(--color-muted)]">
                {dayName(d.slot.day).slice(0, 3)} P{d.slot.period}
              </span>
              <Badge tone={d.kind === 'added' ? 'okay' : d.kind === 'removed' ? 'danger' : 'warn'}>
                {d.kind}
              </Badge>
              <span className="flex-1">
                {d.kind === 'added' && (
                  <>
                    {name(d.draft.subjectId, 'subject')} with {name(d.draft.teacherId, 'teacher')}
                  </>
                )}
                {d.kind === 'removed' && (
                  <>
                    {name(d.current.subjectId, 'subject')} with {name(d.current.teacherId, 'teacher')}
                  </>
                )}
                {d.kind === 'changed' && (
                  <>
                    {name(d.current.subjectId, 'subject')}/{name(d.current.teacherId, 'teacher')} →{' '}
                    {name(d.draft.subjectId, 'subject')}/{name(d.draft.teacherId, 'teacher')}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
