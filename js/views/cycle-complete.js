// The card of a finished cycle on the Today page: what it added up to, and the form that starts the next one.

import { Storage } from '../storage.js';
import { Program } from '../program.js';
import { reopenRetests } from '../replan.js';
import { today as todayIso, addDays as addDaysIso, snapToMonday } from '../dates.js';
import { doneAs, isSessionDone } from '../exercise-inputs.js';
import { liftOf } from '../max-tests.js';
import { escHtml as esc } from '../ui.js';
import { guideButton } from './guides.js';
import { openOnboarding, pretty } from './onboarding.js';
import { setSelectedDate, planId, setPlanSettings } from './today-day.js';
import { asActualObj } from './exercise-cards.js';

// A plan without a comp counts as complete from its last Sunday. On comp day the comp is
// still to come, so there it counts from the day after (ADR-0028).
export function isCycleComplete(settings, isoDate = todayIso()) {
  const endIso = Program.effectiveEnd(settings);
  if (!endIso) return false;
  return Program.goalDateOf(settings) ? isoDate > endIso : isoDate >= endIso;
}

function formatKgStat(v) {
  if (v == null) return '—';
  return `${parseFloat(Number(v).toFixed(1))} kg`;
}

// The heaviest hang and pull of a plan's cycle, in training or in a test. The retest in the week after
// the goal is a test of that cycle too (ADR-0012).
export function bestLifts(plan) {
  const start = Program.effectiveStart(plan?.settings), end = Program.effectiveEnd(plan?.settings), best = { maxHang20mm: null, pullup1RM: null };
  for (const [iso, day] of Object.entries(plan?.days || {})) {
    if (iso < start || (iso > end && day.sessionId !== 'post-goal-retest')) continue;
    for (const ex of day.exercises || []) {
      const lift = liftOf(ex), kg = parseFloat(asActualObj(doneAs(ex)).kg);
      if (lift && Number.isFinite(kg)) best[lift] = Math.max(best[lift] ?? kg, kg);
    }
  }
  return best;
}

export function cycleStatsHtml(plan) {
  const planned = Program.sessionDays(plan.settings), done = planned.filter(iso => isSessionDone(plan.days?.[iso])), best = bestLifts(plan);
  // By week and slot, like the Log: a week that came again after "Extend plan" still is the same sessions.
  const count = days => new Set(days.map(iso => { const { weekIdx, slot } = Program.resolveForSettings(plan.settings, iso); return `${weekIdx} ${slot}`; })).size;
  return `<div><div class="muted" style="font-size:.8rem">Sessions logged</div><b>${count(done)} / ${count(planned)}</b></div>
      <div><div class="muted" style="font-size:.8rem">Heaviest hang</div><b>${formatKgStat(best.maxHang20mm)}</b></div>
      <div><div class="muted" style="font-size:.8rem">Heaviest pull</div><b>${formatKgStat(best.pullup1RM)}</b></div>`;
}

