// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, stubConfirm, withToday } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { isBuildRunStart, buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout, Limiter } from '../../js/limiter.js';
import { climbsIn } from '../../js/climbs.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── ADR-0011: limiter readout (closes KG-A1/KG-D2) ───────────────────────
// Norm table per docs/benchmark-norms.md: V5 finger norm 34% added, V6 40%,
// V7 46% (added %BW); pull-up diminishing-returns ceiling 65% added.

test('[ADR-0011] fingers at-or-above the target-grade norm band', () => {
  const readout = limiterReadout({ bodyweight: 70, maxHang20mm: 23.8, boulderGrade: 'V5' }); // 23.8/70 = 0.34 = V5 norm exactly
  assert(readout, 'expected a readout');
  const fingers = readout.lines.find(l => l.key === 'fingers');
  assertEq(fingers.verdict, 'at-or-above');
  assert(/aren't your main limiter/i.test(fingers.text));
});

test('[ADR-0011] fingers meaningfully (≥1 grade-step) below the target-grade norm band', () => {
  const readout = limiterReadout({ bodyweight: 70, maxHang20mm: 10, boulderGrade: 'V7' }); // 10/70=0.143, V7 norm 0.46, step 0.06 → 0.143 <= 0.40
  const fingers = readout.lines.find(l => l.key === 'fingers');
  assertEq(fingers.verdict, 'below-unresolved');
  assert(/below the V7 norm band/i.test(fingers.text));
});

test('[ADR-0011] fingers a little below but not a full grade-step — the ambiguous middle band', () => {
  const readout = limiterReadout({ bodyweight: 70, maxHang20mm: 26, boulderGrade: 'V6' }); // 26/70=0.371, V6 norm 0.40, step floor 0.34 → between
  const fingers = readout.lines.find(l => l.key === 'fingers');
  assertEq(fingers.verdict, 'near');
});

test('[ADR-0011] pull-ups at vs below the diminishing-returns ceiling (no grade table, ceiling only)', () => {
  const at = limiterReadout({ bodyweight: 70, pullup1RM: 46 }); // 46/70 = 0.657 >= 0.65
  assertEq(at.lines.find(l => l.key === 'pullups').verdict, 'at-ceiling');
  const below = limiterReadout({ bodyweight: 70, pullup1RM: 20 }); // 20/70 = 0.286
  assertEq(below.lines.find(l => l.key === 'pullups').verdict, 'below-ceiling');
});

test('[ADR-0011] elsewhere-inference line appears only when BOTH strength lines are at/above norm', () => {
  const both = limiterReadout({ bodyweight: 70, maxHang20mm: 23.8, boulderGrade: 'V5', pullup1RM: 46 });
  assert(both.lines.some(l => l.key === 'elsewhere'), 'expected the elsewhere-inference line when both are at/above');

  const onlyFingers = limiterReadout({ bodyweight: 70, maxHang20mm: 23.8, boulderGrade: 'V5', pullup1RM: 20 });
  assert(!onlyFingers.lines.some(l => l.key === 'elsewhere'), 'must not appear when only one strength line is at/above');
});

test('[ADR-0011] each line says in words what its verdict is', () => {
  const says = benchmarks => limiterReadout({ bodyweight: 100, boulderGrade: 'V5', ...benchmarks }).lines.map(line => line.text.split(/ band|,|\.$/)[0]);
  assertEq([34, 33, 28].map(maxHang20mm => says({ maxHang20mm })[0]),
    ['Fingers: at or above the V5 norm', 'Fingers: a little below the V5 norm', 'Fingers: more than a grade step below the V5 norm']);
  assertEq([65, 64].map(pullup1RM => says({ pullup1RM })[0]),
    ['Pull-ups: at the point from which more pulling strength hardly helps', 'Pull-ups: below the point from which more pulling strength hardly helps']);
});

test('[ADR-0011] the card compares with the numbers of docs/benchmark-norms.md', () => {
  const says = benchmarks => limiterReadout({ bodyweight: 100, ...benchmarks })?.lines.map(line => line.verdict).join();
  for (const [boulderGrade, norm] of Object.entries({ V4: 28, V5: 34, V6: 40, V7: 46, V8: 52, V9: 58, V10: 64, V11: 70 })) {
    assertEq([norm, norm - 0.5, norm - 6.5].map(maxHang20mm => says({ maxHang20mm, boulderGrade })), ['at-or-above', 'near', 'below-unresolved'], boulderGrade);
  }
  assertEq([65, 64.5].map(pullup1RM => says({ pullup1RM })), ['at-ceiling', 'below-ceiling']);
  for (const boulderGrade of ['V3', '7a', '', undefined]) assertEq(says({ maxHang20mm: 40, boulderGrade }), undefined, `no numbers for "${boulderGrade}"`);
});

test('[ADR-0011] missing fields → graceful no-verdict, never a guess', () => {
  assertEq(limiterReadout(null), null, 'null benchmarks → null');
  assertEq(limiterReadout({}), null, 'empty benchmarks → null');
  assertEq(limiterReadout({ maxHang20mm: 20, pullup1RM: 30, boulderGrade: 'V6' }), null, 'no bodyweight → null (can\'t compute %BW at all)');
  assertEq(limiterReadout({ bodyweight: 70 }), null, 'bodyweight alone, no strength benchmarks → null');
});

test('[ADR-0011] partial data: only pull-up resolves (no grade, no finger benchmark) → single line, no elsewhere', () => {
  const readout = limiterReadout({ bodyweight: 70, pullup1RM: 46 });
  assertEq(readout.lines.length, 1);
  assertEq(readout.lines[0].key, 'pullups');
});

test('[ADR-0011] caveat states the R² honesty requirement', () => {
  const readout = limiterReadout({ bodyweight: 70, pullup1RM: 46 });
  assert(/17%/.test(readout.caveat) && /8.{1,2}12%/.test(readout.caveat), `caveat missing R² figures, got "${readout.caveat}"`);
});

// IB-020: the norm table is a 7s hang, maxHang20mm is a 10s hold, and no
// conversion is applied. The ADR-0011 addendum (2026-08-09, KG-B22) settled
// how to live with that: direction known, magnitude UNQUANTIFIED — so the
// readout discloses it (and only where relevant) and withholds the below-band
// verdict rather than concluding "a limiter candidate" off a biased reading.
test('[IB-020] caveat discloses the 7s-norm / 10s-benchmark duration mismatch when a fingers line shows', () => {
  const readout = limiterReadout({ bodyweight: 70, maxHang20mm: 23.8, boulderGrade: 'V5' });
  assert(readout.lines.some(l => l.key === 'fingers'), 'expected a fingers line');
  assert(/7s hang/.test(readout.caveat) && /10s hang/.test(readout.caveat),
    `caveat must name both hang durations, got "${readout.caveat}"`);
  assert(/reads your fingers low/i.test(readout.caveat),
    `caveat must state the direction of the bias, got "${readout.caveat}"`);
});

test('[IB-020] duration disclosure is omitted when no fingers line rendered (pull-ups only)', () => {
  const readout = limiterReadout({ bodyweight: 70, pullup1RM: 46 });
  assert(!readout.lines.some(l => l.key === 'fingers'), 'expected no fingers line');
  assert(!/7s hang/.test(readout.caveat),
    `pull-up-only readout must not carry the finger-duration caveat, got "${readout.caveat}"`);
});

test('[IB-020] REGRESSION: the caveat states the magnitude is UNQUANTIFIED, never "bounded" or "slightly"', () => {
  const readout = limiterReadout({ bodyweight: 70, maxHang20mm: 23.8, boulderGrade: 'V5' });
  assert(/not quantified|unquantified/i.test(readout.caveat),
    `caveat must say the size of the bias is unquantified, got "${readout.caveat}"`);
  // The /research pass found the "a few percent / bounded / slightly low"
  // reassurance unsourced — the circulating estimates reach a full grade step.
  assert(!/slightly|bounded|a few percent/i.test(readout.caveat),
    `caveat must not re-assert the retracted bounded claim, got "${readout.caveat}"`);
});

test('[IB-020] REGRESSION: below-band fingers state the comparison but withhold the verdict', () => {
  const readout = limiterReadout({ bodyweight: 70, maxHang20mm: 10, boulderGrade: 'V7' }); // 0.143 vs V7 norm 0.46 — a clear below-band reading
  const fingers = readout.lines.find(l => l.key === 'fingers');
  assertEq(fingers.verdict, 'below-unresolved', 'below-band must not resolve to a verdict');
  assert(!/limiter candidate/i.test(fingers.text),
    `below-band line must not conclude "a limiter candidate", got "${fingers.text}"`);
  assert(/not a verdict|no conclusion/i.test(fingers.text),
    `below-band line must say it is withholding a conclusion, got "${fingers.text}"`);
  assert(/7s/.test(fingers.text) && /10s/.test(fingers.text) && /not quantified/i.test(fingers.text),
    `below-band line must name the unquantified duration mismatch as the reason, got "${fingers.text}"`);
});

test('[IB-020] REGRESSION: at-or-above and elsewhere are NOT suppressed — the same bias runs against them', () => {
  const readout = limiterReadout({ bodyweight: 70, maxHang20mm: 23.8, boulderGrade: 'V5', pullup1RM: 46 });
  const fingers = readout.lines.find(l => l.key === 'fingers');
  assertEq(fingers.verdict, 'at-or-above', 'a 10s hold reading at/above a 7s band is if anything understated');
  assert(/aren't your main limiter/i.test(fingers.text), 'the at-or-above conclusion still stands');
  assert(readout.lines.some(l => l.key === 'elsewhere'), 'the elsewhere-inference line still stands');
});

test('[IB-020] REGRESSION: the grade-step threshold is NOT widened to absorb the mismatch', () => {
  // ADR-0011 addendum §3: no conversion factor, threshold unchanged at 6pp.
  assertEq(Limiter.FINGER_NORM_ADDED_PCT.V6, 0.40, 'the Lattice table itself is unchanged');
  // V6 norm 0.40, step 0.06 → the boundary sits at 0.34, i.e. 23.8kg @ 70kg BW.
  const atBoundary = limiterReadout({ bodyweight: 70, maxHang20mm: 23.8, boulderGrade: 'V6' });
  assertEq(atBoundary.lines.find(l => l.key === 'fingers').verdict, 'below-unresolved',
    'exactly one grade step below must still cross into the below-band branch');
  const justInside = limiterReadout({ bodyweight: 70, maxHang20mm: 24.5, boulderGrade: 'V6' }); // 0.35 > 0.34
  assertEq(justInside.lines.find(l => l.key === 'fingers').verdict, 'near',
    'just inside one grade step must still read "near"');
});

test('[ADR-0011] REGRESSION: card renders on the Profile tab and recomputes on a benchmark change', () => {
  resetStorage();
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 10, boulderGrade: 'V7' });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderProfile(root);
    let card = root.querySelector('[data-limiter-card]');
    assert(card, 'limiter card should render when benchmarks resolve a readout');
    assert(/more than a grade step below the V7 norm band/i.test(card.textContent),
      'expected the below-norm fingers comparison text');
    assert(!/limiter candidate/i.test(card.textContent),
      'the suppressed verdict (IB-020) must not reach the rendered card');

    Storage.setGlobalBenchmarks({ maxHang20mm: 40 }); // now well above the V7 norm
    renderProfile(root);
    card = root.querySelector('[data-limiter-card]');
    assert(/aren't your main limiter/i.test(card.textContent), 'card should recompute after a benchmark change');
  } finally { root.remove(); }
});

// ─── ADR-0012: benchmark refresh slots (post-goal retest + micro-retest) ──
// 12-wk comp cycle anchored 2026-05-04 (Mon): base wks1-6, build wks7-9,
// peak wks10-11, taper wk12; cycle end (goal day) = 2026-07-26 (established
// by the existing ADR-0007 rest-pre-goal fixture above).

test('[ADR-0012] post-goal retest window: goal day +1 through +7 offers the retest, day +8 falls back to out-of-cycle', () => {
  const start = '2026-05-04';
  const goal = '2026-07-26';
  for (let offset = 1; offset <= 7; offset++) {
    const iso = addIsoDays(goal, offset);
    const ctx = Program.resolveDate(iso, start, 12);
    assert(ctx.outOfCycle, `day+${offset} should be out of cycle`);
    const sess = Program.prescribeForContext(ctx, 'hybrid');
    assertEq(sess.sessionId, 'post-goal-retest', `day+${offset} should offer the post-goal retest`);
    assert(sess.isRetest, `day+${offset} retest session must set isRetest`);
  }
  const day8ctx = Program.resolveDate(addIsoDays(goal, 8), start, 12);
  const day8sess = Program.prescribeForContext(day8ctx, 'hybrid');
  assertEq(day8sess.sessionId, 'out-of-cycle', 'day+8 should fall back to the generic out-of-cycle state');
});

test('[ADR-0012] post-goal retest: max hang mandatory, pull-up 1RM optional', () => {
  const ctx = Program.resolveDate(addIsoDays('2026-07-26', 3), '2026-05-04', 12);
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const hang = sess.exercises.find(e => /max 10s hang/i.test(e.name));
  const pull = sess.exercises.find(e => /1rm weighted pull-up/i.test(e.name));
  assert(hang && !hang.optional, 'max hang must be mandatory');
  assert(pull && pull.optional, 'pull-up 1RM must be optional in the post-goal retest');
});

test('[ADR-0012] browsing before the cycle start is unaffected by the post-goal logic', () => {
  const ctx = Program.resolveDate('2026-04-01', '2026-05-04', 12);
  assert(ctx.outOfCycle);
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assertEq(sess.sessionId, 'out-of-cycle');
});

test('[ADR-0012] isBuildRunStart: the first week of EACH Build run — both blocks of a double-block cycle qualify', () => {
  const pattern12 = buildPhasePattern(12, 'comp');
  assert(isBuildRunStart(pattern12, 7), 'wk7 should open the Build run in a 12-wk cycle');
  assert(!isBuildRunStart(pattern12, 8), 'wk8 is Build but not the run start');
  assert(!isBuildRunStart(pattern12, 6), 'wk6 is Base, not Build');

  const pattern24 = buildPhasePattern(24, 'comp');
  assertEq(pattern24[7].phase, 'build', 'fixture: wk8 (idx7) should open block 1\'s Build run');
  assertEq(pattern24[17].phase, 'build', 'fixture: wk18 (idx17) should open block 2\'s Build run');
  assert(isBuildRunStart(pattern24, 8), 'block-1 Build-run start reads true');
  assert(isBuildRunStart(pattern24, 18), 'block-2 Build-run start must ALSO read true — the ADR names the second block explicitly; the staleness gate is what keeps it silent when fresh');
  assert(!isBuildRunStart(pattern24, 9), 'wk9 is mid-run, not a run start');
});

test('[ADR-0012] Warmup.forSession appends the micro-retest step only when opts.microRetest is true', () => {
  const session = { sessionId: 'mon-hangboard-build', exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s' }] };
  const withRetest = Warmup.forSession(session, { microRetest: true });
  assert(withRetest.warmup.some(w => /micro-retest/i.test(w) && /10\+ days without hangs.*RPE 8\.5/.test(w)), 'expected the micro-retest line in the warm-up, with the margin of the other tests');
  const without = Warmup.forSession(session, { microRetest: false });
  assert(!without.warmup.some(w => /micro-retest/i.test(w)));
  const noOpts = Warmup.forSession(session);
  assert(!noOpts.warmup.some(w => /micro-retest/i.test(w)), 'omitting opts must default to no micro-retest');
});

test('[ADR-0012] REGRESSION: default 12-week cycle shows no micro-retest on the first Build Monday (week-6 retest just ran)', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  // setGlobalBenchmarks always re-stamps updatedAt to the real wall clock,
  // so a fixed test date must be set directly on the raw state afterward.
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
  Storage.raw().globalBenchmarks.updatedAt = '2026-06-08T00:00:00.000Z';
  setSelectedDate('2026-06-15'); // wk7 Mon, first Build Monday
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(!/micro-retest/i.test(root.textContent), 'default 12-wk shape should be silent (benchmark only 1 week stale)');
  } finally { root.remove(); }
});

test('[ADR-0012] REGRESSION: micro-retest appears on the first Build Monday when the benchmark is >4 weeks stale', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
  Storage.raw().globalBenchmarks.updatedAt = '2026-04-01T00:00:00.000Z';
  setSelectedDate('2026-06-15');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/micro-retest/i.test(root.textContent), 'stale benchmark should trigger the micro-retest warm-up step');
  } finally { root.remove(); }
});

test('[IB-135] a max that was typed in and never tested has the date it was entered, not that of any change in Profile', () => {
  resetStorage();
  const monday = '2026-06-15', ctx = Program.resolveForSettings({ anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, monday);
  const due = () => Warmup.isMicroRetestDue({ ctx, benchmarks: Storage.get().benchmarks, dateISO: monday });
  withToday('2026-05-04', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }));
  assert(due(), 'fixture: six weeks old');
  withToday('2026-06-14', () => { Storage.setGlobalBenchmarks({ bodyweight: 71 }); Storage.setGlobalBenchmarks({ dominantStyle: 'pinch' }); });
  assert(due(), 'yesterday it was the bodyweight');
  withToday('2026-06-14', () => Storage.setGlobalBenchmarks({ maxHang20mm: 21 }));
  assert(!due(), 'now it was the max');
  withToday('2026-06-14', () => Storage.setGlobalBenchmarks({ maxHang20mm: null }));
  assert(due(), 'emptied, there is none');
});

test('[IB-002] an 8-week trip tests an out-of-date max in week 3, now that its retest waits until week 5', () => {
  const ctx = Program.resolveForSettings({ anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 8, peakType: 'trip' }, '2026-05-18');
  assertEq([ctx.weekIdx, ctx.phase], [3, 'build'], 'fixture');
  const due = date => Warmup.isMicroRetestDue({ ctx, benchmarks: { history: [{ date, maxHang20mm: 20 }] }, dateISO: '2026-05-18' });
  assert(due('2026-04-13'), 'five weeks old');
  assert(!due('2026-05-04'), 'tested as the cycle began');
});

test('[ADR-0012] REGRESSION: micro-retest never appears on a mid-run Build Monday even when stale', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 24, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
  Storage.raw().globalBenchmarks.updatedAt = '2026-01-01T00:00:00.000Z';
  setSelectedDate(addIsoDays('2026-05-04', (9 - 1) * 7)); // wk9 Mon, second week of block-1's Build run
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(!/micro-retest/i.test(root.textContent), 'only a Build-run-opening Monday should ever show the micro-retest');
  } finally { root.remove(); }
});

