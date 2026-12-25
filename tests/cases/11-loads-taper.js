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

// ─── KG-B11a: clamp negative-benchmark load prescriptions (closes #36) ────
// Negative benchmarks (assisted hangs/pull-ups) are inverted: more-negative =
// more assisted = easier; less-negative (closer to zero) = less assisted =
// harder. %-of-benchmark math shrinks magnitude toward zero, which for a
// negative baseMax computes a HARDER value than the athlete's own tested max.
// No computed bound (initial range or final suggestedKg) may ever exceed the
// benchmark in the harder direction. Positive benchmarks must see zero change.

test('[KG-B11a] prescribeLoadKg clamps both bounds when a total-load % range is entirely harder than the benchmark', () => {
  // ADR-0013: under total-load math the clamp is belt-and-braces (any
  // realistic <1.0 band is naturally safe for an assisted athlete — see the
  // next test) — it still must guard a band ≥1.0 or a data edge. 105–115% of
  // a bw70/-10kg athlete's 60kg total = 63–69kg total = -1/-7kg added, both
  // less negative (harder) than the tested -10kg max. Both bounds must clamp.
  const exercise = { kind: 'hangboard', loadPctRange: [1.05, 1.15] };
  const benchmarks = { maxHang20mm: -10, bodyweight: 70 };
  const result = Loads.prescribeLoadKg(exercise, benchmarks);
  assertEq(result.baseMax, -10, 'prescribeLoadKg must return baseMax so callers can thread it through');
  assertEq(result.addedKgRange, [-10, -10], 'both bounds are harder than -10kg and must clamp to it');
});

test('[KG-B11a] prescribeLoadKg clamps only the bound that is harder than benchmark, leaves the easier bound untouched', () => {
  // 90–110% of a bw70/-10kg athlete's 60kg total: lo = 0.9×60−70 = -16kg
  // (easier than -10kg already, left alone); hi = 1.1×60−70 = -4kg (harder,
  // must clamp to -10kg).
  const exercise = { kind: 'hangboard', loadPctRange: [0.9, 1.1] };
  const benchmarks = { maxHang20mm: -10, bodyweight: 70 };
  const result = Loads.prescribeLoadKg(exercise, benchmarks);
  assertEq(result.addedKgRange, [-16, -10], 'harder bound (-4) clamps to -10; easier bound (-16) is unaffected');
});

test('[KG-B11a] resolveEffective clamps a previousActualKg-progression path that would otherwise land harder than the negative benchmark', () => {
  // previousActualKg is already at the tested max (-10kg), so any upward lever
  // walks past it: a Push day takes 5% of the help away (-9.5kg — harder), and
  // the +5% session cap allows exactly that much. Only the clamp stops it.
  // (This path is driven entirely by previousActualKg, not the range, so it's
  // unaffected by which loadPctRange/convention is in effect — bodyweight is
  // still required for prescribeLoadKg to resolve at all under ADR-0013.)
  //
  // IB-084: this case used to reach the clamp through a 60-day LAYOFF, because
  // decay ×0.85 shrank -10 to -8.5 — harder after time off. That was the defect
  // ADR-0021 fixes; the layoff now lands easier and is pinned below.
  const exercise = { kind: 'hangboard', loadPctRange: [0.55, 0.70], rpeRange: [8, 9] };
  const benchmarks = { maxHang20mm: -10, bodyweight: 70 };
  const res = Loads.resolveEffective({
    exercise, previousActualKg: -10, previousAvgRpe: 8.5, daysSincePrevious: 5, readinessMultiplier: 1.05, benchmarks
  });
  assertEq(res.suggestedKg, -10, 'progression math must never suggest a load harder than the tested -10kg max');
  assert(res.reason.some(r => /^clamped to your max, [\d.]+kg of assistance$/.test(r)),
    `reason trail must record the clamp engaging, got: ${JSON.stringify(res.reason)}`);

  const layoff = Loads.resolveEffective({
    exercise, previousActualKg: -10, previousAvgRpe: 8.5, daysSincePrevious: 60, benchmarks
  });
  assertEq(layoff.suggestedKg, -11.5, '60 days off from the tested max must come back with MORE help, not be held at the max');
  assert(!layoff.reason.some(r => /clamped to your max/.test(r)), 'a move to more assistance has nothing to clamp');
});

test('[KG-B11a] clamp holds across real program.js phase tables (Base intro, Build, Peak, taper) for a negative benchmark', () => {
  // Every HANGBOARD/BASE_MAX_INTRO loadPctRange in program.js is entirely < 1
  // (e.g. Build's [0.80, 0.90]), so against a negative baseMax every one of
  // these real, program-built sessions must fully clamp to the benchmark.
  const benchmarks = { maxHang20mm: -10, bodyweight: 70 };
  const fixtures = [
    ['2026-05-04', 'hybrid'],          // wk1 Mon, base intro hangboard
    ['2026-06-15', 'boulder'],         // wk7 Mon, build max-weight 10s hangboard
    ['2026-07-06', 'boulder'],         // wk10 Mon, peak 7-53 protocol hangboard
    ['2026-07-20', 'boulder', 'comp'], // wk12 Mon (comp taper), near-max taper hangboard
  ];
  let checked = 0;
  for (const [iso, focus, peakType] of fixtures) {
    const ctx = Program.resolveDate(iso, '2026-05-04', 12, peakType);
    const sess = Program.prescribeForContext(ctx, focus);
    for (const ex of (sess.exercises || [])) {
      if (ex.kind !== 'hangboard' || !ex.loadPctRange) continue;
      const base = Loads.prescribeLoadKg(ex, benchmarks);
      assert(base, `${iso}/${focus}: expected prescribeLoadKg to resolve for "${ex.name}"`);
      assert(base.addedKgRange[0] <= -10 + 1e-9 && base.addedKgRange[1] <= -10 + 1e-9,
        `${iso}/${focus}: "${ex.name}" range ${JSON.stringify(base.addedKgRange)} must never exceed -10kg benchmark`);
      const resolved = Loads.resolveEffective({ exercise: ex, previousActualKg: null, benchmarks });
      assert(resolved.suggestedKg <= -10 + 1e-9,
        `${iso}/${focus}: "${ex.name}" suggestedKg ${resolved.suggestedKg} must never exceed -10kg benchmark`);
      checked++;
    }
  }
  assert(checked >= 3, `expected to check at least 3 real hangboard sessions across phases, got ${checked}`);
});

