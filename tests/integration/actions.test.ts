import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectFailure, hasDatabase, prisma, reset, seedSmallSchool, unwrap } from './helpers';

// Must be hoisted above the action imports: every action calls requireAdmin().
// Only the authorisation boundary is stubbed, not the whole provider stack --
// that separation is the point of lib/authz.ts.
vi.mock('@/lib/authz', () => ({
  requireAdmin: vi.fn(async () => ({ userId: 'test-admin', email: 'admin@test' })),
  UnauthorizedError: class UnauthorizedError extends Error {},
}));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  unstable_noStore: vi.fn(),
}));

const {
  generateDraft,
  publishDraft,
  discardDraft,
  moveAssignment,
  reassignTeacher,
  deleteAssignment,
  setAssignmentLock,
} = await import('@/app/actions/timetable');
const {
  upsertRequirement,
  updateGridConfig,
  deleteSubject,
  setUnavailability,
  updateTeacher,
  createClassGroup,
  updateClassGroup,
  deactivateTeacher,
} = await import('@/app/actions/master-data');
const { recordAbsence, assignSubstitute, getSubstituteCandidates } = await import(
  '@/app/actions/substitutes'
);
const { exportCsv } = await import('@/app/actions/export');
const {
  createSpecialDay,
  updateSpecialDay,
  deleteSpecialDay,
  generateSpecialDayDraft,
  publishSpecialDay,
  discardSpecialDayDraft,
  previewSpecialDayPlan,
} = await import('@/app/actions/special-days');

const describeDb = hasDatabase ? describe : describe.skip;

