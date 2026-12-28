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
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── Deepening refactors: loads history seam · one-door resolve · signal lifecycle ───

test('Loads.resolveForDay owns the previous-same-session scan — ADR-0009 progression fires without caller-fed fields', () => {
  resetStorage();
  const bm = { bodyweight: 70, maxHang20mm: 30 };
  const ex = { kind: 'hangboard', loadPctRange: [0.8, 0.9], rpeRange: [8, 9], prescribedSets: 5 };
  // Previous same-session day: targets hit (5 sets) at in-range RPE → one step up.
  Storage.setDay('2026-05-04', { sessionId: 'mon-hangboard-build', exercises: [
    { kind: 'hangboard', actual: { kg: 14, rpe: 8.5, sets: 5, reps: 10 } }
  ] });
  // Decoy: a NEWER day with a different sessionId must not be the continuity match.
  Storage.setDay('2026-05-07', { sessionId: 'thu-limit', exercises: [
    { kind: 'hangboard', actual: { kg: 99, rpe: 5, sets: 1 } }
  ] });
  const eff = Loads.resolveForDay({
    exercise: ex, exerciseIndex: 0, sessionId: 'mon-hangboard-build',
    dateISO: '2026-05-11', days: Storage.listDays(), benchmarks: bm
  });
  assertEq(eff.suggestedKg, 16, '14kg + 2.5% of the 84kg held = 16.1 — the module found sets/reps itself');
  assert(eff.reason.some(r => /targets hit/.test(r)), 'progression step must appear in the reason trail');
});

