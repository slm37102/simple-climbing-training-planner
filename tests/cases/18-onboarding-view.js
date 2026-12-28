// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday, stubConfirm, fingerTap } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';
import { openOnboarding } from '../../js/views/onboarding.js';
import { addedKg } from '../../js/ui.js';

// ─── IB-060: the new-plan wizard (onboarding.js) was the one view with zero
// coverage — every other view is mounted somewhere in the suite. These smoke
// tests mount the wizard the way app.js does (openOnboarding appends its own
// overlay to document.body) and drive the shared render/wire loop, so a throw
// or an empty first screen — which would leave the athlete unable to create a
// plan — can't regress silently. They don't run the full create() path (which
// writes a plan); they cover open → step 0 → advance → cancel/teardown. ───

test('[IB-060] openOnboarding mounts a modal wizard on step 1 of 5 without throwing', () => {
  resetStorage();
  openOnboarding({ onDone: () => {} });
  try {
    const wiz = document.querySelector('.wizard');
    assert(wiz, 'openOnboarding must append a .wizard overlay to the document');
    assertEq(wiz.getAttribute('role'), 'dialog');
    assertEq(wiz.getAttribute('aria-modal'), 'true');
    assert(/1 \/ 5/.test(wiz.textContent), 'the wizard opens on step 1 of 5');
    assert(wiz.querySelector('[data-ob="next"]'), 'step 0 must offer a Next affordance');
    assert(!wiz.querySelector('[data-ob="back"]'), 'step 0 has no Back button');
  } finally {
    document.querySelector('.wizard')?.remove();
  }
});

test('[IB-060] the wizard advances a step and Cancel tears the overlay down', () => {
  resetStorage();
  let doneCalled = false;
  openOnboarding({ onDone: () => { doneCalled = true; } });
  try {
    const wiz = document.querySelector('.wizard');
    // advance step 0 → 1 (step 0 is always valid, so Next is enabled)
    wiz.querySelector('[data-ob="next"]').click();
    const after = document.querySelector('.wizard');
    assert(/2 \/ 5/.test(after.textContent), 'clicking Next moves to step 2 of 5');
    assert(after.querySelector('[data-disc]'), 'step 2 shows the discipline selector');
    assert(after.querySelector('[data-ob="back"]'), 'a Back button appears once past step 0');
    // Cancel removes the overlay and must NOT fire onDone (that is reserved for create)
    after.querySelector('[data-ob="cancel"]').click();
    assert(!document.querySelector('.wizard'), 'Cancel removes the overlay');
    assert(!doneCalled, 'Cancel must not invoke onDone');
  } finally {
    document.querySelector('.wizard')?.remove();
  }
});

// ─── IB-084 (ADR-0021 §4): the wizard is a second place to type a benchmark ───
// See 14-limiter-benchmark-refresh.js for Profile and the retest save.