test('[ADR-0012] REGRESSION: micro-retest fires on block-2\'s Build-run start when stale, and benchmark age comes from retest history, not updatedAt', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 24, peakType: 'comp' });
  const wk18Mon = addIsoDays('2026-05-04', (18 - 1) * 7); // block-2's Build-run start
  // Last RETEST was >4wk before wk18 Mon, but a bodyweight-only Profile edit
  // bumped updatedAt yesterday — the gate must read the retest history and
  // still fire (updatedAt alone would silently suppress a due micro-retest).
  Storage.saveRetestBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }, addIsoDays(wk18Mon, -40));
  Storage.setGlobalBenchmarks({ bodyweight: 71 });
  Storage.raw().globalBenchmarks.updatedAt = addIsoDays(wk18Mon, -1) + 'T00:00:00.000Z'; // "yesterday" relative to the fixture Monday
  setSelectedDate(wk18Mon);
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/micro-retest/i.test(root.textContent), 'block-2 Build-run start with a stale benchmark must show the micro-retest despite a fresh updatedAt');
  } finally { root.remove(); }
});

// ─── IB-032: the ADR-0012 staleness rule as a domain seam ─────────────────
// The four REGRESSION cases above can only reach this rule by mounting the
// Today view, because the rule lived inline in it. `Warmup.isMicroRetestDue`
// is the extracted seam; these exercise it directly. Same rule, no DOM.

test('[IB-032] REGRESSION: Warmup.isMicroRetestDue resolves the ADR-0012 staleness rule without mounting a view', () => {
  const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' };
  const buildMon = '2026-06-15'; // wk7 Mon — opens the 12-wk cycle's Build run
  const ctx = Program.resolveForSettings(settings, buildMon);
  assertEq(ctx.slot, 'mon-main', 'fixture: wk7 Monday should be the main Monday slot');
  assertEq(ctx.phase, 'build', 'fixture: wk7 should be Build');

  assert(!Warmup.isMicroRetestDue({ ctx, benchmarks: { history: [{ date: '2026-06-08', maxHang20mm: 20 }] }, dateISO: buildMon }),
    'a 7-day-old retest is well inside MICRO_RETEST_STALE_DAYS');
  assert(Warmup.isMicroRetestDue({ ctx, benchmarks: { history: [{ date: '2026-04-01', maxHang20mm: 20 }] }, dateISO: buildMon }),
    'a 75-day-old retest is stale');
  assert(Warmup.isMicroRetestDue({ ctx, benchmarks: {}, dateISO: buildMon }),
    'no history and no max → never benchmarked → maximally stale');

  // The anchor precedence ADR-0014 fixes: retest history wins over updatedAt,
  // which any Profile edit bumps. The day a max was typed in is a fallback, not a competitor.
  assert(Warmup.isMicroRetestDue({
    ctx, dateISO: buildMon,
    benchmarks: { history: [{ date: '2026-04-01', maxHang20mm: 20 }], updatedAt: '2026-06-14T00:00:00.000Z' }
  }), 'a freshly bumped updatedAt must NOT suppress a due micro-retest — history is the freshness record');
  assert(!Warmup.isMicroRetestDue({ ctx, benchmarks: { maxHang20mm: 20, updatedAt: '2026-06-08T00:00:00.000Z' }, dateISO: buildMon }),
    'with no retest history, the day the max was typed in is the fallback anchor');

  // Exactly the boundary: MICRO_RETEST_STALE_DAYS is a `>` comparison, so the
  // 28th day is still fresh and the 29th is stale.
  const onBoundary = addIsoDays(buildMon, -Warmup.MICRO_RETEST_STALE_DAYS);
  assert(!Warmup.isMicroRetestDue({ ctx, benchmarks: { history: [{ date: onBoundary, maxHang20mm: 20 }] }, dateISO: buildMon }),
    'exactly MICRO_RETEST_STALE_DAYS old is NOT yet stale (> not >=)');
  assert(Warmup.isMicroRetestDue({ ctx, benchmarks: { history: [{ date: addIsoDays(onBoundary, -1), maxHang20mm: 20 }] }, dateISO: buildMon }),
    'one day past the threshold is stale');
  const typedAt = time => Warmup.isMicroRetestDue({ ctx, benchmarks: { maxHang20mm: 20, updatedAt: new Date(`${onBoundary}T${time}:00`).toISOString() }, dateISO: buildMon });
  assertEq([typedAt('00:30'), typedAt('05:00')], [true, false], 'what is typed after midnight belongs to the day before');
});

test('[IB-279] a test or a max from later on takes the short hang test out of no Build Monday before it', () => {
  const monday = '2026-06-15', ctx = Program.resolveForSettings({ anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, monday);
  const due = (history, enteredOn) => Warmup.isMicroRetestDue({ ctx, dateISO: monday, benchmarks: { maxHang20mm: 22, updatedAt: `${enteredOn}T12:00:00.000Z`, history } });
  const start = { date: '2026-05-04', maxHang20mm: 20 }, after = { date: '2026-07-27', maxHang20mm: 22 };
  assertEq([due([start], '2026-05-04'), due([start, after], '2026-07-27'), due([after], '2026-07-27'), due([], '2026-07-27')], [true, true, true, true]);
  assertEq([due([{ ...start, date: '2026-06-08' }, after], '2026-07-27'), due([{ ...start, date: monday }], monday)], [false, false], 'a fresh one still does');
});

test('[ADR-0031] no micro-retest on the first day back after more than two weeks without hangs', () => {
  // The first Build Monday of 12 weeks, with a max from long ago.
  const hung = { status: 'completed', exercises: [{ kind: 'hangboard', actual: { kg: 5 } }] };
  const onMonday = (...days) => { const p = mountDay('2026-06-15', { days: Object.fromEntries(days), tested: [[-60, 20, 30]] }); const { textContent } = p.root; p.root.remove(); return textContent; };
  assert(/micro-retest/.test(onMonday(['2026-06-01', hung])), 'fixture: two weeks are no break');
  const back = onMonday(['2026-05-28', hung]);
  assert(/18 days off/.test(back) && !/micro-retest/.test(back), 'hangs of 3 kg and a max hang in one session');
});

test('[ADR-0031] after a break, sessions that are only marked as completed bring the loads back too', () => {
  // The last hangs on 14 May, at 6.5 kg, and back on 15 June, the first Build Monday.
  const p = mountDay('2026-06-15', { benchmarks: { maxHang20mm: 20 }, tested: [[-60, 20, 30]], days: { '2026-05-14': { sessionId: 'x', status: 'completed', exercises: [{ kind: 'hangboard', actual: { kg: 6.5 } }] } } });
  try {
    const shown = ['2026-06-15', '2026-06-22', '2026-06-29'].map(iso => {
      p.open(iso);
      const { value } = p.kg(0);
      p.root.querySelector('#markCompleted').click();
      return Number(value);
    });
    assertEq(shown, [2.5, 4.5, 6.5], 'it was 2.5 every time');
  } finally { p.root.remove(); resetStorage(); }
});

test('[IB-032] REGRESSION: Warmup.isMicroRetestDue gates on slot and Build-run start, not staleness alone', () => {
  const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 24, peakType: 'comp' };
  const stale = { history: [{ date: '2026-01-01' }] };

  const midRunMon = addIsoDays('2026-05-04', (9 - 1) * 7); // wk9 Mon — Build, but mid-run
  const midCtx = Program.resolveForSettings(settings, midRunMon);
  assertEq(midCtx.phase, 'build', 'fixture: wk9 should be Build');
  assert(!Warmup.isMicroRetestDue({ ctx: midCtx, benchmarks: stale, dateISO: midRunMon }),
    'a mid-run Build Monday never qualifies, however stale the benchmark');

  const block2Mon = addIsoDays('2026-05-04', (18 - 1) * 7); // block-2's Build-run start
  const b2Ctx = Program.resolveForSettings(settings, block2Mon);
  assert(Warmup.isMicroRetestDue({ ctx: b2Ctx, benchmarks: stale, dateISO: block2Mon }),
    'block-2 Build-run start qualifies too — ADR-0012 names it explicitly');

  const thu = addIsoDays(block2Mon, 3);
  const thuCtx = Program.resolveForSettings(settings, thu);
  assert(!Warmup.isMicroRetestDue({ ctx: thuCtx, benchmarks: stale, dateISO: thu }),
    'only the mon-main slot gates the micro-retest');

  // NOT preserved behaviour: the inline version indexed ctx.slot unguarded and
  // would have thrown here. resolveForSettings returns null for a plan with no
  // resolvable start, so this pins the deliberate hardening, not the old shape.
  assertEq(Program.resolveForSettings({ anchorMode: 'startDate', startDate: null }, thu), null,
    'fixture: a plan with no resolvable start yields a null ctx');
  assert(!Warmup.isMicroRetestDue({ ctx: null, benchmarks: stale, dateISO: thu }),
    'a null ctx reads as not-due and must not throw');
});

test('[IB-032] REGRESSION: isMicroRetestDue rebuilds the phase pattern from ctx alone — same answer as deriving it from settings', () => {
  // The `settings` param was dropped because ctx already carries the clamped
  // cycleWeeks and normalized peakType (ADR-0009). Pin the equivalence so a
  // future edit can't silently reintroduce a second derivation path that drifts.
  const stale = { history: [{ date: '2026-01-01' }] };
  for (const [cycleWeeks, peakType] of [[12, 'comp'], [24, 'comp'], [16, 'trip'], [20, 'project']]) {
    const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks, peakType };
    const pattern = Program.phasePattern(settings);
    for (let wk = 1; wk <= cycleWeeks; wk++) {
      const mon = addIsoDays('2026-05-04', (wk - 1) * 7);
      const ctx = Program.resolveForSettings(settings, mon);
      if (!ctx || ctx.outOfCycle) continue;
      assertEq(
        Warmup.isMicroRetestDue({ ctx, benchmarks: stale, dateISO: mon }),
        ctx.slot === 'mon-main' && ctx.phase === 'build' && isBuildRunStart(pattern, ctx.weekIdx),
        `${cycleWeeks}wk/${peakType} wk${wk}: ctx-derived pattern must agree with the settings-derived one`
      );
    }
  }
});

test('[ADR-0012] REGRESSION: post-goal retest card renders and saves with just max hang (optional pull-up skipped)', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 15, pullup1RM: 25 });
  setSelectedDate(addIsoDays('2026-07-26', 3));
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(root.querySelector('[data-post-goal-retest]'), 'expected the post-goal retest card');
    const kgEl = root.querySelector('#ex-0-kg');
    assert(kgEl, 'max-hang kg input missing');
    kgEl.value = '24';
    kgEl.dispatchEvent(new Event('change', { bubbles: true }));

    const btn = root.querySelector('[data-retest-benchmark]');
    assert(btn, 'Save as Benchmark button should show with just max hang logged (pull-up optional)');
    btn.click();

    const { benchmarks } = Storage.get();
    assertEq(benchmarks.maxHang20mm, 24);
    assertEq(benchmarks.pullup1RM, 25, 'skipped optional pull-up must not overwrite the existing benchmark');
  } finally { root.remove(); }
});

// ─── IB-084 (ADR-0021 §4): a benchmark going below zero is checked once ───
// -10 and 10 are one keystroke apart, and with the load chain fixed a mistyped
// value builds a coherent assisted plan that looks like any other. Three places
// write these benchmarks and all three ask: Profile and the retest save (here),
// and the new-plan wizard (18-onboarding-view.js).

function mountProfile(benchmarks) {
  resetStorage();
  Storage.setGlobalBenchmarks(benchmarks);
  const root = document.createElement('div');
  document.body.appendChild(root);
  renderProfile(root);
  const toggle = () => root.querySelector('[data-bench-toggle]').click(); // Edit ↔ Done
  return {
    root, toggle,
    saveEdit(values) {
      if (!root.querySelector('[data-bench-input]')) toggle();
      for (const [field, v] of Object.entries(values)) {
        const inp = root.querySelector(`[data-bench-input="${field}"]`);
        inp.value = String(v);
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      toggle();
    }
  };
}

test('[IB-084] Profile asks once when a benchmark goes below zero, then never while it stays there', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 });
  const c = stubConfirm(true);
  try {
    p.saveEdit({ maxHang20mm: 12 });
    assertEq(c.asked.length, 0, 'an added-weight edit asks nothing');
    p.saveEdit({ maxHang20mm: -10 });
    assertEq(c.asked.length, 1, 'crossing below zero asks exactly once');
    assert(c.asked[0].includes('Below zero means assisted — you need help to hold the edge. Is that right?'),
      `the hang question is ADR-0021's wording, got "${c.asked[0]}"`);
    assertEq(Storage.get().benchmarks.maxHang20mm, -10, 'accepted → saved');
    assert(!p.root.querySelector('[data-bench-input]'), 'accepted → the editor closes as usual');

    p.saveEdit({ maxHang20mm: -12 });
    p.saveEdit({ bodyweight: 71 });
    assertEq(c.asked.length, 1, 'already assisted → not asked again');
    assertEq(Storage.get().benchmarks.maxHang20mm, -12);

    p.saveEdit({ maxHang20mm: 0 });
    assertEq(c.asked.length, 1, 'zero is a bodyweight hang, not an assisted one');
    p.saveEdit({ maxHang20mm: -1 });
    assertEq(c.asked.length, 2, 'a fresh crossing asks again');
  } finally { c.restore(); p.root.remove(); }
});

test('[IB-084] Profile: declining keeps the old benchmark, saves the rest of the edit and leaves the editor open', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 });
  const c = stubConfirm(false);
  try {
    p.saveEdit({ maxHang20mm: -10, bodyweight: 72 });
    assertEq(c.asked.length, 1);
    assertEq(Storage.get().benchmarks.maxHang20mm, 10, 'declined → not saved');
    assertEq(Storage.get().benchmarks.bodyweight, 72, 'the rest of the edit is saved');
    const inp = p.root.querySelector('[data-bench-input="maxHang20mm"]');
    assert(inp, 'the editor stays open so the value can be retyped');
    assertEq(inp.value, '10', 'and shows the value still in force');
    p.toggle();
    assertEq(c.asked.length, 1, 'pressing Done again has nothing left to ask');
    assertEq(Storage.get().benchmarks.maxHang20mm, 10);
  } finally { c.restore(); p.root.remove(); }
});

test('[IB-135] Profile: text that is no number leaves the benchmark as it is, an emptied field clears it', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 });
  try {
    p.toggle();
    const leave = (field, value, badInput) => {
      const inp = p.root.querySelector(`[data-bench-input="${field}"]`);
      inp.value = value;
      Object.defineProperty(inp, 'validity', { value: { badInput } });
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return inp.value;
    };
    const toasts = () => [...document.querySelectorAll('.toast')].map(el => el.textContent), before = toasts().length;
    assertEq([leave('maxHang20mm', '', true), leave('pullup1RM', '', false)], ['10', '']);
    assertEq(toasts().slice(before), ['Not saved: that is not a number.']);
    const { maxHang20mm, pullup1RM } = Storage.get().benchmarks;
    assertEq([maxHang20mm, pullup1RM], [10, null]);
  } finally { p.root.remove(); }
});

test('[IB-139] Profile: a bodyweight that no climber has is mistyped, so the old one stays', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 });
  const field = () => p.root.querySelector('[data-bench-input="bodyweight"]');
  const enter = value => {
    document.querySelectorAll('.toast').forEach(el => el.remove());
    field().value = value; field().dispatchEvent(new Event('change', { bubbles: true }));
    return [field().value, Storage.get().benchmarks.bodyweight, document.querySelector('.toast')?.textContent];
  };
  try {
    p.toggle();
    // Half a number, and (IB-144) "71,5" in a browser that leaves out the comma.
    for (const value of ['7', '29.5', '715', '200.5']) assertEq(enter(value), ['70', 70, 'Not saved: check your bodyweight.'], value);
    for (const value of ['200', '30']) assertEq(enter(value), [value, Number(value), undefined]);
    assertEq(enter(''), ['', null, undefined]);
    // IB-157: "+" and "−" go through the same check. They used to jump to 30.
    for (const sign of ['+', '-']) {
      p.root.querySelector(`[data-bench-step="${sign}"][data-bench-field="bodyweight"]`).click();
      assertEq([field().value, Storage.get().benchmarks.bodyweight, document.querySelector('.toast')?.textContent], ['', null, 'Not saved: check your bodyweight.'], `"${sign}" on an empty field`);
    }
    enter('30');
    p.root.querySelector('[data-bench-step="-"][data-bench-field="bodyweight"]').click();
    assertEq(field().value, '30');
  } finally { p.root.remove(); }
});

test('[IB-157] a stored bodyweight that no climber has counts as not set', () => {
  for (const wrong of [7, 0, -5, 715, '70', 'abc']) {
    const p = mountProfile({ bodyweight: wrong, maxHang20mm: 24, pullup1RM: 40 });
    try {
      assertEq(Storage.get().benchmarks.bodyweight, null, String(wrong));
      assertEq(Storage.get().benchmarks.maxHang20mm, 24, 'the rest stays');
      Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04' });
      setSelectedDate('2026-06-15');
      renderToday(p.root);
      assertEq(p.root.querySelector('#ex-0-kg').value, '', `${wrong}: no load worked out with it`);
      assert(/Set your bodyweight in Profile/.test(p.root.querySelector('[data-ex="0"]').textContent), `${wrong}: the page asks for it`);
      Storage.setGlobalBenchmarks({ bodyweight: 70 });
      renderToday(p.root);
      assertEq(p.root.querySelector('#ex-0-kg').value, '14.5');
    } finally { p.root.remove(); }
  }
});

test('[IB-144] Profile: a plan length that is not possible is saved as the nearest one, and the page says which', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 });
  const save = weeks => {
    document.querySelectorAll('.toast').forEach(el => el.remove());
    p.root.querySelector('[data-action="edit"]').click();
    if (weeks != null) document.getElementById('pf-cycleWeeks').value = weeks;
    document.getElementById('pf-save').click();
    return [Storage.getActivePlan().settings.cycleWeeks, document.querySelector('.toast').textContent];
  };
  try {
    assertEq([save('3'), save('50'), save(''), save('10'), save(null)], [
      [8, 'Plan updated. It is 8 weeks long now: 8 to 40 are possible.'], [40, 'Plan updated. It is 40 weeks long now: 8 to 40 are possible.'],
      [12, 'Plan updated. It is 12 weeks long now: 8 to 40 are possible.'], [10, 'Plan updated.'], [10, 'Plan updated.']]);
  } finally { p.root.remove(); }
});

