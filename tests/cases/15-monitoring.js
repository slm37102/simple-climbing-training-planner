// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { withEveryPain, checkIn } from '../../js/tweak-return.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { GUIDES } from '../../js/views/guides.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── ADR-0014: monitoring signals (closes KG-A4/KG-D6) ────────────────────

test('[ADR-0014] readinessTrendSignal fires on a genuine 7-day-vs-28-day drop, not on a flat trend', () => {
  const asOf = '2026-07-01';
  const days = [];
  for (let offset = 0; offset <= 27; offset++) {
    const iso = addIsoDays(asOf, -offset);
    const score = offset <= 6 ? 2 : 4; // last 7 days low, prior 21 days high
    days.push([iso, { readiness: { sleep: score, soreness: score, fatigue: score } }]);
  }
  const dropping = Monitoring.readinessTrendSignal(days, asOf);
  assert(dropping, 'expected a readiness-trend flag on a genuine drop');
  assertEq(dropping.key, 'readiness-trend');

  const flatDays = days.map(([iso]) => [iso, { readiness: { sleep: 4, soreness: 4, fatigue: 4 } }]);
  assertEq(Monitoring.readinessTrendSignal(flatDays, asOf), null, 'a flat trend must not fire');

  // Half a point below the last four weeks is where it starts, with at least ten check-ins to compare with.
  const signal = (answers, count = 28) => Monitoring.readinessTrendSignal(days.slice(0, count).map(([iso], i) => {
    const [sleep, soreness, fatigue] = i < 7 ? answers(i) : [5, 5, 5];
    return [iso, { readiness: { sleep, soreness, fatigue } }];
  }), asOf);
  assertEq(signal(i => [4, i < 4 ? 4 : 5, 5]), null, '0.4 below');
  assert(signal(() => [4, 4, 4]), '0.75 below');
  assertEq([signal(() => [1, 1, 1], 9), !!signal(() => [1, 1, 1], 10)], [null, true]);
});

test('[ADR-0014] the readiness trend: the last 7 days against the last 28, whole check-ins only, from half a point', () => {
  const asOf = '2026-07-01', all = score => ({ sleep: score, soreness: score, fatigue: score });
  const at = (offset, readiness) => [addIsoDays(asOf, -offset), { readiness: typeof readiness === 'number' ? all(readiness) : readiness }];
  const signal = (...days) => Monitoring.readinessTrendSignal(days, asOf);
  // Four of the last seven days and ten of the last 28 are the least it needs.
  const recent = offset => [0, 1, 2, offset].map(o => at(o, 1)), older = offset => [8, 9, 10, 11, 12, offset].map(o => at(o, 5));
  assertEq([[6, 27], [7, 27], [6, 28]].map(([a, b]) => !!signal(...recent(a), ...older(b))), [true, false, false]);
  for (const skipped of ['sleep', 'soreness', 'fatigue']) {
    assertEq(signal(...recent(6), ...older(27).slice(1), at(13, { ...all(5), [skipped]: undefined })), null, `${skipped} was not answered`);
  }

  const tired = [0, 1, 2, 3, 4].map(o => at(o, 4)), fresh = [8, 9, 10, 11, 12].map(o => at(o, 5));
  assertEq(signal(...tired, ...fresh)?.message, 'Readiness has trended down: 7-day avg 4.0 vs your 28-day baseline 4.5.');
  assertEq(signal(...tired, ...fresh, at(13, 4)), null, 'less than half a point');
});

test('[ADR-0014] readinessTrendSignal returns null with too little history', () => {
  const asOf = '2026-07-01';
  const days = [[asOf, { readiness: { sleep: 1, soreness: 1, fatigue: 1 } }]];
  assertEq(Monitoring.readinessTrendSignal(days, asOf), null);
});

test('[ADR-0014] rpeDriftSignal fires on 2 consecutive load-matched over-RPE hangboard sessions, not when kg increased', () => {
  const asOf = '2026-07-01';
  const days = [
    ['2026-06-20', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 20, rpe: 9.5 } }] }],
    ['2026-06-27', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 20, rpe: 9.5 } }] }],
  ];
  const drift = Monitoring.rpeDriftSignal(days, asOf);
  assert(drift, 'expected an rpe-drift flag');
  assertEq(drift.key, 'rpe-drift');

  const increasedKg = [
    ['2026-06-20', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 20, rpe: 9.5 } }] }],
    ['2026-06-27', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 22, rpe: 9.5 } }] }],
  ];
  assertEq(Monitoring.rpeDriftSignal(increasedKg, asOf), null, 'an increased kg must not read as drift');
  // (IB-149) Kilos that were left grey are the ones that the page showed.
  const grey = days.map(([iso, { exercises: [ex] }]) => [iso, { exercises: [{ ...ex, suggestedKg: ex.actual.kg, actual: { rpe: ex.actual.rpe } }] }]);
  assertEq(Monitoring.rpeDriftSignal(grey, asOf), drift);

  const inRange = [
    ['2026-06-20', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 20, rpe: 8.5 } }] }],
    ['2026-06-27', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 20, rpe: 8.5 } }] }],
  ];
  assertEq(Monitoring.rpeDriftSignal(inRange, asOf), null, 'in-range RPE must not fire');

  const twice = (first, second) => Monitoring.rpeDriftSignal(days.map(([iso, { exercises: [ex] }], i) => [iso, { exercises: [{ ...ex, actual: { kg: 20, rpe: [first, second][i] } }] }]), asOf);
  assert(twice(9.5, 9.5), 'fixture');
  assertEq(twice(8.5, 9.5), null, 'one hard session is not a drift');
  assertEq([twice(9, 9.5), twice(9.5, 9), twice(9, 9)], [null, null, null], 'the top of the target is still on target');

  // It names the lift, and looks back from the day on the page.
  const pulls = days.map(([iso, { exercises: [ex] }]) => [iso, { exercises: [{ ...ex, kind: 'pullup' }] }]), message = list => Monitoring.rpeDriftSignal(list, asOf).message;
  assertEq([days, pulls].map(list => message(list).split(' RPE ')[0]), ['Hangboard', 'Pull-up']);
  assertEq(Monitoring.rpeDriftSignal(days, '2026-06-26'), null, 'the second one came later');
  // Ten days later it still counts, eleven days later no more.
  assertEq(['2026-07-07', '2026-07-08'].map(iso => !!Monitoring.rpeDriftSignal(days, iso)), [true, false]);
  // A max from the day of the first session was not tested since.
  const tested = date => !!Monitoring.rpeDriftSignal(days, asOf, { benchmarks: { maxHang20mm: 20, history: [{ date, maxHang20mm: 20 }] } });
  assertEq(['2026-06-20', '2026-06-21'].map(tested), [true, false]);
});

test('[ADR-0014] Today stores the effort target with a set, so that two hard Mondays in a row bring the advice', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div'));
  try {
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04' });
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, history: [{ date: '2026-06-08', maxHang20mm: 20, pullup1RM: 30 }] });
    const advice = () => root.querySelector('[data-signal-banner="rpeDrift"]');
    for (const monday of ['2026-06-15', '2026-06-22']) withToday(monday, () => {
      renderToday(root);
      assert(!advice());
      for (const [field, value] of [['kg', 10], ['rpe', 10]]) {
        const input = root.querySelector(`#ex-0-${field}`);
        input.value = value;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      renderToday(root);
    });
    assert(advice(), 'on the second one');
  } finally { root.remove(); resetStorage(); }
});

test('[IB-092] RPE drift asks for no max test on a day with pain', () => {
  const days = ['2026-06-22', '2026-06-29'].map(iso => [iso, { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 20, rpe: 9.5 } }] }]);
  const pulls = days.map(([iso, day]) => [iso, { exercises: day.exercises.map(ex => ({ ...ex, kind: 'pullup' })) }]);
  for (const list of [days, pulls]) {
    const drift = (pain, tweakArmed = false) => Monitoring.activeSignals({ days: list, dayLog: pain && { readiness: { pain } }, asOfIso: '2026-07-01', tweakArmed }).rpeDrift;
    for (const pain of [undefined, { value: 0 }, { value: 2, settledByMorning: true }]) assertEq(drift(pain).actionKey, 'confirm-retest', JSON.stringify(pain));
    for (const pain of [{ value: 3 }, { value: 7 }, { settledByMorning: false }]) {
      assertEq(drift(pain).actionKey, 'go-lighter', JSON.stringify(pain));
      assert(/^No max test while it hurts/.test(drift(pain).action), drift(pain).action);
    }
    assertEq(drift({ value: 0 }, true).actionKey, list === days ? 'go-lighter' : 'confirm-retest', 'a finger-tweak return only rules out the hang');
  }
});

// Two hang days a week with a load each (ADR-0026): like is compared with like.
test('[IB-009] RPE drift compares Monday with Monday and Thursday with Thursday', () => {
  const day = (iso, kg, rpe) => [iso, { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg, rpe } }] }];
  const [mon1, thu1, mon2, thu2] = ['2026-06-15', '2026-06-18', '2026-06-22', '2026-06-25'];
  const drift = (...days) => Monitoring.rpeDriftSignal(days, '2026-06-30');
  const hidden = drift(day(mon1, 12, 9.5), day(thu1, 10, 8.5), day(mon2, 12, 9.5));
  assert(hidden, 'an on-target Thursday in between must not hide two Mondays that were too hard');
  assert(/2 Mondays in a row/.test(hidden.message), hidden.message);
  assert(/2 Thursdays in a row/.test(drift(day(mon1, 12, 8.5), day(thu1, 10, 9.5), day(mon2, 12, 8.5), day(thu2, 10, 9.5)).message));
  assertEq(drift(day(mon1, 12, 9.5), day(thu1, 10, 9.5)), null, 'two different loads three days apart are not the same load twice');
  assertEq(drift(day(mon1, 12, 9.5), day(thu1, 10, 9.5), day(mon2, 12.5, 9.5)), null, 'Monday went up: not drift');
  assertEq(drift(day(mon1, 12, 9.5), day(thu1, 10, 9.5), day(mon2, 12, 8.5)), null, 'and back on target clears it');
  // A Base Monday logs two hang lines. One hard Monday used to count as two sessions in a row.
  const twoLines = (iso, kg, rpe) => [iso, { exercises: [day(iso, 0, 9.5)[1].exercises[0], day(iso, kg, rpe)[1].exercises[0]] }];
  assertEq(drift(twoLines(mon1, -8, 9.5)), null, 'one Monday is one session');
  assert(drift(twoLines(mon1, 6, 9.5), twoLines(mon2, 6, 9.5)), 'two are two');
});

test('[IB-240] RPE drift compares an exercise with itself: a Base Monday has repeaters and max hangs', () => {
  const monday = (iso, repeaters, maxHangs) => [iso, { exercises: [['7/3 Repeaters', [7.5, 8.5], 0, repeaters], ['Max hangs (intro)', [8, 9], 4.5, maxHangs]].filter(([,,, rpe]) => rpe).map(([name, rpeRange, kg, rpe]) => ({ name, kind: 'hangboard', rpeRange, actual: { kg, rpe } })) }];
  const drift = (first, second) => Monitoring.rpeDriftSignal([monday('2026-05-11', ...first), monday('2026-05-18', ...second)], '2026-05-19')?.key ?? null;
  assertEq(drift([8, 9.5], [9]), null, 'hard max hangs one week, hard repeaters the next');
  assertEq([drift([9, 8.5], [9, 8.5]), drift([8, 9.5], [8, 9.5])], ['rpe-drift', 'rpe-drift'], 'either of them twice');
  assertEq(drift([9, 8.5], [8, 9.5]), null, 'each of them once');
});

// Two Mondays above target, a week apart.
const hardDay = (iso, { kind = 'hangboard', phase = 'build', kg = 12, ...day } = {}) => [iso, { phase, ...day, exercises: [{ kind, rpeRange: [8, 9], actual: { kg, rpe: 9.5 } }] }];
const hardMondays = more => ['2026-06-15', '2026-06-22'].map(iso => hardDay(iso, more));

test('[IB-158] RPE drift is about now: two weeks in a row, of one phase, with no break and no test since', () => {
  const on = (asOf, days = hardMondays(), history) => Monitoring.activeSignals({ days, benchmarks: { history }, asOfIso: asOf }).rpeDrift;
  assertEq(['2026-06-22', '2026-07-02', '2026-07-03'].map(iso => !!on(iso)), [true, true, false], 'after a break of more than ten days the loads start lower (ADR-0008)');
  assertEq(on('2026-06-30', [hardDay('2026-06-15'), hardDay('2026-06-29')]), null, 'two weeks apart is not two Mondays in a row');
  assertEq(on('2026-06-23', [hardDay('2026-06-15', { phase: 'build', kg: 17.5 }), hardDay('2026-06-22', { phase: 'base', kg: 8.5 })]), null, 'nor are two phases, which have a load each');
  for (const [kind, lift, other] of [['hangboard', 'maxHang20mm', 'pullup1RM'], ['pullup', 'pullup1RM', 'maxHang20mm']]) {
    const tested = (date, which) => !!on('2026-06-24', hardMondays({ kind }), [{ date, [which]: 24, [which === lift ? other : lift]: null }]);
    assertEq([tested('2026-06-23', lift), tested('2026-06-16', lift), tested('2026-06-15', lift), tested('2026-06-23', other)], [false, false, true, true], `${kind}: a test of it since the first of the two`);
    // The result of a micro-retest can only be typed in Profile, which adds no test to the history.
    const typed = (day, which, time = '18:00', asOfIso = '2026-06-24') => {
      const [updatedAt, entered] = [`${asOfIso}T18:00`, `${day}T${time}`].map(at => new Date(at).toISOString());
      return !!Monitoring.activeSignals({ days: hardMondays({ kind }), benchmarks: { maxHang20mm: 24, pullup1RM: 40, history: [], updatedAt, at: { updatedAt, '*': '', [which]: entered } }, asOfIso }).rpeDrift;
    };
    assertEq([typed('2026-06-16', lift), typed('2026-06-15', lift), typed('2026-06-23', other), typed('2026-06-23', 'bodyweight')], [false, true, true, true], `${kind}: typed`);
    assertEq([typed('2026-06-23', lift, '00:30', '2026-06-22'), typed('2026-06-23', lift, '05:00', '2026-06-22')], [false, true], `${kind}: the evening lasts until 4 a.m.`);
  }
});

