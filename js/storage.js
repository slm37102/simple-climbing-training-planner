// LocalStorage layer with schema versioning, change events, JSON import/export.
import { today, addDays } from './dates.js';
import { hasEntry, hasNumber, isBodyweight, wasTrained } from './exercise-inputs.js';
import { lastTested } from './max-tests.js';

const KEY = 'climb-planner:state';
const LOCAL_ONLY_KEY = 'climb-planner:localOnly';
const REPLACED_KEY = 'climb-planner:replaced';     // a new id whenever everything is replaced, not edited
const UNREADABLE_KEY = 'climb-planner:unreadable:'; // + when: stored data that could not be read
const SCHEMA_VERSION = 6;

const listeners = new Set();

function emit() {
  listeners.forEach(fn => { try { fn(); } catch(_) {} });
}

const copy = value => JSON.parse(JSON.stringify(value));
// Now, but always after the date of what is being replaced: a clock that was wrong once must not
// make every later entry look old.
export const stamp = replaced => new Date(Math.max(Date.now(), (Date.parse(replaced) || 0) + 1)).toISOString();

// When a finger-tweak return, or a red flag, was started last. An older version of the app stores only the
// day, and then this is its end in the last time zone: what was started before on that day is older.
export const startTime = state => state?.startedAt ?? (state?.redFlagsAckAt ? `${addDays(state.redFlagsAckAt, 1)}T12:00:00.000Z` : '');

function makeUUID() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'plan-' + Date.now();
}

function defaultSettings() {
  return {
    startDate: null,
    compDate: null,
    anchorMode: 'startDate', // 'startDate' | 'compDate'
    cycleWeeks: 12, // configurable macrocycle length (8–40, see js/cycle.js clampCycleWeeks)
    peakType: 'comp', // 'comp' | 'trip' | 'project' — drives taper length (ADR-0007)
    scheduleShiftDays: 0, // days the whole plan starts later than startDate (ADR-0008); ignored in compDate mode
    extensions: [], // breaks the plan was extended for: [{from, days}], from that Monday on it runs `days` later (ADR-0008)
    previousEnd: null, // ISO date the cycle before this one ended on; the week after it has its retest (ADR-0012)
    follows: null, // id of the plan that was in use when this one was made for later: it waits (ADR-0012)
    gapAcknowledgedThrough: null, // ISO date up to which a detected gap was handled/acknowledged (ADR-0008)
    earlyVolumeCuts: [], // accepted early volume cuts: [{from, to, afterBreak?}] ISO date ranges, to exclusive (ADR-0014, ADR-0031)
    updatedAt: new Date().toISOString()
  };
}

function defaultBenchmarks() {
  return {
    bodyweight: null,
    maxHang20mm: null,
    pullup1RM: null,
    // Grades are strings — empty is '' (IB-037), matching globalBenchmarks and
    // the mergeRemote coercion. Numeric benchmarks above stay null.
    sportGrade: '',
    boulderGrade: '',
    dominantStyle: 'crimp',
    dominantAngle: 'slight-overhang',
    history: [],
    updatedAt: null
  };
}

function defaultPlan(id, name = 'Plan 1') {
  return {
    id,
    name,
    focus: 'hybrid',
    color: '#4f8cff',
    archived: false,
    createdAt: today(),
    settings: defaultSettings(),
    benchmarks: defaultBenchmarks(),
    days: {},
    updatedAt: new Date().toISOString()
  };
}

function defaultState() {
  const id = makeUUID();
  const plan = defaultPlan(id);
  plan.auto = true; // startup placeholder — makes way for the first real plan in a merge (S4)
  return {
    version: SCHEMA_VERSION,
    activePlanId: id,
    plans: { [id]: plan },
    deletedPlans: {}, // id → when, so a deleted plan does not come back from another device
    globalBenchmarks: defaultBenchmarks(),
  };
}

// Parse legacy "5x2 @ 62kg RPE 9" → structured fields.
function parseLegacyActual(str) {
  if (!str || typeof str !== 'string') return { raw: '' };
  const out = { raw: str };
  let m = str.match(/(\d+)\s*[xX×]\s*(\d+)/);
  if (m) { out.sets = parseInt(m[1], 10); out.reps = parseInt(m[2], 10); }
  m = str.match(/@\s*(-?[\d.]+)\s*kg/i);
  if (m) out.kg = parseFloat(m[1]);
  m = str.match(/RPE\s*([\d.]+)/i);
  if (m) out.rpe = parseFloat(m[1]);
  return out;
}

function migrateExercises(exs) {
  if (!Array.isArray(exs)) return exs;
  return exs.map(ex => {
    if (!ex) return ex;
    const next = { ...ex };
    // Migrate `actual` if it's a string (or undefined).
    if (typeof next.actual === 'string') {
      next.actual = parseLegacyActual(next.actual);
    } else if (next.actual == null) {
      next.actual = {};
    }
    return next;
  });
}

