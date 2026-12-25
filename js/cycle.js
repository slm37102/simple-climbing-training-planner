// The calendar of a plan: how its weeks split into phases, and which week, phase and slot a date is in.
// Cycle length is configurable per-plan via settings.cycleWeeks (default 12, min 8, max 40).
// Phase split scales with length; Peak (2 wk) and Taper (1–2 wk) are fixed, Base/Build scale.
//
// Nothing here knows what a session looks like. Pages ask Program, which has all of Cycle in it.
// See docs/adr/0002-configurable-cycle-length.md for rationale.

import { snapToMonday, addDays, daysBetween } from './dates.js';

export const MIN_CYCLE_WEEKS = 8;
export const MAX_CYCLE_WEEKS = 40;
export const DEFAULT_CYCLE_WEEKS = 12;
// Above this threshold we switch to a double-block (Base→Build → Base→Build → Peak→Taper)
// instead of stretching a single Base further.
//
// APP DEFAULT, UNVALIDATED (IB-040) — the previous comment here claimed "coach
// consensus (Lattice, Hörst, Anderson) says single-block adaptations plateau
// beyond ~20 wk", which over-stated it three ways: no source gives this 20-week
// cutoff, there is no controlled trial of macrocycle length in climbers (KG-C2,
// Won't-fix), and block-beats-linear is itself only weakly/mixed supported —
// head-to-head meta-analyses find no meaningful difference, so "beats linear
// beyond 16–20 wk" is an extrapolation, not a finding. Lattice's qualitative
// "double-block for longer windows" guidance is real and is what this tracks;
// the number is ours. Same honest-labeling posture as loads.js's KG-C7 block.
const DOUBLE_BLOCK_THRESHOLD = 20;
// Share of the non-Peak/non-Taper weeks that goes to Build; Base takes the rest
// (ADR-0002's phase-split formula — a ~2:1 Base:Build ratio). Applied at three
// derivation sites (single block, plus each double-block sub-block), so it lives
// here rather than inline: the three must never drift apart. 0.33 is ADR-0002's
// own wording and is indistinguishable from 1/3 in effect — the two agree for
// every reachable `remaining` (5–37 wk). The *value* is app-invented (IB-040):
// uncited, no climber RCT behind it, and it governs how much of every cycle is
// the goal-critical Build phase — so treat it as a tunable default, not a
// validated constant, if you ever revisit the phase split.
const BUILD_FRACTION_OF_REMAINING = 0.33;

export function clampCycleWeeks(weeks) {
  const n = Math.round(Number(weeks) || DEFAULT_CYCLE_WEEKS);
  return Math.max(MIN_CYCLE_WEEKS, Math.min(MAX_CYCLE_WEEKS, n));
}

export function cycleDays(weeks) {
  return clampCycleWeeks(weeks) * 7;
}

// Build the per-week phase pattern for any supported cycle length.
// Single block ≤ DOUBLE_BLOCK_THRESHOLD weeks; double block above.
// Deload every 4th week within Base and Build (3 hard : 1 deload — ADR-0004);
// retest = last week of Base (each Base block), or the first Peak week when Base is
// only two weeks long (ADR-0024).
// Taper length comes from the plan's peakType (ADR-0007): comp = 1 wk, trip/project = 2 wk.
const _patternCache = new Map();
export function buildPhasePattern(weeks, peakType = 'comp') {
  const w = clampCycleWeeks(weeks);
  const pt = (peakType === 'trip' || peakType === 'project') ? peakType : 'comp';
  const key = `${w}:${pt}`;
  if (_patternCache.has(key)) return _patternCache.get(key);
  const arr = (w > DOUBLE_BLOCK_THRESHOLD) ? _doubleBlock(w, pt) : _singleBlock(w, pt);
  _patternCache.set(key, arr);
  return arr;
}

// ADR-0007: event-type scaled taper. A comp peaks on one day → short 1-wk step
// taper (plus the mandatory rest day before the goal); a trip or open project
// rides the ~1-month peak window → 2 wk.
function taperWeeksFor(peakType) {
  return (peakType === 'trip' || peakType === 'project') ? 2 : 1;
}

