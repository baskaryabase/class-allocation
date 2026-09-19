import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TimetableGrid } from '@/components/timetable/TimetableGrid';
import { rebuildContext, type AppData } from '@/lib/view';
import { validateTimetable } from '@/lib/domain/validate';
import type { AssignmentView } from '@/lib/domain/types';

const assignments: AssignmentView[] = [
  { id: 'a1', classGroupId: 'c1', subjectId: 'math', teacherId: 't1', day: 1, period: 1, locked: false },
  { id: 'a2', classGroupId: 'c1', subjectId: 'eng', teacherId: 't2', day: 2, period: 2, locked: true },
];

const data: AppData = {
  grid: { teachingDays: 2, periodsPerDay: 2, nonTeachingPeriods: [], periodLabels: ['P1', 'P2'] },
  teachers: [
    { id: 't1', name: 'Ada', email: 'a@s.test', maxPeriodsPerWeek: 10, active: true, subjectIds: ['math'], classGroupIds: [] },
    { id: 't2', name: 'Ben', email: 'b@s.test', maxPeriodsPerWeek: 10, active: true, subjectIds: ['eng'], classGroupIds: [] },
  ],
  subjects: [
    { id: 'math', name: 'Mathematics', code: 'MATH', colorHex: '#2563eb', core: true },
    { id: 'eng', name: 'English', code: 'ENG', colorHex: '#7c3aed', core: true },
  ],
  classGroups: [{ id: 'c1', name: 'Grade 7-A', gradeLevel: 7 }],
  requirements: [],
  unavailability: [{ teacherId: 't1', day: 2, period: 1 }],
  published: { versionId: 'v1', publishedAt: null, assignments },
  draft: null,
  violations: [],
  unplaced: [],
  date: '2026-09-21',
  dayForDate: 1,
  absences: [],
  substitutions: [],
  specialDays: [],
};

const ctx = rebuildContext(data);

function renderGrid(overrides: Partial<Parameters<typeof TimetableGrid>[0]> = {}) {
  const onOpenMenu = vi.fn();
  const onToggleLock = vi.fn();
  render(
    <TimetableGrid
      data={data}
      assignments={assignments}
      ctx={ctx}
      view="class"
      classGroupId="c1"
      teacherId="t1"
      violations={[]}
      legalTargets={null}
      dragging={null}
      focusSlot={null}
      onOpenMenu={onOpenMenu}
      onToggleLock={onToggleLock}
      substitutions={[]}
      readOnly={false}
      versionId="v1"
      {...overrides}
    />,
  );
  return { onOpenMenu, onToggleLock };
}

describe('TimetableGrid', () => {
  it('renders a semantic table with periods as rows and days as columns (NFR-7)', () => {
    renderGrid();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Monday' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Tuesday' })).toBeInTheDocument();
    expect(screen.getAllByRole('rowheader')).toHaveLength(2);
  });

  it('labels each assignment with its subject, teacher and how to act on it', () => {
    renderGrid();
    const cell = screen.getByRole('button', { name: /Mathematics, taught by Ada/ });
    expect(cell).toHaveAccessibleName(/press Enter for options/);
  });

  it('marks a locked assignment as locked', () => {
    renderGrid();
    expect(screen.getByRole('button', { name: /English.*locked/ })).toHaveAttribute(
      'aria-roledescription',
      'locked assignment',
    );
  });

  it('opens the cell menu on Enter -- the keyboard equivalent of the hover menu', async () => {
    const { onOpenMenu } = renderGrid();
    const cell = screen.getByRole('button', { name: /Mathematics, taught by Ada/ });
    cell.focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpenMenu).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
  });

  it('outlines a cell that violates a hard constraint', () => {
    const broken: AssignmentView[] = [
      { ...assignments[0]!, teacherId: 't2' }, // Ben is not qualified for maths
    ];
    const violations = validateTimetable(broken, ctx);
    renderGrid({ assignments: broken, violations });
    const cell = screen.getByRole('button', { name: /Mathematics/ });
    expect(cell.className).toContain('border-[var(--color-danger)]');
    expect(cell).toHaveAccessibleName(/violation: Ben is not qualified/);
  });

  it('shows a teacher view with unavailable slots marked', () => {
    renderGrid({ view: 'teacher', teacherId: 't1' });
    // t1 teaches one period and is blocked on Tuesday period 1
    expect(screen.getByRole('button', { name: /Mathematics, for Grade 7-A/ })).toBeInTheDocument();
    expect(screen.getAllByText('unavailable')).toHaveLength(1);
  });

  it('flags substituted periods as covered', () => {
    renderGrid({
      substitutions: [
        { id: 's1', absenceId: 'ab1', assignmentId: 'a1', substituteTeacherId: 't2', date: '2026-09-21' },
      ],
    });
    const cell = screen.getByRole('button', { name: /covered by a substitute/ });
    expect(within(cell).getByText('cover')).toBeInTheDocument();
  });

  it('is read-only while an effective date is shown: covers are overlays, not edits', async () => {
    const { onOpenMenu } = renderGrid({ readOnly: true });
    const cell = screen.getByRole('button', { name: /Mathematics/ });
    expect(cell).toHaveAttribute('aria-roledescription', 'assignment');
    expect(cell).not.toHaveAccessibleName(/press Enter/);
    cell.focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpenMenu).not.toHaveBeenCalled();
  });

  it('dims illegal targets during a drag (FR-17)', () => {
    renderGrid({
      dragging: assignments[0]!,
      legalTargets: new Set(['1:1', '1:2']),
    });
    const tuesdayP1 = screen.getByRole('cell', { name: 'Tuesday period 1' });
    expect(tuesdayP1.className).toContain('opacity-40');
    const mondayP2 = screen.getByRole('cell', { name: 'Monday period 2' });
    expect(mondayP2.className).not.toContain('opacity-40');
  });
});
