// Cycle view — ASCENT "Macrocycle": the whole cycle as a month-grouped week grid,
// phase-tinted day cells, a sign for how a day is marked, comp marker, tap → day detail card.
import { Storage, isCheckInOnly } from '../storage.js';
import { Program } from '../program.js';
import { isSessionDone } from '../exercise-inputs.js';
import { escHtml as esc, rpeText, SIGNS, wentHow } from '../ui.js';
import { today, mondayDow } from '../dates.js';
import { chosenDay, chooseDay, setSelectedDate } from './today-day.js';
import { bestLifts } from './cycle-complete.js';
import { planToRead } from './tweak-return.js';

const MON_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DOW_SHORT = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const CHOSEN_KEY = 'cycleSelectedDay';

export function renderCalendar(root) {
  const activePlan = planToRead();
  const start = Program.effectiveStart(activePlan?.settings);
  let selectedIso = chosenDay(CHOSEN_KEY);

  function render() {
    const header = `<div style="display:flex;align-items:flex-end;justify-content:space-between">
      <div class="screen-title">Macrocycle</div>
      ${start ? `<div style="font:700 12px 'Archivo';letter-spacing:.04em;text-transform:uppercase">${currentWeekLabel()}</div>` : ''}
    </div>`;

    if (!start) {
      root.innerHTML = header + `<div class="card"><h2>No cycle configured</h2>
        <p class="muted">Set a cycle start or competition date first.</p>
        <button class="primary" onclick="location.hash='#profile'">Go to Profile</button></div>`;
      return;
    }

    root.innerHTML = header
      + rangeBarHtml()
      + legendHtml()
      + summaryCardHtml(activePlan?.settings, activePlan?.days)
      + gridHtml()
      + `<div id="dayPanel">${selectedIso ? detailCardHtml(selectedIso) : ''}</div>`;

    placePanel();
    wire();
  }

  // Under the week of its day: the end of a long plan is many screens away.
  function placePanel() {
    root.querySelector(`[data-date="${selectedIso}"]`)?.closest('.wk-row').after(root.querySelector('#dayPanel'));
  }

  // Two delegated listeners instead of one per cell — a tap only moves the
  // selection highlight and the detail card, never rebuilds the view.
  function wire() {
    root.querySelector('[data-cycle-grid]')?.addEventListener('click', e => {
      const cell = e.target.closest('[data-date]');
      if (cell) selectDay(cell.dataset.date);
    });
    root.querySelector('#dayPanel')?.addEventListener('click', e => {
      if (!e.target.closest('[data-open-today]')) return;
      setSelectedDate(selectedIso);
      location.hash = '#today';
    });
  }

  function selectDay(iso) {
    selectedIso = iso;
    chooseDay(CHOSEN_KEY, iso);
    root.querySelector('.cyc-cell.selected')?.classList.remove('selected');
    const cell = root.querySelector(`[data-date="${iso}"]`), panel = root.querySelector('#dayPanel');
    cell.classList.add('selected');
    const topOf = () => cell.getBoundingClientRect().top, top = topOf();
    panel.innerHTML = detailCardHtml(iso);
    placePanel();
    window.scrollBy(0, topOf() - top); // a card that was open further up is gone, and the day would jump
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function currentWeekLabel() {
    const weeks = Program.cycleWeeksOf(activePlan.settings);
    if (today() < start) return `Starts ${pretty(start)}`;
    const ctx = Program.resolveForSettings(activePlan.settings, today());
    return ctx.outOfCycle ? 'Complete' : `Wk ${ctx.weekIdx} / ${weeks}`;
  }

  function rangeBarHtml() {
    const weeks = Program.cycleWeeksOf(activePlan.settings), missed = Program.missedWeeks(activePlan.settings);
    const endIso = Program.effectiveEnd(activePlan.settings);
    return `<div class="cycle-range">
      <span>${pretty(start)}</span><span class="arrow">→</span><span>${pretty(endIso)}</span>
      <span class="len">${weeks} weeks${missed ? ` + ${missed} missed` : ''}</span>
    </div>`;
  }

  function legendHtml() {
    return `<div class="phase-legend">
      <div class="phase-legend-item"><div class="phase-legend-dot phase-base"></div>Base</div>
      <div class="phase-legend-item"><div class="phase-legend-dot phase-build"></div>Build</div>
      <div class="phase-legend-item"><div class="phase-legend-dot phase-peak"></div>Peak</div>
      <div class="phase-legend-item"><div class="phase-legend-dot phase-taper"></div>Taper</div>
      <div class="phase-legend-item"><div class="phase-legend-dot phase-deload"></div>Deload</div>
      <div class="phase-legend-item"><span class="cmark">✓</span>Done</div>
      <div class="phase-legend-item"><span class="cmark partial">½</span>Partial</div>
      <div class="phase-legend-item"><span class="cmark missed">✗</span>Missed</div>
      ${activePlan.settings.compDate ? '<div class="phase-legend-item"><span class="comp-mark">★</span>Goal</div>' : ''}
    </div>`;
  }

  function gridHtml() {
    const todayIso = today();
    const days = activePlan?.days || {};

    // One record per plan day: Mon-based weekday column + its place in the cycle.
    const dayRecords = Program.planDays(activePlan.settings).map(iso => {
      const d = new Date(iso + 'T00:00:00');
      return { iso, d, dow: mondayDow(d), ctx: Program.resolveForSettings(activePlan.settings, iso) };
    });

    // Group by calendar month first — a training week can straddle two months, and
    // each side needs to land in its own month's block rather than the row's month.
    const sections = [];
    let cur = null;
    for (const rec of dayRecords) {
      const key = `${rec.d.getFullYear()}-${rec.d.getMonth()}`;
      if (!cur || cur.key !== key) {
        cur = { key, label: `${MON_SHORT[rec.d.getMonth()]} ${rec.d.getFullYear()}`, days: [] };
        sections.push(cur);
      }
      cur.days.push(rec);
    }

    function cellHtml(rec) {
      const { iso, d, ctx } = rec;
      const classes = ['cyc-cell'];
      if (ctx && !ctx.outOfCycle) {
        classes.push(ctx.phase);
        if (ctx.deload) classes.push('deload');
        if (ctx.isRest) classes.push('rest');
      } else {
        classes.push('out');
      }
      if (iso === todayIso) classes.push('today');
      if (iso === selectedIso) classes.push('selected');

      const went = wentHow(days[iso]), sign = SIGNS[went] ?? '';
      const comp = activePlan.settings?.compDate === iso ? '<span class="comp-mark">★</span>' : '';
      const facts = [ctx?.phase, ctx?.deload && 'deload', ctx?.isRest && 'rest day', comp && 'goal', sign && (went === 'completed' ? 'done' : went)];
      const aria = `${DOW_SHORT[rec.dow]} ${d.getDate()} ${MON_SHORT[d.getMonth()]}: ${facts.filter(Boolean).join(', ')}`;
      return `<button type="button" class="${classes.join(' ')}" data-date="${iso}" aria-label="${aria}">
          <span>${d.getDate()}</span>${sign && `<span class="cmark ${went}">${sign}</span>`}${comp}
        </button>`;
    }

    let html = `<div data-cycle-grid>
      <div class="wk-dowhead"><div class="rail"></div>
        <div class="days">${['M','T','W','T','F','S','S'].map(d => `<span>${d}</span>`).join('')}</div>
      </div>`;

    for (const sec of sections) {
      html += `<div class="wk-month"><div class="rail"></div>
        <div class="mlabel">${sec.label}</div><div class="mline"></div></div>`;

      // Leading blanks align the section's first real day to its weekday column;
      // trailing blanks complete the last row instead of borrowing next month's days.
      const rows = [];
      let row = new Array(sec.days[0].dow).fill(null);
      for (const rec of sec.days) {
        if (row.length === 7) { rows.push(row); row = []; }
        row.push(rec);
      }
      if (row.length) { while (row.length < 7) row.push(null); rows.push(row); }

      for (const cells of rows) {
        const railWeek = cells.find(Boolean)?.ctx.weekIdx ?? '';
        html += `<div class="wk-row"><div class="rail">${railWeek}</div><div class="cells">`;
        html += cells.map(rec => rec ? cellHtml(rec) : '<div></div>').join('');
        html += `</div></div>`;
      }
    }
    html += `</div>`;
    return html;
  }

  function detailCardHtml(iso) {
    const ctx = Program.resolveDay(activePlan, iso);
    if (!ctx || ctx.outOfCycle) {
      return `<div class="card detail-card"><p class="muted">${pretty(iso)} — outside the cycle window.</p></div>`;
    }
    let session = null;
    try { session = Program.build(activePlan, iso, Storage.get().benchmarks, Program.readinessCtxOf(activePlan.days[iso]), today()); } catch (_) { /* ignore */ }
    const log = Storage.getDay(activePlan.id, iso), mark = isCheckInOnly(log) ? 'check-in only' : wentHow(log);
    const said = [mark && `<span class="badge">${esc(mark)}</span>`, log?.sessionNotes && `<span class="muted">${esc(log.sessionNotes)}</span>`].filter(Boolean).join(' ');
    const isGoal = activePlan.settings?.compDate === iso;

    const items = (session?.exercises || []).map(ex => {
      const rpe = ex.rpeRange ? ` · RPE ${rpeText(ex.rpeRange)}` : '';
      return `<div class="detail-item">${ex.name}${rpe}</div>`;
    }).join('');

    return `<div class="card detail-card">
      <div class="detail-head">
        <div class="section-label">${pretty(iso)} · Wk ${ctx.weekIdx}${ctx.deload ? ' · Deload' : ''}${isGoal ? ` · 🏆 ${ctx.peakType === 'comp' ? 'Comp' : 'Goal day'}` : ''}</div>
        <span class="badge ${ctx.phase}">${ctx.phase}</span>
      </div>
      <div class="detail-title">${session?.label || '—'}</div>
      ${session?.energySystem && session.energySystem !== '—' ? `<div class="muted" style="margin:-4px 0 8px">${session.energySystem}</div>` : ''}
      <div>${items}</div>
      ${said && `<div style="margin-top:10px">${said}</div>`}
      <button class="mini-btn" data-open-today style="margin-top:13px">Open in Today</button>
    </div>`;
  }

  render();
}

// ── Cycle summary (kept for tests + at-a-glance week progress) ──────────────

function summaryCardHtml(settings, days = {}) {
  const startIso = Program.effectiveStart(settings);
  if (!startIso) {
    return `<div class="card" data-cycle-summary>
      <div style="font-weight:600;margin-bottom:8px">Set up your cycle in Profile</div>
      <div class="muted">Choose a cycle start or competition date to track progress here.</div>
    </div>`;
  }

  const cycleWeeks = Program.cycleWeeksOf(settings);
  const cycleEndIso = Program.planDays(settings).at(-1);
  const pattern    = Program.buildPhasePattern(cycleWeeks, settings?.peakType);
  const todayIso = today();
  const on = iso => Program.resolveForSettings(settings, iso);
  const now = on(todayIso);
  const inCycle = !now.outOfCycle;
  const notStarted = todayIso < startIso;
  const weekIdx = inCycle ? now.weekIdx : 1; // only shown inside the cycle
  const phaseInfo = pattern[weekIdx - 1] || {};

  let scheduledSessions = 0;
  let loggedSessions = 0;

  // Not simply seven days: the last week runs on until the comp (ADR-0028). And after the
  // plan was extended the same week number can come twice, first missed, then trained.
  for (const iso of Program.sessionDays(settings)) {
    const ctx = on(iso);
    if (ctx.start !== now.start || ctx.weekIdx !== now.weekIdx) continue;
    scheduledSessions++;
    if (isSessionDone(days[iso])) loggedSessions++;
  }

  const best = bestLifts({ settings, days });
  const phaseLabel = titleCase(phaseInfo.name || phaseInfo.phase || '');
  const title = inCycle
    ? `Week ${weekIdx} of ${cycleWeeks} · ${phaseLabel}`
    : notStarted ? 'Cycle not started' : 'Cycle complete';
  const statusLabel = inCycle ? 'This week' : notStarted ? 'Starts' : 'Completed';
  const statusValue = inCycle
    ? `${loggedSessions} / ${scheduledSessions} sessions`
    : pretty(notStarted ? startIso : cycleEndIso);

  return `<div class="card" data-cycle-summary>
    <div style="font:700 13px 'Archivo';margin-bottom:6px">${title}</div>
    <div class="row" style="gap:20px;flex-wrap:wrap">
      <div><span class="muted">${statusLabel}</span><br><b>${statusValue}</b></div>
      <div><span class="muted">Heaviest hang</span><br><b>${formatKg(best.maxHang20mm)}</b></div>
      <div><span class="muted">Heaviest pull</span><br><b>${formatKg(best.pullup1RM)}</b></div>
    </div>
  </div>`;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatKg(value) {
  if (value == null) return '—';
  const rounded = Math.round(value * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : String(rounded)} kg`;
}

function titleCase(value) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '—';
}

// "Mon 4 May", with the year if it is not this one.
function pretty(iso) {
  const d = new Date(iso + 'T00:00:00'), year = iso.slice(0, 4);
  return `${DOW_SHORT[mondayDow(d)]} ${d.getDate()} ${MON_SHORT[d.getMonth()]}${year === today().slice(0, 4) ? '' : ` ${year}`}`;
}