function migrate(s) {
  if (!s) return defaultState();

  // v1 → v2: ensure basic flat shape exists
  if (!s.version || s.version < 2) {
    s = {
      version: 2,
      settings: { ...defaultSettings(), ...(s.settings || {}) },
      benchmarks: defaultBenchmarks(),
      days: s.days || {}
    };
  }

  // v2 → v3: structure exercise.actual
  if (s.version < 3) {
    for (const date of Object.keys(s.days || {})) {
      const day = s.days[date];
      if (day?.exercises) day.exercises = migrateExercises(day.exercises);
    }
    s.version = 3;
  }

  // v3 → v4: multi-plan shape
  if (s.version < 4) {
    if (!s.plans) {
      const planId = makeUUID();
      const plan = defaultPlan(planId, 'Plan 1');
      Object.assign(plan, { settings: s.settings, benchmarks: s.benchmarks, days: s.days });
      s.activePlanId = planId;
      s.plans = { [planId]: plan };
      delete s.settings;
      delete s.benchmarks;
      delete s.days;
    }
    s.version = 4;
  }

  // v4 → v5: promote active plan's benchmarks to globalBenchmarks
  if (s.version < 5) {
    if (!s.globalBenchmarks) {
      const activePlan = s.plans?.[s.activePlanId];
      const src = activePlan?.benchmarks || {};
      s.globalBenchmarks = {
        bodyweight:    src.bodyweight    ?? null,
        maxHang20mm:   src.maxHang20mm   ?? null,
        pullup1RM:     src.pullup1RM     ?? null,
        sportGrade:    src.sportGrade    ?? '',
        boulderGrade:  src.boulderGrade  ?? '',
        dominantStyle: src.dominantStyle ?? 'crimp',
        dominantAngle: src.dominantAngle ?? 'slight-overhang',
      };
    }
    s.version = 5;
  }

  // v5 → v6 (ADR-0014): globalBenchmarks.history array for the retest-
  // trajectory monitoring signal — the retest save previously overwrote,
  // discarding the app's only climbing-validated longitudinal signal.
  if (s.version < 6) {
    s.version = 6;
  }

  // Normalise all plans — fills in missing fields on freshly-loaded or newly-added plans
  s.deletedPlans = s.deletedPlans || {};
  s.globalBenchmarks = s.globalBenchmarks || defaultBenchmarks();
  if (!Array.isArray(s.globalBenchmarks.history)) s.globalBenchmarks.history = [];
  for (const plan of Object.values(s.plans || {})) {
    plan.settings   = { ...defaultSettings(),   ...(plan.settings   || {}) };
    plan.benchmarks = { ...defaultBenchmarks(), ...(plan.benchmarks || {}) };
    if (!Array.isArray(plan.benchmarks.history)) plan.benchmarks.history = [];
    plan.days = plan.days || {};
    for (const day of Object.values(plan.days)) {
      // Until 24 December 2026 an entry could leave an empty place in the list (IB-252).
      if ('exercises' in day) day.exercises = Object.values(day.exercises ?? {}).filter(Boolean);
      if (day.at && Date.parse(day.updatedAt) < Date.now() - DATED_DAYS * 864e5) dropDates(day);
    }
  }
  if (s.plans) dropCopiedPullUps(s);

  return s;
}

// Until December 2026, saving the retest after a goal copied the pull-up max into its result, done or not (IB-243).
// The lift had a tick there, but no number. Its name was this one, and now it ends in "(optional)". A max that
// differs from the result before it was typed in Profile since, so it stays. Without a result before it, the
// tick decides. In another plan the lift can have been tested that day, as the start of the next cycle.
function dropCopiedPullUps({ plans, globalBenchmarks }) {
  let before = null;
  for (const test of globalBenchmarks.history.filter(test => test?.pullup1RM != null).sort(byDate)) {
    const lifts = Object.values(plans).flatMap(({ days }) => (days[test.date]?.exercises ?? [])
      .filter(ex => /^1RM weighted pull-up/.test(ex.name)).map(({ name, actual }) => ({ name, ...actual, sessionId: days[test.date].sessionId })));
    const lift = lifts.find(({ name, sessionId }) => sessionId === 'post-goal-retest' && name === '1RM weighted pull-up');
    const isCopy = lift && lifts.every(({ kg }) => kg == null) && (before == null ? !lift.done : test.pullup1RM === before);
    if (isCopy) test.pullup1RM = null; else before = test.pullup1RM;
  }
}
const byDate = (a, b) => String(a.date).localeCompare(String(b.date));

// Union two append-only retest-history arrays by date (IB-059). globalBenchmarks
// `history` is append-only (ADR-0014, v6), but mergeRemote used to LWW-replace
// the whole globalBenchmarks object, which dropped snapshots logged on another
// device. Union by date instead, sorted ascending so the retest-trajectory signal
// reads chronologically. Results of the same day become one entry (IB-013).
function mergeBenchmarkHistory(earlier, later) {
  const days = new Map();
  for (const e of [...(earlier || []), ...(later || [])]) {
    if (e && e.date) days.set(e.date, days.has(e.date) ? joinTestDay(days.get(e.date), e) : e);
  }
  return [...days.values()].sort(byDate);
}

// Two saves of one test day. A later value replaces an earlier one, but a lift the later
// save leaves out (null) keeps the result it had.
function joinTestDay(earlier, later) {
  const tested = Object.fromEntries(Object.entries(later).filter(([, v]) => v != null));
  return { ...later, ...earlier, ...tested };
}

// ── Two devices, one record (ADR-0029) ──
//
// Two devices can change the same day, settings or benchmarks while they are out of touch. So
// each entry has its own date, in `at`, and the newer one counts. What has no date was filled in
// by the page and never beats an entry. What has a date and is gone was taken back. An older
// version of the app changes `updatedAt` but not `at`, so when the two don't match, everything
// has that one date.

// Keys that only make sense together are one entry.
const PART = {
  ...Object.fromEntries(['week', 'phase', 'weekFlavor', 'isDeload', 'sessionId', 'label', 'belayer'].map(key => [key, 'session'])),
  ...Object.fromEntries(['startDate', 'compDate', 'anchorMode', 'cycleWeeks', 'peakType', 'scheduleShiftDays', 'extensions', 'previousEnd'].map(key => [key, 'schedule']))
};
// These hold many entries, each with its own path: 'readiness/pain/value', 'exercises/Core/notes'.
const HOLDS_ENTRIES = ['exercises', 'readiness', 'warmup', 'cooldown', 'recovery', 'dismissedSignals', 'history'];
// What an entry in one of them dates along with it: a result says which session the day has, and an older
// version of the app only knows one date for all max tests.
const ALONG = { exercises: 'session', history: 'history' };
// What older versions stored with any tap. There it does not tell whether somebody chose it.
const PREFILLED = { status: 'partial', sessionFeel: 3 };

