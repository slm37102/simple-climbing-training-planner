// Monitoring signals (ADR-0014, closes KG-A4/KG-D6): four reactive
// exception-catcher signals layered on top of the already-implemented
// proactive system (3:1 deloads, taper, readiness multiplier, time off)
// — not a training-load model (KG-A12 stays won't-fix). Every threshold
// below beyond "deviation from your own baseline" is an app convention,
// unvalidated (KG-C7 posture); the pain-gate boundaries are the one
// RCT-extrapolated rule in the evidence sweep (Silbernagel 2007 — see
// docs/return-from-tweak.md).
//
// Pure functions of stored history (Storage.listDays()-shaped day entries,
// globalBenchmarks.history) -> flags. Nothing here mutates anything — the
// caller decides how/whether to act on a returned flag (advisory + one-tap
// accept, the ADR-0008 banner idiom).
import { daysBetween, addDays, dayOf, mondayDow } from './dates.js';
import { doneAs, isEffort, isSessionDone } from './exercise-inputs.js';
import { TEST_FRESH_DAYS, lastTested, liftOf, isRetestWeek } from './max-tests.js';
import { climbedHarderSince, climbsIn } from './climbs.js';
import { dateOf } from './storage.js';

const READINESS_SHORT_WINDOW = 7;
const READINESS_LONG_WINDOW = 28;
const READINESS_DROP_THRESHOLD = 0.5; // 1-5 scale points, app convention
const DRIFT_DAYS = 10; // a pause of that many days still costs no load (ADR-0008)
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function readinessScore(r) {
  if (!r) return null;
  const { sleep, soreness, fatigue } = r;
  if (sleep == null || soreness == null || fatigue == null) return null;
  return (sleep + soreness + fatigue) / 3;
}