test('[IB-161] the advice on pain holds on a day without hangs as well', () => {
  const [amber, red] = [{ value: 4 }, { value: 7 }].map(pain => Monitoring.painCheckInSignal(pain));
  assertEq([amber.message, amber.action], ['Pain in the amber zone.', 'Nothing heavier or harder while it hurts']);
  assertEq(red.message, 'Pain above the amber zone (or worse this morning) — suggest skipping finger-loading exercises until it settles. If it is your elbow, skip the pull-ups too.', 'the question is about finger and elbow, so the advice is too (IB-187)');
});

test('[IB-158] the advice to test the max is for a Monday without pain, and not for the taper', () => {
  const ctx = { phase: 'build', slot: 'rest' }, advice = (asOf, days, more) => Monitoring.activeSignals({ days, asOfIso: asOf, ctx, ...more }).rpeDrift;
  for (const [kind, max] of [['hangboard', 'max hang'], ['pullup', 'pull-up max']]) assertEq(advice('2026-06-24', hardMondays({ kind })).action, `Test your ${max} on a Monday, when you are fresh, and enter the result in Profile before adjusting anything`, 'it also shows on rest days, and is no work for one');
  // The finger counts as sore until a check-in without pain, for the loads and for this (ADR-0014).
  const sore = [hardDay('2026-06-15'), hardDay('2026-06-22', { readiness: { pain: { value: 6 } } })], next = pain => ['2026-06-23', { exercises: [], readiness: { pain } }];
  for (const [what, days, key] of [
    ['no answer since', sore, 'go-lighter'],
    ['only "not worse this morning"', [...sore, next({ settledByMorning: true })], 'go-lighter'],
    ['no pain the day after', [...sore, next({ value: 1 })], 'confirm-retest']
  ]) assertEq(advice('2026-06-24', days).actionKey, key, what);
  // A max that was tested since then ends it too, for that lift.
  const testedOn = lift => ({ benchmarks: { history: [{ date: '2026-06-14', maxHang20mm: null, pullup1RM: null, [lift]: 24 }] } }), before = [['2026-06-11', { exercises: [], readiness: { pain: { value: 4 } } }], ...hardMondays()];
  assertEq([undefined, testedOn('pullup1RM'), testedOn('maxHang20mm')].map(more => advice('2026-06-24', before, more).actionKey), ['go-lighter', 'go-lighter', 'confirm-retest']);
  const thatDay = [['2026-06-14', { exercises: [], readiness: { pain: { value: 4 } } }], ...hardMondays()];
  assertEq(advice('2026-06-24', thatDay, testedOn('maxHang20mm')).actionKey, 'go-lighter', 'pain on the day of the test');

  // In the last week before the taper, no Monday for a test is left once this one is over.
  const plan = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, near = 'No max test this close to the end of the plan — go lighter until the RPE is back on target';
  const inWeek = (iso, days = [hardDay(addIsoDays(iso, -9)), hardDay(addIsoDays(iso, -2))]) => advice(iso, days, { ctx: Program.resolveForSettings(plan, iso) }).action;
  const [taperStart] = Program.planDays(plan).filter(iso => Program.resolveForSettings(plan, iso).phase === 'taper'), lastPeak = [-7, -6, -1].map(n => addIsoDays(taperStart, n));
  assertEq([addIsoDays(taperStart, -8), ...lastPeak, taperStart, addIsoDays(taperStart, 2)].map(iso => inWeek(iso) === near), [false, false, true, true, true, true]);
  assertEq(inWeek(lastPeak[0], [hardDay(addIsoDays(lastPeak[0], -7)), hardDay(lastPeak[0])]), near, 'the hangs of that Monday are done');
  // Pain says more than the calendar, because it can end sooner.
  assert(/while it hurts/.test(advice('2026-06-24', sore, { ctx: { phase: 'taper', slot: 'rest' } }).action));
});

test('[IB-158] Today and Log: a max typed into Profile since the hard Mondays ends the warning', () => {
  const root = document.body.appendChild(document.createElement('div'));
  try {
    for (const render of [renderToday, renderLog]) {
      resetStorage();
      Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
      withToday('2026-06-01', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 24, pullup1RM: 30 }));
      for (const [iso, day] of hardMondays()) Storage.setDay(iso, { ...day, sessionId: 'mon-hangboard-build', status: 'completed' });
      const isWarned = () => { withToday('2026-06-24', () => render(root)); return !!root.querySelector('[data-signal-banner="rpeDrift"], [data-log-signal="rpeDrift"]'); };
      const before = isWarned();
      withToday('2026-06-23', () => Storage.setGlobalBenchmarks({ maxHang20mm: 22 }));
      assertEq([before, isWarned()], [true, false], render.name);
    }
  } finally { root.remove(); resetStorage(); }
});

test('[IB-158] Today, the day before a comp: no advice to test a max', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div'));
  try {
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'compDate', startDate: null, compDate: '2026-08-23', cycleWeeks: 12, peakType: 'comp' });
    for (const iso of ['2026-08-10', '2026-08-17']) Storage.setDay(iso, { ...hardDay(iso, { phase: 'taper' })[1], sessionId: 'mon-hangboard-taper', status: 'completed' });
    withToday('2026-08-22', () => renderToday(root));
    assert(/No max test this close to the goal/.test(root.querySelector('[data-signal-banner="rpeDrift"]').textContent) && !/micro-retest/.test(root.textContent));
  } finally { root.remove(); resetStorage(); }
});

test('[ADR-0014] retestTrajectorySignal fires on 2 flat-or-down retests, not on a mixed or improving result', () => {
  const flat = [
    { date: '2026-05-01', maxHang20mm: 20, pullup1RM: 30 },
    { date: '2026-06-08', maxHang20mm: 20, pullup1RM: 30 },
  ];
  const plateau = Monitoring.retestTrajectorySignal(flat);
  assert(plateau, 'expected a retest-plateau flag on two flat retests');
  assertEq(plateau.key, 'retest-plateau');

  const improved = [
    { date: '2026-05-01', maxHang20mm: 20, pullup1RM: 30 },
    { date: '2026-06-08', maxHang20mm: 22, pullup1RM: 30 },
  ];
  assertEq(Monitoring.retestTrajectorySignal(improved), null, 'improvement on either benchmark must not read as a plateau');

  assertEq(Monitoring.retestTrajectorySignal([flat[0]]), null, 'a single retest is not a trajectory');
  const { date, ...undated } = flat[1];
  assertEq([Monitoring.retestTrajectorySignal([flat[0], undated, null]), !!Monitoring.retestTrajectorySignal([null, ...flat, undated])], [null, true], 'an entry without a date is no test');
  assertEq(Monitoring.retestTrajectorySignal([]), null);
});

test('[IB-013] retestTrajectorySignal compares like with like: start tests with start tests, other retests with other retests', () => {
  const start = (date, maxHang20mm, pullup1RM) => ({ date, maxHang20mm, pullup1RM, cycleStart: true });
  const retest = (date, maxHang20mm, pullup1RM) => ({ date, maxHang20mm, pullup1RM });
  const signal = (...history) => Monitoring.retestTrajectorySignal(history);
  const first = start('2026-05-04', 20, 30), endOfBase = retest('2026-06-08', 20, 30);
  assertEq(signal(first, endOfBase), null, 'two flat tests of one cycle are one flat block, not two flat cycles');

  const flatStart = signal(first, retest('2026-06-08', 24, 33), start('2026-08-03', 20, 30));
  assertEq(flatStart?.key, 'retest-plateau');
  assert(/start-of-cycle tests/.test(flatStart.message), flatStart.message);
  const flatRetest = signal(first, endOfBase, start('2026-08-03', 22, 32), retest('2026-09-07', 20, 30));
  assertEq(flatRetest?.key, 'retest-plateau', 'the start test in between does not hide it');
  assert(/last two retests/.test(flatRetest.message), flatRetest.message);

  assertEq(signal(first, endOfBase, start('2026-08-03', 21, 30)), null, 'a better start than last time');
  assertEq(signal(first, endOfBase, start('2026-08-03', null, 31)), null, 'only the lift tested both times is compared');
  assert(signal(first, start('2026-08-03', null, 30)) && signal(start('2026-05-04', null, 30), start('2026-08-03', 20, 30)), 'and a lift tested once hides nothing');
  assertEq(signal(start('2026-05-04', 20, null), start('2026-08-03', null, 30)), null, 'two different lifts');

  // A sore finger can spread one test over two Mondays. Those are not two tests to compare.
  const twoMondays = (hang, pull, again = null) => signal(first, endOfBase, start('2026-07-27', null, pull), start('2026-08-03', hang, again));
  assertEq(twoMondays(23, 34, 34), null, 'both lifts are better than last cycle');
  assertEq([twoMondays(23, 30), twoMondays(20, 34), twoMondays(20, 29, 31)], [null, null, null], 'one is');
  assert(twoMondays(20, 30) && twoMondays(20, 30, 30) && twoMondays(19, 29), 'neither is');
  assertEq(signal(start('2026-07-27', null, 34), start('2026-08-03', 23, 34)), null, 'nothing to compare with yet');
});

test('[IB-132] the Log and Today offer to cut the week only while a cycle runs: after the goal the cut would hit the next one', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div')), plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }); // until 26 July
  const shown = (render, iso, row) => withToday(iso, () => {
    Storage.getActivePlan().days = {};
    for (let i = 0; i < 28; i++) { const v = i < 7 ? 2 : 5; Storage.setDay(addIsoDays(iso, -i), { readiness: { sleep: v, soreness: v, fatigue: v } }); }
    render(root);
    return !!root.querySelector(row);
  });
  try {
    for (const [iso, offered] of [['2026-06-24', true], ['2026-07-29', false], ['2026-08-12', false], ['2026-04-29', false]]) {
      assertEq(shown(renderLog, iso, '[data-log-signal="readinessTrend"]'), offered, `the Log on ${iso}`);
      assertEq(shown(renderToday, iso, '[data-signal-banner="readinessTrend"]'), offered, `Today on ${iso}`);
    }
    Storage.setPlanSettings(plan.id, { startDate: null });
    assert(!shown(renderLog, '2026-06-24', '[data-log-signal="readinessTrend"]'), 'nor without a plan that has a start');
  } finally { root.remove(); resetStorage(); }
});

test('[IB-044] two flat tests are no plateau for who climbed harder since, and the warning says when they did not', () => {
  const [FIRST, SECOND] = ['2026-05-01', '2026-06-08'], flat = [FIRST, SECOND].map(date => ({ date, maxHang20mm: 20, pullup1RM: 30 }));
  const says = (climbs, history = flat) => Monitoring.retestTrajectorySignal(history, climbs)?.message ?? null;
  const tests = (first, second, more) => ({ [SECOND]: second, [FIRST]: first, ...more });
  const plain = says(undefined);
  assertEq(plain, 'Your last two retests show no improvement.');

  for (const [what, ...entries] of [
    ['a harder boulder', { boulder: 'V5' }, { boulder: 'V6' }], ['a harder route', { route: '7a' }, { route: '7a+' }],
    ['V10 is harder than V9', { boulder: 'V9' }, { boulder: 'V10' }], ['6a+ is harder than 6a', { route: '6a' }, { route: '6a+' }],
    ['harder in one of the two', { boulder: 'V6', route: '7a' }, { boulder: 'V5', route: '7b' }],
    ['entered at the test in between', { boulder: 'V5' }, { boulder: 'V5' }, { '2026-05-20': { boulder: 'V6' } }]
  ]) assertEq(says(tests(...entries)), null, what);

  for (const [what, ...entries] of [
    ['the same', { boulder: 'V6' }, { boulder: 'V6' }], ['an easier one', { route: '7a' }, { route: '6c+' }],
    ['harder than at the last test, but not than ever', { boulder: 'V5' }, { boulder: 'V6' }, { '2026-02-01': { boulder: 'V7' } }]
  ]) assertEq(says(tests(...entries)), 'Your last two retests show no improvement, and neither do your hardest climbs.', what);

  for (const [what, ...entries] of [
    ['none before', undefined, { boulder: 'V6' }], ['none since', { boulder: 'V6' }, undefined], ['one taken back', { boulder: 'V6' }, { boulder: null }], ['another discipline', { boulder: 'V6' }, { route: '7a' }]
  ]) assertEq(says(tests(...entries)), plain, `nothing to compare: ${what}`);

  // They only take a warning away. The same grade twice is no plateau: a new one can take months.
  const same = tests({ boulder: 'V6' }, { boulder: 'V6' });
  assertEq([says(same, [flat[0], { ...flat[1], pullup1RM: 31 }]), says(same, [flat[1]]), says(same, [])], [null, null, null]);
});

test('[IB-044] climbs entered in the two weeks after a test belong to it, like a lift that is tested then', () => {
  const says = (tests, climbs) => {
    const history = tests.map(([date, maxHang20mm, pullup1RM, cycleStart]) => ({ date, maxHang20mm, pullup1RM, ...(cycleStart && { cycleStart }) }));
    return /improvement(.*)\./.exec(Monitoring.retestTrajectorySignal(history, climbs)?.message)?.[1] ?? null;
  };
  // V7 was the hardest boulder at the test after the goal, and V5 at the next one.
  const afterGoal = entered => says([['2026-06-08', 22, 32], ['2026-07-28', 24, 34], ['2026-09-07', 24, 34]], { '2026-06-08': { boulder: 'V6' }, [entered]: { boulder: 'V7' }, '2026-09-07': { boulder: 'V5' } });
  assertEq(['2026-07-28', '2026-07-30', '2026-08-10'].map(afterGoal), Array(3).fill(', and neither do your hardest climbs'));
  // In an 8-week cycle the retest can come exactly two weeks after the first test. Its climbs are its own.
  assertEq(says([['2026-05-04', 22, 32, true], ['2026-07-06', 22, 32, true]], { '2026-05-04': { boulder: 'V6' }, '2026-05-18': { boulder: 'V7' }, '2026-07-06': { boulder: 'V6' } }), null);
});

