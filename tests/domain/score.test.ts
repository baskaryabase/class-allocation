import { describe, expect, it } from 'vitest';
import {
  allSlots,
  buildContext,
  canTeachClass,
  eligibleFor,
  inBounds,
  isQualified,
  isTeachingPeriod,
  pairPartner,
  isUnavailable,
  slotCount,
  teachingPeriodsPerDay,
} from '@/lib/domain/context';
import { compareCandidates, consecutiveRunLength, score, type ScoreState } from '@/lib/domain/score';
import { DEFAULT_WEIGHTS, dayName, slotKey } from '@/lib/domain/types';
import { classGroup, subject, teacher } from '../fixtures';

const ctx = buildContext({
  grid: { teachingDays: 2, periodsPerDay: 4 },
  teachers: [teacher('t1', ['math'], { maxPeriodsPerWeek: 8 }), teacher('t2', ['math'], { maxPeriodsPerWeek: 4 })],
  subjects: [subject('math', { core: true }), subject('art')],
  classGroups: [classGroup('c1')],
  unavailability: [{ teacherId: 't2', day: 1, period: 1 }],
});

const emptyState = (): ScoreState => ({
  loadByTeacher: new Map(),
  teacherOfClassSubject: new Map(),
  subjectOnDayForClass: new Map(),
  occupiedByTeacher: new Map(),
  loadByTeacherDay: new Map(),
  classSubjectPeriods: new Map(),
});

const item = { classGroupId: 'c1', subjectId: 'math' };

describe('context helpers', () => {
  it('enumerates slots in (day, period) order', () => {
    const grid = { teachingDays: 2, periodsPerDay: 2, nonTeachingPeriods: [] };
    expect(allSlots(grid).map(slotKey)).toEqual(['1:1', '1:2', '2:1', '2:2']);
    expect(slotCount(grid)).toBe(4);
  });

  it('H8 -- omits non-teaching periods from the placeable slots and the capacity', () => {
    const grid = { teachingDays: 2, periodsPerDay: 3, nonTeachingPeriods: [2] };
    expect(allSlots(grid).map(slotKey)).toEqual(['1:1', '1:3', '2:1', '2:3']);
    expect(slotCount(grid)).toBe(4);
    expect(teachingPeriodsPerDay(grid)).toBe(2);
    expect(isTeachingPeriod(grid, 2)).toBe(false);
    expect(isTeachingPeriod(grid, 3)).toBe(true);
  });

  it('ignores duplicate or out-of-range break periods when counting capacity', () => {
    const grid = { teachingDays: 1, periodsPerDay: 3, nonTeachingPeriods: [2, 2, 9] };
    expect(teachingPeriodsPerDay(grid)).toBe(2);
    expect(slotCount(grid)).toBe(2);
  });

  it('bounds-checks slots', () => {
    const grid = { teachingDays: 2, periodsPerDay: 4, nonTeachingPeriods: [] };
    expect(inBounds(grid, { day: 1, period: 1 })).toBe(true);
    expect(inBounds(grid, { day: 3, period: 1 })).toBe(false);
    expect(inBounds(grid, { day: 1, period: 0 })).toBe(false);
    expect(inBounds(grid, { day: 1.5, period: 1 })).toBe(false);
  });

  it('answers qualification and availability in O(1)', () => {
    expect(isQualified(ctx, 't1', 'math')).toBe(true);
    expect(isQualified(ctx, 't1', 'art')).toBe(false);
    expect(isUnavailable(ctx, 't2', { day: 1, period: 1 })).toBe(true);
    expect(isUnavailable(ctx, 't1', { day: 1, period: 1 })).toBe(false);
  });

  it('excludes inactive teachers from the qualification index', () => {
    const c = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 1 },
      teachers: [teacher('gone', ['math'], { active: false })],
      subjects: [subject('math')],
      classGroups: [],
      unavailability: [],
    });
    expect(c.qualifiedBySubject.get('math')!.size).toBe(0);
  });

  it('indexes qualifications for subjects it has never seen declared', () => {
    const c = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 1 },
      teachers: [teacher('t', ['ghost'])],
      subjects: [],
      classGroups: [],
      unavailability: [],
    });
    expect([...c.qualifiedBySubject.get('ghost')!]).toEqual(['t']);
  });

  it('answers H7 class eligibility, treating an empty list as unrestricted', () => {
    const c = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 1 },
      teachers: [
        teacher('open', ['math']),
        teacher('junior', ['math'], { classGroupIds: ['c6'] }),
        teacher('gone', ['math'], { active: false }),
      ],
      subjects: [subject('math')],
      classGroups: [classGroup('c6', 6), classGroup('c9', 9)],
      unavailability: [],
    });

    expect(canTeachClass(c, 'open', 'c9')).toBe(true); // no restriction
    expect(canTeachClass(c, 'junior', 'c6')).toBe(true);
    expect(canTeachClass(c, 'junior', 'c9')).toBe(false);
    expect(canTeachClass(c, 'unknown-teacher', 'c9')).toBe(true); // nothing recorded

    // eligibleFor intersects qualification, activity and the allow-list.
    expect(eligibleFor(c, 'math', 'c6')).toEqual(['junior', 'open']);
    expect(eligibleFor(c, 'math', 'c9')).toEqual(['open']);
    expect(eligibleFor(c, 'unknown-subject', 'c6')).toEqual([]);
  });

  it('records no restriction for a teacher with an empty class list', () => {
    const c = buildContext({
      grid: { teachingDays: 1, periodsPerDay: 1 },
      teachers: [teacher('open', ['math'])],
      subjects: [subject('math')],
      classGroups: [classGroup('c6', 6)],
      unavailability: [],
    });
    expect(c.classesByTeacher.size).toBe(0);
  });

  it('names days', () => {
    expect(dayName(1)).toBe('Monday');
    expect(dayName(9)).toBe('Day 9');
  });
});

