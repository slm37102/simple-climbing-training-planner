// Shared mapping of exercise kind/flags → which input fields to show.
// Used by Today (today.js), and by the Log (log.js) for the unit behind a count.
//
// kg     — weighted load (only meaningful for weighted hangs / pull-ups / test 1RMs)
// sets   — number of sets (skip for single-effort or time-based: test, arc, open-climb)
// reps   — repetitions (or minutes for arc/open-climb)
// rpe    — perceived effort
//
// optional: true on an exercise → hide all numeric inputs; show "Done ✓" checkbox only,
//                               unless it is a max test, whose number is the result.
// kind === 'antagonist-block' → no inputs at all (composite item; uses notes).
// kind === 'climbs'           → none of these fields: two grades, kept beside the maxes (climbs.js).
// kind === 'switched-off'     → holds the place of an exercise that is off, because of a
//                               finger-tweak return or an open red flag (ADR-0017) or, for a
//                               max test, a pain check-in (ADR-0025); nothing to log.

import { liftOf } from './max-tests.js';

const NO_INPUT_KINDS = new Set(['antagonist-block', 'mobility', 'skill', 'core', 'switched-off', 'climbs']);
const KG_KINDS       = new Set(['hangboard', 'pullup', 'test']);
// Climbing-kind exercises carry a single concrete prescribedTarget (see
// js/sessions.js) instead of a separate sets+reps pair — one count input,
// labelled by the target's unit (see repsLabel), replaces both.
const NO_SETS_KINDS  = new Set(['arc', 'open-climb', 'test', 'boulder', 'route', 'circuit', 'limit-boulder', 'campus']);

export function inputVisibility(ex) {
  if (!ex) return { kg: false, sets: false, reps: false, rpe: false, optional: false, none: true };
  if (ex.optional && !(ex.kind === 'test' && liftOf(ex))) {
    return { kg: false, sets: false, reps: false, rpe: false, optional: true, none: false };
  }
  if (NO_INPUT_KINDS.has(ex.kind)) {
    return { kg: false, sets: false, reps: false, rpe: false, optional: false, none: true };
  }
  const isGradeTest = ex.kind === 'test' && !liftOf(ex); // the boulder test: its result is a grade, not a number
  return {
    kg:    KG_KINDS.has(ex.kind) && !isGradeTest,
    sets:  !NO_SETS_KINDS.has(ex.kind),
    reps:  ex.kind !== 'test', // one hang, one rep
    rpe:   true,
    optional: false,
    none: false,
  };
}

export function repsLabel(ex) {
  if (ex?.prescribedTarget?.unit) return ex.prescribedTarget.unit;
  return (ex?.kind === 'arc' || ex?.kind === 'open-climb') ? 'min' : 'reps';
}

// KG-B13: prescribedTarget.unit is always stored plural ('goes', 'problems', …);
// singularize for display when the value is exactly 1 so a cut-down taper
// target reads "1 go" instead of "1 goes". Regular units just drop the
// trailing 's'; 'goes' is the one irregular case in the catalog.
const IRREGULAR_SINGULAR_UNITS = { goes: 'go' };

export function unitLabel(value, unit) {
  if (!unit) return unit;
  if (value !== 1) return unit;
  return IRREGULAR_SINGULAR_UNITS[unit] || (unit.endsWith('s') ? unit.slice(0, -1) : unit);
}

// Per-kind default execution cues (gym-ready spec: docs/specs/gym-ready-prescription-format-spec.md
// §4 — hybrid how-to). A session can override with its own `ex.howto` string for
// phase-specific nuance; this map covers what's true of the kind in any phase. There is
// none for 'boulder': flash problems, mileage and projecting have nothing in common.
const HOWTO_BY_KIND = {
  route: 'Make every go count. Rest fully before the next one.',
  circuit: 'Complete each set back-to-back as prescribed. Rest fully between sets.',
  arc: 'Climb continuously, never stopping. Hold a mild, sustainable pump — never a deep pump.',
  'open-climb': 'Easy mileage. Move well, don\'t push grade.',
  'limit-boulder': 'One quality go per attempt. Rest fully between attempts. Stop the session when power output drops.',
  campus: 'Big rungs, controlled ladders. Stop when you slow down. Skip entirely on any finger tweak.', // ADR-0001: basic ladders only
};

