// Today view: prescribed session for today, readiness, warm-up, exercises with loads, log form, cooldown.
// ASCENT design: eyebrow + display title, accordion exercise cards, stepper inputs.
import { Storage } from '../storage.js';
import { Program } from '../program.js';
import { Loads } from '../loads.js';
import { Warmup } from '../warmup.js';
import { Replan, reopenRetests } from '../replan.js';
import { Monitoring } from '../monitoring.js';
import { today as todayIso, addDays as addDaysIso, snapToMonday } from '../dates.js';
import { inputVisibility, repsLabel, doneAs, isEffort, isSessionDone, isAllDone, isOff, hasEntry, actualHasResult, wasTrained, wasTrainedPastHangs, howto, unitLabel } from '../exercise-inputs.js';
import { liftOf, lastTested } from '../max-tests.js';
import { GRADES, climbEntry, climbsIn, climbsText } from '../climbs.js';
import { escHtml as esc, safeColor, flash, isTyping, keepFolds, confirmMax, kgText, addedKgRange, addStep, rpeText } from '../ui.js';
import { DRILL_CATEGORIES, WARMUP_DRILLS } from '../drills.js';
import { guideButton } from './guides.js';
import {
  fingerState, applyPainCheckIn, openRedFlagScreen, tweakStartHtml, wireTweakStart,
  redFlagSince, redFlagHtml, wireRedFlag,
  tweakCardModel, tweakCardHtml, wireTweakCard, beforeTweakHtml, capText, planToRead, daysOf
} from './tweak-return.js';

const SELECTED_DATE_KEY = 'todaySelectedDate';

const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function prettyDate(iso) {
  const d = new Date(iso + 'T00:00:00');
  return `${DOW[d.getDay()]} · ${d.getDate()} ${MON[d.getMonth()]}`;
}

// The date of the page: today, or the one that was chosen. A choice only counts on the day it was
// made, because the phone may stop this page and load it again two days later.
function getSelectedDate() {
  const [iso, chosenOn] = (sessionStorage.getItem(SELECTED_DATE_KEY) || '').split(' ');
  return chosenOn === todayIso() ? iso : todayIso();
}

export function setSelectedDate(iso) {
  sessionStorage.setItem(SELECTED_DATE_KEY, `${iso} ${todayIso()}`);
}

// The plan on the page. While something is typed here another device can put a different one in use,
// and the entry belongs to the plan it was made in.
let planId = null;
const getDay = date => Storage.getDay(planId, date);
const inPlan = write => (...entry) => {
  const isThere = !!Storage.getPlan(planId);
  if (isThere) Storage[write](planId, ...entry);
  else flash('Not saved: this plan was deleted in the meantime.', 4000);
  return isThere;
};
const setDay = inPlan('setDay'), setPlanSettings = inPlan('setPlanSettings');

function asActualObj(a) {
  if (!a) return {};
  if (typeof a === 'string') {
    // legacy fallback (shouldn't happen post-migration)
    return { raw: a };
  }
  return a;
}

function n(v) { return v == null || v === '' ? '' : v; }

// The test results on a page: kg per benchmark, the lifts without one, and the lift that is missing.
// One that the page calls optional, like the pull-up after the goal (ADR-0012), is not. What a page
// tests varies: a finger-tweak return switches the hang off (ADR-0017), and a cycle can open
// with the pull-up alone (ADR-0025).
function testResults(session, date) {
  const logged = storedOn(session, getDay(date));
  const kg = { maxHang20mm: null, pullup1RM: null };
  const empty = [];
  let missing = null;
  session.exercises.forEach((ex, i) => {
    const lift = ex.kind === 'test' ? liftOf(ex) : null;
    if (!lift) return;
    const value = asActualObj(logged[i]?.actual).kg;
    if (Number.isFinite(value)) kg[lift] = value;
    else {
      empty.push(lift);
      if (!ex.optional) missing = lift;
    }
  });
  return { kg, empty, missing };
}

const dayName = iso => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

// One result is enough to save. The other lift can follow later that day.
function retestBenchmarkContent(session, date) {
  const { kg, empty, missing } = testResults(session, date), { benchmarks } = Storage.get();
  const lifts = Object.keys(kg).filter(lift => kg[lift] != null), name = lift => (lift === 'pullup1RM' ? 'pull-up' : 'max hang');
  const saved = benchmarks.history.find(e => e?.date === date);
  // One that was saved and then emptied still sets the max.
  const still = empty.filter(lift => saved?.[lift] != null && saved[lift] === benchmarks[lift]).map(lift => `${name(lift)} ${esc(saved[lift])} kg`).join(', ');
  const line = still ? `Still saved from this day: ${still}. To correct it, enter the right number and save it.` : '';
  if (!lifts.length) return { button: '', line };
  // A newer test sets the max instead. One on a day still to come was saved there by mistake.
  const testedOn = lift => lastTested(benchmarks, lift, todayIso());
  const others = lifts.filter(lift => benchmarks[lift] !== kg[lift]), days = [...new Set(others.map(testedOn))];
  // Nothing on the page is new, and nobody typed in another max since, or emptied it.
  if (lifts.every(lift => saved?.[lift] === kg[lift]) && others.every(lift => benchmarks[lift] != null && testedOn(lift) > date)) {
    const text = !others.length ? '✓ Benchmarks updated — future loads recalculated'
      : `✓ Saved. You tested again on ${days.map(dayName).join(' and ')}. Your loads go by a ${others.map(lift => `${name(lift)} of ${esc(benchmarks[lift])} kg`).join(' and a ')}.`;
    // As tall as the button it takes the place of, or the end of the page would move.
    return { button: `<div class="muted" style="padding:13px 0;font-weight:600">${text}</div>`, line, isSaved: true };
  }
  return {
    button: '<button class="primary" type="button" data-retest-benchmark>📊 Save as Benchmark</button>',
    line: line || (missing ? `No ${name(missing)} result yet. You can save without it.` : '')
  };
}

function retestBenchmarkSection(session, date) {
  if (!session?.isRetest) return '';
  const { button, line } = retestBenchmarkContent(session, date);
  return `<div class="field" id="retestBenchmarkBox" style="${button || line ? '' : 'display:none'}"><div>${button}</div><p class="muted" style="margin:8px 0 0">${line}</p></div>`;
}

function warmupFoldHtml({ warmup, warmupKeys, skillDrills }, dayLog, drill) {
  const ticked = key => !!dayLog.warmup?.[key];
  return `<details data-fold="warm-up">
      <summary>Warm-up <span class="count">${warmupKeys.filter(ticked).length}/${warmup.length}</span></summary>
      <ul class="checklist">${warmup.map((t,i) =>
        `<li><label style="display:flex;gap:8px;cursor:pointer"><input type="checkbox" data-warmup="${warmupKeys[i]}" ${ticked(warmupKeys[i])?'checked':''}> ${t}</label></li>`).join('')}</ul>
      ${warmupDrillPickerHtml(skillDrills, dayLog.warmupDrill, drill)}
    </details>`;
}

// ADR-0012: post-goal retest offer (goal day +1..+7) — a small standalone
// card, not the full weekly session UI (there's no phase/week context to
// show; it's an out-of-cycle measurement). Reuses renderExercise and the
// existing retest-benchmark save flow.
function postGoalRetestCardHtml(session, routine, date, dayLog) {
  return `<div class="card" data-post-goal-retest>
    <h2 style="margin:0 0 4px">Post-goal retest</h2>
    <p class="muted" style="margin:0 0 14px;font-size:.85rem">In the week after your goal day, a fresh, tapered measurement (max hang; pull-up optional) captures this cycle's gains and gives your next cycle an honest starting benchmark. If that cycle starts within two weeks, its first Monday won't ask again for what you test here.</p>
    ${painRowHtml(dayLog.readiness?.pain)}
    ${tweakStartHtml(date)}
    ${session.notes.map(note => noteHtml(note)).join('')}
    ${session.exercises.every(ex => isOff(ex) || ex.kind === 'climbs') ? '' : warmupFoldHtml(routine, dayLog)}
    <div style="display:flex;flex-direction:column;gap:10px;margin-top:14px">
      ${exercisesHtml(session, dayLog, [], date)}
    </div>
    ${retestBenchmarkSection(session, date)}
  </div>`;
}

// A plan without a comp counts as complete from its last Sunday. On comp day the comp is
// still to come, so there it counts from the day after (ADR-0028).
function isCycleComplete(settings, isoDate = todayIso()) {
  const endIso = Program.effectiveEnd(settings);
  if (!endIso) return false;
  return Program.goalDateOf(settings) ? isoDate > endIso : isoDate >= endIso;
}

function formatKgStat(v) {
  if (v == null) return '—';
  return `${parseFloat(Number(v).toFixed(1))} kg`;
}

// The best hang and pull of a plan's cycle, by the benchmark they set. The retest in the week after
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

function cycleStatsHtml(plan) {
  const planned = Program.sessionDays(plan.settings), done = planned.filter(iso => isSessionDone(plan.days?.[iso])), best = bestLifts(plan);
  // By week and slot, like the Log: a week that came again after "Extend plan" still is the same sessions.
  const count = days => new Set(days.map(iso => { const { weekIdx, slot } = Program.resolveForSettings(plan.settings, iso); return `${weekIdx} ${slot}`; })).size;
  return `<div><div class="muted" style="font-size:.8rem">Sessions logged</div><b>${count(done)} / ${count(planned)}</b></div>
      <div><div class="muted" style="font-size:.8rem">Best hang</div><b>${formatKgStat(best.maxHang20mm)}</b></div>
      <div><div class="muted" style="font-size:.8rem">Best pull</div><b>${formatKgStat(best.pullup1RM)}</b></div>`;
}

function cycleCompleteHtml(plan) {
  const weeks = Program.cycleWeeksOf(plan?.settings);
  const defaultStart = snapToMonday(addDaysIso(todayIso(), 6)); // today or the next Monday: a plan starts on one
  const defaultComp = addDaysIso(defaultStart, Program.cycleDays(weeks) - 1);

  return `<div class="card" data-cycle-complete="${esc(planId)}" style="text-align:center;padding:24px 16px">
    <div style="font-size:2rem;margin-bottom:8px">🎉</div>
    <h2 style="margin:0 0 4px">Cycle Complete!</h2>
    <p class="muted" style="margin:0 0 8px">${weeks} weeks done. Here's how you got on:</p>
    <p class="muted" style="margin:0 0 16px;font-size:.85rem">Cycle end: ${esc(Program.effectiveEnd(plan.settings))}</p>
    <div class="row" data-cycle-stats style="justify-content:center;gap:24px;margin-bottom:20px;flex-wrap:wrap">
      ${cycleStatsHtml(plan)}
    </div>
    <div class="card" style="text-align:left;max-width:460px;margin:0 auto 16px;padding:12px 14px">
      <p style="margin:0 0 4px;font:600 13px 'Archivo';color:var(--text)">Before you start the next cycle</p>
      <p class="muted" style="margin:0 0 8px;font-size:.85rem">Did your tests move, and what holds you back now? A few questions, so that the next cycle isn't this one again with new numbers.</p>
      ${guideButton('cycle-review', 'Open the checklist')}
    </div>
    <button class="primary" type="button" data-cycle-open>Start New Cycle</button>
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

// Big display title: session label with the "(phase)" parenthetical stripped —
// the phase already lives in the eyebrow line.
function displayTitle(session) {
  return (session.label || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim().replace(/\s+·\s+/g, ' · ');
}

// IB-042: the flavor badge showed a bare "boulder"/"sport"/"hybrid" with no
// explanation — the adjacent energy-system badge carries a title, this one
// didn't. Name what the emphasis means.
// IB-052: the badge now reflects THIS session's content-flavor (session.styleFlavor),
// not the raw week-alternation — so on a hybrid Build sport-parity Thursday it reads
// "boulder" to match the limit-bouldering session, instead of contradicting it. The
// old "may not match the label" caveat is retired because it now does match.
function flavorLabel(flavor) {
  const name = { boulder: 'bouldering', sport: 'sport / route climbing', lead: 'lead climbing', hybrid: 'hybrid — both disciplines' }[flavor] || flavor;
  return `This session's focus: ${name}. On a hybrid plan the emphasis alternates week to week and each session is labelled by what it actually trains.`;
}

