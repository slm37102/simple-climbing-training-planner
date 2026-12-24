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
import { inputVisibility, repsLabel, actualHasResult, hasEntry, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── inputVisibility ──────────────────────────────────────────────────────

test('inputVisibility hangboard → kg+sets+reps+rpe', () => {
  const v = inputVisibility({ kind: 'hangboard' });
  assertEq(v, { kg: true, sets: true, reps: true, rpe: true, optional: false, none: false });
});

test('inputVisibility boulder → reps+rpe (no kg, no sets — gym-ready spec: one count input)', () => {
  const v = inputVisibility({ kind: 'boulder' });
  assertEq(v, { kg: false, sets: false, reps: true, rpe: true, optional: false, none: false });
});

test('inputVisibility test → kg+rpe for the two lifts (one hang or one rep, so no sets and no reps)', () => {
  for (const name of ['Max 10s hang on 20mm edge', '1RM weighted pull-up']) {
    assertEq(inputVisibility({ kind: 'test', name }), { kg: true, sets: false, reps: false, rpe: true, optional: false, none: false }, name);
  }
});

test('[IB-151] the boulder test of a retest asks for no kilos and no reps, and the page has a field for its grade', () => {
  withToday('2026-06-08', () => {
    const plan = Storage.getActivePlan();
    Storage.updatePlan(plan.id, { focus: 'boulder' });
    Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      renderToday(root);
      const fields = i => [...root.querySelectorAll(`[data-ex="${i}"] input`)].map(f => f.id.replace(`ex-${i}-`, ''));
      assertEq([0, 1, 2].map(fields), [['kg', 'rpe'], ['kg', 'rpe'], ['rpe']]);
      // The effort counts as the result, so the card asks for it too. All of it shows while the card is closed.
      assertEq(root.querySelector('[data-ex="2"] .acc-sub').textContent, 'hardest send in 60 min · RPE · grade below');
      assert(root.querySelector('[data-climb="boulder"]'));
    } finally { root.remove(); }
  });
});

test('inputVisibility arc → reps+rpe (min, no sets/kg)', () => {
  const v = inputVisibility({ kind: 'arc' });
  assertEq(v, { kg: false, sets: false, reps: true, rpe: true, optional: false, none: false });
  assertEq(repsLabel({ kind: 'arc' }), 'min');
  assertEq(repsLabel({ kind: 'boulder' }), 'reps');
});

test('inputVisibility mobility/skill/antagonist-block/core → no inputs', () => {
  for (const k of ['mobility', 'skill', 'antagonist-block', 'core']) {
    const v = inputVisibility({ kind: k });
    assert(v.none === true, `kind ${k} should be none`);
    assert(!v.kg && !v.sets && !v.reps && !v.rpe, `kind ${k} should have no numeric fields`);
  }
});

test('inputVisibility optional flag overrides → checkbox only', () => {
  const v = inputVisibility({ kind: 'test', optional: true });
  assertEq(v, { kg: false, sets: false, reps: false, rpe: false, optional: true, none: false });
});

test('[IB-092] what counts as an entry goes by the values: one that was taken back, or never made, is none', () => {
  const has = (actual, notes) => hasEntry({ name: 'x', actual, notes });
  for (const actual of [{ kg: 0 }, { rpe: 8 }, { done: true }, { drill: 'flagging', done: true }, { raw: '3x5' }, { kg: 5, done: false }]) assert(has(actual), JSON.stringify(actual));
  for (const actual of [undefined, null, {}, { drill: null, done: false }, { done: false }, { kg: undefined }, { raw: '' }]) assert(!has(actual), JSON.stringify(actual));
  assertEq([has({}, 'sore'), has({}, ''), has({}, null), has({ done: false }, 'sore'), hasEntry(undefined)], [true, false, false, true, false], 'a note is one');
});

// ─── Storage ──────────────────────────────────────────────────────────────

// IB-037: grade benchmark fields default to a consistent empty type across
// code paths. Grades are strings → '' (not null); numeric benchmarks stay null.
// Previously defaultBenchmarks() used null while globalBenchmarks used '',
// which meant a per-plan grade could interpolate as the literal "null".
test('[IB-037] fresh benchmark grade fields use "" empty in both global and per-plan shapes', () => {
  resetStorage();
  const g = Storage.get().benchmarks;            // globalBenchmarks (live path)
  const p = Storage.getActivePlan().benchmarks;  // per-plan (defaultBenchmarks)
  assertEq(g.sportGrade,   '', 'global sportGrade empty is ""');
  assertEq(g.boulderGrade, '', 'global boulderGrade empty is ""');
  assertEq(p.sportGrade,   '', 'per-plan sportGrade empty is "" (was null)');
  assertEq(p.boulderGrade, '', 'per-plan boulderGrade empty is ""');
  // numeric benchmarks are consistently null (empty number), not ''
  assertEq(p.maxHang20mm, null, 'numeric benchmark empty stays null');
});

