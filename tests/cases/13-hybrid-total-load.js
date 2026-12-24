// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── ADR-0010: within-week mixing (hybrid Build restructure, closes KG-B4) ─
// Fixed anchor 2026-05-04 (Mon), 12-wk comp cycle: base wks1–6, build wks7–9
// (odd/boulder-parity: 7, 9; even/sport-parity: 8), peak wks10–11, taper
// wk12 — same fixture geometry as the ADR-0009/KG-A10 blocks above.

test('[ADR-0010] hybrid Build, odd week: Thu → thu-limit, Sat → sat-boulder-triples (unchanged)', () => {
  const thu = Program.prescribeForContext(Program.resolveDate('2026-06-18', '2026-05-04', 12), 'hybrid'); // wk7 Thu
  assertEq(thu.sessionId, 'thu-limit');
  const sat = Program.prescribeForContext(Program.resolveDate('2026-06-20', '2026-05-04', 12), 'hybrid'); // wk7 Sat
  assertEq(sat.sessionId, 'sat-boulder-triples');
});

test('[ADR-0010] hybrid Build, even week: Thu → thu-limit (was thu-6060-threshold), Sat → sat-6060-threshold', () => {
  const thuCtx = Program.resolveDate('2026-06-25', '2026-05-04', 12); // wk8 Thu
  assertEq(thuCtx.flavor, 'sport', 'sanity: wk8 is the sport-parity week');
  const thu = Program.prescribeForContext(thuCtx, 'hybrid');
  assertEq(thu.sessionId, 'thu-limit', 'the load-bearing assertion — every hybrid Build Thursday is now limit bouldering');
  assertEq(thu.energySystem, 'Strength');

  const satCtx = Program.resolveDate('2026-06-27', '2026-05-04', 12); // wk8 Sat
  const sat = Program.prescribeForContext(satCtx, 'hybrid');
  assertEq(sat.sessionId, 'sat-6060-threshold');
  assertEq(sat.energySystem, 'Aerobic power');
  const iv = sat.exercises.find(e => e.kind === 'circuit');
  assert(iv, 'sat-6060-threshold must carry the 60/60 circuit exercise');
  assertEq(iv.prescribedTarget, { value: 20, unit: 'min' });
  assert(iv.rpeRange[1] <= 8.5, `band-1 ceiling is RPE 8.5, got ${iv.rpeRange[1]}`);

  // Shared-template guarantee: sat-6060-threshold's exercise content matches
  // thu-6060-threshold's (sport-focus Build Thursday) exactly — extracted
  // from one constant, so they can never drift apart.
  const thuSport = Program.prescribeForContext(thuCtx, 'sport');
  assertEq(thuSport.sessionId, 'thu-6060-threshold');
  assertEq(iv, thuSport.exercises.find(e => e.kind === 'circuit'), 'sat-6060-threshold and thu-6060-threshold must share identical exercise content');
});

test('[ADR-0010] hybrid Build, third odd week (wk9): confirms alternation, not a one-time flip', () => {
  const thu = Program.prescribeForContext(Program.resolveDate('2026-07-02', '2026-05-04', 12), 'hybrid'); // wk9 Thu
  assertEq(thu.sessionId, 'thu-limit');
  const sat = Program.prescribeForContext(Program.resolveDate('2026-07-04', '2026-05-04', 12), 'hybrid'); // wk9 Sat
  assertEq(sat.sessionId, 'sat-boulder-triples');
});

test('[ADR-0010] hybrid Base regression: odd + even weeks stay byte-identical to pre-ADR-0010 sessionIds', () => {
  const thuOdd = Program.prescribeForContext(Program.resolveDate('2026-05-21', '2026-05-04', 12), 'hybrid'); // wk3 Thu, boulder
  assertEq(thuOdd.sessionId, 'thu-technique-base');
  const satOdd = Program.prescribeForContext(Program.resolveDate('2026-05-09', '2026-05-04', 12), 'hybrid'); // wk1 Sat, boulder
  assertEq(satOdd.sessionId, 'sat-flash-pyramid');
  const thuEven = Program.prescribeForContext(Program.resolveDate('2026-05-14', '2026-05-04', 12), 'hybrid'); // wk2 Thu, sport
  assertEq(thuEven.sessionId, 'thu-route-pyramid');
  const satEven = Program.prescribeForContext(Program.resolveDate('2026-05-16', '2026-05-04', 12), 'hybrid'); // wk2 Sat, sport
  assertEq(satEven.sessionId, 'sat-arc');
});

