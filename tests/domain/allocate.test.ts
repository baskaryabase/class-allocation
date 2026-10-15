import { describe, expect, it } from 'vitest';
import { allocate } from '@/lib/domain/allocate';
import { validateTimetable } from '@/lib/domain/validate';
import { buildContext } from '@/lib/domain/context';
import {
  classGroup,
  input,
  requirement,
  singleSpecialistSchool,
  subject,
  teacher,
  tinySchool,
} from '../fixtures';
import { DEFAULT_WEIGHTS, type AssignmentView } from '@/lib/domain/types';

const withoutDuration = (r: ReturnType<typeof allocate>) => ({
  assignments: r.assignments,
  unplaced: r.unplaced,
  stats: { ...r.stats, durationMs: 0 },
});

describe('allocate', () => {
  it('places every required period of a feasible school', () => {
    const { ctx, requirements } = tinySchool();
    const result = allocate(input({ ctx, requirements }));

    expect(result.unplaced).toEqual([]);
    expect(result.assignments).toHaveLength(6);
    expect(result.stats.placed).toBe(6);
    expect(validateTimetable(result.assignments, ctx, requirements)).toEqual(
      // only warnings are acceptable, and a feasible school has no unmet requirement
      expect.arrayContaining([]),
    );
    expect(
      validateTimetable(result.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
    ).toEqual([]);
  });

  it('is deterministic: identical input yields byte-identical output (NFR-3)', () => {
    const a = tinySchool();
    const b = tinySchool();
    expect(JSON.stringify(withoutDuration(allocate(input(a))))).toBe(
      JSON.stringify(withoutDuration(allocate(input(b)))),
    );
  });

  it('respects locked assignments unchanged (FR-8)', () => {
    const { ctx, requirements } = tinySchool();
    const locked: AssignmentView[] = [
      { id: 'lock1', classGroupId: 'c1', subjectId: 'math', teacherId: 't1', day: 2, period: 3, locked: true },
    ];
    const result = allocate(input({ ctx, requirements, locked }));

    const kept = result.assignments.find((a) => a.id === 'lock1');
    expect(kept).toEqual(locked[0]);
    // the locked period counts towards the requirement, so only 5 are generated
    expect(result.stats.placed).toBe(5);
    expect(result.assignments).toHaveLength(6);
  });

  it('never double-books a teacher across classes', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 4 },
      teachers: [teacher('t1', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1'), classGroup('c2')],
      unavailability: [],
    });
    const requirements = [requirement('c1', 'math', 2), requirement('c2', 'math', 2)];
    const result = allocate(input({ ctx, requirements }));

    const slots = result.assignments.map((a) => `${a.day}:${a.period}`);
    expect(new Set(slots).size).toBe(slots.length);
    expect(result.unplaced).toEqual([]);
  });

  it('honours maxPeriodsPerWeek and reports capacity exhaustion', () => {
    const ctx = buildContext({
      grid: { teachingDays: 2, periodsPerDay: 4 },
      teachers: [teacher('t1', ['math'], { maxPeriodsPerWeek: 2 })],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 5)] }));

    expect(result.assignments).toHaveLength(2);
    expect(result.unplaced).toHaveLength(1);
    expect(result.unplaced[0]).toMatchObject({
      classGroupId: 'c1',
      subjectId: 'math',
      periodsMissing: 3,
      reason: { code: 'ALL_QUALIFIED_AT_CAPACITY', teacherIds: ['t1'] },
    });
    expect(result.unplaced[0]!.message).toContain('weekly maximum');
  });

  it('diagnoses a subject with no qualified teacher', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 3 },
      teachers: [teacher('t1', ['math'])],
      subjects: [subject('math'), subject('music')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'music', 1)] }));

    expect(result.assignments).toEqual([]);
    expect(result.unplaced[0]!.reason).toEqual({ code: 'NO_QUALIFIED_TEACHER', subjectId: 'music' });
    expect(result.unplaced[0]!.message).toContain('qualified');
  });

  it('diagnoses a class whose requirements exceed the available periods', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2 },
      teachers: [teacher('t1', ['math']), teacher('t2', ['eng'])],
      subjects: [subject('math'), subject('eng')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(
      input({ ctx, requirements: [requirement('c1', 'math', 2), requirement('c1', 'eng', 2)] }),
    );

    expect(result.assignments).toHaveLength(2);
    expect(result.unplaced).toHaveLength(1);
    expect(result.unplaced[0]!.reason.code).toBe('NO_FREE_SLOT_FOR_CLASS');
  });

  it('diagnoses the single specialist who is unavailable when the class is free', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2 },
      teachers: [teacher('phys', ['physics'])],
      subjects: [subject('physics')],
      classGroups: [classGroup('c1')],
      unavailability: [
        { teacherId: 'phys', day: 1, period: 1 },
        { teacherId: 'phys', day: 1, period: 2 },
      ],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'physics', 1)] }));

    expect(result.unplaced[0]!.reason).toMatchObject({
      code: 'ALL_QUALIFIED_UNAVAILABLE',
      subjectId: 'physics',
    });
  });

  it('places the single specialist around their unavailability', () => {
    const { ctx } = singleSpecialistSchool();
    const requirements = [
      requirement('c1', 'physics', 1),
      requirement('c2', 'physics', 1),
      requirement('c3', 'physics', 1),
      requirement('c1', 'math', 2),
      requirement('c2', 'math', 2),
      requirement('c3', 'eng', 1),
    ];
    const result = allocate(input({ ctx, requirements }));

    const physics = result.assignments.filter((a) => a.subjectId === 'physics');
    expect(physics).toHaveLength(3);
    // day 1 is entirely blocked for the only physics teacher
    expect(physics.every((a) => a.day === 2)).toBe(true);
    expect(
      validateTimetable(result.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
    ).toEqual([]);
  });

  it('never aborts: two classes competing for a sole specialist still return a result', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2 },
      teachers: [teacher('solo', ['music'])],
      subjects: [subject('music')],
      classGroups: [classGroup('c1'), classGroup('c2'), classGroup('c3')],
      unavailability: [],
    });
    const result = allocate(
      input({
        ctx,
        requirements: [
          requirement('c1', 'music', 2),
          requirement('c2', 'music', 2),
          requirement('c3', 'music', 2),
        ],
      }),
    );

    expect(result.assignments).toHaveLength(2);
    expect(result.unplaced.reduce((n, u) => n + u.periodsMissing, 0)).toBe(4);
  });

  it('prefers teacher continuity for a class subject (S1)', () => {
    const ctx = buildContext({
      grid: { teachingDays: 2, periodsPerDay: 3 },
      teachers: [teacher('t1', ['math']), teacher('t2', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 4)] }));

    const teachers = new Set(result.assignments.map((a) => a.teacherId));
    expect(teachers.size).toBe(1);
  });

  it('spreads a subject across days rather than stacking it (S3)', () => {
    const ctx = buildContext({
      grid: { teachingDays: 3, periodsPerDay: 3 },
      teachers: [teacher('t1', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    // S6 is switched off here so S3 is what is being measured: with it on, the
    // school's bell-pair preference deliberately wins over spreading.
    const result = allocate(
      input({ ctx, requirements: [requirement('c1', 'math', 3)], weights: { ...DEFAULT_WEIGHTS, pair: 0 } }),
    );

    expect(new Set(result.assignments.map((a) => a.day)).size).toBe(3);
  });

  it('reports every teacher at capacity across the whole school', () => {
    const ctx = buildContext({
      grid: { teachingDays: 2, periodsPerDay: 3 },
      teachers: [
        teacher('t1', ['math'], { maxPeriodsPerWeek: 1 }),
        teacher('t2', ['math'], { maxPeriodsPerWeek: 1 }),
      ],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 4)] }));

    expect(result.assignments).toHaveLength(2);
    expect(result.unplaced[0]!.reason).toEqual({
      code: 'ALL_QUALIFIED_AT_CAPACITY',
      teacherIds: ['t1', 't2'],
    });
  });

  it('skips inactive teachers entirely', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2 },
      teachers: [teacher('gone', ['math'], { active: false })],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 1)] }));
    expect(result.unplaced[0]!.reason.code).toBe('NO_QUALIFIED_TEACHER');
  });

  it('counts work items independently of what it could place', () => {
    const { ctx, requirements } = tinySchool();
    const result = allocate(input({ ctx, requirements }));
    const totalRequired = requirements.reduce((n, r) => n + r.periodsPerWeek, 0);
    expect(result.stats.workItems).toBe(totalRequired);
    expect(result.stats.placed + result.unplaced.reduce((n, u) => n + u.periodsMissing, 0)).toBe(
      totalRequired,
    );
  });
});

