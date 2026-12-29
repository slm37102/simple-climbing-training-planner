// Finger-tweak return on screen (ADR-0017): the red-flag screen that every way of
// starting one goes through (Today's banner, the Log panel, the manual button), the
// reminder that stays after a ticked red flag, and the status card on Today. The rules
// live in js/tweak-return.js; this file shows them and saves what they return.
import { Storage, stamp, startTime } from '../storage.js';
import { Program } from '../program.js';
import { TweakReturn, CRIMP_DAYS, checkedOn, withEveryPain } from '../tweak-return.js';
import { today } from '../dates.js';
import { flash, openScreen, screenHtml, kgText } from '../ui.js';
import { RED_FLAGS, guideButton } from './guides.js';

const guideLink = () => guideButton('finger-tweak', 'Read the guide', 'text-link');

const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function prettyDate(iso) {
  const d = new Date(iso + 'T00:00:00');
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
}
const pctText = pct => `${Math.round(pct * 100)}%`;
export const capText = kg => (kg < 0 ? `at least ${kgText(kg)}` : `up to ${kgText(kg)} added`);

const save = fingerTweak => Storage.setGlobalBenchmarks({ fingerTweak });

// A return that starts or goes on, or a red flag that was just ticked, with the time. When two devices
// sync, the last start counts (ADR-0029), so it is always later than the one it replaces, also if a
// clock was wrong then.
const startNow = (key, state) => ({ [key]: { ...state, startedAt: stamp(startTime(Storage.get().benchmarks[key])) } });

const runningOn = date => TweakReturn.armedOn(Storage.get().benchmarks, date);

// What the monitoring signals ask about the finger.
export function fingerState(date) {
  const running = runningOn(date);
  return { tweakArmed: !!running, canRestart: running?.ceilingPct > Program.TWEAK_START_PCT, flagged: !!redFlagSince(), checkedToday: checkedOn(Storage.get().benchmarks, date) };
}

// The plan a page is built from. A page that is open keeps its own when another device puts a different
// one in use.
export function planToRead(plan = Storage.getActivePlan()) {
  return plan && withEveryPain(plan, Storage.listPlans());
}
export const daysOf = plan => Object.entries(plan.days).sort(([a], [b]) => a.localeCompare(b));

// What the rules need to know about today. Every plan counts, for its log (the finger
// doesn't start over when a new cycle does) and for where the cap stops: the heaviest
// hang band asked for today, so switching to an easier plan can't uncap a harder one.
function rampInputs(date) {
  const plans = Storage.listPlans();
  const running = plans.filter(p => !p.archived)
    .map(p => Program.resolveForSettings(p.settings, date)).filter(ctx => ctx && !ctx.outOfCycle);
  return {
    days: daysOf(planToRead()),
    asOfIso: date,
    flagged: !!redFlagSince(),
    isBetweenPlans: !running.length,
    exitPct: Math.max(...(running.length ? running : [null]).map(ctx => Program.tweakExitPct(ctx)))
  };
}

// Call once a pain check-in is saved. Returns true if it moved the ceiling, which puts
// the loads on the page out of date. Only the real today counts: filling in an old day
// must neither earn a step nor lose one.
export function applyPainCheckIn(date) {
  const state = runningOn(date);
  if (date !== today() || !state) return false;
  const next = TweakReturn.advance(state, rampInputs(date));
  if (next === state) return false;
  Storage.stepFingerTweak(next);
  if (redFlagSince()) return false; // the page has no hangs then, so nothing on it goes by the cap
  const cap = pctText(next.ceilingPct);
  if (next.endedAt) flash('Finger-tweak return finished — normal hangs from tomorrow');
  else if (state.endedAt) flash(`Finger-tweak return running again — hang cap ${cap}`);
  else if (next.crimpAt) flash(`Half-crimp is back${next.crimpAt > date ? ' from tomorrow' : ''}, under the same cap`);
  else if (state.crimpAt) flash(`Hangs are open-hand again — hang cap ${cap}`);
  else flash(`Hang cap ${next.ceilingPct > state.ceilingPct ? 'raised' : 'back'} to ${cap}`);
  return true;
}

// ===== Red-flag screen =====

const SCREEN_ID = 'tweakScreenTitle';
const CANCEL = '<button type="button" class="cancel" data-close>Cancel</button>';

