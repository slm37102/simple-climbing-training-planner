// What changes a session after it was built: recovery and taper weeks, the Base ramp, the check-in, the
// finger-density guard, strength tests, a finger-tweak return. PRESCRIPTION_PASSES is the list in the
// order they run, and finishSession is the one way out.

import { addDays } from './dates.js';
import { drillOfWeek } from './drills.js';
import { armedOn, checkedOn, checkIn, flaggedOn } from './tweak-return.js';
import { isSoreOn } from './monitoring.js';
import { actualHasResult, hasNumber, wasDone, wasTrained, isOff } from './exercise-inputs.js';
import { liftOf, lastTested, TEST_FRESH_DAYS } from './max-tests.js';
import { Loads } from './loads.js';
import { buildPhasePattern, hardPhasePos, Cycle } from './cycle.js';
import {
  REPEATER_SETS_TWO_GRIPS, BASE_REPEATERS, HANGBOARD, THURSDAY_HANG_LABEL, isThursdayHang, CORE_PROGRESS,
  STYLE_OPPOSITES, attachStyleNote, buildMonHangboard, SIXTY_SIXTY_EXERCISE, UNTIL_YOU_FALL, doneOf,
  buildThuMain, withThursdayHang, HANG_TEST_WITH_MARGIN, PULLUP_TEST_WITH_MARGIN, optionalTest, CLIMBS,
  LIGHT_DAY
} from './sessions.js';

// ============== Deload volume cut (Lattice-style) ==============
// Lattice's published deload rule: "drop volume 40–60%, keep intensity."
// We keep 60% of the sets, rounded down but at least one (5 → 3, 3 → 1), and as
// much of a climbing target. The exercise's text says so (noteCut).
// Intensity (kg %) is NOT scaled — see docs/adr/0003-deload-as-volume-cut.md.
const DELOAD_VOLUME_MULTIPLIER = 0.6; // keep 60% of sets

// Gym-ready spec (docs/specs/gym-ready-prescription-format-spec.md §5): scale a
// climbing-kind exercise's concrete prescribedTarget the same way prescribedSets
// is cut, producing a real integer instead of a vague "drop ~40%" note. Count
// units floor to a whole number (min 1); minutes ('min', 'min per set') round to
// the nearest 5. mult defaults to the deload cut but is parameterized so ADR-0015's
// readiness "Lighter" scaling (×0.85) can reuse the same downward rounding
// convention.
function scaleTarget(target, mult = DELOAD_VOLUME_MULTIPLIER) {
  if (!target) return target;
  if (target.unit.startsWith('min')) {
    const scaled = Math.max(5, Math.round((target.value * mult) / 5) * 5);
    return { value: scaled, unit: target.unit };
  }
  return { value: Math.max(1, Math.floor(target.value * mult)), unit: target.unit };
}

function applyDeloadVolume(session) {
  if (!session?.exercises) return session;
  const out = { ...session, exercises: session.exercises.map(applyDeloadToExercise) };
  out.deloadNote = 'Deload week — volume cut ~40%, intensity held.';
  return out;
}

function applyDeloadToExercise(ex) {
  if (!ex) return ex;
  const next = noteCut(cutExerciseVolume(ex), 'Deload');
  if (next.sets) next.sets += ` · Deload: ${next.prescribedSets} instead of ${ex.prescribedSets}`;
  return next;
}

// Core and the press block have their sets in a text, which can't be scaled, so the text says it.
// An exercise with a target shows the cut number instead.
function noteCut(ex, week) {
  const note = text => `${text} · ${week}: drop ~40% volume`;
  if (ex.items) return { ...ex, items: ex.items.map(item => ({ ...item, prescribed: note(item.prescribed) })) };
  return ex.prescribed && !ex.prescribedTarget ? { ...ex, prescribed: note(ex.prescribed) } : ex;
}

// ============== Base aerobic volume ramp (ADR-0009) ==============
// Verified base-phase shape (research § Base): ramp volume across the hard
// weeks of an aerobic mesocycle, then a recovery microcycle halves it. The
// existing deload cut IS that recovery step, so the ramp applies only to hard
// Base weeks (not deload, retest or forced-cut) and always scales the unramped
// template.
const BASE_RAMP_PER_WEEK = 0.10;
const BASE_RAMP_CAP = 1.30;

// Upward counterpart of scaleTarget: counts round to nearest whole (min 1),
// minutes round to the nearest 5.
function scaleTargetUp(target, mult) {
  if (!target) return target;
  if (target.unit.startsWith('min')) {
    return { value: Math.max(5, Math.round((target.value * mult) / 5) * 5), unit: target.unit };
  }
  return { value: Math.max(1, Math.round(target.value * mult)), unit: target.unit };
}

function applyBaseVolumeRamp(session, pos, overrides) {
  if (!session?.exercises || pos == null || pos <= 1) return session;
  // Aerobic sessions only (route pyramid, ARC, and — since KG-B12 closed —
  // the Base boulder-Saturday flash pyramid). Anaerobic Base sessions are
  // deliberately excluded; the energySystem gate picks up KG-B12's flash
  // pyramid automatically since it's labelled 'Aerobic capacity'.
  if (!/^aerobic/i.test(session.energySystem || '')) return session;
  const mult = Math.min(BASE_RAMP_CAP, 1 + BASE_RAMP_PER_WEEK * (pos - 1));
  if (mult <= 1) return session;
  // With a sore finger the volume waits like the loads do (ADR-0014).
  const sore = overrides?.sore;
  if (sore) return { ...session, rampNote: `Base hard week ${pos}, but no more volume than in the first: ${overrides.checkedToday ? 'your finger was checked today.' : sore === 'sore' ? 'your check-in was with pain.' : NO_ANSWER}` };
  const out = {
    ...session,
    exercises: session.exercises.map(ex => {
      if (!ex || ex.optional || !ex.prescribedTarget) return ex;
      // rampedFrom, not originalTarget — the views render originalTarget as a
      // struck-through "Reduced target"; a ramp is the opposite direction.
      return { ...ex, rampedFrom: ex.prescribedTarget, prescribedTarget: scaleTargetUp(ex.prescribedTarget, mult) };
    })
  };
  // No percentage: the rounded targets don't have the same one. "Planned", because a Lighter day can end up below.
  out.rampNote = `Base hard week ${pos} — more aerobic volume planned than in the first.`;
  return out;
}

