import type { AssignmentView, DomainContext } from '@/lib/domain/types';
import { dayName } from '@/lib/domain/types';

/** RFC 4180 quoting: wrap in quotes when the value contains , " or a newline. */
export function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export const toCsv = (rows: string[][]): string =>
  rows.map((row) => row.map(csvCell).join(',')).join('\r\n');

/** FR-28 -- one row per assignment, the shape a spreadsheet can pivot. */
export function timetableCsv(
  grid: AssignmentView[],
  ctx: DomainContext,
  view: 'class' | 'teacher' = 'class',
): string {
  const header = ['Day', 'Day name', 'Period', 'Class group', 'Grade', 'Subject', 'Subject code', 'Teacher', 'Teacher email', 'Locked'];
  const sorted = [...grid].sort((a, b) => {
    if (view === 'teacher') {
      const ta = ctx.teachers.get(a.teacherId)?.name ?? a.teacherId;
      const tb = ctx.teachers.get(b.teacherId)?.name ?? b.teacherId;
      if (ta !== tb) return ta < tb ? -1 : 1;
    } else {
      const ca = ctx.classGroups.get(a.classGroupId)?.name ?? a.classGroupId;
      const cb = ctx.classGroups.get(b.classGroupId)?.name ?? b.classGroupId;
      if (ca !== cb) return ca < cb ? -1 : 1;
    }
    return a.day - b.day || a.period - b.period;
  });

  const rows = sorted.map((a) => {
    const teacher = ctx.teachers.get(a.teacherId);
    const subject = ctx.subjects.get(a.subjectId);
    const classGroup = ctx.classGroups.get(a.classGroupId);
    return [
      String(a.day),
      dayName(a.day),
      String(a.period),
      classGroup?.name ?? a.classGroupId,
      String(classGroup?.gradeLevel ?? ''),
      subject?.name ?? a.subjectId,
      subject?.code ?? '',
      teacher?.name ?? a.teacherId,
      teacher?.email ?? '',
      a.locked ? 'yes' : 'no',
    ];
  });

  return toCsv([header, ...rows]);
}
