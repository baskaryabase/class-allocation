import { dayName, type AssignmentView, type DomainContext, type RequirementView, type Violation, type Slot } from './types';

/**
 * TDD 7.5 -- the validator.
 *
 * Deliberately a SEPARATE implementation from the solver's constraint checks.
 * If both were the same code, a bug in the constraint logic would produce an
 * invalid timetable that validates cleanly. This file therefore takes the
 * naive, obvious approach everywhere: count things up from scratch, compare
 * against the rule, and never share a helper with allocate.ts.
 *
 * The solver proposes; the validator disposes.
 */
export function validateTimetable(
  grid: AssignmentView[],
  ctx: DomainContext,
  requirements: RequirementView[] = [],
): Violation[] {
  const violations: Violation[] = [];

  // --- H6: slot coordinates fall within the configured grid ---------------
  for (const a of grid) {
    const { teachingDays, periodsPerDay } = ctx.grid;
    const ok =
      Number.isInteger(a.day) &&
      Number.isInteger(a.period) &&
      a.day >= 1 &&
      a.day <= teachingDays &&
      a.period >= 1 &&
      a.period <= periodsPerDay;
    if (!ok) {
      violations.push({
        code: 'OUT_OF_BOUNDS',
        severity: 'ERROR',
        message: `${label(ctx, a)} sits at day ${a.day}, period ${a.period}, outside the ${teachingDays} x ${periodsPerDay} grid.`,
        assignmentIds: [a.id],
        teacherId: a.teacherId,
        classGroupId: a.classGroupId,
        slot: { day: a.day, period: a.period },
      });
    }
  }

  // --- H8: the slot is a teaching period ----------------------------------
  for (const a of grid) {
    if (!ctx.grid.nonTeachingPeriods.includes(a.period)) continue;
    violations.push({
      code: 'NON_TEACHING_SLOT',
      severity: 'ERROR',
      message: `${label(ctx, a)} is placed in period ${a.period}, which is marked as non-teaching.`,
      assignmentIds: [a.id],
      teacherId: a.teacherId,
      classGroupId: a.classGroupId,
      slot: { day: a.day, period: a.period },
    });
  }

  // --- H1: the assigned teacher is qualified for the subject ---------------
  for (const a of grid) {
    const teacher = ctx.teachers.get(a.teacherId);
    const subjectName = ctx.subjects.get(a.subjectId)?.name ?? a.subjectId;
    if (!teacher) {
      violations.push({
        code: 'UNQUALIFIED',
        severity: 'ERROR',
        message: `Assignment references unknown teacher ${a.teacherId}.`,
        assignmentIds: [a.id],
        teacherId: a.teacherId,
        classGroupId: a.classGroupId,
        slot: { day: a.day, period: a.period },
      });
      continue;
    }
    // A class-and-subject assignment for this class replaces H1 and H7 there.
    if (ctx.classSubjectRules.get(a.teacherId)?.has(a.classGroupId)) continue;
    if (!teacher.subjectIds.includes(a.subjectId)) {
      violations.push({
        code: 'UNQUALIFIED',
        severity: 'ERROR',
        message: `${teacher.name} is not qualified to teach ${subjectName}.`,
        assignmentIds: [a.id],
        teacherId: a.teacherId,
        classGroupId: a.classGroupId,
        slot: { day: a.day, period: a.period },
      });
    }
  }

  // --- H7: the assigned teacher takes this class group ---------------------
  // Teachers with class-and-subject assignments for a class are held to
  // exactly those subjects there, instead of H1 and the allow-list.
  for (const a of grid) {
    const rules = ctx.classSubjectRules.get(a.teacherId)?.get(a.classGroupId);
    if (rules) {
      if (!rules.has(a.subjectId)) {
        violations.push({
          code: 'NOT_ASSIGNED_TO_CLASS',
          severity: 'ERROR',
          message: `${teacherName(ctx, a.teacherId)} is not assigned to teach ${ctx.subjects.get(a.subjectId)?.name ?? a.subjectId} in ${className(ctx, a.classGroupId)}.`,
          assignmentIds: [a.id],
          teacherId: a.teacherId,
          classGroupId: a.classGroupId,
          slot: { day: a.day, period: a.period },
        });
      }
      continue;
    }
    const allowed = ctx.classesByTeacher.get(a.teacherId);
    if (!allowed || allowed.size === 0) continue; // unrestricted
    if (!allowed.has(a.classGroupId)) {
      violations.push({
        code: 'NOT_ASSIGNED_TO_CLASS',
        severity: 'ERROR',
        message: `${teacherName(ctx, a.teacherId)} is not assigned to teach ${className(ctx, a.classGroupId)}.`,
        assignmentIds: [a.id],
        teacherId: a.teacherId,
        classGroupId: a.classGroupId,
        slot: { day: a.day, period: a.period },
      });
    }
  }

  // --- H2: no unavailability at that slot ----------------------------------
  for (const a of grid) {
    const blocked = ctx.unavailableByTeacher.get(a.teacherId);
    if (blocked?.has(`${a.day}:${a.period}`)) {
      violations.push({
        code: 'UNAVAILABLE',
        severity: 'ERROR',
        message: `${teacherName(ctx, a.teacherId)} is unavailable on ${dayName(a.day)} period ${a.period}.`,
        assignmentIds: [a.id],
        teacherId: a.teacherId,
        classGroupId: a.classGroupId,
        slot: { day: a.day, period: a.period },
      });
    }
  }

  // --- H3: a teacher holds at most one assignment per slot -----------------
  for (const [key, group] of groupBy(grid, (a) => `${a.teacherId}|${a.day}|${a.period}`)) {
    if (group.length <= 1) continue;
    const first = group[0]!;
    void key;
    violations.push({
      code: 'TEACHER_DOUBLE_BOOKED',
      severity: 'ERROR',
      message: `${teacherName(ctx, first.teacherId)} is booked for ${group.length} classes on ${dayName(first.day)} period ${first.period} (${group
        .map((a) => className(ctx, a.classGroupId))
        .join(', ')}).`,
      assignmentIds: group.map((a) => a.id),
      teacherId: first.teacherId,
      slot: { day: first.day, period: first.period },
    });
  }

  // --- H4: a class group holds at most one assignment per slot -------------
  for (const [, group] of groupBy(grid, (a) => `${a.classGroupId}|${a.day}|${a.period}`)) {
    if (group.length <= 1) continue;
    const first = group[0]!;
    violations.push({
      code: 'CLASS_DOUBLE_BOOKED',
      severity: 'ERROR',
      message: `${className(ctx, first.classGroupId)} has ${group.length} subjects on ${dayName(first.day)} period ${first.period} (${group
        .map((a) => subjectName(ctx, a.subjectId))
        .join(', ')}).`,
      assignmentIds: group.map((a) => a.id),
      classGroupId: first.classGroupId,
      slot: { day: first.day, period: first.period },
    });
  }

  // --- H5: total assignments <= maxPeriodsPerWeek --------------------------
  for (const [teacherId, group] of groupBy(grid, (a) => a.teacherId)) {
    const teacher = ctx.teachers.get(teacherId);
    if (!teacher) continue;
    if (group.length > teacher.maxPeriodsPerWeek) {
      violations.push({
        code: 'OVERLOADED',
        severity: 'ERROR',
        message: `${teacher.name} is assigned ${group.length} periods, above their maximum of ${teacher.maxPeriodsPerWeek}.`,
        assignmentIds: group.map((a) => a.id),
        teacherId,
      });
    }
  }

  // --- H9: at most maxPeriodsPerDay periods for a teacher on one day --------
  const dailyCap = ctx.grid.maxPeriodsPerDay ?? null;
  if (dailyCap !== null) {
    for (const [, group] of groupBy(grid, (a) => `${a.teacherId}|${a.day}`)) {
      if (group.length <= dailyCap) continue;
      const first = group[0]!;
      violations.push({
        code: 'OVER_DAILY_LOAD',
        severity: 'ERROR',
        message: `${teacherName(ctx, first.teacherId)} teaches ${group.length} periods on ${dayName(first.day)}, above the daily limit of ${dailyCap}.`,
        assignmentIds: group.map((a) => a.id),
        teacherId: first.teacherId,
        slot: { day: first.day, period: first.period },
      });
    }
  }

  // --- Warning: REQUIREMENT_UNMET (FR-19) ----------------------------------
  const placedCounts = new Map<string, number>();
  for (const a of grid) {
    const key = `${a.classGroupId}|${a.subjectId}`;
    placedCounts.set(key, (placedCounts.get(key) ?? 0) + 1);
  }
  for (const req of requirements) {
    const placed = placedCounts.get(`${req.classGroupId}|${req.subjectId}`) ?? 0;
    if (placed < req.periodsPerWeek) {
      violations.push({
        code: 'REQUIREMENT_UNMET',
        severity: 'WARNING',
        message: `${className(ctx, req.classGroupId)} has ${placed} of ${req.periodsPerWeek} required ${subjectName(ctx, req.subjectId)} periods.`,
        assignmentIds: [],
        classGroupId: req.classGroupId,
      });
    }
  }

  // --- Warning: TEACHER_IDLE ----------------------------------------------
  const assignedTeachers = new Set(grid.map((a) => a.teacherId));
  const idle = [...ctx.teachers.values()]
    .filter((t) => t.active && !assignedTeachers.has(t.id))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const t of idle) {
    violations.push({
      code: 'TEACHER_IDLE',
      severity: 'WARNING',
      message: `${t.name} has no assignments this week.`,
      assignmentIds: [],
      teacherId: t.id,
    });
  }

  return sortViolations(violations);
}