test('[IB-215] Profile: the target grade can be changed, and "Likely limiter" goes by it', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 24.5, pullup1RM: 20 }), $ = sel => p.root.querySelector(sel);
  const row = () => $('[data-target-grade]').textContent.replace(/\s+/g, ' ').trim(), limiter = () => $('[data-limiter-card]')?.textContent ?? '', select = () => $('[data-target-grade] select');
  const choose = grade => { p.toggle(); select().value = grade; select().dispatchEvent(new Event('change', { bubbles: true })); p.toggle(); };
  try {
    assert(/^Target grade.*—$/.test(row()), row());
    p.toggle();
    assertEq([select().value, [...select().options].map(o => o.textContent).join(' ')], ['', '— V4 V5 V6 V7 V8 V9 V10 V11'], 'none yet');
    p.toggle();
    assertEq(Storage.get().benchmarks.boulderGrade, '', 'looking at it chooses none');
    choose('V7');
    assertEq([Storage.get().benchmarks.boulderGrade, /V7$/.test(row()), /V7 norm/.test(limiter())], ['V7', true, true]);
    choose('V5');
    assert(/V5 norm/.test(limiter()), limiter());
    p.toggle();
    assertEq([select().value, select().options.length], ['V5', 8], 'and no way back to none');
    for (const [grade, all] of [['V3', 'V3 V4 V5 V6 V7 V8 V9 V10 V11'], ['V12', 'V4 V5 V6 V7 V8 V9 V10 V11 V12']]) {
      Storage.setGlobalBenchmarks({ boulderGrade: grade });
      p.toggle(); p.toggle();
      assertEq([select().value, [...select().options].map(o => o.textContent).join(' ')], [grade, all], 'one from an old backup stays');
    }
    Storage.setGlobalBenchmarks({ boulderGrade: null, sportGrade: null });
    Storage.updatePlan(Storage.activeId(), { focus: 'sport' });
    p.toggle(); p.toggle();
    assertEq([...p.root.querySelectorAll('[data-target-grade] select')].map(el => el.options[0].textContent), ['—', '—'], 'as old versions stored none');
  } finally { p.root.remove(); }
});

test('[IB-215] Profile: a sport plan has a second target grade, and one that is set stays in sight', () => {
  const p = mountProfile({ bodyweight: 70, boulderGrade: 'V6' }), rows = () => [...p.root.querySelectorAll('[data-target-grade]')].map(row => row.textContent.replace(/\s+/g, ' ').trim());
  const focus = to => { Storage.updatePlan(Storage.activeId(), { focus: to }); p.toggle(); p.toggle(); };
  try {
    assertEq(rows().length, 1, 'fixture');
    focus('sport');
    assertEq([rows().length, /^Target grade ?sport ?—$/.test(rows()[1])], [2, true], rows()[1]);
    p.toggle();
    const select = p.root.querySelector('[data-bench-grade="sportGrade"]');
    assertEq([...select.options].map(o => o.textContent).join(' '), '— 6c 7a 7a+ 7b 7b+ 7c 7c+ 8a');
    select.value = '7b+';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    p.toggle();
    assertEq([Storage.get().benchmarks.sportGrade, Storage.get().benchmarks.boulderGrade], ['7b+', 'V6']);
    focus('hybrid');
    assert(/7b\+$/.test(rows()[1]), JSON.stringify(rows()));
  } finally { p.root.remove(); }
});

test('[IB-207] Profile: a plan that has dates is not saved without one, and the form stays open', () => {
  const extensions = [{ from: '2026-12-14', days: 7 }];
  const dates = { startDate: { anchorMode: 'startDate', startDate: '2026-11-30', compDate: null, extensions }, compDate: { anchorMode: 'compDate', startDate: null, compDate: '2027-02-20', extensions: [] } };
  const p = mountProfile({ bodyweight: 70 }), $ = sel => p.root.querySelector(sel);
  // Asks for the other way to set the dates, taps no day, and saves. Returns the plan and the last message.
  const save = act => {
    $('[data-action="edit"]').click();
    act();
    $('#pf-save').click();
    const { name, settings: { anchorMode, startDate, compDate, extensions } } = Storage.getActivePlan();
    return [{ name, anchorMode, startDate, compDate, extensions }, [...document.querySelectorAll('.toast')].at(-1).textContent];
  };
  const other = mode => () => { $('#pf-name').value = 'Winter'; $(`input[name="pf-anchor"][value="${mode}"]`).click(); };
  try {
    withToday('2026-12-25', () => {
      for (const [mode, to, word, tapped] of [['startDate', 'compDate', 'comp', '2026-12-31'], ['compDate', 'startDate', 'start', '2026-12-28']]) {
        Storage.updatePlan(Storage.activeId(), { name: 'Autumn' });
        Storage.setPlanSettings(Storage.activeId(), dates[mode]);
        assertEq(save(other(to)), [{ name: 'Autumn', ...dates[mode] }, `Not saved: tap the ${word} date first.`]);
        assertEq($('#pf-name').value, 'Winter', 'what was entered is still there');
        $(`[data-anchor-pane="${to}"] [data-date="${tapped}"]`).click();
        $('#pf-save').click();
        assertEq([Storage.getActivePlan().name, Storage.getActivePlan().settings[to], $('#pf-save')], ['Winter', tapped, null]);
      }
      Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: null, compDate: null });
      assertEq(save(other('compDate'))[1], 'Plan updated.', 'a plan that never had dates can be renamed without them');
    });
  } finally { p.root.remove(); }
});

test('[IB-139] the steppers of a max count by one at any value', () => {
  const inProfile = dir => {
    const p = mountProfile({ bodyweight: 90, maxHang20mm: -35, pullup1RM: 20 });
    try {
      p.toggle();
      p.root.querySelector(`[data-bench-step="${dir}"][data-bench-field="maxHang20mm"]`).click();
      return Storage.get().benchmarks.maxHang20mm;
    } finally { p.root.remove(); }
  };
  assertEq([inProfile('-'), inProfile('+')], [-36, -34], '"−" jumped to -30, which is more load');
});

test('[IB-084] Profile: a first-ever negative value asks too, pull-ups get their own wording, and each benchmark is answered separately', () => {
  const p = mountProfile({ bodyweight: 70 });
  const c = stubConfirm(true, false);
  try {
    p.saveEdit({ maxHang20mm: -10, pullup1RM: -8 });
    assertEq(c.asked.length, 2, 'unset → below zero is a crossing, for both benchmarks');
    assert(/Below zero means assisted/.test(c.asked[1]) && /pull-up/.test(c.asked[1]) && !/edge/.test(c.asked[1]),
      `there is no edge to hold on a pull-up, got "${c.asked[1]}"`);
    assertEq(Storage.get().benchmarks.maxHang20mm, -10, 'the accepted one is saved');
    assertEq(Storage.get().benchmarks.pullup1RM, null, 'the declined one stays unset');
    p.toggle();
    assertEq(c.asked.length, 2, 'the accepted one is not asked about a second time');
  } finally { c.restore(); p.root.remove(); }
});

function mountRetest(stored, hangKg, pullKg) {
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, ...stored });
  setSelectedDate('2026-06-08'); // wk6 retest Mon
  Storage.setDay('2026-06-08', {
    sessionId: 'mon-retest',
    exercises: [
      { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: hangKg } },
      { name: '1RM weighted pull-up', kind: 'test', actual: { kg: pullKg } }
    ]
  });
  const root = document.createElement('div');
  document.body.appendChild(root);
  renderToday(root);
  return root;
}
const savedMaxes = () => {
  const { maxHang20mm, pullup1RM, history } = Storage.get().benchmarks;
  return [maxHang20mm, pullup1RM, history.length];
};

test('[IB-084] the retest save asks before a benchmark goes below zero, and declining saves nothing', () => {
  const root = mountRetest({ maxHang20mm: 2, pullup1RM: 20 }, -4, 22);
  const c = stubConfirm(false, true);
  try {
    root.querySelector('[data-retest-benchmark]').click();
    assertEq(c.asked.length, 1, 'the retest kg stepper has no minimum, so this path can cross zero too');
    assert(/hold the edge/.test(c.asked[0]), `got "${c.asked[0]}"`);
    assertEq(savedMaxes(), [2, 20, 0], 'declined → neither the benchmarks nor the retest history move');
    const again = root.querySelector('[data-retest-benchmark]');
    assert(again, 'the button stays, so a corrected kg can still be saved');
    again.click();
    assertEq(savedMaxes(), [-4, 22, 1], 'accepted → saved, with one history entry');
  } finally { c.restore(); root.remove(); }

  // The pull-up on its own, declined: the hang result must not be saved alone.
  const pullRoot = mountRetest({ maxHang20mm: 2, pullup1RM: 3 }, 4, -5);
  const p = stubConfirm(false);
  try {
    pullRoot.querySelector('[data-retest-benchmark]').click();
    assertEq(p.asked.length, 1);
    assert(/pull-up/.test(p.asked[0]) && !/edge/.test(p.asked[0]), `got "${p.asked[0]}"`);
    assertEq(savedMaxes(), [2, 3, 0]);
  } finally { p.restore(); pullRoot.remove(); }
});

test('[IB-217] a max above bodyweight is asked about once, like one below zero: it may be the total load', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 }), c = stubConfirm(false, true, false, true), max = () => Storage.get().benchmarks.maxHang20mm;
  try {
    p.saveEdit({ maxHang20mm: 70 });
    assertEq([c.asked.length, max()], [0, 70], 'as much as the body weighs');
    p.saveEdit({ maxHang20mm: 82 });
    assert(/^Max-hang added load: 82 kg\s+This is only the weight you add, and it is more than the 70 kg you weigh\. Is that right\?$/.test(c.asked[0]), c.asked[0]);
    assertEq([max(), p.root.querySelector('[data-bench-input="maxHang20mm"]').value], [70, '70'], 'declined');
    p.toggle();
    p.saveEdit({ maxHang20mm: 82 });
    p.saveEdit({ maxHang20mm: 84 });
    assertEq([c.asked.length, max()], [2, 84], 'accepted, and then old news');
    Storage.setGlobalBenchmarks({ bodyweight: null, maxHang20mm: null });
    p.saveEdit({ maxHang20mm: 100 });
    assertEq(c.asked.length, 2);
    p.saveEdit({ maxHang20mm: 1000 });
    assert(/more than 100 kg\. Is that right\?$/.test(c.asked[2]), `without a bodyweight: ${c.asked[2]}`);
    assertEq(max(), 100);
  } finally { c.restore(); p.root.remove(); }

  const root = mountRetest({ maxHang20mm: 20, pullup1RM: 25 }, 22, 75), q = stubConfirm(false);
  try {
    root.querySelector('[data-retest-benchmark]').click();
    assert(q.asked.length === 1 && /^1RM weighted pull-up: 75 kg\s+This is only the weight you add, and it is more than the 70 kg you weigh/.test(q.asked[0]), JSON.stringify(q.asked));
    assertEq(savedMaxes(), [20, 25, 0], 'on a test page, declining saves neither');
  } finally { q.restore(); root.remove(); }
});

test('[IB-217] a bodyweight that comes after the maxes: the ones that are above it now are asked about, too', async () => {
  const p = mountProfile({ bodyweight: null, maxHang20mm: 95, pullup1RM: 40 }), c = stubConfirm(false, true), input = field => p.root.querySelector(`[data-bench-input="${field}"]`).value;
  const stored = () => { const { bodyweight, maxHang20mm, pullup1RM } = Storage.get().benchmarks; return [bodyweight, maxHang20mm, pullup1RM]; };
  const isLocked = locked => Object.defineProperty(document, 'hidden', { configurable: true, get: () => locked });
  try {
    p.saveEdit({ bodyweight: 7 });
    assertEq([c.asked.length, stored()], [0, [null, 95, 40]], 'not a bodyweight');
    p.toggle();
    // The phone is locked right after the typing: nobody could answer, so it waits.
    isLocked(true);
    p.saveEdit({ bodyweight: 70 });
    assertEq([c.asked.length, stored()], [0, [null, 95, 40]]);
    isLocked(false);
    document.dispatchEvent(new Event('visibilitychange'));
    assert(c.asked.length === 1 && /^Max-hang added load: 95 kg\s+This is only the weight you add, and it is more than the 70 kg you weigh\. Is that right\?$/.test(c.asked[0]), JSON.stringify(c.asked));
    assertEq(stored(), [70, null, 40], 'a wrong max gives no loads');
    p.toggle();
    assertEq([input('maxHang20mm'), input('bodyweight')], ['', '70']);
    assert(/Max-hang added load was taken out\. Enter only the weight you add\./.test(document.querySelector('.toasts').textContent), document.querySelector('.toasts').textContent);
    p.saveEdit({ maxHang20mm: 25, bodyweight: 39 });
    assertEq([c.asked.length, stored()], [2, [39, 25, 40]], 'somebody who really pulls that much');
    p.saveEdit({ bodyweight: 38 });
    assertEq(c.asked.length, 2, 'is asked once');
  } finally { delete document.hidden; c.restore(); p.root.remove(); }

  // The tap that ended the typing of the bodyweight was on "Done", or on a stepper of the max that was taken out.
  const q = mountProfile({ bodyweight: null, maxHang20mm: 95, pullup1RM: 40 }), d = stubConfirm(false), $ = sel => q.root.querySelector(sel);
  try {
    q.saveEdit({ bodyweight: 70 });
    assert(d.asked.length === 1 && $('[data-bench-input="maxHang20mm"]')?.value === '', 'the editor stays open, with an empty field for the right one');
    $('[data-bench-step="+"][data-bench-field="maxHang20mm"]').click();
    assertEq(Storage.get().benchmarks.maxHang20mm, null);
    $('[data-bench-step="+"][data-bench-field="bodyweight"]').click();
    assertEq(Storage.get().benchmarks.bodyweight, 70.5, 'the bodyweight itself is fine');
  } finally { d.restore(); q.root.remove(); }
});

test('[IB-217] a slip in the bodyweight itself: "no" saves nothing and leaves the maxes alone', () => {
  const p = mountProfile({ bodyweight: 73, maxHang20mm: 40, pullup1RM: 45 }), c = stubConfirm(false, false, false, true, true), $ = sel => p.root.querySelector(sel);
  const now = () => { const { bodyweight, maxHang20mm, pullup1RM } = Storage.get().benchmarks; return [bodyweight, maxHang20mm, pullup1RM, $('[data-bench-input="bodyweight"]')?.value]; };
  const step = dir => $(`[data-bench-step="${dir}"][data-bench-field="bodyweight"]`).click();
  try {
    p.saveEdit({ bodyweight: 37 }); // 73
    assert(c.asked.length === 1 && /^Max-hang added load: 40 kg\s+This is only the weight you add, and it is more than the 37 kg you weigh\. Is that right\?$/.test(c.asked[0]), `once, and it shows the slip: ${JSON.stringify(c.asked)}`);
    assertEq(now(), [73, 40, 45, '73'], 'and the editor stays open');
    assert(/Not saved\. If that bodyweight is right, correct the max first\./.test(document.querySelector('.toasts').textContent), document.querySelector('.toasts').textContent);
    step('-');
    assertEq(now(), [73, 40, 45, '73'], 'the tap that ended the typing was on the stepper');
  } finally { p.root.remove(); }

  const q = mountProfile({ bodyweight: 45.5, maxHang20mm: 20, pullup1RM: 45 }), tap = (field, dir) => q.root.querySelector(`[data-bench-step="${dir}"][data-bench-field="${field}"]`).click();
  const maxes = () => { const { bodyweight, pullup1RM } = Storage.get().benchmarks; return [bodyweight, pullup1RM]; };
  try {
    q.toggle();
    tap('bodyweight', '-');
    assertEq([c.asked.length, maxes()], [1, [45, 45]], 'as much as the bodyweight is fine');
    tap('bodyweight', '-');
    assertEq([c.asked.length, maxes()], [2, [45, 45]], 'no');
  } finally { c.restore(); q.root.remove(); }
});

test('[IB-217] a max typed just before the phone is locked is asked about when it is unlocked', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 40 }), c = stubConfirm(false), max = () => Storage.get().benchmarks.maxHang20mm;
  try {
    p.toggle();
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    p.saveEdit({ maxHang20mm: 94.5 });
    assertEq([c.asked.length, max()], [0, 20]);
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
    assertEq([c.asked.length, max()], [1, 20]);
  } finally { delete document.hidden; c.restore(); p.root.remove(); }
});

test('[IB-217] the steppers count without long decimals', () => {
  const p = mountProfile({ bodyweight: 64.1, maxHang20mm: 16.1, pullup1RM: 20 });
  const step = (field, dir) => { p.root.querySelector(`[data-bench-field="${field}"][data-bench-step="${dir}"]`).click(); return p.root.querySelector(`[data-bench-input="${field}"]`).value; };
  try {
    p.toggle();
    assertEq([step('maxHang20mm', '-'), step('maxHang20mm', '-'), step('bodyweight', '+')], ['15.1', '14.1', '64.6']);
    assertEq(Storage.get().benchmarks.maxHang20mm, 14.1);
  } finally { p.root.remove(); }
  const day = mountDay('2026-06-15'), kg = day.kg(0);
  try {
    day.log(0, 64.1);
    day.root.querySelector(`[data-target="${kg.id}"][data-step="-"]`).click();
    assertEq(day.kg(0).value, '63.6', 'on Today');
  } finally { day.root.remove(); }
});

test('[IB-084] REGRESSION: one tap on Save as Benchmark saves once and asks once, however often Today re-rendered', () => {
  // The listener sat on the view root, which outlives every re-render, so it
  // stacked: after four renders one tap wrote four history entries (and a retest
  // compared with itself reads as "no improvement") — and would ask four times.
  const root = mountRetest({ maxHang20mm: 2, pullup1RM: 20 }, -4, 22);
  const c = stubConfirm(true);
  try {
    for (let i = 0; i < 3; i++) renderToday(root);
    root.querySelector('[data-retest-benchmark]').click();
    assertEq(savedMaxes(), [-4, 22, 1], 'one tap, one history entry');
    assertEq(c.asked.length, 1, 'one tap, one question');
  } finally { c.restore(); root.remove(); }
});

// ─── IB-013 / ADR-0025: the start-of-cycle test, from page to next loads ──
// 2026-05-04 is a Monday. "tested" = days from the cycle start, max hang, pull-up.

function mountDay(iso, { start = '2026-05-04', benchmarks = {}, tested = [], days = {}, settings = {} } = {}) {
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: start, cycleWeeks: 12, peakType: 'comp', ...settings });
  Storage.setGlobalBenchmarks({
    bodyweight: 70, maxHang20mm: 15, pullup1RM: 25, ...benchmarks,
    history: tested.map(([day, maxHang20mm, pullup1RM]) => ({ date: addIsoDays(start, day), maxHang20mm, pullup1RM }))
  });
  for (const [d, log] of Object.entries(days)) Storage.setDay(d, log);
  setSelectedDate(iso);
  const root = document.createElement('div');
  document.body.appendChild(root);
  renderToday(root);
  return {
    root,
    kg: i => root.querySelector(`#ex-${i}-kg`),
    log(i, v) { this.kg(i).value = String(v); this.kg(i).dispatchEvent(new Event('change', { bubbles: true })); },
    save: () => root.querySelector('[data-retest-benchmark]'),
    title: () => root.querySelector('.display-title').textContent,
    badges: () => [...root.querySelectorAll('.badge')].map(b => b.textContent),
    open(d) { setSelectedDate(d); renderToday(root); }
  };
}

