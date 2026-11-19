'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db/client';
import { assertDraftUnchanged } from '@/lib/db/publish';
import { action, DomainError } from '@/lib/actions/result';
import {
  DeleteAssignmentInput,
  GenerateDraftInput,
  MoveAssignmentInput,
  ReassignTeacherInput,
  SetAssignmentLockInput,
  VersionInput,
} from '@/lib/validation';
import { solverLimits, solverWeights } from '@/lib/config';
import { allocate } from '@/lib/domain/allocate';
import { hasHardViolation, validateTimetable } from '@/lib/domain/validate';
import {
  getDraftVersion,
  getPublishedVersion,
  listAssignments,
  listRequirements,
  loadDomainContext,
  toAssignmentView,
} from '@/lib/db/repositories';
import type { AssignmentView, Violation } from '@/lib/domain/types';

/**
 * FR-7/FR-8 -- generate a draft. Locked assignments are carried over from the
 * source version (the current draft, or the published timetable) and treated
 * as immovable by the solver.
 */
export const generateDraft = action('generateDraft', GenerateDraftInput, async (input) => {
  const [ctx, requirements] = await Promise.all([loadDomainContext(), listRequirements()]);
  if (requirements.length === 0) {
    throw new DomainError('NO_REQUIREMENTS', 'Add at least one curriculum requirement before generating.');
  }

  const source = input.fromVersionId
    ? await prisma.timetableVersion.findUnique({
        where: { id: input.fromVersionId },
        include: { assignments: true },
      })
    : ((await getDraftVersion()) ?? (await getPublishedVersion()));

  const locked: AssignmentView[] = (source?.assignments ?? [])
    .filter((a) => a.locked)
    .map(toAssignmentView);

  const result = allocate({
    ctx,
    requirements,
    locked,
    weights: solverWeights(),
    limits: solverLimits(),
  });

  // TDD 10.3 -- solver runs log their shape so "why is generation slow" and
  // "why did it leave things unplaced" are answerable in production.
  console.log(
    JSON.stringify({
      event: 'solver.run',
      teachers: ctx.teachers.size,
      classes: ctx.classGroups.size,
      slots: ctx.grid.teachingDays * ctx.grid.periodsPerDay,
      workItems: result.stats.workItems,
      placed: result.stats.placed,
      unplaced: result.unplaced.reduce((n, u) => n + u.periodsMissing, 0),
      backtracks: result.stats.backtracks,
      durationMs: result.stats.durationMs,
    }),
  );

  const version = await prisma.$transaction(async (tx) => {
    // One draft at a time: a superseded draft has no value and keeping it
    // would make "the draft" ambiguous everywhere else.
    await tx.timetableVersion.deleteMany({ where: { state: 'DRAFT' } });
    const created = await tx.timetableVersion.create({
      data: { state: 'DRAFT', label: `Draft ${new Date().toISOString().slice(0, 16).replace('T', ' ')}` },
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
  };
});

// ---------- Manual editing (FR-13..FR-16) ----------

/**
 * Loads the assignment's whole version, applies `mutate` to that grid in
 * memory, validates the result, and only then commits. The validator is the
 * authority for legality, server-side, before any write (NFR-2).
 */
async function withValidatedGrid<T>(
  assignmentId: string,
  mutate: (grid: AssignmentView[], target: AssignmentView) => AssignmentView[],
  commit: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], target: AssignmentView) => Promise<T>,
): Promise<{ result: T; violations: Violation[] }> {
  const target = await prisma.assignment.findUnique({ where: { id: assignmentId } });
  if (!target) throw new DomainError('NOT_FOUND', 'That assignment no longer exists. Reload and try again.');

  const [ctx, requirements, grid] = await Promise.all([
    loadDomainContext(),
    listRequirements(),
    listAssignments(target.versionId),
  ]);

  const proposed = mutate(grid, toAssignmentView(target));
  const violations = validateTimetable(proposed, ctx, requirements);
  const blocking = violations.filter(
    (v) => v.severity === 'ERROR' && v.assignmentIds.includes(assignmentId),
  );
  if (blocking.length > 0) {
    throw new DomainError(blocking[0]!.code, blocking[0]!.message);
  }

  const result = await prisma.$transaction((tx) => commit(tx, toAssignmentView(target)));
  revalidatePath('/');
  return { result, violations };
}

/** FR-13 -- move an assignment between slots. */
export const moveAssignment = action('moveAssignment', MoveAssignmentInput, async (input) => {
  const { result, violations } = await withValidatedGrid(
    input.assignmentId,
    (grid, target) =>
      grid.map((a) => (a.id === target.id ? { ...a, day: input.day, period: input.period } : a)),
    (tx) =>
      tx.assignment.update({
        where: { id: input.assignmentId },
        data: { day: input.day, period: input.period },
      }),
  );
  return { assignment: toAssignmentView(result), violations };
});

/** FR-14 -- reassign the teacher of an existing assignment. */
export const reassignTeacher = action('reassignTeacher', ReassignTeacherInput, async (input) => {
  const { result, violations } = await withValidatedGrid(
    input.assignmentId,
    (grid, target) => grid.map((a) => (a.id === target.id ? { ...a, teacherId: input.teacherId } : a)),
    (tx) =>
      tx.assignment.update({ where: { id: input.assignmentId }, data: { teacherId: input.teacherId } }),
  );
  return { assignment: toAssignmentView(result), violations };
});

/** FR-15 -- delete an assignment. */
export const deleteAssignment = action('deleteAssignment', DeleteAssignmentInput, async (input) => {
  const target = await prisma.assignment.findUnique({ where: { id: input.assignmentId } });
  if (!target) throw new DomainError('NOT_FOUND', 'That assignment no longer exists.');

  const [ctx, requirements] = await Promise.all([loadDomainContext(), listRequirements()]);
  await prisma.assignment.delete({ where: { id: input.assignmentId } });
  const violations = validateTimetable(await listAssignments(target.versionId), ctx, requirements);
  revalidatePath('/');
  return { violations };
});

/** FR-16 -- lock / unlock an assignment. */
export const setAssignmentLock = action('setAssignmentLock', SetAssignmentLockInput, async (input) => {
  const assignment = await prisma.assignment.update({
    where: { id: input.assignmentId },
    data: { locked: input.locked },
  });
  revalidatePath('/');
  return toAssignmentView(assignment);
});

// ---------- Publish / discard (FR-11, FR-12, FR-20) ----------

export const publishDraft = action('publishDraft', VersionInput, async (input) => {
  const draft = await prisma.timetableVersion.findUnique({
    where: { id: input.versionId },
    include: { assignments: true },
  });
  if (!draft) throw new DomainError('NOT_FOUND', 'That draft no longer exists.');
  if (draft.state !== 'DRAFT') throw new DomainError('NOT_A_DRAFT', 'That version is not a draft.');

  // FR-20 -- the server re-runs the validator at publish time; the client-side
  // check is advisory. This runs before the transaction, not inside it: the
  // loaders use the shared client, and on SQLite the transaction holds the only
  // connection, so a read through any other client would wait on it forever.
  // The transaction below closes the window instead, by confirming the draft is
  // still exactly the grid that was validated.
  const [ctx, requirements] = await Promise.all([loadDomainContext(), listRequirements()]);
  const violations = validateTimetable(draft.assignments.map(toAssignmentView), ctx, requirements);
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
      where: { state: 'PUBLISHED' },
      data: { state: 'ARCHIVED' },
    });
    await tx.timetableVersion.update({
      where: { id: draft.id },
      data: { state: 'PUBLISHED', publishedAt: now },
    });
    return now;
  });

  revalidatePath('/');
  return { versionId: input.versionId, publishedAt };
});

export const discardDraft = action('discardDraft', VersionInput, async (input) => {
  const version = await prisma.timetableVersion.findUnique({ where: { id: input.versionId } });
  if (!version) return { ok: true as const };
  if (version.state !== 'DRAFT') {
    throw new DomainError('NOT_A_DRAFT', 'Only a draft can be discarded.');
  }
  await prisma.timetableVersion.delete({ where: { id: input.versionId } });
  revalidatePath('/');
  return { ok: true as const };
});

/** FR-18 -- re-read the violations of a version without mutating anything. */
export const revalidateVersion = action('revalidateVersion', VersionInput, async (input) => {
  const [ctx, requirements, grid] = await Promise.all([
    loadDomainContext(),
    listRequirements(),
    listAssignments(input.versionId),
  ]);
  return { violations: validateTimetable(grid, ctx, requirements) };
});
