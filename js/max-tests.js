// Max tests (ADR-0025): which lift a logged exercise is, and when that lift was last
// tested. A lift goes by the benchmark it sets: 'maxHang20mm' or 'pullup1RM'.
//
// No imports on purpose: program.js, loads.js, storage.js and the views all read it.

// A test result counts as fresh for two weeks. An app convention, unvalidated (KG-C7 posture).
export const TEST_FRESH_DAYS = 14;

// The retest after the goal is on offer for seven days (ADR-0012), also when the next cycle is planned already:
// then sinceGoal counts from the end of the cycle before. ctx: Program.resolveForSettings.
export function isRetestWeek(ctx) {
  const day = ctx?.outOfCycle ? ctx.sinceGoal ?? ctx.diffDays - ctx.totalDays + 1 : 0;
  return day >= 1 && day <= 7;
}

// Every test has kind 'test', and a stored day keeps only name and kind, so the two are
// told apart by name. Null for any other exercise.
export function liftOf(ex) {
  const test = ex?.kind === 'test' ? String(ex.name || '') : '';
  if (ex?.kind === 'hangboard' || /\bhang\b/i.test(test)) return 'maxHang20mm';
  if (ex?.kind === 'pullup' || /pull[\s-]?up/i.test(test)) return 'pullup1RM';
  return null;
}

// The last day up to and including dateISO with a saved result for that lift, or null.
// A null value in the history means the lift was not tested that day.
export function lastTested(benchmarks, lift, dateISO) {
  const days = (benchmarks?.history || []).filter(e => e?.date <= dateISO && e[lift] != null).map(e => e.date);
  return days.sort().pop() ?? null;
}

// Was that lift tested again after that day? Then the older result doesn't set the max any more.
export const isTestedSince = (benchmarks, lift, dateISO) => (benchmarks?.history || []).some(e => e?.date > dateISO && e[lift] != null);