test('[IB-295] a saved test whose number was wrong is typed again where it was, also after a restart or a sore spell', () => {
  const pain = (p, v) => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click(), field = p => [!!p.kg(0), p.kg(0)?.value];
  const saved = () => { const { maxHang20mm, history } = Storage.get().benchmarks; return [maxHang20mm, ...history.map(test => [test.date, test.maxHang20mm])]; };
  // The first Monday, the retest at the end of Base, and the one after the goal.
  for (const iso of ['2026-05-04', '2026-06-08', '2026-07-27']) for (const [what, between] of Object.entries({
    restart: () => Storage.init(),
    pain: p => { pain(p, 4); pain(p, 0); }
  })) {
    const p = mountDay(iso, { days: iso === '2026-05-04' ? {} : { '2026-05-04': { status: 'completed', phase: 'base', sessionId: 'mon-cycle-test', exercises: [] } } });
    p.log(0, 40); p.save().click();
    assertEq(saved(), [40, [iso, 40]], 'fixture');
    p.log(0, '');
    between(p); p.open(iso);
    assertEq(field(p), [true, ''], `${iso}, ${what}`);
    p.log(0, 20); p.save().click();
    assertEq(saved(), [20, [iso, 20]], 'the dated test is corrected, too');
    p.root.remove();
  }
});

test('[IB-013] the first Monday is a test page: saving both results sets the maxes and next Monday\'s loads', () => {
  const p = mountDay('2026-05-04');
  try {
    assert(/Strength test/.test(p.title()), p.title());
    assert(p.badges().includes('Test') && !p.badges().includes('Retest'), JSON.stringify(p.badges()));
    assert(/Check your bodyweight in Profile/.test(p.root.textContent));
    p.log(0, 23);
    p.log(1, 33);
    // The button only appears with a result, so the note has to name it: a max that is logged but not saved sets nothing.
    const buttonName = p.save().textContent.replace(/[^\w ]/g, '').trim();
    assert(p.root.textContent.includes(`tap "${buttonName}"`), `the note must name the button "${buttonName}"`);
    p.save().click();
    assertEq(savedMaxes(), [23, 33, 1]);
    assertEq(Storage.get().benchmarks.history[0], { date: '2026-05-04', maxHang20mm: 23, pullup1RM: 33, cycleStart: true });
    p.open('2026-05-04');
    assert(/Strength test/.test(p.title()), 'the page stays the test it was');

    p.open('2026-05-11');
    assert(/Hangboard/.test(p.title()), p.title());
    const mid = i => { // the middle of the band this page prescribes, from the maxes just saved
      const ex = Program.build(Storage.getActivePlan(), '2026-05-11', Storage.get().benchmarks).exercises[i];
      const [lo, hi] = Loads.prescribeLoadKg(ex).addedKgRange;
      return Math.round((lo + hi)) / 2;
    };
    assertEq([Number(p.kg(1).value), Number(p.kg(2).value)], [mid(1), mid(2)]);
    assert(mid(1) > 0 && mid(2) > 0, 'fixture: real loads');
  } finally { p.root.remove(); }
});

test('[IB-092] REGRESSION: "Save as Benchmark" stays in place while a result is corrected, so the tap that ends the edit counts', () => {
  const p = mountDay('2026-05-04');
  try {
    p.log(0, 23);
    const button = p.save();
    // Also when the line below it comes or goes, because the other lift gets a result or loses it (IB-178).
    for (const [i, kg] of [[1, 33], [0, ''], [0, 23], [0, 23.5]]) {
      p.log(i, kg);
      assert(p.save() === button, `a button drawn again between the touch and the click misses the tap: ${i}, ${kg}`);
    }
    button.click();
    assertEq(savedMaxes(), [23.5, 33, 1]);
    p.log(0, 24);
    assert(p.save(), 'a result that changes after saving can be saved again');
  } finally { p.root.remove(); }
});

test('[IB-013] in the next cycle the test replaces last cycle\'s loads: up when stronger, down when weaker', () => {
  const lastCycle = { sessionId: 'mon-hangboard-base', status: 'completed', exercises: [
    { kind: 'hangboard', name: '7/3 Repeaters', actual: { rpe: 8 } },
    { kind: 'hangboard', name: 'Max hangs (intro)', actual: { kg: 5, rpe: 8.5, sets: 2, reps: 3 } },
    { kind: 'pullup', name: 'Weighted pull-ups', actual: { kg: 14, rpe: 8, sets: 5, reps: 5 } }
  ] };
  const nextMonday = (hang, pull) => {
    const p = mountDay('2026-08-03', { start: '2026-08-03', days: { '2026-05-25': lastCycle } });
    try {
      p.log(0, hang); p.log(1, pull); p.save().click();
      p.open('2026-08-10');
      return [Number(p.kg(1).value), Number(p.kg(2).value)];
    } finally { p.root.remove(); }
  };
  const [strongHang, strongPull] = nextMonday(25, 40), [weakHang, weakPull] = nextMonday(5, 15);
  assert(strongHang > 5 && strongPull > 14, `stronger: got ${strongHang} and ${strongPull}`);
  assert(weakHang < 5 * 0.85 && weakPull < 14 * 0.85, `weaker: below even the old load with its layoff cut, got ${weakHang} and ${weakPull}`);
});

test('[IB-138] a load below zero can be typed on an iPhone, whose decimal keypad has no minus sign', () => {
  const keypads = [20, -10].map(maxHang20mm => {
    const p = mountDay('2026-05-11', { benchmarks: { maxHang20mm }, tested: [[0, maxHang20mm, 30]] });
    try { return [Number(p.kg(1).value) < 0, p.kg(1).getAttribute('inputmode')]; } finally { p.root.remove(); }
  });
  assertEq(keypads, [[false, 'decimal'], [true, null]]);
  // An empty field may get one as well: the repeaters are hung with kilos off after a tweak.
  const p = mountDay('2026-05-11'), rpe = p.root.querySelector('#ex-0-rpe');
  try { assertEq([p.kg(0).value, p.kg(0).getAttribute('inputmode'), rpe.getAttribute('inputmode')], ['', null, 'decimal']); } finally { p.root.remove(); }
});

test('[IB-138] Profile: a stepper counts from the number on the page, whatever another device has saved since', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
  try {
    p.toggle();
    Storage.setGlobalBenchmarks({ maxHang20mm: 26 });
    p.root.querySelector('[data-bench-step="+"][data-bench-field="maxHang20mm"]').click();
    assertEq([Storage.get().benchmarks.maxHang20mm, p.root.querySelector('[data-bench-input="maxHang20mm"]').value], [21, '21']);
  } finally { p.root.remove(); }
});

test('[IB-137] the retest after the goal has a warm-up to tick, unless there is nothing to test', () => withToday('2026-07-29', () => {
  const p = mountDay('2026-07-29'), fold = () => p.root.querySelector('[data-post-goal-retest] [data-fold="warm-up"]');
  try {
    const [first, ...others] = fold().querySelectorAll('input[data-warmup]');
    first.click();
    assertEq([Storage.getDay('2026-07-29').warmup, fold().querySelector('.count').textContent], [{ [first.dataset.warmup]: true }, `1/${1 + others.length}`]);
    p.root.querySelector('[data-pain-pill][data-val="4"]').click();
    assertEq(fold(), null, 'with pain both tests are off');
  } finally { p.root.remove(); }
}));

test('[IB-013] after a post-goal retest that skipped the pull-up, the next cycle asks for the pull-up only', () => {
  const p = mountDay('2026-07-29'); // goal day + 3
  try {
    const card = p.root.querySelector('[data-post-goal-retest]').textContent;
    assert(/In the week after your plan ends.*within two weeks/.test(card), 'the card says when, and what a new cycle will do with this');
    assert(!/fresh|tapered/.test(card), 'nobody knows here whether the last weeks were trained (IB-280)');
    p.log(0, 24);
    p.save().click();
    assertEq(savedMaxes(), [24, 25, 1]);
    assertEq(Storage.get().benchmarks.history[0], { date: '2026-07-29', maxHang20mm: 24, pullup1RM: null }, 'not tested is not a repeat of the old max');

    Storage.setPlanSettings(Storage.getActivePlan().id, { startDate: '2026-08-03' });
    p.open('2026-08-03');
    assert(/Hangboard/.test(p.title()) && p.badges().includes('Test'), p.title());
    assert(p.kg(1) && Number(p.kg(1).value) > 0, 'the hangs run as usual, from the new max');
    p.log(1, 7);
    assert(!p.save(), 'a hang set is not a test result');
    p.log(2, 36);
    p.save().click();
    assertEq(savedMaxes(), [24, 36, 2]);
    assertEq(Storage.get().benchmarks.history[1], { date: '2026-08-03', maxHang20mm: null, pullup1RM: 36, cycleStart: true });
  } finally { p.root.remove(); }
});

test('[IB-092] the retest after a goal has a field for the pull-up: tested there, the next cycle asks for neither lift', () => {
  const p = mountDay('2026-07-29'); // goal day + 3
  try {
    assert(p.kg(1), 'the pull-up max needs a kg field');
    assertEq(p.root.querySelectorAll('[data-optional-done]').length, 0, 'a tick says nothing about a max');
    assert(/optional/i.test(p.root.querySelector('[data-ex="1"] .acc-title').textContent));
    const box = () => p.root.querySelector('#retestBenchmarkBox');
    assertEq([box().style.display, box().textContent.trim()], ['none', ''], 'nothing to say before the first result');
    p.log(1, 37);
    assert(box().style.display !== 'none' && /max hang/i.test(box().textContent), 'the hang is the one to do, and the page says so: ' + box().textContent);
    p.log(0, 24);
    assert(!/max hang/i.test(box().textContent), box().textContent);
    p.save().click();
    assertEq(savedMaxes(), [24, 37, 1]);
    assertEq(Storage.get().benchmarks.history[0], { date: '2026-07-29', maxHang20mm: 24, pullup1RM: 37 });

    Storage.setPlanSettings(Storage.getActivePlan().id, { startDate: '2026-08-03' });
    p.open('2026-08-03');
    assert(/Hangboard/.test(p.title()) && !p.badges().includes('Test'), p.title());
  } finally { p.root.remove(); }
});

test('[IB-178] one test result can be saved by itself, a line says which lift has none yet, and that one can follow later in the day', () => {
  const NO_HANG = 'No max hang result yet. You can save without it.', NO_PULLUP = 'No pull-up result yet. You can save without it.';
  // The test that opens a cycle, the retest that ends Base, and the one after a goal, where the pull-up is optional.
  for (const [iso, tested, line] of [['2026-05-04', [], NO_PULLUP], ['2026-06-08', [[0, 15, 25]], NO_PULLUP], ['2026-07-29', [[0, 15, 25]], '']]) for (const first of [0, 1]) withToday(iso, () => {
    const p = mountDay(iso, { tested }), msg = `${iso}, ${first ? 'pull-up' : 'hang'} first`;
    const says = () => [!!p.save(), p.root.querySelector('#retestBenchmarkBox').textContent.replace('📊 Save as Benchmark', '').trim()];
    const today = () => Storage.get().benchmarks.history.filter(entry => entry.date === iso);
    try {
      p.log(first, 40);
      assertEq(says(), [true, first ? NO_HANG : line], msg);
      p.save().click();
      assertEq(savedMaxes(), [first ? 15 : 40, first ? 40 : 25, tested.length + 1], `${msg}: the other lift keeps its max`);
      const entry = { date: iso, maxHang20mm: first ? null : 40, pullup1RM: first ? 40 : null, ...(iso === '2026-05-04' && { cycleStart: true }) };
      assertEq(today(), [entry], `${msg}: not tested is no repeat of the old max`);
      assertEq(says(), [false, '✓ Benchmarks updated — future loads recalculated'], msg);
      p.log(1 - first, 41);
      assertEq(says(), [true, ''], `${msg}, then the other`);
      p.save().click();
      const both = first ? [41, 40] : [40, 41];
      assertEq([savedMaxes(), today()], [[...both, tested.length + 1], [{ ...entry, maxHang20mm: both[0], pullup1RM: both[1] }]], `${msg}: one entry for the day`);
    } finally { p.root.remove(); }
  });
});

test('[IB-178] half a test after the goal: the next cycle asks for the other lift', () => {
  const p = mountDay('2026-07-29'); // goal day + 3
  try {
    p.log(1, 37);
    p.save().click();
    Storage.setPlanSettings(Storage.getActivePlan().id, { startDate: '2026-08-03' });
    p.open('2026-08-03');
    assertEq([...p.root.querySelectorAll('[data-ex] .acc-title')].slice(0, 2).map(el => el.textContent.trim()), ['Max 10s hang on 20mm edge', '1RM weighted pull-up (optional)']);
    p.log(0, 24);
    p.save().click();
    assertEq(savedMaxes(), [24, 37, 2]);
  } finally { p.root.remove(); }
});

test('[IB-092] a pull-up ticked as done after the last goal still opens, and can get its number now', () => {
  const lift = (name, actual, more = {}) => ({ kind: 'test', name, actual, notes: '', ...more });
  const p = mountDay('2026-07-29', { days: { '2026-07-29': { sessionId: 'post-goal-retest', status: 'partial', exercises: [
    lift('Max 10s hang on 20mm edge', { kg: 24 }), lift('1RM weighted pull-up', { done: true }, { optional: true })
  ] } } });
  try {
    assertEq([p.kg(0).value, p.kg(1).value], ['24', '']);
    assert(p.save(), 'the hang alone can still be saved');
    p.log(1, 37);
    p.save().click();
    assertEq(savedMaxes(), [24, 37, 1]);
    assertEq(Storage.getDay('2026-07-29').exercises[1].actual.done, true, 'what was logged stays');
  } finally { p.root.remove(); }
});

test('[IB-092] a sore finger takes the retest off the page at once, and a corrected check-in brings it back', () => {
  const p = mountDay('2026-06-08', { tested: [[0, 15, 25]] });
  const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
  try {
    assert(/Re-test/.test(p.title()) && p.badges().includes('Retest'), p.title());
    pain(4);
    assert(/Hangboard/.test(p.title()) && p.badges().includes('Deload') && !p.badges().includes('Retest'), p.title() + p.badges());
    assert(/No strength test today/.test(p.root.textContent), 'the page says why');
    pain(1);
    assert(/Re-test/.test(p.title()), p.title());
    pain(4);
    p.log(1, 5);
    assertEq(Storage.getDay('2026-06-08').sessionId, 'mon-hangboard-base');
    pain(1);
    assert(/Hangboard/.test(p.title()) && !p.save(), 'the hangs were logged here, so the page stays');
    assertEq(p.kg(1).value, '5');
  } finally { p.root.remove(); }
});

test('[IB-196] Today: a retest and the short hang test wait for the pain question, and one tap brings them back', () => {
  const thursday = pain => ({ readiness: { pain } }), pill = (p, v) => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
  withToday('2026-06-08', () => {
    const p = mountDay('2026-06-08', { tested: [[0, 15, 25]], days: { '2026-06-04': thursday({ value: 5 }) } }), says = text => p.root.textContent.includes(text);
    try {
      assert(/Hangboard/.test(p.title()) && says('No strength test yet') && says('Your last pain check-in: 5 (Thu · 4 Jun). Nothing since.'), p.title());
      pill(p, 1);
      assert(/Re-test/.test(p.title()) && !says('No strength test yet') && !says('Nothing since'), p.title());
      pill(p, 4);
      assert(/Hangboard/.test(p.title()) && says('No strength test today, because of your pain check-in'), p.title());
    } finally { p.root.remove(); }
  });
  withToday('2026-06-15', () => {
    const p = mountDay('2026-06-15', { tested: [[0, 15, 25]], days: { '2026-06-14': thursday({ settledByMorning: false }) } }), asks = () => /micro-retest/.test(p.root.textContent);
    try {
      assertEq([asks(), (pill(p, 0), asks())], [false, true]);
    } finally { p.root.remove(); }
  });
});

test('[IB-317] as long as pain holds a load, Today asks for the answer, also after a max that was tested since', () => {
  // From before a test waited for the answer: pain on a Sunday, and the max hang on the Monday after it.
  const log = (kind, name, kg) => ({ kind, name, actual: { kg, sets: 3, reps: 5, rpe: 7.5 } });
  const days = { '2026-06-01': { status: 'completed', phase: 'base', sessionId: 'mon-hangboard-base', exercises: [log('hangboard', '7/3 Repeaters', 0), log('hangboard', 'Max hangs (intro)', 5), log('pullup', 'Weighted pull-ups', 12)] }, '2026-06-07': { readiness: { pain: { value: 3 } } } };
  for (const tested of [[35, 22, null], [35, 22, 32]]) withToday('2026-06-15', () => {
    const p = mountDay('2026-06-15', { benchmarks: { maxHang20mm: 22, pullup1RM: 32 }, tested: [[0, 20, 30], tested], days });
    const held = () => [...p.root.querySelectorAll('[data-load-reason]')].map(el => /no check-in without pain yet/.test(el.textContent)), asks = () => /Your last pain check-in: 3 \(Sun · 7 Jun\)\. Nothing since\./.test(p.root.textContent);
    try {
      assertEq([held(), asks()], [[true, true], true], `${tested}`);
      p.root.querySelector('[data-pain-pill][data-val="0"]').click();
      assertEq([held(), asks()], [[false, false], false], 'one tap ends both');
    } finally { p.root.remove(); }
  });
});

test('[IB-131] Today: a sore finger on the test Monday of an 8-week trip gives the light Monday, from the middle of Base\'s range', () => {
  const lift = (name, kg) => ({ kind: /pull/i.test(name) ? 'pullup' : 'hangboard', name, actual: kg == null ? { rpe: 8 } : { kg }, notes: '' });
  const day = (phase, ...exercises) => ({ sessionId: `mon-hangboard-${phase}`, phase, status: 'partial', exercises });
  const p = mountDay('2026-06-01', { settings: { cycleWeeks: 8, peakType: 'trip' }, benchmarks: { maxHang20mm: 20, pullup1RM: 30 }, tested: [[-3, 20, 30]], days: {
    '2026-05-11': day('base', lift('7/3 Repeaters'), lift('Max hangs (intro)', 6.5), lift('Weighted pull-ups', 10.5)),
    '2026-05-25': day('build', lift('Max-Weight 10s', 13), lift('Weighted pull-ups', 18.5))
  } });
  const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
  const rows = () => [...p.root.querySelectorAll('[data-ex]')].slice(0, 3).map(el => [el.querySelector('.acc-title').textContent.trim(), Number(el.querySelector('input[id$="-kg"]')?.value) || null]);
  try {
    assert(/Re-test/.test(p.title()), p.title());
    pain(4);
    assertEq(rows(), [['7/3 Repeaters', null], ['Max hangs (intro)', 4.5], ['Weighted pull-ups', 8.5]]);
    assert(/Hangboard/.test(p.title()) && p.badges().includes('Deload') && /No strength test today/.test(p.root.textContent), p.title());
    pain(1);
    assert(/Re-test/.test(p.title()), 'a corrected check-in');
    pain(4);
    p.log(1, 5); p.log(2, 9);
    pain(1);
    assertEq(rows(), [['7/3 Repeaters', null], ['Max hangs (intro)', 5], ['Weighted pull-ups', 9]], 'the sets were logged here, so the page stays');
    p.open('2026-06-08');
    assertEq(rows().slice(0, 2), [['7-53 protocol', 11.5], ['Weighted pull-ups', 19]], 'a week later, without pain, the hangs go up from there by three and a half steps at most (ADR-0031), and the pull-ups are back');
  } finally { p.root.remove(); }
});

