// Finger-tweak return on screen (ADR-0017): the red-flag screen that every way of
// starting one goes through (Today's banner, the Log panel, the manual button), and the
// status card on Today. The rules live in js/tweak-return.js; this file shows them and
// saves what they return.
import { Storage } from '../storage.js';
import { Program } from '../program.js';
import { TweakReturn } from '../tweak-return.js';
import { today } from '../dates.js';
import { flash } from '../ui.js';

const guideLink = attrs => `<a ${attrs} href="docs/return-from-tweak.md" target="_blank" rel="noopener">Read the guide</a>`;

const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function prettyDate(iso) {
  const d = new Date(iso + 'T00:00:00');
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
}
const pctText = pct => `${Math.round(pct * 100)}%`;
export const capText = kg => kg < 0 ? `at least ${-kg} kg of assistance` : `up to ${kg} kg added`;

const save = fingerTweak => Storage.setGlobalBenchmarks({ fingerTweak });

export function tweakArmed(date = today()) {
  return !!TweakReturn.armedOn(Storage.get().benchmarks, date);
}

// What the rules need to know about today. Every plan counts, for its log (the finger
// doesn't start over when a new cycle does) and for where the return ends: the heaviest
// hang band asked for today, so switching to an easier plan can't uncap a harder one.
function rampInputs(date) {
  const plans = Storage.listPlans();
  const running = plans.filter(p => !p.archived)
    .map(p => Program.resolveForSettings(p.settings, date)).filter(ctx => ctx && !ctx.outOfCycle);
  return {
    days: plans.flatMap(p => Storage.listDays(p.id)),
    asOfIso: date,
    exitPct: Math.max(...(running.length ? running : [null]).map(ctx => Program.tweakExitPct(ctx)))
  };
}

// Call once a pain check-in is saved. Returns true if it moved the ceiling, which puts
// the loads on the page out of date. Only the real today counts: filling in an old day
// must neither earn a step nor lose one.
export function applyPainCheckIn(date) {
  const state = Storage.get().benchmarks.fingerTweak;
  // Running, or finished by a check-in earlier today that may be about to be corrected.
  if (date !== today() || !(tweakArmed(date) || state?.endedAt === date)) return false;
  const next = TweakReturn.advance(state, rampInputs(date));
  if (next === state) return false;
  save(next);
  const cap = pctText(next.ceilingPct);
  if (next.endedAt) flash('Finger-tweak return finished — normal hangs are back', 4000);
  else if (state.endedAt) flash(`Finger-tweak return running again — hang cap ${cap}`, 4000);
  else flash(`Hang cap ${next.ceilingPct > state.ceilingPct ? 'raised' : 'back'} to ${cap}`, 2500);
  return true;
}

// ===== Red-flag screen =====

// The whole of return-from-tweak.md §4: this is where a tweak hands over to a
// professional, so the list must not be thinner than the guide's.
const RED_FLAGS = [
  'You heard or felt a <b>pop or snap</b> when it happened',
  '<b>Swelling</b> that is more than mild, or keeps coming back',
  '<b>Bruising</b>',
  '<b>Bowstringing</b>: the tendon lifts away from the bone when you load the finger',
  '<b>Pain at rest</b>, or the finger has lost <b>strength</b> or range of motion',
  '<b>Sharp pain for more than 1–2 weeks</b>, numbness or tingling, or a finger that locks or catches'
];

function screenHtml(title, body, foot, top = '') {
  return `
    <div class="wizard-top">${top}</div>
    <div class="wizard-body">
      <h1 class="display-title" id="tweakScreenTitle" tabindex="-1" autofocus>${title}</h1>
      ${body}
    </div>
    <div class="wizard-foot">${foot}</div>`;
}

function askHtml() {
  const kg = TweakReturn.ceilingKg(Storage.get().benchmarks, Program.TWEAK_START_PCT);
  return screenHtml('Check the finger first', `
      <p>Do any of these apply?</p>
      <ul class="tweak-flags">${RED_FLAGS.map(f => `<li>${f}</li>`).join('')}</ul>
      <p>If none do, starting a finger-tweak return will:</p>
      <ul class="tweak-does">
        <li>cap your hangs at ${pctText(Program.TWEAK_START_PCT)} of your max${kg == null ? '' : ` (${capText(kg)})`}, open-hand only</li>
        <li>switch off campus, max-hang tests and Thursday's hangs</li>
        <li>raise the cap by one point a week, as long as you keep logging clear pain check-ins</li>
        <li>leave your climbing and the number of sets alone, so keep those easy by feel</li>
      </ul>
      <p class="muted">The numbers are this app's convention, not a tested rule. This is not medical advice. ${guideLink('')}</p>`,
    `<button type="button" class="ghost" data-tweak-flagged>Yes, at least one</button>
     <button type="button" class="primary" data-tweak-none>None of these — start</button>`,
    '<button type="button" class="cancel" data-tweak-close>Cancel</button>');
}

function refusalHtml() {
  return screenHtml('Stop loading this finger', `
      <p>That can be more than a tweak, so a finger-tweak return is the wrong plan for it. Get the finger evaluated by a hand or sports-medicine professional before you load it again.</p>
      <p>Nothing in your plan has changed, so it will still show finger work. Skip the hangs, campus and hard crimping until the finger has been checked.</p>
      <p>${guideLink('')}</p>`,
    '<button type="button" class="primary" data-tweak-close>Close</button>');
}

