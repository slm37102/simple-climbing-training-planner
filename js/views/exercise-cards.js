// The exercise cards of the Today page as HTML: target, how-to, suggested load, steppers and pills, notes,
// drills. today.js puts them on the page and wires them.

import { Storage } from '../storage.js';
import { Loads } from '../loads.js';
import { inputVisibility, repsLabel, doneAs, isAllDone, isOff, howto, unitLabel } from '../exercise-inputs.js';
import { liftOf } from '../max-tests.js';
import { GRADES, climbsIn, climbsText } from '../climbs.js';
import { escHtml as esc, kgText, addedKg, addedKgRange, rpeText } from '../ui.js';
import { DRILL_CATEGORIES } from '../drills.js';
import { pretty } from './onboarding.js';
import { capText } from './tweak-return.js';

export function asActualObj(a) {
  if (!a) return {};
  if (typeof a === 'string') {
    // legacy fallback (shouldn't happen post-migration)
    return { raw: a };
  }
  return a;
}

function n(v) { return v == null || v === '' ? '' : v; }

// The repeaters are done once with each grip, and their sets are counted for one.
const isPerGrip = ex => /per grip/.test(ex.sets);

// Build the structured stepper inputs for an exercise.
function exerciseInputs(i, ex, actual, suggestion, date) {
  if (ex.drills) return ''; // drillPickerHtml renders its own pill picker + focus panel
  const vis = inputVisibility(ex);
  if (vis.none) return '';

  if (vis.optional) {
    const done = !!actual.done;
    return `<label class="optional-done"><input type="checkbox" data-optional-done="${i}" ${done ? 'checked' : ''}> <span>Done</span></label>`;
  }

  // Defaults so the user is one tap away from logging, not many.
  // sets/reps default to prescribed; kg to the suggestion; rpe to mid of target range.
  // All four are marked as "default" until the user touches them, and only a field that was
  // touched is saved, so we don't persist values the user didn't confirm. As the placeholder a
  // default is also there once an entry is deleted.
  const setsDefault  = ex.prescribedSets ?? '';
  const repsDefault  = ex.prescribedReps ?? ex.prescribedTarget?.value ?? '';
  const kgDefault    = suggestion?.suggestedKg ?? '';
  const rpeDefault   = ex.rpeRange ? Math.round(((ex.rpeRange[0] + ex.rpeRange[1]) / 2) * 2) / 2 : '';
  const setsValue    = actual.sets ?? setsDefault;
  const repsValue    = actual.reps ?? repsDefault;
  const kgValue      = actual.kg   ?? kgDefault;
  const rpeValue     = actual.rpe  ?? rpeDefault;
  const setsIsDefault = actual.sets == null && setsDefault !== '';
  const repsIsDefault = actual.reps == null && repsDefault !== '';
  const kgIsDefault   = actual.kg   == null && kgDefault   !== '';
  const rpeIsDefault  = actual.rpe  == null && rpeDefault  !== '';

  const count = [vis.sets, vis.kg, vis.reps, vis.rpe].filter(Boolean).length;
  const rowCls = count >= 4 ? 'stepper-row four' : count === 2 ? 'stepper-row two' : count === 1 ? 'stepper-row one' : 'stepper-row';
  let row = `<div class="${rowCls}">`;
  // Help is typed with a minus, so say it where help is likely: in the log, in the suggestion, for the max, or under the cap of a return.
  const takesHelp = [kgValue, kgDefault, Storage.get().benchmarks[liftOf(ex)], Loads.tweakCeilingFor({ exercise: ex, dateISO: date })?.kg].some(kg => kg < 0);
  if (vis.kg)   row += stepper(`ex-${i}-kg`,   n(kgValue),  takesHelp ? 'Load · kg (− = assistance)' : 'Added load · kg', 0.5, kgIsDefault, kgDefault === '' ? '—' : kgDefault);
  if (vis.rpe)  row += stepper(`ex-${i}-rpe`,  n(rpeValue), ex.rpeRange ? `RPE · target ${rpeText(ex.rpeRange)}` : 'RPE', 0.5, rpeIsDefault, rpeDefault === '' ? '—' : rpeDefault);
  if (vis.sets) row += stepper(`ex-${i}-sets`, n(setsValue), isPerGrip(ex) ? 'Sets per grip' : 'Sets', 1, setsIsDefault, setsDefault);
  if (vis.reps) row += stepper(`ex-${i}-reps`, n(repsValue), stepperCountLabel(ex), 1, repsIsDefault, repsDefault);
  row += '</div>';

  let suggestionBtn = '';
  // A way back to the suggestion while another load is entered. Not on a finished exercise: there one
  // tap would replace the load that was logged.
  if (suggestion?.suggestedKg != null && actual.kg != null && actual.kg !== suggestion.suggestedKg && !isFinished(ex, actual)) {
    suggestionBtn = `<button class="suggest-btn" data-suggest-btn="${i}" data-suggest-kg="${suggestion.suggestedKg}">Suggested: ${kgText(suggestion.suggestedKg)} → tap to use</button>`;
  }
  return suggestionBtn + row;
}