function _singleBlock(weeks, peakType) {
  const peak  = 2;
  const taper = taperWeeksFor(peakType);
  const remaining = weeks - peak - taper; // base + build
  // Build takes its share of `remaining`, min 2; Base takes the rest.
  const build = Math.max(2, Math.round(remaining * BUILD_FRACTION_OF_REMAINING));
  const base  = Math.max(2, remaining - build);
  return _composeSingle({ base, build, peak, taper });
}

function _doubleBlock(weeks, peakType) {
  const peak  = 2;
  const taper = taperWeeksFor(peakType);
  const remaining = weeks - peak - taper;
  // Split into two sub-blocks (Base→Build each).
  const sub1 = Math.floor(remaining / 2);
  const sub2 = remaining - sub1;
  const build1 = Math.max(2, Math.round(sub1 * BUILD_FRACTION_OF_REMAINING));
  const base1  = Math.max(2, sub1 - build1);
  const build2 = Math.max(2, Math.round(sub2 * BUILD_FRACTION_OF_REMAINING));
  const base2  = Math.max(2, sub2 - build2);
  return _composeDouble({ base1, build1, base2, build2, peak, taper });
}

function _composeSingle({ base, build, peak, taper }) {
  const arr = [];
  for (let i = 0; i < base; i++)  arr.push({ phase: 'base',  deload: ((i + 1) % 4 === 0), retest: false });
  for (let i = 0; i < build; i++) arr.push({ phase: 'build', deload: ((i + 1) % 4 === 0), retest: false });
  for (let i = 0; i < peak; i++)  arr.push({ phase: 'peak',  deload: false, retest: false });
  for (let i = 0; i < taper; i++) arr.push({ phase: 'taper', deload: false, retest: false });
  // The retest is a recovery week and normally closes Base. A two-week Base, which only
  // an 8-week trip or project cycle has, can't spare one: it would leave a single hard
  // Base week. There the retest waits for the week after Build, week 5 (ADR-0024).
  const retest = base > 2 ? base - 1 : base + build;
  arr[retest].deload = true; arr[retest].retest = true;
  // C2: the forced retest-deload must not land back-to-back with a natural deload.
  // Clear the immediately preceding week's natural deload if it was set.
  if (arr[retest - 1].deload) arr[retest - 1].deload = false;
  return arr;
}

function _composeDouble({ base1, build1, base2, build2, peak, taper }) {
  const arr = [];
  for (let i = 0; i < base1; i++)  arr.push({ phase: 'base',  deload: ((i + 1) % 4 === 0), retest: false });
  if (base1 > 0) {
    arr[base1 - 1].deload = true; arr[base1 - 1].retest = true;
    if (base1 > 1 && arr[base1 - 2].deload) arr[base1 - 2].deload = false; // C2
  }
  for (let i = 0; i < build1; i++) arr.push({ phase: 'build', deload: ((i + 1) % 4 === 0), retest: false });
  const base2Start = arr.length;
  for (let i = 0; i < base2; i++)  arr.push({ phase: 'base',  deload: ((i + 1) % 4 === 0), retest: false });
  if (base2 > 0) {
    arr[base2Start + base2 - 1].deload = true; arr[base2Start + base2 - 1].retest = true;
    if (base2 > 1 && arr[base2Start + base2 - 2].deload) arr[base2Start + base2 - 2].deload = false; // C2
  }
  for (let i = 0; i < build2; i++) arr.push({ phase: 'build', deload: ((i + 1) % 4 === 0), retest: false });
  for (let i = 0; i < peak; i++)   arr.push({ phase: 'peak',  deload: false, retest: false });
  for (let i = 0; i < taper; i++)  arr.push({ phase: 'taper', deload: false, retest: false });
  return arr;
}

// Back-compat export: the 12-week COMP pattern as a static array.
// Existing callers that read PHASE_PATTERN keep working; new code should call
// Program.phasePattern(plan.settings) or buildPhasePattern(weeks, peakType).
//
// IB-069 — pinned to a literal 12, not DEFAULT_CYCLE_WEEKS. Both the ADR-0002
// addendum and the domain-invariants skill describe this as `buildPhasePattern(12)`,
// i.e. a frozen back-compat shape; binding it to the default instead meant that
// re-tuning DEFAULT_CYCLE_WEEKS would silently re-shape a "back-compat" export.
// The two coincide today (DEFAULT_CYCLE_WEEKS === 12) — this pins the guarantee
// the docs already claim, rather than leaving it a coincidence.
export const PHASE_PATTERN = buildPhasePattern(12, 'comp');