test('[IB-044] Today and the Log give the plateau warning the climbs', () => {
  const today = '2026-06-11', history = ['2026-05-01', '2026-06-08'].map(date => ({ date, maxHang20mm: 20, pullup1RM: 30 }));
  const warnings = climbs => withToday(today, () => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04' });
    Storage.setGlobalBenchmarks({ history, ...climbs });
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      return [[renderToday, '[data-signal-banner="retestPlateau"]'], [renderLog, '[data-log-signal="retestPlateau"]']].map(([render, sel]) => {
        render(root);
        return /show no improvement(.*?)\./.exec(root.querySelector(sel)?.textContent ?? '')?.[1] ?? null;
      });
    } finally { root.remove(); }
  });
  const at = (...grades) => Object.fromEntries(grades.map((grade, i) => [`climbs/${history[i].date}/boulder`, grade]));
  assertEq(warnings({}), ['', '']);
  assertEq(warnings(at('V6', 'V6')), [', and neither do your hardest climbs', ', and neither do your hardest climbs']);
  assertEq(warnings(at('V6', 'V7')), [null, null]);
});

test('[ADR-0014] painCheckInSignal: green/amber/red per the Silbernagel gate, including the worse-next-morning red trigger', () => {
  assertEq(Monitoring.painCheckInSignal(null), null);
  assertEq(Monitoring.painCheckInSignal({ value: 2 }), null, 'green (<3) must not flag');
  const amber = Monitoring.painCheckInSignal({ value: 4 });
  assertEq(amber.key, 'pain-amber');
  const red = Monitoring.painCheckInSignal({ value: 6 });
  assertEq(red.key, 'pain-red');
  const worseMorning = Monitoring.painCheckInSignal({ value: 2, settledByMorning: false });
  assertEq(worseMorning.key, 'pain-red', 'worse-next-morning must trigger red even at green-level pain');
});

test('[IB-096] REGRESSION: "worse this morning" is red without a pain number too', () => {
  assertEq(Monitoring.painCheckInSignal({ settledByMorning: false })?.key, 'pain-red');
  assertEq(Monitoring.painCheckInSignal({ value: null, settledByMorning: false })?.key, 'pain-red');
  for (const pain of [{}, { settledByMorning: true }, { value: null, settledByMorning: true }]) {
    assertEq(Monitoring.painCheckInSignal(pain), null, `${JSON.stringify(pain)} says nothing about pain`);
  }

  // On the page: the tick alone brings the advice up, and unticking takes it away.
  const monday = '2026-05-18';
  withToday(monday, () => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04' });
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      renderToday(root);
      const tick = on => {
        const box = root.querySelector('[data-pain-worse]');
        box.checked = on;
        box.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const banner = () => root.querySelector('[data-signal-banner="painCheckIn"]')?.textContent ?? '';
      assertEq(banner(), '');
      tick(true);
      assertEq(Storage.getDay(monday).readiness.pain, { settledByMorning: false }, 'fixture: no number was tapped');
      assert(/worse this morning/.test(banner()), `the advice must come up, got "${banner()}"`);
      assert(root.querySelector('[data-signal-accept="painCheckIn"]'), 'with the offer to start a finger-tweak return');
      tick(false);
      assertEq(banner(), '');
    } finally { root.remove(); }
  });
});

test('[IB-219] the checklist at the end of a cycle asks for more intervals, not for shorter rests (ADR-0006), and for no more than the sessions do', () => {
  const plan = { focus: 'sport', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, days: {} };
  const exercises = Array.from({ length: 84 }, (_, day) => Program.build(plan, datesAddDays('2026-05-04', day), { bodyweight: 70 }).exercises ?? []).flat();
  const numberIn = (re, text) => re.exec(text)?.[1], most = name => exercises.find(ex => ex.name === name).targetRange[1];
  const line = numberIn(/(60\/60 and 30\/30[^<]*)/, GUIDES['cycle-review'].body);
  assert(/more of them/.test(line) && /Leave the rests as they are/.test(line), line);
  assertEq([/up to (\d+) minutes/, /up to (\d+) sets/].map(re => +numberIn(re, line)), [most('60/60 intervals'), most('30/30 intervals')]);
});

test('[ADR-0014][IB-112] red pain and two flat retests name a guide that the app has, on Today and in the Log', () => {
  const plateau = Monitoring.retestTrajectorySignal([
    { date: '2026-05-01', maxHang20mm: 20, pullup1RM: 30 },
    { date: '2026-06-08', maxHang20mm: 20, pullup1RM: 30 },
  ]);
  assert(GUIDES[plateau.guide] && plateau.guide === 'cycle-review', 'two flat retests');
  for (const tweakArmed of [false, true]) assertEq(Monitoring.painCheckInSignal({ value: 6 }, { tweakArmed }).guide, 'finger-tweak', 'red pain');
  // A sore finger must not read other limits there than the check-in uses.
  const { body } = GUIDES['finger-tweak'], colour = value => Monitoring.painCheckInSignal({ value })?.severity ?? 'clear';
  assertEq([0, 2, 3, 5, 6].map(colour), ['clear', 'clear', 'amber', 'amber', 'red'], 'fixture');
  for (const line of [/<b>0–2:<\/b> carry on/, /<b>3–5:<\/b> hold the load/, /<b>Above 5, or worse the next morning:<\/b> no finger training/]) assert(line.test(body), String(line));
  assert(/20–40% effort/.test(body) && /Add 2–5% a week/.test(body), 'the numbers of docs/return-from-tweak.md');
  assert(/<b>Open hand .*<b>Slow eccentrics.*<b>Back to crimping\.<\/b> Half crimp first\. Full crimp last/s.test(body), 'and its order');

  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: datesToday() });
  Storage.setDay(datesToday(), { readiness: { sleep: 3, soreness: 3, fatigue: 3, pain: { value: 7 } } });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(root.querySelector('[data-signal-banner="painCheckIn"] [data-guide="finger-tweak"]'), 'Today');
    // Only app files are on the site, so a link into docs/ says "Page not found".
    assert(!root.querySelector('a[href*="docs/"]'), 'Today links to nothing that is not there');
    renderLog(root);
    assertEq(root.querySelector('[data-log-signal="painCheckIn"] [data-guide="finger-tweak"]')?.textContent, 'Read the guide', 'Log');
    assert(!root.querySelector('a[href*="docs/"]'), 'nor does the Log');
  } finally { root.remove(); }
});

test('[ADR-0014] amber pain check-in holds the ADR-0009 targets-hit progression (kg mirrors instead of +2.5%)', () => {
  const exercise = { kind: 'hangboard', loadPctRange: [0.87, 0.92], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  const args = { exercise, previousActualKg: 12, previousAvgRpe: 8.5, previousActualSets: 2, previousActualReps: 4, daysSincePrevious: 5, benchmarks };
  const normal = Loads.resolveEffective(args);
  assertEq(normal.suggestedKg, 13, 'sanity: targets hit normally progresses (12 + 2.5% of 82 kg = 14.05, stopping at 13, the top of the range)');
  const held = Loads.resolveEffective({ ...args, holdProgression: true });
  assertEq(held.suggestedKg, 12, 'amber holds the progression — load mirrors');
  assert(held.reason.some(r => /progression held/i.test(r)), 'reason trail must record the hold');
});

// ─── IB-028 (1/2): holdProgression carries its CAUSE ──────────────────────
// The trail line used to hardcode "pain amber". IB-041 made the trail
// user-visible ("Why this load:"), so once deload weeks can hold progression
// too, a hardcoded cause becomes a lie told to the athlete. The flag now
// carries which cause held it; any truthy value still holds.

test('[IB-028] holdProgression accepts a cause, and every cause holds the +2.5% step', () => {
  const exercise = { kind: 'hangboard', loadPctRange: [0.87, 0.92], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  const args = { exercise, previousActualKg: 12, previousAvgRpe: 8.5, previousActualSets: 2, previousActualReps: 4, daysSincePrevious: 5, benchmarks };

  assertEq(Loads.resolveEffective(args).suggestedKg, 13, 'sanity: targets hit normally progresses, here to the top of the range');

  // Recognised causes, a bare boolean, and an unrecognised value all hold.
  for (const cause of ['pain-amber', 'deload', 'retest', 'taper', true, 'not-a-known-cause']) {
    assertEq(Loads.resolveEffective({ ...args, holdProgression: cause }).suggestedKg, 12,
      `holdProgression=${JSON.stringify(cause)} must hold the load at the previous actual`);
  }
  // Falsy values are not a hold.
  for (const cause of [false, null, undefined, '']) {
    assertEq(Loads.resolveEffective({ ...args, holdProgression: cause }).suggestedKg, 13,
      `holdProgression=${JSON.stringify(cause)} must NOT hold the load`);
  }
});

test('[IB-028] the reason trail names the cause, and a non-pain hold never claims pain', () => {
  const exercise = { kind: 'hangboard', loadPctRange: [0.87, 0.92], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  const args = { exercise, previousActualKg: 12, previousAvgRpe: 8.5, previousActualSets: 2, previousActualReps: 4, daysSincePrevious: 5, benchmarks };
  const trail = cause => Loads.resolveEffective({ ...args, holdProgression: cause }).reason.join(' | ');

  // Greppable substring is load-bearing: the ADR-0014 case above matches on it.
  for (const cause of ['pain-amber', 'deload', 'retest', 'taper', true, 'not-a-known-cause']) {
    assert(/progression held/i.test(trail(cause)),
      `holdProgression=${JSON.stringify(cause)} must keep the "progression held" substring`);
  }

  assert(/pain amber/i.test(trail('pain-amber')), 'the pain cause names amber pain');
  assert(/ADR-0014/.test(trail('pain-amber')), 'the pain cause cites its ADR');
  assert(/deload/i.test(trail('deload')), 'the deload cause names the deload week');
  assert(/ADR-0009/.test(trail('deload')), 'the deload cause cites the progression ADR it modifies');
  assert(/retest/i.test(trail('retest')), 'the retest cause names the retest week');
  assert(/taper/i.test(trail('taper')), 'the taper cause names the taper week');
  assert(/ADR-0007/.test(trail('taper')), 'the taper cause cites the taper ADR it enforces');

  // The whole point of this ticket: IB-041 renders this trail to the athlete.
  for (const cause of ['deload', 'retest', 'taper', true, 'not-a-known-cause']) {
    assert(!/pain/i.test(trail(cause)),
      `holdProgression=${JSON.stringify(cause)} must NOT claim pain — the athlete reported none`);
  }
});

// ─── IB-064 (ADR-0019): a hold also clamps the readiness Push ─────────────
// Two REWARD levers can raise a load: the +2.5% targets-hit step (above) and
// the readiness Push (×1.05). Only the first used to respect the hold, so
// sleeping well on a deload week, or on a day the athlete logged amber finger
// pain, still added 5%. The ±5% RPE thermostat is CORRECTIVE, not a reward, and
// deliberately keeps running on every kind of hold.

// The ADR's own trace: a Base deload Monday (sets already cut 2 → 1), 20 kg at
// an in-range RPE last time, all targets hit.
const IB064_ARGS = {
  exercise: { kind: 'hangboard', loadPctRange: [0.80, 0.85], rpeRange: [8, 9], prescribedSets: 1, prescribedReps: 3 },
  benchmarks: { maxHang20mm: 30, bodyweight: 70 },
  previousActualKg: 20, previousAvgRpe: 8.5, previousActualSets: 2, previousActualReps: 3, daysSincePrevious: 7
};
const IB064_PUSH = () => Loads.computeReadinessMultiplier({ sleep: 5, soreness: 5, fatigue: 4 });

test('[IB-064] REGRESSION: every kind of hold clamps a readiness Push, and one cause-neutral line says so', () => {
  const push = IB064_PUSH();
  assertEq([push.key, push.multiplier], ['push', 1.05], 'fixture: 5/5/4 must read as a Push');

  const pushLines = new Set();
  for (const cause of ['pain-amber', 'deload', 'retest', 'taper', true, 'not-a-known-cause']) {
    const held = Loads.resolveEffective({ ...IB064_ARGS, readinessMultiplier: push.multiplier, holdProgression: cause });
    assertEq(held.suggestedKg, 20, `holdProgression=${JSON.stringify(cause)} must hold 20 kg through a Push, not add 5%`);
    const lines = held.reason.filter(r => /Push held/.test(r));
    assertEq(lines.length, 1, `holdProgression=${JSON.stringify(cause)} must explain the held Push exactly once (trail: ${held.reason.join(' | ')})`);
    pushLines.add(lines[0]);
    assert(!held.reason.some(r => /^readiness ×/.test(r)), 'a multiplier that was not applied must not be listed as if it was');
    assert(!held.reason.some(r => /capped at \+5%/.test(r)), 'nothing moved up, so the +5% cap has nothing to report');
  }
  // The same line shows on a deload, a taper and a sore-finger day in a normal
  // week, so naming any one of them would be wrong on the others.
  assertEq(pushLines.size, 1, 'the Push line must not vary with the cause');
  assert(!/deload|retest|taper|recovery|week|pain/i.test([...pushLines][0]), `the Push line must not claim a cause (got "${[...pushLines][0]}")`);
});

test('[IB-064] a hold blocks only the Push: Lighter, rest and the RPE correction all still apply', () => {
  const run = extra => Loads.resolveEffective({ ...IB064_ARGS, holdProgression: 'deload', ...extra });
  const noPushLine = (r, what) => assert(!r.reason.some(l => /Push held/.test(l)), `${what}: no Push was clamped, so none may be reported`);

  const lighter = run({ readinessMultiplier: 0.85 });
  assertEq(lighter.suggestedKg, 17, 'Lighter still lightens a held load (20 × 0.85)');
  assert(lighter.reason.includes('readiness ×0.85'), 'the Lighter step is still reported as applied');
  noPushLine(lighter, 'Lighter');

  const rest = run({ readinessMultiplier: 0 });
  assertEq([rest.restSuggested, rest.suggestedKg], [true, null], 'a rest-level check-in still suggests rest on a hold week');

  const normal = run({ readinessMultiplier: 1.0 });
  assertEq(normal.suggestedKg, 20, 'Normal readiness is unchanged');
  noPushLine(normal, 'Normal');

  // Corrective, not a reward: a below-range RPE means the last load was too
  // light for the band, so the thermostat walks it back up, Push or no Push.
  const push = IB064_PUSH().multiplier;
  assertEq(run({ previousAvgRpe: 7 }).suggestedKg, 21, 'a below-range RPE still earns ×1.05 on a hold');
  assertEq(run({ previousAvgRpe: 7, readinessMultiplier: push }).suggestedKg, 21, 'the correction alone moves it to 21; the Push adds nothing on top');
  assertEq(run({ previousAvgRpe: 9.5, readinessMultiplier: push }).suggestedKg, 18, 'an above-range RPE still backs off a full step (20 − 2.25) and a Push cannot cancel that');
});

test('[IB-064] with no hold, a Push still adds 5%', () => {
  const pushed = Loads.resolveEffective({ ...IB064_ARGS, readinessMultiplier: IB064_PUSH().multiplier });
  assertEq(pushed.suggestedKg, 21, '20 kg with targets hit and a Push still lands on the +5% session cap');
  assert(pushed.reason.includes('readiness ×1.05'), 'the applied Push is still reported');
  assert(!pushed.reason.some(r => /Push held/.test(r)), 'nothing was held');
});

test('[IB-064] a hold clamps the Push on a first-ever session too, where no +5% cap applies', () => {
  // With no previous actual the seed is the range midpoint (12.5 for 10–15) and
  // the per-session cap is skipped, so the clamp is the only thing in the way.
  const first = { exercise: IB064_ARGS.exercise, benchmarks: IB064_ARGS.benchmarks, readinessMultiplier: IB064_PUSH().multiplier };
  assertEq(Loads.resolveEffective(first).suggestedKg, 13, 'fixture: an unheld Push lifts the 12.5 kg midpoint to 13');
  assertEq(Loads.resolveEffective({ ...first, holdProgression: 'deload' }).suggestedKg, 12.5, 'a held Push leaves the midpoint alone');
});

// The case the ADR calls worst, end to end through the real chain: finger pain
// and general wellness are separate check-ins, so "sore finger, slept great" is
// an ordinary morning. Wk3 is a normal loading week, so pain is the only hold.
test('[IB-064] REGRESSION: amber finger pain plus a great check-in no longer adds 5% finger load', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 30, pullup1RM: 30 });
  const build = iso => Program.build(Storage.getActivePlan(), iso, Storage.get().benchmarks);

  const prev = build('2026-05-11');
  const kgIdx = prev.exercises.findIndex(e => e.loadPctRange);
  Storage.setDay('2026-05-11', {
    sessionId: prev.sessionId,
    exercises: prev.exercises.map((e, i) => i === kgIdx
      ? { kind: e.kind, actual: { kg: 20, rpe: 8.5, sets: 2, reps: 3 } }
      : { kind: e.kind })
  });

  const today = '2026-05-18';
  const session = build(today);
  const ctx = Program.resolveForSettings(Storage.getActivePlan().settings, today);
  assert(!ctx.deload && !ctx.retest, 'fixture: wk3 must be an ordinary loading week');
  const suggest = readiness => Loads.resolveForDay({
    exercise: session.exercises[kgIdx], exerciseIndex: kgIdx, sessionId: session.sessionId, dateISO: today,
    days: Storage.listDays(), benchmarks: Storage.get().benchmarks,
    readinessMultiplier: Loads.computeReadinessMultiplier(readiness).multiplier,
    holdProgression: Loads.holdProgressionFor({ ctx, dayLog: { readiness } })
  });

  const great = { sleep: 5, soreness: 5, fatigue: 4 };
  assertEq(suggest(great).suggestedKg, 21, 'fixture: the same check-in with no pain is a real Push (20 → 21)');

  const sore = suggest({ ...great, pain: { value: 4, settledByMorning: true } });
  assertEq(sore.suggestedKg, 20, 'amber finger pain must hold the load at 20 kg however well the athlete slept');
  assert(sore.reason.some(r => /pain amber — progression held/.test(r)), 'the trail still names the pain as the reason for the hold');
  assert(sore.reason.some(r => /Push held/.test(r)), 'and says what happened to the Push');

  const soreAndTired = suggest({ sleep: 3, soreness: 3, fatigue: 3, pain: { value: 4, settledByMorning: true } });
  assertEq(soreAndTired.suggestedKg, 17, 'a sore finger on a poor morning can still go lighter');
});

