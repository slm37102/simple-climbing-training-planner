// Load calculator: turns prescribed % ranges + benchmarks → kg ranges; auto-adjust + readiness.
// NOTE: Deload no longer scales intensity. Per Lattice (see docs/adr/0003-deload-as-volume-cut.md)
// deload weeks cut volume (sets) and hold intensity. The volume cut is applied in program.js
// when building the session; this module is purely about per-rep kg.
import { Storage } from './storage.js';
import { daysBetween } from './dates.js';
// Only the pain-severity helper, for holdProgressionFor below. Direction is
// loads → monitoring and must stay that way.
import { painCheckInSignal } from './monitoring.js';
import { armedOn, ceilingKg, checkIn } from './tweak-return.js';
import { isEffort, wasDone } from './exercise-inputs.js';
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
  // through its Monday when that is no retest (`retestOff` in program.js).
  holdProgressionFor({ ctx = null, dayLog = null, session = null } = {}) {
    const pain = painCheckInSignal(dayLog?.readiness?.pain);
    if (pain) return pain.key;
    if (ctx?.retest) return 'retest';
    if (ctx?.deload) return 'deload';
    if (ctx?.phase === 'taper') return 'taper';
    if (session?.deloadNote) return 'early-cut';
    return null;
  },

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
  // Deload weeks cut volume (handled in program.js), not intensity — kg is held constant.
  // Every multiplier goes through scaleLoad, never a bare `*`: added kg is SIGNED,
  // and below zero (assistance) a bare multiply inverts the lever (ADR-0021).
  // holdProgression (ADR-0014, + ADR-0009 addendum 2026-07-30, + ADR-0019):
  // holds the day's two REWARD levers, the targets-hit step and the readiness
  // Push. The CORRECTIVE ±5% RPE thermostat still runs. Any truthy value holds; pass
  // a CAUSE and the reason trail names it (see HOLD_PROGRESSION_REASONS at the
  // bottom of this file for the causes and why the cause matters). Callers decide
  // *when* to hold; this module only decides what a hold does and how it reads.
  // daysSincePrevious: since the previous actual. More than ten hold the step.
  // daysOff (ADR-0031): the longest stretch without this lift since then. It sets the cut.
  // afterLighter: the last session was on a Lighter day, and the previous actual is from before it.
  // wayBack: the most that the way back from a break or from weeks with pain allows today, as
  // { kg, why }, or null.
  // tweakCeiling (ADR-0017): { pct, kg } from tweakCeilingFor, or null.
  // testedOn (ADR-0025): the day of a max test that set the previous actual aside, or
  // null. Only the trail reads it; the caller has already dropped the actual.
  // lastLoad (ADR-0014): what this lift was last trained with, in whatever session, as
  // { kg, daysOff }, when a sore finger allows no more than that today.
  // lateStart: why the loads of this phase only start today, 'sore' or 'light' for the last session
  // like this, or 'unanswered' if they wait for a check-in without pain. For the trail.
  resolveEffective({ exercise, previousActualKg, previousAvgRpe, previousActualSets = null, previousActualReps = null, daysSincePrevious = null, daysOff = daysSincePrevious, afterLighter = false, wayBack = null, readinessMultiplier = 1.0, benchmarks = null, holdProgression = false, tweakCeiling = null, testedOn = null, lastLoad = null, lateStart = null }) {
    const base = this.prescribeLoadKg(exercise, benchmarks);
    if (!base) return null;

    // ADR-0013: state the total-load convention in the trail every time (Today
    // lists it under "Why … kg?"), plus a migration note — but only while the
    // previous actual actually sits above the new range top, the exact
    // situation the note explains (spec §3 scopes it to "the first sessions
    // after the switch"; this bound makes it naturally transient — it clears
    // as soon as the benchmark refreshes or the working load falls in range).
    // Not during a finger-tweak return (ADR-0017): a refresh is a max-hang test, the
    // one thing that state exists to prevent.
    const reason = [base.conventionNote];
    // The hang percentages come from climbing coaches, these don't (IB-039).
    if (exercise.kind === 'pullup') reason.push('A general strength-training rule of thumb. If it feels wrong, trust your effort score.');
    const range = base.addedKgRange;
    if (!tweakCeiling && previousActualKg != null && previousActualKg > range[1]) {
      reason.push('ADR-0013: ranges re-based to total-load convention — if RPE stays in-range at loads above the new range top, your benchmark may be due for a refresh (ADR-0012 micro-retest).');
    }

    // What the athlete sees. Under a finger-tweak ceiling the range is capped as well,
    // so the card can't advertise a load the suggestion refuses to give.
    const shown = tweakCeiling
      ? { range: range.map(v => Math.min(v, tweakCeiling.kg)), tweakCeiling }
      : { range };

    // C3: when readiness score says "rest", signal that to the UI rather than suggesting 0 kg.
    if (readinessMultiplier <= 0) return { suggestedKg: null, restSuggested: true, ...shown, reason };

    // ADR-0023: one step is 2.5% of what the athlete HOLDS, not of the kilos added.
    const stepAt = load => LOAD_STEP * (base.bodyweight + load);
    const lost = this.breakSteps(daysOff);
    const lostText = `${daysOff} days without this lift → −${lost * LOAD_STEP * 100}% of total load (ADR-0031)`;

    let kg;
    // The most today's load may rise to. A first session has no last load to rise from.
    let cap = null;

    if (previousActualKg != null) {
      const seed = previousActualKg - lost * stepAt(previousActualKg);
      const assisted = seed < 0;
      const adj = this.autoAdjust(previousAvgRpe, exercise.rpeRange);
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
        const held = holdProgression || (afterLighter && 'after-lighter')
          || (daysSincePrevious > HOLD_AFTER_DAYS && 'layoff') || (readinessMultiplier < 1 && 'lighter');
        // Steps stop at the top of the range. Past it only the logged RPE could stop
        // them, and someone who always logs "on target" would climb all phase long.
        const stepped = Math.min(seed + step, range[1]);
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
          reason.push(`targets hit → +2.5% of total load${stepped < seed + step ? ', up to the top of the range' : ''}`);
        } else if (adj === 1) {
          reason.push('targets hit, but steps stop at the top of this phase\'s range');
        } else if (!tweakCeiling && previousActualKg <= range[1] && seed + step > range[1]) {
          // What is left of the easy-week lever here is 5% of the added kg, which rounds
          // to nothing on a light load. The max is the thing to fix. Not said during a
          // finger-tweak return, which exists to prevent a max test.
          reason.push('easy at the top of the range — your saved max may be out of date');
        }
      }
      reason.push(`prev ${previousActualKg}kg${autoText} (RPE ${previousAvgRpe ?? '—'})`);
      if (lateStart === 'unanswered') reason.push('that session was after a check-in with pain. One without pain starts this phase\'s loads');
    } else {
      // start at midpoint of range
      kg = (range[0] + range[1]) / 2;
      reason.push(`midpoint of range ${range[0]}–${range[1]}kg`);
      if (testedOn) reason.push(`you tested your max on ${testedOn}, after your last session like this (ADR-0025)`);
      if (lateStart === 'sore') reason.push('your last session like this was after a check-in with pain, so its load doesn\'t count');
      if (lateStart === 'light') reason.push('your last session like this was on a Lighter day, so its load doesn\'t count');
      kg -= lost * stepAt(kg);
    }
    if (lost) reason.push(lostText);

    // A new phase is no reason to load a sore finger with more than last time (ADR-0014).
    if (lastLoad) {
      const steps = this.breakSteps(lastLoad.daysOff), most = lastLoad.kg - steps * stepAt(lastLoad.kg), isSore = isPain(holdProgression);
      if (most < kg) {
        kg = most;
        reason.push(`${isSore ? holdProgressionReason(holdProgression) : 'your last check-in was with pain'}: no more than your last load, ${lastLoad.kg}kg${steps ? `, less ${lastLoad.daysOff} days off` : ''}${isSore || tweakCeiling ? '' : '. One without pain starts this phase\'s loads'}`);
      }
    }

    // ADR-0031. Before the check-in counts, so that a Lighter day is lighter here too.
    const isAtLimit = !!wayBack && kg >= wayBack.kg;
    if (isAtLimit && kg > wayBack.kg) {
      kg = wayBack.kg;
      reason.push(wayBack.why);
    }

    // ADR-0019 (IB-064): a hold stops BOTH reward levers — the +2.5% step above
    // and the readiness Push here. Only values above 1.0 are clamped, so Lighter
    // still applies (rest has already returned). The line names no cause because
    // it also shows on a sore-finger day in an ordinary loading week.
    if ((holdProgression || lastLoad || isAtLimit) && readinessMultiplier > 1.0) {
      reason.push(`readiness Push held — ×${readinessMultiplier} not applied (ADR-0019)`);
      readinessMultiplier = 1.0;
    }

    if (readinessMultiplier !== 1.0) {
      const scaled = scaleLoad(kg, readinessMultiplier), stepDown = kg - stepAt(kg);
      // A share of the added kilos is next to nothing on a light load, so a Lighter day takes a
      // step at least (ADR-0031).
      const isStep = readinessMultiplier < 1 && stepDown < scaled;
      kg = isStep ? stepDown : scaled;
      reason.push(isStep ? 'Lighter check-in → −2.5% of total load' : `readiness ×${readinessMultiplier}${kg < 0 ? ` → ${assistanceChange(readinessMultiplier)}` : ''}`);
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
      reason.push(`clamped to benchmark ${base.baseMax}kg (negative-benchmark safety cap)`);
    }

    // ADR-0017: last, and only ever downward, so everything above can take the load
    // lower still but nothing can push it past the ceiling. It has to be a clamp on
    // the final kg: lowering the band alone changes nothing for an athlete with
    // history, because the seed is their last actual, not the band.
    if (tweakCeiling && kg > tweakCeiling.kg) {
      kg = tweakCeiling.kg;
      reason.push(`finger-tweak return — capped at ${Math.round(tweakCeiling.pct * 100)}% of total max (ADR-0017, app convention)`);
    }

    return { suggestedKg: round(kg), ...shown, reason };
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
    const done = [];
    const list = days || [], bm = benchmarks ?? Storage.get().benchmarks;
    for (let i = list.length - 1; i >= 0; i--) {
      const [d, entry] = list[i];
      if (d >= dateISO) continue;
      const actual = carriesOnFrom(entry, { exercise, exerciseIndex, sessionId })?.actual;
      // A day that was opened (a check-in, "missed") but has no load says nothing about
      // the last load. Taking it for the last session restarted from the middle of the
      // range: 9 kg that felt too hard came back as 11.
      if (actual?.kg == null) continue;
      done.push({ date: d, actual, phase: entry.phase, wasLight: this.isLighterDay(entry) });
    }
    // ADR-0025: a max tested since a session says more than its load does, so the load
    // starts again mid-band. On the day of the test the logged sets stand.
    const lift = liftOf(exercise);
    const tested = lastTested(bm, lift, dateISO);
    const since = done.filter(({ date }) => !(tested > date));
    const testedOn = done.length && !since.length ? tested : null;
    const effortOf = ({ rpe }) => (isEffort(rpe) ? rpe : null); // an 85 from before the fields checked it says nothing
    const { armedAt } = bm?.fingerTweak || {}, returnFrom = armedAt <= dateISO ? armedAt : null;
    // A Lighter day lowers that day's load and no other (ADR-0031): the next one is worked out from
    // the last normal day. Unless even the lighter load was too hard, or a finger-tweak return has
    // begun by then, which goes step by step from there (ADR-0017).
    const wasTooHard = ({ actual }) => this.autoAdjust(effortOf(actual), exercise.rpeRange) < 1;
    const counts = session => !session.wasLight || wasTooHard(session) || (!!returnFrom && session.date >= returnFrom);
    // The finger is sore from a check-in with pain until one without, or until a max is tested. A
    // day without one says nothing.
    const isSoreOn = date => checkIn(list.findLast(([d, entry]) => d <= date && !(tested > d) && checkIn(entry))?.[1]) === 'flare';
    // Such days hold a phase back and say nothing about its load, so it starts as soon as the finger
    // is fine, and so does the next block of that phase (ADR-0014). Not if one of them felt too hard
    // even so, or if the last one came within a step of the start. And after a finger-tweak return
    // the phase goes on step by step (ADR-0017), but the next block doesn't.
    const otherPhase = iso => list.findLast(([d, { phase }]) => d < iso && phase && phase !== since[0].phase)?.[0];
    const isNewBlock = !since.length || otherPhase(dateISO) > since[0].date;
    const blockFrom = since.length ? otherPhase(since[0].date) : null, block = since.filter(({ date }) => !(blockFrom > date)); // a long cycle has two Build blocks
    const hadReturn = !isNewBlock && !!returnFrom && returnFrom > block.at(-1).date;
    const [lo, hi] = this.prescribeLoadKg(exercise, bm)?.addedKgRange || [], isAtStart = ({ actual: { kg } }) => kg + LOAD_STEP * (bm.bodyweight + kg) >= (lo + hi) / 2;
    const isSore = isPain(holdProgression), wasSore = isSoreOn(dateISO), lastCounted = block.find(counts);
    const wasHeld = ({ date }) => (armedOn(bm, date) ? isNewBlock : isSoreOn(date));
    const heldBack = !isSore && !hadReturn && block.length > 0 && !(lastCounted && isAtStart(lastCounted))
      && block.every(session => !counts(session) || (wasHeld(session) && !wasTooHard(session)));
    // After Lighter days alone, the last normal day of an earlier Build block still counts.
    const startsNow = heldBack && (isNewBlock || !wasSore) && (block.some(wasHeld) || !since.some(counts));
    const prev = startsNow ? null : since.find(counts) ?? since[0];
    const prevActual = prev?.actual ?? {};
    const lifted = liftedOn(list, lift, tested, dateISO), from = prev?.date ?? lifted.at(-1);
    // Sore today: no more than last time, if that was with a sore finger too, in another phase or on a
    // Lighter day. And no answer since the pain is no reason to start a phase.
    const last = loadsOf(list, lift, dateISO).at(-1), startsPhase = isNewBlock || !block.some(counts);
    const isCapped = last && (isSore ? startsPhase || prev !== since[0] || isSoreOn(last.date) : startsPhase && wasSore);
    const log = { list, lift, lifted, tested, dateISO, bodyweight: bm?.bodyweight, tweak: bm?.fingerTweak };
    const afterBreak = this.wayBackOn(log), afterPain = this.afterPainOn(log);
    return this.resolveEffective({
      exercise,
      previousActualKg: prevActual.kg ?? null,
      previousAvgRpe: effortOf(prevActual),
      previousActualSets: prevActual.sets ?? null,
      previousActualReps: prevActual.reps ?? null,
      daysSincePrevious: from ? daysBetween(from, dateISO) : null,
      daysOff: from ? longestBreak(lifted, from, dateISO) : null,
      afterLighter: !!prev && prev !== since[0],
      wayBack: afterBreak && afterPain ? (afterPain.kg < afterBreak.kg ? afterPain : afterBreak) : afterBreak || afterPain,
      readinessMultiplier,
      benchmarks,
      holdProgression,
      tweakCeiling: this.tweakCeilingFor({ exercise, dateISO, benchmarks }),
      testedOn,
      lastLoad: isCapped ? { kg: last.kg, daysOff: daysBetween(lifted.at(-1), dateISO) } : null,
      lateStart: isNewBlock || (startsNow && afterPain) ? null : startsNow ? (isSoreOn(since[0].date) ? 'sore' : 'light') : heldBack && wasSore && !startsPhase ? 'unanswered' : null
    });
  },

  // Did the check-in lower the loads that day? A rest-level one does, for whoever trains anyway.
  isLighterDay(day) {
    return this.computeReadinessMultiplier(day?.readiness).multiplier < 1;
  },

  // ADR-0031: the most the way back from a break allows today, or null when there is none to come
  // back from. The first time back it is the last load before the break, in whatever session. From
  // then on it is one step above the load of a week earlier, until that last load is reached, a new
  // max is tested, or it has taken as long as the break did.
  wayBackOn({ list, lift, lifted, tested, dateISO, bodyweight }) {
    const marks = [...lifted, dateISO];
    const i = marks.findLastIndex((d, n) => n > 0 && this.breakSteps(daysBetween(marks[n - 1], d)) > 0);
    if (i < 0) return null;
    const left = marks[i - 1], back = marks[i];
    const loads = loadsOf(list, lift, dateISO), before = loads.findLast(l => l.date <= left);
    if (!before || tested >= before.date || daysBetween(back, dateISO) > daysBetween(left, back)) return null;
    const since = loads.filter(l => l.date >= back && !l.isLight);
    if (!since.length) return { kg: before.kg, why: `first time back after a break: no more than your last load before it, ${before.kg}kg (ADR-0031)` };
    const weekAgo = since.findLast(l => daysBetween(l.date, dateISO) >= 7);
    const { kg } = weekAgo ?? since[0];
    if (kg >= before.kg) return null;
    return { kg: weekAgo ? Math.min(kg + LOAD_STEP * (bodyweight + kg), before.kg) : kg, why: 'on the way back from a break: one step a week, up to the load from before it (ADR-0031)' };
  },

  // ADR-0031, IB-133: after more than two weeks with pain, or a finger-tweak return of any length, the
  // most is one step above the load of a week earlier. That lasts as long as they did, or until a new
  // max is tested. A day without a check-in says nothing. Null while the finger is still sore, because
  // then the load is held, and in a return, because that has its own cap.
  afterPainOn({ list, lift, tested, dateISO, bodyweight, tweak }) {
    const { armedAt, endedAt, stoppedAt } = tweak || {}, left = endedAt ?? stoppedAt;
    const isOver = left > armedAt && left <= dateISO && !(tested > left), inReturn = d => isOver && d >= armedAt && d < left;
    const answers = [...(isOver ? [{ date: armedAt, isSore: true }, { date: left, isSore: false }] : []),
      ...list.filter(([d, day]) => d <= dateISO && !(tested > d) && checkIn(day)).map(([date, day]) => ({ date, isSore: checkIn(day) === 'flare' || inReturn(date) }))
    ].sort((a, b) => a.date.localeCompare(b.date));
    const lastSore = answers.findLastIndex(a => a.isSore), over = answers[lastSore + 1];
    if (lastSore < 0 || !over) return null;
    const began = answers[answers.findLastIndex((a, i) => i < lastSore && !a.isSore) + 1];
    const days = daysBetween(began.date, over.date), hadReturn = isOver && armedAt >= began.date && left <= over.date;
    if ((days <= PAIN_SPELL_DAYS && !hadReturn) || daysBetween(over.date, dateISO) > days) return null;
    const weekAgo = loadsOf(list, lift, dateISO).findLast(l => daysBetween(l.date, dateISO) >= 7 && !l.isLight);
    return weekAgo ? { kg: weekAgo.kg + LOAD_STEP * (bodyweight + weekAgo.kg), why: `after ${hadReturn ? 'a finger-tweak return' : `${days} days with pain`}: one step a week above your last load (ADR-0031)` } : null;
  },

  // Format helper
  fmtRange(range, unit = 'kg') {
    if (!range) return '—';
    return `${range[0]}–${range[1]} ${unit}`;
  }
};