// The "cut volume, hold intensity" lever, shared by the deload cut (ADR-0003), the taper
// cut (ADR-0007) and the finger-density guard (ADR-0016).
function cutExerciseVolume(ex) {
  if (!ex) return ex;
  const next = { ...ex };
  if (typeof next.prescribedSets === 'number' && next.prescribedSets > 1) {
    next.prescribedSets = Math.max(1, Math.floor(next.prescribedSets * DELOAD_VOLUME_MULTIPLIER));
  }
  if (next.prescribedTarget) {
    next.originalTarget = next.prescribedTarget;
    next.prescribedTarget = scaleTarget(next.prescribedTarget);
  }
  if (next.prescribed) next.prescribed = next.prescribed.replace(CORE_PROGRESS, '');
  return next;
}

// ADR-0007: the taper is a step volume cut with intensity held — the same
// mechanics as a deload week, but labelled as the taper so the athlete knows
// this is sharpening, not recovery. Loads stay near peak (see HANGBOARD.taper).
function applyTaperVolume(session) {
  if (!session?.exercises) return session;
  const out = { ...session, exercises: session.exercises.map(ex => noteCut(cutExerciseVolume(ex), 'Taper')) };
  out.taperNote = 'Taper — volume cut, intensity held. Short, crisp, stop fresh.';
  return out;
}

// ============== Readiness gating for climbing sessions (ADR-0015) ==============
// Extends the readiness signal (already modulating hangboard/pullup kg via
// Loads.resolveEffective) to climbing (non-kg) kinds, which previously got
// zero same-day modulation despite carrying the highest injury/overreach
// exposure. Downward-only, matching ADR-0009's asymmetric posture (Push is a
// no-op for climbing here — controlled upward progression already belongs
// to the kg-side progression engine). Both constants are app conventions,
// unvalidated (KG-C7 posture) — they inherit the readiness multiplier's
// existing convention status rather than adding new ones.
const READINESS_LIGHTER_MULTIPLIER = 0.85;
const READINESS_RPE_CAP = 8.5;
const READINESS_RPE_CAP_NOTE = 'today: stay ≤8.5, stop at first quality drop';
const CLIMBING_KINDS = new Set(['boulder', 'route', 'circuit', 'arc', 'open-climb', 'limit-boulder', 'campus']);

// Scales climbing-kind prescribedTarget ×0.85 (deload's rounding rules) and
// caps the rpeRange of any climbing exercise at 8.5, with a note —
// campus/limit-boulder are the kinds this actually catches (their sport-
// climbing-kind siblings don't run that hot outside Peak/PE work). Hangboard/
// pullup are untouched here; their readiness modulation is already the
// existing kg-side readinessMultiplier in Loads.resolveEffective.
//
// Volume is cut once (ADR-0015 addendum 2026-08-05): a target some volume cut has
// already lowered carries originalTarget and is left alone, because both cuts
// round down (limit boulders went 4 → 2 → 1). The Base ramp stamps rampedFrom,
// which is not a cut, so a ramped target still scales.
function applyReadinessLighter(session) {
  if (!session?.exercises) return session;
  return {
    ...session,
    exercises: session.exercises.map(ex => {
      if (!ex || !CLIMBING_KINDS.has(ex.kind)) return ex;
      const next = { ...ex };
      if (next.prescribedTarget && !next.originalTarget) {
        next.readinessScaledFrom = next.prescribedTarget;
        next.prescribedTarget = scaleTarget(next.prescribedTarget, READINESS_LIGHTER_MULTIPLIER);
      }
      if (Array.isArray(next.rpeRange) && next.rpeRange[1] > READINESS_RPE_CAP) {
        next.rpeRange = next.rpeRange.map(rpe => Math.min(rpe, READINESS_RPE_CAP));
        next.readinessCapNote = READINESS_RPE_CAP_NOTE;
        next.howto = next.howto?.replace(UNTIL_YOU_FALL, '');
      }
      return next;
    })
  };
}

// The note names only what a low check-in changes on this page: a Monday has loads and mostly no climbing,
// a Saturday the other way round, and a max test is never scaled.
function withLighterNote(session, { restOffered }, benchmarks) {
  const some = test => session.exercises.some(test);
  // Without a saved max there is no suggested load (ADR-0013).
  const isLoaded = ex => ex.loadPctRange || ex.pctRange, isSuggested = ex => isLoaded(ex) && (!benchmarks || !!Loads.prescribeLoadKg(ex, benchmarks));
  const scaled = [
    some(isSuggested) && 'suggested loads',
    some(ex => ex.readinessScaledFrom) && 'climbing targets'
  ].filter(Boolean).join(' and ');
  const changes = [
    scaled && `${scaled} ×0.85`,
    some(isLoaded) && !some(isSuggested) && 'loads lighter than usual',
    some(ex => ex.readinessCapNote) && 'no climbing above RPE 8.5'
  ].filter(Boolean).join(', ') || (some(ex => ex.originalTarget) && 'the volume is cut already, so nothing more changes');
  return changes ? { ...session, readinessNote: lighterNote(restOffered, changes) } : session;
}

// Asked to rest, the page has no loads until the planned session is kept.
const lighterNote = (restOffered, changes) => `Readiness: ${restOffered ? 'rest suggested. If you train anyway:' : 'lighter —'} ${changes}.`;

// The single adopted substitution: Peak-Thursday sport-flavor 30/30 lactic
// (RPE 9.5–10) swaps to the 60/60 threshold template on a Lighter day —
// phase-clean by ADR-0006's own taxonomy (band-1 is legal wherever band-2
// is), and it reuses an already-designed session rather than inventing
// content. The shared SIXTY_SIXTY_EXERCISE constant (ADR-0010) means this
// is byte-identical to whatever Build would prescribe that week.
function lacticSwapped(session, env) {
  const logged = env.overrides?.logged;
  return session.sessionId === 'thu-3030-lactic'
    && (logged ? logged[0]?.name === SIXTY_SIXTY_EXERCISE.name : isLighter(env));
}

function applyPeakLacticSwap(session, { restOffered, readinessLabel }) {
  // Once logged they stay, whatever the check-in says next.
  const isLighterNow = isLighter({ overrides: { readinessLabel } }), instead = '60/60 threshold intervals instead of the 30/30';
  const swapped = {
    sessionId: session.sessionId,
    label: '60/60 threshold intervals (instead of 30/30)',
    energySystem: 'Aerobic power',
    exercises: [SIXTY_SIXTY_EXERCISE],
    readinessNote: isLighterNow ? lighterNote(restOffered, instead) : `${instead}, because you logged them.`
  };
  // A cut was made on the 30/30 that is gone now, so make it here: an accepted early cut
  // (ADR-0014), or the recovery week that an 8-week trip or project cycle has in Peak (ADR-0024).
  return session.deloadNote ? { ...applyDeloadVolume(swapped), deloadNote: session.deloadNote } : swapped;
}