const noteHtml = (note, icon = '⚙') => `<div class="deload-note" style="margin-top:10px">${icon} ${note}</div>`;

function headerHtml(date, ctx, session) {
  const phaseName = ctx.phase.charAt(0).toUpperCase() + ctx.phase.slice(1);
  const deloadBadge = ctx.deload ? `<span class="badge deload">Deload</span>` : '';
  const retestBadge = session?.isRetest ? `<span class="badge taper">${session.cycleStart ? 'Test' : 'Retest'}</span>` : '';
  const energy = session?.energySystem && session.energySystem !== '—' ? `<span class="muted">${session.energySystem}</span>` : '';
  // IB-052: prefer the session's day-level content-flavor over the week-level
  // ctx.flavor, so the badge names the session actually prescribed. Falls back to
  // ctx.flavor (e.g. the post-goal retest card, which carries no session flavor).
  // Comp day names none: the plan can't know which kind of comp it is.
  const dayFlavor = ctx.slot === 'goal' ? null : session?.styleFlavor ?? ctx.flavor;
  const flavor = dayFlavor ? `<span class="badge focus-${dayFlavor === 'boulder' ? 'boulder' : dayFlavor === 'hybrid' ? 'hybrid' : 'sport'}" title="${esc(flavorLabel(dayFlavor))}">${esc(dayFlavor)}</span>` : '';
  return `<div>
    <div class="eyebrow">
      <span>${prettyDate(date)}</span>
      <span class="dot"></span>
      <span class="phase-txt">Week ${ctx.weekIdx} · ${phaseName}</span>
    </div>
    <div class="display-title">${displayTitle(session)}</div>
    <div class="row" style="margin-top:9px">${flavor}${deloadBadge}${retestBadge}${energy}</div>
    ${(() => {
      // Phase-mechanics notes from the prescription pipeline (session.notes,
      // in pass order): deload/taper cut, ADR-0009 ramp, ADR-0015 readiness
      // gating, coach-review §8 Sunday hint. Notes are NOT mutually
      // exclusive — a deload week can also be a Lighter readiness day — so
      // every entry renders. Legacy fallback covers stored/older sessions.
      const notes = session?.notes
        || [session?.deloadNote, session?.taperNote, session?.rampNote, session?.readinessNote, session?.sunHint].filter(Boolean);
      return notes.map(note => noteHtml(note)).join('');
    })()}
    ${session?.styleNote ? noteHtml(session.styleNote, '↔') : ''}
  </div>`;
}

// ADR-0008: informational for a short gap, actionable for a ≥2wk gap.
function gapBannerHtml(gap, { activePlan, date, hasLoads, isEased }) {
  if (!gap) return '';
  const inPlan = Storage.listPlans().length > 1 ? ' in this plan' : '';
  if (gap.severity === 'soft') {
    const advice = isEased ? 'easing back in; suggested loads below account for the time off' : `ease back in${hasLoads ? ': start below the suggested loads' : ''}`;
    return `<div class="gap-note">⏸ ${gap.daysOff == null ? `No main session logged${inPlan} for ${gap.gapDays} days` : `${gap.daysOff} days since your last main session${inPlan}`} — ${advice}.</div>`;
  }
  const weeks = gap.shiftDays / 7;
  // ADR-0031: offered, not done unasked, because the app can't see climbing that wasn't logged.
  const fewerSets = `<label style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer;text-transform:none;letter-spacing:0;font:inherit;color:inherit"><input type="checkbox" data-gap-fewer-sets checked> Fewer sets for the first week back. The loads usually rise a week later then.</label>`;
  const missedTxt = `${gap.missedCount} main session${gap.missedCount === 1 ? '' : 's'} missed`;
  const time = `${gap.gapDays} days since ${gap.daysOff === gap.gapDays ? `your last main session${inPlan}` : prettyDate(gap.anchor)}`;
  if (gap.canShift) {
    const { weekIdx } = Program.resolveForSettings({ ...activePlan.settings, ...Replan.extendPatch(activePlan, gap, date) }, date);
    return `<div class="gap-note major">
      <p>⏸ It's been ${time} (${missedTxt}). Extend the plan to go on in week ${weekIdx}, or keep the original schedule.</p>
      ${fewerSets}
      <div class="row" style="gap:8px;margin-top:8px">
        <button type="button" class="primary" data-gap-extend>Extend plan by ${weeks} week${weeks === 1 ? '' : 's'}</button>
        <button type="button" class="ghost" data-gap-ack>Keep original schedule</button>
      </div>
    </div>`;
  }
  return `<div class="gap-note major">
    <p>⏸ It's been ${time} (${missedTxt}). Your goal date is fixed, so the schedule can't shift — consider adjusting your cycle or peak settings.</p>
    ${fewerSets}
    <div class="row" style="gap:8px;margin-top:8px">
      <button type="button" class="ghost" onclick="location.hash='#profile'">Adjust in Profile</button>
      <button type="button" class="ghost" data-gap-ack>Got it</button>
    </div>
  </div>`;
}

// ADR-0014: monitoring signals — advisory banners, nothing mutates without a
// tap (same idiom as the gap banner above). readinessTrend (the early volume
// cut) and red pain (a finger-tweak return, ADR-0017) have a real accept; the
// others are informational pointers, so their "accept" is just a dismissal.
const SIGNAL_ORDER = ['painCheckIn', 'readinessTrend', 'rpeDrift', 'retestPlateau'];

function signalsBannerHtml(signals) {
  if (!signals) return '';
  return SIGNAL_ORDER.map(key => {
    const sig = signals[key];
    if (!sig) return '';
    const major = sig.severity === 'red' ? ' major' : '';
    // Every signal surfaces its prescribed response (ADR-0014), not just the
    // ones that change something: those get an accept button; the ones with a
    // guide open it (red pain → the finger guide, beside its accept;
    // retest-plateau → the review checklist); the rest show the response as
    // advisory text.
    let actionEl = '';
    if (Monitoring.signalHasAccept(sig)) {
      actionEl = `<button type="button" class="primary" data-signal-accept="${key}">${sig.action}</button>`;
    }
    if (sig.guide) {
      actionEl += guideButton(sig.guide, sig.guideLabel || sig.action);
    } else if (sig.action && !actionEl) {
      actionEl = `<span class="muted">→ ${sig.action}</span>`;
    }
    return `<div class="gap-note${major}" data-signal-banner="${key}">
      <p>⚠ ${esc(sig.message)}</p>
      <div class="row" style="gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap">
        ${actionEl}
        <button type="button" class="ghost" data-signal-dismiss="${key}">${Monitoring.signalHasAccept(sig) ? 'Not now' : 'Got it'}</button>
      </div>
    </div>`;
  }).join('');
}

// ADR-0015: suggest-rest one-tap session swap. Swap-by-consent (ADR-0008/
// 0014 idiom) — declining keeps the planned session with the Lighter levers
// (applied unconditionally in prescribeForContext whenever it's not
// swapped, per the ADR's "keeps the planned session with Lighter levers"
// framing), not a further reduction.
function readinessSwapBannerHtml() {
  // The show/hide guard lives in the TOP_BANNERS registry model below.
  return `<div class="gap-note major" data-readiness-swap-banner>
    <p>⏸ Readiness suggests rest today. Swap this session for a light day (mobility + skill drill + antagonist mini-block)?</p>
    <div class="row" style="gap:8px;margin-top:8px">
      <button type="button" class="primary" data-readiness-swap-accept>Swap for a light day</button>
      <button type="button" class="ghost" data-readiness-swap-decline>Keep planned session</button>
    </div>
  </div>`;
}

function wireReadinessSwapBanner(root, date) {
  root.querySelector('[data-readiness-swap-accept]')?.addEventListener('click', () => {
    // iOS leaves focus in a field when a button is tapped. End that edit first: it can be
    // the day's first result, and then the session stays.
    if (root.contains(document.activeElement)) document.activeElement.blur();
    const day = getDay(date) || {};
    if (wasTrained(day)) flash('Already logged, so this session stays as it is.');
    else setDay(date, { acceptedReadinessSwap: true });
    renderToday(root);
  });
  root.querySelector('[data-readiness-swap-decline]')?.addEventListener('click', () => {
    setDay(date, { declinedReadinessSwap: true, acceptedReadinessSwap: false });
    renderToday(root);
  });
}

function dismissSignalForDay(date, key, sig) {
  setDay(date, Monitoring.dismissPatch(getDay(date), key, sig));
}

function wireSignalsBanner(root, activePlan, date, signals) {
  root.querySelectorAll('[data-signal-accept]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.signalAccept;
      // Not dismissed on accept: it is still a red-pain day, so the advice to
      // skip finger loading stays up (ADR-0017).
      if (Monitoring.acceptNeedsRedFlagScreen(signals?.[key])) {
        openRedFlagScreen({ onChange: () => renderToday(root) });
        return;
      }
      // Monitoring owns what an accept DOES (the actionKey adapter) — the
      // view only persists the returned patch.
      const patch = Monitoring.acceptSettingsPatch(signals?.[key], activePlan.settings, date);
      if (patch) setPlanSettings(patch);
      dismissSignalForDay(date, key, signals?.[key]);
      renderToday(root);
    });
  });
  root.querySelectorAll('[data-signal-dismiss]').forEach(btn => {
    btn.addEventListener('click', () => {
      dismissSignalForDay(date, btn.dataset.signalDismiss, signals?.[btn.dataset.signalDismiss]);
      renderToday(root);
    });
  });
}

function wireGapBanner(root, activePlan, gap) {
  const answer = (selector, patch) => root.querySelector(selector)?.addEventListener('click', () => {
    const cut = root.querySelector('[data-gap-fewer-sets]').checked && Monitoring.volumeCutPatch(activePlan.settings, todayIso(), { afterBreak: true });
    setPlanSettings({ ...patch(), ...cut });
    renderToday(root);
  });
  answer('[data-gap-extend]', () => Replan.extendPatch(activePlan, gap, todayIso()));
  answer('[data-gap-ack]', () => ({ gapAcknowledgedThrough: todayIso() }));
}

// ADR-0014: pain check-in — distinct from generic soreness (0-10 finger/
// elbow pain + a "worse this morning?" flag), the Silbernagel-model input.
// Zone coloring mirrors the Silbernagel gate this input feeds (monitoring.js):
// 0–2 fine, 3–5 hold progression, 6–10 skip finger loading. The colored track
// + end anchors say which way the scale runs without a separate legend.
const painZone = v => v <= 2 ? 'pz-green' : v <= 5 ? 'pz-amber' : 'pz-red';
function painRowHtml(pain) {
  return `
    <div class="field">
      <label id="pill-lbl-pain">Finger/elbow pain</label>
      <div class="pill-group pain-scale" role="group" aria-labelledby="pill-lbl-pain" data-pill-group="pain" style="flex-wrap:wrap">
        ${Array.from({ length: 11 }, (_, v) => v).map(v =>
          `<button type="button" class="pill ${painZone(v)} ${pain?.value === v ? 'active' : ''}" data-pain-pill data-val="${v}" aria-pressed="${pain?.value === v}">${v}</button>`
        ).join('')}
      </div>
      <div class="scale-anchors"><span>0 · no pain</span><span>10 · severe</span></div>
      <label class="pain-worse" style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer;text-transform:none;letter-spacing:0;font:400 13px 'Archivo';color:var(--text2)">
        <input type="checkbox" data-pain-worse ${pain?.settledByMorning === false ? 'checked' : ''}> Worse this morning than after your last session
      </label>
    </div>`;
}