// After this many days without a change a day drops the dates of its entries (dropDates). They take
// more room than the entries, and a synced document has a limit.
const DATED_DAYS = 60;

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
// Firestore sorts the keys, so for both of these their order means nothing.
export const same = (a, b) => a === b || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && Object.keys({ ...a, ...b }).every(key => same(a[key], b[key])));
const textOf = value => JSON.stringify(value, (key, v) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort()) : v)) ?? '';
const datesOf = ({ at, updatedAt }) => (at && at.updatedAt === updatedAt ? at : updatedAt ? { '*': updatedAt } : {});
// When the value at this path was entered, or '' if it was not.
export const dateOf = (record, path, value) => datesOf(record)[path]
  ?? (value == null || value === '' || value === PREFILLED[path] ? '' : datesOf(record)['*'] ?? '');
// How somebody marked a day. The page stores "partial" with any entry, so that one takes a tap to count.
export const markOf = day => (day.status === 'partial' && !dateOf(day, 'status', day.status) ? undefined : day.status);
// Did somebody rate this day? Up to 25 December 2026 the page stored a 3 with any entry. Among days without
// dates for their entries that one can't be told from a 3 that was tapped.
export const isRated = day => day.sessionFeel != null && (!!dateOf(day, 'sessionFeel', day.sessionFeel) || (!day.at && wasTrained(day)));
// Is there an answer in the check-in of this day? A box that is not ticked is none (ADR-0014).
const hasCheckIn = ({ readiness: r }) => ['sleep', 'soreness', 'fatigue'].some(key => r?.[key] != null) || r?.pain?.value != null || r?.pain?.settledByMorning === false;
// Is there anything else on it that somebody entered? The page stores a status along with any entry, and used to
// store a 3 as well. Without a date they are not from anybody. And "rest" is never entered, only stored along.
const hasMore = day => wasTrained(day) || !!day.sessionNotes || !!day.warmupDrill
  || Object.entries(PREFILLED).some(([key, filledIn]) => day[key] != null && day[key] !== 'rest' && (day[key] !== filledIn || !!dateOf(day, key, day[key])))
  || ['warmup', 'cooldown', 'recovery'].some(key => Object.values(day[key] ?? {}).some(Boolean));
export const isCheckInOnly = day => !!day && day.status !== 'rest' && hasCheckIn(day) && !hasMore(day);

// Is there nothing on this day? Either "Belayer today?" was answered (ADR-0027) or a signal was dismissed (ADR-0014)
// and nothing else was saved: whatever is entered on a page is stored with a status or a session (a record from an old
// version may have only its results). Or all that was entered was taken back, which only a day with dates can tell.
// So the Log, Profile's day count and the missed-session check skip it.
export const isAnswerOnly = day => !!day && !hasCheckIn(day) && !hasMore(day) && (!!day.at || (!day.status && !day.sessionId));

// The results of a day go by the names of its exercises, because the other device can have another
// session that day. A session never has the same name twice, but an old day might.
const nameAt = (list, i) => list[i].name + "'".repeat(list.slice(0, i).filter(ex => ex.name === list[i].name).length);
const resultsOf = (list = []) => Object.fromEntries(list.map(({ actual, notes }, i) => [nameAt(list, i), { ...actual, notes }]));

// The max tests go by their days: 'history/2026-12-10/pullup1RM'.
const testsOf = history => Object.fromEntries(mergeBenchmarkHistory(history).map(({ date, ...lifts }) => [date, lifts]));

// When a finger-tweak return was last started or stopped by somebody. `fingerTweak` itself has the date of its last
// change, which can be a step that the app took by itself (IB-248). An older version of the app only moves that one.
// So the date of the start counts while the return runs, and if it is not from before the day it started on.
// Two copies with `startedAt` don't need this: there laterStart tells the starts apart, and then the last step counts.
const startOf = record => {
  const { armedAt, stoppedAt } = record.fingerTweak ?? {}, start = dateOf(record, 'fingerTweak/start');
  return armedAt && !stoppedAt && start > addDays(armedAt, -1) ? start : dateOf(record, 'fingerTweak', record.fingerTweak);
};

// Which of two copies of a finger-tweak return, or of a red flag, is the later one, as a pair to compare, or
// null if only their dates can tell. The one that was started last: a device that has not heard of that start
// goes on with the older one, and could end it (ADR-0017). Of the same start, the one that was ended by hand,
// because only a new start follows that. An older version only stores the day, and one day can have two starts.
function laterStart(mine, other) {
  const starts = [mine, other].map(startTime);
  if (starts[0] !== starts[1]) return starts;
  const ends = mine?.startedAt && other?.startedAt ? [mine, other].map(state => (state.stoppedAt || state.checkedAt ? 1 : 0)) : [];
  return ends[0] !== ends[1] ? ends : null;
}

// The entries under one key of a record, by their paths.
const pathsIn = (path, value) => (isObject(value) ? Object.entries(value).flatMap(([key, v]) => pathsIn(`${path}/${key}`, v)) : [[path, value ?? '']]);
const entriesOf = (key, value) => Object.fromEntries(pathsIn(key, { exercises: resultsOf, history: testsOf }[key]?.(value) ?? value));