function avg(nums) {
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

// days: array of [dateIso, dayLog] (Storage.listDays() shape). asOfIso: the
// date to evaluate as "today" — passed explicitly so this stays a pure
// function of its inputs rather than reading the wall clock.
export function readinessTrendSignal(days, asOfIso) {
  const scored = (days || [])
    .filter(([iso]) => iso <= asOfIso)
    .map(([iso, day]) => ({ iso, score: readinessScore(day?.readiness) }))
    .filter(d => d.score != null);
  const inWindow = (w) => scored.filter(d => daysBetween(d.iso, asOfIso) < w);
  const shortWindow = inWindow(READINESS_SHORT_WINDOW);
  const longWindow = inWindow(READINESS_LONG_WINDOW);
  // Require a reasonably populated window so a couple of stray entries
  // can't produce a misleading average early in a cycle.
  if (shortWindow.length < 4 || longWindow.length < 10) return null;
  const shortAvg = avg(shortWindow.map(d => d.score));
  const longAvg = avg(longWindow.map(d => d.score));
  if ((longAvg - shortAvg) < READINESS_DROP_THRESHOLD) return null;
  return {
    key: 'readiness-trend',
    message: `Readiness has trended down: 7-day avg ${shortAvg.toFixed(1)} vs your 28-day baseline ${longAvg.toFixed(1)}.`,
    action: 'Cut the volume of the next 7 days, like a deload',
    actionKey: 'early-deload'
  };
}

// The exercises of a kind on the last day that has one, each as [the one before it, itself]. The one
// before it has the same name and is from the same weekday, because a Base Monday has two hangs with
// their own loads (ADR-0005), and so do Monday and Thursday (ADR-0026). Each needs a kg and an effort.
function lastTwoOfEach(days, kind, asOfIso) {
  const occ = [];
  for (const [iso, day] of days || []) {
    if (iso > asOfIso) continue;
    for (const ex of (day?.exercises || [])) {
      if (ex.kind !== kind) continue;
      const a = doneAs(ex);
      if (a && a.kg != null && isEffort(a.rpe)) occ.push({ iso, name: ex.name, phase: day.phase, kg: a.kg, rpe: a.rpe, rpeRange: ex.rpeRange });
    }
  }
  occ.sort((a, b) => a.iso.localeCompare(b.iso));
  const last = occ.at(-1)?.iso;
  return occ.filter(({ iso }) => iso === last).map(latest => [occ.findLast(({ iso, name }) => iso < last && name === latest.name && weekday(iso) === weekday(last)), latest]);
}

const weekday = iso => WEEKDAYS[mondayDow(new Date(iso + 'T00:00:00'))];

// 2 consecutive load-matched hangboard/pullup sessions with avg RPE above
// the target range at non-increased kg. Requires the logged exercise to
// carry its own rpeRange (persisted alongside the actual — see
// `planned` in exercise-cards.js) since a historical day's target range isn't
// otherwise reconstructible (phases change which range applied).
// Both have to be from now (IB-158): a pause, another phase or a new max starts the loads anew.
// A micro-retest is a max, so the advice becomes "go lighter" while the finger or elbow is sore,
// after a check-up of the finger (checkedToday), when the next Monday is in the taper, and on the
// hangboard while a finger-tweak return is running (tweakArmed, ADR-0017). It shows on every day of
// the week, so it names the day for it. There are no hangs to go lighter with while the finger has a
// red flag (flagged).
export function rpeDriftSignal(days, asOfIso, { tweakArmed = false, flagged = false, checkedToday = false, todayPain = null, ctx = null, benchmarks = null } = {}) {
  for (const kind of flagged ? ['pullup'] : ['hangboard', 'pullup']) for (const [prev, latest] of lastTwoOfEach(days, kind, asOfIso)) {
    if (!prev?.rpeRange || !latest.rpeRange) continue;
    if (daysBetween(prev.iso, latest.iso) > DRIFT_DAYS || daysBetween(latest.iso, asOfIso) > DRIFT_DAYS) continue;
    // The history has the saved tests. The result of a micro-retest is typed into Profile.
    const lift = liftOf({ kind }), tested = lastTested(benchmarks, lift, asOfIso), entered = dateOf(benchmarks ?? {}, lift, benchmarks?.[lift]);
    const typed = entered && dayOf(new Date(entered));
    if (prev.phase !== latest.phase || tested > prev.iso || (typed > prev.iso && typed <= asOfIso)) continue;
    const prevAbove = prev.rpe > prev.rpeRange[1];
    const latestAbove = latest.rpe > latest.rpeRange[1];
    const kgNotIncreased = latest.kg <= prev.kg;
    if (prevAbove && latestAbove && kgNotIncreased) {
      const isMondayToday = weekday(asOfIso) === 'Monday' && latest.iso < asOfIso;
      const isTooLate = ctx?.phase === 'taper' || (ctx?.nextWeek?.phase === 'taper' && !isMondayToday);
      const noMaxTest = tweakArmed && kind === 'hangboard' ? 'during your finger-tweak return'
        : flagged ? 'until your finger has been checked'
        : painCheckInSignal(lastPain(days, asOfIso, todayPain, tested)?.pain) ? 'while it hurts'
        : checkedToday ? 'on the day of a check-up' : isTooLate ? `this close to the ${ctx.hasGoalDate === false ? 'end of the plan' : 'goal'}` : null;
      return {
        key: 'rpe-drift',
        message: `${kind === 'hangboard' ? 'Hangboard' : 'Pull-up'} RPE has run above target for 2 ${weekday(latest.iso)}s in a row, at the same load or less.`,
        ...(noMaxTest
          ? { action: `No max test ${noMaxTest} — go lighter until the RPE is back on target`, actionKey: 'go-lighter' }
          : { action: `Test your ${kind === 'hangboard' ? 'max hang' : 'pull-up max'} on a Monday, when you are fresh, and enter the result in Profile before adjusting anything`, actionKey: 'confirm-retest' })
      };
    }
  }
  return null;
}

// history: globalBenchmarks.history — each entry {maxHang20mm, pullup1RM, date}, and
// cycleStart: true on the test that opens a cycle. The newest entry is compared with the
// last one of its own sort (ADR-0025): a start test and the retest that ends the same
// Base are one block apart, so two flat ones in a row are not two flat cycles.
//
// climbs: the hardest ones entered at each test, from climbsIn (climbs.js). The goal is a grade, so
// there is no plateau for who climbed harder since. The same grade twice never raises the warning by
// itself, because a new one can take many months.
export function retestTrajectorySignal(history, climbs) {
  const h = (history || []).filter(e => e && e.date).slice().sort((a, b) => a.date.localeCompare(b.date));
  if (h.length < 2) return null;
  const latest = h.at(-1), sameSort = h.filter(e => !!e.cycleStart === !!latest.cycleStart);
  // Pain can spread one test over two Mondays (ADR-0025). So each lift goes by its own last result.
  const isNow = e => daysBetween(e.date, latest.date) <= TEST_FRESH_DAYS;
  const last = (lift, entries) => entries.filter(e => e[lift] != null).at(-1)?.[lift];
  const measured = ['maxHang20mm', 'pullup1RM']
    .map(lift => [last(lift, sameSort.filter(isNow)), last(lift, sameSort.filter(e => !isNow(e)))])
    .filter(([now, before]) => now != null && before != null)
    .map(([now, before]) => now <= before);
  // Only fire when every benchmark measured in both retests is flat-or-down
  // — a mixed result (fingers up, pulling down) should not read as a plateau.
  if (!measured.length || measured.some(flat => !flat)) return null;
  // Climbs entered in the first two weeks after the older test still belong to it, like a lift.
  const climbedHarder = climbedHarderSince(climbs, addDays(sameSort.filter(e => !isNow(e)).at(-1).date, TEST_FRESH_DAYS));
  if (climbedHarder) return null;
  return {
    key: 'retest-plateau',
    message: `Your last two ${latest.cycleStart ? 'start-of-cycle tests' : 'retests'} show no improvement${climbedHarder === false ? ', and neither do your hardest climbs' : ''}.`,
    action: 'Open the review checklist',
    actionKey: 'review-checklist',
    guide: 'cycle-review' // which of the app's guides to open (js/views/guides.js)
  };
}

// Silbernagel pain-monitoring model (EXTRAPOLATION from Achilles tendinopathy
// — see docs/return-from-tweak.md): green <3 / amber 3-5 (hold progression) /
// red >5 or worse-next-morning (skip finger loading today).
//
// Red offers to start a finger-tweak return (ADR-0017). While one runs it offers to start that
// one again, but only once its cap has gone up (canRestart). Before that there is nothing to go
// back from, so it points at the guide.
export function painCheckInSignal(pain, { tweakArmed = false, canRestart = false } = {}) {
  if (!pain) return null;
  // The tick alone is enough: it is a trigger of its own, with or without a number.
  const worseNextMorning = pain.settledByMorning === false;
  if (pain.value > 5 || worseNextMorning) {
    return {
      key: 'pain-red',
      severity: 'red',
      message: 'Pain above the amber zone (or worse this morning) — suggest skipping finger-loading exercises until it settles. If it is your elbow, skip the pull-ups too.',
      ...(tweakArmed && !canRestart
        ? { action: 'See the return-from-tweak guide', actionKey: 'return-from-tweak' }
        : { action: canRestart ? 'Start the return again' : 'Start a finger-tweak return', actionKey: 'start-tweak-return', guideLabel: 'Read the guide' }),
      guide: 'finger-tweak'
    };
  }
  if (pain.value >= 3) {
    return {
      key: 'pain-amber',
      severity: 'amber',
      message: 'Pain in the amber zone.',
      action: 'Nothing heavier or harder while it hurts',
      actionKey: 'hold-progression'
    };
  }
  return null; // green — no flag
}

// The last answer about pain, as { iso, pain }: it counts until the next one, or until a test that was
// saved since. A day without an answer says nothing, and a box that is not ticked is no answer (ADR-0014).
function lastPain(days, asOfIso, todayPain, tested) {
  const isAnswer = pain => !!painCheckInSignal(pain) || pain?.value != null;
  if (isAnswer(todayPain)) return { iso: asOfIso, pain: todayPain };
  const last = (days || []).findLast(([iso, day]) => iso <= asOfIso && !(tested > iso) && isAnswer(day?.readiness?.pain));
  return last && { iso: last[0], pain: last[1].readiness.pain };
}

// Does a finger or elbow count as sore on that day? The loads ask it, too. days: Storage.listDays(),
// tested: the day of the last max test.
export const isSoreOn = (days, dateISO, tested) => !!painCheckInSignal(lastPain(days, dateISO, null, tested)?.pain);

// Pain is easily forgotten the next day, but without an answer the finger still counts as sore. So it comes up
// again until today has one (IB-184). A max hang since then is an answer, too. A pull-up test isn't: it says
// nothing about a finger. The card of a finger-tweak return asks already, and a red flag has a reminder of its own. Outside the cycle, only the retest
// after the goal loads a finger.
function painUnansweredSignal(days, asOfIso, { tweakArmed, flagged, todayPain, ctx, benchmarks }) {
  const { iso, pain } = lastPain(days, asOfIso, todayPain, lastTested(benchmarks, 'maxHang20mm', asOfIso)) ?? {};
  if (!painCheckInSignal(pain) || tweakArmed || flagged || (isPainOnly(ctx) && !isRetestWeek(ctx))) return null;
  const answer = [pain.value, pain.settledByMorning === false ? 'worse that morning' : null].filter(part => part != null).join(', ');
  const [day, month, date] = new Date(iso + 'T00:00:00').toDateString().split(' '); // "Wed Jun 24 2026", in any language
  return {
    key: 'pain-unanswered',
    message: `Your last pain check-in: ${answer} (${day} · ${Number(date)} ${month}). Nothing since.`,
    action: "Log today's pain before you load your fingers or elbows"
  };
}

// Aggregate entry point: everything a caller needs in one call. flagged: a finger with a red
// flag has to be checked first (ADR-0017), so nothing here may offer a return or ask for a max.
export function computeSignals({ days, benchmarks, todayPain, asOfIso, tweakArmed = false, canRestart = false, flagged = false, checkedToday = false, ctx = null }) {
  return {
    readinessTrend: readinessTrendSignal(days, asOfIso),
    rpeDrift: rpeDriftSignal(days, asOfIso, { tweakArmed, flagged, checkedToday, todayPain, ctx, benchmarks }),
    retestPlateau: retestTrajectorySignal(benchmarks?.history, climbsIn(benchmarks)),
    painCheckIn: painCheckInSignal(todayPain, { tweakArmed: tweakArmed || flagged, canRestart: canRestart && !flagged })
      ?? painUnansweredSignal(days, asOfIso, { tweakArmed, flagged, todayPain, ctx, benchmarks })
  };
}

// ===== Consumption lifecycle (the actionKey seam's adapter) =====
// The Today banner and the Log signals panel share these instead of each
// hand-rolling the computeSignals invocation, the dismissal write shape, and
// a string-matched accept mutation. Still pure: dismiss/accept return PATCHES
// for the caller to persist via Storage — this module never mutates anything.

// Signals minus the day's dismissals, ready to render. dayLog is the asOf
// day's stored entry (dismissals + the pain check-in both live there). A
// dismissal covers the signal it was given for: red pain after a dismissed
// amber still shows. `true` is the shape stored before that, and covers any.
// ctx: the day in the plan (Program.resolveForSettings), settings: the plan's.
// finger: what the pages know of the finger, from fingerState (js/views/tweak-return.js).
export function activeSignals({ days, benchmarks, dayLog, asOfIso, ctx = {}, settings = null, ...finger }) {
  const dismissed = dayLog?.dismissedSignals || {}, painOnly = isPainOnly(ctx), isCut = isCutAnyway(ctx, settings, asOfIso, dayLog);
  const raw = computeSignals({ days, benchmarks, todayPain: dayLog?.readiness?.pain || null, asOfIso, ctx, ...finger });
  const hidden = (k, v) => (painOnly && k !== 'painCheckIn') || (isCut && k === 'readinessTrend') || dismissed[k] === true || dismissed[k] === v?.key;
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, hidden(k, v) ? null : v]));
}