function wirePainRow(root, save) {
  root.querySelectorAll('button[data-pain-pill]').forEach(p => {
    p.addEventListener('click', () => {
      const group = root.querySelector('[data-pill-group="pain"]');
      group.querySelectorAll('.pill').forEach(s => { s.classList.remove('active'); s.setAttribute('aria-pressed', 'false'); });
      p.classList.add('active'); p.setAttribute('aria-pressed', 'true');
      save({ value: parseInt(p.dataset.val, 10) }, `[data-pain-pill][data-val="${p.dataset.val}"]`);
    });
  });
  root.querySelector('[data-pain-worse]')?.addEventListener('change', (e) => {
    save({ settledByMorning: !e.target.checked }, '[data-pain-worse]');
  });
}

// A day's check-in with a pain answer changed: { value } or { settledByMorning }.
const withPain = (day, patch) => ({ ...day.readiness, pain: { ...day.readiness?.pain, ...patch } });

// The pain row is that of all plans (withEveryPain). So a new answer replaces the one of every plan
// that has one for that day, or the older one would still count.
function answerElsewhere(date, patch) {
  const [key] = Object.keys(patch);
  for (const { id, days } of Storage.listPlans()) {
    const day = days[date];
    if (id !== planId && day?.readiness?.pain?.[key] != null) Storage.setDay(id, date, { readiness: withPain(day, patch) });
  }
}

// The check-in of a page without a session to log: a rest day, or one outside the cycle.
function wirePainOnly(root, env) {
  const movedToNewDay = newDayGuard(root, env.date);
  wirePainRow(root, (patch, control) => {
    if (movedToNewDay()) return;
    answerElsewhere(env.date, patch);
    const day = getDay(env.date) || {};
    setDay(env.date, { readiness: withPain(day, patch) }, { ...env.painOnly, ...day });
    afterPainCheckIn(root, env, control);
  });
}

// Runs a redraw and keeps the control that was tapped where it was on the screen, with the
// focus on it. A banner or a note can appear above it, and the next tap of a quick pair
// would otherwise land on another row. What was folded out stays that way.
function keepUnderThumb(root, selector, redraw) {
  const control = () => root.querySelector(selector), topOf = () => control().getBoundingClientRect().top;
  const top = topOf();
  keepFolds(root, redraw);
  // Gone with what it was on: a drill that is taken back can end the light day. That is another
  // page then, so start at its top.
  if (!control()) return window.scrollTo(0, 0);
  window.scrollBy(0, topOf() - top);
  // A page can't be scrolled above its top. There the place of a banner that went stays empty until
  // the banners are drawn again.
  if (topOf() < top - 1) {
    const room = root.querySelector('[data-top-banners]').appendChild(document.createElement('div'));
    room.style.marginTop = `${top - topOf()}px`;
  }
  control().focus({ preventScroll: true });
}

// ADR-0027: "Belayer today?" picks the lead or the bouldering version of the session.
// syncBelayerBox fills in the lock and the hint, because a save can change both.
function belayerBoxHtml(date, belayer) {
  const pill = (answer, value, text) =>
    `<button type="button" class="pill ${belayer === value ? 'active' : ''}" data-belayer="${answer}" aria-pressed="${belayer === value}">${text}</button>`;
  return `<div class="card" data-belayer-box>
    <label id="pill-lbl-belayer">${date === todayIso() ? 'Belayer today?' : 'Belayer this day?'}</label>
    <div class="pill-group" role="group" aria-labelledby="pill-lbl-belayer" aria-describedby="belayer-hint">
      ${pill('yes', true, 'Yes · lead')}
      ${pill('no', false, 'No · boulder')}
    </div>
    <p class="muted" id="belayer-hint" style="margin:8px 0 0"></p>
  </div>`;
}

// Updates the buttons in place. Redrawing them would swallow a tap that is also what
// ends (and so saves) an edit in another field.
function syncBelayerBox(root, date) {
  const box = root.querySelector('[data-belayer-box]');
  if (!box) return;
  const day = getDay(date) || {};
  const locked = wasTrainedPastHangs(day);
  box.querySelectorAll('.pill').forEach(p => { p.disabled = locked; });
  box.querySelector('#belayer-hint').textContent =
    locked ? 'Already logged, so this stays as it is.'
      : typeof day.belayer === 'boolean' ? "Tap it again for the plan's own session."
      : "Leave it open for the plan's own session.";
}

// A phone can keep this page open overnight, still labelled "Today". A morning
// check-in would then overwrite yesterday's, and yesterday's pain may be what is
// holding a finger-tweak cap. So a check-in first moves the page to the new day,
// and returns true. Session entries still save to the day on screen, because a
// late session can run past midnight.
function newDayGuard(root, date) {
  const drawnToday = date === todayIso();
  return () => {
    if (!drawnToday || date === todayIso()) return false;
    renderToday(root);
    window.scrollTo(0, 0); // the date is at the top
    flash("It's a new day, so that tap wasn't saved. This is today's page.", 4500);
    return true;
  };
}

// Would the page be built differently now?
const isOutdated = page => !!page.session && JSON.stringify(buildPage(planToRead(), page.date).content) !== page.content;

// Brings the page up to date after a tap that can change more than its own control. If the
// page would be built differently now, it is drawn again. Otherwise only the banners are, so
// that open cards are left alone.
function refresh(root, page, control, isOld = false) {
  // Left open overnight. The tap is saved on its own day, and the page moves on to today: to its
  // top, because the control under the thumb would be today's.
  if (page.date !== getSelectedDate()) {
    renderToday(root);
    window.scrollTo(0, 0);
    flash(`Saved on ${prettyDate(page.date)}. This is today's page.`, 4500);
    return;
  }
  keepUnderThumb(root, control, () => {
    // End an edit first, as renderToday does. What was being typed can change the page too.
    if (root.contains(document.activeElement)) document.activeElement.blur();
    if (isOld || isOutdated(page)) return renderToday(root);
    redrawBanners(root, page);
  });
}

// The banners, and the numbers on the card of a finished cycle. The form on that card may be open.
function redrawBanners(root, page) {
  const env = bannerEnv(page), stats = root.querySelector('[data-cycle-stats]');
  root.querySelector('[data-top-banners]').innerHTML = topBannersHtml(env);
  wireTopBanners(root, env);
  if (stats) stats.innerHTML = cycleStatsHtml(env.activePlan);
}

// Pain raises or clears a warning. It can also hold a load's step up (ADR-0014, IB-100), take a
// strength test off the page (ADR-0025), or move the ceiling of a finger-tweak return (ADR-0017).
function afterPainCheckIn(root, page, control) {
  const ceilingMoved = applyPainCheckIn(page.date);
  refresh(root, page, control, ceilingMoved);
  if (ceilingMoved) return;
  // The pain row sits well below the banners, so say where the advice went if the top of it
  // is out of sight, or behind the app's header. With the tick taken back there may be none:
  // the banner then asks for an answer again.
  const isAdvice = Monitoring.painCheckInSignal(planToRead().days[page.date]?.readiness?.pain);
  const advice = isAdvice && root.querySelector('[data-signal-banner="painCheckIn"]');
  const sightLine = document.querySelector('.app-header')?.offsetHeight ?? 0;
  if (advice && advice.getBoundingClientRect().top < sightLine) flash('Pain logged — see the advice at the top', 3000);
}

// The top-of-page advisory banners (gap · monitoring signals · suggest-rest
// swap) as data instead of a per-branch list of render/wire calls. Each is the
// same consent-banner idiom — a condition, some copy, an accept/dismiss, a
// persisted flag, a re-render — so adding the next one (ADR-00NN) is one entry
// here, not an edit to every `renderToday` branch. `model(env)` returns the
// data the banner needs (falsy = don't show); `html`/`wire` are the existing
// implementations above, adapted. The red-flag reminder and the finger-tweak card
// report a state rather than asking something. Interventions that
// aren't top-of-page consent banners stay where they are: the retest "Save as
// Benchmark" lives inside the session card, the pain check-in is an input row,
// and cycle-complete replaces the whole page.
const TOP_BANNERS = [
  {
    key: 'redFlag', // ADR-0017: on every day's page, because a missed one can still be done late
    model: () => redFlagSince(),
    html: since => redFlagHtml(since),
    wire: root => wireRedFlag(root, () => renderToday(root))
  },
  {
    key: 'gap',
    model: env => env.gap,
    html: gapBannerHtml,
    wire: (root, gap, env) => wireGapBanner(root, env.activePlan, gap)
  },
  {
    key: 'signals',
    model: env => env.signals,
    html: signals => signalsBannerHtml(signals),
    wire: (root, signals, env) => wireSignalsBanner(root, env.activePlan, env.date, signals)
  },
  {
    key: 'tweakReturn', // ADR-0017
    model: env => tweakCardModel(env.date),
    // It asks for a pain check-in, so on a page without one it carries its own.
    html: (model, env) => tweakCardHtml(model, env.painOnly ? painRowHtml(env.dayLog.readiness?.pain) : ''),
    wire: (root, _m, env) => {
      wireTweakCard(root, () => renderToday(root));
      if (env.painOnly) wirePainOnly(root, env);
    }
  },
  {
    key: 'readinessSwap',
    // Only where taking it changes the session, so not on a rest day, a Tuesday, a Sunday
    // or in a comp's last days. And only until something is logged: results are matched to
    // exercises by position.
    model: env => Program.readinessCtxOf(env.dayLog).restOffered
      && Program.build(env.activePlan, env.date, Storage.get().benchmarks, { label: 'suggestRest', acceptRestSwap: true }, todayIso()).sessionId === 'readiness-rest-swap',
    html: () => readinessSwapBannerHtml(),
    wire: (root, _m, env) => wireReadinessSwapBanner(root, env.date)
  }
];

// The load suggested for one exercise, or null for a kind that has none. Whether its step up
// is held (pain, a recovery week, a taper) is Loads' to say; the view supplies the day (IB-028).
function suggestionFor(ex, i, { session, ctx, date, days, dayLog, multiplier, gap }) {
  if (ex.kind !== 'hangboard' && ex.kind !== 'pullup') return null;
  const load = Loads.resolveForDay({
    exercise: ex,
    exerciseIndex: i,
    sessionId: session.sessionId,
    dateISO: date,
    days,
    readinessMultiplier: multiplier,
    holdProgression: Loads.holdProgressionFor({ ctx, dayLog, session })
  });
  // The note on a break says to start below the suggested loads, also while nothing is cut yet.
  return load && { ...load, isMost: load.isMost || !!gap };
}

// What the banners decide from: the page's fixed facts plus the day's log and
// signals, read fresh because the region also redraws by itself.
function bannerEnv(page) {
  const { date, ctx } = page, activePlan = planToRead(Storage.getPlan(page.activePlan.id)) ?? page.activePlan;
  const dayLog = activePlan.days[date] || {};
  // ADR-0014: monitoring signals — same real-current-date restriction as the
  // gap banner; dismissed-today signals stay hidden until they re-fire.
  const signals = date === todayIso()
    ? Monitoring.activeSignals({
        days: daysOf(activePlan),
        benchmarks: Storage.get().benchmarks,
        dayLog,
        asOfIso: date,
        ...fingerState(date),
        ctx: ctx ?? null, // a page between two plans has none
        settings: activePlan.settings
      })
    : null;
  return { ...page, activePlan, dayLog, signals };
}

function topBannersHtml(env) {
  return TOP_BANNERS.map(b => { const m = b.model(env); return m ? b.html(m, env) : ''; }).join('');
}

function topBannersRegionHtml(env) {
  return `<div data-top-banners style="display:contents">${topBannersHtml(env)}</div>`;
}