test('[IB-064] REGRESSION: Today shows a held load, and why, on a deload Monday the athlete feels great', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 30, pullup1RM: 30 });
  const prev = Program.build(Storage.getActivePlan(), '2026-05-18', Storage.get().benchmarks);
  Storage.setDay('2026-05-18', {
    sessionId: prev.sessionId,
    exercises: prev.exercises.map(e => e.loadPctRange
      ? { kind: e.kind, actual: { kg: 20, rpe: 8.5, sets: 2, reps: 3 } }
      : { kind: e.kind })
  });
  // A logged kg that differs from the suggestion is what makes Today render the
  // "Suggested: … kg" button, which the readiness pills below update live.
  Storage.setDay('2026-05-25', {
    readiness: { sleep: 5, soreness: 5, fatigue: 4 },
    exercises: prev.exercises.map(e => ({ kind: e.kind, actual: e.loadPctRange ? { kg: 15 } : {} }))
  });
  assert(Program.resolveForSettings(Storage.getActivePlan().settings, '2026-05-25').deload, 'fixture: wk4 Mon must be a deload');

  setSelectedDate('2026-05-25');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    // Looked up each time: a tap that changes the tier redraws the page (IB-058).
    const btn = () => root.querySelector('[data-suggest-btn]');
    assert(btn(), 'fixture: a differing logged kg must render the suggestion button');
    assertEq(btn().dataset.suggestKg, '20', 'a Push must not lift a deload Monday above last week');
    const trail = [...root.querySelectorAll('[data-load-reason]')].map(d => d.textContent)[0] || '';
    assert(/deload week — progression held/.test(trail), `the trail must account for the held step (trail: ${trail})`);
    assert(/Push held/.test(trail), `the trail must account for the held Push too (trail: ${trail})`);

    // The live path: a check-in must not lift the held load either.
    root.querySelector('button.pill[data-pill="fatigue"][data-val="5"]').click();
    assertEq(btn().dataset.suggestKg, '20', 'tapping up to 5/5/5 must not lift the held load either');
    root.querySelector('button.pill[data-pill="sleep"][data-val="1"]').click();
    root.querySelector('button.pill[data-pill="fatigue"][data-val="3"]').click();
    assertEq(btn().dataset.suggestKg, '17', 'tapping down to a Lighter check-in must still lighten it');
  } finally { root.remove(); }
});

// ─── IB-028 (2/2): the hold rule itself ───────────────────────────────────
// One domain predicate owns "is progression held for this day, and why".
// Previously the condition lived inline at both Today call sites, where it
// could only be exercised by mounting the view (the IB-032 problem).

test('[IB-028] REGRESSION: holdProgressionFor returns a cause per hold condition, and falsy on an ordinary week', () => {
  const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' };
  const loading = Program.resolveForSettings(settings, '2026-05-18'); // wk3 Mon — hard week
  const deload  = Program.resolveForSettings(settings, '2026-05-25'); // wk4 Mon — natural deload
  const retest  = Program.resolveForSettings(settings, '2026-06-08'); // wk6 Mon — forced retest-deload
  assert(!loading.deload && !loading.retest, 'fixture: wk3 must be a hard week');
  assert(deload.deload && !deload.retest, 'fixture: wk4 must be a natural (non-retest) deload');
  assert(retest.retest && retest.deload, 'fixture: wk6 must be the forced retest-deload week');

  // Amber = pain 3–5 that settled by morning (Silbernagel model, monitoring.js).
  const amber = { readiness: { pain: { value: 4, settledByMorning: true } } };
  assertEq(Monitoring.painCheckInSignal(amber.readiness.pain)?.severity, 'amber', 'fixture: this pain shape must read amber');
  const green = { readiness: { pain: { value: 1, settledByMorning: true } } };
  assertEq(Monitoring.painCheckInSignal(green.readiness.pain), null, 'fixture: green pain raises no signal');

  assert(!Loads.holdProgressionFor({ ctx: loading, dayLog: {} }), 'ordinary loading week, no pain → no hold');
  assert(!Loads.holdProgressionFor({ ctx: loading, dayLog: green }), 'green pain is not a hold');
  assertEq(Loads.holdProgressionFor({ ctx: deload, dayLog: {} }), 'deload');
  assertEq(Loads.holdProgressionFor({ ctx: retest, dayLog: {} }), 'retest', 'retest is the more specific fact on a retest-deload week');
  assertEq(Loads.holdProgressionFor({ ctx: loading, dayLog: amber }), 'pain-amber');

  // IB-086: red pain fell through to "no hold", so 7/10 stepped up where 4/10 did not.
  for (const pain of [{ value: 7 }, { value: 2, settledByMorning: false }, { settledByMorning: false }]) {
    assertEq(Loads.holdProgressionFor({ ctx: loading, dayLog: { readiness: { pain } } }), 'pain-red', JSON.stringify(pain));
  }
  // An accepted early cut makes the week a recovery week (ADR-0022), which the calendar can't see.
  const cut = { ...settings, earlyVolumeCuts: [{ from: '2026-05-14', to: '2026-05-21' }] };
  const holdOn = (s, iso) => Loads.holdProgressionFor({ ctx: Program.resolveForSettings(s, iso), dayLog: {}, session: Program.build({ settings: s, focus: 'hybrid' }, iso) });
  assertEq(holdOn(cut, '2026-05-18'), 'early-cut');
  assertEq(holdOn(settings, '2026-05-18'), null, 'the same Monday without the cut');
  assertEq(holdOn(settings, '2026-05-25'), 'deload', 'a calendar deload keeps its own name');
  assertEq(holdOn(settings, '2026-07-20'), 'taper', 'and so does a taper');
});

test('[IB-028] REGRESSION: holdProgressionFor precedence — pain outranks the week, and every cause it returns is one the trail names', () => {
  const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' };
  const deload = Program.resolveForSettings(settings, '2026-05-25');
  const retest = Program.resolveForSettings(settings, '2026-06-08');
  const amber = { readiness: { pain: { value: 4, settledByMorning: true } } };

  // Pain is the safety signal — it wins outright, so the athlete is told the
  // thing that matters most rather than "deload week".
  assertEq(Loads.holdProgressionFor({ ctx: deload, dayLog: amber }), 'pain-amber', 'pain outranks deload');
  assertEq(Loads.holdProgressionFor({ ctx: retest, dayLog: amber }), 'pain-amber', 'pain outranks retest');
  const red = { readiness: { pain: { value: 7 } } };
  assertEq(Loads.holdProgressionFor({ ctx: deload, dayLog: red }), 'pain-red', 'and so does red pain');

  // Null-safety: an out-of-cycle or missing ctx must not throw.
  assert(!Loads.holdProgressionFor({ ctx: null, dayLog: null }), 'null ctx and dayLog → no hold, no throw');
  assert(!Loads.holdProgressionFor({}), 'absent inputs → no hold, no throw');
  assert(!Loads.holdProgressionFor({ ctx: undefined, dayLog: undefined }), 'undefined inputs → no hold, no throw');

  // Round-trip against the reason table: an unrecognised cause silently
  // degrades to the neutral line (by design), so a typo would NOT fail loudly
  // anywhere else. This is the case that would catch it — assert the literal
  // line each cause must produce, which also pins the wording the athlete sees.
  const exercise = { kind: 'hangboard', loadPctRange: [0.87, 0.92], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
  const args = { exercise, benchmarks: { maxHang20mm: 20, bodyweight: 70 }, previousActualKg: 12, previousAvgRpe: 8.5, previousActualSets: 2, previousActualReps: 4, daysSincePrevious: 5 };
  const EXPECTED_LINE = {
    'pain-red': 'pain red — progression held (ADR-0014)',
    'pain-amber': 'pain amber — progression held (ADR-0014)',
    deload: 'deload week — progression held (ADR-0009)',
    retest: 'retest week — progression held (ADR-0009)',
    taper: 'taper week — progression held (ADR-0007)',
    'early-cut': 'early volume cut — progression held (ADR-0022)'
  };
  for (const [cause, line] of Object.entries(EXPECTED_LINE)) {
    const reason = Loads.resolveEffective({ ...args, holdProgression: cause }).reason;
    assert(reason.includes(line),
      `cause '${cause}' must produce exactly "${line}", not the cause-neutral fallback (got: ${reason.join(' | ')})`);
  }
  // Every cause the predicate can return must have such a line — otherwise a
  // new cause would silently render as the vague fallback. (`settings` and the
  // deload/retest contexts are already in scope from the top of this case.)
  const causes = new Set([
    Loads.holdProgressionFor({ ctx: deload, dayLog: {} }),
    Loads.holdProgressionFor({ ctx: retest, dayLog: {} }),
    Loads.holdProgressionFor({ ctx: Program.resolveForSettings(settings, '2026-07-20'), dayLog: {} }), // wk12 Mon — taper
    Loads.holdProgressionFor({ ctx: Program.resolveForSettings(settings, '2026-05-18'), dayLog: amber }),
    Loads.holdProgressionFor({ ctx: deload, dayLog: red }),
    Loads.holdProgressionFor({ session: { deloadNote: 'cut' } })
  ]);
  for (const c of causes) {
    assert(EXPECTED_LINE[c], `holdProgressionFor returned cause '${c}' with no named trail line — it would render as the vague fallback`);
  }
});

// ─── IB-056 (ADR-0007 addendum): a taper is a hold as well ────────────────
// buildPhasePattern leaves deload and retest false on taper weeks, so neither
// check above ever saw one. The end-to-end cases sit beside the IB-028 pair in
// 07-progression-templates.js.
test('[IB-056] REGRESSION: holdProgressionFor holds every taper week of every plan shape, and no Peak week that is not a retest', () => {
  const seen = { taper: 0, peak: 0 };
  for (let cycleWeeks = MIN_CYCLE_WEEKS; cycleWeeks <= MAX_CYCLE_WEEKS; cycleWeeks++) {
    for (const peakType of ['comp', 'trip', 'project']) {
      const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks, peakType };
      buildPhasePattern(cycleWeeks, peakType).forEach(({ phase, retest }, i) => {
        if (!(phase in seen)) return;
        seen[phase]++;
        const ctx = Program.resolveForSettings(settings, addIsoDays('2026-05-04', i * 7));
        assertEq(Loads.holdProgressionFor({ ctx, dayLog: {} }), phase === 'taper' ? 'taper' : retest ? 'retest' : null, `${cycleWeeks}wk ${peakType}, wk${i + 1} (${phase})`);
      });
    }
  }
  assert(seen.taper > 0 && seen.peak > 0, 'fixture: the sweep must reach both phases');

  const lastMonday = Program.resolveForSettings({ anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'trip' }, '2026-07-20');
  const amber = { readiness: { pain: { value: 4, settledByMorning: true } } };
  assertEq(Loads.holdProgressionFor({ ctx: lastMonday, dayLog: amber }), 'pain-amber', 'a sore finger still outranks the calendar');
});

