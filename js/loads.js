// Load calculator: turns prescribed % ranges + benchmarks → kg ranges; auto-adjust + readiness.
// NOTE: Deload no longer scales intensity. Per Lattice (see docs/adr/0003-deload-as-volume-cut.md)
// deload weeks cut volume (sets) and hold intensity. The volume cut is applied in session-rules.js
// when building the session; this module is purely about per-rep kg.
import { Storage } from './storage.js';
import { addDays, daysBetween } from './dates.js';
// Only the pain-severity helper, for holdProgressionFor below. Direction is
// loads → monitoring and must stay that way.
import { painCheckInSignal, isSoreOn } from './monitoring.js';
import { armedOn, ceilingKg, checkIn, isRed } from './tweak-return.js';
import { actualHasResult, doneAs, isEffort, wasDone } from './exercise-inputs.js';
import { liftOf, lastTested } from './max-tests.js';
import { BASE_REPEATERS } from './sessions.js';

export const Loads = {
  // ===== readiness =====
  // readiness = {sleep, soreness, fatigue} each 1..5
  // `key` is the stable machine-readable tier — gate on it, never on the
  // human-readable `label`, which is display copy and free to be reworded.
  //
  // KG-C7: these multipliers (×1.05/1.00/0.85/rest) and the bucket boundaries
  // (avg ≥4.5/3.5/2.5) are an APP CONVENTION, UNVALIDATED — invented for this
  // app, cited nowhere, and wellness-questionnaire evidence in sport science is
  // mixed. The direction (down-regulate on poor readiness) is sound; the exact
  // numbers are not evidence. They are also PERMANENT (ADR-0020): nothing tunes
  // them from the athlete's logs and nothing is planned to, because the right
  // load is never observed, so there is nothing to fit against. Reopen only for
  // new published research. Same posture as the layoff and progression constants
  // at the bottom of this file.
  LIGHTER: 0.85,
  computeReadinessMultiplier(readiness) {
    // A missing answer counts as 4, "fine", so that silence means the same for one answer as for the
    // whole check-in (ADR-0015, IB-058 and IB-087). Harder than normal takes all three.
    const answers = ['sleep', 'soreness', 'fatigue'].map(k => readiness?.[k]);
    const isWhole = answers.every(v => v != null);
    const score = answers.reduce((sum, v) => sum + (v ?? 4), 0) / 3;
    const avg = isWhole ? score : undefined; // what the page shows
    if (score >= 4.5 && isWhole) return { multiplier: 1.05, label: 'Push', key: 'push', avg };
    if (score >= 3.5) return { multiplier: 1.00, label: 'Normal', key: 'normal', avg };
    if (score >= 2.5) return { multiplier: this.LIGHTER, label: 'Lighter', key: 'lighter', avg };
    return { multiplier: 0,  label: 'Suggest rest / mobility only', key: 'rest', avg };
  },

  // ===== Time off (ADR-0031, before that ADR-0008's decay) =====
  // How many steps (LOAD_STEP) the load comes down after a stretch of days without the lift:
  // one for every two weeks, four at most. None up to 14 days, so a missed weekly session
  // costs only the step it would have earned. Guards the classic pulley-injury trigger of
  // resuming at full load after a layoff.
  breakSteps(days) {
    return days == null ? 0 : Math.min(BREAK_MAX_STEPS, Math.max(0, Math.ceil(days / 14) - 1));
  },

  // The days since a lift was last done in any session or test, or null if the log shows none.
  daysWithout(lift, { days, dateISO, benchmarks }) {
    const last = liftedOn(days, lift, dateISO, benchmarks).at(-1);
    return last ? daysBetween(last, dateISO) : null;
  },

  // ===== Auto-adjust from previous actual =====
  // Given previous actual avg RPE vs target rpeRange, returns multiplier to apply to previous actual load.
  // KG-C7: the ±5% step is likewise app convention, unvalidated — a plausible
  // RPE thermostat, but the 5% magnitude is not a cited finding. Permanent, not
  // awaiting calibration (ADR-0020). resolveEffective makes the way down at least
  // one LOAD_STEP, so that a step can be undone (ADR-0023).
  autoAdjust(previousAvgRpe, rpeRange) {
    if (previousAvgRpe == null || !rpeRange) return 1.0;
    if (previousAvgRpe > rpeRange[1]) return 0.95;
    if (previousAvgRpe < rpeRange[0]) return 1.05;
    return 1.0;
  },

  // ===== Targets-hit progression (ADR-0009, closes KG-B5) =====
  // Previous same-session actual completed all prescribed sets (and reps, when
  // both sides are known) → the session "hit targets". With an RPE below the top of
  // its target this earns one step up (LOAD_STEP) instead of a flat mirror.
  // Compared against TODAY's prescription, so a deload-week actual (cut sets)
  // never qualifies the following full-volume week — it holds, then progresses.
  targetsHit(exercise, prevSets, prevReps) {
    if (typeof exercise?.prescribedSets !== 'number' || prevSets == null) return false;
    if (prevSets < exercise.prescribedSets) return false;
    if (typeof exercise.prescribedReps === 'number' && prevReps != null && prevReps < exercise.prescribedReps) return false;
    return true;
  },

  // ===== Compute kg range for an exercise =====
  // exercise has { kind, loadPctRange?, pctRange?, ...}
  // Uses benchmarks.maxHang20mm for hangboard, benchmarks.pullup1RM for pullup.
  prescribeLoadKg(exercise, benchmarksOverride = null) {
    const { benchmarks } = benchmarksOverride ? { benchmarks: benchmarksOverride } : Storage.get();
    const bw = benchmarks.bodyweight;
    let baseMax = null;

    if (exercise.kind === 'hangboard') {
      baseMax = benchmarks.maxHang20mm; // added kg, may be negative
    } else if (exercise.kind === 'pullup') {
      baseMax = benchmarks.pullup1RM; // added kg
    } else {
      return null;
    }

    const pctRange = exercise.loadPctRange || exercise.pctRange;
    if (!pctRange || baseMax == null) return null;
    // ADR-0013: percentages are of TOTAL system load (bodyweight + the added
    // benchmark), not added-kg alone — physiological intensity tracks total
    // load, and the old added-only math ran e.g. Base ~35pp hotter than its
    // "intro" label claimed. Bodyweight is therefore required for a range:
    // no silent fallback to the old added-only convention when it's unset —
    // callers/views must show a "set bodyweight" hint instead.
    if (bw == null) return null;
    const totalMax = bw + baseMax;

    // KG-B11a: for a negative (assisted) benchmark, more-negative = more assisted
    // = easier; less-negative = less assisted = harder. Clamp each bound's
    // added-kg equivalent so it never exceeds baseMax in the harder
    // (algebraically greater) direction. Under total-load math this is
    // naturally satisfied for any realistic (<1.0) percentage — a lower % of
    // a smaller total yields MORE assistance, not less — so this clamp is now
    // belt-and-braces (guards a future band ≥1.0 or a data edge case) rather
    // than load-bearing the way it was under the old added-only math.
    // No-op for positive benchmarks.
    const loAdded = clampToBenchmark(totalMax * pctRange[0] - bw, baseMax);
    const hiAdded = clampToBenchmark(totalMax * pctRange[1] - bw, baseMax);
    const lo = round(Math.min(loAdded, hiAdded));
    const hi = round(Math.max(loAdded, hiAdded));
    return {
      baseMax,
      bodyweight: bw,
      addedKgRange: [lo, hi],
      // ADR-0013: convention statement, the first line under "Why … kg?" on Today.
      conventionNote: `range = ${Math.round(pctRange[0] * 100)}–${Math.round(pctRange[1] * 100)}% of total max (bodyweight + benchmark)`
    };
  },

  // ===== Is progression held today, and why? (IB-028) =====
  // The single home for the hold condition, and the answer feeds straight into
  // `holdProgression` below. It lived inline at both Today call sites, where it
  // could only be exercised by mounting the view and the two copies could drift
  // — the same defect IB-032 fixed for its neighbours.
  //
  // Returns the CAUSE, or null when progression is not held. Precedence:
  //
  //   1. 'pain-red' / 'pain-amber' — a finger-pain check-in (ADR-0014). Pain is the
  //      safety signal, so it wins outright: the athlete is told the thing that
  //      matters most, not "deload week". Red used to be missing here, so the sorer
  //      finger was the one that still got the step (ADR-0023).
  //   2. 'retest'     — a retest week. Beats deload because the forced
  //      recovery week sets BOTH flags, and retest is the more specific fact.
  //   3. 'deload'     — a deload week (ADR-0009 addendum): the volume cut means
  //      the previous full week's actual clears the reduced target trivially, so
  //      without this the recovery week would earn a +2.5% step.
  //   4. 'taper'      — a taper week (ADR-0007 addendum, IB-056): the same
  //      trivial clear, in the week meant to hold intensity and arrive fresh.
  //      Asked by phase because a taper never sets `deload` or `retest`.
  //   5. 'early-cut'  — a day inside an accepted early volume cut, which makes the
  //      week a recovery week (ADR-0022). `ctx` only knows the calendar's deloads, so
  //      this one is read off the session, whose deloadNote the cut writes.
  //
  // A recovery week does not *progress*, but it still *autoregulates* — the ±5%
  // RPE thermostat is deliberately deload-unaware (grilled and decided; see the
  // addendum). Only the reward levers stop: the earned +2.5% step, and the
  // readiness Push (ADR-0019).
  //
  // The 'retest' branch is reached through a retest week's Thursday hangs (ADR-0026) and
  // through its Monday when that is no retest (`retestOff` in session-rules.js).
  holdProgressionFor({ ctx = null, dayLog = null, session = null } = {}) {
    const pain = painCheckInSignal(dayLog?.readiness?.pain);
    if (pain) return pain.key;
    if (ctx?.retest) return 'retest';
    if (ctx?.deload) return 'deload';
    if (ctx?.phase === 'taper') return 'taper';
    if (session?.deloadNote) return 'early-cut';
    return null;
  },
  // That cause in a few words.
  heldBecause: cause => holdProgressionReason(cause).split(' — ')[0],

  // ===== Finger-tweak ceiling (ADR-0017) =====
  // The added-kg cap a running finger-tweak return puts on this exercise, as
  // { pct, kg }, or null when there is none. Hangs only: pull-ups load a bar, not an
  // edge. Read from the benchmarks and the date so that no caller can forget it.
  tweakCeilingFor({ exercise, dateISO, benchmarks = null }) {
    if (exercise?.kind !== 'hangboard') return null;
    const bm = benchmarks ?? Storage.get().benchmarks;
    const state = armedOn(bm, dateISO);
    const kg = state && ceilingKg(bm, state.ceilingPct);
    return kg == null ? null : { pct: state.ceilingPct, kg };
  },

  // Resolve effective kg for today's session, applying:
  //   (1) prev-actual seed, (2) time off, (3) auto-adjust or a full step,
  //   (4) readiness, and last of all (5) the finger-tweak ceiling, when a return is
  //   running.
  // Deload weeks cut volume (handled in session-rules.js), not intensity — kg is held constant.
  // Every multiplier goes through scaleLoad, never a bare `*`: added kg is SIGNED,
  // and below zero (assistance) a bare multiply inverts the lever (ADR-0021).
  // holdProgression (ADR-0014, + ADR-0009 addendum 2026-07-30, + ADR-0019):
  // holds the day's two REWARD levers, the targets-hit step and the readiness
  // Push. The CORRECTIVE ±5% RPE thermostat still runs, except with pain, when
  // nothing goes up (IB-186). Any truthy value holds; pass
  // a CAUSE and the reason trail names it (see HOLD_PROGRESSION_REASONS at the
  // bottom of this file for the causes and why the cause matters). Callers decide
  // *when* to hold; this module only decides what a hold does and how it reads.
  // daysSincePrevious: since the previous actual. More than ten hold the step.
  // daysOff (ADR-0031): since the lift was last done, in whatever session. It sets the cut.
  // limit: the most that today allows, as { kg, why }, the lowest of what resolveForDay found, or null.
  // tweakCeiling (ADR-0017): { pct, kg } from tweakCeilingFor, or null.
  // testedOn (ADR-0025): the day of a max test that set the previous actual aside, or
  // null. Only the trail reads it; the caller has already dropped the actual.
  // passedOver: why the load of the last session like this doesn't count, 'light' or 'sore'.
  resolveEffective({ exercise, previousActualKg, previousAvgRpe, previousActualSets = null, previousActualReps = null, daysSincePrevious = null, daysOff = daysSincePrevious, passedOver = null, limit = null, readinessMultiplier = 1.0, benchmarks = null, holdProgression = false, tweakCeiling = null, testedOn = null }) {
    const base = this.prescribeLoadKg(exercise, benchmarks);
    if (!base) return null;

    // ADR-0013: every trail begins with what the percentages are of (Today lists it under "Why … kg?"),
    // and says so if the last load was above the range. The max is then the thing to look at, but with
    // pain or during a finger-tweak return (ADR-0017) nothing may point at a max test.
    const reason = [base.conventionNote];
    // The hang percentages come from climbing coaches, these don't (IB-039).
    if (exercise.kind === 'pullup') reason.push('A general strength-training rule of thumb. If it feels wrong, trust your effort score.');
    const range = base.addedKgRange;
    if (!tweakCeiling && previousActualKg != null && previousActualKg > range[1]) {
      reason.push(`your last load was above this phase's range${isPain(holdProgression) ? '' : '. If it felt on target, your saved max may be out of date'}`);
    }

    // What the athlete sees. Under a finger-tweak ceiling the range is capped as well,
    // so the card can't advertise a load the suggestion refuses to give.
    const shown = tweakCeiling
      ? { range: range.map(v => Math.min(v, tweakCeiling.kg)), tweakCeiling }
      : { range };

    // C3: when readiness score says "rest", signal that to the UI rather than suggesting 0 kg.
    if (readinessMultiplier <= 0) return { suggestedKg: null, restSuggested: true, ...shown, reason };

    const stepAt = load => stepOf(load, base.bodyweight);
    const lost = this.breakSteps(daysOff);
    // Nothing may lift today's load above the suggested one: with pain, on a Lighter day, in a recovery
    // week or a taper, on the first day back, and at a limit of ADR-0031. So the card names it as the
    // most, without the range.
    const isBack = Math.max(daysSincePrevious, daysOff) > HOLD_AFTER_DAYS;
    let isMost = !!holdProgression || readinessMultiplier < 1 || isBack;

    let kg;
    // The most today's load may rise to. A first session has no last load to rise from.
    let cap = null;

    if (previousActualKg != null) {
      const seed = previousActualKg - lost * stepAt(previousActualKg);
      const assisted = seed < 0;
      // With a sore finger an easy session raises nothing either (ADR-0014).
      const adj = Math.min(this.autoAdjust(previousAvgRpe, exercise.rpeRange), isPain(holdProgression) ? 1 : Infinity);
      let autoText = assisted && adj !== 1 ? `, auto-adj → ${assistanceChange(adj)}` : ` × auto-adj ${adj.toFixed(3)}`;
      kg = scaleLoad(seed, adj);
      cap = {
        kg: scaleLoad(seed, MAX_SESSION_PROGRESS),
        text: assisted ? `${assistanceChange(MAX_SESSION_PROGRESS)} per session` : '+5% of the added kg per session'
      };

      const step = stepAt(seed);
      if (adj < 1) {
        // Too hard: back off by at least a step, or a step that was too much takes
        // weeks to undo. ×0.95 of the added kg rounds to nothing at 5 kg and below.
        if (seed - step < kg) {
          kg = seed - step;
          autoText = '';
          reason.push('RPE above target → −2.5% of total load');
        }
      } else if (previousAvgRpe != null && exercise.rpeRange
          && this.targetsHit(exercise, previousActualSets, previousActualReps)) {
        // All targets hit earns a step up (ADR-0009). So does an RPE below target: its
        // ×1.05 is worth less than a step, and easy must not gain less than on target.
        // A step would cancel the cut after a break or on a Lighter day, so both of those
        // hold it. So does the first normal day after a Lighter one, which repeats its load.
        const held = holdProgression || (readinessMultiplier < 1 && 'lighter')
          || (passedOver === 'light' && 'after-lighter') || (daysSincePrevious > HOLD_AFTER_DAYS && 'layoff');
        // Steps stop at the top of the range. Past it only the logged RPE could stop
        // them, and someone who always logs "on target" would climb all phase long.
        const stepped = Math.min(seed + step, range[1]);
        if (held) {
          if (adj === 1 && !isPain(held)) reason.push(holdProgressionReason(held));
        } else if (previousAvgRpe === exercise.rpeRange[1]) {
          // A step costs most of an RPE point, so from the very top of the target it
          // lands above it, gets taken back, and comes round again two weeks later.
          reason.push('targets hit, but at the top of the RPE target — same load again');
        } else if (stepped > kg) {
          kg = stepped;
          autoText = '';
          // Let the step through the cap, but nothing on top of it: no Push on a full step.
          if (stepped > cap.kg) cap = { kg: stepped, text: 'one step per session' };
          reason.push(`targets hit → +2.5% of total load${stepped < seed + step ? ', up to the top of the range' : ''}`);
        } else if (adj === 1) {
          reason.push('targets hit, but no step goes above this phase\'s range');
        } else if (!tweakCeiling && previousActualKg <= range[1] && seed + step > range[1]) {
          // What is left of the easy-week lever here is 5% of the added kg, which rounds
          // to nothing on a light load. The max is the thing to fix. Not said during a
          // finger-tweak return, which exists to prevent a max test. With pain the step is held.
          reason.push('easy at the top of the range — your saved max may be out of date');
        }
      }
      reason.push(`prev ${kgText(previousActualKg)}${autoText} (RPE ${previousAvgRpe ?? '—'})`);
    } else {
      // start at midpoint of range
      kg = (range[0] + range[1]) / 2;
      reason.push(`midpoint of range ${rangeText(range)}`);
      if (testedOn) reason.push(`you tested your max on ${testedOn}, after your last session like this (ADR-0025)`);
    }
    if (passedOver === 'light' && !isPain(holdProgression)) reason.push('your last session like this was on a Lighter day, so its load doesn\'t count');

    // With pain nothing goes up (ADR-0014). Always said, and once: a phase that waits holds the load even where
    // nothing above would have raised it. With pain there is no Push, so the limit below is known by now.
    if (isPain(holdProgression)) {
      const why = holdProgressionReason(holdProgression);
      if (!(kg >= limit?.kg && limit.why.startsWith(why))) reason.push(why);
    }

    // ADR-0019 (IB-064): a hold stops BOTH reward levers — the +2.5% step above
    // and the readiness Push here. Only values above 1.0 are clamped, so Lighter
    // still applies (rest has already returned). The line names no cause: a recovery
    // week shows on the page, and pain is named before it. On the first day back a Push
    // would take back the cut, like the step (ADR-0023).
    if ((holdProgression || isBack) && readinessMultiplier > 1.0) {
      reason.push(`readiness Push held — ×${readinessMultiplier} not applied (ADR-0019)`);
      readinessMultiplier = 1.0;
    }
    const applyReadiness = () => {
      const scaled = scaleLoad(kg, readinessMultiplier), stepDown = kg - stepAt(kg);
      // A share of the added kilos is next to nothing on a light load, so a Lighter day takes a
      // step at least (ADR-0031).
      const isStep = readinessMultiplier < 1 && stepDown < scaled;
      reason.push(isStep ? 'Lighter check-in → −2.5% of total load' : `readiness ×${readinessMultiplier}${kg < 0 ? ` → ${assistanceChange(readinessMultiplier)}` : ''}`);
      kg = isStep ? stepDown : scaled;
    };
    // ADR-0017: only ever downward, so everything above can take the load lower still but nothing can push it past
    // the ceiling. It has to be a clamp on the final kg: lowering the band alone changes nothing for an athlete with
    // history, because the seed is their last actual, not the band.
    const applyCeiling = () => {
      if (!(kg > tweakCeiling?.kg)) return;
      kg = tweakCeiling.kg;
      reason.push(`finger-tweak return — capped at ${Math.round(tweakCeiling.pct * 100)}% of total max (ADR-0017, app convention)`);
    };
    // The limit goes after a Push, which must not lift the load over it, and before a Lighter check-in,
    // because a Lighter day is lighter on the way back too.
    if (readinessMultiplier > 1.0) applyReadiness();
    if (limit && kg >= limit.kg) {
      kg = limit.kg;
      isMost = true;
      reason.push(limit.why);
    } else if (passedOver === 'sore') {
      reason.push('your last session like this was after a check-in with pain, so its load doesn\'t count');
    } else if (lost && previousActualKg != null) {
      reason.push(`${daysOff} days without this lift → −${percentOf(lost)} of total load (ADR-0031)`);
    }
    if (readinessMultiplier < 1.0) {
      applyCeiling(); // so it is a step below that as well
      applyReadiness();
    }

    // ADR-0009 guardrail: cap the total upward move per session, so that ×1.05 for an
    // easy RPE and a ×1.05 Push can't stack. The cap is +5% of the (decayed) previous
    // actual, or an earned step where that is more (ADR-0023). Downward moves are never
    // capped.
    // On an assisted load "upward" means LESS help, so the cap is reflected too. A
    // bare multiply put it on the MORE-help side, where it overrode the moves it
    // should allow: RPE too high, too low, Lighter and Push all gave one answer
    // (ADR-0021).
    if (cap && kg > cap.kg) {
      kg = cap.kg;
      reason.push(`capped at ${cap.text}`);
    }

    // KG-B11a: the same negative-benchmark safety cap applies to the final kg,
    // not just the initial range — progression/readiness multipliers can walk a
    // negative-benchmark suggestion past the tested max in the harder direction
    // even when the initial range was clamped correctly (e.g. a Push day taking
    // 5% of the help away from a previous actual already at the max).
    const clampedKg = clampToBenchmark(kg, base.baseMax);
    if (clampedKg !== kg) {
      kg = clampedKg;
      reason.push(`clamped to your max, ${kgText(base.baseMax)}`);
    }

    applyCeiling(); // last of all

    return { suggestedKg: round(kg), ...shown, isMost, isAfterPain: holdProgression === 'unanswered', isPushed: readinessMultiplier > 1, reason };
  },

  // History-aware resolve: owns the "what did the athlete last do for this
  // session type?" lookup that callers previously assembled by hand (scan the
  // day log, index-align exercises, flatten five fields into resolveEffective's
  // option bag) — a shape that let a caller forget previousActualSets/Reps and
  // silently disable the ADR-0009 targets-hit progression. Behind this door the
  // module always has the full previous actual, so the invariant holds by
  // construction. resolveEffective stays exported as the pure internal/test door.
  //
  // days: Storage.listDays()-shaped ascending [[iso, day], ...] entries.
  // exerciseIndex: today's exercise position — the previous session's exercise
  // at the same index is the continuity match (builders keep kg-kind exercise
  // order stable within a sessionId). See carriesOnFrom for the exception.
  // phaseStart: the Monday on which this run of the phase began (ctx.phaseStart).
  resolveForDay({ exercise, exerciseIndex, sessionId, dateISO, days, readinessMultiplier = 1.0, benchmarks = null, holdProgression = false, phaseStart = null }) {
    const done = []; // the sessions with a load, the latest first
    let lastTime = null, lastShown = null; // the last time it was done, with a load or without, and the last time that may have been skipped
    const list = days || [], bm = benchmarks ?? Storage.get().benchmarks;
    const effortOf = ({ rpe }) => (isEffort(rpe) ? rpe : null); // an 85 from before the fields checked it says nothing
    for (let i = list.length - 1; i >= 0; i--) {
      const [d, entry] = list[i];
      if (d >= dateISO) continue;
      const stored = carriesOnFrom(entry, { exercise, exerciseIndex, sessionId });
      if (!stored) continue;
      const actual = doneAs(stored), hasLoad = actual?.kg != null;
      const wasTooHard = this.autoAdjust(effortOf(actual ?? {}), exercise.rpeRange) < 1, isLight = !wasTooHard && this.isLighterDay(entry);
      // Marked completed without numbers, or an effort from before the page stored its kilos: no load to go
      // on from, but no time off either. Only if that was too hard, the next one must not step up again.
      if (wasDone(entry, stored) && (hasLoad || !wasTooHard)) {
        const time = { date: d, isLight, kg: actual?.kg ?? stored.suggestedKg, actual: actual ?? {} };
        lastShown ??= time;
        if (wasLifted(stored, d, entry, bm)) lastTime ??= time;
      }
      // A day that was opened (a check-in, "missed") but has no load says nothing about
      // the last load. Taking it for the last session restarted from the middle of the
      // range: 9 kg that felt too hard came back as 11.
      if (hasLoad) done.push({ date: d, actual, phase: entry.phase, isLight, wasTooHard });
    }
    // ADR-0025: a max tested since a session says more than its load does, so the load
    // starts again mid-band. On the day of the test the logged sets stand.
    const lift = liftOf(exercise);
    const tested = lastTested(bm, lift, dateISO);
    const since = done.filter(({ date }) => !(tested > date));
    const testedOn = done.length && !since.length ? tested : null;
    // Until a check-in says that the finger is fine, a day without an answer is like one with pain.
    const hold = isSoreOn(list, dateISO) && !isPain(holdProgression) ? 'unanswered' : holdProgression, isSore = isPain(hold), inReturn = !!armedOn(bm, dateISO);
    const [lo, hi] = this.prescribeLoadKg(exercise, bm)?.addedKgRange || [], start = (lo + hi) / 2;

    // The session to go on from, or null for the middle of the range. A Lighter day lowers that day's
    // load and no other (ADR-0031), unless it felt too hard even so. `own` has those of this run of the
    // phase, the latest first: a long cycle has two Build blocks.
    const otherPhase = list.findLast(([d, { phase }]) => d < dateISO && phase && phase !== since[0]?.phase)?.[0];
    const isThisRun = ({ date }) => !(otherPhase > date);
    const own = since.filter(s => !s.isLight && isThisRun(s));
    // A sore finger holds a phase back (ADR-0014).
    const hasBegun = own.some(s => s.wasTooHard || !isSoreOn(list, s.date) || armedOn(bm, s.date));
    let prev = null;
    if (own.length) {
      // It begins as soon as the finger is fine, so not during a return. From the last load if that is
      // within a step, so that a check-in without pain never costs kilos.
      const isClose = own[0].actual.kg + stepOf(own[0].actual.kg, bm.bodyweight) >= start;
      if (hasBegun || isSore || inReturn || isClose) prev = own[0];
    }
    const prevActual = prev?.actual ?? {};
    const loads = loadsOf(list, lift, dateISO, bm);
    const isHeld = !!hold && lastTime?.date >= phaseStart;
    // Until a phase has a load of its own, the way back (ADR-0031) is measured on the day of its first session like
    // this one. Or a bad first day could end it, and the next one would start at the phase's own load.
    const firstDay = hasBegun || !phaseStart ? dateISO : addDays(phaseStart, daysBetween(phaseStart, dateISO) % 7);
    const limits = this.limitsOn({ list, loads, lift, tested, dateISO, firstDay, start, isHeld, benchmarks: bm });
    const lowest = most => most.sort((a, b) => a.kg - b.kg)[0] ?? null;
    // Sore: no more than the last load, until the phase has begun, if the finger was sore then too, or if there was a
    // break since the last session like this. If the last load was only marked completed, no more than what was logged
    // last either, because nobody says how it went. And no more than the last session like this showed, if that was on
    // a Lighter day or was logged without its kilos.
    const counts = ({ date }) => !hasBegun || isSoreOn(list, date) || this.breakSteps(daysBetween(own[0].date, date)) > 0;
    const { date: shownOn, kg: shownKg, isLight: wasLight, actual: did } = lastShown ?? {};
    const lastLoads = !isSore ? [] : [loads.at(-1), loads.findLast(({ isLogged }) => isLogged)].filter(load => load && counts(load));
    if (isSore && shownKg != null && (wasLight || did.kg == null) && !(tested > shownOn)) lastLoads.push({ was: shownKg, kg: wasLight ? forNormalDay(shownKg, bm.bodyweight) : shownKg });
    // The kilos of that day count, also on a Lighter one, or the load would go back up while it hurts. Only another
    // Lighter day starts from what a normal one would have had, or they would add up (ADR-0031).
    const held = lowest(lastLoads.map(load => (readinessMultiplier < 1 ? load : { ...load, kg: load.was })));
    if (held) limits.unshift({ kg: held.kg, why: `${holdProgressionReason(hold)}: no more than your last load, ${loadText(held)}` });
    const options = {
      exercise,
      previousActualKg: prevActual.kg ?? null,
      previousAvgRpe: effortOf(prevActual),
      previousActualSets: prevActual.sets ?? null,
      previousActualReps: prevActual.reps ?? null,
      daysSincePrevious: prev ? daysBetween(lastTime.date, dateISO) : null,
      daysOff: this.daysWithout(lift, { days: list, dateISO, benchmarks: bm }),
      passedOver: since.find(isThisRun) !== own[0] || (own.length && lastTime.isLight) ? 'light' : own.length && !prev ? 'sore' : null,
      limit: lowest(limits),
      readinessMultiplier,
      benchmarks,
      holdProgression: hold,
      tweakCeiling: this.tweakCeilingFor({ exercise, dateISO, benchmarks }),
      testedOn
    };
    const load = this.resolveEffective(options);
    if (held && load?.suggestedKg != null) load.suggestedKg = Math.min(load.suggestedKg, ...lastLoads.map(({ was }) => was)); // on a Lighter day the rounding can add half a kilo
    // Is the load lower because of the time off? Today's note on a break may only say so if it is.
    const { suggestedKg } = this.resolveEffective({ ...options, daysSincePrevious: null, daysOff: null, limit: lowest(limits.filter(({ isBreak }) => !isBreak)) }) ?? {};
    // Does the load stay the same only because there were fewer sets last time, like in a recovery week, or because
    // something wasn't logged (ADR-0023)? Then all of it on target would mean more kilos today. An easy one that
    // went up needs no such line, and a day whose load is the most asks for no more.
    const { prescribedSets: sets, prescribedReps: reps, rpeRange } = exercise;
    const was = lastTime && !lastTime.isLight && load && !load.isMost ? lastTime.actual : null, rpe = was && effortOf(was);
    const short = [was?.sets < sets && `${was.sets} of today's ${sets} sets`, was?.reps < reps && `${was.reps} of today's ${reps} reps per set`].filter(Boolean).join(' and ');
    const missing = was ? [was.kg == null && 'kilos', was.sets == null && 'sets', rpe == null && 'RPE'].filter(Boolean) : [], isAll = !short && missing.length > 2;
    const unlogged = `you logged no ${isAll ? 'numbers' : missing.join(' and no ')}`, both = missing.length > 1 && (missing.length > 2 ? 'them' : 'both');
    const onTarget = was && { ...options, previousActualKg: lastTime.kg, previousActualSets: sets, previousActualReps: reps, previousAvgRpe: rpe ?? rpeRange?.[0] };
    const wentUp = was && this.autoAdjust(rpe, rpeRange) > 1 && load.suggestedKg > lastTime.kg;
    if (!wentUp && (short || missing.length) && this.resolveEffective(onTarget).suggestedKg > load.suggestedKg) {
      load.reason.push(short ? `last time had ${short}${missing.length ? `, and ${unlogged}` : ''}. Do them all${missing.length ? ` and log ${both || `the ${missing[0]}`}` : ''} to step up`
        : `${unlogged} last time. Log ${both || (missing[0] === 'RPE' ? 'it' : 'them')} to step up`);
    }
    // A Push can also end at the cap of a step, at the max or in the rounding. Then no kilo comes from it (IB-233).
    const isRaised = !!load?.isPushed && load.suggestedKg > this.resolveEffective({ ...options, readinessMultiplier: 1 }).suggestedKg;
    return load && { ...load, isRaised, isEased: load.suggestedKg < suggestedKg };
  },

  // Did the check-in lower the loads that day? A rest-level one does, for whoever trains anyway.
  isLighterDay(day) {
    return this.computeReadinessMultiplier(day?.readiness).multiplier < 1;
  },

  // ADR-0031: the most that a day allows, each limit as { kg, why }. `loads` are those of the lift in any
  // session (loadsOf), `start` is the middle of today's range. isHeld: does today hold the progression, with a
  // session like this in the phase already? firstDay: up to when is the way back measured?
  limitsOn({ list, loads, lift, tested, dateISO, firstDay, start, isHeld, benchmarks: bm }) {
    const { bodyweight, fingerTweak } = bm;
    const isWeekOld = ({ date }) => daysBetween(date, dateISO) >= 7;
    const stepsFrom = ({ kg }, steps) => kg + steps * stepOf(kg, bodyweight);
    const limits = [];

    // The fingers never get further than this above the load of a week earlier. A new max starts that again.
    const sinceTest = loads.filter(({ date }) => !(tested > date)), base = sinceTest.findLast(isWeekOld) ?? sinceTest[0];
    if (base && lift === 'maxHang20mm') limits.push({ kg: stepsFrom(base, WEEK_MAX_STEPS), why: `no more than ${percentOf(WEEK_MAX_STEPS)} of total load above your load on ${base.date}, ${loadText(base)} (ADR-0031)` });

    // On the way back only one step above it. The way back takes as long as the break or the pain did, or until a
    // new max is tested. One tested while the finger counts as sore ends no pain (IB-317). A week without a normal
    // session doesn't count, because no load went up in it: missed, or only on days that were sore or Lighter. Or a
    // bad day would end the way back in a new phase, which starts at its own load.
    const lifted = [...liftedOn(list, lift, dateISO, bm), dateISO], entries = Object.fromEntries(list);
    const steady = [...lifted.filter(d => d < firstDay && !(isSoreOn(list, d) || this.isLighterDay(entries[d]))), firstDay];
    const timeBack = to => steady.filter(d => d > to).reduce((sum, d, i, all) => sum + Math.min(7, daysBetween(all[i - 1] ?? to, d)), 0);
    const isOnTheWayBack = ({ from, to }) => !(tested >= to) && timeBack(to) <= daysBetween(from, to);
    const weekOld = loads.findLast(isWeekOld), testedFine = isSoreOn(list, tested) ? null : tested;
    // A week that holds the loads takes no step here either. Without this a Lighter first day of a phase, which
    // leaves no load to hold, made the next one heavier than a good day would have.
    const step = isHeld ? 0 : 1;
    const weekly = after => ({ kg: stepsFrom(weekOld, step), why: `${after}: one step a week${step ? '' : ', and none while progression is held'} (ADR-0031)` });
    for (const { after } of soreSpells({ list, lift, tested: testedFine, dateISO, fingerTweak }).filter(isOnTheWayBack)) {
      if (weekOld) limits.push(weekly(after));
    }
    // After a break it is at least the last load before it, less the cut.
    for (const { from, to } of lifted.slice(1).map((to, i) => ({ from: lifted[i], to })).filter(isOnTheWayBack)) {
      const days = daysBetween(from, to), steps = this.breakSteps(days);
      if (!steps) continue;
      const before = loads.findLast(({ date }) => date <= from) ?? { kg: start };
      const what = before.date ? `your last load before that, ${loadText(before)}` : 'the middle of the range';
      const first = { kg: stepsFrom(before, -steps), why: `${days} days off: no more than ${what}, less ${percentOf(steps)} of total load (ADR-0031)` };
      const later = weekOld?.date >= to ? weekly(`after ${days} days off`) : first;
      limits.push({ ...(later.kg > first.kg ? later : first), isBreak: true });
    }
    return limits;
  }
};

