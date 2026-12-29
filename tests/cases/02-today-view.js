// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday } from '../harness.js';
import { Storage, newer, isRated } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, hasEntry, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── Today view ───────────────────────────────────────────────────────────

test('Today: renders without throwing for a valid plan', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-18'); // Mon, wk 3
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
  setSelectedDate('2026-05-18');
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
  setSelectedDate('2026-06-15');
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

test('[IB-041][IB-102] Today: why a load is suggested opens on a tap in its card, and is no hover-only tooltip', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40 });
  // 2026-06-15 = Mon Wk 7 Build — ex[0] is a weighted max-hang that computes a
  // kg suggestion, so Loads.resolveForDay populates reason[] (range → … →
  // readiness). Before IB-041 that array was computed and thrown away.
  setSelectedDate('2026-06-15');
  // The readiness step is added only when the multiplier is not 1.0, so check in
  // Lighter explicitly (before IB-058 an un-checked-in day read Lighter by itself).
  Storage.setDay('2026-06-15', { readiness: { sleep: 3, soreness: 3, fatigue: 3 } });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    for (const card of root.querySelectorAll('[data-ex]')) {
      const kg = /(-?[\d.]+) kg suggested/.exec(card.querySelector('.acc-sub').textContent)?.[1], why = card.querySelector('.acc-body [data-load-reason]');
      assertEq(!!why, kg != null, `${card.querySelector('.acc-title').textContent}: one with every suggested load, and only there`);
      if (!why) continue;
      card.open = true;
      const lines = why.querySelector('ul'), seen = () => lines.checkVisibility();
      assertEq([why.querySelector('summary').textContent, seen()], [`Why ${kg} kg?`, false]);
      why.querySelector('summary').click();
      assert(seen() && card.open, 'a tap shows the reasons and leaves the card open');
      // Its steps, not just a label: the readiness step is there because the fixture checks in Lighter.
      assert(/readiness ×/.test(lines.textContent), lines.textContent);
      // IB-039: the pull-up percentages come from general strength training, the hang ones don't.
      assertEq(/rule of thumb\. If it feels wrong, trust your effort score/.test(lines.textContent), /pull-up/i.test(card.querySelector('.acc-title').textContent), card.querySelector('.acc-title').textContent);
    }
    assert(root.querySelectorAll('[data-load-reason]').length >= 2, 'fixture: hangs and pull-ups');
    assert(!root.querySelector('.info-badge'), 'nothing is left that only a mouse can open');
    assert(/Strength \/ alactic/.test(root.querySelector('.display-title').nextElementSibling.textContent), 'the energy system is simply there');
    // Asked to rest, there is no load to explain.
    Storage.setDay('2026-06-15', { readiness: { sleep: 1, soreness: 1, fatigue: 1 } });
    renderToday(root);
    assert(/rest suggested/.test(root.textContent) && !root.querySelector('[data-load-reason]'));
  } finally { root.remove(); }
});

test('[IB-042] Today: flavor badge carries an explanatory title (not bare jargon)', () => {
  resetStorage();
  const plan = Storage.getActivePlan(); // default focus 'hybrid'
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-06-18'); // Thu Wk 7 Build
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
    // It doesn't promise a change from week to week: Build Thursdays are always bouldering (ADR-0010).
    assert(/A hybrid plan trains both/.test(title) && !/alternat/.test(title), title);
  } finally { root.remove(); }
});

test('Today: default pre-fill is NOT persisted until user touches that field', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 25, pullup1RM: 40 });
  setSelectedDate('2026-06-15');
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
  setSelectedDate('2026-06-15');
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

// Types like a person: `change` only fires if another number comes out than was there before.
const typeInto = (el, text) => {
  el.closest('details').open = true;
  el.focus(); el.select(); document.execCommand('insertText', false, text);
};

test('[IB-102] Today: a number typed over the same pre-filled one is saved, however the field is left', () => {
  const tap = selector => root => root.querySelector(selector).click(); // the focus stays in the field, as on iOS
  const before = { sessionId: 'mon-hangboard-base', status: 'partial', exercises: [
    { name: '7/3 Repeaters', kind: 'hangboard', actual: {} },
    { name: 'Weighted pull-ups', kind: 'pullup', actual: { kg: 6, sets: 6, reps: 8, rpe: 7.5 } }] };
  const ways = [
    ['the next field', '2026-05-25', '#ex-1-kg', root => root.querySelector('#ex-1-rpe').focus()],
    ['a pain check-in', '2026-05-25', '#ex-1-kg', tap('[data-pain-pill][data-val="4"]')],
    ['a readiness check-in', '2026-05-25', '#ex-1-kg', tap('[data-pill="sleep"][data-val="3"]')],
    ['another day', '2026-05-25', '#ex-1-kg', tap('[data-date-nav="1"]')],
    ['another tab', '2026-05-25', '#ex-1-kg', root => { document.activeElement.blur(); root.innerHTML = ''; }], // as app.js does
    ['the belayer answer', BUILD_THU, '#ex-0-kg', tap('[data-belayer="yes"]')]
  ];
  for (const [way, iso, field, leave] of ways) {
    onDay(iso, { days: { '2026-05-18': before } }, root => {
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
      renderToday(root);
      const kg = root.querySelector(field), i = +field.match(/\d/)[0], number = kg.value;
      assert(number && kg.hasAttribute('data-default'), `fixture: ${way}: a pre-filled load`);
      typeInto(kg, number);
      assert(!kg.closest('.stepper-default'), `${way}: a typed number is not greyed`);
      leave(root);
      assertEq(Storage.getDay(iso)?.exercises?.[i].actual, { kg: +number }, way);
      setSelectedDate(iso);
      renderToday(root);
      assert(!root.querySelector(field).hasAttribute('data-default'), `${way}: it shows as logged`);
    });
  }
  // The whole prescription typed in as it stands there, then the day is closed.
  onDay('2026-05-18', {}, root => {
    const [sets, reps] = ['#ex-0-sets', '#ex-0-reps'].map(sel => root.querySelector(sel).value);
    typeInto(root.querySelector('#ex-0-sets'), sets);
    typeInto(root.querySelector('#ex-0-reps'), reps);
    tap('#markCompleted')(root);
    renderToday(root);
    const day = Storage.getDay('2026-05-18');
    assertEq([day.status, day.exercises[0].actual], ['completed', { sets: +sets, reps: +reps }]);
  });
  // Only looking at a field is no result.
  onDay('2026-05-18', {}, root => {
    root.querySelector('#ex-0-sets').focus(); root.querySelector('#ex-0-reps').focus();
    renderToday(root);
    assertEq(Storage.getDay('2026-05-18'), null);
  });
});

test('[IB-322] Today: a typed number takes the place of one that nobody entered, instead of joining it', () => {
  const MON = '2026-06-15';
  onDay(MON, {}, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    renderToday(root);
    const field = k => root.querySelector(`#ex-0-${k}`), stored = () => Storage.getDay(MON)?.exercises?.[0].actual ?? null;
    const isGrey = k => !!field(k).closest('.stepper-default'), tap = (k, sign) => root.querySelector(`[data-step="${sign}"][data-target="ex-0-${k}"]`).click();
    const go = k => { field(k).closest('details').open = true; field(k).focus(); }, type = text => document.execCommand('insertText', false, text);
    const key = name => field('kg').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    const kg = field('kg').value;
    assert(kg > 0 && isGrey('kg'), 'fixture: a load in grey');

    // Only looked at: it stays in sight, and it is back when the field is left.
    go('kg');
    assertEq([field('kg').value, field('kg').placeholder, isGrey('kg')], ['', kg, true]);
    go('sets');
    assertEq([field('kg').value, isGrey('kg'), stored()], [kg, true, null]);
    // The arrows of a keyboard go on from it, as do + and − while the focus is in the field.
    go('kg'); key('ArrowUp');
    assertEq(field('kg').value, kg);
    field('kg').blur();
    go('kg'); tap('kg', '+');
    assertEq([field('kg').value, stored()], [String(+kg + 0.5), { kg: +kg + 0.5 }]);
    field('kg').blur();
    assertEq(field('kg').value, String(+kg + 0.5));
    // One that was entered stays. The first tap selects it, so typing replaces it, too, and it can be deleted.
    go('kg'); field('kg').click();
    assertEq(field('kg').value, String(+kg + 0.5));
    type('9'); field('kg').click(); type('5'); field('kg').blur();
    assertEq(stored(), { kg: 95 }, 'the next tap only moves the cursor');
    go('kg'); field('kg').click(); document.execCommand('delete'); field('kg').blur();
    assertEq([stored(), field('kg').value, field('kg').placeholder], [{}, '', kg], 'then the suggestion is in sight again');
    tap('kg', '-');
    assertEq(stored(), { kg: kg - 0.5 }, 'and + and − go on from it');
  });
  for (const [k, text] of [['kg', '12'], ['sets', '3'], ['reps', '6'], ['rpe', '8']]) onDay(MON, {}, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    renderToday(root);
    const field = () => root.querySelector(`#ex-0-${k}`), stored = () => Storage.getDay(MON)?.exercises?.[0].actual ?? null;
    const go = () => { field().closest('details').open = true; field().focus(); field().click(); }, type = typed => { go(); document.execCommand('insertText', false, typed); };
    const grey = field().value;
    type(text);
    assertEq(field().value, text, `${k}: typed over a grey ${grey}`);
    field().blur();
    assertEq(stored(), { [k]: +text });
    // Typed and deleted: nothing is entered, and nothing looks as if it were.
    renderToday(root);
    go(); document.execCommand('delete'); field().blur();
    assertEq([stored(), field().value], [{}, ''], k);
    // The same with Enter after each, and without leaving the field.
    const enter = () => field().dispatchEvent(new Event('change', { bubbles: true }));
    renderToday(root);
    type(text); enter(); field().select(); document.execCommand('delete'); enter(); field().blur();
    assertEq([stored(), field().value], [{}, ''], k);
  });
  // Beside an effort the numbers of the page count, but nobody entered them either.
  onDay(MON, {}, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    renderToday(root);
    const field = () => root.querySelector('#ex-0-kg'), kg = field().value;
    root.querySelector('[data-step="-"][data-target="ex-0-rpe"]').click();
    assert(!field().closest('.stepper-default'), 'fixture: it counts');
    field().closest('details').open = true;
    field().focus(); field().blur();
    assertEq([field().value, !!field().closest('.stepper-default')], [kg, false], 'only looked at, it still counts');
    field().focus(); document.execCommand('insertText', false, '12');
    assertEq(field().value, '12');
    field().blur();
    assertEq(Storage.getDay(MON).exercises[0].actual, { rpe: 8, kg: 12 });
  });
  // An effort that is refused leaves the field ready for the next try, also when Enter ended the typing.
  onDay(MON, {}, root => {
    const field = root.querySelector('#ex-0-rpe'), grey = field.value;
    field.closest('details').open = true;
    field.focus(); document.execCommand('insertText', false, '85'); field.dispatchEvent(new Event('change', { bubbles: true }));
    assertEq([field.value, field.placeholder, Storage.getDay(MON)], ['', grey, null]);
    document.execCommand('insertText', false, '9'); field.blur();
    assertEq(Storage.getDay(MON).exercises[0].actual, { rpe: 9 });
  });
  // So does Enter after a number that is saved or deleted: the next one doesn't join what is there.
  onDay(MON, { days: { [MON]: { exercises: [{ actual: { kg: 9, rpe: 8 } }] } } }, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    renderToday(root);
    const field = root.querySelector('#ex-0-kg'), kg = () => Storage.getDay(MON).exercises[0].actual.kg ?? null;
    const type = text => document.execCommand('insertText', false, text), enter = () => field.dispatchEvent(new Event('change', { bubbles: true }));
    field.closest('details').open = true;
    field.focus(); field.click(); document.execCommand('delete'); enter();
    assertEq([kg(), field.value, field.placeholder > 9], [null, '', true], 'deleted: it makes room, with the load that counts now in sight');
    type('12'); enter();
    assertEq(kg(), 12, 'it was 1112');
    field.click(); type('13'); field.blur();
    assertEq(kg(), 13, 'and this one 1312');
    // The key ends the entry, also if the same number was typed again, which comes without a `change`.
    const enterKey = () => field.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })), isLeft = () => document.activeElement !== field;
    field.focus(); field.click(); type('13'); enterKey();
    assertEq([kg(), isLeft()], [13, true], 'the next tap found the old entry still open, and 12 became 1213');
    field.focus(); field.click(); type('14'); enter(); enterKey();
    assertEq([kg(), field.value, isLeft()], [14, '14', true]);
    field.focus(); field.click(); type('-'); enterKey();
    assertEq([kg(), field.value, isLeft()], [14, '14', true], 'a lone minus');
    field.focus(); enterKey();
    assertEq([kg(), field.value, isLeft()], [14, '14', true], 'only looked at');
  });
});

