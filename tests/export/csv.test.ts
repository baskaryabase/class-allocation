import { describe, expect, it } from 'vitest';
import { csvCell, timetableCsv, toCsv } from '@/lib/export/csv';
import { buildContext } from '@/lib/domain/context';
import { classGroup, subject, teacher } from '../fixtures';
import type { AssignmentView } from '@/lib/domain/types';

const ctx = buildContext({
  grid: { teachingDays: 2, periodsPerDay: 2 },
  teachers: [
    teacher('t1', ['math'], { name: 'Okafor, Ada', email: 'ada@school.test' }),
    teacher('t2', ['eng'], { name: 'Ben "Benny" Hollis', email: 'ben@school.test' }),
  ],
  subjects: [subject('math', { name: 'Mathematics', code: 'MATH' }), subject('eng', { name: 'English', code: 'ENG' })],
  classGroups: [classGroup('c1'), classGroup('c2', 8)],
  unavailability: [],
});

const grid: AssignmentView[] = [
  { id: 'a1', classGroupId: 'c2', subjectId: 'eng', teacherId: 't2', day: 2, period: 1, locked: true },
  { id: 'a2', classGroupId: 'c1', subjectId: 'math', teacherId: 't1', day: 1, period: 1, locked: false },
];

describe('csvCell', () => {
  it('quotes only what needs quoting, doubling embedded quotes (RFC 4180)', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('Okafor, Ada')).toBe('"Okafor, Ada"');
    expect(csvCell('Ben "Benny"')).toBe('"Ben ""Benny"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
  });
});

describe('toCsv', () => {
  it('joins rows with CRLF', () => {
    expect(toCsv([['a', 'b'], ['c', 'd']])).toBe('a,b\r\nc,d');
  });
});

describe('timetableCsv', () => {
  it('writes a header and one row per assignment', () => {
    const lines = timetableCsv(grid, ctx).split('\r\n');
    expect(lines[0]).toBe(
      'Day,Day name,Period,Class group,Grade,Subject,Subject code,Teacher,Teacher email,Locked',
    );
    expect(lines).toHaveLength(3);
  });

  it('sorts by class group then slot in class view', () => {
    const lines = timetableCsv(grid, ctx, 'class').split('\r\n').slice(1);
    expect(lines[0]).toContain('C1');
    expect(lines[1]).toContain('C2');
  });

  it('sorts by teacher then slot in teacher view', () => {
    const lines = timetableCsv(grid, ctx, 'teacher').split('\r\n').slice(1);
    // "Ben ..." sorts before "Okafor, Ada"
    expect(lines[0]).toContain('Benny');
    expect(lines[1]).toContain('Okafor');
  });

  it('quotes names containing a comma or quote, and renders day names and lock state', () => {
    const csv = timetableCsv(grid, ctx);
    expect(csv).toContain('"Okafor, Ada"');
    expect(csv).toContain('"Ben ""Benny"" Hollis"');
    expect(csv).toContain('Monday');
    expect(csv).toContain('Tuesday');
    expect(csv).toMatch(/,yes$|,yes\r\n/);
    expect(csv).toMatch(/,no$|,no\r\n/);
  });

  it('falls back to ids for references the context no longer knows', () => {
    const orphan: AssignmentView[] = [
      { id: 'x', classGroupId: 'ghost-c', subjectId: 'ghost-s', teacherId: 'ghost-t', day: 1, period: 1, locked: false },
    ];
    const line = timetableCsv(orphan, ctx).split('\r\n')[1]!;
    expect(line).toContain('ghost-c');
    expect(line).toContain('ghost-s');
    expect(line).toContain('ghost-t');
    expect(line).not.toContain('undefined');
  });

  it('produces just a header for an empty timetable', () => {
    expect(timetableCsv([], ctx).split('\r\n')).toHaveLength(1);
  });
});
