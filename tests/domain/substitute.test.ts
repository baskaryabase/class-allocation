import { describe, expect, it } from 'vitest';
import { buildContext } from '@/lib/domain/context';
import {
  affectedAssignments,
  applySubstitutions,
  rankSubstitutes,
  substitutionConflict,
} from '@/lib/domain/substitute';
import { classGroup, subject, teacher } from '../fixtures';
import type { AbsenceView, AssignmentView, SubstitutionView } from '@/lib/domain/types';

const ctx = () =>
  buildContext({
    grid: { teachingDays: 5, periodsPerDay: 4 },
    teachers: [
      teacher('absent', ['math'], { name: 'Absent Ann' }),
      teacher('mathy', ['math'], { name: 'Mathy Mo' }),
      teacher('busy', ['math'], { name: 'Busy Bo' }),
      teacher('eng', ['eng'], { name: 'English Eve' }),
      teacher('blocked', ['math'], { name: 'Blocked Bea' }),
      teacher('full', ['math'], { name: 'Full Flo', maxPeriodsPerWeek: 1 }),
    ],
    subjects: [subject('math'), subject('eng')],
    classGroups: [classGroup('c1'), classGroup('c2')],
    unavailability: [{ teacherId: 'blocked', day: 1, period: 2 }],
  });

const grid: AssignmentView[] = [
  { id: 'a1', classGroupId: 'c1', subjectId: 'math', teacherId: 'absent', day: 1, period: 2, locked: false },
  { id: 'a2', classGroupId: 'c1', subjectId: 'math', teacherId: 'absent', day: 1, period: 3, locked: false },
  { id: 'a3', classGroupId: 'c2', subjectId: 'math', teacherId: 'busy', day: 1, period: 2, locked: false },
  { id: 'a4', classGroupId: 'c2', subjectId: 'math', teacherId: 'full', day: 3, period: 1, locked: false },
  { id: 'a5', classGroupId: 'c1', subjectId: 'eng', teacherId: 'eng', day: 1, period: 1, locked: false },
  { id: 'a6', classGroupId: 'c1', subjectId: 'math', teacherId: 'absent', day: 2, period: 1, locked: false },
];

const absence: AbsenceView = {
  id: 'ab1',
  teacherId: 'absent',
  date: '2026-09-21',
  allDay: true,
  periods: [],
};

const query = (over: Partial<Parameters<typeof rankSubstitutes>[1]> = {}) => ({
  absence,
  day: 1,
  grid,
  existingSubstitutions: [] as SubstitutionView[],
  otherAbsences: [] as AbsenceView[],
  ctx: ctx(),
  ...over,
});

