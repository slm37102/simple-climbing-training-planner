// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS, clampCycleWeeks, cycleDays, weekFlavor } from '../../js/cycle.js';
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

test('[ADR-0004] every fourth week of a Base or a Build is a recovery week, in both blocks of a long plan, too', () => {
  for (let weeks = MIN_CYCLE_WEEKS; weeks <= MAX_CYCLE_WEEKS; weeks++) for (const peakType of ['comp', 'trip', 'project']) {
    let inPhase = 0;
    buildPhasePattern(weeks, peakType).forEach(({ phase, deload, retest }, i, pattern) => {
      inPhase = phase === pattern[i - 1]?.phase ? inPhase + 1 : 1;
      const isDue = ['base', 'build'].includes(phase) && inPhase % 4 === 0 && !pattern[i + 1].retest; // the retest is one itself
      assertEq(deload, isDue || retest, `${weeks}wk ${peakType}, wk${i + 1}`);
    });
  }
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
  assert(/only if you can do/.test(campus.prescribed), 'campus prescription must carry the readiness gate');
  assert(campus.rpeRange[1] <= 9, `campus RPE ceiling should be ≤9, got ${campus.rpeRange[1]}`);
});

// ─── IB-018: outside a bouldering plan, a dynamic problem and no campus board (ADR-0001 addendum) ──

const DYNAMIC = 'make the first one dynamic, on big holds with a good landing · ', CAMPUS = 'Campus board: basic ladders (1-3-5, matched feet)';
// A plan from Mon 2026-05-04, and the date of a weekday in it (0 = Mon, 3 = Thu).
const mixedPlan = (focus, days = {}, settings = {}) => ({ focus, days, settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp', ...settings } });
const dayOf = (week, weekday) => datesAddDays('2026-05-04', (week - 1) * 7 + weekday);
const limitOf = s => s.exercises?.find(ex => ex.name === 'Limit boulders');

test('[IB-018] a hybrid or a sport plan has no campus board: a limit-bouldering Thursday starts with a dynamic problem, except in a recovery week', () => {
  for (const focus of ['hybrid', 'sport']) for (const [cycleWeeks, peakType] of [[8, 'comp'], [8, 'trip'], [12, 'comp'], [12, 'trip'], [24, 'comp']]) for (const belayer of [undefined, false, true]) {
    const found = [];
    buildPhasePattern(cycleWeeks, peakType).forEach(({ phase }, i) => {
      for (let weekday = 0; weekday < 7; weekday++) {
        const iso = dayOf(i + 1, weekday), s = Program.build(mixedPlan(focus, { [iso]: { belayer } }, { cycleWeeks, peakType }), iso), at = `${focus} ${cycleWeeks} ${peakType}, belayer ${belayer}, wk${i + 1} day ${weekday}`;
        assert(!/campus/i.test(JSON.stringify(s)), `${at}: ${s.label}`);
        const limit = limitOf(s), hard = phase === 'build' || phase === 'peak', boulders = focus === 'hybrid' && (phase === 'build' || i % 2 === 0);
        assertEq(!!limit, weekday === 3 && hard && (belayer === false || (belayer === undefined && boulders)), at);
        assertEq(/dynamic/.test(JSON.stringify(s)), !!limit && !s.deload, at);
        if (limit && !s.deload) { assert(limit.prescribed.startsWith(DYNAMIC), `${at}: ${limit.prescribed}`); found.push(i + 1); }
      }
    });
    if (focus === 'hybrid' && cycleWeeks === 12 && peakType === 'comp' && belayer === undefined) assertEq(found, [7, 8, 9, 11]);
  }
});

test('[IB-018] nothing dynamic with a sore finger, nor on a day with less volume, which in Peak leaves one sequence', () => {
  for (const week of [7, 11]) {
    const iso = dayOf(week, 3), since = dayOf(week, 0);
    const page = ({ pain, cut, label, fingerTweak } = {}) => Program.build(mixedPlan('hybrid', { [iso]: { readiness: { pain } } }, cut && { earlyVolumeCuts: [{ from: since, to: dayOf(week + 1, 0), ...cut }] }),
      iso, { bodyweight: 70, maxHang20mm: 20, fingerTweak }, { label });
    for (const [what, isDynamic, state] of [
      ['no check-in', true], ['pain 2', true, { pain: { value: 2 } }],
      ['pain 3', false, { pain: { value: 3 } }], ['pain 7', false, { pain: { value: 7 } }], ['worse this morning', false, { pain: { settledByMorning: false } }], ['a return', false, { fingerTweak: { armedAt: since, ceilingPct: 0.85 } }],
      ['an early cut', false, { cut: {} }], ['the first week back from a break', false, { cut: { afterBreak: true } }], ['a Lighter day', false, { label: 'lighter' }]
    ]) assertEq(limitOf(page(state)).prescribed.startsWith(DYNAMIC), isDynamic, `week ${week}, ${what}`);
    // Without an answer that day, the last one of the past week counts.
    const after = (answers, today) => limitOf(Program.build(mixedPlan('hybrid', Object.fromEntries([...answers, [0, today]].map(([ago, value]) => [datesAddDays(iso, -ago), { readiness: { pain: { value } } }]))), iso, { bodyweight: 70, maxHang20mm: 20 })).prescribed.startsWith(DYNAMIC);
    assertEq([after([[1, 4]]), after([[7, 4]]), after([[8, 4]]), after([[3, 4], [1, 2]]), after([[3, 1], [1, 4]]), after([[1, 4]], 1), after([[-1, 4]])], [false, false, true, true, false, true, true], `week ${week}`);
    const usual = page();
    const { targetRange, ...limit } = limitOf(usual); // how far it may go is not for a sore finger (IB-260)
    assertEq(page({ pain: { value: 4 } }).exercises, usual.exercises.map(ex => (ex === limitOf(usual) ? { ...limit, prescribed: ex.prescribed.replace(DYNAMIC, '') } : ex)), `week ${week}: the rest of the page stays`);
  }
});

test('[IB-018] the rest of those Thursdays is as in a bouldering plan, which keeps its campus board and asks for nothing dynamic', () => {
  for (const [week, label] of [[7, 'Max hangs + Limit Bouldering (Build)'], [11, 'Limit Bouldering (Peak)']]) {
    const [mixed, all] = ['hybrid', 'boulder'].map(focus => Program.build(mixedPlan(focus), dayOf(week, 3)));
    assertEq(mixed.label, label);
    assertEq(mixed.exercises, all.exercises.filter(ex => ex.kind !== 'campus').map(ex => (ex === limitOf(all) ? { ...ex, prescribed: DYNAMIC + ex.prescribed } : ex)), `week ${week}`);
  }
  // Thursday is still a hard finger day, so Saturday is still cut.
  assert(Program.build(mixedPlan('hybrid'), dayOf(11, 5)).densityNote);
  const boulder = Array.from({ length: 84 }, (_, d) => [d, Program.build(mixedPlan('boulder'), dayOf(1, d))]);
  assertEq(boulder.filter(([, s]) => s.exercises?.some(ex => ex.kind === 'campus')).map(([d]) => [Math.floor(d / 7) + 1, d % 7]), [[7, 0], [8, 0], [9, 0], [10, 3], [11, 3]], 'on Build Mondays, then twice in Peak');
  assert(!/dynamic/.test(JSON.stringify(boulder)));
});

test('[IB-018] a Peak Thursday that was logged with campus keeps it, with the results in their places', () => {
  const thu = dayOf(11, 3), ex = (name, actual = {}, notes = '') => ({ name, kind: /Campus/.test(name) ? 'campus' : 'limit-boulder', actual, notes });
  const page = (exercises, day = {}, benchmarks = null) => {
    const s = Program.build(mixedPlan('hybrid', { [thu]: { week: 11, status: 'partial', sessionId: 'thu-limit-campus', exercises, ...day } }), thu, benchmarks, null, thu);
    return [s.sessionId, s.label, ...s.exercises.map(e => e.name), /dynamic/.test(JSON.stringify(s.exercises))];
  };
  const before = ['thu-limit-campus', 'Limit Bouldering + Campus (Peak)', 'Limit boulders', CAMPUS, false], now = ['thu-limit-peak', 'Limit Bouldering (Peak)', 'Limit boulders', true];
  for (const [what, ...exercises] of [['both', ex('Limit boulders', { reps: 2 }), ex(CAMPUS, { reps: 2 })], ['only campus', ex('Limit boulders'), ex(CAMPUS, { reps: 2 })],
    ['only the boulders', ex('Limit boulders', { reps: 2 }), ex(CAMPUS)], ['a note', ex('Limit boulders', {}, 'roof'), ex(CAMPUS)]]) assertEq(page(exercises), before, what);
  assertEq(page([ex('Limit boulders'), ex(CAMPUS)], { status: 'completed' }), before, 'completed without numbers');
  assertEq(page([ex('Limit boulders'), ex(CAMPUS)]), now, 'opened, but nothing entered');
  assertEq(page([ex('Limit boulders', { reps: 2 })], { sessionId: 'thu-limit-peak' }), now, 'logged since');

  // Logged during a finger-tweak return, when campus was switched off.
  const armed = { bodyweight: 70, maxHang20mm: 20, fingerTweak: { armedAt: '2026-07-01', ceilingPct: 0.85, lastRampIso: '2026-07-01', redFlagsAckAt: '2026-07-01' } };
  assertEq(page([ex('Limit boulders', { reps: 2 }), { ...ex('Campus board — off'), kind: 'switched-off' }], {}, armed), ['thu-limit-campus', 'Limit Bouldering (Peak)', 'Limit boulders', 'Campus board — off', false]);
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
  assertEq(limit.targetRange, [1, 3]);
  assert(/power drops/i.test(limit.prescribed), limit.prescribed);
  // KG-A13: comp peakType's Peak Saturday is now the comp simulation
  // (sat-comp-sim-boulder) — use 'trip' explicitly to keep exercising the
  // original project-boulder session this test targets.
  const sat = Program.prescribeForContext(Program.resolveDate('2026-07-11', '2026-05-04', 12, 'trip'), 'boulder');
  const proj = sat.exercises.find(e => e.kind === 'limit-boulder');
  assert(proj.prescribedTarget.value <= 2, `${proj.prescribedTarget.value} problems`);
  assert(/power drops/i.test(proj.prescribed), proj.prescribed);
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
      assertEq([hang.kind, hang.hang, hang.prescribedSets, hang.prescribedReps], ['hangboard', '10s, 20mm edge', 2, 3], at);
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
  assertEq(climbing(1, 'boulder').map(e => [e.name, e.prescribedTarget.value]), [['Technique boulders', 8]]);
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
  assertEq([ctx.dow, ctx.slot, ctx.isMain], [6, 'rest', false], 'a Saturday, but not one of the main sessions to log (IB-101)');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assertEq(sess.sessionId, 'rest-pre-goal');
  assert(sess.isRest, 'must be a rest day');
});

test('[IB-228] only a plan with a goal date speaks of the goal day, the others simply end', () => {
  const eve = (settings, peakType) => Program.build({ focus: 'hybrid', settings: { cycleWeeks: 12, peakType, ...settings } }, '2026-07-25');
  for (const peakType of ['comp', 'trip', 'project']) {
    const [dated, open] = [{ anchorMode: 'compDate', compDate: '2026-07-26' }, { anchorMode: 'startDate', startDate: '2026-05-04' }].map(settings => eve(settings, peakType));
    assertEq([dated.sessionId, open.sessionId], ['rest-pre-goal', 'rest-pre-goal'], 'the same full rest');
    assertEq([dated.label, open.label], ['Full rest — goal day tomorrow', 'Full rest — the plan ends tomorrow'], peakType);
  }
});

test('[ADR-0007] taper week gets a step volume cut with taperNote, intensity held', () => {
  const ctx = Program.resolveDate('2026-07-20', '2026-05-04', 12); // taper Mon wk12
  assertEq(ctx.phase, 'taper');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assert(sess.taperNote && /volume cut/i.test(sess.taperNote), 'taperNote missing');
  const pull = sess.exercises.find(e => e.kind === 'pullup');
  // KG-B13: template now authors full pre-cut volume (4), so the single
  // taper cut lands at 2, not the pre-fix double-cut result of 1.
  assertEq(pull.prescribedSets, 2, 'taper pull-up 4 (pre-cut) sets → cut to 2');
  assert(pull.pctRange[0] >= 0.75, 'intensity must be held through the taper cut');
});

// ─── IB-069: core program.js exports that had no direct coverage ──────────
// Found by the pass-44 L6 sweep (exported symbols no test case referenced).
// These are small, but each is stated as an invariant in the domain-invariants
// skill, so an unpinned one is a claim no test would catch going stale.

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
  assertEq(exNames(s), ['Max 10s hang on 20mm edge', '1RM weighted pull-up', 'Core', 'S&C / press & shoulder block', 'Hardest climbs']);
  assert(s.exercises.slice(0, 2).every(e => inputVisibility(e).kg), 'both results need a kg field');
  assertEq(s.exercises.slice(2, 4), normal.exercises.slice(3), 'core and S&C are those of any Base Monday');
  assert(/a few seconds in reserve \(RPE 8\.5\)/.test(s.exercises[0].prescribed), s.exercises[0].prescribed);
  assert(/a rep in reserve/.test(s.exercises[1].prescribed), s.exercises[1].prescribed);
  assertEq(s.notes, [s.testNote]);
  assert(/log your maxes, .*bodyweight in Profile/.test(s.testNote) && !/optional/.test(s.testNote), s.testNote);
});