test('Storage.setDay → getDay round-trip preserves actual fields', () => {
  resetStorage();
  Storage.setDay('2026-05-20', {
    sessionId: 'mon-hangboard-base',
    status: 'completed',
    exercises: [{ name: 'X', kind: 'hangboard', actual: { kg: 27.5, sets: 5, reps: 3, rpe: 8.5 } }]
  });
  const back = Storage.getDay('2026-05-20');
  assert(back, 'getDay returned null');
  assertEq(back.exercises[0].actual.kg,   27.5);
  assertEq(back.exercises[0].actual.sets, 5);
  assertEq(back.exercises[0].actual.reps, 3);
  assertEq(back.exercises[0].actual.rpe,  8.5);
});

test('Storage.setDay 3-arg writes to specified plan only', () => {
  resetStorage();
  const id1 = Storage.getActivePlan().id;
  const id2 = Storage.addPlan({ name: 'Plan 2' });
  Storage.setDay(id2, '2026-05-20', { exercises: [{ actual: { kg: 99 } }] });
  assert(!Storage.getDay(id1, '2026-05-20'), 'plan1 should not have day');
  const d = Storage.getDay(id2, '2026-05-20');
  assertEq(d.exercises[0].actual.kg, 99);
});

test('Storage: optional.done boolean persists', () => {
  resetStorage();
  Storage.setDay('2026-05-20', { exercises: [{ actual: { done: true } }] });
  const back = Storage.getDay('2026-05-20');
  assertEq(back.exercises[0].actual.done, true);
});

// ─── Schema migration: legacy flat state → multi-plan shape (IB-061) ────────
// The v3→v6 chain is the path a returning user who last opened the app before
// the multi-plan rework hits on load. Only v5→v6 had a round-trip case
// (15-monitoring.js); the earlier steps — especially the v3→v4 structural wrap
// that reshapes {settings,benchmarks,days} into {plans,activePlanId,...} — had
// none, so a regression that dropped a returning user's logged history would
// pass silently. `importJson` can't reach it (it throws unless `plans` already
// exists), so the migration runs only via the LocalStorage load path: seed the
// key and call Storage.init(). Characterization test — pins current behaviour.
test('[IB-061] v3→v6 load-path migration wraps a legacy flat state into a plan, preserving days/settings/benchmarks', () => {
  resetStorage();
  const legacy = {
    version: 3,
    settings: { cycleWeeks: 16, peakType: 'trip', startDate: '2026-01-05', units: 'lb' },
    benchmarks: {
      bodyweight: 68, maxHang20mm: 22, pullup1RM: 30, sportGrade: '7a', boulderGrade: 'V6',
      history: [{ date: '2026-01-01', maxHang20mm: 22, pullup1RM: 30 }],
    },
    days: { '2026-01-06': { exercises: [{ id: 'e1', name: 'Max hangs', kind: 'hangboard', actual: { kg: 20, sets: 4, reps: 5, rpe: 8 } }] } },
  };
  localStorage.setItem('climb-planner:state', JSON.stringify(legacy));
  Storage.init();

  const raw = Storage.raw();
  assertEq(raw.version, 6, 'the whole v3→v6 chain runs to the current version on load');
  assert(raw.plans && typeof raw.plans === 'object' && !Array.isArray(raw.plans), 'v3→v4 wraps the flat state into a plans object');
  assert(!('settings' in raw) && !('benchmarks' in raw) && !('days' in raw), 'the old flat top-level keys are removed by v3→v4');
  const plan = raw.plans[raw.activePlanId];
  assert(plan, 'activePlanId points at a real plan');

  // The returning user's logged history must survive the wrap — the data-loss guard.
  assertEq(Object.keys(plan.days), ['2026-01-06'], 'logged days are preserved into the plan');
  assertEq(plan.days['2026-01-06'].exercises[0].actual.kg, 20, 'logged actuals survive the migration');

  // User settings carried into the plan (not reset to defaults).
  assertEq(plan.settings.cycleWeeks, 16, 'cycleWeeks carried into the plan');
  assertEq(plan.settings.peakType, 'trip', 'peakType carried into the plan');
  assertEq(plan.settings.units, 'lb', 'units carried into the plan');

  // Benchmark scalars promoted to globalBenchmarks (v4→v5); per-plan history preserved.
  assertEq(raw.globalBenchmarks.maxHang20mm, 22, 'benchmark scalars promoted to globalBenchmarks');
  assertEq(raw.globalBenchmarks.sportGrade, '7a', 'grade strings promoted to globalBenchmarks');
  assertEq(plan.benchmarks.history, [{ date: '2026-01-01', maxHang20mm: 22, pullup1RM: 30 }], 'legacy per-plan retest history preserved on the plan');
  // v6 invariant: globalBenchmarks.history is always an array. (The legacy
  // per-plan history is NOT promoted into it — it stays on the plan; whether
  // that promotion is owed is a separate migrate-level question, trip-wire 4.)
  assert(Array.isArray(raw.globalBenchmarks.history), 'globalBenchmarks.history is an array after v6');
});

