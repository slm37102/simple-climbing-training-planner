// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { TweakReturn } from '../../js/tweak-return.js';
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

// ─── Log view ─────────────────────────────────────────────────────────────

const nextFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

// Opens the Charts tab, with a range or as it opens, and gives what was drawn, in CSS pixels, and the canvas with its title:
// { chartHangboard: { dots, texts, width, height, canvas, title }, … }.
async function drawnCharts(render = renderLog, range) {
  const drawn = {}, proto = CanvasRenderingContext2D.prototype, { arc, fillText } = proto;
  const on = canvas => (drawn[canvas.id] = drawn[canvas.id] || { dots: [], texts: [] });
  proto.arc = function (x, y, ...rest) { on(this.canvas).dots.push({ x, y }); return arc.call(this, x, y, ...rest); };
  proto.fillText = function (text, x, y) { on(this.canvas).texts.push({ text: String(text), x, y }); return fillText.call(this, text, x, y); };
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    render(root);
    root.querySelector('[data-log-tab="charts"]').click();
    await nextFrames();
    if (range) {
      for (const id in drawn) delete drawn[id];
      root.querySelector(`[data-chart-range="${range}"]`).click();
      await nextFrames();
    }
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
function chartsOf(days, settings = {}, render) {
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04', ...settings });
  for (const [iso, day] of Object.entries(days)) Storage.setDay(iso, day);
  return drawnCharts(render);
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
    // A copy of its own: in Safari's engine, code that has run a few times keeps the old number.
    const { renderLog: render } = await import('../../js/views/log.js?pixels');
    const { canvas, width, height, dots: [dot] } = (await chartsOf({ '2026-05-25': { status: 'completed', exercises: [lifted('hangboard', 10, 8)] } }, {}, render)).chartHangboard;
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
    Storage.setGlobalBenchmarks(climbs);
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
  const climbs = { 'climbs/2001-05-07/boulder': 'V5', 'climbs/2002-01-07/route': '7a+', 'climbs/2002-01-07/boulder': 'V6', 'climbs/2001-07-30/boulder': null, 'climbs/2001-07-30/route': '7a', 'climbs/2001-06-11/boulder': null };
  const expected = [['Mon 7 Jan 2002', 'V6 · 7a+'], ['Mon 30 Jul 2001', '7a'], ['Mon 7 May 2001', 'V5']];
  assertEq(await list(climbs), [expected, 0, true], 'nothing to chart yet');
  assertEq(await list(climbs, { status: 'completed', exercises: [lifted('hangboard', 6, 8)] }), [expected, 3, false], 'beside the charts');
  assertEq(await list({}), [null, 0, true], 'no climbs, no card');
  assertEq((await list({ 'climbs/2001-06-11/boulder': null }))[0], null, 'taken back');
});

test('[IB-044] Log: the feed shows the climbs of a day by its date, also when the version from before stored it', () => {
  resetStorage();
  Storage.setGlobalBenchmarks({ 'climbs/2026-05-04/boulder': 'V5', 'climbs/2026-06-08/boulder': 'V6', 'climbs/2026-06-08/route': '7a', 'climbs/2026-07-28/boulder': 'V7' });
  const hang = { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 25 } }, card = { name: 'Hardest climbs', kind: 'climbs', actual: {}, notes: 'both outside' };
  // That version has no such card. On 2 March nothing was entered on it, and on 28 July nothing but climbs was.
  for (const [iso, exercises] of [['2026-03-02', [hang, card]], ['2026-05-04', [hang]], ['2026-06-08', [hang, card]]]) Storage.setDay(iso, { sessionId: 'mon-retest', status: 'completed', exercises });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    for (let i = 0; i < 3; i++) root.querySelectorAll('[data-log-toggle]')[i].click();
    const HANG = 'Max 10s hang on 20mm edge: @ 25kg', entries = [...root.querySelectorAll('#feedList .card')].map(entry => [...entry.querySelectorAll('li')].map(li => li.textContent));
    assertEq(entries, [[HANG, 'Hardest climbs: V6 · 7a — both outside'], [HANG, 'Hardest climbs: V5'], [HANG, 'Hardest climbs — both outside']]);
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
    assert(/Redpoint attempts/.test(rows[0].textContent), 'the logged day is listed under its lead session');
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

test('[IB-165] charts without a point say why: nothing logged at all, nothing in this cycle yet, or nothing in the last weeks', async () => {
  const cycle = datesSnapToMonday(datesToday()), last = addIsoDays(cycle, -77), before = [last, addIsoDays(last, 7)];
  const said = async (range, startDate, days, actual = { kg: 10, rpe: 8 }) => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate, cycleWeeks: 12 });
    for (const iso of days) Storage.setDay(iso, { status: 'completed', exercises: [{ name: 'Max hangs', kind: 'hangboard', actual }] });
    const root = document.body.appendChild(document.createElement('div'));
    try {
      renderLog(root);
      root.querySelector('[data-log-tab="charts"]').click();
      root.querySelector(`[data-chart-range="${range}"]`).click();
      await nextFrames();
      return root.querySelector('#logContent > p')?.textContent ?? null;
    } finally { root.remove(); }
  };
  assertEq(await said('all', cycle, []), 'No data logged yet. Complete sessions to see charts.');
  for (const range of ['all', '4w']) assertEq(await said(range, last, before, {}), 'No loads or efforts logged yet. Enter kilos or RPE to see charts.', `IB-177: completed without numbers, ${range}`);
  for (const range of ['all', '4w']) assertEq(await said(range, cycle, before), 'The charts show the current cycle, and it has no loads or efforts yet. Earlier ones are in the Feed.', range);
  assertEq(await said('4w', last, before), 'No data in the last 4w. Try a wider range.');
  assertEq(await said('all', last, before), null, 'fixture: here they are drawn');
  resetStorage();
});

