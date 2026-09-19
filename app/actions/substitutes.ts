'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/db/client';
import { action, DomainError } from '@/lib/actions/result';
import { AbsenceInput, AssignSubstituteInput, SubstituteCandidatesInput } from '@/lib/validation';
import {
  affectedAssignments,
  rankSubstitutes,
  substitutionConflict,
} from '@/lib/domain/substitute';
import {
  dayIndexFor,
  getPublishedVersion,
  listSubstitutions,
  loadDomainContext,
  parseIsoDate,
  toAbsenceView,
  toAssignmentView,
  toSubstitutionView,
} from '@/lib/db/repositories';
import type { AbsenceView, AssignmentView } from '@/lib/domain/types';

/** Loads the published grid plus everything the substitute domain needs. */
async function substituteContext(date: string) {
  const [ctx, published, substitutions, absences] = await Promise.all([
    loadDomainContext(),
    getPublishedVersion(),
    listSubstitutions(date),
    prisma.absence.findMany({ where: { date: parseIsoDate(date) } }),
  ]);
  const grid: AssignmentView[] = (published?.assignments ?? []).map(toAssignmentView);
  return { ctx, grid, substitutions, absences: absences.map(toAbsenceView), publishedId: published?.id };
}

/** FR-24 -- mark a teacher absent, for all or selected periods. */
export const recordAbsence = action('recordAbsence', AbsenceInput, async (input) => {
  const day = dayIndexFor(input.date);
  const { ctx, grid } = await substituteContext(input.date);

  if (day > ctx.grid.teachingDays) {
    // A special day can fall outside the weekly grid -- that is rather the
    // point of a working Saturday -- and someone can be absent for it. The
    // day's own generation reads these absences, so recording one has to be
    // possible on any date the school is actually open.
    const specialDay = await prisma.specialDay.findUnique({ where: { date: parseIsoDate(input.date) } });
    if (!specialDay) {
      throw new DomainError(
        'NOT_A_TEACHING_DAY',
        'That date falls outside the school week, and there is no special day on it.',
      );
    }
  }
  if (!input.allDay && input.periods.length === 0) {
    throw new DomainError('NO_PERIODS', 'Select at least one period, or mark the whole day.', {
      periods: ['Select at least one period'],
    });
  }

  const absence = await prisma.absence.upsert({
    where: { teacherId_date: { teacherId: input.teacherId, date: parseIsoDate(input.date) } },
    create: {
      teacherId: input.teacherId,
      date: parseIsoDate(input.date),
      allDay: input.allDay,
      periods: input.allDay ? [] : input.periods,
      reason: input.reason ?? null,
    },
    update: {
      allDay: input.allDay,
      periods: input.allDay ? [] : input.periods,
      reason: input.reason ?? null,
    },
  });

  const affected = affectedAssignments({ absence: toAbsenceView(absence), day, grid, ctx });
  revalidatePath('/');
  return { absence: toAbsenceView(absence), affectedAssignments: affected };
});

export const deleteAbsence = action(
  'deleteAbsence',
  SubstituteCandidatesInput.pick({ absenceId: true }),
  async ({ absenceId }) => {
    // Substitutions cascade with the absence -- removing the absence removes
    // the cover it caused, which is the intended meaning of "they came in".
    await prisma.absence.delete({ where: { id: absenceId } });
    revalidatePath('/');
    return { id: absenceId };
  },
);

/** FR-25 -- rank eligible substitutes for one affected period. */
export const getSubstituteCandidates = action(
  'getSubstituteCandidates',
  SubstituteCandidatesInput,
  async (input) => {
    const absence = await prisma.absence.findUnique({ where: { id: input.absenceId } });
    if (!absence) throw new DomainError('NOT_FOUND', 'That absence no longer exists.');
    const view = toAbsenceView(absence);

    const { ctx, grid, substitutions, absences } = await substituteContext(view.date);
    const assignment = grid.find((a) => a.id === input.assignmentId);
    if (!assignment) {
      throw new DomainError('NOT_FOUND', 'That period is not on the published timetable.');
    }

    return rankSubstitutes(assignment, {
      absence: view,
      day: dayIndexFor(view.date),
      grid,
      existingSubstitutions: substitutions,
      otherAbsences: absences.filter((a) => a.id !== view.id),
      ctx,
    });
  },
);

/** FR-26 -- assign a substitute as a date-specific overlay. */
export const assignSubstitute = action('assignSubstitute', AssignSubstituteInput, async (input) => {
  const absence = await prisma.absence.findUnique({ where: { id: input.absenceId } });
  if (!absence) throw new DomainError('NOT_FOUND', 'That absence no longer exists.');
  const view = toAbsenceView(absence);

  const { grid, substitutions } = await substituteContext(view.date);
  const assignment = grid.find((a) => a.id === input.assignmentId);
  if (!assignment) throw new DomainError('NOT_FOUND', 'That period is not on the published timetable.');
  if (input.teacherId === absence.teacherId) {
    throw new DomainError('SAME_TEACHER', 'The absent teacher cannot cover their own period.');
  }

  const conflict = substitutionConflict(
    assignment,
    input.teacherId,
    dayIndexFor(view.date),
    grid,
    substitutions.filter((s) => s.assignmentId !== input.assignmentId),
  );
  if (conflict) throw new DomainError('TEACHER_DOUBLE_BOOKED', conflict);

  const substitution = await prisma.substitution.upsert({
    where: { assignmentId_date: { assignmentId: input.assignmentId, date: parseIsoDate(view.date) } },
    create: {
      absenceId: input.absenceId,
      assignmentId: input.assignmentId,
      substituteTeacherId: input.teacherId,
      date: parseIsoDate(view.date),
    },
    update: { substituteTeacherId: input.teacherId, absenceId: input.absenceId },
  });

  revalidatePath('/');
  return toSubstitutionView(substitution);
});

export const removeSubstitution = action(
  'removeSubstitution',
  SubstituteCandidatesInput.pick({ assignmentId: true }).extend(AbsenceInput.pick({ date: true }).shape),
  async (input) => {
    await prisma.substitution.deleteMany({
      where: { assignmentId: input.assignmentId, date: parseIsoDate(input.date) },
    });
    revalidatePath('/');
    return { ok: true as const };
  },
);

/** FR-27 -- the effective timetable for a date, exposed for the grid overlay. */
export const getEffectiveDate = action('getEffectiveDate', AbsenceInput.pick({ date: true }), async ({ date }) => {
  const { grid, substitutions, absences } = await substituteContext(date);
  return { day: dayIndexFor(date), grid, substitutions, absences: absences as AbsenceView[] };
});