test('[IB-092] on the Monday that opens Build, pain takes the short hang test out of the warm-up at once', () => {
  const p = mountDay('2026-06-15', { tested: [[0, 15, 25]] }); // six weeks ago, and no retest since
  const asks = () => /micro-retest/.test(p.root.textContent);
  const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
  try {
    assert(asks(), 'fixture');
    pain(4);
    assert(!asks());
    pain(1);
    assert(asks(), 'and back when the check-in is corrected');
  } finally { p.root.remove(); }
});

test('[IB-121] Today: pain on the Monday that opens Build takes the hangs and pull-ups back to the last loads, and says so', () => {
  const day = (sessionId, ...exercises) => ({ sessionId, status: 'partial', exercises });
  const p = mountDay('2026-06-15', { benchmarks: { maxHang20mm: 24, pullup1RM: 40 }, tested: [[35, 24, 40]], days: {
    '2026-06-01': day('mon-hangboard-base', { kind: 'hangboard', actual: { rpe: 8 } }, { kind: 'hangboard', actual: { kg: 4.5 } }, { kind: 'pullup', actual: { kg: 15 } }),
    '2026-06-11': day('thu-route-pyramid', { kind: 'hangboard', name: 'Thursday max hangs (intro)', actual: { kg: 8 } })
  } });
  const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
  const loads = () => [0, 1].map(i => p.root.querySelector(`[data-ex="${i}"] .acc-sub`).textContent.match(/(-?[\d.]+) kg suggested/)?.[1]);
  try {
    assertEq(loads(), ['14.5', '25.5'], 'fixture: the middle of the Build ranges');
    pain(4);
    assertEq(loads(), ['8', '15']);
    assert(/Why 8 kg\?/.test(p.root.textContent) && /no more than your last load, 8kg/.test(p.root.textContent));
    pain(1);
    assertEq(loads(), ['14.5', '25.5'], 'a corrected check-in');
  } finally { p.root.remove(); }
});

test('[IB-092] REGRESSION: after every pain tap the page is the one a fresh start shows, also when a set is logged', () => {
  const onScreen = root => root.textContent.replace(/\s+/g, ' ') + [...root.querySelectorAll('input')].map(i => i.value).join('|');
  // The test that opens a cycle, the retest, the short hang test in a warm-up, and hangs on a Thursday.
  for (const [iso, tested, hang] of [['2026-05-04', [], 1], ['2026-06-08', [[0, 15, 25]], 1], ['2026-06-15', [[0, 15, 25]], 0], ['2026-06-18', [[0, 15, 25]], 0]]) withToday(iso, () => {
    const p = mountDay(iso, { tested });
    const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click(), worse = () => p.root.querySelector('[data-pain-worse]').click();
    try {
      for (const [name, tap] of [['pain 4', () => pain(4)], ['a set', () => p.log(hang, 5)], ['pain 1', () => pain(1)], ['pain 5', () => pain(5)], ['pain 0', () => pain(0)], ['worse', worse], ['not worse', worse]]) {
        tap();
        const after = onScreen(p.root);
        p.open(iso);
        if (name !== 'a set') assertEq(after, onScreen(p.root), `${iso}, ${name}: the page is out of date`);
      }
    } finally { p.root.remove(); }
  });
});

test('[IB-013] a first Monday that was missed puts the test on the next Monday\'s page', () => {
  const p = mountDay('2026-05-11');
  try {
    assert(/Strength test/.test(p.title()), p.title());
    Storage.setDay('2026-05-04', { sessionId: 'mon-cycle-test', status: 'completed', exercises: [{ kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 21 } }] });
    p.open('2026-05-11');
    assert(/Hangboard/.test(p.title()), p.title());
  } finally { p.root.remove(); }
});

test('[IB-013] a sore finger takes the strength test off the page at once, and a corrected check-in brings it back', () => {
  const p = mountDay('2026-05-04');
  const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
  try {
    pain(4);
    assert(/Hangboard/.test(p.title()), p.title());
    assert(/No strength test today/.test(p.root.textContent), 'the page says why');
    pain(1);
    assert(/Strength test/.test(p.title()), p.title());
    p.log(0, 21);
    pain(7);
    assert(/Strength test/.test(p.title()), 'a result is logged, so the page stays');
    assertEq(p.kg(0).value, '21');
  } finally { p.root.remove(); }
});

test('[IB-092] pain after something was logged: the max tests without a result are off, in their places, until the check-in is corrected', () => {
  const names = p => [...p.root.querySelectorAll('[data-ex] .acc-title')].map(el => el.textContent.trim());
  const isOff = p => names(p).slice(0, 2).map(name => / — off$/.test(name));
  // The test that opens a cycle, the retest that ends Base, and the one after a goal.
  for (const [iso, tested] of [['2026-05-04', []], ['2026-06-08', [[0, 15, 25]]], ['2026-07-29', [[0, 15, 25]]]]) withToday(iso, () => {
    const p = mountDay(iso, { tested });
    const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click(), says = () => /tests without a result are off today, because of your pain check-in/.test(p.root.textContent);
    const note = p.root.querySelector('[data-ex-notes="0"]');
    try {
      const planned = names(p);
      note.value = 'warm-up felt odd'; note.dispatchEvent(new Event('change', { bubbles: true }));
      assertEq([isOff(p), says()], [[false, false], false], `${iso}: fixture`);
      pain(4);
      assertEq([isOff(p), says(), p.kg(0), p.kg(1)], [[true, true], true, null, null], iso);
      assert(!names(p).some((name, i) => / test|boulder grade/i.test(planned[i]) && !/off$/.test(name)), `${iso}: ${names(p)}`);
      assert(p.root.querySelector('#climb-boulder'), `${iso}: what was climbed before can still be entered`);
      assertEq(p.root.querySelector('[data-ex-notes="0"]').value, 'warm-up felt odd');
      pain(1);
      assertEq([names(p), says()], [planned, false], `${iso}: corrected`);
      p.log(0, 21);
      pain(4);
      assertEq([isOff(p), says(), p.kg(0).value, p.kg(1)], [[false, true], true, '21', null], `${iso}: one result`);
      assert(p.save(), `${iso}: the other test is off, so nothing is missing`);
    } finally { p.root.remove(); }
  });
});

test('[IB-140] a test was done, but its pain was logged first: the page says how to enter the result, and that works', () => {
  // The test that opens a cycle, the retest that ends Base, and the one after a goal.
  for (const [iso, tested] of [['2026-05-04', []], ['2026-06-08', [[0, 15, 25]]], ['2026-07-29', [[0, 15, 25]]]]) withToday(iso, () => {
    const p = mountDay(iso, { tested }), says = () => /Already done\? Clear the pain check-in \(0, no tick\), enter the result, then log the pain again\./.test(p.root.textContent);
    const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click(), worse = () => p.root.querySelector('[data-pain-worse]').click();
    try {
      assertEq([says(), !!p.save()], [false, false], `${iso}: fixture`);
      pain(4); worse();
      assert(says(), `${iso}: ${p.root.textContent.replace(/\s+/g, ' ').slice(0, 400)}`);
      pain(0); worse();
      p.log(0, 21); p.log(1, 31);
      pain(4);
      assertEq([p.kg(0).value, p.kg(1).value], ['21', '31'], iso);
      p.save().click();
      assertEq([...savedMaxes().slice(0, 2), Storage.getDay(iso).readiness.pain.value], [21, 31, 4], iso);
    } finally { p.root.remove(); }
  });
});

