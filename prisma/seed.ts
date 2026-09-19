/**
 * Phase 0 seed -- TDD Appendix B.
 *
 * A school deliberately shaped to exercise the constraint model rather than
 * to look tidy: 8 class groups, 15 teachers of whom 4 are part-time with
 * whole-day unavailability blocks, 9 subjects of which Physics and Music have
 * exactly one qualified teacher, and requirements totalling roughly 85% of
 * available teaching capacity.
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const SUBJECTS = [
  { name: 'Mathematics', code: 'MATH', colorHex: '#2563eb', core: true },
  { name: 'English', code: 'ENG', colorHex: '#7c3aed', core: true },
  { name: 'Physics', code: 'PHY', colorHex: '#0891b2', core: true },
  { name: 'Biology', code: 'BIO', colorHex: '#059669', core: true },
  { name: 'History', code: 'HIST', colorHex: '#b45309', core: false },
  { name: 'Geography', code: 'GEO', colorHex: '#65a30d', core: false },
  { name: 'Art', code: 'ART', colorHex: '#db2777', core: false },
  { name: 'Music', code: 'MUS', colorHex: '#e11d48', core: false },
  { name: 'Physical Education', code: 'PE', colorHex: '#4f46e5', core: false },
];

type TeacherSeed = {
  name: string;
  email: string;
  maxPeriodsPerWeek: number;
  subjects: string[];
  /** Whole days the teacher does not work. */
  daysOff?: number[];
  /**
   * H7 -- grade levels this teacher is allowed to take. Omitted means no
   * restriction, which is how most of the staff are recorded.
   */
  grades?: number[];
};

const TEACHERS: TeacherSeed[] = [
  { name: 'Ada Okafor', email: 'ada.okafor@school.test', maxPeriodsPerWeek: 28, subjects: ['MATH'] },
  { name: 'Ben Hollis', email: 'ben.hollis@school.test', maxPeriodsPerWeek: 28, subjects: ['MATH', 'PHY'] },
  { name: 'Clara Devi', email: 'clara.devi@school.test', maxPeriodsPerWeek: 26, subjects: ['ENG'] },
  { name: 'Dmitri Rao', email: 'dmitri.rao@school.test', maxPeriodsPerWeek: 28, subjects: ['ENG', 'HIST'] },
  // The single physics specialist -- Appendix B's unplaceable-requirement case.
  { name: 'Elena Marsh', email: 'elena.marsh@school.test', maxPeriodsPerWeek: 24, subjects: ['PHY'] },
  { name: 'Femi Adeyemi', email: 'femi.adeyemi@school.test', maxPeriodsPerWeek: 28, subjects: ['BIO'] },
  { name: 'Grace Lim', email: 'grace.lim@school.test', maxPeriodsPerWeek: 26, subjects: ['BIO', 'GEO'] },
  { name: 'Hugo Bauer', email: 'hugo.bauer@school.test', maxPeriodsPerWeek: 28, subjects: ['HIST', 'GEO'] },
  { name: 'Ines Duarte', email: 'ines.duarte@school.test', maxPeriodsPerWeek: 28, subjects: ['PE'] },
  { name: 'Jonas Weber', email: 'jonas.weber@school.test', maxPeriodsPerWeek: 26, subjects: ['MATH', 'PE'] },
  { name: 'Kiran Shah', email: 'kiran.shah@school.test', maxPeriodsPerWeek: 28, subjects: ['ENG', 'ART'] },
  // Four part-timers with whole-day blocks.
  // A few teachers are confined to particular grades, the way a real school
  // separates lower- and upper-school staff.
  { name: 'Lucia Ferrari', email: 'lucia.ferrari@school.test', maxPeriodsPerWeek: 16, subjects: ['ART'], daysOff: [1, 2], grades: [6, 7] },
  { name: 'Malik Haddad', email: 'malik.haddad@school.test', maxPeriodsPerWeek: 16, subjects: ['MUS'], daysOff: [4, 5] },
  { name: 'Nadia Petrova', email: 'nadia.petrova@school.test', maxPeriodsPerWeek: 12, subjects: ['MATH', 'BIO'], daysOff: [3, 4, 5], grades: [6] },
  { name: 'Omar Sissoko', email: 'omar.sissoko@school.test', maxPeriodsPerWeek: 16, subjects: ['GEO', 'HIST'], daysOff: [1, 5], grades: [8, 9] },
];

const CLASS_GROUPS = [
  { name: 'Grade 6-A', gradeLevel: 6 },
  { name: 'Grade 6-B', gradeLevel: 6 },
  { name: 'Grade 7-A', gradeLevel: 7 },
  { name: 'Grade 7-B', gradeLevel: 7 },
  { name: 'Grade 8-A', gradeLevel: 8 },
  { name: 'Grade 8-B', gradeLevel: 8 },
  { name: 'Grade 9-A', gradeLevel: 9 },
  { name: 'Grade 9-B', gradeLevel: 9 },
];