// ============== Weekly finger-density guard (ADR-0016) ==============
// ADR-0006 wrote itself a "≥72h between high-intensity power sessions"
// guardrail that no code ever checked. On the fixed Mon/Thu/Sat skeleton
// ≥72h between THREE hard days is arithmetically impossible — Mon→Thu is 72h,
// but Thu→Sat and Sat→Mon are both 48h — so the rule was structurally
// unmeetable and silently ignored rather than reconciled.
//
// Saturday is the unique slot whose gaps are 48h on BOTH sides, so it is the
// one that gives: when Saturday would be the week's THIRD near-maximal finger
// day, cut its VOLUME and hold its intensity. The enforced invariant is about
// FULL-VOLUME exposure, not RPE count — Saturday stays a high-RPE day, but
// only Mon + Thu (a real 72h apart) carry full-volume maximal work. ADR-0006's
// literal "≥72h between all high-intensity sessions" is unsatisfiable on this
// skeleton and is therefore REPLACED by that rule, not met.
//
// Volume-not-intensity is deliberate and matches ADR-0003/0007: the athlete
// keeps the max-recruitment / goal-simulation stimulus (which needs the high
// RPE) at a lower cumulative finger load. In Peak that is also textbook
// peaking — fewer, higher-quality goes rather than a softer session.
//
// Detection reads the actually-built sessions rather than a hardcoded list of
// week shapes, so it keeps working if a template's RPE, flavor split or
// sessionId later changes (same reasoning as KG-A10's phase/flavor/slot gate).
const NEAR_MAX_RPE = 9;
const NEAR_MAX_KINDS = new Set(['hangboard', 'limit-boulder', 'campus', 'boulder', 'route', 'circuit']);
const MAX_NEAR_MAX_DAYS_PER_WEEK = 2;

function isNearMaxDay(session) {
  return !!session?.exercises?.some(ex => ex
    && NEAR_MAX_KINDS.has(ex.kind)
    && Array.isArray(ex.rpeRange) && ex.rpeRange[1] >= NEAR_MAX_RPE);
}

// How many of this week's three main days are near-maximal, given the Saturday
// session under evaluation. Mon/Thu are rebuilt from the same env the pipeline
// already resolved — these are plain builders, not prescribeForContext, so
// there is no pipeline recursion. Deload is passed as false by construction:
// the guard's own firing condition excludes deload weeks.
function weekNearMaxDays(env, satSession) {
  const mon = buildMonHangboard(env.phase, false, env.focus);
  const thu = withThursdayHang(buildThuMain(env.phase, env.thuFlavor, false, env.weeksLeft, env.ctx.peakType), env);
  return [mon, thu, satSession].filter(isNearMaxDay).length;
}

function applyDensityGuard(session, isTweakReturn) {
  if (!session?.exercises) return session;
  const out = { ...session, exercises: session.exercises.map(cutExerciseVolume) };
  // In a finger-tweak return neither of the two is at full volume: Thursday's hangs are off, and Monday's have a cap.
  out.densityNote = `The plan's third hard finger day this week — volume cut, intensity held${isTweakReturn ? '' : ', so only Mon/Thu (72h apart) carry full-volume maximal work'}.`;
  return out;
}

// ============== Start-of-cycle strength test (ADR-0025) ==============
// Week 1's Monday measures both maxes, so a cycle's loads start from what the athlete can
// hold now, not from last cycle's numbers or a guess typed into the wizard. It replaces
// the hangs and pull-ups of an ordinary Base Monday and leaves the core and S&C work.
//
// One test between cycles, not two: a lift tested in the two weeks before that Monday
// (the post-goal retest, usually) is still fresh and is not tested again.

// Was this Monday, Thursday or Saturday swapped for a light day (ADR-0015)? Not if there are
// numbers on it: the app used to store the swap over a session that was already logged.
export const wasLightDay = day => day?.sessionId === 'readiness-rest-swap' && !(day.exercises || []).some(ex => hasNumber(ex?.actual));
// The lift that this exercise tests, on or off, or null. "Weighted pull-ups — off" is no test.
const testLift = ex => (ex?.kind === 'test' || isOff(ex) ? liftOf({ ...ex, kind: 'test' }) : null);
// The tests of the page this day was logged on. Every other Monday ends with the S&C block, and what
// comes after that was logged on another device, in another session (ADR-0029). The retest after a goal
// has only the two tests, and with both off it was none.
const testsOn = day => {
  const list = day?.exercises || [];
  if (list.every(isOff)) return [];
  const end = list.findIndex(ex => ex?.kind === 'antagonist-block');
  return list.slice(0, end < 0 ? list.length : end).map(testLift).filter(Boolean);
};

// Is a finger or elbow sore on that day? 'sore' by its own check-in, or because of a red flag that still has to
// be checked, or was checked that day (ADR-0017). 'unanswered' if it has none and was sore before: the loads
// wait for an answer, too (ADR-0014). Ahead of today the plan counts.
export function sorenessOn(dateISO, { plan, benchmarks, todayISO }) {
  const own = checkIn(plan?.days?.[dateISO]);
  if (own === 'flare' || flaggedOn(benchmarks, dateISO) || checkedOn(benchmarks, dateISO)) return 'sore';
  return !own && todayISO && dateISO <= todayISO && wasSoreBefore(dateISO, { plan, benchmarks }) ? 'unanswered' : null;
}
// Was the last answer before that day with pain, and no max hang tested since?
function wasSoreBefore(dateISO, { plan, benchmarks }) {
  const before = Object.entries(plan?.days || {}).filter(([iso]) => iso < dateISO).sort(([a], [b]) => a.localeCompare(b));
  return isSoreOn(before, dateISO, lastTested(benchmarks, 'maxHang20mm', dateISO));
}