function openAtMaxes(benchmarks, focus) {
  resetStorage();
  Storage.setGlobalBenchmarks(benchmarks);
  if (focus) Storage.updatePlan(Storage.activeId(), { focus });
  openOnboarding({ onDone: () => {} });
  const wiz = document.querySelector('.wizard');
  const click = sel => wiz.querySelector(sel).click();
  const input = field => wiz.querySelector(`[data-max-input="${field}"]`);
  const w = {
    wiz, click, input,
    next: () => click('[data-ob="next"]'),
    back: () => click('[data-ob="back"]'),
    step: () => wiz.querySelector('.stepno').textContent.match(/(\d) \/ 5/)[1],
    set(field, v) {
      input(field).value = String(v);
      input(field).dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  w.next(); w.next(); // welcome → goal → maxes
  return w;
}

test('[IB-084] the new-plan wizard asks before a max goes below zero, and a declined value never reaches storage', () => {
  const w = openAtMaxes({ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 });
  const c = stubConfirm(false);
  try {
    w.set('hangAddKg', -10);
    w.next();
    assertEq(c.asked.length, 1);
    assert(/hold the edge/.test(c.asked[0]), `got "${c.asked[0]}"`);
    assertEq(w.step(), '3', 'declining stays on the maxes step');
    assertEq(w.input('hangAddKg').value, '10', 'with the old value back in the field');
    w.next();
    assertEq(w.step(), '4', 'and nothing left to ask');
    w.click('[data-cal-date]');
    w.next(); // schedule → review
    w.next(); // create
    assert(!document.querySelector('.wizard'), 'fixture: the plan was created');
    assertEq(Storage.get().benchmarks.maxHang20mm, 10, 'the declined value was never saved');
    assertEq(c.asked.length, 1);
  } finally { c.restore(); document.querySelector('.wizard')?.remove(); }
});

test('[IB-217] the wizard asks about a max above the bodyweight on the same page', () => {
  const c = stubConfirm(false, false, false, true, false);
  try {
    const w = openAtMaxes({ bodyweight: 90, maxHang20mm: 10, pullup1RM: 20 });
    w.set('hangAddKg', 82);
    w.next();
    assertEq([c.asked.length, w.step()], [0, '4'], 'less than the 90 kg');
    w.back();
    w.set('bodyKg', 70);
    w.set('pullMaxKg', 95);
    w.next();
    assert(/^1RM weighted pull-up: 95 kg\s+This is only the weight you add, and it is more than the 70 kg you weigh/.test(c.asked[1]), JSON.stringify(c.asked));
    assertEq([c.asked.length, c.asked[0].split('\n')[0]], [2, 'Max-hang added load: 82 kg'], 'fine with 90 kg, but not with 70');
    assertEq([w.step(), w.input('hangAddKg').value, w.input('pullMaxKg').value], ['3', '82', '20']);
    w.set('pullMaxKg', 95);
    w.next();
    assertEq([c.asked.length, w.step()], [4, '3'], 'a max that is not right does not get through by tapping "Next" again');
    w.set('hangAddKg', 12);
    w.next();
    assertEq([c.asked.length, w.step()], [4, '4'], 'and the pull-up is asked about once');
    w.back();
    w.set('bodyKg', 64.1);
    w.click('[data-max-step="-"][data-field="bodyKg"]');
    assertEq(w.input('bodyKg').value, '63.1', 'no long decimals');
    w.click('[data-ob="back"]');
    document.querySelector('.wizard').remove();
    const first = openAtMaxes({ maxHang20mm: 95, pullup1RM: 20 });
    first.next();
    assertEq([c.asked.length, first.step()], [5, '3'], 'the maxes came before the bodyweight');
  } finally { c.restore(); document.querySelector('.wizard')?.remove(); }
});

test('[IB-084] the wizard asks once per crossing: not again on Back → Next, and never about a benchmark that is already assisted', () => {
  const c = stubConfirm(true);
  try {
    const w = openAtMaxes({ bodyweight: 70 }); // unset → the wizard's +10 / +20 placeholders
    w.set('hangAddKg', -12);
    w.set('pullMaxKg', -8);
    w.next();
    assertEq(c.asked.length, 2, 'one question per benchmark that crossed');
    assert(/hold the edge/.test(c.asked[0]) && /pull-up/.test(c.asked[1]), `got ${JSON.stringify(c.asked)}`);
    assertEq(w.step(), '4', 'accepted → moves on');
    w.back(); w.next();
    assertEq(c.asked.length, 2, 'an accepted value is not asked about again');
    w.wiz.remove();

    const assisted = openAtMaxes({ bodyweight: 70, maxHang20mm: -10, pullup1RM: -8 });
    assisted.next();
    assertEq(assisted.step(), '4');
    assertEq(c.asked.length, 2, 'a benchmark that was already below zero is old news');
  } finally { c.restore(); document.querySelector('.wizard')?.remove(); }
});

test('[IB-139] the wizard does not go on with a bodyweight below 30 kg', () => {
  const w = openAtMaxes({ bodyweight: 70 });
  try {
    w.set('bodyKg', 7);
    w.next();
    assertEq([w.step(), w.input('bodyKg').value], ['3', '70'], 'half a number: the old one is back in the field');
    w.set('bodyKg', 68);
    w.next(); w.back();
    w.set('bodyKg', 6);
    w.click('[data-max-step="+"][data-field="bodyKg"]');
    assertEq(w.input('bodyKg').value, '7', 'IB-157: no jump to a number that gets through');
    w.next();
    assertEq([w.step(), w.input('bodyKg').value], ['3', '68']);
    w.set('hangAddKg', -35);
    w.click('[data-max-step="-"][data-field="hangAddKg"]');
    assertEq(w.input('hangAddKg').value, '-36', 'the maxes have no such limit');
  } finally { document.querySelector('.wizard')?.remove(); }
});

test('[IB-157] the wizard does not go on with an old number when its field was emptied', () => {
  const w = openAtMaxes({ bodyweight: 68, maxHang20mm: 12, pullup1RM: 25 });
  try {
    for (const [field, was] of [['bodyKg', '68'], ['hangAddKg', '12'], ['pullMaxKg', '25']]) {
      document.querySelectorAll('.toast').forEach(el => el.remove());
      w.set(field, '');
      w.next();
      assertEq([w.step(), w.input(field).value], ['3', was], `${field}: it is back in the field first`);
      assert(/not a number/.test(document.querySelector('.toast')?.textContent), field);
      const button = sign => `[data-max-step="${sign}"][data-field="${field}"]`, step = +w.wiz.querySelector(button('+')).dataset.stepAmount;
      w.set(field, '');
      w.click(button('+'));
      assertEq(w.input(field).value, String(+was + step), `${field}: "+" goes on from it, not from zero`);
      w.click(button('-'));
    }
    w.next();
    assertEq(w.step(), '4');
  } finally { document.querySelector('.wizard')?.remove(); }
});

test('[IB-013] the maxes step says the first Monday measures them', () => {
  const w = openAtMaxes({ bodyweight: 70 });
  try {
    const text = w.wiz.textContent;
    assert(/estimate if unsure/i.test(text) && /first Monday/i.test(text) && /strength test/i.test(text), text);
  } finally { document.querySelector('.wizard')?.remove(); }
});

// ─── IB-091 / ADR-0028: a comp on any weekday ─────────────────────────────

test('[IB-091] a chosen Monday start and end date keep that Monday, and Profile shows both dates', () => {
  // Before, an end on a Thursday, Friday or Saturday moved the start a week earlier.
  for (let i = 0; i < 7; i++) {
    const end = addIsoDays('2026-07-20', i);
    withToday('2026-05-01', () => {
      const w = openAtMaxes({ bodyweight: 70 });
      try {
        w.next(); // maxes → schedule
        w.click('[data-schmode="start-end"]');
        w.click('[data-activefield="start"]');
        w.click('[data-cal-date="2026-05-04"]');
        w.click('[data-activefield="end"]');
        for (let m = 0; m < 3 && !w.wiz.querySelector(`[data-cal-date="${end}"]`); m++) w.click('[data-cal-nav="1"]');
        w.click(`[data-cal-date="${end}"]`);
        w.next(); w.next(); // review → create
        const { settings } = Storage.getActivePlan();
        assertEq([Program.effectiveStart(settings), Program.effectiveEnd(settings)], ['2026-05-04', end]);
        assertEq(settings.cycleWeeks, i < 3 ? 11 : 12, 'the nearest number of weeks');
      } finally { document.querySelector('.wizard')?.remove(); }
    });
  }
});

test('[IB-155] the wizard works with the keys alone: every choice is a button, says if it is chosen, and keeps the focus', () => {
  withToday('2026-05-01', () => {
    const w = openAtMaxes({ bodyweight: 70 });
    const use = selector => { w.wiz.querySelector(selector).focus(); document.activeElement.click(); return document.activeElement === w.wiz.querySelector(selector); };
    const check = () => { for (const el of w.wiz.querySelectorAll('.choice')) assertEq([el.tagName, el.getAttribute('aria-pressed')], ['BUTTON', String(el.classList.contains('active'))], el.textContent); };
    try {
      w.back(); // maxes → goal
      check();
      assert(use('[data-disc="sport"]'), 'the discipline');
      w.next(); w.next();
      for (const selector of ['[data-peaktype="trip"]', '[data-schmode="start-end"]', '[data-activefield="end"]', '[data-cal-nav="1"]']) assert(use(selector), selector);
      check();
      assertEq(w.wiz.querySelector('[data-activefield].active').dataset.activefield, 'end');
    } finally { document.querySelector('.wizard')?.remove(); }
  });
});

// ─── IB-099: the review page says what the plan will really be ────────────

// Walks the wizard to its review page with a start date, and hands over its rows.
function onReview({ today = '2026-05-01', startDate = '2026-05-04', peakType = 'comp', name, benchmarks }, fn) {
  withToday(today, () => {
    const w = openAtMaxes(benchmarks);
    try {
      w.next(); // maxes → schedule
      w.click(`[data-peaktype="${peakType}"]`);
      w.click(`[data-cal-date="${startDate}"]`);
      const cycleEnds = w.wiz.querySelector('.callout .v').textContent;
      w.next(); // → review
      if (name != null) {
        w.wiz.querySelector('#ob-name').value = name;
        w.wiz.querySelector('#ob-name').dispatchEvent(new Event('input', { bubbles: true }));
      }
      const rows = Object.fromEntries([...w.wiz.querySelectorAll('.review-rows .rr')].map(r => [r.children[0].textContent, r.children[1].textContent]));
      const loads = [...w.wiz.querySelectorAll('[data-first-load]')].map(r => r.textContent);
      fn({ w, rows, loads, cycleEnds });
    } finally { document.querySelector('.wizard')?.remove(); }
  });
}

test('[IB-099] the review page shows the loads Today will suggest, not a share of the added weight', () => {
  for (const [benchmarks, loads] of [
    [{ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 }, ['4 kg of assistance', '+1 kg']],
    [{ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }, ['+4.5 kg', '+8.5 kg']]
  ]) onReview({ benchmarks }, r => {
    assertEq(r.loads, loads);
    r.w.next(); // create
    const plan = Storage.getActivePlan(), bm = Storage.get().benchmarks;
    const first = kind => {
      for (const iso of Program.planDays(plan.settings)) for (const exercise of Program.build(plan, iso, bm).exercises ?? []) {
        const kg = exercise.kind === kind ? Loads.resolveEffective({ exercise, benchmarks: bm })?.suggestedKg : null;
        if (kg != null) return kg;
      }
    };
    assertEq(loads, [first('hangboard'), first('pullup')].map(addedKg), 'the same numbers the new plan opens with');
  });
});

// The first load Today suggests for each lift, from today on, read off its own pages.
function firstOnToday() {
  const root = document.createElement('div'), first = {};
  document.body.appendChild(root);
  try {
    for (let i = 0; i < 42 && !(first.hangboard && first.pullup); i++) {
      const iso = addIsoDays(datesToday(), i);
      setSelectedDate(iso);
      renderToday(root);
      const { exercises } = Program.build(Storage.getActivePlan(), iso, Storage.get().benchmarks, null, datesToday());
      (exercises ?? []).forEach((ex, n) => {
        const why = root.querySelector(`[data-ex="${n}"] [data-load-reason] summary`);
        if (why) first[ex.kind] ??= kgOf(why.textContent.match(/-?[\d.]+/)[0]);
      });
    }
    return [first.hangboard, first.pullup];
  } finally { root.remove(); sessionStorage.removeItem('todaySelectedDate'); }
}
const kgOf = text => parseFloat(text);

test('[IB-099] a plan that is already under way when it is made: the review page shows the loads that are still to come', () => {
  const maxes = { bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 };
  // Makes a plan on `today`, by its end or by its start, and compares its review page with Today.
  const review = (today, { end, start, peakType = 'comp', weeks = 12, stored = maxes, typed = {} }) => withToday(today, () => {
    const w = openAtMaxes(stored);
    try {
      for (const [field, v] of Object.entries(typed)) w.set(field, v);
      w.next(); // maxes → schedule
      w.click(`[data-schmode="${end ? 'end-weeks' : 'start-weeks'}"]`);
      w.click(`[data-peaktype="${peakType}"]`);
      for (let n = 12; n > weeks; n--) w.click('[data-weeks="-1"]');
      for (let m = 0; m < 4 && !w.wiz.querySelector(`[data-cal-date="${end ?? start}"]`); m++) w.click('[data-cal-nav="1"]');
      w.click(`[data-cal-date="${end ?? start}"]`);
      const callout = w.wiz.querySelector('.callout .v').textContent;
      w.next(); // → review
      const loads = [...w.wiz.querySelectorAll('[data-first-load]')].map(r => r.textContent);
      w.next(); // create
      assertEq(loads.map(kgOf), firstOnToday(), JSON.stringify({ today, end, start, stored, typed }));
      return [...loads, callout];
    } finally { document.querySelector('.wizard')?.remove(); }
  });
  // A comp in five weeks: the first seven weeks are over, and they had the lightest loads.
  assertEq(review('2026-06-24', { end: '2026-07-30' }), ['+1.5 kg', '+8 kg', '11 May 2026']);
  for (const end of ['2026-07-16', '2026-08-13', '2026-09-24']) review('2026-06-24', { end });
  review('2026-06-22', { end: '2026-07-16' }); // made on a Monday, whose own session still counts
  // Started this Monday, and its strength test is over: it moves to next Monday, with the loads.
  review('2026-06-24', { start: '2026-06-24', weeks: 8, peakType: 'trip' });
  // The maxes typed here count, not the stored ones. A finger-tweak return that is running does too.
  review('2026-06-24', { end: '2026-07-30', typed: { hangAddKg: 30, pullMaxKg: 40 } });
  const back = { armedAt: '2026-06-20', ceilingPct: 0.7, lastRampIso: '2026-06-20', redFlagsAckAt: '2026-06-20' };
  assertEq(review('2026-06-24', { end: '2026-07-30', stored: { ...maxes, fingerTweak: back } })[0], '14 kg of assistance', 'the cap');
});

test('[IB-179] a new plan made in the week after the goal still offers the retest of the plan before it', () => {
  // The plan in use ended on Sunday 26 July, or runs until September.
  for (const [before, offered] of [['2026-05-04', ['2026-07-28', '2026-08-02']], ['2026-06-29', []]]) withToday('2026-07-28', () => {
    const w = openAtMaxes({ bodyweight: 70 });
    try {
      Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: before });
      const old = Storage.activeId();
      w.next(); // maxes → schedule
      if (!w.wiz.querySelector('[data-cal-date="2026-08-10"]')) w.click('[data-cal-nav="1"]');
      w.click('[data-cal-date="2026-08-10"]');
      w.next(); w.next(); // review, create
      const plan = Storage.getActivePlan(), retest = iso => Program.build(plan, iso).sessionId === 'post-goal-retest';
      assert(plan.id !== old && Program.effectiveStart(plan.settings) === '2026-08-10', 'fixture: a new plan is in use');
      assertEq(['2026-07-28', '2026-08-02', '2026-08-03', '2026-08-10'].filter(retest), offered, before);
    } finally { document.querySelector('.wizard')?.remove(); }
  });
});

