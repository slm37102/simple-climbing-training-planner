// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program, buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/program.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── Today view ───────────────────────────────────────────────────────────

test('Today: renders without throwing for a valid plan', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  sessionStorage.setItem('todaySelectedDate', '2026-05-18'); // Mon, wk 3
  const root = document.createElement('div');
  renderToday(root);
  assert(root.innerHTML.length > 0, 'empty render');
});

// First-run empty states (IB-067): today.js and calendar.js short-circuit to a
// "configure your plan" card when Program.effectiveStart is null (a fresh plan
// with no start/comp date). Every other today/calendar case sets a startDate
// first, so these first-run branches — the very first screen a new athlete sees
// — were never mounted; a refactor moving grid-building above the null guard
// would crash onboarding with no failing test.
test('[IB-067] Today and Calendar render their first-run empty state on a fresh plan (no start/comp date)', () => {
  resetStorage();                    // fresh default plan: startDate/compDate null → effectiveStart null
  const t = document.createElement('div'); document.body.appendChild(t);
  const c = document.createElement('div'); document.body.appendChild(c);
  try {
    renderToday(t);
    assert(/set up your cycle/i.test(t.innerHTML), 'Today shows the "Set up your cycle" first-run card');
    assert(/#profile/i.test(t.innerHTML), 'the first-run card links the athlete to Profile');

    renderCalendar(c);
    assert(/no cycle configured/i.test(c.innerHTML), 'Calendar shows the "No cycle configured" first-run card');
  } finally { t.remove(); c.remove(); }
});

test('Today: change events on stepper inputs persist actual', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  sessionStorage.setItem('todaySelectedDate', '2026-05-18');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const kgEl   = root.querySelector('#ex-0-kg');
    const repsEl = root.querySelector('#ex-0-reps');
    const rpeEl  = root.querySelector('#ex-0-rpe');
    assert(kgEl,   'kg input missing');
    assert(repsEl, 'reps input missing');
    assert(rpeEl,  'rpe input missing');

    kgEl.value   = '12.5'; kgEl.dispatchEvent(new Event('change', { bubbles: true }));
    repsEl.value = '1';    repsEl.dispatchEvent(new Event('change', { bubbles: true }));
    rpeEl.value  = '8';    rpeEl.dispatchEvent(new Event('change', { bubbles: true }));

    const back = Storage.getDay('2026-05-18');
    assert(back, 'day not persisted');
    assertEq(back.exercises[0].actual.kg,   12.5);
    assertEq(back.exercises[0].actual.reps, 1);
    assertEq(back.exercises[0].actual.rpe,  8);
  } finally { root.remove(); }
});

test('Today: kg + rpe inputs pre-fill defaults with data-default flag', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40 });
  // 2026-06-15 = Mon of Wk 7 = Build phase, ex[0] is "Max-Weight 10s" w/ loadPctRange → computes kg suggestion.
  sessionStorage.setItem('todaySelectedDate', '2026-06-15');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const kgEl  = root.querySelector('#ex-0-kg');
    const rpeEl = root.querySelector('#ex-0-rpe');
    assert(kgEl,  'kg input missing');
    assert(rpeEl, 'rpe input missing');
    assert(kgEl.value  !== '', 'kg should be pre-filled with suggestion');
    assert(rpeEl.value !== '', 'rpe should be pre-filled with mid of range');
    assert(kgEl.hasAttribute('data-default'),  'kg should be flagged as default');
    assert(rpeEl.hasAttribute('data-default'), 'rpe should be flagged as default');
  } finally { root.remove(); }
});

test('[IB-041] Today: suggested-load reason[] renders as an info-badge tooltip', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40 });
  // 2026-06-15 = Mon Wk 7 Build — ex[0] is a weighted max-hang that computes a
  // kg suggestion, so Loads.resolveForDay populates reason[] (range → … →
  // readiness). Before IB-041 that array was computed and thrown away.
  sessionStorage.setItem('todaySelectedDate', '2026-06-15');
  // The readiness step is added only when the multiplier is not 1.0, so check in
  // Lighter explicitly (before IB-058 an un-checked-in day read Lighter by itself).
  Storage.setDay('2026-06-15', { readiness: { sleep: 3, soreness: 3, fatigue: 3 } });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/title="Why this load:/.test(root.innerHTML),
      'expected a "Why this load" info-badge tooltip on the suggested load');
    assert(/class="info-badge"/.test(root.innerHTML), 'expected the info-badge element');
    // The tooltip must carry chain provenance, not just a label — the readiness
    // step is there because the fixture checks in Lighter.
    const tip = root.innerHTML.match(/title="Why this load:[^"]*/)[0];
    assert(/readiness ×/.test(tip), 'reason tooltip should include the readiness multiplier step');
  } finally { root.remove(); }
});