test('[KG-B11a] positive benchmarks are completely unaffected by the clamp, including a previousActualKg that exceeds a stale benchmark (PR)', () => {
  // ADR-0013: total-load math — bw70/+20kg athlete, totalMax=90. A realistic
  // Build-like band [0.8, 0.9] → 72–81kg total → +2…+11kg added.
  const exercise = { kind: 'hangboard', loadPctRange: [0.8, 0.9], rpeRange: [8, 9] };
  const benchmarks = { maxHang20mm: 20, bodyweight: 70 };

  const range = Loads.prescribeLoadKg(exercise, benchmarks);
  assertEq(range.addedKgRange, [2, 11], 'positive-benchmark range must be untouched by the clamp');

  // PR case: previousActualKg (25) exceeds the stale positive benchmark (20).
  // This is a legitimate upward progression, not a bug — must not be clamped.
  const pr = Loads.resolveEffective({
    exercise, previousActualKg: 25, previousAvgRpe: 8.5, daysSincePrevious: 5, benchmarks
  });
  assertEq(pr.suggestedKg, 25, 'a PR exceeding a stale positive benchmark must progress untouched');
  assert(!pr.reason.some(r => /clamped to your max/.test(r)), 'positive-benchmark path must never mention the clamp');
});

// ─── IB-084 (ADR-0021): the adjustment chain on a SIGNED load ────────────
// Added kg is signed: below zero it is assistance, so more-negative = easier.
// The chain multiplied it directly, which inverted every lever (a layoff handed
// back LESS help) and put the +5% cap on the wrong side of the previous load, so
// in-range RPE, RPE 9.8, RPE 5, Lighter and Push all returned the same -21kg.

const ASSISTED_HANG = { kind: 'hangboard', loadPctRange: [0.80, 0.85], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 3 };
const TARGETS_HIT = { previousActualSets: 2, previousActualReps: 3 };
const resolveFrom = (kg, over = {}, maxHang20mm = -10) => Loads.resolveEffective({
  exercise: ASSISTED_HANG, benchmarks: { maxHang20mm, bodyweight: 70 },
  previousActualKg: kg, previousAvgRpe: 8.5, daysSincePrevious: 7, ...over
});

test('[IB-084] REGRESSION: every lever moves an assisted load the way it means to (ADR-0021 table)', () => {
  assertEq(resolveFrom(-20).suggestedKg, -20, 'nothing to adjust → mirror the previous load');
  assertEq(resolveFrom(-20, { daysSincePrevious: 60 }).suggestedKg, -23, '60-day layoff ×0.85 → 15% MORE help (was -18: harder after time off)');
  assertEq(resolveFrom(-20, { readinessMultiplier: 0.85 }).suggestedKg, -23, 'Lighter ×0.85 → 15% more help');
  assertEq(resolveFrom(-20, { previousAvgRpe: 9.8 }).suggestedKg, -21, 'RPE too high → more help, by a full step (IB-086: 2.5% of the 50 kg held)');
  assertEq(resolveFrom(-20, TARGETS_HIT).suggestedKg, -19, 'targets hit → less help, a step that stops at the top of the −22…−19 range');
  assertEq(resolveFrom(-20, { readinessMultiplier: 1.05 }).suggestedKg, -19, 'Push ×1.05 → 5% less help');
  assertEq(resolveFrom(-20, { previousAvgRpe: 5 }).suggestedKg, -19, 'RPE too low ×1.05 → 5% less help');
});

test('[IB-084] REGRESSION: autoregulation is live on an assisted load — different inputs give different answers', () => {
  const byRpe = [9.8, 8.5, 5].map(previousAvgRpe => resolveFrom(-20, { previousAvgRpe }).suggestedKg);
  assertEq(new Set(byRpe).size, 3, `RPE too high / in range / too low must differ, got ${JSON.stringify(byRpe)}`);
  assert(byRpe[0] < byRpe[1] && byRpe[1] < byRpe[2], `a harder-feeling session must get more help, got ${JSON.stringify(byRpe)}`);
  const byReadiness = [0.85, 1.0, 1.05].map(readinessMultiplier => resolveFrom(-20, { readinessMultiplier }).suggestedKg);
  assertEq(new Set(byReadiness).size, 3, `Lighter / Normal / Push must differ, got ${JSON.stringify(byReadiness)}`);
  assert(byReadiness[0] < byReadiness[1] && byReadiness[1] < byReadiness[2], `better readiness must mean less help, got ${JSON.stringify(byReadiness)}`);
});

test('[IB-084] the +5% cap and the benchmark clamp both bound the HARDER direction on an assisted load', () => {
  // RPE-low ×1.05 stacked on Push ×1.05 would take ~10% of the help away.
  const stacked = resolveFrom(-20, { previousAvgRpe: 5, readinessMultiplier: 1.05 });
  assertEq(stacked.suggestedKg, -19, 'stacked upward levers stop at 5% less help per session');
  assert(stacked.reason.some(r => /^capped/.test(r)), 'and the trail says the cap engaged');
  assert(!resolveFrom(-20, { readinessMultiplier: 0.85 }).reason.some(r => /^capped/.test(r)), 'a move to more help is never capped');
  // The cap follows the decayed seed, as it does on a positive load.
  assertEq(resolveFrom(-20, { daysSincePrevious: 60, previousAvgRpe: 5, readinessMultiplier: 1.05 }).suggestedKg, -22,
    'layoff to -23, then at most 5% off that — not off the pre-layoff -20');
  // ADR-0021 §3: from -12 a Push stops at -11.5; from the tested max it stops there.
  assertEq(resolveFrom(-12, { readinessMultiplier: 1.05 }).suggestedKg, -11.5);
  assertEq(resolveFrom(-10, { readinessMultiplier: 1.05 }).suggestedKg, -10, 'never past the tested max');
  assertEq(resolveFrom(-10, TARGETS_HIT).suggestedKg, -10, 'an earned step cannot pass it either');
});

