// Load calculator: turns prescribed % ranges + benchmarks → kg ranges; auto-adjust + readiness.
// NOTE: Deload no longer scales intensity. Per Lattice (see docs/adr/0003-deload-as-volume-cut.md)
// deload weeks cut volume (sets) and hold intensity. The volume cut is applied in session-rules.js
// when building the session; this module is purely about per-rep kg.
import { Storage, dateOf } from './storage.js';
import { daysBetween } from './dates.js';
// Only the pain-severity helper, for holdProgressionFor below. Direction is
// loads → monitoring and must stay that way.
import { painCheckInSignal, isSoreOn } from './monitoring.js';
import { armedOn, ceilingKg } from './tweak-return.js';
import { hasNumber, isEffort, wasDone } from './exercise-inputs.js';
import { liftOf, lastTested } from './max-tests.js';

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
    // ADR-0015 addendum (2026-08-06) / IB-058: no check-in reads Normal, not Lighter. "No check-in" =
    // NONE of the three tapped, which includes a pain-only day: read as the straight 3 that a missing
    // answer counts as below, it would be Lighter (pain has its own gates, ADR-0014). Deliberately looser
    // than monitoring.js's readinessScore, which needs all three; don't align them. That suits a 28-day
    // baseline, but here it would turn sleep 1 + soreness 1 with fatigue forgotten into Normal.
    if (!['sleep', 'soreness', 'fatigue'].some(k => readiness?.[k] != null)) return { multiplier: 1.0, label: 'Normal', key: 'normal' };
    const { sleep = 3, soreness = 3, fatigue = 3 } = readiness;
    const avg = (sleep + soreness + fatigue) / 3;
    if (avg >= 4.5) return { multiplier: 1.05, label: 'Push', key: 'push', avg };
    if (avg >= 3.5) return { multiplier: 1.00, label: 'Normal', key: 'normal', avg };
    if (avg >= 2.5) return { multiplier: this.LIGHTER, label: 'Lighter', key: 'lighter', avg };
    return { multiplier: 0,  label: 'Suggest rest / mobility only', key: 'rest', avg };
  },

  // ===== Layoff decay (ADR-0008) =====
  // Decay a previous-actual seed for time off *that session type*: full credit
  // within the grace window, then −3% per week, floored at ×0.85 (after 45 days).
  // Guards the classic pulley-injury trigger of resuming at full load after a layoff.
  // A load that starts mid-band takes the same cut, counted from the last time the lift
  // was done at all (ADR-0025).
  layoffDecay(daysSincePrevious) {
    if (daysSincePrevious == null || daysSincePrevious <= LAYOFF_GRACE_DAYS) return 1.0;
    return Math.max(LAYOFF_FLOOR, 1 - LAYOFF_DECAY_PER_WEEK * (daysSincePrevious - LAYOFF_GRACE_DAYS) / 7);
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
    let isAddedWeight = false;

    if (exercise.kind === 'hangboard') {
      baseMax = benchmarks.maxHang20mm; // added kg, may be negative
      isAddedWeight = true;
    } else if (exercise.kind === 'pullup') {
      baseMax = benchmarks.pullup1RM; // added kg
      isAddedWeight = true;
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
      isAddedWeight,
      baseMax,
      bodyweight: bw,
      addedKgRange: [lo, hi],
      // Total system weight (info only) — derived from the same clamped bounds.
      totalKgRange: [round(bw + lo), round(bw + hi)],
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
  //   (1) prev-actual seed, (2) layoff decay, (3) auto-adjust or a full step,
  //   (4) readiness, and last of all (5) the finger-tweak ceiling, when a return is
  //   running.
  // Deload weeks cut volume (handled in session-rules.js), not intensity — kg is held constant.
  // Every multiplier goes through scaleLoad, never a bare `*`: added kg is SIGNED,
  // and below zero (assistance) a bare multiply inverts the lever (ADR-0021).
  // holdProgression (ADR-0014, + ADR-0009 addendum 2026-07-30, + ADR-0019):
  // holds the day's two REWARD levers, the targets-hit step and the readiness
  // Push. The CORRECTIVE ±5% RPE thermostat still runs. Any truthy value holds; pass
  // a CAUSE and the reason trail names it (see HOLD_PROGRESSION_REASONS at the
  // bottom of this file for the causes and why the cause matters). Callers decide
  // *when* to hold; this module only decides what a hold does and how it reads.
  // preBreakKg (ADR-0023): the load from before a break that no session has repeated since.
  // tweakCeiling (ADR-0017): { pct, kg } from tweakCeilingFor, or null.
  // testedOn (ADR-0025): the day of a max test that set the previous actual aside, or
  // null. Only the trail reads it; the caller has already dropped the actual.
  // lastLoad (ADR-0014): the most today's load may be because of pain, or null. It is what this
  // lift was last trained with, in whatever session, as { kg, daysOff }.
  // lastTick: { kg, date } of the load that the last session showed, if that one was only marked completed.
  // wasSore: pain at the last check-in, and no answer since (ADR-0014).
  // soreStart: because of pain, the loads of this phase have not started yet. 'over' if they start
  // today, 'unanswered' if they wait for a check-in without pain. For the trail.
  resolveEffective({ exercise, previousActualKg, previousAvgRpe, previousActualSets = null, previousActualReps = null, lastTick = null, daysSincePrevious = null, preBreakKg = null, readinessMultiplier = 1.0, benchmarks = null, holdProgression = false, tweakCeiling = null, testedOn = null, lastLoad = null, wasSore = false, soreStart = null }) {
    const base = this.prescribeLoadKg(exercise, benchmarks);
    if (!base) return null;

    // ADR-0013: every trail begins with what the percentages are of (Today lists it under "Why … kg?"),
    // and says so if the last load was above the range. The max is then the thing to look at, but with
    // pain or during a finger-tweak return (ADR-0017) nothing may point at a max test.
    const reason = [base.conventionNote];
    const range = base.addedKgRange;
    if (!tweakCeiling && previousActualKg != null && previousActualKg > range[1]) {
      reason.push(`your last load was above this phase's range${isPain(holdProgression) || wasSore ? '' : '. If it felt on target, your saved max may be out of date'}`);
    }

    // What the athlete sees. Under a finger-tweak ceiling the range is capped as well,
    // so the card can't advertise a load the suggestion refuses to give.
    const shown = tweakCeiling
      ? { range: range.map(v => Math.min(v, tweakCeiling.kg)), tweakCeiling }
      : { range };

    // Nothing may lift today's load above the suggested one: with pain, on a Lighter day, in a recovery
    // week or a taper, and on the first day back. So the card names it as the most, without the range.
    const isBack = this.layoffDecay(daysSincePrevious) < 1, isMost = !!holdProgression || wasSore || readinessMultiplier < 1 || isBack;

    // C3: when readiness score says "rest", signal that to the UI rather than suggesting 0 kg.
    if (readinessMultiplier <= 0) return { suggestedKg: null, restSuggested: true, ...shown, reason };

    let kg;
    // The most today's load may rise to. A first session has no last load to rise from.
    let cap = null;

    if (previousActualKg != null) {
      const assisted = previousActualKg < 0;
      const decay = this.layoffDecay(daysSincePrevious);
      const seed = scaleLoad(previousActualKg, decay);
      const adj = this.autoAdjust(previousAvgRpe, exercise.rpeRange);
      let autoText = assisted && adj !== 1 ? `, auto-adj → ${assistanceChange(adj)}` : ` × auto-adj ${adj.toFixed(3)}`;
      kg = scaleLoad(seed, adj);
      cap = {
        kg: scaleLoad(seed, MAX_SESSION_PROGRESS),
        text: seed < 0 ? `${assistanceChange(MAX_SESSION_PROGRESS)} per session` : '+5% of the added kg per session'
      };

      // ADR-0023: one step is 2.5% of what the athlete HOLDS, not of the kilos added.
      const step = LOAD_STEP * (base.bodyweight + seed);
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
        // A step is about as big as the cut after a break or on a Lighter day and would
        // cancel it, so both of those hold the step.
        const held = holdProgression || (decay < 1 && 'layoff') || (readinessMultiplier < 1 && 'lighter');
        // Steps stop at the top of the range. Past it only the logged RPE could stop
        // them, and someone who always logs "on target" would climb all phase long.
        // After a break they first stop at the load from before it.
        const returning = preBreakKg != null && previousActualKg < preBreakKg && preBreakKg < range[1];
        const top = returning ? preBreakKg : range[1];
        const stepped = Math.min(seed + step, top);
        if (held) {
          if (adj === 1) reason.push(holdProgressionReason(held));
        } else if (previousAvgRpe === exercise.rpeRange[1]) {
          // A step costs most of an RPE point, so from the very top of the target it
          // lands above it, gets taken back, and comes round again two weeks later.
          reason.push('targets hit, but at the top of the RPE target — same load again');
        } else if (stepped > kg) {
          kg = stepped;
          autoText = '';
          // Let the step through the cap, but nothing on top of it: no Push on a full step.
          if (stepped > cap.kg) cap = { kg: stepped, text: 'one step per session' };
          const stop = returning ? 'the load before your break' : 'the top of the range';
          reason.push(`targets hit → +2.5% of total load${stepped < seed + step ? `, up to ${stop}` : ''}`);
        } else if (adj === 1) {
          reason.push('targets hit, but no step goes above this phase\'s range');
        } else if (!tweakCeiling && !wasSore && previousActualKg <= range[1] && seed + step > range[1]) {
          // What is left of the easy-week lever here is 5% of the added kg, which rounds
          // to nothing on a light load. The max is the thing to fix. Not said with pain, or
          // during a finger-tweak return, which exists to prevent a max test.
          reason.push('easy at the top of the range — your saved max may be out of date');
        }
      }
      const decayText = assisted ? `→ ${assistanceChange(decay)}` : `×${decay.toFixed(2)}`;
      reason.push(`prev ${kgText(previousActualKg)}${autoText} (RPE ${previousAvgRpe ?? '—'})`);
      if (decay < 1) reason.push(`layoff decay ${decayText} (${daysSincePrevious} days since the last session that counts)`);
      if (soreStart === 'unanswered') reason.push('that session was after a check-in with pain. One without pain starts this phase\'s loads');
    } else {
      // start at midpoint of range
      kg = (range[0] + range[1]) / 2;
      reason.push(`midpoint of range ${rangeText(range)}`);
      if (testedOn) reason.push(`you tested your max on ${testedOn}, after your last session like this (ADR-0025)`);
      if (soreStart === 'over') reason.push('your last session like this was after a check-in with pain, so its load doesn\'t count');
      const cut = this.layoffDecay(daysSincePrevious);
      if (cut < 1) {
        reason.push(`layoff decay ${kg < 0 ? `→ ${assistanceChange(cut)}` : `×${cut.toFixed(2)}`} (${daysSincePrevious} days since you last did this lift)`);
        kg = scaleLoad(kg, cut);
      }
    }

    // The last session was only marked completed (IB-154). Nobody says how its load went, so at most one step on from it.
    if (lastTick) {
      const most = lastTick.kg + LOAD_STEP * (base.bodyweight + lastTick.kg), canStep = !tweakCeiling && kg < range[1];
      if (!cap || most < cap.kg) cap = { kg: most, text: `one step above the ${kgText(lastTick.kg)} shown on ${lastTick.date}` };
      if (!holdProgression) reason.push(`you marked your last session like this completed without numbers${canStep ? '. Log them to step up' : ''}`);
    }

    // Nothing goes past the load from before a break until a session has repeated it (ADR-0023): no Push, and no easy session.
    if (preBreakKg != null && preBreakKg < cap?.kg) cap = { kg: preBreakKg, text: `${kgText(preBreakKg)}, the load before your break` };

    // A new phase is no reason to load a sore finger with more than last time (ADR-0014).
    if (lastLoad) {
      const cut = this.layoffDecay(lastLoad.daysOff), most = scaleLoad(lastLoad.kg, cut), isSore = isPain(holdProgression);
      if (most < kg) {
        kg = most;
        reason.push(`${isSore ? holdProgressionReason(holdProgression) : 'your last check-in was with pain'}: no more than your last load, ${kgText(lastLoad.kg)}${cut < 1 ? `, less ${lastLoad.daysOff} days off` : ''}${isSore || tweakCeiling ? '' : '. One without pain starts this phase\'s loads'}`);
      }
    }

    // ADR-0019 (IB-064): a hold stops BOTH reward levers — the +2.5% step above
    // and the readiness Push here. Only values above 1.0 are clamped, so Lighter
    // still applies (rest has already returned). The line names no cause because
    // it also shows on a sore-finger day in an ordinary loading week. After pain, and
    // no answer since, a phase starts without the Push as well (ADR-0014). On the first day
    // back it would take back the cut, like the step (ADR-0023).
    const isAfterPain = !!lastLoad || (wasSore && previousActualKg == null);
    if ((holdProgression || isAfterPain || isBack) && readinessMultiplier > 1.0) {
      reason.push(`readiness Push held — ×${readinessMultiplier} not applied (ADR-0019)`);
      readinessMultiplier = 1.0;
    }

    if (readinessMultiplier !== 1.0) {
      kg = scaleLoad(kg, readinessMultiplier);
      reason.push(`readiness ×${readinessMultiplier}${kg < 0 ? ` → ${assistanceChange(readinessMultiplier)}` : ''}`);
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

    // ADR-0017: last, and only ever downward, so everything above can take the load
    // lower still but nothing can push it past the ceiling. It has to be a clamp on
    // the final kg: lowering the band alone changes nothing for an athlete with
    // history, because the seed is their last actual, not the band.
    if (tweakCeiling && kg > tweakCeiling.kg) {
      kg = tweakCeiling.kg;
      reason.push(`finger-tweak return — capped at ${Math.round(tweakCeiling.pct * 100)}% of total max (ADR-0017, app convention)`);
    }

    return { suggestedKg: round(kg), ...shown, isMost, isAfterPain, isPushed: readinessMultiplier > 1, reason };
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
  resolveForDay({ exercise, exerciseIndex, sessionId, dateISO, days, readinessMultiplier = 1.0, benchmarks = null, holdProgression = false }) {
    const list = days || [], bm = benchmarks ?? Storage.get().benchmarks;
    const lift = liftOf(exercise), tested = lastTested(bm, lift, dateISO);
    // Only marked completed, without a number: that is no time off, but no load to go on from (ADR-0008, IB-154). It
    // says nothing if the exercise may have been skipped (a note, numbers on other exercises only), or if the day held
    // the loads down (a sore finger or elbow, a Lighter day).
    const wasTicked = (date, day, ex) => day.status === 'completed' && ex.suggestedKg != null && !ex.notes && !day.sessionNotes && !day.exercises.some(({ actual }) => hasNumber(actual))
      && this.computeReadinessMultiplier(day.readiness).multiplier >= 1 && !isSoreOn(list, date, tested);
    const done = [], ticks = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const [d, entry] = list[i];
      if (d >= dateISO) continue;
      const stored = carriesOnFrom(entry, { exercise, exerciseIndex, sessionId });
      // A day that was opened (a check-in, "missed") but has no load says nothing about
      // the last load. Taking it for the last session restarted from the middle of the
      // range: 9 kg that felt too hard came back as 11.
      if (stored?.actual?.kg != null) done.push({ date: d, actual: stored.actual, phase: entry.phase });
      else if (stored && wasTicked(d, entry, stored)) ticks.push({ date: d, kg: stored.suggestedKg, at: dateOf(entry, 'status', entry.status) });
    }
    // ADR-0025: a max tested since a session says more than its load does, so the load
    // starts again mid-band. On the day of the test the logged sets stand.
    const since = done.filter(({ date }) => !(tested > date));
    const testedOn = done.length && !since.length ? tested : null;
    // Such days hold a phase back and say nothing about its load, so it starts as soon as the finger
    // is fine, and so does the next block of that phase (ADR-0014). Not if one of them felt too hard
    // even so, or if the last one came within a step of the start. And after a finger-tweak return
    // the phase goes on step by step (ADR-0017).
    const otherPhase = iso => list.findLast(([d, { phase }]) => d < iso && phase && phase !== since[0].phase)?.[0];
    const startsPhase = !since.length || otherPhase(dateISO) > since[0].date;
    const blockFrom = since.length ? otherPhase(since[0].date) : null, block = since.filter(({ date }) => !(blockFrom > date)); // a long cycle has two Build blocks
    const { armedAt } = bm?.fingerTweak || {}, hadReturn = !startsPhase && armedAt <= dateISO && armedAt > block.at(-1).date;
    const effortOf = ({ rpe }) => (isEffort(rpe) ? rpe : null); // an 85 from before the fields checked it says nothing
    const [lo, hi] = this.prescribeLoadKg(exercise, bm)?.addedKgRange || [], isBelowStart = ({ kg }) => kg + LOAD_STEP * (bm.bodyweight + kg) < (lo + hi) / 2;
    const isSore = isPain(holdProgression), wasSore = isSoreOn(list, dateISO, tested);
    const heldBack = !isSore && !hadReturn && block.length > 0 && isBelowStart(block[0].actual) && block.every(({ date, actual }) =>
      isSoreOn(list, date, tested) && !armedOn(bm, date) && this.autoAdjust(effortOf(actual), exercise.rpeRange) >= 1);
    const [prev] = heldBack && (startsPhase || !wasSore) ? [] : since;
    const prevActual = prev?.actual ?? {};
    const tick = ticks[0]?.date > (done[0]?.date ?? '') && !(tested > ticks[0].date) ? ticks[0] : null;
    // Without a logged load to go on from, the load comes from the max. The one that the tick showed came from the old max.
    const isNewMax = !prev && dateOf(bm, lift, bm?.[lift]) > tick?.at;
    // Steps lead back to the load from before a break until a session has repeated it (ADR-0023). A long break takes more than one.
    // The page shows half kilos, so 42 repeats a 42.2 that was typed in.
    const loads = [...since.map(({ date, actual }) => ({ date, kg: round(actual.kg) })), ...ticks.filter(({ date }) => !(tested > date))].sort((a, b) => b.date.localeCompare(a.date));
    const beforeBreak = prev && loads.find(({ date, kg }, i) =>
      i > 0 && this.layoffDecay(daysBetween(date, loads[i - 1].date)) < 1 && loads.slice(0, i).every(later => later.kg < kg));
    const lifted = lastLifted(list, lift, tested, dateISO), daysOff = lifted ? daysBetween(lifted, dateISO) : null;
    // Sore today: no more than last time, if that was with a sore finger too or in another phase. And
    // no answer since the pain is no reason to start a phase.
    const limits = lastLoads(list, lift, dateISO).filter(({ date }) => (isSore ? startsPhase || isSoreOn(list, date, tested) : startsPhase && wasSore));
    const options = {
      exercise,
      previousActualKg: prevActual.kg ?? null,
      previousAvgRpe: effortOf(prevActual),
      previousActualSets: prevActual.sets ?? null,
      previousActualReps: prevActual.reps ?? null,
      lastTick: isNewMax ? null : tick,
      daysSincePrevious: prev ? daysBetween((tick ?? prev).date, dateISO) : daysOff,
      preBreakKg: beforeBreak?.kg ?? null,
      readinessMultiplier,
      benchmarks,
      holdProgression,
      tweakCeiling: this.tweakCeilingFor({ exercise, dateISO, benchmarks }),
      testedOn,
      lastLoad: limits.length ? { kg: Math.min(...limits.map(({ kg }) => kg)), daysOff } : null,
      wasSore,
      soreStart: heldBack && !startsPhase ? (wasSore ? 'unanswered' : 'over') : null
    };
    const load = this.resolveEffective(options);
    // Is the load lower because of the time off? Today's note on a break may only say so if it is.
    const { suggestedKg } = this.resolveEffective({ ...options, daysSincePrevious: null, lastLoad: options.lastLoad && { ...options.lastLoad, daysOff: null } }) ?? {};
    // Does the load stay the same only because there were fewer sets last time, like in a recovery week, or because
    // they or the RPE weren't logged (ADR-0023)? Then all of it on target would mean more kilos today. A session that
    // was only ticked has a line of its own, an easy one that went up needs none, and a day whose load is the most asks for no more.
    const { prescribedSets: sets, prescribedReps: reps, rpeRange } = exercise, { previousActualSets: didSets, previousActualReps: didReps, previousAvgRpe: rpe } = options;
    const short = [didSets != null && didSets < sets && `${didSets} of today's ${sets} sets`, didReps != null && didReps < reps && `${didReps} of today's ${reps} reps per set`].filter(Boolean).join(' and ');
    const missing = [didSets == null && 'sets', rpe == null && 'RPE'].filter(Boolean), unlogged = `you logged no ${missing.join(' and no ')}`, both = missing.length > 1 && 'both';
    const onTarget = { ...options, previousActualSets: sets, previousActualReps: reps, previousAvgRpe: rpe ?? rpeRange?.[0] };
    const wentUp = load && this.autoAdjust(rpe, rpeRange) > 1 && load.suggestedKg > options.previousActualKg;
    if (load && !load.isMost && !options.lastTick && !wentUp && (short || missing.length) && this.resolveEffective(onTarget).suggestedKg > load.suggestedKg) {
      load.reason.push(short ? `last time had ${short}${missing.length ? `, and ${unlogged}` : ''}. Do them all${missing.length ? ` and log ${both || `the ${missing[0]}`}` : ''} to step up`
        : `${unlogged} last time. Log ${both || (missing[0] === 'sets' ? 'them' : 'it')} to step up`);
    }
    // A Push can also end at the cap of a step, at the max or in the rounding. Then no kilo comes from it (IB-233).
    const isRaised = !!load?.isPushed && load.suggestedKg > this.resolveEffective({ ...options, readinessMultiplier: 1 }).suggestedKg;
    return load && { ...load, isRaised, isEased: load.suggestedKg < suggestedKg };
  }
};

// The stored exercise on an earlier day that today's exercise carries on from, or null.
// Normally the same place in the same session. A matchByName exercise (the Thursday hangs,
// ADR-0026) keeps its own history whatever session it sat in: hybrid Base alternates two
// Thursday sessions, and finding only every second one would read as a two-week layoff.
function carriesOnFrom(entry, { exercise, exerciseIndex, sessionId }) {
  if (exercise?.matchByName) {
    const same = (entry?.exercises || []).filter(e => e.name === exercise.name);
    return same.find(e => e.actual?.kg != null) ?? same[0] ?? null;
  }
  const stored = entry?.sessionId === sessionId ? entry.exercises?.[exerciseIndex] : null;
  return stored && sameKind(stored, exercise) ? stored : null;
}

function round(x) { return Math.round(x * 2) / 2; } // 0.5 kg precision

// For the reasons: a load below zero is help.
const kgText = kg => (kg < 0 ? `${-kg}kg of assistance` : `${kg}kg`);
const rangeText = ([low, high]) => (high <= 0 ? `${-high}–${kgText(low)}` : low < 0 ? `${kgText(low)} to ${high}kg` : `${low}–${high}kg`);

const isPain = cause => /^pain/.test(cause);

// ADR-0025: a pull-up test sits where that Monday's pull-ups usually do, and its result is
// a max, not a working load. Days stored without a kind still match.
function sameKind(stored, exercise) {
  return !stored?.kind || stored.kind === exercise.kind;
}

// The last day before dateISO on which a lift was done in any form: sets in any session,
// or a test (`tested`). Null when this plan's log doesn't go back that far, because it
// can't show what was trained under another plan since then.
function lastLifted(days, lift, tested, dateISO) {
  const done = days.filter(([d, entry]) => d < dateISO && entry?.exercises?.some(ex =>
    liftOf(ex) === lift && wasDone(entry, ex))).map(([d]) => d);
  const last = [...done, tested].filter(Boolean).sort().pop(), start = days.find(([, entry]) => !entry?.isElsewhere)?.[0];
  return last && start && start <= last ? last : null;
}

// The heaviest set of a lift on the latest earlier day that has one, in any session, as { date, kg }. If
// the lift was done since then without its kilos, the load that its page showed comes with it, because
// nobody says how that one went. A max test is no training load.
function lastLoads(days, lift, dateISO) {
  const latest = kgOf => {
    const loads = entry => (entry?.exercises || []).filter(ex => ex?.kind !== 'test' && liftOf(ex) === lift).map(ex => kgOf(ex, entry)).filter(kg => kg != null);
    const last = days.findLast(([d, entry]) => d < dateISO && loads(entry).length);
    return last ? { date: last[0], kg: Math.max(...loads(last[1])) } : null;
  };
  const logged = latest(ex => ex.actual?.kg), shown = latest((ex, entry) => (ex.actual?.kg == null && wasDone(entry, ex) ? ex.suggestedKg : null));
  return [logged, shown].filter(load => load && !(load.date < logged?.date));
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

// ADR-0008 layoff-decay constants. App convention (like the readiness multipliers,
// see docs/knowledge-gaps.md KG-C7) — direction is evidence-backed, exact numbers
// are not. Permanent, not awaiting calibration (ADR-0020).
const LAYOFF_GRACE_DAYS = 10;
const LAYOFF_DECAY_PER_WEEK = 0.03;
const LAYOFF_FLOOR = 0.85;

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
  // holdProgressionFor can't see these two (ADR-0023). It can also be somebody who trained: a Lighter day,
  // or one with pain, that was only marked completed doesn't count (IB-154).
  layoff: `no load logged in over ${LAYOFF_GRACE_DAYS} days — progression held (ADR-0023)`,
  lighter: 'Lighter check-in — progression held (ADR-0023)'
};
// Cause-neutral fallback for a bare `true` (or any unrecognised value): still a
// hold, but asserts no cause it cannot vouch for.
const HOLD_PROGRESSION_REASON_GENERIC = 'progression held';

function holdProgressionReason(cause) {
  return HOLD_PROGRESSION_REASONS[cause] || HOLD_PROGRESSION_REASON_GENERIC;
}
