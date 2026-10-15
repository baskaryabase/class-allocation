import { describe, expect, it } from 'vitest';
import { buildContext } from '@/lib/domain/context';
import {
  eligibleTeachers,
  hasHardViolation,
  legalTargets,
  validateTimetable,
  workloadSummary,
} from '@/lib/domain/validate';
import { classGroup, requirement, subject, teacher } from '../fixtures';
import type { AssignmentView } from '@/lib/domain/types';

const ctx = () =>
  buildContext({
    grid: { teachingDays: 2, periodsPerDay: 3 },
    teachers: [
      teacher('t1', ['math'], { name: 'Ada', maxPeriodsPerWeek: 3 }),
      teacher('t2', ['eng'], { name: 'Ben', maxPeriodsPerWeek: 3 }),
      teacher('t3', ['math', 'eng'], { name: 'Cleo', maxPeriodsPerWeek: 3 }),
    ],
    subjects: [subject('math'), subject('eng')],
    classGroups: [classGroup('c1'), classGroup('c2')],
    unavailability: [{ teacherId: 't1', day: 2, period: 1 }],
  });

const a = (over: Partial<AssignmentView> = {}): AssignmentView => ({
  id: 'a1',
  classGroupId: 'c1',
  subjectId: 'math',
  teacherId: 't1',
  day: 1,
  period: 1,
  locked: false,
  ...over,
});

const codes = (vs: ReturnType<typeof validateTimetable>) => vs.map((v) => v.code);

describe('validateTimetable', () => {
  it('returns no errors for a legal grid', () => {
    const vs = validateTimetable([a(), a({ id: 'a2', teacherId: 't2', subjectId: 'eng', period: 2 })], ctx());
    expect(vs.filter((v) => v.severity === 'ERROR')).toEqual([]);
    expect(hasHardViolation(vs)).toBe(false);
  });

  it('H1: flags an unqualified teacher', () => {
    const vs = validateTimetable([a({ teacherId: 't2' })], ctx());
    expect(codes(vs)).toContain('UNQUALIFIED');
    expect(vs.find((v) => v.code === 'UNQUALIFIED')!.message).toContain('Ben');
    expect(hasHardViolation(vs)).toBe(true);
  });

  it('H1: flags an assignment referencing an unknown teacher', () => {
    const vs = validateTimetable([a({ teacherId: 'ghost' })], ctx());
    expect(vs.find((v) => v.code === 'UNQUALIFIED')!.message).toContain('unknown teacher');
  });

  it('H2: flags a teacher assigned during declared unavailability', () => {
    const vs = validateTimetable([a({ day: 2, period: 1 })], ctx());
    expect(codes(vs)).toContain('UNAVAILABLE');
  });

  it('H3: flags a double-booked teacher and names both classes', () => {
    const vs = validateTimetable([a(), a({ id: 'a2', classGroupId: 'c2' })], ctx());
    const v = vs.find((x) => x.code === 'TEACHER_DOUBLE_BOOKED')!;
    expect(v.assignmentIds).toEqual(['a1', 'a2']);
    expect(v.message).toContain('Ada');
  });

  it('H4: flags a double-booked class', () => {
    const vs = validateTimetable([a(), a({ id: 'a2', subjectId: 'eng', teacherId: 't2' })], ctx());
    const v = vs.find((x) => x.code === 'CLASS_DOUBLE_BOOKED')!;
    expect(v.assignmentIds).toEqual(['a1', 'a2']);
    expect(v.classGroupId).toBe('c1');
  });

  it('H5: flags a teacher above their weekly maximum', () => {
    const grid = [1, 2, 3, 4].map((period) => a({ id: `a${period}`, period: ((period - 1) % 3) + 1, day: period > 3 ? 2 : 1 }));
    const vs = validateTimetable(grid, ctx());
    const v = vs.find((x) => x.code === 'OVERLOADED')!;
    expect(v.teacherId).toBe('t1');
    expect(v.message).toContain('maximum of 3');
  });

  it('H6: flags out-of-bounds coordinates', () => {
    const vs = validateTimetable([a({ day: 9 }), a({ id: 'a2', period: 0, classGroupId: 'c2' })], ctx());
    expect(vs.filter((v) => v.code === 'OUT_OF_BOUNDS')).toHaveLength(2);
  });

  it('H6: rejects non-integer coordinates', () => {
    const vs = validateTimetable([a({ period: 1.5 })], ctx());
    expect(codes(vs)).toContain('OUT_OF_BOUNDS');
  });

  it('warns on unmet requirements without blocking publication (FR-19)', () => {
    const vs = validateTimetable([a()], ctx(), [requirement('c1', 'math', 3)]);
    const v = vs.find((x) => x.code === 'REQUIREMENT_UNMET')!;
    expect(v.severity).toBe('WARNING');
    expect(v.message).toContain('1 of 3');
    expect(hasHardViolation(vs)).toBe(false);
  });

  it('warns on idle teachers', () => {
    const vs = validateTimetable([a()], ctx());
    const idle = vs.filter((x) => x.code === 'TEACHER_IDLE').map((x) => x.teacherId);
    expect(idle).toEqual(['t2', 't3']);
  });

  it('sorts errors before warnings', () => {
    const vs = validateTimetable([a({ teacherId: 't2' })], ctx(), [requirement('c1', 'math', 3)]);
    const firstWarning = vs.findIndex((v) => v.severity === 'WARNING');
    const lastError = vs.map((v) => v.severity).lastIndexOf('ERROR');
    expect(lastError).toBeLessThan(firstWarning);
  });

  it('is order-independent: shuffling the grid does not change the verdict', () => {
    const grid = [a(), a({ id: 'a2', classGroupId: 'c2' })];
    const forward = validateTimetable(grid, ctx());
    const reversed = validateTimetable([...grid].reverse(), ctx());
    expect(reversed.map((v) => v.code)).toEqual(forward.map((v) => v.code));
  });
});