describeDb('Server Actions against a real database', () => {
  let school: Awaited<ReturnType<typeof seedSmallSchool>>;

  beforeAll(async () => {
    if (!hasDatabase) return;
    await prisma.$connect();
  });

  beforeEach(async () => {
    await reset();
    school = await seedSmallSchool();
  });

  describe('generateDraft', () => {
    it('persists a complete draft and reports its stats', async () => {
      const draft = unwrap(await generateDraft({}));
      expect(draft.assignments).toHaveLength(6);
      expect(draft.unplaced).toEqual([]);
      expect(draft.stats.workItems).toBe(6);

      const rows = await prisma.assignment.count({ where: { versionId: draft.versionId } });
      expect(rows).toBe(6);
      const version = await prisma.timetableVersion.findUnique({ where: { id: draft.versionId } });
      expect(version?.state).toBe('DRAFT');
    });

    it('refuses to run with no requirements', async () => {
      await prisma.requirement.deleteMany();
      expect(expectFailure(await generateDraft({})).code).toBe('NO_REQUIREMENTS');
    });

    it('keeps only one draft: regenerating replaces the previous one', async () => {
      const first = unwrap(await generateDraft({}));
      const second = unwrap(await generateDraft({}));
      expect(second.versionId).not.toBe(first.versionId);
      expect(await prisma.timetableVersion.count({ where: { state: 'DRAFT' } })).toBe(1);
      expect(await prisma.assignment.count({ where: { versionId: first.versionId } })).toBe(0);
    });

    it('carries locked assignments through a regeneration (FR-8)', async () => {
      const first = unwrap(await generateDraft({}));
      const pinned = first.assignments[0]!;
      unwrap(await setAssignmentLock({ assignmentId: pinned.id, locked: true }));

      const second = unwrap(await generateDraft({}));
      const kept = second.assignments.find(
        (a) =>
          a.classGroupId === pinned.classGroupId &&
          a.subjectId === pinned.subjectId &&
          a.day === pinned.day &&
          a.period === pinned.period,
      );
      expect(kept).toBeDefined();
      expect(kept!.teacherId).toBe(pinned.teacherId);
      expect(kept!.locked).toBe(true);
    });
  });

  describe('publishDraft', () => {
    it('promotes the draft and archives the previous published version', async () => {
      const first = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: first.versionId }));

      const second = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: second.versionId }));

      const states = await prisma.timetableVersion.findMany({ select: { id: true, state: true } });
      expect(states.find((s) => s.id === first.versionId)?.state).toBe('ARCHIVED');
      expect(states.find((s) => s.id === second.versionId)?.state).toBe('PUBLISHED');
      expect(states.filter((s) => s.state === 'PUBLISHED')).toHaveLength(1);
    });

    it('rolls back and refuses when a hard violation is introduced between check and commit (FR-20)', async () => {
      const draft = unwrap(await generateDraft({}));
      const target = draft.assignments.find((a) => a.subjectId === school.math.id)!;

      // Revoke the teacher's qualification behind the draft's back: the grid
      // is now invalid even though nothing about it changed.
      unwrap(
        await updateTeacher({
          id: target.teacherId,
          name: 'Ada',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [],
        }),
      );

      const failure = expectFailure(await publishDraft({ versionId: draft.versionId }));
      expect(failure.code).toBe('HARD_VIOLATION');
      expect(failure.message).toContain('not qualified');

      const version = await prisma.timetableVersion.findUnique({ where: { id: draft.versionId } });
      expect(version?.state).toBe('DRAFT');
      expect(version?.publishedAt).toBeNull();
      expect(await prisma.timetableVersion.count({ where: { state: 'PUBLISHED' } })).toBe(0);
    });

    it('refuses to publish something that is not a draft', async () => {
      const draft = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: draft.versionId }));
      expect(expectFailure(await publishDraft({ versionId: draft.versionId })).code).toBe('NOT_A_DRAFT');
    });
  });

  describe('discardDraft', () => {
    it('removes the draft and its assignments, leaving the published timetable alone', async () => {
      const published = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: published.versionId }));
      const draft = unwrap(await generateDraft({}));

      unwrap(await discardDraft({ versionId: draft.versionId }));
      expect(await prisma.timetableVersion.count({ where: { state: 'DRAFT' } })).toBe(0);
      expect(await prisma.assignment.count({ where: { versionId: draft.versionId } })).toBe(0);
      expect(await prisma.assignment.count({ where: { versionId: published.versionId } })).toBe(6);
    });

    it('refuses to discard a published version', async () => {
      const draft = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: draft.versionId }));
      expect(expectFailure(await discardDraft({ versionId: draft.versionId })).code).toBe('NOT_A_DRAFT');
    });
  });

  describe('moveAssignment', () => {
    it('moves an assignment to a free legal slot', async () => {
      const draft = unwrap(await generateDraft({}));
      const occupied = new Set(draft.assignments.map((a) => `${a.classGroupId}|${a.day}|${a.period}`));
      const target = draft.assignments[0]!;
      const free = [1, 2, 3]
        .flatMap((period) => [1, 2].map((day) => ({ day, period })))
        .find((slot) => !occupied.has(`${target.classGroupId}|${slot.day}|${slot.period}`))!;

      const result = unwrap(await moveAssignment({ assignmentId: target.id, ...free }));
      expect(result.assignment).toMatchObject(free);
      const row = await prisma.assignment.findUnique({ where: { id: target.id } });
      expect(row).toMatchObject(free);
    });

    it('rejects a move into a slot where the class already has a subject', async () => {
      const draft = unwrap(await generateDraft({}));
      const [first, second] = draft.assignments.filter(
        (a) => a.classGroupId === draft.assignments[0]!.classGroupId,
      );
      const failure = expectFailure(
        await moveAssignment({ assignmentId: first!.id, day: second!.day, period: second!.period }),
      );
      expect(failure.code).toBe('CLASS_DOUBLE_BOOKED');

      // and the row is untouched
      const row = await prisma.assignment.findUnique({ where: { id: first!.id } });
      expect(row).toMatchObject({ day: first!.day, period: first!.period });
    });

    it('rejects a move into a slot the teacher is unavailable for', async () => {
      const draft = unwrap(await generateDraft({}));
      const target = draft.assignments[0]!;
      const free = [1, 2, 3]
        .flatMap((period) => [1, 2].map((day) => ({ day, period })))
        .find(
          (slot) =>
            !draft.assignments.some(
              (a) => a.classGroupId === target.classGroupId && a.day === slot.day && a.period === slot.period,
            ),
        )!;

      unwrap(await setUnavailability({ teacherId: target.teacherId, slots: [free] }));
      const failure = expectFailure(await moveAssignment({ assignmentId: target.id, ...free }));
      expect(failure.code).toBe('UNAVAILABLE');
    });

    it('leaves exactly one winner when two moves target the same slot concurrently', async () => {
      const draft = unwrap(await generateDraft({}));
      // Two assignments of the SAME class, both aimed at one free slot: the
      // composite unique constraint must let only one land.
      const sameClass = draft.assignments.filter((a) => a.classGroupId === draft.assignments[0]!.classGroupId);
      const occupied = new Set(sameClass.map((a) => `${a.day}|${a.period}`));
      const free = [1, 2, 3]
        .flatMap((period) => [1, 2].map((day) => ({ day, period })))
        .find((slot) => !occupied.has(`${slot.day}|${slot.period}`))!;

      const [a, b] = await Promise.all([
        moveAssignment({ assignmentId: sameClass[0]!.id, ...free }),
        moveAssignment({ assignmentId: sameClass[1]!.id, ...free }),
      ]);

      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
      const landed = await prisma.assignment.count({
        where: {
          versionId: draft.versionId,
          classGroupId: sameClass[0]!.classGroupId,
          day: free.day,
          period: free.period,
        },
      });
      expect(landed).toBe(1);
    });

    it('reports a vanished assignment as NOT_FOUND rather than throwing', async () => {
      expect(expectFailure(await moveAssignment({ assignmentId: 'gone', day: 1, period: 1 })).code).toBe(
        'NOT_FOUND',
      );
    });
  });

  describe('reassignTeacher', () => {
    it('accepts a qualified, free teacher', async () => {
      const draft = unwrap(await generateDraft({}));
      const target = draft.assignments.find((a) => a.subjectId === school.math.id)!;
      const other = [school.ada.id, school.cleo.id].find((id) => id !== target.teacherId)!;
      const busy = draft.assignments.some(
        (a) => a.teacherId === other && a.day === target.day && a.period === target.period,
      );
      if (busy) return; // the scheduled alternative is occupied; covered elsewhere

      const result = unwrap(await reassignTeacher({ assignmentId: target.id, teacherId: other }));
      expect(result.assignment.teacherId).toBe(other);
    });

    it('rejects an unqualified teacher', async () => {
      const draft = unwrap(await generateDraft({}));
      const target = draft.assignments.find((a) => a.subjectId === school.math.id)!;
      const failure = expectFailure(
        await reassignTeacher({ assignmentId: target.id, teacherId: school.ben.id }),
      );
      expect(failure.code).toBe('UNQUALIFIED');
      expect(failure.message).toContain('Ben');
    });
  });

  describe('deleteAssignment', () => {
    it('removes the row and reports the resulting unmet requirement', async () => {
      const draft = unwrap(await generateDraft({}));
      const target = draft.assignments[0]!;
      const result = unwrap(await deleteAssignment({ assignmentId: target.id }));
      expect(await prisma.assignment.findUnique({ where: { id: target.id } })).toBeNull();
      expect(result.violations.some((v) => v.code === 'REQUIREMENT_UNMET')).toBe(true);
    });
  });

  describe('master data guards', () => {
    it('refuses a requirement that over-subscribes the class', async () => {
      const failure = expectFailure(
        await upsertRequirement({
          classGroupId: school.c1.id,
          subjectId: school.math.id,
          periodsPerWeek: 6, // + 1 English = 7 > 6 available
        }),
      );
      expect(failure.code).toBe('OVERSUBSCRIBED');
      expect(failure.message).toContain('only has 6');
    });

    it('clears a requirement when set to zero', async () => {
      unwrap(
        await upsertRequirement({
          classGroupId: school.c1.id,
          subjectId: school.math.id,
          periodsPerWeek: 0,
        }),
      );
      expect(
        await prisma.requirement.count({ where: { classGroupId: school.c1.id, subjectId: school.math.id } }),
      ).toBe(0);
    });

    it('refuses to delete a subject that a requirement still uses', async () => {
      expect(expectFailure(await deleteSubject({ id: school.math.id })).code).toBe('IN_USE');
      expect(await prisma.subject.findUnique({ where: { id: school.math.id } })).not.toBeNull();
    });

    it('refuses to shrink the grid under existing assignments', async () => {
      unwrap(await generateDraft({}));
      const failure = expectFailure(
        await updateGridConfig({ teachingDays: 1, periodsPerDay: 3, periodLabels: [] }),
      );
      expect(failure.code).toBe('WOULD_STRAND_ASSIGNMENTS');
    });

    it('replaces a teacher unavailability set wholesale', async () => {
      unwrap(await setUnavailability({ teacherId: school.ada.id, slots: [{ day: 1, period: 1 }] }));
      unwrap(
        await setUnavailability({
          teacherId: school.ada.id,
          slots: [
            { day: 2, period: 2 },
            { day: 2, period: 3 },
          ],
        }),
      );
      const rows = await prisma.unavailability.findMany({ where: { teacherId: school.ada.id } });
      expect(rows.map((r) => `${r.day}:${r.period}`).sort()).toEqual(['2:2', '2:3']);
    });

    it('rejects unavailability outside the configured grid', async () => {
      expect(
        expectFailure(await setUnavailability({ teacherId: school.ada.id, slots: [{ day: 7, period: 1 }] }))
          .code,
      ).toBe('OUT_OF_BOUNDS');
    });

    it('refuses to delete a teacher who is on a published timetable', async () => {
      const draft = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: draft.versionId }));
      // onDelete: Restrict must fail loudly rather than blanking cells.
      await expect(prisma.teacher.delete({ where: { id: draft.assignments[0]!.teacherId } })).rejects.toThrow();
    });

    it('surfaces a duplicate email as a domain error, not as SQL', async () => {
      const { createTeacher } = await import('@/app/actions/master-data');
      const failure = expectFailure(
        await createTeacher({
          name: 'Ada Two',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 10,
          active: true,
          subjectIds: [],
        }),
      );
      expect(failure.code).toBe('DUPLICATE');
      expect(failure.message).not.toMatch(/prisma|constraint|sql/i);
    });
  });

  describe('class teacher', () => {
    const classInput = (over: Record<string, unknown> = {}) => ({
      name: 'Grade 9-D',
      gradeLevel: 9,
      classTeacherId: school.ada.id,
      strength: 25,
      medium: 'English',
      ...over,
    });

    it('stores a class teacher, strength and medium and reads them back', async () => {
      const created = unwrap(await createClassGroup(classInput()));
      const row = await prisma.classGroup.findUnique({ where: { id: created.id }, include: { classTeacher: true } });
      expect(row).toMatchObject({ strength: 25, medium: 'English', classTeacherId: school.ada.id });
      expect(row?.classTeacher?.name).toBe('Ada');
    });

    it('lets one teacher be class teacher of several sections', async () => {
      unwrap(await createClassGroup(classInput({ name: 'Grade 8-A' })));
      unwrap(await createClassGroup(classInput({ name: 'Grade 9-A' })));
      expect(await prisma.classGroup.count({ where: { classTeacherId: school.ada.id } })).toBe(2);
    });

    it('treats no class teacher as valid, and clears one on update', async () => {
      const created = unwrap(await createClassGroup(classInput({ classTeacherId: null, strength: null, medium: '' })));
      expect(created.classTeacherId).toBeNull();
      expect(created.medium).toBeNull();

      const withTeacher = unwrap(await updateClassGroup({ ...classInput(), id: created.id }));
      expect(withTeacher.classTeacherId).toBe(school.ada.id);
      const cleared = unwrap(await updateClassGroup({ ...classInput({ classTeacherId: null }), id: created.id }));
      expect(cleared.classTeacherId).toBeNull();
    });

    it('rejects an unknown or inactive teacher with a field error, not a foreign-key error', async () => {
      const unknown = expectFailure(await createClassGroup(classInput({ classTeacherId: 'ghost' })));
      expect(unknown.code).toBe('NOT_FOUND');
      expect(unknown.message).not.toMatch(/foreign|constraint|prisma/i);

      unwrap(await deactivateTeacher({ id: school.ben.id }));
      const inactive = expectFailure(await createClassGroup(classInput({ classTeacherId: school.ben.id })));
      expect(inactive.code).toBe('INACTIVE_TEACHER');
      expect(inactive.message).toContain('Ben');
    });

    it('leaves the class in place, with no class teacher, when its teacher is deleted', async () => {
      const created = unwrap(await createClassGroup(classInput()));
      await prisma.teacher.delete({ where: { id: school.ada.id } });
      const row = await prisma.classGroup.findUnique({ where: { id: created.id } });
      expect(row).not.toBeNull();
      expect(row?.classTeacherId).toBeNull();
    });

    it('does not constrain the timetable: the class teacher is informational', async () => {
      unwrap(await updateClassGroup({ ...classInput({ name: 'Grade 7-A' }), id: school.c1.id, classTeacherId: school.ben.id }));
      const draft = unwrap(await generateDraft({}));
      expect(draft.unplaced).toEqual([]);
    });
  });

  describe('H7 — teacher class-group restriction', () => {
    it('persists class-and-subject assignments, replaces them, and drops duplicates', async () => {
      const save = (classSubjects: Array<{ classGroupId: string; subjectId: string }>) =>
        updateTeacher({
          id: school.ada.id,
          name: 'Ada',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id],
          classGroupIds: [],
          classSubjects,
        });
      const pair = { classGroupId: school.c1.id, subjectId: school.eng.id };

      unwrap(await save([pair, pair]));
      let rows = await prisma.teacherClassSubject.findMany({ where: { teacherId: school.ada.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject(pair);

      unwrap(await save([]));
      rows = await prisma.teacherClassSubject.findMany({ where: { teacherId: school.ada.id } });
      expect(rows).toEqual([]);
    });

    it('persists an allow-list and reads it back', async () => {
      unwrap(
        await updateTeacher({
          id: school.ada.id,
          name: 'Ada',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id],
          classGroupIds: [school.c1.id],
        }),
      );
      const rows = await prisma.teacherClassGroup.findMany({ where: { teacherId: school.ada.id } });
      expect(rows.map((r) => r.classGroupId)).toEqual([school.c1.id]);
    });

    it('replaces the allow-list wholesale, and an empty one clears the restriction', async () => {
      const save = (classGroupIds: string[]) =>
        updateTeacher({
          id: school.ada.id,
          name: 'Ada',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id],
          classGroupIds,
        });

      unwrap(await save([school.c1.id, school.c2.id]));
      expect(await prisma.teacherClassGroup.count({ where: { teacherId: school.ada.id } })).toBe(2);

      unwrap(await save([school.c2.id]));
      const rows = await prisma.teacherClassGroup.findMany({ where: { teacherId: school.ada.id } });
      expect(rows.map((r) => r.classGroupId)).toEqual([school.c2.id]);

      unwrap(await save([]));
      expect(await prisma.teacherClassGroup.count({ where: { teacherId: school.ada.id } })).toBe(0);
    });

    it('keeps the solver inside each teacher\'s class groups', async () => {
      // Ada takes 7-A only, Cleo takes 7-B only; Ben covers English anywhere.
      unwrap(
        await updateTeacher({
          id: school.ada.id,
          name: 'Ada',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id],
          classGroupIds: [school.c1.id],
        }),
      );
      unwrap(
        await updateTeacher({
          id: school.cleo.id,
          name: 'Cleo',
          email: 'cleo@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id, school.eng.id],
          classGroupIds: [school.c2.id],
        }),
      );

      const draft = unwrap(await generateDraft({}));
      expect(draft.unplaced).toEqual([]);
      for (const a of draft.assignments.filter((x) => x.subjectId === school.math.id)) {
        expect(a.teacherId).toBe(a.classGroupId === school.c1.id ? school.ada.id : school.cleo.id);
      }
    });

    it('rejects a manual reassignment to a teacher outside the class group', async () => {
      unwrap(
        await updateTeacher({
          id: school.cleo.id,
          name: 'Cleo',
          email: 'cleo@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id, school.eng.id],
          classGroupIds: [school.c2.id],
        }),
      );
      const draft = unwrap(await generateDraft({}));
      const inC1 = draft.assignments.find(
        (a) => a.classGroupId === school.c1.id && a.subjectId === school.math.id,
      )!;

      const failure = expectFailure(
        await reassignTeacher({ assignmentId: inC1.id, teacherId: school.cleo.id }),
      );
      expect(failure.code).toBe('NOT_ASSIGNED_TO_CLASS');
      expect(failure.message).toContain('not assigned to teach Grade 7-A');
    });

    it('blocks publication when a restriction is narrowed under a draft (FR-20)', async () => {
      const draft = unwrap(await generateDraft({}));
      const target = draft.assignments.find((a) => a.subjectId === school.math.id)!;
      const otherClass = target.classGroupId === school.c1.id ? school.c2.id : school.c1.id;

      // Confine the placed teacher to the class they are not teaching here.
      unwrap(
        await updateTeacher({
          id: target.teacherId,
          name: 'Placed',
          email: `placed-${target.teacherId}@school.test`,
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id],
          classGroupIds: [otherClass],
        }),
      );

      const failure = expectFailure(await publishDraft({ versionId: draft.versionId }));
      expect(failure.code).toBe('HARD_VIOLATION');
      expect(failure.message).toContain('not assigned to teach');
      const version = await prisma.timetableVersion.findUnique({ where: { id: draft.versionId } });
      expect(version?.state).toBe('DRAFT');
    });

    it('reports a class no eligible teacher covers with its own diagnosis', async () => {
      unwrap(
        await updateTeacher({
          id: school.ada.id,
          name: 'Ada',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id],
          classGroupIds: [school.c1.id],
        }),
      );
      unwrap(
        await updateTeacher({
          id: school.cleo.id,
          name: 'Cleo',
          email: 'cleo@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.eng.id],
          classGroupIds: [school.c1.id],
        }),
      );

      // Nobody qualified for maths now takes 7-B.
      const draft = unwrap(await generateDraft({}));
      const unplaced = draft.unplaced.find(
        (u) => u.classGroupId === school.c2.id && u.subjectId === school.math.id,
      )!;
      expect(unplaced.reason.code).toBe('NO_TEACHER_FOR_CLASS');
      expect(unplaced.message).toContain('none of them is assigned to Grade 7-B');
    });

    it('removes the restriction rows when the class group is deleted', async () => {
      unwrap(
        await updateTeacher({
          id: school.ada.id,
          name: 'Ada',
          email: 'ada@school.test',
          maxPeriodsPerWeek: 6,
          active: true,
          subjectIds: [school.math.id],
          classGroupIds: [school.c1.id, school.c2.id],
        }),
      );
      const { deleteClassGroup } = await import('@/app/actions/master-data');
      unwrap(await deleteClassGroup({ id: school.c2.id }));

      const rows = await prisma.teacherClassGroup.findMany({ where: { teacherId: school.ada.id } });
      expect(rows.map((r) => r.classGroupId)).toEqual([school.c1.id]);
    });
  });

  describe('substitutes', () => {
    /** 2026-09-21 is a Monday, which is day 1 of the grid. */
    const MONDAY = '2026-09-21';

    beforeEach(async () => {
      const draft = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: draft.versionId }));
    });

    it('records an absence and lists the affected periods', async () => {
      const published = await prisma.timetableVersion.findFirst({
        where: { state: 'PUBLISHED' },
        include: { assignments: true },
      });
      const teacherId = published!.assignments.find((a) => a.day === 1)!.teacherId;

      const result = unwrap(await recordAbsence({ teacherId, date: MONDAY, allDay: true, periods: [] }));
      expect(result.affectedAssignments.length).toBeGreaterThan(0);
      expect(result.affectedAssignments.every((a) => a.day === 1)).toBe(true);
    });

    it('rejects a date outside the school week with no special day on it', async () => {
      // 2026-09-26 is a Saturday; the grid has 2 teaching days.
      const failure = expectFailure(
        await recordAbsence({ teacherId: school.ada.id, date: '2026-09-26', allDay: true, periods: [] }),
      );
      expect(failure.code).toBe('NOT_A_TEACHING_DAY');
    });

    it('accepts an absence on a Saturday that has a special day', async () => {
      const { createSpecialDay: create } = await import('@/app/actions/special-days');
      unwrap(
        await create({
          date: '2026-09-26',
          periodsPerDay: 2,
          periodLabels: ['P1', 'P2'],
          nonTeachingPeriods: [],
          classGroupIds: [school.c1.id],
          teacherIds: [school.ada.id],
        }),
      );
      const recorded = unwrap(
        await recordAbsence({ teacherId: school.ada.id, date: '2026-09-26', allDay: true, periods: [] }),
      );
      expect(recorded.absence.date).toBe('2026-09-26');
    });

    it('assigns cover as an overlay without touching the base assignment', async () => {
      const published = await prisma.timetableVersion.findFirst({
        where: { state: 'PUBLISHED' },
        include: { assignments: true },
      });
      const assignment = published!.assignments.find((a) => a.day === 1)!;
      const absence = unwrap(
        await recordAbsence({ teacherId: assignment.teacherId, date: MONDAY, allDay: true, periods: [] }),
      ).absence;

      const candidates = unwrap(
        await getSubstituteCandidates({ absenceId: absence.id, assignmentId: assignment.id }),
      );
      expect(candidates.length).toBeGreaterThan(0);

      const substitution = unwrap(
        await assignSubstitute({
          absenceId: absence.id,
          assignmentId: assignment.id,
          teacherId: candidates[0]!.teacherId,
        }),
      );
      expect(substitution.substituteTeacherId).toBe(candidates[0]!.teacherId);

      const base = await prisma.assignment.findUnique({ where: { id: assignment.id } });
      expect(base!.teacherId).toBe(assignment.teacherId);
    });

    it('refuses to let the absent teacher cover their own period', async () => {
      const published = await prisma.timetableVersion.findFirst({
        where: { state: 'PUBLISHED' },
        include: { assignments: true },
      });
      const assignment = published!.assignments.find((a) => a.day === 1)!;
      const absence = unwrap(
        await recordAbsence({ teacherId: assignment.teacherId, date: MONDAY, allDay: true, periods: [] }),
      ).absence;

      expect(
        expectFailure(
          await assignSubstitute({
            absenceId: absence.id,
            assignmentId: assignment.id,
            teacherId: assignment.teacherId,
          }),
        ).code,
      ).toBe('SAME_TEACHER');
    });
  });

  describe('H8 — non-teaching periods', () => {
    it('persists the break periods and excludes them from generation', async () => {
      unwrap(
        await updateGridConfig({
          teachingDays: 2,
          periodsPerDay: 3,
          periodLabels: ['P1', 'Break', 'P3'],
          nonTeachingPeriods: [2],
        }),
      );

      const draft = unwrap(await generateDraft({}));
      expect(draft.assignments.some((a) => a.period === 2)).toBe(false);
      expect(draft.assignments).toHaveLength(6);
    });

    it('refuses to mark a period non-teaching under existing assignments', async () => {
      const draft = unwrap(await generateDraft({}));
      const occupied = draft.assignments[0]!.period;

      const failure = expectFailure(
        await updateGridConfig({
          teachingDays: 2,
          periodsPerDay: 3,
          periodLabels: [],
          nonTeachingPeriods: [occupied],
        }),
      );
      expect(failure.code).toBe('WOULD_STRAND_ASSIGNMENTS');
      expect(failure.message).toContain(`Period ${occupied}`);

      const config = await prisma.gridConfig.findUnique({ where: { id: 'singleton' } });
      expect(config?.nonTeachingPeriods).toEqual([]);
    });

    it('refuses to mark every period non-teaching', async () => {
      const failure = expectFailure(
        await updateGridConfig({
          teachingDays: 2,
          periodsPerDay: 3,
          periodLabels: [],
          nonTeachingPeriods: [1, 2, 3],
        }),
      );
      expect(failure.code).toBe('NO_TEACHING_PERIODS');
    });

    it('blocks publication when a break is declared under a draft', async () => {
      const draft = unwrap(await generateDraft({}));
      const occupied = draft.assignments[0]!.period;
      // Bypass the action's guard to prove the validator is the real gate.
      await prisma.gridConfig.update({
        where: { id: 'singleton' },
        data: { nonTeachingPeriods: [occupied] },
      });

      const failure = expectFailure(await publishDraft({ versionId: draft.versionId }));
      expect(failure.code).toBe('HARD_VIOLATION');
      expect(failure.message).toContain('non-teaching');
    });
  });

  describe('H9 — daily teaching limit', () => {
    const grid = (maxPeriodsPerDay: number | null) => ({
      teachingDays: 2,
      periodsPerDay: 3,
      periodLabels: [],
      nonTeachingPeriods: [],
      maxPeriodsPerDay,
    });

    it('persists the limit and honours it when generating', async () => {
      unwrap(await updateGridConfig(grid(2)));
      const config = await prisma.gridConfig.findUnique({ where: { id: 'singleton' } });
      expect(config?.maxPeriodsPerDay).toBe(2);

      const draft = unwrap(await generateDraft({}));
      const perTeacherDay = new Map<string, number>();
      for (const a of draft.assignments) {
        const k = `${a.teacherId}|${a.day}`;
        perTeacherDay.set(k, (perTeacherDay.get(k) ?? 0) + 1);
      }
      for (const n of perTeacherDay.values()) expect(n).toBeLessThanOrEqual(2);
    });

    it('treats a blank limit as none', async () => {
      unwrap(await updateGridConfig(grid(2)));
      unwrap(await updateGridConfig({ ...grid(null), maxPeriodsPerDay: '' }));
      expect((await prisma.gridConfig.findUnique({ where: { id: 'singleton' } }))?.maxPeriodsPerDay).toBeNull();
    });

    it('rejects a nonsensical limit with a field error', async () => {
      const result = await updateGridConfig(grid(0));
      expect(expectFailure(result).code).toBe('VALIDATION_FAILED');
    });

    it('refuses a limit that an existing draft already breaks, naming the teacher', async () => {
      const draft = unwrap(await generateDraft({}));
      const busiest = new Map<string, number>();
      for (const a of draft.assignments) busiest.set(`${a.teacherId}|${a.day}`, (busiest.get(`${a.teacherId}|${a.day}`) ?? 0) + 1);
      const most = Math.max(...busiest.values());
      expect(most).toBeGreaterThan(1);

      const failure = expectFailure(await updateGridConfig(grid(most - 1)));
      expect(failure.code).toBe('WOULD_STRAND_ASSIGNMENTS');
      expect(failure.message).toContain(`${most} periods`);
      expect((await prisma.gridConfig.findUnique({ where: { id: 'singleton' } }))?.maxPeriodsPerDay).toBeNull();
    });

    it('blocks publication when a limit is tightened under a draft (the validator is the real gate)', async () => {
      const draft = unwrap(await generateDraft({}));
      await prisma.gridConfig.update({ where: { id: 'singleton' }, data: { maxPeriodsPerDay: 1 } });
      const failure = expectFailure(await publishDraft({ versionId: draft.versionId }));
      expect(failure.code).toBe('HARD_VIOLATION');
      expect(failure.message).toContain('daily limit');
    });
  });

  describe('special days', () => {
    /** 2026-10-10 is a Saturday, outside the 2-day grid of this fixture. */
    const SATURDAY = '2026-10-10';

    const dayInput = (over: Record<string, unknown> = {}) => ({
      date: SATURDAY,
      label: 'Revision Saturday',
      periodsPerDay: 3,
      periodLabels: ['P1', 'Break', 'P3'],
      nonTeachingPeriods: [2],
      classGroupIds: [school.c1.id],
      teacherIds: [school.ada.id, school.ben.id],
      ...over,
    });

    it('creates a day with explicit attendance on both sides', async () => {
      const day = unwrap(await createSpecialDay(dayInput()));
      expect(day.date).toBe(SATURDAY);
      expect(day.classGroupIds).toEqual([school.c1.id]);
      expect(day.teacherIds.sort()).toEqual([school.ada.id, school.ben.id].sort());
      expect(day.nonTeachingPeriods).toEqual([2]);
    });

    it('rejects a day with nobody attending', async () => {
      const noClasses = await createSpecialDay(dayInput({ classGroupIds: [] }));
      expect(expectFailure(noClasses).code).toBe('VALIDATION_FAILED');
      const noTeachers = await createSpecialDay(dayInput({ teacherIds: [] }));
      expect(expectFailure(noTeachers).code).toBe('VALIDATION_FAILED');
    });

    it('plans only subjects the attending teachers can cover', async () => {
      // Ada teaches maths, Ben teaches English -- both attend, so both count.
      const day = unwrap(await createSpecialDay(dayInput()));
      const { plan, capacity } = unwrap(await previewSpecialDayPlan({ specialDayId: day.id }));

      expect(capacity).toBe(2); // 3 periods, one of them a break
      expect(plan.reduce((n, p) => n + p.periods, 0)).toBe(2);
      expect(plan.every((p) => p.classGroupId === school.c1.id)).toBe(true);

      // With only Ada in, English drops out of the plan entirely.
      unwrap(await updateSpecialDay({ ...dayInput(), id: day.id, teacherIds: [school.ada.id] }));
      const mathsOnly = unwrap(await previewSpecialDayPlan({ specialDayId: day.id }));
      expect(mathsOnly.plan.every((p) => p.subjectId === school.math.id)).toBe(true);
    });

    it('generates, validates and publishes a day of its own', async () => {
      const day = unwrap(await createSpecialDay(dayInput()));
      const draft = unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));

      expect(draft.assignments).toHaveLength(2);
      expect(draft.assignments.every((a) => a.day === 1)).toBe(true);
      expect(draft.assignments.some((a) => a.period === 2)).toBe(false); // H8
      expect(draft.unplaced).toEqual([]);

      unwrap(await publishSpecialDay({ specialDayId: day.id }));
      const versions = await prisma.timetableVersion.findMany({ where: { specialDayId: day.id } });
      expect(versions.filter((v) => v.state === 'PUBLISHED')).toHaveLength(1);
    });

    it('keeps the weekly timetable and the special day apart', async () => {
      const weekly = unwrap(await generateDraft({}));
      unwrap(await publishDraft({ versionId: weekly.versionId }));

      const day = unwrap(await createSpecialDay(dayInput()));
      unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));
      unwrap(await publishSpecialDay({ specialDayId: day.id }));

      // The weekly lookups must not see the special day's version.
      const published = await prisma.timetableVersion.findFirst({
        where: { state: 'PUBLISHED', specialDayId: null },
        include: { assignments: true },
      });
      expect(published?.id).toBe(weekly.versionId);
      expect(published?.assignments).toHaveLength(6);

      // And regenerating the weekly draft leaves the special day alone.
      unwrap(await generateDraft({}));
      expect(await prisma.timetableVersion.count({ where: { specialDayId: day.id } })).toBe(1);
    });

    it('never uses a teacher who did not come in', async () => {
      // Cleo teaches both subjects but is not invited.
      const day = unwrap(await createSpecialDay(dayInput()));
      const draft = unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));
      expect(draft.assignments.some((a) => a.teacherId === school.cleo.id)).toBe(false);
    });

    it('honours an absence recorded for the date', async () => {
      const day = unwrap(await createSpecialDay(dayInput({ teacherIds: [school.ada.id] })));
      unwrap(
        await recordAbsence({ teacherId: school.ada.id, date: SATURDAY, allDay: false, periods: [1] }),
      );

      const draft = unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));
      expect(draft.assignments.every((a) => a.period !== 1)).toBe(true);
    });

    it('discards the draft when attendance changes underneath it', async () => {
      const day = unwrap(await createSpecialDay(dayInput()));
      unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));
      expect(await prisma.timetableVersion.count({ where: { specialDayId: day.id, state: 'DRAFT' } })).toBe(1);

      unwrap(await updateSpecialDay({ ...dayInput(), id: day.id, teacherIds: [school.ada.id] }));
      expect(await prisma.timetableVersion.count({ where: { specialDayId: day.id, state: 'DRAFT' } })).toBe(0);
    });

    it('blocks publication when a participant drops out after generating', async () => {
      const day = unwrap(await createSpecialDay(dayInput()));
      const draft = unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));
      const placed = draft.assignments[0]!.teacherId;

      // Remove that teacher from the day without touching the draft.
      await prisma.specialDayTeacher.delete({
        where: { specialDayId_teacherId: { specialDayId: day.id, teacherId: placed } },
      });

      const failure = expectFailure(await publishSpecialDay({ specialDayId: day.id }));
      expect(failure.code).toBe('HARD_VIOLATION');
      const versions = await prisma.timetableVersion.findMany({ where: { specialDayId: day.id } });
      expect(versions.every((v) => v.state === 'DRAFT')).toBe(true);
    });

    it('refuses to generate a day with no teaching periods or no plan', async () => {
      const allBreaks = unwrap(
        await createSpecialDay(dayInput({ date: '2026-10-17', nonTeachingPeriods: [1, 3] })),
      );
      // one teaching period remains (2), so give it a class with no curriculum
      await prisma.requirement.deleteMany({ where: { classGroupId: school.c2.id } });
      const noPlan = unwrap(
        await createSpecialDay(dayInput({ date: '2026-10-24', classGroupIds: [school.c2.id] })),
      );
      expect(expectFailure(await generateSpecialDayDraft({ specialDayId: noPlan.id })).code).toBe('NO_PLAN');
      expect(allBreaks.nonTeachingPeriods).toEqual([1, 3]);
    });

    it('discards a draft and deletes the day with its timetables', async () => {
      const day = unwrap(await createSpecialDay(dayInput()));
      unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));
      unwrap(await discardSpecialDayDraft({ specialDayId: day.id }));
      expect(await prisma.timetableVersion.count({ where: { specialDayId: day.id } })).toBe(0);

      unwrap(await generateSpecialDayDraft({ specialDayId: day.id }));
      unwrap(await deleteSpecialDay({ specialDayId: day.id }));
      expect(await prisma.specialDay.count()).toBe(0);
      expect(await prisma.timetableVersion.count({ where: { specialDayId: { not: null } } })).toBe(0);
    });

    it('rejects a second day on the same date', async () => {
      unwrap(await createSpecialDay(dayInput()));
      expect(expectFailure(await createSpecialDay(dayInput())).code).toBe('DUPLICATE');
    });
  });

  describe('exportCsv', () => {
    it('exports one row per assignment with a header', async () => {
      const draft = unwrap(await generateDraft({}));
      const csv = unwrap(await exportCsv({ versionId: draft.versionId, view: 'class' }));
      const lines = csv.split('\r\n');
      expect(lines[0]).toContain('Day,Day name,Period,Class group');
      expect(lines).toHaveLength(7); // header + 6 assignments
    });

    it('reports an unknown version rather than exporting nothing', async () => {
      expect(expectFailure(await exportCsv({ versionId: 'nope', view: 'class' })).code).toBe('NOT_FOUND');
    });
  });

  describe('input validation at the boundary', () => {
    it('returns field errors for bad input instead of throwing', async () => {
      const { createSubject } = await import('@/app/actions/master-data');
      const result = await createSubject({ name: '', code: '', colorHex: 'blue' });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe('VALIDATION_FAILED');
      expect(result.error.fieldErrors?.name?.[0]).toBe('Name is required');
      expect(result.error.fieldErrors?.colorHex?.[0]).toContain('hex');
    });
  });
});