test('[Standards] computeReadinessMultiplier exposes a stable key tier alongside the display label', () => {
  assertEq(Loads.computeReadinessMultiplier({ sleep: 5, soreness: 5, fatigue: 5 }).key, 'push');
  assertEq(Loads.computeReadinessMultiplier({ sleep: 4, soreness: 4, fatigue: 4 }).key, 'normal');
  assertEq(Loads.computeReadinessMultiplier({ sleep: 3, soreness: 3, fatigue: 3 }).key, 'lighter');
  assertEq(Loads.computeReadinessMultiplier({ sleep: 1, soreness: 1, fatigue: 1 }).key, 'rest');
  assertEq(Loads.computeReadinessMultiplier(null).key, 'normal');
});

test('[ADR-0014] computeSignals aggregates all four independently', () => {
  const result = Monitoring.computeSignals({ days: [], benchmarks: null, todayPain: { value: 6 }, asOfIso: '2026-07-01' });
  assertEq(result.readinessTrend, null);
  assertEq(result.rpeDrift, null);
  assertEq(result.retestPlateau, null);
  assert(result.painCheckIn && result.painCheckIn.key === 'pain-red');
});

test('[ADR-0014] schema v6 migration: globalBenchmarks.history is backfilled and idempotent', () => {
  resetStorage();
  Storage.importJson(JSON.stringify({
    version: 5, activePlanId: 'p1',
    plans: { p1: { id: 'p1', name: 'Plan 1', focus: 'hybrid', color: '#4f8cff', archived: false, createdAt: '2026-01-01', settings: {}, benchmarks: { history: [] }, days: {}, updatedAt: '2026-01-01T00:00:00.000Z' } },
    globalSettings: {},
    globalBenchmarks: { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }
  }));
  assert(Array.isArray(Storage.get().benchmarks.history), 'v5→v6 migration must backfill globalBenchmarks.history as an array');
  assertEq(Storage.raw().version, 6);

  // Re-importing an already-v6 state must not throw or duplicate anything.
  const exported = Storage.exportJson();
  Storage.importJson(exported);
  assertEq(Storage.raw().version, 6);
  assert(Array.isArray(Storage.get().benchmarks.history));
});

test('[ADR-0014] Storage.saveRetestBenchmarks appends to history instead of overwriting', () => {
  resetStorage();
  Storage.saveRetestBenchmarks({ bodyweight: 70, maxHang20mm: 18, pullup1RM: 28 }, '2026-05-01');
  Storage.saveRetestBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }, '2026-06-08');
  const { benchmarks } = Storage.get();
  assertEq(benchmarks.maxHang20mm, 20, 'current values reflect the latest save');
  assertEq(benchmarks.history.length, 2, 'both retests must be recorded, not overwritten');
  assertEq(benchmarks.history[0], { date: '2026-05-01', maxHang20mm: 18, pullup1RM: 28 });
  assertEq(benchmarks.history[1], { date: '2026-06-08', maxHang20mm: 20, pullup1RM: 30 });
});

test('[ADR-0014] mergeRemote round-trips globalBenchmarks.history (scalars LWW, history unioned)', () => {
  resetStorage();
  Storage.saveRetestBenchmarks({ bodyweight: 70, maxHang20mm: 18, pullup1RM: 28 }, '2026-05-01');
  const remoteTs = new Date(Date.now() + 60000).toISOString();
  const remote = {
    version: 6, activePlanId: Storage.activeId(),
    plans: {},
    globalSettings: {},
    globalBenchmarks: {
      bodyweight: 70, maxHang20mm: 22, pullup1RM: 32,
      history: [{ date: '2026-05-01', maxHang20mm: 18, pullup1RM: 28 }, { date: '2026-06-15', maxHang20mm: 22, pullup1RM: 32 }],
      updatedAt: remoteTs
    }
  };
  Storage.mergeRemote(remote);
  const { benchmarks } = Storage.get();
  assertEq(benchmarks.history.length, 2, 'remote history (superset here) round-trips intact');
  assertEq(benchmarks.history[1], { date: '2026-06-15', maxHang20mm: 22, pullup1RM: 32 });
});

test('[IB-059] mergeRemote unions retest history by date — a local snapshot the newer remote lacks survives', () => {
  resetStorage();
  // Two retests logged locally.
  Storage.saveRetestBenchmarks({ bodyweight: 70, maxHang20mm: 18, pullup1RM: 28 }, '2026-05-01');
  Storage.saveRetestBenchmarks({ bodyweight: 70, maxHang20mm: 19, pullup1RM: 29 }, '2026-06-08');
  // Remote is NEWER (wins scalar LWW) but is MISSING the local 06-08 snapshot and adds 06-15.
  // Old wholesale-replace behaviour would drop 06-08 here.
  const remoteTs = new Date(Date.now() + 60000).toISOString();
  const remote = {
    version: 6, activePlanId: Storage.activeId(),
    plans: {}, globalSettings: {},
    globalBenchmarks: {
      bodyweight: 70, maxHang20mm: 22, pullup1RM: 32,
      history: [
        { date: '2026-05-01', maxHang20mm: 18, pullup1RM: 28 },
        { date: '2026-06-15', maxHang20mm: 22, pullup1RM: 32 }
      ],
      updatedAt: remoteTs
    }
  };
  Storage.mergeRemote(remote);
  let { benchmarks } = Storage.get();
  assertEq(benchmarks.maxHang20mm, 22, 'scalar benchmark still LWW to the newer remote');
  assertEq(benchmarks.history.map(h => h.date), ['2026-05-01', '2026-06-08', '2026-06-15'],
    'union preserves the local-only 2026-06-08 snapshot the newer remote lacked, sorted by date');
  // Idempotent: re-merging the same remote changes nothing.
  const before = JSON.stringify(Storage.get().benchmarks.history);
  Storage.mergeRemote(remote);
  assertEq(JSON.stringify(Storage.get().benchmarks.history), before, 'second identical merge is a no-op');
});

test('[IB-013] a start test is marked in the history, and a day saved twice stays one entry', () => {
  resetStorage();
  const history = () => Storage.get().benchmarks.history;
  Storage.saveRetestBenchmarks({ maxHang20mm: 20, pullup1RM: 30 }, '2026-05-04', { cycleStart: true });
  Storage.saveRetestBenchmarks({ maxHang20mm: 22, pullup1RM: 31 }, '2026-06-08');
  const first = { date: '2026-05-04', maxHang20mm: 20, pullup1RM: 30, cycleStart: true };
  assertEq(history(), [first, { date: '2026-06-08', maxHang20mm: 22, pullup1RM: 31 }], 'other entries keep their shape');

  // Correcting a result, or adding the second lift later the same day.
  Storage.saveRetestBenchmarks({ pullup1RM: 33 }, '2026-06-08');
  assertEq(history()[1], { date: '2026-06-08', maxHang20mm: 22, pullup1RM: 33 }, 'the hang result stands');
  Storage.saveRetestBenchmarks({ maxHang20mm: 21, pullup1RM: 33 }, '2026-06-08');
  assertEq(history(), [first, { date: '2026-06-08', maxHang20mm: 21, pullup1RM: 33 }], 'the last value saved wins, up or down');
  assertEq([Storage.get().benchmarks.maxHang20mm, Storage.get().benchmarks.pullup1RM], [21, 33]);
});

test('[IB-013] mergeRemote joins one test day split over two devices, and the side saved last wins a clash', () => {
  const day = '2026-05-04';
  const merge = (mine, theirs, theyAreNewer) => {
    resetStorage();
    Storage.saveRetestBenchmarks(mine, day, { cycleStart: true });
    const remote = {
      version: 6, activePlanId: Storage.activeId(), plans: {}, globalSettings: {},
      globalBenchmarks: { bodyweight: 70, history: [{ date: day, ...theirs }], updatedAt: new Date(Date.now() + (theyAreNewer ? 60000 : -60000)).toISOString() }
    };
    const changed = Storage.mergeRemote(remote);
    return { changed, entries: Storage.get().benchmarks.history, again: Storage.mergeRemote(remote) };
  };
  for (const newer of [true, false]) {
    const { entries, again } = merge({ maxHang20mm: 20 }, { maxHang20mm: null, pullup1RM: 30 }, newer);
    assertEq(entries, [{ date: day, maxHang20mm: 20, pullup1RM: 30, cycleStart: true }], 'one lift from each device');
    assertEq(again, false, 'merging the same remote again is a no-op');
  }
  assertEq(merge({ maxHang20mm: 20 }, { maxHang20mm: 24, pullup1RM: 30 }, true).entries[0].maxHang20mm, 24);
  const older = merge({ maxHang20mm: 20 }, { maxHang20mm: 24, pullup1RM: 30 }, false);
  assertEq(older.entries[0].maxHang20mm, 20);
  assertEq(older.changed, true, 'the pull-up it added is a change, though the history is no longer');
});

test('[ADR-0014] REGRESSION: pain check-in persists value + worse-this-morning flag on the Today tab', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-04');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const painPill = root.querySelector('button[data-pain-pill][data-val="6"]');
    assert(painPill, 'pain pill (value 6) missing');
    painPill.click();
    const worseCb = root.querySelector('[data-pain-worse]');
    assert(worseCb, 'worse-this-morning checkbox missing');
    worseCb.checked = true;
    worseCb.dispatchEvent(new Event('change', { bubbles: true }));

    const day = Storage.getDay('2026-05-04');
    assertEq(day.readiness.pain.value, 6);
    assertEq(day.readiness.pain.settledByMorning, false);
  } finally { root.remove(); }
});

test('[ADR-0014] REGRESSION: readiness-trend banner appears on Today and its accept action cuts the current week\'s volume', () => {
  // The Today-tab signal banner (like the gap banner) only ever evaluates
  // against the REAL current date, not the browsed/selected one — so this
  // fixture must anchor on the actual wall-clock today, not a fixed
  // fictional date, or the date===realToday gate never opens.
  resetStorage();
  const plan = Storage.getActivePlan();
  // wk1 (startDate = today) is never a deload/retest week, whatever today's
  // weekday is, so this can't collide with a natural volume cut.
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: datesToday(), cycleWeeks: 12, peakType: 'comp' });
  for (let offset = 0; offset <= 27; offset++) {
    const iso = datesAddDays(datesToday(), -offset);
    const score = offset <= 6 ? 2 : 4;
    Storage.setDay(iso, { readiness: { sleep: score, soreness: score, fatigue: score } });
  }
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const banner = root.querySelector('[data-signal-banner="readinessTrend"]');
    assert(banner, 'expected the readiness-trend banner to render');
    const acceptBtn = root.querySelector('[data-signal-accept="readinessTrend"]');
    assert(acceptBtn, 'expected the accept button');
    acceptBtn.click();

    // Re-render and confirm the COMING week (the 7 days from acceptance —
    // ADR-0014's "the coming week's sessions", not the already-in-progress
    // calendar week's index) now carries the early volume cut. Scan the
    // window for a cut session since some of those days are rest days
    // (forceVolumeCut deliberately skips isRest), and assert a day beyond
    // the window is uncut.
    renderToday(root);
    const freshPlan = Storage.getActivePlan();
    const cutSessions = [];
    for (let off = 0; off < 7; off++) {
      const s = Program.build(freshPlan, datesAddDays(datesToday(), off));
      if (s.deloadNote && /early volume cut/i.test(s.deloadNote)) cutSessions.push(s);
    }
    assert(cutSessions.length >= 3, `expected most non-rest sessions in the coming 7 days to carry the early cut, got ${cutSessions.length}`);
    const beyond = Program.build(freshPlan, datesAddDays(datesToday(), 8)); // wk2 of a fresh cycle — never a natural deload
    assert(!(beyond.deloadNote && /early volume cut/i.test(beyond.deloadNote)), 'a day beyond the 7-day window must not carry the early cut');
  } finally { root.remove(); }
});

