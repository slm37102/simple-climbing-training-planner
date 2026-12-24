// The macrocycle: Program.build() makes the session of a date. Program is the one door for the pages.
// Behind it are cycle.js (which week and phase is that?), sessions.js (what does such a day look
// like?) and session-rules.js (what changes it this time?).
//
// See docs/training-philosophy.md and docs/adr/0002-configurable-cycle-length.md for rationale.

import { snapToMonday, addDays, daysBetween } from './dates.js';
import { SKILL_DRILLS } from './drills.js';
import { armedOn, checkedOn, flaggedOn, isRed } from './tweak-return.js';
import { isAllDone, wasTrained } from './exercise-inputs.js';
import { liftOf, lastTested, isRetestWeek, daysSinceGoal, TEST_FRESH_DAYS } from './max-tests.js';
import { Loads } from './loads.js';
import { MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS, DEFAULT_CYCLE_WEEKS, clampCycleWeeks, cycleDays, buildPhasePattern, PHASE_PATTERN, weekFlavor, isBuildRunStart, extensionsOf, Cycle } from './cycle.js';
import {
  BASE_MAX_INTRO, BASE_REPEATERS, HANGBOARD, isThursdayHang, ANTAGONIST_BLOCK, buildAntiStyleCue, buildMonHangboard,
  BELAYER_FLAVOR, TECHNIQUE_THURSDAY, PROJECTING_THURSDAY, wasProjecting, buildThuMain, withThursdayHang,
  buildSat6060Threshold, buildSatMain, buildPostGoalRetestSession, buildRetestSession, LIGHT_DAY, REST_DAY,
  PRE_GOAL_REST_DAY, LAST_REST_DAY, GOAL_DAY, LAST_LIGHT_DAY
} from './sessions.js';
import {
  wasLightDay, sorenessOn, cycleTestFor, retestOff, isLightRetestMonday, applyRetested,
  applySoreDay, hadPainLately, applyTweakReturn, applyRedFlag, PRESCRIPTION_PASSES, finishSession
} from './session-rules.js';

