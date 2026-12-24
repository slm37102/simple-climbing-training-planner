// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday } from '../harness.js';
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

// ─── Log view ─────────────────────────────────────────────────────────────

const nextFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

// Opens the Charts tab and gives what was drawn, in CSS pixels, and the canvas with its title:
// { chartHangboard: { dots, texts, width, height, canvas, title }, … }.
async function drawnCharts() {
  const drawn = {}, proto = CanvasRenderingContext2D.prototype, { arc, fillText } = proto;
  const on = canvas => (drawn[canvas.id] = drawn[canvas.id] || { dots: [], texts: [] });
  proto.arc = function (x, y, ...rest) { on(this.canvas).dots.push({ x, y }); return arc.call(this, x, y, ...rest); };
  proto.fillText = function (text, x, y) { on(this.canvas).texts.push({ text: String(text), x, y }); return fillText.call(this, text, x, y); };
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    root.querySelector('[data-log-tab="charts"]').click();
    await nextFrames();
    for (const id in drawn) {
      const canvas = root.querySelector(`#${id}`);
      Object.assign(drawn[id], { canvas, width: canvas.offsetWidth, height: canvas.offsetHeight, title: canvas.previousElementSibling.textContent });
    }
    return drawn;
  } finally { Object.assign(proto, { arc, fillText }); root.remove(); }
}

// What a chart shows, read off its own axis: the value of each dot, and the numbers on the axis.
function readOff({ dots, texts }) {
  const axis = texts.filter(t => /^-?\d+$/.test(t.text)), [low, high] = [axis[0], axis.at(-1)];
  const valueAt = y => +low.text + (y - low.y) / (high.y - low.y) * (high.text - low.text);
  return { values: dots.map(d => Math.round(valueAt(d.y) * 10) / 10), axis: axis.map(t => +t.text) };
}

// "Hangboard Max Load": a week now holds two hang sessions, and two dots on one week drew
// a zigzag that looked like the load going up and down every few days (ADR-0026).
test('[IB-009] Log: the hangboard chart plots the heaviest hang of each week, once', async () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  const day = (iso, name, kg) => Storage.setDay(iso, { status: 'completed', exercises: [
    { name, kind: 'hangboard', actual: { kg, rpe: 8.5 } }, { name: 'Weighted pull-ups', kind: 'pullup', actual: { kg: 20 } }] });
  // Week, Monday kg, Thursday kg. Below zero is assistance, so less of it is heavier.
  const weeks = [[4, -6, -8], [5, 0, -2], [7, 12, 10], [8, 11, 13], [9, 12, 9]], heaviest = [-6, 0, 12, 13, 12];
  for (const [w, mon, thu] of weeks) {
    day(addIsoDays('2026-05-04', (w - 1) * 7), 'Max hangs (intro)', mon);
    day(addIsoDays('2026-05-04', (w - 1) * 7 + 3), 'Thursday max hangs (intro)', thu);
  }
  const drawn = await drawnCharts(), hangs = drawn.chartHangboard.dots;
  assertEq(hangs.length, weeks.length, 'one dot a week');
  // Up is heavier: compare every pair of weeks, whatever scale the axis picked.
  heaviest.forEach((kgA, a) => heaviest.forEach((kgB, b) => assertEq(Math.sign(hangs[b].y - hangs[a].y), Math.sign(kgA - kgB), `wk${weeks[a][0]} ${kgA} kg against wk${weeks[b][0]} ${kgB} kg`)));
  assertEq(drawn.chartPullup.dots.length, weeks.length * 2, 'the other charts are left alone');
});