test('[IB-232] the card at the end of a cycle also leads to a new plan, for another focus, length or goal', () => withToday('2026-07-27', () => {
  resetStorage();
  const old = Storage.activeId(), wizard = sel => document.querySelector(`.wizard ${sel}`), root = document.body.appendChild(document.createElement('div'));
  Storage.updatePlan(old, { name: 'Summer', focus: 'boulder' });
  Storage.setPlanSettings(old, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
  Storage.setDay('2026-07-23', { status: 'completed', exercises: [] });
  try {
    renderToday(root);
    assert(/keeps this plan's focus, length and taper/.test(root.querySelector('[data-cycle-complete]').textContent), 'what the button beside it does');
    root.querySelector('[data-cycle-new-plan]').click();
    wizard('[data-ob="next"]').click();
    wizard('[data-disc="sport"]').click();
    for (let i = 0; i < 2; i++) wizard('[data-ob="next"]').click();
    if (!wizard('[data-cal-date="2026-08-03"]')) wizard('[data-cal-nav="1"]').click();
    wizard('[data-cal-date="2026-08-03"]').click();
    for (let i = 0; i < 2; i++) wizard('[data-ob="next"]').click();
    assert(!document.querySelector('.wizard'), 'fixture: the wizard is done');
    const plan = Storage.getActivePlan();
    assertEq([plan.focus, plan.settings.startDate, plan.settings.previousEnd], ['sport', '2026-08-03', '2026-07-26']);
    assertEq([Storage.getPlan(old).name, Storage.getPlan(old).settings.startDate, Object.keys(Storage.getPlan(old).days)], ['Summer', '2026-05-04', ['2026-07-23']], 'the finished one stays as it is');
    assert(/Mon.*3 Aug/.test(root.textContent) && /Week 1/.test(root.textContent), root.textContent.replace(/\s+/g, ' ').slice(0, 200));
  } finally {
    document.querySelector('.wizard')?.remove();
    root.remove();
    sessionStorage.removeItem('todaySelectedDate');
  }
}));

// The wizard on 6 July, from the last week of a plan that runs from 4 May to 26 July (IB-285).
function nextPlanFrom(startDate, fn, inUse = { startDate: '2026-05-04' }) {
  withToday('2026-07-06', () => {
    const w = openAtMaxes({ bodyweight: 70 }), old = Storage.activeId();
    try {
      Storage.updatePlan(old, { name: 'Summer "26" <b>' });
      Storage.setPlanSettings(old, { anchorMode: 'startDate', cycleWeeks: 12, ...inUse });
      w.next(); // maxes → schedule
      for (let i = 0; i < 4 && !w.wiz.querySelector(`[data-cal-date="${startDate}"]`); i++) w.click('[data-cal-nav="1"]');
      w.click(`[data-cal-date="${startDate}"]`);
      w.next();
      const line = w.wiz.querySelector('[data-in-use]')?.textContent ?? null;
      w.next();
      const made = Storage.listPlans().find(plan => plan.id !== old);
      fn({ line, old, made, toast: document.querySelector('#toasts, .toasts')?.lastChild?.textContent ?? [...document.querySelectorAll('.toast')].at(-1)?.textContent });
    } finally { document.querySelector('.wizard')?.remove(); sessionStorage.removeItem('todaySelectedDate'); }
  });
}

test('[IB-285] a plan made early, for the time after the one in use, waits until that one is over', () => {
  const ends = 'Sun 26 Jul 2026', summer = '"Summer "26" <b>"';
  for (const [startDate, inUse, stays, line] of [
    ['2026-07-27', undefined, true, `${summer} stays in use until it ends on ${ends}.`],
    ['2026-08-10', undefined, true, `${summer} stays in use until it ends on ${ends}.`],
    ['2026-07-20', undefined, false, `It takes the place of ${summer}, which runs until ${ends}.`],
    ['2026-08-10', { startDate: '2026-04-06' }, false, null], // over since 28 June
    ['2026-08-10', { startDate: null }, false, null]
  ]) nextPlanFrom(startDate, ({ line: said, old, made, toast }) => {
    const msg = `${startDate}, ${JSON.stringify(inUse)}`;
    assertEq([said, Storage.activeId() === old], [line, stays], msg);
    // Its retest is one of the plan in use only once that has come to its end.
    assertEq([made.settings.startDate, made.settings.follows, made.settings.previousEnd], [startDate, stays ? old : null, !stays && inUse?.startDate ? '2026-06-28' : null], msg);
    assertEq(toast, stays ? `Plan created. ${summer} stays in use until it ends.` : 'Plan created.', msg);
  }, inUse);
});

// The card of the plan that is over, on a day after its end.
const says = el => el?.textContent.replace(/\s+/g, ' ').trim();
const cardOf = (id, now, fn) => withToday(now, () => {
  const root = document.body.appendChild(document.createElement('div'));
  Storage.setActivePlan(id);
  try { renderToday(root); fn(sel => root.querySelector(`[data-cycle-complete] ${sel}`), root); } finally { root.remove(); sessionStorage.removeItem('todaySelectedDate'); }
});
const solid = root => [...root.querySelectorAll('[data-cycle-complete] button.primary')].filter(btn => btn.offsetParent).map(btn => btn.textContent.trim());

test('[IB-285] the card at the end of a cycle leads to the plan that was made for the time after it', () => {
  let waiting, summer;
  nextPlanFrom('2026-08-03', ({ made, old }) => { [waiting, summer] = [made.id, old]; Storage.updatePlan(waiting, { name: 'Autumn <i>' }); });
  const card = (now, fn) => cardOf(summer, now, fn), line = $ => says($('[data-cycle-next-line]')), starts = 'Your next plan, "Autumn <i>", starts on Mon 3 Aug 2026.';
  card('2026-07-26', ($, root) => {
    assertEq([line($), solid(root)], [starts, ['Go on with it']]);
    $('[data-cycle-open]').click();
    assertEq(solid(root), ['Start'], 'one solid button, also with the form open');
  });
  card('2026-08-05', $ => assertEq(line($), starts.replace('starts', 'started')));
  // Not any other plan, however well its dates fit, and the first of those that wait.
  const others = ['2026-05-11', '2026-07-27', '2026-08-10'].map(startDate => Storage.addPlan({ name: startDate, anchorMode: 'startDate', startDate }));
  Storage.setPlanSettings(others[2], { follows: summer });
  Storage.duplicatePlan(waiting, 'A copy');
  card('2026-07-26', $ => assertEq(line($), starts));
  Storage.updatePlan(waiting, { archived: true });
  card('2026-07-26', $ => assertEq(line($), 'Your next plan, "2026-08-10", starts on Mon 10 Aug 2026.', 'nor one that is archived'));
  Storage.deletePlan(others[2]);
  card('2026-07-27', ($, root) => assertEq([$('[data-cycle-next]'), solid(root)], [null, ['Start New Cycle']]));
  Storage.updatePlan(waiting, { archived: false });
  Storage.setDay(waiting, '2026-08-03', { status: 'completed', exercises: [] });
  card('2026-08-05', $ => assertEq([$('[data-cycle-next]'), !!$('[data-cycle-open]')], [null, true], 'nor one that was begun'));
});

test('[IB-285] two plans made for the same weeks: the card has both, the later one first, each with its button', () => {
  let ids;
  nextPlanFrom('2026-07-27', ({ made, old }) => {
    Storage.updatePlan(made.id, { name: 'Hybrid' });
    ids = [old, made.id, Storage.addPlan({ name: 'Boulder <i>', focus: 'boulder', anchorMode: 'startDate', startDate: '2026-07-27' })];
    Storage.setPlanSettings(ids[2], { follows: old });
  });
  const [old, hybrid, boulder] = ids, all = (root, sel) => [...root.querySelectorAll(`[data-cycle-complete] ${sel}`)];
  const shown = root => [all(root, '[data-cycle-next-line]').map(says), all(root, '[data-cycle-next]').map(btn => btn.dataset.cycleNext), solid(root)];
  const line = 'Your next plan, "Boulder <i>", starts on Mon 27 Jul 2026.';
  cardOf(old, '2026-07-26', ($, root) => assertEq(shown(root), [[line, 'Or "Hybrid", which starts on Mon 27 Jul 2026.'], [boulder, hybrid], ['Go on with it']]));
  cardOf(old, '2026-07-30', ($, root) => assertEq(shown(root)[0], [line.replace('starts', 'started'), 'Or "Hybrid", which started on Mon 27 Jul 2026.']));
  cardOf(old, '2026-07-26', ($, root) => { all(root, '[data-cycle-next]')[1].click(); assertEq(Storage.activeId(), hybrid); });
  // Three months later the one that was not taken is no news.
  cardOf(hybrid, '2026-10-18', ($, root) => assertEq(shown(root), [[], [], ['Start New Cycle']]));
});

test('[IB-285] a season made in advance: at the end of each plan the card leads to the one after it', () => {
  let ids, waits;
  nextPlanFrom('2026-07-27', ({ made, old }) => {
    waits = (name, startDate) => { const id = Storage.addPlan({ name, anchorMode: 'startDate', startDate }); Storage.setPlanSettings(id, { follows: old }); return id; };
    Storage.updatePlan(made.id, { name: 'Summer' });
    ids = [old, made.id, waits('Winter', '2027-01-11'), waits('Autumn', '2026-10-19')];
  });
  const [first, summer, winter, autumn] = ids;
  const goOn = (id, now, line, next) => cardOf(id, now, ($, root) => {
    assertEq([...root.querySelectorAll('[data-cycle-next-line]')].map(says), [line], now);
    $('[data-cycle-next]').click();
    assertEq(Storage.activeId(), next);
  });
  goOn(first, '2026-07-26', 'Your next plan, "Summer", starts on Mon 27 Jul 2026.', summer);
  // Extended by two weeks, it ends after the day for which the next one was made.
  Storage.setPlanSettings(summer, { extensions: [{ from: '2026-09-07', days: 14 }] });
  goOn(summer, '2026-11-01', 'Your next plan, "Autumn", was to start on Mon 19 Oct 2026. Now it starts on Mon 2 Nov 2026.', autumn);
  goOn(autumn, '2027-01-24', 'Your next plan, "Winter", was to start on Mon 11 Jan 2027. Now it starts on Mon 25 Jan 2027.', winter);
});

test('[IB-285] the plan whose turn it is stays on the card, whichever one was taken before and however late that one began', () => {
  // A season of three from 27 July on. The second is another idea for the weeks of the first. Each: [name, first Monday, weeks].
  const season = (rest, fn) => {
    let first;
    nextPlanFrom('2026-07-27', ({ made, old }) => {
      Storage.setPlanSettings(made.id, { cycleWeeks: rest[0][2] });
      Storage.updatePlan(made.id, { name: rest[0][0] });
      for (const [name, startDate, cycleWeeks] of rest.slice(1)) Storage.setPlanSettings(Storage.addPlan({ name, anchorMode: 'startDate', startDate }), { cycleWeeks, follows: old });
      first = old;
    });
    fn(first, name => Storage.listPlans().find(plan => plan.name === name).id);
  };
  const names = root => [...root.querySelectorAll('[data-cycle-complete] [data-cycle-next-line]')].map(p => /"(.*?)"/.exec(says(p))[1]);
  const offers = (id, now, expected, take) => cardOf(id, now, ($, root) => {
    assertEq([names(root), solid(root)], [expected, [expected.length ? 'Go on with it' : 'Start New Cycle']], now);
    if (take) root.querySelectorAll('[data-cycle-next]')[expected.indexOf(take)].click();
  });
  for (const weeks of [8, 12]) season([['Hybrid', '2026-07-27', 12], ['Boulder', '2026-08-03', weeks], ['Autumn', '2026-10-19', 12]], (first, id) => {
    offers(first, '2026-07-26', ['Hybrid', 'Boulder'], 'Hybrid');
    offers(id('Hybrid'), '2026-10-18', ['Autumn'], 'Autumn');
    offers(id('Autumn'), '2027-01-10', []);
  });
  // Begun ten weeks late, the next one ends long after the day for which the one after it was made.
  season([['Summer', '2026-07-27', 8], ['Autumn', '2026-09-21', 8], ['Winter', '2026-11-16', 8]], (first, id) => {
    offers(first, '2026-10-05', ['Summer', 'Autumn'], 'Summer');
    offers(id('Summer'), '2026-11-29', ['Autumn', 'Winter'], 'Autumn');
    offers(id('Autumn'), '2027-01-24', ['Winter']);
  });
  // One more cycle of the old plan first: the one that waits is there again at its end.
  season([['Summer', '2026-07-27', 12]], first => {
    cardOf(first, '2026-07-26', $ => { $('[data-cycle-open]').click(); $('[data-cycle-start]').click(); });
    offers(first, '2026-10-18', ['Summer']);
  });
  season([['Summer', '2026-07-27', 8]], (first, id) => offers(id('Summer'), '2026-09-20', [])); // opened by its tab and never trained: it does not follow itself
  // Opened by its tab and not with the button, nothing says which of the others was given up. The one for now is there, too.
  season([['Hybrid', '2026-07-27', 12], ['Boulder', '2026-08-03', 8], ['Autumn', '2026-10-19', 12]], (first, id) => {
    Storage.setDay(id('Hybrid'), '2026-07-27', { status: 'completed', exercises: [] });
    offers(id('Hybrid'), '2026-10-18', ['Boulder', 'Autumn'], 'Autumn');
    offers(id('Autumn'), '2027-01-10', []);
  });
});

test('[IB-285] the second half of a double tap on "Go on with it" or "Start" enters nothing on the first day of the new cycle', async () => {
  const aMoment = () => new Promise(done => setTimeout(done, 450));
  for (const button of ['[data-cycle-next]', '[data-cycle-start]']) {
    let finished;
    nextPlanFrom('2026-07-27', ({ old }) => { finished = old; });
    await aMoment(); // the wizard ends with a tap, too
    cardOf(finished, '2026-07-28', ($, root) => {
      if (button === '[data-cycle-start]') $('[data-cycle-open]').click();
      fingerTap($(button));
      assertEq([!!$('[data-cycle-open]'), !!root.querySelector('[data-pain-worse]')], [false, true], 'fixture: the first day is on the page');
      for (const sel of ['[data-pain-worse]', '[data-pill="fatigue"][data-val="3"]', '#markCompleted']) fingerTap(root.querySelector(sel));
      assertEq(Storage.listDays(Storage.activeId()), [], button);
    });
  }
  await aMoment();
});

test('[IB-285] a plan that was begun, archived or deleted elsewhere since the card was drawn is not started by a tap on it', () => {
  for (const change of [id => Storage.setDay(id, '2026-07-27', { status: 'completed', exercises: [] }), id => Storage.updatePlan(id, { archived: true }), id => Storage.deletePlan(id)]) {
    nextPlanFrom('2026-07-27', ({ made, old }) => cardOf(old, '2026-07-28', ($, root) => {
      const settings = () => Storage.getPlan(made.id)?.settings, before = settings();
      change(made.id);
      $('[data-cycle-next]').click();
      assertEq([Storage.activeId(), settings() ?? before, !!root.querySelector('[data-cycle-next]')], [old, before, false], String(change));
    }));
  }
});

test('[IB-285] "Go on with it" after a plan that took longer: no week is over before it begins, and none counts as missed', () => {
  const waits = (change, fn) => nextPlanFrom('2026-07-27', ({ made, old }) => {
    Storage.setPlanSettings(made.id, change);
    Storage.updatePlan(made.id, { name: 'Autumn' });
    // The first plan was extended by two weeks after the second one was made, so it ends on Sunday 9 August.
    fn(made.id, old, () => Storage.setPlanSettings(old, { extensions: [{ from: '2026-07-20', days: 14 }] }));
  });
  const goOn = (id, old, now) => {
    let was;
    cardOf(old, now, ($, root) => {
      const line = says($('[data-cycle-next-line]'));
      $('[data-cycle-next]').click();
      const { settings, days } = Storage.getActivePlan();
      assertEq([Storage.activeId() === id, Replan.detectGap({ settings, days }, now)], [true, null], now);
      was = [line, Program.effectiveStart(settings), settings.previousEnd, root.querySelector('.gap-note')];
    });
    return was;
  };
  const late = 'Your next plan, "Autumn", was to start on Mon 27 Jul 2026. Now it starts on', started = 'Your next plan, "Autumn", started on Mon 27 Jul 2026.';
  for (const [now, extended, line, start, end] of [
    ['2026-07-26', false, 'Your next plan, "Autumn", starts on Mon 27 Jul 2026.', '2026-07-27', '2026-07-26'],
    ['2026-08-01', false, started, '2026-07-27', '2026-07-26'], // the Saturday of its first week, with a session still to come
    ['2026-08-02', false, `${late} Mon 3 Aug 2026.`, '2026-08-03', '2026-07-26'],
    ['2026-08-09', true, `${late} Mon 10 Aug 2026.`, '2026-08-10', '2026-08-09'],
    ['2026-08-10', true, `${late} Mon 10 Aug 2026.`, '2026-08-10', '2026-08-09'],
    ['2026-08-12', true, `${late} Mon 17 Aug 2026.`, '2026-08-17', '2026-08-09'],
    ['2026-12-01', true, `${late} Mon 7 Dec 2026.`, '2026-12-07', '2026-08-09'] // long after its last day
  ]) waits({}, (id, old, extend) => {
    if (extended) extend();
    assertEq(goOn(id, old, now), [line, start, end, null], now);
  });
  // Its first Monday has its test.
  waits({}, (id, old, extend) => { extend(); goOn(id, old, '2026-08-10'); assertEq(Program.build(Storage.getPlan(id), '2026-08-10', Storage.get().benchmarks, null, '2026-08-10').sessionId, 'mon-cycle-test'); });
  // Shifted before anything was trained in it, it still starts when the card says.
  waits({ scheduleShiftDays: 7 }, (id, old, extend) => { extend(); assertEq(goOn(id, old, '2026-08-12')[1], '2026-08-17'); });
  waits({ scheduleShiftDays: 21 }, (id, old, extend) => { extend(); assertEq(goOn(id, old, '2026-08-12').slice(0, 2), ['Your next plan, "Autumn", starts on Mon 17 Aug 2026.', '2026-08-17']); });
  // A comp doesn't move. Up to the day of it there is something to go on with.
  const comp = { anchorMode: 'compDate', compDate: '2026-10-18', startDate: null, cycleWeeks: 12 };
  waits(comp, (id, old, extend) => { extend(); assertEq(goOn(id, old, '2026-08-12'), [`${started} The first 2 weeks are already over: you would start in week 3.`, '2026-07-27', '2026-08-09', null]); });
  for (const [now, isThere] of [['2026-10-18', true], ['2026-10-19', false]]) waits(comp, (id, old) => cardOf(old, now, $ => assertEq(!!$('[data-cycle-next]'), isThere, now)));
});

test('[IB-295] tested on the page of the old plan and gone on the same Monday: the new plan does not ask for the maxes again', () => {
  nextPlanFrom('2026-07-27', ({ old }) => cardOf(old, '2026-07-27', ($, root) => {
    const type = (i, kg) => { const el = root.querySelector(`#ex-${i}-kg`); el.value = kg; el.dispatchEvent(new Event('change', { bubbles: true })); };
    type(0, 12); type(1, 22);
    root.querySelector('[data-retest-benchmark]').click();
    const tests = () => { const { maxHang20mm, pullup1RM, history } = Storage.get().benchmarks; return [maxHang20mm, pullup1RM, history.map(({ date }) => date)]; };
    assertEq(tests(), [12, 22, ['2026-07-27']], 'fixture');
    $('[data-cycle-next]').click();
    const kinds = Program.build(Storage.getActivePlan(), '2026-07-27', Storage.get().benchmarks).exercises.map(ex => ex.kind);
    assertEq([!!root.querySelector('.acc .acc-title'), !!root.querySelector('#ex-0-kg, #ex-1-kg, #ex-2-kg, [data-retest-benchmark]'), kinds.some(kind => /hangboard|pullup|test/.test(kind))], [true, false, false]);
    root.querySelector('#markCompleted').click();
    assertEq([Storage.getDay('2026-07-27').sessionId, tests()], ['mon-hangboard-base', [12, 22, ['2026-07-27']]]);
    // A week later they still count.
    assertEq(Program.build(Storage.getActivePlan(), '2026-08-03', Storage.get().benchmarks, null, '2026-08-03').sessionId, 'mon-hangboard-base');
  }));
});

test('[IB-295] a check-in on the page of one plan does not keep a test open there that is then done in the other plan', () => {
  const type = (root, i, kg) => { const el = root.querySelector(`#ex-${i}-kg`); el.value = kg; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const fields = root => [0, 1].map(i => !!root.querySelector(`#ex-${i}-kg`)), MONDAY = '2026-07-27', at = (id, root) => { Storage.setActivePlan(id); renderToday(root); };
  for (const isNewFirst of [true, false]) nextPlanFrom(MONDAY, ({ old, made }) => cardOf(old, MONDAY, ($, root) => {
    const [first, then] = isNewFirst ? [made.id, old] : [old, made.id], msg = isNewFirst ? 'on the new one first' : 'on the old one first';
    at(first, root);
    root.querySelector('[data-pain-pill][data-val="0"]').click();
    assertEq([fields(root), !!Storage.getDay(first, MONDAY).exercises], [[true, true], true], `fixture: ${msg}`);
    at(then, root);
    type(root, 0, 12); type(root, 1, 22);
    root.querySelector('[data-retest-benchmark]').click();
    assertEq(fields(root), [true, true], `${msg}: here they can be corrected`);
    at(first, root);
    assertEq(fields(root), [false, false], msg);
    // Where it was tested, a number that is taken out can be typed again, also after another entry.
    at(then, root);
    type(root, 0, '');
    root.querySelector('[data-pain-pill][data-val="1"]').click();
    at(then, root);
    assertEq(fields(root), [true, true], `${msg}: taken out`);
  }));
});

test('[IB-285] a plan that was given up leaves no retest behind in the one that waited for it', () => {
  nextPlanFrom('2026-08-10', ({ made, old }) => {
    const offers = () => ['2026-07-27', '2026-07-29', '2026-08-02'].filter(iso => Program.build(Storage.getPlan(made.id), iso).sessionId === 'post-goal-retest').length;
    Storage.setActivePlan(made.id);
    Storage.updatePlan(old, { archived: true });
    assertEq(offers(), 0, 'on 6 July');
    Storage.updatePlan(old, { archived: false });
    cardOf(old, '2026-07-28', $ => { $('[data-cycle-next]').click(); assertEq(offers(), 3, 'after its end'); });
  });
});

test('[IB-099] the wizard\'s calendar marks the days of the plan', () => {
  withToday('2026-05-01', () => {
    const w = openAtMaxes({ bodyweight: 70 });
    try {
      w.next(); w.click('[data-cal-date="2026-05-13"]'); // a Wednesday, so the plan starts on Monday the 11th
      const marked = [...w.wiz.querySelectorAll('.dp-in-band, .dp-selected')].map(c => c.dataset.calDate);
      assertEq([marked[0], marked.at(-1), marked.length], ['2026-05-11', '2026-06-07', 28], 'from that Monday to the end of the page');
    } finally { document.querySelector('.wizard')?.remove(); }
  });
});

test('[IB-099] Profile writes loads below zero as help, too', () => {
  withToday('2026-05-11', () => {
    resetStorage();
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 0, pullup1RM: 5, history: [{ date: '2026-05-04', maxHang20mm: 0, pullup1RM: 5 }] });
      renderProfile(root);
      assertEq(root.querySelector('.callout .v').textContent, '8.5–13.5 kg of assistance');
    } finally { root.remove(); }
  });
});

