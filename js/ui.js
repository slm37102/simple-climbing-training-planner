// Shared UI helpers used across multiple views.
import { isBodyweight } from './exercise-inputs.js';

// Messages stand one above the other. Their place is there from the start, because a screen reader
// only says what is added to one that it knows.
const toasts = document.createElement('div');
toasts.className = 'toasts';
toasts.setAttribute('aria-live', 'polite');
document.body.appendChild(toasts);

export function flash(msg, ms = 1600) {
  // The same again, from a button that was tapped twice, takes the place of the last one.
  if (toasts.lastChild?.textContent === msg) toasts.lastChild.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  toasts.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// What a plan can be coloured with, and what a screen reader calls it.
export const PLAN_COLORS = { '#5FD4E8': 'light blue', '#F0607A': 'pink', '#3FB6A8': 'green', '#E0A53C': 'yellow', '#6E8BF0': 'blue', '#F07850': 'orange' };

// Is somebody typing, or choosing from a list? A redraw would take the field away.
export const isTyping = () => !!document.activeElement?.matches('input:not([type="checkbox"]), textarea, select');

// Runs a redraw, and what was folded out stays that way: `data-fold` says what a fold belongs to,
// because a redraw can change its title ("Why 12 kg?"). So does the form for a new cycle while it
// is open, with what was typed in it, if the page still shows the same plan. And so does the
// question whether to stop a finger-tweak return.
export function keepFolds(root, redraw) {
  const folds = () => root.querySelectorAll('details[data-fold]');
  const open = new Map([...folds()].map(d => [d.dataset.fold, d.open]));
  const newCycle = root.querySelector('[data-cycle-form]:not([hidden])')?.closest('[data-cycle-complete]');
  const asksToStop = !!root.querySelector('[data-tweak-stop-ask]:not([hidden])');
  redraw();
  if (asksToStop) root.querySelector('[data-tweak-stop]')?.click();
  if (newCycle) root.querySelector(`[data-cycle-complete="${newCycle.dataset.cycleComplete}"]`)?.replaceWith(newCycle);
  for (const d of folds()) d.open = open.get(d.dataset.fold) ?? d.open;
}

// ADR-0021 §4: a max-hang or pull-up benchmark below zero means assistance, and
// -10 is one keystroke from 10. A mistyped one builds a coherent assisted plan
// that looks like any other, so every place that writes a benchmark checks it
// here. Asks only when the value goes from unset or ≥0 to below zero, so a real
// assisted athlete is asked once. False means they said it's a mistake: don't save it.
const BELOW_ZERO = {
  maxHang20mm: { name: 'Max-hang added load',  need: 'hold the edge' },
  pullup1RM:   { name: '1RM weighted pull-up', need: 'do a single pull-up' },
};
export function confirmBelowZero(field, before, after) {
  if (!(after < 0) || before < 0) return true;
  const { name, need } = BELOW_ZERO[field];
  return confirm(`${name}: ${after} kg\n\nBelow zero means assisted — you need help to ${need}. Is that right?`);
}

// False means it is not a climber's bodyweight: don't save it.
export function checkBodyweight(kg) {
  if (kg == null || isBodyweight(kg)) return true;
  flash('Not saved: check your bodyweight.');
  return false;
}

// Loads are weight added to the body, so one below zero is help.
export const kgText = kg => (kg < 0 ? `${-kg} kg of assistance` : `${kg} kg`);
export const addedKg = kg => (kg < 0 ? '' : '+') + kgText(kg);
export const addedKgRange = ([low, high]) => (high <= 0 ? `${-high}–${kgText(low)}`
  : low < 0 ? `${kgText(low)} to ${addedKg(high)}` : `+${low}–${kgText(high)}`);

// An effort range. The cap of a Lighter day (ADR-0015) can leave one number.
export const rpeText = ([low, high]) => (low < high ? `${low}–${high}` : `≤${high}`);

// Escapes & < > " — enough for text nodes and DOUBLE-quoted attributes, which
// is every interpolation site in this app. It deliberately does NOT escape `'`,
// so do not introduce a single-quoted attribute around an escHtml() call.
export function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Plan colours are chosen from a fixed swatch palette in the UI, but they are
// stored per-plan and therefore arrive from two paths that never validate them:
// `Storage.importJson` (which only checks that `plans` is a non-array object)
// and `Storage.mergeRemote` (which adopts an unseen remote plan wholesale). All
// four render sites interpolate the value straight into a `style="…"` attribute,
// so a crafted colour is both an attribute-breakout and a CSS-injection vector
// (`url(…)` beaconing) — and it would sync to every device, exactly the reason
// CLAUDE.md treats escaping here as more than self-XSS. Escaping alone would
// close the breakout but not the CSS injection, so this whitelists instead:
// a 3-, 6- or 8-digit hex colour, or the caller's fallback. IB-068.
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
export function safeColor(value, fallback = '#5FD4E8') {
  return HEX_COLOR.test(String(value ?? '').trim()) ? String(value).trim() : fallback;
}

// A screen over the page, in the wizard's clothes. `id` names its heading, which gets the focus.
export function screenHtml({ id, title, body, foot, top = '' }) {
  return `
    <div class="wizard-top">${top}</div>
    <div class="wizard-body">
      <h1 class="display-title" id="${id}" tabindex="-1" autofocus>${title}</h1>
      ${body}
    </div>
    <div class="wizard-foot">${foot}</div>`;
}

// For a page that gives way to another one: the second half of a double tap must not land on what is
// there now, such as "Next" on the next page or the tab bar. Only taps, because a swipe has to scroll
// that page. The click of a key on the keyboard has no count (`detail`), and is left alone.
export function skipDoubleTap() {
  const skip = e => { if (e.detail > 0) { e.preventDefault(); e.stopPropagation(); } };
  addEventListener('click', skip, true);
  setTimeout(() => removeEventListener('click', skip, true), 400);
}

// Closed by any [data-close] inside it, by Escape and by the phone's back gesture.
export function openScreen(id, html) {
  const dialog = document.createElement('dialog');
  dialog.className = 'wizard';
  dialog.setAttribute('aria-labelledby', id);
  dialog.innerHTML = html;
  const close = () => {
    dialog.close();
    dialog.remove();
    skipDoubleTap();
  };
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); }); // Escape and the back gesture
  dialog.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  document.body.appendChild(dialog);
  dialog.showModal();
  return dialog;
}