describe('legalTargets', () => {
  it('excludes slots where the teacher is unavailable or the class is busy', () => {
    const grid = [a(), a({ id: 'a2', classGroupId: 'c1', subjectId: 'eng', teacherId: 't2', day: 1, period: 2 })];
    const targets = legalTargets(grid[0]!, grid, ctx());
    const keys = targets.map((t) => `${t.day}:${t.period}`);

    expect(keys).toContain('1:1'); // its own slot stays legal
    expect(keys).not.toContain('1:2'); // class already has English
    expect(keys).not.toContain('2:1'); // t1 unavailable
    expect(keys).toEqual(['1:1', '1:3', '2:2', '2:3']);
  });

  it('respects the teacher maximum only when the move would exceed it', () => {
    const grid = [a()];
    expect(legalTargets(grid[0]!, grid, ctx())).toHaveLength(5); // all but t1's blocked slot
  });
});

describe('eligibleTeachers', () => {
  it('lists qualified teachers as legal and explains the rest', () => {
    const grid = [a()];
    const result = eligibleTeachers(grid[0]!, grid, ctx());
    expect(result.map((r) => [r.name, r.legal])).toEqual([
      ['Ada', true],
      ['Ben', false],
      ['Cleo', true],
    ]);
    expect(result[1]!.reason).toContain('not qualified');
  });

  it('marks a teacher busy in that slot as ineligible', () => {
    const grid = [a(), a({ id: 'a2', classGroupId: 'c2', subjectId: 'eng', teacherId: 't3' })];
    const result = eligibleTeachers(grid[0]!, grid, ctx());
    expect(result.find((r) => r.name === 'Cleo')!.legal).toBe(false);
  });
});