// What this Monday tests: 'full' (both lifts), 'hang' (the pull-up is optional), 'pullup', or null
// for an ordinary Monday. 'sore' and 'unanswered' are ordinary Mondays too, but would have been a test.
// todayISO is the real date. Without it the answer is the plan as scheduled, which has
// the test in week 1 and nowhere else.
export function cycleTestFor({ plan, start, ctx, benchmarks, dateISO, todayISO, tweakReturn, lastTest }) {
  if (ctx?.slot !== 'mon-main' || ctx.weekIdx > 2) return null;

  // Two weeks before the cycle, not before this Monday: week 2 must not ask for a test
  // that week 1 didn't need. Counted up to the day before, so saving a result does not
  // swap the page under it.
  const first = ctx.weekIdx === 2 ? plan.days?.[start] : null;
  const lifts = (first?.exercises || []).filter(ex => liftOf(ex) || testLift(ex)), tests = lifts.filter(testLift);
  const wasTested = lift => tests.some(ex => testLift(ex) === lift && !isOff(ex) && wasDone(first, ex));
  const fresh = lift => wasTested(lift)
    || (lastTested(benchmarks, lift, addDays(dateISO, -1)) ?? '') >= addDays(start, -TEST_FRESH_DAYS);
  const isToday = lift => lastTest[lift] === dateISO; // in another plan (IB-295)
  const withHang = fresh('pullup1RM') && !isToday('pullup1RM') ? 'hang' : 'full'; // the same exercises in the same places

  // Logged work is matched to the session by position, so a day with something on it
  // stays what it was logged as, whatever has been tested or started since.
  const day = plan.days?.[dateISO], trained = wasTrained(day), logged = trained ? testsOn(day) : [];
  if (logged.includes('maxHang20mm') || (trained && day.sessionId === 'mon-cycle-test')) return withHang;
  if (logged.includes('pullup1RM')) return 'pullup';

  if (tweakReturn) return null; // it is a max hang (ADR-0017)
  if (testedLastMonday(plan, dateISO, 'mon-cycle-test')) return null;
  // The end-of-Base retest is next Monday and measures the same two lifts.
  if (buildPhasePattern(ctx.cycleWeeks, ctx.peakType)[ctx.weekIdx].retest) return null;

  // Week 2 only takes over a test that week 1 did not get: a missed, swapped or sore
  // Monday, one where only the other work was done, or a start that was already in the
  // past, which is routine for a plan worked back from a comp date. It stops there, so not
  // logging can never mean a max test every week.
  if (ctx.weekIdx === 2) {
    if (!todayISO || todayISO <= start) return null;
    // Pain and a light day only put off what was not tested by then, and what was off when the
    // day was completed was not. Pain on the days before did, too, if that Monday has no test on
    // it: an answer without pain can come after the session. But a finger-tweak return is its own
    // reason for that. Otherwise a test page is done with one of its two tests, and an ordinary
    // Monday with either lift.
    const completed = first?.status === 'completed';
    const hadToWait = !tests.length && !armedOn(benchmarks, start) && wasSoreBefore(start, { plan, benchmarks });
    const isPutOff = sorenessOn(start, { plan, benchmarks, todayISO }) === 'sore' || hadToWait || wasLightDay(first) || (completed && tests.some(isOff));
    // A cycle can be given a start inside the one before, whose taper Monday that day was then (IB-296).
    const isOfLastCycle = first?.week > 1;
    if (!isPutOff && !isOfLastCycle && (completed || (tests.length ? tests : lifts).some(ex => wasDone(first, ex)))) return null;
  }

  const isDue = lift => !fresh(lift) && !isToday(lift);
  const due = isDue('maxHang20mm') ? withHang : isDue('pullup1RM') ? 'pullup' : null;
  // On a sore finger or elbow the usual Monday holds its loads. A max test would not.
  return (due && sorenessOn(dateISO, { plan, benchmarks, todayISO })) || (trained ? null : due);
}

// Why the retest is off on the Monday of a retest week, or null if it is on. Off means
// the usual Monday of a recovery week.
//   'done'   — it was already done the Monday before (ADR-0028), or both lifts were tested less
//              than two weeks ago
//   'sore', 'unanswered' — pain, as for the test that opens a cycle: a max test is the
//              opposite of holding the load (ADR-0025)
//   'logged' — the day already holds work from a usual Monday
export function retestOff({ plan, ctx, dateISO, benchmarks, todayISO, lastTest }) {
  if (!ctx?.retest || ctx.slot !== 'mon-main') return null;
  // Logged work is matched to the session by position, so a day with something on it
  // stays what it was logged as.
  const day = plan?.days?.[dateISO], trained = wasTrained(day);
  if (trained && (day.sessionId === 'mon-retest' || testsOn(day).length)) return null;
  if (testedLastMonday(plan, dateISO, 'mon-retest') || (lastTest.maxHang20mm && lastTest.pullup1RM)) return 'done';
  return sorenessOn(dateISO, { plan, benchmarks, todayISO }) || (trained ? 'logged' : null);
}

// Is it the light Base Monday then, whatever phase the week is in? With pain it is: the retest of an
// 8-week trip or project plan is in Peak (ADR-0024), whose own Monday goes close to the limit
// (ADR-0025). Hangs that were done decide first, and a light page with something logged stays.
export function isLightRetestMonday(ctx, overrides) {
  if (!ctx.retest) return false;
  const hang = doneOf(overrides, 'hangboard');
  return hang ? hang.name !== HANGBOARD.peak.name
    : !!overrides?.sore || overrides?.logged?.[0]?.name === BASE_REPEATERS.name;
}

// A plan worked back from a comp date can have moved a week since its last test Monday
// (ADR-0028), and then that Monday comes round again. Was this test done the Monday before?
// Read off the logged day: a result counts even if it was never saved as a benchmark.
function testedLastMonday(plan, dateISO, sessionId) {
  const day = plan?.days?.[addDays(dateISO, -7)];
  return !!Cycle.goalDateOf(plan?.settings) && day?.sessionId === sessionId
    && (day.exercises || []).some(ex => liftOf(ex) && wasDone(day, ex));
}

// Holds the place of an exercise that is off, because results are matched by position.
const switchedOff = (name, prescribed) => ({ kind: 'switched-off', name: `${name} — off`, prescribed });

// The retest after the goal is on offer for a week, but a lift is tested once: another max hang on the next
// day only costs the fingers (IB-199). lastTest: { lift: the day it was tested since the goal, or in the two weeks
// before this cycle or this retest }, without one that was tested on this very page, or whose max was taken out in Profile.
// hasTestField(day, lift): is there still a field on that day to correct the result in?
export function applyRetested(session, { lastTest, logged, hasTestField }) {
  const exercises = session.exercises.map(ex => {
    const lift = liftOf(ex), day = lastTest?.[lift], isTest = ex.kind === 'test';
    // A test also has its result under another name, like the optional one's.
    const isSame = done => (isTest ? liftOf(done) === lift : done.name === ex.name);
    if (!day || logged?.some(done => isSame(done) && actualHasResult(done.actual))) return ex;
    const why = isTest ? `Already tested on ${new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}`
      : `Off today: your ${lift === 'pullup1RM' ? 'pull-up' : 'max hang'} is already tested`;
    return switchedOff(ex.name, `${why}. To correct the result, ${hasTestField?.(day, lift) ? 'open that day' : 'change your max in Profile'}`);
  });
  return { ...session, exercises };
}

