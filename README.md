# Allocate — teacher allocation & timetabling

Implementation of the *Technical Design Document — School Teacher Allocation
System* (Baskar Manickaraj, 2026-09-16). A single-page application that
assigns qualified, available teachers to class periods, validates the result
against a fixed constraint set, and handles same-day substitute cover.

## Quick start

```bash
npm install
cp .env.example .env          # DATABASE_URL points at a SQLite file
npx prisma db push            # creates prisma/dev.db from the schema
npm run seed                  # the 15-teacher / 8-class school of Appendix B
npm run dev                   # http://localhost:3000
```

The database is **SQLite**: one file, no server to install or start. (It was
Postgres until the desktop app; the departure from TDD §5.1 is deliberate — a
portable app cannot ask a school office to run a database server.) The
integration and Playwright suites build and empty their own files
(`prisma/test.db`, `prisma/e2e.db`), so `npm test` never touches
`prisma/dev.db`.

The seed prints the administrator credentials it created (default
`admin@school.test` / `allocate`). For a web deployment, generate a hash with
`npm run hash "<password>"` and set `ADMIN_PASSWORD_HASH`. The desktop app has
no login (see below).

### SQLite notes

- SQLite has no array columns, so `nonTeachingPeriods` (grid and special days)
  and an absence's `periods` are JSON, read back through `lib/db/json.ts`.
- `DATABASE_URL` carries `connection_limit=1`: Prisma then queues queries
  instead of tripping SQLite's single-writer lock. The consequence is that
  **inside `prisma.$transaction` you must only use `tx`** — a read through the
  shared client waits for the connection the transaction is holding. The test
  suite runs with the same limit, so a violation fails a test rather than
  hanging an installed app.

## Desktop app (macOS and Windows)

`npm run dist` builds installers into `release/`:

| File | For |
| --- | --- |
| `Allocate-<v>-mac-arm64.dmg` | Apple-silicon Macs |
| `Allocate-<v>-mac-x64.dmg` | Intel Macs |
| `Allocate-<v>-win-x64.exe` | Windows, **portable** (no installer; runs from a folder or USB stick) |

(`npm run dist:mac`, `npm run dist:win` build one platform. Windows can be built
from a Mac; neither build has been run on the other OS here.)

How it works: Electron starts the Next.js standalone server on a random
`127.0.0.1` port and shows it in a window. There is no login: instead a random
per-launch token goes to the window as a cookie and to the server in
`ALLOCATE_DESKTOP_TOKEN`, and middleware answers 403 to anything without it
(`lib/desktop.ts`), so other programs on the machine cannot drive the server.

**Where the data is.** macOS: `~/Library/Application Support/Allocate/data/allocate.db`.
Windows portable: `AllocateData\allocate.db` next to the `.exe` (falls back to
`%APPDATA%` if that folder is read-only). **File ▸ Back up database…** and
**Restore from backup…** copy that file; **Show data folder** opens it. Errors
go to `server.log` / `startup-error.log` there.

**Starting data.** `npm run desktop:snapshot` copies `prisma/dev.db` to
`build/initial.db`, which every installer built afterwards carries as the
first-launch database. Delete that file (or never run the snapshot) to ship an
empty one. It is read once, on a computer's first launch.

