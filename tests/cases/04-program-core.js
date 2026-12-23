// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program, buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS,
         PHASE_PATTERN, clampCycleWeeks, cycleDays, weekFlavor } from '../../js/program.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── Program ──────────────────────────────────────────────────────────────

test('Program.resolveDate inside cycle window', () => {
  const ctx = Program.resolveDate('2026-05-18', '2026-05-04');
  assert(ctx && !ctx.outOfCycle, 'should be in cycle');
  assert(typeof ctx.weekIdx === 'number');
  assert(typeof ctx.phase   === 'string');
});

test('Program.resolveDate before start → outOfCycle', () => {
  const ctx = Program.resolveDate('2026-04-01', '2026-05-04');
  assert(!ctx || ctx.outOfCycle, 'should be outOfCycle or null');
});

// ─── Configurable cycle length ────────────────────────────────────────────

test('[ADR-0002][ADR-0004] buildPhasePattern(12) preserves single-block shape (6 base, 3 build, 2 peak, 1 taper)', () => {
  const p = buildPhasePattern(12);
  assertEq(p.length, 12);
  const counts = { base: 0, build: 0, peak: 0, taper: 0 };
  p.forEach(w => counts[w.phase]++);
  assertEq(counts, { base: 6, build: 3, peak: 2, taper: 1 });
  // retest = end of base (week 6)
  assert(p[5].retest, 'wk6 should be retest');
  assert(p[5].deload, 'wk6 should be deload (retest implies deload reset)');
  // deload cadence — every 4th week within base/build (3:1 — ADR-0004)
  assert(p[3].deload, 'wk4 should be deload');
  assert(!p[2].deload, 'wk3 should NOT be deload under 3:1');
  assert(!p[8].deload, 'wk9 should NOT be deload (3-wk build has no natural deload)');
});

test('[ADR-0002] buildPhasePattern(8) shortest single-block', () => {
  const p = buildPhasePattern(8);
  assertEq(p.length, 8);
  assertEq(p[p.length - 1].phase, 'taper');
  assertEq(p[p.length - 2].phase, 'peak');
  assertEq(p[p.length - 3].phase, 'peak');
});

// ─── ADR-0024: a two-week Base has no week to give to the retest (KG-B26) ─
// One letter per week: Base, bUild, Peak, Taper. '-' is a deload, '*' a deload that is
// also the retest.
const shapeOf = (weeks, peakType) => buildPhasePattern(weeks, peakType)
  .map(w => ({ base: 'B', build: 'U', peak: 'P', taper: 'T' })[w.phase] + (w.retest ? '*' : w.deload ? '-' : '')).join(' ');

test('[IB-002] REGRESSION: an 8-week trip or project cycle gets two hard Base weeks, and its first deload and retest in week 5', () => {
  for (const peakType of ['trip', 'project']) {
    assertEq(shapeOf(8, peakType), 'B B U U P* P T T', `${peakType}: it used to be B B* U U P P T T`);
  }
});

test('[IB-002] no other plan changes: every longer Base still closes on its retest', () => {
  assertEq(shapeOf(8, 'comp'), 'B B B* U U P P T', 'an 8-week comp cycle already had two hard Base weeks');
  assertEq(shapeOf(9, 'trip'), 'B B B* U U P P T T');
  assertEq(shapeOf(12, 'comp'), 'B B B B- B B* U U U P P T');
  for (let weeks = MIN_CYCLE_WEEKS; weeks <= MAX_CYCLE_WEEKS; weeks++) {
    for (const peakType of ['comp', 'trip', 'project']) {
      if (weeks === 8 && peakType !== 'comp') continue;
      const pattern = buildPhasePattern(weeks, peakType);
      pattern.forEach((w, i) => {
        const closesBase = w.phase === 'base' && pattern[i + 1].phase !== 'base';
        assertEq([w.retest, w.deload && closesBase], [closesBase, closesBase], `${weeks}wk ${peakType}, wk${i + 1}`);
      });
    }
  }
});

test('[IB-002] every plan shape opens with at least two hard weeks and still gets its retest before the last Peak week', () => {
  for (let weeks = MIN_CYCLE_WEEKS; weeks <= MAX_CYCLE_WEEKS; weeks++) {
    for (const peakType of ['comp', 'trip', 'project']) {
      const pattern = buildPhasePattern(weeks, peakType), at = `${weeks}wk ${peakType}`;
      assert(pattern.findIndex(w => w.deload) >= 2, `${at}: a recovery week inside the first two weeks`);
      const lastPeak = pattern.map(w => w.phase).lastIndexOf('peak');
      assert(pattern.some((w, i) => w.retest && i < lastPeak), `${at}: no retest in time to set the last Peak loads`);
      assert(!pattern[lastPeak].deload, `${at}: the last Peak week must stay a full one`);
    }
  }
});

test('[IB-002] week 5 of an 8-week trip: tests on Monday, then Peak sessions at the deload cut', () => {
  // Start Mon 2026-05-04, so week 5 runs from Mon 2026-06-01.
  const day = (iso, focus) => Program.build({ settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 8, peakType: 'trip' }, focus }, iso);
  const targets = s => s.exercises.map(e => `${e.originalTarget.value} → ${e.prescribedTarget.value} ${e.prescribedTarget.unit}`);
  for (const focus of ['hybrid', 'boulder', 'sport']) {
    const mon = day('2026-06-01', focus);
    assertEq([mon.sessionId, mon.phase, mon.deload, mon.deloadNote], ['mon-retest', 'peak', true, undefined], `${focus} Monday`);
    for (const iso of ['2026-06-04', '2026-06-06']) {
      const s = day(iso, focus), full = day(datesAddDays(iso, 7), focus);
      assertEq(s.notes, ['Deload week — volume cut ~40%, intensity held.'], `${focus} ${iso}: one cut, and one note for it`);
      if (focus !== 'hybrid') assertEq(s.sessionId, full.sessionId, `${focus} ${iso}: the same session as in week 6, only shorter`);
    }
  }
  assertEq(targets(day('2026-06-04', 'boulder')), ['2 → 1 sequences', '2 → 1 sets'], 'limit boulders and campus');
  assertEq(targets(day('2026-06-06', 'sport')), ['3 → 1 attempts'], 'redpoint attempts');
});

test('[ADR-0002] buildPhasePattern(16) single-block scaled', () => {
  const p = buildPhasePattern(16);
  assertEq(p.length, 16);
  const counts = { base: 0, build: 0, peak: 0, taper: 0 };
  p.forEach(w => counts[w.phase]++);
  assert(counts.peak === 2, 'peak fixed at 2');
  assert(counts.taper === 1, 'comp taper stays 1 wk regardless of length (ADR-0007)');
  assert(counts.base >= 2 * counts.build, 'base should dominate over build');
});