test('[IB-243] saving the retest after a goal used to copy the pull-up max: not done, it is no test', () => {
  // As the version of August 2026 stored it, with the pull-up only ticked, left alone, or done.
  const saved = actual => ({
    version: 6, activePlanId: 'p', globalSettings: {},
    plans: { p: { id: 'p', name: 'Autumn', settings: { startDate: '2026-09-28', cycleWeeks: 12 }, days: { '2026-12-21': { sessionId: 'post-goal-retest', status: 'partial', exercises: [
      { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 23 } }, { name: '1RM weighted pull-up', kind: 'test', optional: true, actual }
    ] } } } },
    globalBenchmarks: { bodyweight: 70, maxHang20mm: 23, pullup1RM: 31, history: [{ date: '2026-11-02', maxHang20mm: 21, pullup1RM: 31 }, { date: '2026-12-21', maxHang20mm: 23, pullup1RM: 31 }], updatedAt: '2026-12-21T18:00:00.000Z' }
  });
  const pullups = () => Storage.get().benchmarks.history.map(test => test.pullup1RM);
  for (const [actual, tested] of [[{ done: true }, null], [{}, null], [{ kg: 31 }, 31]]) {
    localStorage.setItem('climb-planner:state', JSON.stringify(saved(actual)));
    Storage.init();
    assertEq([pullups(), Storage.get().benchmarks.pullup1RM], [[31, tested], 31], `${JSON.stringify(actual)}: the max itself stays`);
    Storage.mergeRemote(saved(actual));
    assertEq(pullups(), [31, tested], 'and the synced copy does not bring it back');
  }
  // There was no field for the number. So a new max was typed in Profile, and saving put that into the result.
  const load = state => { localStorage.setItem('climb-planner:state', JSON.stringify(state)); Storage.init(); return pullups(); };
  for (const [actual, first] of [[{ done: true }, 33], [{}, null]]) {
    const state = saved(actual), { history } = state.globalBenchmarks;
    state.globalBenchmarks.pullup1RM = history[1].pullup1RM = 33;
    assertEq(load(state), [31, 33], `${JSON.stringify(actual)}: it differs from the result before it`);
    history.shift();
    assertEq(load(state), [first], `${JSON.stringify(actual)}: the first result of all`);
  }
  const late = saved({ done: true });
  late.globalBenchmarks.history.reverse(); // a test that was saved for an earlier day
  assertEq(load(late), [null, 31]);
  // The next cycle can begin on that day with a real test. And on the page of another test, or of a newer version,
  // an empty result says nothing.
  const [next, other, newer] = [saved({}), saved({}), saved({})], day = next.plans.p.days['2026-12-21'];
  newer.plans.p.days['2026-12-21'].exercises[1].name += ' (optional)';
  next.plans.q = { id: 'q', name: 'Winter', settings: { startDate: '2026-12-21', cycleWeeks: 12 }, days: { '2026-12-21': { ...day, sessionId: 'mon-cycle-test', exercises: [{ name: '1RM weighted pull-up', kind: 'test', actual: { kg: 31 } }] } } };
  other.plans.p.days['2026-12-21'] = { ...day, sessionId: 'mon-retest' };
  for (const state of [next, other, newer]) assertEq(load(state), [31, 31]);
  resetStorage();
});

