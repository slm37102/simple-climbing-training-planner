// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday as onRealDate } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── ADR-0015: readiness gating for climbing sessions (closes KG-A14) ─────
// Fixed anchor 2026-05-04 (Mon), 12-wk comp cycle — same fixture geometry as
// the ADR-0009/KG-A10/ADR-0010 blocks above.

test('[ADR-0015] Lighter day scales a climbing-kind prescribedTarget ×0.85 (deload rounding rules)', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'boulder' };
  const normal = Program.build(plan, '2026-05-09'); // wk1 Sat, sat-flash-pyramid
  assertEq(normal.sessionId, 'sat-flash-pyramid');
  const pyramid = normal.exercises.find(e => e.kind === 'boulder');
  assertEq(pyramid.prescribedTarget, { value: 18, unit: 'problems' });

  const lighter = Program.build(plan, '2026-05-09', null, { label: 'lighter' });
  assertEq(lighter.sessionId, 'sat-flash-pyramid');
  const lighterPyramid = lighter.exercises.find(e => e.kind === 'boulder');
  assertEq(lighterPyramid.readinessScaledFrom, { value: 18, unit: 'problems' });
  assertEq(lighterPyramid.prescribedTarget, { value: 15, unit: 'problems' }, 'floor(18 × 0.85) = 15');
  assert(lighter.readinessNote && /lighter/i.test(lighter.readinessNote), 'expected a readiness note');
});

test('[ADR-0015] Lighter day caps RPE-note on campus + limit-boulder (Peak Thursday)', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'boulder' };
  const lighter = Program.build(plan, '2026-07-09', null, { label: 'lighter' }); // wk10 Thu, Peak boulder = thu-limit-campus
  assertEq(lighter.sessionId, 'thu-limit-campus');
  const limitBoulder = lighter.exercises.find(e => e.kind === 'limit-boulder');
  const campus = lighter.exercises.find(e => e.kind === 'campus');
  assert(Program.build(plan, '2026-07-09').exercises.every(e => e.rpeRange[1] > 8.5), 'fixture sanity: limit-boulder and campus RPE top above 8.5');
  assertEq(limitBoulder.readinessCapNote, 'today: stay ≤8.5, stop at first quality drop');
  assertEq(campus.readinessCapNote, 'today: stay ≤8.5, stop at first quality drop');
});

test('[ADR-0015] Lighter day on Peak-Thursday sport-flavor swaps 30/30 lactic for the shared 60/60 threshold template', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'sport' };
  const normal = Program.build(plan, '2026-07-09'); // wk10 Thu, Peak sport = thu-3030-lactic
  assertEq(normal.sessionId, 'thu-3030-lactic');
  const lactic = normal.exercises.find(e => e.kind === 'circuit');
  assert(lactic.rpeRange[0] >= 9.5, 'fixture sanity: 30/30 is band-2 lactic');

  const lighter = Program.build(plan, '2026-07-09', null, { label: 'lighter' });
  assertEq(lighter.sessionId, 'thu-3030-lactic', 'sessionId is preserved through the swap');
  const swapped = lighter.exercises.find(e => e.kind === 'circuit');
  assertEq(swapped.prescribedTarget, { value: 20, unit: 'min' });
  assert(swapped.rpeRange[1] <= 8.5, 'swapped-in exercise must be the sub-8.5 60/60 band');
  assert(lighter.readinessNote && /60\/60/.test(lighter.readinessNote));

  // Shared-template guarantee (ADR-0010): identical to whatever Build would prescribe that week.
  const buildSport = Program.build(plan, '2026-06-25'); // wk8 Thu, build sport
  assertEq(buildSport.sessionId, 'thu-6060-threshold');
  // Only how far the target may go is left out: 30 minutes are too many on a tired day (IB-260).
  const { targetRange, ...sameWork } = buildSport.exercises.find(e => e.kind === 'circuit');
  assertEq([swapped, targetRange], [sameWork, [10, 30]], 'and no more than the target on a tired day (IB-260)');
});

test('[IB-098] an accepted early cut holds on the day a Lighter check-in swaps 30/30 for 60/60', () => {
  const cut = [{ from: '2026-07-06', to: '2026-07-13' }];
  const plan = earlyVolumeCuts => ({ focus: 'sport', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, earlyVolumeCuts } });
  const on = (cuts, label) => Program.build(plan(cuts), '2026-07-09', null, label && { label });
  const full = on([], 'lighter'), lighter = on(cut, 'lighter'), asked = on(cut, 'suggestRest');
  assertEq([on(cut).sessionId, full.exercises[0].name, full.exercises[0].prescribedTarget.value], ['thu-3030-lactic', '60/60 intervals', 20], 'fixture');
  assertEq([lighter.exercises[0].name, lighter.exercises[0].prescribedTarget.value, lighter.exercises[0].originalTarget.value], ['60/60 intervals', 10, 20], 'cut once, minutes rounded to 5');
  assertEq(lighter.notes, [on(cut).deloadNote, full.readinessNote], 'and the page says both');
  assertEq(asked.exercises, lighter.exercises, 'the same when a rest day was suggested and not taken');
});

test('[IB-098] a recovery week in Peak keeps its cut in that swap too', () => {
  // 8-week trip and project cycles have their recovery week in week 5, which is Peak (ADR-0024).
  for (const peakType of ['trip', 'project']) {
    const plan = { focus: 'sport', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 8, peakType } };
    const asPlanned = Program.build(plan, '2026-06-04'), lighter = Program.build(plan, '2026-06-04', null, { label: 'lighter' });
    assertEq([asPlanned.sessionId, asPlanned.phase, asPlanned.deload], ['thu-3030-lactic', 'peak', true], 'fixture');
    assertEq([lighter.exercises[0].name, lighter.exercises[0].prescribedTarget.value, lighter.exercises[0].originalTarget.value], ['60/60 intervals', 10, 20]);
    assert(lighter.notes.includes(asPlanned.deloadNote), 'with the recovery week\'s own note: ' + JSON.stringify(lighter.notes));
  }
});

test('[ADR-0015] suggest-rest: declining keeps the planned session with Lighter levers; accepting swaps for the light template', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'boulder' };
  const declined = Program.build(plan, '2026-05-09', null, { label: 'suggestRest', acceptRestSwap: false });
  assertEq(declined.sessionId, 'sat-flash-pyramid', 'declining must not change session identity');
  const pyramid = declined.exercises.find(e => e.kind === 'boulder');
  assertEq(pyramid.prescribedTarget, { value: 15, unit: 'problems' }, 'declined suggest-rest still gets the Lighter target scaling');

  const accepted = Program.build(plan, '2026-05-09', null, { label: 'suggestRest', acceptRestSwap: true });
  assertEq(accepted.sessionId, 'readiness-rest-swap');
  assert(accepted.exercises.some(e => e.kind === 'mobility'));
  assert(accepted.exercises.some(e => e.kind === 'antagonist-block'));
});

test('[ADR-0015] Push day is a no-op for climbing sessions', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'boulder' };
  const normal = Program.build(plan, '2026-05-09');
  const push = Program.build(plan, '2026-05-09', null, { label: 'push' });
  assertEq(push, normal, 'push-day climbing session must be byte-identical to the unmodified prescription');
});

// ─── IB-032: the Loads-key → gate-label adapter as a domain seam ───────────
// Two vocabularies meet at this boundary and differ at exactly one tier:
// Loads.computeReadinessMultiplier names the bottom tier 'rest', the
// readiness-gate pass matches 'suggestRest'. The adapter used to live inline
// in the Today view, where nothing pinned the two vocabularies together.

test('[IB-032] REGRESSION: Program.readinessGateLabel adapts Loads tier keys to gate labels', () => {
  assertEq(Program.readinessGateLabel('lighter'), 'lighter');
  assertEq(Program.readinessGateLabel('rest'), 'suggestRest', "Loads' 'rest' tier is the gate's 'suggestRest' label");
  assertEq(Program.readinessGateLabel('push'), null, 'gating is downward-only — push is a no-op');
  assertEq(Program.readinessGateLabel('normal'), null);
  assertEq(Program.readinessGateLabel(undefined), null, 'an absent readiness key must not override anything');
});

test('[IB-032] REGRESSION: every tier Loads can mint maps to a label the readiness-gate pass acts on', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'boulder' };
  const baseline = Program.build(plan, '2026-05-09');
  const seen = new Set();
  // One score per tier boundary in computeReadinessMultiplier (≥4.5 / ≥3.5 / ≥2.5 / below).
  for (const v of [5, 4, 3, 1]) {
    const { key } = Loads.computeReadinessMultiplier({ sleep: v, soreness: v, fatigue: v });
    seen.add(key);
    const label = Program.readinessGateLabel(key);
    assert(label === null || label === 'lighter' || label === 'suggestRest',
      `readiness key '${key}' mapped to an unrecognised gate label '${label}'`);
    // The round-trip that matters: a non-null label must actually change the
    // prescription, and a null one must not. A vocabulary drift (e.g. passing
    // 'rest' straight through) would silently land in the no-op branch here.
    const built = Program.build(plan, '2026-05-09', null, { label });
    if (label === null) assertEq(built, baseline, `key '${key}' should be a no-op`);
    else assert(built.readinessNote, `key '${key}' → '${label}' must reach the readiness-gate pass`);
  }
  assertEq(seen.size, 4, 'fixture should exercise all four readiness tiers');
});