test('[IB-094] REGRESSION: Log charts keep assisted loads inside the frame, and the axis says how much they are', async () => {
  const near = (a, b) => Math.abs(a - b) < 0.6;
  for (const kgs of [[-14, -13, -12.5, -10], [-8, -4, 1, 4], [10, 11, 12.5, 16], [12], [-3], [0], [150]]) {
    resetStorage();
    Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
    kgs.forEach((kg, i) => Storage.setDay(addIsoDays('2026-05-04', i * 7), { status: 'completed', exercises: [
      { name: 'Max hangs (intro)', kind: 'hangboard', actual: { kg, rpe: 8 } }, { name: 'Weighted pull-ups', kind: 'pullup', actual: { kg, rpe: 9 } }] }));
    const drawn = await drawnCharts();
    for (const [id, values] of [['chartHangboard', kgs], ['chartPullup', kgs], ['chartRpe', kgs.map(() => 8.5)]]) {
      const { dots, texts, height } = drawn[id], axis = texts.filter(t => /^-?\d+$/.test(t.text)).map(t => ({ value: +t.text, y: t.y }));
      assertEq(dots.length, values.length, `${id} ${kgs}`);
      assert(axis.length >= 2 && axis.length <= 6, `${id} ${kgs}: ${axis.length} numbers on the axis`);
      const top = axis.reduce((a, b) => (a.y < b.y ? a : b)), bottom = axis.reduce((a, b) => (a.y > b.y ? a : b));
      assert(top.y >= 0 && bottom.y <= height, `${id} ${kgs}: the whole axis is on the canvas`);
      const yOf = v => bottom.y + (v - bottom.value) / (top.value - bottom.value) * (top.y - bottom.y);
      axis.forEach(t => assert(near(t.y, yOf(t.value)), `${id} ${kgs}: ${t.value} stands where it belongs`));
      dots.forEach((d, i) => {
        assert(near(d.y, yOf(values[i])), `${id}: ${values[i]} is drawn at ${values[i]}`);
        assert(d.y >= top.y && d.y <= bottom.y, `${id}: ${values[i]} is inside the frame`);
      });
      if (bottom.value < 0 && top.value > 0) assert(axis.some(t => t.value === 0), `${id} ${kgs}: zero is on the axis`);
      if (id === 'chartRpe') assert(top.value === 10 && bottom.value >= 0, `RPE goes from 0 to 10: ${top.value}`);
    }
  }
});

// The charts of a plan that starts on 2026-05-04.
function chartsOf(days, settings = {}) {
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04', ...settings });
  for (const [iso, day] of Object.entries(days)) Storage.setDay(iso, day);
  return drawnCharts();
}
const lifted = (kind, kg, rpe) => ({ kind, name: { hangboard: 'Max hangs (intro)', pullup: 'Weighted pull-ups' }[kind], actual: { kg, rpe } });

test('[IB-094] Log: the kg charts leave the max tests out, and their titles say so', async () => {
  const drawn = await chartsOf({
    '2026-06-08': { status: 'completed', exercises: [ // the retest Monday, and training after it
      { kind: 'test', name: 'Max 10s hang on 20mm edge', actual: { kg: 25, rpe: 9.5 } }, { kind: 'test', name: '1RM weighted pull-up', actual: { kg: 37, rpe: 9.5 } }] },
    '2026-06-11': { status: 'completed', exercises: [lifted('hangboard', 6, 8.5), lifted('pullup', 14, 9)] }
  });
  const seen = Object.fromEntries(Object.values(drawn).map(chart => [chart.title, readOff(chart).values]));
  assertEq(seen, { 'Heaviest training hang of the week · kg': [6], 'Weighted pull-ups in training · kg': [14], 'Average RPE by Week': [9.1] });
});

test('[IB-094] Log charts: a plan longer than 12 weeks fits, up to its last week', async () => {
  const { dots, texts, width } = (await chartsOf({
    '2026-05-04': { status: 'completed', exercises: [lifted('hangboard', 10, 8)] },
    '2026-08-17': { status: 'completed', exercises: [lifted('hangboard', 12, 8)] }
  }, { cycleWeeks: 16 })).chartHangboard;
  const [first, last] = ['W1', 'W16'].map(week => texts.find(t => t.text === week)?.x);
  assertEq(dots.map(d => d.x), [first, last]);
  assert(last < width, `week 16 is at ${last} of ${width} px`);
});

