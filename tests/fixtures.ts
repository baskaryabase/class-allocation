import { buildContext } from '@/lib/domain/context';
import {
  DEFAULT_LIMITS,
  DEFAULT_WEIGHTS,
  type AllocationInput,
  type ClassGroupView,
  type DomainContext,
  type RequirementView,
  type SubjectView,
  type TeacherView,
} from '@/lib/domain/types';

export function teacher(
  id: string,
  subjectIds: string[],
  overrides: Partial<TeacherView> = {},
): TeacherView {
  return {
    id,
    name: id.toUpperCase(),
    email: `${id}@school.test`,
    maxPeriodsPerWeek: 30,
    active: true,
    subjectIds,
    classGroupIds: [],
    ...overrides,
  };
}

export function subject(id: string, overrides: Partial<SubjectView> = {}): SubjectView {
  return { id, name: id.toUpperCase(), code: id.toUpperCase(), colorHex: '#64748b', core: false, ...overrides };
}

export function classGroup(id: string, gradeLevel = 7): ClassGroupView {
  return { id, name: id.toUpperCase(), gradeLevel };
}

export function requirement(
  classGroupId: string,
  subjectId: string,
  periodsPerWeek: number,
): RequirementView {
  return { id: `${classGroupId}-${subjectId}`, classGroupId, subjectId, periodsPerWeek };
}

/** A tiny school: 2 days x 3 periods, 2 classes, 2 subjects, 2 teachers. */
export function tinySchool(): { ctx: DomainContext; requirements: RequirementView[] } {
  const ctx = buildContext({
    grid: { teachingDays: 2, periodsPerDay: 3 },
    teachers: [teacher('t1', ['math']), teacher('t2', ['eng'])],
    subjects: [subject('math', { core: true }), subject('eng')],
    classGroups: [classGroup('c1'), classGroup('c2')],
    unavailability: [],
  });
  return {
    ctx,
    requirements: [
      requirement('c1', 'math', 2),
      requirement('c1', 'eng', 1),
      requirement('c2', 'math', 2),
      requirement('c2', 'eng', 1),
    ],
  };
}

export function input(
  partial: Partial<AllocationInput> & Pick<AllocationInput, 'ctx' | 'requirements'>,
): AllocationInput {
  return {
    locked: [],
    weights: DEFAULT_WEIGHTS,
    limits: DEFAULT_LIMITS,
    ...partial,
  };
}

/**
 * The "single specialist" pathology of TDD 11: exactly one qualified teacher
 * for a subject, unavailable for half the week.
 */
export function singleSpecialistSchool() {
  const unavailability = [
    { teacherId: 'phys', day: 1, period: 1 },
    { teacherId: 'phys', day: 1, period: 2 },
    { teacherId: 'phys', day: 1, period: 3 },
    { teacherId: 'phys', day: 1, period: 4 },
  ];
  const ctx = buildContext({
    grid: { teachingDays: 2, periodsPerDay: 4 },
    teachers: [
      teacher('phys', ['physics'], { name: 'Dr Physics' }),
      teacher('gen1', ['math', 'eng']),
      teacher('gen2', ['math', 'eng']),
    ],
    subjects: [subject('physics', { core: true }), subject('math', { core: true }), subject('eng')],
    classGroups: [classGroup('c1'), classGroup('c2'), classGroup('c3')],
    unavailability,
  });
  return { ctx, unavailability };
}