// The stored exercise on an earlier day that today's exercise carries on from, or null.
// Normally the same place in the same session. A matchByName exercise (the Thursday hangs,
// ADR-0026) keeps its own history whatever session it sat in: hybrid Base alternates two
// Thursday sessions, and finding only every second one would read as a two-week layoff.
function carriesOnFrom(entry, { exercise, exerciseIndex, sessionId }) {
  if (exercise?.matchByName) {
    const same = (entry?.exercises || []).filter(e => e.name === exercise.name);
    return same.find(e => doneAs(e)?.kg != null) ?? same[0] ?? null;
  }
  const stored = entry?.sessionId === sessionId ? entry.exercises?.[exerciseIndex] : null;
  return stored && sameKind(stored, exercise) ? stored : null;
}

function round(x) { return Math.round(x * 2) / 2; } // 0.5 kg precision

// For the reasons: a load below zero is help.
const kgText = kg => (kg < 0 ? `${-kg}kg of assistance` : `${kg}kg`);
const rangeText = ([low, high]) => (high <= 0 ? `${-high}–${kgText(low)}` : low < 0 ? `${kgText(low)} to ${high}kg` : `${low}–${high}kg`);

// Pain today, or no answer since the last one that was pain.
const isPain = cause => /^pain|^unanswered/.test(cause);

