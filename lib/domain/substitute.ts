import { canTeachClass } from './context';
import {
  type AbsenceView,
  type AssignmentView,
  type DomainContext,
  type RankedSubstitute,
  type SubstitutionView,
  slotKey,
} from './types';

/**
 * TDD 7.6 -- substitute ranking. Pure; the caller supplies the date and the
 * day index, because the domain never reads a clock.
 */

export type SubstituteQuery = {
  /** The absence being covered. */
  absence: AbsenceView;
  /** Grid day index the absence date falls on (1..teachingDays). */
  day: number;
  /** The published timetable. */
  grid: AssignmentView[];
  /** Substitutions already recorded for that date, including other absences. */
  existingSubstitutions: SubstitutionView[];
  /** Other teachers absent on the same date. */
  otherAbsences: AbsenceView[];
  ctx: DomainContext;
};

/** Periods of `day` the absent teacher is scheduled to teach and is absent for. */
export function affectedAssignments(query: Omit<SubstituteQuery, 'existingSubstitutions' | 'otherAbsences'>): AssignmentView[] {
  const { absence, day, grid } = query;
  return grid
    .filter((a) => a.teacherId === absence.teacherId && a.day === day)
    .filter((a) => absence.allDay || absence.periods.includes(a.period))
    .sort((a, b) => a.period - b.period);
}

/** True when `teacher` is absent for that period on the date. */
function absentFor(absences: AbsenceView[], teacherId: string, period: number): boolean {
  return absences.some(
    (a) => a.teacherId === teacherId && (a.allDay || a.periods.includes(period)),
  );
}

export function rankSubstitutes(
  assignment: AssignmentView,
  query: SubstituteQuery,
): RankedSubstitute[] {
  const { grid, ctx, absence, day, existingSubstitutions, otherAbsences } = query;
  const slot = { day, period: assignment.period };
  const key = slotKey(slot);

  // The effective grid for the date: base assignments with that date's
  // substitutions applied, so a teacher already covering elsewhere is busy.
  const effective = applySubstitutions(grid, existingSubstitutions);

  const occupied = new Map<string, Set<string>>();
  const weeklyLoad = new Map<string, number>();
  const dayLoad = new Map<string, number>();
  const teachesClass = new Map<string, Set<string>>();

  for (const a of effective) {
    let set = occupied.get(a.teacherId);
    if (!set) occupied.set(a.teacherId, (set = new Set()));
    set.add(slotKey(a));
    weeklyLoad.set(a.teacherId, (weeklyLoad.get(a.teacherId) ?? 0) + 1);
    if (a.day === day) dayLoad.set(a.teacherId, (dayLoad.get(a.teacherId) ?? 0) + 1);
    let classes = teachesClass.get(a.teacherId);
    if (!classes) teachesClass.set(a.teacherId, (classes = new Set()));
    classes.add(a.classGroupId);
  }

  const allAbsences = [absence, ...otherAbsences];
  const qualified = ctx.qualifiedBySubject.get(assignment.subjectId) ?? new Set<string>();

  const candidates: RankedSubstitute[] = [];

  for (const teacher of [...ctx.teachers.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!teacher.active) continue;
    if (teacher.id === absence.teacherId) continue;
    // (a) free in that slot on that date
    if (occupied.get(teacher.id)?.has(key)) continue;
    // declared weekly unavailability still applies
    if (ctx.unavailableByTeacher.get(teacher.id)?.has(key)) continue;
    // (b) not themselves absent
    if (absentFor(allAbsences, teacher.id, assignment.period)) continue;
    // (c) under their weekly maximum
    const weekly = weeklyLoad.get(teacher.id) ?? 0;
    if (weekly >= teacher.maxPeriodsPerWeek) continue;

    const classRules = ctx.classSubjectRules.get(teacher.id)?.get(assignment.classGroupId);
    const isQualified = classRules ? classRules.has(assignment.subjectId) : qualified.has(teacher.id);
    // H7 is a preference here, not a filter: on the day, cover by someone
    // outside their usual classes beats no cover at all -- the same judgement
    // the design makes about qualification (7.6).
    const assignedToClass = classRules
      ? classRules.has(assignment.subjectId)
      : canTeachClass(ctx, teacher.id, assignment.classGroupId);
    const loadThatDay = dayLoad.get(teacher.id) ?? 0;
    const alreadyTeachesClass = teachesClass.get(teacher.id)?.has(assignment.classGroupId) ?? false;
    const adjacent = isAdjacent(occupied.get(teacher.id), slot);

    const reasons: string[] = [];
    if (isQualified) reasons.push(`Qualified for ${ctx.subjects.get(assignment.subjectId)?.name ?? 'the subject'}`);
    else reasons.push('Not qualified for this subject');
    if (!assignedToClass) {
      reasons.push(`Not normally assigned to ${ctx.classGroups.get(assignment.classGroupId)?.name ?? 'this class'}`);
    }
    reasons.push(`${loadThatDay} period${loadThatDay === 1 ? '' : 's'} already today`);
    if (alreadyTeachesClass) reasons.push(`Already teaches ${ctx.classGroups.get(assignment.classGroupId)?.name ?? 'this class'}`);
    if (adjacent) reasons.push('Adjacent to their own periods');

    // Ranking, in the order of TDD 7.6. Qualification is a strong preference,
    // not a hard constraint -- cover is better than no cover.
    const score =
      (isQualified ? 1000 : 0) +
      (assignedToClass ? 500 : 0) +
      (10 - Math.min(loadThatDay, 10)) * 20 +
      (alreadyTeachesClass ? 30 : 0) +
      (adjacent ? 10 : 0);

    candidates.push({
      teacherId: teacher.id,
      teacherName: teacher.name,
      qualified: isQualified,
      assignedToClass,
      score,
      loadThatDay,
      weeklyLoad: weekly,
      maxPeriodsPerWeek: teacher.maxPeriodsPerWeek,
      reasons,
    });
  }

  return candidates.sort(
    (a, b) => b.score - a.score || (a.teacherId < b.teacherId ? -1 : 1),
  );
}

function isAdjacent(occupied: Set<string> | undefined, slot: { day: number; period: number }): boolean {
  if (!occupied) return false;
  return occupied.has(`${slot.day}:${slot.period - 1}`) || occupied.has(`${slot.day}:${slot.period + 1}`);
}

/**
 * FR-27 -- the effective timetable for a date: published assignments with
 * that date's substitutions applied. Never mutates the base timetable.
 */
export function applySubstitutions(
  grid: AssignmentView[],
  substitutions: SubstitutionView[],
): AssignmentView[] {
  if (substitutions.length === 0) return grid;
  const byAssignment = new Map(substitutions.map((s) => [s.assignmentId, s]));
  return grid.map((a) => {
    const sub = byAssignment.get(a.id);
    return sub ? { ...a, teacherId: sub.substituteTeacherId } : a;
  });
}

/** Whether a proposed substitution would double-book the substitute. */
export function substitutionConflict(
  assignment: AssignmentView,
  substituteTeacherId: string,
  day: number,
  grid: AssignmentView[],
  existingSubstitutions: SubstitutionView[],
): string | null {
  const effective = applySubstitutions(grid, existingSubstitutions);
  const clash = effective.find(
    (a) =>
      a.id !== assignment.id &&
      a.teacherId === substituteTeacherId &&
      a.day === day &&
      a.period === assignment.period,
  );
  return clash ? `Already teaching ${clash.classGroupId} in that period on this date.` : null;
}