test('[IB-099] a start date in the middle of a week: the wizard shows the Monday the plan starts on, and its real end', () => {
  for (const startDate of ['2026-05-04', '2026-05-06', '2026-05-10']) onReview({ startDate, peakType: 'trip', benchmarks: { bodyweight: 70 } }, ({ w, rows, cycleEnds }) => {
    assertEq([rows.Starts, rows.Ends, cycleEnds, rows['Peaking for']], ['Mon 4 May 2026', 'Sun 26 Jul 2026', '26 Jul 2026', 'trip'], startDate);
    w.next();
    const { settings } = Storage.getActivePlan();
    assertEq([settings.startDate, Program.effectiveStart(settings), Program.effectiveEnd(settings), settings.peakType], [startDate, '2026-05-04', '2026-07-26', 'trip'], startDate);
  });
});

test('[IB-099] a plan name with quotes survives Back and Next', () => {
  const name = 'My "big" <b>plan</b>';
  onReview({ name, benchmarks: { bodyweight: 70 } }, ({ w }) => {
    w.back(); w.next();
    assertEq(w.wiz.querySelector('#ob-name').value, name);
    assert(!w.wiz.querySelector('.wizard b.big, #ob-name + b'), 'and nothing of it becomes markup');
    w.next();
    assertEq(Storage.getActivePlan().name, name);
  });
});

