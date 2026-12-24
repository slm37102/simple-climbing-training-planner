// Macrocycle definition + session library + protocol generators.
// Cycle length is configurable per-plan via settings.cycleWeeks (default 12, min 8, max 40).
// Phase split scales with length; Peak (2 wk) and Taper (1–2 wk) are fixed, Base/Build scale.
// Each main day (Mon/Thu/Sat) gets a session keyed by phase + week-flavor (boulder|sport).
//
// See docs/training-philosophy.md and docs/adr/0002-configurable-cycle-length.md for rationale.

import { snapToMonday, addDays, daysBetween } from './dates.js';
import { SKILL_DRILLS, drillOfWeek } from './drills.js';
import { armedOn, checkedOn, checkIn, flaggedOn, isRed } from './tweak-return.js';
import { isSoreOn } from './monitoring.js';
import { actualHasResult, hasEntry, hasNumber, isAllDone, wasDone, wasTrained, isOff } from './exercise-inputs.js';
import { liftOf, lastTested, isRetestWeek, daysSinceGoal, TEST_FRESH_DAYS } from './max-tests.js';
import { Loads } from './loads.js';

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
// Program.phasePattern(plan) or buildPhasePattern(weeks, peakType).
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

// ============== Hangboard protocols by phase ==============
// Base is a two-exercise pair (ADR-0005): capacity-building repeaters plus an
// introductory low-end weighted max-hang block. The old min-edge-to-failure
// protocol was deleted — no source provenance, and RPE-10 hangs on the smallest
// holdable edge were the plan's largest unvetted injury exposure.
const REPEATER_SETS_TWO_GRIPS = '2 sets per grip (half-crimp + open-crimp)';
// ADR-0005 changes the load between sets by the seconds left. Shown only on a day whose load may
// rise, because it would lift the load on a sore finger, a Lighter day or a recovery week as well.
const BETWEEN_SETS = "More than 3s left: add 2–5 kg. Nothing left: take 2–5 kg off. Log the first set's load.";
export const BASE_REPEATERS = {
  name: '7/3 Repeaters',
  hang: '7s × 6 reps, 20mm edge',
  rest: '3s within / 3 min between sets',
  sets: REPEATER_SETS_TWO_GRIPS,
  prescribedSets: 2, prescribedReps: 6,
  rpeRange: [7.5, 8.5],
  loadPctRange: null
};
const BASE_MAX_INTRO = {
  name: 'Max hangs (intro)',
  hang: '10s, 20mm edge',
  rest: '3 min',
  sets: '3 hangs × 2 sets in all — low-end load, crisp form',
  prescribedSets: 2, prescribedReps: 3,
  rpeRange: [8, 9],
  // ADR-0013: total-system-load convention — this is the Lattice band's
  // lower end ("first trying max hangs"), a real intro at last (true
  // intensity was ~90–93% under the old added-only math).
  loadPctRange: [0.80, 0.85]
};

const HANGBOARD = {
  build: {
    name: 'Max-Weight 10s',
    hang: '10s, 20mm edge',
    rest: '3 min',
    sets: '4 hangs × 2 sets in all — leave 1–2s in reserve',
    betweenSets: BETWEEN_SETS,
    prescribedSets: 2, prescribedReps: 4,
    rpeRange: [8, 9],
    // ADR-0013: total-system-load convention — Lattice band mid, consistent
    // with the existing RPE 8–9 / "1–2s in reserve" cue.
    loadPctRange: [0.87, 0.92]
  },
  peak: {
    name: '7-53 protocol',
    hang: '7s, 20mm edge',
    rest: '53s within set, 3 min between sets',
    sets: '3 hangs × 3–4 sets in all',
    prescribedSets: 3, prescribedReps: 3,
    rpeRange: [9, 9.5],
    // ADR-0013: total-system-load convention — published 7-53 load is
    // near-limit (~97–100% of the 10s max), softened one notch per
    // ADR-0001's standing Peak posture.
    loadPctRange: [0.92, 0.96]
  },
  // Taper holds intensity and cuts volume (ADR-0007): a short near-max touch keeps
  // the nervous system sharp; the old 50–60% "light repeaters" shed fitness
  // (cutting intensity 30–60% costs 20–30% performance — verified taper research).
  taper: {
    name: 'Near-max hangs (taper touch)',
    hang: '10s, 20mm edge',
    rest: '3 min',
    sets: '2–3 hangs × 1 set in all — short & crisp, stop fresh',
    prescribedSets: 1, prescribedReps: 3,
    rpeRange: [8.5, 9],
    // ADR-0013: total-system-load convention — one notch under Peak, matching
    // "near-peak intensity held" (ADR-0007).
    loadPctRange: [0.90, 0.94]
  }
};

// ============== The second hard fingerboard day (ADR-0026) ==============
// Base and Build Thursdays open with max hangs: the phase's own Monday band and effort,
// 2 × 3. The name differs from Monday's and between the phases on purpose. It is what
// Loads.resolveForDay looks the last load up by (matchByName), because hybrid Base
// alternates two Thursday sessions and a session id would find only every second week.
const THURSDAY_HANG = 'Thursday max hangs';
const THURSDAY_HANGS = {
  base:  { ...BASE_MAX_INTRO, name: `${THURSDAY_HANG} (intro)`, sets: '3 hangs × 2 sets in all — low-end load, before you climb' },
  build: { ...HANGBOARD.build, name: THURSDAY_HANG, sets: '3 hangs × 2 sets in all — leave 1–2s in reserve', prescribedReps: 3 }
};
const THURSDAY_HANG_LABEL = 'Max hangs + ';
// By name, so that it also knows a stored exercise, and one a finger-tweak return turned off.
const isThursdayHang = ex => !!ex?.name?.startsWith(THURSDAY_HANG);

// ============== Antagonist / accessory block ==============
// KG-A7: consensus dosing is 2–3x/week (coaching consensus) — the block used to ride
// only Monday and get dropped entirely on deloads. It now also runs a short
// ~10-min version on Tuesday's light day, and Monday's is volume-cut (not
// dropped) on deload weeks like every other exercise.
//
// ADR-0018 / KG-B16: pike push-ups are here because nothing else in the cycle
// presses vertically. This is balanced-development completeness at
// coaching-consensus strength — explicitly NOT a G3 safety fix: no climber
// trial shows that pressing work prevents injury. What carries the durability
// weight is the cuff external-rotation prehab, whose trials are at least in
// adjacent overhead sports: band cactus (here and on Tuesday) plus the Y-T-W
// warm-up in js/warmup.js. Monday only by decision, so Tuesday stays a short
// prehab touch-up (§3); the serratus work is the top-of-rep cue rather than a
// card of its own (§2); "Inverted rows" left because it was more pulling (§4).
const ANTAGONIST_BLOCK = [
  { name: 'Push-ups', prescribed: '3 × 15–25 · 60–90s rest between sets' },
  { name: 'Pike push-ups', prescribed: '3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled' },
  { name: 'Band cactus (external rotation)', prescribed: '3 × 10–15 · 60–90s rest between sets' },
  { name: 'Wrist extensor curls', prescribed: '3 × 20 · 60s rest between sets' },
  { name: "Farmer's carry", prescribed: '3 × 20–30 steps · 60–90s rest between sets' }
];

// Core used to live as a 5th item buried inside the antagonist-block accordion
// (easy to miss/skip since the block collapses by default and shares one
// notes field across all 5 items). It's promoted to its own Monday exercise
// so it gets a normal card, its own notes, and shows up in the deload-note
// pipeline like any other plain-prescribed exercise (applyDeloadToExercise's
// generic `prescribed` branch, not the antagonist-block-items branch).
//
// Phase-shaped like the hangboard slot (ADR-0005 precedent): Base keeps the
// general anti-extension/anti-rotation holds (plank/HKR/L-sit — this trio is
// what the project's own gathered research recommends for climbers, see
// docs/research/deep-research-report.md). Build/Peak/Taper swap in a
// climbing-specific tension progression instead — coach-review.md's W7 flagged
// the old single "3 sets, 1×/week, no progression" prescription as a token
// (planks plateau within weeks); Lattice's own core-conditioning guidance
// calls for varied planes/tools rather than one static hold, and the tuck
// front lever is a standard graduated progression (negative tuck → tuck →
// advanced tuck → straddle) that builds the hollow-body tension steep
// climbing actually uses, unlike a flat plank.
const CORE_BASE = { kind: 'core', name: 'Core', prescribed: 'choose 1: 3 × 60–90s plank · 3 × 10 HKR · 3 × 10s L-sit · 60s rest between sets' };
// A week that cuts the volume leaves this out.
const CORE_PROGRESS = ' · increase hold time or reps week to week as each becomes controlled';
const CORE_TENSION = { kind: 'core', name: 'Core', prescribed: `choose 1: 3 × 10–20s tuck front lever hold · 3 × 8 hanging leg raise to toes · 3 × 10s L-sit · 60s rest between sets${CORE_PROGRESS}` };

// ~10-minute Tuesday version — a subset sized for the light day, distinct from
// Monday's full block so a skipped/short session is visible in the logs.
const TUE_ANTAGONIST_BLOCK = [
  { name: 'Wrist extensor curls', prescribed: '3 × 20 · 60s rest between sets' },
  { name: 'Band cactus (external rotation)', prescribed: '2 × 12–15 · 45–60s rest between sets' }
];

// ============== Anti-style prescription cue (KG-A10) ==============
// dominantStyle/dominantAngle are global benchmark fields (js/storage.js,
// defaults 'crimp'/'slight-overhang') collected but read by no prescription
// path. Base/Build boulder-flavor Thu/Sat sessions bias their prescription
// text toward the OPPOSITE profile — text only, the athlete still picks
// their own boulders (docs/knowledge-gaps.md KG-A10, ticket #41).
//
// Grip styles pair by grip mechanics: crimp/pocket are closed-chain, discrete
// -edge/hole grips; sloper/pinch are open-hand or thumb-opposition grips —
// so each pair is the other's anti-style.
const STYLE_OPPOSITES = {
  crimp:  ['sloper', 'pinch'],
  pocket: ['sloper', 'pinch'],
  sloper: ['crimp', 'pocket'],
  pinch:  ['crimp', 'pocket'],
};
const STYLE_LABEL_PLURAL = { crimp: 'crimps', sloper: 'slopers', pinch: 'pinches', pocket: 'pockets' };

// Angles split by steepness into a low-angle half (slab/vert) and an
// overhung half (slight-overhang/steep/roof); each half's anti-style is the
// other half's low-angle or overhung pair respectively.
const ANGLE_OPPOSITES = {
  slab:              ['steep', 'roof'],
  vert:              ['steep', 'roof'],
  'slight-overhang': ['slab', 'vert'],
  steep:             ['slab', 'vert'],
  roof:              ['slab', 'vert'],
};
const ANGLE_LABEL = { slab: 'slab', vert: 'vertical', 'slight-overhang': 'slight overhang', steep: 'steep overhang', roof: 'roof' };

// Builds the anti-style prescription cue, or null when the stored style/angle
// are unset/unrecognised — never guess a cue from incomplete data.
export function buildAntiStyleCue(dominantStyle, dominantAngle) {
  const styleOpp = STYLE_OPPOSITES[dominantStyle];
  const angleOpp = ANGLE_OPPOSITES[dominantAngle];
  if (!styleOpp || !angleOpp) return null;
  const styleText = styleOpp.map(s => STYLE_LABEL_PLURAL[s]).join('/');
  const angleText = angleOpp.map(a => ANGLE_LABEL[a]).join(' or ');
  return `include 2 anti-style problems — ${styleText}, ${angleText}`;
}

// Attaches a session-level styleNote (mirrors the deloadNote/rampNote/
// taperNote precedent) when benchmarks carry a recognised style+angle pair.
function attachStyleNote(session, benchmarks) {
  const cue = buildAntiStyleCue(benchmarks?.dominantStyle, benchmarks?.dominantAngle);
  return cue ? { ...session, styleNote: cue } : session;
}

// ============== Session generators (per slot per phase per flavor) ==============

function pullupPrescription(phase) {
  // NOTE: this field must be named rpeRange, not rpe — Loads.autoAdjust and every
  // rendering path (today.js/log.js) read exercise.rpeRange; a differently-named
  // field is silently ignored (no RPE target shown, autoAdjust always no-ops).
  // ADR-0013: pctRange is now of TOTAL system load (bodyweight + added
  // benchmark) — rep-max relationships (general strength-training convention,
  // not climbing-specific): 5-rep work ≈75–85%, 3-rep ≈84–89%, 2-rep ≈88–93%.
  if (phase === 'base')  return { pctRange: [0.75, 0.82], rest: '2 min between sets', prescribedSets: 5, prescribedReps: 5, rpeRange: [7, 8.5] };
  if (phase === 'build') return { pctRange: [0.84, 0.89], rest: '3 min between sets', prescribedSets: 5, prescribedReps: 3, rpeRange: [8.5, 9.5] };
  // Peak capped at 90% 1RM (not 95) for this athlete's shoulder/tendon recovery — ADR-0001.
  // Under total-load math this cap is now literally true (it capped ~97% real
  // intensity under the old added-only math).
  if (phase === 'peak')  return { pctRange: [0.88, 0.90], rest: '3 min between sets', prescribedSets: 5, prescribedReps: 2, rpeRange: [9, 9.5] };
  // Taper: intensity held near peak, volume cut to a single low-set touch (ADR-0007).
  // KG-B13: authored at full (pre-cut) volume — prescribedSets: 4 here, so
  // applyTaperVolume's ×0.6 cut (the single layer of reduction) lands on the
  // intended final 2 × 2, instead of cutting an already-reduced 2 down to 1.
  return { pctRange: [0.87, 0.90], rest: '3 min between sets', prescribedSets: 4, prescribedReps: 2, rpeRange: [9, 9.5] }; // taper
}

function hangboardExercise(proto) {
  return {
    kind: 'hangboard',
    name: proto.name,
    hang: proto.hang,
    rest: proto.rest,
    sets: proto.sets,
    betweenSets: proto.betweenSets,
    prescribedSets: proto.prescribedSets,
    prescribedReps: proto.prescribedReps,
    rpeRange: proto.rpeRange,
    loadPctRange: proto.loadPctRange,
    grip: 'half-crimp + open-crimp'
  };
}