test('buildPhasePattern peakType scales taper: comp 1 wk, trip/project 2 wk (ADR-0007)', () => {
  const taperWeeks = p => p.filter(w => w.phase === 'taper').length;
  assertEq(taperWeeks(buildPhasePattern(12, 'comp')), 1);
  assertEq(taperWeeks(buildPhasePattern(12, 'trip')), 2);
  assertEq(taperWeeks(buildPhasePattern(12, 'project')), 2);
  assertEq(taperWeeks(buildPhasePattern(12)), 1, 'default peakType is comp');
});

// IB-004: 'project' has no distinct macrocycle behaviour — it is identical to
// 'trip' (both 2-wk taper), so the Profile label must not promise a "rolling"
// taper that doesn't exist. Pin the equivalence: if someone ever gives project
// its own shape, this fails and the honest label needs revisiting too.
test('[IB-004] peakType project and trip produce identical phase patterns', () => {
  for (const w of [8, 12, 16, 24, MAX_CYCLE_WEEKS]) {
    assertEq(buildPhasePattern(w, 'project'), buildPhasePattern(w, 'trip'),
      `project === trip pattern at ${w} wk`);
  }
});

// A double block is two Base→Build cycles before Peak, so counting the
// base→build transitions is how these cases tell the two shapes apart.
const baseToBuildTransitions = pattern => {
  let n = 0;
  for (let i = 1; i < pattern.length; i++) {
    if (pattern[i - 1].phase === 'base' && pattern[i].phase === 'build') n++;
  }
  return n;
};

const basePhaseCounts = weeks => {
  const c = { base: 0, build: 0 };
  buildPhasePattern(weeks).forEach(w => { if (w.phase in c) c[w.phase]++; });
  return c;
};

test('[ADR-0002] buildPhasePattern(24) switches to double-block', () => {
  const p = buildPhasePattern(24);
  assertEq(p.length, 24);
  assertEq(baseToBuildTransitions(p), 2, 'double-block has two base→build transitions');
});

// IB-033 named the constants that were inlined in the phase-split derivation
// (BUILD_FRACTION_OF_REMAINING) and in densityRest (the DENSITY_* cluster).
// DOUBLE_BLOCK_THRESHOLD was already named but had no case at its boundary —
// only 24 wk, well inside double block, was covered — so the `>` vs `>=`
// semantics were unpinned. Pin them: naming a constant invites retuning it.
test('[IB-033] DOUBLE_BLOCK_THRESHOLD boundary: 20 wk is single block, 21 wk is double', () => {
  assertEq(baseToBuildTransitions(buildPhasePattern(20)), 1, '20 wk is AT the threshold → still single block');
  assertEq(baseToBuildTransitions(buildPhasePattern(21)), 2, '21 wk is above the threshold → double block');
});

// The BUILD_FRACTION_OF_REMAINING extraction is only a real de-duplication if
// both derivation paths keep applying the same share. Pin exact Base/Build
// counts either side of the threshold — a ratio assertion would be fragile,
// because `max(2, round(...))` makes the realised share wobble 0.286–0.4
// across the supported range. Double-block figures total both sub-blocks.
test('[IB-033] BUILD_FRACTION_OF_REMAINING applies on both derivation paths', () => {
  assertEq(basePhaseCounts(12), { base: 6, build: 3 }, 'default 12 wk, single block');
  assertEq(basePhaseCounts(20), { base: 11, build: 6 }, '20 wk = at the threshold, still single block');
  assertEq(basePhaseCounts(21), { base: 12, build: 6 }, '21 wk = first double block');
  assertEq(basePhaseCounts(MAX_CYCLE_WEEKS), { base: 25, build: 12 }, '40 wk, double block');
});

test('[ADR-0002] buildPhasePattern clamps out-of-range weeks', () => {
  assertEq(buildPhasePattern(4).length, MIN_CYCLE_WEEKS);
  assertEq(buildPhasePattern(100).length, MAX_CYCLE_WEEKS);
});

test('[ADR-0002] Program.resolveDate with cycleWeeks=16 keeps day 100 inside cycle', () => {
  const ctx = Program.resolveDate('2026-08-12', '2026-05-04', 16);
  assert(ctx && !ctx.outOfCycle, 'should be inside 16-wk cycle');
  assertEq(ctx.cycleWeeks, 16);
  assertEq(ctx.totalDays, 112);
});

test('[ADR-0002] Program.resolveDate with default cycleWeeks=12 → same day is outOfCycle', () => {
  const ctx = Program.resolveDate('2026-08-12', '2026-05-04');
  assert(!ctx || ctx.outOfCycle, '12-wk cycle ends much earlier');
});

test('[ADR-0002] Program.cycleWeeksOf falls back to default when settings missing', () => {
  assertEq(Program.cycleWeeksOf({}), DEFAULT_CYCLE_WEEKS);
  assertEq(Program.cycleWeeksOf({ cycleWeeks: 20 }), 20);
  assertEq(Program.cycleWeeksOf({ cycleWeeks: 5 }), MIN_CYCLE_WEEKS); // clamped
});

// ─── Deload semantics (volume cut, intensity held) ───────────────────────

test('[ADR-0003] Deload week (non-retest) sets deloadNote and cuts prescribedSets ~40%', () => {
  // wk4 of 12-wk cycle = deload but NOT retest (3:1 cadence — ADR-0004; retest is wk6)
  const ctx = Program.resolveDate('2026-05-25', '2026-05-04', 12); // start Mon 2026-05-04, wk4 Mon
  assert(ctx.deload && !ctx.retest, 'wk4 should be deload-only');
  assertEq(ctx.weekIdx, 4);
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assert(sess.deloadNote && /volume/i.test(sess.deloadNote), 'session should have deloadNote');
  // find the weighted pullup (started at 5 sets)
  const pull = sess.exercises.find(e => e.kind === 'pullup');
  assert(pull, 'should have pullup');
  assert(pull.prescribedSets < 5, `pullup sets should be cut, got ${pull.prescribedSets}`);
  assert(pull.prescribedSets >= 1, 'should be ≥1');
});

test('[ADR-0003] Retest week skips volume cut (it has its own structure)', () => {
  // wk6 of 12-wk cycle = retest
  const ctx = Program.resolveDate('2026-06-08', '2026-05-04', 12);
  assertEq(ctx.weekIdx, 6);
  assert(ctx.retest, 'wk6 should be retest');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assert(!sess.deloadNote, 'retest week should not emit volume-cut note');
});

// ─── ADR-0001: softened Peak phase (closes KG-B1) ────────────────────────
// start Mon 2026-05-04, 12-wk cycle → peak = wks 10–11
// Mon wk10 = 2026-07-06 · Thu wk10 = 2026-07-09 · Sat wk10 = 2026-07-11