test('[IB-287] the early volume cut can be undone, on Today and in the Log, and both say how long it goes', () => {
  const thursday = '2026-05-14';
  withToday(thursday, () => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
    for (let i = 0; i < 28; i++) { const v = i < 7 ? 2 : 4; Storage.setDay(datesAddDays(thursday, -i), { readiness: { sleep: v, soreness: v, fatigue: v } }); }
    const root = document.body.appendChild(document.createElement('div'));
    const cuts = () => Storage.getActivePlan().settings.earlyVolumeCuts, said = 'Volume cut until Wed · 20 May. Undo';
    const at = (render, sel) => { render(root); return root.querySelector(sel); }, note = render => at(render, '[data-undo-note]')?.textContent.replace(/\s+/g, ' ').trim();
    try {
      for (const [render, accept, other] of [[renderToday, '[data-signal-accept="readinessTrend"]', renderLog], [renderLog, '[data-log-signal-accept="readinessTrend"]', renderToday]]) {
        at(render, accept).click();
        assertEq([cuts(), note(render), note(other), !!at(render, accept)], [[{ from: thursday, to: '2026-05-21' }], said, said, false]);
        at(render, '[data-undo]').click();
        assert(!root.querySelector('[data-undo-note]') && root.querySelector(accept), 'redrawn at once');
        assertEq([cuts(), note(render), note(other), !!at(render, accept)], [[], undefined, undefined, true]);
      }
      // Other advice that is read after that has nothing to do with it.
      Storage.setDay(thursday, { readiness: { sleep: 2, soreness: 2, fatigue: 2, pain: { value: 4 } } });
      at(renderToday, '[data-signal-accept="readinessTrend"]').click();
      root.querySelector('[data-signal-dismiss="painCheckIn"]').click();
      assertEq(note(renderToday), said);
      root.querySelector('[data-undo]').click();
      assertEq([cuts(), !!root.querySelector('[data-signal-accept="readinessTrend"]'), !!root.querySelector('[data-signal-dismiss="painCheckIn"]')], [[], true, false]);
      // One from before stays.
      Storage.setPlanSettings(Storage.activeId(), { earlyVolumeCuts: [{ from: '2026-05-04', to: '2026-05-11' }] });
      at(renderToday, '[data-signal-accept="readinessTrend"]').click();
      root.querySelector('[data-undo]').click();
      assertEq(cuts(), [{ from: '2026-05-04', to: '2026-05-11' }]);
    } finally { root.remove(); }
  });
});

test('[ADR-0014] REGRESSION: signals panel renders on the Log tab and dismiss removes it', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: datesToday() });
  for (let offset = 0; offset <= 27; offset++) {
    const iso = datesAddDays(datesToday(), -offset);
    const score = offset <= 6 ? 2 : 4;
    Storage.setDay(iso, { readiness: { sleep: score, soreness: score, fatigue: score } });
  }
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    const panel = document.getElementById('logSignalsPanel');
    assert(panel && panel.querySelector('[data-log-signal="readinessTrend"]'), 'expected the readiness-trend row in the Log signals panel');
    const dismissBtn = panel.querySelector('[data-log-signal-dismiss="readinessTrend"]');
    assert(dismissBtn, 'dismiss button missing');
    dismissBtn.click();
    assert(!document.getElementById('logSignalsPanel').querySelector('[data-log-signal="readinessTrend"]'), 'dismissed signal should disappear from the panel');
  } finally { root.remove(); }
});

// ─── IB-070: activeSignals — the dismissal filter itself ──────────────────
// Found by the pass-45 L6 sweep: `activeSignals` had no direct test. The view
// -level dismiss case above proves a click hides a banner; none of these three
// properties was pinned, and each is a way a *safety* warning could vanish.

const trendDays = (asOf) => {
  const days = [];
  for (let offset = 0; offset <= 27; offset++) {
    const iso = addIsoDays(asOf, -offset);
    const score = offset <= 6 ? 2 : 4;   // recent week low → readinessTrend fires
    days.push([iso, { readiness: { sleep: score, soreness: score, fatigue: score } }]);
  }
  return days;
};

test('[IB-070] activeSignals dismissal is SELECTIVE — hiding one signal must not hide a co-firing one', () => {
  const asOf = '2026-07-01';
  const days = trendDays(asOf);
  const dayLog = { readiness: { pain: { value: 7 } } };   // pain-red + readinessTrend both fire
  const both = Monitoring.activeSignals({ days, benchmarks: null, dayLog, asOfIso: asOf });
  assert(both.readinessTrend && both.painCheckIn, 'fixture must fire both signals');

  const dismissed = Monitoring.activeSignals({
    days, benchmarks: null, asOfIso: asOf,
    dayLog: { ...dayLog, dismissedSignals: { readinessTrend: true } }
  });
  assertEq(dismissed.readinessTrend, null, 'the dismissed signal is suppressed');
  assert(dismissed.painCheckIn, 'a co-firing pain-red signal must SURVIVE another signal\'s dismissal');
});

test('[IB-070] a dismissed signal is nulled, not deleted — the key stays so renderers can rely on the shape', () => {
  const asOf = '2026-07-01';
  const out = Monitoring.activeSignals({
    days: trendDays(asOf), benchmarks: null, asOfIso: asOf,
    dayLog: { dismissedSignals: { readinessTrend: true } }
  });
  assert('readinessTrend' in out, 'key must remain present');
  assertEq(out.readinessTrend, null);
  // Every computeSignals key round-trips through the filter.
  const raw = Monitoring.computeSignals({ days: trendDays(asOf), benchmarks: null, todayPain: null, asOfIso: asOf });
  assertEq(Object.keys(out).sort(), Object.keys(raw).sort(), 'activeSignals must not add or drop keys');
});

test('[IB-070] dismissal is scoped to the day it was made — tomorrow re-surfaces the warning', () => {
  // dismissedSignals lives on the asOf day's log, so a dismissal must NOT be
  // sticky across days. If this ever moves to plan settings, a dismissed
  // pain-red would stay hidden forever — the failure this case exists to catch.
  const asOf = '2026-07-01';
  const days = trendDays(asOf);
  const todayHidden = Monitoring.activeSignals({
    days, benchmarks: null, asOfIso: asOf,
    dayLog: { dismissedSignals: { readinessTrend: true } }
  });
  assertEq(todayHidden.readinessTrend, null, 'dismissed on the day it was dismissed');

  const tomorrow = Monitoring.activeSignals({
    days, benchmarks: null, asOfIso: asOf,
    dayLog: {}                                  // the NEXT day's log carries no dismissals
  });
  assert(tomorrow.readinessTrend, 'a fresh day must re-surface the signal');
});

test('[IB-070] activeSignals tolerates a missing/!empty dayLog without throwing', () => {
  const asOf = '2026-07-01';
  for (const dayLog of [null, undefined, {}, { readiness: {} }, { dismissedSignals: {} }]) {
    const out = Monitoring.activeSignals({ days: trendDays(asOf), benchmarks: null, dayLog, asOfIso: asOf });
    assert(out && typeof out === 'object', `dayLog ${JSON.stringify(dayLog)} should still yield a signal map`);
    assert(out.readinessTrend, 'the trend signal still fires with no dismissals recorded');
  }
});

test('[IB-163] the early volume cut is offered once: not while one runs, nor in a week that is cut anyway', () => {
  const asOf = '2026-07-01', offered = (ctx, ...cuts) => !!Monitoring.activeSignals({ days: trendDays(asOf), asOfIso: asOf, ctx, settings: { earlyVolumeCuts: cuts } }).readinessTrend;
  const week = from => ({ from, to: addIsoDays(from, 7) }), build = { phase: 'build' };
  assertEq([offered(build), offered(build, week('2026-06-24')), offered(build, week('2026-06-25')), offered(build, week(asOf))], [true, true, false, false], 'the seven days from the tap');
  assertEq([offered(build, week('2026-07-02')), offered(build, week('2026-06-24'), week('2026-06-26'))], [true, false], 'a later one changes nothing, and any of them counts');
  assertEq([{ ...build, deload: true }, { phase: 'base', retest: true }, { phase: 'taper' }, { phase: 'peak' }].map(ctx => offered(ctx)), [false, false, false, true]);
  assert(offered({ phase: 'base' }, null, {}), 'a broken entry hides nothing');
});

test('[IB-275] the early volume cut says what it cuts, and is not offered on a Sunday before a week that is cut anyway', () => {
  const plan = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, main = [1, 4, 6]; // Monday, Thursday, Saturday
  const seen = {};
  for (let iso = '2026-05-04'; iso <= '2026-07-26'; iso = addIsoDays(iso, 1)) {
    const signal = Monitoring.activeSignals({ days: trendDays(iso), asOfIso: iso, ctx: Program.resolveForSettings(plan, iso), settings: plan }).readinessTrend;
    // What accepting it would change: a main session of the next seven days in a week that is not cut yet.
    const changes = Array.from({ length: 7 }, (_, i) => addIsoDays(iso, i)).some(day => {
      const ctx = Program.resolveForSettings(plan, day);
      return main.includes(new Date(day + 'T00:00:00').getDay()) && !ctx.outOfCycle && !ctx.deload && !ctx.retest && ctx.phase !== 'taper';
    });
    const { weekIdx, dayInWeek, deload, retest, phase } = Program.resolveForSettings(plan, iso), isCutWeek = deload || retest || phase === 'taper';
    assertEq(!!signal, changes && !isCutWeek, `week ${weekIdx}, day ${dayInWeek}`);
    if (signal) assertEq(signal.action, 'Cut the volume of the next 7 days, like a deload');
    if (dayInWeek === 6) (seen[!!signal] ??= []).push(weekIdx);
  }
  assertEq(seen, { true: [1, 2, 7, 8, 9, 10], false: [3, 4, 5, 6, 11, 12] }, 'Sundays: weeks 4, 6 and 12 are cut anyway');
  // The Saturday before such a week is like that Sunday once its session is done. In any other week it isn't, nor on a Thursday.
  const offered = (iso, dayLog) => !!Monitoring.activeSignals({ days: trendDays(iso), dayLog, asOfIso: iso, ctx: Program.resolveForSettings(plan, iso), settings: plan }).readinessTrend;
  for (const [iso, done] of [['2026-05-23', false], ['2026-05-16', true], ['2026-05-21', true]]) {
    assertEq([offered(iso, { readiness: { sleep: 2 } }), offered(iso, { status: 'completed' }), offered(iso, { exercises: [{ actual: { reps: 3 } }] })], [true, done, done], iso);
  }
});

test('[IB-163] Today and the Log: a cut that was accepted is not offered again the next day', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div')), tired = { sleep: 2, soreness: 2, fatigue: 2 };
  Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
  const offered = (render, iso, row) => withToday(iso, () => { render(root); return !!root.querySelector(row); });
  try {
    for (const [iso, day] of trendDays('2026-05-06')) Storage.setDay(iso, day);
    withToday('2026-05-06', () => { renderToday(root); root.querySelector('[data-signal-accept="readinessTrend"]').click(); });
    for (let iso = '2026-05-07'; iso <= '2026-05-13'; iso = addIsoDays(iso, 1)) {
      Storage.setDay(iso, { readiness: tired });
      const runs = iso < '2026-05-13';
      assertEq([offered(renderToday, iso, '[data-signal-banner="readinessTrend"]'), offered(renderLog, iso, '[data-log-signal="readinessTrend"]')], [!runs, !runs], iso);
    }
    assertEq(Storage.getActivePlan().settings.earlyVolumeCuts, [{ from: '2026-05-06', to: '2026-05-13' }]);
  } finally { root.remove(); resetStorage(); }
});

// ─── IB-162: two plans, one finger ────────────────────────────────────────
test('[IB-162] a day has one pain row for all plans, and where their answers differ the sorer one counts', () => {
  const iso = '2026-08-17', day = (pain, more) => ({ ...more, readiness: { sleep: 4, ...(pain && { pain }) } });
  const painIn = (own, ...others) => withEveryPain({ id: 'b', days: own ? { [iso]: own } : {} }, [{ id: 'b' }, ...others.map((other, i) => ({ id: `a${i}`, days: { [iso]: other } }))]).days[iso]?.readiness.pain ?? null;
  const [worse, notWorse] = [{ settledByMorning: false }, { settledByMorning: true }];
  assertEq([painIn(day({ value: 0 }), day({ value: 7 })), painIn(day({ value: 7 }), day({ value: 0 })), painIn(null, day({ value: 4 }), day({ value: 10 }), day({ value: 9 }))], [{ value: 7 }, { value: 7 }, { value: 10 }], 'the number');
  assertEq([painIn(null, day(worse)), painIn(day(notWorse), day(worse)), painIn(day(worse), day(notWorse)), painIn(day(notWorse), day(notWorse))], [worse, worse, worse, notWorse], 'the tick');
  assertEq([painIn(day({ value: 2 }), day({ value: 1, ...worse })), painIn(day({ value: null }), day({ value: 0 })), painIn(day({ value: null }), day(worse))], [{ value: 2, ...worse }, { value: 0 }, worse], 'each for itself, and no answer is none');
  assertEq(painIn(day(null), day(null)), null, 'no pain anywhere');
  const own = { id: 'b', name: 'B', days: { [iso]: day(null, { status: 'completed' }) } }, before = JSON.stringify(own);
  const { days, ...rest } = withEveryPain(own, [own, { id: 'a', days: { [iso]: day({ value: 4 }), '2026-08-20': day({ value: 0 }), '2026-08-21': day(null) } }, { id: 'd' }]);
  assertEq([rest, days[iso].status, days[iso].readiness, days['2026-08-20'].readiness, days['2026-08-21']], [{ id: 'b', name: 'B' }, 'completed', { sleep: 4, pain: { value: 4 } }, { pain: { value: 0 } }, undefined], 'and nothing else comes along');
  assertEq(JSON.stringify(own), before, 'the plan itself stays as it is');
});

test('[IB-162] a new answer about pain replaces the one of every plan that has one for that day, and goes into no other', () => {
  const root = document.body.appendChild(document.createElement('div')), [friday, monday] = ['2026-08-14', '2026-08-17'], noted = { sessionNotes: 'x', readiness: { sleep: 3 } };
  try {
    resetStorage();
    withToday(monday, () => {
      const trained = Storage.activeId(), [archived, silent, inUse] = ['Old', 'Silent', 'In use'].map(name => Storage.addPlan({ name, focus: 'hybrid' })), all = [trained, archived, silent, inUse];
      for (const id of all) Storage.setPlanSettings(id, { anchorMode: 'startDate', startDate: '2026-08-03', cycleWeeks: 12 });
      for (const iso of [friday, monday]) {
        Storage.setDay(trained, iso, { ...noted, readiness: { sleep: 4, pain: { value: 7 } } });
        Storage.setDay(archived, iso, { readiness: { pain: { value: 5, settledByMorning: false } } });
      }
      Storage.setDay(silent, monday, noted);
      Storage.archivePlan(archived);
      Storage.setActivePlan(inUse);
      const answers = iso => all.map(id => Storage.getDay(id, iso)?.readiness?.pain ?? null), silentDay = JSON.stringify(Storage.getDay(silent, monday));
      for (const iso of [monday, friday]) { // today, and the rest day before it, which has a page of its own
        setSelectedDate(iso);
        renderToday(root);
        root.querySelector('[data-pain-pill][data-val="1"]').click();
        assertEq(answers(iso), [{ value: 1 }, { value: 1, settledByMorning: false }, null, { value: 1 }], iso);
        root.querySelector('[data-pain-worse]').click();
        assertEq(answers(iso), [{ value: 1 }, { value: 1, settledByMorning: true }, null, { value: 1, settledByMorning: true }], iso);
        const { sessionNotes, readiness } = Storage.getDay(trained, iso);
        assertEq([sessionNotes, readiness.sleep], ['x', 4], 'the rest of that day stays');
      }
      assertEq([JSON.stringify(Storage.getDay(silent, monday)), Storage.getDay(silent, friday)], [silentDay, null]);
      assertEq(Storage.activeId(), inUse);
    });
  } finally { root.remove(); sessionStorage.removeItem('todaySelectedDate'); resetStorage(); }
});