**Changing the schema after release.** Installed copies upgrade themselves on
start from `prisma/migrations-sql/NNNN_name.sql`, applied once each in order
(`electron/migrate.cjs`, tracked in SQLite's `user_version`). After editing
`schema.prisma`, run `npm run desktop:migration -- <name>` and commit the file;
`tests/migrations.test.ts` fails if the schema and the migrations disagree.

**Not signed.** The builds are unsigned: macOS asks you to right-click ▸ Open
the first time, and Windows SmartScreen asks "Run anyway". Signing needs an
Apple Developer ID and a Windows code-signing certificate.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm test` | every Vitest layer (domain, property, integration, component) |
| `npm run test:domain` | the pure domain suites only — no database needed |
| `npm run test:integration` | Server Actions against `prisma/test.db` |
| `npm run test:e2e` | Playwright on its own port (3100) and database (`prisma/e2e.db`), seeded for you |
| `npm run bench` | solver benchmark at target and 2× target scale (NFR-1) |
| `npm run seed` | reset and reseed the school |
| `npm run desktop` / `dist` | run / package the Electron app |
| `npm run desktop:migration -- <name>` | write the SQL migration for a schema change |
| `npm run desktop:snapshot` | ship `prisma/dev.db` as the installers' starting data |

## Layout

```
app/
  page.tsx            single route, Server Component, loads everything
  actions/            Server Actions: master-data, timetable, substitutes, export
  login/              credentials sign-in
components/
  shell/              tab bar, violation banner, URL state, action hook
  setup/              teacher / subject / class tables, requirement matrix,
                      availability sheet, grid config
  timetable/          grid, cells, drag layer, cell menu, diff, unplaced,
                      workload
  substitutes/        absence form, affected periods, ranked candidates
  special/            special-day list, attendance form, derived plan + grid
lib/
  domain/             PURE: allocate, validate, score, substitute, diff,
                      specialDay, types
  db/                 Prisma client and repositories
  actions/result.ts   the Server Action boundary
  authz.ts            requireAdmin(), the one authorisation seam
  export/csv.ts       CSV
prisma/               schema and seed
tests/                domain · properties · integration · components
e2e/                  Playwright specs
```

**The architectural rule (TDD §5.2):** everything under `lib/domain/` is a pure
function over plain data — no Prisma import, no `async`, no system clock. The
solver and validator are the parts most likely to be wrong, so they are
exhaustively testable with in-memory fixtures.

`lib/domain/validate.ts` is deliberately a *separate implementation* from the
solver's constraint checks. The property test that the solver's output always
passes the validator cross-checks the two, and is the most valuable test in the
suite (TDD §7.5, §11).

## Constraint model

Hard constraints — a timetable breaking any of these cannot be published:

| ID | Constraint | Violation code |
| --- | --- | --- |
| H1 | The assigned teacher is qualified for the subject | `UNQUALIFIED` |
| H2 | The assigned teacher has no unavailability at that slot | `UNAVAILABLE` |
| H3 | A teacher holds at most one assignment per slot | `TEACHER_DOUBLE_BOOKED` |
| H4 | A class group holds at most one assignment per slot | `CLASS_DOUBLE_BOOKED` |
| H5 | A teacher's total assignments ≤ `maxPeriodsPerWeek` | `OVERLOADED` |
| H6 | Slot coordinates fall within the configured grid | `OUT_OF_BOUNDS` |
| **H7** | **The assigned teacher takes that class group** | `NOT_ASSIGNED_TO_CLASS` |
| **H8** | **The slot is a teaching period, not a break** | `NON_TEACHING_SLOT` |
| **H9** | **A teacher teaches at most N periods in one day** | `OVER_DAILY_LOAD` |

H1–H6 are §7.1 of the design. **H7, H8 and H9 are additions**, not in the
document.

### H9 — daily teaching limit

The most periods one teacher may teach on a single day, set under **Setup →
Grid shape** (blank = no limit). It comes from the school's printed timetable,
where 12 of 16 full-time rows have exactly 6 periods every day. The solver
never exceeds it, the validator rejects a timetable that does, and tightening
it under an existing draft is refused (naming the teacher) the way shrinking
the grid is. It is set to **7** here: that is the printed timetable's actual
maximum, and replaying it (below) shows 7 costs no placements, where a strict 6
loses about 2%.

### H8 — non-teaching periods

A period can be marked as carrying no teaching: break, lunch, assembly. It is
grid-wide, so it is free for every class group. Set it under **Setup → Grid
shape**, by unticking *Teaching* on that period.

- The solver never offers those slots, the validator rejects anything that
  lands in one, and drag targets exclude them.
- Capacity follows: a 5 × 8 grid with one break is 35 periods a week per
  class, not 40, and the requirement matrix totals against that.
- Marking a period non-teaching while assignments still sit on it is refused,
  naming the period — the same treatment shrinking the grid gets. The
  validator is still the real gate: an assignment that reaches a break period
  by any other route blocks publication.

### H7 — teacher class groups


qualification alone decided who could take a class, so any maths teacher could
be given any class. Each teacher now carries an allow-list of class groups.

- **An empty list means no restriction** — the teacher can take any class
  group. The restriction is the exception worth recording, the same way §6.3
  models availability, so most staff store no rows and existing data needed no
  backfill.
- Set it per teacher under **Setup → Teachers → Edit → Class groups**, either
  "Any class group" or an explicit set.
- The requirement matrix marks a cell red when no active teacher is both
  qualified for that subject and assigned to that class, so an unstaffable
  requirement shows at data-entry time rather than in the unplaced panel.
- The solver's failure diagnosis distinguishes `NO_TEACHER_FOR_CLASS`
  ("teachers are qualified, none of them takes this class") from
  `NO_QUALIFIED_TEACHER` — different problems, fixed in different places.

### Class-specific subjects

Qualification plus the class allow-list cannot say "Rani is a maths specialist
but takes Tamil in 6-A". **Setup → Teachers → Edit → Class-specific subjects**
records `(teacher, class, subject)` assignments (`TeacherClassSubject`).

- For a class where a teacher has any assignment, those subjects are **exactly**
  what they take there: qualifications and the H7 list no longer apply to that
  class, so the specialist is not also offered their own subject in it.
- For every other class nothing changes (H1 and H7 as before).
- One rule, `canTeach` in `lib/domain/context.ts`, is shared by the solver,
  the requirement matrix and substitute ranking; the validator re-implements
  it independently and reports a mismatch as `NOT_ASSIGNED_TO_CLASS` (or
  `UNQUALIFIED` outside an assigned class).
- **In substitute cover it ranks rather than filters.** An out-of-scope
  teacher still appears among the candidates, below the eligible ones and
  labelled, on the same reasoning §7.6 applies to qualification: on the day,
  cover is better than no cover.

Soft constraints S1–S5 are as in §7.1. Two more, both tuned against the
printed timetable:

| ID | Preference | Default weight |
| --- | --- | --- |
| **S6** | Complete a **double period** with the same teacher, aligned to the bell pairs (1-2, 3-4, 5-6, 7-8) | 15 |
| **S7** | Keep a teacher's days even, relative to the daily limit (only when one is set) | 20 |

## What the printed timetable showed

`scripts/analysis/` holds a hand transcription of the school's printed 2026-27
timetable (a photo; initials only, no personal data) and `scripts/replay-existing.ts`
feeds its demand to the solver. What it showed, and what became of each finding:

| Observed on the sheet | Became |
| --- | --- |
| 12 of 16 full-timers teach exactly 6 periods every day, 30 a week; the maximum is 7 | **H9** |
| 35% of periods are back-to-back with the same teacher and class; 72 of 77 doubles start on an odd period | **S6** (bell-aligned pairs) |
| Each class gets 6 periods of English, Tamil and Social and 7 of Maths and Science | loaded as the requirements for all 13 classes |
| Part-time instructors teach 10 periods a week, on 3 days only | not applied: needs the initials resolved to people |
| Every class gets one each of Library, Co-curricular, Music and Eco-club a week, mostly in periods 5-8 | **not implemented**: needs an "activity" subject any teacher can supervise, with a late-slot preference |
| 10 combined PE sessions put 2-5 classes with one instructor at once | **not implemented**: the model gives a teacher one class per slot |

**Replaying it.** Given the sheet's own demand (494 periods, 18 teachers), the
old generator placed 491 but let teachers run to 8 periods a day (20
teacher-days over 6). With H9 at 7 and S6 it places 491-494 with no teacher
over 7, and 44-47% of periods in doubles against 40% on paper, 83-87% of them
bell-aligned against 89%. With the strict limit of 6 it places 484-487. The paper
itself places all 494, so the solver is still weaker than a person on inputs this
tight (classes ~95% full, single-subject teachers).

The search got two improvements on the way, both needed by this input: a daily
limit is now treated as relievable by moving one of the teacher's other periods
to a different day, and a pass that strands something is retried under up to
twelve fixed, seeded orderings within a deterministic work budget.

## Status against the design

Every functional requirement FR-1…FR-29 is implemented. Notes where the
implementation departed from, or had to decide beyond, the document:

- **Backtracking is conflict-directed, not "the last N placements".** This is
  the one substantive departure from the document, and it is measured.

  §7.2 step 5 says: on a dead end, un-place the most recent `MAX_UNWIND`
  placements, re-queue them, and forbid the pairing that led there. Built that
  way, the solver *loses* periods — on tightly constrained schools, 79.2%
  placed at `maxBacktracks: 0` falls to 69.1% at 200. The recent placements
  are usually unrelated to the dead end, so the unwind discards sound work,
  and forbidding their pairings narrows options for items that were never the
  problem.

  `allocate.ts` instead (a) diagnoses the dead end first and only searches
  when it is contention rather than structural — no re-arrangement can
  conjure a qualified teacher — and (b) unwinds precisely the placements *in
  the way*: a qualified teacher sitting in a slot this class has free. Before
  committing, it checks the blocker still has somewhere else to go, so a swap
  is never a trade of one unplaced period for another.

  A blocker is a placement whose removal could create a legal pairing —
  either a usable teacher parked in a slot the class has free, or one of the
  class's own periods sitting where a usable teacher is in fact free.

  **Bounded restarts** sit on top. Greedy placement is sensitive to which item
  gets first refusal on a slot, so when a pass leaves anything unplaced the
  solver re-runs under up to four deterministic tie-break orderings and keeps
  the best result. Together these reach **100% placement** at both target and
  2× scale, at 180 ms p95 against a 2 s budget.
  `tests/domain/allocate.test.ts` covers the swap it finds, the trade it
  declines, and a Latin-square day that no ordering solves — it needs the
  backjump.
- **`Subject.core`** was added to the schema; soft constraint S5 ("early-slot
  preference for core subjects") is not expressible without it.
- **`TeacherClassGroup`** carries H7 above, and `GridConfig.nonTeachingPeriods`
  carries H8; both are requirements added after the document was written.
- **`SpecialDay`** and a nullable `TimetableVersion.specialDayId` carry special
  days, below.
- **`User` model** for the administrator, alongside the `ADMIN_EMAIL` /
  `ADMIN_PASSWORD_HASH` bootstrap of §10.4, so a seeded deployment has a real
  account.
- **`requireAdmin()` lives in `lib/authz.ts`**, separate from the Auth.js
  provider wiring in `lib/auth.ts`. §10.1 wants one seam for adding a VIEWER
  role; separating it also keeps the provider stack out of the test graph.
- **Grid shrinking is refused** when assignments would be left outside the new
  bounds, rather than silently producing `OUT_OF_BOUNDS` violations on a
  published timetable. §6.2 does not say; failing loudly matches §6.3's
  treatment of teacher deletion.
- **An effective date makes the grid read-only.** A substitution is an overlay
  (§6.3), so editing while a date is selected would write to the base
  timetable under a view that shows something else.
- **One draft at a time.** `generateDraft` replaces any existing draft; a
  superseded draft would make "the draft" ambiguous in every other action.
- **Open questions §14** are unresolved as written: break/lunch periods are
  labels on the grid (`GridConfig.periodLabels`) and still count for the
  consecutive-period penalty S4; co-teaching remains forbidden by the
  composite unique constraint; soft weights are environment configuration;
  no substitution notifications.

## Special days

A one-off teaching day outside the weekly grid — a working Saturday, a
revision day. Not in the design document. Under **Special days** you give it a
date, a period shape (with its own breaks), and pick who takes part:

- **Attendance is explicit on both sides.** Only the class groups you tick come
  in, and only the teachers you tick. A Saturday is usually exam years and a
  handful of staff, not the school.
- **Weekly unavailability does not carry over.** It describes a normal week,
  and a part-timer who never works Wednesdays may still come in on a Saturday;
  opting in is the signal. An **absence recorded for that date still applies**,
  and a part-day absence is how "only the morning" is expressed. Recording an
  absence on a date outside the school week is allowed exactly when a special
  day falls on it.
- **What gets taught is derived, not typed in.** Each attending class has its
  teaching periods filled from its own curriculum, prioritising the subjects it
  is furthest behind on in the published weekly timetable — a working Saturday
  is usually for catching up. Subjects nobody present can teach that class are
  left out, since planning them would only produce an unplaceable period. The
  plan is shown before you generate, with the reason for each line.
- **No second solver.** A special day is expressed as a one-day
  `DomainContext` holding only the people taking part; `allocate` and
  `validateTimetable` run on it unchanged, and its assignments live in an
  ordinary `TimetableVersion`, so draft/publish, the publication gate and the
  database's composite constraints all work as they do for the week.
- The weekly timetable and a special day never see each other: weekly lookups
  are scoped by `specialDayId: null`.
- Participants who end up with nothing to teach are named, so you can drop them
  from the day or give their subject periods.
- The generated day is **read-only**: its plan is derived, so a hand-moved cell
  would be silently rewritten on the next regeneration. Change who comes in, or
  the period shape, and regenerate.

## Measured against the success criteria

Run `npm run bench` to reproduce:

| Metric | Target | Measured |
| --- | --- | --- |
| Solver wall clock, 50 teachers × 30 classes × 40 slots | < 2 s p95 | **260 ms p95** |
| Same at 2× scale (100 × 60) | — | 1.0 s p95 |
| Requirements auto-placed without intervention | ≥ 90% | **100%** (1050 / 1050) |
| Hard-constraint violations in solver output | 0 | **0** (asserted by property test) |
| Domain coverage | 95% lines | **100% lines, 92.7% branches** |
| Test count | — | 230 Vitest + 11 Playwright |

`npm run bench` also prints a backtracking sweep (0 / 50 / 200 backtracks, and
a tighter unwind) so the effect of that setting stays visible rather than
asserted.

Branch coverage falls short of the document's "100% branches on `validate.ts`"
(94.7%); the remainder are id-fallback paths for dangling references, several
of which are covered but not all arms.

## Testing

```bash
npm run test:domain    # pure, fast, no database
npm test               # adds integration (its own SQLite file) and components
npm run test:e2e       # starts its own server and database
```

The integration tests cover the
transactional behaviour §11 calls out specifically: concurrent
`moveAssignment` calls targeting one slot leave exactly one winner,
`publishDraft` rolls back when a violation appears between check and commit,
and deleting a teacher referenced by a published assignment fails.

## Accessibility

The grid is a semantic `<table>`. Every cell is focusable; **Space** picks an
assignment up, arrow keys move it, Space drops it, and **Enter** opens the cell
menu, which offers every pointer-only action — reassign the teacher, move to
any legal slot, lock, delete. Drag targets that would break a hard constraint
are non-droppable and dimmed. The keyboard-only cell move is in the Playwright
suite rather than on a manual checklist.
