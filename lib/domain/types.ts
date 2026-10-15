/**
 * Core domain types -- TDD Appendix A.
 *
 * Everything in lib/domain is a PURE function over plain data: no Prisma
 * import, no async, no system clock (TDD 5.2). These types are the boundary.
 */

export type Slot = { day: number; period: number };

/** Canonical string key for a slot. Used for Set membership. */
export const slotKey = (s: Slot): string => `${s.day}:${s.period}`;

export type TeacherView = {
  id: string;
  name: string;
  /** Printed initials, e.g. "SG". Display-only; the solver never reads it. */
  shortName?: string | null;
  email: string;
  maxPeriodsPerWeek: number;
  active: boolean;
  subjectIds: string[];
  /**
   * H7 -- the class groups this teacher may be assigned to.
   *
   * An empty list means no restriction: the teacher can take any class group.
   * The restriction is the exception worth recording, exactly as with
   * unavailability, so a teacher who takes anyone stores nothing.
   */
  classGroupIds: string[];
  /**
   * Class-and-subject assignments. Where a teacher has any entry for a class,
   * those entries are exactly the subjects they take there -- qualifications
   * and the H7 allow-list do not apply to that class. Lets a maths specialist
   * take Tamil in one class without being offered Tamil everywhere.
   */
  classSubjects?: Array<{ classGroupId: string; subjectId: string }>;
};

export type SubjectView = {
  id: string;
  name: string;
  code: string;
  colorHex: string;
  /** Maths / sciences / languages -- soft constraint S5. */
  core: boolean;
};

export type ClassGroupView = {
  id: string;
  name: string;
  gradeLevel: number;
  /**
   * Display-only: the solver and validator never read these. Optional so the
   * pure domain and its fixtures stay unaware of class-details metadata.
   */
  classTeacherId?: string | null;
  strength?: number | null;
  medium?: string | null;
};

export type RequirementView = {
  id: string;
  classGroupId: string;
  subjectId: string;
  periodsPerWeek: number;
};

export type AssignmentView = {
  id: string;
  classGroupId: string;
  subjectId: string;
  teacherId: string;
  day: number;
  period: number;
  locked: boolean;
};

export type GridShape = {
  teachingDays: number;
  periodsPerDay: number;
  /**
   * H8 -- 1-based period indices that carry no teaching: break, lunch,
   * assembly. Grid-wide, so they are free for every class group. The solver
   * never offers them and the validator rejects anything placed in one.
   */
  nonTeachingPeriods: number[];
  /**
   * H9 -- the most periods one teacher may teach in a single day. Null or
   * absent means no limit. Optional so grids without the rule (a special day)
   * are untouched.
   */
  maxPeriodsPerDay?: number | null;
};

export type DomainContext = {
  grid: GridShape;
  teachers: Map<string, TeacherView>;
  subjects: Map<string, SubjectView>;
  classGroups: Map<string, ClassGroupView>;
  /** subjectId -> teacherIds */
  qualifiedBySubject: Map<string, Set<string>>;
  /** teacherId -> "day:period" */
  unavailableByTeacher: Map<string, Set<string>>;
  /**
   * teacherId -> classGroupIds the teacher is restricted to. A teacher absent
   * from this map, or mapped to an empty set, is unrestricted (H7).
   */
  classesByTeacher: Map<string, Set<string>>;
  /** teacherId -> classGroupId -> subjectIds the teacher takes there. */
  classSubjectRules: Map<string, Map<string, Set<string>>>;
};

export type SoftWeights = {
  /**
   * S7 -- keep each teacher's days even, relative to the daily limit. A
   * teacher with exactly 5 x limit periods has to land on the limit every day,
   * and a greedy pass that fills days unevenly strands the last periods.
   * Only applies when a daily limit is set.
   */
  dayBalance: number;
  /** S6 -- completing a double period aligned to the bell pairs (1-2, 3-4, ...). */
  pair: number;
  continuity: number;
  balance: number;
  spread: number;
  consecutive: number;
  earlySlot: number;
};

/** TDD 7.1 -- weights are configuration, not code. */
export const DEFAULT_WEIGHTS: SoftWeights = {
  // Tuned against the school's printed timetable (scripts/replay-existing.ts):
  // 15 puts ~45% of periods in back-to-back blocks, against 40% on paper.
  // Higher overshoots (35 gives ~60%) without placing more; 0 gives 29%.
  pair: 15,
  dayBalance: 20,
  continuity: 40,
  balance: 25,
  spread: 20,
  consecutive: 10,
  earlySlot: 5,
};