export const Program = {
  ...Cycle,
  PHASE_PATTERN,
  HANGBOARD,
  ANTAGONIST_BLOCK,
  SKILL_DRILLS,
  DEFAULT_CYCLE_WEEKS,
  MIN_CYCLE_WEEKS,
  MAX_CYCLE_WEEKS,

  weekFlavor,
  buildPhasePattern,
  cycleDays,
  clampCycleWeeks,

  // On how many grips a logged exercise did its sets: the repeaters log theirs per grip, and there are two
  // (ADR-0005). In a finger-tweak return all of them are on one (ADR-0017). A day from before it was stored
  // only has its date to go by.
  gripsOf: (ex, dateISO, benchmarks) => ex.grips ?? (ex.name === BASE_REPEATERS.name && !armedOn(benchmarks, dateISO) ? 2 : 1),

  // The context for the page of one day. Ask resolveForSettings about the plan itself.
  //
  // The two only differ for a day that was logged when the same plan had other dates. Results
  // are matched to a session by position, so such a day keeps the dates of then, but only if
  // those give the week and the session it is stored with and today's don't. The plan can have
  // been edited since, and then the old dates are as wrong as any.
  resolveDay(plan, dateISO) {
    const settings = plan?.settings, day = plan?.days?.[dateISO];
    const ctx = this.resolveForSettings(settings, dateISO);
    if (!ctx || !wasTrained(day)) return ctx;
    const weeks = this.cycleWeeksOf(settings), goal = this.goalDateOf(settings);
    // The plan can have started on an earlier Monday than today: up to a week earlier with a
    // comp (ADR-0028), and on the start date itself before it was extended (IB-097). And after
    // a spring clock change the days were counted as if it had started a day later (IB-093).
    // That goes for any phone, because the day can have been logged on a trip.
    const starts = [];
    let monday = snapToMonday(goal ? addDays(goal, 1 - cycleDays(weeks)) : settings.startDate);
    for (; monday <= ctx.start; monday = addDays(monday, 7)) starts.push(monday, addDays(monday, 1));
    const isStored = c => (c.weekIdx ?? null) === (day.week ?? null) && this.sessionFor(c, plan, dateISO).sessionId === day.sessionId;
    return [ctx, ...starts.map(start => this.resolveDate(dateISO, start, weeks, settings.peakType))].find(isStored) ?? ctx;
  },

  // Builds the prescribed session for a given resolved date context (no load resolution yet).
  // benchmarks (KG-A10, optional): { dominantStyle, dominantAngle } — when supplied with a
  // recognised pair, Base/Build boulder-flavor Thu/Sat sessions get a session-level
  // `styleNote` anti-style cue. Omitted/unrecognised → no cue (back-compat default).
  // overrides (ADR-0014, optional): { forceVolumeCut, forcedCutWeeks } — the
  // readiness-trend signal's one-tap accept action: is THIS day cut, and which
  // weekIdx (a Set) the Base ramp must not count (ADR-0022). { tweakReturn, openHand, flagged }: a
  // finger-tweak return is running on this date, still without half-crimp, and a red flag is open
  // (ADR-0017). { isTomorrowEasier }: for the Sunday hint. { thursdayWithoutHang }: this week's
  // Thursday was logged before it had hangs (ADR-0026). { belayer: { thu, sat } }:
  // this week's "Belayer today?" answers, true / false / unanswered (ADR-0027). { cycleTest }: which lifts
  // this Monday tests, 'full' or 'pullup', or 'sore' or 'unanswered' if pain put a test off (ADR-0025).
  // { logged }: the stored exercises of a day with something logged, or null (IB-092).
  // { sore, completed }: a day with pain (see sorenessOn), an open red flag or a check-up of the
  // finger, or marked as completed. { checkedToday }: it is the check-up. { isRedDay }: a day with
  // red pain, which says to skip what loads the finger.
  // { painLately }: the last pain answer of the past week was a sore one (ADR-0001 addendum).
  // { retestOff }: a retest week whose Monday is not a retest. { lastTest }: see applyRetested.
  prescribeForContext(ctx, focus = 'hybrid', benchmarks = null, overrides = null) {
    const weeks = ctx?.cycleWeeks ?? DEFAULT_CYCLE_WEEKS;
    if (!ctx || ctx.outOfCycle) {
      // ADR-0012: the week of the retest after the goal is the only out-of-cycle state with real
      // behavior. Not offered during a finger-tweak return, nor from a red flag to the day of the
      // check-up: it is a max-hang test (ADR-0017). One that was logged before then keeps its page.
      const isOffered = !(overrides?.tweakReturn || overrides?.flagged || overrides?.checkedToday) || overrides.logged;
      if (isRetestWeek(ctx) && isOffered) {
        let retest = applyRetested(buildPostGoalRetestSession(), overrides ?? {});
        if (overrides?.tweakReturn) retest = applyTweakReturn(retest, overrides);
        if (overrides?.sore) retest = applySoreDay(retest, overrides);
        if (overrides?.flagged) retest = applyRedFlag(retest, overrides);
        return finishSession(retest, null);
      }
      return finishSession({ sessionId: 'out-of-cycle', label: `Outside ${weeks}-week cycle`, exercises: [] }, null);
    }
    const { phase, flavor, slot, deload } = ctx;
    const retest = ctx.retest && !overrides?.retestOff;
    const resolvedFlavor = focus === 'hybrid' ? flavor : focus;
    // Full weeks remaining after the current one (final week → 0) — drives the
    // ADR-0006 density progression inside the final 4 weeks.
    const weeksLeft = ctx.weekIdx != null ? weeks - ctx.weekIdx : null;
    // ADR-0010: in hybrid Build, fix the energy system per slot instead of
    // letting weekFlavor alternate the whole week — Thursday is always limit
    // bouldering, Saturday alternates boulder-triples (odd/boulder weeks) with
    // the 60/60-threshold session (even/sport weeks). Base, Peak, Taper, and
    // non-hybrid focuses are untouched (KG-B4).
    const hybridBuildMix = focus === 'hybrid' && phase === 'build';
    // ADR-0027: an answered "Belayer today?" picks the day's version ahead of the
    // plan's own choice. Anything but true/false is "not answered".
    const picked = day => focus === 'boulder' ? undefined : BELAYER_FLAVOR[overrides?.belayer?.[day]];
    // KG-A10: Thursday's actual content-flavor follows the hybridBuildMix
    // override (thu-limit is always a boulder/problems session in hybrid
    // Build, even on nominally sport-parity weeks).
    const thuFlavor = picked('thu') ?? (hybridBuildMix ? 'boulder' : resolvedFlavor);
    const styleFlavor = slot === 'thu-main' ? thuFlavor
      : slot === 'sat-main' ? picked('sat') ?? resolvedFlavor
      : resolvedFlavor;
    // weeksLeft/thuFlavor are carried so the ADR-0016 density guard can
    // rebuild this week's Mon/Thu exactly as the pipeline would.
    const env = { ctx, weeks, phase, slot, deload, retest, focus, resolvedFlavor, styleFlavor, benchmarks, overrides, weeksLeft, thuFlavor };

    // ADR-0007: mandatory full rest the day before the goal/comp day, whatever
    // weekday it lands on — arrive fresh.
    if (ctx.preGoalRest) return finishSession(ctx.hasGoalDate ? PRE_GOAL_REST_DAY : LAST_REST_DAY, env);

    // Pipeline-exempt slots (see PRESCRIPTION_PASSES header).
    if (slot === 'goal') return finishSession(ctx.peakType === 'comp' ? { ...GOAL_DAY, label: 'Comp day' } : GOAL_DAY, env);
    if (slot === 'last-light') return finishSession(LAST_LIGHT_DAY, env);
    if (slot === 'rest') return finishSession(REST_DAY, env);
    if (slot === 'tue-light') return finishSession(LIGHT_DAY, env);
    if (slot === 'sun-optional') {
      const session = {
        sessionId: 'sun-optional',
        label: 'Optional: easy open climb or rest',
        energySystem: 'Aerobic base',
        exercises: [
          { kind:'open-climb', name: 'Easy open climbing (optional)', prescribed: 'mileage well below max', rpeRange: [4, 6], optional: true, prescribedTarget: { value: 60, unit: 'min' }, targetRange: [45, 90],
            // ADR-0027: the possible third lead day. Wording only, so it stays easy.
            ...(focus !== 'boulder' && { howto: 'Easy mileage. Move well, don\'t push grade. With a belayer, make it easy lead routes: smooth clips, relaxed rests.' }) }
        ]
      };
      // Coach-review §8: athlete agency is preserved — the prescription and
      // optional status are untouched; this is a hint only, surfaced when
      // tomorrow is a hard (non-deload/retest) Build or Peak Monday, and neither an early
      // volume cut nor a finger-tweak return makes it an easier one.
      if (overrides?.flagged) return finishSession(applyRedFlag(session, overrides), env);
      if (ctx.preHeavyMonday && !overrides?.isTomorrowEasier) {
        session.sunHint = 'Heavy fingers tomorrow — consider keeping this under ~60 minutes of easy mileage.';
        session.exercises[0].targetRange = [45, 60];
      }
      return finishSession(session, env);
    }

    let session;
    if (slot === 'mon-main') {
      if (deload && retest) session = applyRetested(buildRetestSession(), overrides ?? {});
      else session = buildMonHangboard(isLightRetestMonday(ctx, overrides) ? 'base' : phase, deload, focus);
    } else if (slot === 'thu-main') {
      const climbing = buildThuMain(phase, styleFlavor, deload, weeksLeft, ctx.peakType);
      session = withThursdayHang(climbing === TECHNIQUE_THURSDAY && wasProjecting(overrides) ? PROJECTING_THURSDAY : climbing, env);
    } else if (slot === 'sat-main') {
      session = (hybridBuildMix && styleFlavor === 'sport')
        ? buildSat6060Threshold()
        : buildSatMain(phase, styleFlavor, deload, weeksLeft, ctx.peakType);
    } else {
      session = LIGHT_DAY;
    }

    for (const pass of PRESCRIPTION_PASSES) {
      if (pass.when(session, env)) session = pass.apply(session, env);
    }
    return finishSession(session, env);
  },

  // ADR-0015: adapter from `Loads.computeReadinessMultiplier`'s tier `key` to the
  // gate label `build` consumes below. Two vocabularies meet here — Loads names
  // the bottom tier 'rest', the readiness-gate pass names it 'suggestRest' — and
  // this module owns the label vocabulary, so it owns the entry adapter. Gate on
  // the stable `key`, never the display label, which is free to be reworded
  // without silently disabling the gating. Downward-only: 'push'/'normal'/absent
  // all map to null (no override). IB-032: this mapping lived inline in the Today
  // view, where it could drift from the labels the readiness-gate pass matches on.
  readinessGateLabel(readinessKey) {
    if (readinessKey === 'lighter') return 'lighter';
    if (readinessKey === 'rest') return 'suggestRest';
    return null;
  },

  // The readinessCtx that build() takes, from a day's log. Every page that shows the session of a day gets it
  // here, so that they all name the same one (IB-180).
  readinessCtxOf(day) {
    const label = this.readinessGateLabel(Loads.computeReadinessMultiplier(day?.readiness).key);
    const acceptRestSwap = day?.acceptedReadinessSwap === true;
    const restOffered = label === 'suggestRest' && !acceptRestSwap && !day.declinedReadinessSwap && !wasTrained(day);
    return { label, acceptRestSwap, restOffered };
  },

  // Primary entry point: builds a session from a plan object and an ISO date string.
  // benchmarks (KG-A10, optional) — see prescribeForContext; also carries the
  // finger-tweak state (ADR-0017), read against the date. ADR-0014: reads
  // settings.earlyVolumeCuts — [{from, to, afterBreak?} ISO date ranges, to exclusive] —
  // an accepted readiness-trend signal cuts "the coming week's sessions"
  // (the ADR's words): the 7 days from acceptance, whatever the week
  // boundary, not the already-in-progress calendar week's index. The Base ramp
  // is the one thing that does work in whole weeks: ADR-0022 has it skip the
  // week holding each range's START date, exactly one per acceptance.
  // readinessCtx (ADR-0015, optional): { label: 'lighter'|'suggestRest'|'push'|'normal', acceptRestSwap, restOffered }
  // — label maps from Loads.computeReadinessMultiplier's key; 'push'/'normal'/absent are no-ops. restOffered:
  // the page still asks whether to swap the session for a light day. Pages take it from readinessCtxOf().
  // todayISO (ADR-0025, optional): the real date, so a start-of-cycle test that week 1
  // missed can move to week 2. Pages pass it; without it you get the plan as scheduled.
  build(plan, dateISO, benchmarks = null, readinessCtx = null, todayISO = null) {
    return this.sessionFor(this.resolveDay(plan, dateISO), plan, dateISO, benchmarks, readinessCtx, todayISO);
  },

  // build() for a context that is already known.
  sessionFor(ctx, plan, dateISO, benchmarks = null, readinessCtx = null, todayISO = null) {
    const start = ctx?.start ?? null;
    const cuts = (Array.isArray(plan?.settings?.earlyVolumeCuts) ? plan.settings.earlyVolumeCuts : [])
      .filter(r => r && r.from && r.to);
    const cutOn = iso => cuts.find(r => iso >= r.from && iso < r.to), forceVolumeCut = ctx && !ctx.outOfCycle ? cutOn(dateISO) : null;
    // Same week arithmetic as resolveDate; a range that starts outside the cycle
    // yields an index no week has, so it is never matched. Each is counted from the start
    // of its own date: the plan may have been extended since (ADR-0008). A week can run
    // again after that, and then only a cut in the run this date belongs to counts.
    // `extensions` are those this date's start has in it: no later one, and not the one of the
    // same day either if the session was logged before the tap (resolveDay).
    const extensions = extensionsOf(plan?.settings).filter(e => this.resolveForSettings(plan.settings, e.from).start <= start);
    const startOn = iso => extensions.reduce((monday, e) => (e.from > iso ? addDays(monday, -e.days) : monday), start);
    const weekOf = iso => Math.floor(daysBetween(startOn(iso), iso) / 7) + 1;
    const runAgain = iso => extensions.some(e => e.from > iso && weekOf(e.from) <= weekOf(iso));
    const forcedCutWeeks = new Set(cuts.map(r => r.from).filter(iso => snapToMonday(iso) <= dateISO && !runAgain(iso)).map(weekOf));
    // ADR-0026: a Thursday already done, or begun, without the hangs keeps the list it was
    // logged with. Results are matched by index, so a new first line would move them all
    // down one. That week's Saturday follows, because it was then not the third hard day.
    const thursday = plan?.days?.[addDays(snapToMonday(dateISO), 3)];
    // ADR-0027: this week's answers to "Belayer today?", off the day records. Counted from
    // the week's own Monday, because the slot comes from the calendar weekday too.
    const belayerOn = offset => plan?.days?.[addDays(snapToMonday(dateISO), offset)]?.belayer;
    const tweakReturn = !!armedOn(benchmarks, dateISO);
    // A lift is tested once: after a goal (IB-199), in the two weeks before a cycle (ADR-0025), or in those before
    // a retest week, which a cycle can begin in if its comp is close.
    const testsCountAfter = isRetestWeek(ctx) ? addDays(dateISO, -daysSinceGoal(ctx))
      : ctx?.retest ? addDays(dateISO, -TEST_FRESH_DAYS) : start && addDays(start, -TEST_FRESH_DAYS - 1);
    // One of the same day counts if there was never a result on this page: then it was tested in another plan (IB-295).
    // Of a number that was taken out, to be typed again, only the date is left: at['exercises/Max 10s hang …/kg'].
    const testsOf = (exercises, lift) => (exercises ?? []).filter(ex => ex.kind === 'test' && liftOf(ex) === lift);
    const { exercises: stored, at: dates } = plan?.days?.[dateISO] ?? {};
    const entered = Object.keys(dates ?? {}).filter(path => path.endsWith('/kg')).map(name => ({ kind: 'test', name }));
    const isHere = lift => testsOf(stored, lift).some(ex => ex.actual?.kg != null) || testsOf(entered, lift).length > 0;
    const testedBefore = lift => [benchmarks?.[lift] != null && lastTested(benchmarks, lift, dateISO)]
      .find(day => day > testsCountAfter && (day < dateISO || !isHere(lift)));
    const lastTest = { maxHang20mm: testedBefore('maxHang20mm'), pullup1RM: testedBefore('pullup1RM') };
    const noRetest = retestOff({ plan, ctx, dateISO, benchmarks, todayISO, lastTest });
    // Results are matched to exercises by position, so once something is logged the day stays
    // what it was logged as, whatever the check-in says next. `logged` is its exercises.
    const day = plan?.days?.[dateISO], logged = wasTrained(day) ? day.exercises || [] : null;
    const acceptRestSwap = logged ? wasLightDay(day)
      : readinessCtx?.label === 'suggestRest' && !!readinessCtx.acceptRestSwap;
    return this.prescribeForContext(ctx, plan?.focus || 'hybrid', benchmarks, {
      forceVolumeCut,
      forcedCutWeeks,
      readinessLabel: readinessCtx?.label ?? null,
      acceptRestSwap,
      restOffered: !!readinessCtx?.restOffered,
      logged,
      get sore() { return sorenessOn(dateISO, { plan, benchmarks, todayISO }); }, // read only where it matters, because it goes through the log
      isRedDay: isRed(day),
      painLately: hadPainLately(plan, dateISO),
      completed: isAllDone(day),
      tweakReturn,
      isTomorrowEasier: tweakReturn || !!cutOn(addDays(dateISO, 1)),
      openHand: tweakReturn && !(dateISO >= benchmarks.fingerTweak.crimpAt),
      flagged: flaggedOn(benchmarks, dateISO),
      checkedToday: checkedOn(benchmarks, dateISO),
      thursdayWithoutHang: wasTrained(thursday) && !(thursday.exercises || []).some(isThursdayHang),
      belayer: { thu: belayerOn(3), sat: belayerOn(5) },
      cycleTest: ['sore', 'unanswered'].includes(noRetest) ? noRetest : cycleTestFor({ plan, start, ctx, benchmarks, dateISO, todayISO, tweakReturn, lastTest }),
      retestOff: !!noRetest,
      lastTest,
      testedToday: Object.fromEntries(Object.entries(lastTest).filter(([, iso]) => iso === dateISO)),
      hasTestField: (iso, lift) => iso < dateISO && testsOf(this.build(plan, iso, benchmarks, null, todayISO).exercises, lift).length > 0
    });
  },

  // ADR-0027: does this session have a lead and a bouldering version to pick from?
  // Thursday and Saturday do, outside boulder focus. The rest day before the goal and an
  // accepted light day sit on the same weekdays, but their ids carry no thu-/sat-.
  // With an open red flag there is nothing to pick: hard climbing is off (ADR-0017).
  asksForBelayer(session) {
    return /^(thu|sat)-/.test(session?.sessionId || '') && session.focus !== 'boulder' && !session.flagged;
  },

  // ADR-0017: the two ends of a finger-tweak return's ceiling, both read off hang bands
  // the app already ships. It starts at the top of the Base intro band whatever the
  // phase, and meets the top of the current phase's own band: then half-crimp comes back.
  // Base's top IS the start value, which would bring it back on the day the return began,
  // so Base aims for Build's: the next band the finger has to meet. Between cycles there is
  // no phase to rejoin, so the highest band applies. The days before the goal are no time to
  // try a new grip, so in the taper it doesn't come back.
  TWEAK_START_PCT: BASE_MAX_INTRO.loadPctRange[1],
  tweakExitPct(ctx) {
    if (ctx?.phase === 'taper') return Infinity;
    if (!ctx || ctx.outOfCycle) return HANGBOARD.peak.loadPctRange[1];
    return HANGBOARD[ctx.phase === 'base' ? 'build' : ctx.phase].loadPctRange[1];
  },

  buildAntiStyleCue,
  isBuildRunStart
};