test('[IB-094] Log charts are drawn in the pixels of the screen, so they are sharp on a phone', async () => {
  const real = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });
  try {
    const { canvas, width, height, dots: [dot] } = (await chartsOf({ '2026-05-25': { status: 'completed', exercises: [lifted('hangboard', 10, 8)] } })).chartHangboard;
    assertEq([canvas.width, canvas.height], [width * 3, height * 3]);
    const [r, g, b] = canvas.getContext('2d').getImageData(Math.round(dot.x * 3), Math.round(dot.y * 3), 1, 1).data;
    assertEq('#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''), Storage.getActivePlan().color.toLowerCase(), 'the dot is where the drawing says');
  } finally { Object.defineProperty(window, 'devicePixelRatio', real); }
});

test('[IB-094] Log: an effort outside 1–10 that is already stored counts nowhere, and its chart keeps its axis', async () => {
  // A week each: the efforts of its Monday's exercises.
  const weeks = (...efforts) => Object.fromEntries(efforts.map((list, i) => [addIsoDays('2026-05-04', i * 7),
    { status: 'completed', exercises: list.map(rpe => lifted('hangboard', 10, rpe)) }]));
  const slips = weeks([8.5, 85], [0], [11, 6, 7]);
  assertEq(readOff((await chartsOf(slips)).chartRpe).values, [8.5, 6.5]);
  assert(phaseLines(slips)[0].includes('Avg RPE: 7.2'), phaseLines(slips)[0]);
  // Nothing left to draw. The pull-up chart is empty too, and the hangs beside them are not.
  const { chartRpe, chartPullup, chartHangboard } = await chartsOf(weeks([85]));
  assertEq([readOff(chartRpe), readOff(chartPullup)], [{ values: [], axis: [4, 6, 8, 10] }, { values: [], axis: [0, 20, 40, 60] }]);
  assertEq(readOff(chartHangboard).values, [10]);
});

test('[IB-097] Log charts: after "Extend plan" the weeks go on from where they were', async () => {
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04', extensions: [{ from: '2026-06-15', days: 14 }] });
  // Weeks 1, 4 and, two weeks later than first planned, 5.
  for (const iso of ['2026-05-04', '2026-05-25', '2026-06-15']) Storage.setDay(iso, { status: 'completed', exercises: [{ name: 'Max hangs (intro)', kind: 'hangboard', actual: { kg: 10, rpe: 8 } }] });
  const [w1, w4, w5] = (await drawnCharts()).chartHangboard.dots.map(d => d.x);
  assert(Math.abs((w5 - w1) - (w4 - w1) * 4 / 3) < 0.5, `${w1} ${w4} ${w5}`);
});

test('[IB-094] Log: opening another tab before the charts are drawn leaves that tab alone', async () => {
  const errors = [], note = e => errors.push(e.message);
  window.addEventListener('error', note);
  try {
    for (const days of [{}, { '2026-05-04': { status: 'completed', exercises: [{ name: 'Max hangs', kind: 'hangboard', actual: { kg: 10, rpe: 8 } }] } }]) {
      resetStorage();
      Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04' });
      for (const [iso, day] of Object.entries(days)) Storage.setDay(iso, day);
      const root = document.createElement('div');
      document.body.appendChild(root);
      try {
        renderLog(root);
        const feed = root.querySelector('#logContent').innerHTML;
        root.querySelector('[data-log-tab="charts"]').click();
        root.querySelector('[data-log-tab="feed"]').click();
        await nextFrames();
        assert(root.querySelector('#logContent').innerHTML === feed, 'the feed is as it was');
        root.querySelector('[data-log-tab="charts"]').click();
      } finally { root.remove(); } // off to another page of the app
      await nextFrames();
    }
    assertEq(errors, []);
  } finally { window.removeEventListener('error', note); }
});

