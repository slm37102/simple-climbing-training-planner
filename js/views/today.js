// Today view: prescribed session for today, readiness, warm-up, exercises with loads, log form, cooldown.
// ASCENT design: eyebrow + display title, accordion exercise cards, stepper inputs.

import { Storage, markOf, isRated } from '../storage.js';
import { Program } from '../program.js';
import { Loads } from '../loads.js';
import { Warmup } from '../warmup.js';
import { Replan } from '../replan.js';
import { Monitoring } from '../monitoring.js';
import { today as todayIso, addDays as addDaysIso } from '../dates.js';
import { doneAs, isEffort, isAllDone, isOff, hasEntry, actualHasResult, wasTrained, wasTrainedPastHangs } from '../exercise-inputs.js';
import { liftOf, lastTested } from '../max-tests.js';
import { climbEntry } from '../climbs.js';
import { escHtml as esc, safeColor, flash, isTyping, keepFolds, confirmMax, addStep, skipDoubleTap } from '../ui.js';
import { WARMUP_DRILLS } from '../drills.js';
import { guideButton } from './guides.js';
import {
  fingerState, applyPainCheckIn, openRedFlagScreen, tweakStartHtml, wireTweakStart, redFlagSince, redFlagHtml,
  wireRedFlag, tweakCardModel, tweakCardHtml, wireTweakCard, beforeTweakHtml, planToRead, daysOf
} from './tweak-return.js';
import { prettyDate, getSelectedDate, setSelectedDate, planId, getDay, setDay, setPlanSettings, showPlan } from './today-day.js';
import { asActualObj, showClimbs, accSub, isFinished, drillFocusHtml, warmupDrillPickerHtml, exercisesHtml, planned, nameOf, storedOn } from './exercise-cards.js';
import { decide, acceptCut, dismiss, toUndo, undoHtml, wireUndo } from './undo.js';
import { isCycleComplete, cycleStatsHtml, cycleCompleteHtml, wireCycleComplete } from './cycle-complete.js';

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
      : `✓ Saved. You tested again on ${days.map(prettyDate).join(' and ')}. Your loads go by a ${others.map(lift => `${name(lift)} of ${esc(benchmarks[lift])} kg`).join(' and a ')}.`;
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
        `<li><label><input type="checkbox" data-warmup="${warmupKeys[i]}" ${ticked(warmupKeys[i])?'checked':''}> ${t}</label></li>`).join('')}</ul>
      ${warmupDrillPickerHtml(skillDrills, dayLog.warmupDrill, drill)}
    </details>`;
}

// ADR-0012: post-goal retest offer (goal day +1..+7) — a small standalone
// card, not the full weekly session UI (there's no phase/week context to
// show; it's an out-of-cycle measurement). Reuses renderExercise and the
// existing retest-benchmark save flow.
function postGoalRetestCardHtml(session, routine, date, dayLog) {
  return `<div class="card" data-post-goal-retest>
    <h2 style="margin:0 0 4px">Retest after the plan</h2>
    <p class="muted" style="margin:0 0 14px;font-size:.85rem">In the week after your plan ends, test what it has brought: your max hang, and your pull-up if you like. The loads of your next cycle go by it. If that cycle starts within two weeks, its first Monday won't ask again for what you test here.</p>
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