test('[IB-214] Log charts: the axis goes over the chosen weeks and no others, and each dot stands at its week', async () => {
  const monday = datesSnapToMonday(datesToday()), upTo = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  // Each plan: its length, the week it is in today (a later one: it is over), and the weeks with a hang.
  const weeksOn = async (range, ...plans) => {
    resetStorage(); // leaves a plan without dates
    for (const [cycleWeeks, week, hangs = upTo(1, Math.min(week, cycleWeeks))] of plans) {
      const start = addIsoDays(monday, (1 - week) * 7), id = Storage.addPlan({ name: 'Plan', anchorMode: 'startDate', startDate: start });
      Storage.setPlanSettings(id, { cycleWeeks });
      for (const w of hangs) Storage.setDay(id, addIsoDays(start, (w - 1) * 7), { status: 'completed', exercises: [lifted('hangboard', 10, 8)] });
    }
    const { chartHangboard, chartRpe } = await drawnCharts(renderLog, range);
    const [hangs, efforts] = [chartHangboard, chartRpe].map(({ dots, texts }) => {
      const axis = texts.filter(t => /^W\d+$/.test(t.text)).map(t => ({ week: +t.text.slice(1), x: t.x })), [first, last] = [axis[0], axis.at(-1)];
      return [axis.map(t => t.week), dots.map(d => Math.round((first.week + (d.x - first.x) / (last.x - first.x) * (last.week - first.week)) * 100) / 100)];
    });
    assertEq(efforts, hangs, 'one axis for all charts');
    return hangs;
  };
  const running = [40, 26], over = [12, 14], empty = [24, 0, []];
  assertEq(await weeksOn('4w', running), [[23, 24, 25, 26], upTo(23, 26)]);
  assertEq(await weeksOn('8w', running), [[19, 21, 24, 26], upTo(19, 26)]);
  assertEq(await weeksOn('12w', running), [[15, 19, 22, 26], upTo(15, 26)]);
  assertEq(await weeksOn('all', running), [[1, 14, 27, 40], upTo(1, 26)]);
  assertEq(await weeksOn('4w', [40, 26, [24]]), [[23, 24, 25, 26], [24]], 'a week without a hang keeps its place');
  assertEq(await weeksOn('4w', [40, 26, [24, 27]]), [[23, 24, 26, 27], [24, 27]], 'the session of next Monday, done early, is there too');
  assertEq(await weeksOn('4w', over), [[9, 10, 11, 12], upTo(9, 12)], 'its last weeks');
  // In the second week of eight: there are no four weeks behind it, and no twelve at all.
  assertEq(await weeksOn('4w', [8, 2]), [[1, 2, 3, 4], [1, 2]]);
  for (const range of ['8w', '12w', 'all']) assertEq(await weeksOn(range, [8, 2]), [[1, 3, 6, 8], [1, 2]], range);
  // Plans side by side: from the first week that one of them shows to the last. A plan with nothing to show does not count.
  assertEq(await weeksOn('4w', empty, running), [[23, 24, 25, 26], upTo(23, 26)]);
  assertEq(await weeksOn('all', [16, 10], [8, 6], empty), [[1, 6, 11, 16], [...upTo(1, 10), ...upTo(1, 6)]]);
  resetStorage();
});

test('[IB-288] Log charts: "4W" means the last four weeks on the calendar, for all plans together', async () => {
  const monday = datesSnapToMonday(datesToday()), mondays = (...weeks) => weeks.map(w => new Date(addIsoDays(monday, w * 7) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep'));
  // Each plan: its length, the week it is in today (a later one: it is over), the weeks with a hang, more settings, and the weeks with a heavy one.
  // What is drawn: the names on the axis, where the dots stand on it from 0 to 1, and the plans in the legend. Or the note instead.
  let highest;
  const drawn = async (range, ...plans) => {
    resetStorage();
    plans.forEach(([cycleWeeks, week, hangs = Array.from({ length: Math.min(week, cycleWeeks) }, (_, i) => i + 1), settings, heavy = []], i) => {
      const start = addIsoDays(monday, (1 - week) * 7), id = Storage.addPlan({ name: `Plan ${i}`, anchorMode: 'startDate', startDate: start });
      Storage.setPlanSettings(id, { cycleWeeks, ...settings });
      for (const w of hangs) Storage.setDay(id, addIsoDays(start, (w - 1) * 7), { status: 'completed', exercises: [lifted('hangboard', heavy.includes(w) ? 40 : 10, 8)] });
    });
    let more;
    const { chartHangboard } = await drawnCharts(root => {
      renderLog(root);
      more = () => [[...root.querySelectorAll('.plan-legend-item')].map(item => item.textContent.trim()), root.querySelector('#logContent > p')?.textContent];
    }, range).then(charts => charts, () => ({}));
    const [legend, note] = more();
    if (note) return note;
    const { dots, texts } = chartHangboard, axis = texts.filter(t => !/^-?\d+$/.test(t.text)), [first, last] = [axis[0].x, axis.at(-1).x];
    highest = Math.max(...readOff(chartHangboard).values);
    return [axis.map(t => t.text), dots.map(d => Math.round((d.x - first) / (last - first) * 100) / 100), legend];
  };
  const both = ['Plan 0', 'Plan 1'];
  assertEq(await drawn('4w', [12, 14], [12, 2]), [mondays(-3, -2, -1, 0), [0, .33, .67, 1], both], 'one plan and the next: in the order they were trained');
  assertEq(await drawn('4w', [12, 2], [12, 30]), [['W1', 'W2', 'W3', 'W4'], [0, .33], []], 'a plan from months ago is none of the last weeks');
  assertEq(await drawn('4w', [8, 6], [16, 10]), [mondays(-3, -2, -1, 0), [0, .33, .67, 1, 0, .33, .67, 1], both], 'side by side');
  assertEq(await drawn('12w', [12, 14], [12, 2]), [mondays(-11, -7, -4, 0), [...Array.from({ length: 10 }, (_, i) => Math.round(i / 11 * 100) / 100), .91, 1], both]);
  // The axis goes by the weeks of the plan if there is one plan, and has the dots of all of them.
  for (const week of [14, 15]) assertEq(await drawn('4w', [12, week], [12, 1, []]), [['W9', 'W10', 'W11', 'W12'], [0, .33, .67, 1], []], 'the new plan has nothing yet');
  assertEq(await drawn('4w', [12, 16], [12, 1, []]), 'No data in the last 4w. Try a wider range.');
  assertEq(await drawn('4w', [12, 14], [12, 40]), [['W9', 'W10', 'W11', 'W12'], [0, .33, .67, 1], []], 'none is running: the last weeks of the last one');
  assertEq(await drawn('4w', [12, 14], [12, -1, []]), [['W9', 'W10', 'W11', 'W12'], [0, .33, .67, 1], []], 'nor does one that is still to start count');
  assertEq(await drawn('4w', [12, 30], [12, 2, []]), 'No data in the last 4w. Try a wider range.');
  assertEq((await drawn('all', [12, 30], [12, 2]))[2], both, 'all of them, by their own weeks');
  // Extended by two weeks after a break: weeks 5 and 6 come twice. Only the second time is one of the last weeks, whatever the first one had.
  const back = { extensions: [{ from: addIsoDays(monday, -7), days: 14 }] };
  assertEq(await drawn('4w', [12, 8, [2, 3, 4, 7, 8], back]), [['W5', 'W6', 'W7', 'W8'], [0, .33], []]);
  const twice = [12, 9, undefined, { extensions: [{ from: addIsoDays(monday, -21), days: 14 }] }, [4, 5]]; // weeks 4 and 5, first with 40 kg and then with 10
  assertEq([await drawn('4w', twice), highest], [[['W4', 'W5', 'W6', 'W7'], [0, .33, .67, 1], []], 10]);
  await drawn('all', twice);
  assertEq(highest, 40, 'fixture');
  // A comp on a Wednesday makes the last week longer: twelve weeks of the plan, thirteen on the calendar.
  const comp = { anchorMode: 'compDate', compDate: addIsoDays(monday, 2), startDate: null };
  for (const [range, names, dots] of [['4w', ['W9', 'W10', 'W11', 'W12'], 4], ['8w', ['W5', 'W7', 'W10', 'W12'], 8], ['12w', ['W1', 'W5', 'W8', 'W12'], 12]]) {
    const [axis, at] = await drawn(range, [12, 13, undefined, comp]);
    assertEq([axis, at.length, at[0], at.at(-1)], [names, dots, 0, 1], range);
  }
  resetStorage();
});

test('[IB-289] the Log says where the earlier cycles of a plan are: Charts and Phases show only the current one', async () => {
  let note;
  const monday = datesSnapToMonday(datesToday()), lines = async (startDate, ...days) => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate, cycleWeeks: 12 });
    for (const iso of days) Storage.setDay(iso, { status: 'completed', exercises: [lifted('hangboard', 10, 8)] });
    const root = document.body.appendChild(document.createElement('div'));
    try {
      renderLog(root);
      const said = [];
      for (const tab of ['charts', 'phases']) {
        root.querySelector(`[data-log-tab="${tab}"]`).click();
        await nextFrames();
        said.push(root.querySelector('[data-earlier-cycles]')?.textContent.trim() ?? null);
        if (tab === 'charts') note = root.querySelector('#logContent > p')?.textContent;
      }
      return said;
    } finally { root.remove(); }
  };
  const [now, last, before] = [monday, addIsoDays(monday, -84), addIsoDays(monday, -77)], inFeed = 'The charts show the current cycle of a plan. Earlier ones are in the Feed.';
  assertEq(await lines(now, now, last, before), [inFeed, '2 sessions from before this cycle are in the Feed.']);
  assertEq(await lines(now, now, last), [inFeed, '1 session from before this cycle is in the Feed.']);
  assertEq(await lines(last, last, before), [null, null], 'nothing is left out');
  assertEq(await lines(last, last, now), [null, null], 'the retest in the week after the plan is no earlier cycle');
  assertEq((await lines(now, last))[1], '1 session from before this cycle is in the Feed.', 'nothing done in this one yet');
  const empty = 'The charts show the current cycle, and it has no loads or efforts yet. Earlier ones are in the Feed.';
  assertEq(note, empty);
  await lines(null, last);
  assertEq(note, empty, 'the dates of the plan were taken out in Profile');
  resetStorage();
});