test('[ADR-0015] a deload day that is also Lighter keeps the deload target and both notes', () => {
  // Was 18 → 10 → 8 until the 2026-08-05 addendum (IB-030): volume is cut once.
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'boulder' };
  const ctx = Program.resolveDate('2026-05-30', '2026-05-04', 12); // wk4 Sat, natural deload
  assert(ctx.deload && !ctx.retest, 'fixture must be a natural deload week');
  const lighter = Program.build(plan, '2026-05-30', null, { label: 'lighter' });
  assertEq(lighter.sessionId, 'sat-flash-pyramid');
  const pyramid = lighter.exercises.find(e => e.kind === 'boulder');
  assertEq(pyramid.originalTarget, { value: 18, unit: 'problems' }, 'deload records the pre-cut template value');
  assertEq(pyramid.prescribedTarget, { value: 10, unit: 'problems' }, 'floor(18 × 0.6) = 10, and no second cut');
  assert(!pyramid.readinessScaledFrom, 'readiness must not claim a cut it did not make');
  assert(lighter.deloadNote, 'the natural deload note must still be present');
  assert(lighter.readinessNote, 'the readiness note must also be present, composing rather than replacing');
});

// ─── IB-030 / ADR-0015 addendum (2026-08-05): volume is cut once ──────────
// A Lighter check-in on a day whose volume was already cut used to cut it again,
// and both cuts round down: limit boulders went 4 → 2 → 1. It now caps intensity
// only on those days.
const lighterPlan = (focus, settings) => ({ focus, settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp', ...settings } });
const LIGHTER = { label: 'lighter' };
const LOADS = 'loads lighter than usual', TARGETS = 'climbing targets ×0.85', BOTH = `${LOADS}, ${TARGETS}`, CAP = 'no climbing above RPE 8.5';
const note = (...changes) => `Readiness: lighter — ${changes.join(', ')}.`;
const NOTHING_MORE = note('the volume is cut already, so nothing more changes');

for (const [cut, noteField, date, settings, from, to, says] of [
  ['deload',               'deloadNote',  '2026-09-24', { cycleWeeks: 24 },
    { value: 4, unit: 'problems' }, { value: 2, unit: 'problems' }, note(LOADS, CAP)],                                                 // wk21 Thu hangs + limit boulders
  ['taper',                'taperNote',   '2026-07-23', {}, { value: 6, unit: 'problems' }, { value: 3, unit: 'problems' }, note(CAP)], // wk12 Thu comp touch
  ['accepted early cut',   'deloadNote',  '2026-06-18', { earlyVolumeCuts: [{ from: '2026-06-15', to: '2026-06-22' }] },
    { value: 4, unit: 'problems' }, { value: 2, unit: 'problems' }, note(LOADS, CAP)],                                                 // wk7 Thu hangs + limit boulders
  ['finger-density guard', 'densityNote', '2026-06-20', {}, { value: 4, unit: 'sets' }, { value: 2, unit: 'sets' }, note(CAP)],         // wk7 Sat triples
]) {
  test(`[IB-030] ${cut} + Lighter: volume is cut once, the ≤8.5 cap still applies`, () => {
    const plan = lighterPlan('boulder', settings);
    const normal = Program.build(plan, date);
    const lighter = Program.build(plan, date, null, LIGHTER);
    assert(normal[noteField], `fixture: the ${cut} must have fired`);
    const climbing = lighter.exercises.find(e => e.kind !== 'hangboard');
    assertEq(climbing.originalTarget, from);
    assertEq(climbing.prescribedTarget, to, 'the first cut stands as it is');
    assertEq(lighter.exercises.map(e => e.prescribedTarget), normal.exercises.map(e => e.prescribedTarget), 'every target matches the same day at Normal');
    assert(!lighter.exercises.some(e => e.readinessScaledFrom), 'readiness made no volume cut, so it must not record one');
    assert(normal.exercises.find(e => e.kind !== 'hangboard').rpeRange[1] > 8.5 && climbing.readinessCapNote, 'the intensity cap is what Lighter still does here');
    assertEq(lighter.notes, [normal[noteField], says], 'one note about volume, one about intensity');
  });
}

test('[IB-030] a cut Monday has no climbing target, and the note no longer claims one was scaled', () => {
  const monday = Program.build(lighterPlan('sport'), '2026-05-25', null, LIGHTER); // wk4 Mon, deload
  assert(monday.deloadNote && !monday.exercises.some(e => e.prescribedTarget), 'fixture: a deload Monday of hangs and pull-ups');
  assertEq(monday.readinessNote, note(LOADS));
});

test('[IB-030] uncut and ramped Lighter days still scale ×0.85, with the full note', () => {
  const plan = lighterPlan('boulder');
  const uncut = Program.build(plan, '2026-05-09', null, LIGHTER); // wk1 Sat
  assertEq(uncut.exercises[0].readinessScaledFrom, { value: 18, unit: 'problems' });
  assertEq(uncut.exercises[0].prescribedTarget, { value: 15, unit: 'problems' });
  assertEq(uncut.notes, [note(TARGETS)]);
  const ramped = Program.build(plan, '2026-05-16', null, LIGHTER); // wk2 Sat: the ramp stamps rampedFrom, which is not a cut
  assertEq(ramped.exercises[0].rampedFrom, { value: 18, unit: 'problems' });
  assertEq(ramped.exercises[0].readinessScaledFrom, { value: 20, unit: 'problems' });
  assertEq(ramped.exercises[0].prescribedTarget, { value: 17, unit: 'problems' });
  assertEq(ramped.notes, [ramped.rampNote, note(TARGETS)]);
});

test('[IB-030] a suggest-rest morning on a cut day: declining cuts once too, accepting still swaps', () => {
  const plan = lighterPlan('boulder'); // wk4 Sat, deload
  const declined = Program.build(plan, '2026-05-30', null, { label: 'suggestRest' });
  assertEq(declined.exercises[0].prescribedTarget, { value: 10, unit: 'problems' });
  const accepted = Program.build(plan, '2026-05-30', null, { label: 'suggestRest', acceptRestSwap: true });
  assertEq(accepted.sessionId, 'readiness-rest-swap');
});

test('[IB-030] no target is cut twice in any plan shape', () => {
  for (const focus of ['hybrid', 'boulder', 'sport']) {
    for (const cycleWeeks of [8, 12, 16, 20, 24, 32, 40]) {
      for (const peakType of ['comp', 'trip']) {
        for (const earlyVolumeCuts of [[], [{ from: '2026-05-04', to: addIsoDays('2026-05-04', cycleWeeks * 7) }]]) {
          const plan = lighterPlan(focus, { cycleWeeks, peakType, earlyVolumeCuts });
          for (let day = 0; day < cycleWeeks * 7; day++) {
            const date = addIsoDays('2026-05-04', day);
            const twice = (Program.build(plan, date, null, LIGHTER).exercises || []).filter(e => e?.originalTarget && e?.readinessScaledFrom);
            assertEq(twice.map(e => e.name), [], `${focus}/${cycleWeeks}wk/${peakType} ${date}`);
          }
        }
      }
    }
  }
});

test('[IB-030] Today shows the deload target, not a readiness target, on a deload day that is also Lighter', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.updatePlan(plan.id, { focus: 'boulder' });
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  setSelectedDate('2026-05-30'); // wk4 Sat, natural deload
  Storage.setDay('2026-05-30', { readiness: { sleep: 3, soreness: 3, fatigue: 3 } }); // avg 3.0 → Lighter
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assertEq(root.querySelector('.callout').textContent.replace(/\s+/g, ' ').trim(), 'Reduced target10 problems 18 problems');
    assert(!/Readiness target/.test(root.textContent), 'readiness did not set this target');
    assert(root.textContent.includes(NOTHING_MORE) && !/targets ×/.test(root.textContent), 'only the deload note may claim a volume cut');
  } finally { root.remove(); }
});

test('[ADR-0015] REGRESSION: suggest-rest banner renders on Today with accept/decline, and accept persists + renders the swap', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  setSelectedDate('2026-05-09'); // wk1 Sat
  Storage.setDay('2026-05-09', { readiness: { sleep: 1, soreness: 1, fatigue: 1 } }); // avg 1.0 → suggest-rest
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const banner = root.querySelector('[data-readiness-swap-banner]');
    assert(banner, 'expected the suggest-rest swap banner');
    const acceptBtn = root.querySelector('[data-readiness-swap-accept]');
    assert(acceptBtn, 'expected the accept button');
    acceptBtn.click();

    const day = Storage.getDay('2026-05-09');
    assertEq(day.acceptedReadinessSwap, true);
    renderToday(root);
    assert(!root.querySelector('[data-readiness-swap-banner]'), 'banner should not re-appear once accepted');
    assert(/mobility/i.test(root.textContent), 'expected the light-day session to render');
  } finally { root.remove(); }
});

