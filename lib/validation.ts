import { z } from 'zod';

/** TDD 5.1 -- one Zod schema shared by client forms and Server Action input. */

const id = z.string().min(1);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour, e.g. #2563eb');

export const SubjectInput = z.object({
  id: id.optional(),
  name: z.string().trim().min(1, 'Name is required').max(80),
  code: z.string().trim().min(1, 'Code is required').max(12).toUpperCase(),
  colorHex: hex.default('#64748b'),
  core: z.boolean().default(false),
});

export const TeacherInput = z.object({
  id: id.optional(),
  name: z.string().trim().min(1, 'Name is required').max(120),
  shortName: z.string().trim().max(12).nullish().transform((v) => (v ? v.toUpperCase() : null)),
  email: z.string().trim().email('A valid email is required').toLowerCase(),
  maxPeriodsPerWeek: z.coerce.number().int().min(1, 'At least one period').max(80),
  active: z.boolean().default(true),
  subjectIds: z.array(id).default([]),
  /** H7. Empty means no restriction -- the teacher can take any class group. */
  classGroupIds: z.array(id).default([]),
  /**
   * Class-and-subject assignments: for any class listed here the teacher
   * takes exactly these subjects, whatever their qualifications.
   */
  classSubjects: z
    .array(z.object({ classGroupId: id, subjectId: id }))
    .default([])
    .transform((rows) => [...new Map(rows.map((r) => [`${r.classGroupId}|${r.subjectId}`, r])).values()]),
});

export const ClassGroupInput = z.object({
  id: id.optional(),
  name: z.string().trim().min(1, 'Name is required').max(60),
  gradeLevel: z.coerce.number().int().min(1).max(13),
  /** Null or absent means no class teacher assigned. */
  classTeacherId: id.nullish(),
  strength: z.coerce.number().int().min(0).max(500).nullish(),
  medium: z.string().trim().max(40).nullish(),
});

export const RequirementInput = z.object({
  classGroupId: id,
  subjectId: id,
  periodsPerWeek: z.coerce.number().int().min(0, 'Cannot be negative').max(40),
});

export const GridConfigInput = z.object({
  teachingDays: z.coerce.number().int().min(1).max(7),
  periodsPerDay: z.coerce.number().int().min(1).max(14),
  periodLabels: z.array(z.string().trim().max(16)).default([]),
  /** H8 -- 1-based indices of the periods that carry no teaching. */
  nonTeachingPeriods: z.array(z.coerce.number().int().min(1).max(14)).default([]),
  /** H9. Blank or null means no daily limit. */
  maxPeriodsPerDay: z.preprocess(
    (v) => (v === '' || v === undefined ? null : v),
    z.coerce.number().int().min(1).max(14).nullable(),
  ),
});

export const SlotInput = z.object({
  day: z.coerce.number().int().min(1).max(7),
  period: z.coerce.number().int().min(1).max(14),
});

export const SetUnavailabilityInput = z.object({
  teacherId: id,
  slots: z.array(SlotInput).max(98),
});

export const GenerateDraftInput = z.object({ fromVersionId: id.optional() });

export const MoveAssignmentInput = z.object({
  assignmentId: id,
  day: z.coerce.number().int().min(1).max(7),
  period: z.coerce.number().int().min(1).max(14),
});

export const ReassignTeacherInput = z.object({ assignmentId: id, teacherId: id });
export const DeleteAssignmentInput = z.object({ assignmentId: id });
export const SetAssignmentLockInput = z.object({ assignmentId: id, locked: z.boolean() });
export const VersionInput = z.object({ versionId: id });

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00.000Z`)), 'Not a real date');

export const AbsenceInput = z.object({
  teacherId: id,
  date: isoDate,
  allDay: z.boolean().default(true),
  periods: z.array(z.coerce.number().int().min(1).max(14)).default([]),
  reason: z.string().trim().max(200).optional(),
});

const isoDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00.000Z`)), 'Not a real date');

export const SpecialDayInput = z.object({
  id: id.optional(),
  date: isoDateString,
  label: z.string().trim().max(120).optional(),
  periodsPerDay: z.coerce.number().int().min(1).max(14),
  periodLabels: z.array(z.string().trim().max(16)).default([]),
  nonTeachingPeriods: z.array(z.coerce.number().int().min(1).max(14)).default([]),
  classGroupIds: z.array(id).min(1, 'Choose at least one class group'),
  teacherIds: z.array(id).min(1, 'Choose at least one teacher'),
});

export const SpecialDayIdInput = z.object({ specialDayId: id });

export const SubstituteCandidatesInput = z.object({ absenceId: id, assignmentId: id });
export const AssignSubstituteInput = z.object({ absenceId: id, assignmentId: id, teacherId: id });
export const ExportCsvInput = z.object({
  versionId: id,
  view: z.enum(['class', 'teacher']).default('class'),
});

export type SubjectInputType = z.infer<typeof SubjectInput>;
export type TeacherInputType = z.infer<typeof TeacherInput>;
export type ClassGroupInputType = z.infer<typeof ClassGroupInput>;
export type RequirementInputType = z.infer<typeof RequirementInput>;
export type GridConfigInputType = z.infer<typeof GridConfigInput>;
export type AbsenceInputType = z.infer<typeof AbsenceInput>;