// A lift that was tested that day in another plan is done for the day, whatever this page has for it (IB-295).
function applyTestedToday(session, overrides) {
  const out = applyRetested(session, { ...overrides, lastTest: overrides.testedToday });
  return { ...out, label: labelWithoutOff(out) };
}

// "Max hangs + Limit Bouldering", or "Hangboard (build) + S&C", would promise what the session no longer has.
function labelWithoutOff({ label, exercises }) {
  const has = kind => exercises.some(ex => ex.kind === kind);
  if (!has('campus')) label = label.replace(' + Campus', '');
  if (has('hangboard')) return label;
  return label.replace(THURSDAY_HANG_LABEL, '').replace(/^Hangboard (\(\w+\) \+ )(.)/, (_, phase, next) => (has('pullup') ? `Pull-ups ${phase}${next}` : next.toUpperCase()));
}

// Pain that a test itself brought on is often logged before its result, and takes the fields away.
const ALREADY_DONE = 'Already done? Clear the pain check-in (0, no tick), enter the result, then log the pain again.';
const NO_ANSWER = 'the last pain check-in before this day was with pain, and this day has none yet.';
const ANSWER_FIRST = 'Answer the pain question first. With 0–2 and no tick, you can test.';
// Why a test is off on a sore day.
const whyNoTest = ({ checkedToday }) => (checkedToday ? 'because your finger has only just been checked' : 'because of your pain check-in');

// Was it done, going by what is stored of it? What was marked as completed counts, except what was
// already off by that time.
const isDoneOn = ({ completed }, stored) => (completed ? !isOff(stored) : actualHasResult(stored?.actual));

// Pain on a test page that has to stay: something is logged on it, or it is the one after a goal.
// The tests without a result go off then (ADR-0025).
export function applySoreDay(session, overrides) {
  const goesOff = (ex, i) => ex.kind === 'test' && !isDoneOn(overrides, overrides.logged?.[i]);
  if (!session.exercises.some(goesOff)) return session;
  const isSore = overrides.sore === 'sore', why = whyNoTest(overrides);
  return {
    ...session,
    exercises: session.exercises.map((ex, i) => (goesOff(ex, i) ? switchedOff(ex.name, isSore ? `Off today, ${why}` : 'Off until the pain question is answered') : ex)),
    testNote: `The max tests without a result are off${isSore ? ` today, ${why}.${overrides.checkedToday ? '' : ` ${ALREADY_DONE}`}` : `: ${NO_ANSWER} ${ANSWER_FIRST}`}`
  };
}

const PULLUPS_ONLY = 'pull-ups only, because you tested your max hang recently. Log your max';

function applyCycleTest(session, overrides) {
  const { cycleTest: which, logged, tweakReturn, checkedToday, lastTest, hasTestField } = overrides;
  if (which === 'sore' || which === 'unanswered') {
    // Once something is logged the day stays the usual Monday, so no test comes back. During a
    // finger-tweak return the hang test doesn't either.
    const [why, how] = which === 'sore'
      ? [`today, ${whyNoTest(overrides)}.`, checkedToday ? '' : tweakReturn ? ALREADY_DONE.replace('Already', 'Pull-up test already') : ALREADY_DONE]
      : [`yet: ${NO_ANSWER}`, tweakReturn ? ANSWER_FIRST.replace('test.', 'test your pull-up.') : ANSWER_FIRST];
    return { ...session, testNote: `No strength test ${why}${logged || !how ? '' : ` ${how}`}` };
  }
  const flags = { isRetest: true, cycleStart: true };
  if (which === 'pullup') {
    // The hangs keep their session id and places, so their loads carry on as usual.
    return {
      ...session, ...flags,
      label: session.label.replace('S&C', 'pull-up test'),
      exercises: [...session.exercises.map(ex => ex.kind === 'pullup' ? { ...PULLUP_TEST_WITH_MARGIN } : ex), { ...CLIMBS }],
      testNote: `Strength test: ${PULLUPS_ONLY}, then tap "Save as Benchmark" to set this cycle's pull-up loads.`
    };
  }
  const isHangOnly = which === 'hang';
  // What was logged keeps its place, so a hang that was tested recently keeps its own, too, but is off.
  const page = applyRetested({
    ...session, ...flags,
    sessionId: 'mon-cycle-test',
    label: 'Strength test + S&C',
    energySystem: 'Test',
    exercises: [{ ...HANG_TEST_WITH_MARGIN }, isHangOnly ? optionalTest(PULLUP_TEST_WITH_MARGIN) : { ...PULLUP_TEST_WITH_MARGIN }, ...session.exercises.filter(ex => !liftOf(ex)), { ...CLIMBS }]
  }, { lastTest: isHangOnly ? { maxHang20mm: lastTest?.maxHang20mm } : lastTest, logged, hasTestField });
  const [hangOff, pullupOff] = page.exercises.map(isOff);
  // During a finger-tweak return there is no hang test either.
  if (pullupOff && (hangOff || tweakReturn)) return { ...page, testNote: `${hangOff ? 'Both maxes are' : 'Your pull-up is'} already tested, so today is only the rest of the session.` };
  return {
    ...page,
    testNote: `Strength test: ${hangOff ? PULLUPS_ONLY : `log your ${isHangOnly || pullupOff ? 'max hang' : 'maxes'}`}, then tap "Save as Benchmark" to set this cycle's loads. ${isHangOnly ? 'The pull-up is optional, because you tested your pull-up recently. ' : ''}Check your bodyweight in Profile first.`
  };
}

// ============== A dynamic problem instead of campus (ADR-0001 addendum) ==============
// A bouldering plan builds up to campus on Build Mondays and has it in both Peak weeks. In the other
// plans it came about once a cycle, without a build-up: too little to train power, but a load on the
// fingers. They start a limit-bouldering Thursday with a dynamic problem instead. An app convention,
// unvalidated.
const DYNAMIC_PROBLEM = 'make the first one dynamic, on big holds with a good landing';
// A Peak Thursday from before that keeps campus, because results are matched by index.
const hadCampus = logged => !!logged?.some(ex => /^Campus board/.test(ex.name));

// Was the last pain answer in the week up to that day a sore one? Without an answer of its own the day
// counts as sore then: the page opens before the check-in.
export function hadPainLately(plan, dateISO) {
  const last = Object.keys(plan?.days ?? {}).filter(iso => iso <= dateISO && iso >= addDays(dateISO, -7) && checkIn(plan.days[iso])).sort().at(-1);
  return !!last && checkIn(plan.days[last]) === 'flare';
}