test('[IB-140] "Already done?" stands exactly where clearing the pain check-in brings a test back', () => {
  const tests = p => [...p.root.querySelectorAll('[data-ex] .acc-title')].map(el => el.textContent.trim()).filter(name => /^(Max 10s hang|1RM|Max boulder)/.test(name) && !/ — off$/.test(name));
  const said = p => p.root.textContent.match(/(\S+ \S+ already|Already) done\? Clear the pain check-in/)?.[1] ?? '';
  const note = (p, i) => { const el = p.root.querySelector(`[data-ex-notes="${i}"]`); if (el) { el.value = 'elbow fine'; el.dispatchEvent(new Event('change', { bubbles: true })); } };
  const startReturn = () => Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: datesToday(), ceilingPct: 0.85, lastRampIso: datesToday() } });
  const next = {
    'nothing': () => {}, 'a note': p => note(p, 0), 'a load': p => { const i = [0, 1, 2].find(n => p.kg(n)); if (i != null) p.log(i, 5); }, 'completed': p => p.root.querySelector('#markCompleted')?.click(),
    'a return': startReturn, 'a note, a return': p => { note(p, 0); startReturn(); }, 'a return, a note': (p, iso) => { startReturn(); p.open(iso); note(p, 0); }
  };
  const says = [];
  // The test that opens a cycle, the same with the pull-up only, the retest that ends Base, and the one after a goal.
  for (const [page, iso, tested] of [['start', '2026-05-04', []], ['pull-up', '2026-05-04', [[-5, 15, null]]], ['retest', '2026-06-08', [[0, 15, 25]]], ['goal', '2026-07-29', [[0, 15, 25]]]]) withToday(iso, () => {
    for (const first of ['pain', 'a note, pain']) for (const [then, act] of Object.entries(next)) {
      const p = mountDay(iso, { tested }), pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`)?.click();
      try {
        if (first !== 'pain') note(p, 0);
        pain(6); act(p, iso); p.open(iso);
        const sentence = said(p), before = tests(p);
        pain(0);
        const back = tests(p).filter(name => !before.includes(name));
        assertEq(!!sentence, back.length > 0, `${page}: ${first}, ${then}: "${sentence}", but clearing it brings back [${back}]`);
        if (sentence && first === 'pain') says.push(`${page}, ${then}: ${sentence}`);
      } finally { p.root.remove(); }
    }
  });
  assertEq(says, ['start, nothing: Already', 'pull-up, nothing: Already', 'retest, nothing: Already', 'retest, a return: Pull-up test already',
    ...['nothing', 'a note', 'a load', 'completed', 'a note, a return'].map(then => `goal, ${then}: Already`)]);
});

// ─── IB-044: the hardest climbs, entered on a test page ───────────────────

const TEST_DAYS = ['2026-05-04', '2026-06-08', '2026-07-29']; // the first Monday, the retest that ends Base, after the goal
// The climbs card of a page: all its fields, which are two lists, and the line under its title.
const climbCard = p => {
  const list = type => p.root.querySelector(`#climb-${type}`), card = () => list('boulder').closest('[data-ex]');
  return {
    set(type, grade) { list(type).value = grade; list(type).dispatchEvent(new Event('change', { bubbles: true })); },
    values: () => [...card().querySelectorAll('select, input')].map(field => field.value),
    line: () => card().querySelector('.acc-sub').textContent
  };
};
const storedClimbs = () => climbsIn(Storage.get().benchmarks);

test('[IB-044] Today: each test page takes the grade of the hardest boulder and route, and shows them again', () => {
  for (const iso of TEST_DAYS) {
    const p = mountDay(iso, { tested: iso === '2026-05-04' ? [] : [[0, 15, 25]] }), climbs = climbCard(p);
    const stored = () => ['boulder', 'route'].map(type => Storage.get().benchmarks[`climbs/${iso}/${type}`]);
    try {
      assertEq([climbs.values(), climbs.line()], [['', ''], 'since your last test'], iso);
      climbs.set('boulder', 'V6');
      assertEq([storedClimbs(), climbs.line()], [{ [iso]: { boulder: 'V6' } }, 'V6'], `${iso}: one of them is enough`);
      climbs.set('route', '7a+');
      assertEq(stored(), ['V6', '7a+'], `${iso}: each is a field of its own`);
      p.open(iso);
      assertEq([climbs.values(), climbs.line()], [['V6', '7a+'], 'V6 · 7a+'], `${iso}: opened again`);
      climbs.set('boulder', '');
      assertEq([stored(), storedClimbs(), climbs.line()], [[null, '7a+'], { [iso]: { route: '7a+' } }, '7a+'], `${iso}: taken back`);
      assertEq(Storage.getDay(iso), null, `${iso}: nothing was logged on the day itself`);
    } finally { p.root.remove(); }
  }
});

test('[IB-044] Today: the climbs card is marked as done by a climb, and not by the day', () => {
  for (const iso of TEST_DAYS.slice(0, 2)) {
    const p = mountDay(iso, { tested: iso === '2026-05-04' ? [] : [[0, 15, 25]] }), climbs = climbCard(p);
    const isDone = () => p.root.querySelector('#climb-boulder').closest('[data-ex]').hasAttribute('data-done');
    try {
      const steps = [isDone()];
      climbs.set('route', '7a'); steps.push(isDone());
      p.open(iso); steps.push(isDone());
      climbs.set('route', ''); steps.push(isDone());
      p.root.querySelector('#markCompleted').click(); steps.push(isDone());
      climbs.set('boulder', 'V6'); steps.push(isDone());
      assertEq(steps, [false, true, true, false, false, true], `${iso}: before, entered, opened again, taken back, completed without one, entered after that`);
    } finally { p.root.remove(); }
  }
});

test('[IB-044] Today: a test keeps its climbs when the next one gets its own', () => {
  const [first, next] = TEST_DAYS, p = mountDay(first), climbs = climbCard(p);
  try {
    climbs.set('boulder', 'V5');
    p.open(next);
    assertEq(climbs.values(), ['', ''], 'each test asks anew');
    climbs.set('boulder', 'V6');
    assertEq(storedClimbs(), { [first]: { boulder: 'V5' }, [next]: { boulder: 'V6' } });
  } finally { p.root.remove(); }
});

test('[IB-044] the climbs are never asked for to save a test, and a test never touches them', () => {
  for (const iso of TEST_DAYS) {
    const p = mountDay(iso, { tested: [[-40, 15, 25]] }), climbs = climbCard(p);
    try {
      climbs.set('boulder', 'V6');
      const box = p.root.querySelector('#retestBenchmarkBox');
      assertEq([p.save(), box.textContent.trim(), savedMaxes()], [null, '', [15, 25, 1]], `${iso}: climbs alone are no test result`);
      p.log(0, 23); p.log(1, 33);
      climbs.set('boulder', '');
      p.save().click();
      assertEq([savedMaxes(), storedClimbs()], [[23, 33, 2], {}], `${iso}: saved without them`);
      climbs.set('route', '7a');
      assertEq([savedMaxes(), storedClimbs()], [[23, 33, 2], { [iso]: { route: '7a' } }], `${iso}: and entered later`);
      assertEq(Object.keys(Storage.get().benchmarks.history.at(-1)).filter(key => key !== 'cycleStart'), ['date', 'maxHang20mm', 'pullup1RM']);
    } finally { p.root.remove(); }
  }
});

test('[IB-044] entering climbs is no training: pain still takes the test off the page, and they are there when it is back', () => {
  for (const iso of ['2026-05-04', '2026-06-08']) {
    const p = mountDay(iso, { tested: iso === '2026-05-04' ? [] : [[0, 15, 25]] }), climbs = climbCard(p), title = p.title();
    const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
    try {
      climbs.set('route', '7a');
      pain(4);
      assert(/Hangboard/.test(p.title()) && !p.root.querySelector('#climb-route'), `${iso}: ${p.title()}`);
      pain(1);
      assertEq([p.title(), climbs.values()], [title, ['', '7a']], iso);
    } finally { p.root.remove(); }
  }
});

test('[IB-044] Today: the "no improvement" warning follows the climbs at once, and the list stays under the thumb', () => withToday('2026-06-08', () => {
  const results = { status: 'partial', exercises: [['Max 10s hang on 20mm edge', 22], ['1RM weighted pull-up', 32]].map(([name, kg]) => ({ name, kind: 'test', actual: { kg } })) };
  const p = mountDay('2026-06-08', { tested: [[-83, 22, 32], [35, 22, 32]], days: { '2026-06-08': results }, benchmarks: { 'climbs/2026-02-10/boulder': 'V6' } }), climbs = climbCard(p);
  const says = () => /show no improvement(.*?)\./.exec(p.root.querySelector('[data-signal-banner="retestPlateau"]')?.textContent)?.[1] ?? null;
  p.root.style.paddingBottom = '2000px'; // room to scroll, as on the app's own long page
  p.root.style.overflowAnchor = 'none'; // Chrome keeps the place by itself, Safari doesn't
  try {
    const list = p.root.querySelector('#climb-boulder'), topOfList = () => list.getBoundingClientRect().top;
    list.closest('details').open = true;
    list.scrollIntoView({ block: 'center' });
    list.focus();
    const top = topOfList();
    assertEq(says(), '', 'fixture: two flat tests, and no climbs since the first one');
    for (const [grade, warning] of [['V7', null], ['V6', ', and neither do your hardest climbs'], ['V7', null], ['', '']]) {
      climbs.set('boulder', grade);
      assertEq(says(), warning, `the list says "${grade}"`);
      assert(document.activeElement === list && Math.abs(topOfList() - top) <= 1, `"${grade}" moved the list by ${topOfList() - top}px`);
    }
  } finally { p.root.remove(); }
}));

test('[IB-092] a test page marked as completed keeps its fields when the pain comes afterwards, and one completed with the tests off keeps them off', () => {
  const p = mountDay('2026-05-04'), pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click(), complete = () => p.root.querySelector('#markCompleted').click();
  try {
    complete(); pain(4);
    assert(p.kg(0) && p.kg(1), 'the results can still be typed in');
    p.open('2026-05-11');
    assert(/Hangboard/.test(p.title()), `done, so not asked for again: ${p.title()}`);
    Storage.setDay('2026-05-04', { status: 'partial', readiness: {}, exercises: [] });
    p.open('2026-05-04');
    p.root.querySelector('[data-ex-notes="3"]').value = 'light'; p.root.querySelector('[data-ex-notes="3"]').dispatchEvent(new Event('change', { bubbles: true }));
    pain(4); complete();
    assertEq([p.kg(0), p.kg(1)], [null, null]);
  } finally { p.root.remove(); }
});

test('[IB-092] what pain put off on the first Monday comes a week later, and only that', () => withToday('2026-05-11', () => {
  const tests = p => [...p.root.querySelectorAll('[data-ex] .acc-title')].map(el => el.textContent.trim()).filter(name => /Max 10s hang|1RM/.test(name));
  const [HANG, PULL] = ['Max 10s hang on 20mm edge', '1RM weighted pull-up'], page = (first, tested) => {
    const p = mountDay('2026-05-04', { tested }), pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click(), complete = () => p.root.querySelector('#markCompleted').click();
    try { first({ ...p, pain, complete }); p.open('2026-05-11'); pain(0); return tests(p); } finally { p.root.remove(); } // the answer comes first (IB-196)
  };
  const note = (p, i) => { const el = p.root.querySelector(`[data-ex-notes="${i}"]`); el.value = 'press 3x8'; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const press = p => note(p, 3);
  assertEq(page(p => { press(p); p.pain(4); }), [HANG, PULL], 'neither was tested');
  assertEq(page(p => { press(p); p.pain(4); p.complete(); }), [HANG, PULL], 'the rest of the page was done');
  assertEq(page(p => { p.log(0, 21); p.pain(4); p.save().click(); }), [PULL], 'the hang was tested');
  assertEq(page(p => { p.log(0, 21); p.pain(4); }), [PULL], 'also if it was not saved');
  assertEq(page(p => { p.log(0, 21); p.log(1, 34); p.pain(4); }), [], 'both were');
  assertEq(page(p => p.log(0, 21)), [], 'without pain, one of the two is enough, as before');
  assertEq(page(p => { p.log(0, 21); p.save().click(); }), [], 'saved or not (IB-178)');
  assertEq(page(p => { p.log(1, 34); p.save().click(); }), []);
  assertEq(page(p => { p.log(0, 21); p.save().click(); p.pain(4); }), [PULL], 'the pain came after it was saved');
  assertEq(page(p => { p.log(1, 34); p.save().click(); p.pain(4); }), [HANG, `${PULL} (optional)`]);
  assertEq(page(p => { note(p, 0); p.pain(4); p.complete(); assertEq(p.kg(0), null, 'not back on by completing the rest'); }), [HANG, PULL], 'a note on a test is no result');
  assertEq(page(p => { note(p, 0); note(p, 1); p.pain(4); p.complete(); }), [HANG, PULL]);
  assertEq(page(p => { press(p); p.pain(4); p.complete(); p.pain(1); }), [HANG, PULL], 'completed without them, whatever the check-in says later');
  assertEq(page(p => { press(p); p.pain(4); p.complete(); p.pain(1); p.pain(4); assertEq(p.kg(0), null, 'off again'); }), [HANG, PULL]);
  assertEq(page(p => { press(p); p.pain(4); p.complete(); p.pain(1); p.log(0, 21); }), [PULL], 'one was tested after all');
  assertEq(page(p => { p.log(0, 21); p.pain(4); p.pain(1); }), [], 'a correction goes back to one of the two is enough');
  // Hangs tested in the week before: a first Monday with the pull-up test alone.
  const pullOnly = [[-5, 15, null]];
  assertEq(page(p => { press(p); p.pain(4); assertEq(tests(p), [`${PULL} — off`]); p.pain(1); assertEq(tests(p), [PULL], 'corrected'); p.pain(4); }, pullOnly), [PULL]);
}));

test('[IB-092] the pull-up done, the hang left for a sore finger: a week later the hang can be saved on its own', () => withToday('2026-05-11', () => {
  const p = mountDay('2026-05-04');
  try {
    p.log(1, 34);
    p.root.querySelector('[data-pain-pill][data-val="4"]').click();
    p.save().click();
    p.open('2026-05-11');
    p.root.querySelector('[data-pain-pill][data-val="0"]').click();
    assertEq([...p.root.querySelectorAll('[data-ex] .acc-title')].slice(0, 2).map(el => el.textContent.trim()), ['Max 10s hang on 20mm edge', '1RM weighted pull-up (optional)']);
    assert(/you tested your pull-up recently/.test(p.root.textContent), p.root.textContent.slice(0, 900));
    p.log(0, 23);
    p.open('2026-05-11');
    assertEq(p.root.querySelectorAll('[data-ex] .acc-title')[1].textContent.trim(), '1RM weighted pull-up (optional)', 'also once something is logged');
    p.save().click();
    const { maxHang20mm, pullup1RM } = Storage.get().benchmarks;
    assertEq([maxHang20mm, pullup1RM], [23, 34]);
  } finally { p.root.remove(); }
}));

test('[IB-092] a result on a test that was off when its note was written goes by the name of the test', () => {
  for (const [iso, tested] of [['2026-05-04', []], ['2026-07-29', [[0, 15, 25]]]]) withToday(iso, () => {
    const p = mountDay(iso, { tested }), pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
    const note = (i, text) => { const el = p.root.querySelector(`[data-ex-notes="${i}"]`); el.value = text; el.dispatchEvent(new Event('change', { bubbles: true })); };
    const stored = () => { const { name, kind, notes, actual } = Storage.getDay(iso).exercises[0]; return [name, kind, notes, actual.kg ?? null]; };
    try {
      note(1, 'elbow fine'); pain(4); note(0, 'finger sore'); pain(1); p.log(0, 23);
      assertEq(stored(), ['Max 10s hang on 20mm edge', 'test', 'finger sore', 23], iso);
      pain(4);
      assertEq(p.kg(0)?.value, '23', `${iso}: it has a result, so it stays`);
      p.root.querySelector('#markCompleted')?.click();
      assertEq([p.kg(0)?.value, stored()[1]], ['23', 'test'], iso);
    } finally { p.root.remove(); }
  });
});

test('[IB-092] emptying the only entry of the day brings the page up to date, but not under the tap that ended the typing', async () => {
  const p = mountDay('2026-05-04'), wait = ms => new Promise(r => setTimeout(r, ms));
  const field = sel => { // on an open card, because a hidden field can't take the focus
    const el = p.root.querySelector(sel), card = el.closest('details');
    if (card) card.open = true;
    if (el.matches('textarea')) el.style.display = '';
    return el;
  };
  const type = (sel, text) => { field(sel).focus(); field(sel).value = text; field(sel).dispatchEvent(new Event('change', { bubbles: true })); };
  const block = () => [...p.root.querySelectorAll('[data-ex]')].find(card => /S&C/.test(card.querySelector('summary').textContent)); // on both pages
  const isOff = () => /— off/.test(p.root.textContent), pain = v => field(`[data-pain-pill][data-val="${v}"]`).click();
  try {
    for (const [sel, text, next] of [['[data-ex-notes="3"]', 'press 3x8', '[data-ex-notes="2"]'], ['#ex-0-kg', '21', '#sessionNotes']]) {
      p.open('2026-05-04');
      type(sel, text);
      const typed = field(sel);
      typed.blur();
      await wait(500);
      assert(typed.isConnected, 'an ordinary entry does not draw the page again');
      pain(4);
      assert(isOff() && /Strength test/.test(p.title()), `fixture: ${p.title()}`);
      type(sel, '');
      field(next).focus();
      await wait(500);
      assert(/Strength test/.test(p.title()), 'not while the next field has the focus');
      block().open = true;
      field(next).blur();
      assert(/Strength test/.test(p.title()), 'and not at once');
      await wait(500);
      assert(!isOff() && /Hangboard/.test(p.title()), `nothing is logged any more, so it is the usual Monday: ${p.title()}`);
      assert(block().open, 'with the same cards open');
      pain(1);
    }
    // The next field need not be one of the session, like the date of a new cycle.
    p.open('2026-05-04');
    type('#ex-0-kg', '21');
    pain(4);
    type('#ex-0-kg', '');
    const other = document.body.appendChild(document.createElement('input'));
    try {
      other.focus();
      await wait(500);
      assert(/Strength test/.test(p.title()), 'not while somebody types there');
    } finally { other.remove(); }
    await wait(500);
    assert(/Hangboard/.test(p.title()), `but afterwards: ${p.title()}`);
  } finally { p.root.remove(); }
});

test('[IB-092] the retest after a goal has a pain check-in: a sore finger gets the advice and no max test', () => withToday('2026-07-29', () => {
  const p = mountDay('2026-07-29', { tested: [[0, 15, 25]] }), card = () => p.root.querySelector('[data-post-goal-retest]');
  const pill = v => card().querySelector(`[data-pain-pill][data-val="${v}"]`), advice = () => p.root.querySelector('[data-signal-banner="painCheckIn"]');
  try {
    assert(!advice() && p.kg(0), 'fixture');
    pill(4).click();
    assert(advice() && !p.kg(0) && !p.kg(1) && /because of your pain check-in/.test(card().textContent), card().textContent);
    assert(document.activeElement === pill(4) && pill(4).classList.contains('active'), 'the row stays under the thumb');
    pill(1).click();
    assert(!advice() && p.kg(0) && p.kg(1), 'corrected');
    p.log(0, 21);
    assertEq([Storage.getDay('2026-07-29').readiness.pain.value, Storage.getDay('2026-07-29').exercises[0].actual.kg], [1, 21]);
    assertEq([...p.root.querySelectorAll('[data-signal-banner]')].map(el => el.dataset.signalBanner), [], 'the plan is over, so no other advice about it');
  } finally { p.root.remove(); }
}));

test('[IB-132] a new cycle started on the day of the retest keeps both results on its test page, and they can be saved', () => withToday('2026-07-27', () => {
  const p = mountDay('2026-07-27', { tested: [[0, 15, 25]] });
  try {
    p.log(0, 23);
    p.log(1, 34);
    p.root.querySelector('[data-cycle-open]').click();
    p.root.querySelector('[data-cycle-start]').click();
    assert(/Strength test/.test(p.title()), `fixture: ${p.title()}`);
    assertEq([p.kg(0).value, p.kg(1).value], ['23', '34']);
    const tick = p.root.querySelector('[data-warmup]');
    tick.checked = true;
    tick.dispatchEvent(new Event('change', { bubbles: true }));
    p.open('2026-07-27');
    assertEq([p.kg(0).value, p.kg(1).value], ['23', '34'], 'after the next save');
    p.save().click();
    assertEq(savedMaxes().slice(0, 2), [23, 34]);
  } finally { p.root.remove(); }
}));

test('[IB-132] a tap on the page after the goal leaves an open new-cycle form as it is, with what was typed', () => withToday('2026-07-29', () => {
  const p = mountDay('2026-07-29', { tested: [[0, 15, 25]] }), form = () => p.root.querySelector('[data-cycle-form]');
  try {
    p.root.querySelector('[data-pain-pill][data-val="1"]').click();
    assert(form().hidden, 'fixture: it is closed at first');
    p.root.querySelector('[data-cycle-open]').click();
    p.root.querySelector('input[name="cycleAnchorMode"][value="compDate"]').click();
    p.root.querySelector('#newCycleCompDate').value = '2026-11-14';
    p.root.querySelector('[data-pain-pill][data-val="4"]').click();
    assert(!p.kg(0) && /because of your pain check-in/.test(p.root.textContent), 'fixture: the page is another one now');
    assertEq([form().hidden, p.root.querySelectorAll('[data-cycle-form]').length, p.root.querySelector('#newCycleCompDate').value], [false, 1, '2026-11-14']);
    p.root.querySelector('[data-cycle-start]').click();
    assertEq([Storage.get().settings.anchorMode, Storage.get().settings.compDate], ['compDate', '2026-11-14'], 'and it still works');
  } finally { p.root.remove(); }
}));

test('[IB-013] the end-of-cycle card counts both tests in the cycle\'s heaviest hang and pull', () => {
  const testMonday = (hang, pull) => ({ exercises: [{ kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: hang } }, { kind: 'test', name: '1RM weighted pull-up', actual: { kg: pull } }] });
  const card = days => { const p = mountDay('2026-08-10', { days }); p.root.remove(); return p.root.querySelector('[data-cycle-complete]').textContent.replace(/\s+/g, ' '); };
  const text = card({ '2026-05-04': testMonday(21, 34) });
  assert(/Heaviest hang ?21 kg/.test(text) && /Heaviest pull ?34 kg/.test(text), text);
  // For an athlete with an assisted max, a field without a number must not read as 0 kg.
  const assisted = card({ '2026-05-04': testMonday(-8, -5), '2026-06-08': testMonday(null, undefined) });
  assert(/Heaviest hang ?-8 kg/.test(assisted) && /Heaviest pull ?-5 kg/.test(assisted), assisted);
});

// The end-of-cycle card: sessions, heaviest hang, heaviest pull.
const cycleStats = root => [...root.querySelectorAll('[data-cycle-complete] b')].map(b => b.textContent);

test('[IB-182] the end-of-cycle card has the best lifts of the retest after the goal as soon as that is saved, and so has the Cycle tab', () => withToday('2026-07-29', () => {
  const tested = (sessionId, hang, pull) => ({ sessionId, status: 'completed', exercises: [['Max 10s hang on 20mm edge', hang], ['1RM weighted pull-up', pull]].map(([name, kg]) => ({ kind: 'test', name, actual: { kg } })) });
  const p = mountDay('2026-07-29', { days: { '2026-04-20': tested('post-goal-retest', 40, 50), '2026-06-08': tested('mon-retest', 24.5, 36) } }); // the first one is of the cycle before
  const form = () => p.root.querySelector('[data-cycle-form]'), date = () => p.root.querySelector('#newCycleStartDate'), after = ['1 / 35', '26 kg', '36 kg'];
  try {
    assertEq(cycleStats(p.root), ['1 / 35', '24.5 kg', '36 kg'], 'fixture');
    p.root.querySelector('[data-cycle-open]').click();
    date().value = '2026-08-10';
    p.log(0, 26);
    p.log(1, 35);
    p.save().click();
    assertEq(cycleStats(p.root), after, 'a better hang, a pull-up that is no better, and no more sessions');
    assertEq([form().hidden, date().value, p.root.querySelector('#retestBenchmarkBox').textContent.trim()], [false, '2026-08-10', '✓ Benchmarks updated — future loads recalculated'], 'nothing else changes under the tap');
    p.open('2026-07-29');
    assertEq(cycleStats(p.root), after, 'the page as it opens later');
    const cycle = document.createElement('div');
    renderCalendar(cycle);
    assertEq([...cycle.querySelectorAll('[data-cycle-summary] b')].map(b => b.textContent), ['Sun 26 Jul', '26 kg', '36 kg']);
  } finally { p.root.remove(); }
}));

test('[IB-200] "Sessions logged" on the end-of-cycle card counts the main sessions of the plan, without light days, rest days and the comp', () => {
  const done = { status: 'completed', exercises: [{ kind: 'boulder', name: 'x', actual: { rpe: 7 } }] };
  for (const [settings, from, to, after, expected] of [
    [{}, '2026-05-04', '2026-07-26', '2026-07-29', ['0 / 35', '35 / 35']], // 12 weeks of three, less the rest day before the goal
    [{ anchorMode: 'compDate', compDate: '2026-07-25' }, '2026-05-04', '2026-07-25', '2026-07-29', ['0 / 35', '35 / 35']], // a comp on Saturday
    [{ extensions: [{ from: '2026-06-01', days: 14 }] }, '2026-05-04', '2026-08-09', '2026-08-11', ['0 / 35', '35 / 35']],
    [{ extensions: [{ from: '2026-06-01', days: 14 }] }, '2026-06-01', '2026-08-09', '2026-08-11', ['0 / 35', '29 / 35']] // two weeks that come again count once, and without weeks 1 and 2 six are missing
  ]) withToday(after, () => {
    const p = mountDay(after), id = Storage.getActivePlan().id, seen = () => { p.open(after); return cycleStats(p.root)[0]; };
    try {
      Storage.setPlanSettings(id, settings);
      const before = seen();
      for (const iso of daysTo(from, to)) Storage.setDay(iso, done); // also on rest days, and on the comp itself
      assertEq([before, seen()], expected, JSON.stringify(settings));
    } finally { p.root.remove(); }
  });
});

test('[IB-182] saving the retest after a goal marks its day as completed, which no other test page does', async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms)), DONE = '✓ Benchmarks updated — future loads recalculated';
  const signOf = iso => {
    const log = document.body.appendChild(document.createElement('div'));
    try { renderLog(log); return log.querySelector(`[data-log-toggle$=":${iso}"] .log-sign`).textContent; } finally { log.remove(); }
  };
  for (const [iso, sign, status] of [['2026-05-04', '½', 'partial'], ['2026-06-08', '½', 'partial'], ['2026-07-29', '✓', 'completed']]) {
    const p = mountDay(iso, { tested: iso === '2026-05-04' ? [] : [[0, 15, 25]] }), box = () => p.root.querySelector('#retestBenchmarkBox').textContent.trim();
    try {
      p.kg(0).focus();
      p.log(0, 24);
      assertEq([signOf(iso), Storage.getDay(iso).status], ['½', 'partial'], `${iso}: only typed in`);
      p.kg(0).blur();
      p.save().click();
      assertEq([signOf(iso), Storage.getDay(iso).status], [sign, status], iso);
      await wait(600); // an entry brings the page up to date a moment after it
      assert(box().includes(DONE), `${iso}: the tap keeps its answer: ${box()}`);
    } finally { p.root.remove(); }
  }

  const p = mountDay('2026-07-29'), c = stubConfirm(false), status = () => Storage.getDay('2026-07-29').status;
  try {
    p.log(0, -4);
    p.save().click();
    assertEq([c.asked.length, status()], [1, 'partial'], 'declined, so not saved');
    p.log(0, 24); p.save().click(); p.log(1, 31); p.log(0, '');
    assertEq(status(), 'completed', 'a result is left');
    p.log(1, '');
    assertEq([status(), signOf('2026-07-29')], ['partial', '½'], 'none is');
    p.log(0, 24);
    assertEq([status(), p.save()], ['completed', null], 'the saved one again, which leaves nothing to tap');
  } finally { c.restore(); p.root.remove(); }
});