test('[IB-322] Today: a number from an earlier visit can be deleted, and then the suggestion is back', () => {
  const MON = '2026-06-15', bm = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 };
  const suggested = { kg: null, rpe: null, sets: null, reps: null };
  const open = (days, fn) => onDay(MON, { days }, root => {
    Storage.setGlobalBenchmarks(bm);
    renderToday(root);
    const field = k => root.querySelector(`#ex-0-${k}`), stored = () => Storage.getDay(MON)?.exercises?.[0].actual ?? null;
    field('kg').closest('details').open = true;
    const type = (k, text) => { field(k).focus(); field(k).click(); document.execCommand(...(text ? ['insertText', false, text] : ['delete'])); field(k).blur(); };
    fn({ field, stored, type, tap: (k, sign) => root.querySelector(`[data-step="${sign}"][data-target="ex-0-${k}"]`).click() });
  });
  open({}, ({ field }) => { for (const k in suggested) suggested[k] = field(k).value; });
  assert(Object.values(suggested).every(v => v > 0), JSON.stringify(suggested));
  const entered = { kg: 3, rpe: 6, sets: 7, reps: 9 };
  for (const [k, value] of Object.entries(entered)) open({ [MON]: { exercises: [{ actual: { [k]: value } }] } }, ({ field, stored, type, tap }) => {
    assertEq(field(k).value, String(value), 'fixture');
    type(k);
    assertEq([stored(), field(k).value, field(k).placeholder], [{}, '', suggested[k]], `${k}: nothing was in sight but a dash`);
    field(k).focus(); field(k).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    assertEq(field(k).value, suggested[k], `${k}: the arrows of a keyboard began at 0`);
    field(k).value = ''; field(k).blur();
    tap(k, '-');
    const less = suggested[k] - (k === 'kg' || k === 'rpe' ? 0.5 : 1);
    assertEq(stored(), { [k]: less }, `${k}: − goes on from it`);
    type(k);
    // One that is refused leaves the suggestion, and not the number that was deleted.
    if (k === 'kg') return;
    type(k, '-4');
    assertEq([stored(), field(k).value, !!field(k).closest('.stepper-default')], [{}, suggested[k], true], k);
  });
});

test('[IB-322] Today: a lone minus is no number, so it does not wait in the field for the next one', () => {
  const MON = '2026-06-15';
  for (const actual of [{}, { kg: 9 }]) onDay(MON, { days: { [MON]: { exercises: [{ actual }] } } }, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    renderToday(root);
    const field = root.querySelector('#ex-0-kg'), before = [field.value, field.placeholder, !!field.closest('.stepper-default')];
    const stored = () => Storage.getDay(MON).exercises[0].actual, type = text => document.execCommand('insertText', false, text), day = Storage.getDay(MON);
    field.closest('details').open = true;
    field.focus(); field.click(); type('-');
    assert(field.validity.badInput, 'fixture: the browser takes it as the start of a number');
    field.blur();
    assertEq([stored(), field.validity.badInput, field.value, field.placeholder, !!field.closest('.stepper-default')], [actual, false, ...before]);
    field.focus(); field.click(); field.blur();
    assertEq([Storage.getDay(MON), field.value], [day, before[0]], 'only looked at after that: the day was partly done then, without an entry');
    field.focus(); field.click(); type('22'); field.blur();
    assertEq(stored(), { kg: 22 }, 'it was -22');
    field.focus(); field.click(); type('-5'); field.blur();
    assertEq(stored(), { kg: -5 }, 'a minus with its number is help');
  });
});

test('[IB-149] Today: with an effort, the grey numbers beside it count, and without it they are only a suggestion', () => {
  const MON = '2026-06-15', NEXT = '2026-06-22', bm = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 };
  onDay(MON, {}, root => {
    Storage.setGlobalBenchmarks(bm);
    const field = k => root.querySelector(`#ex-0-${k}`), stored = () => Storage.getDay(MON)?.exercises?.[0].actual;
    const isGrey = () => ['kg', 'sets', 'reps'].map(k => !!field(k).closest('.stepper-default'));
    const tap = (k, sign) => root.querySelector(`[data-step="${sign}"][data-target="ex-0-${k}"]`).click();
    const next = iso => { setSelectedDate(iso); renderToday(root); return field('kg').value; };
    renderToday(root);
    const kg = field('kg').value;
    assertEq([kg > 0, isGrey()], [true, [true, true, true]], 'fixture: a pre-filled load in grey');
    tap('rpe', '-');
    assertEq([isGrey(), field('kg').value, stored()], [[false, false, false], kg, { rpe: 8 }], 'they show that they count, and only the effort was entered');
    const line = () => root.querySelector('[data-ex="0"] .acc-sub').textContent, lines = [line()];
    for (const sign of ['+', '-']) { tap('rpe', sign); lines.push(line()); }
    assertEq(lines, [8, 8.5, 8].map(rpe => `✓ 2×4 · ${kg} kg · RPE ${rpe}`), 'the line of the closed card, too, after every tap');
    assertEq([next(NEXT), next(MON)], [String(+kg + 2), kg], 'on target, so a step up');
    // A load that was different.
    tap('kg', '-');
    assertEq([stored(), isGrey(), next(NEXT)], [{ rpe: 8, kg: kg - 0.5 }, [false, false, false], String(+kg + 1.5)]);
  });
});

test('[IB-149] Today: a check-in that suggests rest shows no load, so the first effort counts for the one that comes with it', () => {
  const MON = '2026-06-15';
  onDay(MON, {}, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
    renderToday(root);
    const kg = () => root.querySelector('#ex-0-kg');
    for (const key of ['sleep', 'soreness', 'fatigue']) root.querySelector(`[data-pill="${key}"][data-val="1"]`).click();
    assertEq(kg().value, '', 'fixture');
    root.querySelector('[data-step="-"][data-target="ex-0-rpe"]').click();
    assert(kg().value > 0 && !kg().closest('.stepper-default'), `it counts: ${kg().value}`);
    assertEq(Storage.getDay(MON).exercises[0].suggestedKg, +kg().value);
  });
  // With earlier sessions it goes on from them, as on the page of whoever says that they train anyway.
  const NEXT = '2026-06-22', hung = { phase: 'build', sessionId: 'mon-hangboard-build', status: 'completed', exercises: [{ name: 'Weighted max hangs', kind: 'hangboard', suggestedKg: 6.5, actual: { kg: 6.5, sets: 5, reps: 1, rpe: 9 } }] };
  const load = act => {
    let kg;
    onDay(NEXT, { days: { [MON]: hung } }, root => {
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 });
      renderToday(root);
      assertEq(root.querySelector('#ex-0-kg').value, '6.5', 'fixture: goes on from Monday');
      for (const key of ['sleep', 'soreness', 'fatigue']) root.querySelector(`[data-pill="${key}"][data-val="1"]`).click();
      act(root);
      kg = root.querySelector('#ex-0-kg').value;
    });
    return kg;
  };
  assertEq(load(root => root.querySelector('[data-step="-"][data-target="ex-0-rpe"]').click()), load(root => root.querySelector('[data-readiness-swap-decline]').click()));
});

test('[IB-149] the end of a cycle shows the best hang, also if only its effort was entered', () => {
  const ex = { name: 'Max-Weight 10s', kind: 'hangboard', suggestedKg: 11, prescribedSets: 2, prescribedReps: 4, actual: { rpe: 8.5 } };
  onDay('2026-08-20', { days: { '2026-06-15': { sessionId: 'mon-hangboard-build', status: 'completed', exercises: [ex] } } }, root => {
    const card = root.querySelector('[data-cycle-complete]').textContent.replace(/\s+/g, ' ');
    assert(/11 kg/.test(card), card);
  });
});

test('[IB-149] Today: what counts is the load that was on the page when the effort was entered', () => {
  const MON = '2026-06-15', bm = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 };
  const last = { sessionId: 'mon-hangboard-build', phase: 'build', status: 'completed', exercises: [{ name: 'Max-Weight 10s', kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 9, sets: 2, reps: 4, rpe: 8.5 } }] };
  onDay('2026-06-22', { days: { [MON]: last } }, root => {
    Storage.setGlobalBenchmarks(bm);
    renderToday(root);
    const field = () => root.querySelector('#ex-0-kg'), pain = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`).click();
    const effort = text => { typeInto(root.querySelector('#ex-0-rpe'), text); root.querySelector('#ex-0-rpe').blur(); };
    const free = field().value;
    // A note comes first, then a sore finger lowers the load.
    const note = root.querySelector('[data-ex-notes="0"]');
    note.value = 'cold gym'; note.dispatchEvent(new Event('change', { bubbles: true }));
    pain(4);
    const sore = field().value;
    assert(+sore < +free, `fixture: pain holds the step, ${free} → ${sore}`);
    effort('8');
    assertEq([Storage.getDay('2026-06-22').exercises[0].suggestedKg, Storage.getDay('2026-06-22').exercises[0].notes], [+sore, 'cold gym']);
    // From then on that load stands, also when the check-in changes.
    pain(0);
    assertEq(field().value, sore);
    renderToday(root);
    assertEq(field().value, sore);
  });
});

test('[IB-094] Today: an effort outside 1–10 is not saved, and the field goes back to what was there', () => {
  const effort = (root, iso) => {
    const field = root.querySelector('#ex-0-rpe');
    const stored = () => Storage.getDay(iso)?.exercises?.[0].actual.rpe;
    return {
      type(text) { typeInto(field, text); field.blur(); },
      step(sign) { root.querySelector(`[data-step="${sign}"][data-target="ex-0-rpe"]`).click(); },
      is(value, kept, msg) { assertEq([field.value, field.hasAttribute('data-default') ? 'pre-filled' : stored()], [value, kept], msg); }
    };
  };
  const refused = () => /RPE goes from 1 to 10/.test([...document.querySelectorAll('.toast')].at(-1)?.textContent);
  onDay('2026-05-18', {}, root => {
    const { type, step, is } = effort(root, '2026-05-18');
    is('8', 'pre-filled', 'fixture');
    type('85');
    is('8', 'pre-filled', '85 for 8.5');
    assert(refused(), 'and a message says why');
    assertEq(Storage.getDay('2026-05-18'), null, 'nothing was entered');
    type('9.5'); step('+');
    is('10', 10);
    step('+');
    is('10', 10, 'no step past 10');
    type('0');
    is('10', 10, 'typed 0');
    type('1'); step('-');
    is('1', 1, 'no step under 1');
    // On iOS the next tap leaves the focus here, and saves every field of the card.
    typeInto(root.querySelector('#ex-0-rpe'), '11');
    root.querySelector('[data-step="+"][data-target="ex-0-sets"]').click();
    is('11', 1, 'not with another field either');
  });
  // A max test has no target effort, so its field is empty and has no number to step from.
  onDay('2026-06-08', {}, root => {
    const { step, is } = effort(root, '2026-06-08');
    is('', undefined, 'fixture');
    step('+');
    is('1', 1);
  });
  onDay('2026-06-08', {}, root => {
    const { step, is } = effort(root, '2026-06-08');
    step('-'); step('-');
    is('9.5', 9.5);
    assert(!refused());
  });
});

test('[IB-143] Today: sets and reps below zero are not saved, tapped or typed; a load below zero is', () => {
  const said = () => [...document.querySelectorAll('.toast')].some(el => /Only a load can be below zero, so -\d+ was not saved/.test(el.textContent));
  onDay('2026-05-18', {}, root => {
    const actual = () => Storage.getDay('2026-05-18')?.exercises[0].actual;
    const minus = (k, times) => { for (let i = 0; i < times; i++) root.querySelector(`[data-step="-"][data-target="ex-0-${k}"]`).click(); };
    assertEq(['kg', 'sets', 'reps'].map(k => root.querySelector(`#ex-0-${k}`).value), ['', '2', '6'], 'fixture');
    minus('sets', 2);
    assertEq([actual(), said()], [{ sets: 0 }, false], 'none is right: the exercise was skipped');
    minus('sets', 1);
    assertEq([actual(), root.querySelector('#ex-0-sets').value, said()], [{ sets: 0 }, '0', true]);
    typeInto(root.querySelector('#ex-0-reps'), '-5'); root.querySelector('#ex-0-reps').blur();
    assertEq([actual(), root.querySelector('#ex-0-reps').value], [{ sets: 0 }, '6'], 'typed');
    minus('kg', 3);
    assertEq(actual(), { sets: 0, kg: -1.5 });
  });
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
    setSelectedDate(thu);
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

test('Log: feed header renders human-friendly date (e.g. "Mon 25 May")', () => {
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
    assert(txt.includes('Mon 25 May'),
      `Log header should show "Mon 25 May" (got snippet: ${txt.slice(0, 300)})`);
    assert(!txt.includes('2026-05-25'),
      'Raw ISO date should not appear in the row header');
  } finally { root.remove(); }
});

test('Today: the Save as Benchmark button shows as soon as a test has a result (IB-178)', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  // wk6 Mon = the retest Monday (session.isRetest gates the button)
  setSelectedDate('2026-06-08');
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
    assert(root.querySelector('[data-retest-benchmark]'), 'both');
    for (const [hang, pullup] of [[{ kg: 18 }, {}], [{}, { kg: 32 }], [{ rpe: 9 }, {}]]) {
      Storage.setDay('2026-06-08', {
        sessionId: 'mon-retest',
        exercises: [
          { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: hang },
          { name: '1RM weighted pull-up', kind: 'test', actual: pullup }
        ]
      });
      renderToday(root);
      assertEq(!!root.querySelector('[data-retest-benchmark]'), 'kg' in hang || 'kg' in pullup, JSON.stringify([hang, pullup]));
    }
  } finally { root.remove(); }
});

test('Today: retest Save as Benchmark updates global benchmarks + shows confirmation', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: 72, maxHang20mm: 10, pullup1RM: 20 });
  setSelectedDate('2026-06-08'); // wk6 retest Mon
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
  setSelectedDate('2027-01-01');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root); // must not throw
    assert(root.textContent.trim().length > 0, 'cycle-complete view should render content');
  } finally { root.remove(); }
});

