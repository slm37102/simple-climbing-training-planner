// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays } from '../harness.js';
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

// ─── ADR-0009: intra-phase progression (closes KG-A2, KG-B5, KG-D5) ──────
// Same fixed anchor 2026-05-04 (Mon), 12-wk comp cycle: base wks1–6 with
// deload wk4 + retest wk6 → hard base weeks are 1, 2, 3, 5 (positions 1–4).

test('[ADR-0009] hardPhasePos: counts hard weeks per phase run, null on deload/retest', () => {
  const pattern = buildPhasePattern(12, 'comp');
  assertEq(hardPhasePos(pattern, 1), 1);
  assertEq(hardPhasePos(pattern, 2), 2);
  assertEq(hardPhasePos(pattern, 3), 3);
  assertEq(hardPhasePos(pattern, 4), null, 'wk4 is a deload — no ramp position');
  assertEq(hardPhasePos(pattern, 5), 4);
  assertEq(hardPhasePos(pattern, 6), null, 'wk6 is the retest week');
  assertEq(hardPhasePos(pattern, 7), 1, 'position restarts at the Build boundary');
  assertEq(hardPhasePos(pattern, 9), 3);
});

// The rounded targets are 10 to 33% up, so the note gives no percentage (IB-173).
const RAMP_NOTE = week => `Base hard week ${week} — more aerobic volume planned than in the first.`;

test('[IB-173] every session with the note of a ramped week does have more than in the first one', () => {
  const seen = new Set();
  for (const focus of ['hybrid', 'boulder', 'sport']) for (const cycleWeeks of [8, 12, 16, 24]) for (let day = 0; day < cycleWeeks * 7; day++) {
    const date = addIsoDays(CUT_START, day), { rampNote, exercises } = Program.build(rampPlan(focus, { cycleWeeks }), date);
    if (!rampNote) continue;
    assert(exercises.some(ex => ex.rampedFrom && ex.prescribedTarget.value > ex.rampedFrom.value), `${focus}, ${cycleWeeks} weeks, ${date}: ${rampNote}`);
    seen.add(rampNote);
  }
  assert(seen.size > 3 && [...seen].every(rampNote => rampNote === RAMP_NOTE(rampNote.match(/\d+/)[0])), [...seen].join(' '));
});

test('[ADR-0009] Base aerobic ramp: wk2 pyramid 10 → 11 routes, ARC 30 → 35 min, rampNote set', () => {
  const thu = Program.prescribeForContext(Program.resolveDate('2026-05-14', '2026-05-04', 12), 'hybrid');
  assertEq(thu.sessionId, 'thu-route-pyramid');
  const pyramid = thu.exercises.find(e => e.kind === 'route');
  assertEq(pyramid.prescribedTarget, { value: 11, unit: 'routes' }, 'wk2 (hard week 2) ramps ×1.1');
  assertEq(pyramid.rampedFrom, { value: 10, unit: 'routes' });
  assertEq(thu.rampNote, RAMP_NOTE(2));

  const sat = Program.prescribeForContext(Program.resolveDate('2026-05-16', '2026-05-04', 12), 'hybrid');
  assertEq(sat.sessionId, 'sat-arc');
  const arc = sat.exercises.find(e => e.kind === 'arc');
  assertEq(arc.prescribedTarget, { value: 35, unit: 'min per set' }, 'round(30 × 1.1 / 5) × 5 = 35 min');
});

test('[ADR-0009] ramp caps at ×1.3 (hard week 4 = wk5) and is absent in hard week 1', () => {
  const wk5 = Program.prescribeForContext(Program.resolveDate('2026-06-04', '2026-05-04', 12), 'sport');
  assertEq(wk5.sessionId, 'thu-route-pyramid');
  const routes = s => s.exercises.find(e => e.kind === 'route').prescribedTarget;
  assertEq(routes(wk5), { value: 13, unit: 'routes' }, 'round(10 × 1.3) = 13');

  const wk1 = Program.prescribeForContext(Program.resolveDate('2026-05-07', '2026-05-04', 12), 'sport');
  assertEq(routes(wk1), { value: 10, unit: 'routes' }, 'hard week 1 = template volume');
  assert(!wk1.rampNote, 'no rampNote in hard week 1');
});

test('[IB-203] with a sore finger the climbing volume of Base stays what it was in the first week, until a check-in without pain', () => {
  const pain = (value, more) => ({ readiness: { pain: { value, ...more } } }), [thursday, saturday] = ['2026-05-21', '2026-05-23']; // week 3, the third hard one
  const on = (days, { iso = saturday, focus = 'boulder', today = iso, label } = {}) => Program.build({ ...rampPlan(focus), days }, iso, null, label ? { label } : null, today);
  const climb = s => s.exercises.find(ex => /problems|routes|min/.test(ex.prescribedTarget?.unit)), read = s => [climb(s).prescribedTarget.value, climb(s).rampedFrom?.value ?? null, s.rampNote];
  assertEq(read(on({})), [22, 18, RAMP_NOTE(3)], 'fixture');
  const HELD = 'Base hard week 3, but no more volume than in the first: your check-in was with pain.', NO_ANSWER = 'Base hard week 3, but no more volume than in the first: the last pain check-in before this day was with pain, and this day has none yet.';
  for (const sore of [pain(3), pain(8), pain(0, { settledByMorning: false })]) assertEq(read(on({ [saturday]: sore })), [18, null, HELD]);
  assertEq(read(on({ [thursday]: pain(4) })), [18, null, NO_ANSWER]);
  assertEq(read(on({ '2026-05-06': pain(4) })), [18, null, NO_ANSWER], 'however long ago that was');
  assertEq([{ [saturday]: pain(2) }, { '2026-05-22': pain(0) }].map(more => read(on({ [thursday]: pain(4), ...more }))), Array(2).fill([22, 18, RAMP_NOTE(3)]), 'one answer without pain, on any day');
  assertEq(read(on({ [thursday]: pain(4) }, { today: thursday })), [22, 18, RAMP_NOTE(3)], 'ahead of time the plan counts');
  assertEq([thursday, saturday].map(iso => read(on({ [iso]: pain(4) }, { iso, focus: 'sport' })).slice(0, 2)), [[10, null], [30, null]], 'routes and minutes, too');
  // A Lighter day still takes its share, and weeks without extra volume say nothing about it.
  const light = on({ [saturday]: pain(4) }, { label: 'lighter' });
  assertEq([climb(light).readinessScaledFrom.value, climb(light).prescribedTarget.value < 18, light.rampNote], [18, true, HELD]);
  for (const iso of ['2026-05-09', '2026-05-30']) assertEq(read(on({ [iso]: pain(4) }, { iso })), read(on({}, { iso })), iso);
  const range = days => climb(on(days, { iso: '2026-05-09' })).targetRange; // week 1
  assertEq([range({}), range({ '2026-05-07': pain(4) }), range({ '2026-05-07': pain(4), '2026-05-09': pain(1) })], [[15, 20], undefined, [15, 20]], 'nor does the page say that more than the target is fine');
});

test('[ADR-0009] deload weeks stay exempt: cut applies to the unramped template, no rampNote', () => {
  const ctx = Program.resolveDate('2026-05-30', '2026-05-04', 12); // wk4 Sat, deload
  assert(ctx.deload, 'fixture: wk4 must be a deload week');
  const sess = Program.prescribeForContext(ctx, 'sport');
  const arc = sess.exercises.find(e => e.kind === 'arc');
  assertEq(arc.prescribedTarget, { value: 20, unit: 'min per set' }, 'deload cuts 30 → 20, never a ramped value');
  assert(!sess.rampNote, 'deload week must not carry a rampNote');
  assert(!arc.rampedFrom, 'deload week exercises must not be ramped');
});

test('[ADR-0009] ramp is aerobic-only and Base-only: hangboard, technique, and Build sessions unchanged', () => {
  // wk3 Mon, boulder flavor — strength/alactic hangboard must not ramp despite being a hard base week
  const hangboard = Program.prescribeForContext(Program.resolveDate('2026-05-18', '2026-05-04', 12), 'boulder');
  assertEq(hangboard.sessionId, 'mon-hangboard-base');
  assert(!hangboard.rampNote, 'non-aerobic base session must not ramp');
  // wk3 Sat, boulder flavor — Build's anaerobic triples must not ramp when it recurs there (KG-B12: Base is now the aerobic flash pyramid, tested separately)
  const satBuild = Program.prescribeForContext(Program.resolveDate('2026-06-20', '2026-05-04', 12), 'boulder');
  assertEq(satBuild.sessionId, 'sat-boulder-triples');
  // ADR-0016: this Build boulder Saturday is the week's third near-max finger
  // day, so the density guard cuts its volume (4 → 2 sets); intensity is held.
  // The assertion this test cares about is the absence of a RAMP, not the number.
  assertEq(satBuild.exercises[0].prescribedTarget, { value: 2, unit: 'sets' });
  assertEq(satBuild.exercises[0].originalTarget, { value: 4, unit: 'sets' }, 'pre-cut template volume');
  assert(!satBuild.rampNote, 'Build sessions must not ramp (ramp is Base-only)');
  // wk3 Thu technique (Skill) must not ramp
  const technique = Program.prescribeForContext(Program.resolveDate('2026-05-21', '2026-05-04', 12), 'boulder');
  assertEq(technique.exercises.find(e => e.kind === 'boulder').prescribedTarget, { value: 8, unit: 'problems' });
  // wk8 Thu Build must not ramp (ramp is Base-only). ADR-0010: hybrid Build
  // Thursday is now always thu-limit (was thu-6060-threshold on this
  // even/sport-parity week) — the load-bearing assertion the mixing spec
  // calls out.
  const thuBuild = Program.prescribeForContext(Program.resolveDate('2026-06-25', '2026-05-04', 12), 'hybrid');
  assertEq(thuBuild.sessionId, 'thu-limit');
  assertEq(thuBuild.exercises.find(e => e.kind === 'limit-boulder').prescribedTarget, { value: 4, unit: 'problems' });
  assert(!thuBuild.rampNote, 'Build sessions must not carry a rampNote');
});