test('[IB-162] an answer that is tapped again counts, though this plan has had it before', () => {
  const root = document.body.appendChild(document.createElement('div')), ids = {};
  const box = () => root.querySelector('[data-pain-worse]'), pill = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`), warned = () => !!root.querySelector('[data-signal-banner="painCheckIn"]');
  const open = (name, iso, time, fn) => withToday(iso, () => { Storage.setActivePlan(ids[name]); renderToday(root); return fn(); }, time);
  const start = more => {
    resetStorage();
    ids.a = Storage.activeId();
    ids.b = Storage.addPlan({ name: 'Boulder block', focus: 'boulder' });
    Storage.setPlanSettings(ids.a, { anchorMode: 'startDate', startDate: '2026-06-01', cycleWeeks: 12 });
    Storage.setPlanSettings(ids.b, { anchorMode: 'startDate', startDate: '2026-08-17', cycleWeeks: 12 });
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 30, ...more });
  };
  try {
    for (const iso of ['2026-08-17', '2026-08-21']) { // the second plan's strength test, and a rest day
      start();
      const isTest = () => /Strength test/.test(root.querySelector('.display-title').textContent), before = open('b', iso, '07:00', isTest);
      open('b', iso, '08:00', () => pill(7).click());
      open('a', iso, '09:00', () => pill(0).click());
      open('b', iso, '10:00', () => {
        assertEq([warned(), isTest()], [false, before], 'fixture');
        pill(7).click();
        assertEq([warned(), isTest()], [true, false], iso);
      });
      open('a', iso, '11:00', () => assertEq([warned(), pill(7).classList.contains('active')], [true, true], 'and so it reads in the other plan'));
      // The tick is an answer of its own.
      start();
      open('b', iso, '08:00', () => box().click());
      open('a', iso, '09:00', () => box().click());
      open('b', iso, '10:00', () => { assertEq([box().checked, warned()], [false, false], 'fixture'); box().click(); assertEq([box().checked, warned()], [true, true], iso); });
    }
    // In a finger-tweak return the 0 raised the cap. The 7 takes that back.
    start({ fingerTweak: { armedAt: '2026-08-10', ceilingPct: 0.85, lastRampIso: '2026-08-10' } });
    const cap = () => Storage.get().benchmarks.fingerTweak.ceilingPct;
    open('b', '2026-08-17', '08:00', () => pill(7).click());
    open('a', '2026-08-17', '09:00', () => pill(0).click());
    assertEq(cap(), 0.86, 'fixture');
    open('b', '2026-08-17', '10:00', () => pill(7).click());
    assertEq(cap(), 0.85);
  } finally { root.remove(); resetStorage(); }
});

test('[IB-162] "Worse this morning" from another plan can be taken back, and then nothing of it is left', () => {
  const root = document.body.appendChild(document.createElement('div')), [first, second] = ['The first', 'Boulder block'], ids = {};
  const box = () => root.querySelector('[data-pain-worse]'), pill = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`), warned = () => !!root.querySelector('[data-signal-banner="painCheckIn"]');
  const open = (name, iso, time, fn) => withToday(iso, () => { Storage.setActivePlan(ids[name]); renderToday(root); fn(); }, time);
  try {
    for (const iso of ['2026-08-17', '2026-08-21']) { // the second plan's strength test, and a rest day
      resetStorage();
      ids[first] = Storage.activeId();
      ids[second] = Storage.addPlan({ name: second, focus: 'boulder' });
      Storage.setPlanSettings(ids[first], { anchorMode: 'startDate', startDate: '2026-06-01', cycleWeeks: 12 });
      Storage.setPlanSettings(ids[second], { anchorMode: 'startDate', startDate: '2026-08-17', cycleWeeks: 12 });
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 30 });
      open(first, iso, '08:00', () => box().click());
      open(second, iso, '09:00', () => {
        assertEq([box().checked, warned()], [true, true], 'fixture');
        box().click();
        assertEq([box().checked, warned()], [false, false], iso);
        pill(0).click();
        assertEq([box().checked, warned(), pill(0).classList.contains('active')], [false, false, true], iso);
        assertEq(Storage.getDay(ids[second], iso).readiness.pain, { settledByMorning: true, value: 0 }, 'what the page showed');
        assertEq(/Strength test/.test(root.querySelector('.display-title').textContent), iso === '2026-08-17');
      });
      open(first, iso, '10:00', () => assertEq([box().checked, warned()], [false, false], 'nor in the first plan'));
    }
  } finally { root.remove(); resetStorage(); }
});

test('[IB-286] an answer about pain from another plan can be taken back, and is gone from every plan', () => {
  const root = document.body.appendChild(document.createElement('div')), pill = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`), isOn = v => pill(v).getAttribute('aria-pressed');
  try {
    for (const iso of ['2026-08-17', '2026-08-21']) withToday(iso, () => { // the second plan's strength test, and a rest day
      resetStorage();
      const first = Storage.activeId(), second = Storage.addPlan({ name: 'Boulder block', focus: 'boulder' });
      Storage.setPlanSettings(first, { anchorMode: 'startDate', startDate: '2026-06-01', cycleWeeks: 12 });
      Storage.setPlanSettings(second, { anchorMode: 'startDate', startDate: '2026-08-17', cycleWeeks: 12 });
      renderToday(root);
      pill(7).click();
      Storage.setActivePlan(second);
      renderToday(root);
      assertEq(isOn(7), 'true', 'fixture');
      pill(7).click();
      assertEq([isOn(7), !!root.querySelector('[data-signal-banner="painCheckIn"]')], ['false', false], iso);
      assertEq([first, second].map(id => Storage.getDay(id, iso)?.readiness.pain), [{}, {}], iso);
    });
  } finally { root.remove(); resetStorage(); }
});

test('[IB-162] Today, Cycle and Log: pain entered in one plan takes the max test off in the other, until it is answered there', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div')), first = Storage.activeId(), monday = '2026-08-17';
  const starts = (id, startDate) => Storage.setPlanSettings(id, { anchorMode: 'startDate', startDate, cycleWeeks: 12 });
  const pain = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`), isTest = () => /Strength test/.test(root.querySelector('.display-title').textContent);
  const warned = () => !!root.querySelector('[data-signal-banner="painCheckIn"]');
  try {
    withToday(monday, () => {
      starts(first, '2026-06-01');
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 30 });
      renderToday(root);
      pain(7).click();
      const second = Storage.addPlan({ name: 'Boulder block', focus: 'boulder' });
      starts(second, monday);
      Storage.setActivePlan(second);
      renderToday(root);
      assertEq([isTest(), warned(), pain(7).classList.contains('active')], [false, true, true]);
      renderLog(root);
      assert(root.querySelector('[data-log-signal="painCheckIn"]'), 'the Log says so too');
      sessionStorage.setItem('cycleSelectedDay', `${monday} ${monday}`);
      renderCalendar(root);
      assert(!/Strength test/.test(root.querySelector('.detail-title').textContent), 'and the Cycle tab has the same session');

      // The Log calls the day like Today, also once this plan has an entry of its own for it.
      renderToday(root);
      root.querySelector('[data-pill="sleep"][data-val="4"]').click();
      renderLog(root);
      root.querySelector(`[data-log-toggle="${second}:${monday}"]`).click();
      const row = root.querySelector(`[data-log-toggle="${second}:${monday}"]`).closest('.card').textContent;
      assert(/Hangboard/.test(row) && !/Strength test/.test(row), row);

      // Only what is tapped is stored here. Another number is the new answer for both.
      renderToday(root);
      root.querySelector('[data-pain-worse]').click();
      assertEq([Storage.getDay(second, monday).readiness.pain, pain(7).classList.contains('active')], [{ settledByMorning: false }, true]);
      root.querySelector('[data-pain-worse]').click();
      pain(1).click();
      assertEq([isTest(), warned()], [true, false]);
      assertEq([second, first].map(id => Storage.getDay(id, monday).readiness.pain.value), [1, 1]);
    });
  } finally { root.remove(); sessionStorage.removeItem('cycleSelectedDay'); resetStorage(); }
});

test('[IB-162] a page goes by its own plan, also after another device put a different one in use', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div')), first = Storage.activeId(), saturday = '2026-08-22';
  const settings = { anchorMode: 'startDate', startDate: '2026-07-27', cycleWeeks: 12 }, box = () => root.querySelector('[data-pain-worse]');
  try {
    withToday(saturday, () => {
      const second = Storage.addPlan({ name: 'The other', focus: 'hybrid' });
      Storage.updatePlan(first, { focus: 'hybrid' });
      for (const id of [first, second]) Storage.setPlanSettings(id, settings);
      for (const [iso, day] of trendDays(saturday)) if (iso < saturday) Storage.setDay(second, iso, day);
      renderToday(root);
      Storage.setActivePlan(second); // a Saturday has no loads, so both pages have the same content and only the banners are drawn again
      root.querySelector('[data-pain-pill][data-val="4"]').click();
      assertEq([...root.querySelectorAll('[data-signal-banner]')].map(el => el.dataset.signalBanner), ['painCheckIn'], 'not the falling readiness of the other plan');
      Storage.setDay(second, saturday, { readiness: { pain: { value: 8 } } });
      box().click();
      assertEq(Storage.getDay(first, saturday).readiness.pain, { value: 4, settledByMorning: false }, 'its own number');
    });
  } finally { root.remove(); resetStorage(); }
});

test('[IB-162] an old check-in in another plan does not make the log of this one older, so no load comes down for it', () => {
  // The last test was in May. What was trained since then is in the other plan, and this log can't tell (ADR-0008).
  const root = document.body.appendChild(document.createElement('div')), monday = '2026-06-15';
  const loadsOn = pain => {
    resetStorage();
    const other = Storage.activeId(), plan = Storage.addPlan({ name: 'New', focus: 'hybrid' });
    Storage.setPlanSettings(plan, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
    Storage.setActivePlan(plan);
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, history: [{ date: '2026-05-04', maxHang20mm: 20, pullup1RM: 30 }] });
    if (pain) Storage.setDay(other, '2026-04-20', { readiness: { pain } });
    withToday(monday, () => renderToday(root));
    return [...root.textContent.matchAll(/([\d.]+) kg suggested/g)].map(m => Number(m[1]));
  };
  try {
    const usual = loadsOn(null);
    assertEq(usual.length, 2, `fixture: a hang and a pull-up load, got ${usual}`);
    assertEq(loadsOn({ value: 3 }), usual);
  } finally { root.remove(); resetStorage(); }
});

test('[IB-162] pain entered in another plan holds the loads here, and the advice to test a max with them', () => {
  const root = document.body.appendChild(document.createElement('div')), base = ['2026-05-25', '2026-06-01'], build = ['2026-06-15', '2026-06-22'];
  // Both plans began in May. The hangs are logged in this one, the pain in the other.
  const show = (render, mondays, iso, effort, pain) => {
    resetStorage();
    const other = Storage.activeId(), plan = Storage.addPlan({ name: 'In use', focus: 'hybrid' });
    for (const id of [other, plan]) Storage.setPlanSettings(id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
    Storage.setActivePlan(plan);
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 30 });
    for (const monday of mondays) {
      const { sessionId, phase, exercises } = Program.build(Storage.getPlan(plan), monday, Storage.get().benchmarks);
      Storage.setDay(plan, monday, { sessionId, phase, status: 'completed', exercises: exercises.map(({ name, kind, rpeRange, prescribedSets: sets, prescribedReps: reps }) =>
        ({ name, kind, ...(rpeRange && { rpeRange }), actual: ['hangboard', 'pullup'].includes(kind) ? { kg: 6, sets, reps, rpe: effort(rpeRange) } : {} })) });
    }
    for (const [day, value] of pain) Storage.setDay(other, day, { readiness: { pain: { value } } });
    withToday(iso, () => render(root));
    return root;
  };
  const loads = pain => [...show(renderToday, base, build[0], ([low]) => low, pain).textContent.matchAll(/([\d.]+) kg suggested/g)].map(m => Number(m[1]));
  const advice = (render, pain) => /while it hurts/.test(show(render, build, '2026-06-24', ([, high]) => high + .5, pain).querySelector('[data-signal-banner="rpeDrift"], [data-log-signal="rpeDrift"]').textContent);
  try {
    // On the first Monday of Build a sore finger starts no heavier than the last load (IB-121).
    const usual = loads([]), sore = ['2026-06-11', 4], sorer = ['2026-06-18', 4];
    assert(usual.length === 2 && usual.every(kg => kg > 6), `fixture: heavier than the 6 kg of Base for both, got ${usual}`);
    assertEq([loads([sore]), loads([sore, ['2026-06-13', 1]])], [[6, 6], usual]);
    for (const render of [renderToday, renderLog]) assertEq([[], [sorer], [sorer, ['2026-06-20', 1]]].map(pain => advice(render, pain)), [false, true, false], render.name);
  } finally { root.remove(); resetStorage(); }
});