test('Today: cycle-complete screen prompts the end-of-cycle review before starting the next cycle (KG-A8 nudge)', () => {
  // KG-A8 automation ruled won't-fix; the shipped slice is a reminder nudge
  // on the cycle-complete card that opens the review checklist (not an engine).
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2027-01-01'); // past the cycle end
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const btn = root.querySelector('[data-cycle-complete] [data-guide="cycle-review"]');
    assert(btn, 'cycle-complete card should carry the review-checklist nudge');
    btn.click();
    const guide = document.querySelector('[data-guide-screen="cycle-review"]');
    assert(guide.open && guide.querySelectorAll('li').length > 10, 'and it opens the checklist (IB-112)');
  } finally {
    root.remove();
    document.querySelector('[data-guide-screen]')?.remove();
  }
});

test('Today: kg exercise with no benchmarks shows an empty load field + a hint naming what to set', () => {
  // The load field is blank when resolve can't suggest (no bodyweight AND/OR no
  // kind benchmark); the hint must name exactly what's missing so the empty
  // stepper isn't a mystery (the old hint only mentioned bodyweight).
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks({ bodyweight: null, maxHang20mm: null, pullup1RM: null });
  setSelectedDate('2026-05-18'); // wk3 Mon — hangboard (wk1 is the strength test)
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
  setSelectedDate('2026-05-04');
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const zone = v => root.querySelector(`[data-pain-pill][data-val="${v}"]`)?.className || '';
    assert(/pz-green/.test(zone(2)), '0–2 are the green (fine) zone');
    assert(/pz-amber/.test(zone(4)), '3–5 are the amber (hold) zone');
    assert(/pz-red/.test(zone(8)), '6–10 are the red (skip) zone');
    const anchors = root.querySelector('[data-pill-group="pain"] + .scale-anchors');
    assert(anchors && /no pain/i.test(anchors.textContent) && /severe/i.test(anchors.textContent),
      'the scale must show no-pain → severe direction anchors');
  } finally { root.remove(); }
});

test('[IB-159] Today: sleep, soreness and fatigue say which end is the good one, and it is the one that adds load', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div'));
  try {
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04' });
    withToday('2026-05-25', () => renderToday(root));
    const ends = key => [...root.querySelectorAll(`[data-pill-group="${key}"] + .scale-anchors span`)].map(el => el.textContent);
    assertEq(['sleep', 'soreness', 'fatigue'].map(ends), [['1 · poor', '5 · great'], ['1 · very sore', '5 · not sore'], ['1 · very tired', '5 · fresh']]);
    const key = v => Loads.computeReadinessMultiplier({ sleep: v, soreness: v, fatigue: v }).key;
    assertEq([key(5), key(1)], ['push', 'rest'], 'fixture: as the app has always read them');
  } finally { root.remove(); resetStorage(); }
});

test('[IB-171] Today: in a week with fewer sets the row of the pull-up card says so too, like its title and its field', () => {
  const sets = root => {
    const card = [...root.querySelectorAll('.acc[data-ex]')].find(el => el.querySelector('.acc-title').textContent === 'Weighted pull-ups');
    const row = [...card.querySelectorAll('.rx-row')].find(el => el.querySelector('.rx-label')?.textContent === 'Sets');
    return [row.querySelector('.rx-val').textContent, card.querySelector('.acc-sub').textContent.split(' · ')[0], card.querySelector('[id$="-sets"]').value];
  };
  for (const [week, iso, settings, want] of [
    ['recovery in Base', '2026-05-25', {}, ['3 × 5', '3×5', '3']],
    ['recovery in Build', '2026-07-13', { cycleWeeks: 14 }, ['3 × 3', '3×3', '3']],
    ['an accepted early cut', '2026-06-22', { earlyVolumeCuts: [{ from: '2026-06-22', to: '2026-06-29' }] }, ['3 × 3', '3×3', '3']],
    ['taper', '2026-07-20', {}, ['2 × 2', '2×2', '2']],
    ['an ordinary week', '2026-06-22', {}, ['5 × 3', '5×3', '5']]
  ]) {
    onDay(iso, {}, root => {
      Storage.setPlanSettings(Storage.getActivePlan().id, settings);
      renderToday(root);
      assertEq(sets(root), want, week);
    });
  }
});

test('[IB-173] Today: the minutes of ARC are those of one set, on the card and in its field', () => {
  const tired = { readiness: { sleep: 3, soreness: 3, fatigue: 3 } };
  const card = (iso, day) => {
    let got;
    onDay(iso, { focus: 'sport', days: day && { [iso]: day } }, root => {
      got = ['.acc-sub', '.callout .v', '.rx-row', '[for="ex-0-reps"]'].map(sel => root.querySelector(`[data-ex="0"] ${sel}`).textContent.replace(/\s+/g, ' ').trim());
      got.push(root.querySelector('#ex-0-reps').value);
    });
    return got;
  };
  const arc = (min, change = '') => [`${min} min per set · RPE 4–6`, `${min} min per set${change}`, '2 sets, just below pump', 'Minutes per set', `${min}`];
  assertEq(card('2026-05-09'), arc(30));
  assertEq(card('2026-05-16'), arc(35, ' ↑ from 30 min per set'), 'a ramped week');
  assertEq(card('2026-05-30'), arc(20, ' 30 min per set'), 'a recovery week');
  assertEq(card('2026-05-09', tired), arc(25, ' ↓ from 30 min per set'), 'a Lighter day');
  // The other form of the session has no target of its own, so its minutes say which week they are for.
  onDay('2026-05-30', { focus: 'sport' }, root => { const text = root.querySelector('[data-ex="0"]').textContent; assert(/easy laps \(90 min in a full week\)/.test(text), text); });
  assertEq(card('2026-07-09', tired), ['20 min · RPE 7–8.5', '20 min', '60s moderately hard climbing / 60s rest', 'Minutes', '20'], '60/60 intervals, without sets');
});