describe('affectedAssignments', () => {
  it('lists that day periods only, in period order', () => {
    const affected = affectedAssignments({ absence, day: 1, grid, ctx: ctx() });
    expect(affected.map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('honours a partial-day absence', () => {
    const affected = affectedAssignments({
      absence: { ...absence, allDay: false, periods: [3] },
      day: 1,
      grid,
      ctx: ctx(),
    });
    expect(affected.map((a) => a.id)).toEqual(['a2']);
  });
});

describe('rankSubstitutes', () => {
  it('ranks qualified and free teachers above everyone else', () => {
    const ranked = rankSubstitutes(grid[0]!, query());
    expect(ranked[0]!.teacherId).toBe('mathy');
    expect(ranked[0]!.qualified).toBe(true);
  });

  it('returns unqualified candidates flagged, never hidden', () => {
    const ranked = rankSubstitutes(grid[0]!, query());
    const eve = ranked.find((r) => r.teacherId === 'eng');
    expect(eve).toBeDefined();
    expect(eve!.qualified).toBe(false);
    expect(ranked.findIndex((r) => r.teacherId === 'eng')).toBeGreaterThan(0);
  });

  it('excludes the absent teacher, teachers busy in the slot, and the blocked', () => {
    const ids = rankSubstitutes(grid[0]!, query()).map((r) => r.teacherId);
    expect(ids).not.toContain('absent'); // themselves
    expect(ids).not.toContain('busy'); // teaching c2 in that slot
    expect(ids).not.toContain('blocked'); // declared unavailable
    expect(ids).not.toContain('full'); // at weekly maximum
  });

  it('excludes a teacher who is themselves absent that day', () => {
    const ids = rankSubstitutes(
      grid[0]!,
      query({ otherAbsences: [{ ...absence, id: 'ab2', teacherId: 'mathy' }] }),
    ).map((r) => r.teacherId);
    expect(ids).not.toContain('mathy');
  });

  it('accounts for substitutions already assigned on that date', () => {
    const existing: SubstitutionView[] = [
      { id: 's1', absenceId: 'ab1', assignmentId: 'a3', substituteTeacherId: 'mathy', date: absence.date },
    ];
    const ids = rankSubstitutes(grid[0]!, query({ existingSubstitutions: existing })).map((r) => r.teacherId);
    expect(ids).not.toContain('mathy'); // now covering c2 in that same slot
  });

  it('prefers the lighter day load among qualified candidates', () => {
    const ctx2 = buildContext({
      grid: { teachingDays: 5, periodsPerDay: 4 },
      teachers: [
        teacher('absent', ['math']),
        teacher('light', ['math'], { name: 'Light' }),
        teacher('heavy', ['math'], { name: 'Heavy' }),
      ],
      subjects: [subject('math')],
      classGroups: [classGroup('c1'), classGroup('c2')],
      unavailability: [],
    });
    const g: AssignmentView[] = [
      { id: 'x1', classGroupId: 'c1', subjectId: 'math', teacherId: 'absent', day: 1, period: 2, locked: false },
      { id: 'x2', classGroupId: 'c2', subjectId: 'math', teacherId: 'heavy', day: 1, period: 1, locked: false },
      { id: 'x3', classGroupId: 'c2', subjectId: 'math', teacherId: 'heavy', day: 1, period: 3, locked: false },
    ];
    const ranked = rankSubstitutes(g[0]!, { ...query(), grid: g, ctx: ctx2 });
    expect(ranked[0]!.teacherId).toBe('light');
  });

  it('is deterministic under identical input', () => {
    expect(JSON.stringify(rankSubstitutes(grid[0]!, query()))).toBe(
      JSON.stringify(rankSubstitutes(grid[0]!, query())),
    );
  });

  it('explains each candidate', () => {
    const ranked = rankSubstitutes(grid[0]!, query());
    expect(ranked[0]!.reasons.join(' ')).toMatch(/Qualified for MATH/);
    expect(ranked[0]!.reasons.some((r) => /period/.test(r))).toBe(true);
  });
});

describe('applySubstitutions', () => {
  it('overlays without mutating the base timetable (FR-26)', () => {
    const subs: SubstitutionView[] = [
      { id: 's1', absenceId: 'ab1', assignmentId: 'a1', substituteTeacherId: 'mathy', date: absence.date },
    ];
    const effective = applySubstitutions(grid, subs);
    expect(effective.find((a) => a.id === 'a1')!.teacherId).toBe('mathy');
    expect(grid.find((a) => a.id === 'a1')!.teacherId).toBe('absent');
  });

  it('returns the same array reference when there is nothing to apply', () => {
    expect(applySubstitutions(grid, [])).toBe(grid);
  });
});

describe('substitutionConflict', () => {
  it('detects a substitute already teaching in that slot on the date', () => {
    expect(substitutionConflict(grid[0]!, 'busy', 1, grid, [])).toContain('Already teaching');
    expect(substitutionConflict(grid[0]!, 'mathy', 1, grid, [])).toBeNull();
  });
});

describe('messages and fallbacks', () => {
  it('describes a candidate without naming a missing subject or class', () => {
    const bare = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2 },
      teachers: [teacher('absent', []), teacher('free', [])],
      subjects: [],
      classGroups: [],
      unavailability: [],
    });
    const g: AssignmentView[] = [
      { id: 'z1', classGroupId: 'gone', subjectId: 'gone', teacherId: 'absent', day: 1, period: 1, locked: false },
      { id: 'z2', classGroupId: 'gone', subjectId: 'gone', teacherId: 'free', day: 1, period: 2, locked: false },
    ];
    const ranked = rankSubstitutes(g[0]!, {
      absence: { ...absence, teacherId: 'absent' },
      day: 1,
      grid: g,
      existingSubstitutions: [],
      otherAbsences: [],
      ctx: bare,
    });
    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.reasons.join(' ')).not.toContain('undefined');
    // Adjacency to their own period is recognised even with no master data.
    expect(ranked[0]!.reasons).toContain('Adjacent to their own periods');
  });

  it('counts a partial-day absence of another teacher as unavailable only for those periods', () => {
    const other: AbsenceView = { ...absence, id: 'ab3', teacherId: 'mathy', allDay: false, periods: [3] };
    const inPeriod2 = rankSubstitutes(grid[0]!, query({ otherAbsences: [other] })).map((r) => r.teacherId);
    expect(inPeriod2).toContain('mathy'); // absent in period 3 only

    const inPeriod3 = rankSubstitutes(grid[1]!, query({ otherAbsences: [other] })).map((r) => r.teacherId);
    expect(inPeriod3).not.toContain('mathy');
  });
});