describe('backtracking', () => {
  /**
   * A swap the greedy pass cannot see. `rare` is the only teacher for its
   * subject and cannot teach period 3; AA needs it once and ZZ needs it once,
   * but ZZ's two filler periods can only go in periods 2 and 3, so ZZ's rare
   * period must be period 1. Ordering reaches AA first, AA takes period 1,
   * and ZZ is then stuck -- unless the solver moves AA aside, which it can,
   * because AA still has period 2 available.
   */
  function swappableSchool() {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 3 },
      teachers: [teacher('rare', ['rare']), teacher('fill', ['filler'])],
      subjects: [
        // Codes drive the deterministic tie-break, so they are chosen to fix
        // the order this scenario depends on.
        subject('filler', { code: 'A-FILL' }),
        subject('rare', { code: 'B-RARE', core: true }),
      ],
      classGroups: [classGroup('aa'), classGroup('zz')],
      unavailability: [
        { teacherId: 'rare', day: 1, period: 3 },
        { teacherId: 'fill', day: 1, period: 1 },
      ],
    });
    return {
      ctx,
      requirements: [
        requirement('zz', 'filler', 2),
        requirement('zz', 'rare', 1),
        requirement('aa', 'rare', 1),
      ],
    };
  }

  /**
   * Three periods, two classes, three teachers of one subject each: a Latin
   * square. Every order of the work items strands one cell, so no amount of
   * re-ordering solves it -- the solver has to move one of the failing
   * class's own periods aside and re-place it.
   */
  function latinSquareSchool() {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 4, nonTeachingPeriods: [3] },
      teachers: [
        teacher('ada', ['math'], { name: 'Ada' }),
        teacher('clara', ['eng'], { name: 'Clara' }),
        teacher('femi', ['bio'], { name: 'Femi' }),
      ],
      subjects: [
        subject('math', { core: true }),
        subject('eng', { core: true }),
        subject('bio', { core: true }),
      ],
      classGroups: [classGroup('c9a', 9), classGroup('c9b', 9)],
      unavailability: [],
    });
    const requirements = ['c9a', 'c9b'].flatMap((c) =>
      ['eng', 'math', 'bio'].map((s) => requirement(c, s, 1)),
    );
    return { ctx, requirements };
  }

  it('solves a Latin-square day, which a single greedy pass cannot', () => {
    const { ctx, requirements } = latinSquareSchool();

    // The default order strands a cell: this is the case that motivated both
    // restarts and backjumping.
    const result = allocate(input({ ctx, requirements }));
    expect(result.stats.placed).toBe(6);
    expect(result.unplaced).toEqual([]);
    expect(
      validateTimetable(result.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
    ).toEqual([]);
    // It took more than the first pass to get there.
    expect(result.stats.attempts + result.stats.backtracks).toBeGreaterThan(1);
  });

  it('finds a placement a single greedy pass misses', () => {
    const { ctx, requirements } = swappableSchool();
    const result = allocate(input({ ctx, requirements }));

    expect(result.stats.placed).toBe(4);
    expect(result.unplaced).toEqual([]);
    expect(
      validateTimetable(result.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
    ).toEqual([]);
  });

  it('stops re-ordering once everything is placed', () => {
    const { ctx, requirements } = tinySchool();
    expect(allocate(input({ ctx, requirements })).stats.attempts).toBe(1);
  });

  it('declines a swap that would only move the problem to another class', () => {
    // `solo` is available in a single slot of the week, so freeing it for one
    // class strands the other. Trading one unplaced period for another is no
    // gain, and the solver must not spend its budget doing it.
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 3 },
      teachers: [teacher('solo', ['rare']), teacher('common', ['filler'])],
      subjects: [subject('rare'), subject('filler')],
      classGroups: [classGroup('c1'), classGroup('c2')],
      unavailability: [
        { teacherId: 'solo', day: 1, period: 2 },
        { teacherId: 'solo', day: 1, period: 3 },
      ],
    });
    const requirements = [
      requirement('c1', 'rare', 1),
      requirement('c2', 'rare', 1),
      requirement('c1', 'filler', 2),
      requirement('c2', 'filler', 2),
    ];

    const result = allocate(input({ ctx, requirements }));
    expect(result.stats.backtracks).toBe(0);
    expect(result.assignments.filter((a) => a.subjectId === 'rare')).toHaveLength(1);
    // And it says which blocker is structural and which is a search failure.
    expect(result.unplaced.map((u) => u.reason.code).sort()).toEqual([
      'ALL_QUALIFIED_UNAVAILABLE',
      'SEARCH_EXHAUSTED',
    ]);
  });

  it('never exceeds its backtrack budget', () => {
    const { ctx, requirements } = swappableSchool();
    for (const maxBacktracks of [0, 1, 200]) {
      const result = allocate(input({ ctx, requirements, limits: { maxBacktracks, maxUnwind: 8 } }));
      expect(result.stats.backtracks).toBeLessThanOrEqual(maxBacktracks);
      expect(
        validateTimetable(result.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
      ).toEqual([]);
    }
  });

  it('a search that backtracks stays deterministic', () => {
    const a = swappableSchool();
    const b = swappableSchool();
    const first = allocate(input(a));
    const second = allocate(input(b));
    expect(JSON.stringify(second.assignments)).toBe(JSON.stringify(first.assignments));
    expect(second.stats.backtracks).toBe(first.stats.backtracks);
  });

  it('never unwinds a locked assignment, even when ids would collide', () => {
    const { ctx, requirements } = swappableSchool();
    const first = allocate(input({ ctx, requirements }));
    // Feed the first run's own output back as locked: its ids are exactly the
    // ids the second run would generate for the same work items.
    const locked = first.assignments.map((a) => ({ ...a, locked: true }));

    const second = allocate(input({ ctx, requirements, locked }));
    for (const l of locked) {
      expect(second.assignments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: l.id, day: l.day, period: l.period, teacherId: l.teacherId }),
        ]),
      );
    }
    expect(new Set(second.assignments.map((a) => a.id)).size).toBe(second.assignments.length);
  });

  it('respects a tight maxUnwind', () => {
    const { ctx, requirements } = swappableSchool();
    const result = allocate(input({ ctx, requirements, limits: { maxBacktracks: 20, maxUnwind: 1 } }));
    expect(result.stats.placed).toBe(4);
    expect(
      validateTimetable(result.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
    ).toEqual([]);
  });
});