// Leaves a day, or another record, with one date for everything that is entered in it. What was taken back
// keeps its own, or an older copy would bring it back. A box without its tick is no entry either, and "Worse
// this morning" is stored the other way round.
function dropDates(record) {
  const one = { '*': record.updatedAt, updatedAt: record.updatedAt }, values = Object.assign({}, ...Object.entries(record).map(entry => entriesOf(...entry)));
  const isBack = (path, value) => value === path.endsWith('/settledByMorning') || !dateOf({ ...record, at: one }, path, value);
  const back = Object.entries(datesOf(record)).filter(([path]) => !(path in one) && path !== 'session' && isBack(path, values[path]));
  if (back.length) record.at = { ...Object.fromEntries(back), ...one }; else delete record.at;
}

// The record with an entry in it. `filledIn` is what the page stores along with the entry,
// without anybody having entered it.
function enter(record, entry, filledIn = {}) {
  const now = stamp(record.updatedAt);
  const entered = Object.entries(entry).flatMap(([key, value]) => {
    if (key === 'fingerTweak') return [key, 'fingerTweak/start'];
    if (!HOLDS_ENTRIES.includes(key)) return PART[key] ?? key;
    // The page saves all it has there. Only what differs is new, or was taken back.
    const [before, after] = [record[key], value].map(v => entriesOf(key, v));
    const paths = Object.keys({ ...before, ...after }).filter(path => !same(before[path] ?? '', after[path] ?? ''));
    return ALONG[key] && paths.length ? [ALONG[key], ...paths] : paths;
  });
  const next = { ...record, ...filledIn, ...entry };
  return entered.length ? { ...next, at: { ...datesOf(record), ...Object.fromEntries(entered.map(path => [path, now])), updatedAt: now }, updatedAt: now } : next;
}

// A form saves all of its fields, but only the changed ones are new.
const changesIn = (record, form) => Object.fromEntries(Object.entries(form).filter(([key, value]) => !same(record[key], value)));

// Merges `theirs` into `own` and returns whether that changed anything.
function mergeRecord(own, theirs) {
  // Like most days of a year. The dates alone don't tell: a day that was merged has the date of one of the two.
  if (same(own, theirs)) return false;
  const [ownDates, theirDates] = [own, theirs].map(datesOf);
  const at = { updatedAt: newer(theirs.updatedAt, own.updatedAt) ? theirs.updatedAt : own.updatedAt, '*': '' };
  // The one with the newer version of an entry. If neither is newer, the one that was saved last. If
  // that says nothing either (days that dropped their dates), any, as long as both devices take the same.
  // A finger-tweak return, or a red flag, says itself which copy is later (laterStart).
  const newest = (path, mine, other) => {
    const dates = [[dateOf(own, path, mine), dateOf(theirs, path, other)], [own.updatedAt ?? '', theirs.updatedAt ?? '']];
    // Before that, for a test result: the date of the list, which is all that an older version knows.
    if (path.startsWith('history/')) dates.splice(-1, 0, [ownDates, theirDates].map(all => all.history ?? ''));
    if (path === 'fingerTweak' && !(mine?.startedAt && other?.startedAt)) dates.unshift([own, theirs].map(startOf));
    const [a, b] = laterStart(mine, other) ?? dates.find(([x, y]) => x !== y) ?? [mine, other].map(textOf);
    return b > a ? theirs : own;
  };

  const pick = (path, mine, other) => {
    if ((isObject(mine) || isObject(other)) && HOLDS_ENTRIES.includes(path.split('/')[0])) {
      return Object.fromEntries(Object.keys({ ...mine, ...other }).map(key => [key, pick(`${path}/${key}`, mine?.[key], other?.[key])]).filter(([, value]) => value !== undefined));
    }
    const ownDate = record => dateOf(record, path, record === own ? mine : other);
    const [won, lost] = newest(path, mine, other) === theirs ? [theirs, own] : [own, theirs], value = won === own ? mine : other;
    // A start that counts, or its end, must be the newest entry too, or an older version of the app, which
    // goes by the dates alone, would send its own back again and again.
    const latest = dateIn => {
      const [date, before] = [won, lost].map(dateIn);
      return before && !newer(date, before) && laterStart(mine, other) ? new Date(Date.parse(before) + 1).toISOString() : date;
    };
    at[path] = latest(ownDate);
    if (path === 'fingerTweak') at['fingerTweak/start'] = latest(startOf);
    if (newer(at[path], at.updatedAt)) at.updatedAt = at[path];
    return ownDate(won) ? value : value ?? other ?? mine;
  };

  // Which of the two sessions the day keeps. What was logged on one page can have no place on the
  // other, so numbers go first, then a note, a tick or "completed", and only then the newer session.
  // That way a belayer answer (ADR-0027) or a light day from a device that had not heard of what was
  // logged does not count, unless that was taken back since. Hangs that both sessions have say nothing.
  const results = pick('exercises', resultsOf(own.exercises), resultsOf(theirs.exercises));
  const withResults = (list = []) => list.map((ex, i) => {
    const name = nameAt(list, i), { notes, ...actual } = results[name];
    // The numbers that a page showed stay with the effort that was entered beside them (ADR-0031, ADR-0023).
    const [mine, other] = [own, theirs].map(({ exercises = [] }) => exercises.find((_, j) => nameAt(exercises, j) === name));
    const { suggestedKg, prescribedSets, prescribedReps } = (actual.rpe == null ? null : newest(`exercises/${name}/rpe`, mine?.actual?.rpe, other?.actual?.rpe) === own ? mine : other) ?? ex;
    return { ...ex, suggestedKg, prescribedSets, prescribedReps, actual, notes };
  });
  const completed = pick('status', own.status, theirs.status) === 'completed';
  const weigh = (day, others) => {
    const logged = withResults(day.exercises).filter((ex, i) => hasEntry(ex) && hasEntry(day.exercises[i])
      && (ex.kind !== 'hangboard' || (others?.length && !others.some(({ name }) => name === ex.name))));
    if (logged.some(ex => hasNumber(ex.actual))) return 2;
    return logged.length || (completed && day.status === 'completed') ? 1 : 0;
  };
  const lead = weigh(own, theirs.exercises) - weigh(theirs, own.exercises);
  const wholeOf = (record, part) => Object.keys(PART).filter(key => PART[key] === part).map(key => record[key]);
  const holder = part => (part === 'session' && lead ? (lead > 0 ? own : theirs) : newest(part, wholeOf(own, part), wholeOf(theirs, part)));

  const next = {};
  for (const key of Object.keys({ ...own, ...theirs })) {
    if (PART[key]) {
      const from = holder(PART[key]);
      at[PART[key]] = dateOf(from, PART[key], true);
      next[key] = from[key];
    } else if (key === 'exercises') {
      const [day, other] = holder('session') === own ? [own, theirs] : [theirs, own];
      // What was logged for an exercise that is not in that session goes to the end.
      next[key] = [...withResults(day.exercises), ...withResults(other.exercises).filter((ex, i) => hasEntry(ex) && !(nameAt(other.exercises, i) in resultsOf(day.exercises)))];
    } else if (key === 'history') {
      // It only grows (ADR-0014). If both have a result for a lift on one day, its own date decides.
      next[key] = mergeBenchmarkHistory(Object.entries(pick(key, testsOf(own[key]), testsOf(theirs[key]))).map(([date, lifts]) => ({ date, maxHang20mm: null, pullup1RM: null, ...lifts })));
      // An older version takes the list that was saved last. So that it takes this one, it counts as saved after both.
      const last = newest(key, own[key], theirs[key]);
      at[key] = dateOf(last, key, last[key]);
      if (at.updatedAt && !same(next[key], last[key])) at.updatedAt = new Date(Date.parse(at.updatedAt) + 1).toISOString();
    } else if (key !== 'at' && key !== 'updatedAt') next[key] = pick(key, own[key], theirs[key]);
  }
  // What was taken back and is in neither of them any more.
  const gone = [ownDates, theirDates].flatMap(Object.entries).filter(([path]) => !(path in at));
  for (const [path, date] of gone) if (newer(date, at[path])) at[path] = date;

  // Chosen there and only filled in by the page here is the same value, but news.
  const wasChosen = ([key, filledIn]) => next[key] === filledIn && !!at[key] && !dateOf(own, key, own[key]);
  const changed = Object.keys(next).some(key => !same(own[key], next[key])) || Object.entries(PREFILLED).some(wasChosen);
  const dated = Object.entries(at).filter(([, date]) => date);
  if (changed || dated.some(([path, date]) => newer(date, ownDates[path] ?? ownDates['*']))) {
    Object.assign(own, next, { at: Object.fromEntries(dated), updatedAt: at.updatedAt });
  }
  return changed;
}

