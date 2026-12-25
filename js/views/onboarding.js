// New-plan onboarding wizard — ASCENT full-screen overlay, 5 steps:
// 0 welcome · 1 goal (discipline + target grade) · 2 current maxes ·
// 3 schedule (anchor mode + calendar + duration) · 4 review & create.
// Note: the design's "available training days" chips are intentionally omitted —
// the weekly layout is fixed Mon/Thu/Sat main + Tue light + Sun optional
// (a core invariant).
import { Storage, isPlaceholder } from '../storage.js';
import { Program } from '../program.js';
import { Loads } from '../loads.js';
import { V_GRADES } from '../limiter.js';
import { flash, PLAN_COLORS, confirmMax, checkBodyweight, escHtml, addedKg, addStep, skipDoubleTap } from '../ui.js';
import { localIso as toLocalISO, today, daysBetween, mondayDow } from '../dates.js';

const F_GRADES = ['6c', '7a', '7a+', '7b', '7b+', '7c', '7c+', '8a'];
// The grades to choose from. One that is stored but not in the list, from an old backup, has its place among them.
export function gradeList(key, stored) {
  const list = key === 'sportGrade' ? F_GRADES : V_GRADES;
  return list.includes(stored) ? list : [...list, stored].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}
const COLORS = Object.keys(PLAN_COLORS);
const MON_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DOW_SHORT = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

