import { allSlots, canTeachClass, inBounds } from './context';
import {
  type Candidate,
  type ScoreState,
  classDaySubjectKey,
  classSubjectKey,
  compareCandidates,
  score,
  teacherDayKey,
} from './score';
import {
  DEFAULT_WEIGHTS,
  type AllocationInput,
  type AllocationResult,
  type AssignmentView,
  type DomainContext,
  type Slot,
  type Unplaced,
  type UnplacedReason,
  slotKey,
} from './types';

type WorkItem = {
  /** Stable identity so a work item survives unwinding. */
  key: string;
  requirementId: string;
  classGroupId: string;
  subjectId: string;
  /** Which of the requirement's n periods this item is, 1-based. */
  index: number;
};

type Placement = {
  item: WorkItem;
  candidate: Candidate;
  /** The row itself, so an unwind removes exactly what it placed. */
  assignment: AssignmentView;
};

/**
 * TDD 7.2 -- greedy placement with most-constrained-first ordering and
 * bounded backtracking.
 *
 * Pure and deterministic (NFR-3): no unseeded randomness, no reliance on map
 * iteration order for output, and `durationMs` is the only clock read -- it is
 * excluded from every equality assertion in the test suite.
 */
/**
 * Deterministic orderings tried in turn. Greedy placement is sensitive to
 * which work item gets first refusal on a slot, and a single pass can strand
 * an item that any other order would have placed -- a 3-period day with three
 * single-subject teachers and two classes is solvable, but only from some
 * orders. Re-running under a different tie-break is far simpler, and far
 * cheaper here, than a deeper search, and best-of keeps it monotonic.
 */
type Ordering = { classes: 1 | -1; subjects: 1 | -1; seed: number };

const ORDERINGS: ReadonlyArray<Ordering> = [
  { classes: 1, subjects: 1, seed: 0 },
  { classes: -1, subjects: 1, seed: 0 },
  { classes: 1, subjects: -1, seed: 0 },
  { classes: -1, subjects: -1, seed: 0 },
  // Seeded shuffles of the tie-break. When many items share a domain size --
  // every single-subject teacher's classes do -- name order is an accident,
  // and a different accident is often all a stuck instance needs. Seeds are
  // fixed, so every run is still identical (NFR-3).
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((seed): Ordering => ({ classes: 1, subjects: 1, seed })),
];

/**
 * Work budget for restarts, in work items summed over attempts. Fixed rather
 * than time-based: a clock would make the result depend on the machine
 * (NFR-3), and it keeps a hard instance at the 50 x 30 target scale inside
 * the 2 s budget (NFR-1).
 */
const RESTART_WORK_BUDGET = 8000;

/** FNV-1a over `seed:key` -- a deterministic stand-in for a random tie-break. */
function mix(key: string, seed: number): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function allocate(input: AllocationInput): AllocationResult {
  const started = Date.now();
  const required = input.requirements.reduce((n, r) => n + r.periodsPerWeek, 0);

  let best = allocateOnce(input, ORDERINGS[0]!);
  let attempts = 1;
  const maxAttempts = Math.max(
    4,
    Math.min(ORDERINGS.length, Math.floor(RESTART_WORK_BUDGET / Math.max(1, best.stats.workItems))),
  );

  // Only worth re-ordering if something was left out; a complete timetable
  // cannot be improved on.
  for (
    let i = 1;
    i < maxAttempts && best.stats.placed + input.locked.length < required;
    i++
  ) {
    const candidate = allocateOnce(input, ORDERINGS[i]!);
    attempts++;
    if (candidate.stats.placed > best.stats.placed) best = candidate;
  }

  return {
    ...best,
    stats: { ...best.stats, attempts, durationMs: Date.now() - started },
  };
}