test('[IB-061] load-path migration is idempotent — re-init on the migrated state does not corrupt it', () => {
  resetStorage();
  const legacy = {
    version: 3,
    settings: { cycleWeeks: 12, peakType: 'comp' },
    benchmarks: { bodyweight: 70, maxHang20mm: 20, pullup1RM: 28 },
    days: { '2026-02-02': { exercises: [{ name: 'Repeaters', kind: 'hangboard', actual: { kg: 15 } }] } },
  };
  localStorage.setItem('climb-planner:state', JSON.stringify(legacy));
  Storage.init();
  const firstPlanId = Storage.raw().activePlanId;

  // A second load reads the just-saved v6 state and must migrate to a no-op.
  Storage.init();
  const raw = Storage.raw();
  assertEq(raw.version, 6, 're-init keeps the state at v6');
  assertEq(Object.keys(raw.plans).length, 1, 're-init does not duplicate the plan');
  assertEq(raw.activePlanId, firstPlanId, 'the active plan id is stable across re-init');
  assertEq(raw.plans[raw.activePlanId].days['2026-02-02'].exercises[0].actual.kg, 15, 'logged data survives a second load');
});

// ─── Plan duplication: deep, independent clone with empty days (IB-062) ──────
test('[IB-218] the copy of an archived plan is one to use', () => {
  resetStorage();
  const old = Storage.addPlan({ name: 'Spring' });
  Storage.setActivePlan(Storage.listPlans().find(p => p.id !== old).id);
  Storage.archivePlan(old);
  assert(!Storage.getPlan(Storage.duplicatePlan(old, 'Autumn')).archived, 'the copy');
  assert(Storage.getPlan(old).archived, 'the plan itself stays archived');
});

// duplicatePlan backs a live Profile "Duplicate" button. The copy must be a
// deep clone with a fresh id and — critically — EMPTY days: it reuses the
// schedule/benchmarks but starts with no logged sessions. Dropping the
// `clone.days = {}` line would silently inherit the source's entire training
// log into the copy; a shallow clone would alias source state so logging into
// one plan corrupts the other. Neither had any coverage.
test('[IB-062] duplicatePlan makes a deep, independent copy: fresh id, default (copy) name, empty days', () => {
  resetStorage();
  const srcId = Storage.addPlan({ name: 'Base', focus: 'boulder' });
  Storage.setDay(srcId, '2026-01-06', { exercises: [{ name: 'Max hangs', actual: { kg: 20 } }] });

  const copyId = Storage.duplicatePlan(srcId);            // no name → default
  assert(copyId !== srcId, 'the copy gets a fresh id');
  const copy = Storage.getPlan(copyId);
  assertEq(copy.name, 'Base (copy)', 'default name is "<source> (copy)"');
  assertEq(copy.focus, 'boulder', 'schedule fields (focus) are carried over from the source');
  assertEq(Object.keys(copy.days).length, 0, 'the copy starts with NO logged days — it reuses the plan, not the log');

  // Deep independence: logging into the copy must not leak into the source, and
  // the source's own logged day must stay intact.
  Storage.setDay(copyId, '2026-02-02', { exercises: [{ name: 'Repeaters', actual: { kg: 99 } }] });
  assertEq(Storage.getPlan(srcId).days['2026-02-02'], undefined, 'writing into the copy does not leak into the source');
  assert(Storage.getPlan(srcId).days['2026-01-06'] != null, "the source's original logged day survives duplication");
  assertEq(Storage.getPlan(copyId).days['2026-02-02'].exercises[0].actual.kg, 99, 'the copy keeps its own logged day');
});