/** 34 of 40 available periods = 85% of capacity. */
const REQUIREMENTS: Array<{ code: string; periods: number }> = [
  { code: 'MATH', periods: 6 },
  { code: 'ENG', periods: 6 },
  { code: 'PHY', periods: 4 },
  { code: 'BIO', periods: 4 },
  { code: 'HIST', periods: 3 },
  { code: 'GEO', periods: 3 },
  { code: 'ART', periods: 2 },
  { code: 'MUS', periods: 2 },
  { code: 'PE', periods: 4 },
];

const PERIODS_PER_DAY = 8;
const TEACHING_DAYS = 5;

async function main() {
  console.log('Resetting seeded data...');
  await prisma.substitution.deleteMany();
  await prisma.absence.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.timetableVersion.deleteMany();
  await prisma.specialDay.deleteMany();
  await prisma.requirement.deleteMany();
  await prisma.unavailability.deleteMany();
  await prisma.teacherSubject.deleteMany();
  await prisma.teacher.deleteMany();
  await prisma.classGroup.deleteMany();
  await prisma.subject.deleteMany();
  await prisma.user.deleteMany();

  await prisma.gridConfig.upsert({
    where: { id: 'singleton' },
    create: {
      id: 'singleton',
      teachingDays: TEACHING_DAYS,
      periodsPerDay: PERIODS_PER_DAY,
      periodLabels: Array.from({ length: PERIODS_PER_DAY }, (_, i) => `P${i + 1}`),
    },
    // A reseed resets the whole grid, labels and breaks included: leaving
    // stale state behind makes "seeded" mean different things on different
    // machines.
    update: {
      teachingDays: TEACHING_DAYS,
      periodsPerDay: PERIODS_PER_DAY,
      periodLabels: Array.from({ length: PERIODS_PER_DAY }, (_, i) => `P${i + 1}`),
      nonTeachingPeriods: [],
    },
  });

  const email = process.env.ADMIN_EMAIL ?? 'admin@school.test';
  const password = process.env.ADMIN_PASSWORD ?? 'allocate';
  await prisma.user.create({
    data: {
      email: email.toLowerCase(),
      name: 'Administrator',
      passwordHash: process.env.ADMIN_PASSWORD_HASH ?? bcrypt.hashSync(password, 10),
      role: 'ADMIN',
    },
  });
  console.log(`Administrator: ${email} / ${process.env.ADMIN_PASSWORD_HASH ? '(hash from env)' : password}`);

  const subjects = new Map<string, string>();
  for (const s of SUBJECTS) {
    const created = await prisma.subject.create({ data: s });
    subjects.set(s.code, created.id);
  }

  // Class groups first: the H7 allow-lists below reference them.
  const classGroups = [];
  for (const c of CLASS_GROUPS) {
    classGroups.push(await prisma.classGroup.create({ data: c }));
  }

  for (const t of TEACHERS) {
    const created = await prisma.teacher.create({
      data: {
        name: t.name,
        email: t.email,
        maxPeriodsPerWeek: t.maxPeriodsPerWeek,
        subjects: { create: t.subjects.map((code) => ({ subjectId: subjects.get(code)! })) },
        classGroups: t.grades
          ? {
              create: classGroups
                .filter((c) => t.grades!.includes(c.gradeLevel))
                .map((c) => ({ classGroupId: c.id })),
            }
          : undefined,
      },
    });
    if (t.daysOff?.length) {
      await prisma.unavailability.createMany({
        data: t.daysOff.flatMap((day) =>
          Array.from({ length: PERIODS_PER_DAY }, (_, i) => ({
            teacherId: created.id,
            day,
            period: i + 1,
            reason: 'Part-time: not working this day',
          })),
        ),
      });
    }
  }

  // One full-timer with a standing commitment, to exercise single-slot blocks.
  const ada = await prisma.teacher.findUnique({ where: { email: 'ada.okafor@school.test' } });
  if (ada) {
    await prisma.unavailability.createMany({
      data: [
        { teacherId: ada.id, day: 3, period: 1, reason: 'Department meeting' },
        { teacherId: ada.id, day: 3, period: 2, reason: 'Department meeting' },
      ],
    });
  }

  for (const c of classGroups) {
    await prisma.requirement.createMany({
      data: REQUIREMENTS.map((r) => ({
        classGroupId: c.id,
        subjectId: subjects.get(r.code)!,
        periodsPerWeek: r.periods,
      })),
    });
  }

  const capacity = TEACHING_DAYS * PERIODS_PER_DAY;
  const perClass = REQUIREMENTS.reduce((n, r) => n + r.periods, 0);
  console.log(
    `Seeded ${SUBJECTS.length} subjects, ${TEACHERS.length} teachers, ${CLASS_GROUPS.length} classes.`,
  );
  console.log(
    `Requirements: ${perClass} of ${capacity} periods per class (${Math.round((perClass / capacity) * 100)}% of capacity).`,
  );
  const restricted = TEACHERS.filter((t) => t.grades);
  console.log(
    `Class-group restrictions: ${restricted.map((t) => `${t.name} (grades ${t.grades!.join(', ')})`).join('; ')}.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