describe('H7 — teacher class-group restriction', () => {
  /** Two qualified maths teachers; only one of them takes Grade 7-B. */
  function restrictedSchool() {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 4 },
      teachers: [
        teacher('junior', ['math'], { name: 'Junior', classGroupIds: ['c6'] }),
        teacher('senior', ['math'], { name: 'Senior', classGroupIds: ['c9'] }),
        teacher('anyone', ['eng'], { name: 'Anyone' }), // unrestricted
      ],
      subjects: [subject('math'), subject('eng')],
      classGroups: [classGroup('c6', 6), classGroup('c9', 9)],
      unavailability: [],
    });
    return { ctx };
  }

  it('assigns each class only the teacher allowed to take it', () => {
    const { ctx } = restrictedSchool();
    const requirements = [requirement('c6', 'math', 2), requirement('c9', 'math', 2)];
    const result = allocate(input({ ctx, requirements }));

    expect(result.unplaced).toEqual([]);
    for (const a of result.assignments) {
      expect(a.teacherId).toBe(a.classGroupId === 'c6' ? 'junior' : 'senior');
    }
  });

  it('treats an empty class list as no restriction', () => {
    const { ctx } = restrictedSchool();
    const requirements = [requirement('c6', 'eng', 1), requirement('c9', 'eng', 1)];
    const result = allocate(input({ ctx, requirements }));

    expect(result.unplaced).toEqual([]);
    expect(result.assignments.every((a) => a.teacherId === 'anyone')).toBe(true);
  });

  it('diagnoses a class no qualified teacher is assigned to, distinctly from having no teacher at all', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 4 },
      teachers: [teacher('junior', ['math'], { name: 'Junior', classGroupIds: ['c6'] })],
      subjects: [subject('math'), subject('music')],
      classGroups: [classGroup('c6', 6), classGroup('c9', 9)],
      unavailability: [],
    });
    const result = allocate(
      input({ ctx, requirements: [requirement('c9', 'math', 1), requirement('c9', 'music', 1)] }),
    );

    const math = result.unplaced.find((u) => u.subjectId === 'math')!;
    expect(math.reason).toEqual({ code: 'NO_TEACHER_FOR_CLASS', subjectId: 'math', classGroupId: 'c9' });
    expect(math.message).toContain('none of them is assigned to C9');

    // The subject nobody teaches at all keeps its own, different diagnosis.
    const music = result.unplaced.find((u) => u.subjectId === 'music')!;
    expect(music.reason.code).toBe('NO_QUALIFIED_TEACHER');
  });

  it('never places a restricted teacher with a class outside their list', () => {
    const { ctx } = restrictedSchool();
    const requirements = [
      requirement('c6', 'math', 4),
      requirement('c9', 'math', 4),
      requirement('c6', 'eng', 0 + 1),
    ];
    const result = allocate(input({ ctx, requirements }));

    for (const a of result.assignments) {
      const allowed = ctx.teachers.get(a.teacherId)!.classGroupIds;
      if (allowed.length > 0) expect(allowed).toContain(a.classGroupId);
    }
    expect(
      validateTimetable(result.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
    ).toEqual([]);
  });

  it('orders by the teachers eligible for that class, not merely the qualified', () => {
    // `only` is the single teacher who can take c-tight; `pool` covers the
    // other class. The constrained item must be placed before the free-for-all
    // one, or the sole teacher's slots are gone by the time it is reached.
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2 },
      teachers: [
        teacher('only', ['math'], { classGroupIds: ['tight'] }),
        teacher('pool1', ['math']),
        teacher('pool2', ['math']),
      ],
      subjects: [subject('math')],
      classGroups: [classGroup('tight'), classGroup('open')],
      unavailability: [],
    });
    const requirements = [requirement('tight', 'math', 2), requirement('open', 'math', 2)];
    const result = allocate(input({ ctx, requirements }));

    expect(result.unplaced).toEqual([]);
    expect(result.assignments.filter((a) => a.classGroupId === 'tight')).toHaveLength(2);
  });
});