// The plan to go on with when the one in use is gone: the last one used that is not archived.
const planToUse = plans => [...plans].sort((a, b) => !!a.archived - !!b.archived
  || newer(b.updatedAt, a.updatedAt) - newer(a.updatedAt, b.updatedAt) || (a.id < b.id ? -1 : 1))[0];

// A plan nobody has used: the empty one a new device starts with.
export const isPlaceholder = plan => plan.auto === true && Object.keys(plan.days).length === 0;

// Merges another copy of the state into `mine`: of every part the newer version wins (ADR-0029).
// Returns whether `mine` changed. Both states are migrated ones, and `theirs` is given away.
//
// It must work the other way round too, because that is how Storage.hasNewsFor finds out whether
// there is something to upload. So a rule may only look at what the two copies say, and copies
// that differ but are equally new count as the same: two devices would send them back and forth.
export function mergeState(mine, theirs) {
  let changed = false;
  const take = (into, key, value) => { into[key] = value; changed = true; };

  // A deleted plan stays deleted, unless it was used on another device after that.
  for (const [id, at] of Object.entries(theirs.deletedPlans)) {
    if (newer(at, mine.deletedPlans[id])) take(mine.deletedPlans, id, at);
  }
  const isDeleted = ([id, plan]) => !!mine.deletedPlans[id] && !newer(plan.updatedAt, mine.deletedPlans[id]);
  // Each device deleted another plan and none would be left: keep them.
  const everyPlan = [...Object.entries(mine.plans), ...Object.entries(theirs.plans)];
  if (everyPlan.every(isDeleted)) {
    for (const [id, plan] of everyPlan) take(plan, 'updatedAt', new Date(Date.parse(mine.deletedPlans[id]) + 1).toISOString());
  }

  // The startup placeholder makes way for any other plan, and is not worth taking over (S4).
  const theirPlans = Object.entries(theirs.plans).filter(entry => !isDeleted(entry));
  for (const [id, plan] of Object.entries(mine.plans)) {
    if (isDeleted([id, plan]) || (isPlaceholder(plan) && !theirs.plans[id] && theirPlans.length)) {
      delete mine.plans[id];
      changed = true;
    }
  }
  for (const [id, plan] of theirPlans) {
    const own = mine.plans[id];
    if (own) changed = mergePlan(own, plan) || changed;
    else if (!isPlaceholder(plan) || !Object.keys(mine.plans).length) take(mine.plans, id, plan);
  }

  // Which plan is in use. Without a date (never switched since dates are kept) the other copy decides.
  if (!mine.plans[mine.activePlanId]) delete mine.activePlanAt;
  const theyChose = newer(theirs.activePlanAt, mine.activePlanAt) || (!mine.activePlanAt && theirs.activePlanId !== mine.activePlanId);
  if (theyChose && mine.plans[theirs.activePlanId]) {
    take(mine, 'activePlanId', theirs.activePlanId);
    mine.activePlanAt = theirs.activePlanAt;
  }
  if (!mine.plans[mine.activePlanId]) take(mine, 'activePlanId', planToUse(Object.values(mine.plans)).id);

  return mergeRecord(mine.globalBenchmarks, theirs.globalBenchmarks) || changed;
}