// ─── ADR-0027 / IB-008: the "Belayer today?" choice ───────────────────────
// 2026-06-18 is the Thursday and 2026-06-20 the Saturday of Build week 7.
const BUILD_THU = '2026-06-18', BUILD_SAT = '2026-06-20';
function onDay(iso, { focus = 'hybrid', days = {}, today = iso } = {}, fn) {
  withToday(today, () => {
    resetStorage();
    const plan = Storage.getActivePlan();
    Storage.updatePlan(plan.id, { focus });
    Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
    for (const [d, day] of Object.entries(days)) Storage.setDay(d, day);
    if (iso !== today) setSelectedDate(iso);
    const root = document.createElement('div');
    document.body.appendChild(root);
    try { renderToday(root); fn(root); } finally {
      root.remove();
      document.querySelectorAll('.toast').forEach(el => el.remove());
    }
  });
}
const belayer = (root, answer) => root.querySelector(`[data-belayer="${answer}"]`);
const tapBelayer = (root, answer) => { belayer(root, answer).focus(); belayer(root, answer).click(); };
const pressed = root => ['yes', 'no'].filter(a => belayer(root, a).getAttribute('aria-pressed') === 'true');
const title = root => root.querySelector('.display-title').textContent.trim();
const type = (root, sel, value) => { const el = root.querySelector(sel); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
// These cases are about the climbing, so they find it by the end of the title and as the
// last card. That keeps them true if other work comes before it on the same day.
const shows = (root, climbing, msg = '') => assert(title(root).endsWith(climbing), `${msg} title should end in "${climbing}", got "${title(root)}"`);
const climbingCard = root => { const card = [...root.querySelectorAll('.acc[data-ex]')].at(-1); card.open = true; return card; };
const hint = root => root.querySelector('#belayer-hint').textContent;

test('[IB-008] Today asks "Belayer today?" on Thursday and Saturday of a hybrid or sport plan, and nowhere else', () => {
  const asks = root => !!root.querySelector('[data-belayer-box]');
  const days = { '2026-06-15': false, '2026-06-16': false, '2026-06-17': false, [BUILD_THU]: true, '2026-06-19': false,
    [BUILD_SAT]: true, '2026-06-21': false, '2026-07-25': false }; // the last one is the full rest day before the goal
  for (const focus of ['hybrid', 'sport']) {
    for (const [iso, want] of Object.entries(days)) onDay(iso, { focus }, root => assertEq(asks(root), want, `${focus} ${iso}`));
  }
  onDay(BUILD_THU, { focus: 'boulder' }, root => assert(!asks(root), 'a boulder plan has nothing to choose'));
  onDay(BUILD_THU, {}, root => {
    const group = root.querySelector('[data-belayer-box] [role="group"]');
    assertEq(root.querySelector('#' + group.getAttribute('aria-labelledby')).textContent, 'Belayer today?');
    assertEq(root.querySelector('#' + group.getAttribute('aria-describedby')).textContent, hint(root), 'the explanation is tied to the buttons');
    for (const a of ['yes', 'no']) {
      assertEq(belayer(root, a).tagName, 'BUTTON', 'a real button, so Tab, Enter and Space work');
      assertEq(belayer(root, a).getAttribute('aria-pressed'), 'false', 'unanswered');
    }
  });
  onDay(BUILD_SAT, { today: BUILD_THU }, root => assert(/Belayer this day\?/.test(root.textContent), 'planning ahead: Saturday is not "today"'));
});

test('[IB-008] Today: yes, no and a second tap each redraw the session, and focus stays on the button', () => {
  onDay(BUILD_THU, {}, root => {
    shows(root, 'Limit Bouldering', 'unanswered: the plan\'s own session;');
    const box = root.querySelector('[data-belayer-box]');
    assert(box.compareDocumentPosition(root.querySelector('.display-title')) & Node.DOCUMENT_POSITION_FOLLOWING,
      'above the title and its notes, which change with the answer: otherwise the buttons move under the thumb');
    tapBelayer(root, 'yes');
    shows(root, 'Redpoint practice on lead', 'yes;');
    assertEq([pressed(root), Storage.getDay(BUILD_THU).belayer], [['yes'], true]);
    const badge = root.querySelector('.badge.focus-sport'); // roped climbing has one colour
    assert(badge?.textContent === 'lead' && /lead climbing/.test(badge.title), 'the badge names the day, and so does its tooltip');
    assert(/don't grab the draw/.test(root.textContent), 'the lead cue is on the page');
    assert(document.activeElement === belayer(root, 'yes'), 'keyboard focus stays on the tapped button');
    tapBelayer(root, 'no');
    shows(root, 'Limit Bouldering', 'no;');
    assertEq([pressed(root), Storage.getDay(BUILD_THU).belayer], [['no'], false]);
    tapBelayer(root, 'no');
    assertEq([pressed(root), Storage.getDay(BUILD_THU).belayer], [[], null], 'a second tap clears it');
    tapBelayer(root, 'yes'); tapBelayer(root, 'yes');
    shows(root, 'Limit Bouldering', 'yes, then cleared;');
    assertEq(pressed(root), []);
  });
  // A sport plan's Saturday, where all three differ.
  onDay(BUILD_SAT, { focus: 'sport' }, root => {
    const seen = [title(root)];
    tapBelayer(root, 'yes'); seen.push(title(root));
    tapBelayer(root, 'no'); seen.push(title(root));
    assertEq(seen, ['4×4 power-endurance', 'Double route laps on lead', 'Boulder triples + open climb']);
  });
});

test('[IB-008] Today: the first entry locks the answer, so nothing logged can move to another exercise', () => {
  const locked = root => belayer(root, 'yes').disabled && belayer(root, 'no').disabled && /Already logged/.test(hint(root));
  const note = (root, text) => { const el = climbingCard(root).querySelector('[data-ex-notes]'); el.value = text; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const entries = {
    'a count': root => climbingCard(root).querySelector('[data-step="+"][data-target$="-reps"]').click(),
    'a note': root => note(root, 'pumped'),
    'Mark completed': root => root.querySelector('#markCompleted').click()
  };
  for (const [what, enter] of Object.entries(entries)) {
    onDay(BUILD_THU, {}, root => {
      tapBelayer(root, 'yes');
      assert(!locked(root), 'an answer alone does not lock');
      enter(root);
      assert(locked(root), `${what} locks it at once, without a reload`);
      belayer(root, 'no').click();
      renderToday(root);
      assert(locked(root), `${what}: still locked after a redraw`);
      const day = Storage.getDay(BUILD_THU);
      assertEq([day.belayer, day.sessionId, day.exercises.at(-1).name], [true, 'thu-lead-redpoint', 'Redpoint attempts'], what);
    });
  }
  onDay(BUILD_THU, {}, root => {
    entries['a note'](root);
    note(root, '');
    assert(!locked(root), 'taking the note back leaves nothing to protect');
  });
  // A day logged before the question existed: unanswered, and it stays that way.
  const old = { status: 'partial', sessionId: 'thu-limit', exercises: [{ name: 'Limit boulders', kind: 'limit-boulder', actual: { reps: 4 } }] };
  onDay(BUILD_THU, { days: { [BUILD_THU]: old } }, root => {
    assert(locked(root) && pressed(root).length === 0, 'locked with neither answer pressed');
    shows(root, 'Limit Bouldering');
  });
});

// The hangs come first in every version (ADR-0026), often before anyone knows about a belayer.
test('[IB-008] Today: logged hangs don\'t lock the answer, and stay when it changes', () => {
  const set = (root, sel, v) => { const el = root.querySelector(sel); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const stored = () => { const d = Storage.getDay(BUILD_THU); return [d.sessionId, d.exercises.map(e => [e.name, e.kind, e.actual.kg ?? e.actual.reps ?? null])]; };
  onDay(BUILD_THU, {}, root => {
    set(root, '#ex-0-kg', '10');
    assertEq(stored(), ['thu-limit', [['Thursday max hangs', 'hangboard', 10], ['Limit boulders', 'limit-boulder', null]]]);
    assert(!belayer(root, 'yes').disabled && !/Already logged/.test(hint(root)), 'the hangs are the same in every version');
    tapBelayer(root, 'yes');
    shows(root, 'Redpoint practice on lead');
    assertEq(root.querySelector('#ex-0-kg').value, '10', 'the hang is still there');
    tapBelayer(root, 'no');
    tapBelayer(root, 'yes');
    set(root, '#ex-1-reps', '3');
    assertEq(stored(), ['thu-lead-redpoint', [['Thursday max hangs', 'hangboard', 10], ['Redpoint attempts', 'route', 3]]], 'each result under its own exercise');
    assert(belayer(root, 'no').disabled, 'the first climbing entry locks it');
  });
  onDay(BUILD_THU, {}, root => {
    const el = root.querySelector('[data-ex="0"] [data-ex-notes]');
    el.value = 'left ring finger stiff'; el.dispatchEvent(new Event('change', { bubbles: true }));
    tapBelayer(root, 'yes');
    assertEq(Storage.getDay(BUILD_THU).exercises.map(e => [e.name, e.notes]), [['Thursday max hangs', 'left ring finger stiff']], 'a note on the hangs is kept too');
  });
  // An entry that was taken back leaves nothing in the way of the new session's results (IB-092).
  onDay(BUILD_THU, {}, root => {
    set(root, '#ex-0-kg', '10');
    for (const text of ['later', '']) set(root, '[data-ex-notes="1"]', text);
    tapBelayer(root, 'yes');
    set(root, '#ex-1-reps', '3');
    assertEq(stored(), ['thu-lead-redpoint', [['Thursday max hangs', 'hangboard', 10], ['Redpoint attempts', 'route', 3]]]);
  });
});

test('[IB-008] Today: a value still being typed is saved to its own exercise, and locks the answer', () => {
  // On iOS a tap on a button leaves focus in the field, so its save has not happened yet.
  onDay(BUILD_THU, {}, root => {
    const reps = climbingCard(root).querySelector('input[id$="-reps"]');
    reps.focus(); reps.select();
    document.execCommand('insertText', false, '3'); // real typing: setting .value would never fire change
    belayer(root, 'yes').click();
    const day = Storage.getDay(BUILD_THU), climbed = day.exercises.at(-1);
    assertEq([climbed.name, climbed.actual.reps, day.belayer ?? null], ['Limit boulders', 3, null]);
    shows(root, 'Limit Bouldering', 'the page shows what was stored;');
    assert(belayer(root, 'yes').disabled, 'and the answer is locked');
  });
});

test('[IB-008] Today: a check-in before the switch leaves no old session name behind', () => {
  onDay(BUILD_THU, {}, root => {
    root.querySelector('[data-pill="sleep"][data-val="5"]').click(); // the first save of the day, on the plan's session
    assertEq(Storage.getDay(BUILD_THU).sessionId, 'thu-limit', 'fixture');
    tapBelayer(root, 'yes');
    const after = Storage.getDay(BUILD_THU);
    assertEq([after.sessionId, after.exercises], [null, []], 'the old name must not reach the Log');
    assertEq(after.readiness.sleep, 5, 'the check-in itself is kept');
    root.querySelector('#markPartial').click();
    const saved = Storage.getDay(BUILD_THU);
    assertEq([saved.sessionId, saved.exercises.at(-1).name], ['thu-lead-redpoint', 'Redpoint attempts'], 'the next save names the session on screen');
  });
});

test('[IB-008] Today: an answer tapped on a page left open overnight does not land on yesterday', () => {
  onDay(BUILD_THU, {}, root => {
    withToday('2026-06-19', () => tapBelayer(root, 'yes'));
    assertEq(Storage.getDay(BUILD_THU), null, 'Thursday was over');
    assert(!root.querySelector('[data-belayer-box]'), 'the page moved on to Friday, a rest day');
  });
});

test('[IB-008] Today: an accepted light day hides the question, and Saturday reads Thursday\'s stored answer', () => {
  const poor = { readiness: { sleep: 1, soreness: 1, fatigue: 1 } };
  onDay(BUILD_THU, { days: { [BUILD_THU]: { ...poor, belayer: true } } }, root => {
    assert(root.querySelector('[data-belayer-box]') && root.querySelector('[data-readiness-swap-accept]'), 'both are on offer');
    root.querySelector('[data-readiness-swap-accept]').click();
    assert(!root.querySelector('[data-belayer-box]'), 'a light day has no lead version');
  });
  // Whether Thursday was a hard day decides if Saturday's 4×4 gives way.
  for (const thu of [null, true, false]) {
    onDay(BUILD_SAT, { focus: 'sport', days: { [BUILD_THU]: { belayer: thu } } }, root => {
      const { densityNote } = Program.build(Storage.getActivePlan(), BUILD_SAT);
      assertEq(/The plan's third hard finger day this week/.test(root.textContent), !!densityNote, `Saturday after Thursday ${thu}`);
      if (thu !== null) assert(densityNote, 'fixture: an answered Build Thursday is always a hard day');
    });
  }
});

// ─── IB-132: a day that holds another session than its page ───────────────

test('[IB-132] a day logged before the plan changed shows its results where they belong, and says where the others are', () => {
  const change = ({ focus, ...settings }) => { if (focus) Storage.updatePlan(Storage.activeId(), { focus }); Storage.setPlanSettings(Storage.activeId(), settings); };
  const changes = [
    ['2026-05-07', { focus: 'boulder' }, { focus: 'sport' }],                 // another session
    ['2026-06-15', { focus: 'boulder' }, { focus: 'hybrid' }],                // the same one without its campus ladders
    ['2026-06-15', { focus: 'hybrid' }, { focus: 'boulder' }],                // or with them
    ['2026-06-08', { focus: 'hybrid', cycleWeeks: 12 }, { focus: 'hybrid', cycleWeeks: 14 }] // the retest becomes an ordinary Monday
  ];
  for (const [iso, from, to] of changes) onDay(iso, { days: { [iso]: { belayer: true } } }, root => {
    const cards = () => [...root.querySelectorAll('[data-ex]')].map(card => card.dataset.fold);
    const shown = i => { const el = root.querySelector(`#ex-${i}-rpe`); return !el || el.hasAttribute('data-default') ? '' : el.value; };
    change(from);
    renderToday(root);
    const was = cards();
    was.forEach((name, i) => { type(root, `[data-ex-notes="${i}"]`, name); if (root.querySelector(`#ex-${i}-rpe`)) type(root, `#ex-${i}-rpe`, 5 + i / 2); });
    const logged = Object.fromEntries(Storage.getDay(iso).exercises.map(ex => [ex.name, ex.actual.rpe]));
    assertEq(Object.keys(logged), was, 'fixture');

    change(to);
    for (const when of ['before a save', 'after it']) {
      renderToday(root);
      const now = cards(), note = root.querySelector('[data-other-session]')?.textContent ?? '';
      assert(String(now) !== String(was), `fixture: ${now}`);
      now.forEach((name, i) => assertEq([shown(i), root.querySelector(`[data-ex-notes="${i}"]`).value], [String(logged[name] ?? ''), was.includes(name) ? name : ''], `${name}, ${when}, ${iso}`));
      for (const name of was) assertEq(note.includes(name), !now.includes(name), `${name}, ${when}: "${note}"`);
      type(root, '#sessionNotes', 'ok');
    }
    change(from);
    renderToday(root);
    was.forEach((name, i) => assertEq(shown(i), String(logged[name] ?? ''), `${name} is back with the old plan`));
    assert(!root.querySelector('[data-other-session]'));
  });

  onDay('2026-05-08', { days: { '2026-05-08': { sessionId: 'thu-projecting-base', status: 'partial', exercises: [{ name: 'Projecting (mid-grade)', kind: 'boulder', actual: { sets: 5 } }] } } }, root => {
    assert(!root.querySelector('[data-ex]'), 'fixture: a rest day now');
    assert(/Projecting \(mid-grade\)/.test(root.querySelector('[data-other-session]').textContent), 'it says so as well');
  });
});

test('[ADR-0031] a completed day keeps the loads that it showed, because those count as done', () => {
  const MON = '2026-06-15';
  onDay(MON, {}, root => {
    const draw = maxHang20mm => { Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm, pullup1RM: 30 }); renderToday(root); };
    const kg = () => root.querySelector('#ex-0-kg').value, reasons = () => root.querySelector('[data-ex="0"] [data-load-reason]').textContent;
    draw(24);
    const was = kg(), why = reasons();
    root.querySelector('#markCompleted').click();
    draw(24);
    assertEq([kg(), reasons()], [was, why], 'the same page');
    draw(40);
    assertEq([kg(), Storage.getDay(MON).exercises[0].suggestedKg], [was, +was], 'a new max says nothing about what was done');
    assert(reasons().includes(`Why ${was} kg?`) && /when you completed the day/.test(reasons()) && !/midpoint/.test(reasons()), reasons());
    root.querySelector('#markPartial').click();
    draw(40);
    assert(+kg() > +was, 'not completed any more: the loads of now');
  });
});

test('[IB-153] a day stays the session that was done on it, whatever is saved there after the plan changed', () => {
  const change = settings => Storage.setPlanSettings(Storage.activeId(), settings);
  const tap = (root, sel) => root.querySelector(sel).click();
  const later = {
    'a note': root => type(root, '#sessionNotes', 'Felt easy'),
    'how it felt': root => tap(root, '[data-pill="sessionFeel"][data-val="4"]'),
    'a warm-up tick': root => tap(root, '[data-warmup="0"]'),
    'a cool-down tick': root => tap(root, '[data-cooldown="0"]'),
    'a check-in': root => tap(root, '[data-pill="sleep"][data-val="2"]'),
    'pain': root => tap(root, '[data-pain-pill][data-val="2"]')
  };
  const done = iso => { const { sessionId, label, phase, week, isDeload, exercises } = Storage.getDay(iso); return { sessionId, label, phase, week, isDeload, exercises }; };
  // 16 weeks have this Monday in Base, 12 weeks in Build.
  const onChanged = (iso, act, fn) => onDay(iso, {}, root => {
    change({ cycleWeeks: 16 });
    renderToday(root);
    act(root);
    const was = structuredClone(done(iso));
    change({ cycleWeeks: 12 });
    renderToday(root);
    fn(root, was);
  });
  const complete = root => tap(root, '#markCompleted'), hang = root => type(root, '#ex-1-rpe', '8.5');

  for (const [name, act] of Object.entries({ complete, hang })) for (const [what, save] of Object.entries(later)) {
    onChanged('2026-06-15', act, (root, was) => {
      assertEq([was.sessionId, was.phase], ['mon-hangboard-base', 'base'], 'fixture');
      assert(!root.querySelector('[data-fold="Max hangs (intro)"]'), 'fixture: the page has another session now');
      save(root);
      assertEq(done('2026-06-15'), was, `${name}, then ${what}`);
      renderToday(root);
      assert(/Max hangs \(intro\)/.test(root.querySelector('[data-other-session]').textContent), `${name}, then ${what}: the page says what was done`);
    });
  }

  onChanged('2026-06-15', complete, (root, was) => {
    const names = [...root.querySelectorAll('[data-ex]')].map(card => card.dataset.fold), both = names.findIndex(name => was.exercises.some(ex => ex.name === name) && root.querySelector(`#ex-${names.indexOf(name)}-rpe`));
    const added = names.findIndex((name, i) => !was.exercises.some(ex => ex.name === name) && root.querySelector(`#ex-${i}-rpe`));
    assert(both >= 0 && added >= 0, 'fixture');
    type(root, `#ex-${both}-rpe`, '8');
    type(root, `[data-ex-notes="${added}"]`, 'One more set');
    const now = done('2026-06-15');
    assertEq(now.exercises.map(ex => ex.name), [...was.exercises.map(ex => ex.name), names[added]], 'a result changes its own exercise, or adds it');
    assertEq(now.exercises.filter(ex => hasEntry(ex)).map(ex => [ex.name, ex.actual.rpe ?? ex.notes]), [[names[both], 8], [names[added], 'One more set']]);
    assertEq([now.sessionId, now.label, now.week], [was.sessionId, was.label, was.week]);
  });

  onChanged('2026-06-15', complete, (root, was) => {
    tap(root, '#markPartial');
    assertEq(done('2026-06-15'), was, 'taken back');
    complete(root);
    assertEq([done('2026-06-15').sessionId, done('2026-06-15').phase], ['mon-hangboard-build', 'build'], 'completed again: what the page shows now');
    assert(!root.querySelector('[data-other-session]'));
  });

  onChanged('2026-06-15', later['a check-in'], (root, was) => {
    assertEq(was.sessionId, 'mon-hangboard-base', 'fixture');
    later['a note'](root);
    assertEq(done('2026-06-15').sessionId, 'mon-hangboard-build', 'nothing was done yet, so the day has the session of the page');
  });

  onChanged('2026-06-15', hang, root => {
    complete(root);
    assertEq([done('2026-06-15').sessionId, done('2026-06-15').exercises.at(-1).name], ['mon-hangboard-build', 'Max hangs (intro)'], 'completed: what the page shows, and what was logged before');
  });

  onChanged('2026-06-15', hang, root => {
    type(root, '#ex-0-rpe', '9');
    assertEq([done('2026-06-15').sessionId, done('2026-06-15').phase], ['mon-hangboard-build', 'build'], 'a result on this page: the day has its session');
    assert(done('2026-06-15').exercises.some(ex => ex.name === 'Max hangs (intro)' && ex.actual.rpe === 8.5), 'and still the other one');
  });

  // What was off was not done, and an exercise that this session had once is not from another one.
  const stored = [{ name: 'Max 10s hang on 20mm edge', kind: 'switched-off', actual: {} }, ...[1, 2, 3, 4, 5, 6, 7].map(i => ({ name: `Old one ${i}`, kind: 'mobility', actual: {} }))];
  for (const [sessionId, note] of [['mon-retest', /: Old one 1, Old one 2/], ['mon-hangboard-build', null]]) {
    onDay('2026-06-15', { days: { '2026-06-15': { sessionId, status: 'completed', exercises: stored } } }, root => {
      const text = root.querySelector('[data-other-session]')?.textContent;
      assert(note ? note.test(text) : text === undefined, `${sessionId}: ${text}`);
    });
  }

  // A result that only the session on the page has: that one was done, and the next loads go by it.
  const names = root => [...root.querySelectorAll('[data-ex]')].map(card => card.dataset.fold);
  for (const withNumbers of [false, true]) onDay('2026-06-15', {}, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 24, pullup1RM: 30 });
    renderToday(root);
    if (withNumbers) type(root, '#ex-0-kg', '14');
    complete(root);
    change({ cycleWeeks: 16 });
    renderToday(root);
    const i = names(root).indexOf('Max hangs (intro)');
    type(root, `#ex-${names(root).indexOf('Weighted pull-ups')}-rpe`, '8');
    type(root, '[data-ex-notes="0"]', 'cold');
    assertEq(done('2026-06-15').sessionId, 'mon-hangboard-build', 'what both sessions have, or a note, changes nothing');
    type(root, `#ex-${i}-kg`, '6');
    type(root, `#ex-${i}-rpe`, '10');
    const { sessionId, phase, exercises } = done('2026-06-15');
    assertEq([sessionId, phase, Storage.getDay('2026-06-15').status], ['mon-hangboard-base', 'base', 'completed']);
    assertEq(exercises.filter(ex => hasEntry(ex)).map(ex => ex.name), ['7/3 Repeaters', 'Max hangs (intro)', 'Weighted pull-ups', ...(withNumbers ? ['Max-Weight 10s'] : [])]);
    setSelectedDate('2026-06-22');
    renderToday(root);
    assert(+root.querySelector(`#ex-${i}-kg`).value < 6, `6 kg was too hard: ${root.querySelector(`#ex-${i}-kg`).value}`);
  });

  // On a day that was not completed, any entry on an exercise does that.
  onChanged('2026-06-15', hang, root => {
    type(root, `#ex-${names(root).indexOf('Weighted pull-ups')}-rpe`, '8');
    type(root, '[data-ex-notes="0"]', 'cold');
    assertEq([done('2026-06-15').sessionId, done('2026-06-15').exercises.filter(ex => hasEntry(ex)).map(ex => ex.name)], ['mon-hangboard-build', ['Max-Weight 10s', 'Weighted pull-ups', 'Max hangs (intro)']]);
  });

  // The version of July listed the planned exercises on a light day. An entry there now is the light day's own.
  const listed = ['Max-Weight 10s', 'Weighted pull-ups', 'Core'].map(name => ({ name, kind: 'pullup', prescribed: '', actual: {}, notes: '' }));
  onDay('2026-06-15', { days: { '2026-06-15': { sessionId: 'readiness-rest-swap', acceptedReadinessSwap: true, readiness: { sleep: 1, soreness: 1, fatigue: 1 }, status: 'completed', exercises: listed } } }, root => {
    const drill = root.querySelector('[data-drill-pill]'), card = drill.closest('[data-ex]');
    drill.click();
    assertEq(done('2026-06-15').exercises.filter(ex => hasEntry(ex)).map(ex => ex.name), [card.dataset.fold]);
  });

  onDay('2026-05-07', {}, root => {
    complete(root);
    const was = structuredClone(done('2026-05-07'));
    change({ anchorMode: 'compDate', startDate: null, compDate: '2026-05-08', cycleWeeks: 12 });
    renderToday(root);
    tap(root, '[data-rest-check="0"]');
    assertEq([done('2026-05-07'), Storage.getDay('2026-05-07').status, Storage.getDay('2026-05-07').recovery], [was, 'completed', { 0: true }], 'a rest day now');
  });
});

test('[IB-153] Today: hangs logged before an answer about the belayer stay hangs, and any entry gives the day its session again', () => {
  const THU = '2026-06-18';
  for (const [what, act] of Object.entries({
    'how it felt': root => root.querySelector('[data-pill="sessionFeel"][data-val="4"]').click(),
    'a check-in': root => root.querySelector('[data-pill="sleep"][data-val="4"]').click(),
    'a tick': root => root.querySelector('[data-warmup="0"]').click(),
    'nothing else': null
  })) onDay(THU, {}, root => {
    type(root, '#ex-0-reps', '3');
    root.querySelector('[data-belayer="yes"]').click();
    assertEq(Storage.getDay(THU).sessionId, null, 'fixture: the answer clears it');
    act?.(root);
    assert(!act || (Storage.getDay(THU).sessionId === 'thu-lead-redpoint' && Storage.getDay(THU).label.startsWith(title(root))), `${what}: ${Storage.getDay(THU).sessionId}`);
    // Another plan: its first exercise must not take over the hangs.
    Storage.setPlanSettings(Storage.activeId(), { cycleWeeks: 8 });
    renderToday(root);
    const first = root.querySelector('[data-ex="0"]').dataset.fold;
    assert(first !== 'Thursday max hangs', `fixture: ${first}`);
    type(root, '#ex-0-reps', '5');
    assertEq(Storage.getDay(THU).exercises.filter(ex => hasEntry(ex)).map(ex => [ex.name, ex.actual.reps]), [[first, 5], ['Thursday max hangs', 3]], what);
  });
});

test('[IB-230] Today opens at the exercise that is next, so a reload between two of them does not start over', () => {
  // By tap and by typing, then the page as it opens again.
  const opensAt = (iso, fields, status) => {
    let at;
    onDay(iso, {}, root => {
      for (const [id, value] of Object.entries(fields)) if (value === true) root.querySelector(id).click(); else type(root, id, value);
      if (status) root.querySelector(status).click();
      renderToday(root);
      at = [...root.querySelectorAll('.acc[data-ex]')].filter(card => card.open).map(card => +card.dataset.ex);
    });
    return at;
  };
  const monday = '2026-05-18'; // repeaters, max hangs, pull-ups, core, press and shoulder block
  assertEq(opensAt(monday, {}), [0]);
  assertEq(opensAt(monday, { '#ex-0-kg': '4', '#ex-0-reps': '6' }), [0], 'the effort comes last: these sets are still going on');
  assertEq(opensAt(monday, { '#ex-0-rpe': '8' }), [1]);
  assertEq(opensAt(monday, { '#ex-0-rpe': '8', '#ex-1-rpe': '8' }), [2]);
  assertEq(opensAt(monday, { '#ex-1-rpe': '8' }), [2], 'whoever leaves one out goes on from the last');
  assertEq(opensAt(monday, { '#ex-2-rpe': '8' }), [3], 'core and the block have no fields, and are still to do');
  assertEq(opensAt(monday, { '#ex-1-rpe': '8' }, '#markCompleted'), [0], 'a finished day opens at its beginning');
  const saturday = '2026-06-20'; // triples, and easy climbing to tick off
  assertEq(opensAt(saturday, { '#ex-0-rpe': '8' }), [1]);
  assertEq(opensAt(saturday, { '#ex-0-rpe': '8', '[data-optional-done="1"]': true }), [0], 'nothing left');
  assertEq(opensAt('2026-05-19', {}), [0], 'a light Tuesday has nothing to finish');
  // Of a max test the load is all there is to enter. Saving it completes the day of the retest after a goal, with a pull-up to come.
  assertEq(opensAt('2026-05-04', { '#ex-0-kg': '22' }), [1], 'the tests that open a cycle');
  assertEq(opensAt('2026-07-27', { '#ex-0-kg': '22' }), [1]);
  assertEq(opensAt('2026-07-27', { '#ex-0-kg': '22', '[data-retest-benchmark]': true }), [1]);
  // A check-in redraws the page and keeps what is open. If it brings another session, its cards are new.
  onDay('2026-05-04', {}, root => {
    const cards = () => [...root.querySelectorAll('.acc[data-ex]')].map(card => [card.dataset.fold, card.open]), [test] = cards();
    root.querySelector('button[data-pain-pill][data-val="4"]').click();
    const [first, ...others] = cards();
    assertEq([test[1], first[0] !== test[0], first[1], others.some(card => card[1])], [true, true, true, false], 'instead of the max test, which is off with pain');
  });
});

test('[IB-230] a card that is switched off is not the one that opens', () => {
  const opens = (iso, focus, fields = {}) => {
    let open;
    onDay(iso, { focus }, root => {
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 24, pullup1RM: 30, fingerTweak: { armedAt: '2026-06-01', ceilingPct: 0.85, lastRampIso: '2026-06-01', redFlagsAckAt: '2026-06-01' } });
      renderToday(root);
      for (const [id, value] of Object.entries(fields)) type(root, id, value);
      renderToday(root);
      open = [...root.querySelectorAll('.acc[data-ex]')].filter(card => card.open).map(card => card.querySelector('.acc-title').textContent);
    });
    return open;
  };
  assertEq(opens('2026-06-08', 'hybrid'), ['1RM weighted pull-up'], 'the hang test before it is off');
  assertEq(opens('2026-07-09', 'boulder', { '#ex-0-rpe': '9' }), ['Limit boulders'], 'only the campus board is left, and that is off');
});