test('[IB-229] Log charts: with several plans in them, a legend says which colour is which', async () => {
  const start = datesSnapToMonday(datesToday());
  const legendOf = async (...plans) => {
    resetStorage(); // leaves a plan without dates
    for (const [name, color, actual] of plans) {
      const id = Storage.addPlan({ name, color, anchorMode: 'startDate', startDate: start });
      if (actual) Storage.setDay(id, start, { status: 'completed', exercises: [{ ...lifted('pullup'), actual }] });
    }
    const root = document.body.appendChild(document.createElement('div'));
    try {
      renderLog(root);
      // Twice before the first drawing, as in a tab in the background, where drawings wait.
      for (const tab of ['charts', 'charts']) root.querySelector(`[data-log-tab="${tab}"]`).click();
      await nextFrames();
      return [...root.querySelectorAll('#logContent .plan-legend-item')].map(item => [item.textContent.trim(), item.querySelector('.plan-dot').style.background]);
    } finally { root.remove(); }
  };
  const lead = ['Lead 7b', '#3FB6A8', { kg: 10 }], trip = ['Trip <b>7A</b>', '#F0607A', { rpe: 8 }], nothing = ['Next year', '#8A93F0', null];
  assertEq(await legendOf(lead, trip, nothing), [['Lead 7b', 'rgb(63, 182, 168)'], ['Trip <b>7A</b>', 'rgb(240, 96, 122)']], 'the plans that have a line, in the colours of their lines');
  assertEq(await legendOf(lead, nothing), [], 'one line needs none');
  resetStorage();
});

test('[IB-214] Log charts: one number is enough to see them, whichever chart it belongs to', async () => {
  const dotsOf = async exercise => Object.values(await chartsOf({ '2026-05-25': { status: 'completed', exercises: [exercise] } })).map(chart => chart.dots.length);
  assertEq(await dotsOf(lifted('hangboard', 10)), [1, 0, 0]);
  assertEq(await dotsOf(lifted('pullup', 10)), [0, 1, 0]);
  assertEq(await dotsOf({ kind: 'boulder', name: 'Flash pyramid', actual: { rpe: 8 } }), [0, 0, 1]);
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
  onLogTab(addIsoDays(comp, 14), comp, tired, root => {
    renderLog(root);
    assert(root.querySelector('[data-log-signal-accept="readinessTrend"]'), 'fixture: two weeks before a comp it is there');
  });
});