test('[ADR-0001] Peak weighted pull-ups capped at 90% 1RM', () => {
  const ctx = Program.resolveDate('2026-07-06', '2026-05-04', 12);
  assertEq(ctx.phase, 'peak');
  const sess = Program.prescribeForContext(ctx, 'boulder');
  const pull = sess.exercises.find(e => e.kind === 'pullup');
  assert(pull, 'peak Monday should have weighted pull-ups');
  assert(pull.pctRange[1] <= 0.90, `peak pull-up ceiling must be ≤0.90, got ${pull.pctRange[1]}`);
});

test('[ADR-0001] Mon Peak does not stack campus with 7-53 hangboard', () => {
  const ctx = Program.resolveDate('2026-07-06', '2026-05-04', 12);
  const sess = Program.prescribeForContext(ctx, 'boulder');
  assert(sess.exercises.some(e => e.kind === 'hangboard'), 'peak Monday keeps the 7-53 protocol');
  assert(!sess.exercises.some(e => e.kind === 'campus'), 'campus must not share a session with 7-53 at max RPE');
});

test('[ADR-0001] no 1-5-9 / bumps / jump-catch anywhere in Peak sessions', () => {
  const banned = /1-5-9|bumps|jump-catch/i;
  for (const iso of ['2026-07-06', '2026-07-09', '2026-07-11']) {
    const ctx = Program.resolveDate(iso, '2026-05-04', 12);
    assertEq(ctx.phase, 'peak', `${iso} should resolve to peak`);
    const sess = Program.prescribeForContext(ctx, 'boulder');
    for (const ex of sess.exercises) {
      const txt = `${ex.name} ${ex.prescribed || ''}`;
      assert(!banned.test(txt), `${iso}: banned campus move in "${txt}"`);
    }
  }
});

test('[ADR-0001] Thu Peak campus is gated basic ladders at sub-max RPE', () => {
  const ctx = Program.resolveDate('2026-07-09', '2026-05-04', 12);
  const sess = Program.prescribeForContext(ctx, 'boulder');
  const campus = sess.exercises.find(e => e.kind === 'campus');
  assert(campus, 'Thu peak boulder session keeps a campus exercise');
  assert(/ladder/i.test(campus.name), `campus should be basic ladders, got "${campus.name}"`);
  assert(/gate/i.test(campus.prescribed), 'campus prescription must carry the readiness gate');
  assert(campus.rpeRange[1] <= 9, `campus RPE ceiling should be ≤9, got ${campus.rpeRange[1]}`);
});

// ─── ADR-0007: taper holds intensity, cuts volume ─────────────────────────
// start Mon 2026-05-04, 12-wk cycle → taper = wk 12; Mon wk12 = 2026-07-20

test('[ADR-0007] Taper holds near-peak intensity and cuts volume', () => {
  const ctx = Program.resolveDate('2026-07-20', '2026-05-04', 12);
  assertEq(ctx.phase, 'taper');
  const sess = Program.prescribeForContext(ctx, 'boulder');
  const hang = sess.exercises.find(e => e.kind === 'hangboard');
  const pull = sess.exercises.find(e => e.kind === 'pullup');
  assert(hang && hang.loadPctRange[0] >= 0.75,
    `taper hangboard must hold near-peak load%, got ${hang && hang.loadPctRange}`);
  assert(pull && pull.pctRange[0] >= 0.75,
    `taper pull-up must hold near-peak load%, got ${pull && pull.pctRange}`);
  assert(hang.prescribedSets <= 2 && pull.prescribedSets <= 3,
    'taper volume must stay low (the cut is volume, not intensity)');
});

test('[ADR-0001] Peak limit-boulder volume reduced (quality over fatigue)', () => {
  const thu = Program.prescribeForContext(Program.resolveDate('2026-07-09', '2026-05-04', 12), 'boulder');
  const limit = thu.exercises.find(e => e.kind === 'limit-boulder');
  assert(limit, 'Thu peak should have limit boulders');
  assert(/1–3/.test(limit.prescribed) && /power drops/i.test(limit.prescribed),
    `expected reduced-volume prescription, got "${limit.prescribed}"`);
  // KG-A13: comp peakType's Peak Saturday is now the comp simulation
  // (sat-comp-sim-boulder) — use 'trip' explicitly to keep exercising the
  // original project-boulder session this test targets.
  const sat = Program.prescribeForContext(Program.resolveDate('2026-07-11', '2026-05-04', 12, 'trip'), 'boulder');
  const proj = sat.exercises.find(e => e.kind === 'limit-boulder');
  assert(proj && /1–3/.test(proj.prescribed) && /power drops/i.test(proj.prescribed),
    `expected reduced Sat project volume, got "${proj && proj.prescribed}"`);
});

// ─── ADR-0005: hangboard protocol ladder (closes KG-B2) ──────────────────
// start Mon 2026-05-04, 12-wk cycle → Base Mon wk1 = 2026-05-04,
// Build Mon wk7 = 2026-06-15.

test('[ADR-0005] Base Monday = 7/3 repeaters + intro max-hangs, no min-edge', () => {
  const ctx = Program.resolveDate('2026-05-04', '2026-05-04', 12);
  assertEq(ctx.phase, 'base');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const hangs = sess.exercises.filter(e => e.kind === 'hangboard');
  assertEq(hangs.length, 2, 'Base Monday should prescribe exactly two hangboard blocks');
  const rep   = hangs.find(h => /repeater/i.test(h.name));
  const intro = hangs.find(h => /intro/i.test(h.name));
  assert(rep,   '7/3 repeaters missing');
  assert(intro, 'intro max-hangs missing');
  assert(!sess.exercises.some(e => /min.?edge/i.test(e.name || '')), 'min-edge protocol must be gone');
  assertEq(rep.loadPctRange, null, 'repeaters are bodyweight — no load %');
  // ADR-0013: total-system-load convention — Base intro is the Lattice band's
  // low end (80–85% of total), not "≤70% added" (which was ~90–93% true
  // intensity under the old added-only math this replaced).
  assert(intro.loadPctRange[0] >= 0.80 && intro.loadPctRange[1] <= 0.85, `intro max-hangs stay at the Lattice band's low end (80–85% of total), got ${intro.loadPctRange}`);
});

test('[ADR-0005] exactly one repeater block in Base (bonus sport repeaters gone)', () => {
  const ctx = Program.resolveDate('2026-05-04', '2026-05-04', 12);
  const sess = Program.prescribeForContext(ctx, 'sport');
  const reps = sess.exercises.filter(e => /repeater/i.test(e.name || ''));
  assertEq(reps.length, 1, 'the old sport-flavor bonus repeater block must be gone');
});