function buildMonHangboard(phase, isDeload, focus = 'hybrid') {
  // ADR-0005: Base = capacity (repeaters) + intro weighted max-hangs; other
  // phases keep their single protocol. No bonus repeater block anywhere —
  // repeaters are first-class in Base, and doubling them was unprescribed volume.
  const exercises = phase === 'base'
    ? [hangboardExercise(BASE_REPEATERS), hangboardExercise(BASE_MAX_INTRO)]
    : [hangboardExercise(HANGBOARD[phase])];
  exercises.push({
    kind: 'pullup',
    name: 'Weighted pull-ups',
    ...pullupPrescription(phase)
  });
  if (focus === 'boulder' && phase === 'build') {
    exercises.push({ kind: 'campus', name: 'Campus warmup ladders', prescribed: '2–3 ladders × 5 min rest', rpeRange: [7, 8], prescribedTarget: { value: 3, unit: 'ladders' } });
  }
  // No campus on Peak Mondays: 7-53 hangs + max pull-ups + campus in one session
  // stacks max stimuli beyond this athlete's connective-tissue recovery — ADR-0001.
  // Peak campus work (basic ladders only) lives in Thursday's session.
  // KG-A7: always push the block, even on deload weeks — applyDeloadVolume's
  // existing antagonist-block branch (below) volume-cuts it via a per-item
  // deload note instead of dropping it entirely (isDeload param kept for
  // call-site clarity even though it's no longer read here).
  exercises.push({ ...(phase === 'base' ? CORE_BASE : CORE_TENSION) });
  exercises.push({ kind: 'antagonist-block', name: 'S&C / press & shoulder block', items: ANTAGONIST_BLOCK });
  return {
    sessionId: `mon-hangboard-${phase}`,
    label: `Hangboard (${phase}) + S&C`,
    energySystem: 'Strength / alactic',
    exercises
  };
}

// ADR-0006 density progression (Lattice, toward the goal). The window length is
// used twice — once to reject weeks outside it, once to size the step — so it is
// named: an unnamed 4 and 3 on adjacent lines are the same number and would drift.
const DENSITY_WINDOW_WEEKS = 4;     // progression runs over the final 4 weeks
const DENSITY_STEP_SEC = 5;         // −5s of interval rest per week inside the window
const DENSITY_BASE_REST_SEC = 240;  // 4:00 — pre-progression rest, the only base in use
const DENSITY_FLOOR_SEC = 150;      // 2:30 — guard for a shorter future base; does NOT
                                    // bind at 240 (the window bottoms out at 3:40)