test('[ADR-0010] non-hybrid invariance: sport-focus and boulder-focus Build plans stay byte-identical', () => {
  const thuBoulder = Program.prescribeForContext(Program.resolveDate('2026-06-25', '2026-05-04', 12), 'boulder');
  assertEq(thuBoulder.sessionId, 'thu-limit', 'boulder-focus Build Thursday was already always thu-limit');
  const thuSport = Program.prescribeForContext(Program.resolveDate('2026-06-25', '2026-05-04', 12), 'sport');
  assertEq(thuSport.sessionId, 'thu-6060-threshold', 'sport-focus Build Thursday was already always thu-6060-threshold');
  const satBoulder = Program.prescribeForContext(Program.resolveDate('2026-06-27', '2026-05-04', 12), 'boulder');
  assertEq(satBoulder.sessionId, 'sat-boulder-triples', 'boulder-focus Build Saturday was already always the triples');
  const satSport = Program.prescribeForContext(Program.resolveDate('2026-06-27', '2026-05-04', 12), 'sport');
  assertEq(satSport.sessionId, 'sat-4x4-build', 'sat-4x4-build stays reachable in sport-focus mode, unaffected by the hybrid mixing override');
});

test('[ADR-0010] Peak/Taper hybrid: unchanged sessionIds, both peakTypes (mixing is Base/Build-only)', () => {
  for (const peakType of ['comp', 'trip']) {
    const pattern = buildPhasePattern(12, peakType);
    const peakIdx = pattern.findIndex(w => w.phase === 'peak');
    const taperIdx = pattern.findIndex(w => w.phase === 'taper');
    const peakThuIso = addIsoDays('2026-05-04', peakIdx * 7 + 3);
    const peakSatIso = addIsoDays('2026-05-04', peakIdx * 7 + 5);
    const taperThuIso = addIsoDays('2026-05-04', taperIdx * 7 + 3);

    for (const [iso, slotLabel] of [[peakThuIso, 'Peak Thu'], [peakSatIso, 'Peak Sat'], [taperThuIso, 'Taper Thu']]) {
      const ctx = Program.resolveDate(iso, '2026-05-04', 12, peakType);
      const hybridResult = Program.prescribeForContext(ctx, 'hybrid').sessionId;
      // Only the campus board is a bouldering plan's own (ADR-0001 addendum).
      const naturalResult = Program.prescribeForContext(ctx, ctx.flavor).sessionId.replace('thu-limit-campus', 'thu-limit-peak');
      assertEq(hybridResult, naturalResult,
        `${peakType} ${slotLabel}: hybrid must exactly match the week's natural (unmixed) flavor result — mixing is Base/Build-only`);
    }
  }
});

test('[ADR-0010] deload week in hybrid Build: the odd-week (boulder-triples) arrangement carries the volume cut', () => {
  // 24-wk comp double-block cycle: Build's second sub-block carries a real
  // deload week (same fixture as the [Gym-ready] Build-triples-deload test).
  const pattern = buildPhasePattern(24, 'comp');
  const buildDeloadIdx = pattern.findIndex(w => w.phase === 'build' && w.deload);
  assert(buildDeloadIdx >= 0, 'fixture: 24-wk cycle must have a Build deload week');
  const thuIso = addIsoDays('2026-05-04', buildDeloadIdx * 7 + 3);
  const satIso = addIsoDays('2026-05-04', buildDeloadIdx * 7 + 5);
  const thuCtx = Program.resolveDate(thuIso, '2026-05-04', 24);
  const satCtx = Program.resolveDate(satIso, '2026-05-04', 24);
  assert(thuCtx.deload && thuCtx.phase === 'build', 'fixture: Thu of the Build deload week');
  assert(satCtx.deload && satCtx.phase === 'build', 'fixture: Sat of the Build deload week');

  const thu = Program.prescribeForContext(thuCtx, 'hybrid');
  assertEq(thu.sessionId, 'thu-limit', 'hybrid Build Thu is always thu-limit, deload or not');
  assert(thu.deloadNote, 'deload-week Thu must carry the deload note');
  const limitEx = thu.exercises.find(e => e.kind === 'limit-boulder');
  assertEq(limitEx.originalTarget, { value: 4, unit: 'problems' });
  assertEq(limitEx.prescribedTarget, { value: 2, unit: 'problems' }, 'floor(4 × 0.6) = 2');

  const sat = Program.prescribeForContext(satCtx, 'hybrid');
  assert(sat.deloadNote, 'deload-week Sat must carry the deload note');
  assertEq(sat.sessionId, satCtx.flavor === 'boulder' ? 'sat-boulder-triples' : 'sat-6060-threshold');
  if (satCtx.flavor === 'boulder') {
    const triples = sat.exercises.find(e => e.kind === 'circuit');
    assertEq(triples.originalTarget, { value: 4, unit: 'sets' });
    assertEq(triples.prescribedTarget, { value: 2, unit: 'sets' }, 'floor(4 × 0.6) = 2 sets');
  }
});

test('[ADR-0010] deload week in hybrid Build: the even-week (sat-6060-threshold) arrangement carries the volume cut', () => {
  // No real calendar fixture lands a Build deload on an even (sport-parity)
  // week within the supported cycle lengths' phase math (deload always
  // falls on the 4th hard week of a Build run, and that week's absolute
  // parity works out odd for every currently-supported cycle length) — so
  // this exercises prescribeForContext directly against a hand-built ctx of
  // the same shape Program.resolveDate returns, rather than searching for
  // one. The date-resolution path itself is already covered by the odd-week
  // case above and by the non-deload even-week test.
  const ctx = { cycleWeeks: 12, peakType: 'comp', phase: 'build', flavor: 'sport', slot: 'sat-main', deload: true, retest: false, weekIdx: 8, diffDays: 40, totalDays: 84 };
  const sess = Program.prescribeForContext(ctx, 'hybrid');
  assertEq(sess.sessionId, 'sat-6060-threshold');
  assert(sess.deloadNote, 'deload-week sat-6060-threshold must carry the deload note');
  const iv = sess.exercises.find(e => e.kind === 'circuit');
  assertEq(iv.originalTarget, { value: 20, unit: 'min' });
  assertEq(iv.prescribedTarget, { value: 10, unit: 'min' }, 'round(20 × 0.6 / 5) × 5 = 10 min');
});

