import {
  type ClassGroupView,
  type DomainContext,
  type GridShape,
  type SubjectView,
  type TeacherView,
  type Slot,
  slotKey,
} from './types';

export type BuildContextInput = {
  /** `nonTeachingPeriods` may be omitted; a grid without breaks is the norm. */
  grid: Omit<GridShape, 'nonTeachingPeriods'> & { nonTeachingPeriods?: number[] };
  teachers: TeacherView[];
  subjects: SubjectView[];
  classGroups: ClassGroupView[];
  unavailability: Array<{ teacherId: string; day: number; period: number }>;
};

/**
 * Builds the precomputed lookup structures the solver and validator rely on
 * (TDD 7.4: eligibility lookups must be O(1)).
 *
 * Insertion order is the caller's order; nothing in the domain iterates a map
 * and depends on its order for output (NFR-3) -- ordering is always explicit.
 */
export function buildContext(input: BuildContextInput): DomainContext {
  const teachers = new Map<string, TeacherView>();
  const qualifiedBySubject = new Map<string, Set<string>>();

  for (const s of input.subjects) qualifiedBySubject.set(s.id, new Set());

  for (const t of input.teachers) {
    teachers.set(t.id, t);
    if (!t.active) continue;
    for (const subjectId of t.subjectIds) {
      let set = qualifiedBySubject.get(subjectId);
      if (!set) {
        set = new Set();
        qualifiedBySubject.set(subjectId, set);
      }
      set.add(t.id);
    }
  }

  const classesByTeacher = new Map<string, Set<string>>();
  for (const t of input.teachers) {
    if (t.classGroupIds.length > 0) classesByTeacher.set(t.id, new Set(t.classGroupIds));
  }

  const classSubjectRules = buildClassSubjectRules(input.teachers);

  const unavailableByTeacher = new Map<string, Set<string>>();
  for (const u of input.unavailability) {
    let set = unavailableByTeacher.get(u.teacherId);
    if (!set) {
      set = new Set();
      unavailableByTeacher.set(u.teacherId, set);
    }
    set.add(slotKey(u));
  }

  return {
    grid: {
      teachingDays: input.grid.teachingDays,
      periodsPerDay: input.grid.periodsPerDay,
      nonTeachingPeriods: [...new Set(input.grid.nonTeachingPeriods ?? [])].sort((a, b) => a - b),
      maxPeriodsPerDay: input.grid.maxPeriodsPerDay ?? null,
    },
    teachers,
    subjects: new Map(input.subjects.map((s) => [s.id, s])),
    classGroups: new Map(input.classGroups.map((c) => [c.id, c])),
    qualifiedBySubject,
    unavailableByTeacher,
    classesByTeacher,
    classSubjectRules,
  };
}

export function buildClassSubjectRules(
  teachers: Array<Pick<TeacherView, 'id' | 'classSubjects'>>,
): Map<string, Map<string, Set<string>>> {
  const out = new Map<string, Map<string, Set<string>>>();
  for (const t of teachers) {
    for (const { classGroupId, subjectId } of t.classSubjects ?? []) {
      let byClass = out.get(t.id);
      if (!byClass) out.set(t.id, (byClass = new Map()));
      let subjects = byClass.get(classGroupId);
      if (!subjects) byClass.set(classGroupId, (subjects = new Set()));
      subjects.add(subjectId);
    }
  }
  return out;
}

/**
 * The teaching slots of the grid, in deterministic (day, period) order.
 * Non-teaching periods are excluded (H8), so every caller that enumerates
 * placeable slots skips break and lunch without having to remember to.
 */
export function allSlots(grid: GridShape): Slot[] {
  const free = new Set(grid.nonTeachingPeriods);
  const out: Slot[] = [];
  for (let day = 1; day <= grid.teachingDays; day++) {
    for (let period = 1; period <= grid.periodsPerDay; period++) {
      if (free.has(period)) continue;
      out.push({ day, period });
    }
  }
  return out;
}