test('[IB-182] the completed day of a retest says nothing about the lift that has no result: with pain its test goes off, and the next loads count it as time off', () => withToday('2026-07-29', () => {
  const titles = p => [...p.root.querySelectorAll('[data-ex] .acc-title')].slice(0, 2).map(el => el.textContent.trim()); // the card "Hardest climbs" follows them
  const HANG = 'Max 10s hang on 20mm edge', PULLUP = '1RM weighted pull-up (optional)';
  const monday = { sessionId: 'mon-hangboard-peak', phase: 'peak', week: 11, status: 'completed', exercises: [
    { kind: 'hangboard', name: 'Max-Weight 10s', actual: { kg: 8, sets: 3, reps: 1, rpe: 8.5 } }, { kind: 'pullup', name: 'Weighted pull-ups', actual: { kg: 15, sets: 3, reps: 3, rpe: 8.5 } }
  ] };
  for (const [first, withPain] of [[0, [HANG, `${PULLUP} — off`]], [1, [`${HANG} — off`, PULLUP]]]) {
    const p = mountDay('2026-07-29', { days: { '2026-07-13': monday } }), pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
    try {
      p.log(first, 30);
      p.save().click();
      pain(4);
      assertEq(titles(p), withPain);
      pain(0);
      assertEq(titles(p), [HANG, PULLUP], 'corrected');

      // The next cycle, begun in the week of the retest or after it.
      const begin = startDate => Storage.setPlanSettings(Storage.getActivePlan().id, { startDate });
      begin('2026-07-27'); p.open('2026-07-29');
      assertEq(p.root.querySelector('[data-other-session]').textContent, `⚙ Also logged on this day, in another session: ${first ? PULLUP : HANG}. You find it in the Log.`);
      begin('2026-08-03');
      const loads = () => { p.open('2026-08-17'); return [p.kg(1).value, p.kg(2).value]; };
      const marked = loads();
      assert(marked.every(kg => kg !== ''), 'fixture: hangs and pull-ups');
      Storage.setDay('2026-07-29', { status: 'partial' });
      assertEq(marked, loads(), 'the loads are those of a day that nobody marked');
    } finally { p.root.remove(); }
  }
}));

test('[IB-182] a new cycle that starts on the day of the retest has the rest of its first Monday still to do', () => {
  // Started on that Monday, or a week later. Planned on Today or in Profile, on the same day or on the Tuesday.
  for (const [start, page, status] of [['2026-07-27', ['Strength test + S&C', 'Mark completed'], 'partial'], ['2026-08-03', null, 'completed']])
    for (const plan of [planInToday, planInProfile]) for (const now of ['2026-07-27', '2026-07-28']) withToday(now, () => {
      const light = { '2026-07-28': { status: 'completed', sessionId: 'tue-light', exercises: [] } };
      const p = mountDay('2026-07-27', { tested: [[0, 15, 25]], days: light }), msg = `${start}, ${plan === planInToday ? 'Today' : 'Profile'}, on ${now}`;
      try {
        p.log(0, 23);
        p.save().click();
        plan('startDate', start);
        assertEq(Storage.get().settings.startDate, start, `fixture: ${msg}`);
        p.open('2026-07-27');
        if (page) assertEq([p.title(), p.root.querySelector('#markCompleted').textContent], page, msg);
        assertEq([Storage.getDay('2026-07-27').status, Storage.getDay('2026-07-28').status], [status, 'completed'], msg);
      } finally { p.root.remove(); }
    });
  // Without a start date there is no cycle for that day to be in.
  const retest = { status: 'completed', sessionId: 'post-goal-retest', exercises: [] };
  mountDay('2026-07-27', { days: { '2026-07-27': retest } }).root.remove();
  Storage.setPlanSettings(Storage.getActivePlan().id, { startDate: null });
  onView(renderProfile, root => { root.querySelector('[data-action="edit"]').click(); root.querySelector('#pf-save').click(); });
  assertEq([Storage.get().settings.startDate, Storage.getDay('2026-07-27').status], [null, 'completed']);
});

test('[IB-197] an older test that is saved again corrects the history, but the max stays that of the newer one', () => {
  const p = mountDay('2026-05-04'), history = () => Storage.get().benchmarks.history.map(e => [e.date, e.maxHang20mm, e.pullup1RM]);
  const save = (iso, ...results) => {
    p.open(iso);
    results.forEach((kg, i) => p.log(i, kg));
    p.save().click();
    return p.root.querySelector('#retestBenchmarkBox').textContent;
  };
  try {
    save('2026-05-04', 30, 25);
    assert(/Benchmarks updated/.test(save('2026-06-08', 24)), 'only the hang');
    assertEq(savedMaxes(), [24, 25, 2], 'fixture');
    const says = save('2026-05-04', 29, 26);
    assertEq(savedMaxes(), [24, 26, 2], 'the pull-up was not tested since');
    assertEq(history(), [['2026-05-04', 29, 26], ['2026-06-08', 24, null]]);
    assertEq(says, '✓ Saved. You tested again on Mon · 8 Jun. Your loads go by a max hang of 24 kg.');
    assert(/Benchmarks updated/.test(save('2026-06-08', 23, 27)), 'the newest test itself');
    assertEq(savedMaxes(), [23, 27, 2]);
    assert(save('2026-05-04', 31, 28).endsWith('Your loads go by a max hang of 23 kg and a pull-up of 27 kg.'));
    assertEq(savedMaxes(), [23, 27, 2]);
    // An empty max takes any result: there is none to keep.
    Storage.setGlobalBenchmarks({ maxHang20mm: null });
    p.open('2026-05-04');
    assert(p.save() && !p.root.textContent.includes('null kg'), 'the button is back');
    p.save().click();
    assertEq(savedMaxes(), [31, 27, 2]);
  } finally { p.root.remove(); }
});

test('[IB-197] a result saved on a day still to come counts as no newer test, and the page of an older one names the day of the newer', () => {
  const p = mountDay('2026-07-28', { tested: [[0, 15, 25]] }), box = () => p.root.querySelector('#retestBenchmarkBox').textContent.trim();
  const save = (iso, ...results) => { p.open(iso); results.forEach((kg, i) => p.log(i, kg)); p.save().click(); return box(); };
  try {
    withToday('2026-07-28', () => {
      save('2026-07-29', 38);
      assert(/Benchmarks updated/.test(save('2026-07-28', 24)), 'Wednesday was one page too far');
      assertEq(savedMaxes(), [24, 25, 3]);
      Storage.setGlobalBenchmarks({ maxHang20mm: 30 });
      p.open('2026-07-28');
      assert(p.save(), 'typed into Profile since, which is no newer test either');
      p.save().click();
    });
    withToday('2026-07-30', () => {
      p.open('2026-07-28');
      assert(/Benchmarks updated/.test(box()), `it still does when that day has come: ${box()}`);
      // Wednesday's 38 never set the max. It is Tuesday's, so it follows when that one is corrected.
      assert(/Benchmarks updated/.test(save('2026-07-28', 14)), box());
      assertEq(savedMaxes(), [14, 25, 3]);
      save('2026-07-29', 26, 31);
      save('2026-07-28', 26, 31); // the same on both days, and then corrected
      assertEq(save('2026-07-28', 25, 30), '✓ Saved. You tested again on Wed · 29 Jul. Your loads go by a max hang of 26 kg and a pull-up of 31 kg.');
      Storage.setGlobalBenchmarks({ maxHang20mm: 27 });
      assertEq(save('2026-07-28', 24.5, 31), '✓ Saved. You tested again on Wed · 29 Jul. Your loads go by a max hang of 27 kg.', 'typed into Profile since');
      // A max from a crafted backup is text like any other.
      const crafted = '<b data-crafted>30</b>';
      Storage.setGlobalBenchmarks({ maxHang20mm: crafted });
      p.open('2026-07-28');
      assert(box().endsWith(`a max hang of ${crafted} kg.`), box());
      Storage.setDay('2026-07-30', { sessionId: 'post-goal-retest', exercises: [{ kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 20 } }] });
      Storage.saveRetestBenchmarks({ maxHang20mm: crafted }, '2026-07-30');
      p.open('2026-07-30');
      p.log(0, '');
      assert(box().includes(`max hang ${crafted} kg`) && !p.root.querySelector('[data-crafted]'), box());
    });
  } finally { p.root.remove(); }
});

test('[IB-206] a corrected test takes the max along only if no newer test has the same result', () => {
  resetStorage();
  const save = (kg, iso) => { Storage.saveRetestBenchmarks({ maxHang20mm: kg }, iso); return Storage.get().benchmarks.maxHang20mm; };
  // On Tuesday, first on Wednesday's page by mistake.
  withToday('2026-07-28', () => assertEq([save(38, '2026-07-29'), save(24, '2026-07-28'), save(24, '2026-07-27')], [38, 24, 24], 'fixture'));
  withToday('2026-07-30', () => {
    assertEq(save(14, '2026-07-27'), 24, 'Tuesday still says 24');
    assertEq(save(20, '2026-07-28'), 20, 'and now no other day does');
  });
});

test('[IB-198] the page of a saved test still says so when it is opened again, until a number changes or another max is typed in', () => {
  const p = mountDay('2026-05-04'), DONE = '✓ Benchmarks updated — future loads recalculated';
  const box = () => p.root.querySelector('#retestBenchmarkBox').textContent.trim(), again = () => { p.open('2026-05-05'); p.open('2026-05-04'); return box(); };
  try {
    p.log(0, 24);
    assert(p.save() && box() !== DONE, 'fixture: not saved yet');
    p.save().click();
    assertEq([again(), !!p.save()], [DONE, false], 'one result');
    p.log(1, 30);
    assert(p.save(), 'a second one asks to be saved, too');
    p.save().click();
    assertEq(again(), DONE);
    p.log(0, 25);
    assert(p.save(), 'a corrected number');
    p.log(0, 24);
    assertEq(box(), DONE, 'and the saved one again');
    Storage.setGlobalBenchmarks({ maxHang20mm: 20 });
    again();
    assert(p.save(), 'the result no longer counts, so it can be saved again');
    p.save().click();
    assertEq([again(), ...savedMaxes()], [DONE, 24, 30, 1]);
    // Emptied, a saved result still sets the max, so the page doesn't keep that to itself.
    const STILL = lifts => `Still saved from this day: ${lifts}. To correct it, enter the right number and save it.`;
    p.log(0, '');
    assertEq([box(), !!p.save()], [`${DONE}${STILL('max hang 24 kg')}`, false]);
    p.log(1, 31);
    assertEq([p.root.querySelector('#retestBenchmarkBox p').textContent, !!p.save()], [STILL('max hang 24 kg'), true], 'and with a new result beside it');
    const state = () => [box(), !!p.save(), p.root.querySelector('#retestBenchmarkBox').style.display];
    p.log(1, '');
    assertEq([state(), (again(), state())], Array(2).fill([STILL('max hang 24 kg, pull-up 30 kg'), false, '']));
    Storage.setGlobalBenchmarks({ maxHang20mm: 20, pullup1RM: 28 });
    again();
    assertEq(state(), ['', false, 'none'], 'nothing to save, and nothing that counts');
  } finally { p.root.remove(); }
});

// The days of a stretch on which the plan in use offers the retest after a goal.
const daysTo = (from, to) => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addIsoDays(from, i));
const retestDays = (from, to) => daysTo(from, to).filter(iso => Program.build(Storage.getActivePlan(), iso).sessionId === 'post-goal-retest');
// Two ways to plan the next cycle: the card on Today, and the plan's form in Profile.
const onView = (render, act) => {
  const root = document.body.appendChild(document.createElement('div'));
  try { render(root); act(root); } finally { root.remove(); }
};
const planInToday = (mode, date) => onView(renderToday, root => {
  root.querySelector('[data-cycle-open]').click();
  root.querySelector(`input[name="cycleAnchorMode"][value="${mode}"]`).click();
  root.querySelector(mode === 'startDate' ? '#newCycleStartDate' : '#newCycleCompDate').value = date;
  root.querySelector('[data-cycle-start]').click();
});
const planInProfile = (mode, date) => onView(renderProfile, root => {
  root.querySelector('[data-action="edit"]').click();
  root.querySelector(`input[name="pf-anchor"][value="${mode}"]`).click();
  const day = () => root.querySelector(`[data-anchor-pane="${mode}"] [data-date="${date}"]`), way = date < Storage.getActivePlan().settings[mode] ? -1 : 1;
  for (let i = 0; i < 9 && !day(); i++) root.querySelector(`[data-anchor-pane="${mode}"] [data-dp-nav="${way}"]`).click();
  day().click();
  root.querySelector('#pf-save').click();
});

test('[IB-179] the retest of the week after the goal stays on offer when the next cycle is planned, up to the day before that starts', () => {
  // A plan in its second cycle that ends on Sunday 26 July, the same extended by two weeks, or one that ends on a comp.
  const sunday = { startDate: '2026-05-04', previousEnd: '2026-04-26' }, extended = { ...sunday, extensions: [{ from: '2026-06-15', days: 14 }] };
  const comp = compDate => ({ anchorMode: 'compDate', compDate, startDate: null });
  for (const [over, now, plan, mode, date, start, days] of [
    [sunday, '2026-07-27', planInToday, 'startDate', '2026-08-10', '2026-08-10', ['2026-07-27', '2026-08-02']],
    [sunday, '2026-07-26', planInToday, 'startDate', '2026-08-10', '2026-08-10', ['2026-07-27', '2026-08-02']], // already on the last Sunday
    [extended, '2026-08-12', planInToday, 'startDate', '2026-08-24', '2026-08-24', ['2026-08-10', '2026-08-16']],
    [comp('2026-07-25'), '2026-07-26', planInToday, 'compDate', '2026-10-24', '2026-08-03', ['2026-07-26', '2026-08-01']],
    [comp('2026-07-22'), '2026-07-23', planInToday, 'startDate', '2026-07-27', '2026-07-27', ['2026-07-23', '2026-07-26']],
    [sunday, '2026-07-30', planInProfile, 'startDate', '2026-08-10', '2026-08-10', ['2026-07-27', '2026-08-02']],
    [comp('2026-07-25'), '2026-07-27', planInProfile, 'compDate', '2026-10-24', '2026-08-03', ['2026-07-26', '2026-08-01']]
  ]) withToday(now, () => {
    const p = mountDay(now), msg = `${plan === planInToday ? 'Today' : 'Profile'}, ${now}, ${mode}`;
    p.root.remove();
    Storage.setPlanSettings(Storage.getActivePlan().id, over);
    plan(mode, date);
    const { settings } = Storage.getActivePlan(), end = Program.effectiveEnd(settings);
    assertEq(Program.effectiveStart(settings), start, `fixture: ${msg}`);
    assertEq(retestDays('2026-07-15', addIsoDays(end, 9)), [...daysTo(...days), ...daysTo(addIsoDays(end, 1), addIsoDays(end, 7))], `${msg}, and the next goal has a week of its own`);
  });
});

test('[IB-179] planning the next cycle again keeps the retest of the last one, and a cycle that is not over leaves none', () => {
  const week = daysTo('2026-07-27', '2026-08-02'), before = () => retestDays('2026-05-01', '2026-08-02');
  withToday('2026-07-28', () => {
    mountDay('2026-07-28').root.remove();
    planInToday('startDate', '2025-08-10');
    planInToday('startDate', '2026-08-17');
    assertEq(before(), week, 'the first time in the wrong year');
    planInProfile('startDate', '2026-08-24');
    planInProfile('startDate', '2026-08-03');
    assertEq(before(), week, 'and twice more');
  });
  withToday('2026-06-10', () => {
    mountDay('2026-06-10').root.remove();
    planInProfile('startDate', '2026-08-10');
    assertEq(retestDays('2026-05-01', '2026-08-31'), [], 'given up in its sixth week, for one that starts after it');
  });
});

test('[IB-179] between two cycles the page of the retest works as it does without a next one, only the finished cycle is no longer on it', () => {
  const flat = el => el.textContent.replace(/\s+/g, ' ');
  const p = withToday('2026-07-27', () => { const page = mountDay('2026-07-27', { tested: [[0, 15, 25]] }); page.log(1, 31); planInToday('startDate', '2026-08-10'); return page; });
  const outside = 'Not started yet Your plan starts on Mon · 10 Aug.';
  try {
    withToday('2026-07-29', () => {
      const card = () => p.root.querySelector('[data-post-goal-retest]'), pain = v => card().querySelector(`[data-pain-pill][data-val="${v}"]`).click();
      Storage.setDay('2026-07-28', { readiness: { pain: { value: 4 } } });
      p.open('2026-07-29');
      assert(!p.root.querySelector('[data-cycle-complete]') && flat(p.root).includes(outside), flat(p.root).slice(0, 300));
      const asks = () => /Your last pain check-in: 4 .*Nothing since/.test(flat(p.root));
      assertEq([asks(), (pain(1), asks())], [true, false], 'the reminder of a sore day, up to an answer');
      assert(card().querySelector('[data-fold="warm-up"]'), 'the warm-up');
      p.log(0, 24);
      pain(4);
      assertEq([p.kg(0).value, p.kg(1)], ['24', null], 'pain takes the open test away');
      pain(0);
      p.save().click();
      assertEq([savedMaxes(), Storage.getDay('2026-07-29').status, Storage.getDay('2026-07-29').readiness.pain.value], [[24, 25, 2], 'completed', 0]);
      p.open('2026-07-27');
      assertEq([p.kg(0).value, p.kg(1).value], ['', '31'], 'what was logged before the next cycle was planned is still there');
      p.open('2026-08-03');
      assert(!card() && flat(p.root).includes(outside), 'the eighth day');
      p.open('2026-08-10');
      assert(!card() && /pull-up test/.test(p.title()), `the first Monday asks for the lift that wasn't tested: ${p.title()}`);
    });
    withToday('2026-07-30', () => {
      Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: '2026-07-30', ceilingPct: 0.7 } });
      p.open('2026-07-30');
      assert(!p.root.querySelector('[data-post-goal-retest]') && p.root.querySelector('[data-pain-pill]') && flat(p.root).includes(outside), 'no max test during a finger-tweak return, only its card');
    });
  } finally { p.root.remove(); }
});