test('Log: feed is read-only — expand shows detail, no edit affordance', () => {
  resetStorage();
  Storage.setDay('2026-05-18', {
    sessionId: 'mon-hangboard-base',
    phase: 'base',
    status: 'partial',
    sessionFeel: 3,
    exercises: [
      { name: 'Hangboard', kind: 'hangboard', actual: { kg: 25, sets: 4, reps: 5, rpe: 7 } }
    ]
  });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    const toggle = root.querySelector('[data-log-toggle]');
    assert(toggle, 'feed row missing');
    toggle.click(); // expand
    assert(root.innerHTML.includes('25kg'), 'expanded detail should show the logged kg');
    // The in-feed edit form was removed deliberately (edit past days via the
    // Today tab date navigation) — no edit affordance may come back.
    assert(!root.querySelector('[data-edit-log]'),  'no Edit button in read-only feed');
    assert(!root.querySelector('[data-edit-form]'), 'no edit form in read-only feed');
    toggle.click(); // collapse still works
    assert(!root.innerHTML.includes('25kg') || root.querySelector('[data-log-toggle]'), 'collapse re-renders');
  } finally { root.remove(); }
});

test('[IB-044] Log: the charts come with the hardest climbs of every test, newest first, also without anything to chart', async () => {
  const list = async (climbs, day) => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04' });
    Storage.setGlobalBenchmarks({ climbs });
    if (day) Storage.setDay('2026-05-07', day);
    const root = document.createElement('div');
    document.body.appendChild(root);
    try {
      renderLog(root);
      root.querySelector('[data-log-tab="charts"]').click();
      await nextFrames();
      const card = root.querySelector('[data-climbs]');
      return [card && [...card.querySelectorAll('.bench-row')].map(row => [...row.children].map(el => el.textContent)), root.querySelectorAll('canvas').length, /No data logged yet/.test(root.textContent)];
    } finally { root.remove(); }
  };
  const climbs = { '2001-05-07': { boulder: ['V5', 1] }, '2002-01-07': { boulder: ['V6', 4], route: ['7a+', null] }, '2001-07-30': { boulder: null, route: ['7a', 12] }, '2001-06-11': { boulder: null } };
  const expected = [['Mon Jan 7, 2002', 'V6, 4 goes · 7a+'], ['Mon Jul 30, 2001', '7a, 12 goes'], ['Mon May 7, 2001', 'V5, 1 go']];
  assertEq(await list(climbs), [expected, 0, true], 'nothing to chart yet');
  assertEq(await list(climbs, { status: 'completed', exercises: [lifted('hangboard', 6, 8)] }), [expected, 3, false], 'beside the charts');
  assertEq(await list(undefined), [null, 0, true], 'no climbs, no card');
  assertEq((await list({ '2001-06-11': { boulder: null } }))[0], null, 'taken back');
});

test('[IB-044] Log: a test in the feed shows the climbs that were entered there', () => {
  resetStorage();
  Storage.setGlobalBenchmarks({ climbs: { '2026-06-08': { boulder: ['V6', 4], route: ['7a', 1] } } });
  const day = { sessionId: 'mon-retest', status: 'completed', exercises: [{ name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 25 } }, { name: 'Hardest climbs', kind: 'climbs', actual: {}, notes: 'both outside' }] };
  Storage.setDay('2026-06-08', day);
  Storage.setDay('2026-05-04', day);
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    for (let i = 0; i < 2; i++) root.querySelectorAll('[data-log-toggle]')[i].click();
    const lines = [...root.querySelectorAll('li')].map(li => li.textContent).filter(line => /climbs/.test(line));
    assertEq(lines, ['Hardest climbs: V6, 4 goes · 7a, 1 go — both outside', 'Hardest climbs — both outside']);
  } finally { root.remove(); }
});