test('[banner-registry] suggest-rest swap banner is absent on a rest day (was rendered dead pre-registry)', () => {
  // Wed of wk1 is a rest slot. suggest-rest readiness there used to render the
  // swap banner with unwired buttons; the TOP_BANNERS model now excludes rest
  // sessions (a swap is a no-op there: a rest day never gets to the readiness gate).
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  setSelectedDate('2026-05-06'); // wk1 Wed — rest slot
  Storage.setDay('2026-05-06', { readiness: { sleep: 1, soreness: 1, fatigue: 1 } }); // avg 1.0 → suggest-rest
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/Recovery checklist/i.test(root.textContent), 'fixture check: Wed must be a rest day');
    assert(!root.querySelector('[data-readiness-swap-banner]'), 'swap banner must not render on a rest day');
  } finally { root.remove(); }
});

test('[ADR-0015] REGRESSION: RPE-cap note renders on the Today tab for a capped climbing exercise', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.updatePlan(plan.id, { focus: 'boulder' });
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  setSelectedDate('2026-07-09'); // wk10 Thu, Peak boulder = thu-limit-campus
  Storage.setDay('2026-07-09', { readiness: { sleep: 3, soreness: 3, fatigue: 3 } }); // avg 3.0 → Lighter
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/stay ≤8\.5/i.test(root.textContent), 'expected the RPE-cap note text in the rendered session');
  } finally { root.remove(); }
});

// ─── IB-172: a Lighter day says what it does ──────────────────────────────
test('[IB-172] the Lighter note names what changes on that page and nothing else, in every plan', () => {
  const fit = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 };
  const inReturn = { ...fit, fingerTweak: { armedAt: '2026-05-04', ceilingPct: 0.85, lastRampIso: '2026-05-04' } };
  const plans = [{}, { cycleWeeks: 14 }, { cycleWeeks: 8, peakType: 'trip' }, { earlyVolumeCuts: [{ from: '2026-05-04', to: '2026-07-27' }] }];
  const seen = new Set();
  for (const focus of ['hybrid', 'boulder', 'sport']) for (const settings of plans) for (const benchmarks of [fit, inReturn]) for (let day = 0; day < 98; day++) {
    const plan = lighterPlan(focus, settings), date = addIsoDays('2026-05-04', day);
    const usual = Program.build(plan, date, benchmarks), lighter = Program.build(plan, date, benchmarks, LIGHTER), says = lighter.readinessNote;
    if (!lighter.exercises || /instead of the 30\/30/.test(says)) continue;
    const some = test => lighter.exercises.some((ex, i) => test(ex, usual.exercises[i]));
    const isLift = ex => ['hangboard', 'pullup'].includes(ex.kind), at = `${focus} ${JSON.stringify(settings)} ${date}: ${says}`;
    assertEq([/loads lighter/, /climbing targets/, /RPE 8\.5/].map(part => part.test(says)), [
      some(ex => isLift(ex) && Loads.resolveForDay({ exercise: ex, exerciseIndex: 0, sessionId: lighter.sessionId, dateISO: date, days: [], benchmarks, readinessMultiplier: 0.85 })?.suggestedKg != null),
      some((ex, was) => ex.prescribedTarget?.value < was.prescribedTarget?.value),
      some((ex, was) => ex.rpeRange?.[1] < was.rpeRange?.[1])
    ], at);
    assert(!some((ex, was) => isLift(ex) && ex.rpeRange[1] !== was.rpeRange[1]), `hangs and pull-ups keep their effort (ADR-0015): ${at}`);
    if (says) seen.add(says);
  }
  assertEq([...seen].sort(), [note(LOADS), note(TARGETS), note(BOTH), note(CAP), note(LOADS, CAP), note(TARGETS, CAP), note(BOTH, CAP), NOTHING_MORE].sort());
});

test('[IB-172] Today: under the cap of 8.5, the target, the field and its first value ask for no more', () => {
  const efforts = date => {
    let cards;
    withToday(date, {}, root => {
      checkIn(root, 3, 2, 3);
      cards = [...root.querySelectorAll('.acc[data-ex]')].filter(card => card.querySelector('[id$="-rpe"]')).map(card => {
        const target = [...card.querySelectorAll('.rx-row')].find(row => row.querySelector('.rx-label')?.textContent === 'Target');
        return [card.querySelector('.acc-sub').textContent.split(' · ').pop(), target.querySelector('.rx-val').textContent, card.querySelector('[for$="-rpe"]').textContent, card.querySelector('[id$="-rpe"]').value];
      });
    });
    return cards;
  };
  const shown = (range, first) => [`RPE ${range}`, `RPE ${range}`, `RPE · target ${range}`, first];
  assertEq(efforts('2026-06-25'), [shown('8–9', '8.5'), shown('≤8.5', '8.5')], 'hangs, which have no cap, and limit boulders');
  assertEq(efforts('2026-07-23'), [shown('7.5–8.5', '8')], 'unseen problems, usually 7.5–9');
  assertEq(efforts('2026-07-09'), [shown('≤8.5', '8.5'), shown('≤8.5', '8.5')], 'limit boulders and campus');
  assertEq(efforts('2026-07-06'), [shown('9–9.5', '9.5'), shown('9–9.5', '9.5')], 'hangs and pull-ups');
});

test('[IB-172] on lead, a Lighter day has no cue to climb until you fall', () => {
  // Its effort ends at 8.5, at the first drop in quality.
  let usual = 0;
  for (const peakType of ['comp', 'trip', 'project']) for (const cycleWeeks of [8, 12]) for (let day = 0; day < cycleWeeks * 7; day++) {
    const date = addIsoDays('2026-05-04', day), plan = { ...lighterPlan('sport', { cycleWeeks, peakType }), days: { [date]: { belayer: true } } };
    const cues = ctx => Program.build(plan, date, null, ctx).exercises?.map(howto) ?? [];
    usual += cues(null).filter(cue => /until you fall/.test(cue)).length;
    for (const cue of cues(LIGHTER)) assert(!/until you fall/.test(cue) && /[.!)]$|^$/.test(cue), `${date}: ${cue}`);
  }
  assert(usual >= 6, `only ${usual} usual days have it`);
});

test('[IB-172] asked to rest, the note says what goes for training anyway', () => {
  withToday('2026-06-22', {}, root => {
    const says = () => /Readiness: [^]*?RPE 8\.5\.|Readiness: [^]*?×0\.85\./.exec(root.textContent)?.[0];
    checkIn(root, 1, 1, 1);
    assertEq(says(), `Readiness: rest suggested. If you train anyway: ${BOTH}.`);
    root.querySelector('[data-readiness-swap-decline]').click();
    assertEq(says(), note(BOTH), 'declined');
    assert(/\d kg suggested/.test(root.textContent) && !/rest suggested/.test(root.textContent), 'and there they are');
  });
});

test('[IB-287] "Swap for a light day" and "Keep planned session" can be undone, and then the page asks again', () => {
  onRealDate('2026-06-22', () => withToday('2026-06-22', {}, root => {
    checkIn(root, 1, 1, 1);
    renderToday(root);
    const page = root.innerHTML, usual = dayTitle(root), note = () => root.querySelector('[data-undo-note] p')?.textContent;
    for (const [button, said, title] of [['[data-readiness-swap-accept]', 'Swapped for a light day.', 'Light: mobility or skill drills'], ['[data-readiness-swap-decline]', 'Planned session kept.', usual]]) {
      root.querySelector(button).click();
      assertEq([note(), dayTitle(root), !!swapOffer(root)], [said, title, false]);
      root.querySelector('[data-undo]').click();
      assertEq([note(), dayTitle(root), !!swapOffer(root)], [undefined, usual, true]);
      renderToday(root);
      assert(root.innerHTML === page, said);
      // With a better check-in there is nothing to swap, so neither answer counts. With the old one it does again.
      root.querySelector(button).click();
      checkIn(root, 4, 4, 4);
      assertEq([note(), dayTitle(root)], [undefined, usual], `${said} Then corrected`);
      checkIn(root, 1, 1, 1);
      assertEq([note(), dayTitle(root)], [said, title], `${said} And back`);
      root.querySelector('[data-undo]').click();
      assertEq([note(), !!swapOffer(root)], [undefined, true]);
    }
    // The light day was done: it stays.
    root.querySelector('[data-readiness-swap-accept]').click();
    root.querySelector('#markCompleted').click();
    assertEq([note(), dayTitle(root)], [undefined, 'Light: mobility or skill drills']);
  }));
});

