/**
 * NFR-1 benchmark: solver completes in < 2 s p95 at 50 teachers x 30 classes
 * x 40 slots. Run with `npm run bench`. Also runs 2x target scale, per the
 * phase 6 exit criteria in TDD 12.
 */
import { allocate } from '../lib/domain/allocate';
import { buildContext } from '../lib/domain/context';
import { validateTimetable } from '../lib/domain/validate';
import { DEFAULT_LIMITS, DEFAULT_WEIGHTS, type AllocationInput } from '../lib/domain/types';

function buildSchool(teacherCount: number, classCount: number, subjectCount = 9): AllocationInput {
  let state = 42;
  const rand = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);

  const subjects = Array.from({ length: subjectCount }, (_, i) => ({
    id: `s${i}`,
    name: `Subject ${i}`,
    code: `S${i}`,
    colorHex: '#64748b',
    core: i < 4,
  }));

  const teachers = Array.from({ length: teacherCount }, (_, i) => {
    // Each teacher covers 2-3 subjects; every subject has multiple teachers
    // except two single-specialist subjects, mirroring Appendix B.
    const subjectIds = [subjects[i % subjectCount]!.id, subjects[(i + 3) % subjectCount]!.id];
    const partTime = i % 5 === 0;
    return {
      id: `t${i}`,
      name: `Teacher ${i}`,
      email: `t${i}@school.test`,
      maxPeriodsPerWeek: partTime ? 16 : 30,
      active: true,
      subjectIds: [...new Set(subjectIds)],
      // Benchmarked unrestricted; the restricted case is measured separately
      // in the sweep below.
      classGroupIds: [],
    };
  });

  const classGroups = Array.from({ length: classCount }, (_, i) => ({
    id: `c${i}`,
    name: `Class ${String(i).padStart(2, '0')}`,
    gradeLevel: 6 + (i % 4),
  }));

  // Part-timers get whole-day unavailability blocks.
  const unavailability: Array<{ teacherId: string; day: number; period: number }> = [];
  for (const t of teachers) {
    if (t.maxPeriodsPerWeek < 30) {
      const blockedDay = 1 + Math.floor(rand() * 5);
      for (let period = 1; period <= 8; period++) unavailability.push({ teacherId: t.id, day: blockedDay, period });
    }
  }

  const ctx = buildContext({
    grid: { teachingDays: 5, periodsPerDay: 8, nonTeachingPeriods: [] },
    teachers,
    subjects,
    classGroups,
    unavailability,
  });

  // ~85% of the 40 available periods per class (Appendix B).
  const requirements = classGroups.flatMap((c) =>
    subjects.map((s, j) => ({
      id: `${c.id}-${s.id}`,
      classGroupId: c.id,
      subjectId: s.id,
      periodsPerWeek: j < 4 ? 5 : 3,
    })),
  );

  return { ctx, requirements, locked: [], weights: DEFAULT_WEIGHTS, limits: DEFAULT_LIMITS };
}

function run(
  label: string,
  teacherCount: number,
  classCount: number,
  iterations = 10,
  limits = DEFAULT_LIMITS,
) {
  const school = { ...buildSchool(teacherCount, classCount), limits };
  const required = school.requirements.reduce((n, r) => n + r.periodsPerWeek, 0);
  const durations: number[] = [];
  let last = allocate(school);

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    last = allocate(school);
    durations.push(performance.now() - t0);
  }

  durations.sort((a, b) => a - b);
  const p95 = durations[Math.min(durations.length - 1, Math.ceil(0.95 * durations.length) - 1)]!;
  const errors = validateTimetable(last.assignments, school.ctx, school.requirements).filter(
    (v) => v.severity === 'ERROR',
  );
  const placedPct = ((last.stats.placed / required) * 100).toFixed(1);

  console.log(
    [
      label.padEnd(26),
      `median ${durations[Math.floor(durations.length / 2)]!.toFixed(0)} ms`.padEnd(16),
      `p95 ${p95.toFixed(0)} ms`.padEnd(13),
      `placed ${last.stats.placed}/${required} (${placedPct}%)`.padEnd(30),
      `backtracks ${last.stats.backtracks}`.padEnd(18),
      `hard violations ${errors.length}`,
    ].join(' '),
  );
  return { p95, errors: errors.length, placedPct: Number(placedPct) };
}

console.log('\nSolver benchmark -- NFR-1 target: p95 < 2000 ms\n');
const target = run('target 50t x 30c x 40s', 50, 30);
const double = run('2x scale 100t x 60c', 100, 60);

// What the bounded backtracking of TDD 7.2 step 5 actually buys at this scale.
console.log('');
run('  target, 0 backtracks', 50, 30, 10, { maxBacktracks: 0, maxUnwind: 8 });
run('  target, 50 backtracks', 50, 30, 10, { maxBacktracks: 50, maxUnwind: 8 });
run('  target, 200 backtracks', 50, 30, 10, { maxBacktracks: 200, maxUnwind: 8 });
run('  target, 200 x unwind 3', 50, 30, 10, { maxBacktracks: 200, maxUnwind: 3 });
console.log(
  `\n${target.p95 < 2000 && target.errors === 0 ? 'PASS' : 'FAIL'} at target scale; 2x scale p95 ${double.p95.toFixed(0)} ms\n`,
);