test('[IB-008] a day that only has a belayer answer is planned, not logged: Log skips it, Profile does not count it', () => {
  resetStorage();
  Storage.setDay('2026-06-18', { belayer: true, status: 'partial', sessionId: 'thu-lead-redpoint', exercises: [{ name: 'Redpoint attempts', kind: 'route', actual: { reps: 3 } }] });
  Storage.setDay('2026-06-20', { belayer: true });
  Storage.setDay('2026-06-25', { belayer: null }); // answered, then cleared
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    const rows = [...root.querySelectorAll('[data-log-toggle]')];
    assertEq(rows.map(r => r.dataset.logToggle.split(':')[1]), ['2026-06-18']);
    assert(/thu-lead-redpoint/.test(rows[0].textContent), 'the logged day is listed under its lead session');
    renderProfile(root);
    assert(/· 1 day logged/.test(root.querySelector('.pl-sub').textContent), 'Profile: ' + root.querySelector('.pl-sub').textContent);
  } finally { root.remove(); }
});

test('[IB-095] a day with only a dismissed signal is not a logged day, but a check-in outside the plan is', () => {
  resetStorage();
  Storage.setDay('2026-06-18', Monitoring.dismissPatch(null, 'rpeDrift', { key: 'rpe-high' }));
  Storage.setDay('2026-06-20', Monitoring.dismissPatch({ belayer: false }, 'rpeDrift', { key: 'rpe-high' }));
  Storage.setDay('2026-06-22', { sessionId: 'out-of-cycle', readiness: { pain: { value: 4 } } }); // the pain row on a page without a session
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    assertEq([...root.querySelectorAll('[data-log-toggle]')].map(r => r.dataset.logToggle.split(':')[1]), ['2026-06-22']);
    renderProfile(root);
    assert(/· 1 day logged/.test(root.querySelector('.pl-sub').textContent), 'Profile: ' + root.querySelector('.pl-sub').textContent);
  } finally { root.remove(); }
});

test('[IB-104] a long plan name does not make the Log page wider than the phone', () => {
  resetStorage();
  Storage.updatePlan(Storage.getActivePlan().id, { name: 'Autumn trip to Railay with the whole gym crew, second attempt' });
  const root = document.createElement('div');
  root.style.width = '366px';
  document.body.appendChild(root);
  try {
    renderLog(root);
    const right = sel => Math.round(root.querySelector(sel).getBoundingClientRect().right - root.getBoundingClientRect().left);
    assert(right('#logPlanFilter') <= 366, `the plan filter ends at ${right('#logPlanFilter')} px`);
  } finally { root.remove(); }
});

test('[IB-095] results from an old record, without a status or a session id, are still a logged day', () => {
  resetStorage();
  Storage.setDay('2026-06-18', { exercises: [{ name: 'Repeaters', kind: 'hangboard', actual: { kg: 62, rpe: 9 } }] });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    assertEq([...root.querySelectorAll('[data-log-toggle]')].map(r => r.dataset.logToggle.split(':')[1]), ['2026-06-18']);
    renderProfile(root);
    assert(/· 1 day logged/.test(root.querySelector('.pl-sub').textContent), 'Profile: ' + root.querySelector('.pl-sub').textContent);
  } finally { root.remove(); }
  const plan = { ...Storage.getActivePlan(), createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 } };
  assertEq(Replan.detectGap(plan, '2026-06-22'), null, 'and training, so there is no gap to make up for');
});

// ─── IB-091 / ADR-0028: a plan that ends on the comp ──────────────────────

// Renders Today and then the Log on `today`, with a 12-week plan. comp: null for a start date.
function onLogTab(comp, today, days, fn) {
  withToday(today, () => {
    resetStorage();
    Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: comp ? 'compDate' : 'startDate', compDate: comp, startDate: comp ? null : '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
    for (const [iso, day] of Object.entries(days)) Storage.setDay(iso, day);
    const root = document.createElement('div');
    document.body.appendChild(root);
    try { fn(root); } finally { root.remove(); sessionStorage.removeItem('todaySelectedDate'); }
  });
}

