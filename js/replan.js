// Missed-session gap detection (ADR-0008, closes KG-A3/KG-D3).
// The plan itself is pure calendar math (see cycle.js); this module is the one
// place that compares the calendar against what was actually logged. `Replan` only
// *detects* — any schedule change is a user action wired in the Today view. What such
// a change means for days already logged is done by reopenRetests below.
import { Program } from './program.js';
import { Storage, isAnswerOnly } from './storage.js';
import { daysBetween, addDays, snapToMonday } from './dates.js';
import { isSessionDone, wasTrained } from './exercise-inputs.js';
import { isRetestWeek } from './max-tests.js';
import { volumeCutPatch } from './monitoring.js';

const SOFT_GAP_DAYS = 8;   // 8–13 days since last main session → informational note
export const MAJOR_GAP_DAYS = 14; // ≥14 days → offer to extend the plan (KG-A3 "miss ≥2 wk")

// By the weekday alone, so a day logged before the plan's start counts, too.
const isMainDow = iso => Program.resolveDate(iso, snapToMonday(iso)).isMain;

export const Replan = {
  // Returns null when there is no actionable gap, else
  // { gapDays, missedCount, anchor, daysOff, severity: 'soft'|'major', canShift, shiftDays }.
  // gapDays runs from the anchor. daysOff is the time since the last main session of the plan that was
  // done, however often the banner was answered or only a check-in was made in between; null if there is none.
  // Pure function of (plan, todayISO) — reads plan.days directly, no Storage access.
  detectGap(plan, todayISO) {
    const settings = plan?.settings;
    const start = Program.effectiveStart(settings);
    if (!start) return null;
    const ctx = Program.resolveForSettings(settings, todayISO);
    // In the week after its last one a plan can still be extended, unless a comp ended it. On comp
    // day there is nothing left to replan.
    const canShift = settings.anchorMode !== 'compDate', isOver = !!ctx?.outOfCycle;
    if (!ctx || ctx.slot === 'goal' || (isOver && !(canShift && isRetestWeek(ctx)))) return null;

    // Anchor = the latest signal that the schedule was on track: last touched
    // main-slot day, cycle start, plan creation (a fresh plan whose computed
    // start lies in the past — routine in compDate mode — is not a gap), or an
    // explicit acknowledgment from a previous banner.
    let anchor = start;
    const created = (plan.createdAt || '').slice(0, 10);
    if (created > anchor) anchor = created;
    const ack = settings.gapAcknowledgedThrough;
    if (ack && ack > anchor) anchor = ack;
    const days = plan.days || {};
    // Marked "Missed" is the athlete saying it was not done, unless results say otherwise.
    const touched = d => !!days[d] && !isAnswerOnly(days[d]) && (days[d].status !== 'missed' || wasTrained(days[d]));
    // After the plan the retest counts, on any weekday and today, too, once it is done. The page asks for a pain
    // check-in first.
    const end = Program.effectiveEnd(settings);
    const counts = d => (d > end ? d <= todayISO && isSessionDone(days[d]) : d < todayISO && isMainDow(d) && touched(d));
    const mainDays = Object.keys(days).filter(counts).sort(), lastMain = mainDays.at(-1);
    if (lastMain > anchor) anchor = lastMain;
    const lastDone = mainDays.findLast(d => isSessionDone(days[d]));

    const gapDays = daysBetween(anchor, todayISO);
    // After the plan there is no load to ease back in with, only weeks to make up.
    if (gapDays < (isOver ? MAJOR_GAP_DAYS : SOFT_GAP_DAYS)) return null;

    // Main-slot days inside the gap with no log entry — for the banner copy only.
    let missedCount = 0;
    for (let d = addDays(anchor, 1); d < todayISO; d = addDays(d, 1)) {
      if (Program.resolveForSettings(settings, d).isMain && !touched(d)) missedCount++;
    }

    return {
      gapDays,
      missedCount,
      anchor,
      daysOff: lastDone ? daysBetween(lastDone, todayISO) : null,
      severity: gapDays >= MAJOR_GAP_DAYS ? 'major' : 'soft',
      canShift,
      // Whole weeks, rounded DOWN. Must never exceed gapDays: shiftDays is added
      // to effectiveStart, so shiftDays > gapDays would push the new start past
      // today itself (outOfCycle) whenever the anchor is the raw cycle start —
      // floor keeps today's post-shift offset in [0,6], always safely in-cycle,
      // while staying an exact multiple of 7 so the Monday re-snap in
      // Program.effectiveStart is a no-op (the shift you see is the shift you get).
      shiftDays: Math.floor(gapDays / 7) * 7
    };
  },

  // Would fewer sets on the seven days from a date change one of them? A recovery week and the taper have
  // fewer already, a third hard Saturday too, and before and after the plan there are none.
  hasSetsToCut(plan, benchmarks, fromISO) {
    const cut = { ...plan, settings: { ...plan.settings, ...volumeCutPatch(plan.settings, fromISO) } };
    const exercisesOf = (plan, n) => JSON.stringify(Program.build(plan, addDays(fromISO, n), benchmarks).exercises);
    return [0, 1, 2, 3, 4, 5, 6].some(n => exercisesOf(cut, n) !== exercisesOf(plan, n));
  },

  // What "Extend plan" stores. The plan carries on `shiftDays` later from this week's Monday,
  // and the weeks before it keep their dates, so what was logged in them stays where it was.
  // With nothing trained yet there is nothing to keep, and the whole plan starts later.
  extendPatch({ settings, days }, gap, todayISO) {
    const start = Program.effectiveStart(settings);
    const begun = Object.keys(days || {}).some(d => d >= start && wasTrained(days[d]));
    return {
      gapAcknowledgedThrough: todayISO,
      ...(begun
        ? { extensions: [...(settings.extensions || []), { from: snapToMonday(todayISO), days: gap.shiftDays }] }
        : { scheduleShiftDays: (Number(settings.scheduleShiftDays) || 0) + gap.shiftDays })
    };
  }
};

// After new dates: a retest day that is inside the cycle now has more to do than the retest (ADR-0012).
export function reopenRetests(planId) {
  const { settings, days } = Storage.getPlan(planId);
  for (const [iso, day] of Object.entries(days)) {
    if (day.sessionId !== 'post-goal-retest' || day.status !== 'completed') continue;
    const ctx = Program.resolveForSettings(settings, iso); // null without a start date
    if (ctx && !ctx.outOfCycle) Storage.setDay(planId, iso, { status: 'partial' });
  }
}