describe('H8 — non-teaching periods', () => {
  it('leaves break periods empty and places around them', () => {
    const ctx = buildContext({
      grid: { teachingDays: 2, periodsPerDay: 3, nonTeachingPeriods: [2] },
      teachers: [teacher('t1', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 4)] }));

    expect(result.assignments).toHaveLength(4);
    expect(result.assignments.some((a) => a.period === 2)).toBe(false);
    expect(result.unplaced).toEqual([]);
  });

  it('counts only teaching periods as capacity when reporting a full class', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 4, nonTeachingPeriods: [2, 3] },
      teachers: [teacher('t1', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 4)] }));

    expect(result.assignments).toHaveLength(2); // periods 1 and 4 only
    expect(result.unplaced[0]!.reason.code).toBe('NO_FREE_SLOT_FOR_CLASS');
    expect(result.unplaced[0]!.periodsMissing).toBe(2);
  });

  it('reports a grid with no teaching periods at all', () => {
    const ctx = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 2, nonTeachingPeriods: [1, 2] },
      teachers: [teacher('t1', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 1)] }));
    expect(result.assignments).toEqual([]);
    expect(result.unplaced[0]!.reason.code).toBe('NO_FREE_SLOT_FOR_CLASS');
  });
});


describe('H9 — daily teaching limit', () => {
  const school = (maxPeriodsPerDay: number | null, teachers = [teacher('t1', ['math'])]) =>
    buildContext({
      grid: { teachingDays: 3, periodsPerDay: 6, maxPeriodsPerDay },
      teachers,
      subjects: [subject('math')],
      classGroups: [classGroup('c1'), classGroup('c2'), classGroup('c3')],
      unavailability: [],
    });

  it('never gives a teacher more than the limit on one day', () => {
    const ctx = school(4);
    const requirements = [requirement('c1', 'math', 6), requirement('c2', 'math', 6)];
    const result = allocate(input({ ctx, requirements }));

    const perDay = new Map<number, number>();
    for (const a of result.assignments) perDay.set(a.day, (perDay.get(a.day) ?? 0) + 1);
    for (const n of perDay.values()) expect(n).toBeLessThanOrEqual(4);
    // 3 days x 4 = 12 periods is exactly what the one teacher can give.
    expect(result.assignments).toHaveLength(12);
    expect(result.unplaced).toEqual([]);
  });

  it('is unconstrained when no limit is set, and bites when one is', () => {
    // Only day 1 is usable, so the whole load has to land on it.
    const oneDay = (cap: number | null) =>
      buildContext({
        grid: { teachingDays: 3, periodsPerDay: 6, maxPeriodsPerDay: cap },
        teachers: [teacher('t1', ['math'])],
        subjects: [subject('math')],
        classGroups: [classGroup('c1'), classGroup('c2')],
        unavailability: [2, 3].flatMap((day) =>
          [1, 2, 3, 4, 5, 6].map((period) => ({ teacherId: 't1', day, period })),
        ),
      });
    const requirements = [requirement('c1', 'math', 3), requirement('c2', 'math', 3)];

    expect(allocate(input({ ctx: oneDay(null), requirements })).assignments).toHaveLength(6);
    const capped = allocate(input({ ctx: oneDay(4), requirements }));
    expect(capped.assignments).toHaveLength(4);
    expect(capped.unplaced[0]!.reason.code).toBe('ALL_QUALIFIED_AT_DAILY_LIMIT');
  });

  it('diagnoses a teacher held at the limit distinctly from one at the weekly maximum', () => {
    const ctx = school(2); // 3 days x 2 = 6 periods, well under the weekly 30
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 6), requirement('c2', 'math', 2)] }));

    expect(result.assignments).toHaveLength(6);
    const unplaced = result.unplaced.find((u) => u.classGroupId === 'c2')!;
    expect(unplaced.reason).toMatchObject({ code: 'ALL_QUALIFIED_AT_DAILY_LIMIT', limit: 2 });
    expect(unplaced.message).toContain('2 periods on each day');
  });

  it('shares work between teachers rather than exceeding the limit', () => {
    const ctx = school(2, [teacher('t1', ['math']), teacher('t2', ['math'])]);
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 6), requirement('c2', 'math', 6)] }));
    expect(result.unplaced).toEqual([]);
    expect(
      validateTimetable(result.assignments, ctx, [requirement('c1', 'math', 6), requirement('c2', 'math', 6)]).filter(
        (v) => v.severity === 'ERROR',
      ),
    ).toEqual([]);
  });

  it('counts locked assignments towards the day', () => {
    const ctx = school(2);
    const locked: AssignmentView[] = [1, 2].map((period) => ({
      id: `l${period}`, classGroupId: 'c1', subjectId: 'math', teacherId: 't1', day: 1, period, locked: true,
    }));
    const result = allocate(input({ ctx, requirements: [requirement('c2', 'math', 3)], locked }));
    expect(result.assignments.filter((a) => a.day === 1 && !a.locked)).toHaveLength(0);
  });
});