test('[IB-144] Log: a day without a load or an effort is listed by the name of its session', () => {
  const nameOn = (root, iso) => { renderLog(root); return root.querySelector(`[data-log-toggle$=":${iso}"] .muted`).textContent; };
  const open = (root, iso) => { setSelectedDate(iso); renderToday(root); };
  const note = root => { const el = root.querySelector('#sessionNotes'); el.value = 'Short on time'; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const names = { '2026-05-18': 'Hangboard (base) + S&C', '2026-05-16': 'ARC — aerobic base', '2026-05-19': 'Light: mobility or skill drills' };
  onLogTab(null, '2026-05-23', {}, root => {
    for (const iso of Object.keys(names)) { open(root, iso); note(root); }
    open(root, '2026-05-20');
    root.querySelector('[data-rest-check="0"]').click();
    for (const [iso, name] of Object.entries({ ...names, '2026-05-20': 'Rest day' })) assertEq(nameOn(root, iso), name, iso);
    // The bouldering version of that Saturday, before anything else is saved and after.
    open(root, '2026-05-16');
    root.querySelector('[data-belayer="no"]').click();
    assertEq(nameOn(root, '2026-05-16'), 'Flash pyramid (Base)');
    open(root, '2026-05-16');
    note(root);
    // A new cycle in the same plan: the days of the last one keep their names.
    Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-09-07' });
    assertEq(['2026-05-18', '2026-05-16', '2026-05-20'].map(iso => nameOn(root, iso)), [names['2026-05-18'], 'Flash pyramid (Base)', 'Rest day']);
  });
  // Days from before they were stored with a name.
  const old = (sessionId, day) => ({ sessionId, status: 'partial', sessionNotes: 'Short on time', exercises: [], ...day });
  const days = { '2026-05-18': old('mon-hangboard-base'), '2026-05-16': old('sat-arc'), '2026-05-20': { sessionId: 'rest', status: 'rest', recovery: { 0: true } },
    '2026-05-21': old('readiness-rest-swap', { readiness: { sleep: 1, soreness: 1, fatigue: 1 }, acceptedReadinessSwap: true }), '2026-05-09': old('sat-4x4-build', { status: 'completed', exercises: [{ name: '4×4s' }, { name: 'Core' }] }) };
  onLogTab(null, '2026-05-23', days, root => assertEq(Object.keys(days).map(iso => nameOn(root, iso)),
    [names['2026-05-18'], names['2026-05-16'], 'Rest day', 'Light: mobility or skill drills', '4×4s, Core']));
  onLogTab(null, '2026-05-23', { '2026-05-20': days['2026-05-20'] }, root => {
    Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-09-07' });
    assertEq(nameOn(root, '2026-05-20'), 'rest', 'in the plan no more, and nothing in it has a name');
  });
});

test('[IB-185] a rest day has room for a note, and the Log shows it', () => {
  const WED = '2026-05-20', open = root => { setSelectedDate(WED); renderToday(root); return root.querySelector('#sessionNotes'); };
  const write = (root, text) => { const field = open(root); field.value = text; field.dispatchEvent(new Event('change', { bubbles: true })); };
  const line = root => { renderLog(root); return root.querySelector(`[data-log-toggle$=":${WED}"] .muted`).textContent; };
  onLogTab(null, '2026-05-23', {}, root => {
    write(root, 'Outdoors, <4 routes');
    const { sessionNotes, sessionId, label, status } = Storage.getDay(WED);
    assertEq([sessionNotes, sessionId, label, status], ['Outdoors, <4 routes', 'rest', 'Rest day', 'rest']);
    assertEq(line(root), 'Rest day · Outdoors, <4 routes');
    open(root);
    root.querySelector('[data-rest-check="0"]').click();
    root.querySelector('[data-pain-pill][data-val="1"]').click();
    assertEq([open(root).value, root.querySelector('[data-rest-check="0"]').checked, Storage.getDay(WED).readiness.pain.value], ['Outdoors, <4 routes', true, 1]);
    write(root, '');
    assertEq(line(root), 'Rest day · pain 1');
  });
  // A session logged on that day before the plan changed stays what it was.
  const climbed = { week: 1, sessionId: 'sat-flash-pyramid', label: 'Flash pyramid (Base)', status: 'completed', exercises: [{ name: 'Flash pyramid', kind: 'boulder', actual: { reps: 18, rpe: 7 } }] };
  onLogTab(null, '2026-05-23', { [WED]: climbed }, root => {
    write(root, 'With friends');
    const { sessionNotes, sessionId, status } = Storage.getDay(WED);
    assertEq([sessionNotes, sessionId, status], ['With friends', 'sat-flash-pyramid', 'completed']);
    assertEq(line(root), 'Flash pyramid (Base) · RPE 7');
  });
});

test('[IB-152] Log: a day without a load shows the effort and what was trained', () => {
  const climbed = { week: 1, sessionId: 'sat-flash-pyramid', label: 'Flash pyramid (Base)', status: 'completed', exercises: [{ name: 'Flash pyramid', kind: 'boulder', actual: { reps: 18, rpe: 7 } }] };
  const hung = { week: 1, sessionId: 'mon-hangboard-base', label: 'Hangboard + S&C', status: 'completed', exercises: [{ name: 'Max hangs (intro)', kind: 'hangboard', actual: { kg: 5, rpe: 8 } }] };
  const { label, ...unnamed } = climbed; // from before names were stored
  onLogTab(null, '2026-05-24', { '2026-05-09': climbed, '2026-05-23': unnamed, '2026-05-04': hung }, root => {
    renderLog(root);
    const rows = ['2026-05-09', '2026-05-23', '2026-05-04'].map(iso => root.querySelector(`[data-log-toggle$=":${iso}"] .muted`).textContent);
    assertEq(rows, ['Flash pyramid (Base) · RPE 7', 'Flash pyramid (Base) · RPE 7', 'Hangboard + S&C · Max hangs (intro) 5kg @8']);
  });
});

test('[IB-235] Log: a closed row says that there is a note, on the session or on an exercise', () => {
  const hung = (sessionNotes, notes) => ({ status: 'completed', sessionNotes, exercises: [{ name: 'Max hangs (intro)', kind: 'hangboard', actual: { kg: 5, rpe: 8 }, notes }, { name: 'Core' }] });
  onLogTab(null, '2026-05-24', { '2026-05-04': hung('Ring finger felt odd', ''), '2026-05-11': hung('', 'half-crimp only'), '2026-05-18': hung('', '') }, root => {
    renderLog(root);
    const says = iso => [...root.querySelectorAll(`[data-log-toggle$=":${iso}"] [role="img"]`)].map(el => el.getAttribute('aria-label'));
    assertEq(['2026-05-04', '2026-05-11', '2026-05-18'].map(says), [['completed', 'with a note'], ['completed', 'with a note'], ['completed']]);
  });
});

// The Log's row of a day, opened: its line and what is below it.
function openRow(root, iso) {
  renderLog(root);
  root.querySelector(`[data-log-toggle$=":${iso}"]`).click();
  const row = root.querySelector(`[data-log-toggle$=":${iso}"]`);
  return { line: row.querySelector('.muted').textContent, details: row.nextElementSibling, entered: [...row.nextElementSibling.querySelectorAll('li')].map(li => li.textContent) };
}

test('[IB-212] Log: a row says what was entered: help as help, sets without reps, and what a count counts', () => {
  const entered = [
    [{ kind: 'hangboard', actual: { sets: 2, reps: 1, kg: -6.5, rpe: 8.5 } }, '2×1 @ 6.5 kg of assistance RPE 8.5'],
    [{ kind: 'pullup', actual: { sets: 3, kg: 12.5 } }, '3 sets @ 12.5kg'],
    [{ kind: 'pullup', actual: { sets: 1, kg: 0 } }, '1 set @ 0kg'],
    [{ kind: 'pullup', actual: { reps: 5 } }, '5 reps'],
    [{ kind: 'route', prescribedTarget: { value: 3, unit: 'goes' }, actual: { reps: 1, rpe: 9 } }, '1 go RPE 9'],
    [{ kind: 'arc', prescribedTarget: { value: 45, unit: 'min per set' }, actual: { reps: 40 } }, '40 min per set'],
    [{ kind: 'core', actual: { done: true } }, '✓ done'],
    [{ kind: 'hangboard', actual: '5x2 @ 62kg, <i>easy</i>' }, '5x2 @ 62kg, <i>easy</i>'] // from an old backup
  ].map(([ex, text], i) => [{ name: `Nr ${i}`, ...ex }, `Nr ${i}: ${text}`]);
  onLogTab(null, '2026-05-23', { '2026-05-18': { status: 'completed', exercises: entered.map(([ex]) => ex) } }, root => {
    const row = openRow(root, '2026-05-18');
    assertEq(row.entered, entered.map(([, text]) => text));
    assertEq(row.line, 'Hangboard (base) + S&C · Nr 0 6.5 kg of assistance @8.5 · Nr 1 12.5kg · Nr 2 0kg');
  });
});

test('[IB-212] Log: the drill that was chosen is there by its name, and "Feel" only if somebody chose it', () => {
  const [monday, tuesday, thursday] = ['2026-05-18', '2026-05-19', '2026-05-21'];
  onLogTab(null, '2026-05-23', {}, root => {
    const after = (iso, ...taps) => { setSelectedDate(iso); renderToday(root); for (const sel of taps) root.querySelector(sel).click(); return openRow(root, iso); };
    const flagging = '[data-drill-pill="flagging"]', skill = 'Skill drill (optional, no fingers)', facts = row => row.details.firstElementChild.textContent.replace(/\s+/g, ' ').trim();
    assertEq(after(tuesday, flagging).entered[1], `${skill}: ✓ Flagging`);
    assertEq(after(thursday, '[data-pain-pill][data-val="1"]').line, 'Check-in only · pain 1');
    const chosen = after(thursday, flagging);
    assertEq([chosen.line, facts(chosen)], ['Max hangs + Technique boulders (Base) · pain 1', 'pain 1 · Warm-up drill: Flagging'], 'more than a check-in, but no session yet');
    assertEq(facts(after(thursday, '[data-pill="sessionFeel"][data-val="3"]')), 'Feel ★★★☆☆ · pain 1 · Warm-up drill: Flagging');
    // A drill that the app no longer has.
    const gone = '<i>gone</i>', { exercises } = Storage.getDay(tuesday);
    Storage.setDay(tuesday, { warmupDrill: gone, exercises: exercises.map(ex => (ex.actual.drill ? { ...ex, actual: { ...ex.actual, drill: gone } } : ex)) });
    const row = openRow(root, tuesday);
    assertEq([row.entered[1], facts(row)], [`${skill}: ✓ ${gone}`, `Warm-up drill: ${gone}`]);
    assertEq(after(tuesday, '[data-drill-chip="positioning"]', '[data-drill-pill="quiet-hands"]').entered[1], `${skill}: ✓ Quiet hands`);
    assertEq(after(tuesday, '[data-drill-pill="quiet-hands"]').entered[1], skill, 'taken back');

    assertEq(facts(after(monday, '[data-pain-pill][data-val="1"]', '#markMissed')), 'pain 1');
    assertEq(facts(after(monday, '#markPartial')), 'pain 1');
    assertEq(facts(after(monday, '#markCompleted')), 'pain 1');
    Storage.setDay(monday, {}, { sessionFeel: 3 }); // earlier versions filled in a 3 by themselves
    assertEq(facts(openRow(root, monday)), 'pain 1');
  });
});

test('[IB-212] Log: with rows of more than one plan, each says which plan it is from', () => {
  const climbed = { label: 'Flash pyramid (Base)', status: 'completed', exercises: [{ name: 'Flash pyramid', kind: 'boulder', actual: { rpe: 7 } }] };
  onLogTab(null, '2026-05-24', { '2026-05-09': climbed, '2026-05-23': climbed }, root => {
    const lines = () => [...root.querySelectorAll('[data-log-toggle] .muted')].map(el => el.textContent), line = 'Flash pyramid (Base) · RPE 7';
    const choose = (sel, value) => { const field = root.querySelector(sel); field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); };
    const other = Storage.addPlan({ name: 'Trip <b>2027</b>' });
    renderLog(root);
    assertEq(lines(), [line, line], 'the other plan has no rows yet');
    Storage.setDay(other, '2026-05-23', climbed);
    renderLog(root);
    assertEq(lines().sort(), [`Plan 1 · ${line}`, `Plan 1 · ${line}`, `Trip <b>2027</b> · ${line}`]);
    choose('#logTo', '2026-05-20');
    assertEq(lines(), [line], 'only one plan is left');
    choose('#logTo', '');
    choose('#logPlanFilter', other);
    assertEq(lines(), [line], 'the plan is chosen above');
  });
});