test('[IB-013] the retest at the end of Base and the one after the goal have no start note, and ask for five and three things', () => {
  const base = Program.build(cyclePlan(), addIsoDays(CYCLE_START, 35), NEVER);
  const goal = Program.build(cyclePlan(), addIsoDays(CYCLE_START, 85), NEVER);
  assertEq([base.sessionId, goal.sessionId], ['mon-retest', 'post-goal-retest'], 'fixture');
  for (const s of [base, goal]) assertEq([s.cycleStart, s.testNote], [undefined, undefined], s.sessionId);
  assertEq([base.exercises.length, goal.exercises.length, goal.exercises[1].optional], [5, 3, true]);
});

// ─── IB-044: every test asks for the hardest climbs since the last one ────

const AFTER_GOAL = addIsoDays(CYCLE_START, 85);

test('[IB-044] every test page ends with the hardest climbs, and no other page asks for them', () => {
  const pages = new Set();
  for (const focus of ['boulder', 'sport', 'hybrid']) for (const [cycleWeeks, peakType] of [[8, 'comp'], [8, 'trip'], [12, 'comp'], [24, 'trip']]) {
    for (const benchmarks of [NEVER, testedOn([-3, 20, null]), testedOn([-3, null, 30])]) for (let d = 0; d < cycleWeeks * 7 + 9; d++) {
      const iso = addIsoDays(CYCLE_START, d), s = Program.build({ ...cyclePlan({ cycleWeeks, peakType }), focus }, iso, benchmarks);
      const exercises = s.exercises || [], places = exercises.flatMap((ex, i) => (ex.kind === 'climbs' ? [i] : []));
      assertEq(places, s.isRetest ? [exercises.length - 1] : [], `${focus} ${cycleWeeks} ${peakType}, ${iso}`);
      if (s.isRetest) pages.add(`${s.sessionId} ${exercises.length}`);
    }
  }
  assertEq([...pages].sort(), ['mon-cycle-test 5', 'mon-hangboard-base 6', 'mon-retest 5', 'post-goal-retest 3'], 'fixture: every kind of test page');
  assert(inputVisibility({ kind: 'climbs' }).none, 'not a max test, so it has no field for kilos');
});

test('[IB-044] a test logged with the version from before, on the other device too, has the climbs card as well, and every result in its place', () => {
  const HANG = 'Max 10s hang on 20mm edge', PULL = '1RM weighted pull-up';
  for (const [iso, sessionId, logged] of [
    [CYCLE_START, 'mon-cycle-test', [HANG, PULL, 'Core', 'S&C / press & shoulder block']],
    [RETEST, 'mon-retest', [HANG, PULL, 'Max boulder grade today', '(optional) Forearm repeater test']],
    [AFTER_GOAL, 'post-goal-retest', [HANG, `${PULL} (optional)`]]
  ]) for (const status of ['partial', 'completed']) {
    const exercises = logged.map((name, i) => ({ kind: 'test', name, actual: i ? {} : { kg: 22 }, notes: '' }));
    assertEq(exNames(Program.build(cyclePlan({}, { [iso]: { status, sessionId, exercises } }), iso, NEVER, null, iso)), [...logged, 'Hardest climbs'], `${iso} ${status}`);
  }
});

test('[IB-044] the retest that ends Base keeps its hour of hard boulders, which pain takes off, and the climbs can be entered either way', () => {
  const page = Program.build(cyclePlan(), RETEST, NEVER), climbs = Program.build(cyclePlan(), CYCLE_START, NEVER).exercises.at(-1);
  const hour = { kind: 'test', name: 'Max boulder grade today', prescribed: 'hardest send in 60 min · RPE · grade below' };
  assertEq([page.exercises[2], page.exercises.at(-1)], [hour, climbs]);
  const sore = (...results) => Program.build(cyclePlan({}, { [RETEST]: { week: 6, status: 'partial', sessionId: 'mon-retest', readiness: { pain: { value: 4 } },
    exercises: page.exercises.map(({ name, kind }, i) => ({ name, kind, actual: results[i] || {}, notes: '' })) } }), RETEST, NEVER, null, RETEST).exercises;
  assertEq([sore({ kg: 22 })[2], sore({ kg: 22 }).at(-1)], [{ kind: 'switched-off', name: `${hour.name} — off`, prescribed: 'Off today, because of your pain check-in' }, climbs]);
  assertEq(sore({ kg: 22 }, { kg: 32 }, { rpe: 9 }, { done: true }), page.exercises, 'what was done stays');
});

test('[IB-125][IB-280] every test of a max asks for a margin after a break; the one after the goal only from two weeks on', () => {
  const texts = offset => Program.build(cyclePlan(), addIsoDays(CYCLE_START, offset), NEVER).exercises.slice(0, 2).map(e => e.prescribed);
  assertEq(texts(35), texts(0));
  assert(/10\+ days .*RPE 8\.5/.test(texts(35)[0]) && /10\+ days .*RPE 8\.5/.test(texts(35)[1]), JSON.stringify(texts(35)));
  // After a taper a max is meant to be a max (ADR-0012), and its last hangs are up to 13 days back in that week.
  assert(texts(85).every((text, i) => text === texts(0)[i].replace('10+ days', 'two weeks or more') && text !== texts(0)[i]), JSON.stringify(texts(85)));
  for (const focus of ['hybrid', 'boulder', 'sport']) for (const peakType of ['comp', 'trip']) {
    const plan = { ...cyclePlan(), focus }, settings = plan.settings = { ...plan.settings, peakType };
    const lastHangs = Program.planDays(settings).findLast(iso => Program.build(plan, iso, NEVER).exercises?.some(ex => ex.kind === 'hangboard'));
    assertEq(daysBetween(lastHangs, addIsoDays(Program.effectiveEnd(settings), 7)), 13, `${focus}, ${peakType}`);
  }
});

test('[IB-282] a retest week asks for no lift that was tested in the two weeks before it: with the next comp close, a new cycle begins right in it', () => {
  // The comp was on 2 May and its retest on the Wednesday after it. The next one is less than a cycle away.
  const page = (compDate, monday, ...tested) => {
    const s = Program.build(cyclePlan({ anchorMode: 'compDate', compDate, previousEnd: '2026-05-02' }), monday, testedOn(...tested), null, '2026-05-06');
    return [s.sessionId, ...s.exercises.slice(0, 2).map(ex => ex.name)];
  };
  const HANG = 'Max 10s hang on 20mm edge', PULL = '1RM weighted pull-up', both = ['mon-retest', HANG, PULL], usual = page('2026-06-27', '2026-05-11', [2, 25, 40]);
  assertEq(usual[0], 'mon-hangboard-base');
  for (const [compDate, monday, days] of [['2026-06-27', '2026-05-11', 5], ['2026-07-04', '2026-05-18', 12]]) {
    assertEq(page(compDate, monday), both, `fixture: ${monday} is a retest`);
    assertEq(page(compDate, monday, [2, 25, 40]), usual, `both tested ${days} days before: the usual Monday of a recovery week`);
    assertEq(page(compDate, monday, [2, 25, null]), ['mon-retest', `${HANG} — off`, PULL], 'the optional pull-up was left out');
    assertEq(page(compDate, monday, [2, null, 40]), ['mon-retest', HANG, `${PULL} — off`]);
  }
  assertEq([page('2026-07-04', '2026-05-18', [1, 25, 40]), page('2026-07-04', '2026-05-18', [0, 25, 40])], [usual, both], 'less than two weeks: with exactly two, an 8-week plan would lose its own retest');
  // What was logged on the day itself keeps its page and its fields.
  const day = { sessionId: 'mon-retest', status: 'partial', exercises: [{ name: HANG, kind: 'test', actual: { kg: 26 }, notes: '' }] };
  const logged = Program.build(cyclePlan({ anchorMode: 'compDate', compDate: '2026-06-27' }, { '2026-05-11': day }), '2026-05-11', testedOn([2, 25, 40], [7, 26, null]));
  assertEq([logged.sessionId, ...logged.exercises.slice(0, 2).map(ex => ex.name)], ['mon-retest', HANG, `${PULL} — off`]);
});

