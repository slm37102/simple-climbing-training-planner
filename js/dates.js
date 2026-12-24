// Shared local-time date helpers.
// All functions use the 'T00:00:00' suffix when parsing ISO strings to avoid UTC drift.

export function localIso(d) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

// The day in YYYY-MM-DD that a moment belongs to, by the local clock (not UTC). A session that runs
// past midnight belongs to the evening it began on, so a day lasts until 4 a.m.
export function dayOf(moment) {
  return moment.getHours() < 4 ? addDays(localIso(moment), -1) : localIso(moment);
}

export function today() { return dayOf(new Date()); }

export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return localIso(d);
}

// Whole days from A to B. Rounded, because a clock change in between makes the time from
// one midnight to the other an hour short or long.
export function daysBetween(isoA, isoB) {
  return Math.round(
    (new Date(isoB + 'T00:00:00') - new Date(isoA + 'T00:00:00')) / 86400000
  );
}

// Monday-based weekday index: Mon=0 … Sun=6. The app's week starts on Monday
// (a core invariant — see CLAUDE.md "Day-of-week determines the session slot").
export function mondayDow(d) {
  return (d.getDay() + 6) % 7;
}

export function snapToMonday(iso) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() - mondayDow(d));
  return localIso(d);
}