// The hang's own history (ADR-0026). Asserted on the reason trail and on a set missed, so that
// these don't depend on how big a progression step is.
test('[IB-009] the Thursday hang continues from the last Thursday it was done, whatever climbing came after it', () => {
  const plan = focus => ({ focus, settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' } });
  const benchmarks = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }; // Base band 2–6.5 kg, Build 8.5–13 kg
  const thursday = n => datesAddDays('2026-05-07', (n - 1) * 7);
  const at = (n, focus = 'hybrid') => Program.build(plan(focus), thursday(n));
  // A stored Thursday: the hang (kg, or null when skipped), then the climbing.
  const logged = (n, kg) => {
    const { sessionId, exercises: [hang, climb] } = at(n);
    return [thursday(n), { sessionId, exercises: [
      { name: hang.name, kind: hang.kind, actual: kg == null ? {} : { kg, rpe: 8.5, sets: 1, reps: 3 } },
      { name: climb.name, kind: climb.kind, actual: { reps: 5, rpe: 8 } }
    ] }];
  };
  const resolve = (n, days) => {
    const s = at(n);
    return Loads.resolveForDay({ exercise: s.exercises[0], exerciseIndex: 0, sessionId: s.sessionId, dateISO: thursday(n), days, benchmarks });
  };
  const from = (r, text) => assert(r.reason.some(x => x.includes(text)), `expected "${text}" in ${JSON.stringify(r.reason)}`);

  assert(at(1).sessionId !== at(2).sessionId, 'fixture: hybrid Base alternates two Thursday sessions');
  const next = resolve(2, [logged(1, 5)]);
  assertEq(next.suggestedKg, 5);
  from(next, 'prev 5kg');
  assert(!next.reason.some(r => /layoff/.test(r)), 'seven days is no layoff, even though this session was last climbed never');

  const two = resolve(3, [logged(1, 5), logged(2, null)]);
  from(two, 'prev 5kg');
  from(two, '14 days'); // a skipped hang is not a load, and it does not restart the clock

  from(resolve(2, []), 'midpoint');
  const monday = ['2026-05-11', { sessionId: 'mon-hangboard-base', exercises: [
    { name: '7/3 Repeaters', kind: 'hangboard', actual: { kg: 0, rpe: 8 } }, { name: 'Max hangs (intro)', kind: 'hangboard', actual: { kg: 3, rpe: 8.5 } }] }];
  from(resolve(2, [logged(1, 5), monday]), 'prev 5kg');
  from(resolve(2, [monday]), 'midpoint');
  // Build is a heavier band under its own name, so it starts from that band like Monday's does.
  from(resolve(7, [logged(5, 6)]), 'midpoint');
  from(resolve(8, [logged(7, 10)]), 'prev 10kg');
  // A Thursday from before the hangs: its first line is the climbing, not a hang.
  from(resolve(8, [[thursday(7), { sessionId: 'thu-limit', exercises: [{ name: 'Limit boulders', kind: 'limit-boulder', actual: { reps: 4, rpe: 9 } }] }]]), 'midpoint');
  // Future entries never count.
  from(resolve(2, [logged(1, 5), logged(3, 9)]), 'prev 5kg');
});

// ─── IB-013 / ADR-0025: a max test sets the loads that come after it ─────
// At 70 kg bodyweight, a +24 kg max hang puts the Build band (87–92% of 94 kg) at
// 12–16.5 kg added, middle 14.5. A +40 kg pull-up puts Base (75–82% of 110) at 12.5–20.

const BUILD_HANG = { kind: 'hangboard', loadPctRange: [0.87, 0.92], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
const BASE_PULL = { kind: 'pullup', pctRange: [0.75, 0.82], rpeRange: [7, 8.5], prescribedSets: 5, prescribedReps: 5 };
const hung = (kg, sessionId = 'mon-hangboard-build') => ({ sessionId, exercises: [{ kind: 'hangboard', actual: { kg, rpe: 8.5, sets: 2, reps: 4 } }] });
const testDay = kg => ({ sessionId: 'mon-cycle-test', exercises: [{ kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg } }] });
const hangTest = (date, maxHang20mm = 24, pullup1RM = null) => ({ date, maxHang20mm, pullup1RM });
const buildHang = (dateISO, days, history = [], benchmarks = {}, readinessMultiplier = 1) => Loads.resolveForDay({
  exercise: BUILD_HANG, exerciseIndex: 0, sessionId: 'mon-hangboard-build', dateISO, days: Object.entries(days), readinessMultiplier,
  benchmarks: { bodyweight: 70, maxHang20mm: 24, pullup1RM: 40, history, ...benchmarks }
});
const trail = eff => eff.reason.join(' | ');

test('[ADR-0009] "Why … kg?" gives the range, what the load starts from and what changed it, and nothing else', () => {
  const RANGE = 'range = 87–92% of total max (bodyweight + benchmark)', lines = (days, iso = '2026-06-22') => buildHang(iso, days).reason;
  assertEq(lines({}), [RANGE, 'midpoint of range 12–16.5kg']);
  assertEq(lines({ '2026-06-12': hung(5, 'thu-limit') }), [RANGE, 'midpoint of range 12–16.5kg'], 'ten days after other hangs');
  assertEq(lines({ '2026-06-15': hung(12) }), [RANGE, 'targets hit → +2.5% of total load', 'prev 12kg (RPE 8.5)']);
  const { exercises: [{ actual: { rpe, ...noEffort } }] } = hung(12);
  assertEq(lines({ '2026-06-15': { ...hung(12), exercises: [{ kind: 'hangboard', actual: noEffort }] } }),
    [RANGE, 'prev 12kg × auto-adj 1.000 (RPE —)', 'you logged no RPE last time. Log it to step up']);
});

test('[IB-013] a max tested since the last session like this replaces its load: start mid-range from the new max', () => {
  const lastCycle = { '2026-06-15': hung(9) };
  const seeded = eff => /prev 9kg/.test(trail(eff));
  const fresh = buildHang('2026-09-14', { ...lastCycle, '2026-09-07': testDay(24) }, [hangTest('2026-09-07')]);
  assertEq(fresh.suggestedKg, 14.5);
  assert(!seeded(fresh) && /midpoint of range 12–16\.5kg/.test(trail(fresh)) && /tested your max on 2026-09-07/.test(trail(fresh)), trail(fresh));

  for (const [history, why] of [
    [[], 'never tested'],
    [[hangTest('2026-06-08')], 'tested before that session'],
    [[hangTest('2026-06-15')], 'tested the same day: the logged work is newer than the max'],
    [[hangTest('2026-09-07', null, 40)], 'only the pull-up was tested'],
    [[hangTest('2026-09-21')], 'tested later than the day shown'],
  ]) {
    const eff = buildHang('2026-09-14', lastCycle, history);
    assert(seeded(eff) && !/tested your max/.test(trail(eff)), `${why}: ${trail(eff)}`);
  }
  assertEq(buildHang('2026-09-14', lastCycle, [hangTest('2026-09-07', 24, 40), hangTest('2026-09-10', null, 41)]).suggestedKg, 14.5,
    'a later pull-up test does not hide the hang test');
});

test('[IB-013] a test sets the Thursday hangs too, and the load from before a break no longer stops the steps', () => {
  // Thursday's hangs find their own last load by name (ADR-0026).
  const THURSDAY = { ...BUILD_HANG, name: 'Thursday max hangs', matchByName: true };
  const lastThursday = { sessionId: 'thu-limit', exercises: [{ ...hung(9).exercises[0], name: THURSDAY.name }] };
  const thursday = history => Loads.resolveForDay({
    exercise: THURSDAY, exerciseIndex: 0, sessionId: 'thu-limit', dateISO: '2026-09-10', days: [['2026-06-18', lastThursday], ['2026-09-07', testDay(24)]],
    benchmarks: { bodyweight: 70, maxHang20mm: 24, pullup1RM: 40, history }
  });
  assert(/prev 9kg/.test(trail(thursday([]))), trail(thursday([])));
  assertEq(thursday([hangTest('2026-09-07')]).suggestedKg, 14.5, 'three days after the test');

  // After a break the steps first stop at the load from before it (ADR-0023). A test in between sets that load aside as well.
  const days = { '2026-06-15': hung(15), '2026-09-07': testDay(24), '2026-09-14': hung(14.5) };
  assertEq(buildHang('2026-09-21', days).suggestedKg, 15, 'not tested: back to 15 kg first');
  assertEq(buildHang('2026-09-21', days, [hangTest('2026-09-07')]).suggestedKg, 16.5, 'tested: a whole step, up to the top of the range');
});

test('[IB-013] a mid-range start takes the layoff cut too, counted from the last time the lift was done at all', () => {
  const days = { '2026-06-15': hung(9), '2026-09-07': testDay(24) }, history = [hangTest('2026-09-07')];
  const on = (iso, more = {}, h = history, bm) => buildHang(iso, { ...days, ...more }, h, bm);
  assertEq(on('2026-09-17').suggestedKg, 14.5, 'ten days is not a layoff');
  const back = on('2026-10-05'); // 28 days: 3% a week after the first ten days
  assertEq(back.suggestedKg, 13);
  assert(/layoff decay ×0\.92 \(28 days since you last did this lift\)/.test(trail(back)), trail(back));
  assertEq(on('2026-10-05', { '2026-09-28': hung(5, 'mon-hangboard-base') }).suggestedKg, 14.5, 'hangs in another session count');
  assertEq(on('2026-10-05', { '2026-09-28': { ...hung(5, 'mon-hangboard-base'), exercises: [{ kind: 'pullup', actual: { kg: 20 } }] } }).suggestedKg, 13, 'pull-ups do not');
  assertEq(on('2026-10-05', { '2026-09-28': { sessionId: 'mon-hangboard-base', status: 'missed', exercises: [{ kind: 'hangboard', actual: {} }] } }).suggestedKg, 13, 'nor does a day that was only opened');
  assertEq(on('2026-10-05', { '2026-09-28': { sessionId: 'mon-hangboard-base', status: 'partial', exercises: [{ kind: 'hangboard', actual: {}, notes: 'skipped, finger sore' }] } }).suggestedKg, 13, 'nor a note');
  assertEq(on('2026-10-05', { '2026-09-28': { sessionId: 'mon-hangboard-base', status: 'completed', exercises: [{ kind: 'hangboard', actual: {} }] } }).suggestedKg, 14.5, 'a session marked completed does');

  // No test and no last load either: the first Build hangs ever, after a month off.
  assertEq(buildHang('2026-10-05', { '2026-09-07': hung(5, 'mon-hangboard-base') }).suggestedKg, 13);
  // This plan's log starts after the test, so nobody can say what was done in between.
  assertEq(buildHang('2026-10-05', { '2026-09-24': { sessionId: 'thu-limit', exercises: [] } }, history).suggestedKg, 14.5);
  assertEq(buildHang('2026-10-05', {}, history).suggestedKg, 14.5);
  // Assisted: less load means more help.
  const help = iso => on(iso, {}, [hangTest('2026-09-07', -10)], { maxHang20mm: -10 }).suggestedKg;
  assert(help('2026-10-05') < help('2026-09-14'), `${help('2026-10-05')} must be more help than ${help('2026-09-14')}`);
});

// A Build Monday whose hangs were only marked completed, or got what `actual` says.
const ticked = (kg = 14.5, { actual = {}, ex = {}, others = [], ...day } = {}) => ({
  sessionId: 'mon-hangboard-build', phase: 'build', status: 'completed', ...day, exercises: [{ kind: 'hangboard', actual, suggestedKg: kg, ...ex }, ...others]
});

test('[IB-013] [IB-154] time off ends with a session before that page, and with none that was only partly done', () => {
  const tested = { '2026-06-15': hung(9), '2026-09-07': testDay(24) }, logged = { '2026-06-15': { ...hung(12.5), phase: 'build' } };
  for (const [what, iso, days, history, more] of [
    ['a later session', '2026-10-05', tested, [hangTest('2026-09-07')], { '2026-10-12': hung(5, 'mon-hangboard-base') }],
    ['partly done', '2026-07-20', logged, [], { '2026-07-13': ticked(14.5, { status: 'partial' }) }],
    ['only a check-in', '2026-07-20', logged, [], { '2026-07-13': ticked(14.5, { status: undefined, readiness: { sleep: 4 } }) }]
  ]) {
    const [without, withIt] = [{}, more].map(add => buildHang(iso, { ...days, ...add }, history));
    assert(/days (since|off)/.test(trail(without)), `fixture, ${what}: ${trail(without)}`);
    assertEq([withIt.suggestedKg, trail(withIt)], [without.suggestedKg, trail(without)], what);
  }
});

test('[IB-154] a session marked completed without numbers is no time off, and the load goes on from the last one with numbers', () => {
  const logged = { '2026-06-15': hung(12.5) };
  assertEq(buildHang('2026-06-22', logged).suggestedKg, 14.5, 'fixture: a week after 12.5 kg on target');
  for (const [iso, days, what] of [
    ['2026-06-29', { ...logged, '2026-06-22': ticked() }, 'one Monday (was 12, "first time back" at that time)'],
    ['2026-07-13', { ...logged, '2026-06-22': ticked(), '2026-06-29': ticked(), '2026-07-06': ticked() }, 'three in a row (was 11.5)']
  ]) {
    const eff = buildHang(iso, days);
    assertEq(eff.suggestedKg, 14.5, `${what}: ${trail(eff)}`);
    assert(!/layoff|no load logged/.test(trail(eff)) && /completed without numbers/.test(trail(eff)), `${what}: ${trail(eff)}`);
  }
  assertEq(buildHang('2026-07-06', { ...logged, '2026-06-22': ticked(), '2026-06-29': hung(14.5) }).suggestedKg, 16.5, 'the next step needs its numbers');
  assertEq(buildHang('2026-07-06', { '2026-06-08': hung(13.5), '2026-06-15': ticked(15.5), '2026-06-22': ticked(15.5), '2026-06-29': hung(12.5) }).suggestedKg, 14.5, 'and three weeks with only a tick are no break, after which the steps would stop at 13.5 first');
  assert(/layoff decay ×0\.92 \(28 days since the last session that counts\)/.test(trail(buildHang('2026-07-20', { ...logged, '2026-06-22': ticked() }))), 'time off after it costs what it did');

  // Where the hangs may not have been done, the day counts for nothing, as if it had only been opened.
  const pullups = { kind: 'pullup', actual: { kg: 20, rpe: 8 } };
  for (const [what, entry] of [
    ['an older version of the app did not store the load', ticked(undefined, { ex: { suggestedKg: undefined } })],
    ['pain, so they may have been skipped', ticked(14.5, { readiness: { pain: { value: 7 } } })],
    ['numbers for the pull-ups only', ticked(14.5, { others: [pullups] })],
    ['a note on the hangs, which may say "skipped"', ticked(14.5, { ex: { notes: 'No time' } })],
    ['a note on the session', ticked(14.5, { sessionNotes: 'No hangs today' })],
    ['a Lighter day', ticked(12.5, { readiness: { sleep: 3, soreness: 3, fatigue: 3 } })],
    ['an effort that says more', ticked(14.5, { actual: { rpe: 10 } })]
  ]) {
    const [was, is] = ['partial', 'completed'].map(status => buildHang('2026-06-29', { ...logged, '2026-06-22': { ...entry, status } }));
    assertEq([is.suggestedKg, trail(is)], [was.suggestedKg, trail(was)], what);
    assert(is.suggestedKg < 14.5, `${what}: ${is.suggestedKg}`);
  }
  // "No pain" is no answer about how rested you are.
  assertEq(buildHang('2026-06-29', { ...logged, '2026-06-22': ticked(14.5, { readiness: { pain: { value: 0 } } }) }).suggestedKg, 14.5);
  // On the first Monday of a phase a sore finger or elbow holds the pull-ups at the last load too. That is no load to
  // go on from, or one such Monday would cost weeks of small steps (ADR-0014).
  const pull = status => Loads.resolveForDay({ exercise: BASE_PULL, exerciseIndex: 0, sessionId: 'mon-hangboard-build', dateISO: '2026-06-22', benchmarks: { bodyweight: 70, maxHang20mm: 24, pullup1RM: 40, history: [] },
    days: [['2026-06-08', { sessionId: 'mon-hangboard-base', phase: 'base', exercises: [{ kind: 'pullup', actual: { kg: 7, rpe: 8 } }] }],
      ['2026-06-15', { sessionId: 'mon-hangboard-build', phase: 'build', status, readiness: { pain: { value: 5 } }, exercises: [{ kind: 'pullup', suggestedKg: 7, actual: {} }] }],
      ['2026-06-22', { exercises: [], readiness: { pain: { value: 0 } } }]] });
  assertEq(['completed', 'partial'].map(status => pull(status).suggestedKg), [16.5, 16], 'the middle of the range. Only opened, that Monday counts as time off');
  // Thursday's hangs find theirs by name, in whatever session (ADR-0026).
  const THURSDAY = { ...BUILD_HANG, name: 'Thursday max hangs', matchByName: true };
  const thursday = (status, actual, sessionId) => ({ sessionId, status, exercises: [{ kind: 'campus', actual: {} }, { kind: 'hangboard', name: THURSDAY.name, suggestedKg: 14.5, actual }] });
  const eff = Loads.resolveForDay({ exercise: THURSDAY, exerciseIndex: 0, sessionId: 'thu-limit', dateISO: '2026-07-02', benchmarks: { bodyweight: 70, maxHang20mm: 24, pullup1RM: 40, history: [] },
    days: [['2026-06-18', thursday('partial', hung(12.5).exercises[0].actual, 'thu-limit')], ['2026-06-25', thursday('completed', {}, 'thu-power')]] });
  assertEq(eff.suggestedKg, 14.5, `Thursday: ${trail(eff)}`);
});

test('[IB-154] after a session with only a tick the load is at most one step above what it showed', () => {
  const walk = (days, readinessMultiplier) => ['2026-07-20', '2026-07-27', '2026-08-03', '2026-08-10'].map(iso => {
    const { suggestedKg } = buildHang(iso, days, [], {}, readinessMultiplier);
    days[iso] = ticked(suggestedKg, readinessMultiplier > 1 ? { readiness: { sleep: 5, soreness: 5, fatigue: 5 } } : {});
    return suggestedKg;
  });
  // Five weeks off and one Monday with a tick: 11, and then not 14.5 at once. First the 12.5 again (IB-256).
  assertEq(walk({ '2026-06-15': hung(12.5) }), [11, 12.5, 14.5, 14.5]);
  assert(/one step above the 11kg shown on 2026-07-20/.test(trail(buildHang('2026-07-27', { '2026-06-15': hung(15), '2026-07-20': ticked(11) }))));
  assertEq(walk({ '2026-06-08': ticked(), '2026-06-15': ticked() }), [12.5, 14.5, 14.5, 14.5], 'never a number: from the middle of the range, and back to it');
  // The loads under the ceiling of a finger-tweak return were lower too (ADR-0017).
  const back = { armedAt: '2026-06-20', ceilingPct: 0.85, lastRampIso: '2026-06-20', redFlagsAckAt: '2026-06-20' }, days = { '2026-06-15': hung(12.5), '2026-06-22': ticked(9.5) };
  for (const over of [{ stoppedAt: '2026-06-25' }, { endedAt: '2026-06-29' }]) assertEq(buildHang('2026-06-29', days, [], { fingerTweak: { ...back, ...over } }).suggestedKg, 11.5, JSON.stringify(over));

  // And nothing adds up without numbers: every Monday is a Push here.
  for (const [what, before, want] of [['never a number', {}, 15], ['12.5 kg logged first', { '2026-07-13': hung(12.5) }, 14.5]]) assertEq(walk(before, 1.05), [want, want, want, want], what);
});

test('[IB-154] a load that was only shown says nothing about how strong you are', () => {
  const days = { '2026-06-08': ticked(), '2026-06-15': ticked() }, on = (benchmarks, more) => buildHang('2026-06-22', { ...days, ...more }, [], benchmarks).suggestedKg;
  assertEq([on({}), on({ maxHang20mm: 14 }), on({ maxHang20mm: 24, bodyweight: 60 })], [14.5, 5.5, 15.5], 'the load follows the max and the bodyweight in Profile');
  // A higher max counts at once if it was tested or entered after the tick.
  assertEq(on({ maxHang20mm: 32, history: [hangTest('2026-06-20', 32)] }), 21.5);
  const at = when => ({ maxHang20mm: 32, updatedAt: when, at: { updatedAt: when, maxHang20mm: when } }), tickedAt = '2026-06-15T10:00:00.000Z', late = { '2026-06-15': { ...ticked(), updatedAt: tickedAt, at: { updatedAt: tickedAt, status: tickedAt } } };
  assertEq([on(at('2026-06-15T10:20:00.000Z'), late), on(at('2026-06-14T10:00:00.000Z'), late)], [21.5, 16.5]);
  // A new bodyweight is no new max.
  const [night, noon, after] = ['2026-06-14T10:00:00.000Z', tickedAt, '2026-06-15T10:20:00.000Z'];
  assertEq([night, after].map(maxAt => on({ maxHang20mm: 32, updatedAt: after, at: { updatedAt: after, bodyweight: after, maxHang20mm: maxAt } }, late)), [16.5, 21.5], noon);
  // With a logged load to go on from, the next one doesn't come from the max. So a max typed in Profile, here a lower
  // one after a finger-tweak return, is no reason to jump back to the load from before it.
  const back = { armedAt: '2026-06-16', ceilingPct: 0.85, lastRampIso: '2026-06-16', redFlagsAckAt: '2026-06-16', stoppedAt: '2026-07-07' }, changedAt = '2026-07-07T10:00:00.000Z';
  const inReturn = { '2026-06-15': hung(16), ...Object.fromEntries(['2026-06-22', '2026-06-29', '2026-07-06'].map(iso => [iso, ticked(9.5)])) };
  const next = maxHang20mm => buildHang('2026-07-13', inReturn, [], { fingerTweak: back, ...(maxHang20mm && { maxHang20mm, updatedAt: changedAt, at: { updatedAt: changedAt, maxHang20mm: changedAt } }) }).suggestedKg;
  assertEq([next(), next(20), next(28)], [11.5, 11.5, 11.5]);
  // Sore since: no more than the last load with numbers, also if that was in the phase before (ADR-0014).
  const sore = { exercise: BUILD_HANG, exerciseIndex: 0, sessionId: 'mon-hangboard-build', dateISO: '2026-06-22', benchmarks: { bodyweight: 70, maxHang20mm: 24, pullup1RM: 40, history: [] }, holdProgression: 'pain-amber' };
  assertEq(Loads.resolveForDay({ ...sore, days: [['2026-06-08', { ...hung(7.5, 'mon-hangboard-base'), phase: 'base' }], ['2026-06-15', ticked()], ['2026-06-22', { readiness: { pain: { value: 6 } }, exercises: [] }]] }).suggestedKg, 7.5);
  const hint = holdProgression => /to step up/.test(trail(Loads.resolveForDay({ ...sore, holdProgression, days: [['2026-06-15', ticked()]] })));
  assertEq([false, 'pain-amber', 'deload'].map(hint), [true, false, false], 'no hint about a step on a day without one');
  const texts = eff => ['completed without numbers', 'to step up'].map(text => trail(eff).includes(text));
  assertEq(texts(buildHang('2026-06-29', { '2026-06-15': hung(17), '2026-06-22': ticked(17) })), [true, false], 'steps stop at the top of the range');
  assertEq(texts(buildHang('2026-06-29', { ...inReturn, '2026-06-15': hung(12.5) }, [], { fingerTweak: { ...back, stoppedAt: undefined } })), [true, false], 'and in a finger-tweak return the ceiling decides');
});

test('[IB-013] a 1RM logged where the pull-ups usually sit is never next week\'s working load', () => {
  const day = (kind, kg) => ({ sessionId: 'mon-hangboard-base', exercises: [
    { kind: 'hangboard', actual: { rpe: 8 } }, { kind: 'hangboard', actual: { kg: 6, rpe: 8.5, sets: 2, reps: 3 } },
    { kind, name: kind === 'test' ? '1RM weighted pull-up' : 'Weighted pull-ups', actual: { kg, rpe: 8, sets: 5, reps: 5 } }
  ] });
  const next = (days, history = [], exercise = BASE_PULL, exerciseIndex = 2) => Loads.resolveForDay({
    exercise, exerciseIndex, sessionId: 'mon-hangboard-base', dateISO: '2026-09-14', days: Object.entries(days),
    benchmarks: { bodyweight: 70, maxHang20mm: 24, pullup1RM: 40, history }
  });
  const testWeek = { '2026-09-07': day('test', 40) };
  assertEq(next(testWeek, [hangTest('2026-09-07', null, 40)]).suggestedKg, 16.5, 'the middle of the Base band');
  const unsaved = next({ '2026-05-25': day('pullup', 14), ...testWeek });
  assert(/prev 14kg/.test(trail(unsaved)), `logged but not saved as a max: the last real pull-ups still count, got ${trail(unsaved)}`);
  assert(/prev 6kg/.test(trail(next(testWeek, [], { kind: 'hangboard', loadPctRange: [0.8, 0.85], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 3 }, 1))),
    'the hangs of that day do carry over');
});

// The first Build Monday (week 7): Base hangs on Thursday, then the retest that sets them aside.
const newPhase = (iso, days, holdProgression = null, benchmarks = {}, exercise = BUILD_HANG, readinessMultiplier = 1) => Loads.resolveForDay({
  exercise, exerciseIndex: 0, sessionId: 'mon-hangboard-build', dateISO: iso, days: Object.entries(days).sort(), holdProgression, readinessMultiplier,
  benchmarks: { bodyweight: 70, maxHang20mm: 24, pullup1RM: 40, history: [hangTest('2026-09-07')], ...benchmarks }
});
const ENDED_BASE = { '2026-09-03': hung(5, 'thu-limit'), '2026-09-07': testDay(24) };
const sore = (kg, pain = { value: 4 }) => ({ ...hung(kg), readiness: { pain } });
const fine = { readiness: { pain: { value: 1 } } };
const rated = (day, rpe) => ({ ...day, exercises: day.exercises.map(ex => ({ ...ex, actual: { ...ex.actual, rpe } })) });

test('[IB-121] on a day with pain, a new phase starts no heavier than the last load', () => {
  assertEq(newPhase('2026-09-14', ENDED_BASE).suggestedKg, 14.5, 'fixture: without pain it starts mid-range');
  for (const cause of ['pain-amber', 'pain-red']) {
    const held = newPhase('2026-09-14', ENDED_BASE, cause);
    assertEq(held.suggestedKg, 5, cause);
    assert(held.reason.some(r => r.startsWith(cause.replace('-', ' ')) && /progression held.*your last load, 5kg/.test(r)), trail(held));
  }
  for (const cause of ['retest', 'deload', 'taper', 'early-cut', true]) assertEq(newPhase('2026-09-14', ENDED_BASE, cause).suggestedKg, 14.5, `${cause}: a recovery week keeps the phase's own load`);

  // Which load is the last one.
  const last = (days, bm) => newPhase('2026-09-14', days, 'pain-amber', bm);
  const pull = { kind: 'pullup', actual: { kg: 2 } }, day = (...exercises) => ({ sessionId: 'x', exercises });
  const heavier = last({ '2026-09-03': hung(20, 'thu-limit') });
  assertEq(heavier.suggestedKg, 14.5, 'a last load above the start changes nothing');
  assert(!/last load/.test(trail(heavier)), trail(heavier));
  assertEq(last({}).suggestedKg, 14.5, 'no load yet: nothing to compare with');
  assertEq(last({ '2026-09-03': hung(5, 'thu-limit'), '2026-09-14': hung(3) }).suggestedKg, 5, 'not the one logged today');
  assertEq(last({ '2026-09-01': hung(6, 'mon-hangboard-base'), '2026-09-03': day({ kind: 'hangboard', actual: { kg: -10 } }, hung(5).exercises[0], pull), '2026-09-05': day({ kind: 'hangboard', actual: { rpe: 8 } }, pull) }).suggestedKg, 5,
    'the heaviest hang of the latest day that has one');
  assertEq(last({ '2026-08-17': hung(5, 'thu-limit') }, { history: [] }).suggestedKg, 4.5, 'after a break it takes the cut as well');
  assertEq(last({ '2026-09-03': hung(-25, 'thu-limit') }, { maxHang20mm: -10 }).suggestedKg, -25, 'assisted: no less help than last time');
});

test('[IB-205] on a day with pain, a new phase starts no heavier either if the sessions before it were only marked as completed', () => {
  const base = (kg, more) => ticked(kg, { sessionId: 'thu-limit', phase: 'base', ...more }); // the load that the page showed
  const on = (days, cause = 'pain-amber') => newPhase('2026-09-14', { '2026-09-03': base(5), '2026-09-07': testDay(24), ...days }, cause);
  assertEq(on({}, null).suggestedKg, 14.5, 'fixture');
  const held = on({});
  assertEq(held.suggestedKg, 5);
  assert(/progression held.*your last load, 5kg/.test(trail(held)), trail(held));
  assertEq(on({ '2026-09-10': { readiness: { pain: { value: 4 } } } }, null).suggestedKg, 5, 'and without an answer since the pain');
  for (const [what, days, kg] of [
    ['only the effort was logged', { '2026-09-03': base(5, { status: 'partial', actual: { rpe: 8 } }) }, 5],
    ['more was hung than shown', { '2026-09-03': base(5, { actual: { kg: 6, rpe: 8 } }) }, 6],
    ['a page that was only opened', { '2026-09-03': base(5, { status: 'partial' }) }, 14.5],
    ['a page without a load', { '2026-09-03': base(null) }, 14.5],
    ['the last one with numbers was heavier', { '2026-09-01': hung(6, 'mon-hangboard-base') }, 5],
    ['it was lighter, and nobody says how the one after it went', { '2026-09-01': hung(4, 'mon-hangboard-base') }, 4],
    ['the numbers came later', { '2026-09-04': hung(6, 'thu-limit') }, 6],
    ['another lift', { '2026-09-03': base(5, { ex: { kind: 'pullup' } }) }, 14.5]
  ]) assertEq(on(days).suggestedKg, kg, what);

  // Within a phase each of the two loads counts with the check-in of its own day.
  const build = (day, more) => ({ ...day, phase: 'build', ...more }), thu = { sessionId: 'thu-limit' };
  const later = (...days) => newPhase('2026-09-28', { '2026-09-14': build(hung(14.5), fine), ...Object.fromEntries(days) }, 'pain-amber').suggestedKg;
  const hurt = ['2026-09-17', build(sore(11), thu)];
  assertEq([later(), later(hurt)], [14.5, 11], 'fixture');
  assertEq(later(hurt, ['2026-09-24', ticked(8.5, { ...thu, ...fine })]), 11, 'a page ticked since then, on a day without pain, takes nothing back');
});

test('[IB-121] the first check-in without pain starts the phase, as if it had begun that day', () => {
  const next = (days, ...rest) => newPhase('2026-09-21', { ...ENDED_BASE, '2026-09-21': fine, ...days }, ...rest);
  const started = next({ '2026-09-14': sore(5) });
  assertEq(started.suggestedKg, 14.5, 'the 5 kg were a day with pain, not the load of this phase');
  assert(/midpoint/.test(trail(started)) && /last session like this was after a check-in with pain, so its load doesn't count/.test(trail(started)), trail(started));
  assertEq(next({ '2026-09-14': sore(5, { settledByMorning: false }) }).suggestedKg, 14.5, 'worse this morning, without a number');
  assertEq(newPhase('2026-09-28', { ...ENDED_BASE, '2026-09-14': sore(5), '2026-09-21': sore(5), '2026-09-28': fine }).suggestedKg, 14.5, 'after two such weeks');
  assertEq([13, 15].map(kg => newPhase('2026-09-28', { ...ENDED_BASE, '2026-09-14': sore(kg), '2026-09-21': sore(5), '2026-09-28': fine }).suggestedKg), [14.5, 14.5], 'also if the first of them was heavier');

  // Silence is no answer.
  const silent = next({ '2026-09-14': sore(5), '2026-09-21': {} });
  assertEq(silent.suggestedKg, 5, 'no check-in: the last load');
  assert(/no check-in without pain yet — progression held/.test(trail(silent)), trail(silent));
  assertEq(newPhase('2026-09-28', { ...ENDED_BASE, '2026-09-14': sore(5), '2026-09-21': hung(7), '2026-09-28': fine }).suggestedKg, 14.5, 'and the phase starts with the first answer');
  assertEq(newPhase('2026-09-28', { ...ENDED_BASE, '2026-09-14': sore(5), '2026-09-21': { ...hung(7), ...fine }, '2026-09-28': fine }).suggestedKg, 9, 'a light first day without pain, as above');
  assertEq(next({ '2026-09-14': sore(5), '2026-09-17': fine, '2026-09-21': {} }).suggestedKg, 14.5, 'the last answer was that it is fine');

  // Everything else carries on from the last session, as before.
  assertEq(next({ '2026-09-14': hung(5) }).suggestedKg, 7, 'a light first day without pain: one step up');
  assertEq(next({ '2026-09-14': sore(5, { value: 2 }) }).suggestedKg, 7, 'green pain does not hold a load');
  assertEq(next({ '2026-09-14': sore(15) }).suggestedKg, 16.5, 'pain, but the full load was done');
  assertEq([fine, {}].map(today => next({ '2026-09-14': sore(13), '2026-09-21': today }).suggestedKg), [15, 13], 'or nearly: the answer "no pain" must not cost kilos');
  assertEq(newPhase('2026-09-28', { ...ENDED_BASE, '2026-09-14': hung(14), '2026-09-21': sore(14), '2026-09-28': fine }).suggestedKg, 16, 'the phase had begun already');
  for (const over of [{ endedAt: '2026-09-20' }, { stoppedAt: '2026-09-20' }]) {
    const fingerTweak = { armedAt: '2026-09-10', ceilingPct: 0.8, lastRampIso: '2026-09-10', ...over };
    assertEq(next({ '2026-09-14': sore(5) }, null, { fingerTweak }).suggestedKg, 7, `a finger-tweak return is left step by step, ${JSON.stringify(over)}`);
  }
  const running = { armedAt: '2026-09-17', ceilingPct: 0.87, lastRampIso: '2026-09-17' }, stopped = { ...running, stoppedAt: '2026-09-20' };
  assertEq(next({ '2026-09-14': sore(5) }, null, { fingerTweak: running }).suggestedKg, 7, 'and gone through step by step');
  assertEq(next({ '2026-09-14': sore(5) }, null, { fingerTweak: stopped }).suggestedKg, 7, 'also when nothing was hung during it');
  assertEq(newPhase('2026-09-28', { ...ENDED_BASE, '2026-09-14': sore(5), '2026-09-21': sore(5), '2026-09-28': fine }, null, { fingerTweak: stopped }).suggestedKg, 7, 'and when the finger was sore again after it');
  assertEq(next({ '2026-09-14': sore(5) }, null, { fingerTweak: { ...running, armedAt: '2026-09-23' } }).suggestedKg, 14.5, 'a return that started later says nothing about this day');
  const pullups = { kind: 'pullup', loadPctRange: [0.8, 0.85], rpeRange: [8, 9], prescribedSets: 4, prescribedReps: 4 }, sorePullups = { exercises: [{ kind: 'pullup', actual: { kg: 12, rpe: 8.5, sets: 4, reps: 4 } }] };
  assertEq([null, running].map(fingerTweak => next({ '2026-09-14': { ...sore(5), ...sorePullups } }, null, { fingerTweak, history: [] }, pullups).suggestedKg), [21, 14], 'the pull-ups too');
});

test('[IB-186] after pain nothing goes up until a check-in without pain, however long that takes', () => {
  const pain = value => ({ readiness: { pain: { value } } }), first = { ...ENDED_BASE, '2026-09-14': hung(14.5) };
  const on = (iso, days, ...rest) => newPhase(iso, { ...first, ...days }, ...rest);
  assertEq(on('2026-09-21', {}).suggestedKg, 16.5, 'fixture: without pain a step');
  const silent = on('2026-09-21', { '2026-09-17': pain(3) });
  assertEq([silent.suggestedKg, silent.isMost], [14.5, true], 'pain on Thursday, no answer on Monday');
  assert(/no check-in without pain yet — progression held \(ADR-0014\)/.test(trail(silent)), trail(silent));
  assertEq(on('2026-09-21', { '2026-09-17': { readiness: { pain: { settledByMorning: false } } } }).suggestedKg, 14.5, 'worse this morning');
  const weeks = { '2026-09-17': pain(3), '2026-09-21': hung(14.5), '2026-09-28': hung(14.5) };
  assertEq(on('2026-10-05', weeks).suggestedKg, 14.5, 'three weeks later');
  assertEq(on('2026-10-05', { ...weeks, '2026-10-05': fine }).suggestedKg, 16.5, 'one tap, and the step comes');
  assertEq(on('2026-10-05', { ...weeks, '2026-10-01': pain(2) }).suggestedKg, 16.5, 'on any day');
  assertEq(on('2026-09-21', { '2026-09-17': pain(3) }, 'deload').reason.filter(r => /held/.test(r)), ['no check-in without pain yet — progression held (ADR-0014)'], 'the pain comes first, also in a recovery week');

  // An easy session raises nothing either, with a sore finger today or without an answer.
  const easy = rpe => ({ '2026-09-14': rated(hung(16), rpe) }), sored = { '2026-09-21': pain(4) };
  assertEq(on('2026-09-21', easy(7)).suggestedKg, 17, 'fixture: it does without pain');
  for (const cause of ['pain-amber', 'pain-red']) {
    const eff = on('2026-09-21', { ...easy(7), ...sored }, cause);
    assertEq(eff.suggestedKg, 16, cause);
    assert(/progression held/.test(trail(eff)) && /prev 16kg/.test(trail(eff)), trail(eff));
  }
  assertEq(on('2026-09-21', { ...easy(7), '2026-09-17': pain(4) }).suggestedKg, 16, 'no answer');
  const [set] = hung(16).exercises, noSets = { '2026-09-14': { ...hung(16), exercises: [{ ...set, actual: { kg: 16, rpe: 7 } }] } };
  const held = [{}, { '2026-09-17': pain(4) }].map(more => on('2026-09-21', { ...noSets, ...more }));
  assertEq(held.map(eff => [eff.suggestedKg, eff.reason.filter(r => /progression held/.test(r)).length]), [[17, 0], [16, 1]], 'also said where only the effort would have raised it');
  const normal = { '2026-09-14': { ...hung(16), exercises: [{ ...set, actual: { kg: 16, rpe: 8.5 } }] } };
  const pushed = [{}, { '2026-09-17': pain(4) }].map(more => on('2026-09-21', { ...normal, ...more }, null, {}, BUILD_HANG, 1.05));
  assertEq(pushed.map(eff => [eff.suggestedKg, eff.reason.filter(r => /held/.test(r))]), [[17, []], [16, ['no check-in without pain yet — progression held (ADR-0014)', 'readiness Push held — ×1.05 not applied (ADR-0019)']]], 'nor does a Push');
  assertEq(on('2026-09-21', normal, 'deload', {}, BUILD_HANG, 1.05).reason.filter(r => /held/.test(r)), ['readiness Push held — ×1.05 not applied (ADR-0019)'], 'a recovery week is on the page anyway');
  const twice = newPhase('2026-09-21', { ...ENDED_BASE, '2026-09-14': { ...sore(5), phase: 'build' }, '2026-09-17': { ...hung(4, 'thu-limit'), phase: 'build', ...pain(4) } });
  assertEq([twice.suggestedKg, twice.reason.filter(r => /progression held/.test(r))], [4, ['no check-in without pain yet — progression held (ADR-0014): no more than your last load, 4kg']], 'and said once');
  assertEq(on('2026-09-21', easy(7), 'deload').suggestedKg, 17, 'in a recovery week without pain an easy load still comes back up (ADR-0019)');
  assertEq(on('2026-09-21', { ...easy(9.5), '2026-09-17': pain(4) }).suggestedKg, 14, 'a load that was too hard still goes down');
  // Help on an assisted load is held as well.
  const assisted = { ...easy(7), '2026-09-14': rated(hung(-10), 7) };
  assertEq([null, 'pain-red'].map(cause => on('2026-09-21', { ...assisted, ...(cause ? sored : {}) }, cause, { maxHang20mm: -4 }).suggestedKg), [-9.5, -10]);
  // The pull-ups go the same way, and a max tested since is no answer: the load doesn't start anew from it.
  const pullups = { kind: 'pullup', loadPctRange: [0.8, 0.85], rpeRange: [8, 9], prescribedSets: 4, prescribedReps: 4 }, pulled = { exercises: [{ kind: 'pullup', actual: { kg: 14, rpe: 8.5, sets: 4, reps: 4 } }] };
  assertEq([{}, { '2026-09-17': pain(4) }].map(more => on('2026-09-21', { '2026-09-14': { ...hung(14.5), ...pulled }, ...more }, null, { history: [] }, pullups).suggestedKg), [16, 14]);
  const newMax = more => on('2026-09-21', { '2026-09-17': pain(3), ...more }, null, { maxHang20mm: 30, history: [hangTest('2026-09-19', 30)] }).suggestedKg;
  assertEq([newMax({}), newMax({ '2026-09-21': fine })], [14.5, 19.5], 'with one it does');
  // Days ahead go by the last answer, too, because they follow from the last session.
  withToday('2026-09-18', () => assertEq(on('2026-09-21', { '2026-09-17': pain(3) }).suggestedKg, 14.5, 'looking ahead'));
});

test('[IB-186] after pain a session that was done without its kilos counts with the load it showed', () => {
  const pain = value => ({ readiness: { pain: { value } } }), inBuild = (...hang) => ({ ...hung(...hang), phase: 'build' }), first = { ...ENDED_BASE, '2026-09-14': inBuild(14.5) };
  const on = days => newPhase('2026-09-28', { ...first, ...days }), lighter = { '2026-09-21': ticked(12.5, { readiness: { sleep: 3, soreness: 3, fatigue: 2 } }) };
  assertEq(on(lighter).suggestedKg, 14.5, 'fixture: without pain a Lighter day only counts for itself');
  const held = on({ ...lighter, '2026-09-24': pain(4) });
  assertEq(held.suggestedKg, 12.5, trail(held));
  assertEq(held.reason.filter(r => /held/.test(r)), ['no check-in without pain yet — progression held (ADR-0014): no more than your last load, 12.5kg']);
  assertEq(on({ ...lighter, '2026-09-24': inBuild(15, 'thu-limit'), '2026-09-26': pain(4) }).suggestedKg, 12.5, 'also with another session in between');
  assertEq(on({ ...lighter, '2026-09-24': pain(4), '2026-09-26': pain(1) }).suggestedKg, 14.5, 'a clear answer ends it');
  assertEq(on({ '2026-09-16': ticked(9), '2026-09-21': inBuild(14.5), '2026-09-24': pain(4) }).suggestedKg, 14.5, 'a load logged since then says more');
  const skipped = { '2026-09-21': { ...ticked(12.5), status: 'partial' } };
  assertEq(on({ ...skipped, '2026-09-24': pain(4) }).suggestedKg, 14.5, 'and a session that was only opened says nothing');
  assertEq(newPhase('2026-09-28', { ...first, ...lighter, '2026-09-24': inBuild(15, 'thu-limit'), '2026-09-26': pain(4) }, null, { history: [hangTest('2026-09-22')] }).suggestedKg, 14.5, 'nor does one from before a max test: mid-range of the new max');
});

test('[IB-186] with pain the reasons always name it, once', () => {
  const only = (kg, iso = '2026-09-14') => ({ [iso]: { ...sore(kg), exercises: [{ kind: 'hangboard', actual: { kg } }] } });
  const lines = (days, cause, ...rest) => { const eff = newPhase('2026-09-21', { ...ENDED_BASE, ...days }, cause, ...rest); return [eff.suggestedKg, eff.reason.filter(r => /held/.test(r))]; };
  assertEq(lines(only(5)), [5, ['no check-in without pain yet — progression held (ADR-0014)']], 'a phase that waits, and only the kilos were logged');
  assertEq(lines(only(5), 'pain-amber'), [5, ['pain amber — progression held (ADR-0014)']]);
  assertEq(lines({ ...only(5), '2026-09-21': fine }), [14.5, []], 'and it starts with a clear answer');
  assertEq(lines({}, 'pain-red'), [5, ['pain red — progression held (ADR-0014): no more than your last load, 5kg, less 14 days off']], 'the last load of Base');
});

test('[IB-121] after a day with pain, a phase does not start on a day without a check-in', () => {
  const pain = value => ({ readiness: { pain: { value } } }), on = (iso, days, ...rest) => newPhase(iso, { ...ENDED_BASE, ...days }, ...rest);
  const skipped = on('2026-09-21', { '2026-09-14': pain(6) });
  assertEq(skipped.suggestedKg, 5, 'the hangs of the sore Monday were skipped: the last load of Base');
  assert(/no check-in without pain yet — progression held \(ADR-0014\): no more than your last load, 5kg, less 14 days off$/.test(trail(skipped)), trail(skipped));
  assertEq(on('2026-09-17', { '2026-09-14': { ...hung(7, 'thu-limit'), ...pain(4) } }).suggestedKg, 7, 'another session was the sore one');
  const pushed = on('2026-09-17', { '2026-09-14': { ...hung(10, 'thu-limit'), ...pain(4) } }, null, {}, BUILD_HANG, 1.05);
  assertEq(pushed.suggestedKg, 10, `a Push adds nothing to the last load: ${trail(pushed)}`);
  const inReturn = on('2026-09-17', { '2026-09-14': { ...hung(7, 'thu-limit'), ...pain(4) } }, null, { fingerTweak: { armedAt: '2026-09-15', ceilingPct: 0.85, lastRampIso: '2026-09-15' } });
  assert(/your last load, 7kg/.test(trail(inReturn)) && !/starts/.test(trail(inReturn)), `in a return no check-in starts the loads of a phase: ${trail(inReturn)}`);
  assertEq(on('2026-09-14', { '2026-09-12': pain(4) }).suggestedKg, 5, 'a check-in on a rest day counts');
  assertEq(on('2026-09-14', { '2026-09-12': pain(4), '2026-09-13': pain(1) }).suggestedKg, 14.5, 'the last one does');
  assertEq(on('2026-09-14', { '2026-09-12': pain(4), '2026-09-14': fine }).suggestedKg, 14.5, 'today it is fine');
  const testedSore = { '2026-09-03': { ...hung(5, 'thu-limit'), ...pain(4) } };
  assertEq(on('2026-09-14', testedSore).suggestedKg, 5, 'a max hang that was tested since is no answer');
  assertEq(on('2026-09-21', { ...testedSore, '2026-09-14': hung(5), '2026-09-21': fine }).suggestedKg, 14.5, 'so the phase starts only once there is one');
});

test('[IB-317] a max hang that was tested since the pain changes no load: it is as if the pain had come with the test', () => {
  const thursday = kg => hung(kg, 'thu-limit'), seen = new Set();
  for (const [what, log] of Object.entries({
    'nothing since': {},
    'held since': { '2026-09-14': hung(5) },
    'less on Thursday': { '2026-09-14': hung(10), '2026-09-17': thursday(7) },
    'only marked as completed': { '2026-09-14': ticked(5) },
    'marked as completed after one with numbers': { '2026-09-14': hung(10), '2026-09-17': { ...ticked(12), sessionId: 'mon-hangboard-build' } }
  })) for (const answer of [{}, fine, { readiness: { pain: { value: 4 } } }]) {
    const [before, sameDay] = ['2026-09-06', '2026-09-07'].map(day => newPhase('2026-09-21', { '2026-09-03': thursday(8), [day]: { readiness: { pain: { value: 4 } } }, ...log, '2026-09-21': answer }));
    assertEq([before.suggestedKg, trail(before)], [sameDay.suggestedKg, trail(sameDay)], `${what}, ${JSON.stringify(answer)}`);
    seen.add(before.suggestedKg);
  }
  assert(seen.size > 3, `fixture: ${[...seen]}`);
});

test('[IB-239] after a day with pain, a Push adds nothing to a load that comes from the max alone', () => {
  const push = days => newPhase('2026-09-17', { '2026-09-07': testDay(24), '2026-09-10': { readiness: { pain: { value: 4 } } }, ...days }, null, {}, BUILD_HANG, 1.05);
  const held = push({});
  assertEq([held.suggestedKg, /Push held/.test(trail(held))], [14.5, true], 'nobody has said yet that the pain is gone');
  assertEq([push({ '2026-09-14': fine }), push({ '2026-09-17': fine })].map(eff => eff.suggestedKg), [15, 15], 'now somebody has');
});

test('[IB-121] the finger is still sore: no more than on the last sore day, whatever Thursday was', () => {
  const again = (days, cause = 'pain-amber') => newPhase('2026-09-21', { ...ENDED_BASE, '2026-09-21': { readiness: { pain: { value: 4 } } }, ...days }, cause);
  assertEq(again({ '2026-09-14': sore(5) }).suggestedKg, 5);
  const thursday = again({ '2026-09-14': sore(7.5), '2026-09-17': hung(14.5, 'thu-limit') });
  assertEq(thursday.suggestedKg, 7.5, 'a good Thursday in between');
  assert(!/that session was|so its load/.test(trail(thursday)), trail(thursday));
  // The other way round: the session like this was the good one.
  const alternating = { '2026-09-17': { ...hung(14.5), ...fine }, '2026-09-21': { ...hung(10, 'thu-limit'), readiness: { pain: { value: 4 } } } };
  assertEq(newPhase('2026-09-24', { ...ENDED_BASE, ...alternating }, 'pain-amber').suggestedKg, 10, 'three days after a sore one');
  assertEq(again({ '2026-09-14': hung(14.5), '2026-09-17': hung(9, 'thu-limit') }).suggestedKg, 14.5, 'in the middle of a phase the load is held, not lowered (ADR-0014)');
});

test('[IB-121] a sore day that felt too hard counts: one step back, with or without pain the next time', () => {
  const hard = { '2026-09-14': rated(sore(5), 9.5) };
  assertEq(newPhase('2026-09-21', { ...ENDED_BASE, ...hard, '2026-09-21': fine }).suggestedKg, 3);
  assertEq(newPhase('2026-09-21', { ...ENDED_BASE, ...hard }, 'pain-amber').suggestedKg, 3);
});

test('[IB-121] in a second Build block a sore finger does not go back to the loads of the first one', () => {
  const inPhase = (phase, day) => ({ ...day, phase }), days = { '2026-07-13': inPhase('build', hung(16)), '2026-08-20': inPhase('base', hung(8, 'thu-limit')), '2026-09-07': inPhase('base', sore(5)) };
  days['2026-09-07'].sessionId = 'mon-hangboard-base';
  const second = cause => newPhase('2026-09-14', { ...days, ...(cause ? {} : { '2026-09-14': fine }) }, cause, { history: [] });
  assertEq(second().suggestedKg, 13.5, 'fixture: without pain the first block still counts, less the cut for the time since');
  const held = second('pain-amber');
  assertEq(held.suggestedKg, 5, 'no heavier than the last load');
  assert(/your last load, 5kg/.test(trail(held)), trail(held));
  // And the first check-in without pain starts the second block.
  Object.assign(days, { '2026-09-14': inPhase('build', sore(5)), '2026-09-21': fine });
  assertEq(newPhase('2026-09-21', days, null, { history: [] }).suggestedKg, 14.5);
});

test('[IB-121] REGRESSION: after a Build with a sore finger, the next one does not start from its loads', () => {
  const inPhase = (phase, day) => ({ ...day, phase });
  const days = { '2026-07-13': inPhase('build', sore(10)), '2026-07-20': inPhase('build', sore(10)), '2026-09-07': inPhase('base', { ...hung(8, 'thu-limit'), ...fine }) };
  const next = (iso, more = {}, bm) => newPhase(iso, { ...days, ...more }, null, { history: [], ...bm });
  const first = next('2026-09-14');
  assertEq(first.suggestedKg, 14.5, 'it was 8.5, and three weeks later still 12');
  assert(/midpoint/.test(trail(first)) && !/with pain/.test(trail(first)), `nothing was held back in this phase: ${trail(first)}`);
  assertEq(next('2026-09-21', { '2026-09-14': inPhase('build', { ...hung(14.5), ...fine }) }).suggestedKg, 16.5, 'and goes on from there');
  assertEq(next('2026-09-14', {}, { fingerTweak: { armedAt: '2026-07-21', ceilingPct: 0.87, lastRampIso: '2026-08-04', stoppedAt: '2026-08-11' } }).suggestedKg, 14.5, 'also with a finger-tweak return in between');
  // Sore again just before it: no answer today counts like pain today, and then nothing starts.
  const sored = { '2026-09-07': inPhase('base', hung(12, 'thu-limit')), '2026-09-10': { readiness: { pain: { value: 4 } } } };
  const [unanswered, pain] = [null, 'pain-amber'].map(cause => newPhase('2026-09-14', { ...days, ...sored }, cause, { history: [] }));
  assertEq([unanswered.suggestedKg, pain.suggestedKg], [8.5, 8.5], 'no more than the last load, and no more than in the first block');
  assert(/no check-in without pain yet — progression held \(ADR-0014\)/.test(trail(unanswered)), trail(unanswered));
});

test('[IB-201] a load that stays the same because last time had fewer sets or reps says so, like after a recovery week', () => {
  const did = (actual, rpe = 8.5) => ({ sessionId: 'mon-hangboard-build', exercises: [{ kind: 'hangboard', actual: { kg: 12.5, sets: 2, reps: 4, rpe, ...actual } }] });
  const next = (day, ...rest) => newPhase('2026-09-21', { '2026-09-14': day }, ...rest), says = eff => /last time had .*/.exec(eff.reason.join('\n'))?.[0] ?? null;
  const SETS = "last time had 1 of today's 2 sets. Do them all to step up", REPS = "last time had 3 of today's 4 reps per set. Do them all to step up";
  const BOTH = "last time had 1 of today's 2 sets and 3 of today's 4 reps per set. Do them all to step up", missed = (what, unlogged, log) => `last time had ${what}, and you logged no ${unlogged}. Do them all and log ${log} to step up`;
  assertEq([next(did()), next(did({ sets: 1 }))].map(eff => eff.suggestedKg), [14.5, 12.5], 'fixture');
  for (const [what, eff, expected] of [
    ['a set short', next(did({ sets: 1 })), SETS],
    ['a hang short', next(did({ reps: 3 })), REPS],
    ['both', next(did({ sets: 1, reps: 3 })), BOTH],
    ['no RPE either', next(did({ sets: 1 }, null)), missed("1 of today's 2 sets", 'RPE', 'the RPE')],
    ['no sets either', next(did({ sets: undefined, reps: 3 })), missed("3 of today's 4 reps per set", 'sets', 'the sets')],
    ['neither', next(did({ sets: undefined, reps: 3 }, null)), missed("3 of today's 4 reps per set", 'sets and no RPE', 'both')],
    ['on target', next(did()), null],
    ['more than asked for', next(did({ sets: 3, reps: 5 })), null],
    ['no sets logged, which has a sentence of its own', next(did({ sets: undefined })), null],
    ['too hard anyway', next(did({ sets: 1 }, 9.5)), null],
    ['at the top of its RPE range', next(did({ sets: 1 }, 9)), null],
    ['so easy that the load goes up without it', next(did({ sets: 1 }, 7)), null],
    ['as easy, but 5% of so few kilos is nothing', next(did({ kg: 1, sets: 1 }, 7), null, { maxHang20mm: 10 }), SETS],
    ['at the top of the range', next(did({ kg: 16.5, sets: 1 })), null],
    ['a recovery week now', next(did({ sets: 1 }), 'deload'), null],
    ['the first day back', newPhase('2026-10-05', { '2026-09-14': did({ sets: 1 }) }), null],
    ['pain since, and no answer today', newPhase('2026-09-21', { '2026-09-14': did({ sets: 1 }), '2026-09-16': { readiness: { pain: { value: 4 } } } }), null],
    ['a Lighter day now', next(did({ sets: 1 }), null, {}, BUILD_HANG, 0.85), null]
  ]) assertEq(says(eff), expected, `${what}: ${trail(eff)}`);
});

test('[IB-181] a load that stays the same for want of an RPE says so, and only where one on target would raise it', () => {
  // Two sets of four hangs with 12.5 kg a week ago. Without an RPE it is 12.5 again, with one on target 14.5.
  const unrated = (kg = 12.5, actual = {}) => ({ sessionId: 'mon-hangboard-build', exercises: [{ kind: 'hangboard', actual: { kg, sets: 2, reps: 4, ...actual } }] });
  const saysSo = eff => /you logged no RPE last time\. Log it to step up/.test(trail(eff));
  const next = (day, ...rest) => newPhase('2026-09-21', { '2026-09-14': day }, ...rest);
  assertEq([unrated(), rated(unrated(), 8.5)].map(day => next(day).suggestedKg), [12.5, 14.5], 'fixture');

  const fingerTweak = { armedAt: '2026-09-10', ceilingPct: 0.85, lastRampIso: '2026-09-10' }; // no more than 9.5 kg
  for (const [what, eff, expected] of [
    ['an ordinary week', next(unrated()), true],
    ['a Push', next(unrated(), null, {}, BUILD_HANG, 1.05), true],
    ['just below the top of the range', next(unrated(16)), true],
    ['a finger-tweak return, below its cap', next(unrated(7), null, { fingerTweak }), true],
    ['at its cap', next(unrated(9.5), null, { fingerTweak }), false],
    ['at the top of the range', next(unrated(16.5)), false],
    ['above it', next(unrated(18)), false],
    ['a set short', next(unrated(12.5, { sets: 1 })), false],
    ['a hang short', next(unrated(12.5, { reps: 3 })), false],
    ['no sets either, so the RPE alone would not do', next(unrated(12.5, { sets: undefined })), false],
    ['an RPE at the top of its target', next(rated(unrated(), 9)), false],
    ['a Lighter day', next(unrated(), null, {}, BUILD_HANG, 0.85), false],
    ['the first day back', newPhase('2026-10-05', { '2026-09-14': unrated() }), false],
    ...['pain-red', 'pain-amber', 'retest', 'deload', 'taper', 'early-cut'].map(cause => [cause, next(unrated(), cause), false]),
    ['pain since, and no answer today', newPhase('2026-09-21', { '2026-09-14': unrated(), '2026-09-16': { readiness: { pain: { value: 4 } } } }), false],
    ['only ticked since, which has a sentence of its own', newPhase('2026-09-28', { '2026-09-14': unrated(), '2026-09-21': ticked(12.5) }), false],
    ['nothing logged yet', newPhase('2026-09-21', {}), false]
  ]) assertEq(saysSo(eff), expected, `${what}: ${trail(eff)}`);

  // It names all that is missing. Reps that are missing cost no step.
  const says = (rpe, actual) => /you logged no .*/.exec(next(rated(unrated(12.5, actual), rpe)).reason.join('\n'))?.[0], [noSets, noReps] = [{ sets: undefined }, { reps: undefined }];
  assertEq([says(8.5, noSets), says(null, noSets), says(null, noReps), says(8.5, noReps), says(9.5, noSets)],
    ['you logged no sets last time. Log them to step up', 'you logged no sets and no RPE last time. Log both to step up', 'you logged no RPE last time. Log it to step up', undefined, undefined]);

  // Taken at its word: with an RPE on target in the log, that day has more kilos.
  for (const kg of [-4, 0, 5, 9, 12.5, 15.5, 16.5, 20]) for (const actual of [{}, { sets: 1 }, { reps: 3 }]) for (const cause of [null, 'deload']) for (const multiplier of [0.85, 1, 1.05]) for (const benchmarks of [{}, { fingerTweak }, { maxHang20mm: -4 }]) for (const iso of ['2026-09-21', '2026-10-05']) {
    const [without, withRpe] = [null, 8.5].map(rpe => newPhase(iso, { '2026-09-14': rated(unrated(kg, actual), rpe) }, cause, benchmarks, BUILD_HANG, multiplier));
    assertEq([saysSo(without), saysSo(withRpe)], [withRpe.suggestedKg > without.suggestedKg, false], `${JSON.stringify({ kg, actual, cause, multiplier, benchmarks, iso })}: ${without.suggestedKg}, ${withRpe.suggestedKg}`);
  }
});

test('Program.resolveForSettings derives peakType — trip plans keep their 2-week taper shape', () => {
  const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'trip' };
  // Wk 11 Monday: trip taper spans wks 11–12 (ADR-0007); the positional
  // resolveDate with a forgotten 4th arg would default to comp (peak here).
  const ctx = Program.resolveForSettings(settings, '2026-07-13');
  assertEq(ctx.phase, 'taper', 'trip peakType must thread through the one-door resolve');
  assertEq(Program.resolveDate('2026-07-13', '2026-05-04', 12).phase, 'peak', 'fixture check: the comp default really does differ here');
  assertEq(Program.resolveForSettings({}, '2026-07-13'), null, 'no anchor → null');
});

test('Monitoring lifecycle: dismissPatch shape + the actionKey accept adapter', () => {
  const patched = Monitoring.dismissPatch({ status: 'partial', dismissedSignals: { old: true } }, 'rpeDrift');
  assertEq(patched, { dismissedSignals: { old: true, rpeDrift: true } }, 'only what is new, so the rest of the day does not count as entered now (ADR-0029)');
  const sig = { actionKey: 'early-deload' };
  assert(Monitoring.signalHasAccept(sig), 'early-deload is the accept-able action');
  assert(!Monitoring.signalHasAccept({ actionKey: 'confirm-retest' }), 'advisory actions are dismissal-only');
  const patch = Monitoring.acceptSettingsPatch(sig, { earlyVolumeCuts: [{ from: 'a', to: 'b' }] }, '2026-05-04');
  assertEq(patch.earlyVolumeCuts.length, 2, 'appends to existing cuts');
  assertEq(patch.earlyVolumeCuts[1], { from: '2026-05-04', to: '2026-05-11' }, 'ADR-0014: the coming 7 days');
  assertEq(Monitoring.acceptSettingsPatch({ actionKey: 'confirm-retest' }, {}, '2026-05-04'), null);
});

test('[ADR-0014] REGRESSION: Log signals panel accept converges with Today — readiness-trend accept cuts the coming week', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: datesToday(), cycleWeeks: 12, peakType: 'comp' });
  for (let offset = 0; offset <= 27; offset++) {
    const iso = datesAddDays(datesToday(), -offset);
    const score = offset <= 6 ? 2 : 4;
    Storage.setDay(iso, { readiness: { sleep: score, soreness: score, fatigue: score } });
  }
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    const acceptBtn = document.querySelector('[data-log-signal-accept="readinessTrend"]');
    assert(acceptBtn, 'the Log panel must offer the same accept as the Today banner (was dismiss-only)');
    acceptBtn.click();
    const cuts = Storage.getActivePlan().settings.earlyVolumeCuts;
    assert(Array.isArray(cuts) && cuts.length === 1, 'accept from Log persists the early volume cut');
    assertEq(cuts[0], { from: datesToday(), to: datesAddDays(datesToday(), 7) });
    assert(!document.querySelector('[data-log-signal="readinessTrend"]'), 'accepted signal is dismissed from the panel');
  } finally { root.remove(); }
});