test('[IB-084] no input combination ever makes an assisted load harder when it means to back off', () => {
  // Property over the whole assisted seed range the Profile stepper accepts.
  for (let seed = -30; seed <= -0.5; seed += 0.5) {
    const at = over => resolveFrom(seed, over, -0.5).suggestedKg;
    const mirror = at({});
    assertEq(mirror, seed, `${seed}: with nothing to adjust the load must hold`);
    for (const backOff of [{ daysSincePrevious: 24 }, { daysSincePrevious: 60 }, { previousAvgRpe: 9.8 }, { readinessMultiplier: 0.85 },
      { daysSincePrevious: 60, previousAvgRpe: 9.8, readinessMultiplier: 0.85 }]) {
      assert(at(backOff) <= mirror, `${seed}: ${JSON.stringify(backOff)} must not reduce the help, got ${at(backOff)}`);
    }
    for (const push of [{ previousAvgRpe: 5 }, TARGETS_HIT, { readinessMultiplier: 1.05 }, { previousAvgRpe: 5, readinessMultiplier: 1.05 }]) {
      const kg = at(push);
      assert(kg >= mirror, `${seed}: ${JSON.stringify(push)} must not add help, got ${kg}`);
      const most = push === TARGETS_HIT ? seed + 0.025 * (70 + seed) : seed * 0.95; // a step (IB-086), else the +5% cap
      assert(kg <= most + 0.25 + 1e-9, `${seed}: ${JSON.stringify(push)} moved past its cap (beyond 0.5kg rounding), got ${kg}`);
    }
  }
});

// The sign that matters is the LOAD's, not the benchmark's. Under total-load
// math a light band on a small positive benchmark sits below bodyweight, so the
// onboarding defaults themselves (+10 max-hang at 70kg) give an assisted Base.
test('[IB-084] REGRESSION: a small POSITIVE benchmark still yields assisted Base loads, and they autoregulate the same way', () => {
  const benchmarks = { maxHang20mm: 10, pullup1RM: 10, bodyweight: 70 };
  const mon = Program.prescribeForContext(Program.resolveDate('2026-05-04', '2026-05-04', 12), 'boulder');
  const hang = mon.exercises.find(e => /intro/i.test(e.name));
  const pull = mon.exercises.find(e => e.kind === 'pullup');
  const at = (exercise, over = {}) => Loads.resolveEffective({ exercise, benchmarks, ...over }).suggestedKg;

  assertEq(Loads.prescribeLoadKg(hang, benchmarks).addedKgRange, [-6, -2], 'fixture: 80–85% of an 80kg total is below bodyweight');
  // First ever session: the midpoint seed is negative with no previous actual.
  assertEq(at(hang), -4);
  assertEq(at(hang, { readinessMultiplier: 0.85 }), -4.5, 'Lighter on the first session → more help (was -3.5)');
  assertEq(at(pull), -7);
  assertEq(at(pull, { readinessMultiplier: 0.85 }), -8.5, 'pull-ups run through the same chain');
  // And with history.
  assertEq(at(hang, { previousActualKg: -4, previousAvgRpe: 8.5, daysSincePrevious: 60 }), -4.5, 'layoff → more help (was -3.5)');
});

test('[IB-084] the reason trail tells an assisted athlete what actually happened', () => {
  const trail = over => resolveFrom(-20, over).reason;
  const has = (over, re) => assert(trail(over).some(r => re.test(r)), `expected ${re} in ${JSON.stringify(trail(over))}`);
  has({ previousAvgRpe: 9.8 }, /^RPE above target → −2\.5% of total load$/);
  has({ previousAvgRpe: 5 }, /^prev 20kg of assistance, auto-adj → 5% less assistance \(RPE 5\)$/);
  has(TARGETS_HIT, /^targets hit → \+2\.5% of total load, up to the top of the range$/);
  has({ daysSincePrevious: 60 }, /^layoff decay → 15% more assistance \(60 days since the last session that counts\)$/);
  has({ readinessMultiplier: 0.85 }, /^readiness ×0\.85 → 15% more assistance$/);
  has({ previousAvgRpe: 5, readinessMultiplier: 1.05 }, /^capped at 5% less assistance per session$/);
  has({}, /^prev 20kg of assistance × auto-adj 1\.000 \(RPE 8\.5\)$/);
  // A bare "+5%" describes added load; on an assisted load it is false. A share of
  // total load (IB-086) reads the same on both signs.
  for (const over of [{ previousAvgRpe: 9.8 }, { previousAvgRpe: 5, readinessMultiplier: 1.05 }, TARGETS_HIT, { daysSincePrevious: 60 }]) {
    assert(!trail(over).some(r => /\+\d/.test(r) && !/of total load/.test(r)), `no added-load wording on an assisted load, got ${JSON.stringify(trail(over))}`);
  }
  // Bodyweight alone is no assistance.
  const bare = (over, line) => assert(resolveFrom(0, over).reason.includes(line), `${line} in ${JSON.stringify(resolveFrom(0, over).reason)}`);
  bare({ previousAvgRpe: 5 }, 'prev 0kg × auto-adj 1.050 (RPE 5)');
  bare({ daysSincePrevious: 60 }, 'layoff decay ×0.85 (60 days since the last session that counts)');
});

