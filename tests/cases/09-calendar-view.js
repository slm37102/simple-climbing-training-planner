// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday } from '../harness.js';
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
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';
import { cycleStatsHtml } from '../../js/views/cycle-complete.js';

// ─── Calendar view ────────────────────────────────────────────────────────

test('Cycle: summary card shows week progress + cycle bests', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  const monday = new Date(datesToday() + 'T00:00:00');
  const dow = monday.getDay();
  monday.setDate(monday.getDate() - (dow === 0 ? 6 : dow - 1));
  const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate());
  start.setDate(start.getDate() - 7);
  const startIso = localIso(start);
  const weekStartIso = localIso(monday);

  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: startIso });
  Storage.setDay(weekStartIso, {
    exercises: [{ name: 'Hangboard', kind: 'hangboard', actual: { kg: 25, rpe: 8 } }]
  });
  Storage.setDay(addIsoDays(startIso, 1), {
    exercises: [{ name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 30, reps: 1, rpe: 9 } }]
  });
  Storage.setDay(addIsoDays(startIso, 3), {
    exercises: [{ name: 'Pull-ups', kind: 'pullup', actual: { kg: 42.5, reps: 3, rpe: 9 } }]
  });

  const root = document.createElement('div');
  renderCalendar(root);
  const card = root.querySelector('[data-cycle-summary]');
  assert(card, 'summary card missing');
  const text = card.textContent.replace(/\s+/g, ' ');
  assert(text.includes('Week 2 of 12'), text);
  assert(text.includes('Base'), text);
  assert(text.includes('1 / 3 sessions'), text);
  assert(text.includes('30 kg'), text);
  assert(text.includes('42.5 kg'), text);
});

test('[IB-101] REGRESSION: Cycle: a session marked completed counts and has its mark, also without numbers', () => {
  const plan = { anchorMode: 'startDate', startDate: '2026-05-04', compDate: null };
  const day = (status, actual = {}) => ({ status, exercises: [{ kind: 'boulder', name: 'Session', actual }] });
  const days = { '2026-05-04': day('completed'), '2026-05-05': day('partial'), '2026-05-07': day('partial', { rpe: 8 }), '2026-05-09': day('missed') };
  onCycleTab(null, '2026-05-10', (root, text) => {
    assertEq([...root.querySelectorAll('.cyc-cell .cmark.completed')].map(mark => mark.closest('[data-date]').dataset.date), ['2026-05-04']);
    assertEq([...root.querySelectorAll('.cyc-cell .cmark.missed')].map(mark => mark.closest('[data-date]').dataset.date), ['2026-05-09']);
    assert(text.includes('2 / 3 sessions'), text.slice(0, 260));
  }, days, plan);
  // The last Saturday is the full rest before the last day, so that week has one session less.
  onCycleTab(null, '2026-07-21', (root, text) => {
    assert(text.includes('Week 12 of 12') && text.includes('0 / 2 sessions'), text.slice(0, 260));
    assert(root.querySelector('[data-date="2026-07-25"]').classList.contains('rest'));
  }, {}, plan);
});

test('[IB-226] a week is done with its three main sessions: the light Tuesday and the optional Sunday are extras, in the Cycle tab as in the Log', () => {
  const done = { status: 'completed', exercises: [{ kind: 'boulder', name: 'Session', actual: {} }] };
  const [mon, tue, thu, sat, sun] = ['2026-05-04', '2026-05-05', '2026-05-07', '2026-05-09', '2026-05-10'];
  for (const [dates, week] of [[[mon, thu, sat], '3 / 3'], [[mon, tue, thu, sun], '2 / 3'], [[tue, sun], '0 / 3']]) {
    const days = Object.fromEntries(dates.map(iso => [iso, done]));
    onCycleTab(null, sun, (root, text) => {
      assert(text.includes(`${week} sessions`), text.slice(0, 260));
      assertEq(root.querySelectorAll('.cyc-cell .cmark').length, dates.length, 'every one of them has its mark');
      renderLog(root);
      root.querySelector('[data-log-tab="phases"]').click();
      assert(root.textContent.includes(`${week[0]}/18 sessions`), root.textContent.replace(/\s+/g, ' ').slice(0, 260));
    }, days, { anchorMode: 'startDate', startDate: mon, compDate: null });
  }
});

