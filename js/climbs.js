// The hardest climbs, which the athlete can enter at every test (ADR-0014). They are kept with the
// maxes, by the date of the test: benchmarks['climbs/2026-05-04/boulder'] = 'V6', or null once it was
// taken back. Each has a field of its own, because two devices merge the benchmarks field by field
// (ADR-0029): climbs that share one would replace each other.

// From easy to hard.
export const GRADES = {
  boulder: 'V0 V1 V2 V3 V4 V5 V6 V7 V8 V9 V10 V11 V12 V13 V14 V15 V16 V17'.split(' '),
  route: '5a 5b 5c 6a 6a+ 6b 6b+ 6c 6c+ 7a 7a+ 7b 7b+ 7c 7c+ 8a 8a+ 8b 8b+ 8c 8c+ 9a 9a+ 9b 9b+ 9c'.split(' ')
};
const DISCIPLINES = Object.keys(GRADES);

// One climb, for Storage.setGlobalBenchmarks.
export const climbEntry = (dateISO, discipline, grade) => ({ [`climbs/${dateISO}/${discipline}`]: grade });

// All of them by test: { '2026-05-04': { boulder: 'V6', route: '7a' } }.
export function climbsIn(benchmarks) {
  const tests = {};
  for (const [key, grade] of Object.entries(benchmarks || {})) {
    const [name, dateISO, discipline] = key.split('/');
    if (name === 'climbs' && grade) tests[dateISO] = { ...tests[dateISO], [discipline]: grade };
  }
  return tests;
}

// The climbs of one test, like "V6 · 7a". Empty if there are none.
export const climbsText = test => DISCIPLINES.map(discipline => test?.[discipline]).filter(Boolean).join(' · ');

// Has the athlete climbed a harder grade since that date than ever before, as a boulder or on a route?
// Null if there is nothing to compare.
export function climbedHarderSince(climbs, dateISO) {
  const hardest = (discipline, isSince) => Math.max(-1, ...Object.entries(climbs || {})
    .filter(([iso]) => (iso >= dateISO) === isSince)
    .map(([, test]) => GRADES[discipline].indexOf(test?.[discipline])));
  const compared = DISCIPLINES.map(d => [hardest(d, false), hardest(d, true)]).filter(([before, since]) => before >= 0 && since >= 0);
  return compared.length ? compared.some(([before, since]) => since > before) : null;
}