test('[IB-084] positive control: added-weight loads and their trail are unchanged', () => {
  const layoff = resolveFrom(12, { daysSincePrevious: 60 }, 20);
  assertEq(layoff.suggestedKg, 10);
  assertEq(layoff.reason.slice(-2), ['prev 12kg × auto-adj 1.000 (RPE 8.5)', 'layoff decay ×0.85 (60 days since the last session that counts)']);
  const stacked = resolveFrom(12, { previousAvgRpe: 5, readinessMultiplier: 1.05 }, 20);
  assertEq(stacked.suggestedKg, 12.5);
  assertEq(stacked.reason.slice(-3), ['prev 12kg × auto-adj 1.050 (RPE 5)', 'readiness ×1.05', 'capped at +5% of the added kg per session']);
  assertEq(resolveFrom(0, { daysSincePrevious: 60, readinessMultiplier: 0.85 }, 20).suggestedKg, 0, 'bodyweight exactly: nothing to scale either way');
});

// ─── IB-086 (ADR-0023): one step is 2.5% of the load HELD ─────────────────
// It was 2.5% of the added kilos: 0.3 kg at +12 kg, which is 0.4% of the 82 kg a
// 70 kg athlete is holding. Under 10 kg added, rounding to 0.5 kg left nothing of it.