test('[IB-193] a 30/30 Thursday, too: asked to rest, the note says what goes for training anyway', () => {
  withToday('2026-07-09', { focus: 'sport' }, root => {
    const says = () => /Readiness: [^]*?30\/30\./.exec(root.textContent)?.[0], instead = '60/60 threshold intervals instead of the 30/30.';
    checkIn(root, 1, 1, 1);
    assertEq([says(), !!root.querySelector('[data-readiness-swap-decline]')], [`Readiness: rest suggested. If you train anyway: ${instead}`, true]);
    root.querySelector('[data-readiness-swap-decline]').click();
    assertEq(says(), `Readiness: lighter — ${instead}`, 'declined');
  });
});

test('[IB-193] the Lighter note is right without a saved max as well, when no load is suggested', () => {
  const says = (date, benchmarks) => Program.build(lighterPlan('hybrid'), date, benchmarks, LIGHTER).readinessNote;
  for (const benchmarks of [{ bodyweight: 70 }, { bodyweight: 70, pullup1RM: 30 }, { maxHang20mm: 20, pullup1RM: 30 }, EXACT_BM]) {
    assertEq(['2026-06-22', '2026-06-25'].map(date => says(date, benchmarks)), [note(LOADS), note(BOTH, CAP)], JSON.stringify(benchmarks));
  }
});

// A step is 2.5% of the total load, and 15% of the added kilos is less than that below 14% of bodyweight (ADR-0031).
const EXACT_BM = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 };
test('[ADR-0031] what the page says about a Lighter day fits its loads: no factor that they don\'t follow', () => {
  onRealDate('2026-06-22', () => withToday('2026-06-22', {}, root => {
    Storage.setGlobalBenchmarks(EXACT_BM);
    const last = (kg, pull) => Storage.setDay('2026-06-15', { sessionId: 'mon-hangboard-build', phase: 'build', week: 7, status: 'completed', exercises: [
      { name: 'Max-Weight 10s', kind: 'hangboard', actual: { kg, sets: 2, reps: 4, rpe: 9 } }, { name: 'Weighted pull-ups', kind: 'pullup', actual: { kg: pull, sets: 5, reps: 3, rpe: 9.5 } }] });
    const loads = () => [0, 1].map(i => parseFloat(root.querySelector(`[data-ex="${i}"] .acc-sub`).textContent.match(/([\d.]+) kg/)[1]));
    const factors = [], fingerTweak = { armedAt: '2026-06-16', ceilingPct: 0.85, lastRampIso: '2026-06-16', redFlagsAckAt: '2026-06-16' };
    for (const [kg, pull, tweak = null] of [[4.5, 8.5], [9, 14.5], [16, 25], [9, 14.5, fingerTweak]]) {
      Storage.setGlobalBenchmarks({ fingerTweak: tweak });
      last(kg, pull);
      renderToday(root); checkIn(root, 4, 4, 4);
      const normal = loads();
      checkIn(root, 3, 3, 3);
      const lighter = loads(), text = root.textContent.replace(/\s+/g, ' ');
      factors.push(...lighter.map((load, i) => load / normal[i]));
      assert(lighter.every((load, i) => normal[i] - load >= 0.025 * (70 + normal[i]) - 0.25), `at least one step down, in halves of a kilo: ${normal} → ${lighter}`);
      assertEq(readinessLine(root), 'Avg 3.0 → Lighter (loads at least one step down)');
      assert(text.includes(`Readiness: lighter — ${LOADS}`) && !/loads ×/.test(text), text.slice(0, 400));
      assert(/On a Lighter day the added kilos ×0\.85, or one step of 2\.5% of the total load if that is more/.test(text), 'the exact rule is under "About these numbers"');
    }
    assert(Math.min(...factors) < 0.7 && Math.max(...factors) > 0.83, `fixture: far from ×0.85, and near it: ${factors.map(f => f.toFixed(2))}`);
  }));
});

test('[IB-298] what was tested in another plan that day is off the page, and out of the Lighter note', () => {
  const max = { maxHang20mm: 20, pullup1RM: 30 }, says = (date, tested, settings) => {
    const plan = { ...lighterPlan('hybrid', settings), days: { '2026-05-05': {} } };
    return Program.build(plan, date, { bodyweight: 70, ...max, history: [{ date, maxHang20mm: null, pullup1RM: null, ...tested }] }, LIGHTER).readinessNote;
  };
  const HANG = { maxHang20mm: 20 }, PULL = { pullup1RM: 30 };
  assertEq([{}, HANG, PULL, max].map(tested => says('2026-06-22', tested)), [note(LOADS), note(LOADS), note(LOADS), undefined], 'a Monday: nothing on it changes without hangs and pull-ups');
  assertEq([{}, HANG].map(tested => says('2026-06-25', tested)), [note(BOTH, CAP), note(TARGETS, CAP)], 'a Thursday without its hangs');
});

test('[IB-193] with pain there is no cue to climb until you fall', () => {
  // The advice of that day is "Nothing heavier or harder while it hurts".
  const cues = (date, pain) => Program.build({ ...lighterPlan('sport'), days: { [date]: { belayer: true, readiness: { pain } } } }, date, null).exercises.map(howto);
  let usual = 0;
  for (const date of ['2026-07-11', '2026-07-18']) for (const [pain, isSore] of [[undefined, false], [{ value: 2 }, false], [{ value: 3 }, true], [{ value: 8 }, true], [{ settledByMorning: false }, true]]) {
    const falls = cues(date, pain).filter(cue => /until you fall/.test(cue)).length;
    usual += isSore ? 0 : falls;
    if (isSore) assertEq(falls, 0, `${date} ${JSON.stringify(pain)}`);
  }
  assert(usual > 0, 'fixture: the usual day has it');
});

test('[IB-172] 60/60 instead of 30/30: Today, the Cycle tab and the Log name what is done', () => {
  const date = '2026-07-09', full = '60/60 threshold intervals (instead of 30/30)';
  withToday(date, { focus: 'sport' }, root => {
    assertEq(dayTitle(root), '30/30 lactic sharpening');
    checkIn(root, 3, 2, 3);
    assertEq(dayTitle(root), '60/60 threshold intervals');
    enterValue(root, '#ex-0-rpe', '8');
    renderCalendar(root);
    root.querySelector(`[data-date="${date}"]`).click();
    assertEq(root.querySelector('.detail-title').textContent, full);
    renderLog(root);
    assertEq(root.querySelector(`[data-log-toggle$=":${date}"] .muted`).textContent, `${full} · RPE 8`);
  });
});

test('[IB-180] after any check-in, the Cycle tab and the Log name the session that Today shows', () => {
  const text = (el, sel) => el.querySelector(sel).textContent, short = title => title.replace(/\s*\([^)]*\)\s*/g, ' ').trim(); // as in Today's title
  const days = { hybrid: ['2026-06-08', '2026-06-22', '2026-06-23', '2026-06-24', '2026-06-25', '2026-06-27'], sport: ['2026-07-09'] }, got = {};
  for (const focus in days) for (const date of days[focus]) for (const [scores, answer] of [[], [[5, 5, 5]], [[3, 3, 3]], [[1, 1, 1]], [[1, 1, 1], 'accept'], [[1, 1, 1], 'decline']]) withToday(date, { focus }, root => {
    if (scores && root.querySelector('[data-pill]')) checkIn(root, ...scores); // a rest day has none
    if (answer) root.querySelector(`[data-readiness-swap-${answer}]`)?.click(); // a Tuesday is light already
    const what = [date, scores, answer].filter(Boolean).join(' ');
    // The title, and the exercises with their effort.
    const today = [dayTitle(root), [...root.querySelectorAll('.acc')].map(acc => [text(acc, '.acc-title'), /(?:^|· )(RPE [≤\d][^·]*)$/.exec(text(acc, '.acc-sub'))?.[1]].filter(Boolean).join(' · '))];
    renderCalendar(root);
    root.querySelector(`[data-date="${date}"]`).click();
    const cycle = got[what] = [text(root, '.detail-title'), [...root.querySelectorAll('.detail-item')].map(item => item.textContent)];
    assertEq([short(cycle[0]), cycle[1]], today, `Cycle tab, ${what}`);
    renderLog(root);
    root.querySelector('[data-log-toggle]')?.click();
    const row = root.querySelector('[data-log-toggle]');
    // The name is on the row, or after a check-in alone in its details (IB-176).
    if (row) assertEq((/Plan: ([^·]*)/.exec(row.nextElementSibling.textContent)?.[1] ?? text(row, '.muted').split(' · ')[0]).trim(), cycle[0], `Log, ${what}`);
  });
  assertEq(got['2026-06-25 1,1,1 accept'], ['Light: mobility or skill drills', ['15–20 min mobility', 'Skill drill (optional, no fingers)', 'Short antagonist/shoulder block']]);
  assertEq(got['2026-06-25 3,3,3'][1], ['Thursday max hangs · RPE 8–9', 'Limit boulders · RPE ≤8.5']);
  assertEq(got['2026-07-09 3,3,3'], ['60/60 threshold intervals (instead of 30/30)', ['60/60 intervals · RPE 7–8.5']]);
});

