// The session library: what each kind of day looks like in a full week, before session-rules.js shortens
// or changes it. Each main day (Mon/Thu/Sat) has a session per phase and week-flavor (boulder|sport).
// Many of these are shared constants, so nothing may be changed in place: finishSession copies them.
//
// See docs/training-philosophy.md for where the numbers come from.

import { SKILL_DRILLS } from './drills.js';
import { hasEntry } from './exercise-inputs.js';

// ============== Hangboard protocols by phase ==============
// Base is a two-exercise pair (ADR-0005): capacity-building repeaters plus an
// introductory low-end weighted max-hang block. The old min-edge-to-failure
// protocol was deleted — no source provenance, and RPE-10 hangs on the smallest
// holdable edge were the plan's largest unvetted injury exposure.
export const REPEATER_SETS_TWO_GRIPS = '2 sets per grip (half-crimp + open-crimp)';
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
export const BASE_MAX_INTRO = {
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

export const HANGBOARD = {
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
export const THURSDAY_HANG_LABEL = 'Max hangs + ';
// By name, so that it also knows a stored exercise, and one a finger-tweak return turned off.
export const isThursdayHang = ex => !!ex?.name?.startsWith(THURSDAY_HANG);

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
export const ANTAGONIST_BLOCK = [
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
export const CORE_PROGRESS = ' · increase hold time or reps week to week as each becomes controlled';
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
export const STYLE_OPPOSITES = {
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
export function attachStyleNote(session, benchmarks) {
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

export function buildMonHangboard(phase, isDeload, focus = 'hybrid') {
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
export const SIXTY_SIXTY_EXERCISE = { kind:'circuit', name: '60/60 intervals', prescribed: '60s moderately hard climbing / 60s rest · 10–30 min total · stop before the deep pump (never above 8.5)', rpeRange: [7, 8.5], prescribedTarget: { value: 20, unit: 'min' }, howto: 'Climb for 60 seconds, rest for 60, and repeat until the time is up. Make it easier as soon as the pump builds up, so that it never gets deep.' };

// The redpoint numbers, shared by the Peak Saturday redpoint session and the lead
// Thursdays (ADR-0027) so the two can never drift apart.
const REDPOINT_EXERCISE = { kind: 'route', name: 'Redpoint attempts', prescribed: '2–4 quality redpoint attempts · 20+ min rest between goes', rpeRange: [9, 9.5], prescribedTarget: { value: 3, unit: 'attempts' } };

// ============== Lead sessions (ADR-0027) ==============
// The stored answer to "Belayer today?" → which version of the day to build.
export const BELAYER_FLAVOR = { true: 'lead', false: 'boulder' };

// Most sport templates are routes already, so on a lead day they keep every number and
// only gain a cue on how to lead them. Both Build days and Peak Thursday are intervals
// (60/60, 4×4, 30/30), which train no clipping, pacing or falling, so those three get a
// lead session of their own.
//
// The cues are coaching convention, not measured doses (technique-drill-candidates.md
// §3.3, §4.2, §4.3, §5.2).
export const UNTIL_YOU_FALL = ' When the fall is clean, climb until you fall or reach the anchor.'; // not on a Lighter day or with pain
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
export const TECHNIQUE_THURSDAY = {
  sessionId: 'thu-technique-base',
  label: 'Technique boulders (Base)',
  energySystem: 'Skill',
  exercises: [
    { kind:'boulder', name: 'Technique boulders', prescribed: 'about 8 problems below your limit · climb each one twice, better the second time', rpeRange: [6, 8], prescribedTarget: { value: 8, unit: 'problems' },
      howto: 'Rest until fresh before the second go, and fix one thing from the first.', usesDrill: true }
  ]
};
// What that day was before. One that was logged as this keeps it: its result is in minutes.
export const PROJECTING_THURSDAY = {
  sessionId: 'thu-projecting-base',
  label: 'Projecting / technique boulders',
  energySystem: 'Skill / Strength',
  exercises: [
    { kind:'boulder', name: 'Projecting (mid-grade)', prescribed: '60–90 min of 4×4-style projecting on submaximal problems', rpeRange: [7.5, 9], prescribedTarget: { value: 75, unit: 'min' },
      howto: 'Pick problems clearly below your limit. Rest until fresh between attempts.' }
  ]
};
export const wasProjecting = overrides => doneOf(overrides, 'boulder')?.name === PROJECTING_THURSDAY.exercises[0].name;

// The exercise of this kind that was done on a day with something logged: the one with an entry.
// On a completed day without one it is the first on the list.
export function doneOf(overrides, kind) {
  const ofKind = (overrides?.logged ?? []).filter(ex => ex.kind === kind);
  return ofKind.find(hasEntry) ?? (overrides?.completed ? ofKind[0] : undefined);
}

export function buildThuMain(phase, flavor, isDeload, weeksLeft = null, peakType = 'comp') {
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
          { kind:'limit-boulder', name: 'Limit boulders', prescribed: '3–5 problems · 3–5 attempts each · 3–5 min rest', rpeRange: [8.5, 9.5], prescribedTarget: { value: 4, unit: 'problems' } }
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
export function withThursdayHang(session, env) {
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
export function buildSat6060Threshold() {
  return {
    sessionId: 'sat-6060-threshold',
    label: '60/60 threshold intervals (Build, Sat)',
    energySystem: 'Aerobic power',
    exercises: [{ ...SIXTY_SIXTY_EXERCISE }]
  };
}

export function buildSatMain(phase, flavor, isDeload, weeksLeft = null, peakType = 'comp') {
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
export const HANG_TEST_WITH_MARGIN = { ...HANG_TEST, prescribed: `${HANG_TEST.prescribed} · after 10+ days without hangs, stop with a few seconds in reserve (RPE 8.5)` };
export const PULLUP_TEST_WITH_MARGIN = { ...PULLUP_TEST, prescribed: `${PULLUP_TEST.prescribed} · after 10+ days without pull-ups, keep a rep in reserve (RPE 8.5)` };

export const optionalTest = test => ({ ...test, name: `${test.name} (optional)`, optional: true });

// ADR-0014: every test page also asks for the hardest climbs since the last test, because the goal is a
// grade and no lift says that. It comes last, because results are matched by position.
export const CLIMBS = { kind: 'climbs', name: 'Hardest climbs', prescribed: 'enter the grade of your hardest boulder and route since the last test · first test? take the last few months · the test saves without them too' };

// ADR-0012: post-goal retest slot — unconditional, in the out-of-cycle
// window immediately after the goal/comp day (goal day +1..+7). Maximum-
// validity measurement (tapered, peaked, zero further training cost since
// the cycle is over): max hang mandatory, pull-up 1RM optional (the athlete
// may not want a second max-effort test the same day). Feeds cycle N+1's
// starting benchmark and the end-of-cycle review checklist.
export function buildPostGoalRetestSession() {
  return {
    sessionId: 'post-goal-retest',
    label: 'Retest after the plan',
    energySystem: 'Test',
    isRetest: true,
    exercises: [{ ...HANG_TEST }, optionalTest(PULLUP_TEST), { ...CLIMBS }]
  };
}

// Retest replaces Mon main on retest deload weeks.
export function buildRetestSession() {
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
export const LIGHT_DAY = {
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
export const REST_DAY = {
  sessionId: 'rest',
  label: 'Rest day',
  energySystem: '—',
  isRest: true,
  recoveryChecklist: [...RECOVERY_BASICS, 'No hard hangs, no climbing', 'Light no-hangs, as on every day']
};
// ADR-0007: the day before the goal is a full rest, light no-hangs included.
export const PRE_GOAL_REST_DAY = {
  ...REST_DAY,
  sessionId: 'rest-pre-goal',
  label: 'Full rest — goal day tomorrow',
  recoveryChecklist: [...RECOVERY_BASICS, 'No hangboard, no climbing']
};
// Without a goal date there is no goal day (ADR-0028). Tomorrow is only the plan's last one.
export const LAST_REST_DAY = { ...PRE_GOAL_REST_DAY, label: 'Full rest — the plan ends tomorrow' };
// ADR-0028: the comp is the day's climbing, so the plan adds nothing to it.
export const GOAL_DAY = {
  sessionId: 'goal-day',
  label: 'Goal day',
  exercises: [],
  goalNote: 'No training today. Afterwards, note below how it went.'
};
// ADR-0028: two days before a comp on a Monday or a Wednesday. A light day, without its strength block.
export const LAST_LIGHT_DAY = {
  ...LIGHT_DAY,
  exercises: LIGHT_DAY.exercises.filter(ex => ex.kind !== 'antagonist-block')
};