function wireTopBanners(root, env) {
  for (const b of TOP_BANNERS) {
    const m = b.model(env);
    if (m) b.wire(root, m, env);
  }
}

const readinessLineHtml = ({ avg, label, multiplier }) =>
  `Avg ${avg ? avg.toFixed(1) : '—'} → <b>${label}</b> ${multiplier ? `(×${multiplier})` : ''}`;

// What a day's page is made of, as its log and the benchmarks stand now. `content` is what
// refresh() compares: the session, its warm-up, its loads with the reasons for them, and
// how the day is marked (partial is what a first save fills in). The retest after a goal
// doesn't show that.
function buildPage(activePlan, date) {
  const dayLog = activePlan.days[date] || {}, days = daysOf(activePlan), { benchmarks } = Storage.get();
  const ctx = Program.resolveDay(activePlan, date);
  const readiness = Loads.computeReadinessMultiplier(dayLog.readiness);
  const readinessCtx = Program.readinessCtxOf(dayLog), session = Program.build(activePlan, date, benchmarks, readinessCtx, todayIso());
  // Whoever declines the light day, or trains without an answer, keeps the planned session as on a
  // Lighter day. That goes for its loads too.
  const multiplier = readiness.multiplier || (readinessCtx.restOffered ? 0 : Loads.LIGHTER);
  // ADR-0012: Build-Monday micro-retest gate. The staleness rule itself is
  // Warmup's (IB-032) — it lives beside the threshold and the warm-up step it
  // gates; the view only supplies the day's context and the stored benchmarks.
  const microRetest = Warmup.isMicroRetestDue({ ctx, benchmarks, dateISO: date, dayLog, days });
  // Only surface a gap on the real current date — not while browsing history (ADR-0008).
  const gap = date === todayIso() ? Replan.detectGap(activePlan, date) : null;
  const stored = storedOn(session, dayLog);
  const loads = (session.exercises || []).map((ex, i) => {
    const now = suggestionFor(ex, i, { session, ctx, date, days, dayLog, multiplier, gap }), kg = dayLog.status === 'completed' ? stored[i]?.suggestedKg : null;
    // A completed day keeps the load that it showed, because that one counts as done (ADR-0031).
    return kg == null || kg === now?.suggestedKg ? now : { ...now, suggestedKg: kg, reason: ['what this page showed when you completed the day'] };
  });
  const routine = Warmup.forSession(session, { microRetest, benchmarks, loads });
  const isShownDone = stored.map(ex => doneAs(ex) !== ex?.actual); // an effort beside grey numbers
  const status = session.sessionId === 'post-goal-retest' ? null : dayLog.status || 'partial';
  return { readiness, gap, content: { session, routine, loads, isShownDone, status } };
}

export function renderToday(root) {
  // A field saves when focus leaves it, but on iOS a tap on a button leaves focus
  // where it was. End the edit first, or this redraw drops what was being typed.
  if (root.contains(document.activeElement)) document.activeElement.blur();
  const activePlan = planToRead();
  planId = activePlan.id;
  const date = getSelectedDate();
  const realToday = todayIso();
  const start = Program.effectiveStart(activePlan.settings);
  // Not on a later day that is only looked at while the cycle is still running.
  const completionHtml = isCycleComplete(activePlan.settings, date < realToday ? date : realToday) ? cycleCompleteHtml(activePlan) : '';

  // Date navigation row — always visible at the top of the view
  const isToday = date === realToday;
  const dateLabel = isToday
    ? `<div style="flex:1;text-align:center;font:700 13px 'Archivo';color:var(--text2)">${prettyDate(date)} <span class="muted">(Today)</span></div>`
    : `<button class="ghost date-jump-today" data-date-nav="today" title="Jump back to today">${prettyDate(date)} · tap for today</button>`;
  const dateNavHtml = `<div class="date-nav-card">
    <button class="ghost" data-date-nav="-1" title="Previous day" aria-label="Previous day">‹</button>
    ${dateLabel}
    <button class="ghost" data-date-nav="1" title="Next day" aria-label="Next day">›</button>
  </div>`;

  // Plan switcher — only shown when 2+ non-archived plans exist
  const allPlans = Storage.listPlans().filter(p => !p.archived);
  let planSwitcherHtml = '';
  if (allPlans.length >= 2) {
    const tabs = allPlans.map(p =>
      `<button class="plan-tab ${p.id === activePlan.id ? 'active' : ''}" data-plan-id="${esc(p.id)}" style="--plan-color:${safeColor(p.color)}">
        ${esc(p.name)}
      </button>`
    ).join('');
    planSwitcherHtml = `<div class="row" id="planSwitcher" style="gap:6px">${tabs}</div>`;
  }

  // Pages with no session still show a running finger-tweak return: it belongs to
  // the athlete, and a new or finished cycle must not hide it (ADR-0017).
  const noSessionEnv = bannerEnv({ activePlan, date, painOnly: { sessionId: 'out-of-cycle' } });

  if (!start) {
    root.innerHTML = dateNavHtml + planSwitcherHtml + topBannersRegionHtml(noSessionEnv) + `<div class="card"><h2>Set up your cycle</h2>
      <p class="muted">Configure your active plan with a start date or comp date.</p>
      <button class="primary" onclick="location.hash='#profile'">Go to Profile</button></div>`;
    wireDateNav(root, date);
    wireTopBanners(root, noSessionEnv);
    wireCycleComplete(root);
    wirePlanSwitcher(root, root);
    return;
  }

  const ctx = Program.resolveDay(activePlan, date);
  if (ctx?.outOfCycle) {
    const [title, text] = date > start ? ['After your plan', `It ends on ${prettyDate(Program.effectiveEnd(activePlan.settings))}.`]
      : realToday < start ? ['Not started yet', `Your plan starts on ${prettyDate(start)}.`] : ['Before your plan', `It started on ${prettyDate(start)}.`];
    const outsideHtml = `<div class="card"><h2>${title}</h2>
      <p class="muted">${text}</p>
      <button class="ghost" onclick="location.hash='#profile'">Change it in Profile</button></div>`;
    // ADR-0012: the retest on days 1 to 7 after the goal, below the card of the cycle that is over.
    // Once the next one is planned, the card says when that is.
    // One exception: a retest that was logged before the comp, when the app still
    // offered it there (ADR-0028). It keeps its page, without a card.
    const { content } = buildPage(activePlan, date), { session, routine } = content;
    if (session.isRetest) {
      const env = bannerEnv({ activePlan, date, ctx, session, content: JSON.stringify(content) });
      root.innerHTML = dateNavHtml + planSwitcherHtml + topBannersRegionHtml(env) + (date < start ? outsideHtml : completionHtml) + postGoalRetestCardHtml(session, routine, date, env.dayLog);
      wireDateNav(root, date);
      wireTopBanners(root, env);
      wireCycleComplete(root);
      wirePlanSwitcher(root, root);
      wire(root, date, session, { weekIdx: null, phase: 'post-goal', flavor: null, deload: false, retest: true }, 1.0, env);
      wireTweakStart(root, () => renderToday(root));
      return;
    }
    root.innerHTML = dateNavHtml + planSwitcherHtml + topBannersRegionHtml(noSessionEnv) + (completionHtml || outsideHtml);
    wireDateNav(root, date);
    wireTopBanners(root, noSessionEnv);
    wireCycleComplete(root);
    wirePlanSwitcher(root, root);
    return;
  }

  const dayLog = activePlan.days[date] || {};
  const readiness = dayLog.readiness || null;
  const { readiness: checkIn, gap, content } = buildPage(activePlan, date);
  const { session, routine } = content, { cooldown } = routine;

  const env = bannerEnv({
    activePlan, date, ctx, gap, session, content: JSON.stringify(content),
    hasLoads: content.loads.some(load => load?.suggestedKg != null),
    isEased: content.loads.some(load => load?.isEased),
    painOnly: session.isRest ? { sessionId: 'rest', label: session.label, status: 'rest' } : null
  });
  // Like the date and the plan, the belayer picks the session, so it sits above the title.
  // Nothing above the buttons depends on the answer, which keeps them under the thumb.
  const belayerHtml = Program.asksForBelayer(session) ? belayerBoxHtml(date, dayLog.belayer) : '';
  let body = dateNavHtml + planSwitcherHtml + completionHtml + belayerHtml + headerHtml(date, ctx, session) + otherSessionHtml(session, dayLog) + topBannersRegionHtml(env);

  if (session.isRest) {
    body += `<div class="card"><h2>Recovery checklist</h2>
      <ul class="checklist">${Warmup.restRecoveryChecklist(session).map((t,i) =>
        `<li><label style="display:flex;gap:8px;cursor:pointer;text-transform:none;letter-spacing:0;font:400 13px 'Archivo';color:var(--text2)"><input type="checkbox" data-rest-check="${i}" ${dayLog?.recovery?.[i]?'checked':''}> ${t}</label></li>`).join('')}</ul>
      <p class="muted">Recovered well? It will improve tomorrow's readiness.</p></div>`;
    // Pain that is worse the morning after counts as red (ADR-0014), and the day after Thursday's
    // hangs is a rest day. The card of a finger-tweak return has the question already.
    const hasPainRow = !!tweakCardModel(date), painHtml = (hasPainRow ? '' : painRowHtml(dayLog.readiness?.pain)) + tweakStartHtml(date);
    if (painHtml) body += `<div class="card">${painHtml}</div>`;
    body += `<div class="card"><div class="field"><label>Notes</label>
      <textarea id="sessionNotes" aria-label="Notes" placeholder="like climbing outside the plan">${esc(dayLog.sessionNotes || '')}</textarea></div></div>`;
    root.innerHTML = body;
    const save = patch => setDay(date, patch, wasTrained(getDay(date)) ? {} : { sessionId: 'rest', label: session.label, status: 'rest' });
    root.querySelectorAll('input[data-rest-check]').forEach(cb => {
      cb.addEventListener('change', () => save({ recovery: { ...getDay(date)?.recovery, [cb.dataset.restCheck]: cb.checked } }));
    });
    root.querySelector('#sessionNotes').addEventListener('change', e => save({ sessionNotes: e.target.value }));
    wireDateNav(root, date);
    wireCycleComplete(root);
    wireTopBanners(root, env);
    if (!hasPainRow) wirePainOnly(root, env);
    wireTweakStart(root, () => renderToday(root));
    wirePlanSwitcher(root, root);
    return;
  }

  if (ctx.slot.endsWith('-main') && dayLog.status !== 'completed') body += beforeTweakHtml(date);

  // Readiness — pill selectors (sleep / soreness / fatigue, 1–5). 5 is the good end of all three,
  // which nobody would guess for soreness and fatigue.
  const readinessRow = (key, worst, best) => `
    <div class="field">
      <label id="pill-lbl-${key}">${key.charAt(0).toUpperCase() + key.slice(1)}</label>
      <div class="pill-group" role="group" aria-labelledby="pill-lbl-${key}" data-pill-group="${key}">
        ${[1,2,3,4,5].map(v =>
          `<button type="button" class="pill ${readiness?.[key]===v?'active':''}" data-pill="${key}" data-val="${v}" aria-pressed="${readiness?.[key]===v}">${v}</button>`
        ).join('')}
      </div>
      <div class="scale-anchors"><span>1 · ${worst}</span><span>5 · ${best}</span></div>
    </div>`;

  body += `<div>
    <div class="section-label" style="margin-bottom:9px">Readiness</div>
    <div class="card">
      ${readinessRow('sleep', 'poor', 'great')}
      ${readinessRow('soreness', 'very sore', 'not sore')}
      ${readinessRow('fatigue', 'very tired', 'fresh')}
      <p class="muted" data-readiness-summary style="margin:4px 0 0">${readinessLineHtml(checkIn)}</p>
      <details class="muted" data-fold="readiness" style="margin-top:6px;font-size:0.85em">
        <summary style="cursor:pointer">About these numbers</summary>
        The readiness multipliers (×1.05 / ×1.0 / ×0.85 / rest), and how far your
        logged effort moves the next load, are an app convention, not clinical
        thresholds — the direction is sound, the exact numbers aren't validated.
        Trust your own logged trends over the multiplier.
      </details>
    </div>
    <div class="card" style="margin-top:10px">
      ${painRowHtml(readiness?.pain)}
      ${tweakStartHtml(date)}
    </div>
  </div>`;

  // Warm-up — collapsed
  if (routine.warmup.length) body += `<div class="card" style="padding-top:6px;padding-bottom:6px">${warmupFoldHtml(routine, dayLog, session.drill)}</div>`;

  // Exercises — accordion cards, first open. Comp day has none.
  if (session.exercises.length) {
    body += `<div style="display:flex;flex-direction:column;gap:10px">
    <div class="section-label">Session · tap to open &amp; log</div>
    ${exercisesHtml(session, dayLog, content.loads, date)}
  </div>`;
  }

  // Session feel + notes + status
  body += `<div class="card"><h2>Session</h2>
    <div class="field">
      <label>Session feel</label>
      <div class="pill-group" role="group" aria-label="Session feel" data-pill-group="sessionFeel">
        ${[1,2,3,4,5].map(v =>
          `<button type="button" class="pill ${(dayLog.sessionFeel ?? 3)===v?'active':''}" data-pill="sessionFeel" data-val="${v}" aria-pressed="${(dayLog.sessionFeel ?? 3)===v}">${v}</button>`
        ).join('')}
      </div>
    </div>
    <div class="field"><label>Notes</label>
      <textarea id="sessionNotes" aria-label="Session notes" placeholder="anything to remember">${esc(dayLog.sessionNotes || '')}</textarea></div>
    <div class="row">
      <button class="primary" id="markCompleted" style="flex:1">${dayLog.status === 'completed' ? '✓ Completed' : 'Mark completed'}</button>
      <button class="ghost" id="markPartial">Partial</button>
      <button class="ghost" id="markMissed">${dayLog.status === 'missed' ? '✗ Missed' : 'Missed'}</button>
    </div>
    ${retestBenchmarkSection(session, date)}</div>`;

  // Cooldown — collapsed
  if (cooldown.length) {
    const checkedCount = Object.values(dayLog?.cooldown || {}).filter(Boolean).length;
    body += `<div class="card" style="padding-top:6px;padding-bottom:6px"><details data-fold="cooldown">
      <summary>Cooldown <span class="count">${checkedCount}/${cooldown.length}</span></summary>
      <ul class="checklist">${cooldown.map((t,i) =>
        `<li><label style="display:flex;gap:8px;cursor:pointer"><input type="checkbox" data-cooldown="${i}" ${dayLog?.cooldown?.[i]?'checked':''}> ${t}</label></li>`).join('')}</ul>
    </details></div>`;
  }

  root.innerHTML = body;
  wireDateNav(root, date);
  wireCycleComplete(root);
  wireTopBanners(root, env);
  wireTweakStart(root, () => renderToday(root));
  wire(root, date, session, ctx, checkIn.multiplier, env, content.loads);
  wirePlanSwitcher(root, root);
}

