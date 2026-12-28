// Escaping and untrusted-value handling for the shared UI helpers (js/ui.js), and how long its messages stay.
// This module had NO test coverage at all before IB-068 despite owning the
// escaping invariant CLAUDE.md calls load-bearing ("notes sync across devices
// via Firestore, so an unescaped interpolation is not just self-XSS").
// Cases register via test() from the harness; tests/index.html imports every
// file in tests/cases/ (import order = display order) and runs the suite.
import { test, assert, assertEq, resetStorage, withToday } from '../harness.js';
import { Storage } from '../../js/storage.js';
import { escHtml, safeColor, flash } from '../../js/ui.js';
import { renderProfile } from '../../js/views/profile.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog } from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { openOnboarding } from '../../js/views/onboarding.js';

// ─── IB-068: escHtml contract ─────────────────────────────────────────────

test('[IB-068] escHtml escapes the four HTML-significant characters', () => {
  assertEq(escHtml('<script>'), '&lt;script&gt;');
  assertEq(escHtml('a & b'), 'a &amp; b');
  assertEq(escHtml('say "hi"'), 'say &quot;hi&quot;');
  // & must be escaped FIRST or the other replacements get double-escaped
  assertEq(escHtml('&lt;'), '&amp;lt;');
});

test('[IB-068] escHtml coerces nullish to empty string, never "null"/"undefined"', () => {
  assertEq(escHtml(null), '');
  assertEq(escHtml(undefined), '');
  assertEq(escHtml(0), '0');
  assertEq(escHtml(false), 'false');
});

test('[IB-068] escHtml does NOT escape single quotes — so no call site may use a single-quoted attribute', () => {
  // Documents the deliberate limit rather than asserting a bug: every render
  // site in the app uses double-quoted attributes. If this ever changes, the
  // helper must be widened too.
  assertEq(escHtml("it's"), "it's");
});

// ─── IB-068: safeColor whitelist ──────────────────────────────────────────

test('[IB-068] safeColor accepts 3-, 6- and 8-digit hex, case-insensitively', () => {
  assertEq(safeColor('#abc'), '#abc');
  assertEq(safeColor('#5FD4E8'), '#5FD4E8');
  assertEq(safeColor('#5fd4e8ff'), '#5fd4e8ff');
  assertEq(safeColor('  #ABC  '), '#ABC', 'surrounding whitespace is trimmed, not rejected');
});

test('[IB-068] safeColor rejects attribute-breakout and CSS-injection payloads', () => {
  const attacks = [
    '" onmouseover="alert(1)',
    '#fff" onload="alert(1)',
    'red;background:url(https://evil.example/beacon)',
    'url(https://evil.example/x)',
    'expression(alert(1))',
    '</style><script>alert(1)</script>',
    '#12345',        // not a valid hex length
    '#ggg',          // not hex digits
    'rebeccapurple', // named colours are not on the whitelist
    '',
  ];
  for (const a of attacks) {
    assertEq(safeColor(a), '#5FD4E8', `payload should fall back to the default: ${JSON.stringify(a)}`);
  }
});

test('[IB-068] safeColor honours a caller-supplied fallback and handles nullish', () => {
  assertEq(safeColor(null), '#5FD4E8');
  assertEq(safeColor(undefined, '#000'), '#000');
  assertEq(safeColor('nope', '#123456'), '#123456');
});

// ─── IB-068: the render sites actually use it ─────────────────────────────
// The threat path is real: Storage.importJson only checks that `plans` is a
// non-array object, and mergeRemote adopts an unseen remote plan wholesale —
// neither validates `plan.color`, which all four sites drop into a style="…".

const ATTACK_COLOR = '" onmouseover="alert(1)';

test('[IB-068] REGRESSION: a hostile plan.color cannot break out of the Profile plan-card markup', () => {
  resetStorage();
  Storage.addPlan({ name: 'Injected', color: ATTACK_COLOR });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderProfile(root);
    assert(!root.innerHTML.includes('onmouseover'),
      'hostile colour reached the DOM as markup — safeColor missing at a Profile render site');
    const dot = root.querySelector('.plan-dot');
    if (dot) assert(!dot.getAttribute('onmouseover'), 'breakout produced a live event handler');
  } finally { root.remove(); }
});

test('[IB-068] REGRESSION: a hostile plan.color cannot break out of the Today plan switcher', () => {
  resetStorage();
  // The switcher only renders with 2+ plans.
  Storage.addPlan({ name: 'Plan A', color: '#5FD4E8' });
  Storage.addPlan({ name: 'Plan B', color: ATTACK_COLOR });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(!root.innerHTML.includes('onmouseover'),
      'hostile colour reached the DOM as markup — safeColor missing on the Today plan tab');
  } finally { root.remove(); }
});

test('[IB-068] a legitimate palette colour still renders unchanged', () => {
  resetStorage();
  Storage.addPlan({ name: 'Normal', color: '#F0607A' });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderProfile(root);
    assert(root.innerHTML.includes('#F0607A'), 'a valid palette colour must survive the whitelist');
  } finally { root.remove(); }
});