test('[IB-199] in the week after the goal, a lift that was tested is not asked for again', () => {
  const HANG = 'Max 10s hang on 20mm edge', PULLUP = '1RM weighted pull-up (optional)';
  const p = mountDay('2026-07-27', { tested: [[0, 15, 25]] });
  const cards = () => [...p.root.querySelectorAll('[data-post-goal-retest] [data-ex]')].slice(0, 2).map(ex => ex.querySelector('.acc-title').textContent.trim() + (/Already tested on (\w+)/.exec(ex.textContent)?.[1] ?? ''));
  const has = sel => !!p.root.querySelector(`[data-post-goal-retest] ${sel}`), warmup = () => [has('[data-fold="warm-up"]'), /@ 80%/.test(p.root.textContent)];
  const save = (i, kg) => { p.log(i, kg); p.save().click(); };
  try {
    p.log(0, 23);
    p.open('2026-07-28');
    assertEq(cards(), [HANG, PULLUP], 'typed in, but not saved');
    p.open('2026-07-27'); p.save().click();
    assertEq(cards(), [HANG, PULLUP], 'the page of the test keeps its result');
    p.log(0, ''); p.open('2026-07-27');
    assertEq(cards(), [HANG, PULLUP], 'and its field when a wrong number is taken out');
    p.log(0, 23);
    p.open('2026-07-28');
    assertEq([cards(), warmup(), has('[data-pain-pill]'), !!p.save()], [[`${HANG} — offMonday`, PULLUP], [true, false], true, false]);

    save(1, 31);
    assertEq([cards(), p.kg(1).value, savedMaxes()], [[`${HANG} — offMonday`, PULLUP], '31', [23, 31, 3]], 'the pull-up on another day than the hang');
    p.open('2026-07-29');
    assertEq([cards(), warmup(), has('[data-pain-pill]')], [[`${HANG} — offMonday`, `${PULLUP} — offTuesday`], [false, false], true], 'both done');
    p.root.querySelector('[data-pain-pill][data-val="6"]').click();
    assertEq([cards(), /pain check-in\./.test(p.root.querySelector('[data-post-goal-retest]').textContent)], [[`${HANG} — offMonday`, `${PULLUP} — offTuesday`], false], 'and pain takes away no test that was over already');

    // A result of the day itself stays on it, whatever comes in for an earlier day.
    p.open('2026-07-30');
    Storage.setDay('2026-07-30', { readiness: { pain: { value: 0 } }, sessionId: 'post-goal-retest', status: 'completed', exercises: [{ kind: 'test', name: HANG, actual: { kg: 24 } }, { kind: 'test', name: PULLUP, actual: {} }] });
    p.open('2026-07-30');
    assertEq([cards(), p.kg(0).value], [[HANG, `${PULLUP} — offTuesday`], '24']);
    p.save().click(); p.log(0, ''); p.open('2026-07-30');
    assertEq([cards(), savedMaxes()], [[HANG, `${PULLUP} — offTuesday`], [24, 31, 4]], 'and so does its field while it is saved, to type over a wrong number');

    planInToday('startDate', '2026-08-10');
    p.open('2026-07-29');
    assertEq(cards(), [`${HANG} — offMonday`, `${PULLUP} — offTuesday`], 'with the next cycle planned');
    assert(/Already tested on Monday,? \d+ \w+\. To correct the result, open that day/.test(p.root.querySelector('[data-post-goal-retest]').textContent), 'a wrong result can only be corrected there');
    p.open('2026-07-31');
    assertEq(cards(), [`${HANG} — offThursday`, `${PULLUP} — offTuesday`]);
    Storage.setGlobalBenchmarks({ maxHang20mm: null });
    p.open('2026-07-31');
    assertEq(cards(), [HANG, `${PULLUP} — offTuesday`], 'taken out in Profile, the max needs its test again');
  } finally { p.root.remove(); }

  // A hang typed on a phone that had not heard of Monday's test, and the pull-up on another device. After
  // the sync the hang stands behind the exercises of the page.
  const both = mountDay('2026-07-28', { tested: [[0, 15, 25], [84, 22, null]] });
  try {
    const done = (name, kg) => ({ kind: 'test', name, actual: { kg } });
    Storage.setDay('2026-07-28', { sessionId: 'post-goal-retest', status: 'partial', exercises: [{ kind: 'switched-off', name: `${HANG} — off`, actual: {} }, done(PULLUP, 31), done(HANG, 23)] });
    both.open('2026-07-28');
    assertEq([both.kg(0).value, both.kg(1).value], ['23', '31'], 'both can be saved');
  } finally { both.root.remove(); }

  // The pull-up first, and tests from before the goal: the hang is still to do.
  const q = mountDay('2026-07-28', { tested: [[0, 15, 25], [83, 26, 26], [84, null, 30]] });
  try {
    assertEq([...q.root.querySelectorAll('[data-ex] .acc-title')].slice(0, 2).map(el => el.textContent.trim()), [HANG, `${PULLUP} — off`]);
    assert(/@ 80%/.test(q.root.textContent), 'with its warm-up');
  } finally { q.root.remove(); }
});

test('[IB-179] Cycle, Log and Profile say nothing of the cycle before', () => withToday('2026-07-29', () => {
  mountDay('2026-07-29', { days: { '2026-07-20': { status: 'completed', sessionId: 'mon-hangboard-taper', phase: 'taper', week: 12, exercises: [] } } }).root.remove();
  planInToday('startDate', '2026-08-10');
  const views = () => {
    const html = [];
    for (const render of [renderCalendar, renderLog, renderProfile]) onView(render, root => html.push(root.innerHTML));
    return html;
  };
  const shown = views();
  assert(retestDays('2026-07-27', '2026-08-02').length, 'fixture');
  Storage.setPlanSettings(Storage.getActivePlan().id, { previousEnd: null });
  assertEq(shown, views());
}));

test('[IB-013] a new cycle a week after both lifts were tested opens with a normal Monday', () => {
  const p = mountDay('2026-05-04', { tested: [[-7, 22, 33]] });
  try {
    assert(/Hangboard/.test(p.title()), p.title());
    assert(!p.badges().includes('Test') && !p.root.querySelector('#retestBenchmarkBox'));
  } finally { p.root.remove(); }
});

test('[IB-092] REGRESSION: a pain tap leaves the pain row under the thumb, whatever appears above it', () => {
  // The retest Monday is redrawn as a whole, an ordinary Thursday only gets the advice at the top.
  for (const iso of ['2026-06-08', '2026-06-04']) withToday(iso, () => {
    const p = mountDay(iso, { tested: [[0, 15, 25]] });
    p.root.style.paddingBottom = '2000px'; // room to scroll, as on the app's own long page
    const pill = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`), worse = () => p.root.querySelector('[data-pain-worse]');
    try {
      for (const control of [() => pill(4), () => pill(7), worse, () => pill(1), worse]) {
        control().scrollIntoView({ block: 'center' });
        const height = p.root.offsetHeight, top = control().getBoundingClientRect().top;
        control().focus(); control().click();
        const moved = Math.round(control().getBoundingClientRect().top - top);
        assert(Math.abs(moved) <= 1, `${iso}: the row moved ${moved}px (page ${height} to ${p.root.offsetHeight}px)`);
        assert(document.activeElement === control(), 'the keyboard stays there too');
      }
    } finally { p.root.remove(); }
  });
});

test('[IB-092] a pain check-in says where its advice is, if the top of it is out of sight or behind the header', () => {
  withToday('2026-06-04', () => {
    const p = mountDay('2026-06-04', { tested: [[0, 15, 25]] }), header = document.createElement('div');
    header.className = 'app-header';
    header.style.cssText = 'position:fixed;top:0;height:60px';
    p.root.style.paddingBottom = '2000px'; // room to scroll, as on the app's own long page
    const pill = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`), topOf = el => el.getBoundingClientRect().top;
    const advice = () => p.root.querySelector('[data-signal-banner="painCheckIn"]');
    // Taps pain 4 with the page scrolled so that the advice comes up at y. Is there a message?
    const saidWithAdviceAt = y => {
      if (!advice()) pill(4).click();
      const above = topOf(pill(4)) - topOf(advice());
      pill(0).click();
      window.scrollBy(0, topOf(pill(4)) - above - y);
      document.querySelectorAll('.toast').forEach(el => el.remove());
      pill(4).click();
      assert(Math.abs(topOf(advice()) - y) <= 2, `fixture: the advice is at ${topOf(advice())}, not ${y}`);
      return [...document.querySelectorAll('.toast')].some(el => /see the advice at the top/.test(el.textContent));
    };
    try {
      assertEq([saidWithAdviceAt(-40), saidWithAdviceAt(30)], [true, false], 'without a header');
      document.body.appendChild(header);
      assertEq([saidWithAdviceAt(-40), saidWithAdviceAt(30), saidWithAdviceAt(90)], [true, true, false], 'the header hides the first 60 pixels');
      document.querySelectorAll('.toast').forEach(el => el.remove());
      pill(1).click();
      assert(!document.querySelector('.toast'), 'clear of pain there is no advice to point at');
    } finally { p.root.remove(); header.remove(); document.querySelectorAll('.toast').forEach(el => el.remove()); }
  });
});

test('[IB-100] REGRESSION: a pain check-in reaches the loads on screen at once: the page always matches a fresh one', () => {
  const onScreen = root => root.textContent.replace(/\s+/g, ' ') + [...root.querySelectorAll('input')].map(i => i.value).join('|');
  const last = { week: 7, sessionId: 'mon-hangboard-build', status: 'completed', exercises: [
    { kind: 'hangboard', name: 'Max-Weight 10s', actual: { kg: 4, sets: 6, reps: 6, rpe: 8.5 } },
    { kind: 'pullup', name: 'Weighted pull-ups', actual: { kg: 10, sets: 6, reps: 6, rpe: 9 } }
  ] };
  withToday('2026-06-22', () => {
    const p = mountDay('2026-06-22', { tested: [[0, 15, 25], [35, 15, 25]], days: { '2026-06-15': last } });
    const loads = () => [p.kg(0).value, p.kg(1).value].map(Number);
    const stepped = loads();
    assert(stepped[0] > 4 && stepped[1] > 10, `fixture: both loads step up, got ${stepped}`);
    try {
      const pain = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
      const worse = () => p.root.querySelector('[data-pain-worse]').click();
      for (const [name, tap, held] of [['pain 4', () => pain(4), true], ['pain 7', () => pain(7), true], ['pain 1', () => pain(1), false], ['worse', worse, true], ['not worse', worse, false]]) {
        tap();
        assertEq(loads(), held ? [4, 10] : stepped, name);
        const after = onScreen(p.root);
        p.open('2026-06-22');
        assertEq(after, onScreen(p.root), `${name}: the page is out of date`);
      }
      // A load that was typed in is the athlete's own.
      p.log(0, 5); pain(4);
      assertEq(p.kg(0).value, '5');
    } finally { p.root.remove(); }
  });
});

test('[IB-102] a check-in that redraws the page leaves open what was open, and closed what was closed', () => {
  withToday('2026-06-22', () => {
    const last = { week: 7, sessionId: 'mon-hangboard-build', status: 'completed', exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', actual: { kg: 4, sets: 6, reps: 6, rpe: 8.5 } }] };
    const p = mountDay('2026-06-22', { tested: [[0, 15, 25], [35, 15, 25]], days: { '2026-06-15': last } });
    try {
      const card = i => p.root.querySelector(`details[data-ex="${i}"]`), warmup = () => [...p.root.querySelectorAll('details')].find(d => /^\s*Warm-up/i.test(d.textContent));
      assertEq([card(0).open, card(1).open, warmup().open], [true, false, false], 'fixture: only the first exercise starts open');
      card(0).open = false; card(1).open = true; warmup().open = true;
      for (const [name, tap] of [['pain', '[data-pain-pill][data-val="4"]'], ['no pain', '[data-pain-pill][data-val="0"]'], ['sleep', '[data-pill="sleep"][data-val="2"]']]) {
        const before = card(1);
        p.root.querySelector(tap).click();
        assert(card(1) !== before, `fixture: ${name} redraws the page`);
        assertEq([card(0).open, card(1).open, warmup().open], [false, true, true], name);
      }
    } finally { p.root.remove(); }
  });
});

test('[IB-102] a fold stays open when a check-in changes its title, or when another one has the same title', () => {
  const hang = { sessionId: 'mon-hangboard-build', status: 'completed', exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', actual: { kg: 10, sets: 6, reps: 6, rpe: 8.5 } }] };
  const tweaked = { fingerTweak: { armedAt: '2026-05-11', ceilingPct: 0.85, lastRampIso: '2026-05-11', redFlagsAckAt: '2026-05-11' } };
  const why = i => `[data-ex="${i}"] [data-load-reason]`, warmup = 'details:has([data-warmup])';
  const readiness = '[data-readiness-summary] + details', tweak = '[data-tweak-card] details';
  // The fold that is open, and what the check-in changes: its title, or its place. Or the other fold with that title.
  for (const [iso, page, fold, pain, before, { after = before, moved = fold, twin }] of [
    ['2026-05-25', { start: '2026-04-13', benchmarks: { maxHang20mm: 20 }, days: { '2026-05-18': hang } }, why(0), 4, 'Why 12 kg?', { after: 'Why 10 kg?' }],
    ['2026-06-15', { tested: [[-14, 15, 25]], days: { '2026-06-08': { sessionId: 'mon-retest', status: 'missed' } } }, warmup, 4, 'Warm-up 0/10', { after: 'Warm-up 0/9' }],
    ['2026-05-04', {}, '[data-ex="2"]', 4, 'Core', { moved: '[data-ex="3"]' }],
    ['2026-05-11', { benchmarks: { maxHang20mm: 25, pullup1RM: 30 }, tested: [[-3, 25, 30]] }, why(1), 0, 'Why 8.5 kg?', { twin: why(2) }],
    ['2026-05-14', { benchmarks: tweaked }, readiness, 1, 'About these numbers', { twin: tweak }],
    ['2026-05-14', { benchmarks: tweaked }, tweak, 1, 'About these numbers', { twin: readiness }]
  ]) withToday(iso, () => {
    const p = mountDay(iso, page), at = sel => p.root.querySelector(sel);
    const title = d => (d.querySelector('.acc-title') ?? d.querySelector('summary')).textContent.replace(/\s+/g, ' ').trim();
    try {
      p.root.querySelectorAll('details').forEach(d => { d.open = d === at(fold); });
      assertEq(title(at(fold)), before, 'fixture');
      at(`[data-pain-pill][data-val="${pain}"]`).click();
      assertEq([title(at(moved)), title(at(twin ?? moved))], [after, after], 'fixture');
      assertEq([at(moved).open, !!twin && at(twin).open], [true, false], `${iso} ${before}, after pain ${pain}`);
    } finally { p.root.remove(); }
  });
});

test('[IB-102] every fold on Today has a name of its own', () => {
  const p = mountDay('2026-05-04');
  try {
    for (const focus of ['hybrid', 'boulder', 'sport']) for (const tweak of [null, { armedAt: '2026-05-04', ceilingPct: 0.85, lastRampIso: '2026-05-04' }]) {
      Storage.updatePlan(Storage.getActivePlan().id, { focus });
      Storage.setGlobalBenchmarks({ fingerTweak: tweak });
      for (let day = 0; day < 91; day++) { // twelve weeks, and the one with the last retest
        const iso = addIsoDays('2026-05-04', day);
        p.open(iso);
        const names = [...p.root.querySelectorAll('details')].map(d => d.dataset.fold);
        assert(names.every(Boolean) && new Set(names).size === names.length, `${focus} ${iso}: ${JSON.stringify(names)}`);
      }
    }
  } finally { p.root.remove(); }
});

test('[IB-203] Today: one tap on the pain row takes the extra volume of a later Base week off the page, and another brings it back', () => {
  withToday('2026-05-23', () => { // the third Saturday
    const p = mountDay('2026-05-23', { tested: [[0, 15, 25]], days: { '2026-05-21': { readiness: { pain: { value: 5 } } } } });
    const says = () => ['no more volume than in the first', 'more aerobic volume planned'].map(text => p.root.textContent.includes(text));
    const target = () => p.root.querySelector('[data-ex="0"] .callout').textContent.replace(/\s+/g, ' ').trim(), tap = v => p.root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
    try {
      assertEq([target(), says()], ["Today's target18 problems", [true, false]], 'pain on Thursday, and no answer since');
      tap(1);
      assertEq([target(), says()], ['Ramped target22 problems ↑ from 18 problems', [false, true]]);
      tap(3);
      assertEq([target(), says()], ["Today's target18 problems", [true, false]]);
    } finally { p.root.remove(); }
  });
});

test('[IB-100] a pain check-in on a page without a load leaves the cards as they are', () => {
  withToday('2026-05-30', () => { // the Saturday of a recovery week, with no extra volume for pain to take away
    const p = mountDay('2026-05-30', { tested: [[0, 15, 25]] });
    try {
      const card = p.root.querySelector('details[data-ex]');
      card.open = !card.open;
      p.root.querySelector('[data-pain-pill][data-val="4"]').click();
      assert(p.root.contains(card), 'not redrawn');
      assert(/hold today's finger load/i.test(p.root.textContent) || p.root.querySelector('[data-signal-banner="painCheckIn"]'), 'the advice shows');
    } finally { p.root.remove(); }
  });
});

test('[IB-270] Profile: the plan in use comes first, and "Likely limiter" says its result before what it is worth', () => {
  const p = mountProfile({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
  try {
    const first = Storage.activeId(), old = Storage.addPlan({ name: 'Old' }), second = Storage.addPlan({ name: 'Second' });
    Storage.archivePlan(old);
    const names = active => {
      Storage.setActivePlan(active);
      renderProfile(p.root);
      return [...p.root.querySelectorAll('.pl-name')].map(el => el.textContent.trim());
    };
    assertEq([names(first), names(second)], [['Plan 1', 'Second', 'Old'], ['Second', 'Plan 1', 'Old']]);
    const { textContent } = [...p.root.querySelectorAll('.card')].find(card => card.querySelector('h2')?.textContent === 'Likely limiter');
    assert(textContent.indexOf('Pull-ups: below the point') < textContent.indexOf('treat this as a sanity check'), textContent);
  } finally { p.root.remove(); }
});

test('[IB-270] the card at the end of a cycle has one solid button: to start the new one, also while its form is open', () => withToday('2026-07-29', () => {
  const p = mountDay('2026-07-29', { tested: [[0, 15, 25]] });
  try {
    const open = p.root.querySelector('[data-cycle-open]'), solid = () => [...p.root.querySelectorAll('[data-cycle-complete] button.primary')].filter(btn => btn.offsetParent).map(btn => btn.textContent.trim());
    assertEq([open.textContent, solid()], ['Start New Cycle', ['Start New Cycle']]);
    open.click();
    assertEq([open.textContent, solid().includes('Cancel'), solid().length], ['Cancel', false, 1]);
    open.click();
    assertEq([open.textContent, solid()], ['Start New Cycle', ['Start New Cycle']]);
  } finally { p.root.remove(); }
}));

test('[IB-276] Profile says in which week of the plan today is, and calls no week over that is not', () => {
  const hint = (now, mode, date) => {
    let text;
    withToday(now, () => {
      const p = mountDay(now);
      p.root.remove();
      Storage.setPlanSettings(Storage.activeId(), { anchorMode: mode, startDate: null, compDate: null, [mode]: date, cycleWeeks: 12 });
      onView(renderProfile, root => {
        root.querySelector('[data-action="edit"]').click();
        text = root.querySelector(mode === 'compDate' ? '#pf-comp-hint' : '#pf-start-hint').textContent;
      });
    });
    return /\(12 wk\)\.?\s*(.*)$/.exec(text)[1];
  };
  // Twelve weeks up to Saturday 25 July start on Monday 4 May.
  for (const [now, expected] of [
    ['2026-05-01', ''], ['2026-05-04', ''], ['2026-05-05', ''], ['2026-05-10', ''], // it said "early weeks already passed" on the second day
    ['2026-05-11', 'Today is in week 2.'], ['2026-07-25', 'Today is in week 12.'], ['2026-07-28', 'These dates are already over.']
  ]) assertEq([hint(now, 'compDate', '2026-07-25'), hint(now, 'startDate', '2026-05-04')], [expected, expected], now);
});