// ─── ADR-0013: total-load intensity bands (closes KG-B11's convention half) ──
// Canonical athlete (docs/specs/total-load-bands-spec.md worked examples):
// bodyweight 70kg, maxHang20mm +20kg (10s-max total 90kg), pullup1RM +30kg
// (1RM total 100kg). Fixed anchor 2026-05-04 (Mon), 12-wk comp cycle: base
// Mon wk1 = 2026-05-04, build Mon wk7 = 2026-06-15, peak Mon wk10 =
// 2026-07-06, taper Mon wk12 = 2026-07-20 (same Mondays as the [Gym-ready]
// rest-field fixture above).

test('[ADR-0013] canonical-athlete exact hangboard ranges per phase (added = pct × (bw+benchmark) − bw)', () => {
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  const mondays = { base: '2026-05-04', build: '2026-06-15', peak: '2026-07-06', taper: '2026-07-20' };
  const expected = {
    base:  [2, 6.5],    // 80–85% of 90 = 72–76.5 total → +2…+6.5
    build: [8.5, 13],   // 87–92% of 90 = 78.3–82.8 total → +8.3…+12.8 → round(±0.5) → +8.5…+13
    peak:  [13, 16.5],  // 92–96% of 90 = 82.8–86.4 total → +12.8…+16.4 → +13…+16.5
    taper: [11, 14.5],  // 90–94% of 90 = 81–84.6 total → +11…+14.6 → +11…+14.5
  };
  for (const [phase, iso] of Object.entries(mondays)) {
    const ctx = Program.resolveDate(iso, '2026-05-04', 12);
    assertEq(ctx.phase, phase, `fixture date ${iso} should be ${phase}`);
    const sess = Program.prescribeForContext(ctx, 'boulder');
    const hang = phase === 'base' ? sess.exercises.find(e => /intro/i.test(e.name)) : sess.exercises.find(e => e.kind === 'hangboard');
    assert(hang, `${phase}: hangboard exercise missing`);
    const range = Loads.prescribeLoadKg(hang, benchmarks);
    assertEq(range.addedKgRange, expected[phase], `${phase}: expected ${JSON.stringify(expected[phase])}, got ${JSON.stringify(range.addedKgRange)}`);
  }
});

test('[ADR-0013] canonical-athlete exact pull-up ranges per phase', () => {
  const benchmarks = { pullup1RM: 30, bodyweight: 70 };
  const mondays = { base: '2026-05-04', build: '2026-06-15', peak: '2026-07-06', taper: '2026-07-20' };
  const expected = { base: [5, 12], build: [14, 19], peak: [18, 20], taper: [17, 20] };
  for (const [phase, iso] of Object.entries(mondays)) {
    const ctx = Program.resolveDate(iso, '2026-05-04', 12);
    const sess = Program.prescribeForContext(ctx, 'boulder');
    const pull = sess.exercises.find(e => e.kind === 'pullup');
    assert(pull, `${phase}: pullup exercise missing`);
    const range = Loads.prescribeLoadKg(pull, benchmarks);
    assertEq(range.addedKgRange, expected[phase], `${phase}: expected ${JSON.stringify(expected[phase])}, got ${JSON.stringify(range.addedKgRange)}`);
  }
});

test('[ADR-0013] bodyweight unset → no range, no throw (never a silent added-only fallback)', () => {
  const exercise = { kind: 'hangboard', loadPctRange: [0.80, 0.85] };
  const noBw = Loads.prescribeLoadKg(exercise, { maxHang20mm: 20 });
  assertEq(noBw, null, 'missing bodyweight must return null, not a silently-computed added-only range');
  const resolved = Loads.resolveEffective({ exercise, previousActualKg: null, benchmarks: { maxHang20mm: 20 } });
  assertEq(resolved, null, 'resolveEffective must also return null when bodyweight is unset');
});

test('[ADR-0013] assisted athlete: Base intro range lands at -22…-19kg added (more assistance than a -10kg tested max) — naturally safe', () => {
  const benchmarks = { maxHang20mm: -10, bodyweight: 70 };
  const ctx = Program.resolveDate('2026-05-04', '2026-05-04', 12);
  const sess = Program.prescribeForContext(ctx, 'boulder');
  const intro = sess.exercises.find(e => /intro/i.test(e.name));
  const range = Loads.prescribeLoadKg(intro, benchmarks);
  assertEq(range.addedKgRange, [-22, -19], 'Base intro (80–85% of a 60kg total) = 48–51kg total = -22…-19kg added');
  assert(range.addedKgRange[0] <= -10 + 1e-9 && range.addedKgRange[1] <= -10 + 1e-9,
    'must never be harder (less assistance) than the -10kg tested max — the B11a clamp is a no-op here by construction');
});