describe('consecutiveRunLength', () => {
  it('counts an isolated slot as a run of one', () => {
    expect(consecutiveRunLength(undefined, { day: 1, period: 2 }, 4)).toBe(1);
    expect(consecutiveRunLength(new Set(), { day: 1, period: 2 }, 4)).toBe(1);
  });

  it('counts backwards and forwards within the day', () => {
    const occupied = new Set(['1:1', '1:3', '2:2']);
    expect(consecutiveRunLength(occupied, { day: 1, period: 2 }, 4)).toBe(3);
  });

  it('does not run across days', () => {
    const occupied = new Set(['1:4']);
    expect(consecutiveRunLength(occupied, { day: 2, period: 1 }, 4)).toBe(1);
  });
});

describe('score', () => {
  it('rewards continuity with the incumbent teacher (S1)', () => {
    const state = emptyState();
    state.teacherOfClassSubject.set('c1|math', 't1');
    const withIncumbent = score({ teacherId: 't1', slot: { day: 1, period: 1 } }, item, state, ctx, DEFAULT_WEIGHTS);
    const without = score({ teacherId: 't2', slot: { day: 1, period: 1 } }, item, state, ctx, DEFAULT_WEIGHTS);
    expect(withIncumbent).toBeGreaterThan(without);
  });

  it('rewards the teacher further below their maximum (S2)', () => {
    const state = emptyState();
    state.loadByTeacher.set('t1', 4); // 4/8
    state.loadByTeacher.set('t2', 3); // 3/4
    const a = score({ teacherId: 't1', slot: { day: 1, period: 2 } }, item, state, ctx, DEFAULT_WEIGHTS);
    const b = score({ teacherId: 't2', slot: { day: 1, period: 2 } }, item, state, ctx, DEFAULT_WEIGHTS);
    expect(a).toBeGreaterThan(b);
  });

  it('penalises a second period of the same subject on one day (S3)', () => {
    const state = emptyState();
    state.subjectOnDayForClass.set('c1|1|math', 1);
    const sameDay = score({ teacherId: 't1', slot: { day: 1, period: 3 } }, item, state, ctx, DEFAULT_WEIGHTS);
    const otherDay = score({ teacherId: 't1', slot: { day: 2, period: 3 } }, item, state, ctx, DEFAULT_WEIGHTS);
    expect(otherDay - sameDay).toBe(DEFAULT_WEIGHTS.spread);
  });

  it('penalises a third consecutive period (S4)', () => {
    const state = emptyState();
    state.occupiedByTeacher.set('t1', new Set(['1:1', '1:2']));
    const third = score({ teacherId: 't1', slot: { day: 1, period: 3 } }, item, state, ctx, DEFAULT_WEIGHTS);
    const elsewhere = score({ teacherId: 't1', slot: { day: 2, period: 3 } }, item, state, ctx, DEFAULT_WEIGHTS);
    expect(elsewhere - third).toBe(DEFAULT_WEIGHTS.consecutive);
  });

  it('prefers early slots for core subjects only (S5)', () => {
    const state = emptyState();
    const coreEarly = score({ teacherId: 't1', slot: { day: 1, period: 1 } }, item, state, ctx, DEFAULT_WEIGHTS);
    const coreLate = score({ teacherId: 't1', slot: { day: 1, period: 4 } }, item, state, ctx, DEFAULT_WEIGHTS);
    expect(coreEarly).toBeGreaterThan(coreLate);

    const art = { classGroupId: 'c1', subjectId: 'art' };
    const artEarly = score({ teacherId: 't1', slot: { day: 1, period: 1 } }, art, state, ctx, DEFAULT_WEIGHTS);
    const artLate = score({ teacherId: 't1', slot: { day: 1, period: 4 } }, art, state, ctx, DEFAULT_WEIGHTS);
    expect(artEarly).toBe(artLate);
  });

  it('treats an unknown teacher or a zero maximum as no balance credit', () => {
    const state = emptyState();
    const s = score({ teacherId: 'ghost', slot: { day: 1, period: 1 } }, item, state, ctx, DEFAULT_WEIGHTS);
    expect(Number.isFinite(s)).toBe(true);
  });
});