function doesHtml() {
  const kg = TweakReturn.ceilingKg(Storage.get().benchmarks, Program.TWEAK_START_PCT);
  return `<ul class="tweak-does">
        <li>cap your hangs at ${pctText(Program.TWEAK_START_PCT)} of your max${kg == null ? '' : ` (${capText(kg)})`}, open-hand only</li>
        <li>switch off campus and dynamic moves, max-hang tests and Thursday's hangs</li>
        <li>raise the cap by one point a week, as long as you keep logging clear pain check-ins</li>
        <li>then bring half-crimp back first, and the rest after two hang Mondays in a row without pain</li>
        <li>leave your climbing and the number of sets alone, so keep those easy by feel</li>
      </ul>
      <p class="muted">The numbers are this app's convention, not a tested rule. This is not medical advice. ${guideLink()}</p>`;
}

function askHtml(running) {
  return screenHtml({ id: SCREEN_ID, title: 'Check the finger first', body: `
      <p>Do any of these apply?</p>
      <ul class="tweak-flags">${RED_FLAGS.map(f => `<li>${f}</li>`).join('')}</ul>
      <p>If none do, ${running ? 'you can start the return again. It will' : 'starting a finger-tweak return will'}:</p>
      ${doesHtml()}`,
    foot: `<button type="button" class="ghost" data-tweak-flagged>Yes, at least one</button>
     <button type="button" class="primary" data-tweak-none data-close>None of these — start${running ? ' again' : ''}</button>`,
    top: CANCEL });
}

function refusalHtml() {
  return screenHtml({ id: SCREEN_ID, title: 'Stop loading this finger', body: `
      <p>That can be more than a tweak, so a finger-tweak return is the wrong plan for it. Get the finger evaluated by a hand or sports-medicine professional before you load it again.</p>
      <p>Until it has been checked, your plan has no hangs, campus, hard climbing or max tests, and Today reminds you. If you climb, keep it easy and open-handed, without dynamic moves, and stop if it hurts.</p>
      <p>${guideLink()}</p>`,
    foot: '<button type="button" class="primary" data-close>Close</button>' });
}

// The question after a check-up. It doesn't ask the list again: a pop that was felt stays a yes.
function checkedHtml(running) {
  return screenHtml({ id: SCREEN_ID, title: 'The finger has been checked', body: `
      <p>Go on only if whoever checked the finger says that you can load it again. Not yet, or did they give you a plan of their own? Then cancel, and your plan here stays without finger training.</p>
      ${running ? `<p>Your finger-tweak return was at ${pctText(running.ceilingPct)} of your max. It can go on from there, and the next step then counts from today.</p>` : ''}
      <p>${running ? 'Starting it again' : 'A finger-tweak return'} will:</p>
      ${doesHtml()}`,
    foot: `<button type="button" class="ghost" data-tweak-checked data-close>${running ? 'Go on with the return' : 'No return needed'}</button>
     <button type="button" class="primary" data-tweak-none data-close>${running ? 'Start it again' : 'Start a return'}</button>`,
    top: CANCEL });
}

// Opens one of the two screens that can start a return. onChange: call it once the state is another.
// answer: what else that answer says.
function openStartScreen(html, onChange, answer = () => ({})) {
  const dialog = openScreen(SCREEN_ID, html, '[data-red-flag] button, [data-tweak-card] button, [data-tweak-start]');
  dialog.dataset.tweakScreen = '';
  dialog.querySelector('[data-tweak-none]').addEventListener('click', () => {
    const running = runningOn(today());
    Storage.setGlobalBenchmarks({ ...answer(), ...startNow('fingerTweak', TweakReturn.arm(today(), Program.TWEAK_START_PCT, running)) });
    flash(`Finger-tweak return started${running ? ' again' : ''}`);
    onChange();
  });
  outOfReach(dialog.querySelector('.wizard-foot'));
  return dialog;
}

// For a moment. On a small phone the second half of a double tap can land on the button that starts a
// return, before anyone has read the screen, and on the "yes" that stops one.
function outOfReach(el) {
  el.inert = true;
  setTimeout(() => { el.inert = false; }, 600);
}

export function openRedFlagScreen({ onChange }) {
  const dialog = openStartScreen(askHtml(runningOn(today())), onChange);
  dialog.querySelector('[data-tweak-flagged]').addEventListener('click', () => {
    // Before the screen is closed, because the back gesture closes it without another tap.
    Storage.setGlobalBenchmarks(startNow('fingerFlag', { flaggedAt: today() }));
    onChange();
    dialog.innerHTML = refusalHtml();
    dialog.querySelector('h1').focus();
  });
}