test('[IB-176] a day on which only the check-in was tapped is shown as a check-in, in the Log and on the Cycle tab', () => {
  const pain = v => `[data-pain-pill][data-val="${v}"]`, pill = (key, v) => `[data-pill="${key}"][data-val="${v}"]`;
  // The Log's row of that day, closed and opened, and what the Cycle tab calls the day.
  const shown = root => {
    renderLog(root);
    root.querySelector('[data-log-toggle]').click();
    const row = root.querySelector('[data-log-toggle]'), text = el => el?.textContent.replace(/\s+/g, ' ').trim();
    const got = [(text(row.querySelector('.log-sign')) ?? '') + text(row.querySelector('.muted')), text(row.nextElementSibling)];
    sessionStorage.setItem('cycleSelectedDay', `${row.dataset.logToggle.slice(-10)} ${datesToday()}`);
    renderCalendar(root);
    sessionStorage.removeItem('cycleSelectedDay');
    return [...got, text(root.querySelectorAll('.detail-card .badge')[1])];
  };
  const after = (iso, ...taps) => {
    let got;
    onLogTab(null, iso, {}, root => {
      renderToday(root);
      for (const sel of taps) {
        const el = root.querySelector(sel);
        el.click();
        if (sel === '#sessionNotes') { el.value = 'Ill'; el.dispatchEvent(new Event('change', { bubbles: true })); }
      }
      got = shown(root);
    });
    return got;
  };
  const monday = '2026-06-22', session = 'Hangboard (build) + S&C';
  assertEq(after(monday, pain(4)), ['Check-in only · pain 4', `Plan: ${session} · pain 4`, 'check-in only']);
  assertEq(after(monday, pain(2), '[data-pain-worse]')[0], 'Check-in only · pain 2, worse this morning');
  assertEq(after(monday, pill('sleep', 5)), ['Check-in only', `Plan: ${session}`, 'check-in only']);
  assertEq(after(monday, ...['sleep', 'soreness', 'fatigue'].map(key => pill(key, 4)))[1], `Plan: ${session} · Readiness 4.0`);
  assertEq(after('2026-06-24', pain(4)), ['Rest day · pain 4', 'pain 4', 'rest'], 'a rest day has nothing more to do');
  // Trained without a number, the line has the session, and the pain is in the details.
  assertEq(after(monday, pain(4), '#markCompleted')[0], `✓${session}`);
  // Entered and taken back: nothing of a check-in is left.
  assert(!/check-in/i.test(after(monday, '#markMissed', '#markPartial').join()), 'no check-in was made');

  // Whatever else is entered says that it was more than that. A sign takes a session, or a tap on how it went.
  for (const [tap, sign, mark] of [['#markPartial', '½', 'partial'], ['#markMissed', '✗', 'missed'], [pill('sessionFeel', 3), '½', 'partial'], ['[data-warmup]', ''], ['[data-cooldown]', ''], ['#sessionNotes', '']]) {
    const [line, , cycle] = after(monday, pain(4), tap);
    assertEq([line, cycle], [`${sign}${session} · pain 4`, mark], tap);
  }
  assertEq(after(monday, pain(4), '#markCompleted').map(text => /pain 4/.test(text)), [false, true, false], 'a trained day has its pain in the details');

  // Stored by an older version, which kept no date for each entry.
  onLogTab(null, monday, {}, root => {
    const state = JSON.parse(Storage.exportJson());
    state.plans[Storage.activeId()].days[monday] = { sessionId: 'mon-hangboard-build', label: session, status: 'partial', sessionFeel: 3, readiness: { pain: { value: 4 } }, exercises: [{ name: 'Core', kind: 'core', actual: {} }], updatedAt: '2026-06-22T08:00:00.000Z' };
    Storage.importJson(JSON.stringify(state));
    assertEq(shown(root)[0], 'Check-in only · pain 4');
  });
});