// Boulder-emphasis on odd weeks, sport-emphasis on even weeks (alternating).
export function weekFlavor(weekIdx /* 1..N */) {
  return (weekIdx % 2 === 1) ? 'boulder' : 'sport';
}

// Day-of-week → session slot. Mon=1, Tue=2, Wed=3, Thu=4, Fri=5, Sat=6, Sun=0.
const DOW_TO_SLOT = {
  1: 'mon-main',
  2: 'tue-light',
  3: 'rest',
  4: 'thu-main',
  5: 'rest',
  6: 'sat-main',
  0: 'sun-optional'
};

// ADR-0012: identifies the first week of ANY Build run — both blocks of a
// double-block cycle qualify ("fires on … the second block of double-block
// cycles" per the ADR); the >4-week staleness gate is what keeps the slot
// silent when a recent retest already refreshed the benchmark. Used to gate
// the staleness-gated micro-retest warm-up step.
export function isBuildRunStart(pattern, weekIdx) {
  const cur = pattern[weekIdx - 1];
  if (!cur || cur.phase !== 'build') return false;
  return weekIdx === 1 || pattern[weekIdx - 2].phase !== 'build';
}

// 1-based position of weekIdx among the *hard* weeks of its phase run
// (restarts per Base run in double-block cycles); null when the week is out of
// range or is itself a recovery week: a deload, a retest, or — ADR-0022 — one
// the athlete cut early. `cutWeeks` is the Set of those forced-cut weekIdx.
// Recovery weeks are skipped when counting too, so the ramp step a cut week
// never delivered goes to the next hard week instead of being used up.
export function hardPhasePos(pattern, weekIdx, cutWeeks = new Set()) {
  const isHard = i => !pattern[i].deload && !pattern[i].retest && !cutWeeks.has(i + 1);
  const i = weekIdx - 1;
  const cur = pattern[i];
  if (!cur || !isHard(i)) return null;
  let pos = 0;
  for (let j = i; j >= 0 && pattern[j].phase === cur.phase; j--) {
    if (isHard(j)) pos++;
  }
  return pos;
}

// A mistyped year ("0026", "20266") counts as no date. It would come out of the date math as
// "26-05-04" or "NaN-NaN-NaN", which breaks the pages and never sorts after a plan's end.
const readable = iso => (/^\d{4}-/.test(iso) ? iso : null);

// The breaks this plan was extended for (ADR-0008): [{ from, days }], from that Monday on it
// runs `days` later. A comp date is fixed, so a plan with one has none. One that begins
// outside the plan doesn't count: the plan was made shorter since, or an older version of
// the app started a new cycle and left it behind.
export function extensionsOf(settings) {
  if (settings?.anchorMode === 'compDate' || !Array.isArray(settings?.extensions)) return [];
  const start = Cycle.effectiveStart(settings);
  let end = start && addDays(start, cycleDays(Cycle.cycleWeeksOf(settings)) - 1);
  return settings.extensions.filter(e => {
    const counts = Number.isInteger(e?.days) && e.from > start && e.from <= end;
    if (counts) end = addDays(end, e.days);
    return counts;
  });
}

// How many days later than first scheduled the plan runs on dateISO, or by its end.
function extendedBy(settings, dateISO = null) {
  return extensionsOf(settings).reduce((sum, e) => sum + (!dateISO || e.from <= dateISO ? e.days : 0), 0);
}