test('[ADR-0005] Build max-weight dose ≤8 total hangs at RPE 8–9 with margin cue', () => {
  const ctx = Program.resolveDate('2026-06-15', '2026-05-04', 12); // wk7 Mon = build
  assertEq(ctx.phase, 'build');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const hang = sess.exercises.find(e => e.kind === 'hangboard');
  assert(hang, 'build Monday hangboard missing');
  assert(hang.prescribedSets * hang.prescribedReps <= 8,
    `total hangs must be ≤8, got ${hang.prescribedSets}×${hang.prescribedReps}`);
  assertEq(hang.rpeRange, [8, 9]);
  assert(/reserve/i.test(hang.sets), 'margin cue ("leave 1–2s in reserve") missing');
});

// ─── ADR-0026: a second hard fingerboard day in Base and Build (IB-009) ───
// 12-wk comp cycle from Mon 2026-05-04: Base wk1–6 (wk4 deload, wk6 retest),
// Build wk7–9, Peak wk10–11, Taper wk12.
const FB_START = '2026-05-04';
const fbPlan = ({ focus = 'hybrid', days, ...over } = {}) => ({
  focus, days, settings: { anchorMode: 'startDate', startDate: FB_START, cycleWeeks: 12, peakType: 'comp', ...over }
});
const fbDay = (week, offset) => addIsoDays(FB_START, (week - 1) * 7 + offset);
// Hangs with a load, or the retest's own max hang. Repeaters are bodyweight capacity work.
const hangsHard = s => s.exercises?.some(e => (e.kind === 'hangboard' && e.loadPctRange) || e.edgeTest) || false;
const FB_SHAPES = [8, 12, 16, 20, 21, 24, 32, 40].flatMap(cycleWeeks => ['comp', 'trip'].flatMap(peakType =>
  ['boulder', 'sport', 'hybrid'].map(focus => ({ cycleWeeks, peakType, focus }))));

test('[IB-009] hard fingerboard days: two a week in Base and Build, one in Peak and Taper, in every cycle', () => {
  for (const shape of FB_SHAPES) {
    const plan = fbPlan(shape);
    buildPhasePattern(shape.cycleWeeks, shape.peakType).forEach(({ phase }, i) => {
      const hard = [0, 1, 2, 3, 4, 5, 6].filter(d => hangsHard(Program.build(plan, fbDay(i + 1, d))));
      assertEq(hard, phase === 'base' || phase === 'build' ? [0, 3] : [0], `${JSON.stringify(shape)} wk${i + 1} ${phase}`);
    });
  }
});

test('[IB-009] a Base or Build Thursday opens with 2 × 3 max hangs in the same band as that phase\'s Monday', () => {
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (const [week, monday] of [[1, 'Max hangs (intro)'], [2, 'Max hangs (intro)'], [7, 'Max-Weight 10s'], [8, 'Max-Weight 10s']]) {
      const thu = Program.build(fbPlan({ focus }), fbDay(week, 3));
      // Week 1's Monday is the strength test (ADR-0025), so its band is read off week 2.
      const mon = Program.build(fbPlan({ focus }), fbDay(Math.max(week, 2), 0)).exercises.find(e => e.name === monday);
      const [hang, ...climbing] = thu.exercises;
      const at = `${focus} wk${week}`;
      assertEq([hang.kind, hang.hang, hang.prescribedSets, hang.prescribedReps], ['hangboard', '10s weighted', 2, 3], at);
      assertEq([hang.loadPctRange, hang.rpeRange, hang.rest], [mon.loadPctRange, mon.rpeRange, mon.rest], `${at}: same band and effort`);
      assert(/^3 hangs × 2 sets/.test(hang.sets), `${at}: the text must match the numbers: ${hang.sets}`);
      assert(hang.name !== monday && /thursday/i.test(hang.name), `${at}: its own name, its own history: ${hang.name}`);
      assert(climbing.length && climbing.every(e => e.kind !== 'hangboard'), `${at}: the climbing follows`);
      assert(/^Max hangs \+ /.test(thu.label), `${at}: the title says so: ${thu.label}`);
    }
  }
});

test('[IB-009] the climbing on a Base or Build Thursday is the same as before, ramp and energy system included', () => {
  const climbing = (week, focus) => Program.build(fbPlan({ focus }), fbDay(week, 3)).exercises.slice(1);
  assertEq(climbing(1, 'boulder').map(e => [e.name, e.prescribedTarget.value]), [['Projecting (mid-grade)', 75]]);
  assertEq(climbing(7, 'boulder').map(e => [e.name, e.prescribedTarget.value]), [['Limit boulders', 4]]);
  assertEq(climbing(8, 'sport').map(e => [e.name, e.prescribedTarget.value]), [['60/60 intervals', 20]]);
  const ramped = Program.build(fbPlan({ focus: 'sport' }), fbDay(2, 3));
  assertEq(ramped.energySystem, 'Aerobic capacity', 'the Base ramp finds its sessions by this');
  assertEq(ramped.exercises[1].prescribedTarget, { value: 11, unit: 'routes' }, 'week 2 still ramps 10 → 11');
  assert(!ramped.exercises[0].rampedFrom && ramped.exercises[0].prescribedSets === 2, 'and never the hangs');
});

test('[IB-009] a recovery week cuts the Thursday hangs like everything else', () => {
  for (const week of [4, 6]) { // deload, and the deload that carries the retest
    const thu = Program.build(fbPlan(), fbDay(week, 3));
    assertEq(thu.exercises[0].prescribedSets, 1, `wk${week}`);
    assert(/deload/i.test(thu.exercises[0].sets) && thu.deloadNote, `wk${week}: and says why`);
  }
  const cut = Program.build(fbPlan({ earlyVolumeCuts: [{ from: fbDay(7, 0), to: fbDay(8, 0) }] }), fbDay(7, 3));
  assertEq(cut.exercises[0].prescribedSets, 1, 'an accepted early cut as well');
});

// Stored results are matched by their place in the list, so a hang put in front of a day
// already logged would show Thursday's climbing under "max hangs".
test('[IB-009] a Thursday logged before the hangs existed keeps the list it was logged with', () => {
  const thu = fbDay(8, 3), sat = fbDay(8, 5);
  const circuit = over => ({ sessionId: 'thu-6060-threshold', exercises: [{ name: '60/60 intervals', kind: 'circuit', actual: {}, notes: '', ...over }] });
  const build = (day, iso = thu) => Program.build(fbPlan({ focus: 'sport', days: { [thu]: day } }), iso);
  const names = s => s.exercises.map(e => e.name);
  for (const logged of [{ actual: { reps: 20, rpe: 8 } }, { notes: 'felt good' }, { actual: '20 min RPE 8' }]) {
    const s = build(circuit(logged));
    assertEq([names(s), s.label], [['60/60 intervals'], '60/60 threshold intervals (Build)'], JSON.stringify(logged));
    assert(!build(circuit(logged), sat).densityNote, 'only two hard days that week, so Saturday keeps its volume');
  }
  assertEq(names(build({ ...circuit({}), status: 'completed' })), ['60/60 intervals'], 'marked completed without numbers is done as well');
  const both = ['Thursday max hangs', '60/60 intervals'];
  assertEq(names(build(circuit({}))), both, 'opened or checked in, but nothing logged: the new session');
  assertEq(names(build(undefined)), both);
  assertEq(names(build({ readiness: { sleep: 4 } })), both);
  const withHang = name => ({ exercises: [{ name, kind: 'hangboard', actual: {}, notes: '' }, circuit({ actual: { reps: 20 } }).exercises[0]] });
  assertEq(names(build(withHang('Thursday max hangs'))), both, 'hangs skipped, climbing logged: still two lines');
  assertEq(names(build(withHang('Thursday max hangs — off'))), both, 'logged during a finger-tweak return: still two lines');
  assertEq(names(build(circuit({ actual: { reps: 20 } }), addIsoDays(thu, 7))), both, 'and the next Thursday is not affected');
});