// ─── IB-058 / ADR-0015 addendum (2026-08-06): no check-in reads Normal ─────
// Today used to fill a missing check-in with {3,3,3}, which averages 3.0 = Lighter
// (×0.85), and stored it on any save. These drive the real pills and inputs: the
// defects were in the view, and `computeReadinessMultiplier(null)` was always right.

// Renders Today for `date` in the fixed 2026-05-04 comp cycle, then runs `fn`.
function withToday(date, { focus = 'boulder', day = null } = {}, fn) {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.updatePlan(plan.id, { focus });
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40 });
  setSelectedDate(date);
  if (day) Storage.setDay(date, day);
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    fn(root, plan);
  } finally { root.remove(); }
}
const tapPill = (root, key, val) => {
  const pill = root.querySelector(`[data-pill="${key}"][data-val="${val}"]`);
  pill.focus(); // a real tap or key press focuses the button first
  if (pill.getAttribute('aria-pressed') !== 'true') pill.click(); // a second tap would take it back
};
const checkIn = (root, sleep, soreness, fatigue) => {
  tapPill(root, 'sleep', sleep); tapPill(root, 'soreness', soreness); tapPill(root, 'fatigue', fatigue);
};
const enterValue = (root, sel, value) => {
  const el = root.querySelector(sel);
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
const readinessLine = root => root.querySelector('[data-readiness-summary]').textContent.trim();

test('[IB-058] REGRESSION: a day with no check-in reads Normal, unscaled, with the pills unfilled', () => {
  withToday('2026-05-09', {}, root => { // wk1 Sat flash pyramid
    assert(/Avg\s*—\s*→\s*Normal/.test(readinessLine(root)), `expected "Avg — → Normal", got "${readinessLine(root)}"`);
    assert(/18 problems/.test(root.textContent) && !/15 problems/.test(root.textContent), 'expected the full 18-problem target');
    assert(!/Readiness: lighter/i.test(root.textContent), 'the ×0.85 note must not show without a check-in');
    assertEq(root.querySelectorAll('.pill.active[data-pill="sleep"], .pill.active[data-pill="soreness"], .pill.active[data-pill="fatigue"]').length, 0,
      '"not checked in" must look different from "logged straight 3s"');
  });
  withToday('2026-07-09', {}, root => { // Peak Thu limit boulders + campus
    assert(!/stay ≤8\.5/i.test(root.textContent), 'the ≤8.5 RPE cap must not show without a check-in');
  });
  withToday('2026-06-15', {}, root => { // Build Mon max hangs
    assertEq(root.querySelector('#ex-0-kg').value, '15', 'the suggested hang load must not be scaled either (13 on a Lighter day)');
  });
});

test('[ADR-0014] the check-in that completes a falling trend shows its advice, also when it reads Normal like before', () => {
  onRealDate('2026-06-15', () => withToday('2026-06-15', {}, (root, plan) => {
    const all = v => ({ readiness: { sleep: v, soreness: v, fatigue: v } });
    for (let back = 20; back > 8; back--) Storage.setDay(addIsoDays('2026-06-15', -back), all(5));
    for (const back of [5, 4, 2]) Storage.setDay(addIsoDays('2026-06-15', -back), all(4));
    renderToday(root);
    const advice = () => root.querySelector('[data-signal-banner="readinessTrend"]');
    tapPill(root, 'sleep', 4); tapPill(root, 'soreness', 4);
    assert(!advice() && /— → Normal/.test(readinessLine(root)), readinessLine(root));
    const card = root.querySelector('[data-ex="0"]');
    tapPill(root, 'fatigue', 4);
    assert(/4\.0 → Normal/.test(readinessLine(root)), readinessLine(root));
    assert(advice(), 'four check-ins this week are enough for the trend');
    assert(root.contains(card), 'the session below did not change, so it is not drawn again');
    assertEq(document.activeElement.dataset.pill, 'fatigue');
  }));
});

test('[IB-233] the line under the check-in says what it does to this page: no factor without loads, and no Push where nothing may go up', () => {
  const lineOn = (date, answers, act) => {
    let line;
    withToday(date, {}, root => { checkIn(root, ...answers); act?.(root); line = readinessLine(root); });
    return line;
  };
  const fresh = [5, 5, 5], tired = [3, 3, 3], deloadMonday = '2026-05-25', pain = root => root.querySelector('[data-pain-pill][data-val="4"]').click();
  assertEq([lineOn('2026-06-15', fresh), lineOn('2026-06-15', tired)], ['Avg 5.0 → Push (×1.05)', 'Avg 3.0 → Lighter (loads at least one step down)'], 'hangs and pull-ups');
  assertEq([lineOn('2026-05-09', fresh), lineOn('2026-05-09', tired)], ['Avg 5.0 → Normal', 'Avg 3.0 → Lighter'], 'flash pyramid: a Push only raises loads (ADR-0015), and here are none');
  assertEq(lineOn('2026-07-20', fresh), 'Avg 5.0 → Normal (no Push: taper week)');
  assertEq(lineOn('2026-07-23', fresh), 'Avg 5.0 → Normal', 'the taper again, without a load');
  assertEq(lineOn('2026-06-08', tired), 'Avg 3.0 → Lighter', 'nor are there any on a test day');
  assertEq([lineOn(deloadMonday, fresh), lineOn(deloadMonday, tired)], ['Avg 5.0 → Normal (no Push: deload week)', 'Avg 3.0 → Lighter (loads at least one step down)']);
  onRealDate('2026-06-15', () => {
    const decline = root => root.querySelector('[data-readiness-swap-decline]').click();
    assertEq(lineOn('2026-06-15', [1, 1, 1], decline), 'Avg 1.0 → Suggest rest / mobility only', 'the loads are those of a Lighter day, but that is not what was advised');
  });
  assertEq(lineOn('2026-06-15', fresh, pain), 'Avg 5.0 → Normal (no Push: pain amber)', 'at once, on the page that is open');
});

test('[IB-233] a Push that ends at the cap of a step raises no load, and the line says so', () => {
  onRealDate('2026-06-22', () => withToday('2026-06-22', {}, root => {
    const last = (kg, rpe, pull, pullRpe) => Storage.setDay('2026-06-15', { sessionId: 'mon-hangboard-build', phase: 'build', week: 7, status: 'completed', exercises: [
      { name: 'Max-Weight 10s', kind: 'hangboard', actual: { kg, sets: 2, reps: 4, rpe } }, { name: 'Weighted pull-ups', kind: 'pullup', actual: { kg: pull, sets: 5, reps: 3, rpe: pullRpe } }] });
    const look = (...answers) => { renderToday(root); checkIn(root, ...answers); return [readinessLine(root), ...[0, 1].map(i => root.querySelector(`[data-ex="${i}"] .acc-sub`).textContent.match(/[\d.]+ kg/)[0])]; };
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    last(9, 8.5, 14.5, 9);
    const [, ...normal] = look(4, 4, 4);
    assertEq(look(5, 5, 5), ["Avg 5.0 → Push (adds nothing to today's loads)", ...normal], 'both take their step, and nothing goes on top of one');
    last(9, 9, 14.5, 9.5);
    const [, ...same] = look(4, 4, 4), [line, ...pushed] = look(5, 5, 5);
    assertEq(line, 'Avg 5.0 → Push (×1.05)');
    assert(parseFloat(pushed[1]) > parseFloat(same[1]), 'without a step the Push raises them');
  }));
});

test('[IB-239] the line under the check-in doesn\'t promise a Push that the loads don\'t get, after pain and no answer since', () => {
  const pain = value => ({ readiness: { pain: { value, settledByMorning: true } } });
  onRealDate('2026-06-15', () => withToday('2026-06-15', {}, root => { // the first Monday of Build
    const lineAfter = (...days) => {
      for (const [iso, day] of days) Storage.setDay(iso, day);
      renderToday(root);
      checkIn(root, 5, 5, 5);
      return [readinessLine(root), /Push held/.test(root.querySelector('[data-ex="0"] [data-load-reason]').textContent)];
    };
    assertEq(lineAfter(), ['Avg 5.0 → Push (×1.05)', false]);
    assertEq(lineAfter(['2026-06-11', pain(7)]), ['Avg 5.0 → Normal (no Push: your last check-in was with pain)', true]);
    assertEq(lineAfter(['2026-06-12', pain(0)]), ['Avg 5.0 → Push (×1.05)', false], 'one without pain ends it');
  }));
});

test('[IB-257] the line under the check-in says why there is no Push on the first day back', () => {
  const hang = { name: 'Max-Weight 10s', kind: 'hangboard', actual: { kg: 9, sets: 2, reps: 4, rpe: 9 } }, pull = { name: 'Weighted pull-ups', kind: 'pullup', actual: { kg: 14.5, sets: 5, reps: 3, rpe: 9 } };
  const lineOn = (today, days) => {
    let line;
    onRealDate(today, () => withToday(today, {}, root => {
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
      for (const [iso, day] of Object.entries(days)) Storage.setDay(iso, Array.isArray(day) ? { sessionId: 'mon-hangboard-build', phase: 'build', week: 7, status: 'completed', exercises: day } : day);
      renderToday(root);
      checkIn(root, 5, 5, 5);
      line = readinessLine(root);
    }));
    return line;
  };
  const noPush = why => `Avg 5.0 → Normal (no Push: ${why})`;
  assertEq(lineOn('2026-06-29', { '2026-06-15': [hang, pull] }), noPush('over 10 days since the last session that counts'));
  assertEq(lineOn('2026-06-29', { '2026-06-15': [hang, pull], '2026-06-22': [hang, { ...pull, actual: {} }] }), 'Avg 5.0 → Push (×1.05)', 'the hangs are not back from a break');
  // The first Monday of Build, two weeks after the last one in Base. Pain in between holds the loads by itself.
  const base = { '2026-06-01': { sessionId: 'mon-hangboard-base', phase: 'base', week: 5, status: 'completed', exercises: [{ ...hang, name: 'Max hangs (intro)' }, pull] } }, pain = { readiness: { pain: { value: 5 } } };
  assertEq(lineOn('2026-06-15', base), noPush('over 10 days since the last session that counts'), 'this session was never done before');
  assertEq(lineOn('2026-06-15', { ...base, '2026-06-05': pain }), noPush('your last check-in was with pain'));
});

test('[IB-058] a tapped straight-3 still reads Lighter (thresholds untouched)', () => {
  withToday('2026-05-09', {}, root => {
    checkIn(root, 3, 3, 3);
    assert(/Avg 3\.0 → Lighter/.test(readinessLine(root)), `got "${readinessLine(root)}"`);
    assert(/15 problems/.test(root.textContent), 'floor(18 × 0.85) = 15');
  });
});

test('[IB-058] a check-in changes the session on screen at once: it always matches a fresh render', () => {
  // Silence used to open as Lighter, so a session left stale by the pills erred
  // light. It now opens as Normal, so a stale one would hide the lighter targets,
  // the RPE cap, the rest-swap offer and the reduced hang load until a reload.
  const onScreen = root => root.textContent.replace(/\s+/g, ' ') + [...root.querySelectorAll('input')].map(i => i.value).join('|');
  for (const date of ['2026-05-09', '2026-06-15', '2026-07-09']) {
    for (const v of [1, 2, 3, 4, 5]) {
      withToday(date, {}, root => {
        checkIn(root, v, v, v);
        assertEq(document.activeElement?.dataset?.pill, 'fatigue', 'keyboard focus must stay on the tapped pill');
        const afterTaps = onScreen(root);
        renderToday(root);
        assertEq(afterTaps, onScreen(root), `${date}: session is stale after checking in ${v}/${v}/${v}`);
      });
    }
  }
  withToday('2026-06-15', {}, root => {
    checkIn(root, 3, 3, 3);
    assertEq(root.querySelector('#ex-0-kg').value, '13', 'the pre-filled hang load drops with the check-in');
    checkIn(root, 2, 2, 2);
    assert(root.querySelector('[data-readiness-swap-accept]'), 'the light-day offer appears with the check-in');
  });
});

test('[IB-058] a check-in does not lose a note still being typed', () => {
  // A field saves on `change`, i.e. when focus leaves it. On iOS a tap on a button
  // leaves focus in the field, so the re-render has to end the edit itself.
  withToday('2026-05-09', {}, root => {
    root.querySelector('#sessionNotes').focus();
    document.execCommand('insertText', false, 'left ring finger felt odd'); // real typing: setting .value would never fire change
    root.querySelector('[data-pill="sleep"][data-val="1"]').click();
    assertEq(root.querySelector('#sessionNotes').value, 'left ring finger felt odd', 'the note must still be on screen');
    assertEq(Storage.getDay('2026-05-09').sessionNotes, 'left ring finger felt odd', 'and saved');
    assertEq(Storage.getDay('2026-05-09').readiness.sleep, 1);
  });
});

test('[IB-087] an answer that is missing counts as fine, like a missing check-in: it neither lightens nor pushes a day', () => {
  const key = readiness => Loads.computeReadinessMultiplier(readiness).key;
  const alone = [1, 2, 3, 4, 5].map(sleep => key({ sleep }));
  assertEq(alone, ['lighter', 'lighter', 'normal', 'normal', 'normal']);
  assertEq([1, 2, 3, 4, 5].map(fatigue => key({ fatigue, soreness: null })), alone, 'whichever one it is');
  assertEq(['rest', 'lighter', 'lighter'], [key({ sleep: 1, soreness: 1 }), key({ sleep: 1, fatigue: 3 }), key({ sleep: 2, soreness: 2 })]);
  assertEq([key({ sleep: 5, soreness: 5 }), key({ sleep: 5, soreness: 5, fatigue: 4 })], ['normal', 'push'], 'harder than normal takes all three');
  assertEq([null, undefined, {}, { pain: { value: 6 } }].map(key), Array(4).fill('normal'), 'pain has its own rules');

  withToday('2026-05-09', {}, root => {
    tapPill(root, 'sleep', 5);
    assert(/18 problems/.test(root.textContent), 'a good night alone used to shorten the session to 15');
    assert(/Avg\s*—\s*→\s*Normal/.test(readinessLine(root)), readinessLine(root));
    tapPill(root, 'fatigue', 1);
    assert(/15 problems/.test(root.textContent) && /Avg\s*—\s*→\s*Lighter/.test(readinessLine(root)), readinessLine(root));
    tapPill(root, 'soreness', 5);
    assert(/18 problems/.test(root.textContent) && /Avg 3\.7 → Normal/.test(readinessLine(root)), readinessLine(root));
  });
});

test('[IB-058] a partial check-in is not silence: sleep 1 + soreness 1 still suggests rest', () => {
  withToday('2026-05-09', {}, root => {
    tapPill(root, 'sleep', 1); tapPill(root, 'soreness', 1);
    assert(/Suggest rest/.test(readinessLine(root)), `a poor partial report must not read Normal, got "${readinessLine(root)}"`);
  });
});

test('[IB-058] a pain-only day reads Normal: pain must not count as a straight-3 check-in', () => {
  withToday('2026-05-09', {}, root => {
    root.querySelector('[data-pain-pill][data-val="4"]').click();
    assertEq(Storage.getDay('2026-05-09').readiness, { pain: { value: 4 } }, 'only the pain value may be stored');
    renderToday(root);
    assert(/Normal/.test(readinessLine(root)), `got "${readinessLine(root)}"`);
    assert(/18 problems/.test(root.textContent), 'expected the full target');
    assertEq(root.querySelectorAll('[data-pain-pill].active').length, 1, 'the logged pain value still shows');
  });
});

test('[IB-058] REGRESSION: a week logged without checking in stores no readiness and fires no trend signal', () => {
  withToday('2026-05-09', {}, (root, plan) => {
    for (let back = 27; back >= 8; back--) { // a genuine 4/4/4 baseline before this week
      Storage.setDay(addIsoDays('2026-06-14', -back), { readiness: { sleep: 4, soreness: 4, fatigue: 4 } });
    }
    const unchecked = ['2026-06-08', '2026-06-09', '2026-06-11', '2026-06-13'];
    for (const date of unchecked) {
      setSelectedDate(date);
      renderToday(root);
      tapPill(root, 'sessionFeel', 4);
      assertEq(Storage.getDay(date).sessionFeel, 4, 'fixture: the save must have happened');
      assert(!Storage.getDay(date).readiness, `${date}: a save must not invent a check-in`);
    }
    assertEq(Monitoring.readinessTrendSignal(Storage.listDays(plan.id), '2026-06-14'), null,
      'four invented 3.0 days would claim readiness had trended down');
  });
});

test('[IB-058] the log records the exercise that was on screen, and never renames logged work', () => {
  // The first save of a day is usually a pill tap, before the gate has acted.
  const names = date => Storage.getDay(date).exercises.map(e => e.name);
  withToday('2026-07-09', { focus: 'sport' }, root => { // Peak Thu 30/30, eased to 60/60 on a Lighter day
    checkIn(root, 3, 3, 3);
    enterValue(root, '#ex-0-reps', '20');
    assertEq(names('2026-07-09'), ['60/60 intervals'], 'a Lighter day trains, and logs, the 60/60');
  });
  withToday('2026-07-09', { focus: 'sport' }, root => {
    enterValue(root, '#ex-0-reps', '16');
    checkIn(root, 3, 3, 3);
    tapPill(root, 'sessionFeel', 4);
    assertEq(names('2026-07-09'), ['30/30 intervals'], 'work already logged keeps its name');
    assertEq(Storage.getDay('2026-07-09').exercises[0].actual.reps, 16);
  });
});

test('[IB-092] REGRESSION: Peak Thursday keeps the intervals its reps were logged on, whatever the check-in says next', () => {
  const thu = '2026-07-09', shown = root => [root.querySelector('[data-ex="0"] .acc-title').textContent, root.querySelector('#ex-0-reps').value];
  const inCycleTab = root => {
    renderCalendar(root);
    root.querySelector(`[data-date="${thu}"]`).click();
    return root.textContent.match(/30\/30 intervals|60\/60 intervals/g);
  };
  withToday(thu, { focus: 'sport' }, root => {
    enterValue(root, '#ex-0-reps', '3');
    checkIn(root, 3, 3, 3);
    assertEq(shown(root), ['30/30 intervals', '3']);
    assert(/stay ≤8\.5/.test(root.textContent), 'Lighter still eases what is left of it');
    assertEq(inCycleTab(root), ['30/30 intervals']);
  });
  withToday(thu, { focus: 'sport' }, root => {
    checkIn(root, 3, 3, 3);
    enterValue(root, '#ex-0-reps', '18');
    checkIn(root, 4, 4, 4);
    assertEq(shown(root), ['60/60 intervals', '18']);
    assert(/60\/60 threshold intervals instead of the 30\/30, because you logged them\./.test(root.textContent) && !/Readiness: lighter/.test(root.textContent), 'the page still says why it is not the 30/30');
    assertEq(inCycleTab(root), ['60/60 intervals']);
  });
  // In Build the 60/60 is the session itself, so having it in the log means nothing there.
  const build = days => Program.build({ focus: 'sport', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, days }, '2026-06-25');
  const plain = build({});
  assertEq(plain.sessionId, 'thu-6060-threshold', 'fixture');
  assertEq(build({ '2026-06-25': { status: 'partial', sessionId: plain.sessionId, exercises: plain.exercises.map(ex => ({ name: ex.name, kind: ex.kind, actual: { reps: 20 } })) } }), plain);
});

test('[IB-058] Log averages the three wellness pills only, and only when all three were tapped', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  const logged = readiness => ({ sessionId: 'sat-flash-pyramid', phase: 'base', week: 1, readiness, exercises: [{ name: 'Flash pyramid', kind: 'boulder', actual: { reps: 18, rpe: 7 } }] });
  Storage.setDay('2026-05-09', logged({ sleep: 3, soreness: 3, fatigue: 3, multiplier: 0.85 }));
  Storage.setDay('2026-05-16', logged({ sleep: 2, multiplier: 0.85 }));                     // partial
  Storage.setDay('2026-05-23', logged({ pain: { value: 4, settledByMorning: true } }));     // pain only
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    // Readiness is in the detail body. An array, because each tap draws the list anew: WebKit can drop the handler of a
    // button that has left the page and is only in a list of nodes.
    [...root.querySelectorAll('[data-log-toggle]')].forEach(t => t.click());
    assertEq(root.textContent.match(/Readiness [\d.]+/g), ['Readiness 3.0'],
      'the full check-in reads 3.0 (not 2.5 with the multiplier averaged in); the other two show no score');
  } finally { root.remove(); }
});