test('[IB-230] the line on a closed card says what was logged, and with a tick that the exercise is finished', () => {
  onDay('2026-06-15', {}, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 24, pullup1RM: 30 });
    renderToday(root);
    const line = i => root.querySelector(`[data-ex="${i}"] .acc-sub`).textContent, planned = line(0);
    const typed = (...fields) => {
      for (const [id, value] of fields) type(root, id, value);
      const now = line(0);
      renderToday(root);
      assertEq(line(0), now, 'at once, and when the page is opened again');
      return now;
    };
    assert(/^2×4 · [\d.]+ kg suggested · RPE 8–9$/.test(planned), planned);
    assertEq(typed(['#ex-0-kg', '9']), '2×4 · 9 kg · RPE 8–9', 'the sets still go on');
    assertEq(typed(['#ex-0-reps', '3'], ['#ex-0-rpe', '8.5']), '✓ 2×3 · 9 kg · RPE 8.5');
    assertEq(typed(['#ex-0-sets', '0']), '✓ 0×3 · 9 kg · RPE 8.5', 'and not the text of the plan');
    assertEq(typed(['#ex-0-sets', '2'], ['#ex-0-reps', '0']), '✓ 2×0 · 9 kg · RPE 8.5');
    assertEq(typed(['#ex-0-kg', ''], ['#ex-0-sets', ''], ['#ex-0-reps', ''], ['#ex-0-rpe', '']), planned, 'taken back');
  });
  onDay('2026-06-20', {}, root => {
    const line = () => root.querySelector('[data-ex="1"] .acc-sub').textContent, planned = line(), tick = root.querySelector('[data-optional-done="1"]');
    tick.click();
    assertEq(line(), `✓ ${planned}`);
    tick.click();
    assertEq(line(), planned);
  });
});

test('[IB-154] Today: a session that is only marked completed is no time off, with a note or without', () => {
  const last = { sessionId: 'mon-hangboard-build', phase: 'build', status: 'completed', exercises: [{ name: 'Max-Weight 10s', kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 11, sets: 2, reps: 4, rpe: 8.5 } }] };
  onDay('2026-06-22', { days: { '2026-06-15': last } }, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 24, pullup1RM: 30 });
    const kgOn = iso => { setSelectedDate(iso); renderToday(root); return root.querySelector('#ex-0-kg').value; }, shown = kgOn('2026-06-22');
    assert(+shown > 11, `fixture: a step up from 11, ${shown}`);
    root.querySelector('#markCompleted').click();
    assertEq(Storage.getDay('2026-06-22').exercises.map(ex => ex.suggestedKg ?? null).slice(0, 3), [+shown, +root.querySelector('#ex-1-kg').value, null]);
    assertEq(kgOn('2026-06-29'), shown);
    assert(!/session that counts/.test(root.querySelector('[data-ex="0"]').textContent), 'and "Why … kg?" speaks of no time off');
    for (const field of ['[data-ex-notes="0"]', '#sessionNotes']) {
      const note = text => {
        setSelectedDate('2026-06-22');
        renderToday(root);
        Object.assign(root.querySelector(`textarea${field}`), { value: text }).dispatchEvent(new Event('change', { bubbles: true }));
      };
      note('Good session');
      assertEq(kgOn('2026-06-29'), shown, field);
      note(' \n');
      const { sessionNotes, exercises } = Storage.getDay('2026-06-22');
      assertEq([sessionNotes || '', exercises[0].notes || ''], ['', ''], 'spaces alone are no note');
    }
  });
});

// ─── IB-167 to IB-169: what a hang card says about the load ───────────────

// The rows of a card, such as { Rest: '3 min', Load: '8.5–13 kg' }.
const cardRows = (root, i = 0) => Object.fromEntries([...root.querySelectorAll(`[data-ex="${i}"] .rx-row`)].map(row => [...row.children].map(el => el.textContent.trim())));
// Today's first card in a 14-week plan, whose Build begins on 2026-06-22.
function firstCard(iso, { days = {}, today = {}, benchmarks = {} }, read) {
  let shown;
  onDay(iso, { days: { ...days, [iso]: today } }, root => {
    Storage.setPlanSettings(Storage.getActivePlan().id, { cycleWeeks: 14 });
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 40, ...benchmarks });
    renderToday(root);
    shown = read(root);
  });
  return shown;
}
const hung = (kg, more = {}) => ({ sessionId: 'mon-hangboard-build', phase: 'build', status: 'completed', exercises: [{ name: 'Max-Weight 10s', kind: 'hangboard', actual: { kg, sets: 2, reps: 4, rpe: 8.5 } }], ...more });