function wireDateNav(root, date) {
  root.querySelectorAll('button[data-date-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.dateNav;
      let next;
      if (action === 'today')      next = todayIso();
      else if (action === '-1')    next = addDaysIso(date, -1);
      else if (action === '1')     next = addDaysIso(date, 1);
      else return;
      setSelectedDate(next);
      renderToday(root);
    });
  });
}

function wirePlanSwitcher(root, container) {
  container.querySelectorAll('button[data-plan-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      Storage.setActivePlan(btn.dataset.planId);
      renderToday(root);
    });
  });
}

function wireCycleComplete(root) {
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
    syncMode();
    if (!form.hidden) {
      if (selectedMode() === 'compDate') compInput?.focus();
      else startInput?.focus();
    }
  });

  radios.forEach(radio => radio.addEventListener('change', syncMode));
  syncMode();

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
    if (setPlanSettings({ anchorMode, startDate, compDate, gapAcknowledgedThrough: now, ...Program.newStart(Storage.getPlan(planId)?.settings, now) })) {
      Storage.setActivePlan(planId);
      const start = Program.effectiveStart(Storage.getPlan(planId).settings);
      setSelectedDate(start > now ? start : now);
      reopenRetests(planId);
    }
    renderToday(root);
  });
}

// Build the structured stepper inputs for an exercise.
function exerciseInputs(i, ex, actual, suggestion, date) {
  if (ex.drills) return ''; // drillPickerHtml renders its own pill picker + focus panel
  const vis = inputVisibility(ex);
  if (vis.none) return '';

  if (vis.optional) {
    const done = !!actual.done;
    return `<label class="optional-done"><input type="checkbox" data-optional-done="${i}" ${done ? 'checked' : ''}> <span>Done</span></label>`;
  }

  // Defaults so the user is one tap away from logging, not many.
  // sets/reps default to prescribed; kg to the suggestion; rpe to mid of target range.
  // All four are marked as "default" until the user touches them, and only a field that was
  // touched is saved, so we don't persist values the user didn't confirm.
  const setsDefault  = ex.prescribedSets ?? '';
  const repsDefault  = ex.prescribedReps ?? ex.prescribedTarget?.value ?? '';
  const kgDefault    = suggestion?.suggestedKg ?? '';
  const rpeDefault   = ex.rpeRange ? Math.round(((ex.rpeRange[0] + ex.rpeRange[1]) / 2) * 2) / 2 : '';
  const setsValue    = actual.sets ?? setsDefault;
  const repsValue    = actual.reps ?? repsDefault;
  const kgValue      = actual.kg   ?? kgDefault;
  const rpeValue     = actual.rpe  ?? rpeDefault;
  const setsIsDefault = actual.sets == null && setsDefault !== '';
  const repsIsDefault = actual.reps == null && repsDefault !== '';
  const kgIsDefault   = actual.kg   == null && kgDefault   !== '';
  const rpeIsDefault  = actual.rpe  == null && rpeDefault  !== '';

  const count = [vis.sets, vis.kg, vis.reps, vis.rpe].filter(Boolean).length;
  const rowCls = count >= 4 ? 'stepper-row four' : count === 2 ? 'stepper-row two' : count === 1 ? 'stepper-row one' : 'stepper-row';
  let row = `<div class="${rowCls}">`;
  // Help is typed with a minus, so say it where help is likely: in the log, in the suggestion, for the max, or under the cap of a return.
  const takesHelp = [kgValue, kgDefault, Storage.get().benchmarks[liftOf(ex)], Loads.tweakCeilingFor({ exercise: ex, dateISO: date })?.kg].some(kg => kg < 0);
  if (vis.kg)   row += stepper(`ex-${i}-kg`,   n(kgValue),  takesHelp ? 'Load · kg (− = assistance)' : 'Added load · kg', 0.5, kgIsDefault, '—');
  if (vis.rpe)  row += stepper(`ex-${i}-rpe`,  n(rpeValue), ex.rpeRange ? `RPE · target ${rpeText(ex.rpeRange)}` : 'RPE', 0.5, rpeIsDefault);
  if (vis.sets) row += stepper(`ex-${i}-sets`, n(setsValue), 'Sets', 1, setsIsDefault);
  if (vis.reps) row += stepper(`ex-${i}-reps`, n(repsValue), stepperCountLabel(ex), 1, repsIsDefault);
  row += '</div>';

  let suggestionBtn = '';
  // Hide the "tap to use" button when kg is already pre-filled with the suggestion —
  // it would be a no-op. Show it only when the user has a logged kg that differs.
  if (suggestion && suggestion.suggestedKg != null && !kgIsDefault && actual.kg != null && actual.kg !== suggestion.suggestedKg) {
    suggestionBtn = `<button class="suggest-btn" data-suggest-btn="${i}" data-suggest-kg="${suggestion.suggestedKg}">Suggested: ${kgText(suggestion.suggestedKg)} → tap to use</button>`;
  }
  return suggestionBtn + row;
}

// The hardest climbs since the last test (ADR-0014). They go by the date of the test and not into the
// day's log: entering them is no training, so it must not hold the session.
const climbsOn = date => climbsIn(Storage.get().benchmarks)[date];
const climbsSub = date => climbsText(climbsOn(date)) || 'since your last test';
function climbFieldsHtml(date) {
  const list = (discipline, name) => {
    const options = GRADES[discipline].map(g => `<option${g === climbsOn(date)?.[discipline] ? ' selected' : ''}>${g}</option>`).join('');
    return `<div><label class="stepper-label" for="climb-${discipline}">${name}</label>
      <select id="climb-${discipline}" data-climb="${discipline}"><option value="">—</option>${options}</select></div>`;
  };
  return `<div class="stepper-row two">${list('boulder', 'Boulder')}${list('route', 'Route')}</div>`;
}