export function openRedFlagScreen({ onArmed } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'wizard';
  dialog.dataset.tweakScreen = '';
  dialog.setAttribute('aria-labelledby', 'tweakScreenTitle');
  dialog.innerHTML = askHtml();
  const close = () => { dialog.close(); dialog.remove(); };
  // Escape and the phone's back gesture both arrive as 'cancel'.
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('click', e => {
    if (e.target.closest('[data-tweak-close]')) close();
    if (e.target.closest('[data-tweak-flagged]')) {
      dialog.innerHTML = refusalHtml();
      dialog.querySelector('h1').focus();
    }
    if (e.target.closest('[data-tweak-none]')) {
      save(TweakReturn.arm(today(), Program.TWEAK_START_PCT));
      close();
      flash('Finger-tweak return started', 2500);
      onArmed?.();
    }
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  // On a small phone the second half of a double tap can land on "None of these", before
  // anyone has read the list.
  const foot = dialog.querySelector('.wizard-foot');
  foot.inert = true;
  setTimeout(() => { foot.inert = false; }, 600);
}

// The manual way in, for a tweak that never got a pain value (often noticed on a rest
// day). Today only: the state starts from the day it is declared.
export function tweakStartHtml(date) {
  if (date !== today() || tweakArmed(date)) return '';
  return `<div class="row" style="justify-content:space-between;margin-top:12px">
    <span class="muted">Tweaked a finger?</span>
    <button type="button" class="mini-btn ghost-mini" data-tweak-start>Start a return</button>
  </div>`;
}

export function wireTweakStart(root, onArmed) {
  root.querySelector('[data-tweak-start]')?.addEventListener('click', () => openRedFlagScreen({ onArmed }));
}

// A day from before the return keeps the session it had. A missed one can still be done
// late, with the finger as it is now, so say what applies.
export function beforeTweakHtml(date) {
  const { benchmarks } = Storage.get();
  const state = TweakReturn.armedOn(benchmarks, today());
  if (!state || date >= state.armedAt) return '';
  const kg = TweakReturn.ceilingKg(benchmarks, state.ceilingPct);
  return `<div class="deload-note" data-before-tweak>⚙ This day is from before your finger-tweak return, so it shows the normal session. Doing it late? Hang open-handed, capped at ${pctText(state.ceilingPct)} of your max${kg == null ? '' : ` (${capText(kg)})`}, and skip campus, max-hang tests, Thursday's hangs and hard crimps.</div>`;
}

// ===== Today's status card =====

// null unless this is the real today and a return is running, or finished today.
export function tweakCardModel(date) {
  const { benchmarks } = Storage.get();
  if (date !== today()) return null;
  if (benchmarks.fingerTweak?.endedAt === date) return { finished: true };
  if (!tweakArmed(date)) return null;
  const { ceilingPct } = benchmarks.fingerTweak;
  const inputs = rampInputs(date);
  return {
    ceilingPct,
    kg: TweakReturn.ceilingKg(benchmarks, ceilingPct),
    exitPct: inputs.exitPct,
    ...TweakReturn.progress(benchmarks.fingerTweak, inputs)
  };
}

function statusHtml({ status, nextIso, flareIso, nextPct }) {
  const step = nextPct == null ? 'ends the return' : `raises the cap to ${pctText(nextPct)}`;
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
      <p>Normal hangs, campus and max-hang tests are back. Logged that pain by mistake? Correct it below and the return carries on.</p>
      ${painRow}
    </div>`;
  }
  const { ceilingPct, kg, exitPct } = model;
  return `<div class="card tweak-card" data-tweak-card>
    <h2>Finger-tweak return</h2>
    ${statusHtml(model)}
    ${painRow}
    <p>Hangs are open-hand and capped at <b>${pctText(ceilingPct)} of your max</b>${
      kg == null ? '. Set your bodyweight and max hang in Profile to see that in kg' : ` (${capText(kg)})`
    }. Campus, max-hang tests and Thursday's hangs are off.${ceilingPct < exitPct ? ` It ends on its own at ${pctText(exitPct)}.` : ''}</p>
    <details class="muted" data-fold="tweak return">
      <summary>About these numbers</summary>
      The ${pctText(Program.TWEAK_START_PCT)} start and the one-point weekly step are this app's convention, not a tested
      rule: nobody has measured a safe reload rate for a tweaked finger. Going open-hand is the part with real evidence
      behind it. Trust the finger over the numbers, and get it checked if it isn't settling.
    </details>
    <div class="row" data-tweak-actions>
      ${guideLink('class="ghost" style="text-decoration:none"')}
      <button type="button" class="ghost" data-tweak-stop>Stop the return</button>
    </div>
    <div data-tweak-stop-ask hidden>
      <p>Stop now? The cap comes off your hangs, and campus, max-hang tests and Thursday's hangs come back.</p>
      <div class="row">
        <button type="button" class="primary" data-tweak-stop-yes>Stop the return</button>
        <button type="button" class="ghost" data-tweak-stop-no>Keep it running</button>
      </div>
    </div>
  </div>`;
}

export function wireTweakCard(root, onStopped) {
  const card = root.querySelector('[data-tweak-card]');
  if (!card.querySelector('[data-tweak-stop]')) return; // finished
  const ask = on => {
    card.querySelector('[data-tweak-actions]').hidden = on;
    card.querySelector('[data-tweak-stop-ask]').hidden = !on;
    card.querySelector(on ? '[data-tweak-stop-no]' : '[data-tweak-stop]').focus();
  };
  card.querySelector('[data-tweak-stop]').addEventListener('click', () => ask(true));
  card.querySelector('[data-tweak-stop-no]').addEventListener('click', () => ask(false));
  card.querySelector('[data-tweak-stop-yes]').addEventListener('click', () => {
    save(null);
    flash('Finger-tweak return stopped', 2500);
    onStopped();
  });
}