// ─── v2→v3 legacy `actual` string parse (IB-063) ────────────────────────────
// IB-061 covered the v3→v6 chain but *explicitly* left the earlier v2→v3 step
// uncovered. A pre-v3 state stored `exercise.actual` as a free string like
// "5x2 @ 62kg RPE 9"; the migration must parse it into structured fields via
// `parseLegacyActual`'s three regexes, or a returning user's historical logged
// results silently blank on the one-time upgrade (data loss). Only reachable
// via the LocalStorage load path (importJson throws without `plans`).
test('[IB-063] v2→v3 migration parses a legacy string `actual` into structured {sets,reps,kg,rpe,raw}', () => {
  resetStorage();
  localStorage.setItem('climb-planner:state', JSON.stringify({
    version: 2,
    settings: {},
    benchmarks: {},
    days: { '2026-01-06': { exercises: [{ name: 'Max hangs', actual: '5x2 @ 62kg RPE 9' }] } },
  }));
  Storage.init();                                        // runs migrate() v2→v3→…→v6

  const raw = Storage.raw();
  assertEq(raw.version, 6, 'the whole chain runs from v2 to the current version on load');
  const a = raw.plans[raw.activePlanId].days['2026-01-06'].exercises[0].actual;
  assertEq(a.sets, 5, 'sets parsed from "5x2"');
  assertEq(a.reps, 2, 'reps parsed from "5x2"');
  assertEq(a.kg,   62, 'kg parsed from "@ 62kg"');
  assertEq(a.rpe,  9,  'rpe parsed from "RPE 9"');
  assertEq(a.raw, '5x2 @ 62kg RPE 9', 'the original string is preserved as raw');
});

// ─── deletePlan: guard the last plan + reassign active on delete (IB-065) ────
// deletePlan must (a) throw 'Cannot delete the only plan.' when one plan
// remains — deleting the last one would leave a plan-less state that get()
// later throws on — and (b) move activePlanId to a survivor when the plan being
// deleted is the active one, or the app is left pointing at a dangling id.
test('[IB-065] deletePlan reassigns activePlanId on active-plan delete and refuses the last plan', () => {
  resetStorage();
  const a = Storage.getActivePlan().id;        // reset leaves one (active) plan
  const b = Storage.addPlan({ name: 'B' });    // active stays `a`
  Storage.deletePlan(a);                        // delete the ACTIVE plan
  assertEq(Storage.getPlan(a), null, 'the deleted plan is gone');
  assertEq(Storage.raw().activePlanId, b, 'activePlanId moves to the surviving plan');

  let threw = false;
  try { Storage.deletePlan(b); }
  catch (e) { threw = true; assertEq(e.message, 'Cannot delete the only plan.', 'guard message'); }
  assert(threw, 'deleting the only remaining plan throws');
  assert(Storage.getPlan(b) != null, 'the last plan is not deleted after the guard fires');
});

// ─── The plan in use is never an archived one (IB-117) ───────────────────────
test('[IB-117] archiving or deleting the plan in use moves on to one that is not archived', () => {
  resetStorage();
  const [a, b, c] = [Storage.activeId(), Storage.addPlan({ name: 'B' }), Storage.addPlan({ name: 'C' })];
  Storage.archivePlan(b);
  Storage.archivePlan(a);
  assertEq(Storage.activeId(), c, 'archived: the next one that is not');
  let message = '';
  try { Storage.archivePlan(c); } catch (e) { message = e.message; }
  assert(/only plan/.test(message) && !Storage.getPlan(c).archived, 'the only one left stays');
  Storage.setActivePlan(a);
  assertEq([Storage.activeId(), Storage.getPlan(a).archived], [a, false], 'choosing an archived plan takes it out of the archive');
  Storage.deletePlan(a);
  assertEq(Storage.activeId(), c, 'deleted: the next one that is not archived');
  Storage.deletePlan(c);
  assertEq([Storage.activeId(), Storage.getPlan(b).archived], [b, false], 'only an archived one is left');
  // Of several, the one changed last.
  for (const [before, last] of [['B', 'C'], ['C', 'B']]) {
    resetStorage();
    const ids = { B: Storage.addPlan({ name: 'B' }), C: Storage.addPlan({ name: 'C' }) };
    for (const [iso, name] of [['2099-01-05', before], ['2099-01-06', last]]) withToday(iso, () => Storage.setDay(ids[name], iso, { status: 'completed' }));
    Storage.deletePlan(Storage.activeId());
    assertEq(Storage.getActivePlan().name, last);
  }
});