test('[IB-302] a check-in stays in the Log when "Belayer today?" is answered after "Completed" was taken back', () => {
  onLogTab(null, '2026-05-21', {}, root => {
    renderToday(root);
    for (const sel of ['[data-pill="sleep"][data-val="2"]', '#markCompleted', '#markCompleted', '[data-belayer="yes"]']) root.querySelector(sel).click();
    renderLog(root);
    assertEq([...root.querySelectorAll('[data-log-toggle] .muted')].map(el => el.textContent.trim()), ['Check-in only']);
    renderProfile(root);
    assert(/1 day logged/.test(root.textContent), 'and in Profile');
  });
});

test('[IB-286] a second tap takes an answer back, and a day with nothing left on it is as if nobody had been there', () => {
  const pill = (key, v) => `[data-pill="${key}"][data-val="${v}"]`, pain = v => `[data-pain-pill][data-val="${v}"]`, tired = ['sleep', 'soreness', 'fatigue'].map(key => pill(key, 1));
  const pressed = root => [...root.querySelectorAll('.pill[aria-pressed="true"], .day-marks [aria-pressed="true"], input:checked')].length;
  // What the pages make of the day: rows in the Log, days in Profile, signs on Cycle, and the days without training.
  const seen = (root, iso) => {
    const got = [];
    renderLog(root);
    got.push(root.querySelectorAll('[data-log-toggle]').length);
    renderProfile(root);
    got.push(+/(\d+) days? logged/.exec(root.textContent)[1]);
    sessionStorage.setItem('cycleSelectedDay', `${iso} ${datesToday()}`);
    renderCalendar(root);
    sessionStorage.removeItem('cycleSelectedDay');
    got.push(root.querySelectorAll('.cmark').length, root.querySelectorAll('.detail-card .badge').length);
    return [...got, Replan.detectGap({ ...Storage.getActivePlan(), createdAt: '2026-05-04' }, '2026-06-04').gapDays];
  };
  for (const [iso, ...taps] of [
    ...[pill('sleep', 2), pill('soreness', 4), pill('fatigue', 1), pill('sessionFeel', 3), pain(4), pain(0), '[data-pain-worse]', '[data-warmup]', '[data-cooldown]', '#markCompleted', '#markPartial', '#markMissed'].map(sel => ['2026-05-18', sel]),
    ['2026-05-18', ...tired], ['2026-05-18', pain(7), pill('sleep', 3), '#markCompleted'],
    ['2026-05-20', pain(4)], ['2026-05-20', '[data-pain-worse]'], ['2026-05-20', '[data-rest-check]'] // a rest day
  ]) onLogTab(null, iso, {}, root => {
    const msg = `${iso} ${taps.join(' ')}`, tap = sel => root.querySelector(sel).click(), page = () => { renderToday(root); return root.innerHTML; };
    const untouched = page(), nobody = seen(root, iso);
    page();
    taps.forEach(tap);
    assertEq(pressed(root), taps.length, `${msg}: fixture`);
    assert(JSON.stringify(seen(root, iso)) !== JSON.stringify(nobody), `${msg}: fixture, the day is there`);
    page();
    taps.forEach(tap);
    assertEq(pressed(root), 0, msg);
    assertEq(seen(root, iso), nobody, msg);
    assert(page() === untouched, `${msg}: the page is that of a day without an entry`);
    // Two months later, or in a backup that is restored, the day has one date for all (IB-299).
    Storage.importJson(Storage.exportJson());
    assertEq(seen(root, iso), nobody, `${msg}, from a backup`);
  });
  // What is left counts by itself, and an answer that is missing is no zero.
  onLogTab(null, '2026-05-18', {}, root => {
    renderToday(root);
    const tap = sel => root.querySelector(sel).click(), line = () => root.querySelector('[data-readiness-summary]').textContent.trim();
    [pill('sleep', 5), pill('soreness', 5), pill('fatigue', 2), pain(4)].forEach(tap);
    tap(pill('fatigue', 2));
    assert(/Avg — → Normal/.test(line()), line());
    tap(pain(4));
    assertEq(Storage.getDay('2026-05-18').readiness, { sleep: 5, soreness: 5, pain: {} });
    renderLog(root);
    assertEq(root.querySelector('[data-log-toggle] .muted').textContent.trim(), 'Check-in only');
  });
});