/** Teaching periods per day, after breaks are removed. */
export const teachingPeriodsPerDay = (grid: GridShape): number =>
  grid.periodsPerDay - new Set(grid.nonTeachingPeriods.filter((p) => p >= 1 && p <= grid.periodsPerDay)).size;

/** Teaching slots in the week: the real capacity of one class group. */
export const slotCount = (grid: GridShape): number => grid.teachingDays * teachingPeriodsPerDay(grid);

export const isTeachingPeriod = (grid: GridShape, period: number): boolean =>
  !grid.nonTeachingPeriods.includes(period);

export function inBounds(grid: GridShape, slot: Slot): boolean {
  return (
    Number.isInteger(slot.day) &&
    Number.isInteger(slot.period) &&
    slot.day >= 1 &&
    slot.day <= grid.teachingDays &&
    slot.period >= 1 &&
    slot.period <= grid.periodsPerDay
  );
}

export function isQualified(ctx: DomainContext, teacherId: string, subjectId: string): boolean {
  return ctx.qualifiedBySubject.get(subjectId)?.has(teacherId) ?? false;
}

export function isUnavailable(ctx: DomainContext, teacherId: string, slot: Slot): boolean {
  return ctx.unavailableByTeacher.get(teacherId)?.has(slotKey(slot)) ?? false;
}

/**
 * H7 -- may this teacher be assigned to this class group?
 *
 * True when the teacher has no restriction recorded; the allow-list is opt-in
 * so that adding a class group does not silently exclude every teacher.
 */
export function canTeachClass(ctx: DomainContext, teacherId: string, classGroupId: string): boolean {
  const allowed = ctx.classesByTeacher.get(teacherId);
  return !allowed || allowed.size === 0 || allowed.has(classGroupId);
}

/**
 * May this teacher take this subject in this class group?
 *
 * Where the teacher has class-and-subject assignments for the class, those
 * decide: exactly the listed subjects, ignoring qualifications and the H7
 * allow-list. Elsewhere it is H1 (qualified) and H7 (class allowed).
 */
export function canTeach(
  ctx: DomainContext,
  teacherId: string,
  classGroupId: string,
  subjectId: string,
): boolean {
  const rules = ctx.classSubjectRules.get(teacherId)?.get(classGroupId);
  if (rules) return rules.has(subjectId);
  return isQualified(ctx, teacherId, subjectId) && canTeachClass(ctx, teacherId, classGroupId);
}

const eligibleCache = new WeakMap<DomainContext, Map<string, string[]>>();

/** Active teachers who may take the subject in the class (see canTeach), sorted. */
export function eligibleFor(
  ctx: DomainContext,
  subjectId: string,
  classGroupId: string,
): string[] {
  let cache = eligibleCache.get(ctx);
  if (!cache) eligibleCache.set(ctx, (cache = new Map()));
  const key = `${classGroupId}\u0000${subjectId}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const ids = new Set<string>();
  for (const id of ctx.qualifiedBySubject.get(subjectId) ?? []) ids.add(id);
  for (const [id, byClass] of ctx.classSubjectRules) if (byClass.get(classGroupId)?.has(subjectId)) ids.add(id);
  const out = [...ids]
    .filter((id) => ctx.teachers.get(id)?.active && canTeach(ctx, id, classGroupId, subjectId))
    .sort();
  cache.set(key, out);
  return out;
}

/**
 * S6 -- the other half of a bell pair. Periods pair up 1-2, 3-4, 5-6, 7-8: 72
 * of the 77 double periods on the school's printed timetable start on an odd
 * period. Null when the partner is off the grid or is a non-teaching period.
 */
export function pairPartner(grid: GridShape, period: number): number | null {
  const partner = period % 2 === 1 ? period + 1 : period - 1;
  if (partner < 1 || partner > grid.periodsPerDay) return null;
  return grid.nonTeachingPeriods.includes(partner) ? null : partner;
}
