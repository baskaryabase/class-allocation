import { toIntArray } from './json';
import { prisma } from './client';
import { buildContext } from '@/lib/domain/context';
import { specialDayContext } from '@/lib/domain/specialDay';
import type {
  AbsenceView,
  AssignmentView,
  ClassGroupView,
  DomainContext,
  RequirementView,
  SubjectView,
  SpecialDayView,
  SubstitutionView,
  TeacherView,
} from '@/lib/domain/types';

export const SINGLETON = 'singleton';

/** The default period labels for a fresh grid. */
const defaultLabels = (periodsPerDay: number) =>
  Array.from({ length: periodsPerDay }, (_, i) => `P${i + 1}`);

export async function getGridConfig() {
  const existing = await prisma.gridConfig.findUnique({ where: { id: SINGLETON } });
  if (existing) return existing;
  return prisma.gridConfig.create({
    data: {
      id: SINGLETON,
      teachingDays: 5,
      periodsPerDay: 8,
      periodLabels: defaultLabels(8),
      nonTeachingPeriods: [],
    },
  });
}

export async function loadDomainContext(): Promise<DomainContext> {
  const [config, teachers, subjects, classGroups, unavailability] = await Promise.all([
    getGridConfig(),
    prisma.teacher.findMany({
      include: { subjects: true, classGroups: true, classSubjects: true },
      orderBy: { name: 'asc' },
    }),
    prisma.subject.findMany({ orderBy: { name: 'asc' } }),
    prisma.classGroup.findMany({ orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }] }),
    prisma.unavailability.findMany(),
  ]);

  return buildContext({
    grid: {
      teachingDays: config.teachingDays,
      periodsPerDay: config.periodsPerDay,
      nonTeachingPeriods: toIntArray(config.nonTeachingPeriods),
      maxPeriodsPerDay: config.maxPeriodsPerDay,
    },
    teachers: teachers.map(toTeacherView),
    subjects: subjects.map(toSubjectView),
    classGroups: classGroups.map(toClassGroupView),
    unavailability: unavailability.map((u) => ({ teacherId: u.teacherId, day: u.day, period: u.period })),
  });
}

export const toTeacherView = (t: {
  id: string;
  name: string;
  shortName?: string | null;
  email: string;
  maxPeriodsPerWeek: number;
  active: boolean;
  subjects: Array<{ subjectId: string }>;
  classGroups?: Array<{ classGroupId: string }>;
  classSubjects?: Array<{ classGroupId: string; subjectId: string }>;
}): TeacherView => ({
  id: t.id,
  name: t.name,
  shortName: t.shortName ?? null,
  email: t.email,
  maxPeriodsPerWeek: t.maxPeriodsPerWeek,
  active: t.active,
  subjectIds: t.subjects.map((s) => s.subjectId).sort(),
  classGroupIds: (t.classGroups ?? []).map((c) => c.classGroupId).sort(),
  classSubjects: (t.classSubjects ?? [])
    .map((c) => ({ classGroupId: c.classGroupId, subjectId: c.subjectId }))
    .sort((a, b) => (a.classGroupId + a.subjectId < b.classGroupId + b.subjectId ? -1 : 1)),
});

export const toSubjectView = (s: {
  id: string;
  name: string;
  code: string;
  colorHex: string;
  core: boolean;
}): SubjectView => ({ id: s.id, name: s.name, code: s.code, colorHex: s.colorHex, core: s.core });

export const toClassGroupView = (c: {
  id: string;
  name: string;
  gradeLevel: number;
  classTeacherId?: string | null;
  strength?: number | null;
  medium?: string | null;
}): ClassGroupView => ({
  id: c.id,
  name: c.name,
  gradeLevel: c.gradeLevel,
  classTeacherId: c.classTeacherId ?? null,
  strength: c.strength ?? null,
  medium: c.medium ?? null,
});

export const toAssignmentView = (a: {
  id: string;
  classGroupId: string;
  subjectId: string;
  teacherId: string;
  day: number;
  period: number;
  locked: boolean;
}): AssignmentView => ({
  id: a.id,
  classGroupId: a.classGroupId,
  subjectId: a.subjectId,
  teacherId: a.teacherId,
  day: a.day,
  period: a.period,
  locked: a.locked,
});

export async function listRequirements(): Promise<RequirementView[]> {
  const rows = await prisma.requirement.findMany({ orderBy: [{ classGroupId: 'asc' }, { subjectId: 'asc' }] });
  return rows.map((r) => ({
    id: r.id,
    classGroupId: r.classGroupId,
    subjectId: r.subjectId,
    periodsPerWeek: r.periodsPerWeek,
  }));
}