// ─── ADR-0006: PE two-band model (closes KG-C5) ──────────────────────────
// Band 1 (aerobic power / anaerobic capacity) lives in Build; band 2
// (anaerobic lactic, RPE 9.5–10) only inside the final ≤4 weeks, with
// interval rest tightening 5s per week toward the goal (density progression).

test('[ADR-0006] Build sport Thursday is 60/60 threshold at RPE 7–8.5', () => {
  // wk8 (even → sport flavor) Thu = 2026-06-25. Uses 'sport' focus explicitly
  // (not 'hybrid') — ADR-0010 fixes hybrid Build Thursday to thu-limit every
  // week, so this session's properties are exercised via sport-focus instead,
  // which stays byte-identical to pre-ADR-0010 behavior.
  const ctx = Program.resolveDate('2026-06-25', '2026-05-04', 12);
  assertEq(ctx.phase, 'build');
  assertEq(ctx.flavor, 'sport');
  const sess = Program.prescribeForContext(ctx, 'sport');
  assertEq(sess.sessionId, 'thu-6060-threshold');
  const iv = sess.exercises.find(e => e.kind === 'circuit');
  assert(iv, '60/60 circuit missing');
  assert(iv.rpeRange[1] <= 8.5, `band-1 ceiling is RPE 8.5, got ${iv.rpeRange[1]}`);
});

test('[ADR-0006] RPE ≥9.5 interval work never appears outside the final 4 weeks', () => {
  for (let wk = 1; wk <= 8; wk++) {           // wks 9–12 are the final-4 window
    for (const off of [3, 5]) {                // Thu, Sat of each week
      const iso = addIsoDays('2026-05-04', (wk - 1) * 7 + off);
      const sess = Program.prescribeForContext(Program.resolveDate(iso, '2026-05-04', 12), 'hybrid');
      const lactic = (sess.exercises || []).filter(e => e.kind === 'circuit' && e.rpeRange && e.rpeRange[0] >= 9.5);
      assertEq(lactic.length, 0, `wk${wk} ${iso}: band-2 lactic work outside the final 4 weeks`);
    }
  }
});

test('[ADR-0006] Peak sport Thursday is 30/30 lactic with density-cut rest', () => {
  // wk10 Thu = 2026-07-09; weeksLeft 2 → 4:00 base − 10s = 3:50 between sets
  const ctx = Program.resolveDate('2026-07-09', '2026-05-04', 12);
  assertEq(ctx.phase, 'peak');
  const sess = Program.prescribeForContext(ctx, 'sport');
  assertEq(sess.sessionId, 'thu-3030-lactic');
  const iv = sess.exercises[0];
  assert(iv.rpeRange[0] >= 9.5, `band-2 floor is RPE 9.5, got ${iv.rpeRange[0]}`);
  assert(iv.prescribed.includes('3:50'), `wk10 rest should be density-cut to 3:50, got "${iv.prescribed}"`);
});

// IB-011: ADR-0006's 2026-08-06 addendum rests on the ramp being SMALL — 20s
// total, floor never reached. Pin the whole sequence so the addendum can't
// silently stop being true (and so nobody "fixes" the ramp by steepening it,
// which would push the 30/30 glycolytic — the wrong direction under G3).
test('[IB-011] the ADR-0006 density ramp totals 20s and never reaches the 2:30 floor', () => {
  const start = '2026-05-04';                       // 12-wk comp cycle
  const satsByWeeksLeft = { 3: '2026-07-04', 2: '2026-07-11' };
  assert(Program.prescribeForContext(Program.resolveDate(satsByWeeksLeft[3], start, 12), 'sport')
    .exercises[0].prescribed.includes('3:55'), 'weeksLeft 3 → 3:55');
  // Peak Thursdays carry the ramp too (it is wired onto band 2, not only band 1)
  const thu = wl => Program.prescribeForContext(Program.resolveDate(wl, start, 12), 'sport').exercises[0].prescribed;
  assert(thu('2026-07-09').includes('3:50'), `weeksLeft 2 → 3:50, got "${thu('2026-07-09')}"`);
  assert(thu('2026-07-16').includes('3:45'), `weeksLeft 1 → 3:45, got "${thu('2026-07-16')}"`);
  // Nothing in the window ever drops to the 150s floor: the deepest cut is 3:40.
  for (const iso of ['2026-07-04', '2026-07-09', '2026-07-11', '2026-07-16']) {
    for (const flavor of ['sport', 'boulder']) {
      const sess = Program.prescribeForContext(Program.resolveDate(iso, start, 12), flavor);
      for (const ex of sess.exercises) {
        assert(!/\b2:[0-5]\d\b/.test(ex.prescribed || ''),
          `${iso}/${flavor}: rest fell into the 2:xx floor range — ramp steepened? got "${ex.prescribed}"`);
      }
    }
  }
});

test('[ADR-0006] Sat 4×4 rest tightens only inside the final 4 weeks', () => {
  // wk9 Sat = 2026-07-04 (weeksLeft 3): 4:00 − 5s = 3:55
  const wk9 = Program.prescribeForContext(Program.resolveDate('2026-07-04', '2026-05-04', 12), 'sport');
  assertEq(wk9.sessionId, 'sat-4x4-build');
  assert(wk9.exercises[0].prescribed.includes('3:55'), `expected 3:55 rest, got "${wk9.exercises[0].prescribed}"`);
  // wk8 Sat = 2026-06-27 (weeksLeft 4): outside the window → default 4 min
  const wk8 = Program.prescribeForContext(Program.resolveDate('2026-06-27', '2026-05-04', 12), 'sport');
  assertEq(wk8.sessionId, 'sat-4x4-build');
  assert(wk8.exercises[0].prescribed.includes('4 min'), `expected default 4 min rest, got "${wk8.exercises[0].prescribed}"`);
});

