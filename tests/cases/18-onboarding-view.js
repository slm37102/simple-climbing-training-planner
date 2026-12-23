// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday, stubConfirm } from '../harness.js';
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
import { openOnboarding } from '../../js/views/onboarding.js';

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

function openAtMaxes(benchmarks) {
  resetStorage();
  Storage.setGlobalBenchmarks(benchmarks);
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
    [{ bodyweight: 70, maxHang20mm: 10, pullup1RM: 20 }, ['-4 kg (assisted)', '+1 kg']],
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
    assertEq([parseFloat(loads[0]), parseFloat(loads[1])], [first('hangboard'), first('pullup')], 'the same numbers the new plan opens with');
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
  assertEq(at('2026-07-23', '2026-07-23'), ['2026-05-04 → 2026-07-23', '100%']);
  assertEq(at('2026-07-19', '2026-07-22'), ['2026-04-27 → 2026-07-22', '97%'], 'the last Sunday is not the end');
  assertEq(at('2026-07-22', '2026-07-22')[1], '100%');
});