test('[IB-167] a hang card invites more load only on a day whose load may rise', () => {
  const load = (iso, more) => firstCard(iso, more, root => {
    const rows = cardRows(root);
    return [rows.Load ?? null, /2–5 kg/.test(Object.values(rows).join(' '))];
  });
  const MONDAY = '2026-06-29', days = { '2026-06-22': hung(11) }, pain = value => ({ readiness: { pain: { value } } });
  assertEq(load(MONDAY, { days }), ['+8.5–13 kg', true], 'an ordinary Monday');
  assertEq(load('2026-07-02', {}), ['+8.5–13 kg', true], 'and a Thursday');
  assertEq(load(MONDAY, { days, today: { readiness: { sleep: 5, soreness: 5, fatigue: 5 } } }), ['+8.5–13 kg', true], 'Push');
  const most = kg => [`up to ${kg} kg added`, false];
  for (const value of [4, 7]) assertEq(load(MONDAY, { days, today: pain(value) }), most(11), `pain ${value}`);
  assertEq(load('2026-07-02', { today: pain(4) }), most(11), 'a sore Thursday without a load to go on from');
  assertEq(load('2026-06-22', { days: { '2026-06-15': hung(6, { sessionId: 'mon-hangboard-base', phase: 'base', ...pain(4) }) } }), most(6), 'no answer since the pain');
  const flare = { ...days, '2026-06-25': pain(4) };
  assertEq(load(MONDAY, { days: flare }), most(11), 'nor within a phase');
  assertEq(load(MONDAY, { days: { ...flare, '2026-06-27': pain(1) } }), ['+8.5–13 kg', true], 'fine again');
  assertEq(load(MONDAY, { days, today: { readiness: { sleep: 2, soreness: 3, fatigue: 3 } } }), most(9), 'Lighter');
  assertEq(load('2026-07-06', { days: { '2026-06-15': hung(11) } }), most(9), 'the first one after a break');
  const inBase = kg => hung(kg, { sessionId: 'mon-hangboard-base', phase: 'base' });
  assertEq(load('2026-06-22', { days: { '2026-05-25': inBase(6), '2026-06-15': inBase(4.5) } }), most(6.5), 'and the next one, a step above it');
  assertEq(load('2026-07-13', { days: { '2026-07-06': hung(11) } }), most(11), 'a recovery week');
  assertEq(load(MONDAY, { days, today: { readiness: { sleep: 1, soreness: 1, fatigue: 1 } } }), [null, false], 'asked to rest');
});

test('[IB-168] a hang card names the edge, the sets in all, and bodyweight where nothing is added', () => {
  const rows = (iso, i = 0, more = {}) => firstCard(iso, more, root => cardRows(root, i));
  const [repeaters, intro] = [0, 1].map(i => rows('2026-05-18', i));
  assertEq([repeaters.Work, repeaters.Sets, repeaters.Load], ['7s × 6 reps, 20mm edge', '2 sets per grip (half-crimp + open-crimp)', 'bodyweight']);
  // Read like the repeaters above it, "2 sets" was twice as many near-max hangs.
  assertEq([intro.Work, intro.Sets], ['10s, 20mm edge', '3 hangs × 2 sets in all — low-end load, crisp form']);
  assertEq(rows('2026-06-22')['Between sets'], "More than 3s left: add 2–5 kg. Nothing left: take 2–5 kg off. Log the first set's load.");
  assertEq(rows('2026-05-25').Sets, '2 sets per grip (half-crimp + open-crimp) · Deload: 1 instead of 2');
  assertEq(rows('2026-07-13').Sets, '4 hangs × 2 sets in all — leave 1–2s in reserve · Deload: 1 instead of 2');
  // A sore finger may well stay on something bigger, as the guide says.
  const inReturn = iso => rows(iso, 0, { benchmarks: { fingerTweak: { armedAt: '2026-05-18', ceilingPct: 0.7 } } });
  assertEq(['2026-05-18', '2026-05-25'].map(inReturn).map(({ Work, Sets, Load }) => [Work, Sets, Load]), [4, 2].map(sets => ['7s × 6 reps, 20mm edge or bigger', `${sets} sets, all open-hand`, 'bodyweight with 7 kg off']));
});

test('[IB-234] the repeaters say "per grip" wherever their sets are counted: 2×6 are four sets in all', () => {
  const card = (i, more = {}) => firstCard('2026-05-18', more, root => ['.acc-sub', `[for="ex-${i}-sets"]`].map(sel => root.querySelector(`[data-ex="${i}"] ${sel}`).textContent));
  assertEq(card(0), ['2×6 per grip · 7s × 6 reps, 20mm edge · RPE 7.5–8.5', 'Sets per grip']);
  const [title, label] = card(1);
  assertEq([/^2×3 · /.test(title), label], [true, 'Sets'], `the max hangs beside them: ${title}`);
  // A finger-tweak return does the sets of both grips with one.
  assertEq(card(0, { benchmarks: { fingerTweak: { armedAt: '2026-05-18', ceilingPct: 0.7 } } }), ['4×6 · 7s × 6 reps, 20mm edge or bigger · RPE 7.5–8.5', 'Sets']);
});

test('[IB-168] every hang of the plan names its edge, and its text counts what its fields do', () => {
  const seen = new Set();
  for (const focus of ['boulder', 'sport', 'hybrid']) for (let d = 0; d < 98; d++) {
    const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 14 };
    const { exercises = [], deload } = Program.build({ focus, settings, days: {} }, addIsoDays('2026-05-04', d), { bodyweight: 70, maxHang20mm: 20, pullup1RM: 40 });
    for (const ex of exercises.filter(({ kind }) => kind === 'hangboard')) {
      const [, hangs, sets] = /^(?:2–)?(\d) hangs × (\d)(?:–\d)? sets? in all/.exec(ex.sets) ?? [];
      assert(/, 20mm edge$/.test(ex.hang) && (hangs || /per grip/.test(ex.sets)), `${ex.name}: ${ex.hang} · ${ex.sets}`);
      if (hangs && !deload) assertEq([+hangs, +sets], [ex.prescribedReps, ex.prescribedSets], ex.name);
      seen.add(ex.name);
    }
  }
  assertEq(seen.size, 7, [...seen].join(', '));
});

test('[IB-236] a load outside the range of its phase stands beside that range, not under it', () => {
  const card = (kg, benchmarks) => firstCard('2026-06-29', { days: { '2026-06-22': hung(kg) }, benchmarks }, root => [root.querySelector('[data-ex="0"] .acc-sub').textContent.split(' · ')[1], cardRows(root).Load]);
  assertEq(card(4), ['6 kg suggested', '+6 kg today (usual in this phase: +8.5–13 kg)'], 'on the way up');
  assertEq(card(6.5), ['8.5 kg suggested', '+8.5–13 kg'], 'arrived');
  assertEq(card(16), ['16 kg suggested', '+16 kg today (usual in this phase: +8.5–13 kg)'], 'past it');
  assertEq(card(-14, { bodyweight: 80, maxHang20mm: 2 }), ['12.5 kg of assistance suggested', '12.5 kg of assistance today (usual in this phase: 4.5–8.5 kg of assistance)']);
});

test('[IB-236] in a finger-tweak return today\'s load stands beside the cap, under the range as well as within it', () => {
  const load = (ceilingPct, kg, rpe) => firstCard('2026-06-29', {
    days: { '2026-06-22': hung(kg, { exercises: [{ name: 'Max-Weight 10s', kind: 'hangboard', actual: { kg, sets: 2, reps: 4, rpe } }] }) },
    benchmarks: { fingerTweak: { armedAt: '2026-06-01', ceilingPct, lastRampIso: '2026-06-29', redFlagsAckAt: '2026-06-01' } }
  }, root => cardRows(root).Load);
  assertEq(load(.85, 6, 9.5), '+4 kg today (cap of your return: up to 6.5 kg added)', 'too hard last week, and the cap is under the range of Build');
  assertEq(load(.89, 8.5, 9.5), '+6.5 kg today (cap of your return: up to 10 kg added)', 'the same with a cap within the range, which goes up to 13');
  assertEq([load(.85, 6.5, 8.5), load(.89, 8.5, 8.5)], ['up to 6.5 kg added', 'up to 10 kg added'], 'on target, where the return allows one step a week (ADR-0031)');
});

test('[IB-169] a load below zero reads as assistance wherever a card names it', () => {
  const card = (bodyweight, maxHang20mm, more = {}) => firstCard('2026-06-22', { ...more, benchmarks: { bodyweight, maxHang20mm } }, root => {
    const el = root.querySelector('[data-ex="0"]'), [title, why, reasons, label] = ['.acc-sub', '[data-load-reason] summary', '[data-load-reason] ul', '[for="ex-0-kg"]'].map(what => el.querySelector(what).textContent);
    assert(!/-\d/.test(reasons.replace(/ADR-\d+/g, '')), reasons);
    return [title.split(' · ')[1], cardRows(root).Load, why, label, el.querySelector('#ex-0-kg').value];
  });
  // 87–92% of 90 kg with 70 kg of bodyweight, and of 82 kg with 80 kg.
  assertEq(card(70, 20), ['11 kg suggested', '+8.5–13 kg', 'Why 11 kg?', 'Added load · kg', '11']);
  assertEq(card(80, 2), ['6.5 kg of assistance suggested', '4.5–8.5 kg of assistance', 'Why 6.5 kg of assistance?', 'Load · kg (− = assistance)', '-6.5']);
  assertEq(card(80, 2, { today: { readiness: { pain: { value: 4 } } } })[1], 'at least 6.5 kg of assistance', 'sore');
  assertEq(card(80, 10)[1], '1.5 kg of assistance to +3 kg');
  assertEq(card(80, 2, { days: { '2026-06-15': hung(-9) } })[0], '7 kg of assistance suggested', 'a step up from 9');
  // Hangs without a load of their own can't be done at bodyweight either.
  const repeaters = maxHang20mm => firstCard('2026-05-18', { benchmarks: { maxHang20mm } }, root => cardRows(root).Load);
  assertEq([20, 0, null, -2].map(repeaters), ['bodyweight', 'bodyweight', 'bodyweight', 'with assistance']);
  // The field takes a minus where help is suggested, and where it is what was logged.
  const entered = kg => ({ ...hung(kg), exercises: hung(kg).exercises.map(ex => ({ ...ex, actual: { kg } })) });
  const logged = (maxHang20mm, kg) => firstCard('2026-06-22', { today: entered(kg), benchmarks: { bodyweight: 80, maxHang20mm } }, root => ['[for="ex-0-kg"]', '[data-suggest-btn]'].map(what => root.querySelector(what).textContent));
  assertEq(logged(2, 1), ['Load · kg (− = assistance)', 'Suggested: 6.5 kg of assistance → tap to use']);
  assertEq(logged(10, -3), ['Load · kg (− = assistance)', 'Suggested: 1 kg → tap to use']);
  // And with a max below zero in every field for that lift: 8 typed as help was stored as 8 kg more (IB-195).
  const label = (iso, benchmarks) => firstCard(iso, { benchmarks }, root => root.querySelector('[for="ex-0-kg"]').textContent), [plain, signed] = ['Added load · kg', 'Load · kg (− = assistance)'];
  assertEq([20, 0, null, -2].map(maxHang20mm => label('2026-05-18', { maxHang20mm })), [plain, plain, plain, signed], 'hangs without a load of their own');
  assertEq([20, -2].map(maxHang20mm => label('2026-06-08', { maxHang20mm })), [plain, signed], 'the max test');
  const inReturn = { bodyweight: 70, maxHang20mm: 5, fingerTweak: { armedAt: '2026-05-11', ceilingPct: 0.85, lastRampIso: '2026-05-11' } };
  assertEq(label('2026-05-18', inReturn), signed, 'a return that takes weight off');
});

// ─── IB-091 / ADR-0028: comp day and the days around it ───────────────────

// Opens Today on `iso` with a 12-week plan worked back from `compDate`.
function onCompPlan(compDate, iso, { days = {}, peakType = 'comp' } = {}, fn) {
  onDay(iso, { days }, root => {
    Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'compDate', startDate: null, compDate, peakType });
    renderToday(root);
    fn(root);
  });
}
const POOR = { readiness: { sleep: 1, soreness: 1, fatigue: 1 } };

test('[IB-091] Today: comp day has nothing to train, swap or answer, and the cycle is not complete yet', () => {
  for (const comp of ['2026-07-20', '2026-07-22', '2026-07-23', '2026-07-25', '2026-07-26']) {
    onCompPlan(comp, comp, { days: { [comp]: POOR } }, root => {
      assertEq(title(root), 'Comp day', comp);
      const text = root.textContent;
      assert(/No training today/.test(text), 'the page says so');
      assert(!/tap to open/.test(text) && !root.querySelector('[data-ex]'), `${comp}: an empty list of exercises`);
      for (const sel of ['[data-cycle-complete]', '[data-post-goal-retest]', '[data-readiness-swap-accept]', '[data-belayer-box]']) {
        assert(!root.querySelector(sel), `${comp}: ${sel} has no place on comp day`);
      }
      assert(/Week 12 · Taper/.test(text), text.slice(0, 200));
      assert(!root.querySelector('[class*="badge focus-"]'), `${comp}: the plan can't know if it is a boulder or a sport comp`);
    });
  }
  onCompPlan('2026-07-25', '2026-07-25', { peakType: 'trip' }, root => assertEq(title(root), 'Goal day'));
});

