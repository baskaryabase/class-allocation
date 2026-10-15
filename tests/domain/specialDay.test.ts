import { describe, expect, it } from 'vitest';
import {
  deriveSpecialDayPlan,
  idleParticipants,
  planToRequirements,
  specialDayCapacity,
  specialDayContext,
} from '@/lib/domain/specialDay';
import { allocate } from '@/lib/domain/allocate';
import { validateTimetable } from '@/lib/domain/validate';
import { buildContext } from '@/lib/domain/context';
import { classGroup, input, requirement, subject, teacher } from '../fixtures';
import type { AbsenceView, AssignmentView, SpecialDayView } from '@/lib/domain/types';

const teachers = [
  teacher('maths', ['math'], { name: 'Maths Mo' }),
  teacher('eng', ['eng'], { name: 'English Eve' }),
  teacher('sci', ['sci'], { name: 'Science Sam' }),
  teacher('away', ['math'], { name: 'Away Al' }),
];
const subjects = [subject('math', { core: true }), subject('eng', { core: true }), subject('sci')];
const classGroups = [classGroup('c9a', 9), classGroup('c9b', 9), classGroup('c6', 6)];

const requirements = [
  requirement('c9a', 'math', 5),
  requirement('c9a', 'eng', 3),
  requirement('c9a', 'sci', 2),
  requirement('c9b', 'math', 5),
  requirement('c6', 'math', 4),
];

const saturday: SpecialDayView = {
  id: 'sd1',
  date: '2026-10-10',
  label: 'Exam revision Saturday',
  periodsPerDay: 4,
  periodLabels: ['P1', 'P2', 'Break', 'P3'],
  nonTeachingPeriods: [3],
  // Only the exam years come in, and only three of the four teachers.
  classGroupIds: ['c9a', 'c9b'],
  teacherIds: ['maths', 'eng', 'sci'],
};

const weeklyCtx = buildContext({
  grid: { teachingDays: 5, periodsPerDay: 8 },
  teachers,
  subjects,
  classGroups,
  unavailability: [],
});

const build = (over: Partial<SpecialDayView> = {}, absences: AbsenceView[] = []) =>
  specialDayContext({
    day: { ...saturday, ...over },
    teachers,
    subjects,
    classGroups,
    absences,
  });

describe('specialDayContext', () => {
  it('contains only the classes and teachers taking part', () => {
    const ctx = build();
    expect([...ctx.classGroups.keys()].sort()).toEqual(['c9a', 'c9b']);
    expect([...ctx.teachers.keys()].sort()).toEqual(['eng', 'maths', 'sci']);
    expect(ctx.qualifiedBySubject.get('math')).toEqual(new Set(['maths']));
  });

  it('is a single day with its own period shape', () => {
    const ctx = build();
    expect(ctx.grid).toEqual({ teachingDays: 1, periodsPerDay: 4, nonTeachingPeriods: [3], maxPeriodsPerDay: null });
    expect(specialDayCapacity(saturday)).toBe(3);
  });

  it('does not carry weekly unavailability over', () => {
    // A teacher who never works Wednesdays may still come in on a Saturday;
    // opting in is the signal, so the weekly pattern must not leak through.
    const partTimer = teacher('maths', ['math'], { name: 'Maths Mo' });
    const ctx = specialDayContext({
      day: saturday,
      teachers: [partTimer, ...teachers.slice(1)],
      subjects,
      classGroups,
      absences: [],
    });
    expect(ctx.unavailableByTeacher.size).toBe(0);
  });

  it('applies an absence recorded for that date, including a part-day one', () => {
    const ctx = build({}, [
      { id: 'ab1', teacherId: 'eng', date: '2026-10-10', allDay: false, periods: [2] },
      { id: 'ab2', teacherId: 'sci', date: '2026-10-10', allDay: true, periods: [] },
    ]);
    expect([...(ctx.unavailableByTeacher.get('eng') ?? [])]).toEqual(['1:2']);
    expect((ctx.unavailableByTeacher.get('sci') ?? new Set()).size).toBe(4);
  });

  it('ignores absences on other dates and for people not taking part', () => {
    const ctx = build({}, [
      { id: 'ab3', teacherId: 'eng', date: '2026-10-11', allDay: true, periods: [] },
      { id: 'ab4', teacherId: 'away', date: '2026-10-10', allDay: true, periods: [] },
    ]);
    expect(ctx.unavailableByTeacher.size).toBe(0);
  });
});