function allocateOnce(input: AllocationInput, ordering: Ordering): AllocationResult {
  const started = Date.now();
  const { ctx, requirements, locked, weights, limits } = input;

  const state: ScoreState = {
    loadByTeacher: new Map(),
    teacherOfClassSubject: new Map(),
    subjectOnDayForClass: new Map(),
    occupiedByTeacher: new Map(),
    loadByTeacherDay: new Map(),
    classSubjectPeriods: new Map(),
  };
  /** classGroupId -> Set of "day:period" occupied. */
  const occupiedByClass = new Map<string, Set<string>>();

  const placedAssignments: AssignmentView[] = [];

  // --- 2. Seed the grid with locked assignments ------------------------------
  // Locked assignments are immovable (FR-8). They consume slots and count
  // towards requirement satisfaction before any work item is ordered.
  const lockedByClassSubject = new Map<string, number>();
  for (const a of [...locked].sort(compareAssignments)) {
    placedAssignments.push({ ...a, locked: true });
    occupy(state, occupiedByClass, a.teacherId, a.classGroupId, a.subjectId, { day: a.day, period: a.period });
    const key = classSubjectKey(a.classGroupId, a.subjectId);
    lockedByClassSubject.set(key, (lockedByClassSubject.get(key) ?? 0) + 1);
    state.teacherOfClassSubject.set(key, a.teacherId);
  }

  // --- 1. Expand requirements into work items -------------------------------
  const items: WorkItem[] = [];
  for (const req of requirements) {
    const alreadyLocked = lockedByClassSubject.get(classSubjectKey(req.classGroupId, req.subjectId)) ?? 0;
    const remaining = Math.max(0, req.periodsPerWeek - alreadyLocked);
    for (let i = 1; i <= remaining; i++) {
      items.push({
        key: `${req.id}#${i}`,
        requirementId: req.id,
        classGroupId: req.classGroupId,
        subjectId: req.subjectId,
        index: i,
      });
    }
  }
  const workItemCount = items.length;

  // --- 3. Order by ascending domain size ------------------------------------
  const slots = allSlots(ctx.grid);
  const queue = orderItems(items, ctx, slots, occupiedByClass, ordering);

  // Generated ids must not collide with the ids of the locked assignments
  // handed in -- a locked row from a previous run already carries a `gen:`
  // id, and a collision would let an unwind remove the locked row instead of
  // the one it placed.
  const takenIds = new Set(placedAssignments.map((a) => a.id));
  const freshId = (key: string) => {
    let candidate = `gen:${key}`;
    let suffix = 1;
    while (takenIds.has(candidate)) candidate = `gen:${key}~${suffix++}`;
    takenIds.add(candidate);
    return candidate;
  };

  // --- 4/5. Place, with bounded backtracking --------------------------------
  const history: Placement[] = [];
  /** `${item.key}` -> Set of forbidden "teacherId@day:period". */
  const forbidden = new Map<string, Set<string>>();
  const unplacedItems: WorkItem[] = [];
  let backtracks = 0;
  let cursor = 0;

  while (cursor < queue.length) {
    const item = queue[cursor]!;
    const candidates = generateCandidates(item, ctx, state, occupiedByClass, slots, forbidden.get(item.key));

    if (candidates.length === 0) {
      // Backtracking can only help when the dead end is contention -- some
      // earlier placement took the slot or teacher this item needed. When the
      // diagnosis is structural (nobody qualified, everyone at capacity, the
      // class has no free slot) no re-arrangement of earlier placements can
      // create a candidate, and unwinding would only discard eight sound
      // placements to re-place them identically.
      const reason = diagnose(item, ctx, state, occupiedByClass, slots);
      // A daily limit is the one structural-looking dead end that a search can
      // relieve: unlike the weekly maximum, moving one of the teacher's other
      // periods to a different day frees today for this item.
      const searchable = reason.code === 'SEARCH_EXHAUSTED' || reason.code === 'ALL_QUALIFIED_AT_DAILY_LIMIT';
      if (searchable && backtracks < limits.maxBacktracks) {
        const unwound = backjump(
          item,
          ctx,
          state,
          occupiedByClass,
          slots,
          history,
          queue,
          cursor,
          forbidden,
          limits.maxUnwind,
          placedAssignments,
        );
        if (unwound > 0) {
          backtracks++;
          continue; // retry this item; its blockers now sit after it
        }
      }
      // 5. On exhaustion: record and continue -- never abort the run (FR-9).
      unplacedItems.push(item);
      cursor++;
      continue;
    }

    const best = pickBest(candidates, item, state, ctx, weights);
    const assignment: AssignmentView = {
      id: freshId(item.key),
      classGroupId: item.classGroupId,
      subjectId: item.subjectId,
      teacherId: best.teacherId,
      day: best.slot.day,
      period: best.slot.period,
      locked: false,
    };
    placedAssignments.push(assignment);
    occupy(state, occupiedByClass, best.teacherId, item.classGroupId, item.subjectId, best.slot);
    history.push({ item, candidate: best, assignment });
    cursor++;
  }

  const unplaced = diagnoseAll(unplacedItems, ctx, state, occupiedByClass, slots);

  return {
    assignments: [...placedAssignments].sort(compareAssignments),
    unplaced,
    stats: {
      workItems: workItemCount,
      placed: placedAssignments.length - locked.length,
      backtracks,
      durationMs: Date.now() - started,
      attempts: 1,
    },
  };
}

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