test('[IB-286] the second half of a double tap takes nothing back, but a correction counts at once', () => {
  const pill = (key, v) => `[data-pill="${key}"][data-val="${v}"]`;
  onLogTab(null, '2026-06-18', {}, root => {
    renderToday(root);
    let now = 1000;
    const isOn = sel => root.querySelector(sel).getAttribute('aria-pressed') === 'true';
    const tap = (sel, later, detail = 1) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
      Object.defineProperty(event, 'timeStamp', { value: now += later });
      root.querySelector(sel).dispatchEvent(event);
      return isOn(sel);
    };
    for (const sel of [pill('sleep', 4), pill('sessionFeel', 2), '[data-pain-pill][data-val="1"]', '#markPartial', '#markCompleted', '#markMissed', '[data-belayer="yes"]']) {
      if (sel === '[data-belayer="yes"]') tap('#markMissed', 1000);
      assertEq([tap(sel, 1000), tap(sel, 150), tap(sel, 150), tap(sel, 1000)], [true, true, true, false], sel);
      assertEq([tap(sel, 1000), tap(sel, 5, 0)], [true, false], `${sel}, with a key`);
    }
    assertEq([tap(pill('soreness', 4), 1000), tap(pill('fatigue', 4), 100), tap(pill('fatigue', 3), 100), isOn(pill('fatigue', 4)), isOn(pill('soreness', 4))], [true, true, true, false, true]);
  });
});

test('[IB-144] Log: until a day is trained, its name is that of the session Today shows', () => {
  const [low, fine] = [1, 4].map(val => ['sleep', 'soreness', 'fatigue'].map(key => `[data-pill="${key}"][data-val="${val}"]`));
  const [sore, better] = [6, 1].map(val => `[data-pain-pill][data-val="${val}"]`), test = 'Re-test benchmarks', usual = 'Hangboard + S&C';
  // What is tapped, one after the other, and the title of the page after each. The first tap stores a name.
  const days = {
    '2026-06-18': [[low, 'Max hangs + Limit Bouldering'], [['[data-readiness-swap-accept]'], 'Light: mobility or skill drills'], [fine, 'Max hangs + Limit Bouldering']],
    '2026-06-08': [[fine, test], [[sore], usual], [[better], test], [['#markMissed'], test], [[sore], usual]],
    '2026-06-06': [[fine, 'Flash pyramid'], [['[data-belayer="yes"]'], 'ARC — aerobic base']]
  };
  // The name is on the row itself, or after a check-in alone in its details (IB-176).
  const nameIn = root => {
    root.querySelector('[data-log-toggle]').click();
    const row = root.querySelector('[data-log-toggle]'), planned = /Plan: (.*)/.exec(row.nextElementSibling.textContent);
    return (planned?.[1] ?? row.querySelector('.muted').textContent).split(' · ')[0].replace(/ \([^)]*\)/g, '').trim();
  };
  const got = [], expected = [];
  for (const [iso, steps] of Object.entries(days)) onLogTab(null, iso, {}, root => {
    for (const [taps, title] of steps) {
      setSelectedDate(iso);
      renderToday(root);
      for (const sel of taps) root.querySelector(sel).click();
      const today = root.querySelector('.display-title').textContent;
      renderLog(root);
      got.push([today, nameIn(root)]);
      expected.push([title, title]);
    }
  });
  assertEq(got, expected);

  // Nothing was trained and the plan has moved on, so the name stored for the other session is gone as well.
  onLogTab(null, '2026-06-06', {}, root => {
    renderToday(root);
    for (const sel of [...fine, '[data-belayer="yes"]']) root.querySelector(sel).click();
    Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-09-07' });
    renderLog(root);
    assertEq(nameIn(root), 'Outside 12-week cycle', 'a row always has a name');
  });

  // Pain on Friday and no answer since: the retest waits for one (IB-196), here as on Today.
  onLogTab(null, '2026-06-08', { '2026-06-05': { readiness: { pain: { value: 4 } } } }, root => {
    renderToday(root);
    for (const sel of fine) root.querySelector(sel).click();
    renderLog(root);
    assertEq(nameIn(root), usual);
  });
});