// Big display title: session label with the "(phase)" parenthetical stripped —
// the phase already lives in the eyebrow line.
function displayTitle(session) {
  return (session.label || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim().replace(/\s+·\s+/g, ' · ');
}

// IB-042, IB-052: what the badge of a climbing day means. It names what this session trains
// (session.styleFlavor), not the week's turn.
function flavorLabel(flavor) {
  const name = { boulder: 'bouldering', sport: 'sport / route climbing', lead: 'lead climbing' }[flavor] || flavor;
  return `This session's focus: ${name}. A hybrid plan trains both, and each session says which one it is for.`;
}

const noteHtml = note => `<div class="deload-note" style="margin-top:10px">⚙ ${note}</div>`;

function headerHtml(date, ctx, session) {
  const phaseName = ctx.phase.charAt(0).toUpperCase() + ctx.phase.slice(1);
  const deloadBadge = ctx.deload ? `<span class="badge deload">Deload</span>` : '';
  const retestBadge = session?.isRetest ? `<span class="badge taper">${session.cycleStart ? 'Test' : 'Retest'}</span>` : '';
  const energy = session?.energySystem && session.energySystem !== '—' && !session.isRetest ? `<span class="muted">${session.energySystem}</span>` : '';
  // Only the two climbing days are for one or the other.
  const dayFlavor = ['thu-main', 'sat-main'].includes(ctx.slot) ? session?.styleFlavor : null;
  const flavor = dayFlavor ? `<span class="badge focus-${dayFlavor === 'boulder' ? 'boulder' : 'sport'}" title="${esc(flavorLabel(dayFlavor))}">${esc(dayFlavor)}</span>` : '';
  return `<div>
    <div class="eyebrow">
      <span>${prettyDate(date)}</span>
      <span class="dot"></span>
      <span class="phase-txt">Week ${ctx.weekIdx} · ${phaseName}</span>
    </div>
    <div class="display-title">${displayTitle(session)}</div>
    <div class="row" style="margin-top:9px">${flavor}${deloadBadge}${retestBadge}${energy}</div>
    ${session.notes.map(note => noteHtml(note)).join('')}
    ${session?.styleNote ? `<div class="tip">↔ ${session.styleNote}</div>` : ''}
  </div>`;
}

const weeksOf = ({ shiftDays }) => `${shiftDays / 7} week${shiftDays === 7 ? '' : 's'}`;

// Was the box "Fewer sets" unticked for this break? Every tap can draw the page again.
const fullSetsKey = gap => `todayFullSets/${gap.anchor}`;

// ADR-0008: informational for a short gap, actionable for a ≥2wk gap.
function gapBannerHtml(gap, { activePlan, date, hasLoads, isEased }) {
  const inPlan = Storage.listPlans().length > 1 ? ' in this plan' : '';
  if (gap.severity === 'soft') {
    const advice = isEased ? 'easing back in; suggested loads below account for the time off' : `ease back in${hasLoads ? ': start below the suggested loads' : ''}`;
    return `<div class="gap-note">⏸ ${gap.daysOff == null ? `No main session logged${inPlan} for ${gap.gapDays} days` : `${gap.daysOff} days since your last main session${inPlan}`} — ${advice}.</div>`;
  }
  // ADR-0031: offered, not done unasked, because the app can't see climbing that wasn't logged. Only if one of the
  // answers leaves sets to cut.
  const extended = { ...activePlan.settings, ...(gap.canShift && Replan.extendPatch(activePlan, gap, date)) };
  const isTicked = !sessionStorage.getItem(fullSetsKey(gap)), { benchmarks } = Storage.get();
  const fewerSets = [activePlan.settings, extended].some(settings => Replan.hasSetsToCut({ ...activePlan, settings }, benchmarks, date)) && `<label style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer;text-transform:none;letter-spacing:0;font:inherit;color:inherit"><input type="checkbox" data-gap-fewer-sets${isTicked ? ' checked' : ''}> Fewer sets for the first week back. The loads usually rise a week later then.</label>` || '';
  const missedTxt = `${gap.missedCount} main session${gap.missedCount === 1 ? '' : 's'} missed`;
  const time = `${gap.gapDays} days since ${gap.daysOff === gap.gapDays ? `your last main session${inPlan}` : prettyDate(gap.anchor)}`;
  if (gap.canShift) {
    const { weekIdx } = Program.resolveForSettings(extended, date);
    return `<div class="gap-note major">
      <p>⏸ It's been ${time} (${missedTxt}). Extend the plan to go on in week ${weekIdx}, or keep the original schedule.</p>
      ${fewerSets}
      <div class="row" style="gap:8px;margin-top:8px">
        <button type="button" class="primary" data-gap-extend>Extend plan by ${weeksOf(gap)}</button>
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
  return SIGNAL_ORDER.map(key => {
    const sig = signals[key];
    if (!sig) return '';
    const weight = { red: ' major', amber: ' amber' }[sig.severity] ?? '';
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
    return `<div class="gap-note${weight}" data-signal-banner="${key}">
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
    else decide('Swapped for a light day.', planId, date, { day: { acceptedReadinessSwap: true } });
    renderToday(root);
  });
  root.querySelector('[data-readiness-swap-decline]')?.addEventListener('click', () => {
    decide('Planned session kept.', planId, date, { day: { declinedReadinessSwap: true, acceptedReadinessSwap: false } });
    renderToday(root);
  });
}

