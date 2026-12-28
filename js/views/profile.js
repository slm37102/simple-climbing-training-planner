// Profile view — ASCENT: identity + benchmarks (edit-in-place) + plans + settings rows.
// Merges the previous Settings and Plans views into one tab.
import { Storage, isAnswerOnly, readBackup } from '../storage.js';
import { Program } from '../program.js';
import { Loads } from '../loads.js';
import { Sync } from '../sync.js';
import { flash, escHtml, safeColor, PLAN_COLORS, nextColor, MAXES, isOddMax, confirmMax, checkBodyweight, addedKgRange, addStep } from '../ui.js';
import { localIso as toLocalISO, today, daysBetween, mondayDow } from '../dates.js';
import { openOnboarding, gradeList, prettyRange } from './onboarding.js';
import { limiterReadout } from '../limiter.js';
import { reopenRetests } from '../replan.js';
import { isSessionDone } from '../exercise-inputs.js';


// Climbing-style personalization (IB-015). The prescription reads
// benchmarks.dominantStyle / dominantAngle to bias 2 anti-style boulders into
// Base/Build bouldering sessions (KG-A10, buildAntiStyleCue in sessions.js); the
// values were collected in the schema (defaults crimp/slight-overhang) but had
// no editor, so they were stuck. These label maps are presentation only — the
// canonical vocabulary lives with STYLE_OPPOSITES/ANGLE_OPPOSITES in sessions.js.
const STYLE_CHOICES = [['crimp', 'Crimp'], ['pocket', 'Pocket'], ['sloper', 'Sloper'], ['pinch', 'Pinch']];
const ANGLE_CHOICES = [['slab', 'Slab'], ['vert', 'Vertical'], ['slight-overhang', 'Slight OH'], ['steep', 'Steep'], ['roof', 'Roof']];
const STYLE_READ = { crimp: 'crimps', pocket: 'pockets', sloper: 'slopers', pinch: 'pinches' };
const ANGLE_READ = { slab: 'slab', vert: 'vertical', 'slight-overhang': 'slight overhang', steep: 'steep overhang', roof: 'roof' };

// What was changed in a form since it was opened. The rest is left as it is stored: another device
// may have changed it in the meantime.
const changesSince = (opened, now) => Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== opened[key]));

// Is the plan form open, or a backup pasted? What is typed there is kept nowhere until it is saved.
export const profileInUse = () => !!document.querySelector('#view #pf-card') || !!document.getElementById('ioArea')?.value;

function planDateRange(plan) {
  const start = Program.effectiveStart(plan.settings);
  if (!start) return 'No dates set';
  const missed = Program.missedWeeks(plan.settings);
  return `${prettyRange(start, Program.effectiveEnd(plan.settings))} · ${Program.cycleWeeksOf(plan.settings)}wk${missed ? ` + ${missed} missed` : ''}`;
}

function planProgressPct(plan) {
  const start = Program.effectiveStart(plan.settings);
  if (!start) return 0;
  const total = Program.planDays(plan.settings).length;
  const idx = daysBetween(start, today()) + 1;
  return Math.max(0, Math.min(100, Math.round((idx / total) * 100)));
}

// The pull-up range of the active plan's current phase, against the 1RM benchmark — the Benchmarks
// card callout. The load for today depends on more than the max, and is on Today.
function pullupRange() {
  try {
    const plan = Storage.getActivePlan();
    const session = Program.build(plan, today(), Storage.get().benchmarks, null, today());
    const pull = (session?.exercises || []).find(e => e.kind === 'pullup');
    if (!pull) return null;
    return Loads.prescribeLoadKg(pull, Storage.get().benchmarks)?.addedKgRange ?? null;
  } catch (_) {
    return null;
  }
}