// weeksLeft counts full weeks remaining AFTER the current one (final week → 0),
// and is always an integer (`weeks - ctx.weekIdx`).
function densityRest(weeksLeft) {
  if (weeksLeft == null || weeksLeft >= DENSITY_WINDOW_WEEKS) return null; // outside the window
  const sec = Math.max(DENSITY_FLOOR_SEC, DENSITY_BASE_REST_SEC - DENSITY_STEP_SEC * (DENSITY_WINDOW_WEEKS - weeksLeft)); // wkLeft 3→-5s … 0→-20s
  const m = Math.floor(sec / 60), s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

// ADR-0006 band 1 exercise content, shared between sport-focus Build Thursday
// (thu-6060-threshold) and hybrid Build's even-week Saturday (ADR-0010,
// sat-6060-threshold) — extracted so the two sessions can never drift apart.
const SIXTY_SIXTY_EXERCISE = { kind:'circuit', name: '60/60 intervals', prescribed: '60s moderately hard climbing / 60s rest · 10–30 min total · stop before the deep pump (never above 8.5)', rpeRange: [7, 8.5], prescribedTarget: { value: 20, unit: 'min' }, howto: 'Climb for 60 seconds, rest for 60, and repeat until the time is up. Make it easier as soon as the pump builds up, so that it never gets deep.' };

// The redpoint numbers, shared by the Peak Saturday redpoint session and the lead
// Thursdays (ADR-0027) so the two can never drift apart.
const REDPOINT_EXERCISE = { kind: 'route', name: 'Redpoint attempts', prescribed: '2–4 quality redpoint attempts · 20+ min rest between goes', rpeRange: [9, 9.5], prescribedTarget: { value: 3, unit: 'attempts' } };

// ============== Lead sessions (ADR-0027) ==============
// The stored answer to "Belayer today?" → which version of the day to build.
const BELAYER_FLAVOR = { true: 'lead', false: 'boulder' };

// Most sport templates are routes already, so on a lead day they keep every number and
// only gain a cue on how to lead them. Both Build days and Peak Thursday are intervals
// (60/60, 4×4, 30/30), which train no clipping, pacing or falling, so those three get a
// lead session of their own.
//
// The cues are coaching convention, not measured doses (technique-drill-candidates.md
// §3.3, §4.2, §4.3, §5.2).
const UNTIL_YOU_FALL = ' When the fall is clean, climb until you fall or reach the anchor.'; // not on a Lighter day or with pain
const LEAD_CUES = {
  'thu-route-pyramid': 'Lead every route. Spot the rests and clipping stances from the ground, then use them on the way up.',
  'thu-projects': 'Rest and clip exactly where you planned to.',
  'thu-comp-touch-sport': 'Use the preview to find the rests and clipping stances.',
  'sat-arc': 'On a rope, choose the easy laps: lead routes far below your limit and swap with your belayer. Clip from a stable stance, shake out on the good holds, and never let the pump get deep.',
  'sat-redpoint-peak': 'Rest and clip exactly where you planned to.' + UNTIL_YOU_FALL,
  'sat-comp-sim-sport': 'Use the preview to find the rests and clipping stances. Shake out at the rests.' + UNTIL_YOU_FALL,
  'sat-route-mileage': 'Lead every route, relaxed and in control. Clip from a stable stance, shake out at the rests, and stop while you still feel fresh.'
};

function buildLeadSession(day, phase, isDeload, weeksLeft, peakType) {
  if (day === 'thu' && (phase === 'build' || phase === 'peak')) {
    return {
      sessionId: 'thu-lead-redpoint',
      label: `Redpoint practice on lead (${phase === 'peak' ? 'Peak' : 'Build'})`,
      energySystem: 'Sport-specific',
      exercises: [
        // Build keeps the RPE band of the limit bouldering this replaces.
        { ...REDPOINT_EXERCISE, rpeRange: phase === 'peak' ? REDPOINT_EXERCISE.rpeRange : [8.5, 9.5],
          howto: 'Pick one route near your limit. From the ground, plan your rests, clipping stances and the crux. Climb the hard parts fast, and shake out at each rest until your breathing settles. When the fall is clean and your belayer is ready, commit to the move: don\'t grab the draw.' }
      ]
    };
  }
  if (day === 'sat' && phase === 'build') {
    // Lattice's double route laps (verified-findings.md, "The double route-lap
    // protocol"). The source gives grades, not RPE. 7–8.5 is this app's reading, the
    // 60/60 band: it keeps Saturday below the deep pump, 48h after a hard Thursday.
    return {
      sessionId: 'sat-lead-laps',
      label: 'Double route laps on lead (Build)',
      energySystem: 'Aerobic power',
      exercises: [
        { kind: 'route', name: 'Double route laps', prescribed: 'lead a route, lower, then lead it again straight away = 1 set · 5 sets · at least 10 min rest between sets · 1–2 grades below your onsight level', rpeRange: [7, 8.5], prescribedTarget: { value: 5, unit: 'sets' },
          howto: 'Climb both laps the same way: same rests, same clipping stances, steady breathing. The second lap should be hard but controlled. If a deep pump makes you rush your clips, stop for the day.' }
      ]
    };
  }
  const session = (day === 'thu' ? buildThuMain : buildSatMain)(phase, 'sport', isDeload, weeksLeft, peakType);
  const cue = LEAD_CUES[session.sessionId];
  return { ...session, exercises: session.exercises.map(ex => ({ ...ex, howto: ex.howto ? `${ex.howto} ${cue}` : cue })) };
}

// ADR-0030: the bouldering Thursday of Base. The hard hangs come first that day, so the climbing after
// them is easier, and about how you climb. The numbers are app conventions, unvalidated.
const TECHNIQUE_THURSDAY = {
  sessionId: 'thu-technique-base',
  label: 'Technique boulders (Base)',
  energySystem: 'Skill',
  exercises: [
    { kind:'boulder', name: 'Technique boulders', prescribed: 'about 8 problems below your limit · climb each one twice, better the second time', rpeRange: [6, 8], prescribedTarget: { value: 8, unit: 'problems' },
      howto: 'Rest until fresh before the second go, and fix one thing from the first.', usesDrill: true }
  ]
};
// What that day was before. One that was logged as this keeps it: its result is in minutes.
const PROJECTING_THURSDAY = {
  sessionId: 'thu-projecting-base',
  label: 'Projecting / technique boulders',
  energySystem: 'Skill / Strength',
  exercises: [
    { kind:'boulder', name: 'Projecting (mid-grade)', prescribed: '60–90 min of 4×4-style projecting on submaximal problems', rpeRange: [7.5, 9], prescribedTarget: { value: 75, unit: 'min' },
      howto: 'Pick problems clearly below your limit. Rest until fresh between attempts.' }
  ]
};
const wasProjecting = overrides => doneOf(overrides, 'boulder')?.name === PROJECTING_THURSDAY.exercises[0].name;

// The exercise of this kind that was done on a day with something logged: the one with an entry.
// On a completed day without one it is the first on the list.
function doneOf(overrides, kind) {
  const ofKind = (overrides?.logged ?? []).filter(ex => ex.kind === kind);
  return ofKind.find(hasEntry) ?? (overrides?.completed ? ofKind[0] : undefined);
}

function buildThuMain(phase, flavor, isDeload, weeksLeft = null, peakType = 'comp') {
  if (flavor === 'lead') return buildLeadSession('thu', phase, isDeload, weeksLeft, peakType);
  if (flavor === 'boulder') {
    if (phase === 'peak') {
      // Softened per ADR-0001: reduced limit volume (quality over fatigue), basic
      // campus ladders only (1-5-9 / bumps / jump-catch removed for this athlete's level).
      return {
        sessionId: 'thu-limit-campus',
        label: 'Limit Bouldering + Campus (Peak)',
        energySystem: 'Strength → Power',
        exercises: [
          { kind:'limit-boulder', name: 'Limit boulders', prescribed: '1–3 limit move-sequences (3–5 moves) · 4–8 attempts each · 3–5 min rest · stop when power drops (~20–30 min)', rpeRange: [9, 9.5], prescribedTarget: { value: 2, unit: 'sequences' } },
          { kind:'campus', name: 'Campus board: basic ladders (1-3-5, matched feet)', prescribed: '2–3 attempts × 2 sets · 3–5 min rest · gate: 15–20 strict pull-ups + 1-2-3-4-5 ladder without matching · skip on any finger tweak', rpeRange: [8.5, 9], prescribedTarget: { value: 2, unit: 'sets' } }
        ]
      };
    }
    if (phase === 'build') {
      return {
        sessionId: 'thu-limit',
        label: 'Limit Bouldering (Build)',
        energySystem: 'Strength',
        exercises: [
          { kind:'limit-boulder', name: 'Limit boulders', prescribed: '3–5 problems · 3–5 attempts · 3–5 min rest · 2–3 sets', rpeRange: [8.5, 9.5], prescribedTarget: { value: 4, unit: 'problems' } }
        ]
      };
    }
    if (phase === 'taper') {
      // KG-A13: comp peakType gets a comp-specificity touch instead of more
      // flash-grade mileage — unseen-style problems, single-attempt comp
      // rhythm, no beta rehearsal. Gated on peakType so trip/project tapers
      // (still just sharpening on known grades) are byte-for-byte unchanged.
      if (peakType === 'comp') {
        // Single-cut convention (KG-B13): prescribedTarget authored at the
        // FULL pre-cut volume (6) — applyTaperVolume's single 0.6× cut
        // (floor(6 × 0.6) = 3) lands on the "3–4 problems" the text argues
        // for; don't pre-reduce this number too.
        return {
          sessionId: 'thu-comp-touch-boulder',
          label: 'Comp-format touch — boulder (Taper)',
          energySystem: 'Power',
          exercises: [
            { kind:'boulder', name: 'Unseen-style problems — comp touch', prescribed: '3–4 problems below max · comp round format (~4 min limit, single-attempt rhythm, no beta rehearsal) · full rest between', rpeRange: [7.5, 9], prescribedTarget: { value: 6, unit: 'problems' },
              howto: 'Treat each problem like a single competition go — read, commit, one clean attempt, move on. Short and sharp, not a volume session; stay fresh for comp day.' }
          ]
        };
      }
      // KG-B13: prescribedTarget authored at full pre-cut volume (14) so
      // applyTaperVolume's single ×0.6 cut lands the target at the intended
      // 8 problems the "6–10" text already argues for.
      return {
        sessionId: 'thu-flash',
        label: 'Flash-grade boulders (Taper)',
        energySystem: 'Power',
        exercises: [
          { kind:'boulder', name: 'Flash-grade boulders', prescribed: '6–10 problems below max · long rest', rpeRange: [7, 8.5], prescribedTarget: { value: 14, unit: 'problems' },
            howto: 'Flash or send quickly on problems below your max. Long rest between goes — stay fresh, don’t chase pump.' }
        ]
      };
    }
    // base
    return TECHNIQUE_THURSDAY;
  }
  // sport-emphasis
  if (phase === 'base') {
    return {
      sessionId: 'thu-route-pyramid',
      label: 'Route pyramid (Base)',
      // KG-B9: energy system corrected to base-appropriate capacity work — the
      // prior "Aerobic power / Anaerobic capacity" label matched Build/PE
      // intensity, not what a base-phase session should be training.
      energySystem: 'Aerobic capacity',
      exercises: [
        // KG-B9: RPE capped 7.5–9 → 7–8 so Build's 60/60 threshold work remains
        // a genuine step up — otherwise base already runs near-Build intensity
        // and the base→build progression flattens.
        { kind:'route', name: 'Route pyramid', prescribed: 'pyramid 4-3-2-1 routes · walking rest between routes; 1 grade below redpoint', rpeRange: [7, 8], prescribedTarget: { value: 10, unit: 'routes' },
          howto: 'Climb 4 routes, then 3, 2 and 1, and walk around to rest between them. If today’s target isn’t 10, do fewer or more of the first 4. Comfortably hard — save intensity for Build.' }
      ]
    };
  }
  if (phase === 'build') {
    // ADR-0006 band 1 — the aerobic-power "engine": 60/60 threshold intervals at
    // RPE 7–8.5, deliberately below the deep-pump zone. The old 1-on-1-off at
    // RPE 8.5–9.5 straddled the band boundary. ADR-0010: the same exercise
    // content also serves hybrid Build's even-week Saturday session
    // (buildSat6060Threshold) via the shared SIXTY_SIXTY_EXERCISE constant so
    // the two sessions can never drift apart.
    return {
      sessionId: 'thu-6060-threshold',
      label: '60/60 threshold intervals (Build)',
      energySystem: 'Aerobic power',
      exercises: [{ ...SIXTY_SIXTY_EXERCISE }]
    };
  }
  if (phase === 'peak') {
    // ADR-0006 band 2 — anaerobic-lactic sharpening, only inside the final ≤4
    // weeks (which Peak always is), density-progressed toward the goal date.
    const rest = densityRest(weeksLeft) || '4:00';
    return {
      sessionId: 'thu-3030-lactic',
      label: '30/30 lactic sharpening (Peak)',
      energySystem: 'Anaerobic lactic',
      exercises: [
        { kind:'circuit', name: '30/30 intervals', prescribed: `30s all-out / 30s rest × 6 = 1 set · ${rest} between sets · 2–3 sets · deep pump expected, stop when movement degrades`, rpeRange: [9.5, 10], prescribedTarget: { value: 2, unit: 'sets' },
          howto: 'All-out 30s bursts, full 30s rest, 6 = 1 set. Expect a deep pump — that\'s the point. Stop the session when movement quality degrades.' }
      ]
    };
  }
  // taper
  // KG-A13: comp peakType gets a comp-specificity touch instead of more
  // project/redpoint goes on a known route — brief onsight-style attempts
  // on unfamiliar routes, no beta rehearsal. Gated on peakType so trip/project
  // tapers (still projecting a known line) are byte-for-byte unchanged.
  if (peakType === 'comp') {
    // Single-cut convention (KG-B13): prescribedTarget authored at the FULL
    // pre-cut volume (4) — applyTaperVolume's single 0.6× cut
    // (floor(4 × 0.6) = 2) lands on the "2–3 routes" the text argues for;
    // don't pre-reduce this number too.
    return {
      sessionId: 'thu-comp-touch-sport',
      label: 'Comp-format touch — sport (Taper)',
      energySystem: 'Sport-specific',
      exercises: [
        { kind:'route', name: 'Unseen-route touches — comp touch', prescribed: '2–3 routes, ideally unfamiliar · brief preview only (no beta rehearsal), one attempt each · full rest between', rpeRange: [8, 9], prescribedTarget: { value: 4, unit: 'routes' },
          howto: 'Simulate the comp read-and-go rhythm on routes you haven\'t worked — one committed attempt, no rehearsing moves. Stay sharp, not fatigued.' }
      ]
    };
  }
  // KG-B13: prescribedTarget authored at full pre-cut volume (4) so
  // applyTaperVolume's single ×0.6 cut lands at the intended 2 goes the
  // "2–3 quality goes" text already argues for (was shipping as 1).
  return {
    sessionId: 'thu-projects',
    label: 'Project routes (Taper)',
    energySystem: 'Sport-specific',
    exercises: [
      { kind:'route', name: 'Project / redpoint attempts', prescribed: '2–3 quality goes on a project · 20+ min rest between goes', rpeRange: [9, 9.5], prescribedTarget: { value: 4, unit: 'goes' },
        howto: 'A few quality, well-rested goes on your project. Stop while still fresh — don’t grind out fatigued attempts.' }
    ]
  };
}

// ADR-0026: puts the second hard hang day in front of whatever Thursday climbs. Both the
// prescription and the density guard's week count go through here, so the guard can't miss it.
function withThursdayHang(session, env) {
  const proto = THURSDAY_HANGS[env.phase];
  if (!proto || env.overrides?.thursdayWithoutHang) return session;
  return {
    ...session,
    label: THURSDAY_HANG_LABEL + session.label,
    exercises: [{ ...hangboardExercise(proto), matchByName: true }, ...session.exercises]
  };
}

// ADR-0010: hybrid Build's even-week Saturday session — the 60/60 threshold
// band moved here from sport-focus Thursday so it lands weekly (alternating
// with odd-week sat-boulder-triples) instead of fortnightly in hybrid mode.
// Same exercise content as thu-6060-threshold (shared SIXTY_SIXTY_EXERCISE);
// no densityRest wiring, matching that session (band-1 60/60 carries no
// density string today).
function buildSat6060Threshold() {
  return {
    sessionId: 'sat-6060-threshold',
    label: '60/60 threshold intervals (Build, Sat)',
    energySystem: 'Aerobic power',
    exercises: [{ ...SIXTY_SIXTY_EXERCISE }]
  };
}

function buildSatMain(phase, flavor, isDeload, weeksLeft = null, peakType = 'comp') {
  if (flavor === 'lead') return buildLeadSession('sat', phase, isDeload, weeksLeft, peakType);
  if (flavor === 'boulder') {
    if (phase === 'peak') {
      // KG-A13: comp peakType swaps the Peak Saturday project session for a
      // comp-format simulation — unseen problems, timed rounds, limited
      // attempts, no beta rehearsal — instead of repeated project attempts
      // on a known line. Gated on peakType so trip/project peaks (still
      // projecting known problems toward a send) are byte-for-byte unchanged.
      // A comp Peak is never a deload week (only an 8-week trip or project
      // cycle has one, ADR-0024), so no volume-cut interaction to worry about.
      if (peakType === 'comp') {
        return {
          sessionId: 'sat-comp-sim-boulder',
          label: 'Boulder comp simulation (Peak)',
          energySystem: 'Strength / Power',
          exercises: [
            { kind: 'limit-boulder', name: 'Unseen problems — comp rounds', prescribed: '4–5 unseen (or long-unseen) problems · one round each, ~4 min limit · max 4–5 attempts per problem, no beta rehearsal · full rest between rounds', rpeRange: [8.5, 9.5], prescribedTarget: { value: 4, unit: 'problems' },
              howto: 'Climb each problem like a comp round: read it, then use your few attempts well. Rest fully between rounds. Stop the session when power output drops.' }
          ]
        };
      }
      return {
        sessionId: 'sat-proj-boulder',
        label: 'Project boulder session',
        energySystem: 'Strength / Power',
        exercises: [
          { kind: 'limit-boulder', name: 'Project attempts', prescribed: '1–3 hard problems · max 5 quality attempts each · 5+ min rest · stop when power drops', rpeRange: [9, 9.5], prescribedTarget: { value: 2, unit: 'problems' } },
          { kind: 'boulder', name: 'Flash/onsight attempts', prescribed: '3–5 problems at 1 grade below max · full rest between attempts', rpeRange: [8, 9], prescribedTarget: { value: 4, unit: 'problems' },
            howto: 'Pick problems you have not tried before, and go for the first try. Rest until fresh between attempts.' }
        ]
      };
    }
    if (phase === 'taper') {
      // KG-B13: prescribedTarget authored at full pre-cut volume (80) so
      // applyTaperVolume's single ×0.6 cut lands at the intended 50 min the
      // "45–60 min" text already argues for.
      return {
        sessionId: 'sat-volume-down',
        label: 'Low volume bouldering (Taper)',
        energySystem: 'Maintenance',
        exercises: [
          { kind: 'boulder', name: 'Fun submaximal bouldering', prescribed: '45–60 min at 2–3 grades below max · no projecting', rpeRange: [6, 7.5], prescribedTarget: { value: 80, unit: 'min' },
            howto: 'Easy, fun mileage well below max. No projecting — this is about staying sharp and fresh, not building fitness.' }
        ]
      };
    }
    if (phase === 'base') {
      // KG-B12: high-volume flash pyramid replaces the anaerobic-capacity 4×4
      // triples in Base — the triples' RPE 8.5–9.5 density work matches Build
      // intensity (ADR-0006 band boundaries), not a Base aerobic mesocycle.
      // energySystem 'Aerobic capacity' lets ADR-0009's Base volume ramp pick
      // this session up automatically; the triples remain Build-only below,
      // where the density-rest progression already lives.
      return {
        sessionId: 'sat-flash-pyramid',
        label: 'Flash pyramid (Base)',
        energySystem: 'Aerobic capacity',
        exercises: [
          { kind:'boulder', name: 'Flash pyramid', prescribed: '15–20 problems well below max · pyramid up and down through 2–3 grades · brief rest between problems', rpeRange: [6, 7.5], prescribedTarget: { value: 18, unit: 'problems' },
            howto: 'Climb a high volume of problems 2–3 grades below your flash level, pyramiding up and down through that grade band. Rest just enough to reset between problems — this is mileage and movement quality, not projecting. Stay comfortably hard throughout.' }
        ]
      };
    }
    // build — single-system session (ADR-0006): the capacity circuit is
    // the work; open-climb mileage is explicitly optional cool-down volume.
    const triplesRest = densityRest(weeksLeft) || '4 min';
    return {
      sessionId: 'sat-boulder-triples',
      label: 'Boulder triples + open climb',
      energySystem: 'Anaerobic capacity',
      exercises: [
        // KG-B7 / ADR-0006 addendum: grade corrected "1–2" → "2–3 grades below max" —
        // 1–2 below collapsed the intensity gap with dedicated limit bouldering,
        // losing the distinct power-endurance "engine" stimulus this format needs.
        { kind:'circuit', name: 'Boulder triples (4×4)', prescribed: `4 boulders · climbed back-to-back · ${triplesRest} rest · 3–4 sets · 2–3 grades below max`, rpeRange: [8.5, 9.5], prescribedTarget: { value: 4, unit: 'sets' } },
        { kind:'open-climb', name: 'Open climbing (technique)', prescribed: '30–45 min mileage on submax problems', rpeRange: [6, 7.5], optional: true, prescribedTarget: { value: 40, unit: 'min' } }
      ]
    };
  }
  // sport
  if (phase === 'base') {
    return {
      sessionId: 'sat-arc',
      label: 'ARC — aerobic base',
      energySystem: 'Aerobic base',
      exercises: [
        // KG-B8: "@ 60–70% effort" dropped — it contradicted both published ARC
        // intensity (10–40% of max) and this line's own RPE 4–6. RPE + "just
        // below pump" already carry ARC's easy-sustained-pump intent precisely.
        { kind:'arc', name: 'ARC (continuous easy climbing)', prescribed: '2 sets, just below pump · 10 min rest between sets · OR easy laps (90 min in a full week)', rpeRange: [4, 6], prescribedTarget: { value: 30, unit: 'min per set' } }
      ]
    };
  }
  if (phase === 'build') {
    // Band-1 anaerobic-capacity work; rest tightens 5s/week once inside the
    // final 4 weeks of the cycle (ADR-0006 density progression).
    const rest = densityRest(weeksLeft) || '4 min';
    return {
      sessionId: 'sat-4x4-build',
      label: '4×4 power-endurance (Build)',
      energySystem: 'Anaerobic capacity',
      exercises: [
        { kind: 'circuit', name: '4×4 circuits', prescribed: `4 routes/links back-to-back · ${rest} rest · 3 sets · at 50–60% redpoint`, rpeRange: [8.5, 9.5], prescribedTarget: { value: 3, unit: 'sets' } }
      ]
    };
  }
  if (phase === 'peak') {
    // KG-A13: comp peakType swaps the Peak Saturday redpoint session for a
    // lead-comp simulation — unseen route, brief preview only, single
    // attempt — instead of repeated redpoint goes on a known project. Gated
    // on peakType so trip/project peaks are byte-for-byte unchanged. A comp
    // Peak is never a deload week, so no volume-cut interaction here.
    if (peakType === 'comp') {
      return {
        sessionId: 'sat-comp-sim-sport',
        label: 'Lead comp simulation (Peak)',
        energySystem: 'Sport-specific',
        exercises: [
          { kind: 'route', name: 'Unseen routes — single-attempt simulation', prescribed: '2–3 unseen (or long-unseen) routes · brief preview only, no beta rehearsal · one redpoint-style attempt each · full rest between routes', rpeRange: [9, 9.5], prescribedTarget: { value: 2, unit: 'routes' } }
        ]
      };
    }
    return {
      sessionId: 'sat-redpoint-peak',
      label: 'Redpoint session (Peak)',
      energySystem: 'Sport-specific',
      exercises: [{ ...REDPOINT_EXERCISE }]
    };
  }
  // taper (and any other phase) — KG-B13: prescribedTarget authored at full
  // pre-cut volume (14) so applyTaperVolume's single ×0.6 cut lands at the
  // intended 8 routes the "6–10" text already argues for.
  return {
    sessionId: 'sat-route-mileage',
    label: 'Sport route mileage',
    energySystem: 'Aerobic power',
    exercises: [
      { kind:'route', name: 'Route mileage', prescribed: '6–10 routes 1–2 grades below redpoint, walking rest', rpeRange: [7, 8.5], prescribedTarget: { value: 14, unit: 'routes' },
        howto: 'Stay clearly below your limit, and walk around between routes to recover.' }
    ]
  };
}

// The two max tests every test session is built from. A result is matched to its
// benchmark by the exercise name (max-tests.js, and the save button in today.js).
const HANG_TEST = { kind:'test', edgeTest: true, name: 'Max 10s hang on 20mm edge', prescribed: 'find heaviest 10s hold (RPE 9.5 cap) · 3–5 min rest between attempts' };
const PULLUP_TEST = { kind:'test', name: '1RM weighted pull-up', prescribed: 'work up to 1 hard rep · 3–5 min rest between attempts' };

// ADR-0025: the test that opens a cycle can follow a break the app never saw, and the one that
// ends Base can be the first day back from one. So these two ask for a margin then. A max that
// reads a little low only makes the next loads lighter.
const HANG_TEST_WITH_MARGIN = { ...HANG_TEST, prescribed: `${HANG_TEST.prescribed} · after 10+ days without hangs, stop with a few seconds in reserve (RPE 8.5)` };
const PULLUP_TEST_WITH_MARGIN = { ...PULLUP_TEST, prescribed: `${PULLUP_TEST.prescribed} · after 10+ days without pull-ups, keep a rep in reserve (RPE 8.5)` };

const optionalTest = test => ({ ...test, name: `${test.name} (optional)`, optional: true });

// ADR-0014: every test page also asks for the hardest climbs since the last test, because the goal is a
// grade and no lift says that. It comes last, because results are matched by position.
const CLIMBS = { kind: 'climbs', name: 'Hardest climbs', prescribed: 'enter the grade of your hardest boulder and route since the last test · first test? take the last few months · the test saves without them too' };

// ADR-0012: post-goal retest slot — unconditional, in the out-of-cycle
// window immediately after the goal/comp day (goal day +1..+7). Maximum-
// validity measurement (tapered, peaked, zero further training cost since
// the cycle is over): max hang mandatory, pull-up 1RM optional (the athlete
// may not want a second max-effort test the same day). Feeds cycle N+1's
// starting benchmark and the end-of-cycle review checklist.
function buildPostGoalRetestSession() {
  return {
    sessionId: 'post-goal-retest',
    label: 'Post-goal retest',
    energySystem: 'Test',
    isRetest: true,
    exercises: [{ ...HANG_TEST }, optionalTest(PULLUP_TEST), { ...CLIMBS }]
  };
}

// Retest replaces Mon main on retest deload weeks.
function buildRetestSession() {
  return {
    sessionId: 'mon-retest',
    label: 'Re-test benchmarks',
    energySystem: 'Test',
    isRetest: true,
    exercises: [
      { ...HANG_TEST_WITH_MARGIN },
      { ...PULLUP_TEST_WITH_MARGIN },
      { kind:'test', name: 'Max boulder grade today', prescribed: 'hardest send in 60 min · RPE · grade below' },
      { kind:'test', edgeTest: true, name: '(optional) Forearm repeater test', prescribed: '7/3 to failure on 20mm @ BW', optional: true },
      { ...CLIMBS }
    ]
  };
}

// ============== Tuesday skill drills (KG-A9 + addendum) ==============
// Catalog lives in js/drills.js (shared with js/warmup.js's Thu/Sat warm-up
// picker); imported above, re-exported below for callers that still import
// SKILL_DRILLS from this module.

// Light / rest / optional templates
const LIGHT_DAY = {
  sessionId: 'light',
  label: 'Light: mobility or skill drills',
  energySystem: '—',
  exercises: [
    { kind:'mobility', name: '15–20 min mobility', prescribed: 'shoulders, hips, wrists' },
    { kind:'skill', name: 'Skill drill (optional, no fingers)', prescribed: 'the drill of these two weeks, or another one', drills: SKILL_DRILLS, usesDrill: true, optional: true },
    // KG-A7: 2x/week antagonist/shoulder dosing — a short ~10-min version here,
    // distinct from Monday's full block, so the block never disappears entirely.
    { kind: 'antagonist-block', name: 'Short antagonist/shoulder block', items: TUE_ANTAGONIST_BLOCK }
  ]
};

const RECOVERY_BASICS = [
  'Sleep 8h target',
  'Hydration + protein with each meal',
  'Optional 20–30 min easy walk / bike / swim',
  '5–10 min mobility (hips, shoulders, wrists)'
];
const REST_DAY = {
  sessionId: 'rest',
  label: 'Rest day',
  energySystem: '—',
  isRest: true,
  recoveryChecklist: [...RECOVERY_BASICS, 'No hard hangs, no climbing', 'Light no-hangs, as on every day']
};
// ADR-0007: the day before the goal is a full rest, light no-hangs included.
const PRE_GOAL_REST_DAY = {
  ...REST_DAY,
  sessionId: 'rest-pre-goal',
  label: 'Full rest — goal day tomorrow',
  recoveryChecklist: [...RECOVERY_BASICS, 'No hangboard, no climbing']
};
// ADR-0028: the comp is the day's climbing, so the plan adds nothing to it.
const GOAL_DAY = {
  sessionId: 'goal-day',
  label: 'Goal day',
  exercises: [],
  goalNote: 'No training today. Afterwards, note below how it went.'
};
// ADR-0028: two days before a comp on a Monday or a Wednesday. A light day, without its strength block.
const LAST_LIGHT_DAY = {
  ...LIGHT_DAY,
  exercises: LIGHT_DAY.exercises.filter(ex => ex.kind !== 'antagonist-block')
};

// ============== Deload volume cut (Lattice-style) ==============
// Lattice's published deload rule: "drop volume 40–60%, keep intensity."
// We apply this by halving prescribedSets (min 1) on loaded exercises, and
// annotating prescribed-text-only exercises with a "drop a set" note.
// Intensity (kg %) is NOT scaled — see docs/adr/0003-deload-as-volume-cut.md.
const DELOAD_VOLUME_MULTIPLIER = 0.6; // keep 60% of sets

// Gym-ready spec (docs/specs/gym-ready-prescription-format-spec.md §5): scale a
// climbing-kind exercise's concrete prescribedTarget the same way prescribedSets
// is cut, producing a real integer instead of a vague "drop ~40%" note. Count
// units floor to a whole number (min 1); minutes ('min', 'min per set') round to
// the nearest 5. mult defaults to the deload cut but is parameterized so ADR-0015's
// readiness "Lighter" scaling (×0.85) can reuse the same downward rounding
// convention.
function scaleTarget(target, mult = DELOAD_VOLUME_MULTIPLIER) {
  if (!target) return target;
  if (target.unit.startsWith('min')) {
    const scaled = Math.max(5, Math.round((target.value * mult) / 5) * 5);
    return { value: scaled, unit: target.unit };
  }
  return { value: Math.max(1, Math.floor(target.value * mult)), unit: target.unit };
}

function applyDeloadVolume(session) {
  if (!session?.exercises) return session;
  const out = { ...session, exercises: session.exercises.map(applyDeloadToExercise) };
  out.deloadNote = 'Deload week — volume cut ~40%, intensity held.';
  return out;
}

function applyDeloadToExercise(ex) {
  if (!ex) return ex;
  const next = { ...ex };
  if (typeof next.prescribedSets === 'number' && next.prescribedSets > 1) {
    next.prescribedSets = Math.max(1, Math.floor(next.prescribedSets * DELOAD_VOLUME_MULTIPLIER));
  }
  if (next.prescribedTarget) {
    next.originalTarget = next.prescribedTarget;
    next.prescribedTarget = scaleTarget(next.prescribedTarget);
  }
  if (next.kind === 'antagonist-block' && Array.isArray(next.items)) {
    next.items = next.items.map(i => ({ ...i, prescribed: appendDeloadNote(i.prescribed) }));
  }
  // Climbing-kind exercises now show the concrete scaled prescribedTarget
  // instead — appending the vague "drop ~40% volume" suffix to their text
  // would restate the same information less precisely.
  if (typeof next.prescribed === 'string' && !next.prescribedTarget) next.prescribed = appendDeloadNote(next.prescribed.replace(CORE_PROGRESS, ''));
  if (next.sets) next.sets += ` · Deload: ${next.prescribedSets} instead of ${ex.prescribedSets}`;
  return next;
}

function appendDeloadNote(text) {
  if (!text) return text;
  if (/deload/i.test(text)) return text;
  return text + ' · Deload: drop ~40% volume';
}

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

// ============== Base aerobic volume ramp (ADR-0009) ==============
// Verified base-phase shape (research § Base): ramp volume across the hard
// weeks of an aerobic mesocycle, then a recovery microcycle halves it. The
// existing deload cut IS that recovery step, so the ramp applies only to hard
// Base weeks (not deload, retest or forced-cut) and always scales the unramped
// template.
const BASE_RAMP_PER_WEEK = 0.10;
const BASE_RAMP_CAP = 1.30;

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

// Upward counterpart of scaleTarget: counts round to nearest whole (min 1),
// minutes round to the nearest 5.
function scaleTargetUp(target, mult) {
  if (!target) return target;
  if (target.unit.startsWith('min')) {
    return { value: Math.max(5, Math.round((target.value * mult) / 5) * 5), unit: target.unit };
  }
  return { value: Math.max(1, Math.round(target.value * mult)), unit: target.unit };
}

function applyBaseVolumeRamp(session, pos, overrides) {
  if (!session?.exercises || pos == null || pos <= 1) return session;
  // Aerobic sessions only (route pyramid, ARC, and — since KG-B12 closed —
  // the Base boulder-Saturday flash pyramid). Anaerobic Base sessions are
  // deliberately excluded; the energySystem gate picks up KG-B12's flash
  // pyramid automatically since it's labelled 'Aerobic capacity'.
  if (!/^aerobic/i.test(session.energySystem || '')) return session;
  const mult = Math.min(BASE_RAMP_CAP, 1 + BASE_RAMP_PER_WEEK * (pos - 1));
  if (mult <= 1) return session;
  // With a sore finger the volume waits like the loads do (ADR-0014).
  const sore = overrides?.sore;
  if (sore) return { ...session, rampNote: `Base hard week ${pos}, but no more volume than in the first: ${overrides.checkedToday ? 'your finger was checked today.' : sore === 'sore' ? 'your check-in was with pain.' : NO_ANSWER}` };
  const out = {
    ...session,
    exercises: session.exercises.map(ex => {
      if (!ex || ex.optional || !ex.prescribedTarget) return ex;
      // rampedFrom, not originalTarget — the views render originalTarget as a
      // struck-through "Reduced target"; a ramp is the opposite direction.
      return { ...ex, rampedFrom: ex.prescribedTarget, prescribedTarget: scaleTargetUp(ex.prescribedTarget, mult) };
    })
  };
  // No percentage: the rounded targets don't have the same one. "Planned", because a Lighter day can end up below.
  out.rampNote = `Base hard week ${pos} — more aerobic volume planned than in the first.`;
  return out;
}

// ADR-0007: the taper is a step volume cut with intensity held — the same
// mechanics as a deload week, but labelled as the taper so the athlete knows
// this is sharpening, not recovery. Loads stay near peak (see HANGBOARD.taper).
// The "cut volume, hold intensity" lever, shared by the taper cut (ADR-0007)
// and the finger-density guard (ADR-0016). Unlike applyDeloadToExercise it adds
// nothing to the prescription TEXT — both callers scale concrete numbers only.
function cutExerciseVolume(ex) {
  if (!ex) return ex;
  const next = { ...ex };
  if (typeof next.prescribedSets === 'number' && next.prescribedSets > 1) {
    next.prescribedSets = Math.max(1, Math.floor(next.prescribedSets * DELOAD_VOLUME_MULTIPLIER));
  }
  if (next.prescribedTarget) {
    next.originalTarget = next.prescribedTarget;
    next.prescribedTarget = scaleTarget(next.prescribedTarget);
  }
  if (next.prescribed) next.prescribed = next.prescribed.replace(CORE_PROGRESS, '');
  return next;
}

function applyTaperVolume(session) {
  if (!session?.exercises) return session;
  const out = { ...session, exercises: session.exercises.map(cutExerciseVolume) };
  out.taperNote = 'Taper — volume cut, intensity held. Short, crisp, stop fresh.';
  return out;
}

// ============== Readiness gating for climbing sessions (ADR-0015) ==============
// Extends the readiness signal (already modulating hangboard/pullup kg via
// Loads.resolveEffective) to climbing (non-kg) kinds, which previously got
// zero same-day modulation despite carrying the highest injury/overreach
// exposure. Downward-only, matching ADR-0009's asymmetric posture (Push is a
// no-op for climbing here — controlled upward progression already belongs
// to the kg-side progression engine). Both constants are app conventions,
// unvalidated (KG-C7 posture) — they inherit the readiness multiplier's
// existing convention status rather than adding new ones.
const READINESS_LIGHTER_MULTIPLIER = 0.85;
const READINESS_RPE_CAP = 8.5;
const READINESS_RPE_CAP_NOTE = 'today: stay ≤8.5, stop at first quality drop';
const CLIMBING_KINDS = new Set(['boulder', 'route', 'circuit', 'arc', 'open-climb', 'limit-boulder', 'campus']);

// Scales climbing-kind prescribedTarget ×0.85 (deload's rounding rules) and
// caps the rpeRange of any climbing exercise at 8.5, with a note —
// campus/limit-boulder are the kinds this actually catches (their sport-
// climbing-kind siblings don't run that hot outside Peak/PE work). Hangboard/
// pullup are untouched here; their readiness modulation is already the
// existing kg-side readinessMultiplier in Loads.resolveEffective.
//
// Volume is cut once (ADR-0015 addendum 2026-08-05): a target some volume cut has
// already lowered carries originalTarget and is left alone, because both cuts
// round down (limit boulders went 4 → 2 → 1). The Base ramp stamps rampedFrom,
// which is not a cut, so a ramped target still scales.
function applyReadinessLighter(session, { tweakReturn, restOffered }, benchmarks) {
  if (!session?.exercises) return session;
  const out = {
    ...session,
    exercises: session.exercises.map(ex => {
      if (!ex || !CLIMBING_KINDS.has(ex.kind)) return ex;
      const next = { ...ex };
      if (next.prescribedTarget && !next.originalTarget) {
        next.readinessScaledFrom = next.prescribedTarget;
        next.prescribedTarget = scaleTarget(next.prescribedTarget, READINESS_LIGHTER_MULTIPLIER);
      }
      if (Array.isArray(next.rpeRange) && next.rpeRange[1] > READINESS_RPE_CAP) {
        next.rpeRange = next.rpeRange.map(rpe => Math.min(rpe, READINESS_RPE_CAP));
        next.readinessCapNote = READINESS_RPE_CAP_NOTE;
        next.howto = next.howto?.replace(UNTIL_YOU_FALL, '');
      }
      return next;
    })
  };
  // The note names only what changes on this page: a Monday has loads and mostly no climbing,
  // a Saturday the other way round. A finger-tweak return is about to switch two things off.
  const goesOff = ex => tweakReturn && (isThursdayHang(ex) || ex.kind === 'campus');
  const some = test => out.exercises.some(ex => ex && !goesOff(ex) && test(ex));
  // Without a saved max there is no suggested load (ADR-0013).
  const isLoaded = ex => ex.loadPctRange || ex.pctRange, isSuggested = ex => isLoaded(ex) && (!benchmarks || !!Loads.prescribeLoadKg(ex, benchmarks));
  const scaled = [
    some(isSuggested) && 'suggested loads',
    some(ex => ex.readinessScaledFrom) && 'climbing targets'
  ].filter(Boolean).join(' and ');
  const changes = [
    scaled && `${scaled} ×0.85`,
    some(isLoaded) && !some(isSuggested) && 'loads lighter than usual',
    some(ex => ex.readinessCapNote) && 'no climbing above RPE 8.5'
  ].filter(Boolean).join(', ');
  out.readinessNote = lighterNote(restOffered, changes || 'the volume is cut already, so nothing more changes');
  return out;
}

// Asked to rest, the page has no loads until the planned session is kept.
const lighterNote = (restOffered, changes) => `Readiness: ${restOffered ? 'rest suggested. If you train anyway:' : 'lighter —'} ${changes}.`;

// The single adopted substitution: Peak-Thursday sport-flavor 30/30 lactic
// (RPE 9.5–10) swaps to the 60/60 threshold template on a Lighter day —
// phase-clean by ADR-0006's own taxonomy (band-1 is legal wherever band-2
// is), and it reuses an already-designed session rather than inventing
// content. The shared SIXTY_SIXTY_EXERCISE constant (ADR-0010) means this
// is byte-identical to whatever Build would prescribe that week.
function lacticSwapped(session, env) {
  const logged = env.overrides?.logged;
  return session.sessionId === 'thu-3030-lactic'
    && (logged ? logged[0]?.name === SIXTY_SIXTY_EXERCISE.name : isLighter(env));
}

function applyPeakLacticSwap(session, { restOffered, readinessLabel }) {
  // Once logged they stay, whatever the check-in says next.
  const isLighterNow = isLighter({ overrides: { readinessLabel } }), instead = '60/60 threshold intervals instead of the 30/30';
  const swapped = {
    sessionId: session.sessionId,
    label: '60/60 threshold intervals (instead of 30/30)',
    energySystem: 'Aerobic power',
    exercises: [{ ...SIXTY_SIXTY_EXERCISE }],
    readinessNote: isLighterNow ? lighterNote(restOffered, instead) : `${instead}, because you logged them.`
  };
  // A cut was made on the 30/30 that is gone now, so make it here: an accepted early cut
  // (ADR-0014), or the recovery week that an 8-week trip or project cycle has in Peak (ADR-0024).
  return session.deloadNote ? { ...applyDeloadVolume(swapped), deloadNote: session.deloadNote } : swapped;
}

// ============== Weekly finger-density guard (ADR-0016) ==============
// ADR-0006 wrote itself a "≥72h between high-intensity power sessions"
// guardrail that no code ever checked. On the fixed Mon/Thu/Sat skeleton
// ≥72h between THREE hard days is arithmetically impossible — Mon→Thu is 72h,
// but Thu→Sat and Sat→Mon are both 48h — so the rule was structurally
// unmeetable and silently ignored rather than reconciled.
//
// Saturday is the unique slot whose gaps are 48h on BOTH sides, so it is the
// one that gives: when Saturday would be the week's THIRD near-maximal finger
// day, cut its VOLUME and hold its intensity. The enforced invariant is about
// FULL-VOLUME exposure, not RPE count — Saturday stays a high-RPE day, but
// only Mon + Thu (a real 72h apart) carry full-volume maximal work. ADR-0006's
// literal "≥72h between all high-intensity sessions" is unsatisfiable on this
// skeleton and is therefore REPLACED by that rule, not met.
//
// Volume-not-intensity is deliberate and matches ADR-0003/0007: the athlete
// keeps the max-recruitment / goal-simulation stimulus (which needs the high
// RPE) at a lower cumulative finger load. In Peak that is also textbook
// peaking — fewer, higher-quality goes rather than a softer session.
//
// Detection reads the actually-built sessions rather than a hardcoded list of
// week shapes, so it keeps working if a template's RPE, flavor split or
// sessionId later changes (same reasoning as KG-A10's phase/flavor/slot gate).
const NEAR_MAX_RPE = 9;
const NEAR_MAX_KINDS = new Set(['hangboard', 'limit-boulder', 'campus', 'boulder', 'route', 'circuit']);
const MAX_NEAR_MAX_DAYS_PER_WEEK = 2;

function isNearMaxDay(session) {
  return !!session?.exercises?.some(ex => ex
    && NEAR_MAX_KINDS.has(ex.kind)
    && Array.isArray(ex.rpeRange) && ex.rpeRange[1] >= NEAR_MAX_RPE);
}

// How many of this week's three main days are near-maximal, given the Saturday
// session under evaluation. Mon/Thu are rebuilt from the same env the pipeline
// already resolved — these are plain builders, not prescribeForContext, so
// there is no pipeline recursion. Deload is passed as false by construction:
// the guard's own firing condition excludes deload weeks.
function weekNearMaxDays(env, satSession) {
  const mon = buildMonHangboard(env.phase, false, env.focus);
  const thu = withThursdayHang(buildThuMain(env.phase, env.thuFlavor, false, env.weeksLeft, env.ctx.peakType), env);
  return [mon, thu, satSession].filter(isNearMaxDay).length;
}

function applyDensityGuard(session) {
  if (!session?.exercises) return session;
  const out = { ...session, exercises: session.exercises.map(cutExerciseVolume) };
  out.densityNote = 'The plan\'s third hard finger day this week — volume cut, intensity held, so only Mon/Thu (72h apart) carry full-volume maximal work (ADR-0016).';
  return out;
}

// ============== Start-of-cycle strength test (ADR-0025) ==============
// Week 1's Monday measures both maxes, so a cycle's loads start from what the athlete can
// hold now, not from last cycle's numbers or a guess typed into the wizard. It replaces
// the hangs and pull-ups of an ordinary Base Monday and leaves the core and S&C work.
//
// One test between cycles, not two: a lift tested in the two weeks before that Monday
// (the post-goal retest, usually) is still fresh and is not tested again.

// Was this Monday, Thursday or Saturday swapped for a light day (ADR-0015)? Not if there are
// numbers on it: the app used to store the swap over a session that was already logged.
const wasLightDay = day => day?.sessionId === 'readiness-rest-swap' && !(day.exercises || []).some(ex => hasNumber(ex?.actual));
// The lift that this exercise tests, on or off, or null.
const testLift = ex => (ex?.kind === 'test' || isOff(ex) ? liftOf({ ...ex, kind: 'test' }) : null);
// The tests of the page this day was logged on. Every other Monday ends with the S&C block, and what
// comes after that was logged on another device, in another session (ADR-0029).
const testsOn = day => {
  const list = day?.exercises || [], end = list.findIndex(ex => ex?.kind === 'antagonist-block');
  return list.slice(0, end < 0 ? list.length : end).map(testLift).filter(Boolean);
};

// Is a finger or elbow sore on that day? 'sore' by its own check-in, or because of a red flag that still has to
// be checked, or was checked that day (ADR-0017). 'unanswered' if it has none and was sore before: the loads
// wait for an answer, too (ADR-0014). Ahead of today the plan counts.
function sorenessOn(dateISO, { plan, benchmarks, todayISO }) {
  const own = checkIn(plan?.days?.[dateISO]);
  if (own === 'flare' || flaggedOn(benchmarks, dateISO) || checkedOn(benchmarks, dateISO)) return 'sore';
  return !own && todayISO && dateISO <= todayISO && wasSoreBefore(dateISO, { plan, benchmarks }) ? 'unanswered' : null;
}
// Was the last answer before that day with pain, and no max hang tested since?
function wasSoreBefore(dateISO, { plan, benchmarks }) {
  const before = Object.entries(plan?.days || {}).filter(([iso]) => iso < dateISO).sort(([a], [b]) => a.localeCompare(b));
  return isSoreOn(before, dateISO, lastTested(benchmarks, 'maxHang20mm', dateISO));
}

// What this Monday tests: 'full' (both lifts), 'hang' (the pull-up is optional), 'pullup', or null
// for an ordinary Monday. 'sore' and 'unanswered' are ordinary Mondays too, but would have been a test.
// todayISO is the real date. Without it the answer is the plan as scheduled, which has
// the test in week 1 and nowhere else.
function cycleTestFor({ plan, start, ctx, benchmarks, dateISO, todayISO, tweakReturn }) {
  if (ctx?.slot !== 'mon-main' || ctx.weekIdx > 2) return null;

  // Two weeks before the cycle, not before this Monday: week 2 must not ask for a test
  // that week 1 didn't need. Counted up to the day before, so saving a result does not
  // swap the page under it.
  const first = ctx.weekIdx === 2 ? plan.days?.[start] : null;
  const lifts = (first?.exercises || []).filter(ex => liftOf(ex) || testLift(ex)), tests = lifts.filter(testLift);
  const wasTested = lift => tests.some(ex => testLift(ex) === lift && !isOff(ex) && wasDone(first, ex));
  const fresh = lift => wasTested(lift)
    || (lastTested(benchmarks, lift, addDays(dateISO, -1)) ?? '') >= addDays(start, -TEST_FRESH_DAYS);
  const withHang = fresh('pullup1RM') ? 'hang' : 'full'; // the same exercises in the same places

  // Logged work is matched to the session by position, so a day with something on it
  // stays what it was logged as, whatever has been tested or started since.
  const day = plan.days?.[dateISO], trained = wasTrained(day), logged = trained ? testsOn(day) : [];
  if (logged.includes('maxHang20mm') || (trained && day.sessionId === 'mon-cycle-test')) return withHang;
  if (logged.includes('pullup1RM')) return 'pullup';

  if (tweakReturn) return null; // it is a max hang (ADR-0017)
  if (testedLastMonday(plan, dateISO, 'mon-cycle-test')) return null;
  // The end-of-Base retest is next Monday and measures the same two lifts.
  if (buildPhasePattern(ctx.cycleWeeks, ctx.peakType)[ctx.weekIdx].retest) return null;

  // Week 2 only takes over a test that week 1 did not get: a missed, swapped or sore
  // Monday, one where only the other work was done, or a start that was already in the
  // past, which is routine for a plan worked back from a comp date. It stops there, so not
  // logging can never mean a max test every week.
  if (ctx.weekIdx === 2) {
    if (!todayISO || todayISO <= start) return null;
    // Pain and a light day only put off what was not tested by then, and what was off when the
    // day was completed was not. Pain on the days before did, too, if that Monday has no test on
    // it: an answer without pain can come after the session. But a finger-tweak return is its own
    // reason for that. Otherwise a test page is done with one of its two tests, and an ordinary
    // Monday with either lift.
    const completed = first?.status === 'completed';
    const hadToWait = !tests.length && !armedOn(benchmarks, start) && wasSoreBefore(start, { plan, benchmarks });
    const isPutOff = sorenessOn(start, { plan, benchmarks, todayISO }) === 'sore' || hadToWait || wasLightDay(first) || (completed && tests.some(isOff));
    if (!isPutOff && (completed || (tests.length ? tests : lifts).some(ex => wasDone(first, ex)))) return null;
  }

  const due = !fresh('maxHang20mm') ? withHang : !fresh('pullup1RM') ? 'pullup' : null;
  // On a sore finger or elbow the usual Monday holds its loads. A max test would not.
  return (due && sorenessOn(dateISO, { plan, benchmarks, todayISO })) || (trained ? null : due);
}

// Why the retest is off on the Monday of a retest week, or null if it is on. Off means
// the usual Monday of a recovery week.
//   'done'   — it was already done the Monday before (ADR-0028)
//   'sore', 'unanswered' — pain, as for the test that opens a cycle: a max test is the
//              opposite of holding the load (ADR-0025)
//   'logged' — the day already holds work from a usual Monday
function retestOff({ plan, ctx, dateISO, benchmarks, todayISO }) {
  if (!ctx?.retest || ctx.slot !== 'mon-main') return null;
  // Logged work is matched to the session by position, so a day with something on it
  // stays what it was logged as.
  const day = plan?.days?.[dateISO], trained = wasTrained(day);
  if (trained && (day.sessionId === 'mon-retest' || testsOn(day).length)) return null;
  if (testedLastMonday(plan, dateISO, 'mon-retest')) return 'done';
  return sorenessOn(dateISO, { plan, benchmarks, todayISO }) || (trained ? 'logged' : null);
}

// Is it the light Base Monday then, whatever phase the week is in? With pain it is: the retest of an
// 8-week trip or project plan is in Peak (ADR-0024), whose own Monday goes close to the limit
// (ADR-0025). Hangs that were done decide first, and a light page with something logged stays.
function isLightRetestMonday(ctx, overrides) {
  if (!ctx.retest) return false;
  const hang = doneOf(overrides, 'hangboard');
  return hang ? hang.name !== HANGBOARD.peak.name
    : !!overrides?.sore || overrides?.logged?.[0]?.name === BASE_REPEATERS.name;
}

// A plan worked back from a comp date can have moved a week since its last test Monday
// (ADR-0028), and then that Monday comes round again. Was this test done the Monday before?
// Read off the logged day: a result counts even if it was never saved as a benchmark.
function testedLastMonday(plan, dateISO, sessionId) {
  const day = plan?.days?.[addDays(dateISO, -7)];
  return !!Program.goalDateOf(plan?.settings) && day?.sessionId === sessionId
    && (day.exercises || []).some(ex => liftOf(ex) && wasDone(day, ex));
}

// Holds the place of an exercise that is off, because results are matched by position.
const switchedOff = (name, prescribed) => ({ kind: 'switched-off', name: `${name} — off`, prescribed });

// The retest after the goal is on offer for a week, but a lift is tested once: another max hang on the next
// day only costs the fingers (IB-199). lastTest: { lift: the day it was tested since the goal }, without one
// that was tested on this very day, or whose max was taken out in Profile.
function applyRetested(session, { lastTest, logged }) {
  const exercises = session.exercises.map(ex => {
    const lift = liftOf(ex), day = lastTest?.[lift];
    if (!day || logged?.some(done => liftOf(done) === lift && actualHasResult(done.actual))) return ex;
    return switchedOff(ex.name, `Already tested on ${new Date(`${day}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long' })}. To correct the result, open that day`);
  });
  return { ...session, exercises };
}

// Pain that a test itself brought on is often logged before its result, and takes the fields away.
const ALREADY_DONE = 'Already done? Clear the pain check-in (0, no tick), enter the result, then log the pain again.';
const NO_ANSWER = 'the last pain check-in before this day was with pain, and this day has none yet.';
const ANSWER_FIRST = 'Answer the pain question first. With 0–2 and no tick, you can test.';
// Why a test is off on a sore day.
const whyNoTest = ({ checkedToday }) => (checkedToday ? 'because your finger has only just been checked' : 'because of your pain check-in');

// Was it done, going by what is stored of it? What was marked as completed counts, except what was
// already off by that time.
const isDoneOn = ({ completed }, stored) => (completed ? !isOff(stored) : actualHasResult(stored?.actual));

// "Limit Bouldering + Campus" would promise what the session no longer has.
function labelWithoutOff(label, exercises) {
  const has = kind => exercises.some(ex => ex.kind === kind);
  if (!has('campus')) label = label.replace(' + Campus', '');
  return has('hangboard') ? label : label.replace(THURSDAY_HANG_LABEL, '').replace(/^Hangboard/, 'Pull-ups');
}

// Pain on a test page that has to stay: something is logged on it, or it is the one after a goal.
// The tests without a result go off then (ADR-0025).
function applySoreDay(session, overrides) {
  const goesOff = (ex, i) => ex.kind === 'test' && !isDoneOn(overrides, overrides.logged?.[i]);
  if (!session.exercises.some(goesOff)) return session;
  const isSore = overrides.sore === 'sore', why = whyNoTest(overrides);
  return {
    ...session,
    exercises: session.exercises.map((ex, i) => (goesOff(ex, i) ? switchedOff(ex.name, isSore ? `Off today, ${why}` : 'Off until the pain question is answered') : ex)),
    testNote: `The max tests without a result are off${isSore ? ` today, ${why}.${overrides.checkedToday ? '' : ` ${ALREADY_DONE}`}` : `: ${NO_ANSWER} ${ANSWER_FIRST}`}`
  };
}

function applyCycleTest(session, overrides) {
  const { cycleTest: which, logged, tweakReturn, checkedToday } = overrides;
  if (which === 'sore' || which === 'unanswered') {
    // Once something is logged the day stays the usual Monday, so no test comes back. During a
    // finger-tweak return the hang test doesn't either.
    const [why, how] = which === 'sore'
      ? [`today, ${whyNoTest(overrides)}.`, checkedToday ? '' : tweakReturn ? ALREADY_DONE.replace('Already', 'Pull-up test already') : ALREADY_DONE]
      : [`yet: ${NO_ANSWER}`, tweakReturn ? ANSWER_FIRST.replace('test.', 'test your pull-up.') : ANSWER_FIRST];
    return { ...session, testNote: `No strength test ${why}${logged || !how ? '' : ` ${how}`}` };
  }
  const flags = { isRetest: true, cycleStart: true };
  if (which === 'pullup') {
    // The hangs keep their session id and places, so their loads carry on as usual.
    return {
      ...session, ...flags,
      label: session.label.replace('S&C', 'pull-up test'),
      exercises: [...session.exercises.map(ex => ex.kind === 'pullup' ? { ...PULLUP_TEST_WITH_MARGIN } : ex), { ...CLIMBS }],
      testNote: `Strength test: pull-ups only, because you tested your max hang in the last two weeks. Log your max, then tap "Save as Benchmark" to set this cycle's pull-up loads.`
    };
  }
  // A max is not scaled for readiness, so a Lighter note would claim what didn't happen.
  const { readinessNote, ...rest } = session, isHangOnly = which === 'hang';
  return {
    ...rest, ...flags,
    sessionId: 'mon-cycle-test',
    label: 'Strength test + S&C',
    energySystem: 'Test',
    exercises: [{ ...HANG_TEST_WITH_MARGIN }, isHangOnly ? optionalTest(PULLUP_TEST_WITH_MARGIN) : { ...PULLUP_TEST_WITH_MARGIN }, ...session.exercises.filter(ex => !liftOf(ex)), { ...CLIMBS }],
    testNote: `Strength test: log your ${isHangOnly ? 'max hang' : 'maxes'}, then tap "Save as Benchmark" to set this cycle's loads. ${isHangOnly ? 'The pull-up is optional, because you tested your pull-up in the last two weeks. ' : ''}Check your bodyweight in Profile first.`
  };
}

// ============== A dynamic problem instead of campus (ADR-0001 addendum) ==============
// A bouldering plan builds up to campus on Build Mondays and has it in both Peak weeks. In the other
// plans it came about once a cycle, without a build-up: too little to train power, but a load on the
// fingers. They start a limit-bouldering Thursday with a dynamic problem instead. An app convention,
// unvalidated.
const DYNAMIC_PROBLEM = 'make the first one dynamic, on big holds with a good landing';
// A Peak Thursday from before that keeps campus, because results are matched by index.
const hadCampus = logged => !!logged?.some(ex => /^Campus board/.test(ex.name));

// Was the last pain answer in the week up to that day a sore one? Without an answer of its own the day
// counts as sore then: the page opens before the check-in.
function hadPainLately(plan, dateISO) {
  const last = Object.keys(plan?.days ?? {}).filter(iso => iso <= dateISO && iso >= addDays(dateISO, -7) && checkIn(plan.days[iso])).sort().at(-1);
  return !!last && checkIn(plan.days[last]) === 'flare';
}

function applyDynamicProblem(session, env) {
  const { sore, painLately, tweakReturn, forceVolumeCut } = env.overrides ?? {};
  // Catching a hold is a jolt for the finger. And a day with less volume may have only one sequence.
  const isDynamic = !(sore || painLately || tweakReturn || env.deload || forceVolumeCut || isLighter(env));
  return {
    ...session,
    sessionId: session.sessionId.replace('-campus', '-peak'),
    label: session.label.replace(' + Campus', ''),
    exercises: session.exercises.filter(ex => ex.kind !== 'campus')
      .map(ex => (ex.kind === 'limit-boulder' && isDynamic ? { ...ex, prescribed: `${DYNAMIC_PROBLEM} · ${ex.prescribed}` } : ex))
  };
}

// ============== Finger-tweak return (ADR-0017) ==============
// While a declared finger-tweak return is running, take load off the finger with GRIP
// and INTENSITY and leave VOLUME alone. That is the reverse of every cut above, on
// purpose: return-from-tweak.md §2 finds no evidence for how much volume to cut after a
// tweak, while an open-hand grip taking load off the A2 pulley is the one validated
// mechanism in that guide. The intensity half is a ceiling on the kg (loads.js); this
// half reshapes the session.
//
// Campus is switched off, which honours the "skip on any finger tweak" gate that its
// prescription has always carried as text nothing checked. So are the edge tests: a
// 10s max hang is 100% of max, which would contradict the ceiling outright. And so is the
// second hard fingerboard day: one is enough for a sore finger (ADR-0026). All of them keep
// their place in the list, because logged actuals and notes are matched by index. One that
// has a result already stays on the page, so that the result does, and can be saved.
//
// Climbing is not reduced: nothing supports a number, and the athlete controls it
// anyway. The note says so rather than letting the session look adjusted. It speaks
// only for this pass, because a deload or a Lighter day may have cut the same session.
//
// openHand: the first stage. After it (IB-045) the hangs have their usual grips and sets again,
// still under the ceiling, and all the rest stays off.
const TWEAK_RETURN_GRIP = 'open-hand';

function applyTweakReturn(session, { logged, sore, completed, isRedDay, openHand }) {
  const off = (name, then = '') => switchedOff(name, `Off during your finger-tweak return${then}`);
  const exercises = session.exercises.map((ex, i) => {
    const hasResult = actualHasResult(logged?.[i]?.actual);
    if (isThursdayHang(ex) && !hasResult) return off(ex.name, ' · one hard hang day a week until it has finished');
    if (ex.kind === 'hangboard') {
      // The text must not contradict the note: no adding kg past the cap, no going back to 20mm from
      // the big holds that the guide begins with, and no crimping yet.
      const capped = { ...ex, hang: `${ex.hang} or bigger`, betweenSets: null };
      if (!openHand) return capped;
      // Repeaters count their sets per grip, and one grip now does both grips' sets.
      const isPerGrip = ex.sets.startsWith(REPEATER_SETS_TWO_GRIPS), prescribedSets = ex.prescribedSets * (isPerGrip ? 2 : 1);
      return { ...capped, grip: TWEAK_RETURN_GRIP, sets: isPerGrip ? `${prescribedSets} sets, all open-hand` : ex.sets, prescribedSets };
    }
    if (hasResult) return ex;
    if (ex.kind === 'campus') return off('Campus board');
    if (ex.edgeTest) return off(ex.optional ? 'Forearm repeater test' : 'Max-hang test', ' · retest once it has finished · your saved max stands until then');
    return ex;
  });
  const has = kind => exercises.some(ex => ex.kind === kind);
  let tweakNote = null;
  if (has('hangboard')) {
    const how = openHand ? 'hang open-handed, and stay under the cap even if it feels easy.'
      : 'half-crimp is back. Still stay under the cap even if it feels easy, and hang open-handed if crimping hurts.';
    tweakNote = isRedDay ? 'Finger-tweak return — skip the hangs today, because of your pain check-in.'
      : `Finger-tweak return — ${how} It doesn't cut your sets, so stop early if the finger gets sore.`;
  } else if (session.isRetest) {
    // The boulder test is off with pain, and done with a result or a day marked as completed.
    const isBoulderToCome = !sore && !completed
      && exercises.some((ex, i) => ex.kind === 'test' && !ex.edgeTest && !liftOf(ex) && !actualHasResult(logged?.[i]?.actual));
    tweakNote = 'Finger-tweak return — hang tests are off.'
      + (isBoulderToCome ? " It doesn't scale down the boulder test: stay open-handed, and skip hard crimps and dynamic moves." : '');
  } else if (exercises.some(ex => CLIMBING_KINDS.has(ex.kind))) {
    tweakNote = "Finger-tweak return — it doesn't scale down your climbing. Stay open-handed, skip hard crimps and dynamic moves, and stop early if the finger gets sore.";
  }
  return tweakNote ? { ...session, label: labelWithoutOff(session.label, exercises), exercises, tweakNote } : session;
}

// ADR-0017: a red flag was ticked, and the finger has not been checked yet. Then there is no finger
// training at all, and no hard climbing: ARC and the optional climb of a Sunday stay. It counts as a
// sore finger, so the tests and the dynamic problem are off already.
const EASY_RPE = 6;
function applyRedFlag(session, overrides) {
  const why = 'Off until your finger has been checked', isClimb = ex => CLIMBING_KINDS.has(ex.kind);
  const exercises = session.exercises.map((ex, i) => {
    if (isOff(ex)) return { ...ex, prescribed: why };
    const isHard = ex.kind === 'hangboard' || (isClimb(ex) && !(ex.rpeRange?.[1] <= EASY_RPE));
    return isHard && !isDoneOn(overrides, overrides.logged?.[i]) ? switchedOff(ex.name, why) : ex;
  });
  // The notes of a day that has lost its climbing are about how much of it to do.
  const isClimbOff = !overrides.logged && session.exercises.some(isClimb) && !exercises.some(isClimb);
  return {
    ...session, exercises, testNote: null, densityNote: null, rampNote: null,
    ...(isClimbOff && { deloadNote: null, taperNote: null, readinessNote: null }),
    label: isClimbOff ? 'Easy climbing or rest' : labelWithoutOff(session.label, exercises),
    flagged: true, // for the warm-up, which has no light no-hangs either
    tweakNote: 'No finger training and no hard climbing until your finger has been checked. If you climb, keep it easy and open-handed, without dynamic moves, and stop if it hurts.'
  };
}

// ============== Prescription pipeline ==============
// The ordered post-build passes that shape a slot's built session. This used
// to be an unnamed run of if-blocks inside prescribeForContext whose ordering,
// exclusivity, and note semantics lived in scattered comments — now each pass
// declares its firing guard next to its work, and the shared contract is
// stated once:
//
//   • Ordering is the registration order below. The ramp runs before the
//     volume cuts, but only a hard Base week has a ramp position: hardPhasePos
//     skips deload, retest and forced-cut weeks, and a day inside an accepted
//     early cut is unramped even in the week the range spills into (ADR-0022).
//     So a cut always scales the authored template. The readiness gate runs
//     after every volume pass, mirroring where the kg chain applies its own
//     readiness multiplier; the start-of-cycle test is laid over the result
//     (ADR-0025); the finger-tweak guard runs after that, mirroring where the
//     kg chain applies its ceiling (ADR-0017). Then pain switches off what is
//     left of a test and takes the cue to fall away, and an open red flag
//     switches off all finger training (ADR-0017).
//   • Exactly one volume-cut pass may fire per session (the deload / taper /
//     forced-cut guards are disjoint) — KG-B13's taper templates are authored
//     pre-cut and only display correctly if the cut runs exactly once. The
//     readiness gate keeps to it too: it never scales a target already cut.
//   • A pass that scales a prescribedTarget records provenance on the
//     exercise: originalTarget (cuts), rampedFrom (ramp), readinessScaledFrom
//     (readiness gate). Views render target provenance from these.
//   • A pass with something to tell the athlete writes its note field
//     (deloadNote / taperNote / rampNote / densityNote / readinessNote /
//     testNote / tweakNote); finishSession collects every note into session.notes[] in
//     pass order. Notes are NOT mutually exclusive — a deload week can also be
//     a Lighter readiness day (ADR-0015) — so views must render the whole
//     array.
//
// Rest / tue-light / sun-optional slots, and a comp plan's goal / last-light,
// return before the pipeline runs — they are pipeline-exempt by construction
// (a deload cut must never touch Tuesday's antagonist block, and the readiness
// gate has no climbing kinds to scale there).
const acceptedRestSwap = env => !!env.overrides?.acceptRestSwap;
const isLighter = env => ['lighter', 'suggestRest'].includes(env.overrides?.readinessLabel);

const PRESCRIPTION_PASSES = [
  {
    name: 'dynamic-problem', // ADR-0001 addendum
    when: (s, env) => env.focus !== 'boulder' && s.sessionId.startsWith('thu-limit') && !hadCampus(env.overrides?.logged),
    apply: applyDynamicProblem
  },
  {
    name: 'anti-style-cue', // KG-A10
    // Silent while a red flag is open, because hard climbing is off then, and during a finger-tweak return
    // when the anti-style is crimps/pockets: its note says to skip them (ADR-0017). Slopers/pinches still show.
    when: (s, env) => (env.slot === 'thu-main' || env.slot === 'sat-main')
      && env.styleFlavor === 'boulder' && (env.phase === 'base' || env.phase === 'build')
      && !env.overrides?.flagged && !(env.overrides?.tweakReturn && STYLE_OPPOSITES[env.benchmarks?.dominantStyle]?.includes('crimp')),
    apply: (s, env) => attachStyleNote(s, env.benchmarks)
  },
  {
    name: 'base-volume-ramp', // ADR-0009
    when: (s, env) => env.phase === 'base' && !env.deload && !env.retest,
    apply: (s, env) => applyBaseVolumeRamp(s, env.overrides?.forceVolumeCut
      ? null // about to be cut — see the ordering rule above
      : hardPhasePos(buildPhasePattern(env.weeks, env.ctx.peakType), env.ctx.weekIdx, env.overrides?.forcedCutWeeks), env.overrides)
  },
  {
    // Retest weeks are only exempt on Monday (KG-B10) — that's the
    // non-cuttable retest protocol; Thu/Sat retest-week sessions still take
    // the cut, or the athlete tests benchmarks on accumulated fatigue.
    name: 'deload-volume-cut', // ADR-0003/0004
    when: (s, env) => env.deload && !(env.retest && env.slot === 'mon-main') && !s.isRest,
    apply: s => applyDeloadVolume(s)
  },
  {
    name: 'taper-volume-cut', // ADR-0007 — same machinery, taper-flavored note
    when: (s, env) => env.phase === 'taper' && !s.isRest,
    apply: s => applyTaperVolume(s)
  },
  {
    // ADR-0014: the readiness-trend signal's one-tap "accept" — an athlete-
    // triggered early volume cut, reusing the deload mechanism as a pass
    // rather than touching the phase-pattern's deload/retest flags. The guard
    // is what makes it never double-cut an already-cut week. The first week back
    // from a break takes the same cut, if the athlete leaves its box ticked (ADR-0031).
    name: 'forced-volume-cut',
    when: (s, env) => !!env.overrides?.forceVolumeCut
      && !env.deload && env.phase !== 'taper' && !s.isRest && !s.isRetest,
    apply: (s, env) => ({
      ...applyDeloadVolume(s),
      deloadNote: env.overrides.forceVolumeCut.afterBreak
        ? 'First week back after a break — fewer sets, same effort (ADR-0031).'
        : 'Early volume cut — accepted from the readiness-trend signal (ADR-0014).'
    })
  },
  {
    // ADR-0016: weekly finger-density guard — the enforcement ADR-0006's
    // ≥72h guardrail never had. Saturday-only (the 48h-on-both-sides slot).
    // Its guard is disjoint from the other three volume cuts (deload /
    // taper / forced), so the "exactly one volume-cut pass fires per
    // session" contract above still holds.
    name: 'finger-density-guard',
    when: (s, env) => env.slot === 'sat-main' && !s.isRest && !s.isRetest
      && !env.deload && env.phase !== 'taper' && !env.overrides?.forceVolumeCut
      && weekNearMaxDays(env, s) > MAX_NEAR_MAX_DAYS_PER_WEEK,
    apply: s => applyDensityGuard(s)
  },
  {
    // ADR-0015: readiness gating for climbing sessions. Downward-only:
    // 'push'/'normal'/absent are no-ops. 'suggestRest' with an explicit
    // one-tap accept swaps the whole session for the light template;
    // declining (or not yet answering) falls through to the same Lighter
    // levers 'lighter' gets.
    name: 'readiness-gate',
    // A max test is never scaled, but it can be swapped like any other session (IB-092).
    when: (s, env) => !s.isRest && (acceptedRestSwap(env) || lacticSwapped(s, env) || (!s.isRetest && isLighter(env))),
    apply: (s, env) => {
      if (acceptedRestSwap(env)) {
        return { ...LIGHT_DAY, sessionId: 'readiness-rest-swap', readinessNote: 'Readiness: suggested rest — session swapped for a light day.' };
      }
      return lacticSwapped(s, env) ? applyPeakLacticSwap(s, env.overrides) : applyReadinessLighter(s, env.overrides, env.benchmarks);
    }
  },
  {
    // ADR-0025: the start-of-cycle test. It comes after the cuts and the gate because
    // those skip a test session (isRetest): an accepted early cut must still reach this
    // Monday's core work, and an accepted rest swap must win, which also hands the test
    // to the next Monday.
    name: 'cycle-start-test',
    when: (s, env) => !!env.overrides?.cycleTest && s.sessionId.startsWith('mon-hangboard'),
    apply: (s, env) => applyCycleTest(s, env.overrides)
  },
  {
    // ADR-0017: finger-tweak return. Cuts no volume, so the one-cut rule above is
    // untouched. It must stay after finger-density-guard: switching campus off can
    // drop a week under the near-max-day limit, and a guard that then un-fired
    // would hand Saturday back its full volume for being injured.
    name: 'tweak-return-guard',
    when: (s, env) => !!env.overrides?.tweakReturn && !s.isRest,
    apply: (s, env) => applyTweakReturn(s, env.overrides)
  },
  {
    // ADR-0025: pain on a test page that has to stay. After the return, whose reason for
    // switching off the hang test says more.
    name: 'sore-test-guard',
    when: (s, env) => !!s.isRetest && !!env.overrides?.sore,
    apply: (s, env) => applySoreDay(s, env.overrides)
  },
  {
    // "Nothing heavier or harder while it hurts" (ADR-0014), so no climbing until you fall either (IB-193).
    name: 'sore-cue',
    when: (s, env) => !!s.exercises?.some(ex => ex.howto?.includes(UNTIL_YOU_FALL)) && !!env.overrides?.sore,
    apply: s => ({ ...s, exercises: s.exercises.map(ex => (ex.howto ? { ...ex, howto: ex.howto.replace(UNTIL_YOU_FALL, '') } : ex)) })
  },
  {
    // ADR-0017: last, because a red flag is the reason for all that is off then.
    name: 'red-flag-guard',
    when: (s, env) => !!env.overrides?.flagged && !s.isRest,
    apply: (s, env) => applyRedFlag(s, env.overrides)
  }
];

// Note fields collected into session.notes[], in pass order (sunHint last —
// it's written by the sun-optional builder, not a pass).
const NOTE_FIELDS = ['deloadNote', 'taperNote', 'rampNote', 'densityNote', 'readinessNote', 'testNote', 'tweakNote', 'goalNote', 'sunHint'];

// Single exit for prescribeForContext: every session leaves as a copy of its own, exercises
// included (shared constants like REST_DAY/LIGHT_DAY must not escape by reference),
// carries the same ctx-enrichment field skeleton on every in-cycle path, and
// gets notes[] built from whatever note fields the builders/passes wrote.
function finishSession(session, env) {
  const out = { ...session };
  if (env) {
    out.phase = env.phase;
    out.flavor = env.resolvedFlavor;
    // IB-052: the day's actual content-flavor, which the hybridBuildMix override
    // (ADR-0010/KG-A10) can pull away from the week-level `flavor` — a hybrid
    // Build sport-parity Thursday is force-built as limit bouldering. `flavor`
    // stays week-level (constant across the week, [Phase1 C1]; the schedule
    // generator reads it as "<flavor>-flavor week"); `styleFlavor` lets the Today
    // badge name the session actually prescribed instead of contradicting it.
    out.styleFlavor = env.styleFlavor;
    out.focus = env.focus;
    out.deload = env.deload;
    out.retest = env.retest;
    out.weekIdx = env.ctx.weekIdx;
    out.cycleWeeks = env.weeks;
    // ADR-0030: the drill for the warm-up of any day, and for the exercises that are about it.
    out.drill = drillOfWeek(env.ctx.weekIdx);
    out.flagged = !!env.overrides?.flagged; // ADR-0017: the warm-up has no light no-hangs either
    out.exercises = session.exercises?.map(ex => (ex.usesDrill ? { ...ex, drill: out.drill } : ex));
  }
  out.notes = NOTE_FIELDS.map(f => out[f]).filter(Boolean);
  return structuredClone(out);
}

// ===== Public API =====
// A mistyped year ("0026", "20266") counts as no date. It would come out of the date math as
// "26-05-04" or "NaN-NaN-NaN", which breaks the pages and never sorts after a plan's end.
const readable = iso => (/^\d{4}-/.test(iso) ? iso : null);

// The breaks this plan was extended for (ADR-0008): [{ from, days }], from that Monday on it
// runs `days` later. A comp date is fixed, so a plan with one has none. One that begins
// outside the plan doesn't count: the plan was made shorter since, or an older version of
// the app started a new cycle and left it behind.
function extensionsOf(settings) {
  if (settings?.anchorMode === 'compDate' || !Array.isArray(settings?.extensions)) return [];
  const start = Program.effectiveStart(settings);
  let end = start && addDays(start, cycleDays(Program.cycleWeeksOf(settings)) - 1);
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

export const Program = {
  PHASE_PATTERN,
  HANGBOARD,
  ANTAGONIST_BLOCK,
  SKILL_DRILLS,
  DEFAULT_CYCLE_WEEKS,
  MIN_CYCLE_WEEKS,
  MAX_CYCLE_WEEKS,

  weekFlavor,
  buildPhasePattern,
  cycleDays,
  clampCycleWeeks,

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

  // Those of them with a session: no rest days, and not the comp itself.
  sessionDays(settings) {
    return this.planDays(settings).filter(iso => { const ctx = this.resolveForSettings(settings, iso); return !ctx.isRest && ctx.slot !== 'goal'; });
  },

  // The context for the page of one day. Ask resolveForSettings about the plan itself.
  //
  // The two only differ for a day that was logged when the same plan had other dates. Results
  // are matched to a session by position, so such a day keeps the dates of then, but only if
  // those give the week and the session it is stored with and today's don't. The plan can have
  // been edited since, and then the old dates are as wrong as any.
  resolveDay(plan, dateISO) {
    const settings = plan?.settings, day = plan?.days?.[dateISO];
    const ctx = this.resolveForSettings(settings, dateISO);
    if (!ctx || !wasTrained(day)) return ctx;
    const weeks = this.cycleWeeksOf(settings), goal = this.goalDateOf(settings);
    // The plan can have started on an earlier Monday than today: up to a week earlier with a
    // comp (ADR-0028), and on the start date itself before it was extended (IB-097). And after
    // a spring clock change the days were counted as if it had started a day later (IB-093).
    // That goes for any phone, because the day can have been logged on a trip.
    const starts = [];
    let monday = snapToMonday(goal ? addDays(goal, 1 - cycleDays(weeks)) : settings.startDate);
    for (; monday <= ctx.start; monday = addDays(monday, 7)) starts.push(monday, addDays(monday, 1));
    const isStored = c => (c.weekIdx ?? null) === (day.week ?? null) && this.sessionFor(c, plan, dateISO).sessionId === day.sessionId;
    return [ctx, ...starts.map(start => this.resolveDate(dateISO, start, weeks, settings.peakType))].find(isStored) ?? ctx;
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

  // Returns {weekIdx 1..N, dayIdx 0..6, phase, deload, retest, flavor, slot} for a given date relative to startDate.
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
  },

  // Builds the prescribed session for a given resolved date context (no load resolution yet).
  // benchmarks (KG-A10, optional): { dominantStyle, dominantAngle } — when supplied with a
  // recognised pair, Base/Build boulder-flavor Thu/Sat sessions get a session-level
  // `styleNote` anti-style cue. Omitted/unrecognised → no cue (back-compat default).
  // overrides (ADR-0014, optional): { forceVolumeCut, forcedCutWeeks } — the
  // readiness-trend signal's one-tap accept action: is THIS day cut, and which
  // weekIdx (a Set) the Base ramp must not count (ADR-0022). { tweakReturn, openHand, flagged }: a
  // finger-tweak return is running on this date, still without half-crimp, and a red flag is open
  // (ADR-0017). { isRedDay }: that day's check-in says to skip the hangs. { thursdayWithoutHang }:
  // this week's Thursday was logged before it had hangs (ADR-0026). { belayer: { thu, sat } }:
  // this week's "Belayer today?" answers, true / false / unanswered (ADR-0027). { cycleTest }: which lifts
  // this Monday tests, 'full' or 'pullup', or 'sore' or 'unanswered' if pain put a test off (ADR-0025).
  // { logged }: the stored exercises of a day with something logged, or null (IB-092).
  // { sore, completed }: a day with pain (see sorenessOn), an open red flag or a check-up of the
  // finger, or marked as completed. { checkedToday }: it is the check-up.
  // { painLately }: the last pain answer of the past week was a sore one (ADR-0001 addendum).
  // { retestOff }: a retest week whose Monday is not a retest. { lastTest }: see applyRetested.
  prescribeForContext(ctx, focus = 'hybrid', benchmarks = null, overrides = null) {
    const weeks = ctx?.cycleWeeks ?? DEFAULT_CYCLE_WEEKS;
    if (!ctx || ctx.outOfCycle) {
      // ADR-0012: the week of the retest after the goal is the only out-of-cycle state with real
      // behavior. Not offered during a finger-tweak return, nor from a red flag to the day of the
      // check-up: it is a max-hang test (ADR-0017). One that was logged before then keeps its page.
      const isOffered = !(overrides?.tweakReturn || overrides?.flagged || overrides?.checkedToday) || overrides.logged;
      if (isRetestWeek(ctx) && isOffered) {
        let retest = applyRetested(buildPostGoalRetestSession(), overrides ?? {});
        if (overrides?.tweakReturn) retest = applyTweakReturn(retest, overrides);
        if (overrides?.sore) retest = applySoreDay(retest, overrides);
        if (overrides?.flagged) retest = applyRedFlag(retest, overrides);
        return finishSession(retest, null);
      }
      return finishSession({ sessionId: 'out-of-cycle', label: `Outside ${weeks}-week cycle`, exercises: [] }, null);
    }
    const { phase, flavor, slot, deload } = ctx;
    const retest = ctx.retest && !overrides?.retestOff;
    const resolvedFlavor = focus === 'hybrid' ? flavor : focus;
    // Full weeks remaining after the current one (final week → 0) — drives the
    // ADR-0006 density progression inside the final 4 weeks.
    const weeksLeft = ctx.weekIdx != null ? weeks - ctx.weekIdx : null;
    // ADR-0010: in hybrid Build, fix the energy system per slot instead of
    // letting weekFlavor alternate the whole week — Thursday is always limit
    // bouldering, Saturday alternates boulder-triples (odd/boulder weeks) with
    // the 60/60-threshold session (even/sport weeks). Base, Peak, Taper, and
    // non-hybrid focuses are untouched (KG-B4).
    const hybridBuildMix = focus === 'hybrid' && phase === 'build';
    // ADR-0027: an answered "Belayer today?" picks the day's version ahead of the
    // plan's own choice. Anything but true/false is "not answered".
    const picked = day => focus === 'boulder' ? undefined : BELAYER_FLAVOR[overrides?.belayer?.[day]];
    // KG-A10: Thursday's actual content-flavor follows the hybridBuildMix
    // override (thu-limit is always a boulder/problems session in hybrid
    // Build, even on nominally sport-parity weeks).
    const thuFlavor = picked('thu') ?? (hybridBuildMix ? 'boulder' : resolvedFlavor);
    const styleFlavor = slot === 'thu-main' ? thuFlavor
      : slot === 'sat-main' ? picked('sat') ?? resolvedFlavor
      : resolvedFlavor;
    // weeksLeft/thuFlavor are carried so the ADR-0016 density guard can
    // rebuild this week's Mon/Thu exactly as the pipeline would.
    const env = { ctx, weeks, phase, slot, deload, retest, focus, resolvedFlavor, styleFlavor, benchmarks, overrides, weeksLeft, thuFlavor };

    // ADR-0007: mandatory full rest the day before the goal/comp day, whatever
    // weekday it lands on — arrive fresh.
    if (ctx.preGoalRest) return finishSession(PRE_GOAL_REST_DAY, env);

    // Pipeline-exempt slots (see PRESCRIPTION_PASSES header).
    if (slot === 'goal') return finishSession(ctx.peakType === 'comp' ? { ...GOAL_DAY, label: 'Comp day' } : GOAL_DAY, env);
    if (slot === 'last-light') return finishSession(LAST_LIGHT_DAY, env);
    if (slot === 'rest') return finishSession(REST_DAY, env);
    if (slot === 'tue-light') return finishSession(LIGHT_DAY, env);
    if (slot === 'sun-optional') {
      const session = {
        sessionId: 'sun-optional',
        label: 'Optional: easy open climb or rest',
        energySystem: 'Aerobic base',
        exercises: [
          { kind:'open-climb', name: 'Easy open climbing (optional)', prescribed: '45–90 min mileage well below max', rpeRange: [4, 6], optional: true, prescribedTarget: { value: 60, unit: 'min' },
            // ADR-0027: the possible third lead day. Wording only, so it stays easy.
            ...(focus !== 'boulder' && { howto: 'Easy mileage. Move well, don\'t push grade. With a belayer, make it easy lead routes: smooth clips, relaxed rests.' }) }
        ]
      };
      // Coach-review §8: athlete agency is preserved — the prescription and
      // optional status are untouched; this is a hint only, surfaced when
      // tomorrow is a hard (non-deload/retest) Build or Peak Monday.
      if (overrides?.flagged) return finishSession(applyRedFlag(session, overrides), env);
      if (ctx.preHeavyMonday) {
        session.sunHint = 'Heavy fingers tomorrow — consider keeping this under ~60 minutes of easy mileage.';
      }
      return finishSession(session, env);
    }

    let session;
    if (slot === 'mon-main') {
      if (deload && retest) session = buildRetestSession();
      else session = buildMonHangboard(isLightRetestMonday(ctx, overrides) ? 'base' : phase, deload, focus);
    } else if (slot === 'thu-main') {
      const climbing = buildThuMain(phase, styleFlavor, deload, weeksLeft, ctx.peakType);
      session = withThursdayHang(climbing === TECHNIQUE_THURSDAY && wasProjecting(overrides) ? PROJECTING_THURSDAY : climbing, env);
    } else if (slot === 'sat-main') {
      session = (hybridBuildMix && styleFlavor === 'sport')
        ? buildSat6060Threshold()
        : buildSatMain(phase, styleFlavor, deload, weeksLeft, ctx.peakType);
    } else {
      session = LIGHT_DAY;
    }

    for (const pass of PRESCRIPTION_PASSES) {
      if (pass.when(session, env)) session = pass.apply(session, env);
    }
    return finishSession(session, env);
  },

  // ADR-0015: adapter from `Loads.computeReadinessMultiplier`'s tier `key` to the
  // gate label `build` consumes below. Two vocabularies meet here — Loads names
  // the bottom tier 'rest', the readiness-gate pass names it 'suggestRest' — and
  // this module owns the label vocabulary, so it owns the entry adapter. Gate on
  // the stable `key`, never the display label, which is free to be reworded
  // without silently disabling the gating. Downward-only: 'push'/'normal'/absent
  // all map to null (no override). IB-032: this mapping lived inline in the Today
  // view, where it could drift from the labels the readiness-gate pass matches on.
  readinessGateLabel(readinessKey) {
    if (readinessKey === 'lighter') return 'lighter';
    if (readinessKey === 'rest') return 'suggestRest';
    return null;
  },

  // The readinessCtx that build() takes, from a day's log. Every page that shows the session of a day gets it
  // here, so that they all name the same one (IB-180).
  readinessCtxOf(day) {
    const label = this.readinessGateLabel(Loads.computeReadinessMultiplier(day?.readiness).key);
    const acceptRestSwap = day?.acceptedReadinessSwap === true;
    const restOffered = label === 'suggestRest' && !acceptRestSwap && !day.declinedReadinessSwap && !wasTrained(day);
    return { label, acceptRestSwap, restOffered };
  },

  // Primary entry point: builds a session from a plan object and an ISO date string.
  // benchmarks (KG-A10, optional) — see prescribeForContext; also carries the
  // finger-tweak state (ADR-0017), read against the date. ADR-0014: reads
  // settings.earlyVolumeCuts — [{from, to, afterBreak?} ISO date ranges, to exclusive] —
  // an accepted readiness-trend signal cuts "the coming week's sessions"
  // (the ADR's words): the 7 days from acceptance, whatever the week
  // boundary, not the already-in-progress calendar week's index. The Base ramp
  // is the one thing that does work in whole weeks: ADR-0022 has it skip the
  // week holding each range's START date, exactly one per acceptance.
  // readinessCtx (ADR-0015, optional): { label: 'lighter'|'suggestRest'|'push'|'normal', acceptRestSwap, restOffered }
  // — label maps from Loads.computeReadinessMultiplier's key; 'push'/'normal'/absent are no-ops. restOffered:
  // the page still asks whether to swap the session for a light day. Pages take it from readinessCtxOf().
  // todayISO (ADR-0025, optional): the real date, so a start-of-cycle test that week 1
  // missed can move to week 2. Pages pass it; without it you get the plan as scheduled.
  build(plan, dateISO, benchmarks = null, readinessCtx = null, todayISO = null) {
    return this.sessionFor(this.resolveDay(plan, dateISO), plan, dateISO, benchmarks, readinessCtx, todayISO);
  },

  // build() for a context that is already known.
  sessionFor(ctx, plan, dateISO, benchmarks = null, readinessCtx = null, todayISO = null) {
    const start = ctx?.start ?? null;
    const cuts = (Array.isArray(plan?.settings?.earlyVolumeCuts) ? plan.settings.earlyVolumeCuts : [])
      .filter(r => r && r.from && r.to);
    const forceVolumeCut = ctx && !ctx.outOfCycle ? cuts.find(r => dateISO >= r.from && dateISO < r.to) : null;
    // Same week arithmetic as resolveDate; a range that starts outside the cycle
    // yields an index no week has, so it is never matched. Each is counted from the start
    // of its own date: the plan may have been extended since (ADR-0008). A week can run
    // again after that, and then only a cut in the run this date belongs to counts.
    // `extensions` are those this date's start has in it: no later one, and not the one of the
    // same day either if the session was logged before the tap (resolveDay).
    const extensions = extensionsOf(plan?.settings).filter(e => this.resolveForSettings(plan.settings, e.from).start <= start);
    const startOn = iso => extensions.reduce((monday, e) => (e.from > iso ? addDays(monday, -e.days) : monday), start);
    const weekOf = iso => Math.floor(daysBetween(startOn(iso), iso) / 7) + 1;
    const runAgain = iso => extensions.some(e => e.from > iso && weekOf(e.from) <= weekOf(iso));
    const forcedCutWeeks = new Set(cuts.map(r => r.from).filter(iso => snapToMonday(iso) <= dateISO && !runAgain(iso)).map(weekOf));
    // ADR-0026: a Thursday already done, or begun, without the hangs keeps the list it was
    // logged with. Results are matched by index, so a new first line would move them all
    // down one. That week's Saturday follows, because it was then not the third hard day.
    const thursday = plan?.days?.[addDays(snapToMonday(dateISO), 3)];
    // ADR-0027: this week's answers to "Belayer today?", off the day records. Counted from
    // the week's own Monday, because the slot comes from the calendar weekday too.
    const belayerOn = offset => plan?.days?.[addDays(snapToMonday(dateISO), offset)]?.belayer;
    const tweakReturn = !!armedOn(benchmarks, dateISO);
    const noRetest = retestOff({ plan, ctx, dateISO, benchmarks, todayISO });
    // Results are matched to exercises by position, so once something is logged the day stays
    // what it was logged as, whatever the check-in says next. `logged` is its exercises.
    const day = plan?.days?.[dateISO], logged = wasTrained(day) ? day.exercises || [] : null;
    const acceptRestSwap = logged ? wasLightDay(day)
      : readinessCtx?.label === 'suggestRest' && !!readinessCtx.acceptRestSwap;
    const goal = isRetestWeek(ctx) ? addDays(dateISO, -daysSinceGoal(ctx)) : dateISO;
    const sinceGoal = lift => [benchmarks?.[lift] != null && lastTested(benchmarks, lift, dateISO)].find(day => day > goal && day < dateISO);
    return this.prescribeForContext(ctx, plan?.focus || 'hybrid', benchmarks, {
      forceVolumeCut,
      forcedCutWeeks,
      readinessLabel: readinessCtx?.label ?? null,
      acceptRestSwap,
      restOffered: !!readinessCtx?.restOffered,
      logged,
      get sore() { return sorenessOn(dateISO, { plan, benchmarks, todayISO }); }, // read only where it matters, because it goes through the log
      painLately: hadPainLately(plan, dateISO),
      completed: isAllDone(day),
      tweakReturn,
      openHand: tweakReturn && !(dateISO >= benchmarks.fingerTweak.crimpAt),
      isRedDay: isRed(day),
      flagged: flaggedOn(benchmarks, dateISO),
      checkedToday: checkedOn(benchmarks, dateISO),
      thursdayWithoutHang: wasTrained(thursday) && !(thursday.exercises || []).some(isThursdayHang),
      belayer: { thu: belayerOn(3), sat: belayerOn(5) },
      cycleTest: ['sore', 'unanswered'].includes(noRetest) ? noRetest : cycleTestFor({ plan, start, ctx, benchmarks, dateISO, todayISO, tweakReturn }),
      retestOff: !!noRetest,
      lastTest: { maxHang20mm: sinceGoal('maxHang20mm'), pullup1RM: sinceGoal('pullup1RM') }
    });
  },

  // ADR-0027: does this session have a lead and a bouldering version to pick from?
  // Thursday and Saturday do, outside boulder focus. The rest day before the goal and an
  // accepted light day sit on the same weekdays, but their ids carry no thu-/sat-.
  // With an open red flag there is nothing to pick: hard climbing is off (ADR-0017).
  asksForBelayer(session) {
    return /^(thu|sat)-/.test(session?.sessionId || '') && session.focus !== 'boulder' && !session.flagged;
  },

  // ADR-0017: the two ends of a finger-tweak return's ceiling, both read off hang bands
  // the app already ships. It starts at the top of the Base intro band whatever the
  // phase, and meets the top of the current phase's own band: then half-crimp comes back.
  // Base's top IS the start value, which would bring it back on the day the return began,
  // so Base aims for Build's: the next band the finger has to meet. Between cycles there is
  // no phase to rejoin, so the highest band applies. The days before the goal are no time to
  // try a new grip, so in the taper it doesn't come back.
  TWEAK_START_PCT: BASE_MAX_INTRO.loadPctRange[1],
  tweakExitPct(ctx) {
    if (ctx?.phase === 'taper') return Infinity;
    if (!ctx || ctx.outOfCycle) return HANGBOARD.peak.loadPctRange[1];
    return HANGBOARD[ctx.phase === 'base' ? 'build' : ctx.phase].loadPctRange[1];
  },

  buildAntiStyleCue,
  isBuildRunStart
};
