'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@/lib/db/client';
import { action, DomainError } from '@/lib/actions/result';
import {
  ClassGroupInput,
  GridConfigInput,
  RequirementInput,
  SetUnavailabilityInput,
  SubjectInput,
  TeacherInput,
} from '@/lib/validation';
import { SINGLETON, getGridConfig } from '@/lib/db/repositories';

const IdOnly = z.object({ id: z.string().min(1) });

// ---------- Subjects (FR-1) ----------

export const createSubject = action('createSubject', SubjectInput, async (input) => {
  const subject = await prisma.subject.create({
    data: { name: input.name, code: input.code, colorHex: input.colorHex, core: input.core },
  });
  revalidatePath('/');
  return subject;
});

export const updateSubject = action(
  'updateSubject',
  SubjectInput.extend({ id: z.string().min(1) }),
  async (input) => {
    const subject = await prisma.subject.update({
      where: { id: input.id },
      data: { name: input.name, code: input.code, colorHex: input.colorHex, core: input.core },
    });
    revalidatePath('/');
    return subject;
  },
);

export const deleteSubject = action('deleteSubject', IdOnly, async ({ id }) => {
  const requirements = await prisma.requirement.count({ where: { subjectId: id } });
  if (requirements > 0) {
    throw new DomainError(
      'IN_USE',
      'This subject is used by a curriculum requirement. Remove those requirements first.',
    );
  }
  await prisma.subject.delete({ where: { id } });
  revalidatePath('/');
  return { id };
});

// ---------- Teachers (FR-2) ----------

export const createTeacher = action('createTeacher', TeacherInput, async (input) => {
  const teacher = await prisma.teacher.create({
    data: {
      name: input.name,
      shortName: input.shortName,
      email: input.email,
      maxPeriodsPerWeek: input.maxPeriodsPerWeek,
      active: input.active,
      subjects: { create: input.subjectIds.map((subjectId) => ({ subjectId })) },
      classGroups: { create: input.classGroupIds.map((classGroupId) => ({ classGroupId })) },
      classSubjects: { create: input.classSubjects },
    },
    include: { subjects: true, classGroups: true, classSubjects: true },
  });
  revalidatePath('/');
  return teacher;
});

export const updateTeacher = action(
  'updateTeacher',
  TeacherInput.extend({ id: z.string().min(1) }),
  async (input) => {
    // Qualification and class-group changes can invalidate a published
    // assignment, so the caller is warned rather than blocked: the validator
    // surfaces the resulting UNQUALIFIED or NOT_ASSIGNED_TO_CLASS violation
    // and publication is already gated.
    const teacher = await prisma.$transaction(async (tx) => {
      await tx.teacherSubject.deleteMany({ where: { teacherId: input.id } });
      await tx.teacherClassGroup.deleteMany({ where: { teacherId: input.id } });
      await tx.teacherClassSubject.deleteMany({ where: { teacherId: input.id } });
      return tx.teacher.update({
        where: { id: input.id },
        data: {
          name: input.name,
          shortName: input.shortName,
          email: input.email,
          maxPeriodsPerWeek: input.maxPeriodsPerWeek,
          active: input.active,
          subjects: { create: input.subjectIds.map((subjectId) => ({ subjectId })) },
          classGroups: { create: input.classGroupIds.map((classGroupId) => ({ classGroupId })) },
          classSubjects: { create: input.classSubjects },
        },
        include: { subjects: true, classGroups: true, classSubjects: true },
      });
    });
    revalidatePath('/');
    return teacher;
  },
);

/** The UI offers deactivation instead of deletion (TDD 6.3). */
export const deactivateTeacher = action('deactivateTeacher', IdOnly, async ({ id }) => {
  const teacher = await prisma.teacher.update({
    where: { id },
    data: { active: false },
    include: { subjects: true, classGroups: true, classSubjects: true },
  });
  revalidatePath('/');
  return teacher;
});

// ---------- Class groups (FR-3) ----------

/**
 * A class teacher has to be someone who can actually be one. An unknown id
 * would otherwise surface as a raw foreign-key error; an inactive teacher
 * would leave a class owned by someone who is no longer timetabled.
 */