test('[ADR-0006] Sat boulder triples: open-climb mileage is optional (single-system)', () => {
  // wk7 Sat = 2026-06-20, build phase, boulder flavor (KG-B12: triples are Build-only)
  const sess = Program.prescribeForContext(Program.resolveDate('2026-06-20', '2026-05-04', 12), 'boulder');
  assertEq(sess.sessionId, 'sat-boulder-triples');
  const open = sess.exercises.find(e => e.kind === 'open-climb');
  assert(open && open.optional === true, 'open-climb cool-down must be optional');
});

// ─── ADR-0007 remainder: peakType taper + rest-before-goal + volume cut ──

test('[ADR-0007] resolveDate peakType=trip stretches taper to 2 wks', () => {
  // 12-wk trip layout: peak wks 9–10, taper wks 11–12 → wk11 Mon = 2026-07-13
  const comp = Program.resolveDate('2026-07-13', '2026-05-04', 12, 'comp');
  const trip = Program.resolveDate('2026-07-13', '2026-05-04', 12, 'trip');
  assertEq(comp.phase, 'peak');
  assertEq(trip.phase, 'taper');
});

test('[ADR-0007] day before the goal is a forced rest day (rest-pre-goal)', () => {
  // 12-wk cycle from 2026-05-04 ends 2026-07-26 → day before = Sat 2026-07-25
  const ctx = Program.resolveDate('2026-07-25', '2026-05-04', 12);
  assertEq(ctx.slot, 'sat-main', 'fixture: totalDays−2 lands on a Saturday main slot');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assertEq(sess.sessionId, 'rest-pre-goal');
  assert(sess.isRest, 'must be a rest day');
});

test('[ADR-0007] taper week gets a step volume cut with taperNote, intensity held', () => {
  const ctx = Program.resolveDate('2026-07-20', '2026-05-04', 12); // taper Mon wk12
  assertEq(ctx.phase, 'taper');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assert(sess.taperNote && /volume cut/i.test(sess.taperNote), 'taperNote missing');
  const pull = sess.exercises.find(e => e.kind === 'pullup');
  // KG-B13: template now authors full pre-cut volume (4), so the single
  // taper cut lands at 2 — the "2 × 2" the reps text already states — not
  // the pre-fix double-cut result of 1.
  assertEq(pull.prescribedSets, 2, 'taper pull-up 4 (pre-cut) sets → cut to 2');
  assert(pull.pctRange[0] >= 0.75, 'intensity must be held through the taper cut');
});

// ─── IB-069: core program.js exports that had no direct coverage ──────────
// Found by the pass-44 L6 sweep (exported symbols no test case referenced).
// These are small, but each is stated as an invariant in the domain-invariants
// skill, so an unpinned one is a claim no test would catch going stale.

test('[IB-069] PHASE_PATTERN is the frozen 12-week COMP pattern, not "whatever the default is"', () => {
  // Both the ADR-0002 addendum and the domain-invariants skill describe this
  // export as buildPhasePattern(12) — a back-compat shape. It must therefore
  // NOT track DEFAULT_CYCLE_WEEKS: re-tuning the default must not re-shape it.
  assertEq(PHASE_PATTERN.length, 12);
  const expected = buildPhasePattern(12, 'comp');
  assertEq(JSON.stringify(PHASE_PATTERN), JSON.stringify(expected),
    'PHASE_PATTERN must equal buildPhasePattern(12, "comp")');
  // comp ⇒ a single taper week (trip/project would give 2) — the peakType half
  // of the contract, which a bare buildPhasePattern(12) call would default into
  // silently rather than state.
  assertEq(PHASE_PATTERN.filter(w => w.phase === 'taper').length, 1,
    'comp pattern has exactly one taper week');
});

test('[IB-069] clampCycleWeeks bounds, rounds, and falls back on garbage', () => {
  assertEq(clampCycleWeeks(MIN_CYCLE_WEEKS - 5), MIN_CYCLE_WEEKS, 'clamps up to the floor');
  assertEq(clampCycleWeeks(MAX_CYCLE_WEEKS + 5), MAX_CYCLE_WEEKS, 'clamps down to the ceiling');
  assertEq(clampCycleWeeks(MIN_CYCLE_WEEKS), MIN_CYCLE_WEEKS, 'floor itself is allowed');
  assertEq(clampCycleWeeks(MAX_CYCLE_WEEKS), MAX_CYCLE_WEEKS, 'ceiling itself is allowed');
  assertEq(clampCycleWeeks(12.4), 12, 'rounds to nearest');
  assertEq(clampCycleWeeks(12.6), 13, 'rounds to nearest');
  assertEq(clampCycleWeeks('16'), 16, 'numeric strings coerce');
  // Number(x) || DEFAULT means every falsy/NaN input lands on the default,
  // including 0 — that is the intended behaviour, not an accident.
  for (const junk of [null, undefined, 0, '', 'abc', NaN]) {
    assertEq(clampCycleWeeks(junk), DEFAULT_CYCLE_WEEKS,
      `garbage input ${JSON.stringify(junk)} should fall back to the default`);
  }
});

test('[IB-069] cycleDays is clampCycleWeeks × 7, so it inherits the same guards', () => {
  assertEq(cycleDays(12), 84);
  assertEq(cycleDays(MAX_CYCLE_WEEKS + 100), MAX_CYCLE_WEEKS * 7, 'out-of-range weeks are clamped first');
  assertEq(cycleDays('abc'), DEFAULT_CYCLE_WEEKS * 7, 'garbage falls back before multiplying');
});

test('[IB-069] weekFlavor alternates boulder (odd) / sport (even) from week 1', () => {
  assertEq(weekFlavor(1), 'boulder');
  assertEq(weekFlavor(2), 'sport');
  assertEq(weekFlavor(11), 'boulder');
  assertEq(weekFlavor(12), 'sport');
});

// ─── IB-013 / ADR-0025: the strength test that opens a cycle ──────────────
// Week 1's Monday tests both maxes, so the cycle's loads start from what the athlete
// can hold now. 2026-05-04 is a Monday.

const CYCLE_START = '2026-05-04';
const WEEK2 = addIsoDays(CYCLE_START, 7);
const cyclePlan = (settings = {}, days = {}) => ({
  focus: 'boulder', days,
  settings: { anchorMode: 'startDate', startDate: CYCLE_START, cycleWeeks: 12, peakType: 'comp', ...settings }
});
// Benchmarks whose history holds these tests: [days from the cycle start, max hang, pull-up].
const testedOn = (...entries) => ({
  bodyweight: 70, maxHang20mm: 20, pullup1RM: 30,
  history: entries.map(([day, maxHang20mm, pullup1RM]) => ({ date: addIsoDays(CYCLE_START, day), maxHang20mm, pullup1RM }))
});
const NEVER = testedOn();
const JUST_TESTED = testedOn([-3, 20, 30]);
const exNames = s => s.exercises.map(e => e.name);

