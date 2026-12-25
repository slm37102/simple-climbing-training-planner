// What one tap on a banner decides, like "Extend plan", can be undone (IB-287). The page says what was
// decided, with "Undo" beside it, until something is logged on that day, the same is changed anywhere
// else, or the app is closed.

import { Storage, same } from '../storage.js';
import { Monitoring } from '../monitoring.js';
import { addDays } from '../dates.js';
import { wasTrained } from '../exercise-inputs.js';
import { skipDoubleTap } from '../ui.js';
import { isThere, prettyDate } from './today-day.js';

let last = null; // { text, planId, date, settings, day, before, after }

// What a decision changes in the settings of the plan and on the day, as that is now. Nothing there is null.
function partsOf({ planId, date, settings, day }) {
  const plan = Storage.getPlan(planId), read = (from, keys) => Object.fromEntries(Object.keys(keys).map(key => [key, from?.[key] ?? null]));
  return { settings: read(plan?.settings, settings), day: read(plan?.days[date], day) };
}

function save({ planId, date }, { settings, day }) {
  if (Object.keys(settings).length) Storage.setPlanSettings(planId, settings);
  if (Object.keys(day).length) Storage.setDay(planId, date, day);
  skipDoubleTap(); // the second half of a double tap must not land on what the page shows now
}

export function decide(text, planId, date, { settings = {}, day = {} }) {
  if (!isThere(planId)) return;
  const decision = { text, planId, date, settings, day }, before = partsOf(decision);
  save(decision, decision);
  last = { ...decision, before, after: partsOf(decision) };
}

// The early volume cut, from its banner on Today or its line in the Log. Monitoring owns what accepting it does (ADR-0014).
export function acceptCut(planId, date, key, signal) {
  const plan = Storage.getPlan(planId), settings = Monitoring.acceptSettingsPatch(signal, plan?.settings, date);
  const lastDay = addDays(settings.earlyVolumeCuts.at(-1).to, -1);
  decide(`Volume cut until ${prettyDate(lastDay)}.`, planId, date, { settings, day: Monitoring.dismissPatch(plan?.days[date], key, signal) });
}

// The decision that this page can undo, or null.
export function toUndo(planId, date) {
  const isHere = last?.planId === planId && last.date === date && !wasTrained(Storage.getDay(planId, date));
  return isHere && same(partsOf(last), last.after) ? last : null;
}

export const undoHtml = ({ text }) => `<div class="gap-note undo-note" data-undo-note><p>${text}</p> <button type="button" class="ghost" data-undo>Undo</button></div>`;

export function wireUndo(root, redraw) {
  root.querySelector('[data-undo]')?.addEventListener('click', () => {
    // iOS leaves focus in a field when a button is tapped. End that edit first: it can be the
    // day's first result, and then what was decided stays.
    if (root.contains(document.activeElement)) document.activeElement.blur();
    if (last && toUndo(last.planId, last.date)) save(last, last.before);
    last = null;
    redraw();
  });
}