export function renderProfile(root) {
  let benchEditing = false, justDeclined = [];
  let editId = null, planForm = null; // the open form of an existing plan. A redraw puts the same one back, with what was typed in it
  let pickerState = { startDate: null, compDate: null, startMonth: null, compMonth: null };
  let formOpened = null; // what the plan form showed when it was opened

  function isoFirstOfMonth(isoOrNull) {
    const base = isoOrNull || today();
    return base.slice(0, 7) + '-01';
  }

  // ── Benchmarks card ─────────────────────────────────────────────────────
  // While editing, each value is saved as soon as it is entered, like on Today. An odd max that the
  // athlete says is a mistake goes back to the stored one. If the tap that ended the typing was on
  // "Done", the editor stays open to retype it. On a stepper it does not count on from there. A changed
  // bodyweight can make a stored max odd. "No" then means that the bodyweight is the mistake. Only the first
  // bodyweight ever is kept, and the max is taken out, because loads would go by it.
  function saveBench(field, value) {
    const before = Storage.get().benchmarks, after = { ...before, [field]: value }, maxes = Object.keys(MAXES);
    if (document.hidden && maxes.some(max => isOddMax(max, before, after))) { // the phone was locked, and nobody could answer
      document.addEventListener('visibilitychange', () => saveBench(field, value), { once: true });
      return;
    }
    const isMax = maxes.includes(field), isNo = max => !confirmMax(max, before, after);
    let wrong = []; // whose number the athlete calls a mistake
    if (isMax || checkBodyweight(value)) {
      if (isMax || before.bodyweight) wrong = maxes.some(isNo) ? [field] : [];
      else wrong = maxes.filter(isNo);
      if (!wrong.includes(field)) Storage.setGlobalBenchmarks({ [field]: value, ...Object.fromEntries(wrong.map(max => [max, null])) });
      else if (isMax) flash('Not saved.');
      else flash('Not saved. If that bodyweight is right, correct the max first.');
      for (const max of wrong.filter(max => max !== field)) flash(`${MAXES[max].name} was taken out. Enter only the weight you add.`);
    }
    if (wrong.length) {
      justDeclined = wrong;
      setTimeout(() => { justDeclined = []; }, 500);
    }
    for (const shown of [field, ...wrong]) {
      const input = root.querySelector(`[data-bench-input="${shown}"]`);
      if (input) input.value = Storage.get().benchmarks[shown] ?? '';
    }
  }

  function benchRow(field, name, unitLabel, step) {
    const v = Storage.get().benchmarks[field];
    if (!benchEditing) {
      return `<div class="bench-row">
        <div><div class="b-name">${name}</div><div class="b-unit">${unitLabel}</div></div>
        <div class="b-val">${escHtml(v ?? '—')}<small> kg</small></div>
      </div>`;
    }
    return `<div class="bench-row">
      <div><div class="b-name">${name}</div><div class="b-unit">${unitLabel}</div></div>
      <div class="stepper" style="width:auto">
        <button type="button" data-bench-step="-" data-bench-field="${field}" data-step-amount="${step}">−</button>
        <input type="number" data-bench-input="${field}" aria-label="${name}" value="${escHtml(v)}" step="${step}" style="width:56px">
        <button type="button" data-bench-step="+" data-bench-field="${field}" data-step-amount="${step}">＋</button>
      </div>
    </div>`;
  }

  // What the wizard asks for: the boulder grade, or the sport grade in a sport plan.
  function gradeRowHtml(key, scale, use = '') {
    const stored = Storage.get().benchmarks[key] ?? '';
    return `<div class="bench-row" data-target-grade>
      <div><div class="b-name">Target grade</div><div class="b-unit">${scale}${use}</div></div>
      ${benchEditing
        ? `<select data-bench-grade="${key}" aria-label="Target grade, ${scale}" style="width:auto">${gradeList(key, stored).map(grade => `<option value="${escHtml(grade)}" ${grade === stored ? 'selected' : ''}>${escHtml(grade || '—')}</option>`).join('')}</select>`
        : `<div class="b-val">${escHtml(stored || '—')}</div>`}
    </div>`;
  }

  // Anti-style personalization block (IB-015). Read-only shows the current
  // grip+angle; editing shows pill selectors.
  function stylePillGroup(kind, choices, current) {
    const pills = choices.map(([val, label]) =>
      `<button type="button" class="pill ${current === val ? 'active' : ''}" data-${kind}-pill="${val}">${label}</button>`
    ).join('');
    return `<div class="pill-group word-pills" data-${kind}-group>${pills}</div>`;
  }
  function styleBlockHtml() {
    const { dominantStyle: s, dominantAngle: a } = Storage.get().benchmarks;
    const readable = (STYLE_READ[s] && ANGLE_READ[a])
      ? `${STYLE_READ[s]} · ${ANGLE_READ[a]}`
      : 'not set';
    if (!benchEditing) {
      return `<div class="bench-row" data-style-summary>
        <div><div class="b-name">Strongest style</div><div class="b-unit">biases anti-style boulders</div></div>
        <div class="b-val" style="font-size:.85rem;text-transform:capitalize">${readable}</div>
      </div>`;
    }
    return `<div data-style-edit style="margin-top:10px">
      <div class="b-name" style="margin-bottom:6px">Strongest grip</div>
      ${stylePillGroup('style', STYLE_CHOICES, s)}
      <div class="b-name" style="margin:12px 0 6px">Strongest angle</div>
      ${stylePillGroup('angle', ANGLE_CHOICES, a)}
      <p class="muted" style="margin:10px 0 0;font-size:.72rem">Base/Build bouldering sessions cue 2 problems in the opposite style, to train your weaknesses.</p>
    </div>`;
  }

  function benchmarksCardHtml() {
    const range = pullupRange();
    return `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px">
        <h2 style="margin:0">Benchmarks</h2>
        <button class="mini-btn ${benchEditing ? '' : 'ghost-mini'}" data-bench-toggle>${benchEditing ? 'Done' : 'Edit'}</button>
      </div>
      <p class="muted" style="margin:0 0 14px;font-size:.75rem">Drives every prescribed load. Strength tests and retests update the first two; keep your bodyweight current.</p>
      <div class="bench-rows">
        ${benchRow('maxHang20mm', 'Max-hang added load', 'kg · best 10s hang on 20mm', 1)}
        ${benchRow('pullup1RM', '1RM weighted pull-up', 'kg · added weight', 1)}
        ${benchRow('bodyweight', 'Bodyweight', 'kg', 0.5)}
        ${gradeRowHtml('boulderGrade', 'boulder', ' · "Likely limiter" goes by it')}
        ${Storage.getActivePlan().focus === 'sport' || Storage.get().benchmarks.sportGrade ? gradeRowHtml('sportGrade', 'sport') : ''}
        ${styleBlockHtml()}
      </div>
      ${range ? `<div class="callout"><span class="k">→ This phase's pull-up range</span><span class="v">${addedKgRange(range)}</span></div>` : ''}
    </div>`;
  }

  // ── Limiter readout card (ADR-0011, closes KG-A1/KG-D2) ────────────────
  // Static, informational, target-grade-anchored — recomputes on any
  // benchmark change (including a retest save, since it just re-reads
  // Storage.get().benchmarks on every render). Changes no prescription.
  function limiterCardHtml() {
    const readout = limiterReadout(Storage.get().benchmarks);
    if (!readout) return '';
    const lineHtml = readout.lines.map(l => `<div class="bench-row" data-limiter-line="${l.key}"><div class="b-name" style="max-width:100%">${escHtml(l.text)}</div></div>`).join('');
    return `<div class="card" data-limiter-card>
      <h2 style="margin:0 0 3px">Likely limiter</h2>
      <div class="bench-rows">${lineHtml}</div>
      <p class="muted" style="margin:12px 0 0;font-size:.75rem">${escHtml(readout.caveat)}</p>
    </div>`;
  }

  // ── Plans card ──────────────────────────────────────────────────────────
  function plansCardHtml() {
    const plans = Storage.listPlans();
    const activePlanId = Storage.getActivePlan()?.id;
    const canDelete = plans.length > 1;
    const canArchive = plans.filter(p => !p.archived).length > 1; // the plan in use is never an archived one
    const rank = plan => (plan.id === activePlanId ? 0 : plan.archived ? 2 : 1);
    const sorted = [...plans].sort((a, b) => rank(a) - rank(b));

    const items = sorted.map(plan => {
      const isActive = plan.id === activePlanId;
      const daysLogged = Object.values(plan.days || {}).filter(day => !isAnswerOnly(day)).length;
      const pct = planProgressPct(plan);
      return `<div class="plan-card ${isActive ? 'active-plan' : ''} ${plan.archived ? 'archived-plan' : ''}" data-plan-open="${escHtml(plan.id)}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <div style="min-width:0">
            <div class="pl-name"><span class="plan-dot" style="background:${safeColor(plan.color)}"></span> ${escHtml(plan.name)}</div>
            <div class="pl-sub">${planDateRange(plan)} · ${escHtml(plan.focus)} · ${daysLogged} day${daysLogged !== 1 ? 's' : ''} logged</div>
          </div>
          ${isActive ? '<span class="active-chip">Active</span>' : ''}
        </div>
        <div class="pl-track"><div class="pl-bar" style="width:${pct}%;background:${safeColor(plan.color)}"></div></div>
        <div class="row" style="margin-top:10px;gap:6px">
          ${!isActive ? `<button class="mini-btn ghost-mini" data-action="set-active" data-pid="${escHtml(plan.id)}">Set active</button>` : ''}
          <button class="mini-btn ghost-mini" data-action="edit" data-pid="${escHtml(plan.id)}">Edit</button>
          <button class="mini-btn ghost-mini" data-action="duplicate" data-pid="${escHtml(plan.id)}">Duplicate</button>
          ${plan.archived
            ? `<button class="mini-btn ghost-mini" data-action="unarchive" data-pid="${escHtml(plan.id)}">Unarchive</button>`
            : canArchive ? `<button class="mini-btn ghost-mini" data-action="archive" data-pid="${escHtml(plan.id)}">Archive</button>` : ''}
          ${canDelete ? `<button class="mini-btn ghost-mini" style="color:var(--bad)" data-action="delete" data-pid="${escHtml(plan.id)}">Delete</button>` : ''}
        </div>
      </div>`;
    }).join('');

    return `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:13px">
        <h2 style="margin:0">Plans</h2>
        <button class="mini-btn" id="new-plan-btn">＋ New plan</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:9px">${items}</div>
      <div id="plan-edit-slot"></div>
    </div>`;
  }

  // Legacy inline edit form (existing plans only — new plans go through the wizard)
  function editFormHtml() {
    const { name, focus, color, anchorMode, cycleWeeks, peakType } = formOpened;
    const swatches = Object.entries(PLAN_COLORS).map(([c, name]) =>
      `<button type="button" class="color-swatch${c === color ? ' swatch-sel' : ''}" data-color="${c}" aria-label="${name}" aria-pressed="${c === color}"
        style="background:${c};border:${c === color ? '3px solid #fff' : '2px solid transparent'}"></button>`
    ).join('');

    return `<div class="plan-form" id="pf-card">
      <h2>Edit plan</h2>
      <div class="field">
        <label for="pf-name">Plan name</label>
        <input type="text" id="pf-name" value="${escHtml(name)}" placeholder="e.g. Spring season" autocomplete="off">
      </div>
      <div class="field">
        <label>Focus</label>
        <div class="focus-radio-group">
          ${[
            ['boulder', 'Boulder', 'Max strength, power, limit bouldering'],
            ['sport',   'Sport',   'Power-endurance, route mileage'],
            ['hybrid',  'Hybrid',  'Both. Build is mostly bouldering, unless you have a belayer'], // ADR-0010, ADR-0027
          ].map(([val, lbl, desc]) => `
          <label class="focus-option">
            <input type="radio" name="pf-focus" value="${val}" ${focus === val ? 'checked' : ''}>
            <span class="focus-option-text">
              <span class="focus-option-label">${lbl}</span>
              <span class="focus-option-desc">${desc}</span>
            </span>
          </label>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>Color</label>
        <div id="pf-colors" class="color-swatches" role="group" aria-label="Color">${swatches}</div>
      </div>
      <div class="field">
        <label for="pf-cycleWeeks">Cycle length (weeks)</label>
        <input type="number" id="pf-cycleWeeks" min="${Program.MIN_CYCLE_WEEKS}" max="${Program.MAX_CYCLE_WEEKS}" step="1" value="${cycleWeeks}">
        <div class="muted" id="pf-cycle-hint" style="font-size:.8rem;margin-top:4px"></div>
      </div>
      <div class="field">
        <label for="pf-peakType">Peaking for</label>
        <select id="pf-peakType">
          <option value="comp" ${peakType === 'comp' ? 'selected' : ''}>Comp — 1-wk taper</option>
          <option value="trip" ${peakType === 'trip' ? 'selected' : ''}>Trip — 2-wk taper</option>
          <option value="project" ${peakType === 'project' ? 'selected' : ''}>Project — 2-wk taper (open window)</option>
        </select>
      </div>
      <div class="field">
        <label>Cycle anchor</label>
        <div class="radio-group" style="margin-bottom:8px">
          <label><input type="radio" name="pf-anchor" value="startDate" ${anchorMode === 'startDate' ? 'checked' : ''}> Start on a date</label>
          <label><input type="radio" name="pf-anchor" value="compDate" ${anchorMode === 'compDate' ? 'checked' : ''}> Peak on a comp date</label>
        </div>
        <div data-anchor-pane="startDate" style="${anchorMode === 'startDate' ? '' : 'display:none'}">
          <label>Cycle start date <span class="muted">(Monday recommended)</span></label>
          <div id="pf-startDate-picker" style="margin-top:8px"></div>
          <div class="muted" id="pf-start-hint" style="font-size:.8rem;margin-top:4px"></div>
        </div>
        <div data-anchor-pane="compDate" style="${anchorMode === 'compDate' ? '' : 'display:none'}">
          <label>Competition / send date <span class="muted">(cycle ends here)</span></label>
          <div id="pf-compDate-picker" style="margin-top:8px"></div>
          <div class="muted" id="pf-comp-hint" style="font-size:.8rem;margin-top:4px"></div>
        </div>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="primary" id="pf-save">Save changes</button>
        <button class="ghost" id="pf-cancel">Cancel</button>
      </div>
    </div>`;
  }

  // ── Settings rows ───────────────────────────────────────────────────────
  function settingsCardHtml() {
    const user = Sync.user();
    // Safari empties a site after seven days of use without a tap on it, but not an app on the home screen.
    const canGo = Storage.localOnly() && !matchMedia('(display-mode: standalone)').matches;
    return `<div class="card" style="padding-top:2px;padding-bottom:2px">
      <div class="setting-row">
        <div><div class="s-name">Sync</div><div class="s-sub" id="signedAs">${user?.email || 'Not signed in'}</div></div>
        <div class="setting-actions">
          ${user
            ? '<button class="mini-btn ghost-mini" id="signOutBtn">Sign out</button>'
            : '<button class="mini-btn" id="signInBtn2">Sign in</button>'}
          ${user ? `<button class="mini-btn ghost-mini" id="toggleLocal">${Storage.localOnly() ? 'Enable sync' : 'Local only'}</button>` : ''}
        </div>
      </div>
      <div class="setting-row">
        <div><div class="s-name">Data</div><div class="s-sub">Backup of your plans and training, as text${canGo ? '. Without sync they are only in this browser, and Safari can delete them after a week without a visit. The app on an iPhone\'s home screen is safe from that, but it starts empty: Export here, then Import there.' : ''}</div></div>
        <div class="setting-actions">
          <button class="mini-btn ghost-mini" id="exportBtn">Export</button>
          <button class="mini-btn ghost-mini" id="importBtn">Import</button>
        </div>
      </div>
      ${Storage.unreadable().map(({ key }) => `<div class="setting-row">
        <div><div class="s-name" style="color:var(--bad)">Data that could not be read</div>
          <div class="s-sub">Kept on this device since ${new Date(key.slice(-24)).toLocaleDateString()}. Each new version of the app tries again.</div></div>
        <div class="setting-actions">
          <button class="mini-btn ghost-mini" data-unreadable="${key}">Show</button>
        </div>
      </div>`).join('')}
      <div class="setting-row" id="ioRow" hidden>
        <textarea id="ioArea" aria-label="Backup" placeholder="Paste a backup here"></textarea>
        <div class="setting-actions" id="exportActions">
          <button class="mini-btn" id="copyBackupBtn">Copy</button>
          <button class="mini-btn" id="saveBackupBtn">Save as file</button>
        </div>
        <div class="setting-actions" id="importActions">
          <button class="mini-btn ghost-mini" id="openBackupBtn">Open a file</button>
          <button class="mini-btn" id="importConfirmBtn">Import this backup</button>
          <input type="file" id="backupFile" hidden>
        </div>
      </div>
      <div class="setting-row">
        <div><div class="s-name" style="color:var(--bad)">Reset this device</div><div class="s-sub">Clears its data. Cannot be undone</div></div>
        <button class="mini-btn ghost-mini" style="color:var(--bad)" id="resetBtn">Reset</button>
      </div>
    </div>`;
  }

  function headHtml() {
    const user = Sync.user();
    const email = user?.email || '';
    const name = email ? email.split('@')[0] : 'Local athlete';
    const initials = (name.slice(0, 2) || 'CL').toUpperCase();
    const syncTxt = document.getElementById('syncStatus')?.textContent || '—';
    return `<div class="profile-head">
      <div class="avatar">${initials}</div>
      <div style="flex:1;min-width:0">
        <div class="p-name">${escHtml(name)}</div>
        <div class="p-sub">${escHtml(syncTxt)}</div>
      </div>
    </div>`;
  }

  // ── Date picker (shared with edit form) ─────────────────────────────────
  function currentCycleWeeks() {
    const el = document.getElementById('pf-cycleWeeks');
    if (el && el.value !== '') return Program.clampCycleWeeks(parseInt(el.value, 10));
    return Program.DEFAULT_CYCLE_WEEKS;
  }

  function renderDatePicker(containerId, opts) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const monthKey    = opts.mode === 'startDate' ? 'startMonth' : 'compMonth';
    const dateKey     = opts.mode === 'startDate' ? 'startDate'  : 'compDate';
    const monthISO    = pickerState[monthKey] || isoFirstOfMonth(null);
    const selectedISO = pickerState[dateKey];

    const year      = parseInt(monthISO.slice(0, 4), 10);
    const month     = parseInt(monthISO.slice(5, 7), 10); // 1-based
    const monthName = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long' });
    const todayISO  = today();

    const next = formSettings(opts.mode);
    const bandStart = Program.effectiveStart(next), bandEnd = Program.effectiveEnd(next);

    const offset = mondayDow(new Date(year, month - 1, 1));
    const cursor = new Date(year, month - 1, 1 - offset);

    const headerHtml = ['Mo','Tu','We','Th','Fr','Sa','Su'].map(h => `<div>${h}</div>`).join('');
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const iso = toLocalISO(cursor);
      const isCurrentMonth = cursor.getMonth() === month - 1;
      const isSelected = iso === selectedISO;
      const isToday    = iso === todayISO;
      const inBand     = !isSelected && bandStart && bandEnd && iso >= bandStart && iso <= bandEnd;

      let cls = 'dp-cell';
      if (isSelected)      cls += ' dp-selected';
      else if (inBand)     cls += ' dp-in-band';
      if (isToday)         cls += ' dp-today';
      if (!isCurrentMonth) cls += ' dp-other-month';

      cells += `<button type="button" class="${cls}" data-date="${iso}">${cursor.getDate()}</button>`;
      cursor.setDate(cursor.getDate() + 1);
    }

    container.innerHTML = `
      <div class="dp-nav">
        <button data-dp-nav="-1">‹</button>
        <span>${monthName} ${year}</span>
        <button data-dp-nav="1">›</button>
      </div>
      <div class="dp-header">${headerHtml}</div>
      <div class="dp-grid">${cells}</div>`;

    container.querySelectorAll('[data-dp-nav]').forEach(btn => {
      btn.addEventListener('click', () => {
        const delta = parseInt(btn.dataset.dpNav, 10);
        const [y, m] = (pickerState[monthKey] || isoFirstOfMonth(null)).split('-').map(Number);
        let nm = m + delta, ny = y;
        if (nm > 12) { nm = 1; ny++; }
        if (nm < 1)  { nm = 12; ny--; }
        pickerState[monthKey] = `${ny}-${String(nm).padStart(2, '0')}-01`;
        renderDatePicker(containerId, opts);
      });
    });

    container.querySelectorAll('.dp-cell').forEach(cell => {
      cell.addEventListener('click', () => {
        pickerState[dateKey] = cell.dataset.date;
        renderDatePicker(containerId, opts);
        opts.onPick(cell.dataset.date);
      });
    });
  }

  // Where today is in these dates, if that is not their first week.
  function todayIn(settings) {
    const { weekIdx } = Program.resolveForSettings(settings, today()) ?? {};
    return weekIdx > 1 ? ` Today is in week ${weekIdx}.` : Program.effectiveEnd(settings) < today() ? ' These dates are already over.' : '';
  }

  // A comp date is worked back from, so a new one, or another length, moves the start of a running plan. What
  // was logged before the new start is no longer part of it, and the weeks to come are other ones.
  function movedStart(next) {
    const { settings, days } = Storage.getPlan(editId) ?? {}, from = Program.effectiveStart(settings), start = Program.effectiveStart(next);
    if (!from || !start || start === from || Program.effectiveEnd(settings) < today()) return '';
    const done = Program.sessionDays(settings).filter(iso => isSessionDone(days[iso])), n = done.filter(iso => iso < start).length;
    const lengths = Array.from({ length: Program.MAX_CYCLE_WEEKS + 1 }, (_, weeks) => weeks).slice(Program.MIN_CYCLE_WEEKS);
    const weeks = done.length && Program.goalDateOf(next) && lengths.find(weeks => Program.computeStartFromComp(next.compDate, weeks) === from);
    return (n ? ` That leaves out ${n} session${n === 1 ? '' : 's'} you have logged.` : '') + (weeks ? ` With ${weeks} weeks the plan keeps its start.` : '');
  }

  function refreshHints() {
    const startHint = document.getElementById('pf-start-hint');
    const compHint  = document.getElementById('pf-comp-hint');
    const cycleHint = document.getElementById('pf-cycle-hint');
    const weeks = currentCycleWeeks();
    const pattern = Program.buildPhasePattern(weeks, document.getElementById('pf-peakType')?.value);
    const phaseCounts = { base: 0, build: 0, peak: 0, taper: 0 };
    pattern.forEach(p => { phaseCounts[p.phase]++; });
    const isDouble = weeks > 20;

    if (cycleHint) {
      const parts = [`Base ${phaseCounts.base}wk · Build ${phaseCounts.build}wk · Peak ${phaseCounts.peak}wk · Taper ${phaseCounts.taper}wk`];
      if (isDouble) parts.push('double-block (Base→Build × 2 → Peak → Taper)');
      cycleHint.textContent = parts.join(' · ');
    }
    if (startHint) {
      const next = formSettings('startDate'), start = Program.effectiveStart(next);
      const missed = Program.missedWeeks(next);
      startHint.textContent = start ? `Cycle: ${prettyRange(start, Program.effectiveEnd(next))} (${weeks} wk${missed ? ` + ${missed} missed` : ''}).${todayIn(next)}${movedStart(next)}` : '';
    }
    if (compHint) {
      const v = pickerState.compDate, next = formSettings('compDate');
      compHint.textContent = v ? `Cycle: ${prettyRange(Program.computeStartFromComp(v, weeks), v)} (${weeks} wk).${todayIn(next)}${movedStart(next)}` : '';
    }
  }

  // What the plan form shows now.
  const formDetails = () => ({
    name: document.getElementById('pf-name')?.value.trim() || '',
    focus: document.querySelector('input[name="pf-focus"]:checked')?.value || 'hybrid',
    color: document.querySelector('.color-swatch.swatch-sel')?.dataset.color ?? formOpened.color // the first plan's is none of these
  });
  const formSchedule = (anchorMode = document.querySelector('input[name="pf-anchor"]:checked')?.value || 'startDate') => ({
    anchorMode,
    startDate: anchorMode === 'startDate' ? pickerState.startDate || null : null,
    compDate: anchorMode === 'compDate' ? pickerState.compDate || null : null,
    cycleWeeks: currentCycleWeeks(),
    peakType: document.getElementById('pf-peakType')?.value || 'comp'
  });

  // The plan's settings as saving the form would leave them, with this way to set its dates.
  function formSettings(anchorMode) {
    const schedule = formSchedule(anchorMode), changes = changesSince(formOpened, schedule);
    // A date only counts together with how the dates are set, which the other device may have changed.
    const dates = ['anchorMode', 'startDate', 'compDate'].map(key => [key, schedule[key]]);
    const isNewDate = dates.some(([key]) => key in changes);
    const settings = Storage.getPlan(editId)?.settings;
    return { ...settings, ...changes, ...(isNewDate && { ...Object.fromEntries(dates), ...Program.newStart(settings, today()) }) };
  }

  function saveForm() {
    const details = formDetails();
    if (!details.name) { flash('Please enter a plan name.'); return; }
    // The other way to set the dates starts without one. A plan that has dates never loses them to that.
    if (Program.effectiveStart(Storage.getPlan(editId)?.settings) && !Program.effectiveStart(formSettings())) {
      flash(`Not saved: tap the ${formSchedule().anchorMode === 'compDate' ? 'comp' : 'start'} date first.`);
      return;
    }
    if (Storage.getPlan(editId)) {
      Storage.updatePlan(editId, changesSince(formOpened, details));
      Storage.setPlanSettings(editId, formSettings());
      reopenRetests(editId);
      const weeks = currentCycleWeeks();
      if (document.getElementById('pf-cycleWeeks').value === String(weeks)) flash('Plan updated.');
      else flash(`Plan updated. It is ${weeks} weeks long now: ${Program.MIN_CYCLE_WEEKS} to ${Program.MAX_CYCLE_WEEKS} are possible.`);
    } else flash('Not saved: this plan was deleted in the meantime.');
    planForm = null;
    render();
  }

  function handleAction(action, pid) {
    switch (action) {
      case 'set-active':
        Storage.setActivePlan(pid);
        flash('Active plan changed.');
        render();
        break;
      case 'edit': {
        editId = pid;
        const { name, focus, color, settings } = Storage.getPlan(pid);
        const sDate = settings.startDate || null;
        const cDate = settings.compDate  || null;
        const anchorMode = settings.anchorMode || 'startDate';
        formOpened = {
          name: name || '', focus: focus || 'hybrid', color: color || Object.keys(PLAN_COLORS)[0],
          anchorMode, startDate: anchorMode === 'startDate' ? sDate : null, compDate: anchorMode === 'compDate' ? cDate : null,
          cycleWeeks: Program.cycleWeeksOf(settings), peakType: settings.peakType || 'comp'
        };
        pickerState = {
          startDate:  sDate,
          compDate:   cDate,
          startMonth: isoFirstOfMonth(sDate),
          compMonth:  isoFirstOfMonth(cDate),
        };
        document.getElementById('plan-edit-slot').innerHTML = editFormHtml();
        planForm = document.getElementById('pf-card');
        wireForm();
        planForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'duplicate': {
        const src = Storage.getPlan(pid);
        const copy = Storage.duplicatePlan(pid, (src?.name || 'Plan') + ' (copy)');
        Storage.updatePlan(copy, { color: nextColor(Storage.listPlans()) });
        flash('Plan duplicated.');
        render();
        break;
      }
      case 'archive':
        Storage.archivePlan(pid);
        flash(`Plan archived. In use: ${Storage.getActivePlan().name}`);
        render();
        break;
      case 'unarchive':
        Storage.updatePlan(pid, { archived: false });
        flash('Plan unarchived.');
        render();
        break;
      case 'delete':
        if (confirm(`Delete ${Storage.getPlan(pid)?.name ? `"${Storage.getPlan(pid).name}"` : 'this plan'} and everything logged in it? This cannot be undone.`)) {
          try {
            Storage.deletePlan(pid);
            flash('Plan deleted.');
          } catch (e) {
            flash(e.message);
          }
          render();
        }
        break;
    }
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  function wire() {
    // Benchmarks
    document.querySelector('[data-bench-toggle]')?.addEventListener('click', () => {
      if (benchEditing && justDeclined.length) return;
      benchEditing = !benchEditing;
      render();
    });
    root.querySelectorAll('[data-bench-step]').forEach(btn => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.benchField;
        if (justDeclined.includes(field)) return;
        const amount = parseFloat(btn.dataset.stepAmount);
        const dir = btn.dataset.benchStep === '+' ? 1 : -1;
        saveBench(field, addStep(Number(root.querySelector(`[data-bench-input="${field}"]`).value) || 0, dir * amount));
      });
    });
    root.querySelectorAll('[data-bench-input]').forEach(inp => {
      inp.addEventListener('change', () => {
        const field = inp.dataset.benchInput;
        if (inp.validity.badInput) {
          inp.value = Storage.get().benchmarks[field] ?? '';
          flash('Not saved: that is not a number.');
        } else saveBench(field, inp.value === '' ? null : parseFloat(inp.value));
      });
    });
    root.querySelectorAll('[data-bench-grade]').forEach(el => el.addEventListener('change', () => Storage.setGlobalBenchmarks({ [el.dataset.benchGrade]: el.value })));
    // Anti-style pills (IB-015): single-select within each group, no re-render.
    const wireStylePills = (kind, field) => {
      root.querySelectorAll(`[data-${kind}-pill]`).forEach(pill => {
        pill.addEventListener('click', () => {
          Storage.setGlobalBenchmarks({ [field]: pill.dataset[`${kind}Pill`] });
          root.querySelectorAll(`[data-${kind}-pill]`).forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
        });
      });
    };
    wireStylePills('style', 'dominantStyle');
    wireStylePills('angle', 'dominantAngle');

    // Plans
    document.getElementById('new-plan-btn')?.addEventListener('click', () => {
      // Signing in while it was open leads to Today.
      openOnboarding({ onDone: () => { if (document.getElementById('new-plan-btn')) render(); else location.hash = '#profile'; } });
    });
    root.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleAction(btn.dataset.action, btn.dataset.pid);
      });
    });

    // Settings
    document.getElementById('signInBtn2')?.addEventListener('click', async () => {
      try {
        if (await Sync.signIn()) render();
      } catch (e) { flash('Sign-in failed: ' + e.message); }
    });
    document.getElementById('signOutBtn')?.addEventListener('click', async () => {
      await Sync.signOut(); render();
    });
    document.getElementById('toggleLocal')?.addEventListener('click', () => {
      Sync.setLocalOnly(!Storage.localOnly());
      render();
    });
    const ioArea = document.getElementById('ioArea');
    const openIo = (text, importing) => {
      ioArea.value = text;
      document.getElementById('ioRow').hidden = false;
      document.getElementById('importActions').hidden = !importing;
      document.getElementById('exportActions').hidden = importing;
    };
    document.getElementById('exportBtn')?.addEventListener('click', () => openIo(Storage.exportJson(), false));
    document.getElementById('importBtn')?.addEventListener('click', () => { openIo('', true); ioArea.focus(); });
    root.querySelectorAll('[data-unreadable]').forEach(btn => btn.addEventListener('click', () =>
      openIo(Storage.unreadable().find(kept => kept.key === btn.dataset.unreadable)?.text || '', false)));
    document.getElementById('copyBackupBtn')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(ioArea.value); flash('Copied.'); }
      catch (_) { ioArea.select(); flash('Copying was refused. The text is selected, copy it by hand.'); }
    });
    document.getElementById('saveBackupBtn')?.addEventListener('click', () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([ioArea.value], { type: 'application/json' }));
      link.download = `climb-planner-${toLocalISO(new Date())}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    });
    const backupFile = document.getElementById('backupFile');
    document.getElementById('openBackupBtn')?.addEventListener('click', () => backupFile.click());
    backupFile?.addEventListener('change', async () => { ioArea.value = await backupFile.files[0]?.text() ?? ''; });
    document.getElementById('importConfirmBtn')?.addEventListener('click', () => {
      const json = ioArea.value.trim();
      if (!json) { flash('Paste a backup or open its file first.'); return; }
      try { readBackup(json); } catch (e) { flash(e.message); return; }
      // S3: an import replaces everything on this device, so say so first. The synced copy is
      // merged, never replaced (ADR-0029), so nothing that only it has is lost.
      if (!confirm('Import will REPLACE all plans and data on this device with this backup.\n\n'
        + (Storage.localOnly() || !Sync.user() ? '' : 'You are signed in: the backup also goes into your synced copy, and wins wherever '
          + 'both have something. Plans and days that only the synced copy has are kept, and come back here.\n\n')
        + 'Continue?')) return;
      try { Storage.importJson(json); flash('Imported.'); render(); }
      catch (e) { flash('Import failed: ' + e.message); }
    });
    document.getElementById('resetBtn')?.addEventListener('click', () => {
      if (confirm(Storage.localOnly() || !Sync.user()
        ? 'Reset all data on this device? This cannot be undone.'
        : 'Reset the data on this device? You are signed in, so your synced copy stays and loads again. Anything that is not synced yet is lost.'
      )) { Storage.reset(); render(); }
    });
  }

  function wireForm() {
    planForm.querySelectorAll('.color-swatch').forEach(swatch => {
      swatch.addEventListener('click', () => {
        planForm.querySelectorAll('.color-swatch').forEach(s => {
          s.classList.remove('swatch-sel'); s.setAttribute('aria-pressed', 'false');
          s.style.border = '2px solid transparent';
        });
        swatch.classList.add('swatch-sel'); swatch.setAttribute('aria-pressed', 'true');
        swatch.style.border = '3px solid #fff';
      });
    });
    planForm.querySelectorAll('input[name="pf-anchor"]').forEach(r => {
      r.addEventListener('change', () => {
        const mode = r.value;
        planForm.querySelectorAll('[data-anchor-pane]').forEach(p => {
          p.style.display = p.dataset.anchorPane === mode ? '' : 'none';
        });
        refreshHints();
      });
    });
    const drawPickers = () => {
      renderDatePicker('pf-startDate-picker', { mode: 'startDate', onPick: refreshHints });
      renderDatePicker('pf-compDate-picker',  { mode: 'compDate',  onPick: refreshHints });
      refreshHints();
    };
    document.getElementById('pf-peakType').addEventListener('change', refreshHints);
    document.getElementById('pf-cycleWeeks').addEventListener('input', drawPickers);
    drawPickers();
    document.getElementById('pf-save').addEventListener('click', saveForm);
    document.getElementById('pf-cancel').addEventListener('click', () => { planForm = null; render(); });
  }

  function render() {
    if (!Storage.getPlan(editId)) planForm = null;
    root.innerHTML = headHtml() + benchmarksCardHtml() + limiterCardHtml() + plansCardHtml() + settingsCardHtml();
    if (planForm) document.getElementById('plan-edit-slot').append(planForm);
    wire();
  }

  render();
  return render; // for news: it leaves the benchmark editor open
}