// ─── IB-092: the light-day swap ───────────────────────────────────────────
const SPENT = { readiness: { sleep: 1, soreness: 1, fatigue: 1 } };
const swapOffer = root => root.querySelector('[data-readiness-swap-accept]');

test('[IB-092] the light-day swap is offered only where it changes the session, the retest Monday included', () => {
  // The last week of Base, Monday to Sunday.
  const offered = ['2026-06-08', '2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14'].map(date => {
    let shown;
    withToday(date, { day: SPENT }, root => {
      shown = !!swapOffer(root);
      if (!shown) return;
      swapOffer(root).click();
      assert(/Light/.test(root.querySelector('.display-title').textContent), `${date}: ${root.querySelector('.display-title').textContent}`);
      assert(!swapOffer(root) && !root.querySelector('#ex-0-kg'), `${date}: nothing left to swap or to lift`);
    });
    return shown;
  });
  assertEq(offered, [true, false, false, true, false, true, false]);
});

const tick = (root, sel) => { const el = root.querySelector(sel); el.focus(); el.click(); };
const dayTitle = root => root.querySelector('.display-title').textContent;

test('[IB-092] REGRESSION: retest results stay on their page when a later check-in suggests rest again', () => {
  const date = '2026-06-08';
  withToday(date, {}, root => {
    checkIn(root, 1, 1, 1);
    swapOffer(root).click();
    assert(/Light/.test(dayTitle(root)), dayTitle(root));
    tapPill(root, 'sleep', 4); tapPill(root, 'soreness', 3);
    assert(/Re-test/.test(dayTitle(root)), 'nothing was logged, so the check-in brings the retest back');
    enterValue(root, '#ex-0-kg', '22'); enterValue(root, '#ex-1-kg', '33');
    tapPill(root, 'soreness', 1);
    assert(/Re-test/.test(dayTitle(root)), dayTitle(root));
    assertEq([...root.querySelectorAll('#ex-0-kg, #ex-1-kg')].map(i => i.value), ['22', '33']);
    assert(root.querySelector('[data-retest-benchmark]'), 'the results can still be saved');
    enterValue(root, '#sessionNotes', 'felt fine');
    assertEq(Storage.getDay(date).sessionId, 'mon-retest');
  });
});