// A range wide enough that its top never decides, except where a case says so.
const STEP_HANG = { kind: 'hangboard', loadPctRange: [0.5, 0.99], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
const stepFrom = (kg, over = {}) => Loads.resolveEffective({
  exercise: STEP_HANG, benchmarks: { maxHang20mm: 60, bodyweight: 70 }, previousActualKg: kg, previousAvgRpe: 8.5,
  previousActualSets: 2, previousActualReps: 4, daysSincePrevious: 7, ...over
});
const TOO_HARD = { previousAvgRpe: 9.5 }, TOO_EASY = { previousAvgRpe: 7 }, MISSED_A_SET = { previousActualSets: 1 };
// The Build hang of an athlete with a +20 kg max: 8.5–13 kg.
const buildFrom = (kg, over = {}) => stepFrom(kg, { exercise: { ...STEP_HANG, loadPctRange: [0.87, 0.92] }, benchmarks: { maxHang20mm: 20, bodyweight: 70 }, ...over });
const eachLoad = check => { for (let kg = -20; kg <= 40; kg += 0.5) check(kg); };

test('[IB-086] REGRESSION: an on-target week adds 2.5% of bodyweight plus added kg, whatever the load', () => {
  assertEq(stepFrom(12).suggestedKg, 14, '82 kg held → +2.05 kg (was +0.5)');
  assertEq(stepFrom(5).suggestedKg, 7, '75 kg held → +1.9 kg (was stuck at 5)');
  assertEq(stepFrom(0).suggestedKg, 2, 'bodyweight only → +1.75 kg (was stuck at 0)');
  assertEq(stepFrom(-10).suggestedKg, -8.5, 'assisted, 60 kg held → 1.5 kg less help');
  for (const bodyweight of [50, 70, 90]) eachLoad(kg => {
    const moved = stepFrom(kg, { benchmarks: { maxHang20mm: 60, bodyweight } }).suggestedKg - kg;
    assert(Math.abs(moved - 0.025 * (bodyweight + kg)) <= 0.25 + 1e-9, `${bodyweight} kg + ${kg} kg: moved ${moved}, not 2.5% of the total (beyond 0.5kg rounding)`);
  });
  const pullup = stepFrom(15, { exercise: { ...STEP_HANG, kind: 'pullup' }, benchmarks: { pullup1RM: 60, bodyweight: 70 } });
  assertEq(pullup.suggestedKg, 17, 'pull-ups take the same step');
});

test('[IB-086] steps climb to the top of the range and stop there', () => {
  const weeks = [8.5];
  for (let i = 0; i < 52; i++) weeks.push(buildFrom(weeks[i]).suggestedKg);
  assertEq(weeks.slice(0, 5), [8.5, 10.5, 12.5, 13, 13], 'a year of on-target weeks, starting at the bottom of 8.5–13');
  assertEq(weeks[52], 13, 'and it never passes the top');
  assertEq(buildFrom(16).suggestedKg, 16, 'a load already above the range is neither raised nor lowered');
  assertEq(buildFrom(16, TOO_EASY).suggestedKg, 17, 'an easy RPE up there still gets its ×1.05');

  const says = (r, line) => assert(r.reason.includes(line), `expected "${line}" in ${JSON.stringify(r.reason)}`);
  says(buildFrom(12), 'targets hit → +2.5% of total load, up to the top of the range');
  for (const kg of [13, 16]) says(buildFrom(kg), 'targets hit, but no step goes above this phase\'s range');

  // Easy at the top: the ×1.05 is all that is left, and on a light load it rounds to
  // nothing (Base with a +10 kg max tops out at −2 kg). The trail names the real cause.
  const outOfDate = r => r.reason.some(l => /saved max may be out of date/.test(l));
  const light = stepFrom(-2, { ...TOO_EASY, exercise: { ...STEP_HANG, loadPctRange: [0.80, 0.85] }, benchmarks: { maxHang20mm: 10, bodyweight: 70 } });
  assertEq([light.range[1], light.suggestedKg], [-2, -2], 'fixture: at the top of a light range an easy week adds nothing');
  assert(outOfDate(light) && outOfDate(buildFrom(13, TOO_EASY)), `an easy week at the top points at the max, got ${JSON.stringify(light.reason)}`);
  assert(!outOfDate(buildFrom(12, TOO_EASY)) && !outOfDate(buildFrom(13)), 'but not while the load can still rise, nor when the effort was on target');
  assertEq(buildFrom(16, TOO_EASY).reason.filter(l => /saved max/.test(l)).length, 1, 'above the range it is said once');
  for (const sore of [{ holdProgression: 'pain-red' }, { holdProgression: 'unanswered' }]) assert(!outOfDate(buildFrom(13, { ...TOO_EASY, ...sore })), 'and a sore finger is no reason to test it, also without an answer today (IB-194)');
  // With a lot of help the 5% is more than a step, all through the range and below it (IB-123).
  const helped = kg => stepFrom(kg, { ...TOO_EASY, exercise: { ...STEP_HANG, loadPctRange: [0.80, 0.85] }, benchmarks: { maxHang20mm: -14, bodyweight: 64 } });
  assertEq(helped(-26).range, [-24, -21.5], 'fixture');
  assert(!outOfDate(helped(-26)) && helped(-26).suggestedKg > -26, `below the range: ${JSON.stringify(helped(-26).reason)}`);
  assert(outOfDate(helped(-21.5)), 'at the top it is said here too');
  // A max test is what a finger-tweak return exists to prevent.
  const inReturn = { tweakCeiling: { pct: 0.92, kg: 13 } };
  for (const last of [{}, TOO_EASY]) assert(!buildFrom(13, { ...last, ...inReturn }).reason.some(l => /\bmax\b(?!imum)/.test(l.replace(/total max/g, ''))), 'no talk of a max test during a return');
});

test('[IB-086] a week at the very top of the RPE target repeats the load', () => {
  // A step costs most of an RPE point. From the top it would land above the target, be
  // taken back, and come round again: 4.5, 6.5 (too hard), 4.5, 4.5, 6.5 (too hard).
  assertEq([8, 8.5, 9, 9.5].map(previousAvgRpe => stepFrom(12, { previousAvgRpe }).suggestedKg), [14, 14, 12, 10], 'target 8–9: step, step, same again, back off');
  assertEq(stepFrom(12, { previousAvgRpe: 9 }).reason[1], 'targets hit, but at the top of the RPE target — same load again');
  assertEq(stepFrom(12, { previousAvgRpe: 9, readinessMultiplier: 1.05 }).suggestedKg, 12.5, 'a Push still adds its 5% of the added kg');
});

test('[IB-086] the easier a week felt, the more the next one adds', () => {
  eachLoad(kg => {
    const [easy, onTarget, missed, hard] = [TOO_EASY, {}, MISSED_A_SET, TOO_HARD].map(o => stepFrom(kg, o).suggestedKg);
    assert(easy >= onTarget, `${kg}: too easy adds up to ${easy}, less than on target (${onTarget})`);
    assert(onTarget > missed, `${kg}: hitting every target must beat missing a set (${onTarget} vs ${missed})`);
    assertEq(missed, kg, `${kg}: an on-target RPE with a missed set repeats the load`);
    assert(hard < missed, `${kg}: too hard must lower the load, got ${hard}`);
  });
  assertEq(stepFrom(12, { ...TOO_EASY, ...MISSED_A_SET }).suggestedKg, 12.5, 'too easy but a set short: still only the ×1.05');
  assertEq(stepFrom(12, { previousAvgRpe: null }).suggestedKg, 12, 'every set done but no effort logged: repeat the load');
});

test('[IB-086] a step that turns out too hard is taken back in full the next week', () => {
  eachLoad(kg => {
    const up = stepFrom(kg).suggestedKg;
    const back = stepFrom(up, TOO_HARD).suggestedKg;
    assert(back <= kg, `${kg} stepped to ${up}, then only came back to ${back}`);
  });
  assertEq(stepFrom(5, TOO_HARD).suggestedKg, 3, 'and at light loads the back-off is real (×0.95 of 5 kg rounded to 5)');
  assertEq(stepFrom(-30, TOO_HARD).suggestedKg, -31.5, 'with a lot of help, 5% more help is the bigger back-off, so it stays');
});

test('[IB-086] a break holds the step, so it cannot refund the layoff cut', () => {
  assertEq(stepFrom(12, { daysSincePrevious: 60 }).suggestedKg, 10, '12 × 0.85 = 10.2; a step on top would suggest 12 again');
  assertEq(stepFrom(12, { daysSincePrevious: 14 }).suggestedKg, 12, 'one missed week repeats the load');
  assertEq(stepFrom(12, { daysSincePrevious: 10 }).suggestedKg, 14, 'inside the 10-day grace window the step is earned as usual');
  for (const daysSincePrevious of [11, 14, 21, 60, 200]) eachLoad(kg => {
    const back = stepFrom(kg, { daysSincePrevious });
    assert(back.suggestedKg <= kg, `${kg} after ${daysSincePrevious} days off came back heavier: ${back.suggestedKg}`);
    assert(back.reason.some(r => /no load logged in over 10 days — progression held/.test(r)), `the trail must say why, got ${JSON.stringify(back.reason)}`);
  });
  assertEq(buildFrom(13, { ...TOO_HARD, daysSincePrevious: 60 }).suggestedKg, 9, 'too hard, then a break: both cuts count (13 × 0.85 = 11, less a step), not just the bigger');
});

test('[IB-086] after a break, steps lead back to the load from before it, and only then past it', () => {
  // Same session every time, on target every time. `off`: days away after the first one.
  const loadsAfter = (off, first, back = null) => {
    const log = kg => ({ sessionId: 's', exercises: [{ actual: { kg, rpe: 8.5, sets: 2, reps: 4 } }] });
    const days = [['2026-01-05', log(first)]], out = [];
    for (let i = 0; i < 4; i++) {
      const dateISO = addIsoDays('2026-01-05', off + 7 * i);
      const r = Loads.resolveForDay({ exercise: { ...STEP_HANG, loadPctRange: [0.80, 0.85] }, exerciseIndex: 0, sessionId: 's', dateISO, days, benchmarks: { maxHang20mm: 20, bodyweight: 70 } });
      out.push({ kg: r.suggestedKg, why: r.reason });
      days.push([dateISO, log(i === 0 && back != null ? back : r.suggestedKg)]);
    }
    return out;
  };
  const kgs = (...a) => loadsAfter(...a).map(x => x.kg);
  assertEq(kgs(56, 4.5), [4, 4.5, 6.5, 6.5], 'eight weeks off: a plain step would make the second session back 6 kg, heavier than before the break');
  assertEq(kgs(14, 4.5), [4.5, 6.5, 6.5, 6.5], 'one missed week costs one repeat, not two');
  assertEq(kgs(7, 4.5, 4), [6.5, 6, 6.5, 6.5], 'no break: a lighter week is followed by a plain step, past the load before it');
  assertEq(kgs(56, 4.5, 5), [4, 6.5, 6.5, 6.5], 'the athlete went past the old load on day one, so it no longer limits anything');
  assertEq(kgs(56, 7), [6, 6.5, 6.5, 6.5], 'the top of the range still comes first');
  assert(loadsAfter(56, 4.5)[1].why.includes('targets hit → +2.5% of total load, up to the load before your break'), 'the trail names the limit');
  assert(loadsAfter(56, 4.5)[2].why.includes('targets hit → +2.5% of total load'), 'and stops naming it once it is passed');
});

// Weighted pull-ups, one session a week, range 39–45.5 kg. Each is logged as `facts` say, or on target.
const pullWeeks = (days, first, ...facts) => facts.map((fact, i) => {
  const dateISO = addIsoDays(first, 7 * i), { holdProgression = false, ticked, push, ...actual } = fact;
  const r = Loads.resolveForDay({ exercise: { ...STEP_HANG, kind: 'pullup', loadPctRange: [0.84, 0.89] }, exerciseIndex: 0, sessionId: 's', dateISO, days: Object.entries(days).sort(), benchmarks: { pullup1RM: 60, bodyweight: 70 }, holdProgression, readinessMultiplier: push ? 1.05 : 1 });
  days[dateISO] = ticked ? { sessionId: 's', status: 'completed', exercises: [{ kind: 'pullup', suggestedKg: r.suggestedKg, actual: {} }] } : pulled(r.suggestedKg, actual);
  return ticked === 'why' ? r.reason : r.suggestedKg;
});
const pulled = (kg, actual) => ({ sessionId: 's', exercises: [{ kind: 'pullup', actual: { kg, rpe: 8.5, sets: 2, reps: 4, ...actual } }] });

test('[IB-256] after a break no step goes past the load from before it, until a session has repeated that load', () => {
  const OLD = '2026-02-16', BACK = '2026-03-16', all = {}, back = (...facts) => pullWeeks({ [OLD]: pulled(42.5) }, BACK, ...facts);
  assertEq(back(all, all, all, all), [39, 41.5, 42.5, 45.5], 'four weeks off cost more than one step (the third was 44.5)');
  assertEq(back({ sets: 1 }, all, all, all), [39, 39, 41.5, 42.5], 'not every set on the first day back');
  assertEq(back({ rpe: 9 }, all, all, all), [39, 39, 41.5, 42.5], 'at the top of the effort target');
  assertEq(back(all, { holdProgression: 'deload' }, all, all, all), [39, 39, 41.5, 42.5, 45.5], 'a recovery week in between');
  assertEq(back({ rpe: 9.5 }, all, all, all), [39, 36.5, 39, 41.5], 'too hard: a step back');
  assertEq(back({ kg: 42.5, sets: 1 }, all), [39, 42.5], 'the old load again on the first day');
  assertEq(back({ kg: 42.5 }, all), [39, 45.5], 'on target');

  // Away twice: to the load from before the second break, then to the one from before the first.
  const twice = { [OLD]: pulled(42.5), [BACK]: pulled(39) };
  assertEq(pullWeeks(twice, '2026-04-13', all, all, all, all, all), [36, 38.5, 39, 41.5, 42.5]);
});

test('[IB-256] on the way back neither a Push nor an easy session goes past the load from before the break', () => {
  const back = (kg, ...facts) => pullWeeks({ '2026-03-02': pulled(kg) }, '2026-03-16', ...facts), all = {};
  assertEq(back(42.5, { sets: 1 }, { push: true }, all), [42, 42.5, 45.5], 'a Push on the second day back (was 44)');
  assertEq(back(42.5, { rpe: 7 }, all, all), [42, 42.5, 45.5], 'an easy first day back (was 44)');
  assertEq(back(42.5, { rpe: 7 }, { ticked: 'why', push: true })[1].slice(-2), ['readiness ×1.05', 'capped at 42.5kg, the load before your break']);
  assertEq(back(42.5, all, { sets: 1 }, { push: true }), [42, 42.5, 44.5], 'once a session has repeated it, a Push counts as usual');
});

test('[IB-256] a load that is no half kilo is repeated by the one that the page can show', () => {
  const back = kg => pullWeeks({ '2026-03-02': pulled(kg) }, '2026-03-16', {}, {}, {});
  assertEq([42.2, 42.3].map(back), [[41.5, 42, 45], [41.5, 42.5, 45.5]], '42.2 stopped at 42 for the rest of the phase');
});

test('[IB-256] sessions that were only marked completed lead back the same way', () => {
  const OLD = '2026-02-16', BACK = '2026-03-16', all = {}, tick = { ticked: true };
  assertEq(pullWeeks({ [OLD]: pulled(42.5) }, BACK, tick, tick, tick, tick), [39, 41.5, 42.5, 45.5], 'the first days back');
  assertEq(pullWeeks({ [OLD]: pulled(42.5) }, BACK, tick, all, all), [39, 41.5, 42.5]);
  // Two weeks off are less than a step.
  const short = { '2026-03-02': pulled(42.5) }, why = pullWeeks({ ...short, [BACK]: { sessionId: 's', status: 'completed', exercises: [{ kind: 'pullup', suggestedKg: 42, actual: {} }] } }, '2026-03-23', { ticked: 'why' })[0];
  assertEq(pullWeeks(short, BACK, tick, all, all), [42, 42.5, 45.5]);
  assertEq(why.at(-1), 'capped at 42.5kg, the load before your break');
  // A max tested since then starts the loads anew, whatever a page showed before it.
  const tested = Loads.resolveForDay({ exercise: { ...STEP_HANG, kind: 'pullup', loadPctRange: [0.84, 0.89] }, exerciseIndex: 0, sessionId: 's', dateISO: '2026-03-23', benchmarks: { pullup1RM: 60, bodyweight: 70, history: [{ date: '2026-03-14', pullup1RM: 60 }] },
    days: [['2026-02-16', { sessionId: 's', status: 'completed', exercises: [{ kind: 'pullup', suggestedKg: 42.5, actual: {} }] }], [BACK, pulled(41)]] });
  assertEq([tested.suggestedKg, tested.reason.some(line => /break/.test(line))], [44, false]);
  // The last session before the break was the ticked one.
  assertEq(pullWeeks({ '2026-02-09': pulled(40), [OLD]: { sessionId: 's', status: 'completed', exercises: [{ kind: 'pullup', suggestedKg: 42.5, actual: {} }] } }, BACK, all, all, all, all), [37, 39.5, 42, 42.5]);
});

test('[IB-257] on the first day back after a break a Push adds nothing, or it would take back the cut', () => {
  const push = { readinessMultiplier: 1.05 };
  for (const daysSincePrevious of [11, 14, 21, 60]) eachLoad(kg => {
    const [usual, pushed] = [{}, push].map(over => stepFrom(kg, { ...over, daysSincePrevious }));
    assertEq(pushed.suggestedKg, usual.suggestedKg, `${kg} kg after ${daysSincePrevious} days`);
    assert(pushed.reason.includes('readiness Push held — ×1.05 not applied (ADR-0019)'), JSON.stringify(pushed.reason));
  });
  const fromMax = over => buildFrom(null, { ...push, previousActualSets: null, previousActualReps: null, previousAvgRpe: null, ...over }).suggestedKg;
  assertEq([7, 28].map(daysSincePrevious => fromMax({ daysSincePrevious })), [11.5, 10], 'the same where the load comes from the max alone');
  assertEq(stepFrom(12, { ...push, ...MISSED_A_SET, daysSincePrevious: 10 }).suggestedKg, 12.5, 'inside the 10 days it counts as usual');
});

test('[IB-086] REGRESSION: a Monday that was opened but not logged does not wipe the last load', () => {
  const log = actual => ({ sessionId: 's', exercises: [{ actual }] });
  const next = days => Loads.resolveForDay({ exercise: { ...STEP_HANG, loadPctRange: [0.87, 0.92] }, exerciseIndex: 0, sessionId: 's', dateISO: '2026-06-22', days, benchmarks: { maxHang20mm: 20, bodyweight: 70 } }).suggestedKg;
  const tooHard = ['2026-06-08', log({ kg: 9, rpe: 9.5, sets: 2, reps: 4 })];
  assertEq(next([tooHard]), 7, 'fixture: two weeks after a hard 9 kg');
  for (const unlogged of [{}, { rpe: 8 }, undefined]) assertEq(next([tooHard, ['2026-06-15', log(unlogged)]]), 7, `the Monday between has no load (${JSON.stringify(unlogged)}), so it changes nothing (was 11)`);
  assertEq(next([['2026-06-15', log({})]]), 11, 'with no load anywhere, start mid-range as before');
});

test('[IB-102] an effort that is none, like the 85 an older version stored for 8.5, moves no load and warns of nothing', () => {
  const log = rpe => [['2026-06-08', { sessionId: 's', exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 9, sets: 2, reps: 4, ...rpe } }] }], ['2026-06-15', { sessionId: 's', exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 9, sets: 2, reps: 4, ...rpe } }] }]];
  const next = days => Loads.resolveForDay({ exercise: { ...STEP_HANG, loadPctRange: [0.87, 0.92] }, exerciseIndex: 0, sessionId: 's', dateISO: '2026-06-22', days, benchmarks: { maxHang20mm: 20, bodyweight: 70 } });
  const drift = days => Monitoring.rpeDriftSignal(days, '2026-06-22');
  assert(next(log({ rpe: 9.5 })).suggestedKg < next(log({})).suggestedKg && drift(log({ rpe: 9.5 })), 'fixture: too hard');
  for (const rpe of [85, 0, 95]) assertEq([next(log({ rpe })), drift(log({ rpe }))], [next(log({})), null], `RPE ${rpe}`);
});