test('Cycle: summary card shows future-cycle messaging', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  const todayIso = datesToday();
  const startIso = addIsoDays(todayIso, 7);
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: startIso });

  // After C1, effectiveStart snaps any startDate to the Monday of its week.
  // Compute the expected snapped Monday so the assertion stays accurate.
  const snapD = new Date(startIso + 'T00:00:00');
  const dow = snapD.getDay();
  snapD.setDate(snapD.getDate() - (dow === 0 ? 6 : dow - 1));

  const root = document.createElement('div');
  renderCalendar(root);
  const card = root.querySelector('[data-cycle-summary]');
  assert(card, 'summary card missing');
  const text = card.textContent.replace(/\s+/g, ' ');
  assert(text.includes('Cycle not started'), text);
  assert(text.includes(`${snapD.getDate()} `) && !/\d{4}-\d/.test(text), text);
});

test('Cycle: grid groups days under their calendar month (straddling week splits)', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  // Mon 2026-07-06 start → training week 4 (Jul 27 – Aug 2) straddles July/August.
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-07-06' });

  const root = document.createElement('div');
  renderCalendar(root);

  // Walk month labels and day cells in document order: every cell must sit
  // under the header of its own calendar month.
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  let curLabel = null;
  let checked = 0;
  root.querySelectorAll('.wk-month .mlabel, .cyc-cell[data-date]').forEach(node => {
    if (node.classList.contains('mlabel')) { curLabel = node.textContent.trim(); return; }
    assert(curLabel, 'day cell rendered before any month label');
    const d = new Date(node.dataset.date + 'T00:00:00');
    assertEq(curLabel, `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      `cell ${node.dataset.date} under wrong month header`);
    checked++;
  });
  assertEq(checked, 12 * 7, 'every cycle day should render exactly once');

  // The straddling week splits across sections but keeps its rail number on both halves.
  const julRow = root.querySelector('[data-date="2026-07-27"]').closest('.wk-row');
  const augRow = root.querySelector('[data-date="2026-08-01"]').closest('.wk-row');
  assert(julRow !== augRow, 'straddling week should split across month sections');
  assertEq(julRow.querySelector('.rail').textContent, '4', 'July half keeps week number');
  assertEq(augRow.querySelector('.rail').textContent, '4', 'August half keeps week number');
});

test('[IB-008] Calendar: the day card shows the session the belayer answer picked, as Today does', () => {
  resetStorage();
  const plan = Storage.getActivePlan(); // hybrid
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  const root = document.createElement('div');
  document.body.appendChild(root);
  const card = iso => {
    renderCalendar(root);
    root.querySelector(`[data-date="${iso}"]`).click();
    return `${root.querySelector('.detail-title').textContent} | ${[...root.querySelectorAll('.detail-item')].at(-1).textContent}`;
  };
  // The climbing ends the title and the list, whatever comes before it that day.
  const shows = (iso, title, item) => assert(card(iso).includes(`${title} | `) && card(iso).endsWith(item), `${iso}: expected "${title} | … ${item}", got "${card(iso)}"`);
  try {
    const thu = '2026-06-18', sat = '2026-06-20'; // Build week 7
    shows(thu, 'Limit Bouldering (Build)', '');
    shows(sat, 'Boulder triples + open climb', '');
    for (const iso of [thu, sat]) Storage.setDay(iso, { belayer: true });
    shows(thu, 'Redpoint practice on lead (Build)', 'Redpoint attempts · RPE 8.5–9.5');
    shows(sat, 'Double route laps on lead (Build)', 'Double route laps · RPE 7–8.5');
    assert(!root.querySelector(`[data-date="${thu}"] .cmark`), 'an answer is not a logged day');
    Storage.setDay(thu, { belayer: false });
    shows(thu, 'Limit Bouldering (Build)', '');
  } finally { root.remove(); sessionStorage.removeItem('cycleSelectedDay'); }
});

// ─── IB-013 / ADR-0025: the start-of-cycle strength test ──────────────────

const HANG_TEST = 'Max 10s hang on 20mm edge', PULL_TEST = '1RM weighted pull-up';

test('[IB-013] Cycle: a 1RM test counts as the heaviest pull, not as a hang', () => {
  resetStorage();
  const monday = datesSnapToMonday(datesToday());
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: monday });
  Storage.setDay(monday, { exercises: [{ name: HANG_TEST, kind: 'test', actual: { kg: 21 } }, { name: PULL_TEST, kind: 'test', actual: { kg: 34 } }] });
  const root = document.createElement('div');
  renderCalendar(root);
  const text = root.querySelector('[data-cycle-summary]').textContent.replace(/\s+/g, ' ');
  assert(/Heaviest hang ?21 kg/.test(text) && /Heaviest pull ?34 kg/.test(text), text);
});

test('[IB-279] Cycle: a comp date that a plan with a start date still has is no goal', () => {
  const inPlan = '2026-07-08', marks = anchorMode => {
    let seen;
    onCycleTab(inPlan, '2026-07-01', root => {
      root.querySelector(`.cyc-cell[data-date="${inPlan}"]`)?.click();
      seen = [root.querySelectorAll('.cyc-cell .comp-mark').length, /Goal/.test(root.querySelector('.phase-legend').textContent), /🏆/.test(root.textContent)];
    }, {}, { anchorMode, startDate: '2026-05-04' });
    return seen;
  };
  assertEq([marks('compDate'), marks('startDate')], [[1, true, true], [0, false, false]]);
});

test('[IB-279] the heaviest lifts read the same on Today and on Cycle, as they were typed', () => {
  const kg = [21.25, 34.05], day = { exercises: [{ name: HANG_TEST, kind: 'test', actual: { kg: kg[0] } }, { name: PULL_TEST, kind: 'test', actual: { kg: kg[1] } }] };
  const lifts = text => [.../Heaviest hang ?(\S+ kg) *Heaviest pull ?(\S+ kg)/.exec(text.replace(/\s+/g, ' ')) ?? []].slice(1);
  let onCycle;
  onCycleTab('2026-07-25', '2026-07-26', (root, text) => { onCycle = lifts(text); }, { '2026-05-04': day });
  assertEq([lifts(new DOMParser().parseFromString(cycleStatsHtml(Storage.getActivePlan()), 'text/html').body.textContent), onCycle], [['21.25 kg', '34.05 kg'], ['21.25 kg', '34.05 kg']]);
});

test('[IB-013] Cycle: the first Monday opens as the strength test, and the next one only if that was missed', () => {
  resetStorage();
  const thisMonday = datesSnapToMonday(datesToday()), first = addIsoDays(thisMonday, -7);
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: first, cycleWeeks: 12 });
  const titleOf = iso => {
    const root = document.createElement('div');
    renderCalendar(root);
    root.querySelector(`[data-date="${iso}"]`).click();
    return root.querySelector('.detail-title').textContent;
  };
  assertEq([titleOf(first), titleOf(thisMonday)], ['Strength test + S&C', 'Strength test + S&C'], 'last week went by unlogged');
  assert(/Hangboard/.test(titleOf(addIsoDays(thisMonday, 7))));
  Storage.setDay(first, { sessionId: 'mon-cycle-test', exercises: [{ name: HANG_TEST, kind: 'test', actual: { kg: 21 } }] });
  assert(/Hangboard/.test(titleOf(thisMonday)), 'tested last week');
  sessionStorage.removeItem('cycleSelectedDay');
});

// ─── IB-091 / ADR-0028: the cycle ends on the comp ────────────────────────

// Renders the Cycle tab on `today` for a 12-week plan worked back from `compDate`.
function onCycleTab(compDate, today, fn, days = {}, settings = {}) {
  withToday(today, () => {
    resetStorage();
    Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'compDate', compDate, cycleWeeks: 12, peakType: 'comp', ...settings });
    for (const [d, day] of Object.entries(days)) Storage.setDay(d, day);
    const root = document.createElement('div');
    document.body.appendChild(root);
    try { renderCalendar(root); fn(root, root.textContent.replace(/\s+/g, ' ')); } finally { root.remove(); sessionStorage.removeItem('cycleSelectedDay'); }
  });
}

test('[IB-091] Cycle: the grid runs from the first Monday to the comp, whatever weekday it is', () => {
  for (const [comp, first, count, range] of [['2026-07-23', '2026-05-04', 81, 'Mon 4 May → Thu 23 Jul'], ['2026-07-22', '2026-04-27', 87, 'Mon 27 Apr → Wed 22 Jul']]) {
    onCycleTab(comp, '2026-06-01', (root) => {
      const cells = [...root.querySelectorAll('.cyc-cell')];
      assertEq([cells.length, cells[0].dataset.date, cells.at(-1).dataset.date], [count, first, comp]);
      assert(cells.at(-1).querySelector('.comp-mark'), 'the comp is marked');
      assert(!cells.some(c => c.classList.contains('out')), 'no day is outside the cycle');
      assertEq(cells.slice(-2).map(c => c.classList.contains('rest')), [true, false], 'only the day before the comp is greyed out as rest');
      assertEq([...root.querySelectorAll('.wk-row .rail')].at(-1).textContent, '12', 'the last row belongs to week 12');
      assertEq([...root.querySelectorAll('.cycle-range span')].slice(0, 3).map(s => s.textContent).join(' '), range);
      cells.at(-1).click();
      assertEq(root.querySelector('.detail-title').textContent, 'Comp day');
      assert(/Wk 12 · 🏆 Comp/.test(root.querySelector('.detail-head').textContent));
    });
  }
  // IB-177: a trip or a project has a goal day, and no comp.
  for (const peakType of ['trip', 'project']) onCycleTab('2026-07-25', '2026-06-01', root => {
    [...root.querySelectorAll('.cyc-cell')].at(-1).click();
    assert(/Wk 12 · 🏆 Goal day/.test(root.querySelector('.detail-head').textContent), root.querySelector('.detail-head').textContent);
  }, {}, { peakType });
});

test('[IB-091] Cycle: the last week runs on until the comp, and the day after it the cycle is complete', () => {
  const done = { exercises: [{ kind: 'hangboard', name: 'Near-max hangs', actual: { kg: 25 } }] };
  // Wednesday comp: week 12 is Monday 13 July to Wednesday 22 July. The comp and the full rest
  // before it are not sessions to log.
  for (const today of ['2026-07-14', '2026-07-19', '2026-07-20', '2026-07-22']) {
    onCycleTab('2026-07-22', today, (_, text) => {
      assert(text.includes('Wk 12 / 12') && text.includes('Week 12 of 12 · Taper'), `${today}: ${text.slice(0, 200)}`);
      assert(text.includes('1 / 3 sessions'), `${today}: ${text.slice(0, 260)}`);
    }, { '2026-07-13': done });
  }
  onCycleTab('2026-07-22', '2026-04-27', (_, text) => assert(text.includes('Wk 1 / 12') && text.includes('Week 1 of 12'), text.slice(0, 200)));
  onCycleTab('2026-07-22', '2026-04-26', (_, text) => assert(text.includes('Starts Mon 27 Apr') && text.includes('Cycle not started') && !/\d{4}-/.test(text), text.slice(0, 200)));
  onCycleTab('2026-07-23', '2026-07-23', (_, text) => assert(text.includes('Week 12 of 12') && text.includes('0 / 1 sessions'), text.slice(0, 260)));
  for (const [comp, day] of [['2026-07-22', 'Wed 22 Jul'], ['2026-07-23', 'Thu 23 Jul']]) {
    onCycleTab(comp, addIsoDays(comp, 1), (root, text) => {
      assert(/Macrocycle Complete/.test(text), text.slice(0, 120));
      const card = root.querySelector('[data-cycle-summary]').textContent.replace(/\s+/g, ' ');
      assert(root.querySelector('.cycle-range').textContent.includes(day) && card.includes(`Completed${day}`), `it ended on the comp: ${card}`);
    });
  }
});

test('[IB-091] Cycle: a day logged before its plan moved a week later shows the session it was logged as', () => {
  const monday = '2026-06-08'; // by the new dates this is week 6, the retest
  const cardOf = root => {
    root.querySelector(`[data-date="${monday}"]`).click();
    return [root.querySelector('.detail-title').textContent, /Wk (\d+)/.exec(root.querySelector('.detail-head').textContent)?.[1]];
  };
  const logged = { week: 7, sessionId: 'mon-hangboard-build', exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', actual: { kg: 14 } }] };
  onCycleTab('2026-07-25', '2026-06-20', root => assertEq(cardOf(root), ['Hangboard (build) + S&C', '7']), { [monday]: logged });
  onCycleTab('2026-07-25', '2026-06-20', root => assertEq(cardOf(root), ['Re-test benchmarks', '6']));
});

test('[IB-213] Cycle: the card of a day stands right under its week, wherever that is', () => {
  const underDay = (root, iso) => {
    assertEq(['.detail-card', '.cyc-cell.selected'].map(sel => root.querySelectorAll(sel).length), [1, 1]);
    const card = root.querySelector(`[data-date="${iso}"].selected`).closest('.wk-row').nextElementSibling, day = new Date(`${iso}T00:00:00`).toDateString().split(' '); // Mon May 04 2026
    assert(card?.textContent.trim().startsWith(`${day[0]} ${+day[2]} ${day[1]}${iso < '2027' ? '' : ' 2027'} · Wk`), `under the week of ${iso}: ${card?.textContent.trim().slice(0, 40)}`);
  };
  for (const [cycleWeeks, last] of [[8, '2026-06-28'], [40, '2027-02-07']]) onCycleTab(null, '2026-05-10', root => {
    assertEq(root.querySelectorAll('.detail-card').length, 0, 'nothing is chosen yet');
    // Week 4 goes from May into June, and has a row in each month.
    for (const iso of [last, '2026-05-04', '2026-05-31', '2026-06-01', '2026-06-03', last]) {
      root.querySelector(`[data-date="${iso}"]`).click();
      underDay(root, iso);
    }
    renderCalendar(root);
    underDay(root, last);
    sessionStorage.setItem('cycleSelectedDay', `2026-05-03 ${datesToday()}`); // a day of another plan
    renderCalendar(root);
    assert(/^Sun 3 May — outside the cycle window/.test(root.querySelector('[data-cycle-grid] + #dayPanel').textContent.trim()), root.textContent.slice(-80));
  }, {}, { anchorMode: 'startDate', startDate: '2026-05-04', compDate: null, cycleWeeks });
});

test('[IB-270] Cycle says the year of a date that is not in this one', () => {
  const settings = { anchorMode: 'startDate', startDate: '2027-01-04' }, dates = root => [...root.querySelectorAll('.cycle-range span')].slice(0, 3).map(el => el.textContent).join(' ');
  onCycleTab(null, '2026-12-25', (root, text) => {
    assertEq(dates(root), 'Mon 4 Jan 2027 → Sun 28 Mar 2027');
    assert(text.includes('Starts Mon 4 Jan 2027'), text.slice(0, 200));
  }, {}, settings);
  onCycleTab(null, '2027-01-05', root => assertEq(dates(root), 'Mon 4 Jan → Sun 28 Mar'), {}, settings);
});

test('[IB-267] what is done, partly done, missed and aimed at has a sign of its own, the same on Cycle and in the Log', () => {
  const climbed = { exercises: [{ kind: 'boulder', name: 'Session', actual: { reps: 5 } }] }, byThePage = { status: 'partial' };
  // What was entered on a day, and what the page stored along with it.
  const days = { '2026-05-04': [{ status: 'completed' }], '2026-05-05': [{ readiness: { sleep: 4 } }, byThePage], '2026-05-06': [{ sessionNotes: 'sick' }, byThePage], '2026-05-07': [{ status: 'missed' }],
    '2026-05-08': [{ status: 'partial' }], '2026-05-09': [climbed, byThePage], '2026-05-10': [{ ...climbed, status: 'missed' }], '2026-05-11': [{ sessionFeel: 3 }, byThePage], '2026-05-13': [{ status: 'rest', readiness: { sleep: 4 } }] };
  const signs = ['✓', '', '', '✗', '½', '½', '✗', '½', ''], said = ['done', '', '', 'missed', 'partial', 'partial', 'missed', 'partial', ''];
  for (const [compDate, settings, goal] of [['2026-07-26', {}, ['★Goal']], [null, { anchorMode: 'startDate', startDate: '2026-05-04' }, []]]) onCycleTab(compDate, '2026-05-10', root => {
    for (const [iso, day] of Object.entries(days)) Storage.setDay(Storage.activeId(), iso, ...day);
    const on = (draw, find) => { draw(root); return Object.keys(days).map(iso => find(root, iso)); };
    const cell = (_, iso) => root.querySelector(`[data-date="${iso}"]`);
    assertEq(on(renderCalendar, (_, iso) => cell(_, iso).textContent.replace(/[\s\d]/g, '')), signs, 'Cycle');
    assertEq(Object.keys(days).map(iso => /(done|partial|missed)$/.exec(cell(root, iso).ariaLabel)?.[0] ?? ''), said, 'for a screen reader');
    assertEq([...root.querySelectorAll('.phase-legend-item')].slice(5).map(el => el.textContent.trim()), ['✓Done', '½Partial', '✗Missed', ...goal]);
    if (compDate) assertEq(cell(root, compDate).textContent.replace(/\s/g, ''), '26★');
    assertEq(on(renderLog, (_, iso) => root.querySelector(`[data-log-toggle$=":${iso}"] .log-sign`)?.textContent ?? ''), signs, 'the Log');
    renderCalendar(root);
    cell(root, '2026-05-06').click();
    assert(/sick/.test(root.querySelector('.detail-card').textContent), 'the note is there, also without a mark');
  }, {}, settings);
});
