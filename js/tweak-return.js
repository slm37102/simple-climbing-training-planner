// Finger-tweak return (ADR-0017, closes KG-B15): the state behind "I tweaked a
// finger and I'm coming back". While it is armed, hangs are capped by a ceiling that
// climbs only as pain allows (loads.js applies it), and the session is reshaped
// around the finger (the `tweak-return-guard` pass in program.js).
//
// Pure functions of the stored state and the day logs; callers persist what comes
// back, in `globalBenchmarks.fingerTweak`:
//
//   { armedAt, ceilingPct, lastRampIso, redFlagsAckAt, crimpAt?, endedAt?, stoppedAt? }   (dates are ISO days)
//
// It has two stages. Hangs are open-hand until the ceiling meets the phase's own band. From
// `crimpAt` on they have their usual grips again, under the ceiling as it was. Everything else
// that is off stays off until two hang days in a row were free of pain (IB-045).
//
// null or absent means not armed, so no schema bump was needed. A return that is over
// keeps its state, because its days keep their session and the loads go on from there. One
// that has run its course gains `endedAt`, the day it finished, so that correcting
// that day's check-in can bring it back. One that was stopped by hand gains `stoppedAt`. It
// sits with the athlete, not the plan, on purpose: a plan-scoped state would vanish when a
// new cycle starts mid-tweak and hand full load back to a sore finger.
//
// `flaggedAt` can be there too, on its own or beside a return that is over: the day a red
// flag was ticked, so that no return started. Today reminds the athlete until the finger
// has been checked (IB-045). It changes nothing in the plan.
//
// The starting ceiling and where it ends are hang bands, so program.js owns them
// (TWEAK_START_PCT / tweakExitPct) and callers pass them in. This module must not
// import program.js: program.js imports it.
import { addDays } from './dates.js';
import { painCheckInSignal } from './monitoring.js';
import { wasDone } from './exercise-inputs.js';

// APP CONVENTION, UNVALIDATED (KG-C7 posture): +1 percentage point of TOTAL load, at
// most weekly. No finger-specific reload rate exists; return-from-tweak.md §3 only
// offers "2–5% a week" as convention. Points of total load rather than a multiplier,
// because ×1.025 of a small added load would stall (ADR-0017 §3).
const RAMP_PCT = 0.01;
const RAMP_DAYS = 7;
// Hang days in a row without pain, with half-crimp back, before the return ends. Convention as well.
export const CRIMP_DAYS = 2;

const roundPct = p => Math.round(p * 100) / 100; // keeps 0.85 + 7 × 0.01 equal to 0.92

export function arm(dateISO, startPct) {
  return { armedAt: dateISO, ceilingPct: startPct, lastRampIso: dateISO, redFlagsAckAt: dateISO };
}

export const flag = (state, dateISO) => ({ ...state, flaggedAt: dateISO });

// The finger has been checked. A return that is over stays, because its days keep the
// sessions they had. Null in: the other device got the answer first.
export function unflag(state) {
  const { flaggedAt, ...rest } = state ?? {};
  return rest.armedAt ? rest : null;
}