test('[IB-295] what was tested in another plan on the same day is not asked for again', () => {
  // The last plan ended on 3 May. On Monday 4 May its page had the retest, and then the next plan began.
  const HANG = 'Max 10s hang on 20mm edge', PULL = '1RM weighted pull-up', off = name => `${name} — off`;
  const page = (settings, monday, tests, day) => Program.build(cyclePlan({ previousEnd: '2026-05-03', ...settings }, day && { [monday]: day }), monday, testedOn(...tests), null, monday);
  const names = s => [s.sessionId, ...s.exercises.slice(0, 2).map(ex => ex.name)], first = (tests, day) => page({}, CYCLE_START, tests, day), today = (hang, pull) => [0, hang, pull];
  // Without a test due, it is an ordinary Monday, and what was tested that day is off.
  const usual = first([[-5, 25, 40]]), [REPS, INTRO, PULLUPS, ...rest] = usual.exercises.map(ex => ex.name), noClimbs = s => s.exercises.filter(ex => ex.kind !== 'climbs');
  assertEq([usual.sessionId, usual.label, usual.exercises.map(ex => ex.kind).slice(0, 3), noClimbs(first([])).slice(2)], ['mon-hangboard-base', 'Hangboard (base) + S&C', ['hangboard', 'hangboard', 'pullup'], usual.exercises.slice(3)], 'fixture');
  for (const [tests, id, label, lifts, note = null] of [
    [[], 'mon-cycle-test', 'Strength test + S&C', [HANG, PULL], /^Strength test: log your maxes, then/],
    [[today(25, 40)], usual.sessionId, 'S&C', [off(REPS), off(INTRO), off(PULLUPS)]],
    [[today(25, null)], usual.sessionId, 'Pull-up test', [off(REPS), off(INTRO), PULL], /^Strength test: pull-ups only, because you tested your max hang recently\. Log your max, then/],
    [[today(null, 40)], 'mon-cycle-test', 'Strength test + S&C', [HANG, off(PULL)], /^Strength test: log your max hang, then (?!.*optional)/],
    [[[-5, null, 38], today(25, null)], usual.sessionId, 'Pull-ups (base) + S&C', [off(REPS), off(INTRO), PULLUPS]],
    [[[-5, 24, null], today(null, 40)], usual.sessionId, usual.label, [REPS, INTRO, off(PULLUPS)]]
  ]) {
    const s = first(tests), msg = JSON.stringify(tests);
    assertEq([s.sessionId, s.label, noClimbs(s).map(ex => ex.name)], [id, label, [...lifts, ...rest]], msg);
    assertEq(s.exercises.some(ex => ex.kind === 'climbs'), lifts.some(name => [HANG, PULL].includes(name)), `${msg}: the climbs are asked for beside a test`);
    assert(note ? note.test(s.testNote) : s.testNote === undefined, `${msg}: ${s.testNote}`);
  }
  // Pain, or a finger-tweak return that starts with it, brings no hangs back after the test.
  const sore = { readiness: { pain: { value: 5 } } }, kinds = s => s.exercises.map(ex => ex.kind).slice(0, 3);
  assertEq([first([today(25, 40)], sore).testNote, kinds(first([today(25, 40)], sore))], [undefined, ['switched-off', 'switched-off', 'switched-off']], 'nothing is put off');
  const other = first([today(25, null)], sore);
  assertEq([/^No strength test today, because of your pain/.test(other.testNote), kinds(other)], [true, ['switched-off', 'switched-off', 'pullup']], 'pain puts off the other test');
  const hurt = Program.build(cyclePlan({}, { [CYCLE_START]: sore }), CYCLE_START, { ...testedOn(today(25, 40)), fingerTweak: { armedAt: CYCLE_START, ceilingPct: 0.7 } }, null, CYCLE_START);
  assert(!hurt.exercises.some(ex => ['hangboard', 'pullup', 'test'].includes(ex.kind)), hurt.exercises.map(ex => ex.name).join());
  // The day itself holds the test: its field stays, also when the number was taken out to type it again. Only the
  // date of that is stored then.
  const day = (actual, done = true) => ({ sessionId: 'mon-cycle-test', status: 'partial', exercises: [{ name: HANG, kind: 'test', actual }, { name: PULL, kind: 'test', actual: {} }, { name: 'S&C block', kind: 'antagonist-block', actual: { done } }] });
  const dated = field => ({ ...day({}), at: { [`exercises/${HANG}/${field}`]: '2026-05-04T09:00:00.000Z' } });
  for (const [what, was, hang] of [['there', day({ kg: 25 }), HANG], ['taken out', dated('kg'), HANG], ['only its effort', dated('rpe'), off(HANG)]]) assertEq(names(first([today(25, null)], was)), ['mon-cycle-test', hang, PULL], what);
  const both = day({ kg: 25 }); // after two months the dates are gone
  both.exercises[1] = { name: `${PULL} (optional)`, kind: 'test', actual: { kg: 40 } };
  assertEq(names(first([[-5, null, 38], today(25, 40)], both)), ['mon-cycle-test', HANG, `${PULL} (optional)`]);
  // A page that was only saved, with a check-in, holds no test. With other work on it, it stays the page of the tests.
  assertEq(names(first([today(25, 40)], day({}, false))), [usual.sessionId, off(REPS), off(INTRO)]);
  const begunFirst = first([today(25, 40)], day({}));
  assertEq([names(begunFirst), begunFirst.testNote], [['mon-cycle-test', off(HANG), off(PULL)], 'Both maxes are already tested, so today is only the rest of the session.']);
  // The same if the pull-up had been tested a few days before as well.
  assertEq(first([[-5, null, 38], today(25, 40)], day({})), begunFirst);
  assertEq(first([[-5, null, 38], today(null, 40)], day({})), first([today(null, 40)], day({})));
  // Hangs on this page are no test. What is done stays, and so does the page it is on.
  const hangs = (...results) => ({ sessionId: usual.sessionId, week: 1, exercises: usual.exercises.map(({ name, kind }, i) => ({ name, kind, actual: results[i] || {} })) });
  assertEq(names(first([today(25, 40)], hangs())), [usual.sessionId, off(REPS), off(INTRO)]);
  const begun = [usual.sessionId, REPS, off(INTRO)]; // only what has no result is over for the day
  assertEq(names(first([today(25, 40)], hangs({ kg: 8, rpe: 8 }))), begun);
  // The same for the retest at the end of Base, which this plan begins in: no other hangs after the test. With both
  // done, or with pain, it is the Monday of a recovery week, which has core and strength work.
  const retestDay = (tests, day) => page({ anchorMode: 'compDate', compDate: '2026-06-27' }, '2026-05-11', tests, day), retest = (tests, day) => names(retestDay(tests, day));
  assertEq([retest([]), retest([[7, 25, 40]]), retest([[7, 25, null]])], [['mon-retest', HANG, PULL], [usual.sessionId, off(REPS), off(INTRO)], ['mon-retest', off(HANG), PULL]]);
  assertEq([retest([[7, 25, 40]], sore), retest([[7, 25, null]], sore)], [[usual.sessionId, off(REPS), off(INTRO)], [usual.sessionId, off(REPS), off(INTRO)]]);
  assertEq(retest([[7, 25, 40]], hangs({ kg: 8, rpe: 8 })), begun);
  // What is stored then has "Weighted pull-ups — off" in it, which is no test. So the page stays that one.
  for (const [monday, tests, more] of [[CYCLE_START, [today(25, 40)], {}], ['2026-05-11', [[7, 25, 40]], { anchorMode: 'compDate', compDate: '2026-06-27' }]]) {
    const s = page(more, monday, tests, hangs({ kg: 8, rpe: 8 }));
    assertEq(s.exercises.map(ex => ex.kind).slice(0, 3), ['hangboard', 'switched-off', 'switched-off'], monday);
    assertEq(page(more, monday, tests, { ...hangs(), exercises: s.exercises.map(({ name, kind }, i) => ({ name, kind, actual: i ? {} : { kg: 8, rpe: 8 } })) }).exercises, s.exercises, `${monday}, logged again`);
  }
});

test('[IB-295] after a max test in another plan, no session of that day has hangs, or pull-ups, on top of it', () => {
  const monday = '2026-06-15', thursday = '2026-06-18', saturday = '2026-06-20'; // of week 7
  const build = (iso, hang, pull, { day, more } = {}) => Program.build(cyclePlan({}, day && { [iso]: day }), iso, { ...testedOn([0, 22, 36], [daysBetween(CYCLE_START, iso), hang ?? null, pull ?? null]), ...more }, null, iso);
  const kinds = s => s.exercises.map(ex => ex.kind), off = 'switched-off';
  const [mon, thu, sat] = [monday, thursday, saturday].map(iso => build(iso));
  assertEq([kinds(mon).slice(0, 2), kinds(thu)[0], kinds(sat).filter(kind => ['hangboard', 'pullup'].includes(kind))], [['hangboard', 'pullup'], 'hangboard', []], 'fixture');
  for (const [hang, pull, first] of [[25, 40, [off, off]], [25, null, [off, 'pullup']], [null, 40, ['hangboard', off]]]) {
    const s = build(monday, hang, pull);
    assertEq([s.sessionId, kinds(s)], [mon.sessionId, [...first, ...kinds(mon).slice(2)]], `${hang}, ${pull}`);
    assertEq(kinds(build(thursday, hang, pull)), [hang ? off : 'hangboard', ...kinds(thu).slice(1)], `${hang}, ${pull}`);
  }
  const tested = build(thursday, 25, null);
  assertEq([tested.label, tested.exercises[0].name], ['Limit Bouldering (Build)', 'Thursday max hangs — off']);
  const why = 'Off today: your max hang is already tested. To correct the result, change your max in Profile';
  assertEq([tested, build(monday, 25, 40)].map(s => s.exercises[0].prescribed), [why, why]);
  assertEq(build(monday, 25, 40).exercises[1].prescribed, why.replace('max hang', 'pull-up'));
  assertEq(build(saturday, 25, 40), sat, 'nothing to take off');
  // The next day has its own hangs again, and one with a result stays.
  assertEq(kinds(Program.build(cyclePlan(), thursday, testedOn([44, 25, 40]))), kinds(thu), 'tested on the Wednesday');
  const day = { sessionId: thu.sessionId, status: 'partial', exercises: [{ name: 'Thursday max hangs', kind: 'hangboard', actual: { kg: 14, rpe: 8 } }] };
  assertEq(kinds(build(thursday, 25, 40, { day })), kinds(thu));
  // A finger-tweak return caps the hangs and leaves out Thursday's anyway. The test takes the rest, and gives nothing back.
  const inReturn = (iso, hang, pull) => build(iso, hang, pull, { more: { fingerTweak: { armedAt: monday, ceilingPct: 0.7, lastRampIso: monday, redFlagsAckAt: monday } } });
  assertEq(kinds(inReturn(monday, null, 40)).slice(0, 2), ['hangboard', off]);
  const names = s => s.exercises.map(ex => ex.name);
  assertEq([names(mon)[2], names(inReturn(monday))[2]], ['Campus warmup ladders', 'Campus board — off'], 'fixture');
  for (const lifts of [[25, null], [25, 40]]) assertEq(names(inReturn(monday, ...lifts)).slice(1, 3), [lifts[1] ? 'Weighted pull-ups — off' : 'Weighted pull-ups', 'Campus board — off'], `${lifts}`);
  assertEq(names(inReturn(thursday, 25))[0], 'Thursday max hangs — off');
});

test('[IB-295] a pull-up test in another plan takes no hangs away, and brings no max test into a week without one', () => {
  // Both lifts were tested three days before the cycle, so it opens with its usual Mondays.
  const page = (iso, more) => Program.build(cyclePlan(), iso, { ...testedOn([-3, 25, 40], [daysBetween(CYCLE_START, iso), null, 41]), ...more }, null, iso);
  const fingerTweak = { armedAt: CYCLE_START, ceilingPct: 0.85, lastRampIso: CYCLE_START, redFlagsAckAt: CYCLE_START };
  for (const iso of [CYCLE_START, addIsoDays(CYCLE_START, 7), addIsoDays(CYCLE_START, 14)]) for (const more of [{}, { fingerTweak }]) {
    const s = page(iso, more), usual = Program.build(cyclePlan(), iso, { ...testedOn([-3, 25, 40]), ...more }, null, iso);
    assertEq(s.exercises.map(ex => ex.name), usual.exercises.map(ex => ex.name + (ex.kind === 'pullup' ? ' — off' : '')), `${iso} ${JSON.stringify(more)}`);
    assertEq([s.sessionId, s.label, s.notes, s.exercises[0]], [usual.sessionId, usual.label, usual.notes, usual.exercises[0]]);
  }
});

test('[IB-295] what a page has off after a test in another plan is still off when the day is completed', () => {
  // One lift on Monday, in the last plan. Then the new one begins.
  let logged, page;
  for (const [tested, kinds] of [[[0, 25, null], ['switched-off', 'switched-off', 'test']], [[0, null, 40], ['test', 'switched-off', 'core']]]) {
    page = day => Program.build(cyclePlan({ previousEnd: '2026-05-03' }, day && { [CYCLE_START]: day }), CYCLE_START, testedOn(tested), null, CYCLE_START);
    const before = page();
    logged = { sessionId: before.sessionId, status: 'completed', week: 1, exercises: before.exercises.map(({ name, kind }) => ({ name, kind, actual: {}, notes: '' })) };
    assertEq(before.exercises.map(ex => ex.kind).slice(0, 3), kinds, `fixture: ${tested}`);
    assertEq([page(logged).exercises, page(logged).testNote], [before.exercises, before.testNote], `${tested}`);
  }
  // A result that was logged as the optional pull-up of the retest after the goal keeps its field.
  const optional = { ...logged, status: 'partial', exercises: [logged.exercises[0], { name: '1RM weighted pull-up (optional)', kind: 'test', actual: { kg: 41 } }] };
  assertEq(page(optional).exercises.map(ex => ex.kind).slice(0, 2), ['test', 'test']);
});