function applyDynamicProblem(session, env) {
  const { sore, painLately, tweakReturn, forceVolumeCut } = env.overrides ?? {};
  // Catching a hold is a jolt for the finger. And a day with less volume may have only one sequence.
  const isDynamic = !(sore || painLately || tweakReturn || env.deload || forceVolumeCut || isLighter(env));
  return {
    ...session,
    sessionId: session.sessionId.replace('-campus', '-peak'),
    label: session.label.replace(' + Campus', ''),
    exercises: session.exercises.filter(ex => ex.kind !== 'campus')
      .map(ex => (ex.kind === 'limit-boulder' && isDynamic ? { ...ex, prescribed: `${DYNAMIC_PROBLEM} · ${ex.prescribed}` } : ex))
  };
}

// ============== Finger-tweak return (ADR-0017) ==============
// While a declared finger-tweak return is running, take load off the finger with GRIP
// and INTENSITY and leave VOLUME alone. That is the reverse of every cut above, on
// purpose: return-from-tweak.md §2 finds no evidence for how much volume to cut after a
// tweak, while an open-hand grip taking load off the A2 pulley is the one validated
// mechanism in that guide. The intensity half is a ceiling on the kg (loads.js); this
// half reshapes the session.
//
// Campus is switched off, which honours the "skip on any finger tweak" gate that its
// prescription has always carried as text nothing checked. So are the edge tests: a
// 10s max hang is 100% of max, which would contradict the ceiling outright. And so is the
// second hard fingerboard day: one is enough for a sore finger (ADR-0026). All of them keep
// their place in the list, because logged actuals and notes are matched by index. One that
// has a result already stays on the page, so that the result does, and can be saved.
//
// Climbing is not reduced: nothing supports a number, and the athlete controls it
// anyway. The note says so rather than letting the session look adjusted. It speaks
// only for this pass, because a deload or a Lighter day may have cut the same session.
//
// openHand: the first stage. After it (IB-045) the hangs have their usual grips and sets again,
// still under the ceiling, and all the rest stays off.
const TWEAK_RETURN_GRIP = 'open-hand';

export function applyTweakReturn(session, { logged, sore, completed, isRedDay, openHand }) {
  const off = (name, then = '') => switchedOff(name, `Off during your finger-tweak return${then}`);
  const exercises = session.exercises.map((ex, i) => {
    if (isOff(ex)) return ex;
    const hasResult = actualHasResult(logged?.[i]?.actual);
    if (isThursdayHang(ex) && !hasResult) return off(ex.name, ' · one hard hang day a week until it has finished');
    if (ex.kind === 'hangboard') {
      // The text must not contradict the note: no adding kg past the cap, no going back to 20mm from
      // the big holds that the guide begins with, and no crimping yet.
      const capped = { ...ex, hang: `${ex.hang} or bigger`, betweenSets: null };
      if (!openHand) return capped;
      // Repeaters count their sets per grip, and one grip now does both grips' sets.
      const isPerGrip = ex.sets.startsWith(REPEATER_SETS_TWO_GRIPS), prescribedSets = ex.prescribedSets * (isPerGrip ? 2 : 1);
      return { ...capped, grip: TWEAK_RETURN_GRIP, sets: isPerGrip ? `${prescribedSets} sets, all open-hand` : ex.sets, prescribedSets };
    }
    if (hasResult) return ex;
    if (ex.kind === 'campus') return off('Campus board');
    if (ex.edgeTest) return off(ex.optional ? 'Forearm repeater test' : 'Max-hang test', ' · retest once it has finished · your saved max stands until then');
    return ex;
  });
  let tweakNote = null;
  // Thursday's hangs are only here if they are done. What is to come there is the climbing.
  if (exercises.some(ex => ex.kind === 'hangboard' && !isThursdayHang(ex))) {
    const hasHung = completed || exercises.some((ex, i) => ex.kind === 'hangboard' && actualHasResult(logged?.[i]?.actual));
    const how = openHand ? 'hang open-handed, and stay under the cap even if it feels easy.'
      : 'half-crimp is back. Still stay under the cap even if it feels easy, and hang open-handed if crimping hurts.';
    tweakNote = isRedDay ? `Finger-tweak return — ${hasHung ? 'no more hangs' : 'skip the hangs'} today, because of your pain check-in.`
      : `Finger-tweak return — ${how} It doesn't cut your sets, so stop early if the finger gets sore.`;
  } else if (session.isRetest) {
    // The boulder test is off with pain, and done with a result or a day marked as completed.
    const isBoulderToCome = !sore && !completed
      && exercises.some((ex, i) => ex.kind === 'test' && !ex.edgeTest && !liftOf(ex) && !actualHasResult(logged?.[i]?.actual));
    tweakNote = 'Finger-tweak return — hang tests are off.'
      + (isBoulderToCome ? " It doesn't scale down the boulder test: stay open-handed, and skip hard crimps and dynamic moves." : '');
  } else if (exercises.some(ex => CLIMBING_KINDS.has(ex.kind))) {
    tweakNote = `Finger-tweak return — it doesn't scale down your climbing. ${isRedDay ? 'Leave out what loads the finger today, because of your pain check-in.'
      : 'Stay open-handed, skip hard crimps and dynamic moves, and stop early if the finger gets sore.'}`;
  }
  return { ...session, label: labelWithoutOff({ ...session, exercises }), exercises, ...(tweakNote && { tweakNote }) };
}

// ADR-0017: a red flag was ticked, and the finger has not been checked yet. Then there is no finger
// training at all, and no hard climbing: ARC and the optional climb of a Sunday stay. It counts as a
// sore finger, so the tests and the dynamic problem are off already.
const EASY_RPE = 6;
export function applyRedFlag(session, overrides) {
  const why = 'Off until your finger has been checked', isClimb = ex => CLIMBING_KINDS.has(ex.kind);
  const exercises = session.exercises.map((ex, i) => {
    if (isOff(ex)) return { ...ex, prescribed: why };
    const isHard = ex.kind === 'hangboard' || (isClimb(ex) && !(ex.rpeRange?.[1] <= EASY_RPE));
    return isHard && !isDoneOn(overrides, overrides.logged?.[i]) ? switchedOff(ex.name, why) : ex;
  });
  // The notes of a day that has lost its climbing are about how much of it to do.
  const isClimbOff = !overrides.logged && session.exercises.some(isClimb) && !exercises.some(isClimb);
  return {
    ...session, exercises, testNote: null, densityNote: null, rampNote: null,
    ...(isClimbOff && { deloadNote: null, taperNote: null, readinessNote: null }),
    label: isClimbOff ? 'Easy climbing or rest' : labelWithoutOff({ ...session, exercises }),
    flagged: true, // for the warm-up, which has no light no-hangs either
    tweakNote: 'No finger training and no hard climbing until your finger has been checked. If you climb, keep it easy and open-handed, without dynamic moves, and stop if it hurts.'
  };
}