// The armed state on a date, or null. Days outside the return keep the session that was
// really prescribed then.
export function armedOn(benchmarks, dateISO) {
  const state = benchmarks?.fingerTweak;
  if (!state?.armedAt || dateISO < state.armedAt) return null;
  const over = state.endedAt ?? state.stoppedAt;
  return over && dateISO >= over ? null : state;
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
// a check-in is 'clear' only if a number was logged. program.js asks it too, before a
// max test (ADR-0025).
export function checkIn(day) {
  const pain = day?.readiness?.pain;
  if (painCheckInSignal(pain)) return 'flare';
  return pain?.value != null ? 'clear' : null;
}

const hasHung = day => !!day?.exercises?.some(ex => ex.kind === 'hangboard' && wasDone(day, ex));

// The hang days in a row that were free of pain since half-crimp came back, up to a date. Each
// takes a clear check-in on the day itself, so one without starts the row again, but not today,
// and not once there were enough. Pain on any day always does. A day without hangs says nothing.
function painFreeHangDays({ crimpAt }, days, asOfIso) {
  const logs = new Map();
  for (const [iso, day] of days || []) if (iso >= crimpAt && iso <= asOfIso) logs.set(iso, [...(logs.get(iso) || []), day]);
  let row = [];
  for (const iso of [...logs.keys()].sort()) {
    const found = logs.get(iso).map(checkIn);
    if (found.includes('flare')) row = [];
    else if (!logs.get(iso).some(hasHung)) continue;
    else if (found.includes('clear')) row.push(iso);
    else if (iso < asOfIso && row.length < CRIMP_DAYS) row = [];
  }
  return row;
}

// What the return is waiting for on a date, as { status, nextIso, flareIso, nextPct }:
//   'waiting'  — a week since the last step isn't up yet
//   'held'     — pain since the last step pushed the next one out to a week after it
//   'log-pain' — nothing but a clear check-in today
// nextPct is where that step takes the ceiling, or null if it brings half-crimp back, or ends the
// return once it is back. Until there were enough pain-free hang days for that, it is
// { status: 'crimp', row }, with how many there are.
// days: Storage.listDays()-shaped entries. Pass every plan's: it is the same finger.
export function progress(state, { days, asOfIso, exitPct }) {
  if (state.crimpAt) {
    const row = painFreeHangDays(state, days, asOfIso);
    if (row.length < CRIMP_DAYS) return { status: 'crimp', row: row.length };
    // Not the same day: the next morning tells how the finger took it.
    const nextIso = addDays(row[CRIMP_DAYS - 1], 1);
    return { status: asOfIso >= nextIso ? 'log-pain' : 'waiting', nextIso, flareIso: null, nextPct: null };
  }
  const since = state.lastRampIso || state.armedAt;
  let flareIso = null;
  for (const [iso, day] of days || []) {
    // Pain on the day the return started is why it started, not a setback in it.
    if (iso <= state.armedAt || iso < since || iso > asOfIso) continue;
    if (iso > (flareIso || '') && checkIn(day) === 'flare') flareIso = iso;
  }
  const next = roundPct(state.ceilingPct + RAMP_PCT);
  const nextPct = next >= exitPct ? null : next;
  // Peak → Taper lowers the band. A ceiling already level with it has nothing left to
  // cap, so there is no week to wait out, only pain to be clear of.
  let nextIso = addDays(flareIso || since, RAMP_DAYS);
  if (!flareIso && state.ceilingPct >= exitPct) nextIso = asOfIso;
  if (asOfIso >= nextIso) return { status: 'log-pain', nextIso, flareIso: null, nextPct };
  return { status: flareIso ? 'held' : 'waiting', nextIso, flareIso, nextPct };
}

// The state after today's check-in: one step up, half-crimp back (`crimpAt`), finished
// (`endedAt`), or unchanged. Silence never moves it up — missing data must not argue for more load.
export function advance(state, { days, asOfIso, exitPct }) {
  const logs = (days || []).filter(([iso]) => iso === asOfIso).map(([, day]) => day), today = logs.map(checkIn);
  if (today.includes('flare')) {
    // A corrected mis-tap: what this day's "clear" check-in brought goes away again.
    const { crimpAt, endedAt, ...rest } = state;
    if (crimpAt >= asOfIso) return rest;
    if (crimpAt) return endedAt === asOfIso ? { ...rest, crimpAt } : state;
    // The day the return starts carries the same date but has no step to undo.
    if (state.lastRampIso !== asOfIso || state.armedAt === asOfIso) return state;
    return { ...rest, ceilingPct: roundPct(state.ceilingPct - RAMP_PCT), lastRampIso: addDays(asOfIso, -RAMP_DAYS) };
  }
  if (state.endedAt || !today.includes('clear')) return state;
  const { status, nextPct } = progress(state, { days, asOfIso, exitPct });
  if (status !== 'log-pain') return state;
  if (state.crimpAt) return { ...state, endedAt: asOfIso };
  // Hangs already done today were open-hand, so that day keeps its page and doesn't count.
  if (nextPct == null) return { ...state, crimpAt: logs.some(hasHung) ? addDays(asOfIso, 1) : asOfIso };
  return { ...state, ceilingPct: nextPct, lastRampIso: asOfIso };
}

// Stopped by hand. From this day on it is no longer armed.
export function stop(state, dateISO) { return { ...state, stoppedAt: dateISO }; }

export const TweakReturn = { arm, flag, unflag, armedOn, ceilingKg, progress, advance, stop };