describe('workloadSummary', () => {
  it('reports assigned against maximum, most utilised first', () => {
    const grid = [a(), a({ id: 'a2', period: 2 }), a({ id: 'a3', teacherId: 't3', subjectId: 'eng', period: 3 })];
    const summary = workloadSummary(grid, ctx());
    expect(summary.map((s) => [s.name, s.assigned, s.max])).toEqual([
      ['Ada', 2, 3],
      ['Cleo', 1, 3],
      ['Ben', 0, 3],
    ]);
  });
});

describe('messages for dangling references', () => {
  /**
   * The grid can outlive the master data it points at (a deleted class group,
   * a subject removed while a draft was open). Every message falls back to the
   * raw id rather than rendering "undefined" at an administrator.
   */
  it('falls back to ids when the subject or class group is unknown', () => {
    const grid = [
      a({ id: 'x1', subjectId: 'ghost-subject', classGroupId: 'ghost-class', day: 9 }),
      a({ id: 'x2', subjectId: 'ghost-subject', classGroupId: 'ghost-class', day: 1, period: 1 }),
      a({ id: 'x3', subjectId: 'ghost-subject', classGroupId: 'ghost-class', day: 1, period: 1, teacherId: 't3' }),
    ];
    const vs = validateTimetable(grid, ctx(), [
      { id: 'r1', classGroupId: 'ghost-class', subjectId: 'ghost-subject', periodsPerWeek: 9 },
    ]);

    const bounds = vs.find((v) => v.code === 'OUT_OF_BOUNDS')!;
    expect(bounds.message).toContain('ghost-subject for ghost-class');

    const clash = vs.find((v) => v.code === 'CLASS_DOUBLE_BOOKED')!;
    expect(clash.message).toContain('ghost-class');
    expect(clash.message).not.toContain('undefined');

    const unmet = vs.find((v) => v.code === 'REQUIREMENT_UNMET')!;
    expect(unmet.message).toContain('ghost-class');
  });

  it('names an unknown teacher by id in a double-booking message', () => {
    const grid = [
      a({ id: 'y1', teacherId: 'ghost-teacher' }),
      a({ id: 'y2', teacherId: 'ghost-teacher', classGroupId: 'c2' }),
    ];
    const vs = validateTimetable(grid, ctx());
    const clash = vs.find((v) => v.code === 'TEACHER_DOUBLE_BOOKED')!;
    expect(clash.message).toContain('ghost-teacher');
    // An unknown teacher has no maximum, so no OVERLOADED claim is made.
    expect(vs.some((v) => v.code === 'OVERLOADED')).toBe(false);
  });

  it('treats a teacher with a zero maximum as fully utilised without dividing by zero', () => {
    const zeroMax = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2 },
      teachers: [teacher('t0', ['math'], { maxPeriodsPerWeek: 0 })],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const summary = workloadSummary([], zeroMax);
    expect(summary[0]).toMatchObject({ assigned: 0, max: 0, utilisation: 0 });
  });
});

describe('H7 — teacher class-group restriction', () => {
  const restricted = () =>
    buildContext({
      grid: { teachingDays: 2, periodsPerDay: 3 },
      teachers: [
        teacher('t1', ['math'], { name: 'Ada', classGroupIds: ['c1'] }),
        teacher('t3', ['math', 'eng'], { name: 'Cleo' }), // unrestricted
      ],
      subjects: [subject('math'), subject('eng')],
      classGroups: [classGroup('c1'), classGroup('c2')],
      unavailability: [],
    });

  it('flags a teacher assigned to a class group outside their list', () => {
    const vs = validateTimetable([a({ classGroupId: 'c2' })], restricted());
    const v = vs.find((x) => x.code === 'NOT_ASSIGNED_TO_CLASS')!;
    expect(v.severity).toBe('ERROR');
    expect(v.message).toBe('Ada is not assigned to teach C2.');
    expect(v.classGroupId).toBe('c2');
    expect(hasHardViolation(vs)).toBe(true);
  });

  it('accepts a teacher inside their list, and any class for an unrestricted teacher', () => {
    const vs = validateTimetable(
      [a({ classGroupId: 'c1' }), a({ id: 'a2', classGroupId: 'c2', teacherId: 't3', period: 2 })],
      restricted(),
    );
    expect(vs.filter((v) => v.severity === 'ERROR')).toEqual([]);
  });

  it('excludes out-of-scope slots from a drag and explains why in the teacher list', () => {
    const ctx = restricted();
    const grid = [a({ classGroupId: 'c2', teacherId: 't3' })];
    const eligible = eligibleTeachers(grid[0]!, grid, ctx);

    const ada = eligible.find((e) => e.name === 'Ada')!;
    expect(ada.legal).toBe(false);
    expect(ada.reason).toContain('not assigned to teach C2');
    expect(eligible.find((e) => e.name === 'Cleo')!.legal).toBe(true);
  });
});