describe('H9 — relieving a daily limit by moving a period to another day', () => {
  /**
   * t1 is the only phys teacher and may teach one period a day. Class A's phys
   * period is placed first and takes day 1, which leaves t1 capped there. Class
   * B can only be taught in day-1 period 2, and its only other maths teacher
   * (t2) is off on day 1 -- so B is stuck on the daily limit, not on a slot.
   * The fix is to move A's period to day 2, which A can use.
   */
  function dayLimitSchool() {
    const ctx = buildContext({
      grid: { teachingDays: 2, periodsPerDay: 2, maxPeriodsPerDay: 1 },
      teachers: [
        teacher('t1', ['phys', 'math']),
        teacher('t2', ['math']),
        teacher('f', ['eng']),
        teacher('e1', ['eng']),
        teacher('e2', ['eng']),
        teacher('e3', ['eng']),
      ],
      subjects: [subject('phys', { code: 'A-PHYS' }), subject('math', { code: 'B-MATH' }), subject('eng')],
      classGroups: [classGroup('a'), classGroup('b')],
      unavailability: [1, 2].map((period) => ({ teacherId: 't2', day: 1, period })),
    });
    const lock = (id: string, classGroupId: string, teacherId: string, day: number, period: number): AssignmentView => ({
      id, classGroupId, subjectId: 'eng', teacherId, day, period, locked: true,
    });
    return {
      ctx,
      requirements: [requirement('a', 'phys', 1), requirement('b', 'math', 1)],
      // Leave class A only {day1 p1, day2 p1} and class B only {day1 p2}.
      locked: [
        lock('la1', 'a', 'f', 1, 2),
        lock('la2', 'a', 'f', 2, 2),
        lock('lb1', 'b', 'e1', 1, 1),
        lock('lb2', 'b', 'e2', 2, 1),
        lock('lb3', 'b', 'e3', 2, 2),
      ],
    };
  }

  it('moves another of the teacher\'s periods to a free day instead of leaving one unplaced', () => {
    const { ctx, requirements, locked } = dayLimitSchool();
    const result = allocate(input({ ctx, requirements, locked }));

    const placed = result.assignments.filter((x) => !x.locked);
    expect(placed).toHaveLength(2);
    expect(result.unplaced).toEqual([]);
    expect(result.stats.backtracks).toBeGreaterThan(0);

    // t1 teaches B on day 1 and A on day 2: one period each day.
    expect(placed.find((x) => x.classGroupId === 'b')).toMatchObject({ teacherId: 't1', day: 1, period: 2 });
    expect(placed.find((x) => x.classGroupId === 'a')).toMatchObject({ teacherId: 't1', day: 2, period: 1 });
  });

  it('still reports the daily limit when no move can help', () => {
    const { ctx, requirements, locked } = dayLimitSchool();
    // Remove class A's day-2 option, so t1 genuinely has nowhere else to go.
    const stuck = [...locked, { ...locked[0]!, id: 'la3', day: 2, period: 1 }];
    const result = allocate(input({ ctx, requirements, locked: stuck }));
    expect(result.unplaced).toHaveLength(1);
    expect(['ALL_QUALIFIED_AT_DAILY_LIMIT', 'SEARCH_EXHAUSTED']).toContain(result.unplaced[0]!.reason.code);
  });
});

