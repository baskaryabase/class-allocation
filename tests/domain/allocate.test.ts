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
import type { AssignmentView } from '@/lib/domain/types';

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
    const result = allocate(input({ ctx, requirements: [requirement('c1', 'math', 3)] }));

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

  it('solves a case no ordering can, by moving the failing class\'s own period aside', () => {
    const { ctx, requirements } = latinSquareSchool();

    // Re-ordering alone cannot do it: with no backtrack budget the solver
    // exhausts its orderings and still strands a cell.
    const noSearch = allocate(input({ ctx, requirements, limits: { maxBacktracks: 0, maxUnwind: 8 } }));
    expect(noSearch.stats.placed).toBe(5);
    expect(noSearch.stats.attempts).toBeGreaterThan(1);

    const searched = allocate(input({ ctx, requirements }));
    expect(searched.stats.placed).toBe(6);
    expect(searched.unplaced).toEqual([]);
    expect(searched.stats.backtracks).toBeGreaterThan(0);
    expect(
      validateTimetable(searched.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR'),
    ).toEqual([]);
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