export type SolverLimits = { maxBacktracks: number; maxUnwind: number };

export const DEFAULT_LIMITS: SolverLimits = { maxBacktracks: 200, maxUnwind: 8 };

export type AllocationInput = {
  ctx: DomainContext;
  requirements: RequirementView[];
  locked: AssignmentView[];
  weights: SoftWeights;
  limits: SolverLimits;
};

export type UnplacedReason =
  | { code: 'NO_QUALIFIED_TEACHER'; subjectId: string }
  | { code: 'NO_TEACHING_PERIODS'; classGroupId: string }
  | { code: 'NO_TEACHER_FOR_CLASS'; subjectId: string; classGroupId: string }
  | { code: 'ALL_QUALIFIED_UNAVAILABLE'; subjectId: string; teacherIds: string[] }
  | { code: 'ALL_QUALIFIED_AT_CAPACITY'; teacherIds: string[] }
  | { code: 'ALL_QUALIFIED_AT_DAILY_LIMIT'; teacherIds: string[]; limit: number }
  | { code: 'NO_FREE_SLOT_FOR_CLASS'; classGroupId: string }
  | { code: 'SEARCH_EXHAUSTED' };

export type Unplaced = {
  classGroupId: string;
  subjectId: string;
  periodsMissing: number;
  reason: UnplacedReason;
  message: string;
};

export type AllocationStats = {
  workItems: number;
  placed: number;
  backtracks: number;
  durationMs: number;
  /** How many orderings were tried before this result was kept. */
  attempts: number;
};

export type AllocationResult = {
  assignments: AssignmentView[];
  unplaced: Unplaced[];
  stats: AllocationStats;
};

export type ViolationCode =
  | 'UNQUALIFIED'
  | 'NOT_ASSIGNED_TO_CLASS'
  | 'UNAVAILABLE'
  | 'TEACHER_DOUBLE_BOOKED'
  | 'CLASS_DOUBLE_BOOKED'
  | 'OVERLOADED'
  | 'OVER_DAILY_LOAD'
  | 'OUT_OF_BOUNDS'
  | 'NON_TEACHING_SLOT'
  | 'REQUIREMENT_UNMET'
  | 'TEACHER_IDLE';

export type Violation = {
  code: ViolationCode;
  severity: 'ERROR' | 'WARNING';
  message: string;
  assignmentIds: string[];
  teacherId?: string;
  classGroupId?: string;
  slot?: Slot;
};

export type RankedSubstitute = {
  teacherId: string;
  teacherName: string;
  qualified: boolean;
  /** Whether the class group is within this teacher's H7 restriction. */
  assignedToClass: boolean;
  score: number;
  loadThatDay: number;
  weeklyLoad: number;
  maxPeriodsPerWeek: number;
  /** Human-readable ranking rationale, shown in the UI. */
  reasons: string[];
};

export type AbsenceView = {
  id: string;
  teacherId: string;
  /** ISO date, YYYY-MM-DD. Never a Date -- the domain does not read a clock. */
  date: string;
  allDay: boolean;
  periods: number[];
};

export type SubstitutionView = {
  id: string;
  absenceId: string;
  assignmentId: string;
  substituteTeacherId: string;
  date: string;
};

/** ISO weekday-ish day index (1 = first teaching day) for a date string. */
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export function dayName(day: number): string {
  return DAY_NAMES[day - 1] ?? `Day ${day}`;
}

// ---------------------------------------------------------------------------
// Special days
// ---------------------------------------------------------------------------

/**
 * A one-off teaching day outside the weekly grid -- a working Saturday.
 *
 * Attendance is explicit on both sides: only `classGroupIds` come in, and
 * only `teacherIds` are on site. Weekly unavailability does NOT carry over,
 * because it describes a normal week; a part-timer who never works Wednesdays
 * may still come in on a Saturday, and their opting in is the signal that
 * matters. Absences recorded for the date still apply, which is where
 * period-level "only the morning" comes from.
 */
export type SpecialDayView = {
  id: string;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  label: string | null;
  periodsPerDay: number;
  periodLabels: string[];
  nonTeachingPeriods: number[];
  classGroupIds: string[];
  teacherIds: string[];
};

/** One line of the plan the solver is asked to satisfy for a special day. */
export type SpecialDayPlanItem = {
  classGroupId: string;
  subjectId: string;
  periods: number;
  /** Why this subject got these periods, rendered for the UI. */
  rationale: string;
};
