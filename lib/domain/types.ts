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

export type GridShape = { teachingDays: number; periodsPerDay: number };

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
};

export type SoftWeights = {
  continuity: number;
  balance: number;
  spread: number;
  consecutive: number;
  earlySlot: number;
};

/** TDD 7.1 -- weights are configuration, not code. */
export const DEFAULT_WEIGHTS: SoftWeights = {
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
  | { code: 'NO_TEACHER_FOR_CLASS'; subjectId: string; classGroupId: string }
  | { code: 'ALL_QUALIFIED_UNAVAILABLE'; subjectId: string; teacherIds: string[] }
  | { code: 'ALL_QUALIFIED_AT_CAPACITY'; teacherIds: string[] }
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
  | 'OUT_OF_BOUNDS'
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
