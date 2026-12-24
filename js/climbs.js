// The hardest climbs, which the athlete can enter at every test (ADR-0014). They are kept with the
// maxes, by the date of the test: benchmarks.climbs['2026-05-04'] = { boulder: ['V6', 4], route: ['7a', null] }.
// A grade and its goes are one entry, because goes say nothing about another grade. No goes (null) means
// that they were not entered. No climb (null) means that it was taken back.
import { unitLabel } from './exercise-inputs.js';

// From easy to hard.
export const GRADES = {
  boulder: 'V0 V1 V2 V3 V4 V5 V6 V7 V8 V9 V10 V11 V12 V13 V14 V15 V16 V17'.split(' '),
  route: '5a 5b 5c 6a 6a+ 6b 6b+ 6c 6c+ 7a 7a+ 7b 7b+ 7c 7c+ 8a 8a+ 8b 8b+ 8c 8c+ 9a 9a+ 9b 9b+ 9c'.split(' ')
};
const DISCIPLINES = Object.keys(GRADES);

// The climbs of one test, like "V6, 4 goes · 7a". Empty if there are none.
export function climbsText(test) {
  return DISCIPLINES.flatMap(discipline => test?.[discipline] ? [test[discipline]] : [])
    .map(([grade, goes]) => goes ? `${grade}, ${goes} ${unitLabel(goes, 'goes')}` : grade).join(' · ');
}

// Has the athlete climbed harder since the test on that date than ever before? That is a harder grade, or
// the same grade in fewer goes. Null if there is nothing to compare.
export function climbedHarderSince(climbs, dateISO) {
  const compared = DISCIPLINES.flatMap(discipline => {
    const entered = isSince => Object.entries(climbs || {}).filter(([iso, test]) => test?.[discipline] && (iso > dateISO) === isSince).map(([, test]) => test[discipline]);
    const before = entered(false), since = entered(true), rank = ([grade]) => GRADES[discipline].indexOf(grade);
    const isHarder = (now, then) => rank(now) > rank(then) || (rank(now) === rank(then) && !!now[1] && now[1] < then[1]);
    return before.length && since.length ? [since.some(now => before.every(then => isHarder(now, then)))] : [];
  });
  return compared.length ? compared.includes(true) : null;
}