test('[IB-091] Today: how the comp went can be noted, and the day shows as done', () => {
  onCompPlan('2026-07-25', '2026-07-25', {}, root => {
    const notes = root.querySelector('#sessionNotes');
    notes.value = 'Fourth, two flashes';
    notes.dispatchEvent(new Event('change', { bubbles: true }));
    root.querySelector('#markCompleted').click();
    const day = Storage.getDay('2026-07-25');
    assertEq([day.sessionId, day.label, day.status, day.sessionNotes, day.exercises], ['goal-day', 'Comp day', 'completed', 'Fourth, two flashes', []]);
    renderToday(root);
    assertEq(root.querySelector('#sessionNotes').value, 'Fourth, two flashes');
    assert(/✓ Completed/.test(root.querySelector('#markCompleted').textContent));
  });
});

// Four weeks of check-ins up to `iso`, the last week's much lower: the trend warning, which
// offers to cut the coming week.
const tiredUpTo = iso => Object.fromEntries(Array.from({ length: 28 }, (_, i) => {
  const v = i < 7 ? 2 : 4;
  return [addIsoDays(iso, -i), { readiness: { sleep: v, soreness: v, fatigue: v } }];
}));

test('[IB-091] Today: on comp day only the pain advice can warn, and the last light day has no swap to offer', () => {
  const comp = '2026-07-25', sore = tiredUpTo(comp);
  sore[comp] = { readiness: { ...sore[comp].readiness, pain: { value: 7, settledByMorning: false } } };
  const banners = root => [...root.querySelectorAll('[data-signal-banner]')].map(b => b.dataset.signalBanner);
  onCompPlan('2026-08-01', comp, { days: sore }, root => assertEq(banners(root), ['painCheckIn', 'readinessTrend'], 'fixture: a week before the comp'));
  onCompPlan(comp, comp, { days: sore }, root => assertEq(banners(root), ['painCheckIn']));
  onCompPlan(comp, comp, { days: tiredUpTo(comp) }, root => assertEq(banners(root), []));
  const after = addIsoDays(comp, 3);
  onCompPlan(comp, after, { days: tiredUpTo(after) }, root => {
    assert(root.querySelector('[data-post-goal-retest]'), 'fixture');
    assertEq(banners(root), [], 'nor on the retest after it');
  });

  // Comp on Monday: Thursday is the last session, Saturday is only a light day.
  for (const [iso, offered] of [['2026-07-16', true], ['2026-07-18', false]]) {
    onCompPlan('2026-07-20', iso, { days: { [iso]: POOR } }, root => assertEq(!!root.querySelector('[data-readiness-swap-accept]'), offered, iso));
  }
});

// A comp on Thursday to Saturday moved the plans that were running a week later. Results are
// matched to a session by position, so a day logged before that has to open as it was logged.
test('[IB-091] Today: a day logged before its plan moved opens as it was logged, and a note leaves it alone', () => {
  const iso = '2026-06-08', lifts = [['Max-Weight 10s', 'hangboard', 14], ['Weighted pull-ups', 'pullup', 21]];
  const logged = { week: 7, phase: 'build', weekFlavor: 'boulder', isDeload: false, sessionId: 'mon-hangboard-build', status: 'partial',
    exercises: lifts.map(([name, kind, kg]) => ({ name, kind, actual: { kg, sets: 4, reps: 5, rpe: 8.5 } })) };
  onCompPlan('2026-07-25', iso, { days: { [iso]: logged } }, root => {
    assertEq(title(root), 'Hangboard + S&C');
    assert(/Week 7 · Build/.test(root.textContent), root.textContent.slice(0, 200));
    assert(!root.querySelector('[data-retest-benchmark]'), 'training loads are not a strength test to save');
    const notes = root.querySelector('#sessionNotes');
    notes.value = 'Skin was thin';
    notes.dispatchEvent(new Event('change', { bubbles: true }));
    const day = Storage.getDay(iso);
    assertEq([day.week, day.phase, day.sessionId, day.sessionNotes], [7, 'build', 'mon-hangboard-build', 'Skin was thin']);
    assertEq(day.exercises.slice(0, 2).map(e => [e.name, e.kind, e.actual.kg]), lifts);
  });
  onCompPlan('2026-07-25', iso, {}, root => assertEq(title(root), 'Re-test benchmarks', 'not logged, so it follows the new dates'));
});

// The plan used to end on a Sunday up to six days before the comp, and asked for a max test in
// the days after that. It still had a climb on the day before a comp on Monday.
test('[IB-091] Today: a test or a climb logged in the last days before the comp still opens there', () => {
  const monday = '2026-07-20';
  const tested = { week: null, phase: 'post-goal', isDeload: false, sessionId: 'post-goal-retest', status: 'partial',
    exercises: [{ name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 26 } }] };
  onCompPlan('2026-07-25', monday, { days: { [monday]: tested } }, root => {
    const card = root.querySelector('[data-post-goal-retest]');
    assertEq(card?.querySelector('#ex-0-kg')?.value, '26');
    assert(!/outside the/i.test(root.textContent) && !root.querySelector('[data-cycle-complete]'), 'the comp is still to come: ' + root.textContent.slice(0, 200));
    const note = card.querySelector('[data-ex-notes="0"]');
    note.value = 'Felt strong';
    note.dispatchEvent(new Event('change', { bubbles: true }));
    const day = Storage.getDay(monday), [hang] = day.exercises;
    assertEq([day.week, day.phase, day.sessionId, hang.name, hang.actual.kg, hang.notes], [null, 'post-goal', 'post-goal-retest', 'Max 10s hang on 20mm edge', 26, 'Felt strong']);
  });
  onCompPlan('2026-07-25', monday, {}, root => assertEq(title(root), 'Hangboard + S&C', 'not logged, so it is the taper week'));

  const sunday = '2026-07-19', climbed = { week: 12, phase: 'taper', sessionId: 'sun-optional', status: 'completed', exercises: [] };
  onCompPlan('2026-07-20', sunday, { days: { [sunday]: climbed } }, root => assert(/Optional/.test(title(root)), title(root)));
  onCompPlan('2026-07-20', sunday, {}, root => assert(/Full rest/.test(title(root)), title(root)));
});

test('[IB-091] Today: the cycle is complete from the day after the comp, counted up to the comp', () => {
  const hang = kg => ({ exercises: [{ kind: 'hangboard', name: 'Max hangs', actual: { kg } }] });
  const days = { '2026-07-13': hang(20), '2026-07-18': hang(25), '2026-07-23': hang(40) };
  onCompPlan('2026-07-22', '2026-07-23', { days }, root => {
    const card = root.querySelector('[data-cycle-complete]').textContent.replace(/\s+/g, ' ');
    assert(/Cycle end: 22 Jul 2026/.test(card), card);
    assert(/2 \/ 36/.test(card) && /Heaviest hang ?25 kg/.test(card), `the day after the comp doesn't count: ${card}`);
    assert(root.querySelector('[data-post-goal-retest]'), 'and the retest is on offer');
  });
  // IB-101: marked completed counts without numbers too, but the comp is no training session.
  const marked = { '2026-07-13': { status: 'completed', exercises: [] }, '2026-07-16': { status: 'partial', readiness: { sleep: 3 }, exercises: [] }, '2026-07-22': { status: 'completed', sessionId: 'goal-day', exercises: [] } };
  onCompPlan('2026-07-22', '2026-07-23', { days: marked }, root => {
    const card = root.querySelector('[data-cycle-complete]').textContent.replace(/\s+/g, ' ');
    assert(/ ?1 \/ 36/.test(card), card);
  });
  onCompPlan('2026-07-22', '2026-07-21', {}, root => {
    assert(/Full rest/.test(title(root)), title(root));
    assert(!root.querySelector('[data-cycle-complete]'), 'the comp is still to come');
  });
  // Without a comp date nothing changed: complete from the last Sunday.
  for (const [iso, complete] of [['2026-07-25', false], ['2026-07-26', true], ['2026-07-27', true]]) {
    onDay(iso, {}, root => assertEq(!!root.querySelector('[data-cycle-complete]'), complete, iso));
  }
});

test('[IB-177] Today: looking ahead past the end of a cycle that is still running celebrates nothing', () => {
  const page = (date, today) => {
    let shown;
    onDay(date, { today }, root => {
      shown = [/Cycle Complete/, /Retest after the plan/, /After your plan/, /has passed/].map(re => re.test(root.textContent));
    });
    return shown;
  };
  // The cycle ends on Sunday 26 July. [complete, retest, outside the cycle, passed]
  for (const [date, today, expected] of [
    ['2026-07-26', '2026-05-10', [false, false, false, false]],
    ['2026-07-27', '2026-05-10', [false, true, false, false]],
    ['2026-08-10', '2026-05-10', [false, false, true, false]],
    ['2026-07-27', '2026-07-27', [true, true, false, false]],
    ['2026-08-10', '2026-07-27', [true, false, false, false]],
    ['2026-07-24', '2026-07-27', [false, false, false, false]]
  ]) assertEq(page(date, today), expected, `${date}, seen on ${today}`);
});

test('[IB-216] Today: a day before or after the plan says so in words', () => {
  const card = (date, today) => {
    let shown;
    onDay(date, { today }, root => { shown = [...root.querySelectorAll('.card')].map(el => el.textContent.replace(/\s+/g, ' ').trim()).join(' | '); });
    return shown;
  };
  assertEq(card('2026-04-20', '2026-04-20'), 'Not started yet Your plan starts on Mon · 4 May. Change it in Profile');
  assertEq(card('2026-05-03', '2026-04-20'), 'Not started yet Your plan starts on Mon · 4 May. Change it in Profile');
  assertEq(card('2026-05-03', '2026-05-04'), 'Before your plan It started on Mon · 4 May. Change it in Profile', 'looking back');
  assertEq(card('2026-08-10', '2026-05-10'), 'After your plan It ends on Sun · 26 Jul. Change it in Profile', 'looking ahead');
});

test('[IB-183] Today: the short hang test of Build says why it is due and where its result goes, and the page offers no setting that is not there', () => {
  const line = benchmarks => {
    let text;
    onDay('2026-06-15', { today: '2026-06-15' }, root => {
      Storage.setGlobalBenchmarks(benchmarks);
      renderToday(root);
      text = [...root.querySelectorAll('[data-warmup]')].map(box => box.closest('label').textContent).find(step => /micro-retest/.test(step));
      assert(!/adjust it/.test(root.querySelector('[data-fold="readiness"]').textContent));
    });
    return text;
  };
  const none = line({ bodyweight: 70, maxHang20mm: null, pullup1RM: 30 }), old = line({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, history: [{ date: '2026-05-04', maxHang20mm: 20, pullup1RM: 30 }] });
  assert(/ — you have no saved max: enter the result in Profile$/.test(none), none);
  assert(/ — your last benchmark is 4\+ weeks old: enter the result in Profile$/.test(old), old);
});

// ─── IB-113: a day lasts until 4 a.m. ─────────────────────────────────────

const dateNav = root => root.querySelector('.date-nav-card').textContent.replace(/\s+/g, ' ').trim();
const MAXES = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 };

test('[IB-113] past midnight every tab still shows the evening\'s day, until 4 a.m.', () => {
  const draw = (render, iso, time) => withToday(iso, () => {
    const root = document.body.appendChild(document.createElement('div'));
    try { render(root); return root.innerHTML; } finally { root.remove(); }
  }, time);
  const evenings = [
    ['2026-05-04', {}, /Strength test/],
    ['2026-06-14', { '2026-06-13': { status: 'completed' } }, /Week 6/],  // a Sunday, and Build starts on Monday
    ['2026-06-15', { '2026-06-15': { readiness: { pain: { value: 8 } } } }, /Pain above the amber zone/],
    [BUILD_THU, {}, /Belayer today\?.*Extend plan/]
  ];
  for (const [iso, days, shown] of evenings) onDay(iso, { days }, root => {
    Storage.updatePlan(Storage.activeId(), { createdAt: '2026-05-04' });
    Storage.setGlobalBenchmarks(MAXES);
    renderToday(root);
    assert(shown.test(root.textContent.replace(/\s+/g, ' ')), `fixture: ${shown} on ${iso}: ${root.textContent.replace(/\s+/g, ' ')}`);
    for (const render of [renderToday, renderCalendar, renderLog, renderProfile]) {
      const evening = draw(render, iso, '23:50');
      assert(draw(render, addIsoDays(iso, 1), '03:59') === evening, `${render.name}, the night after ${iso}`);
      if (render === renderToday) assert(draw(render, addIsoDays(iso, 1), '04:00') !== evening, 'then it is the next day');
    }
  });
});

test('[IB-113] past midnight the calendar of the plan form still marks the evening\'s day', () => {
  onDay('2026-06-16', {}, root => withToday('2026-07-01', () => {
    renderProfile(root);
    root.querySelector('[data-action="edit"]').click();
    const marked = () => [...root.querySelectorAll('.dp-today')].map(cell => cell.textContent.trim());
    assertEq(marked().includes('1'), false, `1 July has not begun yet: ${marked()}`);
  }, '00:30'));
});