// ─── IB-085 / ADR-0022: an accepted early cut makes its week a recovery week ──
// 16-wk comp cycle from Mon 2026-05-04: Base is wks 1–9 with a scheduled deload
// in wk4 and the retest in wk9, so hard weeks 1, 2, 3, 5, 6, 7, 8 — enough to
// watch the ramp reach its ×1.3 cap after losing a week. Cuts are written by the
// real accept adapter, so these follow the range shape the app stores.
const CUT_START = '2026-05-04';
const [MON, TUE, THU, FRI, SAT] = [0, 1, 3, 4, 5]; // days after the week's Monday
const cutDay = (week, dow) => addIsoDays(CUT_START, (week - 1) * 7 + dow);
const rampPlan = (focus, extra = {}) => ({
  focus,
  settings: { anchorMode: 'startDate', startDate: CUT_START, cycleWeeks: 16, peakType: 'comp', ...extra }
});
const acceptCut = (plan, iso) => ({
  ...plan,
  settings: { ...plan.settings, ...Monitoring.acceptSettingsPatch({ actionKey: 'early-deload' }, plan.settings, iso) }
});
const saturdayTargets = (plan, weeks) =>
  weeks.map(wk => Program.build(plan, cutDay(wk, SAT)).exercises[0].prescribedTarget.value);

test('[IB-085] an accepted early cut scales the authored template, to the depth of a scheduled deload', () => {
  // wk6 is hard week 5: the ramp sits at its +30% cap, the widest gap between
  // the authored number and the ramped one the cut used to scale (ARC 40 → 25).
  for (const [focus, dow, authored, cut] of [
    ['sport',   SAT, { value: 30, unit: 'min per set' }, 20],
    ['boulder', SAT, { value: 18, unit: 'problems' }, 10],
    ['sport',   THU, { value: 10, unit: 'routes' },    6]
  ]) {
    const plan = acceptCut(rampPlan(focus), cutDay(6, MON));
    const session = Program.build(plan, cutDay(6, dow));
    const climbing = s => s.exercises.find(e => e.kind !== 'hangboard');
    const ex = climbing(session);
    assertEq(ex.prescribedTarget, { value: cut, unit: authored.unit }, `${session.sessionId}: cut target`);
    assertEq(ex.originalTarget, authored, `${session.sessionId}: the struck-through original must be the authored template`);
    assert(!ex.rampedFrom, `${session.sessionId}: a cut exercise must not also be ramped`);
    const deloaded = climbing(Program.build(plan, cutDay(4, dow))); // wk4: scheduled deload
    assertEq(ex.prescribedTarget, deloaded.prescribedTarget, `${session.sessionId}: same depth as a scheduled deload`);
  }
});

test('[IB-085] the Base ramp does not count a forced-cut week — the next hard week delivers the step it missed', () => {
  const hardWeeks = [1, 2, 3, 5, 6];
  assertEq(saturdayTargets(rampPlan('sport'), hardWeeks), [30, 35, 35, 40, 40], 'fixture: ARC with no accepted cut');
  assertEq(saturdayTargets(acceptCut(rampPlan('sport'), cutDay(2, MON)), hardWeeks), [30, 20, 35, 35, 40], 'ARC, wk2 cut');
  assertEq(saturdayTargets(rampPlan('boulder'), hardWeeks), [18, 20, 22, 23, 23], 'fixture: flash pyramid with no accepted cut');
  assertEq(saturdayTargets(acceptCut(rampPlan('boulder'), cutDay(2, MON)), hardWeeks), [18, 10, 20, 22, 23], 'flash pyramid, wk2 cut');

  const pattern = buildPhasePattern(16, 'comp');
  assertEq(hardPhasePos(pattern, 2, new Set([2])), null, 'a cut week has no ramp position');
  assertEq(hardPhasePos(pattern, 3, new Set([2])), 2, 'and is skipped when counting later weeks');
  assertEq(hardPhasePos(pattern, 3), 3, 'callers that pass no cut weeks count as before');
});

test('[IB-085] the cut week carries only the early-cut note, never the ramp note beside it', () => {
  const session = Program.build(acceptCut(rampPlan('sport'), cutDay(2, MON)), cutDay(2, SAT));
  assert(/early volume cut/i.test(session.deloadNote), 'fixture: the forced cut must have fired');
  assertEq(session.notes, [session.deloadNote], 'a session told to cut must not also announce extra volume');
});

test('[IB-085] a mid-week acceptance drops ONE week from the ramp, and its spill-over days are cut from the template', () => {
  // Accepted Friday wk2, so the 7 days run through Thursday wk3.
  const plan = acceptCut(rampPlan('sport'), cutDay(2, FRI));
  const spill = Program.build(plan, cutDay(3, THU));
  assert(/early volume cut/i.test(spill.deloadNote), 'a day inside the accepted range still gets its cut');
  const routes = spill.exercises.find(e => e.kind === 'route');
  assertEq(routes.prescribedTarget, { value: 6, unit: 'routes' }, 'cut from the authored 10, not from a ramped 11 or 12');
  assertEq(routes.originalTarget, { value: 10, unit: 'routes' });
  assertEq(spill.notes, [spill.deloadNote], 'no ramp note on a spill-over day either');

  // wk3 keeps its own place in the count: only the week holding the start date
  // is dropped, so Saturday — past the range — takes the step wk2 never got.
  const after = Program.build(plan, cutDay(3, SAT));
  assert(!after.deloadNote, 'a day past the accepted range is not cut');
  assertEq(after.rampNote, RAMP_NOTE(2), 'wk3 ramps as hard week 2');
  assertEq(saturdayTargets(plan, [1, 2, 3, 5, 6]), [30, 20, 35, 35, 40], 'same sequence as a cut accepted on the Monday');
});

test('[IB-085] a scheduled deload is unchanged, and accepting a cut on one never cuts twice', () => {
  const plan = rampPlan('sport');
  assertEq(saturdayTargets(plan, [3, 4, 5]), [35, 20, 40], 'the jump out of a scheduled deload is pre-existing and stays');
  const onDeload = acceptCut(plan, cutDay(4, MON));
  for (let i = 0; i < 16 * 7; i++) {
    const iso = addIsoDays(CUT_START, i);
    assertEq(Program.build(onDeload, iso), Program.build(plan, iso), `${iso}: the week was already a recovery week`);
  }
});

test('[IB-085] repeat acceptances in one week drop it once; an extended plan re-dates the cut week', () => {
  // The trend can still be firing the next morning, so a second tap is normal.
  const twice = acceptCut(acceptCut(rampPlan('sport'), cutDay(2, MON)), cutDay(2, TUE));
  assertEq(saturdayTargets(twice, [1, 2, 3, 5, 6]), [30, 20, 35, 35, 40], 'two taps in wk2 are still one recovery week');
  const twoWeeks = acceptCut(acceptCut(rampPlan('sport'), cutDay(2, MON)), cutDay(3, MON));
  assertEq(saturdayTargets(twoWeeks, [1, 2, 3, 5, 6]), [30, 20, 20, 35, 35], 'cuts in two weeks each drop their own');

  // ADR-0008: extending the plan by two weeks moves its start past the cut, so
  // the new wk2 must not inherit the old wk2's cut.
  const extended = rampPlan('sport', { scheduleShiftDays: 14 });
  const extendedAfterCut = acceptCut(extended, cutDay(2, MON));
  for (let i = 0; i < 16 * 7; i++) {
    const iso = addIsoDays(CUT_START, 14 + i);
    assertEq(Program.build(extendedAfterCut, iso), Program.build(extended, iso), `${iso}: a cut before the extended start must not touch the plan`);
  }
});

test('[IB-085] Today strikes through the authored target on a cut week and shows no ramp note', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.updatePlan(plan.id, { focus: 'sport' });
  Storage.setPlanSettings(plan.id, acceptCut(rampPlan('sport'), cutDay(6, MON)).settings);
  const saturday = cutDay(6, SAT);
  setSelectedDate(saturday);
  Storage.setDay(saturday, { readiness: { sleep: 4, soreness: 4, fatigue: 4 } }); // Normal, so the cut owns the callout
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const callout = root.querySelector('.callout.deload-target');
    assert(callout && /20 min/.test(callout.textContent), `expected a 20 min cut target, got "${callout?.textContent}"`);
    assertEq(callout.querySelector('s').textContent, '30 min per set', 'the struck-through original is the authored template, not a ramped 40');
    assert(/Early volume cut/.test(root.textContent), 'the early-cut note must render');
    assert(!/Base hard week/.test(root.textContent), 'the contradictory ramp note must be gone');
  } finally { root.remove(); }
});

// ─── KG-B12: Base boulder-Saturday flash pyramid (closes KG-B12) ──────────
// Same fixed anchor 2026-05-04 (Mon), 12-wk comp cycle: base wks1–6 with
// deload wk4 + retest wk6; build wks7–9. Sat main slot per week: wk1
// 2026-05-09, wk2 2026-05-16, wk4 2026-05-30 (deload), wk7 2026-06-20 (build).