// Only the pain advice still counts on the goal day and outside the cycle (ADR-0028). The others cut the
// coming week, which would be the next cycle's, or ask for a max hang. ctx: Program.resolveForSettings.
export const isPainOnly = ctx => !ctx || !!ctx.outOfCycle || ctx.slot === 'goal';

// The offer to cut the volume early has nothing to add in a week that is cut already: a recovery or taper
// week, or while an accepted cut runs. What it stored would only reach into the week after (IB-163). Nor on
// the Sunday before such a week, or on the Saturday once its session is done: all that is left of the seven days
// from the tap is that week (IB-275).
function isCutAnyway(ctx, settings, iso, dayLog) {
  const cuts = Array.isArray(settings?.earlyVolumeCuts) ? settings.earlyVolumeCuts : [];
  const isCut = week => !!week?.deload || !!week?.retest || week?.phase === 'taper';
  const isWeekDone = ctx?.dayInWeek === 6 || (ctx?.dayInWeek === 5 && isSessionDone(dayLog));
  return isCut(ctx) || (isWeekDone && isCut(ctx.nextWeek)) || cuts.some(cut => iso >= cut?.from && iso < cut?.to);
}

// Day-log patch recording a dismissal (persist with Storage.setDay). sig: the
// signal on screen, whose key says which level was dismissed.
export function dismissPatch(dayLog, key, sig) {
  return { dismissedSignals: { ...(dayLog?.dismissedSignals || {}), [key]: sig?.key ?? true } };
}