test('[IB-162] the pain of the other plan shows after the goal of this one too, and a tap leaves open cards alone', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div')), first = Storage.activeId(), active = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`).classList.contains('active');
  const settings = startDate => ({ anchorMode: 'startDate', startDate, cycleWeeks: 12 });
  try {
    const second = Storage.addPlan({ name: 'Boulder block', focus: 'boulder' }), [afterGoal, monday] = ['2026-07-28', '2026-08-03'];
    Storage.setActivePlan(second);
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 30 });
    for (const day of [afterGoal, monday]) Storage.setDay(first, day, { readiness: { pain: { value: 7 } } });
    Storage.setPlanSettings(second, settings('2026-05-04'));
    withToday(afterGoal, () => renderToday(root));
    assertEq([!!root.querySelector('[data-post-goal-retest]'), active(7)], [true, true]);
    // On its first Monday the pain takes the strength test off, which only the pain of the other plan can tell.
    Storage.setPlanSettings(second, settings(monday));
    withToday(monday, () => {
      renderToday(root);
      const card = root.querySelector('[data-ex="0"]');
      root.querySelector('[data-pill="sleep"][data-val="5"]').click(); // still "Normal"
      assert(card && card.isConnected, 'nothing on the page has changed');
    });
  } finally { root.remove(); resetStorage(); }
});

test('[IB-162] what is saved in one plan stays without the pain of the other', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div')), first = Storage.activeId(), monday = '2026-08-24';
  try {
    withToday(monday, () => {
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 30 });
      Storage.setDay(first, monday, { readiness: { pain: { value: 4 } } });
      const second = Storage.addPlan({ name: 'Boulder block', focus: 'boulder' });
      Storage.setPlanSettings(second, { anchorMode: 'startDate', startDate: '2026-08-03', cycleWeeks: 12 });
      Storage.setActivePlan(second);
      renderToday(root);
      root.querySelector('[data-pill="sleep"][data-val="4"]').click();
      const kg = root.querySelector('#ex-0-kg');
      kg.value = '9';
      kg.dispatchEvent(new Event('change', { bubbles: true }));
      const { readiness, exercises } = Storage.getDay(second, monday);
      assertEq([readiness, exercises[0].actual.kg], [{ sleep: 4 }, 9]);
    });
  } finally { root.remove(); resetStorage(); }
});

// ─── IB-184: pain that nobody has answered since ──────────────────────────
test('[IB-184] pain is asked about again until an answer or a max hang, in the words of the last answer', () => {
  const [tuesday, wednesday, thursday] = ['2026-06-23', '2026-06-24', '2026-06-25'], worse = { settledByMorning: false }, unticked = { settledByMorning: true };
  const signal = (pains, { today, tested, ctx = { phase: 'build', slot: 'thu-main' }, ...more } = {}) => Monitoring.activeSignals({
    days: Object.entries(pains).map(([iso, pain]) => [iso, { readiness: { pain } }]), benchmarks: { history: tested }, dayLog: { readiness: { pain: today } }, asOfIso: thursday, ctx, ...more
  }).painCheckIn;
  const asks = (...args) => signal(...args)?.message ?? null, key = (...args) => signal(...args)?.key ?? null, sore = { [wednesday]: { value: 6, ...worse } };
  const last = (answer, day = 'Wed · 24 Jun') => `Your last pain check-in: ${answer} (${day}). Nothing since.`;
  assertEq([sore[wednesday], { value: 4 }, worse, { value: 0, ...worse }].map(pain => asks({ [wednesday]: pain })), ['6, worse that morning', '4', 'worse that morning', '0, worse that morning'].map(answer => last(answer)));
  assertEq(signal(sore).action, "Log today's pain before you load your fingers or elbows");
  assertEq(asks({ [tuesday]: { value: 3, ...unticked }, [wednesday]: unticked }, { today: unticked }), last('3', 'Tue · 23 Jun'), 'a box that is not ticked is no answer');
  assertEq([asks({}), asks({ [tuesday]: { value: 9 }, [wednesday]: { value: 2 } }), asks({ '2026-06-26': { value: 9 } })], [null, null, null], 'the last answer was clear, or there is none');
  assertEq(Array.from({ length: 11 }, (_, value) => key(sore, { today: { value } })), [...Array(3).fill(null), ...Array(3).fill('pain-amber'), ...Array(5).fill('pain-red')], 'any number is an answer');
  assertEq(key(sore, { today: worse }), 'pain-red', 'and so is the tick');
  const tested = (date, results) => ({ tested: [{ date, maxHang20mm: 25, pullup1RM: 40, ...results }] });
  assertEq([tested(thursday), tested(wednesday), tested(thursday, { maxHang20mm: null })].map(more => !!asks(sore, more)), [false, true, true], 'a max hang after the pain says more, a pull-up test does not');
  assertEq([{ tweakArmed: true }, { ctx: { phase: 'taper', slot: 'goal' } }, { ctx: { outOfCycle: true } }, { ctx: null }].map(more => asks(sore, more)), [null, null, null, null], 'a finger-tweak return, the comp day, outside the cycle');
  assertEq([83, 84, 90, 91].map(diffDays => !!asks(sore, { ctx: { outOfCycle: true, diffDays, totalDays: 84 } })), [false, true, true, false], 'the seven days after the goal have a max test');
  const gotIt = Monitoring.dismissPatch(null, 'painCheckIn', signal(sore));
  assertEq([undefined, { value: 4 }, { value: 8 }, worse].map(pain => key(sore, { dayLog: { ...gotIt, readiness: { pain } } })), [null, 'pain-amber', 'pain-red', 'pain-red'], '"Got it" hides the question, never the advice on an answer');
});

test("[IB-184] Today and the Log ask for today's pain after a day with pain, and stop at the first answer", () => {
  const root = document.body.appendChild(document.createElement('div')), $ = selector => root.querySelector(selector);
  const banner = () => $('[data-signal-banner="painCheckIn"]')?.textContent, pill = v => $(`[data-pain-pill][data-val="${v}"]`), box = () => $('[data-pain-worse]');
  const inLog = () => { renderLog(root); const row = $('[data-log-signal="painCheckIn"]')?.textContent; renderToday(root); return row; };
  const isAsked = () => { const both = [banner(), inLog()].map(text => /Your last pain check-in: .*Nothing since\..*Log today's pain/s.test(text)); assertEq(both[0], both[1], 'Today and the Log say the same'); return both[0]; };
  const twelveWeeks = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 };
  const on = (iso, pains, fn, { benchmarks, settings } = {}) => withToday(iso, () => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { ...twelveWeeks, ...settings });
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40, ...benchmarks });
    for (const [day, pain] of Object.entries(pains)) Storage.setDay(day, { readiness: { pain } });
    renderToday(root);
    fn();
  });
  const [wednesday, thursday, friday] = ['2026-06-24', '2026-06-25', '2026-06-26'], sore = { value: 6, settledByMorning: false };
  const clearToasts = () => document.querySelectorAll('.toast').forEach(el => el.remove());
  try {
    // Thursday's hard hangs, a rest day, and the Monday whose max hang waits for the answer (IB-196).
    for (const [iso, dayBefore, page, date] of [[thursday, wednesday, /Max hangs/, 'Wed · 24 Jun'], [friday, thursday, /Recovery checklist/, 'Thu · 25 Jun'], ['2026-06-08', '2026-06-07', /No strength test yet/, 'Sun · 7 Jun']]) {
      on(iso, { [dayBefore]: sore }, () => {
        assertEq([page.test(root.textContent), isAsked(), banner().includes(`6, worse that morning (${date})`)], [true, true, true], iso);
        pill(0).click();
        assertEq([banner(), pill(0).classList.contains('active'), inLog()], [undefined, true, undefined], `${iso}: gone at once`);
      });
      on(iso, { [dayBefore]: sore }, () => {
        pill(8).click();
        assert(/Pain above the amber zone/.test(banner()) && $('[data-signal-accept="painCheckIn"]'), `${iso}: the advice takes its place`);
      });
    }
    on(thursday, { [wednesday]: sore }, () => {
      setSelectedDate(friday);
      renderToday(root);
      assertEq([$('[data-date-nav="today"]') != null, banner()], [true, undefined], 'only on the real today');
      sessionStorage.removeItem('todaySelectedDate');
      renderToday(root);
      $('[data-signal-dismiss="painCheckIn"]').click();
      assertEq([banner(), inLog()], [undefined, undefined], '"Got it"');
      pill(4).click();
      assert(/Pain in the amber zone/.test(banner()), 'hides no advice');
    });
    on(thursday, { [wednesday]: sore }, () => {
      $('[data-signal-dismiss="painCheckIn"]').click();
      withToday(friday, () => { renderToday(root); assert(/\(Wed · 24 Jun\)/.test(banner()) && isAsked(), 'and it counts for one day'); });
    });
    on(thursday, { [wednesday]: sore }, () => {
      const second = Storage.addPlan({ name: 'Boulder block', focus: 'boulder' });
      Storage.setPlanSettings(second, twelveWeeks);
      Storage.setActivePlan(second);
      renderToday(root);
      assert(isAsked(), 'in another plan too: it is the same finger');
    });
    on(thursday, { [wednesday]: sore }, () => assertEq([!!$('[data-tweak-card]'), isAsked()], [true, false], 'the card of a return asks already'), { benchmarks: { fingerTweak: { armedAt: wednesday, ceilingPct: 0.85, lastRampIso: wednesday } } });
    // The last day before a comp, the comp, the retest after it, and a plan that has not begun.
    for (const [iso, settings, asked] of [['2026-07-24', { anchorMode: 'compDate', compDate: '2026-07-25' }, true], ['2026-07-25', { anchorMode: 'compDate', compDate: '2026-07-25' }, false],
      ['2026-07-28', { anchorMode: 'compDate', compDate: '2026-07-25' }, true], ['2026-08-02', { anchorMode: 'compDate', compDate: '2026-07-25' }, false], ['2026-07-24', { startDate: '2026-08-03' }, false]]) {
      on(iso, { [addIsoDays(iso, -1)]: sore }, () => assertEq(isAsked(), asked, `${iso} ${JSON.stringify(settings)}`), { settings });
    }
    // A header over the whole screen: whatever comes up is out of sight, so a message points at it.
    const header = document.body.appendChild(document.createElement('div'));
    header.className = 'app-header';
    header.style.cssText = 'position:absolute;height:999999px';
    const saidAfterTap = () => { clearToasts(); box().click(); return [...document.querySelectorAll('.toast')].map(el => el.textContent); };
    try {
      on(thursday, { [wednesday]: sore }, () => {
        assertEq([saidAfterTap(), isAsked()], [['Pain logged — see the advice at the top'], false], 'fixture');
        assertEq([saidAfterTap(), isAsked()], [[], true], 'taking the tick back logs nothing');
      });
    } finally { header.remove(); }
  } finally { root.remove(); clearToasts(); sessionStorage.removeItem('todaySelectedDate'); resetStorage(); }
});

test('[IB-184] Today: the pain row stays under the thumb when the question above it goes, also at the top of the page', () => {
  // On a tall phone the row of a rest day is in sight without scrolling, and "Worse this morning" is often the next tap.
  const root = document.body.appendChild(document.createElement('div')), pill = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`), top = () => pill(1).getBoundingClientRect().top;
  root.style.cssText = 'display:flex;flex-direction:column;gap:14px;padding-bottom:2000px';
  const region = () => root.querySelector('[data-top-banners]'), edge = (el, side) => el.getBoundingClientRect()[side];
  try {
    withToday('2026-06-26', () => {
      for (const missing of [Infinity, 7, 0]) { // how much of the way the page can't be scrolled: all, less than the gap, none
        resetStorage();
        Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
        Storage.setDay('2026-06-25', { readiness: { pain: { value: 6 } } });
        renderToday(root);
        const way = edge(region().nextElementSibling, 'top') - edge(region().previousElementSibling, 'bottom') - 14; // what the banner takes up
        window.scrollTo(0, way - missing);
        const before = top(), moved = () => Math.round(top() - before);
        pill(1).click();
        assertEq([way > 50, root.querySelector('[data-signal-banner]'), moved()], [true, null, 0], `${missing} missing`);
        pill(8).click();
        const gap = edge(region().nextElementSibling, 'top') - edge(region().firstElementChild, 'bottom');
        assertEq([gap, moved()], [14, 0], `${missing} missing: the advice takes the place, and no room is left`);
      }
    });
  } finally { root.remove(); window.scrollTo(0, 0); resetStorage(); }
});

// ─── IB-064 + IB-056: the taper hold stops the Push as well ───────────────
// Neither change covers this alone: IB-056 makes a taper week a hold, IB-064
// makes a hold stop the Push.
test('[IB-064][IB-056] the last Monday before a trip holds against a great check-in, and says both reasons', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 30, pullup1RM: 30 });
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'trip' });
  const benchmarks = Storage.get().benchmarks;
  const last = Program.build(Storage.getActivePlan(), '2026-07-13', benchmarks);
  Storage.setDay('2026-07-13', {
    sessionId: last.sessionId,
    exercises: last.exercises.map(e => ({ kind: e.kind, actual: e.kind === 'hangboard' ? { kg: 22, rpe: 8.5, sets: 1, reps: 3 } : {} }))
  });
  Storage.setDay('2026-07-20', { readiness: { sleep: 5, soreness: 5, fatigue: 4 } });

  const session = Program.build(Storage.getActivePlan(), '2026-07-20', benchmarks);
  const exIndex = session.exercises.findIndex(e => e.kind === 'hangboard');
  const dayLog = Storage.getDay('2026-07-20');
  const { multiplier } = Loads.computeReadinessMultiplier(dayLog.readiness);
  assertEq(multiplier, 1.05, 'fixture: the check-in must read Push');
  const r = Loads.resolveForDay({
    exercise: session.exercises[exIndex], exerciseIndex: exIndex, sessionId: session.sessionId, dateISO: '2026-07-20',
    benchmarks, days: Storage.listDays(), readinessMultiplier: multiplier,
    holdProgression: Loads.holdProgressionFor({ ctx: Program.resolveForSettings(Storage.getActivePlan().settings, '2026-07-20'), dayLog })
  });
  assertEq(r.suggestedKg, 22, 'main suggested 23: +2.5% then ×1.05, capped at +5%');
  const trail = r.reason.join(' | ');
  assert(/taper week — progression held/.test(trail) && /readiness Push held/.test(trail), `both held steps must be named (trail: ${trail})`);
});

