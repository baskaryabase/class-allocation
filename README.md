# Allocate — teacher allocation & timetabling

Implementation of the *Technical Design Document — School Teacher Allocation
System* (Baskar Manickaraj, 2026-09-16). A single-page application that
assigns qualified, available teachers to class periods, validates the result
against a fixed constraint set, and handles same-day substitute cover.

## Quick start

```bash
npm install
cp .env.example .env          # then set DATABASE_URL and AUTH_SECRET
npm run db:up                 # optional: local embedded Postgres on :55432
npx prisma db push            # or: npm run db:migrate
npm run seed                  # the 15-teacher / 8-class school of Appendix B
npm run dev                   # http://localhost:3000
```

`npm run db:up` prints both connection strings it creates. The integration
suite **truncates every table**, so it uses `TEST_DATABASE_URL` in preference
to `DATABASE_URL`; point it at the second database and your development data
survives `npm test`. Apply the schema to it once:

```bash
DATABASE_URL="$TEST_DATABASE_URL" npx prisma db push
```

The seed prints the administrator credentials it created (default
`admin@school.test` / `allocate`). For a real deployment, generate a hash with
`npm run hash "<password>"` and set `ADMIN_PASSWORD_HASH`.

`npm run db:up` exists only so a clean checkout works on a machine with no
Postgres installed; it runs a real cluster from a dev dependency into
`.pgdata/`. The production target is a hosted Postgres (Neon / Supabase), per
TDD §5.1.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run typecheck` | `tsc --noEmit`, strict |
| `npm test` | every Vitest layer (domain, property, integration, component) |
| `npm run test:domain` | the pure domain suites only — no database needed |
| `npm run test:integration` | Server Actions against `TEST_DATABASE_URL` |
| `npm run test:e2e` | Playwright; expects a seeded database |
| `npm run bench` | solver benchmark at target and 2× target scale (NFR-1) |
| `npm run seed` | reset and reseed the school |
| `npm run db:up` / `db:down` | start / stop the local embedded Postgres |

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
lib/
  domain/             PURE: allocate, validate, score, substitute, diff, types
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

H1–H6 are §7.1 of the design. **H7 is an addition**, not in the document:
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
- **In substitute cover it ranks rather than filters.** An out-of-scope
  teacher still appears among the candidates, below the eligible ones and
  labelled, on the same reasoning §7.6 applies to qualification: on the day,
  cover is better than no cover.

Soft constraints S1–S5 are unchanged from §7.1.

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

  The result, at `maxBacktracks: 200`: 99.8% placed at target scale (up from
  99.7% greedy) using 1 backjump and no measurable extra time, and no
  regression on tight inputs. `tests/domain/allocate.test.ts` covers both the
  swap it finds and the trade it declines.
- **`Subject.core`** was added to the schema; soft constraint S5 ("early-slot
  preference for core subjects") is not expressible without it.
- **`TeacherClassGroup`** carries H7 above, which is a requirement added after
  the document was written.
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

## Measured against the success criteria

Run `npm run bench` to reproduce:

| Metric | Target | Measured |
| --- | --- | --- |
| Solver wall clock, 50 teachers × 30 classes × 40 slots | < 2 s p95 | **60 ms p95** |
| Same at 2× scale (100 × 60) | — | 240 ms p95 |
| Requirements auto-placed without intervention | ≥ 90% | **99.8%** (1048 / 1050) |
| Hard-constraint violations in solver output | 0 | **0** (asserted by property test) |
| Domain coverage | 95% lines | **100% lines, 92.7% branches** |
| Test count | — | 136 Vitest + 7 Playwright |

`npm run bench` also prints a backtracking sweep (0 / 50 / 200 backtracks, and
a tighter unwind) so the effect of that setting stays visible rather than
asserted.

Branch coverage falls short of the document's "100% branches on `validate.ts`"
(94.7%); the remainder are id-fallback paths for dangling references, several
of which are covered but not all arms.

## Testing

```bash
npm run test:domain    # pure, fast, no database
npm test               # adds integration (needs DATABASE_URL) and components
npm run test:e2e       # needs a seeded database and a dev server
```

Integration tests skip themselves when neither `TEST_DATABASE_URL` nor
`DATABASE_URL` is set. They cover the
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