test('[KG-B12] Base boulder-Saturday is the flash pyramid; Build boulder-Saturday is still the 4×4 triples', () => {
  const base = Program.prescribeForContext(Program.resolveDate('2026-05-09', '2026-05-04', 12), 'boulder');
  assertEq(base.sessionId, 'sat-flash-pyramid');
  assertEq(base.energySystem, 'Aerobic capacity');
  const pyramid = base.exercises.find(e => e.kind === 'boulder');
  assert(pyramid, 'flash pyramid exercise (kind boulder) missing');
  assertEq(pyramid.prescribedTarget, { value: 18, unit: 'problems' });
  assert(pyramid.rpeRange[0] >= 6 && pyramid.rpeRange[1] <= 7.5, `expected RPE within [6, 7.5], got ${pyramid.rpeRange}`);
  assert(typeof pyramid.howto === 'string' && pyramid.howto.length > 0, 'flash pyramid must carry a how-to');

  const build = Program.prescribeForContext(Program.resolveDate('2026-06-20', '2026-05-04', 12), 'boulder');
  assertEq(build.sessionId, 'sat-boulder-triples', 'Build boulder-Saturday must still be the unchanged 4×4 triples');
  assertEq(build.energySystem, 'Anaerobic capacity');
  const triples = build.exercises.find(e => e.kind === 'circuit');
  // ADR-0016 density guard cuts this week's third near-max day 4 → 2 sets
  // (intensity held). This test's point is that Build still serves the TRIPLES
  // template rather than Base's flash pyramid — unchanged by the cut.
  assertEq(triples.prescribedTarget, { value: 2, unit: 'sets' });
  assertEq(triples.originalTarget, { value: 4, unit: 'sets' }, 'pre-cut template volume');
});

test('[KG-B12] flash pyramid ramps across hard Base weeks (ADR-0009): wk2 hard week 2 → 18 → 20 problems', () => {
  const wk1 = Program.prescribeForContext(Program.resolveDate('2026-05-09', '2026-05-04', 12), 'boulder');
  assertEq(wk1.sessionId, 'sat-flash-pyramid');
  assertEq(wk1.exercises[0].prescribedTarget, { value: 18, unit: 'problems' }, 'hard week 1 = template volume, no ramp');
  assert(!wk1.rampNote, 'no rampNote in hard week 1');

  const wk2 = Program.prescribeForContext(Program.resolveDate('2026-05-16', '2026-05-04', 12), 'boulder');
  assertEq(wk2.sessionId, 'sat-flash-pyramid');
  assertEq(wk2.exercises[0].prescribedTarget, { value: 20, unit: 'problems' }, 'round(18 × 1.1) = 19.8 → 20');
  assertEq(wk2.exercises[0].rampedFrom, { value: 18, unit: 'problems' });
  assertEq(wk2.rampNote, RAMP_NOTE(2));
});

test('[KG-B12] flash pyramid cuts correctly on deload weeks: floor(18 × 0.6) = 10 problems, from the unramped template', () => {
  const ctx = Program.resolveDate('2026-05-30', '2026-05-04', 12); // wk4 Sat, natural (non-retest) deload
  assert(ctx.deload && !ctx.retest, `fixture must be a natural deload week, got deload=${ctx.deload} retest=${ctx.retest}`);
  const sess = Program.prescribeForContext(ctx, 'boulder');
  assertEq(sess.sessionId, 'sat-flash-pyramid');
  const pyramid = sess.exercises.find(e => e.kind === 'boulder');
  assertEq(pyramid.originalTarget, { value: 18, unit: 'problems' }, 'deload must cut the unramped template, not a ramped value');
  assertEq(pyramid.prescribedTarget, { value: 10, unit: 'problems' }, 'floor(18 × 0.6) = 10');
  assert(!pyramid.rampedFrom, 'deload week exercise must not carry a rampedFrom');
  assert(!sess.rampNote, 'deload week must not carry a rampNote');
});

// ─── KG-A13: comp-format Peak Saturday + taper Thursday templates ─────────
// Fixed anchor 2026-05-04 (Mon), 12-wk cycle. Comp peak Sat = wk11
// (2026-07-11), comp taper Thu = wk12 (2026-07-23) — same fixture dates
// used by the [Gym-ready] fixtures test above. Trip/project dates are
// derived from buildPhasePattern(12, 'trip') since taper=2wk shifts Peak
// a week earlier on the calendar than comp's taper=1wk.

test('[KG-A13] comp peakType: Peak Saturday becomes a comp simulation (unseen problems/routes, no beta rehearsal)', () => {
  const ctxBoulder = Program.resolveDate('2026-07-11', '2026-05-04', 12, 'comp');
  assertEq(ctxBoulder.phase, 'peak');
  const boulderSess = Program.prescribeForContext(ctxBoulder, 'boulder');
  assertEq(boulderSess.sessionId, 'sat-comp-sim-boulder');
  const boulderEx = boulderSess.exercises.find(e => e.kind === 'limit-boulder');
  assert(boulderEx, 'comp Peak Saturday must carry a limit-boulder exercise');
  assert(/unseen/i.test(boulderEx.prescribed), 'boulder comp-sim text should mention unseen problems');
  assert(/no beta rehearsal/i.test(boulderEx.prescribed), 'boulder comp-sim text should rule out beta rehearsal');
  assert(boulderEx.prescribedTarget && boulderEx.prescribedTarget.value > 0, 'must carry a concrete prescribedTarget');

  const ctxSport = Program.resolveDate('2026-07-11', '2026-05-04', 12, 'comp');
  const sportSess = Program.prescribeForContext(ctxSport, 'sport');
  assertEq(sportSess.sessionId, 'sat-comp-sim-sport');
  const sportEx = sportSess.exercises.find(e => e.kind === 'route');
  assert(sportEx, 'comp Peak Saturday (sport) must carry a route exercise');
  assert(/unseen/i.test(sportEx.prescribed), 'sport comp-sim text should mention unseen routes');
  assert(/no beta rehearsal/i.test(sportEx.prescribed), 'sport comp-sim text should rule out beta rehearsal');
  assert(sportEx.prescribedTarget && sportEx.prescribedTarget.value > 0, 'must carry a concrete prescribedTarget');
});

test('[KG-A13] comp peakType: taper Thursday becomes a comp-format touch, authored full-volume per the KG-B13 single-cut convention', () => {
  const ctxBoulder = Program.resolveDate('2026-07-23', '2026-05-04', 12, 'comp');
  assertEq(ctxBoulder.phase, 'taper');
  const boulderSess = Program.prescribeForContext(ctxBoulder, 'boulder');
  assertEq(boulderSess.sessionId, 'thu-comp-touch-boulder');
  const boulderEx = boulderSess.exercises.find(e => e.kind === 'boulder');
  assertEq(boulderEx.originalTarget, { value: 6, unit: 'problems' }, 'authored full pre-cut volume');
  assertEq(boulderEx.prescribedTarget, { value: 3, unit: 'problems' }, 'applyTaperVolume single cut: floor(6 × 0.6) = 3');
  assert(boulderSess.taperNote, 'taper session must still carry the taperNote from applyTaperVolume');

  const ctxSport = Program.resolveDate('2026-07-23', '2026-05-04', 12, 'comp');
  const sportSess = Program.prescribeForContext(ctxSport, 'sport');
  assertEq(sportSess.sessionId, 'thu-comp-touch-sport');
  const sportEx = sportSess.exercises.find(e => e.kind === 'route');
  assertEq(sportEx.originalTarget, { value: 4, unit: 'routes' }, 'authored full pre-cut volume');
  assertEq(sportEx.prescribedTarget, { value: 2, unit: 'routes' }, 'applyTaperVolume single cut: floor(4 × 0.6) = 2');
  assert(sportSess.taperNote, 'taper session must still carry the taperNote from applyTaperVolume');
});

test('[KG-A13] trip/project peakType: Peak Saturday and taper Thursday stay byte-for-byte unchanged', () => {
  for (const peakType of ['trip', 'project']) {
    const pattern = buildPhasePattern(12, peakType);
    const peakIdx = pattern.findIndex(w => w.phase === 'peak');
    const taperIdx = pattern.findIndex(w => w.phase === 'taper');
    assert(peakIdx >= 0 && taperIdx >= 0, `fixture: ${peakType} 12-wk cycle must have both a peak and a taper week`);

    const satIso = addIsoDays('2026-05-04', peakIdx * 7 + 5); // Saturday of the first peak week
    const satCtx = Program.resolveDate(satIso, '2026-05-04', 12, peakType);
    assertEq(satCtx.phase, 'peak', `${peakType}: fixture date must resolve to phase peak`);
    const satBoulder = Program.prescribeForContext(satCtx, 'boulder');
    assertEq(satBoulder.sessionId, 'sat-proj-boulder', `${peakType}: boulder Peak Saturday must be unchanged`);
    const satSport = Program.prescribeForContext(satCtx, 'sport');
    assertEq(satSport.sessionId, 'sat-redpoint-peak', `${peakType}: sport Peak Saturday must be unchanged`);

    const thuIso = addIsoDays('2026-05-04', taperIdx * 7 + 3); // Thursday of the first taper week
    const thuCtx = Program.resolveDate(thuIso, '2026-05-04', 12, peakType);
    assertEq(thuCtx.phase, 'taper', `${peakType}: fixture date must resolve to phase taper`);
    const thuBoulder = Program.prescribeForContext(thuCtx, 'boulder');
    assertEq(thuBoulder.sessionId, 'thu-flash', `${peakType}: boulder taper Thursday must be unchanged`);
    const thuSport = Program.prescribeForContext(thuCtx, 'sport');
    assertEq(thuSport.sessionId, 'thu-projects', `${peakType}: sport taper Thursday must be unchanged`);
  }
});