test('[IB-296] a cycle that is given a start inside the one before still gets its test: what the old one had on that Monday is not its first Monday', () => {
  // "Start New Cycle" on the last Sunday, 3 May, with today's date: it starts on Monday 27 April, in the taper of the old cycle.
  const monday = (sessionId, week, name, kind) => ({ sessionId, week, status: 'completed', exercises: [{ name, kind, actual: { kg: 20 } }] });
  const taper = monday('mon-hangboard-taper', 12, 'Near-max hangs (taper touch)', 'hangboard'), retest = monday('mon-retest', 6, 'Max 10s hang on 20mm edge', 'test');
  const second = (first, tests = []) => Program.build(cyclePlan({ startDate: '2026-04-27', previousEnd: '2026-05-03' }, { '2026-04-27': first }), CYCLE_START, testedOn(...tests), null, CYCLE_START);
  assertEq([second(undefined).sessionId, second(taper).sessionId], ['mon-cycle-test', 'mon-cycle-test']);
  assertEq(second({ ...taper, week: 1, sessionId: 'mon-hangboard-base' }).sessionId, 'mon-hangboard-base', 'trained as week 1 it is over');
  assertEq(second(taper, [[-13, 25, 40]]).sessionId, 'mon-hangboard-base', 'tested a few days before');
  assertEq(second(retest).exercises.filter(ex => ex.kind === 'test').map(ex => ex.name), ['1RM weighted pull-up'], 'a test counts in whatever week it was, also if it was never saved');
});

test('[IB-282] with the max hang off, the other test for the fingers keeps its warm-up', () => {
  const s = Program.build(cyclePlan({ anchorMode: 'compDate', compDate: '2026-06-27', previousEnd: '2026-05-02' }), '2026-05-11', testedOn([2, 25, null]));
  assertEq([s.sessionId, s.exercises[0].name, s.exercises.some(ex => /repeater test/.test(ex.name))], ['mon-retest', 'Max 10s hang on 20mm edge — off', true], 'fixture');
  const warmup = session => Warmup.forSession(session).warmup.filter(step => /@ \d+%/.test(step)).length;
  assert(warmup(s) > 0, 'to failure on 20 mm, straight after the pull-ups');
  assertEq(warmup({ ...s, exercises: s.exercises.filter(ex => !ex.edgeTest) }), 0, 'and without it there is nothing to warm the fingers up for');
});

test('[IB-295] a wrong result is corrected where it has a field: on its day, or in Profile if that day has none', () => {
  // The comp was on 2 May, its retest on Wednesday 6 May, for the hang alone.
  const wednesday = { '2026-05-06': { sessionId: 'post-goal-retest', status: 'completed', week: null, exercises: [{ name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 25 } }] } };
  const how = (settings, days, iso) => /To correct the result, (.*)/.exec(Program.build(cyclePlan({ previousEnd: '2026-05-02', ...settings }, days), iso, testedOn([2, 25, null]), null, iso).exercises[0].prescribed)[1];
  assertEq(how({ startDate: '2026-05-11' }, wednesday, '2026-05-07'), 'open that day', 'the next cycle starts later, so the page is still there');
  assertEq(how({ anchorMode: 'compDate', compDate: '2026-06-27' }, wednesday, '2026-05-11'), 'change your max in Profile', 'the next one began weeks ago, and in it that Wednesday is a rest day');
  assertEq(how({ startDate: '2026-05-11' }, {}, '2026-05-07'), 'change your max in Profile', 'it is in another plan');
});