test('[IB-091] Log: comp day is listed by its name and has no offer to cut the week', () => {
  const comp = '2026-07-25';
  const tired = Object.fromEntries(Array.from({ length: 28 }, (_, i) => {
    const v = i < 7 ? 2 : 4;
    return [addIsoDays(comp, -i), { readiness: { sleep: v, soreness: v, fatigue: v } }];
  }));
  onLogTab(comp, comp, tired, root => {
    renderToday(root);
    root.querySelector('#markCompleted').click();
    renderLog(root);
    const row = root.querySelector(`[data-log-toggle$=":${comp}"]`).textContent;
    assert(/Comp day/.test(row) && !/goal-day/.test(row), row);
    assertEq(root.querySelector('[data-log-signal]'), null);
  });
  onLogTab(addIsoDays(comp, 1), comp, tired, root => {
    renderLog(root);
    assert(root.querySelector('[data-log-signal-accept="readinessTrend"]'), 'fixture: the day before a comp still has it');
  });
});

test('[IB-093] Log: a stored day whose key is no date breaks no page, with a comp or without', () => {
  const done = { week: 1, sessionId: 'mon-hangboard-base', status: 'completed', exercises: [{ kind: 'hangboard', name: 'Max hangs', actual: { kg: 5, sets: 2, rpe: 8 } }] };
  for (const comp of ['2026-07-25', null]) for (const key of ['NaN-NaN-NaN', '20266-05-04']) {
    onLogTab(comp, '2026-06-01', { '2026-05-11': done, [key]: done }, root => {
      // What only that tab shows. A tab that breaks keeps the content of the one before.
      for (const [tab, own] of [['phases', '.badge.taper'], ['feed', '[data-log-toggle]']]) {
        renderLog(root);
        root.querySelector(`[data-log-tab="${tab}"]`).click();
        assert(root.querySelector(`#logContent ${own}`), `${tab} opens, ${comp} ${key}`);
      }
    });
  }
});

test('[IB-091] Log: the taper expects the sessions its last week has, and the comp is not one of them', () => {
  const done = { status: 'completed', exercises: [{ kind: 'hangboard', name: 'Near-max hangs', actual: { kg: 25, sets: 2, rpe: 8 } }] };
  const taperOn = (comp, days) => {
    let text;
    onLogTab(comp, '2026-07-27', days, root => {
      renderLog(root);
      root.querySelector('[data-log-tab="phases"]').click();
      text = [...root.querySelectorAll('.badge.taper')].at(-1).parentElement.textContent;
    });
    return /\d+\/\d+ sessions/.exec(text)[0];
  };
  // Monday, Thursday and Saturday, less the comp, the full rest before it and the light day.
  const expected = { '2026-07-20': 2, '2026-07-21': 3, '2026-07-22': 3, '2026-07-23': 1, '2026-07-24': 1, '2026-07-25': 2, '2026-07-26': 2 };
  for (const [comp, n] of Object.entries(expected)) {
    const monday = comp < '2026-07-23' ? '2026-07-13' : '2026-07-20';
    assertEq(taperOn(comp, { [monday]: done, [comp]: { status: 'completed', sessionId: 'goal-day', phase: 'taper', exercises: [] } }), `1/${n} sessions`, comp);
  }
  assertEq(taperOn(null, { '2026-07-20': done }), '1/2 sessions', 'with a start date the last Saturday is the full rest before the last day');
});

// The Phases tab, a line per phase: "3/18 sessions · Avg RPE: 7.5 · Vol: 12 sets".
function phaseLines(days, settings = {}) {
  let lines;
  onLogTab(null, '2026-06-20', days, root => {
    Storage.setPlanSettings(Storage.getActivePlan().id, settings);
    renderLog(root);
    root.querySelector('[data-log-tab="phases"]').click();
    lines = ['base', 'build', 'peak', 'taper'].map(phase =>
      [...root.querySelector(`#logContent .badge.${phase}`).parentElement.children].slice(2).map(el => el.textContent).join(' · '));
  });
  return lines;
}