test('[ADR-0009] targetsHit: sets and reps compared against today\'s prescription', () => {
  const ex = { prescribedSets: 2, prescribedReps: 4 };
  assert(Loads.targetsHit(ex, 2, 4), 'sets and reps met → hit');
  assert(Loads.targetsHit(ex, 3, 5), 'exceeding targets → hit');
  assert(!Loads.targetsHit(ex, 1, 4), 'missing a set → not hit');
  assert(!Loads.targetsHit(ex, 2, 3), 'missing reps → not hit');
  assert(Loads.targetsHit(ex, 2, null), 'unknown reps → judged on sets alone');
  assert(!Loads.targetsHit(ex, null, 4), 'unknown sets → never hit');
  assert(!Loads.targetsHit({}, 2, 4), 'no prescribedSets on the exercise → never hit');
});

test('[ADR-0009] in-range RPE + targets hit progresses +2.5% of total load (was: mirror forever)', () => {
  // 70 kg + 6 kg = 76 kg held, so one step is 1.9 kg (IB-086). The range is 2–11 kg.
  const exercise = { kind: 'hangboard', loadPctRange: [0.8, 0.9], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  const hit = Loads.resolveEffective({ exercise, previousActualKg: 6, previousAvgRpe: 8.5, previousActualSets: 2, previousActualReps: 4, daysSincePrevious: 5, benchmarks });
  assertEq(hit.suggestedKg, 8, '6 + 1.9 = 7.9');
  assert(hit.reason.some(r => /targets hit/i.test(r)), 'reason should state the progression');

  const noSets = Loads.resolveEffective({ exercise, previousActualKg: 6, previousAvgRpe: 8.5, daysSincePrevious: 5, benchmarks });
  assertEq(noSets.suggestedKg, 6, 'without set/rep data the old mirror behavior holds');

  const overRpe = Loads.resolveEffective({ exercise, previousActualKg: 6, previousAvgRpe: 9.5, previousActualSets: 2, previousActualReps: 4, daysSincePrevious: 5, benchmarks });
  assertEq(overRpe.suggestedKg, 4, 'RPE above range still backs off, by a full step (6 − 1.9 = 4.1), even with targets hit');
});

test('[ADR-0009] total upward move capped at +5%/session; downward moves never capped', () => {
  const exercise = { kind: 'hangboard', loadPctRange: [0.8, 0.9], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  // RPE below range (×1.05) stacking with Push readiness (×1.05) → raw 22.05, capped to 21
  const stacked = Loads.resolveEffective({ exercise, previousActualKg: 20, previousAvgRpe: 7, daysSincePrevious: 5, readinessMultiplier: 1.05, benchmarks });
  assertEq(stacked.suggestedKg, 21, '20 × min(1.05×1.05, 1.05) = 21');
  assert(stacked.reason.some(r => /capped/i.test(r)), 'reason should mention the cap');
  // Lighter readiness is not capped
  const lighter = Loads.resolveEffective({ exercise, previousActualKg: 20, previousAvgRpe: 8.5, daysSincePrevious: 5, readinessMultiplier: 0.85, benchmarks });
  assertEq(lighter.suggestedKg, 17, '20 × 0.85 = 17, no cap on the way down');
});

// IB-028 (2/2) — this case was the (1/2) BASELINE asserting the BUG (a deload
// week earning +2.5%); it is INVERTED here rather than deleted, so the change of
// intent is visible in the diff instead of a case quietly vanishing.
//
// Fixture geometry (12-wk comp, start 2026-05-04): wk3 Mon and wk4 Mon are both
// `mon-hangboard-base`, so resolveForDay's same-session scan links them. The
// deload cuts wk4's prescribedSets 2 → 1, so wk3's full-volume 2-set actual
// clears the reduced target trivially — which is exactly what used to earn the
// step on the recovery week, and what the hold now suppresses.
// Readiness is seeded to 4s: the default 3s average to 'lighter' (×0.85), which
// would confound the assertion with an unrelated downscale.
test('[IB-028] REGRESSION: a deload week HOLDS the load off the previous full week — no +2.5% step', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 30, pullup1RM: 30 });

  // resolveForDay's continuity match is by exercise INDEX within the sessionId,
  // so seed the previous week's log from the real session shape rather than
  // hardcoding a position — the kg-bearing max hang sits behind the repeaters,
  // and hardcoding index 0 silently produces a midpoint seed instead of a
  // previous-actual seed (which is exactly how this fixture first went green
  // for the wrong reason).
  const prevSession = Program.build(Storage.getActivePlan(), '2026-05-18', Storage.get().benchmarks);
  const kgIdx = prevSession.exercises.findIndex(e => e.loadPctRange);
  assert(kgIdx >= 0, 'fixture: the previous Monday must have a kg-bearing exercise');
  Storage.setDay('2026-05-18', {
    sessionId: prevSession.sessionId,
    exercises: prevSession.exercises.map((e, i) => i === kgIdx
      ? { kind: e.kind, actual: { kg: 12, rpe: 8.5, sets: 2, reps: 3 } }
      : { kind: e.kind })
  });
  Storage.setDay('2026-05-25', { readiness: { sleep: 4, soreness: 4, fatigue: 4 } });

  const ctx = Program.resolveForSettings(Storage.getActivePlan().settings, '2026-05-25');
  assert(ctx.deload && !ctx.retest, 'fixture must be a natural (non-retest) deload week');
  assertEq(ctx.slot, 'mon-main', 'fixture must be the Monday hangboard slot');

  setSelectedDate('2026-05-25');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const m = root.textContent.match(/([\d.]+) kg suggested/);
    assert(m, 'the deload-week hangboard must still render a kg suggestion');
    assertEq(Number(m[1]), 12, 'the deload week must mirror the previous 12kg actual, not step above it');

    // The reasons fold out under the exercise (IB-041, IB-102).
    const trail = [...root.querySelectorAll('[data-load-reason]')].map(d => d.textContent).join(' | ');
    assert(/deload week — progression held/i.test(trail), `the trail must name the deload as the cause (trail: ${trail})`);
    assert(!/targets hit/i.test(trail), 'the targets-hit step must NOT be credited on a recovery week');
    // The whole reason this ticket touched the load chain: never tell an athlete
    // who reported no pain that their pain was amber.
    assert(!/pain/i.test(trail), `no pain was reported, so the trail must not mention pain (trail: ${trail})`);

    // Negative space — the deload's own behaviour must be untouched.
    assert(/deload/i.test(root.textContent), 'the deload note must still be shown to the athlete');
  } finally { root.remove(); }

  // ...and the ~40% volume cut itself must still fire. Asserted here rather than
  // left to the ADR-0003/0004 cases, because "held load" and "cut sets" are the
  // two halves of the deload invariant and this fix touches the first: a change
  // that suppressed progression by neutering the cut would pass everything above.
  const deloadSession = Program.build(Storage.getActivePlan(), '2026-05-25', Storage.get().benchmarks);
  const cut = deloadSession.exercises.find(e => e.loadPctRange);
  assertEq(cut.prescribedSets, 1, 'deload still cuts the max-hang sets (2 → 1)');
  assertEq(cut.originalTarget ?? null, null, 'sets-cut exercises record no originalTarget — that field is for prescribedTarget cuts');
  assert(deloadSession.deloadNote, 'the deload note must still be set on the session');
});

// The other half of the pair: an over-broad trigger that froze progression
// everywhere would still pass the case above. This is what catches it.
test('[IB-028] REGRESSION: an ordinary loading week still earns the +2.5% step', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 30, pullup1RM: 30 });

  // wk2 Mon → wk3 Mon: both hard weeks, same sessionId, so the same continuity
  // scan applies with no deload anywhere in the pair.
  const prevSession = Program.build(Storage.getActivePlan(), '2026-05-11', Storage.get().benchmarks);
  const kgIdx = prevSession.exercises.findIndex(e => e.loadPctRange);
  assert(kgIdx >= 0, 'fixture: the previous Monday must have a kg-bearing exercise');
  Storage.setDay('2026-05-11', {
    sessionId: prevSession.sessionId,
    exercises: prevSession.exercises.map((e, i) => i === kgIdx
      ? { kind: e.kind, actual: { kg: 12, rpe: 8.5, sets: 2, reps: 3 } }
      : { kind: e.kind })
  });
  Storage.setDay('2026-05-18', { readiness: { sleep: 4, soreness: 4, fatigue: 4 } });

  const prevCtx = Program.resolveForSettings(Storage.getActivePlan().settings, '2026-05-11');
  const ctx = Program.resolveForSettings(Storage.getActivePlan().settings, '2026-05-18');
  assert(!prevCtx.deload && !prevCtx.retest, 'fixture: the previous week must be a hard week too');
  assert(!ctx.deload && !ctx.retest, 'fixture: today must be a hard week');

  setSelectedDate('2026-05-18');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const m = root.textContent.match(/([\d.]+) kg suggested/);
    assert(m, 'the loading-week hangboard must render a kg suggestion');
    assert(Number(m[1]) > 12, `a hard week after a targets-hit week must still progress above 12kg (got ${m[1]})`);
    const trail = [...root.querySelectorAll('[data-load-reason]')].map(d => d.textContent).join(' | ');
    assert(/targets hit/i.test(trail), `the progression step must still be credited (trail: ${trail})`);
    assert(!/progression held/i.test(trail), 'nothing should be holding progression on an ordinary loading week');
  } finally { root.remove(); }
});