// The stored exercise on an earlier day that today's exercise carries on from, or null.
// Normally the same place in the same session. A matchByName exercise (the Thursday hangs,
// ADR-0026) keeps its own history whatever session it sat in: hybrid Base alternates two
// Thursday sessions, and finding only every second one would read as a two-week layoff.
function carriesOnFrom(entry, { exercise, exerciseIndex, sessionId }) {
  if (exercise?.matchByName) return entry?.exercises?.find(e => e.name === exercise.name && e.actual?.kg != null) || null;
  const stored = entry?.sessionId === sessionId ? entry.exercises?.[exerciseIndex] : null;
  return stored && sameKind(stored, exercise) ? stored : null;
}

function round(x) { return Math.round(x * 2) / 2; } // 0.5 kg precision

const isPain = cause => /^pain/.test(cause);

// ADR-0025: a pull-up test sits where that Monday's pull-ups usually do, and its result is
// a max, not a working load. Days stored without a kind still match.
function sameKind(stored, exercise) {
  return !stored?.kind || stored.kind === exercise.kind;
}

// The days before dateISO on which a lift was done in any form, oldest first: sets in any session,
// or a test (`tested`). From this plan's first logged day on, because the log can't show what was
// trained under another plan before that.
function liftedOn(days, lift, tested, dateISO) {
  const done = days.filter(([d, entry]) => d < dateISO && entry?.exercises?.some(ex =>
    liftOf(ex) === lift && wasDone(entry, ex))).map(([d]) => d);
  return [...new Set([...done, tested])].filter(d => d && d >= days[0]?.[0]).sort();
}