test('[IB-042] Today: flavor badge carries an explanatory title (not bare jargon)', () => {
  resetStorage();
  const plan = Storage.getActivePlan(); // default focus 'hybrid' → ctx.flavor always set
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  sessionStorage.setItem('todaySelectedDate', '2026-06-15'); // Mon Wk 7 Build
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const badge = root.querySelector('.badge[class*="focus-"]');
    assert(badge, 'expected a flavor focus badge in the header');
    const title = badge.getAttribute('title') || '';
    // IB-052 reworded the tooltip: the badge now names THIS session's focus
    // (day-level styleFlavor), so it describes the session rather than the week.
    assert(/This session's focus:/.test(title),
      'flavor badge must explain itself via a title, like the energy badge does');
    // It still notes hybrid week-to-week alternation so the label is not read as fixed.
    assert(/alternates week to week/.test(title), 'title should note hybrid week-to-week alternation');
  } finally { root.remove(); }
});

test('Today: default pre-fill is NOT persisted until user touches that field', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40 });
  sessionStorage.setItem('todaySelectedDate', '2026-06-15');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    // User only changes RPE — kg/sets/reps stay as their default values.
    const rpeEl = root.querySelector('#ex-0-rpe');
    rpeEl.value = '8.5';
    rpeEl.removeAttribute('data-default');
    rpeEl.dispatchEvent(new Event('change', { bubbles: true }));

    const back = Storage.getDay('2026-06-15');
    assert(back, 'day not persisted');
    assertEq(back.exercises[0].actual.rpe, 8.5, 'rpe should be persisted (user touched it)');
    assert(back.exercises[0].actual.kg   == null, 'kg must NOT be persisted (still pre-fill default)');
    assert(back.exercises[0].actual.sets == null, 'sets must NOT be persisted (still pre-fill default)');
    assert(back.exercises[0].actual.reps == null, 'reps must NOT be persisted (still pre-fill default)');
  } finally { root.remove(); }
});

test('Today: stepper +/- click clears data-default and persists', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40 });
  sessionStorage.setItem('todaySelectedDate', '2026-06-15');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const kgEl = root.querySelector('#ex-0-kg');
    const kgBefore = parseFloat(kgEl.value);
    assert(!isNaN(kgBefore), 'kg should be pre-filled with a numeric suggestion');
    const plusBtn = root.querySelector(`button[data-step="+"][data-target="ex-0-kg"]`);
    assert(plusBtn, '+ button missing');
    plusBtn.click();
    assert(!kgEl.hasAttribute('data-default'), 'data-default should be cleared by stepper click');

    const back = Storage.getDay('2026-06-15');
    assert(back && back.exercises[0].actual.kg != null, 'kg should now be persisted');
    assertEq(back.exercises[0].actual.kg, kgBefore + 0.5);
  } finally { root.remove(); }
});

test('[IB-009] Today: a Thursday logged before the hangs shows and saves its results where they were', () => {
  const thu = '2026-06-18'; // wk 7, Build
  const open = (day, fn) => {
    resetStorage();
    const plan = Storage.getActivePlan();
    Storage.updatePlan(plan.id, { focus: 'sport' });
    Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    Storage.setDay(thu, day);
    sessionStorage.setItem('todaySelectedDate', thu);
    const root = document.createElement('div');
    document.body.appendChild(root);
    try { renderToday(root); fn(root); } finally { root.remove(); }
  };
  const set = (root, sel, v) => { const el = root.querySelector(sel); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const titles = root => [...root.querySelectorAll('[data-ex] .acc-title')].map(t => t.textContent);
  const stored = actual => ({ sessionId: 'thu-6060-threshold', status: 'partial', exercises: [
    { name: '60/60 intervals', kind: 'circuit', prescribedTarget: { value: 20, unit: 'min' }, rpeRange: [7, 8.5], actual, notes: '' }] });

  open(stored({ reps: 24, rpe: 8 }), root => {
    assertEq(titles(root), ['60/60 intervals']);
    assertEq(root.querySelector('.display-title').textContent, '60/60 threshold intervals');
    assertEq(root.querySelector('#ex-0-reps').value, '24');
    set(root, '#ex-0-rpe', '7.5');
    assertEq(Storage.getDay(thu).exercises.map(e => [e.name, e.actual.reps, e.actual.rpe]), [['60/60 intervals', 24, 7.5]]);
  });
  // Opened and checked in before the update, nothing logged yet: the new session, both lines.
  open(stored({}), root => {
    assertEq(titles(root), ['Thursday max hangs', '60/60 intervals']);
    assertEq(root.querySelector('.display-title').textContent, 'Max hangs + 60/60 threshold intervals');
    set(root, '#ex-1-reps', '20');
    assertEq(Storage.getDay(thu).exercises.map(e => [e.name, e.actual.reps]), [['Thursday max hangs', undefined], ['60/60 intervals', 20]]);
  });
});

test('Log: feed header renders human-friendly date (e.g. "Mon May 25")', () => {
  resetStorage();
  Storage.setDay('2026-05-25', { // Monday
    sessionId: 'mon-hangboard-base',
    status: 'completed',
    phase: 'base',
    exercises: [{ name: 'Hangboard', kind: 'hangboard', actual: { kg: 15 } }]
  });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    const txt = root.textContent;
    assert(txt.includes('Mon May 25'),
      `Log header should show "Mon May 25" (got snippet: ${txt.slice(0, 300)})`);
    assert(!txt.includes('2026-05-25'),
      'Raw ISO date should not appear in the row header');
  } finally { root.remove(); }
});