// Stepper label for the "count" input: the capitalized unit from prescribedTarget
// ('problems' → 'Problems', 'min per set' → 'Minutes per set'), else the generic 'Reps'.
function stepperCountLabel(ex) {
  const label = repsLabel(ex).replace(/^min\b/, 'minutes');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

// Renders prescription facts as stacked rows instead of one "·"-joined
// line, so every exercise kind reads the same way. Pass ['Label', value]
// for a named fact (hang/rest/sets/RPE) or a bare string for a free-text
// clause split off ex.prescribed (climbing kinds have no per-field data
// to label, so those rows render without a label column).
function rxRowHtml(row) {
  if (Array.isArray(row)) {
    const [label, val] = row;
    return `<div class="rx-row"><span class="rx-label">${label}</span><span class="rx-val">${val}</span></div>`;
  }
  return `<div class="rx-row"><span class="rx-val">${row}</span></div>`;
}
function rxGridHtml(rows) {
  return `<div class="rx-grid">${rows.filter(Boolean).map(rxRowHtml).join('')}</div>`;
}
// Splits a program-authored ex.prescribed string on its ' · ' clause
// delimiter (used consistently across js/program.js) into separate rows.
function prescribedClauseRows(prescribed) {
  return (prescribed || '').split(' · ').filter(Boolean);
}

function stepper(id, value, label, step, isDefault = false, placeholder = '') {
  const wrapCls = isDefault ? 'stepper stepper-default' : 'stepper';
  // An iPhone's decimal keypad has no minus sign, which an assisted load needs.
  const mayGetMinus = id.endsWith('-kg') && !(value > 0);
  const inputAttrs = (mayGetMinus ? '' : ' inputmode="decimal"') + (isDefault ? ' data-default="1"' : '');
  return `<div>
    <label class="stepper-label" for="${id}">${label}</label>
    <div class="${wrapCls}">
      <button type="button" data-step="-" data-target="${id}" data-step-amount="${step}">−</button>
      <input type="number" id="${id}" step="${step}" value="${esc(value)}" placeholder="${esc(placeholder)}"${inputAttrs}>
      <button type="button" data-step="+" data-target="${id}" data-step-amount="${step}">+</button>
    </div>
  </div>`;
}

// Why this load is suggested: the steps `Loads.resolveForDay` took to get there (IB-041).
// It opens on a tap, because a phone has no way to show a hover tooltip (IB-102). Asked to
// rest, the athlete gets no load, so there is nothing to explain.
function loadReasonHtml(ex, suggestion) {
  if (suggestion?.suggestedKg == null) return '';
  return `<details class="muted why-load" data-load-reason data-fold="why ${esc(ex.name)}"><summary>Why ${kgText(suggestion.suggestedKg)}?</summary>
    <ul>${suggestion.reason.map(line => `<li>${esc(line)}</li>`).join('')}</ul></details>`;
}

// One-line summary under the accordion title: "2×5 · 62 kg suggested · RPE 8–9"
// (hangboard/pullup) or "4 problems · RPE 8–9" (climbing-kind, from prescribedTarget)
function accSub(ex, actual, suggestion) {
  const parts = [];
  if (ex.drills) {
    const chosen = ex.drills.find(d => d.key === actual.drill);
    parts.push(chosen ? `✓ ${chosen.name}` : `these two weeks: ${ex.drill.name}`);
    return parts.join(' · ');
  } else if (ex.prescribedTarget) {
    const val = actual.reps ?? ex.prescribedTarget.value;
    parts.push(`${val} ${unitLabel(val, ex.prescribedTarget.unit)}`);
  } else {
    const sets = actual.sets ?? ex.prescribedSets;
    const reps = actual.reps ?? ex.prescribedReps;
    if (sets && reps) parts.push(`${sets}×${reps}`);
    else if (ex.sets) parts.push(ex.sets);
  }
  if (suggestion?.suggestedKg != null) {
    parts.push(`${kgText(suggestion.suggestedKg)} suggested`);
  } else if (suggestion?.restSuggested) {
    parts.push('rest suggested');
  } else if (ex.hang) {
    parts.push(ex.hang);
  } else if (!ex.prescribedTarget && ex.prescribed) {
    parts.push(ex.prescribed.length > 46 ? ex.prescribed.slice(0, 44) + '…' : ex.prescribed);
  }
  if (ex.rpeRange) parts.push(`RPE ${rpeText(ex.rpeRange)}`);
  return parts.join(' · ');
}

// Crisp headline target for climbing-kind exercises (gym-ready spec §2):
// "Today's target → 4 problems", or when the volume was cut, the cut value first and the
// original dimmed and struck through: "Reduced target → 2 sets 4 sets" (IB-043 — final
// number first, matching the readiness/ramp branches). A deload is only one of the four
// cuts, and the note at the top of the page says which one it is.
function targetCalloutHtml(ex) {
  if (!ex.prescribedTarget) return '';
  const { value, unit } = ex.prescribedTarget;
  const label = unitLabel(value, unit);
  // ADR-0015 readiness scaling runs last in the prescription pipeline, so it
  // owns the callout when present. Show the immediate pre-readiness value,
  // plus the original template when a ramp also ran — without this, a ramp
  // that readiness cancels out renders as "30 ↑ from 30". Never set together
  // with originalTarget: readiness leaves an already-cut target alone.
  if (ex.readinessScaledFrom) {
    const { value: rv, unit: ru } = ex.readinessScaledFrom;
    const base = ex.rampedFrom;
    if (rv !== value || base) {
      const fromTxt = rv !== value ? `↓ from ${rv} ${unitLabel(rv, ru)}` : '';
      const baseTxt = base && base.value !== rv ? `${fromTxt ? ' · ' : ''}template ${base.value} ${unitLabel(base.value, base.unit)}` : '';
      return `<div class="callout"><span class="k">Readiness target</span><span class="v">${value} ${label} <span style="opacity:.6">${fromTxt}${baseTxt}</span></span></div>`;
    }
  }
  if (ex.originalTarget) {
    // IB-043: lead with the cut value and demote the struck-through original to
    // dimmed provenance, mirroring the readiness/ramp branches — on a deload day
    // the number the athlete acts on should be the headline, not the old template.
    const { value: ov, unit: ou } = ex.originalTarget;
    return `<div class="callout deload-target"><span class="k">Reduced target</span><span class="v">${value} ${label} <span style="opacity:.6"><s>${ov} ${unitLabel(ov, ou)}</s></span></span></div>`;
  }
  // ADR-0009 Base aerobic ramp — volume stepped up from the phase template.
  if (ex.rampedFrom) {
    const { value: rv, unit: ru } = ex.rampedFrom;
    return `<div class="callout"><span class="k">Ramped target</span><span class="v">${value} ${label} <span style="opacity:.6">↑ from ${rv} ${unitLabel(rv, ru)}</span></span></div>`;
  }
  return `<div class="callout"><span class="k">Today's target</span><span class="v">${value} ${label}</span></div>`;
}

// Glanceable execution cues (gym-ready spec §4 — hybrid how-to), after the drill if the exercise is about one.
function howtoHtml(ex) {
  const text = howto(ex);
  return (ex.drill ? `<div class="howto">${setDrillHtml(ex.drill)}</div>` : '')
    + (text ? `<div class="howto"><b>How</b>${text}</div>` : '');
}

// The drill that the app sets (ADR-0030).
const setDrillHtml = drill => `<b>These two weeks: ${drill.name}</b>${drill.focus}`;

// Technique-drill picker (KG-A9 + addendum): a category-chip filter narrows a
// (possibly long) drill list to one category at a time, with a pill per drill
// in the active category and a "Focus" detail panel for whichever drill is
// selected. It opens on the drill that the app sets, until one is selected. `slug` disambiguates
// DOM ids/data-attrs between the Tuesday exercise picker (slug = exercise index) and the
// warm-up embed (slug = 'warmup').
function categoryPillsHtml(drills, selectedKey, slug, setDrill) {
  const selected = drills.find(d => d.key === selectedKey);
  const cats = DRILL_CATEGORIES.filter(c => drills.some(d => d.category === c.key));
  const activeCat = (selected ?? setDrill).category;
  const chips = cats.map(c =>
    `<button type="button" class="chip ${c.key === activeCat ? 'active' : ''}" data-drill-chip="${c.key}" data-drill-slug="${slug}" aria-pressed="${c.key === activeCat}">${c.name}</button>`
  ).join('');
  const groups = cats.map(c => {
    const pills = drills.filter(d => d.category === c.key).map(d =>
      `<button type="button" class="pill ${d.key === selectedKey ? 'active' : ''}" data-drill-pill="${d.key}" data-drill-slug="${slug}" aria-pressed="${d.key === selectedKey}">${d.name}</button>`
    ).join('');
    return `<div class="pill-group drill-pills" role="group" aria-label="${c.name} drills" data-drill-cat-group="${c.key}" data-drill-slug="${slug}"${c.key === activeCat ? '' : ' style="display:none"'}>${pills}</div>`;
  }).join('');
  return `<div class="chip-row" role="group" aria-label="Drill category">${chips}</div>${groups}
    <div class="howto" id="drill-focus-${slug}">${drillFocusHtml(selected, setDrill)}</div>`;
}

function drillFocusHtml(selected, setDrill) {
  return selected ? `<b>Focus</b>${selected.focus}`
    : `${setDrillHtml(setDrill)}<p style="margin:8px 0 0">Tap the drill you do, this one or another. Tap it again to take it back.</p>`;
}

function drillPickerHtml(i, ex, actual) {
  return categoryPillsHtml(ex.drills, actual.drill, String(i), ex.drill);
}

// Thu/Sat warm-up embed — same category-chip/pill mechanism, but day-level
// (dayLog.warmupDrill) rather than tied to an exercise index.
function warmupDrillPickerHtml(drills, selectedKey, setDrill) {
  if (!drills || !drills.length) return '';
  return `<div class="warmup-drill-embed">
    <div class="section-label" style="margin-bottom:8px">Climb the warm-up with a drill</div>
    ${categoryPillsHtml(drills, selectedKey, 'warmup', setDrill)}
  </div>`;
}

// suggestions: from suggestionFor, or null for an exercise without a load.
function exercisesHtml(session, dayLog, suggestions, date) {
  const stored = storedOn(session, dayLog);
  return session.exercises.map((ex, i) => renderExercise(ex, i, stored[i] || {}, suggestions[i], date)).join('');
}

function renderExercise(ex, i, stored, suggestion, date) {
  const actual = asActualObj(doneAs(stored));
  const notes = stored.notes || '';
  let prescribedStr = '';

  if (ex.kind === 'antagonist-block') {
    const items = ex.items.map(it => `<div class="item-row" style="padding:5.5px 0"><span class="item-name">${it.name}</span><span class="muted" style="text-align:right">${it.prescribed}</span></div>`).join('');
    return `<details class="acc" data-ex="${i}" data-fold="${esc(ex.name)}">
      <summary>
        <div>
          <div class="acc-title">${ex.name}</div>
          <div class="acc-sub">${ex.items.length} exercises</div>
        </div>
        <span class="acc-cv">＋</span>
      </summary>
      <div class="acc-body">
        ${items}
        ${notesField(i, notes, !!notes)}
      </div>
    </details>`;
  }

  if (ex.kind === 'hangboard' || ex.kind === 'pullup') {
    const { suggestedKg = null, range: [lo, hi] = [], isMost, tweakCeiling } = suggestion || {};
    // A finger-tweak ceiling under the whole band leaves one number: a cap, not a range. So does a day
    // whose load may not rise, and asked to rest, there is no load at all.
    let loadStr = suggestedKg == null ? '' : isMost ? capText(suggestedKg) : tweakCeiling && lo === hi ? capText(hi) : addedKgRange([lo, hi]);
    // ADR-0013: a kg range needs bodyweight AND the kind's benchmark — resolve
    // returns null (never a silent added-only fallback) when either is unset.
    // Name exactly what's missing so the empty load field isn't a mystery
    // (the old hint only covered bodyweight, so a missing max-hang benchmark
    // left the field blank with no explanation). But a null loadPctRange (e.g.
    // 7/3 Repeaters — bodyweight-only, no % prescription exists) means there
    // was never a suggestion to compute, so don't blame the benchmarks for it.
    const hasLoadPct = !!(ex.loadPctRange || ex.pctRange);
    let loadHint = '';
    if (!suggestion && hasLoadPct) {
      const bm = Storage.get().benchmarks || {};
      const missing = [];
      if (bm.bodyweight == null) missing.push('bodyweight');
      if (ex.kind === 'hangboard' && bm.maxHang20mm == null) missing.push('max-hang (20 mm) benchmark');
      if (ex.kind === 'pullup' && bm.pullup1RM == null) missing.push('pull-up 1RM benchmark');
      const what = missing.length ? missing.join(' + ') : 'benchmarks';
      loadHint = `<div class="muted" style="margin:4px 0">Set your ${what} in Profile to see a suggested load.</div>`;
    }
    // Bodyweight-only hangs get no suggested kg, but bodyweight alone can be over a
    // finger-tweak ceiling (ADR-0017).
    if (!hasLoadPct) {
      const cap = Loads.tweakCeilingFor({ exercise: ex, dateISO: date });
      loadStr = cap?.kg < 0 ? `bodyweight with ${-cap.kg} kg off` : Storage.get().benchmarks.maxHang20mm < 0 ? 'with assistance' : 'bodyweight';
    }
    const sets = ex.sets || `${ex.prescribedSets} × ${ex.prescribedReps}`;
    const rpe  = ex.rpeRange ? `RPE ${ex.rpeRange[0]}–${ex.rpeRange[1]}` : '';
    // Labeled rows instead of a single "·"-joined line — hang/rest/sets read
    // as distinct facts (work time vs. rest vs. rep scheme) rather than one
    // run-on sentence the athlete has to parse apart.
    prescribedStr = rxGridHtml([
      ex.hang && ['Work', ex.hang],
      ex.grip && ['Grip', ex.grip],
      sets && ['Sets', sets],
      ex.betweenSets && suggestedKg != null && !isMost && ['Between sets', ex.betweenSets],
      ex.rest && ['Rest', ex.rest],
      loadStr && ['Load', loadStr],
      rpe && ['Target', rpe]
    ]) + loadHint;
  } else if (ex.drills) {
    prescribedStr = drillPickerHtml(i, ex, actual);
  } else if (ex.prescribedTarget) {
    const rpe = ex.rpeRange ? ['Target', `RPE ${rpeText(ex.rpeRange)}`] : null;
    // ADR-0015: readiness-gating RPE cap note (Lighter day, climbing kinds
    // whose rpeRange tops out above 8.5 — campus/limit-boulder mainly).
    const capNote = ex.readinessCapNote ? `<div class="muted" style="margin:4px 0">⚠ ${ex.readinessCapNote}</div>` : '';
    prescribedStr = targetCalloutHtml(ex) + howtoHtml(ex) +
      `<div style="margin:0 0 6px">${rxGridHtml([...prescribedClauseRows(ex.prescribed), rpe])}</div>` + capNote;
  } else {
    const rpe = ex.rpeRange ? ['Target', `RPE ${ex.rpeRange[0]}–${ex.rpeRange[1]}`] : null;
    prescribedStr = rxGridHtml([...prescribedClauseRows(ex.prescribed), rpe]);
  }

  // Climbing-kind exercises and drill-choice exercises build their own
  // wrapping (target callout / pill picker + how-to); everything else still
  // gets the single .exercise-prescribe wrapper it always had.
  const prescribeBlock = (ex.prescribedTarget || ex.drills)
    ? prescribedStr
    : `<div class="exercise-prescribe" style="margin-top:0">${prescribedStr}</div>`;

  const openAttr = i === 0 ? ' open' : '';
  return `<details class="acc" data-ex="${i}" data-fold="${esc(ex.name)}"${openAttr}>
    <summary>
      <div>
        <div class="acc-title">${ex.name}</div>
        <div class="acc-sub">${esc(ex.kind === 'climbs' ? climbsSub(date) : accSub(ex, actual, suggestion))}</div>
      </div>
      <span class="acc-cv">＋</span>
    </summary>
    <div class="acc-body">
      ${prescribeBlock}
      ${loadReasonHtml(ex, suggestion)}
      ${ex.kind === 'climbs' ? climbFieldsHtml(date) : exerciseInputs(i, ex, actual, suggestion, date)}
      ${notesField(i, notes, !!notes)}
    </div>
  </details>`;
}

function notesField(i, value, openByDefault) {
  if (openByDefault) {
    return `<textarea data-ex-notes="${i}" aria-label="Notes" placeholder="notes" style="margin-top:8px">${esc(value)}</textarea>`;
  }
  return `<button type="button" class="notes-toggle" data-notes-toggle="${i}">+ note</button>
    <textarea data-ex-notes="${i}" aria-label="Notes" placeholder="notes" style="margin-top:8px;display:none"></textarea>`;
}

// What a day keeps of the plan for an exercise, for the Log, the load chain and the warnings: the target
// of that day can't be worked out again once the phase has moved on. A drill is found by its key, so a
// later change of the list reaches every day (KG-A9 addendum).
const planned = ({ name, kind, optional, prescribedTarget, prescribedSets, prescribedReps, rpeRange }) =>
  ({ name, kind, optional, prescribedTarget, prescribedSets, prescribedReps, rpeRange, prescribed: '', actual: {} });

// What is stored on a day for each exercise of a session. After a change of the plan, or from another
// device, that can be another session, or this one with other exercises. So it goes by name. A test
// keeps its result when it becomes optional. In the same session the place counts for a name that is
// not on the page: an exercise that is off now, or one that an older version called something else.
// An answer about the belayer leaves the entries only, without a session, so their places say nothing.
const nameOf = ex => String(ex?.name).replace(/ \(optional\)$/, '');
function storedOn(session, day) {
  const logged = day?.exercises || [], names = (session.exercises || []).map(nameOf);
  const isSame = day?.sessionId ? day.sessionId === session.sessionId : day?.belayer === undefined;
  return names.map((name, i) => logged.find(was => nameOf(was) === name) ?? (isSame && !names.includes(nameOf(logged[i])) ? logged[i] : undefined));
}

function otherSessionHtml(session, day) {
  const isDone = ex => isAllDone(day) && day.sessionId !== session.sessionId && !isOff(ex);
  const here = storedOn(session, day), others = (day.exercises || []).filter(ex => (hasEntry(ex) || isDone(ex)) && !here.includes(ex));
  return others.length ? `<div class="deload-note" data-other-session>⚙ Also logged on this day, in another session: ${esc(others.map(ex => ex.name).join(', '))}. You find it in the Log.</div>` : '';
}

// page: what the banners and refresh() go by. The retest after a goal has none, and no loads either.
function wire(root, date, session, ctx, readinessMult, page, loads = []) {
  const saved = () => getDay(date) || {};
  // The numbers on the page go with it, for whoever does them without a note (ADR-0031, ADR-0023). After
  // a check-in that suggests rest, that is the load that comes with the entry.
  const loadOf = i => {
    if (!loads[i]?.restSuggested) return loads[i];
    const plan = planToRead();
    return suggestionFor(session.exercises[i], i, { session, ctx, date, days: daysOf(plan), dayLog: plan.days[date] || {}, multiplier: Loads.LIGHTER });
  };
  const asPlanned = i => ({ ...planned(session.exercises[i]), suggestedKg: loadOf(i)?.suggestedKg });

  // What is stored along with an entry: the session on this page, with what was logged in it so far.
  function pageAsDay() {
    const cur = saved(), logged = cur.exercises || [], stored = storedOn(session, cur);
    return {
      // IB-058: never fabricate readiness. A `{3,3,3}` default here was stored by
      // any save (a set, a note) and fed the ADR-0014 trend baseline as a report.
      status: 'partial', sessionFeel: 3, sessionNotes: '', warmup: {}, cooldown: {},
      ...cur,
      week: ctx.weekIdx, phase: ctx.phase, weekFlavor: ctx.flavor, isDeload: ctx.deload,
      sessionId: session.sessionId,
      label: session.label, // the Log's name for a day without a load or an effort
      // Frozen once something is entered on it, not at the first save. Until then a check-in
      // (IB-058) or an answer about the belayer (ADR-0027) can still change the session.
      // A test that goes off or on again does so with its note (ADR-0025).
      // What was logged in another session comes after the exercises of this page.
      exercises: [...session.exercises.map((ex, i) => {
        const was = stored[i];
        return actualHasResult(was?.actual) && isOff(was) === isOff(ex) ? was : { ...asPlanned(i), ...(hasEntry(was) && { actual: was.actual, notes: was.notes }) };
      }), ...logged.filter(ex => hasEntry(ex) && !stored.includes(ex))]
    };
  }

  // Was another session done on this day? An answer about the belayer leaves it without one.
  const isOther = day => wasTrained(day) && !!day.sessionId && day.sessionId !== session.sessionId;

  // What was done stays (IB-153): a completed day is the session that was completed, whatever the plan
  // says now, and a day with results of another session is that one until a result of this one is saved.
  function persist(patch, isThisOne = false) {
    const day = saved(), stays = day.status === 'completed' || (isOther(day) && !patch.exercises && patch.status !== 'completed');
    setDay(date, patch, stays && !isThisOne ? {} : pageAsDay());
    syncBelayerBox(root, date);
  }

  // Saves what was entered on exercise i of this page. On a completed day that changes only its own
  // exercise, or adds it: what was not done then, like a test that was off, doesn't come in with it.
  function saveExercise(i, change) {
    const day = saved(), page = pageAsDay().exercises, isDone = day.status === 'completed', list = isDone ? [...day.exercises ?? []] : page;
    const at = isDone ? list.indexOf(storedOn(session, day)[i]) : i, was = list[at];
    // One that was only listed there, under another name, gives way to the one on this page.
    const cur = was && (hasEntry(was) || isOff(was) || nameOf(was) === nameOf(session.exercises[i])) ? was : asPlanned(i), now = { ...cur, ...change(cur) };
    // A result that only this session has: then this is the one that was done, and the next loads go by it.
    const isThisOne = isDone && !was && isOther(day) && actualHasResult(now.actual);
    if (isThisOne) page[i] = now;
    else list.splice(at < 0 ? list.length : at, 1, now);
    persist({ exercises: isThisOne ? page : list }, isThisOne);
  }

  // Saves a result. It can only be on a test that is on, so it goes by that name, whatever the test
  // was when the day was completed.
  function saveActual(i, patch) {
    saveExercise(i, cur => {
      const actual = { ...asActualObj(cur.actual), ...patch };
      return { ...(isOff(cur) && actualHasResult(actual) && asPlanned(i)), actual };
    });
  }

  const movedToNewDay = newDayGuard(root, date);

  // ===== Belayer today? (ADR-0027) =====
  syncBelayerBox(root, date);
  root.querySelectorAll('button[data-belayer]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (movedToNewDay()) return;
      // iOS leaves focus in a field when a button is tapped. End that edit first: it was
      // made on the session on screen, and it may be the entry that locks the answer.
      if (root.contains(document.activeElement)) document.activeElement.blur();
      const day = getDay(date) || {};
      if (!wasTrainedPastHangs(day)) {
        const answer = btn.dataset.belayer === 'yes';
        // An earlier save (a check-in, a hang) stored the name of the session being left.
        // Keep the logged hangs and clear the rest; the next save stores what is now on screen.
        setDay(date, { belayer: day.belayer === answer ? null : answer },
          day.exercises && { sessionId: null, label: null, exercises: day.exercises.filter(hasEntry) });
      }
      renderToday(root);
      root.querySelector(`[data-belayer="${btn.dataset.belayer}"]`).focus({ preventScroll: true });
    });
  });

  // ===== Pill selectors =====
  root.querySelectorAll('.pill[data-pill]').forEach(p => {
    p.addEventListener('click', () => {
      const key = p.dataset.pill;
      if (key !== 'sessionFeel' && movedToNewDay()) return;
      const val = parseInt(p.dataset.val, 10);
      // Toggle active state for siblings
      const group = root.querySelector(`[data-pill-group="${key}"]`);
      group.querySelectorAll('.pill').forEach(s => { s.classList.remove('active'); s.setAttribute('aria-pressed', 'false'); });
      p.classList.add('active'); p.setAttribute('aria-pressed', 'true');

      if (key === 'sessionFeel') {
        persist({ sessionFeel: val });
        return;
      }
      // readiness keys
      const r = { ...saved().readiness, [key]: val };
      const readiness = Loads.computeReadinessMultiplier(r);
      persist({ readiness: r });
      root.querySelector('[data-readiness-summary]').innerHTML = readinessLineHtml(readiness);
      // IB-058: the check-in must reach the session below, not just this line. Targets, the RPE
      // cap, the pre-filled kg and the rest-swap banner are all built at render. A check-in that
      // reads the same as before can still complete a trend, and that is a banner.
      refresh(root, page, `[data-pill="${key}"][data-val="${val}"]`, readiness.multiplier !== readinessMult);
    });
  });

  // ===== Pain check-in (ADR-0014, distinct from generic soreness) =====
  function persistPain(patch, control) {
    if (movedToNewDay()) return;
    answerElsewhere(date, patch);
    persist({ readiness: withPain(saved(), patch) });
    afterPainCheckIn(root, page, control);
  }
  wirePainRow(root, persistPain);

  // ===== Technique-drill category chips (KG-A9 + addendum) =====
  // Chips only control which category's pill-group is visible — no persist.
  root.querySelectorAll('button[data-drill-chip]').forEach(btn => {
    btn.addEventListener('click', () => {
      const slug = btn.dataset.drillSlug;
      const cat = btn.dataset.drillChip;
      root.querySelectorAll(`button[data-drill-chip][data-drill-slug="${slug}"]`).forEach(b => {
        b.classList.toggle('active', b === btn); b.setAttribute('aria-pressed', b === btn);
      });
      root.querySelectorAll(`[data-drill-cat-group][data-drill-slug="${slug}"]`).forEach(g => {
        g.style.display = g.dataset.drillCatGroup === cat ? '' : 'none';
      });
    });
  });

  // ===== Technique-drill pills (closes KG-A9; warm-up embed is the addendum) =====
  // Picking a Tuesday-exercise drill both selects it and marks the exercise
  // done (no separate checkbox); picking a warm-up drill just records the
  // choice on the day (dayLog.warmupDrill) — it doesn't gate anything. A tap on
  // the chosen one takes the choice back.
  root.querySelectorAll('button[data-drill-pill]').forEach(btn => {
    btn.addEventListener('click', () => {
      const slug = btn.dataset.drillSlug, ex = session.exercises[slug]; // none for the warm-up
      const drill = btn.classList.contains('active') ? null
        : (ex?.drills ?? WARMUP_DRILLS).find(d => d.key === btn.dataset.drillPill);

      root.querySelectorAll(`button[data-drill-pill][data-drill-slug="${slug}"]`).forEach(b => {
        const isChosen = !!drill && b === btn;
        b.classList.toggle('active', isChosen); b.setAttribute('aria-pressed', isChosen);
      });
      root.querySelector(`#drill-focus-${slug}`).innerHTML = drillFocusHtml(drill, session.drill);
      if (!ex) {
        persist({ warmupDrill: drill?.key ?? null });
        return;
      }

      const actual = { drill: drill?.key ?? null, done: !!drill };
      root.querySelector(`[data-ex="${slug}"] .acc-sub`).textContent = accSub(ex, actual);
      saveActual(+slug, actual);
      if (!drill) refresh(root, page, `[data-drill-pill="${btn.dataset.drillPill}"][data-drill-slug="${slug}"]`);
    });
  });

  // ===== Steppers =====
  function clearDefaultFlag(inp) {
    if (!inp) return;
    if (inp.hasAttribute('data-default')) {
      inp.removeAttribute('data-default');
      inp.closest('.stepper')?.classList.remove('stepper-default');
    }
  }

  root.querySelectorAll('button[data-step]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const amount = parseFloat(btn.dataset.stepAmount);
      const dir = btn.dataset.step === '+' ? 1 : -1;
      const inp = root.querySelector(`#${targetId}`);
      if (!inp) return;
      const cur = parseFloat(inp.value);
      // An empty effort field can't count from 0: + starts it at 1, − at 10.
      const first = targetId.endsWith('-rpe') ? (dir > 0 ? 1 : 10) : dir * amount;
      inp.value = isNaN(cur) ? first : addStep(cur, dir * amount);
      clearDefaultFlag(inp);
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      // At once, so that the next of some quick taps lands on the new button.
      followEntry(`[data-target="${targetId}"][data-step="${btn.dataset.step}"]`);
    });
  });

  // ===== Suggestion buttons (pre-fill kg) =====
  root.querySelectorAll('button[data-suggest-btn]').forEach(btn => {
    btn.addEventListener('click', () => {
      const i = btn.dataset.suggestBtn;
      const kg = parseFloat(btn.dataset.suggestKg);
      const inp = root.querySelector(`#ex-${i}-kg`);
      if (inp) {
        inp.value = kg;
        clearDefaultFlag(inp);
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  });

  // ===== Exercise field updates =====
  // Puts back what is stored, or the greyed pre-fill if nothing is.
  function refuse(i, field, inp, why) {
    flash(`${why}, so ${inp.value} was not saved.`, 3000);
    const stored = asActualObj(doneAs(storedOn(session, getDay(date))[i]))[field];
    inp.value = stored ?? inp.defaultValue;
    if (stored != null || inp.value === '') return;
    inp.setAttribute('data-default', '1');
    inp.closest('.stepper').classList.add('stepper-default');
  }
  // The button only when it changes: a tap on it also ends the edit of a field, and would miss a
  // button that is drawn again at that moment.
  let buttonDrawn = retestBenchmarkContent(session, date).button;
  function refreshRetestBenchmarkBox() {
    const box = root.querySelector('#retestBenchmarkBox');
    if (!box) return;
    const { button, line } = retestBenchmarkContent(session, date), [top, below] = box.children;
    // The line keeps its place when it goes, or at the end of the page the button moves away from the tap.
    below.style.minHeight = `${below.offsetHeight}px`;
    below.innerHTML = line;
    box.style.display = button || line ? '' : 'none';
    if (button === buttonDrawn) return;
    buttonDrawn = button;
    top.innerHTML = button;
  }

  // The page after a goal has nothing else to do, and no button for "completed". So its day is when the
  // results on it are saved, and no longer when they are gone.
  function markRetestDay() {
    if (session.sessionId !== 'post-goal-retest') return;
    const { button, isSaved } = retestBenchmarkContent(session, date), was = saved().status;
    const status = isSaved ? 'completed' : button ? was : 'partial';
    if (status !== was) persist({ status });
  }

  // Only this field: another device may have changed the others since the page was drawn. An empty
  // one takes the number back. Beside an effort the one that the page had there counts again.
  function saveNumber(i, field, inp) {
    if (inp.validity.badInput) return;
    const value = field === 'sets' ? parseInt(inp.value, 10) : parseFloat(inp.value);
    saveActual(i, { [field]: inp.value === '' ? undefined : value });
    if (inp.value === '') inp.value = asActualObj(doneAs(storedOn(session, saved())[i]))[field] ?? '';
    markRetestDay();
    refreshRetestBenchmarkBox();
  }

  for (let i = 0; i < session.exercises.length; i++) {
    ['sets','kg','reps','rpe'].forEach(k => {
      const inp = root.querySelector(`#ex-${i}-${k}`);
      if (!inp) return;
      // Typing the number that is already there, like a pre-filled load that was right, ends
      // without a `change`. It is an entry all the same, so leaving the field saves it then.
      let typed = false;
      const save = () => {
        typed = false;
        // A load below zero is help.
        const isRight = inp.value === '' || k === 'kg' || (k === 'rpe' ? isEffort(inp.value) : inp.value >= 0);
        if (!isRight) return refuse(i, k, inp, k === 'rpe' ? 'RPE goes from 1 to 10' : 'Only a load can be below zero');
        clearDefaultFlag(inp);
        saveNumber(i, k, inp);
      };
      inp.addEventListener('input', () => { typed = true; clearDefaultFlag(inp); });
      inp.addEventListener('change', save);
      inp.addEventListener('blur', () => { if (typed) save(); });
    });
  }

  // ===== Hardest climbs (ADR-0014) =====
  // All they can change on the page is a warning. A refresh() would take the focus off the list, and
  // after midnight it would leave the page before the second one is set.
  root.querySelectorAll('[data-climb]').forEach(select => select.addEventListener('change', () => {
    Storage.setGlobalBenchmarks(climbEntry(date, select.dataset.climb, select.value || null));
    select.closest('[data-ex]').querySelector('.acc-sub').textContent = climbsSub(date);
    keepUnderThumb(root, `#${select.id}`, () => redrawBanners(root, page));
  }));

  // An entry can change more than its field: the first one brings the loads of a check-in that
  // suggested rest, and answers the offer of a light day. Without its only entry, the day follows
  // the check-in again.
  function followEntry(control) {
    const isAnswered = root.querySelector('[data-readiness-swap-banner]') && wasTrained(getDay(date));
    if (isAnswered || isOutdated(page)) refresh(root, page, control);
    // Its card counts the hang Mondays, once half-crimp is back (ADR-0017).
    else if (tweakCardModel(date)?.crimpAt) keepUnderThumb(root, control, () => redrawBanners(root, page));
  }

  // After typing not at once, so that the tap that ended it still finds its button.
  let later;
  root.querySelectorAll('[data-ex] input:not([type="checkbox"]), [data-ex] textarea, #sessionNotes').forEach(field => field.addEventListener('blur', () => {
    clearTimeout(later);
    later = setTimeout(function catchUp() {
      if (!field.isConnected) return;
      if (isTyping()) { later = setTimeout(catchUp, 400); return; }
      const card = field.closest('[data-ex]'), isNowhere = document.activeElement === document.body;
      followEntry(card ? `[data-ex="${card.dataset.ex}"] summary` : '#sessionNotes');
      if (isNowhere) document.activeElement.blur(); // the tap was beside everything, so no frame around a title
    }, 400);
  }));

  // Optional exercise "Done ✓" checkboxes
  root.querySelectorAll('input[data-optional-done]').forEach(cb => {
    cb.addEventListener('change', () => {
      const i = +cb.dataset.optionalDone;
      saveActual(i, { done: cb.checked });
      refresh(root, page, `[data-optional-done="${i}"]`);
    });
  });

  // ===== +note toggle =====
  root.querySelectorAll('button[data-notes-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const i = btn.dataset.notesToggle;
      const ta = root.querySelector(`textarea[data-ex-notes="${i}"]`);
      if (ta) {
        ta.style.display = '';
        ta.focus();
      }
      btn.style.display = 'none';
    });
  });

  // ===== Notes per-exercise =====
  root.querySelectorAll('textarea[data-ex-notes]').forEach(inp => inp.addEventListener('change', () => saveExercise(+inp.dataset.exNotes, () => ({ notes: inp.value }))));

  // ===== Warmup / cooldown =====
  root.querySelectorAll('input[data-warmup]').forEach(cb => cb.addEventListener('change', () => {
    persist({ warmup: { ...saved().warmup, [cb.dataset.warmup]: cb.checked } });
    const sum = cb.closest('details')?.querySelector('summary .count');
    if (sum) {
      const total = root.querySelectorAll('input[data-warmup]').length;
      const checked = [...root.querySelectorAll('input[data-warmup]')].filter(x => x.checked).length;
      sum.textContent = `${checked}/${total}`;
    }
  }));
  root.querySelectorAll('input[data-cooldown]').forEach(cb => cb.addEventListener('change', () => {
    persist({ cooldown: { ...saved().cooldown, [cb.dataset.cooldown]: cb.checked } });
    const sum = cb.closest('details')?.querySelector('summary .count');
    if (sum) {
      const total = root.querySelectorAll('input[data-cooldown]').length;
      const checked = [...root.querySelectorAll('input[data-cooldown]')].filter(x => x.checked).length;
      sum.textContent = `${checked}/${total}`;
    }
  }));

  // ===== Session-level =====
  const notes = root.querySelector('#sessionNotes');
  notes?.addEventListener('change', () => persist({ sessionNotes: notes.value }));

  // Missed lives here now that the Log tab is a read-only feed — the
  // Calendar's missed-dot depends on this status being settable somewhere.
  for (const [button, status] of [['#markCompleted', 'completed'], ['#markPartial', 'partial'], ['#markMissed', 'missed']]) {
    root.querySelector(button)?.addEventListener('click', () => {
      persist({ status });
      refresh(root, page, button);
    });
  }
  // On the box, not on root: root outlives every re-render, so a listener there
  // stacks, and one tap saved the retest once per render (IB-084). The box is
  // rebuilt each render; refreshRetestBenchmarkBox only swaps its contents.
  root.querySelector('#retestBenchmarkBox')?.addEventListener('click', (e) => {
    // The tap may also have ended the typing that took the button away.
    if (!e.target.closest('[data-retest-benchmark]')?.isConnected) return;
    const { kg: values } = testResults(session, date);
    const before = Storage.get().benchmarks, after = { ...before, ...values };
    // ADR-0021 §4. Declining either one saves neither, so that a mistyped kg can be
    // corrected first.
    if (!confirmMax('maxHang20mm', before, after) || !confirmMax('pullup1RM', before, after)) return;
    // ADR-0014: the retest-save path appends a dated history snapshot
    // (feeding the retest-trajectory monitoring signal) rather than the
    // plain overwrite setGlobalBenchmarks does for ad-hoc Profile edits.
    Storage.saveRetestBenchmarks({
      // A lift not tested today is left out: its saved max stands, and the history
      // entry reads null (not tested), not a repeat of the old max.
      ...(values.maxHang20mm != null && { maxHang20mm: values.maxHang20mm }),
      ...(values.pullup1RM != null && { pullup1RM: values.pullup1RM })
    }, date, { cycleStart: !!session.cycleStart });
    markRetestDay();
    keepUnderThumb(root, '#retestBenchmarkBox', () => {
      refreshRetestBenchmarkBox();
      redrawBanners(root, page); // flat results raise a warning, and better ones take it away
    });
  });
}