/** The weekly timetable. `specialDayId: null` is what makes it the weekly one. */
export async function getPublishedVersion() {
  return prisma.timetableVersion.findFirst({
    where: { state: 'PUBLISHED', specialDayId: null },
    include: { assignments: true },
    orderBy: { publishedAt: 'desc' },
  });
}

export async function getDraftVersion() {
  return prisma.timetableVersion.findFirst({
    where: { state: 'DRAFT', specialDayId: null },
    include: { assignments: true },
    orderBy: { createdAt: 'desc' },
  });
}

// ---------- Special days ----------

export async function listSpecialDays() {
  return prisma.specialDay.findMany({
    include: {
      classGroups: true,
      teachers: true,
      versions: {
        where: { state: { in: ['DRAFT', 'PUBLISHED'] } },
        include: { assignments: true },
        orderBy: { createdAt: 'desc' },
      },
    },
    orderBy: { date: 'asc' },
  });
}

export const toSpecialDayView = (d: {
  id: string;
  date: Date;
  label: string | null;
  periodsPerDay: number;
  periodLabels: unknown;
  nonTeachingPeriods: unknown;
  classGroups: Array<{ classGroupId: string }>;
  teachers: Array<{ teacherId: string }>;
}): SpecialDayView => ({
  id: d.id,
  date: isoDate(d.date),
  label: d.label,
  periodsPerDay: d.periodsPerDay,
  periodLabels: Array.isArray(d.periodLabels)
    ? (d.periodLabels as string[])
    : Array.from({ length: d.periodsPerDay }, (_, i) => `P${i + 1}`),
  nonTeachingPeriods: toIntArray(d.nonTeachingPeriods).sort((a, b) => a - b),
  classGroupIds: d.classGroups.map((c) => c.classGroupId).sort(),
  teacherIds: d.teachers.map((t) => t.teacherId).sort(),
});

/**
 * The domain context for a special day: only the staff and classes taking
 * part, with that date's absences applied. See lib/domain/specialDay.ts.
 */
export async function loadSpecialDayContext(day: SpecialDayView) {
  const [teachers, subjects, classGroups, absences] = await Promise.all([
    prisma.teacher.findMany({ include: { subjects: true, classGroups: true, classSubjects: true } }),
    prisma.subject.findMany({ orderBy: { name: 'asc' } }),
    prisma.classGroup.findMany({ orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }] }),
    prisma.absence.findMany({ where: { date: parseIsoDate(day.date) } }),
  ]);

  return specialDayContext({
    day,
    teachers: teachers.map(toTeacherView),
    subjects: subjects.map(toSubjectView),
    classGroups: classGroups.map(toClassGroupView),
    absences: absences.map(toAbsenceView),
  });
}

export async function listAssignments(versionId: string): Promise<AssignmentView[]> {
  const rows = await prisma.assignment.findMany({
    where: { versionId },
    orderBy: [{ day: 'asc' }, { period: 'asc' }, { classGroupId: 'asc' }],
  });
  return rows.map(toAssignmentView);
}

export const toAbsenceView = (a: {
  id: string;
  teacherId: string;
  date: Date;
  allDay: boolean;
  periods: unknown;
}): AbsenceView => ({
  id: a.id,
  teacherId: a.teacherId,
  date: isoDate(a.date),
  allDay: a.allDay,
  periods: toIntArray(a.periods),
});

export const toSubstitutionView = (s: {
  id: string;
  absenceId: string;
  assignmentId: string;
  substituteTeacherId: string;
  date: Date;
}): SubstitutionView => ({
  id: s.id,
  absenceId: s.absenceId,
  assignmentId: s.assignmentId,
  substituteTeacherId: s.substituteTeacherId,
  date: isoDate(s.date),
});

/** YYYY-MM-DD in UTC. @db.Date columns come back as a UTC midnight Date. */
export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

/** Parses YYYY-MM-DD into the UTC midnight Date a @db.Date column expects. */
export const parseIsoDate = (s: string): Date => new Date(`${s}T00:00:00.000Z`);

/**
 * Grid day index for an ISO date, 1 = Monday. A 6-day school week maps
 * Saturday to day 6; Sunday is 7 and therefore never inside a 5-day grid.
 */
export function dayIndexFor(isoDateString: string): number {
  const jsDay = parseIsoDate(isoDateString).getUTCDay(); // 0 = Sunday
  return jsDay === 0 ? 7 : jsDay;
}

export async function listAbsences(date: string) {
  const rows = await prisma.absence.findMany({
    where: { date: parseIsoDate(date) },
    include: { teacher: true },
    orderBy: { teacherId: 'asc' },
  });
  return rows;
}

export async function listSubstitutions(date: string): Promise<SubstitutionView[]> {
  const rows = await prisma.substitution.findMany({ where: { date: parseIsoDate(date) } });
  return rows.map(toSubstitutionView);
}