export function cycleCompleteHtml(plan) {
  const weeks = Program.cycleWeeksOf(plan?.settings);
  const defaultStart = snapToMonday(addDaysIso(todayIso(), 6)); // today or the next Monday: a plan starts on one
  const defaultComp = addDaysIso(defaultStart, Program.cycleDays(weeks) - 1);

  return `<div class="card" data-cycle-complete="${esc(planId)}" style="text-align:center;padding:24px 16px">
    <div style="font-size:2rem;margin-bottom:8px">🎉</div>
    <h2 style="margin:0 0 4px">Cycle Complete!</h2>
    <p class="muted" style="margin:0 0 8px">${weeks} weeks done. Here's how you got on:</p>
    <p class="muted" style="margin:0 0 16px;font-size:.85rem">Cycle end: ${pretty(Program.effectiveEnd(plan.settings))}</p>
    <div class="row" data-cycle-stats style="justify-content:center;gap:24px;margin-bottom:20px;flex-wrap:wrap">
      ${cycleStatsHtml(plan)}
    </div>
    <div class="card" style="text-align:left;max-width:460px;margin:0 auto 16px;padding:12px 14px">
      <p style="margin:0 0 4px;font:600 13px 'Archivo';color:var(--text)">Before you start the next cycle</p>
      <p class="muted" style="margin:0 0 8px;font-size:.85rem">Did your tests move, and what holds you back now? A few questions, so that the next cycle isn't this one again with new numbers.</p>
      ${guideButton('cycle-review', 'Open the checklist')}
    </div>
    <div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap">
      <button class="primary" type="button" data-cycle-open>Start New Cycle</button>
      <button class="ghost" type="button" data-cycle-new-plan>New plan</button>
    </div>
    <p class="muted" style="margin:10px 0 0;font-size:.85rem">A new cycle keeps this plan's focus, length and taper. A new plan asks for them.</p>
    <div data-cycle-form hidden style="margin-top:16px;text-align:left;max-width:420px;margin-left:auto;margin-right:auto">
      <div class="field">
        <label style="display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:0;font:500 13px 'Archivo';color:var(--text)"><input type="radio" name="cycleAnchorMode" value="startDate" checked> Start from date</label>
      </div>
      <div class="field">
        <label style="display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:0;font:500 13px 'Archivo';color:var(--text)"><input type="radio" name="cycleAnchorMode" value="compDate"> Work back from comp</label>
      </div>
      <div class="field">
        <label for="newCycleStartDate">Start date</label>
        <input id="newCycleStartDate" type="date" value="${defaultStart}">
      </div>
      <div class="field">
        <label for="newCycleCompDate">Competition date</label>
        <input id="newCycleCompDate" type="date" value="${defaultComp}" disabled>
      </div>
      <div class="row" style="align-items:center;justify-content:center;gap:8px;flex-wrap:wrap">
        <button class="primary" type="button" data-cycle-start>Start</button>
        <span class="muted" data-cycle-error hidden style="color:#F0607A"></span>
      </div>
    </div>
  </div>`;
}

// The first day of the cycle that was just started, or today if that is later.
function showStart(redraw) {
  const start = Program.effectiveStart(Storage.getActivePlan().settings), now = todayIso();
  setSelectedDate(start > now ? start : now);
  redraw();
}

export function wireCycleComplete(root, redraw) {
  const openBtn = root.querySelector('button[data-cycle-open]');
  const form = root.querySelector('[data-cycle-form]');
  if (!openBtn || !form) return;

  const startInput = root.querySelector('#newCycleStartDate');
  const compInput = root.querySelector('#newCycleCompDate');
  const errorEl = root.querySelector('[data-cycle-error]');
  const radios = [...root.querySelectorAll('input[name="cycleAnchorMode"]')];

  function setError(msg = '') {
    if (!errorEl) return;
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  }

  function selectedMode() {
    return root.querySelector('input[name="cycleAnchorMode"]:checked')?.value || 'startDate';
  }

  function syncMode() {
    const mode = selectedMode();
    if (startInput) startInput.disabled = mode !== 'startDate';
    if (compInput) compInput.disabled = mode !== 'compDate';
    setError('');
  }

  openBtn.addEventListener('click', () => {
    form.hidden = !form.hidden;
    openBtn.textContent = form.hidden ? 'Start New Cycle' : 'Cancel';
    openBtn.className = form.hidden ? 'primary' : 'ghost';
    syncMode();
    if (!form.hidden) {
      if (selectedMode() === 'compDate') compInput?.focus();
      else startInput?.focus();
    }
  });

  radios.forEach(radio => radio.addEventListener('change', syncMode));
  syncMode();

  root.querySelector('[data-cycle-new-plan]').addEventListener('click', () => openOnboarding({ onDone: () => showStart(redraw) }));

  root.querySelector('[data-cycle-start]')?.addEventListener('click', () => {
    const anchorMode = selectedMode();
    const startDate = anchorMode === 'startDate' ? (startInput?.value || null) : null;
    const compDate = anchorMode === 'compDate' ? (compInput?.value || null) : null;

    if (anchorMode === 'startDate' && !startDate) {
      setError('Choose a start date.');
      return;
    }
    if (anchorMode === 'compDate' && !compDate) {
      setError('Choose a competition date.');
      return;
    }

    // It starts in the plan on the page, which another device may have put out of use.
    // With a comp less than a cycle away it began in the past. The weeks before today were not missed.
    const now = todayIso();
    if (!setPlanSettings({ anchorMode, startDate, compDate, gapAcknowledgedThrough: now, ...Program.newStart(Storage.getPlan(planId)?.settings, now) })) return redraw();
    Storage.setActivePlan(planId);
    reopenRetests(planId);
    showStart(redraw);
  });
}
