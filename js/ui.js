// Shared UI helpers used across multiple views.

export function flash(msg, ms = 1600) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// Is somebody typing, or choosing from a list? A redraw would take the field away.
export const isTyping = () => !!document.activeElement?.matches('input:not([type="checkbox"]), textarea, select');

// Runs a redraw, and what was folded out stays that way: `data-fold` says what a fold belongs to,
// because a redraw can change its title ("Why 12 kg?"). So does the form for a new cycle while it
// is open, with what was typed in it, if the page still shows the same plan.
export function keepFolds(root, redraw) {
  const folds = () => root.querySelectorAll('details[data-fold]');
  const open = new Map([...folds()].map(d => [d.dataset.fold, d.open]));
  const newCycle = root.querySelector('[data-cycle-form]:not([hidden])')?.closest('[data-cycle-complete]');
  redraw();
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

// The loads are shares of bodyweight plus added kilos. Half a number, like the 7 of 70, would take
// about 17 kg of help away from the hangs. False means it is not a bodyweight: don't save it.
export const MIN_BODYWEIGHT = 30;
export function checkBodyweight(kg) {
  if (kg == null || kg >= MIN_BODYWEIGHT) return true;
  flash('Not saved: check your bodyweight.');
  return false;
}

// Loads are weight added to the body, so one below zero is help.
export const addedKg = kg => (kg < 0 ? `${kg} kg (assisted)` : `+${kg} kg`);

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

// Closed by any [data-close] inside it, by Escape and by the phone's back gesture.
export function openScreen(id, html) {
  const dialog = document.createElement('dialog');
  dialog.className = 'wizard';
  dialog.setAttribute('aria-labelledby', id);
  dialog.innerHTML = html;
  const close = () => {
    dialog.close();
    dialog.remove();
    // The second half of a double tap must not land on what was underneath, such as the tab bar.
    document.body.style.pointerEvents = 'none';
    setTimeout(() => { document.body.style.pointerEvents = ''; }, 400);
  };
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); }); // Escape and the back gesture
  dialog.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  document.body.appendChild(dialog);
  dialog.showModal();
  return dialog;
}
