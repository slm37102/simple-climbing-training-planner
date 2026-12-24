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
// because a redraw can change its title ("Why 12 kg?").
export function keepFolds(root, redraw) {
  const folds = () => root.querySelectorAll('details[data-fold]');
  const open = new Map([...folds()].map(d => [d.dataset.fold, d.open]));
  redraw();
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
