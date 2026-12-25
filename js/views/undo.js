// What one tap on a banner decides, like "Extend plan", can be undone (IB-287). The page says what was
// decided, with "Undo" beside it, until something is logged in that plan, the same is changed anywhere
// else, or the app is closed.

import { Storage, same } from '../storage.js';
import { Program } from '../program.js';
import { Monitoring } from '../monitoring.js';
import { addDays } from '../dates.js';
import { wasTrained } from '../exercise-inputs.js';
import { flash, skipDoubleTap } from '../ui.js';
import { isThere, prettyDate } from './today-day.js';

let last = null; // { text, planId, date, settings, day, before, after, logged }

// What a decision changes in the settings of the plan and on the day, as that is now. Nothing there is null.
function partsOf({ planId, date, settings, day }) {
  const plan = Storage.getPlan(planId), read = (from, keys) => Object.fromEntries(Object.keys(keys).map(key => [key, from?.[key] ?? null]));
  return { settings: read(plan?.settings, settings), day: read(plan?.days[date], day) };
}

// What is logged in the plan. A longer plan or a cut also holds for the days around this one, and undoing it would
// change their sessions under what was logged in them.
const loggedIn = planId => Object.entries(Storage.getPlan(planId)?.days ?? {}).filter(([, day]) => wasTrained(day)).map(([iso, { exercises }]) => [iso, exercises]);

function save({ planId, date }, { settings, day }) {
  if (Object.keys(settings).length) Storage.setPlanSettings(planId, settings);
  if (Object.keys(day).length) Storage.setDay(planId, date, day);
  skipDoubleTap(); // the second half of a double tap must not land on what the page shows now
}

export function decide(text, planId, date, { settings = {}, day = {} }) {
  if (!isThere(planId)) return;
  const decision = { text, planId, date, settings, day }, before = partsOf(decision);
  save(decision, decision);
  last = { ...decision, before, after: partsOf(decision), logged: loggedIn(planId) };
  if (!toUndo(planId, date)) flash(text); // with a session logged there is no note
}

// The early volume cut, from its banner on Today or its line in the Log. Monitoring owns what accepting it does (ADR-0014).
// While it runs there is no offer, so nothing is dismissed.
export function acceptCut(planId, date, signal) {
  const settings = Monitoring.acceptSettingsPatch(signal, Storage.getPlan(planId)?.settings, date);
  const lastDay = addDays(settings.earlyVolumeCuts.at(-1).to, -1);
  decide(`Volume cut until ${prettyDate(lastDay)}.`, planId, date, { settings });
}

// Advice that was read, on either page.
export function dismiss(planId, date, key, signal) {
  if (isThere(planId)) save({ planId, date }, { settings: {}, day: Monitoring.dismissPatch(Storage.getDay(planId, date), key, signal) });
}

// The decision that this page can undo, or null.
export function toUndo(planId, date) {
  const day = Storage.getDay(planId, date), isHere = last?.planId === planId && last.date === date && !wasTrained(day);
  // The light day was offered for a poor check-in. With a better one it changes nothing whether it was taken.
  const isMoot = isHere && 'acceptedReadinessSwap' in last.day && Program.readinessCtxOf(day).label !== 'suggestRest';
  return isHere && !isMoot && same(partsOf(last), last.after) && same(loggedIn(planId), last.logged) ? last : null;
}

export const undoHtml = ({ text }) => `<div class="gap-note undo-note" data-undo-note><p>${text}</p> <button type="button" class="ghost" data-undo>Undo</button></div>`;

export function wireUndo(root, redraw) {
  root.querySelector('[data-undo]')?.addEventListener('click', () => {
    // iOS leaves focus in a field when a button is tapped. End that edit first: it can be the
    // day's first result, and then what was decided stays.
    if (root.contains(document.activeElement)) document.activeElement.blur();
    const decision = last && toUndo(last.planId, last.date);
    if (decision) save(decision, decision.before); else flash('Already logged, so nothing was undone.');
    last = null;
    redraw();
  });
}