test('[IB-282] in no plan does its own first test take the retest at the end of Base away', () => {
  let retests = 0;
  for (const anchorMode of ['startDate', 'compDate']) for (const peakType of ['comp', 'trip']) for (let cycleWeeks = MIN_CYCLE_WEEKS; cycleWeeks <= MAX_CYCLE_WEEKS; cycleWeeks++) {
    const plan = cyclePlan({ anchorMode, peakType, cycleWeeks, compDate: addIsoDays(CYCLE_START, cycleWeeks * 7 - 1) });
    const mondays = Program.planDays(plan.settings).filter((_, i) => i % 7 === 0), history = [];
    for (const monday of mondays) {
      const s = Program.build(plan, monday, { ...NEVER, history: [...history] }, null, monday);
      if (Program.resolveForSettings(plan.settings, monday).retest) { assertEq([s.sessionId, s.exercises.filter(ex => ex.kind === 'switched-off').length], ['mon-retest', 0], `${anchorMode}, ${peakType}, ${cycleWeeks} weeks: ${monday}`); retests++; }
      if (s.isRetest) history.push({ date: monday, maxHang20mm: 20, pullup1RM: 30 });
    }
  }
  assert(retests > 120, `fixture: ${retests}`);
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
  assertEq(exNames(pull), ['7/3 Repeaters', 'Max hangs (intro)', '1RM weighted pull-up', 'Core', 'S&C / press & shoulder block', 'Hardest climbs']);
  assertEq(pull.exercises.slice(0, 5).filter((_, i) => i !== 2), normal.exercises.filter((_, i) => i !== 2), 'the hangs are still the usual ones');
  assert(/you tested your max hang recently/.test(pull.testNote), pull.testNote); // on the second Monday it can be three weeks ago
  const hang = on([-3, null, 30]);
  assertEq([hang.sessionId, exNames(hang)[1]], ['mon-cycle-test', '1RM weighted pull-up (optional)'], 'a fresh pull-up says nothing about the fingers');
  assert(/log your max hang, then.*The pull-up is optional/.test(hang.testNote), hang.testNote);

  // Saving the result must not turn the page into another session, and neither may a later test.
  const typed = { status: 'partial', sessionId: 'mon-cycle-test', exercises: [['Max 10s hang on 20mm edge', 22], ['1RM weighted pull-up', 32]].map(([name, kg]) => ({ name, kind: 'test', actual: { kg } })) };
  assertEq(Program.build(cyclePlan({}, { [CYCLE_START]: typed }), CYCLE_START, testedOn([0, 22, 32])).sessionId, 'mon-cycle-test', 'saved today');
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
  assertEq(idOn(WEEK2, { first: { status: 'partial', sessionId: 'readiness-rest-swap', exercises: [lift('hangboard', 'Max hangs (intro)', { kg: 5 })] } }),
    'mon-hangboard-base', 'an ordinary Monday that was only stored as a light day (IB-092)');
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
  assertEq(on(WEEK2, { [CYCLE_START]: log({ value: 4 }, hangs), [WEEK2]: log({ value: 0 }) }).sessionId, 'mon-cycle-test', 'trained on a sore finger: the test is still to come');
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

test('[IB-259] a retest page on which both tests were off brings no max test into the cycle that starts that day', () => {
  const off = name => ({ kind: 'switched-off', name: `${name} — off`, actual: {}, notes: '' });
  const days = { [CYCLE_START]: { status: 'partial', sessionId: 'post-goal-retest', exercises: [{ ...off('Max 10s hang on 20mm edge'), notes: 'felt strong' }, off('1RM weighted pull-up (optional)')] } };
  const on = (benchmarks, iso = CYCLE_START) => Program.build(cyclePlan({}, days), iso, benchmarks, null, iso).sessionId;
  assertEq(on(testedOn([-2, 20, null], [-1, null, 30])), 'mon-hangboard-base', 'tested on Saturday and Sunday, and on Monday only a note');
  // Off because of pain: nothing was tested, and the test waits a week.
  assertEq([CYCLE_START, WEEK2].map(iso => on(NEVER, iso)), ['mon-hangboard-base', 'mon-cycle-test']);
});

test('[IB-259] a max hang from the two weeks before a cycle is not asked for again, whatever was logged on its first Monday', () => {
  const HANG = 'Max 10s hang on 20mm edge', PULL = '1RM weighted pull-up', test = (name, kg) => ({ kind: 'test', name, actual: kg ? { kg } : {}, notes: '' });
  const off = { kind: 'switched-off', name: `${HANG} — off`, actual: {}, notes: '' }, core = { kind: 'core', name: 'Core', actual: {}, notes: 'done' };
  const on = (sessionId, exercises, benchmarks, day = {}) => {
    const s = Program.build(cyclePlan({}, { [CYCLE_START]: { status: 'partial', sessionId, exercises, ...day } }), CYCLE_START, benchmarks, null, CYCLE_START);
    return [s.sessionId, ...s.exercises.slice(0, 2).map(ex => ex.name), s.testNote.match(/^Strength test: ([^.]*)/)?.[1]];
  };
  const isOff = ['mon-cycle-test', off.name, PULL, 'pull-ups only, because you tested your max hang recently'];
  // The retest after a goal: the hang was saved on Saturday, the pull-up on Monday, and the cycle was started right after it.
  const saturday = testedOn([-2, 20, null]), pulled = [off, test(PULL, 30)];
  assertEq(on('post-goal-retest', pulled, saturday), isOff);
  assertEq(on('mon-cycle-test', [...pulled, core], saturday, { status: 'completed' }), isOff, 'the rest of Monday was logged on the new page');
  assertEq(on('mon-cycle-test', [test(HANG), test(PULL), core], saturday), isOff, 'the result of Saturday came later');
  assertEq(on('mon-cycle-test', [test(HANG), test(PULL), core], testedOn([-14, 20, null])), isOff, 'two weeks ago');
  const isOn = ['mon-cycle-test', HANG, PULL, 'log your maxes, then tap "Save as Benchmark" to set this cycle\'s loads'];
  assertEq(on('mon-cycle-test', [test(HANG, 21), test(PULL), core], saturday), isOn, 'a result keeps its field');
  assertEq(on('mon-cycle-test', [test(HANG), test(PULL), core], testedOn([-15, 20, null])), isOn, 'over two weeks ago');
  assertEq(on('mon-cycle-test', [test(HANG, 20), test(PULL), core], testedOn([0, 20, null])), isOn, 'saved today: that is this one');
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

// ─── IB-092: the retest that ends Base gives way to pain and to a light day ───

const RETEST = addIsoDays(CYCLE_START, 35);
const retestLog = (pain, sessionId, ...exercises) => ({ week: 6, status: 'partial', sessionId, readiness: { pain }, exercises });

test('[IB-092] no retest on a sore finger or elbow: the usual Monday of a recovery week, and the page says why', () => {
  for (const plan of [cyclePlan(), compPlan('2026-07-26')]) {
    const on = day => Program.build({ ...plan, days: { [RETEST]: day } }, RETEST, JUST_TESTED, null, RETEST);
    const retest = on(undefined);
    assertEq([retest.sessionId, retest.isRetest], ['mon-retest', true], 'fixture');
    for (const pain of [{ value: 3 }, { value: 7 }, { settledByMorning: false }]) {
      const s = on(retestLog(pain, 'mon-retest')), msg = JSON.stringify(pain); // the tap itself saved the day as a retest
      assertEq([s.sessionId, s.isRetest, s.deload], ['mon-hangboard-base', undefined, true], msg);
      assert(s.exercises.every(ex => ex.kind !== 'test'), msg);
      assertEq(s.notes, [s.deloadNote, s.testNote], msg);
      assert(/^No strength test today/.test(s.testNote) && /volume cut/i.test(s.deloadNote), JSON.stringify(s.notes));
      assert(Loads.holdProgressionFor({ ctx: Program.resolveForSettings(plan.settings, RETEST), session: s }), 'the loads hold');
    }
    assertEq(on(retestLog({ value: 2 }, 'mon-retest')), retest, 'green pain does not stop it');
  }
});

test('[IB-196] after pain a max test waits for an answer: until then the usual Monday, and the page says what it needs', () => {
  const pain = (value, more) => ({ readiness: { pain: { value, ...more } } }), [thursday, friday, saturday] = [-4, -3, -2].map(days => addIsoDays(RETEST, days));
  const on = (days, { benchmarks = JUST_TESTED, today = RETEST, iso = RETEST, plan = cyclePlan() } = {}) => Program.build({ ...plan, days }, iso, benchmarks, null, today);
  const retest = on({}), usual = on({ [RETEST]: pain(4) }), first = 'Answer the pain question first. With 0–2 and no tick, you can test.';
  assertEq([retest.sessionId, usual.sessionId], ['mon-retest', 'mon-hangboard-base'], 'fixture');
  for (const sore of [pain(3), pain(8), pain(1, { settledByMorning: false }), { readiness: { pain: { settledByMorning: false } } }]) {
    const { testNote, notes, ...rest } = on({ [thursday]: sore }), { testNote: ownNote, notes: ownNotes, ...restOfUsual } = usual;
    assertEq([rest, testNote], [restOfUsual, `No strength test yet: the last pain check-in before this day was with pain, and this day has none yet. ${first}`]);
    assertEq(notes, [rest.deloadNote, testNote]);
  }
  const sore = { [thursday]: pain(4) };
  assertEq(on({ ...sore, [RETEST]: pain(0) }), retest, 'an answer today');
  assertEq(on({ ...sore, [friday]: pain(2) }), retest, 'or on any day since');
  assertEq(on({ ...sore, [friday]: { readiness: { pain: { settledByMorning: true } } } }).sessionId, usual.sessionId, 'a box that is not ticked is none');
  assertEq(on({ ...sore, [RETEST]: pain(5) }).testNote, usual.testNote, 'with pain today the page says so');
  const thatSaturday = [[33, 20, null], [33, null, 30]].map(entry => testedOn([-3, 20, 30], entry));
  assertEq(thatSaturday.map(benchmarks => on(sore, { benchmarks }).sessionId), Array(2).fill(usual.sessionId), 'a max tested since is no answer');
  assertEq([friday, null].map(today => on(sore, { today })), [retest, retest], 'ahead of time the plan counts');
  // A finger-tweak return keeps the hang test off, so the answer brings back only the pull-up.
  const inReturn = days => on(days, { benchmarks: { ...JUST_TESTED, fingerTweak: { armedAt: thursday, ceilingPct: 0.8, lastRampIso: thursday } } });
  assertEq(inReturn(sore).testNote.replace(/^.*none yet\. /, ''), first.replace('test.', 'test your pull-up.'));
  assertEq(exNames(inReturn({ ...sore, [RETEST]: pain(0) })).slice(0, 2), ['Max-hang test — off', '1RM weighted pull-up']);
  // Something logged on the usual Monday: no test comes back there, so nothing asks for the answer first.
  const hangs = { kind: 'hangboard', name: 'Max hangs (intro)', actual: { kg: 5 } };
  assertEq(on({ ...sore, [RETEST]: { status: 'partial', sessionId: 'mon-hangboard-base', exercises: [hangs] } }).testNote, 'No strength test yet: the last pain check-in before this day was with pain, and this day has none yet.');
});

test('[IB-196] the test that opens a cycle, the one after the goal and the cue to fall wait for that answer, too', () => {
  const pain = value => ({ readiness: { pain: { value } } }), build = (plan, iso, days, today = iso) => Program.build({ ...plan, days }, iso, NEVER, null, today);
  const sunday = addIsoDays(CYCLE_START, -1), hangs = { status: 'partial', sessionId: 'mon-hangboard-base', exercises: [{ kind: 'hangboard', name: 'Max hangs (intro)', actual: { kg: 5 } }] };
  // The Sunday before is in the days if the pain was entered in another plan.
  const start = build(cyclePlan(), CYCLE_START, { [sunday]: pain(4) });
  assertEq([start.sessionId, /^No strength test yet/.test(start.testNote)], ['mon-hangboard-base', true]);
  assertEq(build(cyclePlan(), CYCLE_START, { [sunday]: pain(4), [CYCLE_START]: pain(1) }).sessionId, 'mon-cycle-test');
  const next = days => build(cyclePlan(), WEEK2, { [sunday]: pain(4), [CYCLE_START]: hangs, ...days }).sessionId;
  assertEq([next({}), next({ [addIsoDays(CYCLE_START, 2)]: pain(0) })], ['mon-hangboard-base', 'mon-cycle-test'], 'trained on a Monday without a test, so it comes a week later');
  assertEq(build(cyclePlan(), WEEK2, { [CYCLE_START]: hangs }).sessionId, 'mon-hangboard-base', 'fixture: without pain that Monday was no test, and none is due');
  // The answer can come after the session. By then the page had no test on it.
  const late = { ...hangs, ...pain(0) }, tested = { status: 'partial', sessionId: 'mon-cycle-test', exercises: [{ kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 20 } }] };
  assertEq([late, { ...late, status: 'completed' }].map(monday => next({ [CYCLE_START]: monday })), Array(2).fill('mon-cycle-test'));
  const asksForATest = monday => build(cyclePlan(), WEEK2, { [sunday]: pain(4), [CYCLE_START]: monday, [addIsoDays(CYCLE_START, 4)]: pain(0) }).exercises.some(ex => ex.kind === 'test');
  assertEq([late, tested, { ...tested, ...pain(0) }].map(asksForATest), [true, false, false], 'a page that had the test all the same: one of the two is enough');
  assertEq(build(cyclePlan(), WEEK2, { [CYCLE_START]: late }).sessionId, 'mon-hangboard-base', 'without pain before it');
  // A max hang that was tested since is no answer (IB-317), so the pull-up waits as well.
  const saturdayBefore = addIsoDays(CYCLE_START, -2), hangTested = { ...NEVER, maxHang20mm: 20, history: [{ date: saturdayBefore, maxHang20mm: 20, pullup1RM: null }] };
  const pullupOn = (iso, days) => { const s = Program.build({ ...cyclePlan(), days: { [addIsoDays(saturdayBefore, -1)]: pain(4), ...days } }, iso, hangTested, null, iso); return s.exercises.some(ex => ex.kind === 'test' && /pull/i.test(ex.name)); };
  assertEq([pullupOn(CYCLE_START, {}), pullupOn(CYCLE_START, { [CYCLE_START]: pain(0) }), pullupOn(WEEK2, { [CYCLE_START]: hangs, [addIsoDays(CYCLE_START, 2)]: pain(0) })], [false, true, true]);
  // During a finger-tweak return that Monday had no test because of the return, and none comes a week later either (ADR-0025).
  const fingerTweak = { armedAt: sunday, ceilingPct: 0.8, lastRampIso: sunday, stoppedAt: addIsoDays(CYCLE_START, 3) };
  assertEq([hangs, late].map(monday => Program.build({ ...cyclePlan(), days: { [sunday]: pain(4), [CYCLE_START]: monday, [addIsoDays(CYCLE_START, 4)]: pain(0) } }, WEEK2, { ...NEVER, fingerTweak }, null, WEEK2).sessionId), Array(2).fill('mon-hangboard-base'));

  const goal = addIsoDays(CYCLE_START, 83), after = days => build(cyclePlan(), addIsoDays(goal, 2), days);
  const off = after({ [goal]: pain(6) }), exercises = s => s.exercises.slice(0, 2).map(ex => [ex.kind, ex.prescribed]);
  assertEq(exercises(off), Array(2).fill(['switched-off', 'Off until the pain question is answered']));
  assertEq(off.testNote, 'The max tests without a result are off: the last pain check-in before this day was with pain, and this day has none yet. Answer the pain question first. With 0–2 and no tick, you can test.');
  assertEq(after({ [goal]: pain(6), [addIsoDays(goal, 1)]: pain(1) }), after({}));

  const saturday = addIsoDays(CYCLE_START, 68), lead = days => build({ ...cyclePlan(), focus: 'sport' }, saturday, { [saturday]: { belayer: true }, ...days }).exercises.some(ex => /until you fall/.test(ex.howto));
  assertEq([lead({}), lead({ [addIsoDays(saturday, -2)]: pain(4) })], [true, false]);
});

test('[IB-092] a retest Monday with something logged keeps the session it was logged as', () => {
  const on = day => Program.build(cyclePlan({}, { [RETEST]: day }), RETEST, JUST_TESTED, null, RETEST).sessionId;
  const tested = { kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 22 }, notes: '' };
  const hangs = { kind: 'hangboard', name: 'Max hangs (intro)', actual: { kg: 5 }, notes: '' };
  assertEq(on(retestLog({ value: 7 }, 'mon-retest', tested)), 'mon-retest', 'the pain came with the test');
  assertEq(on({ ...retestLog({ value: 7 }, 'mon-retest'), status: 'completed' }), 'mon-retest', 'done, without numbers');
  assertEq(on(retestLog({ value: 7 }, 'mon-cycle-test', tested)), 'mon-retest', 'a max from the other kind of test page is a max too');
  assertEq(on(retestLog({ value: 1 }, 'mon-hangboard-base', hangs)), 'mon-hangboard-base', 'hangs are not a new max, whatever the check-in says now');
  assertEq(on({ ...retestLog({ value: 1 }, 'mon-hangboard-base'), status: 'completed' }), 'mon-hangboard-base');
  assertEq(on({ ...retestLog({ value: 7 }, 'mon-retest'), status: 'missed' }), 'mon-hangboard-base', 'nothing was done');
});

// The test Monday of an 8-week trip or project plan, week 5, is in Peak (ADR-0024).
const PEAK_RETEST = addIsoDays(CYCLE_START, 28);
const SHORT_PLANS = ['trip', 'project'].map(peakType => ({ cycleWeeks: 8, peakType }));

test('[IB-131] a sore finger on the test Monday gives the same light Monday in every plan, also where that week is in Peak', () => {
  const on = (settings, iso, pain) => Program.build(cyclePlan(settings, { [iso]: retestLog(pain, 'mon-retest') }), iso, JUST_TESTED, null, iso);
  for (const settings of SHORT_PLANS) for (const pain of [{ value: 3 }, { value: 7 }, { settledByMorning: false }]) {
    const s = on(settings, PEAK_RETEST, pain), usual = on({}, RETEST, pain), msg = `${settings.peakType}, ${JSON.stringify(pain)}`;
    assertEq([s.phase, s.deload, s.sessionId], ['peak', true, 'mon-hangboard-base'], msg);
    assertEq([exNames(s)[1], s.exercises, s.notes], ['Max hangs (intro)', usual.exercises, usual.notes], msg);
  }
  for (const settings of SHORT_PLANS) assertEq(on(settings, PEAK_RETEST, { value: 2 }).sessionId, 'mon-retest', 'green pain does not stop the test');
});

test('[IB-131] that Monday keeps the hangs that were done, whatever the check-in says next', () => {
  const PEAK = ['7-53 protocol', 'Weighted pull-ups'], LIGHT = ['7/3 Repeaters', 'Max hangs (intro)', 'Weighted pull-ups'];
  // The page for a stored list of exercises. A * is an entry.
  const page = (pain, list, status = 'partial') => {
    const exercises = list.map(name => ({ kind: /pull/i.test(name) ? 'pullup' : 'hangboard', name: name.replace('*', ''), actual: name.endsWith('*') ? { kg: 13 } : {}, notes: '' }));
    const s = Program.build(cyclePlan(SHORT_PLANS[0], { [PEAK_RETEST]: { ...retestLog({ value: pain }, 'mon-hangboard-peak', ...exercises), status } }), PEAK_RETEST, JUST_TESTED, null, PEAK_RETEST);
    return exNames(s).filter(name => [...PEAK, ...LIGHT].includes(name));
  };
  const [hang, pullup] = PEAK, [repeaters, intro] = LIGHT;
  for (const pain of [4, 1]) {
    assertEq(page(pain, [`${hang}*`, pullup]), PEAK, 'logged before the light Monday was there');
    assertEq(page(pain, PEAK, 'completed'), PEAK, 'and completed without numbers');
    assertEq(page(pain, [`${repeaters}*`, intro, pullup]), LIGHT, 'logged on the light Monday');
    assertEq(page(pain, [repeaters, intro, `${pullup}*`]), LIGHT, 'the pull-ups first');
    assertEq(page(pain, [hang, pullup, `${intro}*`]), LIGHT, 'saved again by an older version, which has no light Monday');
  }
  assertEq(page(4, [hang, `${pullup}*`]), LIGHT, 'only the pull-ups were done there, so the sore finger still gets the light hangs');
  assertEq(page(1, [hang, `${pullup}*`]), PEAK, 'without pain it stays');
});

test('[IB-131] without pain nothing changes: a retest done the Monday before is followed by a Peak Monday at recovery volume', () => {
  // An 8-week trip that ends on a fixed date, and whose retest week came round twice (ADR-0028).
  const plan = compPlan('2026-06-28', { cycleWeeks: 8, peakType: 'trip' }), done = { kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 22 }, notes: '' };
  const days = { '2026-05-25': { week: 5, status: 'completed', sessionId: 'mon-retest', exercises: [done] } };
  const on = day => Program.build({ ...plan, days: { ...days, ...(day && { [PEAK_RETEST]: day }) } }, PEAK_RETEST, JUST_TESTED, null, PEAK_RETEST);
  assertEq(Program.build(plan, PEAK_RETEST).sessionId, 'mon-retest', 'fixture');
  assertEq([on().sessionId, on().deload], ['mon-hangboard-peak', true]);
  assertEq(on(retestLog({ value: 4 }, 'mon-hangboard-peak')).sessionId, 'mon-hangboard-base', 'and with pain it is the light one');
});

test('[IB-092] in every plan shape pain takes away the tests, and from other sessions only the extra volume, how far a target may go and the drills with falls', () => {
  const sore = { readiness: { pain: { value: 4 } } };
  const withoutRamp = s => ({ ...s, exercises: s.exercises.map(({ rampedFrom, ...ex }) => (rampedFrom ? { ...ex, prescribedTarget: rampedFrom } : ex)) });
  for (const peakType of ['comp', 'trip']) for (let cycleWeeks = MIN_CYCLE_WEEKS; cycleWeeks <= MAX_CYCLE_WEEKS; cycleWeeks++) {
    const plan = cyclePlan({ cycleWeeks, peakType });
    let retests = 0;
    for (const iso of Program.planDays(plan.settings)) {
      const s = Program.build(plan, iso, NEVER), withPain = Program.build({ ...plan, days: { [iso]: sore } }, iso, NEVER);
      const msg = `${cycleWeeks}wk ${peakType}, ${iso}`;
      const soreOf = ({ targetRange, ...ex }) => (ex.drills ? { ...ex, drills: ex.drills.filter(d => !d.falls) } : ex); // IB-260, IB-274
      if (!s.isRetest) {
        const { rampNote, notes } = withPain, asIs = { ...s, exercises: s.exercises?.map(soreOf) };
        assertEq(withPain, s.rampNote ? { ...withoutRamp(asIs), rampNote, notes } : asIs, msg);
        assertEq(/but no more volume/.test(rampNote), !!s.rampNote, msg);
        continue;
      }
      if (s.sessionId === 'mon-retest') retests++;
      assertEq([withPain.sessionId, !!withPain.testNote, withPain.exercises.some(ex => ex.kind === 'test')], ['mon-hangboard-base', true, false], msg);
    }
    assertEq(retests, buildPhasePattern(cycleWeeks, peakType).filter(w => w.retest).length, `${cycleWeeks}wk ${peakType}: every retest was met`);
  }
});

test('[IB-196] in every plan shape a day without an answer after pain has the page of a day with pain, in its own words', () => {
  const sore = { readiness: { pain: { value: 4 } } }, benchmarks = { ...NEVER, dominantStyle: 'sloper', dominantAngle: 'steep' }, seen = {};
  const NOTES = { sore: /because of your pain check-in|your check-in was with pain/, unanswered: /this day has none yet/ };
  for (const [focus, peakType] of [['hybrid', 'comp'], ['sport', 'trip'], ['boulder', 'comp']]) for (const cycleWeeks of [8, 12, 24]) {
    const plan = { ...cyclePlan({ cycleWeeks, peakType }), focus }, days = Program.planDays(plan.settings);
    // The week after the goal as well, because its retest is a max hang.
    for (const iso of [...days, ...Array.from({ length: 7 }, (_, i) => addIsoDays(days.at(-1), i + 1))]) {
      const usual = Program.build(plan, iso, benchmarks);
      const begun = { status: 'partial', sessionId: usual.sessionId, exercises: usual.exercises?.map(({ name, kind }, i) => ({ name, kind, actual: {}, notes: i ? '' : 'odd' })) };
      const fingerTweak = { armedAt: days[0], ceilingPct: 0.8, lastRampIso: days[0] };
      for (const [what, own, more] of [['nothing logged', { belayer: true }], ['begun', begun], ['begun, in a finger-tweak return', begun, { fingerTweak }]]) {
        const page = (before, day) => Program.build({ ...plan, days: { [addIsoDays(iso, -1)]: before, [iso]: { ...own, ...day } } }, iso, { ...benchmarks, ...more }, null, iso);
        const pages = { sore: page({}, sore), unanswered: page(sore, {}) }, msg = `${focus}, ${cycleWeeks}wk ${peakType}, ${iso}, ${what}`;
        const plain = ({ testNote, rampNote, notes, ...s }) => ({ ...s, has: [!!testNote, !!rampNote, notes.length], exercises: s.exercises?.map(ex => (ex.kind === 'switched-off' ? { ...ex, prescribed: '' } : ex)) });
        assertEq(plain(pages.unanswered), plain(pages.sore), msg);
        const told = Object.entries(pages).map(([kind, { testNote, rampNote }]) => [testNote, rampNote].filter(note => NOTES[kind].test(note)).length);
        assertEq(told[0], told[1], msg);
        const normal = page({}, {}), left = (re, key) => re.test(JSON.stringify(normal[key])) && !re.test(JSON.stringify(pages.sore[key]));
        for (const [kind, isSeen] of Object.entries({
          words: told[0], off: pages.sore.testNote && pages.sore.isRetest, cue: normal.styleNote && !pages.sore.styleNote, falls: left(/until you fall/, 'exercises'), boulderTest: left(/scale down the boulder test/, 'tweakNote')
        })) if (isSeen) seen[kind] = true;
      }
    }
  }
  assertEq(Object.keys(seen).sort(), ['boulderTest', 'cue', 'falls', 'off', 'words'], 'fixture: every rule was met');
});

test('[IB-092] the retest Monday can be swapped for a light day, and Lighter scales nothing on it', () => {
  const on = readiness => Program.build(cyclePlan(), RETEST, JUST_TESTED, readiness);
  const swap = on({ label: 'suggestRest', acceptRestSwap: true });
  assertEq([swap.sessionId, swap.isRetest, swap.notes], ['readiness-rest-swap', undefined, [swap.readinessNote]]);
  for (const label of ['lighter', 'suggestRest']) assertEq(on({ label }), on(null), label);
});

test('[IB-092] REGRESSION: a day with something logged stays the session it was logged as, whatever the check-in says next', () => {
  const swap = { label: 'suggestRest', acceptRestSwap: true };
  const checkIns = [null, swap, { label: 'suggestRest' }, { label: 'lighter' }, { label: 'normal', acceptRestSwap: true }];
  // The retest Monday, an ordinary Monday, a Thursday and a Saturday, each trained as planned or as a light day.
  for (const iso of [RETEST, '2026-05-11', '2026-06-04', '2026-06-06']) for (const readiness of [null, swap]) {
    const page = Program.build(cyclePlan(), iso, JUST_TESTED, readiness);
    assertEq(page.sessionId === 'readiness-rest-swap', readiness === swap, 'fixture');
    const day = { week: page.weekIdx, sessionId: page.sessionId, exercises: page.exercises.map(({ name, kind }, i) => ({ name, kind, actual: i ? {} : { done: true }, notes: '' })) };
    for (const done of [{ status: 'partial' }, { status: 'completed', exercises: day.exercises.map(ex => ({ ...ex, actual: {} })) }]) {
      for (const later of checkIns) {
        const now = Program.build(cyclePlan({}, { [iso]: { ...day, ...done } }), iso, JUST_TESTED, later);
        assertEq([now.sessionId, exNames(now)], [page.sessionId, exNames(page)], `${iso}, ${done.status}, ${JSON.stringify(later)}`);
      }
      // Pages that know nothing of the check-in, like the Cycle tab, show it too.
      assertEq(Program.build(cyclePlan({}, { [iso]: { ...day, ...done } }), iso, JUST_TESTED).label, page.label, iso);
    }
    // With nothing logged the swap still follows the check-in.
    const open = { ...day, status: 'partial', exercises: day.exercises.map(ex => ({ ...ex, actual: {} })) };
    const now = later => Program.build(cyclePlan({}, { [iso]: open }), iso, JUST_TESTED, later).sessionId;
    assertEq([now(swap), now(null) === 'readiness-rest-swap'], ['readiness-rest-swap', false], iso);
  }
});

test('[IB-092] why there is no test stays on the page while the pain does, also after the first set', () => {
  const hangs = { kind: 'hangboard', name: 'Max hangs (intro)', actual: { kg: 5 }, notes: '' };
  for (const [iso, benchmarks] of [[RETEST, JUST_TESTED], [CYCLE_START, NEVER]]) {
    const note = pain => {
      const s = Program.build(cyclePlan({}, { [iso]: retestLog({ value: pain }, 'mon-hangboard-base', hangs) }), iso, benchmarks);
      assertEq(s.sessionId, 'mon-hangboard-base', iso);
      return !!s.testNote;
    };
    assertEq([note(4), note(1)], [true, false], iso);
  }
});

test('[IB-092] a test Monday ticked off without numbers stays that page when a finger-tweak return starts', () => {
  // The return switches the hang test off, so the next save stores the page without one.
  const armed = { ...NEVER, fingerTweak: { armedAt: CYCLE_START, ceilingPct: 0.7, lastRampIso: CYCLE_START, redFlagsAckAt: CYCLE_START } };
  const day = { week: 1, sessionId: 'mon-cycle-test', status: 'completed', exercises: [{ kind: 'switched-off', name: 'Max-hang test — off', actual: {} }, { kind: 'test', name: '1RM weighted pull-up', actual: {} }] };
  const s = Program.build(cyclePlan({}, { [CYCLE_START]: day }), CYCLE_START, armed);
  assertEq([s.sessionId, s.exercises.slice(0, 2).map(ex => ex.name)], ['mon-cycle-test', ['Max-hang test — off', '1RM weighted pull-up']]);
});

// ─── IB-091 / ADR-0028: a plan with a comp date ends on the comp ──────────
// 2026-07-20 is a Monday, so this is a comp on every weekday, Monday first.

const COMPS = Array.from({ length: 7 }, (_, i) => addIsoDays('2026-07-20', i));
const compPlan = (compDate, settings = {}, focus = 'hybrid') => ({
  focus, days: {}, settings: { anchorMode: 'compDate', compDate, cycleWeeks: 12, peakType: 'comp', ...settings }
});
// Runs fn(plan, comp, settings) for a comp on every weekday, across lengths, goals and focuses.
function eachCompPlan(fn) {
  for (const comp of COMPS) for (const cycleWeeks of [8, 12, 13, 20, 21, 40]) for (const peakType of ['comp', 'trip', 'project']) {
    for (const focus of ['hybrid', 'boulder', 'sport']) fn(compPlan(comp, { cycleWeeks, peakType }, focus), comp, { cycleWeeks, peakType, focus });
  }
}

test('[IB-091] the last week of a comp plan ends on the Sunday nearest the comp', () => {
  // Monday to Wednesday: the taper week is the week before. Thursday to Sunday: it is comp week.
  assertEq(COMPS.map(c => Program.effectiveStart(compPlan(c).settings)),
    ['2026-04-27', '2026-04-27', '2026-04-27', '2026-05-04', '2026-05-04', '2026-05-04', '2026-05-04']);
  eachCompPlan(({ settings }, comp, { cycleWeeks }) => {
    const start = Program.effectiveStart(settings);
    assertEq(datesSnapToMonday(start), start, 'a plan starts on a Monday');
    const off = daysBetween(addIsoDays(start, cycleWeeks * 7 - 1), comp);
    assert(Math.abs(off) <= 3, `${cycleWeeks} weeks, comp ${comp}: ${off} days from the last Sunday`);
  });
});

test('[IB-091] comp day has no training, the day before is a full rest, and the max-hang retest waits until after', () => {
  eachCompPlan((plan, comp, { cycleWeeks, peakType, focus }) => {
    const on = day => Program.build(plan, addIsoDays(comp, day), JUST_TESTED);
    const msg = `${comp} ${cycleWeeks}wk ${peakType} ${focus}`;
    const day = on(0);
    assertEq([day.sessionId, day.label, day.exercises, !!day.isRest], ['goal-day', peakType === 'comp' ? 'Comp day' : 'Goal day', [], false], msg);
    assertEq(day.notes, [day.goalNote], msg);
    assert(/^No training today/.test(day.goalNote), day.goalNote);
    assertEq(on(-1).sessionId, 'rest-pre-goal', msg);
    for (let i = 1; i <= 7; i++) assertEq(on(i).sessionId, 'post-goal-retest', `${msg}, day +${i}`);
    assertEq(on(8).sessionId, 'out-of-cycle', msg);
  });
});

test('[IB-093] REGRESSION: a clock change does not change how many days lie between two dates', () => {
  const pairs = ['2026-03-02', '2026-03-28', '2026-03-29', '2026-10-24', '2026-10-25', '2026-11-02']
    .flatMap(from => [1, 7, 8, 28, 90].map(n => [from, addIsoDays(from, n), n]));
  // Midnights as they fall where the clocks go forward on 29 March and back on 25 October: an
  // hour early in between. Simulated, so that it bites in every zone the suite runs in.
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...args);
      if (args[0] > '2026-03-30' && args[0] < '2026-10-26') this.setTime(this.getTime() - 3600000);
    }
  };
  try {
    for (const [from, to, n] of pairs) {
      assertEq([daysBetween(from, to), daysBetween(to, from)], [n, -n], `${from} to ${to}`);
    }
  } finally { globalThis.Date = RealDate; }
});