// The hardest climbs since the last test (ADR-0014). They go by the date of the test and not into the
// day's log: entering them is no training, so it must not hold the session.
const climbsOn = date => climbsIn(Storage.get().benchmarks)[date];
const climbsSub = date => climbsText(climbsOn(date)) || 'since your last test';
// After a climb was entered or taken back.
export function showClimbs(card, date) {
  card.querySelector('.acc-sub').textContent = climbsSub(date);
  card.toggleAttribute('data-done', !!climbsOn(date));
}
function climbFieldsHtml(date) {
  const list = (discipline, name) => {
    const options = GRADES[discipline].map(g => `<option${g === climbsOn(date)?.[discipline] ? ' selected' : ''}>${g}</option>`).join('');
    return `<div><label class="stepper-label" for="climb-${discipline}">${name}</label>
      <select id="climb-${discipline}" data-climb="${discipline}"><option value="">—</option>${options}</select></div>`;
  };
  return `<div class="stepper-row two">${list('boulder', 'Boulder')}${list('route', 'Route')}</div>`;
}

// Stepper label for the "count" input: the capitalized unit from prescribedTarget
// ('problems' → 'Problems', 'min per set' → 'Minutes per set'), else the generic 'Reps'.
function stepperCountLabel(ex) {
  const label = repsLabel(ex).replace(/^min\b/, 'minutes');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

// Renders prescription facts as stacked rows instead of one "·"-joined
// line, so every exercise kind reads the same way. Pass ['Label', value]
// for a named fact (hang/rest/sets/RPE) or a bare string for a free-text
// clause split off ex.prescribed (climbing kinds have no per-field data
// to label, so those rows render without a label column).
function rxRowHtml(row) {
  if (Array.isArray(row)) {
    const [label, val] = row;
    return `<div class="rx-row"><span class="rx-label">${label}</span><span class="rx-val">${val}</span></div>`;
  }
  return `<div class="rx-row"><span class="rx-val">${row}</span></div>`;
}
function rxGridHtml(rows) {
  return `<div class="rx-grid">${rows.filter(Boolean).map(rxRowHtml).join('')}</div>`;
}
// Splits a program-authored ex.prescribed string on its ' · ' clause
// delimiter (used consistently across js/sessions.js) into separate rows.
function prescribedClauseRows(prescribed) {
  return (prescribed || '').split(' · ').filter(Boolean);
}

function stepper(id, value, label, step, isDefault = false, placeholder = '') {
  const wrapCls = isDefault ? 'stepper stepper-default' : 'stepper';
  // An iPhone's decimal keypad has no minus sign, which an assisted load needs.
  const mayGetMinus = id.endsWith('-kg') && !(value > 0);
  const inputAttrs = (mayGetMinus ? '' : ' inputmode="decimal"') + (isDefault ? ' data-default="1"' : '');
  return `<div>
    <label class="stepper-label" for="${id}">${label}</label>
    <div class="${wrapCls}">
      <button type="button" data-step="-" data-target="${id}" data-step-amount="${step}">−</button>
      <input type="number" id="${id}" step="${step}" value="${esc(value)}" placeholder="${esc(placeholder)}"${inputAttrs}>
      <button type="button" data-step="+" data-target="${id}" data-step-amount="${step}">+</button>
    </div>
  </div>`;
}

// Why this load is suggested: the steps `Loads.resolveForDay` took to get there (IB-041).
// It opens on a tap, because a phone has no way to show a hover tooltip (IB-102). Asked to
// rest, the athlete gets no load, so there is nothing to explain.
function loadReasonHtml(ex, suggestion) {
  if (suggestion?.suggestedKg == null) return '';
  const reasons = suggestion.reason.map(line => `<li>${esc(line.replace(/\d{4}-\d\d-\d\d/g, pretty))}</li>`);
  return `<details class="muted why-load" data-load-reason data-fold="why ${esc(ex.name)}"><summary>Why ${kgText(suggestion.suggestedKg)}?</summary>
    <ul>${reasons.join('')}</ul></details>`;
}

// Is this exercise finished? The effort is what is entered last, and a max test has only its load.
export const isFinished = (ex, { kg, rpe, done }) => (ex.kind === 'test' && liftOf(ex) ? kg != null : inputVisibility(ex).rpe ? rpe != null : !!done);

// As many of its facts as fit on one line, and never half of one.
function shortText(prescribed) {
  const [first, ...rest] = prescribed.split(' · ');
  const end = rest.findIndex((_, i) => [first, ...rest.slice(0, i + 1)].join(' · ').length > 46);
  return [first, ...(end < 0 ? rest : rest.slice(0, end))].join(' · ');
}

// One-line summary under the accordion title: "2×5 · 62 kg suggested · RPE 8–9"
// (hangboard/pullup) or "4 problems · RPE 8–9" (climbing-kind, from prescribedTarget). What was
// logged takes the place of what was planned: "✓ 2×5 · 60 kg · RPE 8.5".
export function accSub(ex, actual, suggestion) {
  const parts = [], { kg, rpe } = actual;
  if (ex.drills) {
    const chosen = ex.drills.find(d => d.key === actual.drill);
    parts.push(chosen ? `✓ ${chosen.name}` : `these two weeks: ${ex.drill.name}, easy on the fingers`);
    return parts.join(' · ');
  } else if (ex.prescribedTarget) {
    const val = actual.reps ?? ex.prescribedTarget.value;
    parts.push(`${val} ${unitLabel(val, ex.prescribedTarget.unit)}`);
  } else {
    const sets = actual.sets ?? ex.prescribedSets;
    const reps = actual.reps ?? ex.prescribedReps;
    if (sets != null && reps != null) parts.push(`${sets}×${reps}${isPerGrip(ex) ? ' per grip' : ''}`);
    else if (ex.sets) parts.push(ex.sets);
  }
  if (kg != null) {
    parts.push(kgText(kg));
  } else if (suggestion?.suggestedKg != null) {
    parts.push(`${kgText(suggestion.suggestedKg)} suggested`);
  } else if (suggestion?.restSuggested) {
    parts.push('rest suggested');
  } else if (ex.hang) {
    parts.push(ex.hang);
  } else if (!ex.prescribedTarget && ex.prescribed) {
    parts.push(isFinished(ex, actual) ? 'done' : shortText(ex.prescribed));
  }
  if (rpe != null) parts.push(`RPE ${rpe}`);
  else if (ex.rpeRange) parts.push(`RPE ${rpeText(ex.rpeRange)}`);
  return (isFinished(ex, actual) ? '✓ ' : '') + parts.join(' · ');
}

// Crisp headline target for climbing-kind exercises (gym-ready spec §2):
// "Today's target → 4 problems", or when the volume was cut, the cut value first and the
// original dimmed and struck through: "Reduced target → 2 sets 4 sets" (IB-043 — final
// number first, matching the readiness/ramp branches). A deload is only one of the four
// cuts, and the note at the top of the page says which one it is.
function targetCalloutHtml(ex) {
  if (!ex.prescribedTarget) return '';
  const { value, unit } = ex.prescribedTarget;
  const label = unitLabel(value, unit);
  // ADR-0015 readiness scaling runs last in the prescription pipeline, so it
  // owns the callout when present. Show the immediate pre-readiness value,
  // plus the original template when a ramp also ran — without this, a ramp
  // that readiness cancels out renders as "30 ↑ from 30". Never set together
  // with originalTarget: readiness leaves an already-cut target alone.
  if (ex.readinessScaledFrom) {
    const { value: rv, unit: ru } = ex.readinessScaledFrom;
    const base = ex.rampedFrom;
    if (rv !== value || base) {
      const fromTxt = rv !== value ? `↓ from ${rv} ${unitLabel(rv, ru)}` : '';
      const baseTxt = base && base.value !== rv ? `${fromTxt ? ' · ' : ''}template ${base.value} ${unitLabel(base.value, base.unit)}` : '';
      return `<div class="callout"><span class="k">Readiness target</span><span class="v">${value} ${label} <span>${fromTxt}${baseTxt}</span></span></div>`;
    }
  }
  if (ex.originalTarget) {
    // IB-043: lead with the cut value and demote the struck-through original to
    // dimmed provenance, mirroring the readiness/ramp branches — on a deload day
    // the number the athlete acts on should be the headline, not the old template.
    const { value: ov, unit: ou } = ex.originalTarget;
    return `<div class="callout deload-target"><span class="k">Reduced target</span><span class="v">${value} ${label} <span><s>${ov} ${unitLabel(ov, ou)}</s></span></span></div>`;
  }
  // ADR-0009 Base aerobic ramp — volume stepped up from the phase template.
  if (ex.rampedFrom) {
    const { value: rv, unit: ru } = ex.rampedFrom;
    return `<div class="callout"><span class="k">Ramped target</span><span class="v">${value} ${label} <span>↑ from ${rv} ${unitLabel(rv, ru)}</span></span></div>`;
  }
  // The range that the target was taken from (finishSession leaves it only on an ordinary day).
  const range = ex.targetRange ? ` <span>${ex.targetRange.join('–')} is fine</span>` : '';
  return `<div class="callout"><span class="k">Today's target</span><span class="v">${value} ${label}${range}</span></div>`;
}

// Glanceable execution cues (gym-ready spec §4 — hybrid how-to), after the drill if the exercise is about one.
function howtoHtml(ex) {
  const text = howto(ex);
  return (ex.drill ? `<div class="howto">${setDrillHtml(ex.drill)}</div>` : '')
    + (text ? `<div class="howto"><b>How</b>${text}</div>` : '');
}

// The drill that the app sets (ADR-0030).
const setDrillHtml = drill => `<b>These two weeks: ${drill.name}</b>${drill.focus}`;

// Technique-drill picker (KG-A9 + addendum): a category-chip filter narrows a
// (possibly long) drill list to one category at a time, with a pill per drill
// in the active category and a "Focus" detail panel for whichever drill is
// selected. It opens on the drill that the app sets, until one is selected. `slug` disambiguates
// DOM ids/data-attrs between the Tuesday exercise picker (slug = exercise index) and the
// warm-up embed (slug = 'warmup').
function categoryPillsHtml(drills, selectedKey, slug, setDrill) {
  const selected = drills.find(d => d.key === selectedKey);
  const cats = DRILL_CATEGORIES.filter(c => drills.some(d => d.category === c.key));
  const activeCat = (selected ?? setDrill).category;
  const chips = cats.map(c =>
    `<button type="button" class="chip ${c.key === activeCat ? 'active' : ''}" data-drill-chip="${c.key}" data-drill-slug="${slug}" aria-pressed="${c.key === activeCat}">${c.name}</button>`
  ).join('');
  const groups = cats.map(c => {
    const pills = drills.filter(d => d.category === c.key).map(d =>
      `<button type="button" class="pill ${d.key === selectedKey ? 'active' : ''}" data-drill-pill="${d.key}" data-drill-slug="${slug}" aria-pressed="${d.key === selectedKey}">${d.name}</button>`
    ).join('');
    return `<div class="pill-group drill-pills" role="group" aria-label="${c.name} drills" data-drill-cat-group="${c.key}" data-drill-slug="${slug}"${c.key === activeCat ? '' : ' style="display:none"'}>${pills}</div>`;
  }).join('');
  return `<div class="chip-row" role="group" aria-label="Drill category">${chips}</div>${groups}
    <div class="howto" id="drill-focus-${slug}">${drillFocusHtml(selected, setDrill)}</div>`;
}

export function drillFocusHtml(selected, setDrill) {
  return selected ? `<b>Focus</b>${selected.focus}`
    : `${setDrillHtml(setDrill)}<p style="margin:8px 0 0">Tap the drill you do, this one or another. Tap it again to take it back.</p>`;
}

function drillPickerHtml(i, ex, actual) {
  return categoryPillsHtml(ex.drills, actual.drill, String(i), ex.drill);
}

// Thu/Sat warm-up embed — same category-chip/pill mechanism, but day-level
// (dayLog.warmupDrill) rather than tied to an exercise index.
export function warmupDrillPickerHtml(drills, selectedKey, setDrill) {
  if (!drills || !drills.length) return '';
  return `<div class="warmup-drill-embed">
    <div class="section-label" style="margin-bottom:8px">Climb the warm-up with a drill</div>
    ${categoryPillsHtml(drills, selectedKey, 'warmup', setDrill)}
  </div>`;
}

// The card that is open when the page opens: the one after the last that is finished, so a reload
// between two exercises doesn't start over.
function openCard({ exercises }, day, stored) {
  const next = isAllDone(day) ? 0 : (exercises.findLastIndex((ex, i) => isFinished(ex, asActualObj(stored[i]?.actual))) + 1) % exercises.length;
  return Math.max(0, exercises.findIndex((ex, i) => i >= next && !isOff(ex))); // a card that is switched off has nothing to do
}

// suggestions: from suggestionFor, or null for an exercise without a load.
export function exercisesHtml(session, dayLog, suggestions, date) {
  const stored = storedOn(session, dayLog), open = openCard(session, dayLog, stored);
  return session.exercises.map((ex, i) => renderExercise(ex, i, stored[i] || {}, suggestions[i], date, i === open, isAllDone(dayLog))).join('');
}

// isDayDone: the day is marked as completed. That stands for the cards that have nothing to log.
function renderExercise(ex, i, stored, suggestion, date, isOpen, isDayDone) {
  const actual = { ...asActualObj(doneAs(stored)), ...(isDayDone && inputVisibility(ex).none && !isOff(ex) && { done: true }) };
  const notes = stored.notes || '';
  let prescribedStr = '';

  if (ex.kind === 'antagonist-block') {
    const items = ex.items.map(it => `<div style="padding:5px 0"><div class="item-name">${it.name}</div><div class="muted">${it.prescribed}</div></div>`).join('');
    return `<details class="acc" data-ex="${i}" data-fold="${esc(ex.name)}"${isOpen ? ' open' : ''}${isDayDone ? ' data-done' : ''}>
      <summary>
        <div>
          <div class="acc-title">${ex.name}</div>
          <div class="acc-sub">${isDayDone ? '✓ ' : ''}${ex.items.length} exercises</div>
        </div>
        <span class="acc-cv">＋</span>
      </summary>
      <div class="acc-body">
        ${items}
        ${notesField(i, notes, !!notes)}
      </div>
    </details>`;
  }

  if (ex.kind === 'hangboard' || ex.kind === 'pullup') {
    const { suggestedKg = null, range: [lo, hi] = [], isMost, tweakCeiling } = suggestion || {};
    // A finger-tweak ceiling under the whole band leaves one number: a cap, not a range. So does a day
    // whose load may not rise, and asked to rest, there is no load at all.
    const usual = suggestedKg == null ? '' : addedKgRange([lo, hi]);
    let loadStr = !usual ? '' : isMost ? capText(suggestedKg)
      : suggestedKg >= lo && suggestedKg <= hi ? (tweakCeiling && lo === hi ? capText(hi) : usual)
      : `${addedKg(suggestedKg)} today (${tweakCeiling ? `cap of your return: ${capText(tweakCeiling.kg)}` : `usual in this phase: ${usual}`})`;
    // ADR-0013: a kg range needs bodyweight AND the kind's benchmark — resolve
    // returns null (never a silent added-only fallback) when either is unset.
    // Name exactly what's missing so the empty load field isn't a mystery
    // (the old hint only covered bodyweight, so a missing max-hang benchmark
    // left the field blank with no explanation). But a null loadPctRange (e.g.
    // 7/3 Repeaters — bodyweight-only, no % prescription exists) means there
    // was never a suggestion to compute, so don't blame the benchmarks for it.
    const hasLoadPct = !!(ex.loadPctRange || ex.pctRange);
    let loadHint = '';
    if (!suggestion && hasLoadPct) {
      const bm = Storage.get().benchmarks || {};
      const missing = [];
      if (bm.bodyweight == null) missing.push('bodyweight');
      if (ex.kind === 'hangboard' && bm.maxHang20mm == null) missing.push('max-hang (20 mm) benchmark');
      if (ex.kind === 'pullup' && bm.pullup1RM == null) missing.push('pull-up 1RM benchmark');
      const what = missing.length ? missing.join(' + ') : 'benchmarks';
      loadHint = `<div class="muted" style="margin:4px 0">Set your ${what} in Profile to see a suggested load.</div>`;
    }
    // Bodyweight-only hangs get no suggested kg, but bodyweight alone can be over a
    // finger-tweak ceiling (ADR-0017).
    if (!hasLoadPct) {
      const cap = Loads.tweakCeilingFor({ exercise: ex, dateISO: date });
      loadStr = cap?.kg < 0 ? `bodyweight with ${-cap.kg} kg off` : Storage.get().benchmarks.maxHang20mm < 0 ? 'with assistance' : 'bodyweight';
    }
    const sets = ex.sets || `${ex.prescribedSets} × ${ex.prescribedReps}`;
    const rpe  = ex.rpeRange ? `RPE ${ex.rpeRange[0]}–${ex.rpeRange[1]}` : '';
    // Labeled rows instead of a single "·"-joined line — hang/rest/sets read
    // as distinct facts (work time vs. rest vs. rep scheme) rather than one
    // run-on sentence the athlete has to parse apart.
    prescribedStr = rxGridHtml([
      ex.hang && ['Work', ex.hang],
      ex.grip && ['Grip', ex.grip],
      sets && ['Sets', sets],
      ex.betweenSets && suggestedKg != null && !isMost && ['Between sets', ex.betweenSets],
      ex.rest && ['Rest', ex.rest],
      loadStr && ['Load', loadStr],
      rpe && ['Target', rpe]
    ]) + loadHint;
  } else if (ex.drills) {
    prescribedStr = drillPickerHtml(i, ex, actual);
  } else if (ex.prescribedTarget) {
    const rpe = ex.rpeRange ? ['Target', `RPE ${rpeText(ex.rpeRange)}`] : null;
    // ADR-0015: readiness-gating RPE cap note (Lighter day, climbing kinds
    // whose rpeRange tops out above 8.5 — campus/limit-boulder mainly).
    const capNote = ex.readinessCapNote ? `<div class="muted" style="margin:4px 0">⚠ ${ex.readinessCapNote}</div>` : '';
    prescribedStr = targetCalloutHtml(ex) + howtoHtml(ex) +
      `<div style="margin:0 0 6px">${rxGridHtml([...prescribedClauseRows(ex.prescribed), rpe])}</div>` + capNote;
  } else {
    const rpe = ex.rpeRange ? ['Target', `RPE ${ex.rpeRange[0]}–${ex.rpeRange[1]}`] : null;
    prescribedStr = rxGridHtml([...prescribedClauseRows(ex.prescribed), rpe]);
  }

  // Climbing-kind exercises and drill-choice exercises build their own
  // wrapping (target callout / pill picker + how-to); everything else still
  // gets the single .exercise-prescribe wrapper it always had.
  const prescribeBlock = (ex.prescribedTarget || ex.drills)
    ? prescribedStr
    : `<div class="exercise-prescribe" style="margin-top:0">${prescribedStr}</div>`;

  const isDone = ex.kind === 'climbs' ? !!climbsOn(date) : isFinished(ex, actual);
  return `<details class="acc" data-ex="${i}" data-fold="${esc(ex.name)}"${isOpen ? ' open' : ''}${isDone ? ' data-done' : ''}>
    <summary>
      <div>
        <div class="acc-title">${ex.name}</div>
        <div class="acc-sub">${esc(ex.kind === 'climbs' ? climbsSub(date) : accSub(ex, actual, suggestion))}</div>
      </div>
      <span class="acc-cv">＋</span>
    </summary>
    <div class="acc-body">
      ${prescribeBlock}
      ${loadReasonHtml(ex, suggestion)}
      ${ex.kind === 'climbs' ? climbFieldsHtml(date) : exerciseInputs(i, ex, actual, suggestion, date)}
      ${notesField(i, notes, !!notes)}
    </div>
  </details>`;
}

function notesField(i, value, openByDefault) {
  if (openByDefault) {
    return `<textarea data-ex-notes="${i}" aria-label="Notes" placeholder="notes" style="margin-top:8px">${esc(value)}</textarea>`;
  }
  return `<button type="button" class="notes-toggle" data-notes-toggle="${i}">+ note</button>
    <textarea data-ex-notes="${i}" aria-label="Notes" placeholder="notes" style="margin-top:8px;display:none"></textarea>`;
}

// What a day keeps of the plan for an exercise, for the Log, the load chain and the warnings: the target
// of that day can't be worked out again once the phase has moved on, nor the grips of its hangs once a second
// finger-tweak return has taken the place of the first. A drill is found by its key, so a later change of the
// list reaches every day (KG-A9 addendum).
export const planned = ex => {
  const { name, kind, optional, prescribedTarget, prescribedSets, prescribedReps, rpeRange } = ex;
  return { name, kind, optional, prescribedTarget, prescribedSets, prescribedReps, rpeRange, ...(kind === 'hangboard' && { grips: isPerGrip(ex) ? 2 : 1 }), prescribed: '', actual: {} };
};

// What is stored on a day for each exercise of a session. After a change of the plan, or from another
// device, that can be another session, or this one with other exercises. So it goes by name. A test
// keeps its result when it becomes optional. In the same session the place counts for a name that is
// not on the page: an exercise that is off now, or one that an older version called something else.
// An answer about the belayer leaves the entries only, without a session, so their places say nothing.
export const nameOf = ex => String(ex?.name).replace(/ \(optional\)$/, '');
export function storedOn(session, day) {
  const logged = day?.exercises || [], names = (session.exercises || []).map(nameOf);
  const isSame = day?.sessionId ? day.sessionId === session.sessionId : day?.belayer === undefined;
  return names.map((name, i) => logged.find(was => nameOf(was) === name) ?? (isSame && !names.includes(nameOf(logged[i])) ? logged[i] : undefined));
}
