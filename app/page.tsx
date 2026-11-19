import { unstable_noStore as noStore } from 'next/cache';
import { currentUser } from '@/lib/authz';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/db/client';
import {
  dayIndexFor,
  listSpecialDays,
  loadSpecialDayContext,
  toSpecialDayView,
  getDraftVersion,
  getPublishedVersion,
  getGridConfig,
  isoDate,
  listRequirements,
  listSubstitutions,
  loadDomainContext,
  toAbsenceView,
  toAssignmentView,
  toClassGroupView,
  toSubjectView,
  toTeacherView,
} from '@/lib/db/repositories';
import { validateTimetable } from '@/lib/domain/validate';
import { allocate } from '@/lib/domain/allocate';
import { solverLimits, solverWeights } from '@/lib/config';
import { AppShell } from '@/components/shell/AppShell';
import {
  deriveSpecialDayPlan,
  planToRequirements,
  specialDayCapacity,
} from '@/lib/domain/specialDay';
import type { AppData, SpecialDayDetail } from '@/lib/view';
import { toIntArray } from '@/lib/db/json';

/**
 * TDD 9.1 -- one route. The whole product is a single Server Component that
 * loads everything the three tabs need, so cross-panel feedback (edit a
 * teacher's maximum, see the violation appear on the grid) needs no round trip
 * beyond the action that caused it.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; class?: string; teacher?: string; view?: string; date?: string }>;
}) {
  noStore();
  const user = await currentUser();
  if (!user) redirect('/login');

  const params = await searchParams;
  const date = params.date ?? isoDate(new Date());

  const [config, ctx, requirements, teachers, subjects, classGroups, unavailability, published, draft] =
    await Promise.all([
      getGridConfig(),
      loadDomainContext(),
      listRequirements(),
      prisma.teacher.findMany({
        include: { subjects: true, classGroups: true, classSubjects: true },
        orderBy: { name: 'asc' },
      }),
      prisma.subject.findMany({ orderBy: { name: 'asc' } }),
      prisma.classGroup.findMany({ orderBy: [{ gradeLevel: 'asc' }, { name: 'asc' }] }),
      prisma.unavailability.findMany(),
      getPublishedVersion(),
      getDraftVersion(),
    ]);

  const specialDayRows = await listSpecialDays();

  const [absences, substitutions] = await Promise.all([
    prisma.absence.findMany({
      where: { date: new Date(`${date}T00:00:00.000Z`) },
      include: { teacher: true },
      orderBy: { teacherId: 'asc' },
    }),
    listSubstitutions(date),
  ]);

  // The grid under review is the draft when one exists, otherwise the
  // published timetable. Violations always describe what is on screen.
  const activeAssignments = (draft ?? published)?.assignments.map(toAssignmentView) ?? [];
  const violations = validateTimetable(activeAssignments, ctx, requirements);

  // FR-9 -- unplaced requirements are recomputed for the grid on screen, so
  // the panel stays truthful after manual deletions, not only after Generate.
  const unplaced =
    activeAssignments.length > 0 || requirements.length > 0
      ? allocate({
          ctx,
          requirements,
          locked: activeAssignments.map((a) => ({ ...a, locked: true })),
          weights: solverWeights(),
          limits: solverLimits(),
        }).unplaced
      : [];

  // Each special day is validated against its own one-day context: only the
  // staff and classes taking part (lib/domain/specialDay.ts).
  const weeklyPublished = (published?.assignments ?? []).map(toAssignmentView);
  const specialDays: SpecialDayDetail[] = await Promise.all(
    specialDayRows.map(async (row) => {
      const day = toSpecialDayView(row);
      const dayCtx = await loadSpecialDayContext(day);
      const plan = deriveSpecialDayPlan(day, requirements, weeklyPublished, dayCtx);
      const draftVersion = row.versions.find((v) => v.state === 'DRAFT');
      const publishedVersion = row.versions.find((v) => v.state === 'PUBLISHED');
      const current = draftVersion ?? publishedVersion;
      const assignments = (current?.assignments ?? []).map(toAssignmentView);
      const planRequirements = planToRequirements(plan);

      return {
        ...day,
        capacity: specialDayCapacity(day),
        plan,
        draft: draftVersion
          ? { versionId: draftVersion.id, assignments: draftVersion.assignments.map(toAssignmentView) }
          : null,
        published: publishedVersion
          ? {
              versionId: publishedVersion.id,
              publishedAt: publishedVersion.publishedAt?.toISOString() ?? null,
              assignments: publishedVersion.assignments.map(toAssignmentView),
            }
          : null,
        violations: validateTimetable(assignments, dayCtx, planRequirements),
        unplaced:
          assignments.length > 0
            ? allocate({
                ctx: dayCtx,
                requirements: planRequirements,
                locked: assignments.map((a) => ({ ...a, locked: true })),
                weights: solverWeights(),
                limits: solverLimits(),
              }).unplaced
            : [],
      };
    }),
  );

  const data: AppData = {
    grid: {
      teachingDays: config.teachingDays,
      periodsPerDay: config.periodsPerDay,
      nonTeachingPeriods: toIntArray(config.nonTeachingPeriods),
      maxPeriodsPerDay: config.maxPeriodsPerDay,
      periodLabels: Array.isArray(config.periodLabels)
        ? (config.periodLabels as string[])
        : Array.from({ length: config.periodsPerDay }, (_, i) => `P${i + 1}`),
    },
    teachers: teachers.map(toTeacherView),
    subjects: subjects.map(toSubjectView),
    classGroups: classGroups.map(toClassGroupView),
    requirements,
    unavailability: unavailability.map((u) => ({ teacherId: u.teacherId, day: u.day, period: u.period })),
    published: published
      ? {
          versionId: published.id,
          publishedAt: published.publishedAt?.toISOString() ?? null,
          assignments: published.assignments.map(toAssignmentView),
        }
      : null,
    draft: draft
      ? {
          versionId: draft.id,
          createdAt: draft.createdAt.toISOString(),
          assignments: draft.assignments.map(toAssignmentView),
        }
      : null,
    violations,
    unplaced,
    date,
    dayForDate: dayIndexFor(date),
    absences: absences.map((a) => ({ ...toAbsenceView(a), teacherName: a.teacher.name, reason: a.reason })),
    substitutions,
    specialDays,
  };

  return <AppShell data={data} params={params} userEmail={user.email} />;
}