test('[ADR-0013] the load seeds from the last one, also from above the range, and then the trail says so', () => {
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };
  const ctx = Program.resolveDate('2026-06-15', '2026-05-04', 12); // wk7 Mon, build
  const sess = Program.prescribeForContext(ctx, 'boulder');
  const hang = sess.exercises.find(e => e.kind === 'hangboard');
  // previousActualKg (16) sits above the new Build range top (13, per the
  // canonical-athlete table above) — simulating a stale benchmark relative
  // to what the athlete is actually lifting.
  const res = Loads.resolveEffective({ exercise: hang, previousActualKg: 16, previousAvgRpe: 8.5, daysSincePrevious: 5, benchmarks });
  assertEq(res.suggestedKg, 16, 'suggestion must seed from the previous actual, not get clamped down to the displayed range');
  const above = 'your last load was above this phase\'s range';
  assert(res.reason.includes(`${above}. If it felt on target, your saved max may be out of date`), JSON.stringify(res.reason));
  // A sore finger is no day to test a max (IB-167).
  for (const sore of [{ holdProgression: 'pain-amber' }, { holdProgression: 'unanswered' }]) {
    const { reason } = Loads.resolveEffective({ exercise: hang, previousActualKg: 16, previousAvgRpe: 8.5, daysSincePrevious: 5, benchmarks, ...sore });
    assert(reason.includes(above) && !reason.some(r => /saved max/.test(r)), JSON.stringify(reason));
  }
  assert(res.reason.some(r => /total max/.test(r)), 'convention statement must appear in the reason trail');

  const inRange = Loads.resolveEffective({ exercise: hang, previousActualKg: 10, previousAvgRpe: 8.5, daysSincePrevious: 5, benchmarks });
  assert(!inRange.reason.some(r => r.startsWith(above)), 'not from inside the range');
  assert(inRange.reason.some(r => /total max/.test(r)), 'the convention statement itself stays permanent');
});

test('[ADR-0013] the Base→Peak ramp is monotone in TOTAL-load terms (mid-band %)', () => {
  const baseSess  = Program.prescribeForContext(Program.resolveDate('2026-05-04', '2026-05-04', 12), 'boulder');
  const buildSess = Program.prescribeForContext(Program.resolveDate('2026-06-15', '2026-05-04', 12), 'boulder');
  const peakSess  = Program.prescribeForContext(Program.resolveDate('2026-07-06', '2026-05-04', 12), 'boulder');
  const baseIntro = baseSess.exercises.find(e => /intro/i.test(e.name));
  const buildHang = buildSess.exercises.find(e => e.kind === 'hangboard');
  const peakHang  = peakSess.exercises.find(e => e.kind === 'hangboard');
  const mid = r => (r[0] + r[1]) / 2;
  const baseMid = mid(baseIntro.loadPctRange), buildMid = mid(buildHang.loadPctRange), peakMid = mid(peakHang.loadPctRange);
  assert(baseMid < buildMid && buildMid < peakMid, `ramp must be monotone in total-load terms: ${baseMid} < ${buildMid} < ${peakMid}`);
});

test('[ADR-0013] REGRESSION: Today tab shows a "set bodyweight" hint when bodyweight is unset', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setGlobalBenchmarks({ bodyweight: null, maxHang20mm: 20, pullup1RM: 30 });
  setSelectedDate('2026-05-18'); // Mon wk3, base — hangboard exercises present
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(/set your bodyweight/i.test(root.textContent), 'expected a "set bodyweight" hint somewhere in the rendered Today tab');
  } finally { root.remove(); }
});

test('[IB-052] hybrid Build sport-parity Thursday: session.styleFlavor is boulder while week flavor stays sport', () => {
  // wk8 Thu (2026-06-25) is a sport-parity week, but hybridBuildMix force-builds
  // Thursday as limit bouldering (ADR-0010). The week-level `flavor` must stay
  // 'sport' (constant across the week, schedule-consumed), but the day-level
  // `styleFlavor` must name what this session actually trains: boulder.
  const ctx = Program.resolveDate('2026-06-25', '2026-05-04', 12);
  assertEq(ctx.flavor, 'sport', 'sanity: wk8 is the sport-parity week');
  const thu = Program.prescribeForContext(ctx, 'hybrid');
  assertEq(thu.sessionId, 'thu-limit', 'sanity: Thursday is limit bouldering');
  assertEq(thu.flavor, 'sport', 'week-level flavor stays sport (invariant + schedule)');
  assertEq(thu.styleFlavor, 'boulder', 'day-level content-flavor reflects the boulder session');
  // Saturday of the same week is a genuine sport session — styleFlavor tracks it.
  const sat = Program.prescribeForContext(Program.resolveDate('2026-06-27', '2026-05-04', 12), 'hybrid');
  assertEq(sat.sessionId, 'sat-6060-threshold');
  assertEq(sat.styleFlavor, 'sport', 'Saturday content-flavor is sport, matching the threshold session');
});