test('[IB-122] whoever keeps the planned session on a rest-level check-in gets the loads of a Lighter day, not none', () => {
  const date = '2026-06-15'; // the Monday that opens Build
  const loads = root => [0, 1].map(i => root.querySelector(`[data-ex="${i}"] .acc-sub`).textContent.match(/(-?[\d.]+) kg suggested|rest suggested/).slice(0, 2));
  let lighter;
  withToday(date, { day: { readiness: { sleep: 3, soreness: 3, fatigue: 3 } } }, root => { lighter = loads(root); });
  assert(lighter.every(([, kg]) => kg), 'fixture: hangs and pull-ups have a load');
  withToday(date, { day: SPENT }, root => {
    assertEq(loads(root), [['rest suggested', undefined], ['rest suggested', undefined]], 'until the offer is answered');
    root.querySelector('[data-readiness-swap-decline]').click();
    assertEq(loads(root), lighter, 'declined');
    assertEq(root.querySelector('#ex-0-kg').value, lighter[0][1], 'the field starts with it');
    assert(/readiness ×0\.85/.test(root.querySelector('[data-load-reason]').textContent), 'and the reason is given');
    assert(/Suggest rest/.test(root.querySelector('[data-readiness-summary]').textContent), 'the check-in still reads what it reads');
    tapPill(root, 'sleep', 5); tapPill(root, 'soreness', 4); tapPill(root, 'fatigue', 4);
    assert(!/readiness ×/.test(root.querySelector('[data-load-reason]').textContent), 'a better check-in brings the usual loads back');
  });
  // Training is an answer too: the offer goes with the first result.
  withToday(date, { day: { ...SPENT, sessionId: 'mon-hangboard-build', exercises: [{ name: 'Max hangs', kind: 'hangboard', actual: { rpe: 8 } }] } }, root => {
    assert(!swapOffer(root));
    assertEq(loads(root), lighter);
  });
});

test('[IB-092] REGRESSION: a finished light day stays one, on Today and in the Cycle tab', () => {
  const date = '2026-06-08';
  withToday(date, {}, root => {
    checkIn(root, 1, 1, 1);
    swapOffer(root).click();
    root.querySelector('[data-drill-pill]:not([data-drill-slug="warmup"])').click();
    root.querySelector('#markCompleted').click();
    const done = [Storage.getDay(date).sessionId, Storage.getDay(date).exercises.map(ex => ex.name)];
    assertEq(done[0], 'readiness-rest-swap', 'fixture');
    tapPill(root, 'sleep', 4); tapPill(root, 'soreness', 3);
    assert(/Light/.test(dayTitle(root)), dayTitle(root));
    assertEq([Storage.getDay(date).sessionId, Storage.getDay(date).exercises.map(ex => ex.name)], done);
    renderCalendar(root);
    root.querySelector(`[data-date="${date}"]`).click();
    assert(/Light/.test(root.querySelector('.detail-title').textContent), root.querySelector('.detail-title').textContent);
  });
});

test('[IB-092] hangs that come in from the other device show, also when a light day was accepted on this one', () => {
  const date = '2026-06-01'; // the check-in and the answer are this device's, the session with the hangs is the other one's
  withToday(date, {}, root => {
    checkIn(root, 1, 1, 1);
    swapOffer(root).click();
    assert(/Light/.test(dayTitle(root)), 'fixture');
    Storage.setDay(date, { sessionId: 'mon-hangboard-base', status: 'partial', exercises: [{ name: '7/3 Repeaters', kind: 'hangboard', actual: {} }, { name: 'Max hangs (intro)', kind: 'hangboard', actual: { kg: 5, rpe: 8 } }] });
    assertEq(Storage.getDay(date).acceptedReadinessSwap, true, 'fixture');
    renderToday(root);
    assert(!/Light/.test(dayTitle(root)), dayTitle(root));
    assertEq(root.querySelector('#ex-1-kg').value, '5');
  });
});