// ===== The reminder after a ticked red flag =====

// The day it was ticked, or null. It reaches every device, so it doesn't wait for one whose
// date is still a day behind.
export const redFlagSince = () => TweakReturn.openFlag(Storage.get().benchmarks);

export function redFlagHtml(since) {
  return `<div class="gap-note major" data-red-flag>
    <p>⚠ Stop loading this finger. On ${prettyDate(since)} you ticked a sign of more than a tweak, so no hangs, campus, hard climbing or max tests until it has been checked.</p>
    <div class="row" style="gap:8px;margin-top:8px">
      <button type="button" class="ghost" data-red-flag-checked>It has been checked</button>
    </div>
  </div>`;
}

export function wireRedFlag(root, onChange) {
  const checked = () => ({ fingerFlag: { ...Storage.get().benchmarks.fingerFlag, checkedAt: today() } });
  root.querySelector('[data-red-flag-checked]').addEventListener('click', () => {
    openStartScreen(checkedHtml(runningOn(today())), onChange, checked).querySelector('[data-tweak-checked]').addEventListener('click', () => {
      const running = runningOn(today());
      Storage.setGlobalBenchmarks({ ...checked(), ...(running && startNow('fingerTweak', TweakReturn.resume(running, today()))) });
      onChange();
    });
  });
}

// The manual way in, for a tweak that never got a pain value (often noticed on a rest
// day). Today only: the state starts from the day it is declared.
export function tweakStartHtml(date) {
  if (date !== today() || runningOn(date) || redFlagSince()) return '';
  return `<div class="row" style="justify-content:space-between;margin-top:12px">
    <span class="muted">Tweaked a finger?</span>
    <button type="button" class="mini-btn ghost-mini" data-tweak-start>Start a return</button>
  </div>`;
}

export function wireTweakStart(root, onChange) {
  root.querySelector('[data-tweak-start]')?.addEventListener('click', () => openRedFlagScreen({ onChange }));
}

// A day from before the return keeps the session it had. A missed one can still be done
// late, with the finger as it is now, so say what applies.
export function beforeTweakHtml(date) {
  const { benchmarks } = Storage.get();
  const state = TweakReturn.armedOn(benchmarks, today());
  if (!state || date >= state.armedAt || runningOn(date) || redFlagSince()) return '';
  const kg = TweakReturn.ceilingKg(benchmarks, state.ceilingPct), how = state.crimpAt <= today() ? 'Cap your hangs at' : 'Hang open-handed, capped at';
  return `<div class="deload-note" data-before-tweak>⚙ This day is from before your finger-tweak return, so it shows the normal session. Doing it late? ${how} ${pctText(state.ceilingPct)} of your max${kg == null ? '' : ` (${capText(kg)})`}, and skip campus, dynamic moves, max-hang tests, Thursday's hangs and hard crimps.</div>`;
}

// ===== Today's status card =====

// null unless this is the real today and a return is running, or finished today. While a red flag
// is open there is no card: what it says about hangs would contradict "stop loading this finger".
export function tweakCardModel(date) {
  const { benchmarks } = Storage.get();
  const state = runningOn(date);
  if (date !== today() || !state || redFlagSince()) return null;
  if (state.endedAt) return { finished: true };
  const inputs = rampInputs(date);
  return {
    ceilingPct: state.ceilingPct,
    crimpAt: state.crimpAt,
    isOpenHand: !(state.crimpAt <= date),
    kg: TweakReturn.ceilingKg(benchmarks, state.ceilingPct),
    exitPct: inputs.exitPct,
    isBetweenPlans: inputs.isBetweenPlans,
    ...TweakReturn.progress(state, inputs)
  };
}

function statusHtml({ status, nextIso, flareIso, nextPct, count, crimpAt, isOpenHand, isBetweenPlans }) {
  if (status === 'crimp') {
    const now = flareIso ? `Pain on ${prettyDate(flareIso)}, so the count starts again.` : `Half-crimp is back${isOpenHand ? ' from tomorrow' : ''}.`;
    return `<p class="tweak-status">${now} So far ${count} of ${CRIMP_DAYS} pain-free hang Mondays in a row.</p>
      <p>${isBetweenPlans
        ? 'This step waits for the hang Mondays of your next plan. "Stop the return" ends it.'
        : 'The rest comes back after the second one. Log your pain and the effort of your hangs on each hang Monday: only a clear check-in (0–2, not worse this morning) counts, and pain on any day starts the count again.'}</p>`;
  }
  const step = crimpAt ? 'ends the return' : nextPct == null ? 'brings half-crimp back, under the same cap' : `raises the cap to ${pctText(nextPct)}`;
  if (status === 'log-pain') {
    return `<p class="tweak-status">Log your pain to progress the return.</p>
      <p>A clear check-in today (0–2, not worse this morning) ${step}.</p>`;
  }
  return `${status === 'held' ? `<p class="tweak-status">On hold since the pain on ${prettyDate(flareIso)}.</p>` : ''}
    <p>From ${prettyDate(nextIso)}, a clear pain check-in (0–2, not worse this morning) ${step}.</p>`;
}