test('[IB-113] a tap past midnight, or on a page left open overnight, counts for the day on that page', () => {
  const retest = '2026-06-08', hang = { sessionId: 'mon-retest', exercises: [{ kind: 'test', actual: { kg: 25 } }] };
  for (const time of ['00:20', '08:00']) onDay(retest, { days: { [retest]: hang } }, root => {
    Storage.setGlobalBenchmarks(MAXES);
    renderToday(root);
    withToday('2026-06-09', () => {
      const pullup = root.querySelector('#ex-1-kg');
      pullup.value = '36';
      pullup.dispatchEvent(new Event('change'));
      root.querySelector('[data-retest-benchmark]').click();
      const { maxHang20mm, pullup1RM, history } = Storage.get().benchmarks;
      assertEq([maxHang20mm, pullup1RM, history.map(h => [h.date, h.maxHang20mm, h.pullup1RM])], [25, 36, [[retest, 25, 36]]], `the benchmarks at ${time}`);
      root.querySelector('#markCompleted').scrollIntoView();
      root.querySelector('#markCompleted').click();
      assertEq([Storage.getDay(retest).status, Storage.getDay('2026-06-09')], ['completed', null], `the status at ${time}`);
      assertEq(dateNav(root), time === '00:20' ? '‹ Mon · 8 Jun (Today) ›' : '‹ Tue · 9 Jun (Today) ›');
      if (time === '00:20') return assertEq(root.querySelector('#markCompleted').textContent, '✓ Completed');
      // In the morning the page moves on. The same button is Tuesday's now, so it must not be under the thumb.
      assertEq([window.scrollY, document.activeElement], [0, document.body]);
      assert(/Mon · 8 Jun/.test([...document.querySelectorAll('.toast')].pop()?.textContent), 'and it says where the tap went');
    }, time);
  });
  onDay(retest, {}, root => {
    withToday('2026-06-09', () => root.querySelector('[data-date-nav="-1"]').click());
    assert(/Sun · 7 Jun/.test(dateNav(root)), `the arrows count from the day on the page: ${dateNav(root)}`);
  });
});

test('[IB-113] a date that was chosen counts on that day only, also when the phone loads the page again', () => {
  const go = to => root => root.querySelector(`[data-date-nav="${to}"]`).click();
  const inCycle = iso => root => { renderCalendar(root); root.querySelector(`[data-date="${iso}"]`).click(); root.querySelector('[data-open-today]').click(); renderToday(root); };
  const ways = { 'Thu · 18 Jun': [[go(1), go('today')], [inCycle(BUILD_THU)]], 'Fri · 19 Jun': [[go(1)], [inCycle('2026-06-19')]] };
  for (const [shown, taps] of Object.entries(ways)) for (const way of taps) onDay(BUILD_THU, {}, root => {
    way.forEach(tap => tap(root));
    renderToday(root);
    assert(dateNav(root).includes(shown), `still there after a look at another tab: ${dateNav(root)}`);
    withToday(BUILD_SAT, () => { renderToday(root); assertEq(dateNav(root), '‹ Sat · 20 Jun (Today) ›', `${shown} was on Thursday`); });
  });
});

// ─── IB-260 to IB-269: the look of the page and of its cards ──────────────

test('[IB-260] a text beside a target names no amount in its unit, in any plan, and a target that was changed has no range', () => {
  const named = new Set(), ranges = { usual: 0, changed: 0 };
  for (const focus of ['boulder', 'sport', 'hybrid']) for (const peakType of ['comp', 'trip']) for (const cycleWeeks of [12, 24]) for (const belayer of [undefined, true]) {
    for (let day = 0; day < cycleWeeks * 7; day++) {
      const iso = addIsoDays('2026-05-04', day);
      const session = Program.build({ focus, settings: { startDate: '2026-05-04', cycleWeeks, peakType }, days: { [iso]: { belayer } } }, iso);
      for (const { name, prescribed = '', prescribedTarget, targetRange, originalTarget, rampedFrom } of session.exercises ?? []) {
        if (targetRange) ranges[originalTarget || rampedFrom ? 'changed' : 'usual']++;
        // What one set is, how long to rest or try, and the other form of ARC are amounts of something else.
        const text = prescribed.replace(/= 1 set|\S+( min)?( rest)? between \w+|\d+\+? min (rest|limit)|easy laps \(90 min in a full week\)/g, '');
        const hit = prescribedTarget && new RegExp(`\\d (\\S+ )?${prescribedTarget.unit.split(' ')[0].replace(/s$/, '')}s?\\b`).exec(text);
        if (hit) named.add(`${name}: ${hit[0]}`);
      }
    }
  }
  assertEq([[...named], ranges.usual > 100, ranges.changed], [[], true, 0]);
});

test('[IB-260] a target says how far it may go, but only where nothing changed it', () => {
  const target = (iso, day, dayBefore) => {
    let text;
    onDay(iso, { focus: 'boulder', days: { ...(dayBefore && { [addIsoDays(iso, -1)]: dayBefore }), ...(day && { [iso]: day }) } }, root => { text = root.querySelector('.callout .v').textContent; });
    return text;
  };
  const THU = '2026-06-18';
  assertEq(target(THU), '4 problems 3–5 is fine');
  assertEq(target(THU, { readiness: { sleep: 3, soreness: 3, fatigue: 3 } }), '3 problems ↓ from 4 problems');
  assertEq(['2026-05-30', '2026-07-23'].map(iso => target(iso)), ['10 problems 18 problems', '3 problems 6 problems'], 'a recovery week, and the last week');
  assertEq(['2026-05-17', '2026-06-21'].map(iso => target(iso)), ['60 min 45–90 is fine', '60 min 45–60 is fine'], 'before heavy fingers the Sunday gets no longer than its note says');
  const sore = { readiness: { sleep: 4, soreness: 4, fatigue: 4, pain: { value: 3 } } }, tired = { readiness: { sleep: 2, soreness: 3, fatigue: 3 } };
  assertEq([THU, '2026-05-17'].flatMap(iso => [target(iso, sore), target(iso, tired)]), ['4 problems', '3 problems ↓ from 4 problems', '60 min', '60 min'], 'nothing above the target with pain or a Lighter check-in');
  const clear = { readiness: { pain: { value: 1 } } };
  assertEq([target(THU, null, sore), target(THU, clear, sore)], ['4 problems', '4 problems 3–5 is fine'], 'nor on the day after pain, until a check-in without it');
  onDay(THU, { focus: 'boulder', days: { '2026-06-07': sore } }, root => {
    Storage.saveRetestBenchmarks({ maxHang20mm: 20 }, '2026-06-08');
    renderToday(root);
    assertEq(root.querySelector('.callout .v').textContent, '4 problems', 'a max hang since then is no answer');
  });
});

test('[IB-261] the way back to the suggested load is gone once an exercise is finished: a tap there would replace what was done', () => {
  onDay('2026-06-22', {}, root => {
    Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 40 });
    renderToday(root);
    const enter = (field, value) => { typeInto(root.querySelector(`#ex-0-${field}`), value); root.querySelector(`#ex-0-${field}`).blur(); renderToday(root); };
    const way = () => root.querySelector('[data-suggest-btn]')?.textContent ?? null, suggested = root.querySelector('#ex-0-kg').value;
    assertEq(way(), null, 'nothing to go back from');
    enter('kg', '7');
    assertEq(way(), `Suggested: ${suggested} kg → tap to use`);
    enter('rpe', '8');
    assertEq([way(), root.querySelector('#ex-0-kg').value], [null, '7']);
    enter('rpe', '');
    assert(way(), 'the effort was taken back');
    // The page is not drawn again with every number. So the button goes with the one that finishes the
    // exercise, and leaves its place, or the fields would move under the thumb.
    const isThere = () => [...root.querySelectorAll('[data-suggest-btn]')].some(button => getComputedStyle(button).visibility === 'visible'), top = () => root.querySelector('#ex-0-kg').getBoundingClientRect().top, was = top();
    root.querySelector('[data-step="+"][data-target="ex-0-rpe"]').click();
    assertEq([isThere(), top()], [false, was], 'finished');
    typeInto(root.querySelector('#ex-0-rpe'), '');
    root.querySelector('#ex-0-rpe').blur();
    renderToday(root); // the page is drawn again after an effort, and a moment after typing
    assertEq(isThere(), true, 'and taken back');
  });
});

test('[IB-262] the solid button is how the day is marked, or "Mark completed" while it is not', () => {
  onDay('2026-06-22', {}, root => {
    const those = what => [...root.querySelectorAll('.day-marks button')].filter(what).map(btn => btn.textContent);
    const state = () => [those(btn => btn.classList.contains('primary')), those(btn => btn.getAttribute('aria-pressed') === 'true')];
    assertEq(state(), [['Mark completed'], []]);
    for (const [id, text] of [['#markMissed', '✗ Missed'], ['#markPartial', '½ Partial'], ['#markCompleted', '✓ Completed']]) {
      root.querySelector(id).click();
      assertEq(state(), [[text], [text]]);
    }
  });
});

test('[IB-263] the app rates no session: nothing is lit or stored before a tap, and then a 3 is a rating like any other', () => {
  onDay('2026-06-22', {}, root => {
    const pill = v => root.querySelector(`[data-pill="sessionFeel"][data-val="${v}"]`);
    const lit = () => [1, 2, 3, 4, 5].filter(v => pill(v).classList.contains('active') || pill(v).getAttribute('aria-pressed') === 'true'), saved = () => Storage.getDay('2026-06-22').sessionFeel ?? null;
    assertEq(lit(), []);
    root.querySelector('#markCompleted').click();
    assertEq([lit(), saved()], [[], null]);
    pill(3).click();
    renderToday(root);
    assertEq([lit(), saved()], [[3], 3]);
  });
  // A day from before, with the 3 that every entry brought along.
  onDay('2026-06-22', {}, root => {
    Storage.setDay('2026-06-22', { exercises: hung(8).exercises }, { status: 'partial', sessionFeel: 3 });
    renderToday(root);
    assertEq([Storage.getDay('2026-06-22').sessionFeel, root.querySelectorAll('[data-pill="sessionFeel"].active').length], [3, 0]);
  });
  // Older ones have no dates for their entries. There a 3 counts, if the day was trained.
  const rated = day => isRated({ sessionFeel: 3, updatedAt: '2026-06-22T18:00:00.000Z', ...day });
  assertEq([rated({ exercises: hung(8).exercises }), rated({ status: 'completed' }), rated({ status: 'missed' }), rated({ status: 'completed', sessionFeel: null })], [true, true, false, false]);
});

test('[IB-265] amber pain has the colour of its pill, and the tip on the style of a problem that of a hint', () => {
  onDay('2026-06-18', {}, root => {
    const note = () => root.querySelector('[data-signal-banner="painCheckIn"]').className;
    root.querySelector('[data-pain-pill][data-val="4"]').click();
    assertEq(note(), 'gap-note amber');
    root.querySelector('[data-pain-pill][data-val="6"]').click();
    assertEq(note(), 'gap-note major');
    assertEq([...root.querySelectorAll('.tip')].map(el => el.textContent.slice(0, 1)), ['↔']);
  });
});

test('[IB-269] a closed card shows whole facts, and what is done is marked', () => {
  const cards = root => [...root.querySelectorAll('.acc[data-ex]')].map(acc => [acc.querySelector('.acc-title').textContent.trim(), acc.querySelector('.acc-sub').textContent.trim(), acc.hasAttribute('data-done')]);
  const facts = new Set();
  for (let day = 0, iso; iso = addIsoDays('2026-05-04', day), day < 84; day++) onDay(iso, {}, root => {
    const { exercises = [] } = Program.build(Storage.getActivePlan(), iso, Storage.get().benchmarks, null, iso);
    cards(root).forEach(([, sub], i) => {
      if (exercises[i].prescribedTarget || exercises[i].prescribedSets || exercises[i].drills || exercises[i].kind === 'climbs' || !exercises[i].prescribed) return;
      assert(`${exercises[i].prescribed} · `.startsWith(`${sub} · `), `${sub} | ${exercises[i].prescribed}`);
      facts.add(sub);
    });
  });
  assert(facts.has('find heaviest 10s hold (RPE 9.5 cap)') && facts.has('choose one · 3 × 60–90s plank'), [...facts].join(' | '));

  onDay('2026-06-22', {}, root => {
    const [hang, , core, block] = cards(root);
    assertEq([hang[2], core, block], [false, ['Core', 'choose one · 3 × 10–20s tuck front lever hold', false], [block[0], '5 exercises', false]], 'before');
    typeInto(root.querySelector('#ex-0-rpe'), '8'); root.querySelector('#ex-0-rpe').blur();
    assertEq(cards(root).map(([, , done]) => done), [true, false, false, false], 'at once');
    typeInto(root.querySelector('#ex-0-rpe'), ''); root.querySelector('#ex-0-rpe').blur();
    assertEq(cards(root).map(([, , done]) => done), [false, false, false, false], 'taken back');
    // The cards without anything to log are done with the day.
    root.querySelector('#markCompleted').click();
    assertEq(cards(root).slice(2), [['Core', '✓ done', true], [block[0], '✓ 5 exercises', true]]);
    root.querySelector('#markMissed').click();
    assertEq(cards(root).slice(2), [core, block]);
  });
  // But not one that can be ticked itself, or that is off.
  onDay('2026-05-10', {}, root => {
    root.querySelector('#markCompleted').click();
    assertEq([cards(root)[0][2], root.querySelector('[data-optional-done="0"]').checked], [false, false], 'optional');
  });
  onDay('2026-07-02', {}, root => {
    Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: '2026-06-29', ceilingPct: 0.85, lastRampIso: '2026-06-29', redFlagsAckAt: '2026-06-29' } }); // no hangs on a Thursday
    renderToday(root);
    root.querySelector('#markCompleted').click();
    const off = cards(root).filter(([title]) => / — off$/.test(title));
    assert(off.length && off.every(([, sub, isDone]) => !isDone && !/✓/.test(sub)), JSON.stringify(cards(root)));
  });
});

test('[IB-269] the line above a session names its energy system, and on a test day only that it is one', () => {
  for (const [iso, says] of [['2026-05-18', ['Strength / alactic']], ['2026-06-08', ['Deload', 'Retest']], ['2026-05-04', ['Test']]]) onDay(iso, {}, root =>
    assertEq([...root.querySelector('.display-title').nextElementSibling.children].map(el => el.textContent), says, iso));
});
