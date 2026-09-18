import { describe, expect, it } from 'vitest';
import { diffGrids, diffSummary } from '@/lib/domain/diff';
import type { AssignmentView } from '@/lib/domain/types';

const a = (over: Partial<AssignmentView> & { id: string }): AssignmentView => ({
  classGroupId: 'c1',
  subjectId: 'math',
  teacherId: 't1',
  day: 1,
  period: 1,
  locked: false,
  ...over,
});

describe('diffGrids', () => {
  it('classifies each cell as unchanged, added, removed or changed (FR-10)', () => {
    const published = [a({ id: 'p1' }), a({ id: 'p2', period: 2 }), a({ id: 'p3', period: 3 })];
    const draft = [
      a({ id: 'd1' }), // same subject + teacher -> unchanged
      a({ id: 'd2', period: 2, teacherId: 't2' }), // changed teacher
      a({ id: 'd4', period: 4 }), // added
    ];
    const diffs = diffGrids(published, draft);
    expect(diffs.map((d) => [d.slot.period, d.kind])).toEqual([
      [1, 'unchanged'],
      [2, 'changed'],
      [3, 'removed'],
      [4, 'added'],
    ]);
    expect(diffSummary(diffs)).toEqual({ unchanged: 1, changed: 1, removed: 1, added: 1 });
  });

  it('treats a changed subject in the same slot as changed, not added', () => {
    const diffs = diffGrids([a({ id: 'p1' })], [a({ id: 'd1', subjectId: 'eng' })]);
    expect(diffs[0]!.kind).toBe('changed');
  });

  it('can be scoped to one class group', () => {
    const published = [a({ id: 'p1' }), a({ id: 'p2', classGroupId: 'c2' })];
    const draft = [a({ id: 'd1' })];
    const diffs = diffGrids(published, draft, 'c1');
    expect(diffs).toHaveLength(1);
    expect(diffs[0]!.kind).toBe('unchanged');
  });
});