describe('H7 in substitute ranking', () => {
  /** Cover is better than no cover: the restriction ranks, it does not filter. */
  const ctxWithRestriction = () =>
    buildContext({
      grid: { teachingDays: 5, periodsPerDay: 4 },
      teachers: [
        teacher('absent', ['math'], { name: 'Absent Ann' }),
        teacher('inScope', ['math'], { name: 'In Scope', classGroupIds: ['c1'] }),
        teacher('outOfScope', ['math'], { name: 'Out Of Scope', classGroupIds: ['c2'] }),
      ],
      subjects: [subject('math')],
      classGroups: [classGroup('c1'), classGroup('c2')],
      unavailability: [],
    });

  const g: AssignmentView[] = [
    { id: 'm1', classGroupId: 'c1', subjectId: 'math', teacherId: 'absent', day: 1, period: 2, locked: false },
  ];

  it('offers an out-of-scope teacher, ranked below and flagged', () => {
    const ranked = rankSubstitutes(g[0]!, {
      absence: { ...absence, teacherId: 'absent' },
      day: 1,
      grid: g,
      existingSubstitutions: [],
      otherAbsences: [],
      ctx: ctxWithRestriction(),
    });

    expect(ranked.map((r) => r.teacherId)).toEqual(['inScope', 'outOfScope']);
    expect(ranked[0]!.assignedToClass).toBe(true);
    expect(ranked[1]!.assignedToClass).toBe(false);
    expect(ranked[1]!.reasons.join(' ')).toContain('Not normally assigned to C1');
  });

  it('ranks a qualified but out-of-scope teacher above an unqualified in-scope one', () => {
    const ctx = buildContext({
      grid: { teachingDays: 5, periodsPerDay: 4 },
      teachers: [
        teacher('absent', ['math'], { name: 'Absent Ann' }),
        teacher('outOfScope', ['math'], { name: 'Out Of Scope', classGroupIds: ['c2'] }),
        teacher('inScopeUnqualified', ['art'], { name: 'In Scope Unqualified', classGroupIds: ['c1'] }),
      ],
      subjects: [subject('math'), subject('art')],
      classGroups: [classGroup('c1'), classGroup('c2')],
      unavailability: [],
    });
    const ranked = rankSubstitutes(g[0]!, {
      absence: { ...absence, teacherId: 'absent' },
      day: 1,
      grid: g,
      existingSubstitutions: [],
      otherAbsences: [],
      ctx,
    });
    expect(ranked[0]!.teacherId).toBe('outOfScope');
  });
});
