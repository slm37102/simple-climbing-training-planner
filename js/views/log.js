// The Log tab is a READ-ONLY feed (+ charts/phases/signals). Editing a past
// day happens on the Today tab via its date navigation — the old in-feed edit
// form was a second, drift-prone copy of Today's logging surface and was
// removed deliberately; don't reintroduce it.
import { Storage, isAnswerOnly, isCheckInOnly, isRated } from '../storage.js';
import { Program } from '../program.js';
import { Monitoring, readinessScore } from '../monitoring.js';
import { today, snapToMonday, addDays, daysBetween } from '../dates.js';
import { doneAs, isEffort, isSessionDone, repsLabel, unitLabel, wasTrained } from '../exercise-inputs.js';
import { climbsIn, climbsText } from '../climbs.js';
import { SKILL_DRILLS } from '../drills.js';
import { escHtml as esc, kgText, safeColor, SIGNS, wentHow } from '../ui.js';
import { fingerState, openRedFlagScreen, planToRead, daysOf } from './tweak-return.js';
import { acceptCut, dismiss, toUndo, undoHtml, wireUndo } from './undo.js';
import { guideButton } from './guides.js';

export function renderLog(root) {
  let activeTab = 'feed';
  let planFilter = 'all';
  let fromFilter = '';
  let toFilter = '';
  let chartRange = 'all'; // '4w' | '8w' | '12w' | 'all' — charts window, most recent N weeks
  let expandedSet = new Set(); // tracks collapsed/expanded rows

  // ── helpers ──────────────────────────────────────────────────────────────

  function getFilteredPlans() {
    const all = Storage.listPlans();
    return planFilter === 'all' ? all : all.filter(p => p.id === planFilter);
  }

  const fmtKg = kg => (kg < 0 ? kgText(kg) : `${kg}kg`);
  const drillName = key => SKILL_DRILLS.find(d => d.key === key)?.name ?? key; // or the key, for a drill that is gone

  const gripsOf = (ex, date) => Program.gripsOf(ex, date, Storage.get().benchmarks);

  function fmtActual(ex, date) {
    const a = doneAs(ex);
    if (!a) return '';
    if (typeof a === 'string') return a;
    const parts = [], each = gripsOf(ex, date) > 1 ? ' per grip' : '';
    if (a.drill) parts.push(`✓ ${drillName(a.drill)}`);
    else if (a.done === true) parts.push('✓ done');
    if (a.sets != null && a.reps != null) parts.push(`${a.sets}×${a.reps}${each}`);
    else if (a.reps != null) parts.push(`${a.reps} ${unitLabel(a.reps, repsLabel(ex))}`);
    else if (a.sets != null) parts.push(`${a.sets} ${unitLabel(a.sets, 'sets')}${each}`);
    if (a.kg  != null) parts.push(`@ ${fmtKg(a.kg)}`);
    if (a.rpe != null) parts.push(`RPE ${a.rpe}`);
    return parts.join(' ') || (a.raw || '');
  }

  const fmtReadiness = r => { const score = readinessScore(r); return score == null ? '' : `Readiness ${score.toFixed(1)}`; };

  function fmtPain(r) {
    const { value, settledByMorning } = r?.pain ?? {}, isWorse = settledByMorning === false;
    if (value == null) return isWorse ? 'pain worse this morning' : '';
    return `pain ${esc(value)}${isWorse ? ', worse this morning' : ''}`;
  }

  function feelStars(feel) {
    if (feel == null) return '—';
    const n = Math.max(0, Math.min(5, parseInt(feel, 10)));
    return '★'.repeat(n) + '☆'.repeat(5 - n);
  }

  // ISO → "Mon 25 May", or "Sat 25 May 2024" if not current year
  const DOW_NAMES = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function fmtDateHuman(iso) {
    const d = new Date(iso + 'T00:00:00');
    if (isNaN(d)) return iso;
    const base = `${DOW_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
    return d.getFullYear() === new Date().getFullYear() ? base : `${base} ${d.getFullYear()}`;
  }

  // The session of a day. Until it is trained, that is the one Today shows: a sore finger or an
  // accepted light day can have changed it since its name was stored. A trained one from before names
  // were stored gets it from the plan, if that still has the same session there, or else goes by its
  // exercises.
  function nameOf({ date, entry, withPain }) {
    const trained = wasTrained(entry);
    if (trained && entry.label) return entry.label;
    const { sessionId, label } = Program.build(withPain, date, Storage.get().benchmarks, Program.readinessCtxOf(entry), today());
    if (entry.sessionId === sessionId || (trained ? !entry.sessionId : sessionId !== 'out-of-cycle')) return label;
    return entry.label || (entry.exercises || []).map(ex => ex.name).join(', ') || entry.sessionId || label;
  }

  // A day in one line, as HTML: the session, and its loads or else the first effort. With nothing
  // trained, the pain and the note of a rest day are what there is to know about the day.
  function lineOf(row) {
    const { entry } = row, parts = [isCheckInOnly(entry) ? 'Check-in only' : esc(nameOf(row))];
    for (const ex of (entry.exercises || [])) {
      const a = doneAs(ex);
      if (!a || typeof a !== 'object') continue;
      if (a.kg != null) {
        const label = esc(ex.name || ex.kind);
        const rpe = a.rpe != null ? ` @${esc(a.rpe)}` : '';
        parts.push(`${label} ${esc(fmtKg(a.kg))}${rpe}`);
      }
    }
    if (parts.length > 1) return parts.join(' · ');
    const effort = (entry.exercises || []).map(ex => ex.actual?.rpe).find(rpe => rpe != null);
    const facts = wasTrained(entry) ? [] : [fmtPain(entry.readiness), entry.status === 'rest' && esc(entry.sessionNotes)];
    return [...parts, effort != null && `RPE ${esc(effort)}`, ...facts].filter(Boolean).join(' · ');
  }

  // ── header HTML (rendered once, kept alive) ───────────────────────────

  function buildHeaderHtml() {
    const plans = Storage.listPlans();
    const opts = plans.map(p =>
      `<option value="${esc(p.id)}"${planFilter === p.id ? ' selected' : ''}>${esc(p.name)}</option>`
    ).join('');
    const tab = t => `<button class="log-tab${activeTab === t ? ' active' : ''}" data-log-tab="${t}">${
      t.charAt(0).toUpperCase() + t.slice(1)}</button>`;
    return `
<div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
  <div class="screen-title">Progress</div>
  <select id="logPlanFilter" aria-label="Plan" style="width:auto;min-width:0">
    <option value="all"${planFilter === 'all' ? ' selected' : ''}>All plans</option>
    ${opts}
  </select>
</div>
<div class="log-tabs">
  ${tab('feed')}${tab('charts')}${tab('phases')}
</div>
<div id="logSignalsPanel"></div>
<div id="logContent" style="display:flex;flex-direction:column;gap:14px"></div>`;
  }

  // ── Signals panel (ADR-0014, closes KG-A4/KG-D6) ──────────────────────
  // Cross-tab, kept alive independent of feed/charts/phases — evaluated
  // against the active plan's history. Consumption goes through Monitoring's
  // lifecycle helpers (activeSignals / dismissPatch / acceptSettingsPatch),
  // the same seam the Today-tab banner uses — the two panels can't drift on
  // what a dismissal writes or what an accept does.
  function renderSignalsPanel() {
    const el = document.getElementById('logSignalsPanel');
    if (!el) return;
    const activePlan = planToRead(), asOfIso = today();
    if (!activePlan) { el.innerHTML = ''; return; }
    const dayLog = activePlan.days[asOfIso] || {};
    const signals = Monitoring.activeSignals({
      days: daysOf(activePlan),
      benchmarks: Storage.get().benchmarks,
      dayLog,
      asOfIso,
      ...fingerState(asOfIso),
      ctx: Program.resolveForSettings(activePlan.settings, asOfIso),
      settings: activePlan.settings
    });
    const active = Object.entries(signals).filter(([, sig]) => sig), decided = toUndo(activePlan.id, asOfIso);
    el.innerHTML = (decided ? undoHtml(decided) : '') + (active.length ? `<div class="card" data-signals-panel style="margin-bottom:14px">
      <h2 style="margin:0 0 10px">Signals</h2>
      <div class="bench-rows">
        ${active.map(([key, sig]) => `
          <div class="bench-row signal-row" data-log-signal="${key}">
            <div class="b-name">⚠ ${esc(sig.message)}${
              sig.guide ? ` ${guideButton(sig.guide, esc(sig.guideLabel || sig.action), 'text-link')}`
                : sig.action && !Monitoring.signalHasAccept(sig) ? ` <span class="muted">→ ${esc(sig.action)}</span>` : ''
            }</div>
            ${Monitoring.signalHasAccept(sig) ? `<button class="mini-btn" type="button" data-log-signal-accept="${key}">${esc(sig.action)}</button>` : ''}
            <button class="mini-btn ghost-mini" type="button" data-log-signal-dismiss="${key}">Dismiss</button>
          </div>`).join('')}
      </div>
    </div>` : '');
    wireUndo(el, draw);
    el.querySelectorAll('[data-log-signal-accept]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.logSignalAccept;
        if (Monitoring.acceptNeedsRedFlagScreen(signals[key])) {
          openRedFlagScreen({ onChange: draw });
          return;
        }
        acceptCut(activePlan.id, asOfIso, signals[key]);
        renderSignalsPanel();
      });
    });
    el.querySelectorAll('[data-log-signal-dismiss]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.logSignalDismiss;
        dismiss(activePlan.id, asOfIso, key, signals[key]);
        renderSignalsPanel();
      });
    });
  }

  // ── Feed row expand/collapse ──────────────────────────────────────────

  function wireFeedHandlers(el) {
    el.querySelectorAll('[data-log-toggle]').forEach(hdr => {
      hdr.addEventListener('click', () => {
        const key = hdr.dataset.logToggle;
        expandedSet.has(key) ? expandedSet.delete(key) : expandedSet.add(key);
        renderFeedList();
      });
    });
  }

  // ── Tab 1: Feed ───────────────────────────────────────────────────────

  function renderFeedList() {
    const el = document.getElementById('feedList');
    if (!el) return;

    const plans = getFilteredPlans();
    let allDays = [];
    for (const plan of plans) {
      const withPain = planToRead(plan);
      for (const [date, entry] of Storage.listDays(plan.id)) {
        if (!isAnswerOnly(entry)) allDays.push({ date, entry, plan, withPain });
      }
    }
    allDays.sort((a, b) => b.date.localeCompare(a.date));
    if (fromFilter) allDays = allDays.filter(d => d.date >= fromFilter);
    if (toFilter)   allDays = allDays.filter(d => d.date <= toFilter);

    if (!allDays.length) {
      el.innerHTML = '<p class="muted" style="padding:10px 0">No log entries found.</p>';
      return;
    }

    const isMixed = new Set(allDays.map(d => d.plan.id)).size > 1; // two plans can have the same day

    el.innerHTML = allDays.map(row => {
      const { date, entry: e, plan } = row;
      const phase      = e.phase  || '';
      const status     = e.status || '';
      const key        = plan.id + ':' + date;
      const isExpanded = expandedSet.has(key), isCheckIn = isCheckInOnly(e);

      const went = wentHow(e), sign = SIGNS[went];

      // Collapsed one-liner header (always shown)
      const header = `<button type="button" class="log-row-header" data-log-toggle="${esc(key)}" aria-expanded="${isExpanded}">
        <b>${esc(fmtDateHuman(date))}</b>
        ${phase ? `<span class="badge ${esc(phase)}">${esc(phase)}</span>` : ''}
        ${e.isDeload ? '<span class="badge deload">Deload</span>' : ''}
        ${sign ? `<span class="log-sign ${went}" role="img" aria-label="${went}">${sign}</span>` : ''}
        ${e.sessionNotes || e.exercises?.some(x => x.notes) ? '<span role="img" aria-label="with a note">📝</span>' : ''}
        <span class="log-row-arrow" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
        <span class="muted">${isMixed ? `${esc(plan.name)} · ` : ''}${lineOf(row)}</span>
      </button>`;

      if (!isExpanded) {
        return `<div class="card" style="padding:10px 12px">${header}</div>`;
      }

      const facts = [isCheckIn ? `Plan: ${esc(nameOf(row))}` : status !== 'missed' && isRated(e) && `Feel ${feelStars(e.sessionFeel)}`,
        fmtReadiness(e.readiness), fmtPain(e.readiness), e.warmupDrill && `Warm-up drill: ${esc(drillName(e.warmupDrill))}`];
      // The climbs go by the date: a day that an older version stored has no row for them.
      const climbs = climbsText(climbsIn(Storage.get().benchmarks)[date]), rows = isCheckIn ? [] : [...(e.exercises || [])];
      if (climbs && !rows.some(x => x.kind === 'climbs')) rows.push({ name: 'Hardest climbs', kind: 'climbs' });
      const exRows = rows.map(x => {
        const actual = x.kind === 'climbs' ? climbs : fmtActual(x, date);
        if (!x.name && !actual) return '';
        return `<li class="muted" style="padding:2px 0">` +
          `<b style="color:var(--text)">${esc(x.name || '')}</b>` +
          (actual ? `<span>: ${esc(actual)}</span>` : '') +
          (x.notes ? `<span> — ${esc(x.notes)}</span>` : '') +
          `</li>`;
      }).filter(Boolean).join('');

      return `<div class="card" style="padding:10px 12px">
        ${header}
        <div style="margin-top:8px;padding-top:8px;border-top:1px solid #ffffff10">
          <div class="muted" style="font-size:.8rem;margin-bottom:4px">
            ${facts.filter(Boolean).join(' · ')}
          </div>
          ${exRows ? `<ul style="margin:4px 0 6px;padding-left:16px">${exRows}</ul>` : ''}
          ${e.sessionNotes ? `<p class="muted" style="margin:4px 0;font-size:.85rem">${esc(e.sessionNotes)}</p>` : ''}
        </div>
      </div>`;
    }).join('');

    wireFeedHandlers(el);
  }

  function renderFeed() {
    document.getElementById('logContent').innerHTML = `
      <div class="card">
        <div class="row">
          <label style="flex:1;margin:0">From<br>
            <input type="date" id="logFrom" value="${fromFilter}" style="margin-top:4px">
          </label>
          <label style="flex:1;margin:0">To<br>
            <input type="date" id="logTo" value="${toFilter}" style="margin-top:4px">
          </label>
        </div>
      </div>
      <div id="feedList"></div>`;

    document.getElementById('logFrom').addEventListener('change', e => {
      fromFilter = e.target.value; renderFeedList();
    });
    document.getElementById('logTo').addEventListener('change', e => {
      toFilter = e.target.value; renderFeedList();
    });

    renderFeedList();
  }

  // ── Tab 2: Charts ─────────────────────────────────────────────────────

  // The hardest climbs of every test (ADR-0014). They are the athlete's, so no plan or range filters them.
  function climbsCardHtml() {
    const rows = Object.entries(climbsIn(Storage.get().benchmarks)).map(([date, test]) => [date, climbsText(test)]);
    if (!rows.length) return '';
    return `<div class="card" data-climbs>
        <h3 style="margin:0 0 10px">Hardest climbs, entered at each test</h3>
        <div class="bench-rows">${rows.sort().reverse().map(([date, text]) =>
          `<div class="bench-row"><span class="b-name">${esc(fmtDateHuman(date))}</span><span class="muted">${esc(text)}</span></div>`).join('')}</div>
      </div>`;
  }

  function renderCharts() {
    const rangeBtn = r => `<button data-chart-range="${r}" class="${chartRange === r ? 'active' : ''}">${r === 'all' ? 'All' : r}</button>`;
    document.getElementById('logContent').innerHTML = `
      <div class="seg" style="width:200px;margin-left:auto">${rangeBtn('4w')}${rangeBtn('8w')}${rangeBtn('12w')}${rangeBtn('all')}</div>
      <div class="card">
        <h3 aria-level="2" style="margin:0 0 10px">Heaviest training hang of the week · kg</h3>
        <canvas id="chartHangboard" style="width:100%;height:130px"></canvas>
      </div>
      <div class="card">
        <h3 aria-level="2" style="margin:0 0 10px">Weighted pull-ups in training · kg</h3>
        <canvas id="chartPullup" style="width:100%;height:130px"></canvas>
      </div>
      <div class="card">
        <h3 aria-level="2" style="margin:0 0 10px">Average RPE by Week</h3>
        <canvas id="chartRpe" style="width:100%;height:130px"></canvas>
      </div>
      ${climbsCardHtml()}`;

    document.querySelectorAll('[data-chart-range]').forEach(btn => {
      btn.addEventListener('click', () => {
        chartRange = btn.dataset.chartRange;
        renderCharts();
      });
    });

    requestAnimationFrame(() => {
      const canvas = id => document.getElementById(id);
      if (!canvas('chartRpe')) return; // another tab was opened before this frame
      const plans = getFilteredPlans(), datesOf = ({ settings }) => [Program.effectiveStart(settings), Program.effectiveEnd(settings)];
      const hbSeries = [], puSeries = [], rpeSeries = [];
      let inCycle = false, before = false, isAnyDone = false; // is there anything to draw in the current cycle, and in earlier ones? Was anything trained at all?

      // A range is the last weeks on the calendar, up to the one that a plan is in today, or else to the last
      // week of the plan that ended last. So a plan from months ago has none of them (IB-288).
      const rangeWeeks = parseInt(chartRange, 10), lastWeek = plans.map(datesOf).filter(([start]) => start && start <= today())
        .map(([, end]) => snapToMonday(end < today() ? end : today())).sort().at(-1);
      const mondays = lastWeek && rangeWeeks ? Array.from({ length: rangeWeeks }, (_, i) => addDays(lastWeek, (i + 1 - rangeWeeks) * 7)) : [];

      const rows = plans.flatMap(plan => Storage.listDays(plan.id).flatMap(([date, entry]) => {
        const [start] = datesOf(plan), ctx = start && Program.resolveForSettings(plan.settings, date), isHere = !!ctx && !ctx.outOfCycle;
        const hasPoint = !!entry.exercises?.some(({ kind, actual }) => (/^(hangboard|pullup)$/.test(kind) && actual?.kg != null) || isEffort(actual?.rpe));
        if (isHere) inCycle = inCycle || hasPoint; else if (!start || date < start) before = before || hasPoint;
        isAnyDone = isAnyDone || isSessionDone(entry);
        return isHere && hasPoint ? [{ plan, date, week: ctx.weekIdx, exercises: entry.exercises }] : [];
      }));
      const shown = plans.filter(plan => rows.some(row => row.plan === plan && !(row.date < mondays[0]))); // one with nothing to show does not stretch the axis

      // The axis has the weeks of the plan, also to compare the whole of several. But the last weeks of several
      // plans have to stand in the order they were trained in, so there it has the calendar's.
      const byDate = !!mondays.length && shown.length > 1;
      const weekOf = ({ date, week }) => (byDate ? Math.floor(daysBetween(mondays[0], date) / 7) : week);
      const weekName = week => (byDate ? fmtDateHuman(addDays(mondays[0], week * 7)).split(' ').slice(1, 3).join(' ') : `W${week}`);
      const inRange = shown.flatMap(({ settings }) => mondays.map(iso => Program.resolveForSettings(settings, iso)).filter(ctx => !ctx.outOfCycle).map(ctx => ctx.weekIdx));
      const spans = shown.map(({ settings }) => {
        const cycleWeeks = Program.cycleWeeksOf(settings);
        if (byDate) return [0, rangeWeeks - 1];
        if (!mondays.length) return [1, cycleWeeks];
        const first = Math.max(1, Math.min(cycleWeeks - rangeWeeks + 1, ...inRange));
        return [first, Math.min(cycleWeeks, first + rangeWeeks - 1)];
      });
      // The axis can begin before the range, when the plan is over. But a week that came again in the range, in an
      // extended plan, is there without what was trained in it before.
      const xMin = Math.min(...spans.map(([first]) => first)), isPast = ({ date, week }) => date < mondays[0] && inRange.includes(week);
      const onAxis = rows.filter(row => shown.includes(row.plan) && weekOf(row) >= xMin && !isPast(row));
      const xMax = Math.max(...spans.map(([, last]) => last), ...onAxis.map(weekOf)); // next week's session may be done already

      for (const plan of shown) {
        const color = safeColor(plan.color);
        const puPts = [];
        const rpeMap = {};
        // One point a week, the heaviest hang: Base and Build weeks hold two hang sessions
        // with a load each (ADR-0026), and both would draw as a zigzag.
        const bestHang = {};

        for (const row of onAxis.filter(row => row.plan === plan)) {
          const w = weekOf(row);
          for (const ex of row.exercises) {
            const a = doneAs(ex);
            if (!a || typeof a !== 'object') continue;
            // Max tests (kind 'test') stay out, because one among the training loads hides the trend.
            if (ex.kind === 'hangboard' && a.kg != null) bestHang[w] = Math.max(bestHang[w] ?? -Infinity, a.kg);
            if (ex.kind === 'pullup'    && a.kg != null) puPts.push({ x: w, y: a.kg });
            if (isEffort(a.rpe)) { (rpeMap[w] = rpeMap[w] || []).push(a.rpe); }
          }
        }

        const rpePts = Object.entries(rpeMap).map(([w, arr]) =>
          ({ x: +w, y: arr.reduce((s, v) => s + v, 0) / arr.length }));
        const hangPts = Object.entries(bestHang).map(([w, kg]) => ({ x: +w, y: kg }));

        hbSeries.push({ color, points: hangPts });
        puSeries.push({ color, points: puPts });
        rpeSeries.push({ color, points: rpePts });
      }

      // The axis for a set of series: their values with some room around them. Weight taken
      // off is below zero (ADR-0021), so nothing here may assume that kg starts at 0.
      function axisFor(series, ifEmpty, [lowest, highest] = [-Infinity, Infinity]) {
        const all = series.flatMap(s => s.points.map(p => p.y));
        const [lo, hi] = all.length ? [Math.min(...all) - 5, Math.max(...all) + 5] : ifEmpty;
        return axisTicks(Math.max(lowest, lo), Math.min(highest, hi));
      }

      if (!shown.length) {
        const note = inCycle && chartRange !== 'all' ? `No data in the last ${chartRange}. Try a wider range.`
          : before ? 'The charts show the current cycle, and it has no loads or efforts yet. Earlier ones are in the Feed.'
          : isAnyDone ? 'No loads or efforts logged yet. Enter kilos or RPE to see charts.'
          : 'No data logged yet. Complete sessions to see charts.';
        document.querySelectorAll('#logContent .card:not([data-climbs])').forEach(c => { c.remove(); });
        document.querySelector('#logContent .seg').insertAdjacentHTML('afterend',
          `<p class="muted" style="padding:10px 0">${note}</p>`);
        return;
      }

      document.querySelectorAll('#logContent .plan-legend, #logContent [data-earlier-cycles]').forEach(el => el.remove()); // of an earlier drawing: in a background tab they wait and then all run
      const above = html => document.querySelector('#logContent .seg').insertAdjacentHTML('afterend', html);
      if (before) above('<p class="muted" data-earlier-cycles style="margin:0;font-size:.8rem">The charts show the current cycle of a plan. Earlier ones are in the Feed.</p>');
      if (shown.length > 1) {
        const items = shown.map(plan => `<span class="plan-legend-item"><span class="plan-dot" style="background:${safeColor(plan.color)}"></span>${esc(plan.name)}</span>`);
        above(`<div class="plan-legend">${items.join('')}</div>`);
      }
      drawLineChart(canvas('chartHangboard'), hbSeries, { ticks: axisFor(hbSeries, [0, 50]), xMin, xMax, weekName });
      drawLineChart(canvas('chartPullup'), puSeries, { ticks: axisFor(puSeries, [0, 50]), xMin, xMax, weekName });
      drawLineChart(canvas('chartRpe'), rpeSeries, { ticks: axisFor(rpeSeries, [5, 10], [0, 10]), xMin, xMax, weekName });
    });
  }

  // ── Tab 3: Phases ─────────────────────────────────────────────────────

  function renderPhases() {
    const plans = getFilteredPlans();
    if (!plans.length) {
      document.getElementById('logContent').innerHTML =
        '<p class="muted" style="padding:10px 0">No plans found.</p>';
      return;
    }

    const phaseColors  = { base: 'var(--base)', build: 'var(--build)', peak: 'var(--peak)', taper: 'var(--taper)' };
    const PHASES       = ['base', 'build', 'peak', 'taper'];

    // Derive per-phase week ranges from a pattern array (handles double-block).
    function rangesFromPattern(pattern) {
      const ranges = { base: [], build: [], peak: [], taper: [] };
      let i = 0;
      while (i < pattern.length) {
        const ph = pattern[i].phase;
        let j = i;
        while (j < pattern.length && pattern[j].phase === ph) j++;
        ranges[ph].push([i + 1, j]); // 1-indexed week numbers
        i = j;
      }
      const fmt = (arr) => arr.length
        ? arr.map(([a, b]) => a === b ? `Wk ${a}` : `Wk ${a}–${b}`).join(' · ')
        : '—';
      return { base: fmt(ranges.base), build: fmt(ranges.build), peak: fmt(ranges.peak), taper: fmt(ranges.taper) };
    }

    const html = plans.map(plan => {
      const startISO = Program.effectiveStart(plan.settings);
      const pattern = Program.phasePattern(plan.settings);
      const phaseRanges = rangesFromPattern(pattern);

      // The plan's sessions and those done, by week and slot: after "Extend plan" a week can
      // run twice (ADR-0008), and it still is the same three sessions.
      const planned = { base: new Set(), build: new Set(), peak: new Set(), taper: new Set() };
      const done    = { base: new Set(), build: new Set(), peak: new Set(), taper: new Set() };
      for (const iso of Program.sessionDays(plan.settings)) {
        const { phase, weekIdx, slot } = Program.resolveForSettings(plan.settings, iso);
        planned[phase].add(`${weekIdx} ${slot}`);
        if (isSessionDone(plan.days?.[iso])) done[phase].add(`${weekIdx} ${slot}`);
      }

      const rpeByPhase    = { base: [], build: [], peak: [], taper: [] };
      const setsByPhase   = { base: 0, build: 0, peak: 0, taper: 0 };
      let earlier = 0; // after "Start New Cycle" the plan has the new dates only, and its days still are there

      for (const [date, entry] of Storage.listDays(plan.id)) {
        if (!isSessionDone(entry)) continue; // the same rule as for the count above
        if (date < startISO) earlier++;
        let ph = null;
        if (startISO) {
          const ctx = Program.resolveForSettings(plan.settings, date);
          if (ctx && !ctx.outOfCycle && ctx.slot !== 'goal') ph = ctx.phase; // the comp is no training session
        } else if (PHASES.includes(entry.phase)) {
          // The plan's dates were cleared after this day, so its own record has to do.
          ph = entry.phase;
          if (Program.resolveDate(date, snapToMonday(date)).isMain) done[ph].add(date);
        }
        if (!ph) continue;
        for (const ex of (entry.exercises || [])) {
          const a = doneAs(ex);
          if (a && typeof a === 'object') {
            if (isEffort(a.rpe)) rpeByPhase[ph].push(a.rpe);
            if (a.sets > 0) setsByPhase[ph] += a.sets * gripsOf(ex, date); // an older version could save -1
          }
        }
      }

      const phaseRows = PHASES.map(ph => {
        const logged   = done[ph].size;
        const expected = startISO ? planned[ph].size : 3 * pattern.filter(week => week.phase === ph).length; // no dates: three a week
        const pct      = expected ? Math.min(100, Math.round((logged / expected) * 100)) : 0;
        const rpes     = rpeByPhase[ph];
        const avgRpe   = rpes.length
          ? (rpes.reduce((s, v) => s + v, 0) / rpes.length).toFixed(1)
          : '—';
        const sets  = setsByPhase[ph];
        const label = ph.charAt(0).toUpperCase() + ph.slice(1);

        return `<div style="margin-bottom:12px">
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:4px">
            <span class="badge ${ph}" style="min-width:54px;text-align:center">${label}</span>
            <span class="muted" style="font-size:.8rem;min-width:68px">${phaseRanges[ph]}</span>
            <span class="muted" style="font-size:.8rem">Avg RPE: ${avgRpe}</span>
            ${sets > 0 ? `<span class="muted" style="font-size:.8rem">${sets} hang + pull-up sets</span>` : ''}
            <span class="muted" style="font-size:.8rem;margin-left:auto">${logged}/${expected} sessions</span>
          </div>
          <div style="background:#ffffff10;border-radius:6px;height:10px;overflow:hidden">
            <div class="phase-bar" style="width:${pct}%;height:100%;background:${phaseColors[ph]};border-radius:6px"></div>
          </div>
        </div>`;
      }).join('');

      return `<div class="card">
        <div class="row" style="margin-bottom:10px;gap:6px;flex-wrap:nowrap">
          <span style="width:10px;height:10px;border-radius:50%;background:${safeColor(plan.color)};flex-shrink:0;display:inline-block"></span>
          <b style="min-width:0">${esc(plan.name)}</b>
        </div>
        ${phaseRows}
        ${earlier ? `<p class="muted" data-earlier-cycles style="margin:0;font-size:.8rem">${earlier === 1 ? '1 session from before this cycle is' : `${earlier} sessions from before this cycle are`} in the Feed.</p>` : ''}
      </div>`;
    }).join('');

    document.getElementById('logContent').innerHTML = html;
  }

  // ── Routing ──────────────────────────────────────────────────────────

  function renderContent() {
    if      (activeTab === 'feed')   renderFeed();
    else if (activeTab === 'charts') renderCharts();
    else if (activeTab === 'phases') renderPhases();
  }

  // ── Bootstrap ────────────────────────────────────────────────────────

  function draw() {
    if (!Storage.getPlan(planFilter)) planFilter = 'all'; // deleted on another device
    root.innerHTML = buildHeaderHtml();
    renderSignalsPanel();

    document.getElementById('logPlanFilter')?.addEventListener('change', e => {
      planFilter = e.target.value;
      renderContent();
    });

    document.querySelectorAll('[data-log-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.logTab;
        document.querySelectorAll('[data-log-tab]').forEach(b =>
          b.classList.toggle('active', b === btn)
        );
        renderContent();
      });
    });

    renderContent();
  }

  draw();
  return draw; // for news from another device: the tab, the filters and the open rows stay
}

// ── Canvas chart helper ───────────────────────────────────────────────────

// Round numbers from just below `lo` to just above `hi`, in steps of 1, 2, 5, 10, 20, 50…
function axisTicks(lo, hi) {
  let step = 1;
  for (let i = 0; (hi - lo) / step > 4; i++) step = [2, 5, 10][i % 3] * 10 ** Math.floor(i / 3);
  const ticks = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) ticks.push(v);
  return ticks;
}

function drawLineChart(canvas, seriesList, { ticks, xMin, xMax, weekName }) {
  // Drawn in the screen's own pixels, or the small numbers blur on a phone.
  const W = canvas.offsetWidth || 400, H = canvas.offsetHeight || 130, scale = window.devicePixelRatio || 1;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#0C0E12'; ctx.fillRect(0, 0, W, H);

  const pad = { top: 12, right: 16, bottom: 24, left: 36 };
  const yMin = ticks[0], yMax = ticks.at(-1);
  const xOf = week => pad.left + (week - xMin) / (xMax - xMin) * (W - pad.left - pad.right);
  const yOf = value => H - pad.bottom - (value - yMin) / (yMax - yMin) * (H - pad.top - pad.bottom);

  // A line and a number for each step. Zero, bodyweight alone, stands out a little.
  ctx.font = '10px Archivo, system-ui'; ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
  for (const v of ticks) {
    ctx.strokeStyle = v === 0 ? 'rgba(255,255,255,.3)' : 'rgba(255,255,255,.08)';
    ctx.beginPath(); ctx.moveTo(pad.left, yOf(v)); ctx.lineTo(W - pad.right, yOf(v)); ctx.stroke();
    ctx.fillStyle = '#838B99'; ctx.textAlign = 'right'; ctx.fillText(v, pad.left - 8, yOf(v));
  }
  ctx.textAlign = 'center';
  [0, 1, 2, 3].map(i => Math.round(xMin + i * (xMax - xMin) / 3)).forEach(w => ctx.fillText(weekName(w), xOf(w), H - 8));

  for (const { color, points } of seriesList) {
    const pts = points.slice().sort((a, b) => a.x - b.x);
    ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach(p => ctx.lineTo(xOf(p.x), yOf(p.y)));
    ctx.stroke();
    pts.forEach(p => { ctx.beginPath(); ctx.arc(xOf(p.x), yOf(p.y), 3, 0, Math.PI * 2); ctx.fill(); });
  }
}