function wireSignalsBanner(root, date, signals) {
  root.querySelectorAll('[data-signal-accept]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.signalAccept;
      // Not dismissed on accept: it is still a red-pain day, so the advice to
      // skip finger loading stays up (ADR-0017).
      if (Monitoring.acceptNeedsRedFlagScreen(signals?.[key])) {
        openRedFlagScreen({ onChange: () => renderToday(root) });
        return;
      }
      acceptCut(planId, date, signals?.[key]);
      renderToday(root);
    });
  });
  root.querySelectorAll('[data-signal-dismiss]').forEach(btn => {
    btn.addEventListener('click', () => {
      dismiss(planId, date, btn.dataset.signalDismiss, signals?.[btn.dataset.signalDismiss]);
      renderToday(root);
    });
  });
}

function wireGapBanner(root, activePlan, gap) {
  if (!gap) return;
  const box = root.querySelector('[data-gap-fewer-sets]'), key = fullSetsKey(gap);
  box?.addEventListener('change', () => (box.checked ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, 'yes')));
  // decided: what the button does to the plan, or null if it only closes the banner of a plan with a fixed goal.
  const answer = (selector, decided, patch) => root.querySelector(selector)?.addEventListener('click', () => {
    const dates = patch(), plan = { ...activePlan, settings: { ...activePlan.settings, ...dates } };
    const isCut = box?.checked && Replan.hasSetsToCut(plan, Storage.get().benchmarks, todayIso());
    const cut = isCut && Monitoring.volumeCutPatch(activePlan.settings, todayIso(), { afterBreak: true });
    const settings = { ...dates, ...cut }, text = [decided, cut && 'Fewer sets for 7 days.'].filter(Boolean).join(' ');
    if (text) decide(text, planId, todayIso(), { settings });
    else { setPlanSettings(settings); skipDoubleTap(); } // there was nothing to decide
    renderToday(root);
  });
  answer('[data-gap-extend]', `Plan extended by ${weeksOf(gap)}.`, () => Replan.extendPatch(activePlan, gap, todayIso()));
  answer('[data-gap-ack]', gap.canShift ? 'Original schedule kept.' : null, () => ({ gapAcknowledgedThrough: todayIso() }));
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

// Chooses the pill that was tapped, or takes it back if it was the chosen one. Returns whether it is chosen now.
function choose(pill, pills = pill.parentElement.children) {
  const isChosen = pill.getAttribute('aria-pressed') !== 'true';
  for (const p of pills) { p.classList.toggle('active', isChosen && p === pill); p.setAttribute('aria-pressed', isChosen && p === pill); }
  return isChosen;
}

function wirePainRow(root, save) {
  root.querySelectorAll('button[data-pain-pill]').forEach(p => {
    p.addEventListener('click', () => save({ value: choose(p) ? parseInt(p.dataset.val, 10) : null }, `[data-pain-pill][data-val="${p.dataset.val}"]`));
  });
  root.querySelector('[data-pain-worse]')?.addEventListener('change', (e) => {
    save({ settledByMorning: !e.target.checked }, '[data-pain-worse]');
  });
}

