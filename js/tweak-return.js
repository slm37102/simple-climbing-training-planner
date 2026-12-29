// Finger-tweak return (ADR-0017, closes KG-B15): the state behind "I tweaked a
// finger and I'm coming back". While it is armed, hangs are capped by a ceiling that
// climbs only as pain allows (loads.js applies it), and the session is reshaped
// around the finger (the `tweak-return-guard` pass in session-rules.js).
//
// Pure functions of the stored state and the day logs; callers persist what comes
// back, in `globalBenchmarks.fingerTweak`:
//
//   { armedAt, ceilingPct, lastRampIso, redFlagsAckAt, startedAt?, crimpAt?, endedAt?, stoppedAt? }
//
// These are ISO days. Only `startedAt` is a time: when it was started, or went on, last. It decides
// between the copies of two devices that sync, and then `stoppedAt` does (ADR-0029).
//
// It has two stages. Hangs are open-hand until the ceiling meets the phase's own band. From
// `crimpAt` on they have their usual grips again, under the ceiling as it was. Everything else
// that is off stays off until two hang days in a row were free of pain (IB-045).
//
// null or absent means not armed, so no schema bump was needed. A return that is over
// keeps its state, because its days keep their session and the loads go on from there. One
// that has run its course gains `endedAt`, the first day without it. That is the day after the
// check-in that finished it, so correcting that check-in can bring it back. One that was
// stopped by hand gains `stoppedAt`. It
// sits with the athlete, not the plan, on purpose: a plan-scoped state would vanish when a
// new cycle starts mid-tweak and hand full load back to a sore finger.
//
// A ticked red flag is a state of its own, in `globalBenchmarks.fingerFlag` (IB-045):
//
//   { flaggedAt, startedAt, checkedAt? }
//
// From the day it was ticked until the finger has been checked, the plan has no finger
// training, and a return that was running takes no step. It is apart from the return because
// each has its own date when two devices sync (ADR-0029): a check-in on the one that has not
// heard of the flag can't hide it.
//
// The starting ceiling and where it ends are hang bands, so program.js owns them
// (TWEAK_START_PCT / tweakExitPct) and callers pass them in. This module must not
// import program.js: program.js imports it.
import { addDays, today } from './dates.js';
import { painCheckInSignal } from './monitoring.js';
import { wasSurelyDone } from './exercise-inputs.js';

// APP CONVENTION, UNVALIDATED (KG-C7 posture): +1 percentage point of TOTAL load, at
// most weekly. No finger-specific reload rate exists; return-from-tweak.md §3 only
// offers "2–5% a week" as convention. Points of total load rather than a multiplier,
// because ×1.025 of a small added load would stall (ADR-0017 §3).
const RAMP_PCT = 0.01;
const RAMP_DAYS = 7;
// Hang days in a row without pain, with half-crimp back, before the return ends. Convention as well.
export const CRIMP_DAYS = 2;

const roundPct = p => Math.round(p * 100) / 100; // keeps 0.85 + 7 × 0.01 equal to 0.92

// Starts a return. One that is running (`running`) starts again, and its days so far stay in it.
export function arm(dateISO, startPct, running = null) {
  return { armedAt: running?.armedAt ?? dateISO, ceilingPct: startPct, lastRampIso: dateISO, redFlagsAckAt: dateISO };
}

// Goes on under the cap it had, once the finger has been checked. The next step counts from that day.
export function resume(state, dateISO) {
  return { ...state, lastRampIso: dateISO, redFlagsAckAt: dateISO };
}

// The day it started, or the last day it started again or went on.
const startedOn = state => state.redFlagsAckAt ?? state.armedAt;

// The day a red flag was ticked, for as long as the finger has not been checked, or null.
export function openFlag(benchmarks) {
  const { flaggedAt, checkedAt } = benchmarks?.fingerFlag ?? {};
  return checkedAt ? null : flaggedAt ?? null;
}

// Has it begun by that date? Today is in it, even if it began "tomorrow", on another device in another
// time zone (IB-156).
const hasBegun = (from, dateISO) => !!from && (dateISO >= from || dateISO >= today());

// Was a red flag open on that date? The days until the check-up keep the sessions they had.
export function flaggedOn(benchmarks, dateISO) {
  const { flaggedAt, checkedAt } = benchmarks?.fingerFlag ?? {};
  return hasBegun(flaggedAt, dateISO) && !hasBegun(checkedAt, dateISO);
}