/** FR-20 -- publication gate. */
export function hasHardViolation(violations: Violation[]): boolean {
  return violations.some((v) => v.severity === 'ERROR');
}

/**
 * FR-17 -- legal target slots for a drag. Evaluated against the grid with the
 * dragged assignment removed, so moving a cell one slot to the right does not
 * report the cell colliding with itself.
 */
export function legalTargets(
  assignment: AssignmentView,
  grid: AssignmentView[],
  ctx: DomainContext,
): Slot[] {
  const others = grid.filter((a) => a.id !== assignment.id);
  const out: Slot[] = [];
  for (let day = 1; day <= ctx.grid.teachingDays; day++) {
    for (let period = 1; period <= ctx.grid.periodsPerDay; period++) {
      const moved: AssignmentView = { ...assignment, day, period };
      const violations = validateTimetable([...others, moved], ctx);
      const touchesMoved = violations.some(
        (v) => v.severity === 'ERROR' && v.assignmentIds.includes(moved.id),
      );
      if (!touchesMoved) out.push({ day, period });
    }
  }
  return out;
}

/** FR-14 -- teachers who could legally take over an existing assignment. */
export function eligibleTeachers(
  assignment: AssignmentView,
  grid: AssignmentView[],
  ctx: DomainContext,
): Array<{ teacherId: string; name: string; legal: boolean; reason?: string }> {
  const others = grid.filter((a) => a.id !== assignment.id);
  return [...ctx.teachers.values()]
    .filter((t) => t.active)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((t) => {
      const candidate: AssignmentView = { ...assignment, teacherId: t.id };
      const errors = validateTimetable([...others, candidate], ctx).filter(
        (v) => v.severity === 'ERROR' && v.assignmentIds.includes(candidate.id),
      );
      const first = errors[0];
      return first
        ? { teacherId: t.id, name: t.name, legal: false, reason: first.message }
        : { teacherId: t.id, name: t.name, legal: true };
    });
}