// ─── Data that cannot be read (IB-110) ───────────────────────────────────────
// init() used to put an empty plan over it.
test('[IB-110] data that cannot be read at start is kept, and comes back once it can be read', () => {
  const KEY = 'climb-planner:state', error = console.error;
  resetStorage();
  Storage.setDay('2026-12-07', { sessionNotes: 'Monday' });
  const good = localStorage.getItem(KEY), broken = good.slice(0, -9);
  console.error = () => {};
  try {
    localStorage.setItem(KEY, broken);
    Storage.init();
    assertEq(Storage.listDays().length, 0, 'fixture: not readable');
    Storage.setDay('2026-12-08', { sessionNotes: 'Tuesday' });
    Storage.init();
    assertEq(Storage.unreadable().map(kept => kept.text), [broken], 'kept once, as it was');
    localStorage.setItem(Storage.unreadable()[0].key, good); // stands for a version that can read it
    Storage.init();
    const notes = Storage.listPlans().flatMap(p => Object.values(p.days)).map(d => d.sessionNotes).sort();
    assertEq([notes, Storage.unreadable()], [['Monday', 'Tuesday'], []], 'nothing is lost');
    localStorage.setItem(KEY, broken);
    Storage.init();
    Storage.reset();
    assertEq(Storage.unreadable(), [], 'after a reset, or for another account, it must not come back');
  } finally { console.error = error; resetStorage(); }
});

// Runs fn with a storage that is full: nothing in it can get longer.
function withFullStorage(fn) {
  const store = Object.getPrototypeOf(localStorage), { setItem } = store, { error } = console;
  store.setItem = function (key, value) {
    if (value.length > (this.getItem(key) ?? '').length) throw new Error('QuotaExceededError');
    setItem.call(this, key, value);
  };
  console.error = () => {};
  try { fn(); } finally { store.setItem = setItem; console.error = error; }
}

test('[IB-110] kept data leaves its place only when a save has taken it in', () => {
  const KEPT = 'climb-planner:unreadable:2026-12-01T00:00:00.000Z';
  resetStorage();
  const empty = localStorage.getItem('climb-planner:state');
  Storage.setDay('2026-12-07', { sessionNotes: 'Monday' });
  localStorage.setItem(KEPT, localStorage.getItem('climb-planner:state'));
  localStorage.setItem('climb-planner:state', empty);
  const notes = () => Storage.listPlans().flatMap(p => Object.values(p.days)).map(d => d.sessionNotes);
  withFullStorage(() => Storage.init());
  assertEq([notes(), !!localStorage.getItem(KEPT)], [['Monday'], true], 'read, but not saved');
  Storage.init();
  assertEq([notes(), localStorage.getItem(KEPT)], [['Monday'], null], 'saved');
  assert(/Monday/.test(localStorage.getItem('climb-planner:state')));
  resetStorage();
});

test('[IB-110] on a full storage, data that cannot be read stays where it is, within reach, and a reset makes room', () => {
  const KEY = 'climb-planner:state', said = [];
  resetStorage();
  Storage.setDay('2026-12-07', { sessionNotes: 'Monday' });
  const broken = localStorage.getItem(KEY).slice(0, -9);
  localStorage.clear();
  localStorage.setItem(KEY, broken);
  Storage.onProblem(line => said.push(line));
  withFullStorage(() => {
    Storage.init();
    Storage.setDay('2026-12-08', { sessionNotes: 'Tuesday' });
    assertEq(localStorage.getItem(KEY), broken, 'nothing is written over it');
    assertEq([Storage.getDay('2026-12-08').sessionNotes, Storage.unreadable().map(kept => kept.text)], ['Tuesday', [broken]]);
    assert(said.some(line => /could not be read/.test(line)) && said.some(line => /Not saved/.test(line)), `the page says both: ${said}`);
    Storage.reset();
    assertEq([JSON.parse(localStorage.getItem(KEY)).version, Storage.unreadable()], [6, []], 'after a reset it is gone');
  });
  Storage.onProblem(() => {});
  resetStorage();
});

// ─── Import takes backups only (IB-115) ──────────────────────────────────────
test('[IB-115] a file that is not a backup of this app is refused, and nothing changes', () => {
  resetStorage();
  Storage.setDay('2026-12-07', { sessionNotes: 'Monday' });
  const backup = Storage.exportJson(), before = localStorage.getItem('climb-planner:state');
  const plan = { settings: {}, days: {} };
  for (const file of ['', 'null', '[]', '{}', '{"plans":{}}', '{"version":6,"plans":{}}', '{"plans":{"free":{"price":0}}}',
    JSON.stringify({ version: 6, plans: { a: { name: 'x' } } }), JSON.stringify({ version: 6, plans: [plan] }),
    JSON.stringify({ version: 6, plans: { a: plan, b: null } }), JSON.stringify({ plans: { a: plan } }), backup.slice(0, -5)]) {
    let refused = false;
    try { Storage.importJson(file); } catch (_) { refused = true; }
    assert(refused, `refused: ${file.slice(0, 60)}`);
    assertEq(localStorage.getItem('climb-planner:state'), before, `unchanged: ${file.slice(0, 60)}`);
  }
  Storage.setDay('2026-12-07', { sessionNotes: 'changed' });
  Storage.importJson(backup);
  assertEq(Storage.getDay('2026-12-07').sessionNotes, 'Monday', 'a real one goes in');
  let message = '';
  try { Storage.importJson(backup.replace('"version": 6', '"version": 7')); } catch (e) { message = e.message; }
  assert(/newer version/.test(message), `a later version may keep things this one would lose: ${message}`);
});