test('[IB-101] REGRESSION: Log Phases counts the main sessions that were done, each once, and nothing else', () => {
  const day = (status, actual = {}, more = {}) => ({ status, sessionId: 'x', exercises: [{ kind: 'boulder', name: 'Session', actual }], ...more });
  const base = (days, settings) => /\d+\/\d+ sessions/.exec(phaseLines(days, settings)[0])[0];
  const week1 = {
    '2026-05-04': day('completed', { rpe: 8 }),                     // Monday
    '2026-05-05': day('completed', { done: true }),                 // Tuesday: a light day
    '2026-05-06': { status: 'rest', readiness: { pain: { value: 1 } } },
    '2026-05-07': day('partial', {}, { readiness: { sleep: 3 } }),  // Thursday: a check-in, nothing trained
    '2026-05-09': day('completed'),                                 // Saturday: marked completed, no numbers
    '2026-05-10': day('partial', { done: true }),                   // Sunday: optional
    '2026-05-11': day('partial', { rpe: 7 }),                       // Monday: half logged
    '2026-05-14': day('missed')
  };
  assertEq(base(week1), '3/18 sessions');
  // Week 5 was half done when the break came, and runs again after it.
  const again = { '2026-06-01': day('completed'), '2026-06-15': day('completed'), '2026-06-18': day('completed') };
  assertEq(base(again, { extensions: [{ from: '2026-06-15', days: 14 }] }), '2/18 sessions');
});

test('[IB-101] Log Phases: a plan without dates still has its sessions, and the ones done before the dates were cleared', () => {
  const undated = { startDate: null };
  const perPhase = settings => phaseLines({}, { ...undated, ...settings }).map(line => line.split(' ')[0]);
  assertEq(perPhase({}), ['0/18', '0/9', '0/6', '0/3']);
  assertEq(perPhase({ cycleWeeks: 16, peakType: 'trip' }), ['0/24', '0/12', '0/6', '0/6']);
  const done = (iso, phase) => ({ [iso]: { status: 'completed', week: 1, phase, exercises: [{ kind: 'route', name: 'Session', actual: { rpe: 8 } }] } });
  // Monday, Thursday, a light Tuesday and an optional Sunday; a Monday with only a check-in; the first Monday of Build.
  const days = { ...done('2026-05-04', 'base'), ...done('2026-05-07', 'base'), ...done('2026-05-05', 'base'), ...done('2026-05-10', 'base'),
    '2026-05-11': { week: 2, phase: 'base', painCheckIn: { level: 1 } }, ...done('2026-06-15', 'build') };
  const [base, build] = phaseLines(days, undated);
  assertEq([base, build], phaseLines(days).slice(0, 2), 'the same as with the dates');
  assert(base.startsWith('2/18') && build.startsWith('1/9'), `${base} | ${build}`);
});

test('[IB-101] Log Phases: results count the same in the sessions, the effort and the sets, whatever the day is marked', () => {
  const day = status => ({ '2026-05-18': { status, exercises: [{ kind: 'pullup', name: 'Weighted pull-ups', actual: { kg: 6, sets: 5, reps: 5, rpe: 9 } }] } });
  for (const status of ['completed', 'partial', 'missed', undefined]) assertEq(phaseLines(day(status))[0], '1/18 sessions · Avg RPE: 9.0 · Vol: 5 sets', status);
  assertEq(phaseLines({ '2026-05-18': { status: 'missed', exercises: [{ kind: 'pullup', name: 'Weighted pull-ups', actual: {}, notes: 'Shoulder hurt, skipped' }] } })[0], '0/18 sessions · Avg RPE: —', 'a note alone is no session');
});