export function howto(ex) {
  if (!ex) return '';
  return ex.howto ?? HOWTO_BY_KIND[ex.kind] ?? '';
}

// Effort (RPE) goes from 1 to 10. Anything else is a slip, like 85 typed for 8.5.
export function isEffort(rpe) {
  return rpe >= 1 && rpe <= 10;
}

// The loads are shares of bodyweight plus added kilos. Half a number, like the 7 of 70, would make the
// hangs about 11 kg heavier. And a browser in English leaves out the comma of 71,5, which makes it 715.
export function isBodyweight(kg) {
  return Number.isFinite(kg) && kg >= 30 && kg <= 200;
}

// What was done, for everything that counts it. An effort score speaks about the grey numbers beside
// it too: the kilos, sets and reps that the page showed (ADR-0023). They stay marked as not typed.
export function doneAs(ex) {
  const { actual, suggestedKg: kg, prescribedSets: sets, prescribedReps: reps } = ex || {};
  return kg == null || !isEffort(actual?.rpe) ? actual : { ...actual, kg: actual.kg ?? kg, sets: actual.sets ?? sets, reps: actual.reps ?? reps };
}

// Is this exercise off, because of a finger-tweak return (ADR-0017) or pain (ADR-0025)?
export function isOff(ex) {
  return ex?.kind === 'switched-off';
}

// Has the athlete entered anything on this stored exercise? Looser than actualHasResult
// on purpose (a note counts): a false here lets a save replace the exercise, and lets
// program.js give the day another session (ADR-0025). It goes by the values: a drill or a
// "Done" that was taken back leaves its key behind.
export function hasEntry(ex) {
  return !!ex?.notes || Object.values(ex?.actual || {}).some(v => v != null && v !== false && v !== '');
}

// A day where "Belayer today?" was answered (ADR-0027) or a signal was dismissed (ADR-0014)
// and nothing else was saved: whatever is logged on a page is stored with a status or a
// session id (a record from an old version may have only its results). So the Log, Profile's
// day count and the missed-session check skip it.
export function isAnswerOnly(day) {
  return !!day && !day.status && !day.sessionId && !wasTrained(day);
}

// Is there work on this day? Results are matched to exercises by position, so from then on
// the day has to keep the session it was logged with. "Completed" counts without results:
// the athlete did what was on the screen.
export function wasTrained(day) {
  return day?.status === 'completed' || !!day?.exercises?.some(hasEntry);
}

// The same, but Thursday's hangs alone don't count: every version of that session opens with the
// same ones (ADR-0026), and they are often logged before the belayer turns up (ADR-0027).
export function wasTrainedPastHangs(day) {
  return day?.status === 'completed' || !!day?.exercises?.some(ex => ex.kind !== 'hangboard' && hasEntry(ex));
}

// Does "completed" stand for every exercise of that day? Not on the retest after a goal: saving one
// result marks that day, and the other lift can still be without one (ADR-0012).
export function isAllDone(day) {
  return day?.status === 'completed' && day.sessionId !== 'post-goal-retest';
}

// Was this exercise done that day? A session marked completed counts without numbers.
// A note alone does not: it may well say "skipped".
export function wasDone(day, ex) {
  return isAllDone(day) || !!actualHasResult(ex?.actual);
}

// The same, where silence must not pass for training: on a completed day an exercise may have been skipped
// if it or the session has a note, or if only others have numbers. A finger-tweak return ends by this (ADR-0017).
export function wasSurelyDone(day, ex) {
  return !!actualHasResult(ex?.actual) || (day?.status === 'completed' && !ex.notes && !day.sessionNotes && !day.exercises.some(other => hasNumber(other.actual)));
}

// Does the day count as a session done, for every count (IB-101)? Marked completed, or
// a result on some exercise. A check-in or a note alone is not a session.
export function isSessionDone(day) {
  return day?.status === 'completed' || !!day?.exercises?.some(ex => actualHasResult(ex?.actual));
}

// Did the athlete log a number? Every session has a field for one, except the light day.
export function hasNumber(actual) {
  return [actual?.kg, actual?.sets, actual?.reps, actual?.rpe].some(v => v != null);
}

// Returns true when an actual object has at least one logged value.
export function actualHasResult(actual) {
  if (!actual || typeof actual !== 'object') return false;
  return hasNumber(actual) || actual.done === true ||
    (typeof actual.raw === 'string' && actual.raw.trim());
}