/**
 * domainSize(item) = |eligibleTeachers(item)| x |freeSlots(item.class)|,
 * tie-broken deterministically on (subject.code, class.name) -- TDD 7.2 step 3.
 */
function orderItems(
  items: WorkItem[],
  ctx: DomainContext,
  slots: Slot[],
  occupiedByClass: Map<string, Set<string>>,
  ordering: Ordering,
): WorkItem[] {
  const sized = items.map((item) => {
    // Eligible for this class, not merely qualified: a subject with many
    // teachers but only one allowed to take this class is the constrained
    // case, and must be ordered as such (H7).
    const teachers = [...(ctx.qualifiedBySubject.get(item.subjectId) ?? [])].filter((id) =>
      canTeachClass(ctx, id, item.classGroupId),
    ).length;
    const occupied = occupiedByClass.get(item.classGroupId);
    const free = occupied ? slots.filter((s) => !occupied.has(slotKey(s))).length : slots.length;
    return { item, size: teachers * free };
  });

  return sized
    .sort((a, b) => {
      if (a.size !== b.size) return a.size - b.size;
      if (ordering.seed !== 0) {
        const ha = mix(a.item.key, ordering.seed);
        const hb = mix(b.item.key, ordering.seed);
        if (ha !== hb) return ha < hb ? -1 : 1;
      }
      const codeA = ctx.subjects.get(a.item.subjectId)?.code ?? a.item.subjectId;
      const codeB = ctx.subjects.get(b.item.subjectId)?.code ?? b.item.subjectId;
      if (codeA !== codeB) return (codeA < codeB ? -1 : 1) * ordering.subjects;
      const nameA = ctx.classGroups.get(a.item.classGroupId)?.name ?? a.item.classGroupId;
      const nameB = ctx.classGroups.get(b.item.classGroupId)?.name ?? b.item.classGroupId;
      if (nameA !== nameB) return (nameA < nameB ? -1 : 1) * ordering.classes;
      return a.item.index - b.item.index;
    })
    .map((s) => s.item);
}

// ---------------------------------------------------------------------------
// Candidate generation -- H1..H6
// ---------------------------------------------------------------------------