async function assertClassTeacher(classTeacherId: string | null | undefined) {
  if (!classTeacherId) return;
  const teacher = await prisma.teacher.findUnique({ where: { id: classTeacherId } });
  if (!teacher) {
    throw new DomainError('NOT_FOUND', 'That class teacher no longer exists.', {
      classTeacherId: ['Choose an existing teacher'],
    });
  }
  if (!teacher.active) {
    throw new DomainError('INACTIVE_TEACHER', `${teacher.name} is inactive and cannot be a class teacher.`, {
      classTeacherId: ['Choose an active teacher'],
    });
  }
}

export const createClassGroup = action('createClassGroup', ClassGroupInput, async (input) => {
  await assertClassTeacher(input.classTeacherId);
  const classGroup = await prisma.classGroup.create({
    data: {
      name: input.name,
      gradeLevel: input.gradeLevel,
      classTeacherId: input.classTeacherId ?? null,
      strength: input.strength ?? null,
      medium: input.medium || null,
    },
  });
  revalidatePath('/');
  return classGroup;
});

export const updateClassGroup = action(
  'updateClassGroup',
  ClassGroupInput.extend({ id: z.string().min(1) }),
  async (input) => {
    await assertClassTeacher(input.classTeacherId);
    const classGroup = await prisma.classGroup.update({
      where: { id: input.id },
      data: {
        name: input.name,
        gradeLevel: input.gradeLevel,
        classTeacherId: input.classTeacherId ?? null,
        strength: input.strength ?? null,
        medium: input.medium || null,
      },
    });
    revalidatePath('/');
    return classGroup;
  },
);

export const deleteClassGroup = action('deleteClassGroup', IdOnly, async ({ id }) => {
  await prisma.classGroup.delete({ where: { id } });
  revalidatePath('/');
  return { id };
});

// ---------- Requirements (FR-4) ----------

export const upsertRequirement = action('upsertRequirement', RequirementInput, async (input) => {
  // periodsPerWeek 0 means "no requirement" -- the matrix cell is cleared.
  if (input.periodsPerWeek === 0) {
    await prisma.requirement.deleteMany({
      where: { classGroupId: input.classGroupId, subjectId: input.subjectId },
    });
    revalidatePath('/');
    return null;
  }

  const config = await getGridConfig();
  const capacity = config.teachingDays * config.periodsPerDay;
  const others = await prisma.requirement.findMany({
    where: { classGroupId: input.classGroupId, NOT: { subjectId: input.subjectId } },
  });
  const total = others.reduce((n, r) => n + r.periodsPerWeek, 0) + input.periodsPerWeek;
  if (total > capacity) {
    // Over-subscription is caught at data-entry time, not at generation
    // (TDD 13, risk 3).
    throw new DomainError(
      'OVERSUBSCRIBED',
      `That would require ${total} periods a week for this class, but the grid only has ${capacity}.`,
      { periodsPerWeek: [`Maximum ${capacity - (total - input.periodsPerWeek)} for this subject`] },
    );
  }

  const requirement = await prisma.requirement.upsert({
    where: { classGroupId_subjectId: { classGroupId: input.classGroupId, subjectId: input.subjectId } },
    create: input,
    update: { periodsPerWeek: input.periodsPerWeek },
  });
  revalidatePath('/');
  return requirement;
});

export const deleteRequirement = action('deleteRequirement', IdOnly, async ({ id }) => {
  await prisma.requirement.delete({ where: { id } });
  revalidatePath('/');
  return { id };
});

// ---------- Unavailability (FR-6) ----------

export const setUnavailability = action('setUnavailability', SetUnavailabilityInput, async (input) => {
  const config = await getGridConfig();
  const outOfBounds = input.slots.find(
    (s) => s.day > config.teachingDays || s.period > config.periodsPerDay,
  );
  if (outOfBounds) {
    throw new DomainError(
      'OUT_OF_BOUNDS',
      `Day ${outOfBounds.day} period ${outOfBounds.period} is outside the configured grid.`,
    );
  }

  const rows = await prisma.$transaction(async (tx) => {
    await tx.unavailability.deleteMany({ where: { teacherId: input.teacherId } });
    if (input.slots.length === 0) return [];
    await tx.unavailability.createMany({
      data: input.slots.map((s) => ({ teacherId: input.teacherId, day: s.day, period: s.period })),
    });
    return tx.unavailability.findMany({ where: { teacherId: input.teacherId } });
  });
  revalidatePath('/');
  return rows;
});