// Negative space the deload case cannot cover: a recovery week still
// AUTOREGULATES. The grill explicitly rejected freezing the ±5% thermostat on
// deload — a below-range RPE may still nudge upward (capped +5%). Only the
// earned +2.5% progression step is suppressed.
test('[IB-028] REGRESSION: a deload week still autoregulates — below-range RPE can still move the load up', () => {
  const exercise = { kind: 'hangboard', loadPctRange: [0.8, 0.9], rpeRange: [8, 9], prescribedSets: 1, prescribedReps: 3 };
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  const args = { exercise, benchmarks, previousActualKg: 20, previousAvgRpe: 7, previousActualSets: 2, previousActualReps: 3, daysSincePrevious: 7 };
  const held = Loads.resolveEffective({ ...args, holdProgression: 'deload' });
  assertEq(held.suggestedKg, 21, 'RPE below range still earns the ×1.05 thermostat move on a deload week (20 → 21)');
  assert(!held.reason.some(r => /progression held/i.test(r)),
    'the hold line only appears when the targets-hit step was the thing suppressed — the thermostat is a different lever');
  // And the downward direction is likewise untouched.
  const over = Loads.resolveEffective({ ...args, previousAvgRpe: 9.5, holdProgression: 'deload' });
  assertEq(over.suggestedKg, 18, 'RPE above range still backs off on a deload week, by a full step (20 − 2.25 = 17.75)');
});

// ─── IB-056 (ADR-0007 addendum): taper weeks hold the step too ────────────
// The same defect as the deload pair above, in the week it matters most: the
// taper's own note says "intensity held", but its sets are cut, so the week
// before clears the reduced target trivially and used to earn +2.5%.

// Logs `prev` as a Monday with every target hit, then returns what Today shows
// for `iso`: the kg suggestions and load trails, in card order. The previous
// Monday may belong to an earlier cycle, so each date carries its own settings.
// linkedByName: Thursday's hangs find their last load by name, not by session (ADR-0026).
function ib056Today({ prev, iso, settings, today = {}, tapFirst = null, linkedByName = false }) {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 30, pullup1RM: 30 });
  const buildIn = (s, date) => {
    Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', cycleWeeks: 12, ...s });
    return Program.build(Storage.getActivePlan(), date, Storage.get().benchmarks);
  };
  const before = buildIn(prev.settings || settings, prev.iso);
  Storage.setDay(prev.iso, {
    sessionId: before.sessionId,
    exercises: before.exercises.map(e => ({ name: e.name, kind: e.kind, actual: prev.actual[e.kind] || {} }))
  });
  const session = buildIn(settings, iso);
  if (!linkedByName) assertEq(session.sessionId, before.sessionId, 'fixture: both Mondays must be the same session type, or nothing links them');
  // Straight 4s read Normal; the default 3s would add an unrelated ×0.85.
  Storage.setDay(iso, {
    readiness: { sleep: 4, soreness: 4, fatigue: 4, ...today },
    // The "Suggested" button only shows beside a typed load that differs from it.
    ...(tapFirst && { sessionId: session.sessionId, exercises: session.exercises.map(e => ({ kind: e.kind, actual: e.kind === 'hangboard' || e.kind === 'pullup' ? { kg: 1 } : {} })) })
  });

  setSelectedDate(iso);
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    if (tapFirst) root.querySelector(tapFirst).click();
    return {
      session,
      buttons: [...root.querySelectorAll('[data-suggest-btn]')].map(b => Number(b.dataset.suggestKg)),
      kg: [...root.textContent.matchAll(/([\d.]+) kg suggested/g)].map(m => Number(m[1])),
      trails: [...root.querySelectorAll('[data-load-reason]')].map(d => d.textContent)
    };
  } finally { root.remove(); }
}
const IB056_HELD = /taper week — progression held \(ADR-0007\)/;

// 12-wk trip from 2026-05-04: taper is wk11–12, so both Mondays are
// `mon-hangboard-taper` and the second is the last one before the trip.
test('[IB-056] REGRESSION: the last Monday before a trip HOLDS both weighted lifts — no +2.5% step', () => {
  const { session, kg, trails } = ib056Today({
    settings: { startDate: '2026-05-04', peakType: 'trip' },
    prev: { iso: '2026-07-13', actual: { hangboard: { kg: 22, rpe: 8.5, sets: 1, reps: 3 }, pullup: { kg: 18, rpe: 9, sets: 2, reps: 2 } } },
    iso: '2026-07-20'
  });
  assertEq(session.phase, 'taper', 'fixture: wk12 Mon must be a taper Monday');
  assertEq(kg, [22, 18], 'the hang and the pull-ups must both mirror last week, not step up to 22.5 and 18.5');
  assertEq(trails.length, 2, 'fixture: a taper Monday carries two weighted lifts');
  for (const t of trails) {
    assert(IB056_HELD.test(t), `each trail must name the taper as the reason (trail: ${t})`);
    assert(!/targets hit|deload|pain/i.test(t), `no trail may credit the step, or claim a deload or pain (trail: ${t})`);
  }
  // Held load and cut sets are the two halves of a taper: a fix that stopped the
  // step by undoing the cut would pass everything above.
  assert(session.taperNote, 'the taper note must still be set');
  assertEq(session.exercises.find(e => e.kind === 'pullup').prescribedSets, 2, 'the taper must still cut pull-ups 4 → 2 sets');
});

// A comp taper is one week, so nothing in the same cycle matches it, but the
// scan crosses cycles and finds last cycle's taper Monday. Nothing is logged in
// between here, so that is also a twelve-week break, with the most a break can cost.
test('[IB-056] REGRESSION: a comp taper matched to LAST CYCLE\'s taper Monday holds as well', () => {
  const { kg, trails } = ib056Today({
    prev: { iso: '2026-04-27', settings: { startDate: '2026-02-09', peakType: 'comp' }, actual: { hangboard: { kg: 22, rpe: 8.5, sets: 1, reps: 3 } } },
    settings: { startDate: '2026-05-04', peakType: 'comp' },
    iso: '2026-07-20'
  });
  assertEq(kg[0], 13, '22 kg less 10% of the 92 kg held, and no step on top');
  assert(/84 days off: no more than your last load before that, 22kg, less 10% of total load/.test(trails[0]), `fixture: last cycle's Monday must be the match (trail: ${trails[0]})`);
  assert(IB056_HELD.test(trails[0]), `the trail must name the taper (trail: ${trails[0]})`);
});

// The two ways this fix could go too far.
test('[IB-056] Peak still earns the +2.5% step — only the taper holds', () => {
  const { session, kg, trails } = ib056Today({
    settings: { startDate: '2026-05-04', peakType: 'comp' },
    prev: { iso: '2026-07-06', actual: { hangboard: { kg: 24, rpe: 9, sets: 3, reps: 3 } } },
    iso: '2026-07-13'
  });
  assertEq(session.phase, 'peak', 'fixture: wk11 Mon of a comp plan must be Peak');
  assertEq(kg[0], 26, '24 + 2.5% of the 94 kg held = 26.35, stopping at 26, the top of the 22–26 range');
  assert(/targets hit/.test(trails[0]) && !/progression held/.test(trails[0]), `Peak must still be credited with the step (trail: ${trails[0]})`);
});

test('[IB-056] a taper week still autoregulates — an off-target RPE moves the load both ways', () => {
  const settings = { startDate: '2026-05-04', peakType: 'trip' };
  const after = rpe => ib056Today({ settings, prev: { iso: '2026-07-13', actual: { hangboard: { kg: 22, rpe, sets: 1, reps: 3 } } }, iso: '2026-07-20' });
  const easy = after(7.5);
  assertEq(easy.kg[0], 23, 'RPE under the 8.5–9 target still earns the ×1.05 correction (23.1 → 23)');
  assert(!/progression held/.test(easy.trails[0]), 'the hold line belongs to the +2.5% step, which was not in play');
  assertEq(after(9.5).kg[0], 19.5, 'RPE over the target still backs off, by a full step (22 − 2.3 = 19.7)');
});

// IB-086 (ADR-0023), end to end: an ordinary Base week after an on-target one. The
// pull-ups are the stuck case: 2.5% of 6 added kilos rounded to no change, every week.
test('[IB-086] REGRESSION: an on-target Monday moves next Monday\'s hang and pull-ups by a real 2.5%', () => {
  const { session, kg, trails } = ib056Today({
    settings: { startDate: '2026-05-04', peakType: 'comp' },
    prev: { iso: '2026-05-11', actual: { hangboard: { kg: 11, rpe: 8.5, sets: 2, reps: 3 }, pullup: { kg: 6, rpe: 8, sets: 5, reps: 5 } } },
    iso: '2026-05-18'
  });
  assertEq([session.phase, !!session.deloadNote], ['base', false], 'fixture: wk3 Mon must be an ordinary loading week');
  assertEq(kg, [13, 8], '81 kg and 76 kg held, so 2.5% is 2 kg on each (they went to 11.5 and 6)');
  assertEq(trails.length, 2, 'fixture: a Base Monday carries two weighted lifts');
  for (const t of trails) assert(/targets hit → \+2\.5% of total load/.test(t), `the trail must say what the 2.5% is of (trail: ${t})`);
});