test('[IB-210] the wizard says where the dates come to something else than what was picked', () => {
  const at = (mode, picks, weeks = 0) => withToday('2026-12-10', () => { // a Thursday
    const w = openAtMaxes({ bodyweight: 70 }), cell = iso => w.wiz.querySelector(`[data-cal-date="${iso}"]`);
    try {
      w.next();
      w.click(`[data-schmode="${mode}"]`);
      for (let i = 0; i < Math.abs(weeks); i++) w.click(`[data-weeks="${Math.sign(weeks)}"]`);
      for (const iso of picks) {
        for (let i = 0; i < 14 && !cell(iso); i++) w.click(`[data-cal-nav="${iso < '2026-12' ? -1 : 1}"]`);
        cell(iso).click();
      }
      const notes = () => w.wiz.querySelector('[data-dates-note]')?.textContent ?? null, here = notes(), canGoOn = !w.wiz.querySelector('[data-ob="next"]').disabled;
      if (canGoOn) { w.next(); assertEq(notes(), here, 'also on the review page'); }
      return canGoOn ? here : [here];
    } finally { document.querySelector('.wizard')?.remove(); }
  });
  const over = (n, held = '') => `${held}The first ${n > 1 ? `${n} weeks are` : 'week is'} already over: you would start in week ${n + 1}.`, held = start => `A plan takes 8 to 40 weeks, so this one starts on ${start}.`;
  const monday = start => `Plans start on a Monday, so this one starts on ${start}.`;
  for (const [what, args, expected] of [
    ['next Monday', ['start-weeks', ['2026-12-14']], null],
    ['this week', ['start-weeks', ['2026-12-07']], null],
    ['last week', ['start-weeks', ['2026-11-30']], over(1)],
    ['a Wednesday', ['start-weeks', ['2026-12-02']], over(1, `${monday('Mon 30 Nov 2026')} `)],
    ['a Thursday, which is moved back', ['start-weeks', ['2026-12-17']], monday('Mon 14 Dec 2026')],
    ['or on, if the end says so', ['start-end', ['2026-12-17', '2027-03-20']], monday('Mon 21 Dec 2026')],
    ['all of it in the past', ['start-weeks', ['2026-09-07']], 'These dates are already over.'],
    ['a comp that is far enough away', ['end-weeks', ['2027-03-06']], null],
    ['one that is not', ['end-weeks', ['2027-01-30']], over(4)],
    ['with a shorter plan it is', ['end-weeks', ['2027-01-30'], -4], null],
    ['12 weeks between the two', ['start-end', ['2026-12-14', '2027-03-06']], null],
    ['only four', ['start-end', ['2026-12-14', '2027-01-09']], over(3, `${held('Mon 16 Nov 2026')} `)],
    ['more than a year', ['start-end', ['2026-12-14', '2027-12-18']], held('Mon 15 Mar 2027')],
    ['the end before the start', ['start-end', ['2026-12-14', '2026-12-11']], ['The end has to come after the start.']],
    ['the end on the next day', ['start-end', ['2026-12-14', '2026-12-15']], over(7, `${held('Mon 19 Oct 2026')} `)],
    ['no end yet', ['start-end', ['2026-12-14']], [null]]
  ]) assertEq(at(...args), expected, what);
});