function generateCandidates(
  item: WorkItem,
  ctx: DomainContext,
  state: ScoreState,
  occupiedByClass: Map<string, Set<string>>,
  slots: Slot[],
  forbidden: Set<string> | undefined,
): Candidate[] {
  const qualified = ctx.qualifiedBySubject.get(item.subjectId);
  if (!qualified || qualified.size === 0) return [];

  const classOccupied = occupiedByClass.get(item.classGroupId);
  const freeSlots = slots.filter((s) => !classOccupied?.has(slotKey(s)));
  if (freeSlots.length === 0) return [];
  const dailyCap = ctx.grid.maxPeriodsPerDay ?? null;

  // Deterministic teacher order regardless of Set insertion order (NFR-3).
  const teacherIds = [...qualified].sort();
  const out: Candidate[] = [];

  for (const teacherId of teacherIds) {
    const teacher = ctx.teachers.get(teacherId);
    if (!teacher || !teacher.active) continue; // H1
    if (!canTeachClass(ctx, teacherId, item.classGroupId)) continue; // H7
    const load = state.loadByTeacher.get(teacherId) ?? 0;
    if (load >= teacher.maxPeriodsPerWeek) continue; // H5
    const unavailable = ctx.unavailableByTeacher.get(teacherId);
    const occupied = state.occupiedByTeacher.get(teacherId);

    for (const slot of freeSlots) {
      const key = slotKey(slot);
      if (unavailable?.has(key)) continue; // H2
      if (dailyCap !== null && (state.loadByTeacherDay.get(teacherDayKey(teacherId, slot.day)) ?? 0) >= dailyCap) {
        continue; // H9
      }
      if (occupied?.has(key)) continue; // H3
      if (forbidden?.has(`${teacherId}@${key}`)) continue;
      out.push({ teacherId, slot }); // H4 via freeSlots, H6 via slots
    }
  }
  return out;
}