test('[IB-181] Today: "Why … kg?" names the missing RPE, under the hang and the pull-ups', () => {
  const after = rpe => ib056Today({
    settings: { startDate: '2026-05-04', peakType: 'comp' },
    prev: { iso: '2026-05-11', actual: { hangboard: { kg: 11, sets: 2, reps: 3, ...rpe }, pullup: { kg: 6, sets: 5, reps: 5, ...rpe } } },
    iso: '2026-05-18'
  });
  const { kg, trails } = after({}), text = /you logged no RPE last time\. Log it to step up/;
  assertEq([kg, trails.map(t => text.test(t))], [[11, 6], [true, true]], trails.join(' | '));
  const logged = after({ rpe: 8 });
  assertEq([logged.kg, logged.trails.map(t => text.test(t))], [[13, 8], [false, false]], logged.trails.join(' | '));
  // The field for the sets shows the plan's number in grey, and only a field that was touched is saved.
  const noSets = after({ rpe: 8, sets: undefined });
  assertEq([noSets.kg, noSets.trails.map(t => /you logged no sets last time\. Log them to step up/.test(t))], [[11, 6], [true, true]], noSets.trails.join(' | '));
});

// The same Monday on the two kinds of day that used to slip past the hold. With a step
// of half a kilo it hardly showed; with a real one the load jumps on a sore finger.
test('[IB-086] REGRESSION: red finger pain and an accepted early cut hold the step on Today', () => {
  const settings = { startDate: '2026-05-04', peakType: 'comp' };
  const prev = { iso: '2026-05-11', actual: { hangboard: { kg: 11, rpe: 8.5, sets: 2, reps: 3 }, pullup: { kg: 6, rpe: 8, sets: 5, reps: 5 } } };
  const on = (today, extra = {}, tapFirst = null) => ib056Today({ settings: { ...settings, ...extra }, prev, iso: '2026-05-18', today, tapFirst });
  assertEq(on({}).kg, [13, 8], 'fixture: with neither, both lifts step up');
  for (const pain of [{ value: 7 }, { value: 2, settledByMorning: false }, { settledByMorning: false }]) {
    const { kg, trails } = on({ pain });
    assertEq(kg, [11, 6], `pain ${JSON.stringify(pain)} must hold both loads`);
    for (const t of trails) assert(/pain red — progression held/.test(t), `the trail must name the pain (trail: ${t})`);
  }
  const cut = on({}, { earlyVolumeCuts: [{ from: '2026-05-14', to: '2026-05-21' }] });
  assert(/Early volume cut/.test(cut.session.deloadNote), 'fixture: the Monday must be inside the accepted cut');
  assertEq(cut.kg, [11, 6], 'a recovery week the athlete asked for must not add load');
  for (const t of cut.trails) assert(/early volume cut — progression held/.test(t), `the trail must name the cut (trail: ${t})`);
  // A readiness tap that stays in the same tier rewrites the buttons without a redraw.
  const sameTier = '[data-pill="sleep"][data-val="4"]';
  assertEq(on({}, {}, sameTier).buttons, [13, 8], 'fixture: the tap leaves an ordinary week as it was');
  assertEq(on({}, { earlyVolumeCuts: [{ from: '2026-05-14', to: '2026-05-21' }] }, sameTier).buttons, [11, 6], 'and must not bring the step back in a cut week');
});

// The second ADR-0009 addendum recorded that nothing in a retest week carried a
// loadPctRange, so the retest hold had nothing to hold. The Thursday hangs (ADR-0026)
// ended that: the case after this one asserts the hold end to end. This one keeps them
// the only weighted exercise there. Another would need the same check.
test('[IB-028] ADR addendum pinned: a retest week\'s only kg-bearing exercise is the Thursday hang, and retest never occurs without deload', () => {
  const benchmarks = { bodyweight: 70, maxHang20mm: 30, pullup1RM: 30 };
  const kgInRetestWeek = [];
  for (const weeks of [8, 12, 16, 24]) {
    for (const peakType of ['comp', 'trip', 'project']) {
      const pattern = buildPhasePattern(weeks, peakType);
      for (const focus of ['hybrid', 'boulder', 'sport']) {
        const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: weeks, peakType }, focus };
        pattern.forEach((w, i) => {
          if (!w.retest) return;
          for (let d = 0; d < 7; d++) {
            const iso = addIsoDays('2026-05-04', i * 7 + d);
            const s = Program.build(plan, iso, benchmarks);
            for (const e of s.exercises || []) {
              if (e.loadPctRange && !(d === 3 && e.kind === 'hangboard')) kgInRetestWeek.push(`${weeks}wk/${peakType}/${focus} ${iso} ${s.sessionId} — ${e.name}`);
            }
          }
        });
      }
    }
  }
  assertEq(kgInRetestWeek, [], 'a second kg-bearing retest-week exercise would be held by a rule nothing checks for it');

  // The other half of the same addendum: `ctx.deload || ctx.retest` is
  // equivalent to `ctx.deload` today, because retest always sets deload too.
  const retestWithoutDeload = [];
  for (const weeks of [8, 9, 10, 12, 14, 16, 20, 24, 28, 32]) {
    for (const peakType of ['comp', 'trip', 'project']) {
      buildPhasePattern(weeks, peakType).forEach((w, i) => {
        if (w.retest && !w.deload) retestWithoutDeload.push(`${weeks}wk/${peakType} wk${i + 1}`);
      });
    }
  }
  assertEq(retestWithoutDeload, [], 'every retest week must also carry the deload flag');
});

test('[IB-009] a retest-week Thursday holds the hang\'s load from the week before', () => {
  const settings = { startDate: '2026-05-04', peakType: 'comp' };
  // wk6 Thu follows wk5's, which hit every target. In hybrid Base the two are different sessions.
  const after = (iso, prevIso) => ib056Today({ settings, prev: { iso: prevIso, actual: { hangboard: { kg: 12, rpe: 8.5, sets: 2, reps: 3 } } }, iso, linkedByName: true });
  const retest = after('2026-06-11', '2026-06-04');
  assertEq([retest.session.exercises[0].prescribedSets, retest.kg], [1, [12]], 'one set, same load');
  assert(/retest week — progression held \(ADR-0009\)/.test(retest.trails[0]), `and it says why (trail: ${retest.trails[0]})`);
  const loading = after('2026-05-14', '2026-05-07'); // wk1 → wk2, an ordinary week
  assert(loading.kg[0] > 12 && /targets hit/.test(loading.trails[0]), `fixture: an ordinary week earns the step (${loading.trails[0]})`);
});

test('[Gym-ready] hangboard and pull-up exercises carry a rest field + a well-formed rpeRange across all phases', () => {
  // Monday, one date per phase, all non-deload/non-retest.
  const mondays = {
    base:  '2026-05-04',
    build: '2026-06-15',
    peak:  '2026-07-06',
    taper: '2026-07-20',
  };
  for (const [phase, iso] of Object.entries(mondays)) {
    const ctx = Program.resolveDate(iso, '2026-05-04', 12);
    assertEq(ctx.phase, phase, `fixture date ${iso} should be ${phase}`);
    const sess = Program.prescribeForContext(ctx, 'hybrid');
    for (const ex of sess.exercises || []) {
      if (ex.kind !== 'hangboard' && ex.kind !== 'pullup') continue;
      assert(typeof ex.rest === 'string' && ex.rest.length > 0, `${phase} ${ex.kind} "${ex.name}" missing a rest field`);
      assert(Array.isArray(ex.rpeRange) && ex.rpeRange.length === 2,
        `${phase} ${ex.kind} "${ex.name}" must carry rpeRange (not a differently-named field), got ${JSON.stringify(ex.rpeRange)}`);
    }
  }
});

test('[Gym-ready] REGRESSION: pull-up rest time and RPE target render in the Today tab', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-18'); // Mon wk3, base (wk1 is the strength test)
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const hangText = root.querySelector('[data-ex="0"] .exercise-prescribe')?.textContent || '';
    assert(/min/.test(hangText), `hangboard exercise-prescribe should mention rest, got "${hangText}"`);

    const pullEx = root.querySelector('[data-ex="2"] .acc-title');
    assert(pullEx && /pull-up/i.test(pullEx.textContent), `expected exercise 2 to be pull-ups, got "${pullEx && pullEx.textContent}"`);
    const pullText = root.querySelector('[data-ex="2"] .exercise-prescribe')?.textContent || '';
    assert(/min between sets/.test(pullText), `pull-up exercise-prescribe missing rest time, got "${pullText}"`);
    assert(/RPE 7–8\.5/.test(pullText), `pull-up exercise-prescribe missing its RPE target, got "${pullText}"`);
  } finally { root.remove(); }
});

test('[Gym-ready] antagonist-block items each specify rest between sets', () => {
  const ctx = Program.resolveDate('2026-05-04', '2026-05-04', 12); // wk1 Mon, base, non-deload
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const block = sess.exercises.find(e => e.kind === 'antagonist-block');
  assert(block, 'Monday session should have an antagonist-block');
  assert(block.items.length >= 4, `expected 4 antagonist items, got ${block.items.length}`);
  for (const item of block.items) {
    assert(/rest/i.test(item.prescribed), `antagonist item "${item.name}" missing rest info: "${item.prescribed}"`);
  }
});