test('[IB-210] once the start is picked, the next date is the end, until there is one', () => {
  withToday('2026-12-10', () => {
    const w = openAtMaxes({ bodyweight: 70 }), fields = () => [...w.wiz.querySelectorAll('[data-activefield]')].map(el => el.textContent + (el.getAttribute('aria-pressed') === 'true' ? ' *' : ''));
    try {
      w.next();
      w.click('[data-schmode="start-end"]');
      assertEq(fields(), ['Start *', 'End']);
      w.click('[data-cal-date="2026-12-14"]');
      assertEq(fields(), ['Start · 14 Dec', 'End *']);
      w.click('[data-cal-date="2026-12-31"]');
      assertEq(fields(), ['Start · 14 Dec', 'End · 31 Dec *']);
      w.click('[data-activefield="start"]');
      w.click('[data-cal-date="2026-12-21"]');
      assertEq(fields(), ['Start · 21 Dec *', 'End · 31 Dec'], 'another start leaves the end alone');
      // A date that was picked in another mode counts, too.
      w.click('[data-schmode="start-weeks"]');
      w.click('[data-schmode="start-end"]');
      assertEq(fields(), ['Start · 21 Dec *', 'End · 31 Dec']);
    } finally { document.querySelector('.wizard')?.remove(); }
    const again = openAtMaxes({ bodyweight: 70 });
    try {
      again.next();
      again.click('[data-cal-date="2026-12-14"]');
      again.click('[data-schmode="start-end"]');
      again.click('[data-cal-date="2026-12-31"]');
      assertEq([...again.wiz.querySelectorAll('[data-activefield]')].map(el => el.textContent), ['Start · 14 Dec', 'End · 31 Dec']);
    } finally { document.querySelector('.wizard')?.remove(); }
  });
});