export function pretty(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00');
  return `${d.getDate()} ${MON_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}
// What the dates of a new plan mean today, and what nobody picked: only the calendar would show it.
// startDate: the start that was picked, if there was one.
export function datesNote(settings, startDate) {
  const start = Program.effectiveStart(settings), { weekIdx, diffDays } = (start && Program.resolveForSettings(settings, today())) || {};
  return [
    startDate && start && start !== startDate && `Plans start on a Monday, so this one starts on ${prettyDay(start)}.`,
    diffDays >= 0 && !weekIdx && 'These dates are already over.',
    weekIdx > 1 && `The first ${weekIdx > 2 ? `${weekIdx - 1} weeks are` : 'week is'} already over: you would start in week ${weekIdx}.`
  ].filter(Boolean).join(' ');
}
// "4 May → 26 Jul 2026", with both years only if there are two
export const prettyRange = (from, to) => `${from.slice(0, 4) === to.slice(0, 4) ? pretty(from).slice(0, -5) : pretty(from)} → ${pretty(to)}`;
export const prettyDay = iso => (iso ? `${DOW_SHORT[mondayDow(new Date(iso + 'T00:00:00'))]} ${pretty(iso)}` : '—');

export function openOnboarding({ onDone } = {}) {
  const bm = Storage.get().benchmarks || {};
  const maxes = { hangAddKg: bm.maxHang20mm ?? 10, pullMaxKg: bm.pullup1RM ?? 20, bodyKg: bm.bodyweight ?? 70 };
  const grades = { boulderGrade: bm.boulderGrade || 'V6', sportGrade: bm.sportGrade || '7a+' };
  const state = {
    step: 0,
    discipline: { boulder: 'boulder', sport: 'sport' }[Storage.getActivePlan().focus] ?? 'both',
    target: { ...grades },
    draft: { ...maxes, weeks: Program.DEFAULT_CYCLE_WEEKS },
    schedMode: 'start-weeks', // start-weeks | start-end | end-weeks
    peakType: 'comp',         // comp | trip | project — taper length lever (ADR-0007)
    activeField: 'start',     // which date the calendar edits in start-end mode
    startDate: null,
    endDate: null,
    calMonth: today().slice(0, 7) + '-01',
    planName: '',
  };

  const overlay = document.createElement('div');
  overlay.className = 'wizard';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'New plan setup');
  // Whoever goes by the keys or by ear is in here until it closes, and then where they came from. Not
  // a <dialog>, because that would lie over the messages of flash().
  const opener = document.activeElement, behind = document.querySelectorAll('body > :is(header, main, nav)');
  behind.forEach(el => { el.inert = true; });
  overlay.tabIndex = -1;
  document.body.appendChild(overlay);

  // The phone's back gesture, or Escape: one page back, and on the first page the setup closes. A
  // watcher hears that once. Safari has none, there Back is still about the page behind this one.
  let watcher;
  function watchBack() {
    if (!window.CloseWatcher) return;
    watcher = new CloseWatcher();
    watcher.onclose = () => {
      if (state.step === 0) { close(); return; }
      state.step--;
      render();
      watchBack();
    };
  }

  function close(done = false) {
    watcher?.destroy();
    overlay.remove();
    behind.forEach(el => { el.inert = false; });
    opener.focus({ preventScroll: true });
    skipDoubleTap();
    if (done && typeof onDone === 'function') onDone();
  }

  // Somebody signs in while this is open, and the plans of the other devices come in. A new plan
  // would take the place of the one in use, everywhere, and maybe nobody wants it any more. app.js
  // says when there is news.
  let inUse = Storage.activeId();
  overlay.addEventListener('news', () => {
    const { id, name, auto } = Storage.getActivePlan();
    if (document.hidden || id === inUse || auto) return;
    inUse = id;
    if (confirm(`Your plan "${name}" has just come in from another device.\n\nClose this setup and go on with that plan? What you entered here will be gone.`)) close();
  });

  // Which of the two target grades this plan has. The other one stays as it is stored.
  const gradeKey = () => (state.discipline === 'sport' ? 'sportGrade' : 'boulderGrade');

  const focusOf = () => (state.discipline === 'both' ? 'hybrid' : state.discipline);

  // The plan's settings as chosen so far, the first and last day the engine makes of them
  // (a plan always starts on a Monday), and the value that follows from the two picked.
  function derived() {
    const { schedMode, startDate, endDate } = state;
    // Both dates: anchor on the comp date so the plan ends on it. The engine rounds to the
    // nearest week too, so a chosen Monday start is the start (ADR-0028).
    const between = schedMode === 'start-end' && startDate && endDate > startDate ? Math.max(1, Math.round((daysBetween(startDate, endDate) + 1) / 7)) : null;
    const weeks = schedMode !== 'start-end' ? state.draft.weeks : between && Program.clampCycleWeeks(between);
    const settings = {
      ...(schedMode === 'start-weeks'
        ? { anchorMode: 'startDate', startDate, compDate: null }
        : { anchorMode: 'compDate', startDate: null, compDate: endDate }),
      cycleWeeks: weeks,
      peakType: state.peakType
    };
    const start = weeks && Program.effectiveStart(settings), end = weeks && Program.effectiveEnd(settings);
    const [derivedLabel, derivedValue] = {
      'start-weeks': ['Cycle ends', pretty(end)],
      'end-weeks': ['Cycle starts', pretty(start)],
      'start-end': ['Duration', weeks ? `${weeks} weeks` : '—']
    }[schedMode];
    const isHeld = schedMode === 'start-end' && between !== weeks;
    const note = [
      schedMode === 'start-end' && startDate && endDate && !weeks && 'The end has to come after the start.',
      isHeld && `A plan takes ${Program.MIN_CYCLE_WEEKS} to ${Program.MAX_CYCLE_WEEKS} weeks, so this one starts on ${prettyDay(start)}.`,
      start && datesNote(settings, schedMode !== 'end-weeks' && !isHeld && startDate)
    ].filter(Boolean).join(' ');
    return { settings, weeks, start, end, derivedLabel, derivedValue, noteHtml: note && `<div class="wiz-sub" data-dates-note style="flex-basis:100%;margin:0">${note}</div>` };
  }

  // The plan in use if it isn't over yet, and whether it stays in use: one made early, for the time after it, waits.
  function inUseNow() {
    const { name, settings } = Storage.getActivePlan(), end = Program.effectiveEnd(settings);
    return end >= today() ? { name, end, stays: derived().start > end } : null;
  }

  // One that was not changed here stays as it is stored: another device may have sent a newer one.
  const benchmarks = () => Object.fromEntries([['maxHang20mm', 'hangAddKg'], ['pullup1RM', 'pullMaxKg'], ['bodyweight', 'bodyKg']]
    .map(([key, field]) => [key, (state.draft[field] === maxes[field] ? Storage.get().benchmarks[key] : null) ?? state.draft[field]]));
  const shown = { ...benchmarks(), ...grades };

  // What Today will suggest the first time the plan trains a lift. Worked out there, because
  // the program takes shares of the total load: 70% of a +20 kg pull-up is not +14 (ADR-0013).
  // From today on: a plan that ends on a comp is often weeks old when it is made.
  function firstLoad(kind) {
    const plan = { focus: focusOf(), days: {}, settings: derived().settings };
    const now = today(), bm = { ...Storage.get().benchmarks, ...benchmarks() };
    for (const dateISO of Program.planDays(plan.settings)) {
      if (dateISO < now) continue;
      const { sessionId, exercises } = Program.build(plan, dateISO, bm, null, now);
      for (const [exerciseIndex, exercise] of (exercises ?? []).entries()) {
        const kg = exercise.kind === kind ? Loads.resolveForDay({ exercise, exerciseIndex, sessionId, dateISO, days: [], benchmarks: bm })?.suggestedKg : null;
        if (kg != null) return addedKg(kg);
      }
    }
    return '—';
  }

  function stepValid() {
    if (state.step === 3) {
      const d = derived();
      if (state.schedMode === 'start-weeks') return !!state.startDate;
      if (state.schedMode === 'end-weeks') return !!state.endDate;
      return !!(state.startDate && state.endDate && d.weeks);
    }
    return true;
  }

  // ADR-0021 §4, on leaving the maxes step. Compared with the last value that got
  // through, not the stored benchmark, so Back → Next doesn't ask again; a declined
  // value goes back to it. False keeps the athlete on the step.
  const checkedMax = { ...state.draft }, passed = { hangAddKg: bm, pullMaxKg: bm }; // each max with the bodyweight it got through with
  function maxesConfirmed() {
    let ok = true;
    const check = (key, isRight) => {
      const kg = state.draft[key], isNumber = Number.isFinite(kg);
      if (!isNumber) flash('That is not a number. The one from before is back.');
      if (isNumber && isRight(kg)) checkedMax[key] = kg;
      else { state.draft[key] = checkedMax[key]; ok = false; }
    };
    const checkMax = (key, field) => check(key, kg => {
      const now = { [field]: kg, bodyweight: checkedMax.bodyKg }, isRight = confirmMax(field, passed[key], now);
      if (isRight) passed[key] = now;
      return isRight;
    });
    check('bodyKg', checkBodyweight);
    checkMax('hangAddKg', 'maxHang20mm');
    checkMax('pullMaxKg', 'pullup1RM');
    return ok;
  }

  // ── Step bodies ─────────────────────────────────────────────────────────

  function s0Html() {
    return `<div style="padding-top:16px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:16px">
      <div style="width:64px;height:64px;border-radius:18px;background:linear-gradient(150deg,var(--accent),var(--good));display:flex;align-items:center;justify-content:center">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#04222A" stroke-width="2" stroke-linejoin="round"><path d="M3 20h18L14 6l-3.5 7-2-3z"></path></svg>
      </div>
      <div>
        <div style="font:800 24px 'Archivo';text-transform:uppercase;line-height:1.05">Build your<br>training block</div>
        <div style="font:400 13px 'Archivo';color:var(--muted);margin:10px auto 0;line-height:1.5;max-width:250px">A periodized plan — Base, Build, Peak, Taper — with loads from your maxes that adapt to daily readiness.</div>
      </div>
      <div style="width:100%;display:flex;flex-direction:column;gap:12px;margin-top:6px">
        ${['Auto-calculated hangboard & pull-up loads', 'Adapts each day to your readiness', 'Built-in deload weeks & retests'].map(t =>
          `<div class="feature-li"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"></path></svg><span>${t}</span></div>`).join('')}
      </div>
    </div>`;
  }

  const choiceHtml = (key, val, label, chosen) =>
    `<button type="button" class="choice ${chosen === val ? 'active' : ''}" data-${key}="${val}" aria-pressed="${chosen === val}">${label}</button>`;

  function s1Html() {
    const choice = (val, label) => choiceHtml('disc', val, label, state.discipline);
    return `<div style="display:flex;flex-direction:column;gap:22px;padding-top:6px">
      <div><div class="wiz-h">What's the goal?</div><div class="wiz-sub">Sets the emphasis of your sessions.</div></div>
      <div>
        <div class="section-label" style="margin-bottom:9px">Discipline</div>
        <div class="choice-row">${choice('boulder', 'Boulder')}${choice('sport', 'Sport')}${choice('both', 'Both')}</div>
      </div>
      <div>
        <div class="section-label" style="margin-bottom:9px">Target grade</div>
        <div class="big-stepper">
          <button type="button" data-grade="-1">−</button>
          <div class="bs-val">${escHtml(state.target[gradeKey()])}</div>
          <button type="button" data-grade="1">＋</button>
        </div>
      </div>
    </div>`;
  }

  function maxRow(label, sub, field, step) {
    return `<div style="display:flex;justify-content:space-between;align-items:center">
      <div><div style="font:600 13px 'Archivo'">${label}</div><div style="font:400 10px 'Archivo';color:var(--muted)">${sub}</div></div>
      <div class="stepper" style="width:auto">
        <button type="button" data-max-step="-" data-field="${field}" data-step-amount="${step}">−</button>
        <input type="number" data-max-input="${field}" aria-label="${label}" value="${escHtml(state.draft[field])}" step="${step}" style="width:56px">
        <button type="button" data-max-step="+" data-field="${field}" data-step-amount="${step}">＋</button>
      </div>
    </div>`;
  }

  function s2Html() {
    return `<div style="display:flex;flex-direction:column;gap:18px;padding-top:6px">
      <div><div class="wiz-h">Your current maxes</div><div class="wiz-sub">We set your starting loads from these. Estimate if unsure: the first Monday is normally a strength test that measures both lifts.</div></div>
      <div style="display:flex;flex-direction:column;gap:13px">
        ${maxRow('Max-hang added load', 'kg · best 10s hang on 20mm', 'hangAddKg', 1)}
        ${maxRow('1RM weighted pull-up', 'kg added', 'pullMaxKg', 1)}
        ${maxRow('Bodyweight', 'kg', 'bodyKg', 1)}
      </div>
    </div>`;
  }

  function calendarHtml() {
    const monthISO = state.calMonth;
    const year  = parseInt(monthISO.slice(0, 4), 10);
    const month = parseInt(monthISO.slice(5, 7), 10);
    const todayISO = today();
    const selected = (state.schedMode === 'end-weeks' || (state.schedMode === 'start-end' && state.activeField === 'end'))
      ? state.endDate : state.startDate;

    const { start: bandStart, end: bandEnd } = derived();

    const offset = mondayDow(new Date(year, month - 1, 1));
    const cursor = new Date(year, month - 1, 1 - offset);
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const iso = toLocalISO(cursor);
      const isCurrentMonth = cursor.getMonth() === month - 1;
      let cls = 'dp-cell';
      if (iso === selected) cls += ' dp-selected';
      else if (bandStart && bandEnd && iso >= bandStart && iso <= bandEnd) cls += ' dp-in-band';
      if (iso === todayISO) cls += ' dp-today';
      if (!isCurrentMonth) cls += ' dp-other-month';
      cells += `<button type="button" class="${cls}" data-cal-date="${iso}">${cursor.getDate()}</button>`;
      cursor.setDate(cursor.getDate() + 1);
    }
    const monthName = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long' });
    return `<div class="card" style="padding:12px">
      <div class="dp-nav">
        <button data-cal-nav="-1">‹</button>
        <span>${monthName} ${year}</span>
        <button data-cal-nav="1">›</button>
      </div>
      <div class="dp-header">${['M','T','W','T','F','S','S'].map(h => `<div>${h}</div>`).join('')}</div>
      <div class="dp-grid">${cells}</div>
    </div>`;
  }

  function s3Html() {
    const d = derived();
    const mode = (val, label) => choiceHtml('schmode', val, label, state.schedMode);
    const field = (val, label, iso) => choiceHtml('activefield', val, `${label}${iso ? ` · ${pretty(iso).slice(0, 6)}` : ''}`, state.activeField);
    const peak = (val, label) => choiceHtml('peaktype', val, label, state.peakType);
    const showWeeks = state.schedMode !== 'start-end';
    const dateLabel = state.schedMode === 'start-weeks' ? 'Start date'
      : state.schedMode === 'end-weeks' ? 'Comp / end date' : '';
    const fieldToggle = state.schedMode === 'start-end'
      ? `<div class="choice-row" style="margin-bottom:9px">${field('start', 'Start', state.startDate)}${field('end', 'End', state.endDate)}</div>`
      : `<div class="section-label" style="margin-bottom:9px">${dateLabel}</div>`;

    return `<div style="display:flex;flex-direction:column;gap:18px;padding-top:6px">
      <div><div class="wiz-h">Schedule</div><div class="wiz-sub">Pick any two — the third is calculated for you.</div></div>
      <div class="card" style="padding:11px 13px">
        <div style="font:600 11px 'Archivo';color:var(--text2)">Sessions land on <b>Mon · Thu · Sat</b> — Tue light, Sun optional, Wed/Fri rest. The weekly layout is fixed by the program.</div>
      </div>
      <div>
        <div class="section-label" style="margin-bottom:9px">Peaking for</div>
        <div class="choice-row">${peak('comp', 'Comp')}${peak('trip', 'Trip')}${peak('project', 'Project')}</div>
        <div style="font:400 11px 'Archivo';color:var(--muted);margin-top:8px">Comp: 1-week taper. Trip / project: 2-week taper riding the peak window. The day before is a full rest day in all three.</div>
      </div>
      <div>
        <div class="section-label" style="margin-bottom:9px">I know my…</div>
        <div class="choice-stack">
          ${mode('start-weeks', 'Start date + Duration')}
          ${mode('start-end', 'Start date + Comp / end date')}
          ${mode('end-weeks', 'Comp / end date + Duration')}
        </div>
      </div>
      <div>
        ${fieldToggle}
        ${calendarHtml()}
      </div>
      ${showWeeks ? `<div>
        <div class="section-label" style="margin-bottom:9px">Duration</div>
        <div class="big-stepper">
          <button type="button" data-weeks="-1">−</button>
          <div><div class="bs-val">${state.draft.weeks}</div><div class="bs-unit">weeks</div></div>
          <button type="button" data-weeks="1">＋</button>
        </div>
      </div>` : ''}
      <div class="callout" style="margin-top:0">
        <span class="k">${d.derivedLabel}</span><span class="v">${d.derivedValue}</span>
        ${d.noteHtml}
      </div>
    </div>`;
  }

  function s4Html() {
    const d = derived(), used = inUseNow();
    const focus = focusOf();
    const loadRow = (label, kind) => `<div style="display:flex;justify-content:space-between;font:600 13px 'Archivo'"><span style="color:var(--text2)">${label}</span><span style="font-variant-numeric:tabular-nums" data-first-load>${firstLoad(kind)}</span></div>`;
    const defaultName = `${focus.charAt(0).toUpperCase() + focus.slice(1)} ${d.weeks}wk`;

    return `<div style="display:flex;flex-direction:column;gap:16px;padding-top:6px">
      <div><div class="wiz-h">Review</div><div class="wiz-sub">You can change anything later.</div></div>
      <div class="field" style="margin:0">
        <label for="ob-name">Plan name</label>
        <input type="text" id="ob-name" value="${escHtml(state.planName || defaultName)}" autocomplete="off">
      </div>
      <div class="review-rows">
        <div class="rr"><span class="rk">Focus</span><span class="rv">${focus}</span></div>
        <div class="rr"><span class="rk">Target grade</span><span class="rv">${escHtml(state.target[gradeKey()])}</span></div>
        <div class="rr"><span class="rk">Training days</span><span class="rv">Mon · Thu · Sat (+Tue/Sun)</span></div>
        <div class="rr"><span class="rk">Length</span><span class="rv">${d.weeks} weeks</span></div>
        <div class="rr"><span class="rk">Peaking for</span><span class="rv">${state.peakType}</span></div>
        <div class="rr"><span class="rk">Starts</span><span class="rv">${prettyDay(d.start)}</span></div>
        <div class="rr"><span class="rk">${d.settings.compDate ? 'Comp / end' : 'Ends'}</span><span class="rv">${prettyDay(d.end)}</span></div>
      </div>
      ${d.noteHtml}
      ${used ? `<div class="wiz-sub" data-in-use style="margin:0">${used.stays ? `"${escHtml(used.name)}" stays in use until it ends on ${prettyDay(used.end)}.` : `It takes the place of "${escHtml(used.name)}", which runs until ${prettyDay(used.end)}.`}</div>` : ''}
      <div class="card" style="background:linear-gradient(135deg,rgba(95,212,232,.078),rgba(95,212,232,.012));border-color:rgba(95,212,232,.2)">
        <div class="section-label" style="color:var(--accent);margin-bottom:10px">Starting loads from your maxes</div>
        <div style="display:grid;gap:7px">
          ${loadRow('First max hangs', 'hangboard')}
          ${loadRow('First weighted pull-ups', 'pullup')}
        </div>
      </div>
    </div>`;
  }

  // ── Frame ───────────────────────────────────────────────────────────────

  let drawn; // the step on the screen
  function render() {
    // The same step stays where it was scrolled to, or the next of two quick taps hits something else.
    const scrolled = drawn === state.step ? overlay.querySelector('.wizard-body').scrollTop : 0;
    if (drawn !== state.step) skipDoubleTap();
    const used = overlay.contains(document.activeElement) ? JSON.stringify(document.activeElement.dataset) : null;
    drawn = state.step;
    const bodies = [s0Html, s1Html, s2Html, s3Html, s4Html];
    const nextLabel = state.step === 0 ? "Let's go"
      : state.step === 4 ? 'Create plan' : stepValid() ? 'Next' : state.startDate && state.endDate ? 'Change a date first' : 'Pick a date first';
    const dots = [0,1,2,3,4].map(i =>
      `<div class="wdot ${i <= state.step ? 'done' : ''}"></div>`).join('');

    overlay.innerHTML = `
      <div class="wizard-top">
        <button class="cancel" data-ob="cancel">Cancel</button>
        <div class="stepno">New plan · ${state.step + 1} / 5</div>
      </div>
      <div class="wizard-dots">${dots}</div>
      <div class="wizard-body">${bodies[state.step]()}</div>
      <div class="wizard-foot">
        ${state.step > 0 ? '<button class="ghost" data-ob="back">Back</button>' : ''}
        <button class="primary" data-ob="next" ${stepValid() ? '' : 'disabled style="opacity:.45"'}>${nextLabel}</button>
      </div>`;
    // Safari can draw a step with what was typed there the last time, even in a wizard that was cancelled.
    overlay.querySelectorAll('input').forEach(inp => { inp.value = inp.defaultValue; });
    overlay.querySelector('.wizard-body').scrollTop = scrolled;
    // The button that was used keeps the focus, for whoever goes by the keys.
    [...overlay.querySelectorAll('button')].find(btn => JSON.stringify(btn.dataset) === used)?.focus({ preventScroll: true });

    wire();
  }

  function wire() {
    overlay.querySelector('[data-ob="cancel"]')?.addEventListener('click', () => close(false));
    overlay.querySelector('[data-ob="back"]')?.addEventListener('click', () => { state.step--; render(); });
    overlay.querySelector('[data-ob="next"]')?.addEventListener('click', () => {
      if (!stepValid()) return;
      if (state.step === 4) { create(); return; }
      if (state.step !== 2 || maxesConfirmed()) state.step++;
      render();
    });

    // s1
    overlay.querySelectorAll('[data-disc]').forEach(el => el.addEventListener('click', () => {
      state.discipline = el.dataset.disc;
      render();
    }));
    overlay.querySelectorAll('[data-grade]').forEach(el => el.addEventListener('click', () => {
      const key = gradeKey(), list = gradeList(key, state.target[key]);
      state.target[key] = list[list.indexOf(state.target[key]) + parseInt(el.dataset.grade, 10)] ?? state.target[key];
      render();
    }));

    // s2
    overlay.querySelectorAll('[data-max-step]').forEach(btn => btn.addEventListener('click', () => {
      const f = btn.dataset.field;
      const amount = parseFloat(btn.dataset.stepAmount);
      const dir = btn.dataset.maxStep === '+' ? 1 : -1;
      state.draft[f] = addStep(state.draft[f] ?? checkedMax[f], dir * amount);
      const inp = overlay.querySelector(`[data-max-input="${f}"]`);
      if (inp) inp.value = state.draft[f];
    }));
    overlay.querySelectorAll('[data-max-input]').forEach(inp => inp.addEventListener('change', () => {
      state.draft[inp.dataset.maxInput] = inp.value === '' ? null : Number(inp.value);
    }));

    // s3
    overlay.querySelectorAll('[data-peaktype]').forEach(el => el.addEventListener('click', () => {
      state.peakType = el.dataset.peaktype;
      render();
    }));
    overlay.querySelectorAll('[data-schmode]').forEach(el => el.addEventListener('click', () => {
      state.schedMode = el.dataset.schmode;
      state.activeField = state.startDate && !state.endDate ? 'end' : 'start'; // of a date picked before
      render();
    }));
    overlay.querySelectorAll('[data-activefield]').forEach(el => el.addEventListener('click', () => {
      state.activeField = el.dataset.activefield;
      render();
    }));
    overlay.querySelectorAll('[data-cal-nav]').forEach(btn => btn.addEventListener('click', () => {
      const delta = parseInt(btn.dataset.calNav, 10);
      const [y, m] = state.calMonth.split('-').map(Number);
      let nm = m + delta, ny = y;
      if (nm > 12) { nm = 1; ny++; }
      if (nm < 1)  { nm = 12; ny--; }
      state.calMonth = `${ny}-${String(nm).padStart(2, '0')}-01`;
      render();
    }));
    overlay.querySelectorAll('[data-cal-date]').forEach(cell => cell.addEventListener('click', () => {
      const iso = cell.dataset.calDate;
      if (state.schedMode === 'start-weeks') state.startDate = iso;
      else if (state.schedMode === 'end-weeks') state.endDate = iso;
      else if (state.activeField === 'end') state.endDate = iso;
      else {
        state.startDate = iso;
        if (!state.endDate) state.activeField = 'end'; // the next tap is about the other date
      }
      render();
    }));
    overlay.querySelectorAll('[data-weeks]').forEach(btn => btn.addEventListener('click', () => {
      state.draft.weeks = Program.clampCycleWeeks(state.draft.weeks + parseInt(btn.dataset.weeks, 10));
      render();
    }));

    // s4
    overlay.querySelector('#ob-name')?.addEventListener('input', e => { state.planName = e.target.value; });
  }

  function create() {
    const d = derived(), used = inUseNow();
    const focus = focusOf();
    const name = (state.planName || overlay.querySelector('#ob-name')?.value || '').trim()
      || `${focus.charAt(0).toUpperCase() + focus.slice(1)} ${d.weeks}wk`;
    const usedColors = Storage.listPlans().map(p => p.color);
    const color = COLORS.find(c => !usedColors.includes(c)) || COLORS[0];

    const newId = Storage.addPlan({ name, focus, color });
    // It takes over from the plan that is still in use here, whose cycle may just be over. If it waits for that
    // one's end, the card there leads to it, and then says when that was (cycle-complete.js).
    Storage.setPlanSettings(newId, { ...d.settings, ...(used?.stays ? { follows: Storage.activeId() } : Program.newStart(Storage.getActivePlan().settings, today())) });
    // Benchmarks are global. One the wizard only suggested, because none was stored, is no entry (ADR-0029): the
    // other device may have the real one.
    const key = gradeKey(), { globalBenchmarks: stored } = Storage.raw(), stays = state.target[key] === grades[key] && stored[key];
    const values = { ...benchmarks(), ...(!stays && { [key]: state.target[key] }) };
    Storage.setGlobalBenchmarks(Object.fromEntries(Object.entries(values).filter(([k, value]) => stored[k] || value !== shown[k])), values);
    if (!used?.stays) Storage.setActivePlan(newId);
    for (const plan of Storage.listPlans().filter(isPlaceholder)) Storage.deletePlan(plan.id);

    if (used?.stays) flash(`Plan created. "${used.name}" stays in use until it ends.`, 4000);
    else flash('Plan created.');
    close(true);
  }

  render();
  overlay.focus();
  watchBack();
}
