import type { AssignmentView } from './types';

/** FR-10 -- per-cell diff between the published grid and a draft. */
export type CellDiff =
  | { kind: 'unchanged'; slot: { day: number; period: number }; current: AssignmentView }
  | { kind: 'added'; slot: { day: number; period: number }; draft: AssignmentView }
  | { kind: 'removed'; slot: { day: number; period: number }; current: AssignmentView }
  | { kind: 'changed'; slot: { day: number; period: number }; current: AssignmentView; draft: AssignmentView };

export function diffGrids(
  published: AssignmentView[],
  draft: AssignmentView[],
  classGroupId?: string,
): CellDiff[] {
  const filter = (a: AssignmentView) => !classGroupId || a.classGroupId === classGroupId;
  const key = (a: AssignmentView) => `${a.classGroupId}|${a.day}|${a.period}`;
  const pub = new Map(published.filter(filter).map((a) => [key(a), a]));
  const drf = new Map(draft.filter(filter).map((a) => [key(a), a]));

  const out: CellDiff[] = [];
  for (const [k, current] of pub) {
    const d = drf.get(k);
    const slot = { day: current.day, period: current.period };
    if (!d) out.push({ kind: 'removed', slot, current });
    else if (d.subjectId === current.subjectId && d.teacherId === current.teacherId)
      out.push({ kind: 'unchanged', slot, current });
    else out.push({ kind: 'changed', slot, current, draft: d });
  }
  for (const [k, d] of drf) {
    if (!pub.has(k)) out.push({ kind: 'added', slot: { day: d.day, period: d.period }, draft: d });
  }
  return out.sort((a, b) => a.slot.day - b.slot.day || a.slot.period - b.slot.period);
}

export function diffSummary(diffs: CellDiff[]): Record<CellDiff['kind'], number> {
  const out = { unchanged: 0, added: 0, removed: 0, changed: 0 };
  for (const d of diffs) out[d.kind]++;
  return out;
}