test('[IB-215] the wizard starts from the target grades you have and the focus of your plan', () => {
  withToday('2026-12-10', () => {
    const goal = (benchmarks, focus, act = () => {}) => {
      const w = openAtMaxes({ bodyweight: 70, ...benchmarks }, focus), stored = () => { const { boulderGrade, sportGrade } = Storage.get().benchmarks; return [boulderGrade, sportGrade]; };
      const shown = () => [w.wiz.querySelector('[data-disc].active').dataset.disc, w.wiz.querySelector('.bs-val').textContent];
      try {
        w.back();
        const first = shown();
        act(w, shown);
        w.next(); w.next();
        w.click('[data-cal-date="2026-12-14"]');
        w.next();
        const review = [...w.wiz.querySelectorAll('.review-rows .rr')].find(row => /Target grade/.test(row.textContent)).children[1].textContent;
        w.next();
        return [first, review, stored()];
      } finally { document.querySelector('.wizard')?.remove(); }
    };
    assertEq(goal({}), [['both', 'V6'], 'V6', ['V6', '']], 'the first plan');
    assertEq(goal({ boulderGrade: 'V8', sportGrade: '7b' }, 'hybrid'), [['both', 'V8'], 'V8', ['V8', '7b']]);
    assertEq(goal({ boulderGrade: 'V8', sportGrade: '7b' }, 'sport', w => w.click('[data-grade="1"]')), [['sport', '7b'], '7b+', ['V8', '7b+']]);
    goal({ boulderGrade: 'V11' }, 'boulder', (w, shown) => {
      w.click('[data-grade="1"]');
      assertEq(shown(), ['boulder', 'V11'], 'the end of the list');
      w.click('[data-disc="sport"]');
      assertEq(shown(), ['sport', '7a+']);
      w.click('[data-disc="both"]');
      assertEq(shown(), ['both', 'V11'], 'each scale keeps its own');
    });
    // One that the list does not have, from an old backup or typed long ago, stays, unless it is changed here.
    const step = by => w => w.click(`[data-grade="${by}"]`);
    for (const [grade, down, up] of [['V12', 'V11', 'V12'], ['V3', 'V3', 'V4'], ['v8', 'V7', 'V8'], ['V5/V6', 'V5', 'V6'], ['<b>', '<b>', 'V4']]) {
      assertEq(goal({ boulderGrade: grade }), [['both', grade], grade, [grade, '']]);
      assertEq([goal({ boulderGrade: grade }, 'boulder', step(-1))[2][0], goal({ boulderGrade: grade }, 'boulder', step(1))[2][0]], [down, up], grade);
    }
    assertEq([goal({ sportGrade: '8b' }, 'sport')[2], goal({ sportGrade: '8b' }, 'sport', step(-1))[2]], [['', '8b'], ['', '8a']]);
    const news = () => Storage.setGlobalBenchmarks({ boulderGrade: 'V9' }); // from another device
    assertEq([goal({ boulderGrade: 'V8' }, 'boulder', news)[2][0], goal({ boulderGrade: 'V8' }, 'boulder', w => { news(); step(-1)(w); })[2][0]], ['V9', 'V7']);
  });
});

