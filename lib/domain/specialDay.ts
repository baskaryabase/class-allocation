import { buildContext, eligibleFor, slotCount, teachingPeriodsPerDay } from './context';
import type {
  AbsenceView,
  AssignmentView,
  ClassGroupView,
  DomainContext,
  RequirementView,
  SpecialDayPlanItem,
  SpecialDayView,
  SubjectView,
  TeacherView,
} from './types';

/**
 * Special days -- a one-off teaching day outside the weekly grid.
 *
 * There is no second solver. A special day is expressed as a one-day
 * DomainContext containing only the staff and classes that are coming in, and
 * a plan of requirements to fill it; `allocate` and `validateTimetable` then
 * work on it unchanged. Everything here is pure.
 */

export type SpecialDayInput = {
  day: SpecialDayView;
  teachers: TeacherView[];
  subjects: SubjectView[];
  classGroups: ClassGroupView[];
  /** Absences recorded for the date, which remove periods from a participant. */
  absences: AbsenceView[];
};

/**
 * The context the solver sees for a special day.
 *
 * Attendance is explicit on both sides, so the context simply omits everyone
 * who is not coming: a class group that is not attending has no requirements
 * to place, and a teacher who has not opted in is not in the teacher map at
 * all, which makes every downstream check (eligibility, diagnosis, workload)
 * report on the right population without special-casing.
 *
 * Weekly unavailability is deliberately NOT carried over -- it describes a
 * normal week, and a teacher who never works Wednesdays may still come in on
 * a Saturday. Opting in is the signal. An absence recorded for the date still
 * applies, and a part-day absence is how "only the morning" is expressed.
 */
export function specialDayContext(input: SpecialDayInput): DomainContext {
  const { day, absences } = input;
  const participating = new Set(day.teacherIds);
  const attending = new Set(day.classGroupIds);

  const unavailability: Array<{ teacherId: string; day: number; period: number }> = [];
  for (const absence of absences) {
    if (!participating.has(absence.teacherId)) continue;
    if (absence.date !== day.date) continue;
    const periods = absence.allDay
      ? Array.from({ length: day.periodsPerDay }, (_, i) => i + 1)
      : absence.periods;
    for (const period of periods) unavailability.push({ teacherId: absence.teacherId, day: 1, period });
  }

  return buildContext({
    // A special day is a single day; its period shape is its own.
    grid: {
      teachingDays: 1,
      periodsPerDay: day.periodsPerDay,
      nonTeachingPeriods: day.nonTeachingPeriods,
    },
    teachers: input.teachers.filter((t) => t.active && participating.has(t.id)),
    subjects: input.subjects,
    classGroups: input.classGroups.filter((c) => attending.has(c.id)),
    unavailability,
  });
}

/**
 * What to teach on the special day.
 *
 * The administrator picks who comes in, not what is taught, so the plan is
 * derived: each attending class gets its teaching periods filled from its own
 * curriculum, prioritising the subjects it is furthest behind on in the
 * published weekly timetable. That makes a working Saturday do the thing it
 * is usually called for -- catching up -- rather than repeating whatever
 * happens to sort first.
 *
 * Subjects nobody present can teach that class are left out entirely. `ctx`
 * is the special day's own context, so "present" means a teacher who came in,
 * is qualified (H1) and takes that class group (H7). Planning a period that
 * is unplaceable by construction would only produce a diagnosis the
 * administrator can do nothing about on the day.
 *
 * Ties break on (shortfall, periodsPerWeek, subject code) so the plan is
 * deterministic (NFR-3).
 */