// ─── Prescription pipeline (notes[] channel + provenance render) ───────────

test('[pipeline] session.notes carries co-occurring notes in pass order (deload + readiness)', () => {
  // Before the pipeline refactor, notes were assumed mutually exclusive and
  // the Today view rendered deloadNote || … || readinessNote — silently
  // dropping the readiness note whenever both fired (possible since ADR-0015).
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'boulder' };
  const sess = Program.build(plan, '2026-05-30', null, { label: 'lighter' }); // wk4 Sat, natural deload
  assert(Array.isArray(sess.notes), 'every built session must carry notes[]');
  assert(sess.deloadNote && sess.readinessNote, 'fixture must fire both passes');
  assert(sess.notes.includes(sess.deloadNote),    'notes[] must include the deload note');
  assert(sess.notes.includes(sess.readinessNote), 'notes[] must include the readiness note');
  assert(sess.notes.indexOf(sess.deloadNote) < sess.notes.indexOf(sess.readinessNote),
    'notes[] must be in pass order (cut before readiness gate)');
});

test('[pipeline] REGRESSION: Today renders BOTH notes when deload and readiness co-occur', () => {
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
    assert(/Deload week — volume cut/.test(root.textContent), 'deload note must render');
    assert(/Readiness: lighter/.test(root.textContent), 'readiness note must ALSO render (was silently dropped)');
  } finally { root.remove(); }
});