test('[IB-093] Log: a stored day whose key is no date breaks no page, with a comp or without', () => {
  const done = { week: 1, sessionId: 'mon-hangboard-base', status: 'completed', exercises: [{ kind: 'hangboard', name: 'Max hangs', actual: { kg: 5, sets: 2, rpe: 8 } }] };
  const noted = { ...done, status: 'partial', exercises: [], sessionNotes: 'Short on time' };
  for (const comp of ['2026-07-25', null]) for (const key of ['NaN-NaN-NaN', '20266-05-04']) for (const day of [done, noted]) {
    onLogTab(comp, '2026-06-01', { '2026-05-11': done, [key]: day }, root => {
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

// The Phases tab, a line per phase: "Avg RPE: 7.5 · 12 hang + pull-up sets · 3/18 sessions".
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
const sessionsIn = line => /(\d+\/\d+) sessions/.exec(line)[1];

test('[IB-101] REGRESSION: Log Phases counts the main sessions that were done, each once, and nothing else', () => {
  const day = (status, actual = {}, more = {}) => ({ status, sessionId: 'x', exercises: [{ kind: 'boulder', name: 'Session', actual }], ...more });
  const base = (days, settings) => sessionsIn(phaseLines(days, settings)[0]);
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
  assertEq(base(week1), '3/18');
  // Week 5 was half done when the break came, and runs again after it.
  const again = { '2026-06-01': day('completed'), '2026-06-15': day('completed'), '2026-06-18': day('completed') };
  assertEq(base(again, { extensions: [{ from: '2026-06-15', days: 14 }] }), '2/18');
});

test('[IB-101] Log Phases: a plan without dates still has its sessions, and the ones done before the dates were cleared', () => {
  const undated = { startDate: null };
  const perPhase = settings => phaseLines({}, { ...undated, ...settings }).map(sessionsIn);
  assertEq(perPhase({}), ['0/18', '0/9', '0/6', '0/3']);
  assertEq(perPhase({ cycleWeeks: 16, peakType: 'trip' }), ['0/24', '0/12', '0/6', '0/6']);
  const done = (iso, phase) => ({ [iso]: { status: 'completed', week: 1, phase, exercises: [{ kind: 'route', name: 'Session', actual: { rpe: 8 } }] } });
  // Monday, Thursday, a light Tuesday and an optional Sunday; a Monday with only a check-in; the first Monday of Build.
  const days = { ...done('2026-05-04', 'base'), ...done('2026-05-07', 'base'), ...done('2026-05-05', 'base'), ...done('2026-05-10', 'base'),
    '2026-05-11': { week: 2, phase: 'base', painCheckIn: { level: 1 } }, ...done('2026-06-15', 'build') };
  const [base, build] = phaseLines(days, undated);
  assertEq([base, build], phaseLines(days).slice(0, 2), 'the same as with the dates');
  assertEq([base, build].map(sessionsIn), ['2/18', '1/9']);
});

test('[IB-101] Log Phases: results count the same in the sessions, the effort and the sets, whatever the day is marked', () => {
  const day = status => ({ '2026-05-18': { status, exercises: [{ kind: 'pullup', name: 'Weighted pull-ups', actual: { kg: 6, sets: 5, reps: 5, rpe: 9 } }] } });
  for (const status of ['completed', 'partial', 'missed', undefined]) assertEq(phaseLines(day(status))[0], 'Avg RPE: 9.0 · 5 hang + pull-up sets · 1/18 sessions', status);
  assertEq(phaseLines({ '2026-05-18': { status: 'missed', exercises: [{ kind: 'pullup', name: 'Weighted pull-ups', actual: {}, notes: 'Shoulder hurt, skipped' }] } })[0], 'Avg RPE: — · 0/18 sessions', 'a note alone is no session');
});

test('[IB-143] Log Phases: a number of sets below zero, from an older version, takes nothing off the volume', () => {
  const sets = (iso, n) => ({ [iso]: { status: 'completed', exercises: [{ kind: 'pullup', name: 'Weighted pull-ups', actual: { sets: n, reps: 5 } }] } });
  assertEq(phaseLines({ ...sets('2026-05-18', 5), ...sets('2026-05-25', -1) })[0], 'Avg RPE: — · 5 hang + pull-up sets · 2/18 sessions');
});

test('[IB-277] Log: the repeaters\' sets are per grip, so they count twice, but not in a finger-tweak return, which has them all on one grip', () => {
  const monday = '2026-05-18', state = { ...TweakReturn.arm('2026-05-16', 0.8) };
  for (const [what, fingerTweak, shown, volume] of [
    ['an ordinary Monday', undefined, '7/3 Repeaters: 2×6 per grip RPE 8', '11 hang + pull-up sets'], // 2 per grip, 2 and 5
    ['a return that began after it', { ...state, armedAt: '2026-05-19' }, '7/3 Repeaters: 2×6 per grip RPE 8', '11 hang + pull-up sets'],
    ['a Monday of the return', state, '7/3 Repeaters: 4×6 RPE 8', '11 hang + pull-up sets']
  ]) {
    const logAll = root => {
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, fingerTweak });
      const { sessionId, exercises } = Program.build(Storage.getActivePlan(), monday, Storage.get().benchmarks);
      const done = ex => (['hangboard', 'pullup'].includes(ex.kind) ? { sets: ex.prescribedSets, reps: ex.prescribedReps, rpe: 8 } : {});
      Storage.setDay(monday, { status: 'completed', phase: 'base', sessionId, exercises: exercises.map(ex => ({ name: ex.name, kind: ex.kind, actual: done(ex) })) });
      renderLog(root);
    };
    onLogTab(null, '2026-05-23', {}, root => {
      logAll(root);
      assertEq(openRow(root, monday).entered[0], shown, what);
      root.querySelector('[data-log-tab="phases"]').click();
      assert(root.querySelector('#logContent').textContent.includes(volume), `${what}: ${root.querySelector('#logContent .badge.base').parentElement.textContent}`);
    });
  }
});

test('[IB-277] Log: the grips are those of the page on which the sets were entered', () => {
  const monday = '2026-05-18', benchmarks = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 };
  // The return is started between two entries. Before it the sets are per grip, and after it there is one grip.
  for (const [before, after, shown] of [[['rpe', '8'], ['sets', '4'], '7/3 Repeaters: 4 sets RPE 8'], [['sets', '2'], ['rpe', '8'], '7/3 Repeaters: 2 sets per grip RPE 8'], [['sets', '2'], ['sets', '4'], '7/3 Repeaters: 4 sets']]) {
    onLogTab(null, monday, {}, root => {
      const type = (field, value) => { const el = root.querySelector(`#ex-0-${field}`); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
      Storage.setGlobalBenchmarks(benchmarks);
      renderToday(root);
      type(...before);
      Storage.setGlobalBenchmarks({ fingerTweak: TweakReturn.arm(monday, 0.8) });
      renderToday(root);
      type(...after);
      assertEq(openRow(root, monday).entered[0], shown);
    });
  }
});

test('[IB-277] Log: a day keeps the grips it was logged with, also when a second finger-tweak return has taken the place of the first', () => {
  const monday = '2026-05-18', [first, second] = ['2026-05-16', '2026-06-15'].map(iso => TweakReturn.arm(iso, 0.8));
  for (const [then, sets, shown, volume] of [[first, '4', '7/3 Repeaters: 4×6', 4], [null, '2', '7/3 Repeaters: 2×6 per grip', 4], [null, '3', '7/3 Repeaters: 3 sets per grip', 6], [first, '3', '7/3 Repeaters: 3 sets', 3]]) {
    onLogTab(null, monday, {}, root => {
      Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, fingerTweak: then });
      renderToday(root);
      const type = (field, value) => { const el = root.querySelector(`#ex-0-${field}`); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); };
      type('sets', sets);
      if (shown.includes('×')) type('reps', '6');
      root.querySelector('#markCompleted').click();
      Storage.setGlobalBenchmarks({ fingerTweak: second });
      withToday('2026-06-20', () => {
        assertEq(openRow(root, monday).entered[0], shown);
        root.querySelector('[data-log-tab="phases"]').click();
        assert(root.querySelector('#logContent').textContent.includes(` ${volume} hang + pull-up sets`), `${shown}: ${root.querySelector('#logContent .badge.base').parentElement.textContent}`);
      });
    });
  }
});

test('[IB-149] an effort beside grey numbers: the Log, its charts and the Cycle tab show the load of that day', async () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  const ex = (name, kind, suggestedKg, actual) => ({ name, kind, suggestedKg, prescribedSets: 2, prescribedReps: 4, actual });
  Storage.setDay('2026-06-15', { sessionId: 'mon-hangboard-build', phase: 'build', status: 'completed', exercises: [ex('Max-Weight 10s', 'hangboard', 11, { rpe: 8.5 }), ex('Weighted pull-ups', 'pullup', 15, {})] });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderLog(root);
    root.querySelector('[data-log-toggle]').click();
    const card = root.querySelector('#feedList .card');
    assertEq([...card.querySelectorAll('li')].map(li => li.textContent), ['Max-Weight 10s: 2×4 @ 11kg RPE 8.5', 'Weighted pull-ups']);
    assert(/Max-Weight 10s 11kg @8\.5/.test(card.textContent), card.textContent);
    withToday('2026-06-16', () => renderCalendar(root));
    assert(/11 kg/.test(root.querySelector('[data-cycle-summary]').textContent), root.querySelector('[data-cycle-summary]').textContent);
  } finally { root.remove(); }
  assertEq(readOff((await drawnCharts()).chartHangboard).values, [11]);
});