/** FR-23 -- workload summary. */
export function workloadSummary(
  grid: AssignmentView[],
  ctx: DomainContext,
): Array<{ teacherId: string; name: string; assigned: number; max: number; utilisation: number }> {
  const counts = new Map<string, number>();
  for (const a of grid) counts.set(a.teacherId, (counts.get(a.teacherId) ?? 0) + 1);
  return [...ctx.teachers.values()]
    .filter((t) => t.active)
    .map((t) => {
      const assigned = counts.get(t.id) ?? 0;
      return {
        teacherId: t.id,
        name: t.name,
        assigned,
        max: t.maxPeriodsPerWeek,
        utilisation: t.maxPeriodsPerWeek > 0 ? assigned / t.maxPeriodsPerWeek : 0,
      };
    })
    .sort((a, b) => b.utilisation - a.utilisation || (a.name < b.name ? -1 : 1));
}

// ---------------------------------------------------------------------------

const SEVERITY_ORDER: Record<string, number> = { ERROR: 0, WARNING: 1 };

function sortViolations(violations: Violation[]): Violation[] {
  return [...violations].sort((a, b) => {
    const s = SEVERITY_ORDER[a.severity]! - SEVERITY_ORDER[b.severity]!;
    if (s !== 0) return s;
    if (a.code !== b.code) return a.code < b.code ? -1 : 1;
    const da = a.slot?.day ?? 0;
    const db = b.slot?.day ?? 0;
    if (da !== db) return da - db;
    const pa = a.slot?.period ?? 0;
    const pb = b.slot?.period ?? 0;
    if (pa !== pb) return pa - pb;
    return a.message < b.message ? -1 : a.message > b.message ? 1 : 0;
  });
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const existing = out.get(k);
    if (existing) existing.push(item);
    else out.set(k, [item]);
  }
  return out;
}

const teacherName = (ctx: DomainContext, id: string) => ctx.teachers.get(id)?.name ?? id;
const subjectName = (ctx: DomainContext, id: string) => ctx.subjects.get(id)?.name ?? id;
const className = (ctx: DomainContext, id: string) => ctx.classGroups.get(id)?.name ?? id;
const label = (ctx: DomainContext, a: AssignmentView) =>
  `${subjectName(ctx, a.subjectId)} for ${className(ctx, a.classGroupId)}`;