test('[IB-052] REGRESSION: Today badge on a sport-parity Thursday reads "boulder", not the contradicting "sport"', () => {
  resetStorage();
  const plan = Storage.getActivePlan(); // default focus 'hybrid'
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  setSelectedDate('2026-06-25'); // wk8 Thu — sport week, boulder session
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const badge = root.querySelector('.badge[class*="focus-"]');
    assert(badge, 'a flavor badge must render');
    assertEq(badge.textContent.trim(), 'boulder', 'the badge must name the prescribed (boulder) session, not the week alternation');
    assert(badge.className.includes('focus-boulder'), 'badge styling must match the boulder session');
    assert(!/may not match the label/i.test(root.innerHTML), 'the retired IB-042 caveat must be gone');
  } finally { root.remove(); }
});

// ─── ADR-0027 / IB-008: "Belayer today?" picks lead or bouldering ─────────
// Same 2026-05-04 anchor as above. The answer lives on the day record, so these go
// through Program.build(plan), the way Today and the Calendar read it.
const belayerPlan = ({ focus = 'hybrid', days = {}, ...settings } = {}) => ({
  focus, days, settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp', ...settings }
});
const weekDay = (week, offset) => addIsoDays('2026-05-04', (week - 1) * 7 + offset); // 0 = Mon, 3 = Thu, 5 = Sat
// One day of a plan, with that week's Thursday and Saturday answered.
const answered = (opts, week, offset, thu, sat, ...rest) => Program.build(belayerPlan({ ...opts, days: {
  [weekDay(week, 3)]: { belayer: thu }, [weekDay(week, 5)]: { belayer: sat }
} }), weekDay(week, offset), ...rest);
const ASKING = ['hybrid', 'sport'];
const YES = true, NO = false;
// The day's climbing, whatever finger work comes before it.
const climbing = s => s.exercises.find(e => e.kind !== 'hangboard');
const FINGER_KINDS = new Set(['hangboard', 'limit-boulder', 'campus', 'boulder', 'route', 'circuit']);
const nearMax = s => (s.exercises || []).some(e => FINGER_KINDS.has(e.kind) && e.rpeRange?.[1] >= 9);

test('[IB-008] with a belayer the day is its lead session, without one its bouldering session, in every phase', () => {
  const expected = {
    comp: {
      base:  { thu: ['thu-route-pyramid', 'thu-technique-base'], sat: ['sat-arc', 'sat-flash-pyramid'] },
      build: { thu: ['thu-lead-redpoint', 'thu-limit'], sat: ['sat-lead-laps', 'sat-boulder-triples'] },
      peak:  { thu: ['thu-lead-redpoint', 'thu-limit-peak'], sat: ['sat-comp-sim-sport', 'sat-comp-sim-boulder'] },
      taper: { thu: ['thu-comp-touch-sport', 'thu-comp-touch-boulder'], sat: ['rest-pre-goal', 'rest-pre-goal'] }
    },
    trip: {
      base:  { thu: ['thu-route-pyramid', 'thu-technique-base'], sat: ['sat-arc', 'sat-flash-pyramid'] },
      build: { thu: ['thu-lead-redpoint', 'thu-limit'], sat: ['sat-lead-laps', 'sat-boulder-triples'] },
      peak:  { thu: ['thu-lead-redpoint', 'thu-limit-peak'], sat: ['sat-redpoint-peak', 'sat-proj-boulder'] },
      taper: { thu: ['thu-projects', 'thu-flash'], sat: ['sat-route-mileage', 'sat-volume-down'] }
    }
  };
  for (const peakType of ['comp', 'trip']) {
    const pattern = buildPhasePattern(12, peakType);
    for (const focus of ASKING) {
      for (let w = 1; w <= 12; w++) {
        const want = expected[peakType][pattern[w - 1].phase];
        for (const [slot, offset] of [['thu', 3], ['sat', 5]]) {
          [YES, NO].forEach((answer, i) => {
            const got = answered({ focus, peakType }, w, offset, answer, answer).sessionId;
            const goalEve = peakType === 'trip' && w === 12 && slot === 'sat'; // the last Saturday is always full rest
            assertEq(got, goalEve ? 'rest-pre-goal' : want[slot][i], `${focus} ${peakType} wk${w} ${slot}, belayer ${answer}`);
          });
        }
      }
    }
  }
});

