import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { allocate } from '@/lib/domain/allocate';
import { validateTimetable } from '@/lib/domain/validate';
import { buildContext } from '@/lib/domain/context';
import {
  DEFAULT_LIMITS,
  DEFAULT_WEIGHTS,
  type AllocationInput,
  type AssignmentView,
} from '@/lib/domain/types';

/**
 * TDD 11 -- property-based invariants over randomly generated schools.
 * Generation is seeded by fast-check, so failures are reproducible.
 */

type School = AllocationInput;

const schoolArb: fc.Arbitrary<School> = fc
  .record({
    teachingDays: fc.integer({ min: 1, max: 5 }),
    periodsPerDay: fc.integer({ min: 2, max: 6 }),
    subjectCount: fc.integer({ min: 1, max: 5 }),
    teacherCount: fc.integer({ min: 1, max: 8 }),
    classCount: fc.integer({ min: 1, max: 5 }),
    seed: fc.integer({ min: 0, max: 1_000_000 }),
    maxPeriods: fc.integer({ min: 1, max: 30 }),
    unavailabilityRate: fc.integer({ min: 0, max: 60 }),
    requirementSize: fc.integer({ min: 1, max: 4 }),
    restrictedRate: fc.integer({ min: 0, max: 70 }),
  })
  .map((cfg) => {
    // A small deterministic PRNG so the generated school is a pure function of
    // the drawn config -- shrinking then reproduces exactly.
    let state = cfg.seed + 1;
    const rand = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;

    const subjects = Array.from({ length: cfg.subjectCount }, (_, i) => ({
      id: `s${i}`,
      name: `Subject ${i}`,
      code: `S${i}`,
      colorHex: '#64748b',
      core: i % 2 === 0,
    }));
    const teachers = Array.from({ length: cfg.teacherCount }, (_, i) => {
      const qualifications = subjects.filter(() => rand() < 0.5).map((s) => s.id);
      if (qualifications.length === 0) qualifications.push(pick(subjects).id);
      return {
        id: `t${i}`,
        name: `Teacher ${i}`,
        email: `t${i}@school.test`,
        maxPeriodsPerWeek: 1 + Math.floor(rand() * cfg.maxPeriods),
        active: rand() > 0.1,
        subjectIds: qualifications,
        // H7: most teachers unrestricted, some confined to a subset, so every
        // run exercises both arms of the allow-list.
        classGroupIds:
          rand() < cfg.restrictedRate / 100
            ? Array.from({ length: cfg.classCount }, (_, c) => `c${c}`).filter(() => rand() < 0.5)
            : [],
      };
    });
    const classGroups = Array.from({ length: cfg.classCount }, (_, i) => ({
      id: `c${i}`,
      name: `Class ${i}`,
      gradeLevel: 6 + (i % 4),
    }));

    const unavailability: Array<{ teacherId: string; day: number; period: number }> = [];
    for (const t of teachers) {
      for (let day = 1; day <= cfg.teachingDays; day++) {
        for (let period = 1; period <= cfg.periodsPerDay; period++) {
          if (rand() * 100 < cfg.unavailabilityRate) unavailability.push({ teacherId: t.id, day, period });
        }
      }
    }

    const ctx = buildContext({
      grid: { teachingDays: cfg.teachingDays, periodsPerDay: cfg.periodsPerDay },
      teachers,
      subjects,
      classGroups,
      unavailability,
    });

    const requirements = [];
    for (const c of classGroups) {
      for (const s of subjects) {
        if (rand() < 0.6) {
          requirements.push({
            id: `${c.id}-${s.id}`,
            classGroupId: c.id,
            subjectId: s.id,
            periodsPerWeek: 1 + Math.floor(rand() * cfg.requirementSize),
          });
        }
      }
    }

    return { ctx, requirements, locked: [], weights: DEFAULT_WEIGHTS, limits: DEFAULT_LIMITS };
  });

/** Draws a school plus a set of locked assignments taken from its own output. */
const schoolWithLockedArb: fc.Arbitrary<School> = schoolArb.map((school) => {
  const first = allocate(school);
  const locked: AssignmentView[] = first.assignments
    .filter((_, i) => i % 3 === 0)
    .map((a) => ({ ...a, locked: true }));
  return { ...school, locked };
});

const runs = { numRuns: 300 } as const;