test('Today: retest benchmark button only shows when both test kg values are logged', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  // wk6 Mon = the retest Monday (session.isRetest gates the button)
  sessionStorage.setItem('todaySelectedDate', '2026-06-08');
  Storage.setDay('2026-06-08', {
    sessionId: 'mon-retest',
    exercises: [
      { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 18 } },
      { name: '1RM weighted pull-up', kind: 'test', actual: { kg: 32 } }
    ]
  });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(root.querySelector('[data-retest-benchmark]'), 'Save as Benchmark button should show when both test kg values exist');

    Storage.setDay('2026-06-08', {
      sessionId: 'mon-retest',
      exercises: [
        { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 18 } },
        { name: '1RM weighted pull-up', kind: 'test', actual: {} }
      ]
    });
    renderToday(root);
    assert(!root.querySelector('[data-retest-benchmark]'), 'button should hide when either benchmark test is missing kg');
  } finally { root.remove(); }
});

test('Today: retest Save as Benchmark updates global benchmarks + shows confirmation', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 72, maxHang20mm: 10, pullup1RM: 20 });
  sessionStorage.setItem('todaySelectedDate', '2026-06-08'); // wk6 retest Mon
  Storage.setDay('2026-06-08', {
    sessionId: 'mon-retest',
    exercises: [
      { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 18 } },
      { name: '1RM weighted pull-up', kind: 'test', actual: { kg: 32 } }
    ]
  });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const btn = root.querySelector('[data-retest-benchmark]');
    assert(btn, 'Save as Benchmark button missing');
    btn.click();

    const { benchmarks } = Storage.get();
    assertEq(benchmarks.bodyweight, 72);
    assertEq(benchmarks.maxHang20mm, 18);
    assertEq(benchmarks.pullup1RM, 32);
    assert(root.textContent.includes('Benchmarks updated — future loads recalculated'), 'confirmation missing');
  } finally { root.remove(); }
});

test('Today: renders the cycle-complete screen without throwing (cycleStats actualHasResult)', () => {
  // Regression: cycleStats() called actualHasResult under the wrong (deleted) name,
  // throwing ReferenceError on the cycle-complete path once a day was logged.
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  // A logged day inside the cycle so cycleStats iterates real exercises (hits the call site).
  Storage.setDay(plan.id, '2026-05-18', {
    exercises: [{ name: 'Hangboard', kind: 'hangboard', actual: { kg: 30, sets: 4, reps: 5, rpe: 7 } }]
  });
  // Select a date well past the 12-week cycle end → cycle-complete view renders.
  sessionStorage.setItem('todaySelectedDate', '2027-01-01');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root); // must not throw
    assert(root.textContent.trim().length > 0, 'cycle-complete view should render content');
  } finally { root.remove(); }
});

test('Today: cycle-complete screen prompts the end-of-cycle review before starting the next cycle (KG-A8 nudge)', () => {
  // KG-A8 automation ruled won't-fix; the shipped slice is a reminder nudge
  // on the cycle-complete card linking the review checklist (not an engine).
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  sessionStorage.setItem('todaySelectedDate', '2027-01-01'); // past the cycle end
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const link = root.querySelector('[data-eoc-review]');
    assert(link, 'cycle-complete card should carry the review-checklist nudge');
    assert(/end-of-cycle-review\.md$/.test(link.getAttribute('href')), 'nudge must link the end-of-cycle review doc');
  } finally { root.remove(); }
});

test('Today: kg exercise with no benchmarks shows an empty load field + a hint naming what to set', () => {
  // The load field is blank when resolve can't suggest (no bodyweight AND/OR no
  // kind benchmark); the hint must name exactly what's missing so the empty
  // stepper isn't a mystery (the old hint only mentioned bodyweight).
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: null, maxHang20mm: null, pullup1RM: null });
  sessionStorage.setItem('todaySelectedDate', '2026-05-04'); // wk1 Mon — hangboard
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/Set your .*bodyweight.*max-hang.*in Profile/i.test(root.textContent),
      'expected a load hint naming bodyweight + the max-hang benchmark');
    const kg = root.querySelector('#ex-0-kg');
    assert(kg && kg.value === '', 'the added-load field must be empty when there is no suggestion');
    assertEq(kg.getAttribute('placeholder'), '—', 'empty load field carries a placeholder so it reads intentional');
  } finally { root.remove(); }
});

test('Today: pain scale pills carry severity zones + the row has direction anchors', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  sessionStorage.setItem('todaySelectedDate', '2026-05-04');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const zone = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`)?.className || '';
    assert(/pz-green/.test(zone(2)), '0–2 are the green (fine) zone');
    assert(/pz-amber/.test(zone(4)), '3–5 are the amber (hold) zone');
    assert(/pz-red/.test(zone(8)), '6–10 are the red (skip) zone');
    const anchors = root.querySelector('.scale-anchors');
    assert(anchors && /no pain/i.test(anchors.textContent) && /severe/i.test(anchors.textContent),
      'the scale must show no-pain → severe direction anchors');
  } finally { root.remove(); }
});