function pickBest(
  candidates: Candidate[],
  item: WorkItem,
  state: ScoreState,
  ctx: DomainContext,
  weights: Parameters<typeof score>[4],
): Candidate {
  let best = candidates[0]!;
  let bestScore = score(best, item, state, ctx, weights);
  for (let i = 1; i < candidates.length; i++) {
    const c = candidates[i]!;
    const s = score(c, item, state, ctx, weights);
    if (compareCandidates(c, best, s, bestScore) < 0) {
      best = c;
      bestScore = s;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Occupancy bookkeeping
// ---------------------------------------------------------------------------

function occupy(
  state: ScoreState,
  occupiedByClass: Map<string, Set<string>>,
  teacherId: string,
  classGroupId: string,
  subjectId: string,
  slot: Slot,
): void {
  const key = slotKey(slot);
  addTo(state.occupiedByTeacher, teacherId, key);
  addTo(occupiedByClass, classGroupId, key);
  state.loadByTeacher.set(teacherId, (state.loadByTeacher.get(teacherId) ?? 0) + 1);
  const tdKey = teacherDayKey(teacherId, slot.day);
  state.loadByTeacherDay.set(tdKey, (state.loadByTeacherDay.get(tdKey) ?? 0) + 1);
  const cdsPeriods = classDaySubjectKey(classGroupId, slot.day, subjectId);
  let periods = state.classSubjectPeriods.get(cdsPeriods);
  if (!periods) state.classSubjectPeriods.set(cdsPeriods, (periods = new Map()));
  periods.set(slot.period, teacherId);
  const csKey = classSubjectKey(classGroupId, subjectId);
  if (!state.teacherOfClassSubject.has(csKey)) state.teacherOfClassSubject.set(csKey, teacherId);
  const cdsKey = classDaySubjectKey(classGroupId, slot.day, subjectId);
  state.subjectOnDayForClass.set(cdsKey, (state.subjectOnDayForClass.get(cdsKey) ?? 0) + 1);
}

function release(
  state: ScoreState,
  occupiedByClass: Map<string, Set<string>>,
  p: Placement,
): void {
  const key = slotKey(p.candidate.slot);
  state.occupiedByTeacher.get(p.candidate.teacherId)?.delete(key);
  occupiedByClass.get(p.item.classGroupId)?.delete(key);
  const load = (state.loadByTeacher.get(p.candidate.teacherId) ?? 1) - 1;
  if (load <= 0) state.loadByTeacher.delete(p.candidate.teacherId);
  else state.loadByTeacher.set(p.candidate.teacherId, load);

  const tdKey = teacherDayKey(p.candidate.teacherId, p.candidate.slot.day);
  const dayLoad = (state.loadByTeacherDay.get(tdKey) ?? 1) - 1;
  if (dayLoad <= 0) state.loadByTeacherDay.delete(tdKey);
  else state.loadByTeacherDay.set(tdKey, dayLoad);
  state.classSubjectPeriods
    .get(classDaySubjectKey(p.item.classGroupId, p.candidate.slot.day, p.item.subjectId))
    ?.delete(p.candidate.slot.period);

  const cdsKey = classDaySubjectKey(p.item.classGroupId, p.candidate.slot.day, p.item.subjectId);
  const onDay = (state.subjectOnDayForClass.get(cdsKey) ?? 1) - 1;
  if (onDay <= 0) state.subjectOnDayForClass.delete(cdsKey);
  else state.subjectOnDayForClass.set(cdsKey, onDay);

  // Continuity incumbency is recomputed lazily: if no assignment of that
  // class/subject remains with this teacher, drop the incumbency.
  const csKey = classSubjectKey(p.item.classGroupId, p.item.subjectId);
  if (state.teacherOfClassSubject.get(csKey) === p.candidate.teacherId) {
    state.teacherOfClassSubject.delete(csKey);
  }
}

function addTo(map: Map<string, Set<string>>, id: string, value: string): void {
  let set = map.get(id);
  if (!set) {
    set = new Set();
    map.set(id, set);
  }
  set.add(value);
}

/**
 * Bounded backtracking -- TDD 7.2 step 5, conflict-directed.
 *
 * The document specifies un-placing the most recent MAX_UNWIND placements.
 * Measured on both realistic and tightly constrained inputs, that loses
 * periods rather than recovering them (79% placed falling to 69% at
 * maxBacktracks 200): the most recent placements are usually unrelated to the
 * dead end, so the unwind discards sound work, and forbidding their pairings
 * permanently narrows options for items that were never the problem.
 *
 * This unwinds the placements that are actually in the way instead. A
 * placement blocks this item if releasing it could create a legal pairing:
 * either it occupies a slot the item's class has free while holding a teacher
 * the item could use, or it is one of the item's own class's periods, sitting
 * in a slot where a qualified teacher is in fact free. Each candidate is
 * released, its current pairing forbidden so the search cannot simply
 * recreate it, and its work item re-queued *after* the failing item -- which
 * is then retried first and takes the freed slot. The blockers are re-placed
 * afterwards from their remaining options.
 *
 * Returns how many placements it released; 0 means there was nothing to
 * unwind and the caller should record the item as unplaced.
 */
function backjump(
  item: WorkItem,
  ctx: DomainContext,
  state: ScoreState,
  occupiedByClass: Map<string, Set<string>>,
  slots: Slot[],
  history: Placement[],
  queue: WorkItem[],
  cursor: number,
  forbidden: Map<string, Set<string>>,
  maxUnwind: number,
  placedAssignments: AssignmentView[],
): number {
  const qualified = ctx.qualifiedBySubject.get(item.subjectId);
  if (!qualified || qualified.size === 0) return 0;

  const classOccupied = occupiedByClass.get(item.classGroupId);
  const wantedSlots = new Set(
    slots.filter((s) => !classOccupied?.has(slotKey(s))).map(slotKey),
  );

  // A blocker is a placement of a qualified teacher sitting in a slot this
  // class could use, where the teacher is not declared unavailable -- freeing
  // an unavailable slot would not help.
  /** Teachers who could take this item at all, ignoring current occupancy. */
  const usable = [...qualified].filter(
    (id) => ctx.teachers.get(id)?.active && canTeachClass(ctx, id, item.classGroupId), // H1, H7
  );

  const blockers = history
    .map((placement, index) => ({ placement, index }))
    .filter(({ placement }) => {
      const { teacherId, slot } = placement.candidate;
      const key = slotKey(slot);

      // (a) A teacher this item could use, parked in a slot the class has
      // free: releasing it hands the item both the teacher and the slot.
      if (
        wantedSlots.has(key) &&
        usable.includes(teacherId) &&
        !ctx.unavailableByTeacher.get(teacherId)?.has(key)
      ) {
        return true;
      }

      // (a2) A usable teacher held at today's H9 limit by this placement: the
      // slot may be free, but the teacher cannot take another period that
      // day until this one moves.
      const cap = ctx.grid.maxPeriodsPerDay ?? null;
      if (
        cap !== null &&
        usable.includes(teacherId) &&
        (state.loadByTeacherDay.get(teacherDayKey(teacherId, slot.day)) ?? 0) >= cap &&
        [...wantedSlots].some((k) => k.startsWith(`${slot.day}:`))
      ) {
        return true;
      }

      // (b) One of this class's own periods, in a slot where some usable
      // teacher is free. Releasing it frees the class, not the teacher. The
      // feasibility check below is what keeps this safe -- it re-places the
      // item into the state the class is actually left in.
      if (placement.item.classGroupId === item.classGroupId) {
        return usable.some(
          (id) =>
            !ctx.unavailableByTeacher.get(id)?.has(key) && !state.occupiedByTeacher.get(id)?.has(key),
        );
      }

      return false;
    })
    // Most recent first: the shallowest choices are the cheapest to revisit.
    .sort((a, b) => b.index - a.index)
    .slice(0, Math.max(1, maxUnwind));

  if (blockers.length === 0) return 0;

  for (const { placement, index } of blockers) {
    // Try the swap on the live state, and keep it only if it is not a trade.
    // Freeing a blocker whose own item then has nowhere else to go simply
    // moves the unplaced period from one class to another; measured, that is
    // what makes an undirected unwind lose ground.
    release(state, occupiedByClass, placement);

    const blockerForbidden = new Set(forbidden.get(placement.item.key) ?? []);
    blockerForbidden.add(`${placement.candidate.teacherId}@${slotKey(placement.candidate.slot)}`);

    const failingCandidates = generateCandidates(
      item,
      ctx,
      state,
      occupiedByClass,
      slots,
      forbidden.get(item.key),
    );

    let keep = false;
    if (failingCandidates.length > 0) {
      // Stand the failing item in its best slot, then ask whether the blocker
      // still has somewhere to go. Both checks run against the same state the
      // main loop will see.
      const best = pickBest(failingCandidates, item, state, ctx, weightsForFeasibility);
      occupy(state, occupiedByClass, best.teacherId, item.classGroupId, item.subjectId, best.slot);
      keep =
        generateCandidates(placement.item, ctx, state, occupiedByClass, slots, blockerForbidden).length > 0;
      release(state, occupiedByClass, {
        item,
        candidate: best,
        assignment: {
          id: '',
          classGroupId: item.classGroupId,
          subjectId: item.subjectId,
          teacherId: best.teacherId,
          day: best.slot.day,
          period: best.slot.period,
          locked: false,
        },
      });
    }

    if (!keep) {
      // Put it back exactly as it was and try the next blocker.
      occupy(
        state,
        occupiedByClass,
        placement.candidate.teacherId,
        placement.item.classGroupId,
        placement.item.subjectId,
        placement.candidate.slot,
      );
      continue;
    }

    history.splice(index, 1);
    // By identity, not by id: only the row this placement created is removed.
    const rowIndex = placedAssignments.indexOf(placement.assignment);
    if (rowIndex >= 0) placedAssignments.splice(rowIndex, 1);
    forbidden.set(placement.item.key, blockerForbidden);

    // After the failing item, so it gets first refusal on the freed slot.
    queue.splice(cursor + 1, 0, placement.item);
    return 1;
  }

  return 0;
}

/**
 * Feasibility probing only asks *whether* a candidate exists, so the weights
 * it scores with are irrelevant; using the defaults keeps backjump
 * independent of the caller's configuration.
 */
const weightsForFeasibility = DEFAULT_WEIGHTS;

// ---------------------------------------------------------------------------
// Failure diagnosis -- TDD 7.2
// ---------------------------------------------------------------------------

/**
 * Determines why a work item had no candidates by relaxing each hard
 * constraint in turn and re-counting. Distinguishes "no qualified teacher
 * exists" from "every qualified teacher is booked solid" -- different
 * problems for the administrator.
 */
export function diagnose(
  item: { classGroupId: string; subjectId: string },
  ctx: DomainContext,
  state: ScoreState,
  occupiedByClass: Map<string, Set<string>>,
  slots: Slot[],
): UnplacedReason {
  const allQualified = [...(ctx.qualifiedBySubject.get(item.subjectId) ?? [])]
    .filter((id) => ctx.teachers.get(id)?.active)
    .sort();

  if (allQualified.length === 0) return { code: 'NO_QUALIFIED_TEACHER', subjectId: item.subjectId };

  // H7 -- qualified teachers exist, but none of them takes this class group.
  // A different problem from "nobody can teach the subject", and fixed in a
  // different place, so it gets its own code.
  const qualified = allQualified.filter((id) => canTeachClass(ctx, id, item.classGroupId));
  if (qualified.length === 0) {
    return { code: 'NO_TEACHER_FOR_CLASS', subjectId: item.subjectId, classGroupId: item.classGroupId };
  }

  const classOccupied = occupiedByClass.get(item.classGroupId);
  const freeSlots = slots.filter((s) => !classOccupied?.has(slotKey(s)));
  if (freeSlots.length === 0) return { code: 'NO_FREE_SLOT_FOR_CLASS', classGroupId: item.classGroupId };

  const underCapacity = qualified.filter((id) => {
    const t = ctx.teachers.get(id)!;
    return (state.loadByTeacher.get(id) ?? 0) < t.maxPeriodsPerWeek;
  });
  if (underCapacity.length === 0) return { code: 'ALL_QUALIFIED_AT_CAPACITY', teacherIds: qualified };

  // Relax H3 (double-booking) but keep H2 (declared unavailability). Nobody
  // being *available* in any slot the class has free is structural: no
  // re-arrangement of earlier placements can create a candidate.
  const anyAvailableSlot = underCapacity.some((id) => {
    const unavailable = ctx.unavailableByTeacher.get(id);
    return freeSlots.some((s) => !unavailable?.has(slotKey(s)));
  });
  if (!anyAvailableSlot) {
    return { code: 'ALL_QUALIFIED_UNAVAILABLE', subjectId: item.subjectId, teacherIds: underCapacity };
  }

  // H9 -- available in some free slot, but already at the daily limit on every
  // such day. Reported distinctly from the weekly maximum because the fix is
  // different (raise the daily limit, or give the subject to a second
  // teacher), and because -- unlike the weekly maximum -- a search can
  // sometimes relieve it by moving another of the teacher's periods to a
  // different day, so the caller still tries.
  const dailyCap = ctx.grid.maxPeriodsPerDay ?? null;
  if (dailyCap !== null) {
    const anyUnderDailyCap = underCapacity.some((id) => {
      const unavailable = ctx.unavailableByTeacher.get(id);
      return freeSlots.some(
        (s) =>
          !unavailable?.has(slotKey(s)) &&
          (state.loadByTeacherDay.get(teacherDayKey(id, s.day)) ?? 0) < dailyCap,
      );
    });
    if (!anyUnderDailyCap) {
      return { code: 'ALL_QUALIFIED_AT_DAILY_LIMIT', teacherIds: underCapacity, limit: dailyCap };
    }
  }

  // Otherwise the blocker is contention: a qualified teacher is available in
  // a slot this class has free, but is already teaching someone else there
  // (or that pairing has been forbidden by an earlier unwind). Re-arranging
  // earlier placements can resolve this, so the caller backtracks on exactly
  // this code -- which is why it must not be conflated with the cases above.
  return { code: 'SEARCH_EXHAUSTED' };
}

function diagnoseAll(
  unplacedItems: WorkItem[],
  ctx: DomainContext,
  state: ScoreState,
  occupiedByClass: Map<string, Set<string>>,
  slots: Slot[],
): Unplaced[] {
  // Collapse per-period items back into one entry per (class, subject).
  const grouped = new Map<string, { classGroupId: string; subjectId: string; count: number }>();
  for (const item of unplacedItems) {
    const key = classSubjectKey(item.classGroupId, item.subjectId);
    const existing = grouped.get(key);
    if (existing) existing.count++;
    else grouped.set(key, { classGroupId: item.classGroupId, subjectId: item.subjectId, count: 1 });
  }

  return [...grouped.values()]
    .sort((a, b) => {
      const nameA = ctx.classGroups.get(a.classGroupId)?.name ?? a.classGroupId;
      const nameB = ctx.classGroups.get(b.classGroupId)?.name ?? b.classGroupId;
      if (nameA !== nameB) return nameA < nameB ? -1 : 1;
      const codeA = ctx.subjects.get(a.subjectId)?.code ?? a.subjectId;
      const codeB = ctx.subjects.get(b.subjectId)?.code ?? b.subjectId;
      return codeA < codeB ? -1 : codeA > codeB ? 1 : 0;
    })
    .map((g) => {
      const reason = diagnose(g, ctx, state, occupiedByClass, slots);
      return {
        classGroupId: g.classGroupId,
        subjectId: g.subjectId,
        periodsMissing: g.count,
        reason,
        message: renderUnplacedReason(reason, ctx, g),
      };
    });
}

export function renderUnplacedReason(
  reason: UnplacedReason,
  ctx: DomainContext,
  item: { classGroupId: string; subjectId: string },
): string {
  const subject = ctx.subjects.get(item.subjectId)?.name ?? item.subjectId;
  const className = ctx.classGroups.get(item.classGroupId)?.name ?? item.classGroupId;
  const names = (ids: string[]) =>
    ids.map((id) => ctx.teachers.get(id)?.name ?? id).join(', ');

  switch (reason.code) {
    case 'NO_QUALIFIED_TEACHER':
      return `No active teacher is qualified to teach ${subject}. Add ${subject} to a teacher's qualifications.`;
    case 'NO_TEACHER_FOR_CLASS':
      return `Teachers are qualified for ${subject}, but none of them is assigned to ${className}. Add ${className} to a qualified teacher's class groups.`;
    case 'ALL_QUALIFIED_UNAVAILABLE':
      return `Every teacher qualified for ${subject} (${names(reason.teacherIds)}) is unavailable or already booked in all of ${className}'s free slots.`;
    case 'ALL_QUALIFIED_AT_CAPACITY':
      return `Every teacher qualified for ${subject} (${names(reason.teacherIds)}) has reached their weekly maximum. Raise a maximum or share the subject with another teacher.`;
    case 'ALL_QUALIFIED_AT_DAILY_LIMIT':
      return `Every teacher qualified for ${subject} (${names(reason.teacherIds)}) is already teaching ${reason.limit} periods on each day ${className} has a free slot. Raise the daily limit or share the subject with another teacher.`;
    case 'NO_TEACHING_PERIODS':
      return `${className} has no teaching periods available. Every period in the grid is marked non-teaching.`;
    case 'NO_FREE_SLOT_FOR_CLASS':
      return `${className} has no free slot left in the week. Its requirements exceed the available periods.`;
    case 'SEARCH_EXHAUSTED':
      return `A legal placement for ${subject} in ${className} exists but the solver could not reach it within its backtrack budget. Place it manually or lock fewer cells.`;
  }
}

function compareAssignments(a: AssignmentView, b: AssignmentView): number {
  if (a.day !== b.day) return a.day - b.day;
  if (a.period !== b.period) return a.period - b.period;
  if (a.classGroupId !== b.classGroupId) return a.classGroupId < b.classGroupId ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export { inBounds };