// ============== Prescription pipeline ==============
// The ordered post-build passes that shape a slot's built session. This used
// to be an unnamed run of if-blocks inside prescribeForContext whose ordering,
// exclusivity, and note semantics lived in scattered comments — now each pass
// declares its firing guard next to its work, and the shared contract is
// stated once:
//
//   • Ordering is the registration order below. The ramp runs before the
//     volume cuts, but only a hard Base week has a ramp position: hardPhasePos
//     skips deload, retest and forced-cut weeks, and a day inside an accepted
//     early cut is unramped even in the week the range spills into (ADR-0022).
//     So a cut always scales the authored template. The readiness gate runs
//     after every volume pass, mirroring where the kg chain applies its own
//     readiness multiplier; the start-of-cycle test is laid over the result
//     (ADR-0025), and what was tested in another plan that day goes off
//     (IB-295); the finger-tweak guard runs after that, mirroring where the
//     kg chain applies its ceiling (ADR-0017). Then pain switches off what is
//     left of a test and takes the cue to fall away, and an open red flag
//     switches off all finger training (ADR-0017). Last is the note about a
//     low check-in, which names what is still on the page.
//   • Exactly one volume-cut pass may fire per session (the deload / taper /
//     forced-cut guards are disjoint) — KG-B13's taper templates are authored
//     pre-cut and only display correctly if the cut runs exactly once. The
//     readiness gate keeps to it too: it never scales a target already cut.
//   • A pass that scales a prescribedTarget records provenance on the
//     exercise: originalTarget (cuts), rampedFrom (ramp), readinessScaledFrom
//     (readiness gate). Views render target provenance from these. finishSession
//     leaves targetRange only on a target with none of them.
//   • A pass with something to tell the athlete writes its note field
//     (deloadNote / taperNote / rampNote / densityNote / readinessNote /
//     testNote / tweakNote); finishSession collects every note into session.notes[] in
//     the order of NOTE_FIELDS. Notes are NOT mutually exclusive — a deload week can also be
//     a Lighter readiness day (ADR-0015) — so views must render the whole
//     array.
//
// Rest / tue-light / sun-optional slots, and a comp plan's goal / last-light,
// return before the pipeline runs — they are pipeline-exempt by construction
// (a deload cut must never touch Tuesday's antagonist block, and Sunday's climb is
// optional and easy as it is).
const acceptedRestSwap = env => !!env.overrides?.acceptRestSwap;
const isLighter = env => ['lighter', 'suggestRest'].includes(env.overrides?.readinessLabel);

export const PRESCRIPTION_PASSES = [
  {
    name: 'dynamic-problem', // ADR-0001 addendum
    when: (s, env) => env.focus !== 'boulder' && s.sessionId.startsWith('thu-limit') && !hadCampus(env.overrides?.logged),
    apply: applyDynamicProblem
  },
  {
    name: 'anti-style-cue', // KG-A10
    // Silent while a red flag is open, because hard climbing is off then. A cue for crimps/pockets also when the
    // finger hurts (ADR-0014) or is in a finger-tweak return, whose own note says to skip them (ADR-0017).
    when: (s, env) => (env.slot === 'thu-main' || env.slot === 'sat-main')
      && env.styleFlavor === 'boulder' && (env.phase === 'base' || env.phase === 'build')
      && !env.overrides?.flagged
      && !(STYLE_OPPOSITES[env.benchmarks?.dominantStyle]?.includes('crimp') && (env.overrides?.tweakReturn || env.overrides?.sore)),
    apply: (s, env) => attachStyleNote(s, env.benchmarks)
  },
  {
    name: 'base-volume-ramp', // ADR-0009
    when: (s, env) => env.phase === 'base' && !env.deload && !env.retest,
    apply: (s, env) => applyBaseVolumeRamp(s, env.overrides?.forceVolumeCut
      ? null // about to be cut — see the ordering rule above
      : hardPhasePos(buildPhasePattern(env.weeks, env.ctx.peakType), env.ctx.weekIdx, env.overrides?.forcedCutWeeks), env.overrides)
  },
  {
    // Retest weeks are only exempt on Monday (KG-B10) — that's the
    // non-cuttable retest protocol; Thu/Sat retest-week sessions still take
    // the cut, or the athlete tests benchmarks on accumulated fatigue.
    name: 'deload-volume-cut', // ADR-0003/0004
    when: (s, env) => env.deload && !(env.retest && env.slot === 'mon-main') && !s.isRest,
    apply: s => applyDeloadVolume(s)
  },
  {
    name: 'taper-volume-cut', // ADR-0007 — same machinery, taper-flavored note
    when: (s, env) => env.phase === 'taper' && !s.isRest,
    apply: s => applyTaperVolume(s)
  },
  {
    // ADR-0014: the readiness-trend signal's one-tap "accept" — an athlete-
    // triggered early volume cut, reusing the deload mechanism as a pass
    // rather than touching the phase-pattern's deload/retest flags. The guard
    // is what makes it never double-cut an already-cut week. The first week back
    // from a break takes the same cut, if the athlete leaves its box ticked (ADR-0031).
    name: 'forced-volume-cut',
    when: (s, env) => !!env.overrides?.forceVolumeCut
      && !env.deload && env.phase !== 'taper' && !s.isRest && !s.isRetest,
    apply: (s, env) => ({
      ...applyDeloadVolume(s),
      deloadNote: env.overrides.forceVolumeCut.afterBreak
        ? 'First week back after a break — fewer sets, same effort (ADR-0031).'
        : 'Early volume cut — accepted from the readiness-trend signal.'
    })
  },
  {
    // ADR-0016: weekly finger-density guard — the enforcement ADR-0006's
    // ≥72h guardrail never had. Saturday-only (the 48h-on-both-sides slot).
    // Its guard is disjoint from the other three volume cuts (deload /
    // taper / forced), so the "exactly one volume-cut pass fires per
    // session" contract above still holds.
    name: 'finger-density-guard',
    when: (s, env) => env.slot === 'sat-main' && !s.isRest && !s.isRetest
      && !env.deload && env.phase !== 'taper' && !env.overrides?.forceVolumeCut
      && weekNearMaxDays(env, s) > MAX_NEAR_MAX_DAYS_PER_WEEK,
    apply: (s, env) => applyDensityGuard(s, !!env.overrides?.tweakReturn)
  },
  {
    // ADR-0015: readiness gating for climbing sessions. Downward-only:
    // 'push'/'normal'/absent are no-ops. 'suggestRest' with an explicit
    // one-tap accept swaps the whole session for the light template;
    // declining (or not yet answering) falls through to the same Lighter
    // levers 'lighter' gets.
    name: 'readiness-gate',
    // A max test is never scaled, but it can be swapped like any other session (IB-092).
    when: (s, env) => !s.isRest && (acceptedRestSwap(env) || lacticSwapped(s, env) || (!s.isRetest && isLighter(env))),
    apply: (s, env) => {
      if (acceptedRestSwap(env)) {
        return { ...LIGHT_DAY, sessionId: 'readiness-rest-swap', readinessNote: 'Readiness: suggested rest — session swapped for a light day.' };
      }
      return lacticSwapped(s, env) ? applyPeakLacticSwap(s, env.overrides) : applyReadinessLighter(s);
    }
  },
  {
    // ADR-0025: the start-of-cycle test. It comes after the cuts and the gate because
    // those skip a test session (isRetest): an accepted early cut must still reach this
    // Monday's core work, and an accepted rest swap must win, which also hands the test
    // to the next Monday.
    name: 'cycle-start-test',
    when: (s, env) => !!env.overrides?.cycleTest && s.sessionId.startsWith('mon-hangboard'),
    apply: (s, env) => applyCycleTest(s, env.overrides)
  },
  {
    name: 'tested-today-guard',
    when: (s, env) => s.exercises.some(ex => env.overrides?.testedToday?.[liftOf(ex)]),
    apply: (s, env) => applyTestedToday(s, env.overrides)
  },
  {
    // ADR-0017: finger-tweak return. Cuts no volume, so the one-cut rule above is
    // untouched. It must stay after finger-density-guard: switching campus off can
    // drop a week under the near-max-day limit, and a guard that then un-fired
    // would hand Saturday back its full volume for being injured.
    name: 'tweak-return-guard',
    when: (s, env) => !!env.overrides?.tweakReturn && !s.isRest,
    apply: (s, env) => applyTweakReturn(s, env.overrides)
  },
  {
    // ADR-0025: pain on a test page that has to stay. After the return, whose reason for
    // switching off the hang test says more.
    name: 'sore-test-guard',
    when: (s, env) => !!s.isRetest && !!env.overrides?.sore,
    apply: (s, env) => applySoreDay(s, env.overrides)
  },
  {
    // "Nothing heavier or harder while it hurts" (ADR-0014), so no climbing until you fall either (IB-193).
    name: 'sore-cue',
    when: (s, env) => !!s.exercises?.some(ex => ex.howto?.includes(UNTIL_YOU_FALL)) && !!env.overrides?.sore,
    apply: s => ({ ...s, exercises: s.exercises.map(ex => (ex.howto ? { ...ex, howto: ex.howto.replace(UNTIL_YOU_FALL, '') } : ex)) })
  },
  {
    // ADR-0017: after the other guards, because a red flag is the reason for all that is off then.
    name: 'red-flag-guard',
    when: (s, env) => !!env.overrides?.flagged && !s.isRest,
    apply: (s, env) => applyRedFlag(s, env.overrides)
  },
  {
    // Last, so that it names nothing that is off the page by now (IB-298).
    name: 'lighter-note',
    when: (s, env) => isLighter(env) && !s.readinessNote,
    apply: (s, env) => withLighterNote(s, env.overrides, env.benchmarks)
  }
];