// On the day that a finger was checked it can hang again, but a max test waits for another day.
export function checkedOn(benchmarks, dateISO) {
  const { checkedAt } = benchmarks?.fingerFlag ?? {};
  return hasBegun(checkedAt, dateISO) && checkedAt >= dateISO;
}

// The armed state on a date, or null. Days outside the return keep the session that was
// really prescribed then.
export function armedOn(benchmarks, dateISO) {
  const state = benchmarks?.fingerTweak, { armedAt, endedAt, stoppedAt } = state ?? {};
  // One that has run its course ends with that night, one that is stopped by hand at once.
  const isOver = endedAt ? dateISO >= endedAt : hasBegun(stoppedAt, dateISO);
  return hasBegun(armedAt, dateISO) && !isOver ? state : null;
}

// A share of total system load → added kg on the 20 mm edge (ADR-0013), rounded DOWN
// to the app's 0.5 kg step so that a cap never sits above itself. The epsilon keeps an
// exact step (0.85 × 90 − 70 = 6.5) from losing half a kilo to float error.
export function ceilingKg(benchmarks, pct) {
  const { bodyweight, maxHang20mm } = benchmarks || {};
  if (bodyweight == null || maxHang20mm == null || !Number.isFinite(pct)) return null;
  return Math.floor((pct * (bodyweight + maxHang20mm) - bodyweight + 1e-6) * 2) / 2;
}

// Stricter than painCheckInSignal alone, which reads an unlogged value as green: here
// a check-in is 'clear' only if a number was logged. session-rules.js asks it too, before a
// max test (ADR-0025).
export function checkIn(day) {
  const pain = day?.readiness?.pain;
  if (painCheckInSignal(pain)) return 'flare';
  return pain?.value != null ? 'clear' : null;
}

// The pain advice of such a day says to skip what loads the finger.
export const isRed = day => painCheckInSignal(day?.readiness?.pain)?.severity === 'red';

// The plan with the pain of every plan in its days, because it is the same finger: a day has one pain
// row for all of them. A new answer replaces the one of every plan that has one (answerElsewhere in
// views/today.js), so two of them differ only if an older version saved them, or two devices that had
// not heard of each other. Then the sorer one counts, the number and the tick each for itself.
// To read from only. isElsewhere: this plan has no entry of its own for the day, so its log doesn't go
// back that far.
export function withEveryPain(plan, plans) {
  const days = { ...plan.days }, rows = {};
  for (const { id, days: theirs } of plans) {
    for (const [iso, day] of id === plan.id ? [] : Object.entries(theirs || {})) {
      if (day?.readiness?.pain) (rows[iso] = rows[iso] || [days[iso]?.readiness?.pain]).push(day.readiness.pain);
    }
  }
  for (const [iso, row] of Object.entries(rows)) {
    const own = days[iso] ?? { isElsewhere: true }, pain = {};
    const answers = key => row.map(entry => entry?.[key]).filter(answer => answer != null);
    const [values, settled] = [answers('value'), answers('settledByMorning')];
    if (values.length) pain.value = Math.max(...values);
    if (settled.length) pain.settledByMorning = settled.every(Boolean);
    days[iso] = { ...own, readiness: { ...own.readiness, pain } };
  }
  return { ...plan, days };
}

const hasHung = day => !!day?.exercises?.some(ex => ex.kind === 'hangboard' && wasSurelyDone(day, ex));

// How many hang days in a row were free of pain up to a date, since half-crimp came back or a
// checked finger went on. Each takes a clear check-in on the day itself, so one without starts the
// row again, but not today, and not once there were enough. Pain on any day always does. A day
// without hangs says nothing. flareIso: the last pain, until a day counts again.
function painFreeHangDays({ crimpAt, lastRampIso }, days, asOfIso) {
  const since = lastRampIso > crimpAt ? lastRampIso : crimpAt, logs = new Map();
  for (const [iso, day] of days || []) if (iso >= since && iso <= asOfIso) logs.set(iso, [...(logs.get(iso) || []), day]);
  let row = [], flareIso = null;
  for (const iso of [...logs.keys()].sort()) {
    const found = logs.get(iso).map(checkIn);
    if (found.includes('flare')) { row = []; flareIso = iso; }
    else if (!logs.get(iso).some(hasHung)) continue;
    else if (found.includes('clear')) { row.push(iso); flareIso = null; }
    else if (iso < asOfIso && row.length < CRIMP_DAYS) row = [];
  }
  return { row, flareIso };
}