describe('H8 — non-teaching periods', () => {
  const withBreak = () =>
    buildContext({
      grid: { teachingDays: 2, periodsPerDay: 3, nonTeachingPeriods: [2] },
      teachers: [teacher('t1', ['math'], { name: 'Ada' })],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });

  it('flags an assignment placed in a break', () => {
    const vs = validateTimetable([a({ period: 2 })], withBreak());
    const v = vs.find((x) => x.code === 'NON_TEACHING_SLOT')!;
    expect(v.severity).toBe('ERROR');
    expect(v.message).toContain('period 2, which is marked as non-teaching');
    expect(hasHardViolation(vs)).toBe(true);
  });

  it('accepts the teaching periods either side of it', () => {
    const vs = validateTimetable([a({ period: 1 }), a({ id: 'a2', period: 3 })], withBreak());
    expect(vs.filter((v) => v.severity === 'ERROR')).toEqual([]);
  });

  it('excludes break slots from legal drag targets', () => {
    const ctx = withBreak();
    const grid = [a({ period: 1 })];
    const keys = legalTargets(grid[0]!, grid, ctx).map((t) => `${t.day}:${t.period}`);
    expect(keys).toEqual(['1:1', '1:3', '2:1', '2:3']);
  });
});


describe('H9 — daily teaching limit', () => {
  const capped = (cap: number | null) =>
    buildContext({
      grid: { teachingDays: 2, periodsPerDay: 4, maxPeriodsPerDay: cap },
      teachers: [teacher('t1', ['math'], { name: 'Ada' })],
      subjects: [subject('math')],
      classGroups: [classGroup('c1'), classGroup('c2'), classGroup('c3')],
      unavailability: [],
    });
  const day1 = (n: number): AssignmentView[] =>
    Array.from({ length: n }, (_, i) => a({ id: `d${i}`, classGroupId: `c${(i % 3) + 1}`, period: i + 1 }));

  it('flags a teacher over the daily limit and names the day', () => {
    const vs = validateTimetable(day1(4), capped(3));
    const v = vs.find((x) => x.code === 'OVER_DAILY_LOAD')!;
    expect(v.severity).toBe('ERROR');
    expect(v.message).toBe('Ada teaches 4 periods on Monday, above the daily limit of 3.');
    expect(v.assignmentIds).toHaveLength(4);
    expect(hasHardViolation(vs)).toBe(true);
  });

  it('accepts exactly the limit, and any load when there is no limit', () => {
    expect(validateTimetable(day1(3), capped(3)).filter((x) => x.severity === 'ERROR')).toEqual([]);
    expect(validateTimetable(day1(4), capped(null)).filter((x) => x.severity === 'ERROR')).toEqual([]);
  });

  it('counts each day separately', () => {
    const spread = [...day1(2), a({ id: 'x1', day: 2, period: 1 }), a({ id: 'x2', day: 2, period: 2, classGroupId: 'c2' })];
    expect(validateTimetable(spread, capped(2)).filter((x) => x.severity === 'ERROR')).toEqual([]);
  });
});