test('[IB-092] REGRESSION: a day the app stored as a light day over logged work opens as the session that work belongs to', () => {
  const titles = (date, day) => {
    let seen;
    withToday(date, { focus: 'hybrid', day }, root => {
      seen = [dayTitle(root), root.querySelector('#ex-0-kg')?.value, root.querySelector('#ex-1-kg')?.value];
      renderCalendar(root);
      root.querySelector(`[data-date="${date}"]`).click();
      seen.push(root.querySelector('.detail-title').textContent);
    });
    return seen;
  };
  const lift = (name, kind, actual = {}) => ({ name, kind, prescribed: '', actual, notes: '' });
  const swapped = { status: 'partial', acceptedReadinessSwap: true, sessionFeel: 3, warmup: {}, cooldown: {} };
  // An ordinary Monday: a hang, a poor check-in, the swap taken, the check-in corrected.
  let seen = titles('2026-06-01', { ...swapped, week: 5, sessionId: 'readiness-rest-swap', readiness: { sleep: 4, soreness: 1, fatigue: 1, multiplier: 0 },
    exercises: [lift('7/3 Repeaters', 'hangboard', { kg: 0 }), lift('Max hangs (intro)', 'hangboard', { kg: 5, rpe: 8 }), lift('Weighted pull-ups', 'pullup')] });
  assert(!/Light/.test(seen[0]) && !/Light/.test(seen[3]), JSON.stringify(seen));
  assertEq(seen.slice(1, 3), ['0', '5'], 'and the results are on their exercises');
  // The retest Monday: there the swap did nothing, but was stored as accepted all the same.
  seen = titles('2026-06-08', { ...swapped, week: 6, sessionId: 'mon-retest', status: 'completed', readiness: { sleep: 1, soreness: 1, fatigue: 1, multiplier: 0 },
    exercises: [lift('Max 10s hang on 20mm edge', 'test', { kg: 24 }), lift('1RM weighted pull-up', 'test', { kg: 36 })] });
  assertEq(seen, ['Re-test benchmarks', '24', '36', 'Re-test benchmarks']);
});

test('[IB-092] a tap on the chosen drill takes it back, and a day with nothing else logged follows the check-in again', () => {
  const date = '2026-05-18', cards = root => [...root.querySelectorAll('.acc-title')].map(el => el.textContent);
  withToday(date, { focus: 'hybrid' }, root => {
    const drill = () => root.querySelector('[data-drill-pill="flagging"]:not([data-drill-slug="warmup"])');
    checkIn(root, 1, 1, 1);
    swapOffer(root).click();
    drill().click();
    checkIn(root, 4, 4, 4);
    assert(/Light/.test(dayTitle(root)), 'a drill is an entry, so the day stays the light day');
    const synced = JSON.parse(Storage.exportJson());
    root.style.paddingBottom = '2000px'; // room to scroll
    window.scrollTo(0, 500);
    drill().click();
    assert(/Hangboard/.test(dayTitle(root)), dayTitle(root));
    assertEq(window.scrollY, 0, 'another session, so the page starts at its top');
    checkIn(root, 1, 1, 1);
    assert(/Light/.test(dayTitle(root)), 'the swap was accepted, and nothing is logged');
    checkIn(root, 4, 4, 4);
    // From here on it is Monday's list, also when the copy with the drill in it comes back from a sync.
    enterValue(root, '#ex-1-kg', '6');
    Storage.mergeRemote(synced);
    const day = Storage.getDay(date);
    assertEq([day.sessionId, day.exercises.map(ex => ex.name), day.exercises[1].actual], ['mon-hangboard-base', cards(root), { kg: 6 }]);
    renderLog(root);
    root.querySelector('[data-log-toggle]').click();
    assert(/6kg/.test(root.textContent) && !/Skill drill/.test(root.textContent), 'the log lists what was trained');
  });
});

test('[IB-092] un-ticking "Done" takes the entry back too: the belayer answer and the light day are open again', () => {
  const date = '2026-06-20'; // a Build Saturday, with optional climbing after the boulders
  const box = root => root.querySelector('[data-optional-done]'), lead = root => root.querySelector('[data-belayer="yes"]');
  withToday(date, { focus: 'hybrid' }, root => {
    const extra = root.querySelector('[data-ex="1"] .acc-title').textContent;
    box(root).click();
    assert(lead(root).disabled, 'fixture: a ticked box is an entry');
    const synced = JSON.parse(Storage.exportJson());
    box(root).click();
    assert(!lead(root).disabled);
    lead(root).click();
    const cards = [...root.querySelectorAll('.acc-title')].map(el => el.textContent);
    assert(!cards.includes(extra), 'fixture: another session');
    enterValue(root, '#ex-0-reps', '3');
    Storage.mergeRemote(synced); // the copy with the ticked box in it
    const { exercises } = Storage.getDay(date);
    assertEq([exercises.map(ex => ex.name), exercises[0].actual], [cards, { reps: 3 }]);
  });
  withToday(date, { focus: 'hybrid', day: SPENT }, root => {
    box(root).click();
    assert(!swapOffer(root), 'something is logged, so the session stays (IB-143)');
    box(root).click();
    swapOffer(root).click();
    assert(/Light/.test(dayTitle(root)), dayTitle(root));
  });
});

test('[IB-092] a light day marked completed by mistake follows the check-in again once that is taken back', () => {
  for (const button of ['#markPartial', '#markMissed']) withToday('2026-05-18', { focus: 'hybrid' }, root => {
    checkIn(root, 1, 1, 1);
    swapOffer(root).click();
    root.querySelector('#markCompleted').click();
    checkIn(root, 4, 4, 4);
    assert(/Light/.test(dayTitle(root)), 'completed counts as trained');
    root.querySelector(button).click();
    assert(/Hangboard/.test(dayTitle(root)), `${button}: ${dayTitle(root)}`);
  });
});

test('[IB-092] a session with something logged is not swapped, not even while its first result is being typed', () => {
  // Results are matched to exercises by position, so a max would end up under "mobility".
  withToday('2026-06-08', { day: SPENT }, root => {
    root.querySelector('#ex-0-kg').focus(); // iOS leaves focus here when a button is tapped
    document.execCommand('insertText', false, '24');
    swapOffer(root).click();
    assert(/Re-test/.test(root.querySelector('.display-title').textContent), root.querySelector('.display-title').textContent);
    assertEq([root.querySelector('#ex-0-kg').value, Storage.getDay('2026-06-08').exercises[0].actual.kg], ['24', 24]);
    assert(!swapOffer(root) && !Storage.getDay('2026-06-08').acceptedReadinessSwap);
  });
  // A pain check-in ends the typing as well, and the offer goes with it.
  withToday('2026-06-01', { day: SPENT }, root => {
    assert(swapOffer(root), 'fixture');
    const rpe = root.querySelector('#ex-0-rpe');
    rpe.focus(); rpe.select();
    document.execCommand('insertText', false, '8');
    root.querySelector('[data-pain-pill][data-val="1"]').click();
    assertEq(Storage.getDay('2026-06-01').exercises[0].actual.rpe, 8);
    assert(!swapOffer(root));
  });
});

test('[IB-264] the answered check-in takes one line at the next opening, but not while it is filled in, and not with pain', () => {
  withToday('2026-06-15', {}, root => {
    const fold = () => root.querySelector('[data-fold="check-in"]'), line = () => root.querySelector('[data-check-in-line]').textContent;
    const pain = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`).click(), openAgain = () => { renderToday(root); return fold().open; };
    assertEq([fold().open, line()], [true, '']);
    checkIn(root, 4, 4, 4);
    assertEq([openAgain(), line()], [true, 'Normal'], 'the pain has no answer yet');
    pain(1);
    assertEq([fold().open, line()], [true, 'Normal · pain 1'], 'it does not close under the finger');
    assertEq(openAgain(), false);
    fold().open = true;
    checkIn(root, 3, 3, 3);
    assertEq([fold().open, line()], [true, 'Lighter · pain 1']);
    assertEq(openAgain(), false);
    for (const [answer, says] of [[() => pain(4), 'Lighter · pain 4'], [() => { pain(1); root.querySelector('[data-pain-worse]').click(); }, 'Lighter · pain 1']]) {
      answer();
      assertEq([openAgain(), line()], [true, says], 'the way to a finger-tweak return stays in sight');
    }
  });
  for (const missing of ['sleep', 'soreness', 'fatigue']) withToday('2026-06-15', {}, root => {
    root.querySelector('[data-pain-pill][data-val="0"]').click();
    for (const key of ['sleep', 'soreness', 'fatigue']) if (key !== missing) tapPill(root, key, 4);
    renderToday(root);
    assertEq([root.querySelector('[data-fold="check-in"]').open, /· pain 0$/.test(root.querySelector('[data-check-in-line]').textContent)], [true, true], `${missing} has no answer yet`);
  });
  // A Push raises loads. On a page without any it is a normal day.
  withToday('2026-06-16', {}, root => { checkIn(root, 5, 5, 5); assertEq(root.querySelector('[data-check-in-line]').textContent, 'Normal'); });
  withToday('2026-06-15', {}, root => { checkIn(root, 5, 5, 5); assertEq(root.querySelector('[data-check-in-line]').textContent, 'Push'); });
});