test('[IB-086] a Lighter check-in holds the step, so the day really is lighter', () => {
  const LIGHTER = { readinessMultiplier: 0.85 };
  assertEq(stepFrom(12, LIGHTER).suggestedKg, 10, '12 × 0.85 = 10.2; a step on top would suggest 12 again');
  eachLoad(kg => {
    for (const last of [{}, TOO_EASY]) assert(stepFrom(kg, { ...last, ...LIGHTER }).suggestedKg <= kg, `${kg}: a Lighter day went up`);
  });
  const held = r => r.reason.some(l => /Lighter check-in — progression held/.test(l));
  assert(held(stepFrom(12, LIGHTER)), 'the trail says the step was held');
  assert(!held(stepFrom(12, { ...LIGHTER, ...MISSED_A_SET })), 'but not when no step was earned');
});

test('[IB-086] a Push never stacks on a step', () => {
  const PUSH = { readinessMultiplier: 1.05 };
  eachLoad(kg => assertEq(stepFrom(kg, PUSH).suggestedKg, stepFrom(kg).suggestedKg, `${kg}: one step is the most a day may add`));
  assertEq(stepFrom(12, PUSH).reason.slice(-2), ['readiness ×1.05', 'capped at one step per session']);
  assertEq(stepFrom(12, { ...PUSH, ...MISSED_A_SET }).suggestedKg, 12.5, 'with no step earned, a Push still adds its 5% of the added kg');
  // Just under the top of a 17–22 kg range the step is cut short, and the Push still counts.
  const nearTop = [21.5, 22].map(kg => buildFrom(kg, { benchmarks: { maxHang20mm: 30, bodyweight: 70 }, ...PUSH }).suggestedKg);
  assertEq(nearTop, [22.5, 23], 'a Push must not be worth less just below the top than at it');
});

