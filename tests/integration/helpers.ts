import { vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

/**
 * Integration tests run against a real Postgres (TDD 11). They are skipped
 * when no database is configured, so `npm test` still passes on a machine
 * with no database. `npm run db:up` starts a local cluster; see README.
 *
 * These tests TRUNCATE every table. Set TEST_DATABASE_URL to keep them away
 * from the database you develop against -- it takes precedence over
 * DATABASE_URL, and `npm run db:test:up` creates one.
 */
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

export const hasDatabase = Boolean(url);

export const prisma = new PrismaClient(url ? { datasources: { db: { url } } } : undefined);

/**
 * Every Server Action begins with requireAdmin(). Stubbing the auth module is
 * what makes the actions callable from a test process with no HTTP session --
 * the authorisation path itself is covered by its own test below.
 */
export function stubAdminSession() {
  vi.mock('@/lib/authz', () => ({
    requireAdmin: vi.fn(async () => ({ userId: 'test-admin', email: 'admin@test' })),
    UnauthorizedError: class UnauthorizedError extends Error {},
  }));
}

/** Wipes every table, in dependency order. */
export async function reset() {
  await prisma.substitution.deleteMany();
  await prisma.absence.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.timetableVersion.deleteMany();
  await prisma.specialDay.deleteMany();
  await prisma.requirement.deleteMany();
  await prisma.unavailability.deleteMany();
  await prisma.teacherSubject.deleteMany();
  await prisma.teacherClassGroup.deleteMany();
  await prisma.teacher.deleteMany();
  await prisma.classGroup.deleteMany();
  await prisma.subject.deleteMany();
  await prisma.gridConfig.deleteMany();
}

/** A minimal but feasible school: 2 days x 3 periods, 2 classes, 2 subjects. */
export async function seedSmallSchool() {
  await prisma.gridConfig.create({
    data: { id: 'singleton', teachingDays: 2, periodsPerDay: 3, periodLabels: ['P1', 'P2', 'P3'] },
  });
  const math = await prisma.subject.create({ data: { name: 'Mathematics', code: 'MATH', core: true } });
  const eng = await prisma.subject.create({ data: { name: 'English', code: 'ENG', core: true } });

  const ada = await prisma.teacher.create({
    data: {
      name: 'Ada',
      email: 'ada@school.test',
      maxPeriodsPerWeek: 6,
      subjects: { create: [{ subjectId: math.id }] },
    },
  });
  const ben = await prisma.teacher.create({
    data: {
      name: 'Ben',
      email: 'ben@school.test',
      maxPeriodsPerWeek: 6,
      subjects: { create: [{ subjectId: eng.id }] },
    },
  });
  const cleo = await prisma.teacher.create({
    data: {
      name: 'Cleo',
      email: 'cleo@school.test',
      maxPeriodsPerWeek: 6,
      subjects: { create: [{ subjectId: math.id }, { subjectId: eng.id }] },
    },
  });

  const c1 = await prisma.classGroup.create({ data: { name: 'Grade 7-A', gradeLevel: 7 } });
  const c2 = await prisma.classGroup.create({ data: { name: 'Grade 7-B', gradeLevel: 7 } });

  // Ada is unrestricted; the H7 tests add restrictions where they need them.

  for (const classGroup of [c1, c2]) {
    await prisma.requirement.createMany({
      data: [
        { classGroupId: classGroup.id, subjectId: math.id, periodsPerWeek: 2 },
        { classGroupId: classGroup.id, subjectId: eng.id, periodsPerWeek: 1 },
      ],
    });
  }

  return { math, eng, ada, ben, cleo, c1, c2 };
}

export const unwrap = <T>(result: { ok: true; data: T } | { ok: false; error: { message: string } }): T => {
  if (!result.ok) throw new Error(`Action failed: ${result.error.message}`);
  return result.data;
};

export const expectFailure = (
  result: { ok: true } | { ok: false; error: { code: string; message: string } },
): { code: string; message: string } => {
  if (result.ok) throw new Error('Expected the action to fail, but it succeeded.');
  return result.error;
};