test('[IB-102] a stored number is text on Today and in the Log, whatever is in it', () => {
  const date = '2026-05-18', bad = '8"><img src=x>';
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
  const root = document.body.appendChild(document.createElement('div'));
  try {
    for (const actual of [{ kg: bad, sets: bad, reps: bad, rpe: bad }, { rpe: bad }]) {
      Storage.setDay(date, { sessionId: 'mon-hangboard-base', status: 'completed', exercises: [{ name: '7/3 Repeaters', kind: 'hangboard', actual: {} }, { name: 'Max hangs (intro)', kind: 'hangboard', actual }] });
      setSelectedDate(date);
      for (const draw of [renderToday, renderLog]) { root.innerHTML = ''; draw(root); assert(!root.querySelector('img'), `${draw.name}: no element came out of ${JSON.stringify(actual)}`); }
    }
  } finally { root.remove(); }
});

test('[IB-102] a stored date is text under "Why … kg?", whatever is in it', () => {
  // An imported backup can hold anything, and this reason names the day of the last max test.
  const date = '2026-05-20<img src=x>';
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, history: [{ date, maxHang20mm: 20, pullup1RM: 30 }] });
  Storage.setDay('2026-05-18', { sessionId: 'mon-hangboard-base', status: 'completed', exercises: [{ name: '7/3 Repeaters', kind: 'hangboard', actual: {} }, { name: 'Max hangs (intro)', kind: 'hangboard', actual: { kg: 8, rpe: 8 } }] });
  setSelectedDate('2026-05-25');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const why = root.querySelector('[data-load-reason]');
    assert(why.textContent.includes('on 20 May 2026<img src=x>,'), why.textContent);
    assert(!root.querySelector('img'), 'no element came out of it');
  } finally { root.remove(); }
});

test('[IB-184] a stored pain answer is text in the question about it and beside the check-in, whatever is in it', () => {
  const root = document.body.appendChild(document.createElement('div'));
  try {
    withToday('2026-05-21', () => {
      resetStorage();
      Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
      Storage.setDay('2026-05-20', { readiness: { pain: { value: '<img src=x>', settledByMorning: false } } });
      for (const draw of [renderToday, renderLog]) {
        draw(root);
        assert(/last pain check-in: <img src=x>, worse/.test(root.textContent) && !root.querySelector('img'), `${draw.name}: ${root.innerHTML.match(/last pain check-in.{0,40}/)}`);
      }
      Storage.setDay('2026-05-21', { readiness: { pain: { value: '<img src=x>' } } });
      renderToday(root);
      assertEq([root.querySelector('[data-check-in-line]').textContent, root.querySelector('img')], ['pain <img src=x>', null]);
    });
  } finally { root.remove(); }
});

test('[IB-146] what a backup or another device brings is text on every page, whatever is in it', () => {
  const bad = '"><img src=x>', date = '2026-05-18';
  const root = document.body.appendChild(document.createElement('div'));
  const todayOn = iso => at => { setSelectedDate(iso); renderToday(at); };
  const pages = { renderToday, 'Today before the plan': todayOn('2026-04-20'), 'Today after the plan': todayOn('2026-08-03'), renderCalendar, renderLog, renderProfile };
  const looksRight = (what, change) => assert(root.textContent.trim() && !document.querySelector('img'), `${what}: an element came out of ${change}`);
  try {
    for (const change of [
      state => { const [[id, plan]] = Object.entries(state.plans); state.plans = { [id + bad]: { ...plan, id: id + bad }, other: { ...plan, id: 'other' } }; state.activePlanId = id + bad; },
      state => { Object.values(state.plans)[0].focus = bad; Object.values(state.plans)[0].settings.focus = bad; },
      state => { Object.values(state.plans)[0].days[date].phase = bad; },
      state => { const { days } = Object.values(state.plans)[0]; days[date + bad] = days[date]; },
      state => { Object.assign(Object.values(state.plans)[0].settings, { anchorMode: 'compDate', compDate: `2026-07-25 (${bad}` }); }, // a date: what follows a bracket is skipped
      state => { Object.assign(state.globalBenchmarks, { bodyweight: bad, maxHang20mm: bad, pullup1RM: bad }); }
    ]) {
      resetStorage();
      Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
      Storage.setDay(date, { sessionId: 'mon-hangboard-base', status: 'completed', phase: 'base', exercises: [] });
      const state = JSON.parse(Storage.exportJson());
      change(state);
      Storage.importJson(JSON.stringify(state));
      setSelectedDate(date);
      for (const [name, draw] of Object.entries(pages)) {
        root.innerHTML = '';
        draw(root);
        looksRight(name, change);
      }
      root.querySelector('[data-bench-toggle]').click();
      root.querySelector('[data-action="edit"]').click();
      looksRight('the forms in Profile', change);
      openOnboarding();
      for (const step of ['choice', 'maxes', 'schedule', 'name']) {
        document.querySelector('[data-ob="next"]').click();
        looksRight(`the new-plan wizard, ${step}`, change);
      }
      document.querySelector('[data-ob="cancel"]').click();
    }
  } finally { root.remove(); }
});

test('[IB-311] a message stays until it can be read: a second and a half at least, and one for every 20 letters', () => {
  const real = window.setTimeout, stays = {};
  const texts = ['Copied.', 'Not saved: this plan was deleted in the meantime.', 'Sign-in failed: Google\'s window was blocked. If none is open, tap "Sign in" once more, or allow pop-ups for this page.'];
  window.setTimeout = (remove, ms) => { stays[document.querySelector('.toasts').lastChild.textContent] = ms; remove(); };
  try { texts.forEach(text => flash(text)); } finally { window.setTimeout = real; }
  for (const text of texts) {
    const ms = stays[text];
    assert(ms >= Math.max(1500, text.length * 50) && ms < 2000 + text.length * 80, `${ms} ms for ${text.length} letters`);
  }
});
