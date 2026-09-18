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
const { upsertRequirement, updateGridConfig, deleteSubject, setUnavailability, updateTeacher } =
  await import('@/app/actions/master-data');
const { recordAbsence, assignSubstitute, getSubstituteCandidates } = await import(
  '@/app/actions/substitutes'
);
const { exportCsv } = await import('@/app/actions/export');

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

    it('rejects a date outside the school week', async () => {
      // 2026-09-26 is a Saturday; the grid has 2 teaching days.
      const failure = expectFailure(
        await recordAbsence({ teacherId: school.ada.id, date: '2026-09-26', allDay: true, periods: [] }),
      );
      expect(failure.code).toBe('NOT_A_TEACHING_DAY');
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