test('[IB-086] the trail names the step, its unit and nothing that did not happen', () => {
  const trail = over => stepFrom(12, over).reason.slice(1); // [0] is the range note
  assertEq(trail(), ['targets hit → +2.5% of total load', 'prev 12kg (RPE 8.5)']);
  assertEq(trail(TOO_EASY), ['targets hit → +2.5% of total load', 'prev 12kg (RPE 7)']);
  assertEq(trail(TOO_HARD), ['RPE above target → −2.5% of total load', 'prev 12kg (RPE 9.5)']);
  assertEq(trail(MISSED_A_SET), ['prev 12kg × auto-adj 1.000 (RPE 8.5)']);
});

// ─── KG-B13: single-layer taper volume cut + pluralization ───────────────
// Taper templates now author full pre-cut volume; applyTaperVolume's ×0.6 is
// the ONLY reduction, landing at what each template's own text argues for.
// Fixture: 12-wk comp cycle anchored 2026-05-04 (Mon); base wks1–6, build
// wks7–9, peak wks10–11, taper wk12 (verified above under Coach-review §8).

test('[KG-B13] Monday taper pull-ups land at 2×2 after one cut (was shipping as 1×2)', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'hybrid' };
  const ctx = Program.resolveDate('2026-07-20', '2026-05-04', 12);
  assertEq(ctx.phase, 'taper', 'fixture: wk12 Mon must be the taper week');
  const mon = Program.build(plan, '2026-07-20');
  const pullup = mon.exercises.find(e => e.kind === 'pullup');
  assertEq(pullup.prescribedSets, 2, 'floor(4 × 0.6) = 2, not double-cut to 1');
  assertEq(pullup.prescribedReps, 2);
});

