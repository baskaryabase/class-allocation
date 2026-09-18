import type {
  AbsenceView,
  AssignmentView,
  ClassGroupView,
  DomainContext,
  GridShape,
  RequirementView,
  SubjectView,
  SubstitutionView,
  TeacherView,
  Unplaced,
  Violation,
} from './domain/types';

/**
 * The serialised payload the single Server Component route hands to the client
 * tree. Maps are flattened to arrays: a Map does not survive the Server
 * Component boundary, and the client rebuilds the context it needs.
 */
export type AppData = {
  grid: GridShape & { periodLabels: string[] };
  teachers: TeacherView[];
  subjects: SubjectView[];
  classGroups: ClassGroupView[];
  requirements: RequirementView[];
  unavailability: Array<{ teacherId: string; day: number; period: number }>;
  published: { versionId: string; publishedAt: string | null; assignments: AssignmentView[] } | null;
  draft: { versionId: string; createdAt: string; assignments: AssignmentView[] } | null;
  violations: Violation[];
  unplaced: Unplaced[];
  date: string;
  dayForDate: number;
  absences: Array<AbsenceView & { teacherName: string; reason: string | null }>;
  substitutions: SubstitutionView[];
};

export function rebuildContext(data: AppData): DomainContext {
  return {
    grid: { teachingDays: data.grid.teachingDays, periodsPerDay: data.grid.periodsPerDay },
    teachers: new Map(data.teachers.map((t) => [t.id, t])),
    subjects: new Map(data.subjects.map((s) => [s.id, s])),
    classGroups: new Map(data.classGroups.map((c) => [c.id, c])),
    qualifiedBySubject: buildQualified(data),
    unavailableByTeacher: buildUnavailable(data),
    classesByTeacher: buildClassRestrictions(data),
  };
}

function buildClassRestrictions(data: AppData): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const t of data.teachers) {
    if (t.classGroupIds.length > 0) out.set(t.id, new Set(t.classGroupIds));
  }
  return out;
}

function buildQualified(data: AppData): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const s of data.subjects) out.set(s.id, new Set());
  for (const t of data.teachers) {
    if (!t.active) continue;
    for (const subjectId of t.subjectIds) {
      let set = out.get(subjectId);
      if (!set) out.set(subjectId, (set = new Set()));
      set.add(t.id);
    }
  }
  return out;
}

function buildUnavailable(data: AppData): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const u of data.unavailability) {
    let set = out.get(u.teacherId);
    if (!set) out.set(u.teacherId, (set = new Set()));
    set.add(`${u.day}:${u.period}`);
  }
  return out;
}

export type Tab = 'setup' | 'timetable' | 'substitutes';
export const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'setup', label: 'Setup' },
  { id: 'timetable', label: 'Timetable' },
  { id: 'substitutes', label: 'Substitutes' },
];

export const isTab = (value: string | undefined): value is Tab =>
  value === 'setup' || value === 'timetable' || value === 'substitutes';

/**
 * Formats an ISO instant identically on the server and in the browser.
 * `toLocaleString()` resolves against the host's locale and timezone, so the
 * two renders disagree and React reports a hydration mismatch.
 */
export function formatInstant(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}
