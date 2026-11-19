'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db/client';
import { assertDraftUnchanged } from '@/lib/db/publish';
import { action, DomainError } from '@/lib/actions/result';
import { SpecialDayIdInput, SpecialDayInput } from '@/lib/validation';
import { solverLimits, solverWeights } from '@/lib/config';
import { allocate } from '@/lib/domain/allocate';
import { hasHardViolation, validateTimetable } from '@/lib/domain/validate';
import {
  deriveSpecialDayPlan,
  planToRequirements,
  specialDayCapacity,
} from '@/lib/domain/specialDay';
import {
  getPublishedVersion,
  listAssignments,
  listRequirements,
  loadSpecialDayContext,
  parseIsoDate,
  toAssignmentView,
  toSpecialDayView,
} from '@/lib/db/repositories';

/**
 * A special day is a one-off teaching day outside the weekly grid. It reuses
 * the weekly machinery wholesale: its assignments live in a TimetableVersion
 * like any others, so validation, the publication gate, locking and editing
 * all work unchanged. What differs is the context it is generated against --
 * one day, only the staff and classes taking part (lib/domain/specialDay.ts).
 */

const normalise = (input: {
  periodsPerDay: number;
  periodLabels: string[];
  nonTeachingPeriods: number[];
}) => {
  const labels = Array.from(
    { length: input.periodsPerDay },
    (_, i) => input.periodLabels[i] ?? `P${i + 1}`,
  );
  const nonTeaching = [...new Set(input.nonTeachingPeriods)]
    .filter((p) => p >= 1 && p <= input.periodsPerDay)
    .sort((a, b) => a - b);
  if (nonTeaching.length >= input.periodsPerDay) {
    throw new DomainError('NO_TEACHING_PERIODS', 'A special day needs at least one teaching period.');
  }
  return { labels, nonTeaching };
};

export const createSpecialDay = action('createSpecialDay', SpecialDayInput, async (input) => {
  const { labels, nonTeaching } = normalise(input);

  const day = await prisma.specialDay.create({
    data: {
      date: parseIsoDate(input.date),
      label: input.label ?? null,
      periodsPerDay: input.periodsPerDay,
      periodLabels: labels,
      nonTeachingPeriods: nonTeaching,
      classGroups: { create: input.classGroupIds.map((classGroupId) => ({ classGroupId })) },
      teachers: { create: input.teacherIds.map((teacherId) => ({ teacherId })) },
    },
    include: { classGroups: true, teachers: true },
  });

  revalidatePath('/');
  return toSpecialDayView(day);
});

export const updateSpecialDay = action(
  'updateSpecialDay',
  SpecialDayInput.extend({ id: SpecialDayIdInput.shape.specialDayId }),
  async (input) => {
    const { labels, nonTeaching } = normalise(input);

    // Changing who comes in can invalidate an existing draft, so any draft for
    // this day is discarded rather than left describing a different school.
    const day = await prisma.$transaction(async (tx) => {
      await tx.specialDayClassGroup.deleteMany({ where: { specialDayId: input.id } });
      await tx.specialDayTeacher.deleteMany({ where: { specialDayId: input.id } });
      await tx.timetableVersion.deleteMany({ where: { specialDayId: input.id, state: 'DRAFT' } });
      return tx.specialDay.update({
        where: { id: input.id },
        data: {
          date: parseIsoDate(input.date),
          label: input.label ?? null,
          periodsPerDay: input.periodsPerDay,
          periodLabels: labels,
          nonTeachingPeriods: nonTeaching,
          classGroups: { create: input.classGroupIds.map((classGroupId) => ({ classGroupId })) },
          teachers: { create: input.teacherIds.map((teacherId) => ({ teacherId })) },
        },
        include: { classGroups: true, teachers: true },
      });
    });

    revalidatePath('/');
    return toSpecialDayView(day);
  },
);

export const deleteSpecialDay = action('deleteSpecialDay', SpecialDayIdInput, async ({ specialDayId }) => {
  await prisma.specialDay.delete({ where: { id: specialDayId } });
  revalidatePath('/');
  return { id: specialDayId };
});

/** The plan the solver will be asked to satisfy, shown before generating. */
export const previewSpecialDayPlan = action(
  'previewSpecialDayPlan',
  SpecialDayIdInput,
  async ({ specialDayId }) => {
    const { day, ctx, requirements, weekly } = await loadDay(specialDayId);
    return {
      capacity: specialDayCapacity(day),
      plan: deriveSpecialDayPlan(day, requirements, weekly, ctx),
    };
  },
);