test('[IB-008] an unanswered day is exactly the plan\'s own session, and a boulder plan ignores the answer', () => {
  const same = (a, b, msg) => assertEq(JSON.stringify(a), JSON.stringify(b), msg);
  for (const focus of ['hybrid', 'sport', 'boulder']) {
    for (const peakType of ['comp', 'trip']) {
      for (let w = 1; w <= 12; w++) {
        for (let offset = 0; offset < 7; offset++) {
          const plain = Program.build(belayerPlan({ focus, peakType }), weekDay(w, offset));
          const noDays = belayerPlan({ focus, peakType });
          delete noDays.days;
          same(Program.build(noDays, weekDay(w, offset)), plain, 'a plan with no days record at all');
          // null = cleared, undefined = an older record, the rest = nothing this app ever stores
          for (const v of [null, undefined, 'yes', 1, 0, '']) same(answered({ focus, peakType }, w, offset, v, v), plain, `${focus} wk${w} day ${offset}: ${String(v)} is not an answer`);
          if (focus === 'boulder') for (const v of [YES, NO]) same(answered({ focus, peakType }, w, offset, v, v), plain, 'boulder focus has nothing to choose');
          if (offset !== 3 && offset !== 5) for (const v of [YES, NO]) same(answered({ focus, peakType }, w, offset, v, v), plain, `day ${offset} is not a lead-or-boulder day`);
        }
      }
    }
  }
});

test('[IB-008] a reused sport session keeps every number: leading only changes the how-to', () => {
  for (const peakType of ['comp', 'trip']) {
    const pattern = buildPhasePattern(12, peakType);
    for (let w = 1; w <= 12; w++) {
      for (const offset of [3, 5]) {
        const lead = answered({ focus: 'sport', peakType }, w, offset, YES, YES);
        if (/^(thu|sat)-lead-/.test(lead.sessionId) || lead.isRest) continue;
        const sport = Program.build(belayerPlan({ focus: 'sport', peakType }), weekDay(w, offset));
        const strip = s => ({ ...s, styleFlavor: null, exercises: s.exercises.map(({ howto: _h, ...ex }) => ex) });
        assertEq(strip(lead), strip(sport), `${peakType} wk${w} (${pattern[w - 1].phase}) day ${offset}`);
        lead.exercises.forEach((ex, i) => {
          const own = sport.exercises[i].howto;
          assert(!own || ex.howto.startsWith(own), `${lead.sessionId}: the session's own how-to must stay`);
        });
      }
    }
  }
});

test('[IB-008] every lead session tells the athlete how to lead it, and Build covers pacing, clipping, resting and falling', () => {
  const seen = {};
  for (const peakType of ['comp', 'trip']) {
    for (let w = 1; w <= 12; w++) {
      for (const offset of [3, 5]) {
        const s = answered({ peakType }, w, offset, YES, YES);
        if (!s.isRest) seen[s.sessionId] = s.exercises.map(ex => ex.howto || '').join(' ');
      }
    }
  }
  assertEq(Object.keys(seen).sort(), ['sat-arc', 'sat-comp-sim-sport', 'sat-lead-laps', 'sat-redpoint-peak', 'sat-route-mileage',
    'thu-comp-touch-sport', 'thu-lead-redpoint', 'thu-projects', 'thu-route-pyramid'], 'fixture: every lead session there is');
  for (const [id, text] of Object.entries(seen)) {
    assert(/clip/i.test(text) && /\brests?\b|shake out/i.test(text), `${id}: clipping and resting cues, got "${text}"`);
    assert(text.split(/\s+/).length <= 55, `${id}: a how-to is read between goes, keep it short`);
    // Durability first: no cue may send the athlete into a fall without this condition.
    if (/\bfall\b|commit to/i.test(text)) assert(/when the fall is clean/i.test(text), `${id}: falling needs a clean fall, got "${text}"`);
  }
  assert(/fast/i.test(seen['thu-lead-redpoint']) && /when the fall is clean and your belayer is ready/i.test(seen['thu-lead-redpoint']), 'Build Thursday: pacing and falling');
  assert(/lap/i.test(seen['sat-lead-laps']) && /pump/i.test(seen['sat-lead-laps']), 'Build Saturday: how to pace the second lap');
});

test('[IB-008] the Build lead days stay inside the bands Build already has', () => {
  const goes = climbing(answered({}, 7, 3, YES, YES));
  assertEq(goes.kind, 'route');
  assertEq(goes.rpeRange, climbing(Program.build(belayerPlan(), weekDay(7, 3))).rpeRange, 'Thursday keeps the band of the limit bouldering it replaces');
  // Volume and rest are the shipped Peak redpoint session's, not new numbers.
  const peakRedpoint = Program.prescribeForContext({ cycleWeeks: 12, peakType: 'trip', phase: 'peak', flavor: 'sport', slot: 'sat-main', weekIdx: 10, diffDays: 60, totalDays: 84 }, 'sport');
  const [shipped] = peakRedpoint.exercises;
  assertEq(peakRedpoint.sessionId, 'sat-redpoint-peak', 'fixture');
  assertEq([goes.prescribed, goes.prescribedTarget], [shipped.prescribed, shipped.originalTarget || shipped.prescribedTarget]);
  assertEq(climbing(answered({}, 10, 3, YES, YES)).rpeRange, shipped.rpeRange, 'in Peak the same session runs at the Peak band');

  // Lattice's double route laps: 5 sets, at least 10 min rest, 1–2 grades under onsight.
  const sat = answered({}, 7, 5, YES, YES);
  const [laps] = sat.exercises;
  assertEq(sat.exercises.length, 1);
  assertEq(laps.kind, 'route');
  assertEq(laps.prescribedTarget, { value: 5, unit: 'sets' });
  assert(/lower/i.test(laps.prescribed) && /again/i.test(laps.prescribed), laps.prescribed);
  assert(/at least 10 min rest/i.test(laps.prescribed), laps.prescribed);
  assert(/1–2 grades below your onsight/i.test(laps.prescribed), laps.prescribed);
  assertEq(laps.rpeRange, [7, 8.5], 'the 60/60 band: below the deep pump');
  assertEq(sat.energySystem, 'Aerobic power');
});