// ---------- Grid configuration (FR-5) ----------

export const updateGridConfig = action('updateGridConfig', GridConfigInput, async (input) => {
  // Shrinking the grid would orphan assignments outside it, which the
  // validator would then report as OUT_OF_BOUNDS on a published timetable.
  // Refuse instead, and say exactly what is in the way.
  const stranded = await prisma.assignment.count({
    where: {
      version: { state: { in: ['DRAFT', 'PUBLISHED'] } },
      OR: [{ day: { gt: input.teachingDays } }, { period: { gt: input.periodsPerDay } }],
    },
  });
  if (stranded > 0) {
    throw new DomainError(
      'WOULD_STRAND_ASSIGNMENTS',
      `${stranded} assignment${stranded === 1 ? '' : 's'} sit outside a ${input.teachingDays} x ${input.periodsPerDay} grid. Move or delete them first.`,
    );
  }

  const labels =
    input.periodLabels.length === input.periodsPerDay
      ? input.periodLabels
      : Array.from({ length: input.periodsPerDay }, (_, i) => input.periodLabels[i] ?? `P${i + 1}`);

  const nonTeaching = [...new Set(input.nonTeachingPeriods)]
    .filter((p) => p >= 1 && p <= input.periodsPerDay)
    .sort((a, b) => a - b);

  if (nonTeaching.length >= input.periodsPerDay) {
    throw new DomainError(
      'NO_TEACHING_PERIODS',
      'At least one period a day has to be a teaching period.',
      { nonTeachingPeriods: ['Leave one period free of the break marking'] },
    );
  }

  // H8 -- marking a period non-teaching under existing assignments would make
  // a published timetable invalid the moment it is saved. Refuse, and say
  // which period is in the way, exactly as shrinking the grid does.
  const occupied = await prisma.assignment.findMany({
    where: {
      version: { state: { in: ['DRAFT', 'PUBLISHED'] }, specialDayId: null },
      period: { in: nonTeaching },
    },
    select: { period: true },
    take: 1,
  });
  if (occupied.length > 0) {
    throw new DomainError(
      'WOULD_STRAND_ASSIGNMENTS',
      `Period ${occupied[0]!.period} still has assignments on it. Move or delete them before marking it non-teaching.`,
    );
  }

  // H9 -- a daily limit that a draft or the published timetable already
  // breaks would invalidate it on save. Refuse and name the teacher and day.
  if (input.maxPeriodsPerDay !== null) {
    const over = await prisma.assignment.groupBy({
      by: ['versionId', 'teacherId', 'day'],
      where: { version: { state: { in: ['DRAFT', 'PUBLISHED'] }, specialDayId: null } },
      _count: { id: true },
      having: { id: { _count: { gt: input.maxPeriodsPerDay } } },
      orderBy: { _count: { id: 'desc' } }, // the worst offender is the useful one to name
      take: 1,
    });
    if (over.length > 0) {
      const worst = over[0]!;
      const teacher = await prisma.teacher.findUnique({ where: { id: worst.teacherId } });
      throw new DomainError(
        'WOULD_STRAND_ASSIGNMENTS',
        `${teacher?.name ?? 'A teacher'} already teaches ${worst._count.id} periods on day ${worst.day}. Regenerate or move periods before setting a limit of ${input.maxPeriodsPerDay}.`,
        { maxPeriodsPerDay: [`Currently exceeded: ${worst._count.id} periods in one day`] },
      );
    }
  }

  const config = await prisma.gridConfig.upsert({
    where: { id: SINGLETON },
    create: {
      id: SINGLETON,
      teachingDays: input.teachingDays,
      periodsPerDay: input.periodsPerDay,
      periodLabels: labels,
      nonTeachingPeriods: nonTeaching,
      maxPeriodsPerDay: input.maxPeriodsPerDay,
    },
    update: {
      teachingDays: input.teachingDays,
      periodsPerDay: input.periodsPerDay,
      periodLabels: labels,
      nonTeachingPeriods: nonTeaching,
      maxPeriodsPerDay: input.maxPeriodsPerDay,
    },
  });
  revalidatePath('/');
  return config;
});