// Note fields collected into session.notes[], in this order (sunHint last —
// it's written by the sun-optional builder, not a pass).
const NOTE_FIELDS = ['deloadNote', 'taperNote', 'rampNote', 'densityNote', 'readinessNote', 'testNote', 'tweakNote', 'goalNote', 'sunHint'];

// Single exit for prescribeForContext: every session leaves as a copy of its own, exercises
// included (shared constants like REST_DAY/LIGHT_DAY must not escape by reference),
// carries the same ctx-enrichment field skeleton on every in-cycle path, and
// gets notes[] built from whatever note fields the builders/passes wrote.
export function finishSession(session, env) {
  const out = { ...session };
  if (env) {
    out.phase = env.phase;
    out.flavor = env.resolvedFlavor;
    // IB-052: the day's actual content-flavor, which the hybridBuildMix override
    // (ADR-0010/KG-A10) can pull away from the week-level `flavor` — a hybrid
    // Build sport-parity Thursday is force-built as limit bouldering. `flavor`
    // stays week-level (constant across the week, [Phase1 C1]; the schedule
    // generator reads it as "<flavor>-flavor week"); `styleFlavor` lets the Today
    // badge name the session actually prescribed instead of contradicting it.
    out.styleFlavor = env.styleFlavor;
    out.focus = env.focus;
    out.deload = env.deload;
    out.retest = env.retest;
    out.weekIdx = env.ctx.weekIdx;
    out.cycleWeeks = env.weeks;
    // How far a target may go is for a day on which nothing changed the target, without a Lighter check-in or
    // a finger-tweak return, and not while the last answer about pain says that something hurts (IB-260).
    const isOrdinary = ex => !ex.originalTarget && !ex.rampedFrom && !isLighter(env) && !env.overrides?.tweakReturn && !env.overrides?.sore;
    // No drill with falls with pain or after a low check-in, like the climbing until you fall (IB-172, IB-193). One
    // that was picked before that check-in stays.
    const isEasy = isLighter(env) || env.overrides?.sore, pickedOn = i => env.overrides?.logged?.[i]?.actual?.drill;
    const drillsOf = ({ drills }, i) => drills && { drills: drills.filter(d => !isEasy || !d.falls || d.key === pickedOn(i)) };
    out.exercises = out.exercises?.map(({ targetRange, ...ex }, i) => ({ ...ex, ...(targetRange && isOrdinary(ex) && { targetRange }), ...drillsOf(ex, i) }));
    // ADR-0030: the drill for the warm-up of any day, and for the exercises that are about it.
    out.drill = drillOfWeek(env.ctx.weekIdx);
    out.flagged = !!env.overrides?.flagged; // ADR-0017: the warm-up has no light no-hangs either
    out.exercises = out.exercises?.map(ex => (ex.usesDrill ? { ...ex, drill: out.drill } : ex));
  }
  out.notes = NOTE_FIELDS.map(f => out[f]).filter(Boolean);
  return structuredClone(out);
}
