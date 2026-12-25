// The day on the Today page: which date and plan it shows, and the way its entries are saved.

import { Storage } from '../storage.js';
import { today as todayIso } from '../dates.js';
import { flash } from '../ui.js';

const SELECTED_DATE_KEY = 'todaySelectedDate';

const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function prettyDate(iso) {
  const d = new Date(iso + 'T00:00:00');
  return `${DOW[d.getDay()]} · ${d.getDate()} ${MON[d.getMonth()]}`;
}

// The day that was chosen on a page, or null. A choice only counts on the day it was made, because the
// phone may stop the page and load it again two days later.
export function chosenDay(key) {
  const [iso, chosenOn] = (sessionStorage.getItem(key) || '').split(' ');
  return chosenOn === todayIso() ? iso : null;
}
export const chooseDay = (key, iso) => sessionStorage.setItem(key, `${iso} ${todayIso()}`);

// The date of the page: today, or the one that was chosen.
export const getSelectedDate = () => chosenDay(SELECTED_DATE_KEY) ?? todayIso();
export const setSelectedDate = iso => chooseDay(SELECTED_DATE_KEY, iso);

// The plan on the page. While something is typed here another device can put a different one in use,
// and the entry belongs to the plan it was made in.
export let planId = null;
export const showPlan = id => { planId = id; };
export const getDay = date => Storage.getDay(planId, date);
export function isThere(id) {
  const plan = Storage.getPlan(id);
  if (!plan) flash('Not saved: this plan was deleted in the meantime.', 4000);
  return !!plan;
}
const inPlan = write => (...entry) => {
  const canSave = isThere(planId);
  if (canSave) Storage[write](planId, ...entry);
  return canSave;
};
export const setDay = inPlan('setDay'), setPlanSettings = inPlan('setPlanSettings');