test('[IB-008] both answers keep the week-level flavor and name the day\'s own content', () => {
  for (const w of [1, 2, 7, 8, 10, 11]) {
    for (const offset of [3, 5]) {
      const plain = Program.build(belayerPlan(), weekDay(w, offset));
      const lead = answered({}, w, offset, YES, YES), boulder = answered({}, w, offset, NO, NO);
      assertEq([lead.flavor, boulder.flavor], [plain.flavor, plain.flavor], `wk${w}: flavor is the week's`);
      assertEq([lead.styleFlavor, boulder.styleFlavor], ['lead', 'boulder'], `wk${w}: styleFlavor is the day's`);
    }
  }
});

test('[IB-008] the anti-style cue follows the session: on a bouldering day of any plan, never on a rope', () => {
  const style = { dominantStyle: 'crimp', dominantAngle: 'steep' };
  for (const focus of ASKING) {
    for (const w of [1, 2, 7, 8]) {
      for (const offset of [3, 5]) {
        assert(answered({ focus }, w, offset, NO, NO, style).styleNote, `${focus} wk${w} day ${offset}: bouldering in Base/Build carries the cue`);
        assert(!answered({ focus }, w, offset, YES, YES, style).styleNote, `${focus} wk${w} day ${offset}: no "anti-style problems" on a route`);
      }
    }
  }
  assert(!answered({}, 10, 3, NO, NO, style).styleNote, 'Peak never carried it');
});

test('[IB-008] the Base ramp and the deload cut reach whichever session was picked', () => {
  const target = (opts, w, offset, a) => climbing(answered(opts, w, offset, a, a)).prescribedTarget.value;
  // wk3 is Base hard week 3 (+20%), wk4 the deload (×0.6)
  assertEq([target({}, 1, 3, YES), target({}, 3, 3, YES), target({}, 4, 3, YES)], [10, 12, 6], 'lead route pyramid');
  assertEq([target({}, 1, 5, NO), target({}, 3, 5, NO), target({}, 4, 5, NO)], [18, 22, 10], 'boulder flash pyramid');
  assertEq([target({}, 1, 3, NO), target({}, 3, 3, NO)], [8, 8], 'technique is not aerobic, so it never ramps');
  const deloadWk = buildPhasePattern(24, 'comp').findIndex(x => x.phase === 'build' && x.deload) + 1;
  const cut = { thu: answered({ cycleWeeks: 24 }, deloadWk, 3, YES, YES), sat: answered({ cycleWeeks: 24 }, deloadWk, 5, YES, YES) };
  assertEq([cut.thu.sessionId, cut.sat.sessionId], ['thu-lead-redpoint', 'sat-lead-laps'], 'fixture');
  assert(cut.thu.deloadNote && cut.sat.deloadNote, 'both carry the deload note');
  assertEq([climbing(cut.thu).prescribedTarget.value, climbing(cut.sat).prescribedTarget.value], [1, 3], 'floor(3 × 0.6), floor(5 × 0.6)');
});

test('[IB-008] the density guard reads this week\'s stored Thursday answer', () => {
  // Saturday gives way exactly when Monday, Thursday and Saturday, as answered, are all hard days.
  for (const focus of ASKING) {
    for (const w of [7, 8, 10, 11]) {
      for (const thu of [null, YES, NO]) {
        for (const sat of [null, YES, NO]) {
          const week = [0, 3, 5].map(offset => answered({ focus }, w, offset, thu, sat));
          assertEq(!!week[2].densityNote, week.every(nearMax), `${focus} wk${w}, Thu ${thu}, Sat ${sat}`);
        }
      }
    }
  }
  const saturday = (opts, thu, sat) => answered(opts, 8, 5, thu, sat);
  assert(saturday({ focus: 'sport' }, YES, null).densityNote, 'a redpoint Thursday makes the 4×4 a third hard day');
  assert(saturday({ focus: 'sport' }, NO, null).densityNote, 'so does a limit-bouldering Thursday');
  assert(!saturday({}, YES, YES).densityNote, 'route laps top out at 8.5, so they are never the third');
  // Only this week's Thursday counts.
  const sport = days => Program.build(belayerPlan({ focus: 'sport', days }), weekDay(8, 5));
  assertEq(sport({ [weekDay(7, 3)]: { belayer: NO } }), sport({}), 'last week\'s answer must not leak into this one');
});