function mergePlan(own, theirs) {
  let changed = false;
  const take = (into, key, value) => { into[key] = value; changed = true; };
  const { settings, benchmarks, days, auto, updatedAt } = theirs;
  // Name, focus, colour, archived.
  for (const [key, date] of Object.entries(theirs.detailsAt || {})) {
    if (!newer(date, own.detailsAt?.[key])) continue;
    own.detailsAt = { ...own.detailsAt, [key]: date };
    if (!same(own[key], theirs[key])) take(own, key, theirs[key]);
  }
  changed = mergeRecord(own.settings, settings) || changed;
  if (newer(benchmarks.updatedAt, own.benchmarks.updatedAt)) take(own, 'benchmarks', benchmarks);
  for (const [date, day] of Object.entries(days)) {
    if (!own.days[date]) take(own.days, date, day);
    else changed = mergeRecord(own.days[date], day) || changed;
  }
  if (own.auto && !auto) take(own, 'auto', false);
  if (newer(updatedAt, own.updatedAt)) take(own, 'updatedAt', updatedAt);
  return changed;
}

// What Storage.exportJson writes. Anything else would replace the plans with nothing.
export function readBackup(json) {
  let data = null;
  try { data = JSON.parse(json); } catch (_) { /* refused below */ }
  const plans = isObject(data?.plans) ? Object.values(data.plans) : [];
  if (!(data?.version >= 4) || !plans.length || !plans.every(plan => isObject(plan?.settings) && isObject(plan.days))) {
    throw new Error('This is not a backup of this app.');
  }
  if (Storage.isNewer(data)) throw new Error('This backup is from a newer version of the app.');
  return migrate(data);
}

// Reads a stored state. If that fails, the text is kept, because writing an empty plan over it
// would be the end of it: init() tries again with every later version of the app (IB-110).
function read(text) {
  try { return migrate(JSON.parse(text)); }
  catch (e) {
    console.error('Stored data could not be read', e);
    unread = { key: UNREADABLE_KEY + new Date().toISOString(), text };
    onProblem('Some of your saved data could not be read. It is kept: see Profile, Data.');
    return null;
  }
}

// Returns whether it worked.
function write(key, text) {
  try { localStorage.setItem(key, text); return true; }
  catch (e) {
    console.error('Save failed', e);
    onProblem("Not saved. This browser's storage is full or blocked.");
    return false;
  }
}

let state = null;
let unread = null;    // { key, text } that could not be read, until the next save puts it aside
let stored = null;    // the text this tab last read from LocalStorage, or wrote there
let replaced = null;  // the last REPLACED_KEY it knows of
let onProblem = () => {};