test('[IB-091] every day from the start to the comp is in the plan, and only the last week changes length', () => {
  eachCompPlan(({ settings }, comp, { cycleWeeks, peakType, focus }) => {
    if (focus !== 'hybrid') return; // the dates don't depend on it
    const days = Program.planDays(settings), pattern = buildPhasePattern(cycleWeeks, peakType);
    assertEq([days[0], days.at(-1)], [Program.effectiveStart(settings), comp]);
    assertEq(Program.effectiveEnd(settings), comp);
    days.forEach((iso, i) => {
      const ctx = Program.resolveForSettings(settings, iso), week = Math.min(Math.floor(i / 7) + 1, cycleWeeks);
      assertEq([ctx.outOfCycle, ctx.weekIdx, ctx.phase], [undefined, week, pattern[week - 1].phase], `${iso}, comp ${comp}`);
      const left = days.length - 1 - i;
      if (left < 2) assertEq(ctx.isRest, left === 1, `${iso}: the day before is a rest day, the comp itself is not`);
    });
    for (const iso of [addIsoDays(days[0], -1), addIsoDays(comp, 1)]) assert(Program.resolveForSettings(settings, iso).outOfCycle, iso);
  });
  assertEq(COMPS.map(c => Program.planDays(compPlan(c).settings).length), [85, 86, 87, 81, 82, 83, 84]);
  assertEq([Program.planDays({}), Program.effectiveEnd({})], [[], null], 'no dates set');
});