test('[KG-B13] Thursday taper project goes land at 2+ (was shipping as 1)', () => {
  // peakType: 'trip' — KG-A13 forks comp taper-Thursdays onto a different
  // (comp-format) template; 'trip'/'project' keep this original template.
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'trip' }, focus: 'sport' };
  const ctx = Program.resolveDate('2026-07-23', '2026-05-04', 12, 'trip');
  assertEq(ctx.phase, 'taper');
  const thu = Program.build(plan, '2026-07-23');
  assertEq(thu.sessionId, 'thu-projects');
  assertEq(thu.exercises[0].prescribedTarget, { value: 2, unit: 'goes' }, 'floor(4 × 0.6) = 2 goes, matching "2–3 quality goes"');
  assertEq(thu.exercises[0].originalTarget, { value: 4, unit: 'goes' });
});

test('[KG-B13] Thursday taper flash-grade boulders land at 8 problems (within the stated 6–10)', () => {
  // peakType: 'trip' — see note above; comp peaks get KG-A13's comp-format touch instead.
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'trip' }, focus: 'boulder' };
  const thu = Program.build(plan, '2026-07-23');
  assertEq(thu.sessionId, 'thu-flash');
  assertEq(thu.exercises[0].prescribedTarget, { value: 8, unit: 'problems' }, 'floor(14 × 0.6) = 8, within "6–10 problems"');
});

test('[KG-B13] Saturday taper sessions (2-week trip/project taper) land within their own stated ranges', () => {
  const base = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'trip' } };
  const satCtx = Program.resolveDate('2026-07-18', '2026-05-04', 12, 'trip');
  assertEq(satCtx.phase, 'taper', 'fixture: wk11 Sat is the first (non-final) taper week under a 2-wk trip taper');

  const boulderSat = Program.build({ ...base, focus: 'boulder' }, '2026-07-18');
  assertEq(boulderSat.sessionId, 'sat-volume-down');
  assertEq(boulderSat.exercises[0].prescribedTarget, { value: 50, unit: 'min' }, 'round(80 × 0.6 / 5) × 5 = 50, within "45–60 min"');

  const sportSat = Program.build({ ...base, focus: 'sport' }, '2026-07-18');
  assertEq(sportSat.sessionId, 'sat-route-mileage');
  assertEq(sportSat.exercises[0].prescribedTarget, { value: 8, unit: 'routes' }, 'floor(14 × 0.6) = 8, within "6–10 routes"');
});

test('[KG-B13] non-taper phases are unaffected by the template volume changes', () => {
  const plan = { settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' }, focus: 'hybrid' };
  const buildMon = Program.build(plan, '2026-06-15'); // Build Mon
  assertEq(buildMon.phase, 'build');
  const buildPullup = buildMon.exercises.find(e => e.kind === 'pullup');
  assertEq(buildPullup.prescribedSets, 5, 'Build pull-ups still 5 sets, untouched by the taper fix');
});

test('[KG-B13] pluralization: a singular target renders "1 go", not "1 goes"', () => {
  assertEq(unitLabel(1, 'goes'), 'go');
  assertEq(unitLabel(2, 'goes'), 'goes');
  assertEq(unitLabel(1, 'problems'), 'problem');
  assertEq(unitLabel(3, 'problems'), 'problems');
  assertEq(unitLabel(1, 'min'), 'min');
  assertEq(unitLabel(5, 'min'), 'min');
});

test('[KG-B13] REGRESSION: Today tab renders a singular cut target grammatically ("1 ladder", not "1 ladders")', () => {
  // A 24-wk comp cycle double-blocks, giving Build a deload week (wk21) — its
  // Monday campus-ladders exercise (boulder focus, prescribedTarget 3 ladders)
  // cuts to floor(3 × 0.6) = 1, a naturally-occurring singular target.
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 24, peakType: 'comp' });
  Storage.updatePlan(plan.id, { focus: 'boulder' });
  setSelectedDate('2026-09-21'); // wk21 Mon, Build deload
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    assert(!/\b1 ladders\b/.test(root.textContent), `must not render "1 ladders", got page text: "${root.textContent.slice(0, 500)}"`);
    assert(/\b1 ladder\b/.test(root.textContent), `expected "1 ladder" (singular) on the page, got: "${root.textContent.slice(0, 500)}"`);
  } finally { root.remove(); }
});