// ─── setPlanBenchmarks archive snapshot: no circular history (IB-088) ────────
// The archive path pushed `{ ...plan.benchmarks, archivedAt }` INTO
// plan.benchmarks.history — and the spread copied `history` by reference, so
// history[N].history === history. The cycle lands in `state` before _save()
// runs, so JSON.stringify throws on that save and every later one: nothing
// persists again until reload. Latent today (the function has no callers),
// but it is an exported write path on the durability surface, and the first
// future caller would brick the session. Snapshots must be history-free —
// the same field-explicit posture saveRetestBenchmarks already takes.

test('[IB-088] REGRESSION: archiving setPlanBenchmarks snapshot excludes history — no cycle, state stays serializable', () => {
  resetStorage();
  const pid = Storage.addPlan({ name: 'Archive me' });
  Storage.setPlanBenchmarks(pid, { maxHang20mm: 12, pullup1RM: 25 });

  // With the bug, THIS call throws (JSON.stringify on a circular state).
  Storage.setPlanBenchmarks(pid, { maxHang20mm: 14 }, { archive: true });

  const bm = Storage.getPlan(pid).benchmarks;
  assertEq(bm.maxHang20mm, 14, 'patch applied after archiving');
  assertEq(bm.history.length, 1, 'one archived snapshot');
  const snap = bm.history[0];
  assertEq(snap.maxHang20mm, 12, 'snapshot holds the PRE-patch value');
  assert(snap.archivedAt, 'snapshot is dated');
  assert(!('history' in snap), 'snapshot must NOT capture the history array — that is the cycle');
  JSON.stringify(Storage.getPlan(pid)); // throws on a cycle — the assertion is that it does not
});

test('[IB-088] archiving twice keeps both snapshots, whole', () => {
  resetStorage();
  const pid = Storage.addPlan({ name: 'Twice' });
  Storage.setPlanBenchmarks(pid, { bodyweight: 70, maxHang20mm: 12, pullup1RM: 25, boulderGrade: 'V6' });
  Storage.setPlanBenchmarks(pid, { maxHang20mm: 14, pullup1RM: 27 }, { archive: true });
  Storage.setPlanBenchmarks(pid, { maxHang20mm: 16 }, { archive: true });
  const { history, ...now } = Storage.getPlan(pid).benchmarks;
  const values = ({ archivedAt, updatedAt, ...rest }) => { assert(archivedAt || rest.maxHang20mm === 16, 'dated'); return rest; };
  const base = { sportGrade: '', boulderGrade: 'V6', dominantStyle: 'crimp', dominantAngle: 'slight-overhang' };
  assertEq(history.map(values), [{ bodyweight: 70, maxHang20mm: 12, pullup1RM: 25, ...base }, { bodyweight: 70, maxHang20mm: 14, pullup1RM: 27, ...base }]);
  assertEq(values(now), { bodyweight: 70, maxHang20mm: 16, pullup1RM: 27, ...base });
});

test('[IB-088] REGRESSION: persistence survives an archiving save — later writes still reach LocalStorage', () => {
  resetStorage();
  const pid = Storage.addPlan({ name: 'Still saving' });
  Storage.setPlanBenchmarks(pid, { maxHang20mm: 10 });
  Storage.setPlanBenchmarks(pid, { maxHang20mm: 11 }, { archive: true });

  // A subsequent, unrelated write must still round-trip to LocalStorage —
  // with the cycle in state, _save() throws here and the day is lost on refresh.
  Storage.setDay(pid, '2026-08-24', { status: 'done' });
  const persisted = JSON.parse(localStorage.getItem('climb-planner:state'));
  assertEq(persisted.plans[pid].days['2026-08-24'].status, 'done',
    'the write after the archive actually reached LocalStorage');
  assertEq(persisted.plans[pid].benchmarks.history.length, 1, 'the snapshot itself persisted too');
});