test('[IB-013] a cycle opens with a strength test: the two retest lifts, then the usual core and S&C', () => {
  const normal = Program.build(cyclePlan(), CYCLE_START, JUST_TESTED);
  assertEq([normal.sessionId, normal.isRetest, normal.testNote], ['mon-hangboard-base', undefined, undefined], 'fixture');
  const s = Program.build(cyclePlan(), CYCLE_START, NEVER);
  assertEq([s.sessionId, s.isRetest, s.cycleStart], ['mon-cycle-test', true, true]);
  assertEq(exNames(s), ['Max 10s hang on 20mm edge', '1RM weighted pull-up', 'Core', 'S&C / press & shoulder block']);
  assert(s.exercises.slice(0, 2).every(e => inputVisibility(e).kg), 'both results need a kg field');
  assertEq(s.exercises.slice(2), normal.exercises.slice(3), 'core and S&C are those of any Base Monday');
  assert(/a few seconds in reserve \(RPE 8\.5\)/.test(s.exercises[0].prescribed), s.exercises[0].prescribed);
  assert(/a rep in reserve/.test(s.exercises[1].prescribed), s.exercises[1].prescribed);
  assertEq(s.notes, [s.testNote]);
  assert(/bodyweight in Profile/.test(s.testNote), s.testNote);
});

test('[IB-013] the retest at the end of Base and the one after the goal read as before', () => {
  const hang = 'find heaviest 10s hold (RPE 9.5 cap) · 3–5 min rest between attempts';
  const pull = 'work up to 1 hard rep · 3–5 min rest between attempts';
  const base = Program.build(cyclePlan(), addIsoDays(CYCLE_START, 35), NEVER);
  const goal = Program.build(cyclePlan(), addIsoDays(CYCLE_START, 85), NEVER);
  assertEq([base.sessionId, goal.sessionId], ['mon-retest', 'post-goal-retest'], 'fixture');
  for (const s of [base, goal]) {
    assertEq([s.cycleStart, s.testNote], [undefined, undefined], s.sessionId);
    assertEq(s.exercises.slice(0, 2).map(e => e.prescribed), [hang, pull], s.sessionId);
  }
  assertEq([base.exercises.length, goal.exercises.length, goal.exercises[1].optional], [4, 2, true]);
});

test('[IB-013] in every plan shape only the first Monday becomes a test, and not a week before a retest', () => {
  const same = (plan, iso, msg) => assertEq(Program.build(plan, iso, NEVER), Program.build(plan, iso, JUST_TESTED), msg);
  for (const peakType of ['comp', 'trip']) {
    for (let cycleWeeks = MIN_CYCLE_WEEKS; cycleWeeks <= MAX_CYCLE_WEEKS; cycleWeeks++) {
      const plan = cyclePlan({ cycleWeeks, peakType });
      const pattern = buildPhasePattern(cycleWeeks, peakType);
      for (let wk = 1; wk <= cycleWeeks; wk++) {
        const mon = addIsoDays(CYCLE_START, (wk - 1) * 7);
        const label = `${cycleWeeks}wk ${peakType}, week ${wk}`;
        if (wk === 1 && !pattern[1].retest) assertEq(Program.build(plan, mon, NEVER).sessionId, 'mon-cycle-test', label);
        else same(plan, mon, label);
      }
    }
  }
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (let d = 1; d < 84; d++) same({ ...cyclePlan(), focus }, addIsoDays(CYCLE_START, d), `${focus}, day ${d}`);
  }
});

test('[IB-013] a lift tested in the two weeks before that Monday is not tested again', () => {
  const on = (...entries) => Program.build(cyclePlan(), CYCLE_START, testedOn(...entries));
  assertEq(on([-14, 20, 30]).sessionId, 'mon-hangboard-base', 'both tested 14 days before');
  assertEq(on([-15, 20, 30]).sessionId, 'mon-cycle-test', '15 days is too old');
  assertEq(on([-12, 20, null], [-3, null, 30]), on([-3, 20, 30]), 'the two lifts may come from two days');

  // What the retest after a goal leaves behind: a fresh hang, no pull-up.
  const pull = on([-3, 20, null]), normal = on([-3, 20, 30]);
  assertEq([pull.sessionId, pull.isRetest, pull.cycleStart], ['mon-hangboard-base', true, true], 'same id, so the hangs keep their loads');
  assertEq(exNames(pull), ['7/3 Repeaters', 'Max hangs (intro)', '1RM weighted pull-up', 'Core', 'S&C / press & shoulder block']);
  assertEq(pull.exercises.filter((_, i) => i !== 2), normal.exercises.filter((_, i) => i !== 2), 'the hangs are still the usual ones');
  assert(/last two weeks/.test(pull.testNote), pull.testNote);
  assertEq(on([-3, null, 30]).sessionId, 'mon-cycle-test', 'a fresh pull-up says nothing about the fingers');

  // Saving the result must not turn the page into another session, and neither may a later test.
  assertEq(on([0, 22, 32]).sessionId, 'mon-cycle-test', 'saved today');
  assertEq(on([35, 24, 34]).sessionId, 'mon-cycle-test', 'the page looked at again after the retest');
});