// True when the signal's response changes something (renders as an accept
// button); advisory/doc-link responses are dismissal-only.
export function signalHasAccept(sig) {
  return sig?.actionKey === 'early-deload' || acceptNeedsRedFlagScreen(sig);
}

// ADR-0017: this accept must go through the red-flag screen (views/tweak-return.js)
// and never be a bare one-tap. It starts a loading plan for a hurt finger, and a torn
// pulley needs a professional instead. What it writes belongs to the athlete, not the
// plan, so acceptSettingsPatch has nothing to return for it.
export function acceptNeedsRedFlagScreen(sig) {
  return sig?.actionKey === 'start-tweak-return';
}

// actionKey → settings patch: what accepting a signal DOES (persist with
// Storage.setPlanSettings). ADR-0014: the readiness-trend accept cuts "the
// coming week's sessions" — the 7 days from acceptance, whatever the
// calendar-week boundary. Returns null for signals that change no setting.
export function acceptSettingsPatch(sig, settings, asOfIso) {
  return sig?.actionKey === 'early-deload' ? volumeCutPatch(settings, asOfIso) : null;
}

// Fewer sets for the 7 days from a date. afterBreak: for the first week back from a break
// (ADR-0031), which only changes what the page says about it.
export function volumeCutPatch(settings, from, { afterBreak = false } = {}) {
  const cur = Array.isArray(settings?.earlyVolumeCuts) ? settings.earlyVolumeCuts : [];
  return { earlyVolumeCuts: [...cur, { from, to: addDays(from, 7), ...(afterBreak && { afterBreak }) }] };
}

export const Monitoring = {
  readinessTrendSignal,
  rpeDriftSignal,
  retestTrajectorySignal,
  painCheckInSignal,
  computeSignals,
  activeSignals,
  isPainOnly,
  dismissPatch,
  signalHasAccept,
  acceptNeedsRedFlagScreen,
  acceptSettingsPatch,
  volumeCutPatch
};