// ADR-0023: one step is 2.5% of what the athlete HOLDS, not of the kilos added.
const stepOf = (kg, bodyweight) => LOAD_STEP * (bodyweight + kg);
const percentOf = steps => `${steps * 2.5}%`; // of total load

// ADR-0025: a pull-up test sits where that Monday's pull-ups usually do, and its result is
// a max, not a working load. Days stored without a kind still match.
function sameKind(stored, exercise) {
  return !stored?.kind || stored.kind === exercise.kind;
}

// Was this lift done that day, or was it time off? After a check-in with red pain the hangs of a completed day
// may have been skipped, as the app advises (ADR-0014), but not in a finger-tweak return, which has hangs of its own.
function wasLifted(ex, date, day, bm) {
  const maySkip = () => liftOf(ex) === 'maxHang20mm' && isRed(day) && !armedOn(bm, date);
  return wasDone(day, ex) && (!!actualHasResult(ex.actual) || !maySkip());
}

// The days before dateISO on which a lift was done in any form, oldest first: sets in any session,
// or a test. From this plan's first logged day on, because the log can't show what was trained under
// another plan before that.
function liftedOn(days, lift, dateISO, bm) {
  const tested = lastTested(bm, lift, dateISO), done = days.filter(([d, entry]) => d < dateISO && entry?.exercises?.some(ex =>
    liftOf(ex) === lift && wasLifted(ex, d, entry, bm))).map(([d]) => d);
  const start = days.find(([, entry]) => !entry?.isElsewhere)?.[0];
  return [...new Set([...done, tested])].filter(d => d && d >= start).sort();
}