describe('solver invariants', () => {
  it('output always passes validateTimetable (two independent implementations)', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const result = allocate(school);
        const errors = validateTimetable(result.assignments, school.ctx, school.requirements).filter(
          (v) => v.severity === 'ERROR',
        );
        expect(errors).toEqual([]);
      }),
      runs,
    );
  });

  it('placed + unplaced == totalRequiredPeriods', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const result = allocate(school);
        const required = school.requirements.reduce((n, r) => n + r.periodsPerWeek, 0);
        const missing = result.unplaced.reduce((n, u) => n + u.periodsMissing, 0);
        expect(result.stats.placed + missing).toBe(required);
      }),
      runs,
    );
  });

  it('is deterministic across runs (NFR-3)', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const a = allocate(school);
        const b = allocate(school);
        expect(JSON.stringify(b.assignments)).toBe(JSON.stringify(a.assignments));
        expect(JSON.stringify(b.unplaced)).toBe(JSON.stringify(a.unplaced));
        expect(b.stats.placed).toBe(a.stats.placed);
        expect(b.stats.backtracks).toBe(a.stats.backtracks);
      }),
      runs,
    );
  });

  it('no teacher exceeds maxPeriodsPerWeek', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const result = allocate(school);
        const counts = new Map<string, number>();
        for (const a of result.assignments) counts.set(a.teacherId, (counts.get(a.teacherId) ?? 0) + 1);
        for (const [teacherId, count] of counts) {
          expect(count).toBeLessThanOrEqual(school.ctx.teachers.get(teacherId)!.maxPeriodsPerWeek);
        }
      }),
      runs,
    );
  });

  it('every locked assignment survives unchanged (FR-8)', () => {
    fc.assert(
      fc.property(schoolWithLockedArb, (school) => {
        const result = allocate(school);
        for (const locked of school.locked) {
          expect(result.assignments).toEqual(
            expect.arrayContaining([expect.objectContaining({ id: locked.id, day: locked.day, period: locked.period, teacherId: locked.teacherId })]),
          );
        }
      }),
      { numRuns: 100 },
    );
  });

  it('a locked seed never makes the result invalid', () => {
    fc.assert(
      fc.property(schoolWithLockedArb, (school) => {
        const result = allocate(school);
        const errors = validateTimetable(result.assignments, school.ctx, school.requirements).filter(
          (v) => v.severity === 'ERROR',
        );
        expect(errors).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  it('never places two assignments in the same class slot or teacher slot', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const result = allocate(school);
        const classSlots = result.assignments.map((a) => `${a.classGroupId}|${a.day}|${a.period}`);
        const teacherSlots = result.assignments.map((a) => `${a.teacherId}|${a.day}|${a.period}`);
        expect(new Set(classSlots).size).toBe(classSlots.length);
        expect(new Set(teacherSlots).size).toBe(teacherSlots.length);
      }),
      runs,
    );
  });

  it('never places more periods of a subject than the requirement asks for', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const result = allocate(school);
        const counts = new Map<string, number>();
        for (const a of result.assignments) {
          const k = `${a.classGroupId}|${a.subjectId}`;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        for (const req of school.requirements) {
          const placed = counts.get(`${req.classGroupId}|${req.subjectId}`) ?? 0;
          expect(placed).toBeLessThanOrEqual(req.periodsPerWeek);
        }
        // and nothing is placed that no requirement asked for
        for (const key of counts.keys()) {
          expect(school.requirements.some((r) => `${r.classGroupId}|${r.subjectId}` === key)).toBe(true);
        }
      }),
      runs,
    );
  });

  it('never assigns a restricted teacher to a class outside their list (H7)', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const result = allocate(school);
        for (const a of result.assignments) {
          const allowed = school.ctx.teachers.get(a.teacherId)!.classGroupIds;
          if (allowed.length > 0) expect(allowed).toContain(a.classGroupId);
        }
      }),
      runs,
    );
  });

  it('every unplaced entry carries a rendered, non-empty diagnosis (FR-9)', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        const result = allocate(school);
        for (const u of result.unplaced) {
          expect(u.periodsMissing).toBeGreaterThan(0);
          expect(u.message.length).toBeGreaterThan(10);
          expect(u.reason.code).toBeTruthy();
        }
      }),
      runs,
    );
  });

  it('stays within its backtrack budget', () => {
    fc.assert(
      fc.property(schoolArb, (school) => {
        expect(allocate(school).stats.backtracks).toBeLessThanOrEqual(school.limits.maxBacktracks);
      }),
      runs,
    );
  });
});