// What the return is waiting for on a date, as { status, nextIso, flareIso, nextPct }:
//   'waiting'  — a week since the last step isn't up yet
//   'held'     — pain since the last step pushed the next one out to a week after it
//   'log-pain' — nothing but a clear check-in today
// nextPct is where that step takes the ceiling, or null if it brings half-crimp back, or ends the
// return once it is back. Until there were enough pain-free hang days for that, it is
// { status: 'crimp', count, flareIso }, with how many there are.
// days: Storage.listDays()-shaped entries, with the pain of every plan: it is the same finger.
export function progress(state, { days, asOfIso, exitPct }) {
  if (state.crimpAt) {
    const { row, flareIso } = painFreeHangDays(state, days, asOfIso);
    if (row.length < CRIMP_DAYS) return { status: 'crimp', count: row.length, flareIso };
    // Not the same day: the next morning tells how the finger took it.
    const nextIso = addDays(row[CRIMP_DAYS - 1], 1);
    return { status: asOfIso >= nextIso ? 'log-pain' : 'waiting', nextIso, flareIso: null, nextPct: null };
  }
  const since = state.lastRampIso || state.armedAt;
  let flareIso = null;
  for (const [iso, day] of days || []) {
    // Pain on the day the return started is why it started, not a setback in it.
    if (iso <= startedOn(state) || iso < since || iso > asOfIso) continue;
    if (iso > (flareIso || '') && checkIn(day) === 'flare') flareIso = iso;
  }
  const next = roundPct(state.ceilingPct + RAMP_PCT);
  const nextPct = next >= exitPct ? null : next;
  // A new plan starts with a lower band. A ceiling already level with it has nothing left to
  // cap, so there is no week to wait out, only pain to be clear of. After a check-up there is one.
  let nextIso = addDays(flareIso || since, RAMP_DAYS);
  if (!flareIso && since !== startedOn(state) && state.ceilingPct >= exitPct) nextIso = asOfIso;
  if (asOfIso >= nextIso) return { status: 'log-pain', nextIso, flareIso: null, nextPct };
  return { status: flareIso ? 'held' : 'waiting', nextIso, flareIso, nextPct };
}

// The state after today's check-in: one step up, half-crimp back (`crimpAt`), finished
// (`endedAt`), or unchanged. Silence never moves it up — missing data must not argue for more
// load. Neither does anything while a red flag is open.
export function advance(state, { days, asOfIso, exitPct, flagged = false }) {
  const logs = (days || []).filter(([iso]) => iso === asOfIso).map(([, day]) => day);
  const answers = logs.map(checkIn), hasHungToday = logs.some(hasHung), tomorrow = addDays(asOfIso, 1);
  const hurts = answers.includes('flare');
  if (hurts || !answers.includes('clear')) {
    // A corrected mis-tap, or one that was taken back: what this day's "clear" check-in brought goes
    // away again. But half-crimp stays once it was hung with, because then the pain can come from that,
    // and without pain also if it came with the check-in of the day before.
    const { crimpAt, endedAt, ...rest } = state;
    if (endedAt > asOfIso) return { ...rest, crimpAt };
    const isOlder = !hurts && crimpAt === asOfIso && advance(rest, { days, asOfIso: addDays(asOfIso, -1), exitPct }).crimpAt === crimpAt;
    if (crimpAt > asOfIso || (crimpAt === asOfIso && !hasHungToday && !isOlder)) return rest;
    // The day the return starts carries the same date but has no step to undo.
    if (state.lastRampIso !== asOfIso || startedOn(state) === asOfIso) return state;
    return { ...rest, ceilingPct: roundPct(state.ceilingPct - RAMP_PCT), lastRampIso: addDays(asOfIso, -RAMP_DAYS) };
  }
  if (state.endedAt || flagged) return state;
  const { status, nextPct } = progress(state, { days, asOfIso, exitPct });
  if (status !== 'log-pain') return state;
  // The check-in's own day still belongs to the return, so that no max test turns up on it.
  if (state.crimpAt) return { ...state, endedAt: tomorrow };
  // Hangs already done today were open-hand, so that day keeps its page and doesn't count.
  if (nextPct == null) return { ...state, crimpAt: hasHungToday ? tomorrow : asOfIso };
  return { ...state, ceilingPct: nextPct, lastRampIso: asOfIso };
}

// Stopped by hand. From this day on it is no longer armed.
export function stop(state, dateISO) { return { ...state, stoppedAt: dateISO }; }

export const TweakReturn = { arm, resume, openFlag, flaggedOn, armedOn, ceilingKg, progress, advance, stop };