export function deriveSpecialDayPlan(
  day: SpecialDayView,
  requirements: RequirementView[],
  weeklyGrid: AssignmentView[],
  ctx: DomainContext,
): SpecialDayPlanItem[] {
  const periods = teachingPeriodsPerDay({
    teachingDays: 1,
    periodsPerDay: day.periodsPerDay,
    nonTeachingPeriods: day.nonTeachingPeriods,
  });
  if (periods <= 0) return [];

  const placed = new Map<string, number>();
  for (const a of weeklyGrid) {
    const key = `${a.classGroupId}|${a.subjectId}`;
    placed.set(key, (placed.get(key) ?? 0) + 1);
  }

  const plan: SpecialDayPlanItem[] = [];

  for (const classGroupId of [...day.classGroupIds].sort(byClassName(ctx))) {
    const mine = requirements
      .filter((r) => r.classGroupId === classGroupId && r.periodsPerWeek > 0)
      .filter((r) => eligibleFor(ctx, r.subjectId, classGroupId).length > 0)
      .map((r) => {
        const done = placed.get(`${r.classGroupId}|${r.subjectId}`) ?? 0;
        return { requirement: r, shortfall: Math.max(0, r.periodsPerWeek - done) };
      })
      .sort((a, b) => {
        if (a.shortfall !== b.shortfall) return b.shortfall - a.shortfall;
        if (a.requirement.periodsPerWeek !== b.requirement.periodsPerWeek) {
          return b.requirement.periodsPerWeek - a.requirement.periodsPerWeek;
        }
        const codeA = ctx.subjects.get(a.requirement.subjectId)?.code ?? a.requirement.subjectId;
        const codeB = ctx.subjects.get(b.requirement.subjectId)?.code ?? b.requirement.subjectId;
        return codeA < codeB ? -1 : codeA > codeB ? 1 : 0;
      });

    if (mine.length === 0) continue;

    // Deal the day's periods out one at a time, so a class with three
    // subjects and four periods gets 2/1/1 rather than 4 of one thing.
    const allocation = new Map<string, number>();
    let remaining = periods;
    let pass = 0;
    while (remaining > 0) {
      const entry = mine[pass % mine.length]!;
      const takenSoFar = allocation.get(entry.requirement.subjectId) ?? 0;
      // Never schedule more of a subject in one day than the class does in a
      // whole week: a catch-up day is not a replacement curriculum.
      if (takenSoFar < entry.requirement.periodsPerWeek) {
        allocation.set(entry.requirement.subjectId, takenSoFar + 1);
        remaining--;
      } else if (mine.every((m) => (allocation.get(m.requirement.subjectId) ?? 0) >= m.requirement.periodsPerWeek)) {
        break; // nothing left that can legitimately take another period
      }
      pass++;
    }

    for (const entry of mine) {
      const count = allocation.get(entry.requirement.subjectId) ?? 0;
      if (count === 0) continue;
      plan.push({
        classGroupId,
        subjectId: entry.requirement.subjectId,
        periods: count,
        rationale:
          entry.shortfall > 0
            ? `${entry.shortfall} period${entry.shortfall === 1 ? '' : 's'} short this week`
            : 'weekly requirement met; included to fill the day',
      });
    }
  }

  return plan;
}

/** The plan as requirements the solver can take directly. */
export const planToRequirements = (plan: SpecialDayPlanItem[]): RequirementView[] =>
  plan.map((item) => ({
    id: `special:${item.classGroupId}:${item.subjectId}`,
    classGroupId: item.classGroupId,
    subjectId: item.subjectId,
    periodsPerWeek: item.periods,
  }));

/**
 * Participants who end up with nothing to do. Worth surfacing: someone asked
 * to come in on a Saturday should be teaching.
 */
export function idleParticipants(
  day: SpecialDayView,
  assignments: AssignmentView[],
  ctx: DomainContext,
): TeacherView[] {
  const busy = new Set(assignments.map((a) => a.teacherId));
  return day.teacherIds
    .filter((id) => !busy.has(id))
    .map((id) => ctx.teachers.get(id))
    .filter((t): t is TeacherView => Boolean(t))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** How many teaching slots the day offers each attending class. */
export const specialDayCapacity = (day: SpecialDayView): number =>
  slotCount({ teachingDays: 1, periodsPerDay: day.periodsPerDay, nonTeachingPeriods: day.nonTeachingPeriods });

function byClassName(ctx: DomainContext) {
  return (a: string, b: string) => {
    const nameA = ctx.classGroups.get(a)?.name ?? a;
    const nameB = ctx.classGroups.get(b)?.name ?? b;
    return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
  };
}