test('[pipeline] REGRESSION: ramp + Lighter callout shows "Readiness target ↓ from", never a no-op "↑ from"', () => {
  // Base wk2 ARC: template 30 min → ramp ×1.1 → 35 → readiness ×0.85 → 30.
  // The old callout could only show rampedFrom, rendering the nonsense
  // "Ramped target 30 min ↑ from 30 min".
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  setSelectedDate('2026-05-16'); // wk2 Sat (hybrid even week → sport → ARC)
  Storage.setDay('2026-05-16', { readiness: { sleep: 3, soreness: 3, fatigue: 3 } }); // avg 3.0 → Lighter
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/Readiness target/.test(root.textContent), 'callout must be owned by the last pass that scaled the target');
    assert(/↓ from 35 min/.test(root.textContent), 'must show the immediate pre-readiness (ramped) value');
    assert(/template 30 min/.test(root.textContent), 'must show the original template value');
    assert(!/↑ from/.test(root.textContent), 'the ramp arrow must not render when readiness owns the callout');
  } finally { root.remove(); }
});

test('[IB-043] deload callout leads with the cut value, original demoted to dimmed strikethrough', () => {
  // A natural deload day (wk4 Sat, boulder) with a NORMAL readiness check-in, so
  // the readiness pass is a no-op and the deload branch owns the callout. Before
  // IB-043 that branch rendered "<s>original</s>value" — original first, full
  // opacity — inline; against the crisp-headline-target intent on exactly the
  // stacked-pass days clarity matters most. Now the cut value is the headline and
  // the original is demoted to a dimmed <s>, matching the readiness/ramp branches.
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.updatePlan(plan.id, { focus: 'boulder' });
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  setSelectedDate('2026-05-30'); // wk4 Sat — natural deload
  Storage.setDay('2026-05-30', { readiness: { sleep: 4, soreness: 4, fatigue: 4 } }); // avg 4.0 → Normal, no scaling
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const html = root.innerHTML;
    assert(/deload-target/.test(html), 'a deload-target callout should render on this day');
    // headline cut value renders BEFORE the dimmed strikethrough (value-first)
    assert(/<span class="v">[^<]+<span><s>/.test(html),
      'deload callout must lead with the cut value, then a dimmed <s> of the original');
    // the pre-IB-043 order (strikethrough immediately after .v, full opacity) is gone
    assert(!/<span class="v"><s>/.test(html),
      'the struck-through original must no longer render first at full opacity');
  } finally { root.remove(); }
});

test('Today: Missed status persists from the Today tab (Log is a read-only feed now)', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-18'); // Mon, wk 3
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const btn = root.querySelector('#markMissed');
    assert(btn, 'Missed button missing from the Today status row');
    btn.click();
    assertEq(Storage.getDay('2026-05-18').status, 'missed');
  } finally { root.remove(); }
});

test('[IB-092] Today: the status buttons say what is stored, also after a change of mind', () => {
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-18');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const buttons = ['#markCompleted', '#markPartial', '#markMissed'];
    const said = () => buttons.map(id => root.querySelector(id).textContent).filter(text => /[✓½✗]/.test(text));
    // Any entry is stored with a status (IB-225), but nobody has tapped it yet.
    root.querySelector('[data-pill="sleep"][data-val="4"]').click();
    assertEq([Storage.getDay('2026-05-18').status, said()], ['partial', []]);
    for (const [i, marked] of [[1, '½ Partial'], [0, '✓ Completed'], [2, '✗ Missed'], [1, '½ Partial'], [0, '✓ Completed'], [1, '½ Partial']]) {
      root.querySelector(buttons[i]).click();
      assertEq(said(), [marked]);
    }
  } finally { root.remove(); }
});
