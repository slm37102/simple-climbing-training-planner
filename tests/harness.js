// Test harness for the in-browser smoke suite — registration, assertions,
// shared fixtures, and the runner. Case files live in tests/cases/*.js; each
// imports { test, … } from here and registers at module-eval time, and
// tests/index.html imports the case files (import order = display order)
// then calls runAll(). Still no framework: this file is the whole harness, and
// tools/run-tests.mjs only opens the page (see the `test` skill).
import './own-storage.js'; // before anything reads the storage
import { Storage } from '../js/storage.js';

export const tests = [];
export function test(name, fn) { tests.push({ name, fn }); }
export function assert(cond, msg) { if (!cond) throw new Error(msg || 'Assertion failed'); }
// A tap as a finger makes it. Its click has a count, and that of a key or of click() has none.
export function fingerTap(el) {
  el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
}
export function assertEq(actual, expected, msg) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${msg || 'assertEq failed'}: expected ${b}, got ${a}`);
}

export function localIso(d) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function addIsoDays(iso, days) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return localIso(d);
}

export function resetStorage() {
  localStorage.clear();
  sessionStorage.clear();
  Storage.reset();
}

// Runs fn with "today" pinned, so view cases don't depend on the weekday the suite
// happens to run on. Every module reads the global Date at call time.
export function withToday(iso, fn, time = '12:00') {
  const RealDate = globalThis.Date;
  const fixed = new RealDate(`${iso}T${time}`).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  };
  try { return fn(); } finally { globalThis.Date = RealDate; }
}

// Answers window.confirm() for one test and records what was asked: each question
// takes the next answer, and the last one repeats. Call restore() in a finally.
export function stubConfirm(...answers) {
  const real = window.confirm;
  const asked = [];
  window.confirm = (msg) => { asked.push(msg); return answers[Math.min(asked.length, answers.length) - 1]; };
  return { asked, restore() { window.confirm = real; } };
}

// inFrames: the cases that open the app in a frame (22-app.js). The page from before IB-150 doesn't pass them. If the
// browser still has that one, it may have those cases from then as well, and they worked on the training log.
export async function runAll(inFrames) {
  if (!inFrames?.openApp) return;
  const results = document.getElementById('results');
  const summaryEl = document.getElementById('summary');
  results.innerHTML = '';
  summaryEl.className = 'summary';
  summaryEl.textContent = `Running ${tests.length} tests…`;
  let pass = 0, fail = 0;
  for (const t of tests) {
    const row = document.createElement('div');
    row.className = 'case';
    try {
      await t.fn();
      row.classList.add('pass');
      row.innerHTML = `<div class="name">✓ ${t.name}</div>`;
      pass++;
    } catch (e) {
      row.classList.add('fail');
      const msg = e?.stack?.includes(e.message) ? e.stack : `${e}\n${e?.stack ?? ''}`; // Safari and Firefox leave the message out of the stack
      row.innerHTML = `<div class="name">✗ ${t.name}</div><div class="err"></div>`;
      row.querySelector('.err').textContent = msg;
      fail++;
    }
    results.appendChild(row);
  }
  summaryEl.className = 'summary ' + (fail === 0 ? 'allpass' : 'anyfail');
  summaryEl.textContent = `${pass} passed, ${fail} failed (${tests.length} total)`;
}