export const generateSpecialDayDraft = action(
  'generateSpecialDayDraft',
  SpecialDayIdInput,
  async ({ specialDayId }) => {
    const { day, ctx, requirements, weekly, existing } = await loadDay(specialDayId);

    if (specialDayCapacity(day) <= 0) {
      throw new DomainError('NO_TEACHING_PERIODS', 'Every period of this day is marked non-teaching.');
    }

    const plan = deriveSpecialDayPlan(day, requirements, weekly, ctx);
    if (plan.length === 0) {
      throw new DomainError(
        'NO_PLAN',
        'The attending class groups have no curriculum requirements to draw on. Add requirements in Setup first.',
      );
    }

    const locked = existing.filter((a) => a.locked);
    const result = allocate({
      ctx,
      requirements: planToRequirements(plan),
      locked,
      weights: solverWeights(),
      limits: solverLimits(),
    });

    console.log(
      JSON.stringify({
        event: 'solver.run',
        scope: 'specialDay',
        date: day.date,
        teachers: ctx.teachers.size,
        classes: ctx.classGroups.size,
        slots: specialDayCapacity(day),
        workItems: result.stats.workItems,
        placed: result.stats.placed,
        unplaced: result.unplaced.reduce((n, u) => n + u.periodsMissing, 0),
        backtracks: result.stats.backtracks,
        durationMs: result.stats.durationMs,
      }),
    );

    const version = await prisma.$transaction(async (tx) => {
      await tx.timetableVersion.deleteMany({ where: { specialDayId, state: 'DRAFT' } });
      const created = await tx.timetableVersion.create({
        data: { state: 'DRAFT', specialDayId, label: `${day.date} draft` },
      });
      await tx.assignment.createMany({
        data: result.assignments.map((a) => ({
          versionId: created.id,
          classGroupId: a.classGroupId,
          subjectId: a.subjectId,
          teacherId: a.teacherId,
          day: a.day,
          period: a.period,
          locked: a.locked,
        })),
      });
      return created;
    });

    revalidatePath('/');
    return {
      versionId: version.id,
      assignments: await listAssignments(version.id),
      unplaced: result.unplaced,
      stats: result.stats,
      plan,
    };
  },
);

export const publishSpecialDay = action('publishSpecialDay', SpecialDayIdInput, async ({ specialDayId }) => {
  const draft = await prisma.timetableVersion.findFirst({
    where: { specialDayId, state: 'DRAFT' },
    include: { assignments: true },
    orderBy: { createdAt: 'desc' },
  });
  if (!draft) throw new DomainError('NOT_FOUND', 'This special day has no draft to publish.');

  // FR-20 applies here too: the gate runs against the day's own context, so a
  // teacher who dropped out since the draft was generated blocks publication
  // rather than appearing on a live timetable. It runs before the transaction
  // for the reason given on publishDraft (SQLite's single connection); the
  // transaction then confirms the draft is still what was validated.
  const { ctx, plan } = await loadDay(specialDayId);
  const violations = validateTimetable(draft.assignments.map(toAssignmentView), ctx, planToRequirements(plan));
  if (hasHardViolation(violations)) {
    const errors = violations.filter((v) => v.severity === 'ERROR');
    throw new DomainError(
      'HARD_VIOLATION',
      `Cannot publish: ${errors.length} hard constraint violation${errors.length === 1 ? '' : 's'} remain. First: ${errors[0]!.message}`,
    );
  }

  const publishedAt = await prisma.$transaction(async (tx) => {
    await assertDraftUnchanged(tx, draft.id, draft.assignments);

    const now = new Date();
    await tx.timetableVersion.updateMany({
      where: { specialDayId, state: 'PUBLISHED' },
      data: { state: 'ARCHIVED' },
    });
    await tx.timetableVersion.update({
      where: { id: draft.id },
      data: { state: 'PUBLISHED', publishedAt: now },
    });
    return now;
  });

  revalidatePath('/');
  return { specialDayId, publishedAt };
});

export const discardSpecialDayDraft = action(
  'discardSpecialDayDraft',
  SpecialDayIdInput,
  async ({ specialDayId }) => {
    await prisma.timetableVersion.deleteMany({ where: { specialDayId, state: 'DRAFT' } });
    revalidatePath('/');
    return { ok: true as const };
  },
);

// ---------------------------------------------------------------------------

async function loadDay(specialDayId: string) {
  const row = await prisma.specialDay.findUnique({
    where: { id: specialDayId },
    include: {
      classGroups: true,
      teachers: true,
      versions: {
        where: { state: { in: ['DRAFT', 'PUBLISHED'] } },
        include: { assignments: true },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!row) throw new DomainError('NOT_FOUND', 'That special day no longer exists.');

  const day = toSpecialDayView(row);
  const [ctx, requirements, published] = await Promise.all([
    loadSpecialDayContext(day),
    listRequirements(),
    getPublishedVersion(),
  ]);

  const weekly = (published?.assignments ?? []).map(toAssignmentView);
  const current = row.versions.find((v) => v.state === 'DRAFT') ?? row.versions[0];

  return {
    day,
    ctx,
    requirements,
    weekly,
    existing: (current?.assignments ?? []).map(toAssignmentView),
    plan: deriveSpecialDayPlan(day, requirements, weekly, ctx),
  };
}