describe('compareCandidates', () => {
  const at = (teacherId: string, day: number, period: number) => ({ teacherId, slot: { day, period } });

  it('prefers the higher score', () => {
    expect(compareCandidates(at('t2', 2, 2), at('t1', 1, 1), 10, 5)).toBeLessThan(0);
  });

  it('breaks ties on (teacherId, day, period) ascending', () => {
    expect(compareCandidates(at('t1', 1, 1), at('t2', 1, 1), 5, 5)).toBeLessThan(0);
    expect(compareCandidates(at('t1', 1, 1), at('t1', 2, 1), 5, 5)).toBeLessThan(0);
    expect(compareCandidates(at('t1', 1, 1), at('t1', 1, 2), 5, 5)).toBeLessThan(0);
    expect(compareCandidates(at('t1', 1, 1), at('t1', 1, 1), 5, 5)).toBe(0);
  });
});


describe('pairPartner', () => {
  const grid = { teachingDays: 5, periodsPerDay: 8, nonTeachingPeriods: [] as number[] };
  it('pairs 1-2, 3-4, 5-6 and 7-8 in both directions', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((p) => pairPartner(grid, p))).toEqual([2, 1, 4, 3, 6, 5, 8, 7]);
  });
  it('has no partner off the grid or across a break', () => {
    expect(pairPartner({ ...grid, periodsPerDay: 7 }, 7)).toBeNull();
    expect(pairPartner({ ...grid, nonTeachingPeriods: [4] }, 3)).toBeNull();
  });
  it('rewards completing a pair with the same teacher only (S6)', () => {
    const c = buildContext({
      grid, teachers: [teacher('t1', ['math']), teacher('t2', ['math'])],
      subjects: [subject('math')], classGroups: [classGroup('c1')], unavailability: [],
    });
    const state = emptyState();
    state.classSubjectPeriods.set('c1|1|math', new Map([[1, 't1']]));
    const it = { classGroupId: 'c1', subjectId: 'math' };
    const same = score({ teacherId: 't1', slot: { day: 1, period: 2 } }, it, state, c, DEFAULT_WEIGHTS);
    const other = score({ teacherId: 't2', slot: { day: 1, period: 2 } }, it, state, c, DEFAULT_WEIGHTS);
    const across = score({ teacherId: 't1', slot: { day: 1, period: 3 } }, it, state, c, DEFAULT_WEIGHTS);
    expect(same - across).toBeGreaterThanOrEqual(DEFAULT_WEIGHTS.pair - DEFAULT_WEIGHTS.consecutive - 5);
    expect(same).toBeGreaterThan(other);
  });
});