test('[IB-091] two days before the comp there is no long session, whatever the weekday', () => {
  // Comp on Monday, Tuesday, … Sunday. Before a Saturday comp it is Thursday's short taper session.
  const dayTwo = [/^light$/, /^sun-optional$/, /^light$/, /^light$/, /^rest$/, /^thu-(comp-touch-boulder|comp-touch-sport|flash|projects)$/, /^rest$/];
  eachCompPlan((plan, comp, { cycleWeeks, peakType, focus }) => {
    const iso = addIsoDays(comp, -2);
    for (const belayer of [null, true, false]) {
      const s = Program.build({ ...plan, days: { [iso]: { belayer } } }, iso, JUST_TESTED);
      const msg = `${comp} ${cycleWeeks}wk ${peakType} ${focus}, belayer ${belayer}`;
      assert(dayTwo[COMPS.indexOf(comp)].test(s.sessionId), `${msg}: ${s.sessionId}`);
      if (s.sessionId === 'light') assertEq(Program.asksForBelayer(s), false, msg);
    }
  });
});

test('[IB-091] the light day before the last rest has no strength work, and the last hard week ends 5 to 11 days before the comp', () => {
  for (const [comp, iso] of [['2026-07-20', '2026-07-18'], ['2026-07-22', '2026-07-20']]) {
    const s = Program.build(compPlan(comp), iso, JUST_TESTED);
    assertEq([s.sessionId, s.label, s.exercises.map(e => e.kind), s.notes], ['light', 'Light: mobility or skill drills', ['mobility', 'skill'], []], iso);
    assert(!/Tuesday/.test(JSON.stringify(s)), `${iso} is not a Tuesday`);
  }
  for (const comp of ['2026-07-21', '2026-07-22']) {
    assertEq(['2026-07-18', '2026-07-19'].map(iso => Program.build(compPlan(comp), iso, JUST_TESTED).sessionId), ['sat-route-mileage', 'sun-optional'],
      `${comp}: three days out and more, the taper week runs as usual`);
  }
  const tuesday = Program.build(compPlan('2026-07-26'), '2026-07-21', JUST_TESTED);
  assertEq(tuesday.exercises.map(e => e.kind), ['mobility', 'skill', 'antagonist-block'], 'an ordinary light Tuesday keeps its block');

  const gaps = COMPS.map(comp => {
    const { settings } = compPlan(comp);
    const lastPeak = Program.planDays(settings).filter(iso => Program.resolveForSettings(settings, iso).slot === 'sat-main'
      && Program.resolveForSettings(settings, iso).phase === 'peak').at(-1);
    return daysBetween(lastPeak, comp);
  });
  assertEq(gaps, [9, 10, 11, 5, 6, 7, 8]);
});

test('[IB-091] a plan with a start date still ends on its last Sunday and has no comp day', () => {
  // A comp date left over from an earlier choice doesn't count.
  const plain = cyclePlan(), leftover = cyclePlan({ compDate: '2026-07-22' });
  assertEq([Program.effectiveEnd(plain.settings), Program.effectiveEnd(leftover.settings)], ['2026-07-26', '2026-07-26']);
  assertEq([Program.goalDateOf(leftover.settings), Program.goalDateOf({ anchorMode: 'compDate', compDate: null }), Program.goalDateOf(null)], [null, null, null]);
  for (let i = 0; i < 95; i++) {
    const iso = addIsoDays(CYCLE_START, i);
    assertEq(Program.build(leftover, iso, JUST_TESTED), Program.build(plain, iso, JUST_TESTED), iso);
  }
  // The last week, Monday to Sunday, and the day after it.
  const lastWeek = Array.from({ length: 8 }, (_, i) => Program.build(plain, addIsoDays('2026-07-20', i)));
  assertEq(lastWeek.map(s => s.sessionId),
    ['mon-hangboard-taper', 'light', 'rest', 'thu-comp-touch-boulder', 'rest', 'rest-pre-goal', 'sun-optional', 'post-goal-retest']);
  assertEq(lastWeek[1].exercises.map(e => e.kind), ['mobility', 'skill', 'antagonist-block'], 'its Tuesday keeps the strength block');
});

// Before ADR-0028 a plan with a comp had the dates of a plan with this start date: twelve whole
// weeks, the last of them over up to six days before the comp. `logged` is what the app stored then.
const oldPlan = (comp, settings = {}, focus = 'hybrid') => ({ ...cyclePlan({ startDate: datesSnapToMonday(addIsoDays(comp, 1 - 84)), ...settings }), focus });
const ALL_DAYS = Array.from({ length: 95 }, (_, i) => addIsoDays('2026-04-20', i));
function loggedBefore(old, dates, benchmarks = JUST_TESTED, readiness = null) {
  return Object.fromEntries(dates.map(iso => [iso, Program.build(old, iso, benchmarks, readiness)]).filter(([, s]) => s.exercises?.length)
    .map(([iso, s]) => [iso, { week: Program.resolveForSettings(old.settings, iso).weekIdx ?? null, sessionId: s.sessionId,
      exercises: s.exercises.map(ex => ({ name: ex.name, kind: ex.kind, actual: inputVisibility(ex).rpe ? { sets: 3, rpe: 8 } : { done: true } })) }]));
}
const pageOf = (plan, iso, ...rest) => [Program.resolveDay(plan, iso).weekIdx ?? null, Program.build(plan, iso, ...rest)];

test('[IB-091] every day logged before the dates of comp plans were fixed opens as it was logged', () => {
  const cut = { earlyVolumeCuts: [{ from: '2026-05-11', to: '2026-05-18' }] }; // counted in weeks from the start
  for (const [focus, peakType] of [['hybrid', 'comp'], ['hybrid', 'trip'], ['boulder', 'comp'], ['sport', 'comp']]) for (const comp of COMPS) for (const benchmarks of [JUST_TESTED, NEVER]) {
    const old = oldPlan(comp, { peakType, ...cut }, focus), plan = compPlan(comp, { peakType, ...cut }, focus);
    const days = loggedBefore(old, ALL_DAYS.filter(iso => iso <= comp), benchmarks);
    const logged = Object.keys(days);
    let other = 0;
    for (const iso of logged) {
      const [week, session] = pageOf({ ...old, days }, iso, benchmarks);
      assertEq([week, session.sessionId], [days[iso].week, days[iso].sessionId], 'fixture');
      assertEq(pageOf({ ...plan, days }, iso, benchmarks), [week, session], `${iso}, comp ${comp} ${focus} ${peakType}`);
      if (Program.build(plan, iso, benchmarks).sessionId !== session.sessionId) other++;
    }
    // Thursday to Saturday moved the whole plan. Otherwise only the last days before the comp changed.
    const moved = [3, 4, 5].includes(COMPS.indexOf(comp));
    assert(moved ? other > 15 : other <= 4, `fixture: ${other} of ${logged.length} have another session by the new dates, comp ${comp}`);
  }
});