describe('S6 — double periods aligned to the bell pairs', () => {
  const ctx = () =>
    buildContext({
      grid: { teachingDays: 5, periodsPerDay: 8 },
      teachers: [teacher('t1', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [],
    });

  /** Back-to-back pairs on the same day, and how many start on an odd period. */
  const doubles = (as: AssignmentView[]) => {
    const key = new Set(as.map((a) => `${a.day}:${a.period}`));
    const starts = as.filter((a) => key.has(`${a.day}:${a.period + 1}`));
    return { count: starts.length, aligned: starts.filter((a) => a.period % 2 === 1).length };
  };

  it('puts a class\'s periods together as bell-aligned doubles', () => {
    // The weight is raised so the mechanism is what is measured; the shipped
    // default is tuned to the school's 40% (see scripts/replay-existing.ts),
    // not to maximise doubles.
    const result = allocate(
      input({ ctx: ctx(), requirements: [requirement('c1', 'math', 6)], weights: { ...DEFAULT_WEIGHTS, pair: 100 } }),
    );
    const d = doubles(result.assignments);
    expect(d.count).toBe(3); // six periods as three doubles
    expect(d.aligned).toBe(3);
  });

  it('does not pair periods across a bell boundary (2-3 or 4-5)', () => {
    const result = allocate(
      input({ ctx: ctx(), requirements: [requirement('c1', 'math', 8)], weights: { ...DEFAULT_WEIGHTS, pair: 100 } }),
    );
    for (const a of result.assignments) {
      const partner = result.assignments.find((b) => b.day === a.day && b.period === a.period + 1);
      if (partner) expect(a.period % 2).toBe(1);
    }
  });

  it('prefers no doubles at all when the weight is zero', () => {
    const noPair = allocate(
      input({ ctx: ctx(), requirements: [requirement('c1', 'math', 5)], weights: { ...DEFAULT_WEIGHTS, pair: 0 } }),
    );
    const withPair = allocate(
      input({ ctx: ctx(), requirements: [requirement('c1', 'math', 5)], weights: { ...DEFAULT_WEIGHTS, pair: 100 } }),
    );
    expect(doubles(withPair.assignments).count).toBeGreaterThan(doubles(noPair.assignments).count);
  });

  it('only pairs with the same teacher', () => {
    const two = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 4 },
      teachers: [teacher('a', ['math']), teacher('b', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c1')],
      unavailability: [{ teacherId: 'a', day: 1, period: 2 }],
    });
    const result = allocate(
      input({ ctx: two, requirements: [requirement('c1', 'math', 2)], weights: { ...DEFAULT_WEIGHTS, pair: 100 } }),
    );
    // a is blocked in period 2, so a pair 1-2 would need a different teacher
    // in period 2: the bonus must not reward that.
    const p1 = result.assignments.find((x) => x.period === 1);
    const p2 = result.assignments.find((x) => x.period === 2);
    if (p1 && p2) expect(p1.teacherId).toBe(p2.teacherId);
  });
});

describe('class-and-subject assignments', () => {
  /** A maths specialist who also takes Tamil in c6 only. */
  function school() {
    return buildContext({
      grid: { teachingDays: 2, periodsPerDay: 4 },
      teachers: [
        teacher('rani', ['math'], {
          name: 'Rani',
          classSubjects: [{ classGroupId: 'c6', subjectId: 'tamil' }],
        }),
      ],
      subjects: [subject('math'), subject('tamil')],
      classGroups: [classGroup('c6', 6), classGroup('c7', 7)],
      unavailability: [],
    });
  }

  it('lets a specialist take a subject they are not qualified for in the assigned class', () => {
    const ctx = school();
    const result = allocate(input({ ctx, requirements: [requirement('c6', 'tamil', 2)] }));
    expect(result.unplaced).toEqual([]);
    expect(result.assignments.every((a) => a.teacherId === 'rani')).toBe(true);
  });

  it('does not offer that subject in other classes', () => {
    const ctx = school();
    const result = allocate(input({ ctx, requirements: [requirement('c7', 'tamil', 1)] }));
    expect(result.assignments).toEqual([]);
    expect(result.unplaced[0]?.reason.code).toBe('NO_QUALIFIED_TEACHER');
  });

  it('confines the teacher to the listed subjects in a class that has assignments', () => {
    const ctx = school();
    // Rani is qualified for maths, but c6 is governed by her assignments.
    const result = allocate(input({ ctx, requirements: [requirement('c6', 'math', 1)] }));
    expect(result.assignments).toEqual([]);
    expect(result.unplaced[0]?.reason.code).toBe('NO_TEACHER_FOR_CLASS');
    // Elsewhere her qualification still applies.
    const other = allocate(input({ ctx, requirements: [requirement('c7', 'math', 2)] }));
    expect(other.unplaced).toEqual([]);
  });

  it('is enforced by the validator, in both directions', () => {
    const ctx = school();
    const ok = { id: 'a', classGroupId: 'c6', subjectId: 'tamil', teacherId: 'rani', day: 1, period: 1, locked: false };
    expect(validateTimetable([ok], ctx).filter((v) => v.severity === 'ERROR')).toEqual([]);
    const bad = { ...ok, id: 'b', subjectId: 'math', period: 2 };
    expect(validateTimetable([bad], ctx).map((v) => v.code)).toContain('NOT_ASSIGNED_TO_CLASS');
    const elsewhere = { ...ok, id: 'c', classGroupId: 'c7', period: 3 };
    expect(validateTimetable([elsewhere], ctx).map((v) => v.code)).toContain('UNQUALIFIED');
  });
});