test('[IB-208] the first plan from the wizard takes the place of the empty one that a new device starts with', () => {
  const names = () => Storage.listPlans().map(plan => plan.name).sort();
  const create = before => { onReview({ name: 'Winter', benchmarks: { bodyweight: 70 } }, ({ w }) => { before?.(); w.next(); }); return names(); };
  assertEq(create(() => assertEq(names(), ['Plan 1'], 'fixture')), ['Winter']);
  assertEq(Storage.getActivePlan().name, 'Winter');
  for (const [what, used] of [
    ['a check-in on it', () => Storage.setDay('2026-05-01', { readiness: { pain: { value: 2 } } })],
    ['a name', () => Storage.updatePlan(Storage.activeId(), { name: 'Plan 1' })],
    ['dates', () => Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-05-04' })],
    ['a day from an older version, which left it marked as empty', () => {
      const state = JSON.parse(Storage.exportJson()), plan = state.plans[state.activePlanId];
      assertEq([plan.auto, plan.days], [true, {}], 'fixture');
      plan.days['2026-05-01'] = { status: 'completed' };
      Storage.importJson(JSON.stringify(state));
      assertEq(Storage.getActivePlan().auto, true, 'fixture');
    }]
  ]) assertEq(create(used), ['Plan 1', 'Winter'], what);
});

test('[IB-091] Profile: a plan\'s dates and progress run to the comp', () => {
  const at = (today, compDate) => withToday(today, () => {
    resetStorage();
    Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'compDate', compDate, cycleWeeks: 12, peakType: 'comp' });
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      renderProfile(root);
      return [root.querySelector('.pl-sub').textContent.split(' · ')[0], root.querySelector('.pl-bar').style.width];
    } finally { root.remove(); }
  });
  assertEq(at('2026-07-23', '2026-07-23'), ['4 May → 23 Jul 2026', '100%']);
  assertEq(at('2027-02-01', '2027-01-30')[0], '9 Nov 2026 → 30 Jan 2027', 'both years, because there are two');
  assertEq(at('2026-07-19', '2026-07-22'), ['27 Apr → 22 Jul 2026', '97%'], 'the last Sunday is not the end');
  assertEq(at('2026-07-22', '2026-07-22')[1], '100%');
});

test('[IB-195] the question before a plan is deleted names the plan and says that its days go, too', () => {
  resetStorage();
  const root = document.body.appendChild(document.createElement('div')), c = stubConfirm(false, true);
  try {
    const old = Storage.addPlan({ name: 'Old <b>block</b>', focus: 'sport' });
    renderProfile(root);
    const left = () => { root.querySelector(`[data-action="delete"][data-pid="${old}"]`).click(); return !!Storage.getPlan(old); };
    assertEq([left(), left()], [true, false], 'declined, then accepted');
    assertEq(c.asked, Array(2).fill('Delete "Old <b>block</b>" and everything logged in it? This cannot be undone.'));
  } finally { c.restore(); root.remove(); resetStorage(); }
});

test('[IB-270] the wizard says what is missing while it can not go on', () => withToday('2026-12-10', () => {
  const w = openAtMaxes({ bodyweight: 70 }), button = () => { const { textContent, disabled } = w.wiz.querySelector('[data-ob="next"]'); return [textContent, disabled]; };
  try {
    assertEq(button(), ['Next', false]);
    w.next();
    w.click('[data-schmode="end-weeks"]');
    assertEq(button(), ['Pick a date first', true]);
    for (let i = 0; i < 3; i++) w.click('[data-cal-nav="1"]');
    w.click('[data-cal-date="2027-03-06"]');
    assertEq(button(), ['Next', false]);
    w.next();
    assertEq(button(), ['Create plan', false]);
    w.click('[data-ob="back"]');
    w.click('[data-schmode="start-end"]');
    w.click('[data-activefield="start"]');
    w.click('[data-cal-date="2027-03-08"]');
    assertEq([button(), /The end has to come after the start/.test(w.wiz.textContent)], [['Change a date first', true], true], 'both are picked');
  } finally { document.querySelector('.wizard')?.remove(); }
}));

// ─── IB-313: the color is what tells the plans apart in the charts ────────

test('[IB-313] a new plan gets a color that no other has, also as a copy, and after six the one used least', () => {
  resetStorage();
  const wizard = sel => document.querySelector(`.wizard ${sel}`).click();
  const withWizard = () => {
    openOnboarding({ onDone() {} });
    for (const sel of ['[data-ob="next"]', '[data-ob="next"]', '[data-ob="next"]', '[data-cal-date]', '[data-ob="next"]', '[data-ob="next"]']) wizard(sel);
  };
  const asCopy = () => {
    const root = document.body.appendChild(document.createElement('div'));
    try { renderProfile(root); root.querySelector('[data-action="duplicate"]').click(); } finally { root.remove(); }
  };
  const times = () => {
    const counts = {};
    for (const { color, auto } of Storage.listPlans()) if (!auto) counts[color] = (counts[color] ?? 0) + 1;
    return Object.values(counts);
  };
  try {
    for (let i = 0; i < 3; i++) { withWizard(); asCopy(); }
    assertEq(times(), [1, 1, 1, 1, 1, 1]);
    for (let i = 0; i < 3; i++) { asCopy(); withWizard(); }
    assertEq(times(), [2, 2, 2, 2, 2, 2]);
  } finally { document.querySelector('.wizard')?.remove(); }
});