// painRow: the check-in inputs, for days whose page has none of its own. The day a
// return finishes keeps a card, because that row is the only place to correct a mis-tap.
export function tweakCardHtml(model, painRow = '') {
  if (model.finished) {
    return `<div class="card tweak-card" data-tweak-card>
      <h2>Finger-tweak return</h2>
      <p class="tweak-status">Finished today.</p>
      <p>From tomorrow your normal hangs are back, and so is everything else that was off. Logged that pain by mistake? Correct it below and the return carries on.</p>
      ${painRow}
    </div>`;
  }
  const { ceilingPct, kg, exitPct, nextPct, crimpAt, isOpenHand } = model;
  const crimp = nextPct == null ? '' : ` Half-crimp comes back ${exitPct === Infinity ? 'after your goal' : `instead of the step to ${pctText(exitPct)}, which a new phase can change`}.`;
  return `<div class="card tweak-card" data-tweak-card>
    <h2>Finger-tweak return</h2>
    ${statusHtml(model)}
    ${painRow}
    <p>Hangs ${isOpenHand ? 'are open-hand and' : 'have their usual grips, still'} capped at <b>${pctText(ceilingPct)} of your max</b>${
      kg == null ? '. Set your bodyweight and max hang in Profile to see that in kg' : ` (${capText(kg)})`
    }. Campus and dynamic moves, max-hang tests and Thursday's hangs are off.${
      crimpAt ? '' : `${crimp} Two hang Mondays in a row without pain then bring back the rest.`}</p>
    <details class="muted" data-fold="tweak return">
      <summary>About these numbers</summary>
      The ${pctText(Program.TWEAK_START_PCT)} start, the one-point weekly step and the two Mondays are this app's
      convention, not a tested rule: nobody has measured a safe reload rate for a tweaked finger. Going open-hand is the
      part with real evidence behind it. A plan from your physio beats all of it. Trust the finger over the numbers, and
      get it checked if it isn't settling.
    </details>
    <div class="row" data-tweak-actions>
      ${guideButton('finger-tweak', 'Read the guide')}
      <button type="button" class="ghost" data-tweak-worse>It got worse</button>
      <button type="button" class="ghost" data-tweak-stop>Stop the return</button>
    </div>
    <div data-tweak-stop-ask hidden>
      <p>Stop now? The cap comes off your hangs, and campus, dynamic moves, max-hang tests and Thursday's hangs come back. After pain, a test waits for a check-in without it.</p>
      <div class="row">
        <button type="button" class="primary" data-tweak-stop-yes>Stop the return</button>
        <button type="button" class="ghost" data-tweak-stop-no>Keep it running</button>
      </div>
    </div>
  </div>`;
}

export function wireTweakCard(root, onChange) {
  const card = root.querySelector('[data-tweak-card]');
  if (!card.querySelector('[data-tweak-stop]')) return; // finished
  const yes = card.querySelector('[data-tweak-stop-yes]');
  const ask = on => {
    card.querySelector('[data-tweak-actions]').hidden = on;
    card.querySelector('[data-tweak-stop-ask]').hidden = !on;
    card.querySelector(on ? '[data-tweak-stop-no]' : '[data-tweak-stop]').focus();
    outOfReach(yes);
  };
  card.querySelector('[data-tweak-worse]').addEventListener('click', () => openRedFlagScreen({ onChange }));
  card.querySelector('[data-tweak-stop]').addEventListener('click', () => ask(true));
  card.querySelector('[data-tweak-stop-no]').addEventListener('click', () => ask(false));
  yes.addEventListener('click', () => {
    save(TweakReturn.stop(Storage.get().benchmarks.fingerTweak, today()));
    flash('Finger-tweak return stopped');
    onChange();
  });
}
