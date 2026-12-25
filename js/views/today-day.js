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

// The date of the page: today, or the one that was chosen. A choice only counts on the day it was
// made, because the phone may stop this page and load it again two days later.
export function getSelectedDate() {
  const [iso, chosenOn] = (sessionStorage.getItem(SELECTED_DATE_KEY) || '').split(' ');
  return chosenOn === todayIso() ? iso : todayIso();
}

export function setSelectedDate(iso) {
  sessionStorage.setItem(SELECTED_DATE_KEY, `${iso} ${todayIso()}`);
}

// The plan on the page. While something is typed here another device can put a different one in use,
// and the entry belongs to the plan it was made in.
export let planId = null;
export const showPlan = id => { planId = id; };
export const getDay = date => Storage.getDay(planId, date);
const inPlan = write => (...entry) => {
  const isThere = !!Storage.getPlan(planId);
  if (isThere) Storage[write](planId, ...entry);
  else flash('Not saved: this plan was deleted in the meantime.', 4000);
  return isThere;
};
export const setDay = inPlan('setDay'), setPlanSettings = inPlan('setPlanSettings');