export const Storage = {
  init() {
    stored = localStorage.getItem(KEY);
    replaced = localStorage.getItem(REPLACED_KEY);
    state = (stored && read(stored)) || defaultState();
    for (const { key, text } of this.unreadable()) {
      try { mergeState(state, migrate(JSON.parse(text))); } catch (_) { continue; }
      if (this._save()) localStorage.removeItem(key);
    }
    this._save();
    if (localStorage.getItem(LOCAL_ONLY_KEY) == null) this.setLocalOnly(!!this.get().settings.localOnly);
    return state;
  },

  _current() {
    return state || this.init();
  },

  // "Local only" is a choice for this device, so it is kept beside the state, which syncs. (It
  // used to be a plan setting, and switched off the other devices as well.)
  localOnly() { return localStorage.getItem(LOCAL_ONLY_KEY) === '1'; },
  setLocalOnly(on) { write(LOCAL_ONLY_KEY, on ? '1' : '0'); },

  // Returns state with convenience accessors for the active plan so legacy
  // callers that destructure { settings, benchmarks, days } continue working. A bodyweight that can't
  // be right (from a backup, or an older version on another device) reads as not set: no loads from it.
  get() {
    const s = this._current(), bm = s.globalBenchmarks;
    const ap = s.plans[s.activePlanId] || Object.values(s.plans)[0];
    return {
      ...s,
      settings:   ap?.settings,
      benchmarks: isBodyweight(bm.bodyweight) ? bm : { ...bm, bodyweight: null },
      days:       ap?.days,
    };
  },

  _save() {
    this.refresh();
    // What could not be read is put aside first. Without room for that it stays where it is, and
    // nothing is written over it.
    if (unread && !write(unread.key, unread.text)) return false;
    unread = null;
    const text = JSON.stringify(state);
    if (!write(KEY, text)) return false;
    stored = text;
    return true;
  },
  // Called with a line for the athlete when data could not be saved, or not be read.
  onProblem(fn) { onProblem = fn; },

  // Takes over what the app has saved in another tab since, by the rules for two devices (IB-109).
  // Returns whether anything changed here.
  refresh() {
    const text = localStorage.getItem(KEY);
    if (!state || !text || text === stored) return false;
    stored = text;
    const theirs = read(text), known = replaced;
    replaced = localStorage.getItem(REPLACED_KEY);
    if (!theirs) return false;
    if (replaced === known) return mergeState(state, theirs);
    state = theirs;
    return true;
  },

  // For a tab that hears of a save in another one. If that runs an older version of the app, it wrote
  // what it has without looking, so what only this tab has goes back in. And if it was closed right
  // after its save, it may not have uploaded it. So the news counts as a change here too.
  hear() {
    const known = stored, news = this.refresh();
    if (news) emit();
    if (stored === known) return news;
    let lacksSome = true;
    try { lacksSome = this.hasNewsFor(JSON.parse(stored)); } catch (_) { /* not readable, so it lacks all */ }
    if (lacksSome) this._save();
    return news;
  },

  // A reset, an import or another account. Nothing from before may get into the new state, so
  // the other tabs drop theirs.
  _replace(next) {
    state = next;
    stored = localStorage.getItem(KEY);
    write(REPLACED_KEY, replaced = makeUUID());
    this._save(); emit();
  },

  // [{ key, text }]: stored data that this version can't read either.
  unreadable() {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    const kept = keys.filter(key => key.startsWith(UNREADABLE_KEY)).sort().map(key => ({ key, text: localStorage.getItem(key) }));
    return unread ? [...kept, unread] : kept;
  },

  // --- Plan management ---

  getActivePlan() {
    const s = this._current();
    return s.plans[s.activePlanId] || Object.values(s.plans)[0];
  },

  getPlan(id) {
    return this._current().plans[id] || null;
  },

  listPlans() {
    return Object.values(this._current().plans)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  },

  addPlan(planData) {
    const s = this._current();
    const id = makeUUID();
    const plan = defaultPlan(id, planData.name || 'New Plan');
    plan.focus = planData.focus || 'hybrid';
    plan.color = planData.color || '#4f8cff';
    if (planData.anchorMode != null)  plan.settings.anchorMode  = planData.anchorMode;
    if (planData.startDate  != null)  plan.settings.startDate   = planData.startDate;
    if (planData.compDate   != null)  plan.settings.compDate    = planData.compDate;
    // user-created plans are never auto-pruned on remote merge (S4)
    plan.auto = false;
    s.plans[id] = plan;
    this._save(); emit();
    return id;
  },

  // Shallow-merge patch into plan top-level fields only.
  // settings / benchmarks / days have their own dedicated setters.
  updatePlan(id, patch) {
    const s = this._current();
    const plan = s.plans[id];
    if (!plan) throw new Error(`Plan not found: ${id}`);
    const { settings, benchmarks, days, ...rest } = patch;
    const changed = changesIn(plan, rest);
    for (const key of Object.keys(changed)) plan.detailsAt = { ...plan.detailsAt, [key]: stamp(plan.detailsAt?.[key]) };
    Object.assign(plan, changed, { updatedAt: stamp(plan.updatedAt), auto: false });
    this._save(); emit();
  },

  // Taking a plan into use takes it out of the archive, and archivePlan() moves on to another one.
  setActivePlan(id) {
    const s = this._current();
    if (!s.plans[id]) throw new Error(`Plan not found: ${id}`);
    if (s.plans[id].archived) this.updatePlan(id, { archived: false });
    s.activePlanId = id;
    s.activePlanAt = stamp(s.activePlanAt);
    this._save(); emit();
  },

  archivePlan(id) {
    if (id === this.activeId()) {
      const next = planToUse(this.listPlans().filter(plan => plan.id !== id));
      if (!next || next.archived) throw new Error('This is the only plan in use. Start a new one first.');
      this.setActivePlan(next.id);
    }
    this.updatePlan(id, { archived: true });
  },

  deletePlan(id) {
    const s = this._current(), plan = s.plans[id];
    if (Object.keys(s.plans).length <= 1) throw new Error('Cannot delete the only plan.');
    // The empty first plan goes as it was seen here. If another device has used it since, it is another one.
    s.deletedPlans[id] = plan && isPlaceholder(plan) ? plan.updatedAt : stamp(plan?.updatedAt);
    delete s.plans[id];
    if (s.activePlanId === id) { this.setActivePlan(planToUse(Object.values(s.plans)).id); return; }
    this._save(); emit();
  },

  // Deep-clone plan with a new id, new name, today's createdAt, and empty days.
  duplicatePlan(id, newName) {
    const s = this._current();
    const src = s.plans[id];
    if (!src) throw new Error(`Plan not found: ${id}`);
    const newId = makeUUID();
    const clone = JSON.parse(JSON.stringify(src));
    clone.id        = newId;
    clone.name      = newName || (src.name + ' (copy)');
    clone.createdAt = today();
    clone.days      = {};
    clone.settings.follows = null;
    clone.updatedAt = new Date().toISOString();
    clone.auto      = false;
    clone.archived  = false;
    s.plans[newId] = clone;
    this._save(); emit();
    return newId;
  },

  // --- Per-plan data setters ---

  setPlanSettings(planId, patch) {
    const s = this._current();
    const plan = s.plans[planId];
    if (!plan) throw new Error(`Plan not found: ${planId}`);
    plan.settings = enter(plan.settings, changesIn(plan.settings, patch));
    plan.updatedAt = stamp(plan.updatedAt);
    plan.auto = false; // first real edit clears the auto-default flag (S4)
    this._save(); emit();
  },

  // getDay(date)          — legacy 1-arg form, uses active plan
  // getDay(planId, date)  — new 2-arg form
  getDay(...args) {
    const s = this._current();
    if (args.length === 1) {
      const ap = s.plans[s.activePlanId] || Object.values(s.plans)[0];
      return ap?.days[args[0]] || null;
    }
    const [planId, date] = args;
    return s.plans[planId]?.days[date] || null;
  },

  // setDay(date, patch)          — uses the active plan
  // setDay(planId, date, patch)
  // Both take one more argument, `filledIn`: what the page stores with this entry although
  // nobody entered it, like the names of the exercises (see enter).
  setDay(...args) {
    const s = this._current();
    const [planId, date, patch, filledIn] = typeof args[1] === 'string' ? args : [s.activePlanId, ...args];
    const plan = s.plans[planId];
    if (!plan) throw new Error(`Plan not found: ${planId}`);
    plan.days[date] = enter(plan.days[date] || {}, patch, filledIn);
    plan.updatedAt = stamp(plan.updatedAt);
    plan.auto = false; // first logged day clears the auto-default flag (S4)
    this._save(); emit();
  },

  // listDays()       — legacy 0-arg form, uses active plan
  // listDays(planId) — new 1-arg form
  listDays(...args) {
    const s = this._current();
    const planId = args.length === 0 ? s.activePlanId : args[0];
    const plan = s.plans[planId];
    if (!plan) return [];
    return Object.entries(plan.days).sort((a, b) => a[0].localeCompare(b[0]));
  },

  // --- What belongs to the athlete, in every plan ---

  // `filledIn`: as in setDay.
  setGlobalBenchmarks(patch, filledIn) {
    const s = this._current();
    s.globalBenchmarks = enter(s.globalBenchmarks, changesIn(s.globalBenchmarks, patch), filledIn);
    this._save(); emit();
  },

  // A step of a finger-tweak return. Nobody enters it, so the date of the start stays: a stop or a new start
  // that this device has not heard of beats it (ADR-0029).
  stepFingerTweak(fingerTweak) {
    const s = this._current(), { globalBenchmarks } = s, now = stamp(globalBenchmarks.updatedAt);
    s.globalBenchmarks = { ...globalBenchmarks, fingerTweak, at: { ...datesOf(globalBenchmarks), 'fingerTweak/start': startOf(globalBenchmarks), fingerTweak: now, updatedAt: now }, updatedAt: now };
    this._save(); emit();
  },

  // ADR-0014: the retest-save path (as opposed to an ad-hoc Profile edit) —
  // appends a dated snapshot to globalBenchmarks.history before applying the
  // patch, feeding the retest-trajectory monitoring signal. date defaults to
  // "now" but callers logging a past day's retest can pass that day's ISO.
  // cycleStart marks the test that opens a cycle (ADR-0025). One day is one entry, so
  // saving again corrects it. A newer test keeps the max (ADR-0012), unless the last test
  // with that result is the one being corrected.
  saveRetestBenchmarks(patch, date = today(), { cycleStart = false } = {}) {
    const s = this._current(), tests = s.globalBenchmarks;
    const isNewerKept = lift => {
      const last = history => lastTested({ history }, lift, today()), isTheMax = e => e?.[lift] === tests[lift];
      return tests[lift] != null && last(tests.history) > date && last(tests.history.filter(isTheMax)) !== date;
    };
    const history = mergeBenchmarkHistory(s.globalBenchmarks.history, [{
      date,
      maxHang20mm: patch.maxHang20mm ?? null,
      pullup1RM: patch.pullup1RM ?? null,
      ...(cycleStart && { cycleStart: true })
    }]);
    // Today saves every lift that has a result. One that is saved already, and is the max, is no new entry.
    const saved = tests.history.find(test => test?.date === date), isSaved = lift => saved?.[lift] === patch[lift] && tests[lift] === patch[lift];
    const newest = Object.fromEntries(Object.entries(patch).filter(([lift]) => !isNewerKept(lift) && !isSaved(lift)));
    s.globalBenchmarks = enter(s.globalBenchmarks, { ...newest, history });
    this._save(); emit();
  },

  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  exportJson() {
    return JSON.stringify(state, null, 2);
  },

  importJson(json) {
    const next = readBackup(json);
    // Restoring a backup is the newest change there is. Dated like that, it wins over what the
    // synced copy and the other devices have in the same places.
    const now = stamp();
    // So does what was deleted before the backup was made. Without a date, a copy that still has it would bring it back.
    const renew = record => {
      dropDates(record);
      if (record.at) record.at = Object.fromEntries(Object.keys(record.at).map(path => [path, now]));
      record.updatedAt = now;
    };
    for (const plan of Object.values(next.plans)) {
      plan.updatedAt = now;
      plan.detailsAt = Object.fromEntries(['name', 'focus', 'color', 'archived'].map(key => [key, now]));
      [plan.settings, plan.benchmarks, ...Object.values(plan.days)].forEach(renew);
    }
    renew(next.globalBenchmarks);
    // The last start of a return, or of a red flag, counts before the dates do, and so does its end. If the one here
    // was started or ended since, the one that runs in the backup starts again. One that is over in it ends none.
    for (const key of ['fingerTweak', 'fingerFlag']) {
      const state = next.globalBenchmarks[key], here = this._current().globalBenchmarks[key], [backup, since] = laterStart(state, here) ?? [];
      if (state && !state.stoppedAt && !state.endedAt && !state.checkedAt && since > backup) state.startedAt = stamp(startTime(here));
    }
    next.activePlanAt = now;
    this._replace(next);
  },

  reset() { this.clearLocal(); },

  // Takes in the synced copy. Returns whether anything here changed, so the caller knows to
  // re-render. Does NOT emit(): that would start an upload, whose answer would merge again.
  mergeRemote(remote) {
    if (!remote) return false;
    const news = this.refresh(), changed = mergeState(this._current(), migrate(remote));
    this._save();
    return news || changed;
  },

  // Was a copy of the state saved by a newer version of the app than this one?
  isNewer(copy) { return copy?.version > SCHEMA_VERSION; },

  // Does this device have anything the synced copy lacks? The same merge, the other way round. What migrate()
  // clears must be gone from both, or two copies send it back and forth.
  hasNewsFor(remote) {
    return mergeState(migrate(copy(remote)), migrate(copy(this._current())));
  },

  // Wipe everything (used when switching auth accounts).
  clearLocal() {
    for (const { key } of this.unreadable()) localStorage.removeItem(key);
    unread = null;
    this._replace(defaultState());
  },

  raw() { return state; },

  activeId() { return this._current().activePlanId; }
};

export function newer(a, b) {
  if (!a) return false;
  if (!b) return true;
  return new Date(a).getTime() > new Date(b).getTime();
}