// The stretches from a check-in with pain to one without that need a way back: more than two weeks, or for
// hangs any with a finger-tweak return in it (pull-ups load a bar, not an edge). Pain again within a week
// means that it was never over. One that is still running ends today, because the loads of a finger-tweak
// return go up a step a week as well. A day without a check-in says nothing, and neither does a return that
// was stopped by hand.
function soreSpells({ list, lift, tested, dateISO, fingerTweak }) {
  const { armedAt, endedAt, stoppedAt } = (lift === 'maxHang20mm' && fingerTweak) || {};
  const isIn = d => d >= armedAt && !(d >= (endedAt ?? stoppedAt));
  const answers = [...list.map(([d, day]) => [d, isIn(d) ? 'flare' : checkIn(day)]), [armedAt, 'flare'], [endedAt, 'clear']]
    .filter(([d, answer]) => answer && d <= dateISO && !(tested > d)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const spells = [];
  let from = null;
  for (const [d, answer] of [...answers, [dateISO, 'clear']]) {
    if (answer === 'flare') {
      if (!from && spells.length && daysBetween(spells.at(-1).to, d) <= 7) ({ from } = spells.pop());
      from ??= d;
    } else if (from) {
      spells.push({ from, to: d, wasReturn: armedAt >= from && armedAt < d });
      from = null;
    }
  }
  return spells.filter(({ from, to, wasReturn }) => wasReturn || daysBetween(from, to) > PAIN_SPELL_DAYS)
    .map(({ from, to, wasReturn }) => ({ from, to, after: wasReturn ? `${isIn(dateISO) ? 'during' : 'after'} a finger-tweak return` : 'after weeks with pain' }));
}

// The earlier days on which a lift has a load, in any session, oldest first, each with its heaviest set. A
// max test is no training load, and neither are repeaters. Without a note of the kilos those on the page
// count, if the lift was done: numbers for the repeaters say so for the max hangs beside them. A Lighter
// day (`was`) counts with what it would have been without that check-in (ADR-0031), unless it was too hard
// even so.
function loadsOf(days, lift, dateISO, bm) {
  const loads = [];
  for (const [date, entry] of days) {
    const all = date < dateISO ? (entry?.exercises || []).filter(ex => liftOf(ex) === lift) : [];
    const sets = all.filter(ex => ex.kind !== 'test' && ex.name !== BASE_REPEATERS.name), isDone = ex => wasDone(entry, ex);
    const kgs = sets.map(ex => ex.actual?.kg ?? (isDone(ex) || (!ex.notes && all.some(isDone)) ? ex.suggestedKg : null)).filter(kg => kg != null);
    if (!kgs.length) continue;
    const wasTooHard = sets.some(ex => isEffort(ex.actual?.rpe) && Loads.autoAdjust(ex.actual.rpe, ex.rpeRange) < 1);
    const was = Math.max(...kgs), isLight = Loads.isLighterDay(entry) && !wasTooHard;
    // An older version of the app didn't keep what a day showed.
    const before = loads.at(-1)?.kg ?? was, shown = Math.max(...sets.map(ex => ex.suggestedKg ?? Infinity));
    const most = Math.min(before, forNormalDay(shown, bm.bodyweight));
    loads.push({ date, isLogged: sets.some(ex => ex.actual?.kg != null), was, kg: isLight ? forNormalDay(was, bm.bodyweight, most) : was });
  }
  return loads;
}
const loadText = ({ kg, was }) => `${kgText(kg)}${kg !== was ? ' for a normal day' : ''}`;

// The load that a Lighter day turned into this one: 15% of the added kilos came off, or a step where that is more.
// But no more than `most`, the load before it and that of a normal day, for whoever did more than it asked for.
function forNormalDay(kg, bodyweight, most = Infinity) {
  const full = Math.max(kg / (kg < 0 ? 2 - Loads.LIGHTER : Loads.LIGHTER), (kg + LOAD_STEP * bodyweight) / (1 - LOAD_STEP));
  return round(Math.min(Math.max(kg, most), full));
}

// ADR-0021: apply a chain multiplier to a SIGNED added-kg load. Below zero the
// load is assistance, and multiplying it directly inverts the lever: ×0.85 after
// a layoff would hand back 15% of the help. So a negative load takes the
// reflected factor — "15% less load" lands as "15% more assistance" — and every
// constant keeps its percentage-point meaning on both signs (ADR-0020).
// Keyed on the LOAD's sign, not the benchmark's: a light band on a small
// positive benchmark is an assisted load too (+10kg max-hang at 70kg → -6…-2kg
// in Base).
function scaleLoad(kg, multiplier) {
  return kg < 0 ? kg * (2 - multiplier) : kg * multiplier;
}

// The trail is shown to the athlete (IB-041), and on an assisted load "×0.85" or
// "+5%" would describe arithmetic that didn't happen — so name the effect.
function assistanceChange(multiplier) {
  const pct = Number((Math.abs(1 - multiplier) * 100).toFixed(1));
  return `${pct}% ${multiplier < 1 ? 'more' : 'less'} assistance`;
}

// KG-B11a: negative benchmarks (assisted hangs/pull-ups) are inverted — more
// negative = more assisted = easier; less-negative = less assisted = harder.
// No computed value may ever be harder (algebraically greater) than the
// benchmark itself. No-op for positive benchmarks (added-weight PRs must still
// be allowed to progress upward past a stale positive benchmark).
function clampToBenchmark(value, baseMax) {
  return baseMax < 0 ? Math.min(value, baseMax) : value;
}

// Time off (ADR-0031). App convention, like the readiness multipliers (KG-C7): the direction is
// evidence-backed, the numbers are not. Permanent, not awaiting calibration (ADR-0020).
const HOLD_AFTER_DAYS = 10; // no step up after more days than this (ADR-0008's grace window)
const BREAK_MAX_STEPS = 4;  // 10% of all that is held
const PAIN_SPELL_DAYS = 14; // more days with pain than this, and the loads come back step by step
const WEEK_MAX_STEPS = 3.5; // the most above the load of a week earlier. Base to Build takes up to 3.3

// ADR-0009 progression constants. +2.5% is the bottom of the verified "+2.5–10% once
// targets hit" band (research § Strength), conservative for tendon-limited lifts.
// LOAD_STEP is a share of TOTAL load (bodyweight + added kg), the unit the load ranges
// use too (ADR-0013). Taken from the added kg alone it came to about 0.6% of what is
// held, and to nothing below 10 kg added (ADR-0023). The ±5% levers and the session cap
// still work on added kg.
const LOAD_STEP = 0.025;
const MAX_SESSION_PROGRESS = 1.05;

// IB-028 (ADR-0009 addendum 2026-07-30): `holdProgression` carries the CAUSE
// progression was held, not just a boolean. It used to be a boolean and the
// trail line hardcoded the pain-amber wording — safe while amber pain was the
// only trigger, but IB-041 now renders this trail to the athlete under "Why
// this load:", so a deload-week hold would tell someone who reported no pain
// that their pain was amber. Every variant keeps the "progression held"
// substring: it is the greppable anchor the ADR-0014 case matches on.
const HOLD_PROGRESSION_REASONS = {
  'pain-red': 'pain red — progression held (ADR-0014)',
  'pain-amber': 'pain amber — progression held (ADR-0014)',
  deload: 'deload week — progression held (ADR-0009)',
  retest: 'retest week — progression held (ADR-0009)',
  taper: 'taper week — progression held (ADR-0007)',
  'early-cut': 'early volume cut — progression held (ADR-0022)',
  unanswered: 'no check-in without pain yet — progression held (ADR-0014)',
  // holdProgressionFor can't see these (ADR-0023).
  layoff: `over ${HOLD_AFTER_DAYS} days since the last session that counts — progression held (ADR-0023)`,
  'after-lighter': 'first normal day after a Lighter one — progression held (ADR-0031)',
  lighter: 'Lighter check-in — progression held (ADR-0023)'
};
// Cause-neutral fallback for a bare `true` (or any unrecognised value): still a
// hold, but asserts no cause it cannot vouch for.
const HOLD_PROGRESSION_REASON_GENERIC = 'progression held';

function holdProgressionReason(cause) {
  return HOLD_PROGRESSION_REASONS[cause] || HOLD_PROGRESSION_REASON_GENERIC;
}