test('[IB-008] whatever is answered, a week has at most two full-volume near-max days and no session is cut twice', () => {
  const cuts = s => [s.deloadNote, s.taperNote, s.densityNote].filter(Boolean).length;
  for (const focus of ASKING) {
    for (const [cycleWeeks, peakType] of [[8, 'trip'], [12, 'comp'], [16, 'project'], [24, 'comp'], [24, 'trip']]) {
      for (let w = 1; w <= cycleWeeks; w++) {
        for (const thu of [null, YES, NO]) {
          for (const sat of [null, YES, NO]) {
            const week = [0, 3, 5].map(offset => answered({ focus, cycleWeeks, peakType }, w, offset, thu, sat));
            const where = `${focus} ${cycleWeeks}wk ${peakType} wk${w}, Thu ${thu}, Sat ${sat}`;
            assert(week.filter(s => nearMax(s) && !cuts(s)).length <= 2, `${where}: three full hard days`);
            assert(week.every(s => cuts(s) <= 1), `${where}: cut twice`);
            assert(!week[1].densityNote, `${where}: only Saturday gives way`);
          }
        }
      }
    }
  }
});

test('[IB-008] a Lighter day, a rest swap and a finger-tweak return work the same on either version', () => {
  const lighter = { label: 'lighter' };
  const redpoint = answered({}, 10, 3, YES, YES, null, lighter);
  assertEq(redpoint.sessionId, 'thu-lead-redpoint', 'the 30/30 → 60/60 swap is for intervals, not for a rope');
  assertEq(redpoint.exercises[0].prescribedTarget, { value: 2, unit: 'attempts' }, 'floor(3 × 0.85)');
  assert(/≤8\.5/.test(redpoint.exercises[0].readinessCapNote), 'and the intensity cap');
  assertEq(answered({}, 7, 5, YES, YES, null, lighter).exercises[0].prescribedTarget, { value: 4, unit: 'sets' }, 'floor(5 × 0.85)');
  for (const a of [YES, NO]) {
    assertEq(answered({}, 7, 3, a, a, null, { label: 'suggestRest', acceptRestSwap: true }).sessionId, 'readiness-rest-swap', 'a day off wins over the answer');
  }
  const tweaked = { bodyweight: 70, maxHang20mm: 20, fingerTweak: { armedAt: '2026-05-04', ceilingPct: 0.85, lastRampIso: '2026-05-04', redFlagsAckAt: '2026-05-04' } };
  const lead = answered({}, 10, 3, YES, YES, tweaked), boulder = answered({}, 10, 3, NO, NO, tweaked);
  assert(/doesn't scale down your climbing/.test(lead.tweakNote) && /doesn't scale down your climbing/.test(boulder.tweakNote), 'both say the climbing is not scaled');
  assert(!boulder.exercises.some(e => e.kind === 'switched-off') && !/campus|dynamic/i.test(JSON.stringify(boulder.exercises)), 'the bouldering version has no campus to switch off, and asks for nothing dynamic');
});

test('[IB-008] the question is asked only where there is something to choose', () => {
  const asks = (opts, w, offset, ...rest) => Program.asksForBelayer(Program.build(belayerPlan(opts), weekDay(w, offset), ...rest));
  for (const focus of ASKING) {
    assertEq([0, 1, 2, 3, 4, 5, 6].map(d => asks({ focus }, 7, d)), [false, false, false, true, false, true, false], `${focus}: Thursday and Saturday`);
  }
  assertEq([3, 5].map(d => asks({ focus: 'boulder' }, 7, d)), [false, false], 'a boulder plan has no lead version');
  assert(!asks({}, 12, 5), 'the day before the goal is full rest');
  assert(!asks({}, 7, 3, null, { label: 'suggestRest', acceptRestSwap: true }), 'an accepted light day has nothing to choose');
  assert(!asks({}, 13, 3) && !Program.asksForBelayer(null), 'nor has a day outside the cycle');
});

test('[IB-008] Sunday can be the third lead day, and stays easy and optional', () => {
  const plain = Program.build(belayerPlan({ focus: 'boulder' }), weekDay(7, 6)).exercises[0];
  assertEq(plain.howto, undefined, 'a boulder plan keeps the default text');
  for (const focus of ASKING) {
    const s = Program.build(belayerPlan({ focus }), weekDay(7, 6));
    const { howto: text, ...rest } = s.exercises[0];
    assert(/belayer/i.test(text) && /lead/i.test(text) && /easy/i.test(text), text);
    assertEq(rest, plain, 'only the how-to differs: same RPE 4–6, same target, still optional');
  }
});

test('[IB-008] an answer counts for the day it was given on, also after the clocks change', () => {
  // Can only fail where the clocks change: TZ=Europe/London node tools/run-tests.mjs.
  const settings = { anchorMode: 'startDate', startDate: '2026-03-02', cycleWeeks: 12, peakType: 'trip' };
  for (let week = 0; week < 11; week++) {
    for (const offset of [3, 5]) {
      const iso = addIsoDays('2026-03-02', week * 7 + offset);
      const flavor = belayer => Program.build({ focus: 'hybrid', settings, days: { [iso]: { belayer } } }, iso).styleFlavor;
      assertEq([flavor(YES), flavor(NO)], ['lead', 'boulder'], iso);
    }
  }
});