test('[IB-013] a first Monday that went by without its session hands the test to the next one, once', () => {
  const lift = (kind, name, actual = {}) => ({ kind, name, actual, notes: '' });
  const opened = { status: 'partial', sessionId: 'mon-cycle-test', exercises: [lift('test', 'Max 10s hang on 20mm edge')] };
  const idOn = (iso, { first, today = iso, settings } = {}) =>
    Program.build(cyclePlan(settings, first ? { [CYCLE_START]: first } : {}), iso, NEVER, null, today).sessionId;

  assertEq(idOn(WEEK2), 'mon-cycle-test', 'nothing logged: missed, or the cycle began midweek');
  assertEq(idOn(WEEK2, { first: { ...opened, status: 'missed' } }), 'mon-cycle-test', 'opened, then marked missed');
  assertEq(idOn(WEEK2, { first: { status: 'completed', sessionId: 'readiness-rest-swap', exercises: [lift('skill', 'Drill', { done: true })] } }),
    'mon-cycle-test', 'swapped for a light day');
  assertEq(idOn(WEEK2, { first: { ...opened, status: 'missed', exercises: [{ ...opened.exercises[0], notes: 'ill' }] } }), 'mon-cycle-test', 'a note is not a test');
  assertEq(idOn(WEEK2, { first: { ...opened, exercises: [...opened.exercises, lift('core', 'Core', { done: true })] } }), 'mon-cycle-test', 'only the core work was done');
  const hangsOnly = { status: 'partial', sessionId: 'mon-hangboard-base', exercises: [lift('hangboard', 'Max hangs (intro)', { kg: 5 }), lift('test', '1RM weighted pull-up')] };
  assertEq(Program.build(cyclePlan({}, { [CYCLE_START]: hangsOnly }), WEEK2, testedOn([-3, 20, null]), null, WEEK2).label, 'Hangboard (base) + pull-up test', 'a page with only the pull-up test: hangs done, test not');
  // A comp plan's start is worked out backwards, so it is often a Monday already gone.
  assertEq(idOn(WEEK2, { settings: { anchorMode: 'compDate', startDate: null, compDate: '2026-07-26' } }), 'mon-cycle-test');

  assertEq(idOn(WEEK2, { first: { ...opened, status: 'completed' } }), 'mon-hangboard-base', 'marked completed');
  assertEq(idOn(WEEK2, { first: { ...opened, exercises: [lift('test', 'Max 10s hang on 20mm edge', { kg: 22 })] } }), 'mon-hangboard-base', 'a result logged');
  assertEq(idOn(WEEK2, { first: { sessionId: 'mon-hangboard-base', exercises: [lift('hangboard', '7/3 Repeaters', { rpe: 8 })] } }), 'mon-hangboard-base', 'trained as an ordinary Monday');

  assertEq(idOn(WEEK2, { today: CYCLE_START }), 'mon-hangboard-base', 'looking ahead from week 1 shows one test, not two');
  assertEq(idOn(WEEK2, { today: null }), 'mon-hangboard-base', 'the schedule as planned has one test');
  assertEq(idOn(addIsoDays(CYCLE_START, 14)), 'mon-hangboard-base', 'week 3 never tests: someone who does not log must not be tested every week');
  assertEq(idOn(WEEK2, { settings: { cycleWeeks: 8 } }), 'mon-hangboard-base', 'an 8-week comp cycle retests the week after');
  // Tested 10 days before the cycle: week 1 asks for no test, so there is none to pass on.
  assertEq(Program.build(cyclePlan(), WEEK2, testedOn([-10, 20, 30]), null, WEEK2).sessionId, 'mon-hangboard-base', 'missed, but no test was due');
  assertEq(Program.build(cyclePlan(), WEEK2, testedOn([-15, 20, 30]), null, WEEK2).sessionId, 'mon-cycle-test', 'missed, and one was due');
});

test('[IB-013] no max test on a sore finger or elbow: the usual Monday, and the test waits a week', () => {
  const log = (pain, ...exercises) => ({ status: 'partial', sessionId: 'mon-hangboard-base', readiness: { pain }, exercises });
  const on = (iso, days, benchmarks = NEVER) => Program.build(cyclePlan({}, days), iso, benchmarks, null, iso);
  const usual = on(CYCLE_START, {}, JUST_TESTED);
  for (const pain of [{ value: 3 }, { value: 7 }, { settledByMorning: false }]) {
    for (const benchmarks of [NEVER, testedOn([-3, 20, null])]) {
      const { testNote, notes, ...rest } = on(CYCLE_START, { [CYCLE_START]: log(pain) }, benchmarks);
      const { notes: usualNotes, ...usualRest } = usual;
      assertEq(rest, usualRest, JSON.stringify(pain));
      assert(/^No strength test today/.test(testNote), testNote);
      assertEq(notes, [...usualNotes, testNote]);
    }
  }
  assertEq(on(CYCLE_START, { [CYCLE_START]: log({ value: 2 }) }).sessionId, 'mon-cycle-test', 'green pain does not stop it');
  assertEq(on(CYCLE_START, { [CYCLE_START]: log({ value: 7 }) }, JUST_TESTED), usual, 'no test was due, so there is nothing to say');

  const hangs = { kind: 'hangboard', name: 'Max hangs (intro)', actual: { kg: 5 }, notes: '' };
  const tested = { kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 22 }, notes: '' };
  assertEq(on(WEEK2, { [CYCLE_START]: log({ value: 4 }, hangs) }).sessionId, 'mon-cycle-test', 'trained on a sore finger: the test is still to come');
  assertEq(on(WEEK2, { [CYCLE_START]: log({ value: 4 }, hangs), [WEEK2]: log({ value: 4 }) }).sessionId, 'mon-hangboard-base', 'still sore');
  assertEq(on(WEEK2, { [CYCLE_START]: log({ value: 4 }, tested) }).sessionId, 'mon-hangboard-base', 'sore after the test: it was done');
  assertEq(on(CYCLE_START, { [CYCLE_START]: log({ value: 4 }, tested) }).sessionId, 'mon-cycle-test', 'a logged test stays on its page');
});

test('[IB-013] a day with something logged keeps the session it was logged as', () => {
  const lift = (kind, name, actual = {}) => ({ kind, name, actual, notes: '' });
  const build = (benchmarks, ...exercises) => Program.build(cyclePlan({}, { [CYCLE_START]: { status: 'partial', exercises } }), CYCLE_START, benchmarks);
  const repeaters = lift('hangboard', '7/3 Repeaters', { kg: 0, rpe: 8 }), intro = lift('hangboard', 'Max hangs (intro)', { kg: 6 });
  // Logged before there was a test: redrawn as one, the 0 and 6 kg would be offered as the new maxes.
  assertEq(build(NEVER, repeaters, intro).sessionId, 'mon-hangboard-base');
  // A fresh result that arrives later (another device) must not hide what was logged here.
  assertEq(build(JUST_TESTED, lift('test', 'Max 10s hang on 20mm edge', { kg: 22 }), lift('test', '1RM weighted pull-up')).sessionId, 'mon-cycle-test');
  const pull = build(NEVER, repeaters, intro, lift('test', '1RM weighted pull-up', { kg: 32 }));
  assertEq([pull.sessionId, exNames(pull)[2]], ['mon-hangboard-base', '1RM weighted pull-up']);
  // Opened for a check-in only: nothing to protect yet.
  assertEq(build(NEVER, lift('hangboard', '7/3 Repeaters')).sessionId, 'mon-cycle-test');
});

test('[IB-013] on the test day a rest swap and an early volume cut still work, and Lighter scales nothing', () => {
  const on = (readiness, settings) => Program.build(cyclePlan(settings), CYCLE_START, NEVER, readiness);
  const plain = on(null);
  const swap = on({ label: 'suggestRest', acceptRestSwap: true });
  assertEq([swap.sessionId, swap.isRetest, swap.testNote], ['readiness-rest-swap', undefined, undefined]);
  for (const label of ['lighter', 'suggestRest']) {
    const s = on({ label });
    assertEq(s.exercises, plain.exercises, label);
    assertEq(s.notes, [plain.testNote], 'a max test is not scaled, so nothing on the page may say so');
  }
  const cut = on(null, { earlyVolumeCuts: [{ from: CYCLE_START, to: WEEK2 }] });
  assertEq(cut.exercises.slice(0, 2), plain.exercises.slice(0, 2), 'the tests are not volume');
  assert(cut.exercises[2].prescribed !== plain.exercises[2].prescribed, 'the core work is cut like on any Monday');
  assertEq(cut.notes, [cut.deloadNote, cut.testNote]);
});
