/**
 * Replays the school's printed timetable as a demand, and asks whether the
 * solver can rebuild a timetable of the same shape under the rules the paper
 * one obeys.
 *
 * The demand is read straight off the sheet: each row's teacher teaches each
 * class as many periods a week as the sheet shows. Teachers are keyed by their
 * printed initials, each owning one subject of the same name, so this isolates
 * the scheduling rules from any question of who the initials are. The combined
 * physical-education row (SS/MV) is left out: it puts several classes with one
 * instructor at once, which the solver does not model.
 *
 *   npx tsx scripts/replay-existing.ts
 */
import { readFileSync } from 'node:fs';
import { allocate } from '../lib/domain/allocate';
import { buildContext } from '../lib/domain/context';
import { validateTimetable } from '../lib/domain/validate';
import { DEFAULT_LIMITS, DEFAULT_WEIGHTS, type AllocationInput, type AssignmentView } from '../lib/domain/types';

const sheet = JSON.parse(readFileSync(new URL('./analysis/existing-timetable.json', import.meta.url), 'utf8')) as {
  rows: Record<string, string[]>;
};

type Cell = { classes: string[]; activity: string | null } | null;
const parse = (raw: string): Cell => {
  const c = raw.trim();
  if (c === '-') return null;
  const [cls, ...rest] = c.split(' ');
  return { classes: cls!.split(','), activity: rest.join(' ') || null };
};

const COMBINED = 'SS/MV';
const PART_TIME_OFF: Record<string, number[]> = { PG: [4, 5], PR: [4, 5] }; // worked Mon-Wed only
const teacherIds = Object.keys(sheet.rows).filter((t) => t !== COMBINED);

// ---- demand and the paper's own assignments -----------------------------------
const demand = new Map<string, number>();
const paper: AssignmentView[] = [];
for (const t of teacherIds) {
  sheet.rows[t]!.forEach((day, d) =>
    day.split('|').forEach((raw, p) => {
      const cell = parse(raw);
      if (!cell) return;
      for (const c of cell.classes) {
        const key = `${t}|${c}`;
        demand.set(key, (demand.get(key) ?? 0) + 1);
        paper.push({ id: `p${paper.length}`, classGroupId: c, subjectId: t, teacherId: t, day: d + 1, period: p + 1, locked: false });
      }
    }),
  );
}
const classIds = [...new Set(paper.map((a) => a.classGroupId))].sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b));
const requirements = [...demand].map(([k, n]) => {
  const [t, c] = k.split('|') as [string, string];
  return { id: k, classGroupId: c, subjectId: t, periodsPerWeek: n };
});

const load = (as: AssignmentView[]) => {
  const w = new Map<string, number>();
  for (const a of as) w.set(a.teacherId, (w.get(a.teacherId) ?? 0) + 1);
  return w;
};
const paperLoad = load(paper);
const unavailability = Object.entries(PART_TIME_OFF).flatMap(([teacherId, days]) =>
  days.flatMap((day) => Array.from({ length: 8 }, (_, i) => ({ teacherId, day, period: i + 1 }))),
);

const ctxFor = (maxPeriodsPerDay: number | null) =>
  buildContext({
    grid: { teachingDays: 5, periodsPerDay: 8, maxPeriodsPerDay },
    teachers: teacherIds.map((id) => ({
      id, name: id, email: `${id}@x.invalid`, active: true, subjectIds: [id], classGroupIds: [],
      // The paper has one teacher at 31; give the weekly limit its real figure
      // rather than let an arbitrary 30 decide the comparison.
      maxPeriodsPerWeek: Math.max(30, paperLoad.get(id) ?? 0),
    })),
    subjects: teacherIds.map((id) => ({ id, name: id, code: id, colorHex: '#000', core: false })),
    classGroups: classIds.map((id) => ({ id, name: id, gradeLevel: parseInt(id) })),
    unavailability,
  });

// ---- metrics ---------------------------------------------------------------------
function doubles(as: AssignmentView[]) {
  const at = new Set(as.map((a) => `${a.teacherId}|${a.classGroupId}|${a.day}|${a.period}`));
  let inBlock = 0, starts = 0, aligned = 0;
  for (const a of as) {
    const next = at.has(`${a.teacherId}|${a.classGroupId}|${a.day}|${a.period + 1}`);
    const prev = at.has(`${a.teacherId}|${a.classGroupId}|${a.day}|${a.period - 1}`);
    if (next || prev) inBlock++;
    if (next && !prev) { starts++; if (a.period % 2 === 1) aligned++; }
  }
  return { share: inBlock / as.length, starts, aligned };
}
function peakDay(as: AssignmentView[]) {
  const w = new Map<string, number>();
  for (const a of as) w.set(`${a.teacherId}|${a.day}`, (w.get(`${a.teacherId}|${a.day}`) ?? 0) + 1);
  const vals = [...w.values()];
  return { max: Math.max(...vals), over6: vals.filter((v) => v > 6).length };
}
function report(label: string, as: AssignmentView[], placed: number, required: number, extra = '') {
  const d = doubles(as), p = peakDay(as);
  console.log(
    `${label.padEnd(34)} placed ${String(placed).padStart(3)}/${required}  ` +
      `in doubles ${(d.share * 100).toFixed(0).padStart(3)}%  bell-aligned ${d.starts ? Math.round((d.aligned / d.starts) * 100) : 0}% of ${d.starts}  ` +
      `busiest day ${p.max} (teacher-days over 6: ${p.over6})${extra}`,
  );
}

const required = requirements.reduce((n, r) => n + r.periodsPerWeek, 0);
console.log(`\nSheet demand: ${requirements.length} teacher-class pairs, ${required} periods, ${classIds.length} classes, ${teacherIds.length} teachers\n`);
report('Printed timetable (the target)', paper, paper.length, required);

for (const [label, cap, weights] of [
  ['Old generator (no cap, no pairing)', null, { ...DEFAULT_WEIGHTS, pair: 0 }],
  ['+ daily limit 6', 6, { ...DEFAULT_WEIGHTS, pair: 0 }],
  ['+ daily limit 6 + bell-pair doubles', 6, DEFAULT_WEIGHTS],
] as const) {
  const ctx = ctxFor(cap);
  const input: AllocationInput = { ctx, requirements, locked: [], weights, limits: DEFAULT_LIMITS };
  const t0 = performance.now();
  const r = allocate(input);
  const ms = performance.now() - t0;
  const errors = validateTimetable(r.assignments, ctx, requirements).filter((v) => v.severity === 'ERROR');
  report(label, r.assignments, r.stats.placed, required, `  ${ms.toFixed(0)} ms, ${errors.length} violations`);
  if (r.unplaced.length) {
    for (const u of r.unplaced) console.log(`      unplaced ${u.periodsMissing}x ${u.subjectId} in ${u.classGroupId}: ${u.reason.code}`);
  }
}