test('[Gym-ready] Core is a standalone Monday exercise, not a buried antagonist-block item', () => {
  const ctx = Program.resolveDate('2026-05-04', '2026-05-04', 12); // wk1 Mon, base, non-deload
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const core = sess.exercises.find(e => e.kind === 'core');
  assert(core, 'Monday session should have a standalone core exercise');
  assert(/rest/i.test(core.prescribed), `core exercise missing rest info: "${core.prescribed}"`);
  const block = sess.exercises.find(e => e.kind === 'antagonist-block');
  assert(!block.items.some(i => /core/i.test(i.name)), 'antagonist-block items should no longer include Core');
});

test('[Gym-ready] Core is phase-shaped: Base = plank/HKR/L-sit, Build+ = tension progression (front lever/HLR-to-toes)', () => {
  const base = Program.prescribeForContext(Program.resolveDate('2026-05-04', '2026-05-04', 12), 'hybrid'); // wk1 Mon, base
  const baseCore = base.exercises.find(e => e.kind === 'core');
  assert(/plank/i.test(baseCore.prescribed), `Base core should include plank, got "${baseCore.prescribed}"`);

  const build = Program.prescribeForContext(Program.resolveDate('2026-06-15', '2026-05-04', 12), 'hybrid'); // wk7 Mon, build, hard week
  const buildCore = build.exercises.find(e => e.kind === 'core');
  assert(/front lever/i.test(buildCore.prescribed), `Build core should include a front-lever progression, got "${buildCore.prescribed}"`);
  assert(!/plank/i.test(buildCore.prescribed), `Build core should not still be the Base plank/HKR/L-sit template, got "${buildCore.prescribed}"`);
});

test('[IB-173] Core asks for more from week to week, but not in a week that cuts the volume', () => {
  const core = (iso, settings, gate) => Program.build(rampPlan('hybrid', { cycleWeeks: 12, ...settings }), iso, null, gate).exercises.find(ex => ex.kind === 'core').prescribed;
  const CLAUSE = ' · increase hold time or reps week to week as each becomes controlled', CUT = ' · Deload: drop ~40% volume';
  const usual = core('2026-06-15'), without = usual.replace(CLAUSE, '');
  assert(usual.endsWith(CLAUSE), usual);
  assertEq(core('2026-06-15', {}, { label: 'lighter' }), usual, 'a Lighter check-in leaves core alone');
  assertEq(core('2026-07-20'), without + CUT.replace('Deload', 'Taper'), 'taper');
  assertEq(core('2026-07-13', { cycleWeeks: 14 }), without + CUT, 'recovery week');
  assertEq(core('2026-06-15', { earlyVolumeCuts: [{ from: '2026-06-15', to: '2026-06-22' }] }), without + CUT, 'accepted early cut');
});

test('[IB-237] the Mondays before the goal cut Core and the press block like the rest of the session', () => {
  // The notes about a cut on Core and on each item of the block.
  const notes = (iso, settings) => {
    const { exercises } = Program.build(rampPlan('hybrid', { cycleWeeks: 12, ...settings }), iso);
    const texts = exercises.flatMap(ex => (ex.kind === 'core' ? [ex.prescribed] : ex.kind === 'antagonist-block' ? ex.items.map(item => item.prescribed) : []));
    return [texts.length, [...new Set(texts.map(text => text.match(/ · (Taper|Deload): drop ~40% volume/g)?.join() ?? ''))]];
  };
  const trip = { peakType: 'trip' }, taper = [6, [' · Taper: drop ~40% volume']];
  assertEq(notes('2026-07-20'), taper, 'the week of a comp');
  assertEq([notes('2026-07-13', trip), notes('2026-07-20', trip)], [taper, taper], 'both weeks before a trip');
  assertEq(notes('2026-07-13'), [6, ['']], 'Peak');
  assertEq(notes('2026-05-25'), [6, [' · Deload: drop ~40% volume']], 'a recovery week');
  assertEq(notes('2026-07-21'), [2, ['']], 'Tuesday has a short block of its own');
});

test('[KG-A7] Tuesday light day carries a short antagonist/shoulder block (2x/week dosing)', () => {
  const ctx = Program.resolveDate('2026-05-05', '2026-05-04', 12); // Tue wk1, base
  assertEq(ctx.slot, 'tue-light');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const block = sess.exercises.find(e => e.kind === 'antagonist-block');
  assert(block, 'Tuesday light-day session should carry an antagonist-block exercise');
  const monCtx = Program.resolveDate('2026-05-04', '2026-05-04', 12); // wk1 Mon, base, hard week
  const monBlock = Program.prescribeForContext(monCtx, 'hybrid').exercises.find(e => e.kind === 'antagonist-block');
  // Compared with Monday's live name, not a copied string: a literal goes stale
  // on a rename and then passes for the wrong reason (IB-024).
  assert(block.name && monBlock.name && block.name !== monBlock.name,
    `Tuesday block should be named distinctly from Monday's "${monBlock.name}", got "${block.name}"`);
  assert(Array.isArray(block.items) && block.items.length >= 1 && block.items.length < monBlock.items.length,
    `Tuesday block should be a shorter ~10-min block than Monday's ${monBlock.items.length}-exercise block, got ${block.items && block.items.length}`);
});

test('[KG-A7] Monday antagonist block is present (not dropped) on a deload week, with a deload note on its items', () => {
  const ctx = Program.resolveDate('2026-05-25', '2026-05-04', 12); // wk4 Mon, base, natural deload (non-retest)
  assert(ctx.deload && !ctx.retest, 'fixture must be a natural (non-retest) deload Monday');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const block = sess.exercises.find(e => e.kind === 'antagonist-block');
  assert(block, 'Monday antagonist block must still be present on a deload week (KG-A7 — never fully dropped)');
  assert(block.items.length >= 1, 'deload-week antagonist block should still have items');
  for (const item of block.items) {
    assert(/deload/i.test(item.prescribed), `deload-week antagonist item "${item.name}" should carry a deload note, got "${item.prescribed}"`);
  }
  // IB-024: the vertical press takes the cut by being a block item — it has no
  // deload logic of its own — and takes it exactly once.
  const pike = block.items.find(i => i.name === 'Pike push-ups');
  assert(pike, `deload-week block should still carry the press, got ${JSON.stringify(block.items.map(i => i.name))}`);
  assertEq(pike.prescribed.match(/Deload: drop ~40% volume/g)?.length, 1, 'the press carries the deload note exactly once');
});

test('[KG-A7] Monday antagonist block is unchanged (full volume, no deload note) on a hard week', () => {
  const ctx = Program.resolveDate('2026-05-04', '2026-05-04', 12); // wk1 Mon, base, hard (non-deload) week
  assert(!ctx.deload, 'fixture must be a hard (non-deload) Monday');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const block = sess.exercises.find(e => e.kind === 'antagonist-block');
  assert(block, 'Monday session should have an antagonist-block on a hard week');
  assertEq(block.name, 'S&C / press & shoulder block', 'Monday block name should be unchanged on a hard week');
  assert(block.items.length >= 4, `Monday block should keep its full item count on a hard week, got ${block.items.length}`);
  for (const item of block.items) {
    assert(!/deload/i.test(item.prescribed), `hard-week antagonist item "${item.name}" should NOT carry a deload note, got "${item.prescribed}"`);
  }
});

// ─── IB-024 / ADR-0018 (KG-B16): a vertical press in the Monday block ─────
// Balanced-development completeness at coaching-consensus strength — not an
// injury-prevention claim. These pin the decision, so a later edit can't
// quietly restore the pull, lose the press, or spread it onto Tuesday.

test('[IB-024] every phase\'s Monday block carries a vertical press, standalone band cactus, and no inverted rows', () => {
  const start = '2026-05-04';
  // One hard-week Monday per phase, all non-deload/non-retest.
  const mondays = { base: '2026-05-04', build: '2026-06-15', peak: '2026-07-06', taper: '2026-07-20' };
  for (const [phase, iso] of Object.entries(mondays)) {
    for (const focus of ['hybrid', 'boulder', 'sport']) {
      const at = `${phase}/${focus}`;
      const plan = { focus, settings: { cycleWeeks: 12, peakType: 'comp', anchorMode: 'startDate', startDate: start } };
      const sess = Program.build(plan, iso);
      assertEq([sess.phase, sess.deload, sess.retest], [phase, false, false], `${at}: fixture must be a hard ${phase} week`);
      const blocks = sess.exercises.filter(e => e.kind === 'antagonist-block');
      assertEq(blocks.length, 1, `${at}: Monday carries exactly one S&C block`);
      const [block] = blocks;
      assertEq(block.name, 'S&C / press & shoulder block', `${at}: display label`);
      // The whole list, in order: the two presses sit together, and the count is
      // five — the spec's "stays four" miscounted, because dropping "Inverted
      // rows" leaves band cactus standing in that slot rather than freeing it.
      assertEq(block.items.map(i => i.name),
        ['Push-ups', 'Pike push-ups', 'Band cactus (external rotation)', 'Wrist extensor curls', "Farmer's carry"],
        `${at}: block items`);
      assert(!block.items.some(i => /inverted row/i.test(i.name + i.prescribed)), `${at}: the redundant pull is gone`);
    }
  }
});