// The longest stretch of days without the lift between one of those days and dateISO.
function longestBreak(lifted, from, dateISO) {
  const marks = [...lifted.filter(d => d >= from), dateISO];
  return Math.max(...marks.map((d, i) => (i ? daysBetween(marks[i - 1], d) : 0)));
}

// The earlier days on which a lift has a load, in any session, oldest first, each with its
// heaviest set. A max test is no training load.
function loadsOf(days, lift, dateISO) {
  return days.flatMap(([date, entry]) => {
    const kgs = date < dateISO ? (entry?.exercises || []).filter(ex => ex?.kind !== 'test' && liftOf(ex) === lift).map(ex => ex.actual?.kg).filter(kg => kg != null) : [];
    return kgs.length ? [{ date, kg: Math.max(...kgs), isLight: Loads.isLighterDay(entry) }] : [];
  });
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
  // Only resolveEffective can see these, so it sets them itself (ADR-0023).
  layoff: 'first time back at this session — progression held (ADR-0023)',
  'after-lighter': 'your last session like this was on a Lighter day — progression held (ADR-0031)',
  lighter: 'Lighter check-in — progression held (ADR-0023)'
};
// Cause-neutral fallback for a bare `true` (or any unrecognised value): still a
// hold, but asserts no cause it cannot vouch for.
const HOLD_PROGRESSION_REASON_GENERIC = 'progression held';

function holdProgressionReason(cause) {
  return HOLD_PROGRESSION_REASONS[cause] || HOLD_PROGRESSION_REASON_GENERIC;
}