test('[IB-091] a hard day swapped for a light one before the dates were fixed stays that light day', () => {
  const comp = '2026-07-25', monday = '2026-06-08', swap = { label: 'suggestRest', acceptRestSwap: true };
  const plan = compPlan(comp), days = loggedBefore(oldPlan(comp), [monday], JUST_TESTED, swap);
  assertEq([days[monday].sessionId, days[monday].week], ['readiness-rest-swap', 7], 'fixture');
  const [week, session] = pageOf({ ...plan, days }, monday, JUST_TESTED, swap);
  assertEq([week, session.sessionId], [7, 'readiness-rest-swap']);
  assertEq(Program.build(plan, monday, JUST_TESTED).sessionId, 'mon-retest', 'by the new dates it is a test day');
});

test('[IB-091] only what was logged under the old dates keeps them', () => {
  const comp = '2026-07-25', monday = '2026-06-08', plan = compPlan(comp);
  const weekOf = (day, settings = plan.settings) => Program.resolveDay({ ...plan, settings, days: { [monday]: day } }, monday).weekIdx;
  const build = { week: 7, sessionId: 'mon-hangboard-build', exercises: [{ kind: 'hangboard', name: 'Max hangs', actual: { kg: 20 } }] };
  assertEq([weekOf(undefined), weekOf(build), weekOf({ ...build, exercises: [], status: 'completed' })], [6, 7, 7]);
  assertEq([weekOf({ ...build, exercises: [], readiness: { sleep: 3 } }), weekOf({ ...build, exercises: [], status: 'partial', sessionNotes: 'hi' })], [6, 6], 'nothing was trained');
  assertEq([weekOf({ ...build, week: 6 }), weekOf({ ...build, week: undefined }), weekOf({ ...build, week: 9 })], [6, 6, 6], 'another week');
  assertEq([weekOf({ ...build, sessionId: 'mon-hangboard-base' }), weekOf({ ...build, sessionId: undefined })], [6, 6], 'another session');
  assertEq(weekOf(build, cyclePlan().settings), 6, 'a plan with a start date goes by its dates');
  // What today's dates explain needs no older ones.
  for (const p of [plan, cyclePlan()]) {
    const days = loggedBefore(p, ALL_DAYS);
    for (const iso of Object.keys(days)) assertEq(Program.resolveDay({ ...p, days }, iso), Program.resolveForSettings(p.settings, iso), iso);
  }
  // The week before the new start was week 1. It is outside the plan now, except for what was done.
  const first = '2026-04-27';
  assertEq(Program.build(plan, first).sessionId, 'out-of-cycle');
  assertEq(pageOf({ ...plan, days: loggedBefore(oldPlan(comp), [first]) }, first, JUST_TESTED)[0], 1);
});

test('[IB-093] REGRESSION: a day logged while the count was a day short opens as it was logged', () => {
  let moved = 0, asTest = 0;
  for (const focus of ['hybrid', 'sport']) for (const peakType of ['comp', 'trip']) for (const cycleWeeks of [8, 12, 16]) {
    const lastSunday = addIsoDays(CYCLE_START, cycleWeeks * 7 - 1);
    for (const dates of [{}, ...[0, 3, 5].map(d => ({ anchorMode: 'compDate', startDate: null, compDate: addIsoDays(lastSunday, d) }))]) {
      const plan = { ...cyclePlan({ cycleWeeks, peakType, ...dates }), focus };
      for (let i = 1; i < cycleWeeks * 7 + 9; i++) {
        // The page it was trained on: that version counted a day less than there were.
        const iso = addIsoDays(CYCLE_START, i), was = Program.sessionFor(Program.resolveDate(iso, addIsoDays(CYCLE_START, 1), cycleWeeks, peakType), plan, iso);
        if (!was.exercises?.length) continue;
        const day = { week: was.weekIdx, sessionId: was.sessionId, status: 'completed', exercises: was.exercises.map(({ name, kind }) => ({ name, kind, actual: { kg: 5 } })) };
        const now = Program.build({ ...plan, days: { [iso]: day } }, iso), byDates = Program.build(plan, iso);
        assertEq([now.weekIdx, now.sessionId], [was.weekIdx, was.sessionId], `${iso}, ${JSON.stringify(plan.settings)}`);
        if (byDates.sessionId !== was.sessionId) moved++;
        if (byDates.isRetest && !was.isRetest) asTest++;
        const empty = { ...day, status: 'partial', exercises: day.exercises.map(ex => ({ ...ex, actual: {} })) };
        assertEq(Program.resolveDay({ ...plan, days: { [iso]: empty } }, iso), Program.resolveForSettings(plan.settings, iso), 'without results it goes by the dates');
      }
    }
  }
  assert(moved > 200 && asTest > 50, `fixture: ${moved} of them have another session now, ${asTest} a test`);
});

test('[IB-091] a plan made a week shorter or longer never opens a training day as a test, or a test as training', () => {
  const isTest = exercises => exercises.some(e => e.kind === 'test');
  let kept = 0;
  for (const comp of COMPS) for (const [from, to] of [[12, 11], [12, 13], [13, 12], [16, 15], [21, 20]]) {
    const before = compPlan(comp, { cycleWeeks: from }), after = compPlan(comp, { cycleWeeks: to });
    const days = Object.fromEntries(Program.planDays(before.settings).filter(iso => Program.build(before, iso, JUST_TESTED).exercises?.length).map(iso => {
      const s = Program.build(before, iso, JUST_TESTED);
      return [iso, { week: s.weekIdx, sessionId: s.sessionId, exercises: s.exercises.map(({ name, kind }) => ({ name, kind, actual: { sets: 3, rpe: 8 } })) }];
    }));
    for (const [iso, day] of Object.entries(days)) {
      const byDates = Program.resolveForSettings(after.settings, iso), ctx = Program.resolveDay({ ...after, days }, iso);
      if (ctx.weekIdx === byDates.weekIdx && ctx.slot === byDates.slot) continue; // as the plan has it now
      kept++;
      const s = Program.build({ ...after, days }, iso, JUST_TESTED);
      assertEq([s.sessionId, isTest(s.exercises), ctx.weekIdx], [day.sessionId, isTest(day.exercises), day.week], `${iso}, comp ${comp}, ${from} to ${to} weeks`);
    }
  }
  assert(kept > 100, `fixture: the old dates fit many of these days, got ${kept}`);
});

test('[IB-091] a retest done the Monday before is not asked again when the plan has moved a week', () => {
  const plan = compPlan('2026-07-25'), monday = '2026-06-08', before = '2026-06-01'; // the end-of-Base retest, by the new and the old dates
  const hang = { kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 22 } }, pull = { kind: 'test', name: '1RM weighted pull-up', actual: {} };
  const grade = { kind: 'test', name: 'Max boulder grade today', actual: { raw: 'V6' } };
  const retest = { week: 6, sessionId: 'mon-retest', status: 'partial', exercises: [hang, pull] };
  const on = (day, p = plan, more = {}) => Program.build({ ...p, days: { [before]: day, ...more } }, monday, NEVER);
  // Never saved as a benchmark (NEVER), and still done.
  for (const [msg, day] of [['one lift', retest], ['no numbers', { ...retest, status: 'completed', exercises: [{ ...hang, actual: {} }, pull] }]]) {
    const s = on(day);
    assertEq([s.sessionId, !!s.isRetest, s.deload], ['mon-hangboard-base', false, true], msg);
    assert(s.notes.some(note => /volume cut/i.test(note)), 'still a recovery week: ' + JSON.stringify(s.notes));
    assert(s.exercises.every(e => e.kind !== 'test'));
    assertEq(Loads.holdProgressionFor({ ctx: Program.resolveForSettings(plan.settings, monday), session: s }), 'retest', 'the loads hold');
  }
  for (const [msg, day] of [['missed', { ...retest, status: 'missed', exercises: [{ ...hang, actual: {} }, pull] }], ['a note only', { ...retest, exercises: [{ ...hang, actual: {}, notes: 'skipped' }] }],
    ['only a boulder grade', { ...retest, exercises: [grade] }], ['another session', { ...retest, sessionId: 'mon-hangboard-base' }], ['nothing', undefined]]) {
    assertEq(on(day).sessionId, 'mon-retest', `${msg}: the test is still to come`);
  }
  assertEq(on(retest, { ...cyclePlan(), focus: 'hybrid' }).sessionId, 'mon-retest', 'a plan with a start date asks as before');
  // Tested on both Mondays after all: the second one keeps its page.
  assertEq(on(retest, plan, { [monday]: retest }).sessionId, 'mon-retest');
  // The other days of that week, and the weeks around it, don't change.
  for (let i = -6; i < 21; i++) {
    if (i === 0) continue;
    const iso = addIsoDays(monday, i);
    assertEq(Program.build({ ...plan, days: { [before]: retest } }, iso, NEVER), Program.build(plan, iso, NEVER), iso);
  }
});

test('[IB-091] a start-of-cycle test done the Monday before is not asked again either, saved or not', () => {
  const plan = compPlan('2026-07-25'), week1 = Program.effectiveStart(plan.settings), before = addIsoDays(week1, -7), week2 = addIsoDays(week1, 7);
  const days = loggedBefore(oldPlan('2026-07-25'), [before], NEVER), day = days[before];
  assertEq([day.sessionId, day.week], ['mon-cycle-test', 1], 'fixture');
  const on = (iso, d) => Program.build({ ...plan, days: d }, iso, NEVER, null, iso).sessionId;
  assertEq([on(week1, days), on(week1, {})], ['mon-hangboard-base', 'mon-cycle-test']);
  assertEq(on(week1, { [before]: { ...day, exercises: day.exercises.map(ex => ({ ...ex, actual: {} })) } }), 'mon-cycle-test', 'opened, but not done');
  assertEq(on(week2, { ...days, [week1]: { week: 1, sessionId: 'mon-hangboard-base', status: 'completed' } }), 'mon-hangboard-base', 'week 2 does not ask for it either');
});

test('[IB-091] a mistyped year counts as no date, so every page still opens', () => {
  for (const year of ['0026', '0206', '20266']) for (const anchorMode of ['startDate', 'compDate']) {
    const settings = { anchorMode, startDate: null, compDate: null, [anchorMode]: `${year}-05-04`, scheduleShiftDays: 7 };
    assertEq([Program.effectiveStart(settings), Program.effectiveEnd(settings), Program.planDays(settings)], [null, null, []], JSON.stringify(settings));
    resetStorage();
    Storage.setPlanSettings(Storage.getActivePlan().id, settings);
    Storage.setDay('2026-06-08', { week: 6, exercises: [{ kind: 'hangboard', name: 'Max hangs', actual: { kg: 20 } }] });
    assertEq(Program.resolveDay(Storage.getActivePlan(), '2026-06-08'), null, 'a logged day has no old dates to go by either');
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      for (const render of [renderToday, renderCalendar, renderLog, renderProfile]) render(root);
      renderToday(root);
      assert(/Set up your cycle/.test(root.textContent), root.textContent.slice(0, 200));
    } finally { root.remove(); }
  }
});

test('[IB-220] whatever is done to a built session, the next one is as planned', () => {
  const spoil = part => { for (const [key, value] of Object.entries(part)) if (value && typeof value === 'object') spoil(value); else part[key] = '?'; };
  for (const focus of ['hybrid', 'boulder', 'sport']) for (let day = 0; day < 91; day++) {
    const iso = addIsoDays(CYCLE_START, day), build = () => Program.build({ ...cyclePlan(), focus }, iso, { bodyweight: 70 }, {}, iso), planned = JSON.stringify(build());
    spoil(build());
    assertEq(JSON.stringify(build()), planned, `${focus}, ${iso}`);
  }
});