test('[IB-024] pike push-ups prescribe dose, rest, reserve, the serratus cue, and a feet-elevation progression', () => {
  const sess = Program.prescribeForContext(Program.resolveDate('2026-05-04', '2026-05-04', 12), 'hybrid'); // wk1 Mon, base, hard week
  const items = sess.exercises.find(e => e.kind === 'antagonist-block').items;
  const pike = items.find(i => i.name === 'Pike push-ups');
  assert(pike, `expected a "Pike push-ups" item, got ${JSON.stringify(items.map(i => i.name))}`);
  const has = (re, what) => assert(re.test(pike.prescribed), `pike push-ups should state ${what}, got "${pike.prescribed}"`);
  has(/3 × 8–12/, 'sets and reps');
  has(/60–90s rest between sets/, 'rest between sets');
  has(/1–2 reps in reserve/, 'the effort cap');
  has(/reach\/shrug tall at the top \(serratus\)/, 'the scapular cue folded in instead of a separate card');
  has(/progress by elevating the feet toward a wall handstand push-up/, 'the progression path');
  // Shaped like its neighbours: no load band, RPE or target field of its own for
  // the load chain or the numeric volume cuts to act on.
  assertEq(Object.keys(pike), Object.keys(items.find(i => i.name === 'Push-ups')), 'the press is a plain block item');
});

test('[IB-024] Tuesday keeps its prehab-only pair: no press, and band cactus reads the same as Monday\'s', () => {
  const blockOn = iso => Program.prescribeForContext(Program.resolveDate(iso, '2026-05-04', 12), 'hybrid')
    .exercises.find(e => e.kind === 'antagonist-block');
  const mon = blockOn('2026-05-04'), tue = blockOn('2026-05-05'); // wk1, base
  assertEq(tue.name, 'Short antagonist/shoulder block', 'no weekday: a light day in place of a Thursday has it, too (IB-193)');
  assertEq(tue.items.length, 2, 'Tuesday stays the two-item ~10-min subset');
  assert(!tue.items.some(i => /push-up|press/i.test(i.name)), `pressing is Monday-only (ADR-0018 §3), got ${JSON.stringify(tue.items.map(i => i.name))}`);
  const monCactus = mon.items.find(i => /cactus/i.test(i.name));
  const tueCactus = tue.items.find(i => /cactus/i.test(i.name));
  assert(monCactus && tueCactus, 'both days carry the external-rotation prehab');
  assertEq(tueCactus.name, monCactus.name, 'one movement, one name on both days');
  assertEq(monCactus.prescribed, '3 × 10–15 · 60–90s rest between sets', 'Monday keeps its full-block dose');
  assertEq(tueCactus.prescribed, '2 × 12–15 · 45–60s rest between sets', 'Tuesday keeps its lighter dose');
});

test('[Gym-ready] retest max-effort tests specify rest between attempts', () => {
  const ctx = Program.resolveDate('2026-06-08', '2026-05-04', 12); // wk6 Mon, retest
  assert(ctx.deload && ctx.retest, 'fixture must be the retest Monday');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assert(sess.isRetest, 'expected the retest session');
  const hang = sess.exercises.find(e => /max 10s hang/i.test(e.name));
  const pull = sess.exercises.find(e => /1rm weighted pull-up/i.test(e.name));
  assert(hang && /rest between attempts/i.test(hang.prescribed), `hang test missing rest guidance: "${hang && hang.prescribed}"`);
  assert(pull && /rest between attempts/i.test(pull.prescribed), `pull-up test missing rest guidance: "${pull && pull.prescribed}"`);
});

// ─── KG-B10: retest-week deload exemption scoped to Monday only ───────────
// Same fixed anchor 2026-05-04 (Mon), 12-wk comp cycle: base wks1–6 with
// natural deload wk4 + forced retest-deload wk6. wk6 Mon 2026-06-08 (retest),
// Thu 2026-06-11, Sat 2026-06-13. Only Monday runs the non-cuttable retest
// protocol — Thu/Sat must still take the same ~40% volume cut as any other
// deload week.

test('[KG-B10] retest-week Thursday session still gets the deload volume cut', () => {
  const ctx = Program.resolveDate('2026-06-11', '2026-05-04', 12); // wk6 Thu, retest week
  assert(ctx.deload && ctx.retest, `fixture must be the retest week, got deload=${ctx.deload} retest=${ctx.retest}`);
  assertEq(ctx.slot, 'thu-main');
  const sess = Program.prescribeForContext(ctx, 'boulder');
  assertEq(sess.sessionId, 'thu-technique-base');
  const ex = sess.exercises.find(e => e.kind === 'boulder');
  assertEq(ex.originalTarget, { value: 8, unit: 'problems' }, 'deload must record the pre-cut template value');
  assertEq(ex.prescribedTarget, { value: 4, unit: 'problems' }, 'floor(8 × 0.6) = 4');
  assert(sess.deloadNote, 'retest-week Thursday must carry the deload note like any other deload week');
});

test('[KG-B10] retest-week Saturday session still gets the deload volume cut', () => {
  const ctx = Program.resolveDate('2026-06-13', '2026-05-04', 12); // wk6 Sat, retest week
  assert(ctx.deload && ctx.retest, `fixture must be the retest week, got deload=${ctx.deload} retest=${ctx.retest}`);
  assertEq(ctx.slot, 'sat-main');
  const sess = Program.prescribeForContext(ctx, 'boulder');
  assertEq(sess.sessionId, 'sat-flash-pyramid');
  const pyramid = sess.exercises.find(e => e.kind === 'boulder');
  assertEq(pyramid.originalTarget, { value: 18, unit: 'problems' }, 'deload must record the pre-cut template value');
  assertEq(pyramid.prescribedTarget, { value: 10, unit: 'problems' }, 'floor(18 × 0.6) = 10');
  assert(sess.deloadNote, 'retest-week Saturday must carry the deload note like any other deload week');
});

test('[KG-B10] retest-week Monday session remains the unmodified retest template', () => {
  const ctx = Program.resolveDate('2026-06-08', '2026-05-04', 12); // wk6 Mon, retest week
  assert(ctx.deload && ctx.retest, 'fixture must be the retest Monday');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assert(sess.isRetest, 'Monday of a retest week must return the retest session');
  assert(!sess.deloadNote, 'retest Monday is not volume-cuttable — it must not carry a deload note');
});

test('[KG-B10] normal (non-retest) deload-week Thursday is unaffected by the Monday-only scoping', () => {
  const ctx = Program.resolveDate('2026-05-28', '2026-05-04', 12); // wk4 Thu, natural (non-retest) deload
  assert(ctx.deload && !ctx.retest, `fixture must be a natural deload week, got deload=${ctx.deload} retest=${ctx.retest}`);
  const sess = Program.prescribeForContext(ctx, 'boulder');
  assertEq(sess.sessionId, 'thu-technique-base');
  const ex = sess.exercises.find(e => e.kind === 'boulder');
  assertEq(ex.originalTarget, { value: 8, unit: 'problems' });
  assertEq(ex.prescribedTarget, { value: 4, unit: 'problems' });
  assert(sess.deloadNote, 'natural deload Thursday must still carry the deload note (regression guard)');
});

test('[Gym-ready] KG-A9: Tuesday skill drill offers named options with focus details', () => {
  const ctx = Program.resolveDate('2026-05-05', '2026-05-04', 12); // Tue wk1
  assertEq(ctx.slot, 'tue-light');
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  const skill = sess.exercises.find(e => e.kind === 'skill');
  assert(skill, 'Tuesday session should have a skill exercise');
  assert(Array.isArray(skill.drills) && skill.drills.length >= 3, `expected several drill options, got ${skill.drills && skill.drills.length}`);
  for (const d of skill.drills) {
    assert(d.key && d.name && d.focus, `drill missing key/name/focus: ${JSON.stringify(d)}`);
  }
  assert(skill.drills.some(d => /falling/i.test(d.name)), 'expected a falling-practice drill (KG-A9 names this explicitly for the 7b lead goal)');
});

test('[Gym-ready] REGRESSION: picking a skill drill on the Today tab persists the choice and marks it done', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-05'); // Tue wk1
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const pills = root.querySelectorAll('button[data-drill-pill]');
    assert(pills.length >= 3, `expected several drill pills, got ${pills.length}`);

    const flagging = [...pills].find(p => /flagging/i.test(p.textContent));
    assert(flagging, 'expected a Flagging pill');
    flagging.click();

    const back = Storage.getDay('2026-05-05');
    assertEq(back.exercises[1].actual.drill, 'flagging'); // LIGHT_DAY exercises are [mobility, skill]
    assertEq(back.exercises[1].actual.done, true);

    const focusText = root.querySelector('[id^="drill-focus-"]')?.textContent || '';
    assert(/flag/i.test(focusText), `focus panel should update to the Flagging drill's text, got "${focusText}"`);
    const subText = root.querySelector('[data-ex="1"] .acc-sub')?.textContent || '';
    assert(/flagging/i.test(subText), `closed accordion line should show the chosen drill, got "${subText}"`);
  } finally { root.remove(); }
});

test('[Gym-ready] REGRESSION: a freshly-initialized day persists kind/drills so log.js can edit it correctly', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-18'); // Mon wk3, base (wk1 is the strength test)
  const root = document.createElement('div');
  renderToday(root); // touches nothing yet, but mounts the day's default exercise shape via a stepper change below
  document.body.appendChild(root);
  const rpeEl = root.querySelector('#ex-0-rpe');
  rpeEl.value = '8';
  rpeEl.dispatchEvent(new Event('change', { bubbles: true }));
  const day = Storage.getDay('2026-05-18');
  assertEq(day.exercises[0].kind, 'hangboard', 'persisted exercise 0 should carry kind (was previously dropped, breaking log.js editing)');
  root.remove();
});