describe('deriveSpecialDayPlan', () => {
  /** 9-A is two maths periods short; 9-B has had none of its five. */
  const weekly: AssignmentView[] = [
    ...Array.from({ length: 3 }, (_, i) => ({
      id: `w${i}`,
      classGroupId: 'c9a',
      subjectId: 'math',
      teacherId: 'maths',
      day: 1,
      period: i + 1,
      locked: false,
    })),
    { id: 'w9', classGroupId: 'c9a', subjectId: 'eng', teacherId: 'eng', day: 2, period: 1, locked: false },
  ];

  it('prioritises the subjects each class is furthest behind on', () => {
    const plan = deriveSpecialDayPlan(saturday, requirements, weekly, weeklyCtx);

    const c9b = plan.filter((p) => p.classGroupId === 'c9b');
    expect(c9b).toEqual([
      { classGroupId: 'c9b', subjectId: 'math', periods: 3, rationale: '5 periods short this week' },
    ]);

    const c9a = plan.filter((p) => p.classGroupId === 'c9a');
    // maths short by 2, english by 2, science by 2 -> one each over 3 periods
    expect(c9a.reduce((n, p) => n + p.periods, 0)).toBe(3);
    expect(c9a.every((p) => p.rationale.includes('short this week'))).toBe(true);
  });

  it('fills exactly the teaching periods of the day, breaks excluded', () => {
    const plan = deriveSpecialDayPlan(saturday, requirements, [], weeklyCtx);
    for (const classGroupId of saturday.classGroupIds) {
      const total = plan.filter((p) => p.classGroupId === classGroupId).reduce((n, p) => n + p.periods, 0);
      expect(total).toBe(specialDayCapacity(saturday));
    }
  });

  it('never schedules more of a subject in one day than the class does in a week', () => {
    const long: SpecialDayView = { ...saturday, periodsPerDay: 8, nonTeachingPeriods: [], classGroupIds: ['c6'] };
    const plan = deriveSpecialDayPlan(long, requirements, [], weeklyCtx);
    const maths = plan.find((p) => p.subjectId === 'math')!;
    expect(maths.periods).toBeLessThanOrEqual(4); // c6 does 4 a week
  });

  it('skips a class with no curriculum, and a day with no teaching periods', () => {
    const noCurriculum: SpecialDayView = { ...saturday, classGroupIds: ['c9a', 'c9b'] };
    expect(deriveSpecialDayPlan(noCurriculum, [], [], weeklyCtx)).toEqual([]);

    const allBreaks: SpecialDayView = { ...saturday, nonTeachingPeriods: [1, 2, 3, 4] };
    expect(deriveSpecialDayPlan(allBreaks, requirements, [], weeklyCtx)).toEqual([]);
  });

  it('is deterministic', () => {
    const a = deriveSpecialDayPlan(saturday, requirements, weekly, weeklyCtx);
    const b = deriveSpecialDayPlan(saturday, requirements, weekly, weeklyCtx);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('marks a subject already up to date as filler rather than catch-up', () => {
    const complete: AssignmentView[] = Array.from({ length: 5 }, (_, i) => ({
      id: `f${i}`,
      classGroupId: 'c9b',
      subjectId: 'math',
      teacherId: 'maths',
      day: 1,
      period: i + 1,
      locked: false,
    }));
    const plan = deriveSpecialDayPlan({ ...saturday, classGroupIds: ['c9b'] }, requirements, complete, weeklyCtx);
    expect(plan[0]!.rationale).toBe('weekly requirement met; included to fill the day');
  });
});

describe('a special day through the ordinary solver', () => {
  it('generates a legal day for the attending classes only', () => {
    const ctx = build();
    const plan = deriveSpecialDayPlan(saturday, requirements, [], ctx);
    const result = allocate(input({ ctx, requirements: planToRequirements(plan) }));

    expect(validateTimetable(result.assignments, ctx, planToRequirements(plan)).filter((v) => v.severity === 'ERROR')).toEqual([]);
    expect(result.assignments.every((a) => a.day === 1)).toBe(true);
    // H8 -- the break period stays empty.
    expect(result.assignments.some((a) => a.period === 3)).toBe(false);
    expect(new Set(result.assignments.map((a) => a.classGroupId))).toEqual(new Set(['c9a', 'c9b']));
  });

  it('never uses a teacher who did not come in', () => {
    const ctx = build();
    const plan = deriveSpecialDayPlan(saturday, requirements, [], ctx);
    const result = allocate(input({ ctx, requirements: planToRequirements(plan) }));
    expect(result.assignments.some((a) => a.teacherId === 'away')).toBe(false);
  });

  it('reports the subject nobody present can teach', () => {
    // Science Sam stays home, so 9-A's science cannot be covered.
    const ctx = build({ teacherIds: ['maths', 'eng'] });
    const plan = [
      { classGroupId: 'c9a', subjectId: 'sci', periods: 1, rationale: 'x' },
      { classGroupId: 'c9a', subjectId: 'math', periods: 1, rationale: 'x' },
    ];
    const result = allocate(input({ ctx, requirements: planToRequirements(plan) }));
    const unplaced = result.unplaced.find((u) => u.subjectId === 'sci')!;
    expect(unplaced.reason.code).toBe('NO_QUALIFIED_TEACHER');
  });

  it('lists participants left with nothing to do', () => {
    const ctx = build();
    const plan = [{ classGroupId: 'c9a', subjectId: 'math', periods: 1, rationale: 'x' }];
    const result = allocate(input({ ctx, requirements: planToRequirements(plan) }));
    expect(idleParticipants(saturday, result.assignments, ctx).map((t) => t.name)).toEqual([
      'English Eve',
      'Science Sam',
    ]);
  });

  it('honours an absence on the day when placing', () => {
    const ctx = build({ classGroupIds: ['c9a'] }, [
      { id: 'ab1', teacherId: 'maths', date: '2026-10-10', allDay: false, periods: [1, 2] },
    ]);
    const plan = [{ classGroupId: 'c9a', subjectId: 'math', periods: 1, rationale: 'x' }];
    const result = allocate(input({ ctx, requirements: planToRequirements(plan) }));
    expect(result.assignments[0]!.period).toBe(4); // 1 and 2 blocked, 3 is a break
  });
});

describe('the plan follows who is actually coming in', () => {
  it('leaves out a subject no attending teacher can cover', () => {
    // Science Sam stays home, so 9-A's science has nobody: planning it would
    // guarantee an unplaced period on the day.
    const ctx = build({ teacherIds: ['maths', 'eng'], classGroupIds: ['c9a'] });
    const plan = deriveSpecialDayPlan(
      { ...saturday, teacherIds: ['maths', 'eng'], classGroupIds: ['c9a'] },
      requirements,
      [],
      ctx,
    );
    expect(plan.map((p) => p.subjectId).sort()).toEqual(['eng', 'math']);
    expect(plan.reduce((n, p) => n + p.periods, 0)).toBe(3);
  });

  it('respects the H7 class restriction of the teachers who came in', () => {
    const restrictedTeachers = [
      teacher('maths', ['math'], { name: 'Maths Mo', classGroupIds: ['c9b'] }),
      teacher('eng', ['eng'], { name: 'English Eve' }),
    ];
    const day: SpecialDayView = { ...saturday, classGroupIds: ['c9a'], teacherIds: ['maths', 'eng'] };
    const ctx = specialDayContext({ day, teachers: restrictedTeachers, subjects, classGroups, absences: [] });

    const plan = deriveSpecialDayPlan(day, requirements, [], ctx);
    // Maths Mo only takes 9-B, so 9-A's maths is not plannable today.
    expect(plan.every((p) => p.subjectId !== 'math')).toBe(true);
    expect(plan.some((p) => p.subjectId === 'eng')).toBe(true);
  });

  it('produces no plan when nobody present can teach the attending classes', () => {
    const ctx = build({ teacherIds: ['sci'], classGroupIds: ['c9b'] });
    const plan = deriveSpecialDayPlan(
      { ...saturday, teacherIds: ['sci'], classGroupIds: ['c9b'] },
      requirements, // c9b only needs maths, which Science Sam cannot teach
      [],
      ctx,
    );
    expect(plan).toEqual([]);
  });
});