// Answers with one of them changed, or taken back (null): then it is gone, as if it had never been given.
const withAnswer = (answers, patch) => Object.fromEntries(Object.entries({ ...answers, ...patch }).filter(([, value]) => value != null));
// A day's check-in with a pain answer changed: { value } or { settledByMorning }.
const withPain = (day, patch) => ({ ...day.readiness, pain: withAnswer(day.readiness?.pain, patch) });

// The pain row is that of all plans (withEveryPain). So a new answer replaces the one of every plan
// that has one for that day, or the older one would still count. The same goes for taking it back.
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
    flash("It's a new day, so that tap wasn't saved. This is today's page.");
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
    flash(`Saved on ${prettyDate(page.date)}. This is today's page.`);
    return;
  }
  keepUnderThumb(root, control, () => {
    // End an edit first, as renderToday does. What was being typed can change the page too.
    if (root.contains(document.activeElement)) document.activeElement.blur();
    if (isOld || isOutdated(page)) return renderToday(root);
    redrawBanners(root, page);
  });
}

// The banners, the line under the check-in, and the numbers on the card of a finished cycle. The form
// on that card may be open.
function redrawBanners(root, page) {
  const env = bannerEnv(page), line = root.querySelector('[data-readiness-summary]'), stats = root.querySelector('[data-cycle-stats]');
  root.querySelector('[data-top-banners]').innerHTML = topBannersHtml(env);
  wireTopBanners(root, env);
  if (line) line.innerHTML = readinessLineHtml(env);
  if (line) root.querySelector('[data-check-in-line]').innerHTML = checkInLineHtml(env);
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
  if (advice && advice.getBoundingClientRect().top < sightLine) flash('Pain logged — see the advice at the top');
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
// and the cycle-complete card stands above everything else.
const TOP_BANNERS = [
  {
    key: 'redFlag', // ADR-0017: on every day's page, because a missed one can still be done late
    model: () => redFlagSince(),
    html: since => redFlagHtml(since),
    wire: root => wireRedFlag(root, () => renderToday(root))
  },
  {
    key: 'undo', // what the last tap on one of the others decided (IB-287)
    model: env => toUndo(env.activePlan.id, env.date),
    html: undoHtml,
    wire: root => wireUndo(root, () => renderToday(root))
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
    wire: (root, signals, env) => wireSignalsBanner(root, env.date, signals)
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
    holdProgression: Loads.holdProgressionFor({ ctx, dayLog, session }),
    phaseStart: ctx?.phaseStart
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
  // The retest in the week after the plan answers the offer to extend it.
  return { ...page, activePlan, dayLog, signals, gap: page.gap && Replan.detectGap(activePlan, date) };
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

// The answered check-in in a few words, for its folded card.
function checkInLineHtml({ dayLog: { readiness }, isPushed }) {
  const { label, key } = Loads.computeReadinessMultiplier(readiness), pain = readiness?.pain?.value;
  return [['sleep', 'soreness', 'fatigue'].some(answer => readiness?.[answer]) && (key === 'push' && !isPushed ? 'Normal' : label), pain != null && `pain ${esc(pain)}`].filter(Boolean).join(' · ');
}

// What the check-in does to this page. The factor is for loads in kg. All that a Push does is raise them
// (ADR-0015), so it is none where they may not go up (ADR-0019), and on a page without any.
function readinessLineHtml({ dayLog, ctx, session, hasLoads, isPushed, isRaised, isAfterPain }) {
  const { avg, label, multiplier, key } = Loads.computeReadinessMultiplier(dayLog.readiness), isHeld = key === 'push' && !isPushed;
  let detail = '';
  if (hasLoads && isHeld) {
    const cause = Loads.holdProgressionFor({ ctx, dayLog, session });
    detail = `no Push: ${!cause && isAfterPain ? 'your last check-in was with pain' : Loads.heldBecause(cause ?? 'layoff')}`;
  } else if (hasLoads && multiplier) {
    detail = key === 'lighter' ? 'loads at least one step down' // by their own rule (ADR-0031)
      : key === 'push' && !isRaised ? "adds nothing to today's loads" : `×${multiplier}`;
  }
  return `Avg ${avg ? avg.toFixed(1) : '—'} → <b>${isHeld ? 'Normal' : label}</b>${detail && ` (${detail})`}`;
}

// What a day's page is made of, as its log and the benchmarks stand now. `content` is what
// refresh() compares: the session, its warm-up, its loads with the reasons for them, and
// how the day is marked. The retest after a goal doesn't show that.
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
  const microRetest = Warmup.isMicroRetestDue({ ctx, benchmarks, dateISO: date, plan: activePlan });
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
  const mark = session.sessionId === 'post-goal-retest' ? null : markOf(dayLog);
  return { readiness, gap, content: { session, routine, loads, isShownDone, mark } };
}

export function renderToday(root) {
  // A field saves when focus leaves it, but on iOS a tap on a button leaves focus
  // where it was. End the edit first, or this redraw drops what was being typed.
  if (root.contains(document.activeElement)) document.activeElement.blur();
  const activePlan = planToRead();
  showPlan(activePlan.id);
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
  const noSessionEnv = more => bannerEnv({ activePlan, date, painOnly: { sessionId: 'out-of-cycle' }, ...more });

  if (!start) {
    const env = noSessionEnv();
    root.innerHTML = dateNavHtml + planSwitcherHtml + topBannersRegionHtml(env) + `<div class="card"><h2>Set up your cycle</h2>
      <p class="muted">Configure your active plan with a start date or comp date.</p>
      <button class="primary" onclick="location.hash='#profile'">Go to Profile</button></div>`;
    wireDateNav(root, date);
    wireTopBanners(root, env);
    wireCycleComplete(root, () => renderToday(root));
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
    const { gap, content } = buildPage(activePlan, date), { session, routine } = content;
    if (session.isRetest) {
      const env = bannerEnv({ activePlan, date, ctx, gap, session, content: JSON.stringify(content) });
      root.innerHTML = dateNavHtml + planSwitcherHtml + topBannersRegionHtml(env) + (date < start ? outsideHtml : completionHtml) + postGoalRetestCardHtml(session, routine, date, env.dayLog);
      wireDateNav(root, date);
      wireTopBanners(root, env);
      wireCycleComplete(root, () => renderToday(root));
      wirePlanSwitcher(root, root);
      wire(root, date, session, { weekIdx: null, phase: 'post-goal', flavor: null, deload: false, retest: true }, 1.0, env);
      wireTweakStart(root, () => renderToday(root));
      return;
    }
    const env = noSessionEnv({ gap });
    root.innerHTML = dateNavHtml + planSwitcherHtml + topBannersRegionHtml(env) + (completionHtml || outsideHtml);
    wireDateNav(root, date);
    wireTopBanners(root, env);
    wireCycleComplete(root, () => renderToday(root));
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
    isPushed: content.loads.some(load => load?.isPushed),
    isAfterPain: content.loads.some(load => load?.isAfterPain),
    isRaised: content.loads.some(load => load?.isRaised),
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
        `<li><label><input type="checkbox" data-rest-check="${i}" ${dayLog?.recovery?.[i]?'checked':''}> ${t}</label></li>`).join('')}</ul>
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
    root.querySelector('#sessionNotes').addEventListener('change', e => save({ sessionNotes: e.target.value.trim() }));
    wireDateNav(root, date);
    wireCycleComplete(root, () => renderToday(root));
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

  // Once it is answered it takes one line at the next opening, so that the exercises come up. Not with
  // pain: then the way to the finger-tweak return stays in sight. And not on the day a return finished: its
  // card points here, to correct the answer.
  const isAnswered = ['sleep', 'soreness', 'fatigue'].every(key => readiness?.[key]) && readiness.pain?.value != null;
  body += `<div class="card" style="padding-top:6px;padding-bottom:6px"><details data-fold="check-in"${isAnswered && !Monitoring.painCheckInSignal(readiness.pain) && !tweakCardModel(date)?.finished ? '' : ' open'}>
      <summary>Check-in <span class="count" data-check-in-line>${checkInLineHtml(env)}</span></summary>
      ${readinessRow('sleep', 'poor', 'great')}
      ${readinessRow('soreness', 'very sore', 'not sore')}
      ${readinessRow('fatigue', 'very tired', 'fresh')}
      <p class="muted" data-readiness-summary style="margin:4px 0 0">${readinessLineHtml(env)}</p>
      <details class="muted" data-fold="readiness" style="margin-top:6px;font-size:0.85em">
        <summary style="cursor:pointer">About these numbers</summary>
        A Push makes the added kilos ×1.05. On a Lighter day the added kilos ×0.85, or one
        step of 2.5% of the total load if that is more. These numbers, and how far your
        logged effort moves the next load, are an app convention, not clinical
        thresholds — the direction is sound, the exact numbers aren't validated.
        Trust your own logged trends over them.
      </details>
      <div class="check-in-pain">
        ${painRowHtml(readiness?.pain)}
        ${tweakStartHtml(date)}
      </div>
    </details></div>`;

  // Warm-up — collapsed
  if (routine.warmup.length) body += `<div class="card" style="padding-top:6px;padding-bottom:6px">${warmupFoldHtml(routine, dayLog, session.drill)}</div>`;

  // Exercises — accordion cards, the next one open. Comp day has none.
  if (session.exercises.length) {
    body += `<div style="display:flex;flex-direction:column;gap:10px">
    <div class="section-label">Session · tap to open &amp; log</div>
    ${exercisesHtml(session, dayLog, content.loads, date)}
  </div>`;
  }

  // Session feel + notes + status
  const { mark } = content, feel = isRated(dayLog) ? dayLog.sessionFeel : null;
  // The solid one is how the day is marked, or what there is to do.
  const markButton = (id, status, text) => `<button class="${(mark ?? 'completed') === status ? 'primary' : 'ghost'}" id="${id}" aria-pressed="${mark === status}">${text}</button>`;
  body += `<div class="card"><h2>Session</h2>
    <div class="field">
      <label>Session feel</label>
      <div class="pill-group" role="group" aria-label="Session feel" data-pill-group="sessionFeel">
        ${[1,2,3,4,5].map(v =>
          `<button type="button" class="pill ${feel===v?'active':''}" data-pill="sessionFeel" data-val="${v}" aria-pressed="${feel===v}">${v}</button>`
        ).join('')}
      </div>
      <div class="scale-anchors"><span>1 · poor</span><span>5 · great</span></div>
    </div>
    <div class="field"><label>Notes</label>
      <textarea id="sessionNotes" aria-label="Session notes" placeholder="anything to remember">${esc(dayLog.sessionNotes || '')}</textarea></div>
    <div class="day-marks">
      ${markButton('markCompleted', 'completed', mark === 'completed' ? '✓ Completed' : 'Mark completed')}
      ${markButton('markPartial', 'partial', mark === 'partial' ? '½ Partial' : 'Partial')}
      ${markButton('markMissed', 'missed', mark === 'missed' ? '✗ Missed' : 'Missed')}
    </div>
    ${retestBenchmarkSection(session, date)}</div>`;

  // Cooldown — collapsed
  if (cooldown.length) {
    const checkedCount = Object.values(dayLog?.cooldown || {}).filter(Boolean).length;
    body += `<div class="card" style="padding-top:6px;padding-bottom:6px"><details data-fold="cooldown">
      <summary>Cooldown <span class="count">${checkedCount}/${cooldown.length}</span></summary>
      <ul class="checklist">${cooldown.map((t,i) =>
        `<li><label><input type="checkbox" data-cooldown="${i}" ${dayLog?.cooldown?.[i]?'checked':''}> ${t}</label></li>`).join('')}</ul>
    </details></div>`;
  }

  root.innerHTML = body;
  wireDateNav(root, date);
  wireCycleComplete(root, () => renderToday(root));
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
      else                         next = addDaysIso(date, 1);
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
      status: 'partial', sessionNotes: '', warmup: {}, cooldown: {},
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
        return actualHasResult(was?.actual) && isOff(was) === isOff(ex) ? was : { ...asPlanned(i), ...(was && { actual: was.actual ?? {}, notes: was.notes }) };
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
      // Sets count for the grips on this page. A finger-tweak return can have begun since the first entry.
      return { ...(isOff(cur) && actualHasResult(actual) && asPlanned(i)), ...('sets' in patch && { grips: asPlanned(i).grips }), actual };
    });
    const saved = asActualObj(doneAs(storedOn(session, getDay(date))[i]));
    const ex = session.exercises[i], card = root.querySelector(`[data-ex="${i}"]`);
    const placeOfFields = () => card.querySelector('.acc-body').getBoundingClientRect().top, was = placeOfFields();
    card.querySelector('.acc-sub').textContent = accSub(ex, saved, loads[i]);
    const by = placeOfFields() - was; // that text can take another line now, and + and − stay under the thumb
    if (by) window.scrollBy(0, by);
    const isDone = isFinished(ex, saved), wayBack = card.querySelector('[data-suggest-btn]');
    card.toggleAttribute('data-done', isDone);
    if (wayBack) wayBack.style.visibility = isDone ? 'hidden' : ''; // it keeps its place, or the fields would move under the thumb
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
      const val = choose(p) ? parseInt(p.dataset.val, 10) : null;
      if (key === 'sessionFeel') {
        persist({ sessionFeel: val });
        return;
      }
      // readiness keys
      const r = withAnswer(saved().readiness, { [key]: val });
      const readiness = Loads.computeReadinessMultiplier(r);
      persist({ readiness: r });
      // IB-058: the check-in must reach the session below, not just this line. Targets, the RPE
      // cap, the pre-filled kg and the rest-swap banner are all built at render. A check-in that
      // reads the same as before can still complete a trend, and that is a banner.
      refresh(root, page, `[data-pill="${key}"][data-val="${p.dataset.val}"]`, readiness.multiplier !== readinessMult);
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
      const isChosen = choose(btn, root.querySelectorAll(`button[data-drill-pill][data-drill-slug="${slug}"]`)); // of any category
      const drill = isChosen ? (ex?.drills ?? WARMUP_DRILLS).find(d => d.key === btn.dataset.drillPill) : null;
      root.querySelector(`#drill-focus-${slug}`).innerHTML = drillFocusHtml(drill, session.drill);
      if (!ex) {
        persist({ warmupDrill: drill?.key ?? null });
        return;
      }

      const actual = { drill: drill?.key ?? null, done: !!drill };
      saveActual(+slug, actual);
      if (!drill) refresh(root, page, `[data-drill-pill="${btn.dataset.drillPill}"][data-drill-slug="${slug}"]`);
    });
  });

  // ===== Steppers =====
  function clearDefaultFlag(inp) {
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
      const cur = parseFloat(inp.value || inp.placeholder);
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
    flash(why);
    const stored = asActualObj(doneAs(storedOn(session, getDay(date))[i]))[field];
    inp.value = stored ?? inp.placeholder; // a "—" is no number and leaves it empty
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
    // It keeps its height when something in it goes, or at the end of the page the buttons move away from the tap.
    box.style.minHeight = `${box.offsetHeight}px`;
    below.innerHTML = line;
    if (button || line) box.style.display = '';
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
        if (inp.validity.badInput) return; // like a lone minus: it may still become a number
        // A load below zero is help.
        const isRight = inp.value === '' || k === 'kg' || (k === 'rpe' ? isEffort(inp.value) : inp.value >= 0);
        if (isRight) {
          clearDefaultFlag(inp);
          saveNumber(i, k, inp);
        } else refuse(i, k, inp, `${k === 'rpe' ? 'RPE goes from 1 to 10' : 'Only a load can be below zero'}, so ${inp.value} was not saved.`);
        if (document.activeElement === inp) makeRoom(); // still open, after an arrow key for example
      };
      // A typed number takes the place of the one that was there: 12 behind a grey 11 was saved as 1112 kg.
      // One that nobody entered makes room, stays in sight as the placeholder, and + and − go on from it.
      // One that was entered is selected by the first tap, so it can still be corrected or deleted.
      let number = '';
      const makeRoom = () => {
        const isEntered = asActualObj(storedOn(session, getDay(date))[i]?.actual)[k] != null;
        number = isEntered ? '' : inp.value;
        if (number) { inp.placeholder = number; inp.value = ''; }
        else if (isEntered) inp.addEventListener('click', () => inp.select(), { once: true });
      };
      inp.addEventListener('focus', makeRoom);
      inp.addEventListener('keydown', e => { if (/^Arrow(Up|Down)$/.test(e.key) && inp.value === '') inp.value = inp.placeholder; });
      // Enter ends an entry like a tap beside the field, or what is typed next joins it.
      inp.addEventListener('keyup', e => { if (e.key === 'Enter') inp.blur(); });
      inp.addEventListener('input', () => { typed = true; number = ''; clearDefaultFlag(inp); });
      inp.addEventListener('change', save);
      inp.addEventListener('blur', () => {
        if (inp.validity.badInput) {
          typed = false;
          refuse(i, k, inp, 'That was no number, so it was not saved.');
        } else if (typed) save();
        else if (inp.value === '') inp.value = number;
      });
    });
  }

  // ===== Hardest climbs (ADR-0014) =====
  // All they can change on the page is a warning. A refresh() would take the focus off the list, and
  // after midnight it would leave the page before the second one is set.
  root.querySelectorAll('[data-climb]').forEach(select => select.addEventListener('change', () => {
    Storage.setGlobalBenchmarks(climbEntry(date, select.dataset.climb, select.value || null));
    showClimbs(select.closest('[data-ex]'), date);
    keepUnderThumb(root, `#${select.id}`, () => redrawBanners(root, page));
  }));

  // An entry can change more than its field: the first one brings the loads of a check-in that
  // suggested rest, and answers the offer of a light day. Without its only entry, the day follows
  // the check-in again.
  function followEntry(control) {
    const isAnswered = root.querySelector('[data-readiness-swap-banner], [data-undo-note]') && wasTrained(getDay(date));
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
  root.querySelectorAll('textarea[data-ex-notes]').forEach(inp => inp.addEventListener('change', () => saveExercise(+inp.dataset.exNotes, () => ({ notes: inp.value.trim() }))));

  // ===== Warmup / cooldown =====
  for (const list of ['warmup', 'cooldown']) {
    const ticks = [...root.querySelectorAll(`input[data-${list}]`)];
    ticks.forEach(cb => cb.addEventListener('change', () => {
      persist({ [list]: { ...saved()[list], [cb.dataset[list]]: cb.checked } });
      cb.closest('details').querySelector('summary .count').textContent = `${ticks.filter(x => x.checked).length}/${ticks.length}`;
    }));
  }

  // ===== Session-level =====
  const notes = root.querySelector('#sessionNotes');
  notes?.addEventListener('change', () => persist({ sessionNotes: notes.value.trim() }));

  // Missed lives here now that the Log tab is a read-only feed — the
  // The ✗ on Cycle depends on this status being settable somewhere.
  for (const [button, status] of [['#markCompleted', 'completed'], ['#markPartial', 'partial'], ['#markMissed', 'missed']]) {
    root.querySelector(button)?.addEventListener('click', e => {
      persist({ status: e.currentTarget.getAttribute('aria-pressed') === 'true' ? null : status });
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