export const Cycle = {
  // Resolve cycleWeeks from settings (default to DEFAULT_CYCLE_WEEKS).
  cycleWeeksOf(settings) {
    return clampCycleWeeks(settings?.cycleWeeks ?? DEFAULT_CYCLE_WEEKS);
  },

  // Per-plan phase pattern.
  phasePattern(settings) {
    return buildPhasePattern(this.cycleWeeksOf(settings), settings?.peakType);
  },

  // Given a comp/peak date (ISO YYYY-MM-DD) and cycle length (weeks), returns the cycle's
  // start: the Monday that puts the end of the last week on the Sunday nearest the comp
  // (ADR-0028). A comp from Thursday to Sunday is in the last week itself. One from Monday
  // to Wednesday comes right after it.
  computeStartFromComp(compDateIso, cycleWeeks = DEFAULT_CYCLE_WEEKS) {
    if (!compDateIso) return null;
    // Snap to Monday so weekIdx always aligns with calendar weeks (C1).
    return snapToMonday(addDays(compDateIso, -(cycleDays(cycleWeeks) - 4)));
  },

  // The comp date this plan is worked back from, or null for a plan with a start date.
  goalDateOf(settings) {
    return (settings?.anchorMode === 'compDate' && settings.compDate) || null;
  },

  // The plan's first day, based on settings.anchorMode + cycleWeeks.
  // Always snapped to Monday so all days in a calendar week share the same weekIdx (C1).
  // In startDate mode, settings.scheduleShiftDays (ADR-0008) pushes the start forward when
  // the plan began late; ignored in compDate mode where the goal date is fixed. Weeks don't
  // count on from here once the plan was extended: ask resolveForSettings, or ctx.start.
  effectiveStart(settings) {
    if (!settings) return null;
    const goal = this.goalDateOf(settings);
    if (goal) return readable(this.computeStartFromComp(goal, this.cycleWeeksOf(settings)));
    if (!settings.startDate) return null;
    const base = snapToMonday(settings.startDate);
    const shift = Number(settings.scheduleShiftDays) || 0;
    // Re-snap after shifting so C1 holds even if a non-multiple-of-7 shift is ever stored.
    return readable(shift > 0 ? snapToMonday(addDays(base, shift)) : base);
  },

  // The plan's last day: the comp (ADR-0028), or without one the Sunday of the last week.
  // Never work it out from cycleWeeks: a comp plan ends up to three days before or after
  // that, and an extended plan weeks later.
  effectiveEnd(settings) {
    const start = this.effectiveStart(settings);
    if (!start) return null;
    return this.goalDateOf(settings) ?? addDays(start, cycleDays(this.cycleWeeksOf(settings)) - 1 + extendedBy(settings));
  },

  // What goes with new dates for a plan. It starts on the date that was picked, and the week after the
  // cycle before it still has the retest (ADR-0012). That is the last cycle that got to its end, so
  // picking another date later on doesn't lose it.
  newStart(settings, todayISO) {
    const ends = [settings?.previousEnd, this.effectiveEnd(settings)].filter(iso => iso && iso <= todayISO);
    return { scheduleShiftDays: 0, extensions: [], previousEnd: ends.sort().at(-1) ?? null };
  },

  // The weeks that "Extend plan" added in the middle (ADR-0008). cycleWeeks doesn't count them.
  missedWeeks: settings => extendedBy(settings) / 7,

  // Every date of the plan, first to last. An extended plan has the missed weeks in it, so
  // a date's place in this list is not its week.
  planDays(settings) {
    const days = [], end = this.effectiveEnd(settings);
    for (let iso = this.effectiveStart(settings); iso && iso <= end; iso = addDays(iso, 1)) days.push(iso);
    return days;
  },

  // Those of them with a main session, three in an ordinary week. A light day or an optional one is
  // an extra: a week without it is no less complete.
  sessionDays(settings) {
    return this.planDays(settings).filter(iso => this.resolveForSettings(settings, iso).isMain);
  },

  // The one public door for "what cycle context is this date in?" given a
  // plan's settings: derives effectiveStart, the clamped cycleWeeks, peakType
  // and the comp date so callers can't forget one of them (resolveDate's silently
  // defaulted peakType yields a comp-shaped pattern — the wrong Base/Build
  // split for trip/project plans, a bug class this wrapper retires). Returns
  // null when the plan has no anchor yet. Views and replan should call this;
  // the positional resolveDate below stays as the internal/test door.
  // ctx.start is the Monday week 1 counts from on that date. After the plan was extended
  // it is later than before, so the weeks already trained keep their dates (ADR-0008).
  resolveForSettings(settings, dateISO) {
    const first = this.effectiveStart(settings);
    if (!first) return null;
    const start = addDays(first, extendedBy(settings, dateISO));
    const ctx = this.resolveDate(dateISO, start, this.cycleWeeksOf(settings), settings?.peakType, this.goalDateOf(settings));
    // Before the first day, the last goal is that of the cycle before (ADR-0012).
    return dateISO < first && settings.previousEnd ? { ...ctx, sinceGoal: daysBetween(settings.previousEnd, dateISO) } : ctx;
  },

  // Returns {weekIdx 1..N, dayInWeek 0..6, phase, deload, retest, flavor, slot} for a given date relative to startDate.
  // cycleWeeks defaults to 12 for back-compat with callers that haven't been updated.
  // peakType (ADR-0007) shapes the taper length; omitted → 'comp'.
  // goalDate (ADR-0028) is the comp the plan ends on; omitted → it ends with its last week.
  resolveDate(dateStr, startDateStr, cycleWeeks = DEFAULT_CYCLE_WEEKS, peakType = 'comp', goalDate = null) {
    if (!startDateStr) return null;
    const d = new Date(dateStr + 'T00:00:00');
    const diffDays = daysBetween(startDateStr, dateStr);
    const totalDays = goalDate ? daysBetween(startDateStr, goalDate) + 1 : cycleDays(cycleWeeks);
    // ADR-0012: totalDays/cycleWeeks carry through even when out of cycle so
    // prescribeForContext can detect the post-goal retest window (goal day
    // +1..+7) without a second date resolve. A comp plan is over once the comp is.
    // Written so that a date that can't be read counts as outside, too.
    if (!(diffDays >= 0 && diffDays < totalDays)) return { outOfCycle: true, start: startDateStr, diffDays, totalDays, cycleWeeks: clampCycleWeeks(cycleWeeks) };
    const pattern = buildPhasePattern(cycleWeeks, peakType);
    // The last week runs on until the comp, so it can hold up to ten days (ADR-0028).
    const weekIdx = Math.min(Math.floor(diffDays / 7) + 1, pattern.length);
    const dayInWeek = diffDays % 7; // 0=Mon
    const dow = d.getDay();
    // The weekday picks the slot, except for the full rest before the plan's last day (ADR-0007)
    // and on the last days before a comp (ADR-0028): the comp itself and, two days before it, a
    // Saturday's long climbing session or a Monday's hangs. Thursday's session stays: the taper
    // has already made it short.
    const daysLeft = totalDays - 1 - diffDays;
    const slot = daysLeft === 1 ? 'rest'
      : goalDate && daysLeft === 0 ? 'goal'
      : goalDate && daysLeft === 2 && (dow === 6 || dow === 1) ? 'last-light'
      : DOW_TO_SLOT[dow];
    const ph = pattern[weekIdx - 1];
    // Coach-review §8: on a Sunday, look ahead to tomorrow's (Monday's) phase
    // slot so the sun-optional session can carry a "heavy fingers tomorrow"
    // hint. Weeks are always Monday-anchored (effectiveStart is snapped to
    // Monday — C1), so tomorrow always falls in the very next pattern entry —
    // no second date resolve needed.
    let preHeavyMonday = false;
    if (dow === 0) {
      const tomorrowPh = pattern[weekIdx]; // weekIdx is 1-based; pattern[weekIdx] = next week's entry
      preHeavyMonday = !!tomorrowPh && (tomorrowPh.phase === 'build' || tomorrowPh.phase === 'peak') && !tomorrowPh.deload && !tomorrowPh.retest;
    }
    return {
      weekIdx,
      dayInWeek,
      dow,
      slot,
      start: startDateStr,
      diffDays,
      preGoalRest: daysLeft === 1,
      hasGoalDate: !!goalDate,
      phase: ph.phase,
      nextPhase: pattern[weekIdx]?.phase ?? null, // of next Monday, or null in the last week
      deload: !!ph.deload,
      retest: !!ph.retest,
      flavor: weekFlavor(weekIdx),
      isMain: slot === 'mon-main' || slot === 'thu-main' || slot === 'sat-main',
      isRest: slot === 'rest',
      cycleWeeks: clampCycleWeeks(cycleWeeks),
      // Carried so prescribeForContext can rebuild the same phase pattern the
      // resolver used (taper length shifts the Base/Build split — ADR-0009).
      peakType: (peakType === 'trip' || peakType === 'project') ? peakType : 'comp',
      totalDays,
      // Coach-review §8: true only for a Sunday whose following Monday is a
      // non-deload, non-retest Build or Peak main session.
      preHeavyMonday
    };
  }
};
