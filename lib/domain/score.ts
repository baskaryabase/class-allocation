import { pairPartner } from './context';
import type { DomainContext, Slot, SoftWeights } from './types';

/**
 * Mutable solver state the scorer reads. Kept separate from the scoring
 * function so score() stays pure (TDD 7.3).
 */
export type ScoreState = {
  /** teacherId -> number of assignments placed so far. */
  loadByTeacher: Map<string, number>;
  /** `${classGroupId}|${subjectId}` -> teacherIds already teaching that pair. */
  teacherOfClassSubject: Map<string, string>;
  /** `${classGroupId}|${day}|${subjectId}` -> count placed that day. */
  subjectOnDayForClass: Map<string, number>;
  /** teacherId -> Set of "day:period" occupied. */
  occupiedByTeacher: Map<string, Set<string>>;
  /** `${teacherId}|${day}` -> periods taught that day (H9). */
  loadByTeacherDay: Map<string, number>;
  /**
   * `${classGroupId}|${day}|${subjectId}` -> period -> teacherId. What lets S6
   * see that the other half of a bell pair already holds this class's subject
   * with the same teacher.
   */
  classSubjectPeriods: Map<string, Map<number, string>>;
};

export const teacherDayKey = (teacherId: string, day: number): string => `${teacherId}|${day}`;

export type Candidate = {
  teacherId: string;
  slot: Slot;
};

export const classSubjectKey = (classGroupId: string, subjectId: string): string =>
  `${classGroupId}|${subjectId}`;

export const classDaySubjectKey = (classGroupId: string, day: number, subjectId: string): string =>
  `${classGroupId}|${day}|${subjectId}`;

/**
 * Length of the run of consecutive periods the teacher would be teaching if
 * `slot` were taken, counting backwards and forwards on the same day.
 */
export function consecutiveRunLength(
  occupied: Set<string> | undefined,
  slot: Slot,
  periodsPerDay: number,
): number {
  if (!occupied) return 1;
  let run = 1;
  for (let p = slot.period - 1; p >= 1; p--) {
    if (!occupied.has(`${slot.day}:${p}`)) break;
    run++;
  }
  for (let p = slot.period + 1; p <= periodsPerDay; p++) {
    if (!occupied.has(`${slot.day}:${p}`)) break;
    run++;
  }
  return run;
}

/** TDD 7.3 -- the scoring function, verbatim in structure. */
export function score(
  candidate: Candidate,
  item: { classGroupId: string; subjectId: string },
  state: ScoreState,
  ctx: DomainContext,
  weights: SoftWeights,
): number {
  const teacher = ctx.teachers.get(candidate.teacherId);
  const subject = ctx.subjects.get(item.subjectId);
  const periodsPerDay = ctx.grid.periodsPerDay;

  const incumbent = state.teacherOfClassSubject.get(classSubjectKey(item.classGroupId, item.subjectId));
  const continuity = incumbent === candidate.teacherId ? 1 : 0;

  const max = teacher?.maxPeriodsPerWeek ?? 0;
  const assigned = state.loadByTeacher.get(candidate.teacherId) ?? 0;
  const balance = max > 0 ? 1 - assigned / max : 0;

  const alreadyOnDay =
    (state.subjectOnDayForClass.get(
      classDaySubjectKey(item.classGroupId, candidate.slot.day, item.subjectId),
    ) ?? 0) > 0;
  const spread = alreadyOnDay ? 0 : 1;

  const run = consecutiveRunLength(
    state.occupiedByTeacher.get(candidate.teacherId),
    candidate.slot,
    periodsPerDay,
  );
  const consecutivePenalty = Math.max(0, run - 2);

  const earlySlot = subject?.core ? 1 - candidate.slot.period / periodsPerDay : 0;

  // S6 -- a double period, aligned to the bell pairs, with the same teacher.
  const partner = pairPartner(ctx.grid, candidate.slot.period);
  const partnerTeacher =
    partner === null
      ? undefined
      : state.classSubjectPeriods
          .get(classDaySubjectKey(item.classGroupId, candidate.slot.day, item.subjectId))
          ?.get(partner);
  const pair = partnerTeacher === candidate.teacherId ? 1 : 0;

  // S7 -- prefer the day on which this teacher is least loaded.
  const cap = ctx.grid.maxPeriodsPerDay ?? null;
  const dayLoad = state.loadByTeacherDay.get(teacherDayKey(candidate.teacherId, candidate.slot.day)) ?? 0;
  const dayBalance = cap === null ? 0 : 1 - dayLoad / cap;

  return (
    weights.pair * pair +
    weights.dayBalance * dayBalance +
    weights.continuity * continuity +
    weights.balance * balance +
    weights.spread * spread -
    weights.consecutive * consecutivePenalty +
    weights.earlySlot * earlySlot
  );
}

/**
 * Deterministic tie-break: (teacherId, day, period) ascending (TDD 7.3).
 * Returns < 0 when `a` should be preferred.
 */
export function compareCandidates(a: Candidate, b: Candidate, scoreA: number, scoreB: number): number {
  if (scoreA !== scoreB) return scoreB - scoreA; // higher score first
  if (a.teacherId !== b.teacherId) return a.teacherId < b.teacherId ? -1 : 1;
  if (a.slot.day !== b.slot.day) return a.slot.day - b.slot.day;
  return a.slot.period - b.slot.period;
}
