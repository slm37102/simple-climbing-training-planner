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
  assertEq(layoff.suggestedKg, -16, '60 days off from the tested max must come back with MORE help, not be held at the max');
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
  assertEq(resolveFrom(-20, { daysSincePrevious: 60 }).suggestedKg, -25, '60 days off → 10% of the 50 kg held as MORE help (was -18: harder after time off)');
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
  // The cap follows the load after the break's cut, as it does on a positive load.
  assertEq(resolveFrom(-20, { daysSincePrevious: 60, previousAvgRpe: 5, readinessMultiplier: 1.05 }).suggestedKg, -23.5,
    'the break makes it -25, then at most 5% off that — not off the -20 from before');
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
  assertEq(at(hang, { readinessMultiplier: 0.85 }), -5.5, 'Lighter on the first session → more help, a whole step (ADR-0031)');
  assertEq(at(pull), -7);
  assertEq(at(pull, { readinessMultiplier: 0.85 }), -9, 'pull-ups run through the same chain');
  // And with history.
  assertEq(at(hang, { previousActualKg: -4, previousAvgRpe: 8.5, daysSincePrevious: 60 }), -10.5, 'a break → more help (was -3.5)');
});

test('[IB-084] the reason trail tells an assisted athlete what actually happened', () => {
  const trail = over => resolveFrom(-20, over).reason;
  const has = (over, re) => assert(trail(over).some(r => re.test(r)), `expected ${re} in ${JSON.stringify(trail(over))}`);
  has({ previousAvgRpe: 9.8 }, /^RPE above target → −2\.5% of total load$/);
  has({ previousAvgRpe: 5 }, /^prev 20kg of assistance, auto-adj → 5% less assistance \(RPE 5\)$/);
  has(TARGETS_HIT, /^targets hit → \+2\.5% of total load, up to the top of the range$/);
  has({ daysSincePrevious: 60 }, /^60 days without this lift → −10% of total load \(ADR-0031\)$/);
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
});

test('[IB-084] positive control: added-weight loads and their trail are unchanged', () => {
  const layoff = resolveFrom(12, { daysSincePrevious: 60 }, 20);
  assertEq(layoff.suggestedKg, 4);
  assertEq(layoff.reason.slice(-2), ['prev 12kg × auto-adj 1.000 (RPE 8.5)', '60 days without this lift → −10% of total load (ADR-0031)']);
  const stacked = resolveFrom(12, { previousAvgRpe: 5, readinessMultiplier: 1.05 }, 20);
  assertEq(stacked.suggestedKg, 12.5);
  assertEq(stacked.reason.slice(-3), ['prev 12kg × auto-adj 1.050 (RPE 5)', 'readiness ×1.05', 'capped at +5% of the added kg per session']);
  assertEq(resolveFrom(0, { daysSincePrevious: 60, readinessMultiplier: 0.85 }, 20).suggestedKg, -8.5, 'bodyweight exactly: both cuts count (they used to take nothing)');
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

test('[IB-086] a break holds the step, so it cannot refund the cut', () => {
  assertEq(stepFrom(12, { daysSincePrevious: 60 }).suggestedKg, 4, '12 kg less 10% of the 82 kg held, and no step on top');
  assertEq(stepFrom(12, { daysSincePrevious: 14 }).suggestedKg, 12, 'one missed week repeats the load');
  assertEq(stepFrom(12, { daysSincePrevious: 10 }).suggestedKg, 14, 'inside the 10-day grace window the step is earned as usual');
  for (const daysSincePrevious of [11, 14, 21, 60, 200]) eachLoad(kg => {
    const back = stepFrom(kg, { daysSincePrevious });
    assert(back.suggestedKg <= kg, `${kg} after ${daysSincePrevious} days off came back heavier: ${back.suggestedKg}`);
    assert(back.reason.some(r => /over 10 days since the last session that counts — progression held/.test(r)), `the trail must say why, got ${JSON.stringify(back.reason)}`);
  });
  assertEq(buildFrom(13, { ...TOO_HARD, daysSincePrevious: 60 }).suggestedKg, 3, 'too hard, then a break: both cuts count (four steps and one more), not just the bigger');
});

test('[ADR-0031] after a break the loads come back one step a week', () => {
  // Same session every time, on target every time. `off`: days away after the first one.
  const loadsAfter = (off, first, back = null) => {
    const log = kg => ({ sessionId: 's', exercises: [{ kind: 'hangboard', actual: { kg, rpe: 8.5, sets: 2, reps: 4 } }] });
    const days = [['2026-01-05', log(first)]], out = [];
    for (let i = 0; i < 6; i++) {
      const dateISO = addIsoDays('2026-01-05', off + 7 * i);
      const r = Loads.resolveForDay({ exercise: { ...STEP_HANG, loadPctRange: [0.80, 0.85] }, exerciseIndex: 0, sessionId: 's', dateISO, days, benchmarks: { maxHang20mm: 20, bodyweight: 70 } });
      out.push({ kg: r.suggestedKg, why: r.reason });
      days.push([dateISO, log(i === 0 && back != null ? back : r.suggestedKg)]);
    }
    return out;
  };
  const kgs = (...a) => loadsAfter(...a).map(x => x.kg);
  assertEq(kgs(14, 4.5), [4.5, 6.5, 6.5, 6.5, 6.5, 6.5], 'one missed week costs one repeat');
  assertEq(kgs(21, 4.5), [2.5, 4.5, 6.5, 6.5, 6.5, 6.5], 'three weeks: a step down, a step back');
  assertEq(kgs(56, 4.5), [-1, 0.5, 2.5, 4.5, 6.5, 6.5], 'eight weeks: three steps down, and three weeks back');
  assertEq(kgs(56, 7), [1, 3, 5, 6.5, 6.5, 6.5], 'the top of the range still comes first');
  assertEq(kgs(56, 4.5, 4), [-1, 6, 6.5, 6.5, 6.5, 6.5], 'more than suggested on day one: a step from there');
  assertEq(kgs(7, 4.5, 4), [6.5, 6, 6.5, 6.5, 6.5, 6.5], 'no break: a lighter week is followed by a plain step, past the load before it');
});

// The way back does not start over with a new phase, whose sessions have no load of their own yet.
const BUILD_RANGE = [0.87, 0.92], PEAK_RANGE = [0.93, 0.97]; // at +20 kg and 70 kg: 8.5–13 and 13.5–17.5 kg
const hangDay = (kg, { sessionId = 'base', rpe = 8.5, readiness } = {}) => ({ sessionId, readiness, exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg, rpe, sets: 2, reps: 4 } }] });
const hangOn = (dateISO, sessionId, loadPctRange, days, { history = [], ...over } = {}) => Loads.resolveForDay({
  exercise: { ...STEP_HANG, loadPctRange }, exerciseIndex: 0, sessionId, dateISO, days: Object.entries(days).sort(),
  benchmarks: { maxHang20mm: 20, bodyweight: 70, history }, ...over
});

test('[IB-127] the first session back is the last one before the break less the cut, in whatever phase', () => {
  const back = (dateISO, kg, more) => hangOn(dateISO, 'build', BUILD_RANGE, { '2026-02-05': hangDay(kg) }, more);
  assertEq(back('2026-02-12', 6.5).suggestedKg, 11, 'fixture: no break, so Build starts mid-range');
  assertEq(back('2026-02-19', 6.5).suggestedKg, 11, 'nor is two weeks one');
  const first = back('2026-02-26', 6.5);
  assertEq(first.suggestedKg, 4.5, 'three weeks: it was 10.5, harder than before the break');
  assert(first.reason.includes('21 days off: no more than your last load before that, 6.5kg, less 2.5% of total load (ADR-0031)'), JSON.stringify(first.reason));
  assertEq([12, 16].map(kg => back('2026-02-26', kg).suggestedKg), [10, 11], 'after a heavier last load no more than mid-range');
  assertEq([0.85, 1.05].map(readinessMultiplier => back('2026-02-26', 6.5, { readinessMultiplier }).suggestedKg), [2.5, 4.5], 'a Lighter day is lighter here too, and a Push adds nothing');
  assertEq(hangOn('2026-03-05', 'build', BUILD_RANGE, { '2026-02-05': hangDay(6.5), '2026-02-26': hangDay(6.5, { sessionId: 'build' }) }).suggestedKg, 8.5, 'and the week after goes a step past it');
  const second = (kg, readiness) => hangOn('2026-03-05', 'build', BUILD_RANGE, { '2026-02-05': hangDay(12, { sessionId: 'build' }), '2026-02-26': hangDay(kg, { sessionId: 'build', readiness }) }).suggestedKg;
  assertEq([second(10), second(8, TIRED)], [12, 12], 'a first session back on a Lighter day costs that day and nothing else');
  assertEq(hangOn('2026-02-26', 'build', BUILD_RANGE, { '2026-02-05': hangDay(4.5, { readiness: TIRED }) }).suggestedKg, 2.5, 'the only load before the break was a Lighter one');
  const tired = rpe => hangOn('2026-02-26', 'build', BUILD_RANGE, { '2026-01-29': hangDay(6.5), '2026-02-05': hangDay(4.5, { readiness: TIRED, rpe }) }).suggestedKg;
  assertEq([tired(8.5), tired(9.5)], [4.5, 2.5], 'a Lighter one counts as a normal day, unless it was too hard even so');
  assertEq(back('2026-02-26', 6.5, { history: [{ date: '2026-02-07', maxHang20mm: 20 }] }).suggestedKg, 4.5, 'also if a max was tested after that load');
});

test('[ADR-0031] on the way back a new phase starts one step above the week before, not mid-range', () => {
  const days = { '2026-01-05': hangDay(11, { sessionId: 'build' }), '2026-02-09': hangDay(7, { sessionId: 'build' }) };
  const peak = (iso, more = {}, opts) => hangOn(iso, 'peak', PEAK_RANGE, { ...days, ...more }, opts);
  assertEq(hangOn('2026-02-09', 'build', BUILD_RANGE, { '2026-01-05': days['2026-01-05'] }).suggestedKg, 7, 'fixture: four weeks off cost two steps');
  const next = peak('2026-02-16');
  assertEq(next.suggestedKg, 9, 'mid-range is 15.5');
  assert(next.reason.includes('after 35 days off: one step a week (ADR-0031)'), JSON.stringify(next.reason));
  // One step a week, not one per session.
  assertEq(peak('2026-02-12').suggestedKg, 7, 'three days after the first one: the same load');
  assertEq(peak('2026-02-12', { '2026-02-09': hangDay(10, { sessionId: 'build' }) }).suggestedKg, 7, 'also if that was more than suggested');
  assertEq(peak('2026-02-19', { '2026-02-12': hangDay(7), '2026-02-16': hangDay(9) }).suggestedKg, 9, 'the second hang day of week two goes by the week before as well');
  // It ends at a new max, or when it has taken as long as the break.
  assertEq(peak('2026-02-23', { '2026-02-16': hangDay(11) }).suggestedKg, 13, 'back at the old load: still a step a week');
  assertEq(peak('2026-02-16', {}, { history: [{ date: '2026-02-12', maxHang20mm: 20 }] }).suggestedKg, 15.5, 'a new max says more');
  assertEq(peak('2026-02-16', { '2026-02-09': hangDay(12, { sessionId: 'build', readiness: TIRED }) }).suggestedKg, 14, 'more than ever, on a Lighter day: a step from there');
  const slow = { '2026-02-16': hangDay(7), '2026-02-23': hangDay(7), '2026-03-02': hangDay(7), '2026-03-09': hangDay(7) };
  assertEq(peak('2026-03-16', slow).suggestedKg, 9, 'five weeks back');
  assertEq(peak('2026-03-23', { ...slow, '2026-03-16': hangDay(7) }).suggestedKg, 13.5, 'six: no longer one step, but no more than three and a half');
  // A plan that starts after the break can't show it.
  assertEq(hangOn('2026-02-16', 'peak', PEAK_RANGE, { '2026-02-09': days['2026-02-09'] }).suggestedKg, 13.5);
});

test('[ADR-0031] a break that ends in a lighter phase costs no more than the load before it', () => {
  // Build at 11 kg, six weeks off, back in Base, whose own middle is 4.5 kg.
  const days = { '2026-06-25': hangDay(11, { sessionId: 'build' }) }, base = iso => hangOn(iso, iso === '2026-08-10' ? 'base-mon' : 'base-thu', [0.80, 0.85], days).suggestedKg;
  const monday = base('2026-08-10');
  days['2026-08-10'] = hangDay(monday, { sessionId: 'base-mon' });
  assertEq([monday, base('2026-08-13')], [4.5, 4.5], 'it was -1.5 on Monday and 4.5 on Thursday');
});

test('[ADR-0031] no day gets more than three and a half steps above the load of a week earlier', () => {
  const start = (days, more) => hangOn('2026-02-12', 'build', BUILD_RANGE, days, more);
  const light = start({ '2026-02-05': hangDay(2) });
  assertEq(light.suggestedKg, 8.5, 'mid-range is 11');
  assert(light.reason.includes('no more than 8.75% of total load above your load on 2026-02-05, 2kg (ADR-0031)'), JSON.stringify(light.reason));
  assertEq([start({ '2026-02-05': hangDay(2), '2026-02-09': hangDay(6.5) }), start({ '2026-02-09': hangDay(2) })].map(r => r.suggestedKg), [8.5, 8.5], 'whatever came since, and if there is nothing older');
  assertEq(start({ '2026-02-05': hangDay(2) }, { readinessMultiplier: 1.05 }).suggestedKg, 8.5, 'a Push adds nothing to that');
  assertEq(start({ '2026-02-05': hangDay(2) }, { history: [{ date: '2026-02-09', maxHang20mm: 20 }] }).suggestedKg, 11, 'a new max says more');
  const tiredWeek = kg => start({ '2026-01-29': hangDay(6.5), '2026-02-05': hangDay(kg, { readiness: TIRED }) });
  assertEq([4.5, 0].map(kg => tiredWeek(kg).suggestedKg), [11, 8.5], 'a Lighter day counts with what it would have been');
  assert(/above your load on 2026-02-05, 2kg for a normal day/.test(tiredWeek(0).reason.join()), JSON.stringify(tiredWeek(0).reason));
  const first = start({ '2026-02-05': hangDay(2, { readiness: TIRED }) }).reason.join(); // nothing before it says what a normal day would have been
  assert(/above your load on 2026-02-05, 2kg \(ADR-0031\)/.test(first), first);
  // 15% of the added kilos came off there, which is more than a step: 40 was 34, and -20 was -23.
  const strong = (max, was, light) => start({ '2026-01-29': hangDay(was), '2026-02-05': hangDay(light, { readiness: TIRED }) }, { benchmarks: { maxHang20mm: max, bodyweight: 70 } });
  assertEq([strong(60, 40, 34), strong(-10, -20, -23)].map(r => r.suggestedKg), [46.5, -16.5]);
  // It is for the fingers. From Base to Build the pull-ups go up by 4.1 steps.
  const pull = Loads.resolveForDay({ exercise: { kind: 'pullup', loadPctRange: [0.85, 0.9], rpeRange: [8, 9] }, exerciseIndex: 0, sessionId: 'build', dateISO: '2026-02-12',
    days: [['2026-02-05', { sessionId: 'base', exercises: [{ kind: 'pullup', actual: { kg: 2 } }] }]], benchmarks: { pullup1RM: 30, bodyweight: 70 } });
  assertEq(pull.suggestedKg, 17.5, 'mid-range');
});

test('[ADR-0031] hangs that were done without a note of their kilos count with those on the page', () => {
  const grey = (suggestedKg, more = {}) => ({ sessionId: 'build', status: 'completed', exercises: [{ kind: 'hangboard', rpeRange: [8, 9], suggestedKg, actual: {}, ...more }] });
  // Off for five weeks, and back with 7 kg.
  const next = (first, second) => hangOn('2026-02-23', 'build', BUILD_RANGE, { '2026-01-05': hangDay(11, { sessionId: 'build' }), '2026-02-09': first, '2026-02-16': second }).suggestedKg;
  assertEq(next(hangDay(7, { sessionId: 'build' }), hangDay(9, { sessionId: 'build' })), 11, 'fixture: a step a week');
  assertEq(next(grey(7), grey(9)), 11, 'it was 7 on every day, and mid-range at once when the five weeks were over');
  assertEq(next(grey(7), { ...grey(9, { actual: { rpe: 8.5 }, prescribedSets: 2, prescribedReps: 4 }), status: 'partial' }), 11, 'an effort score says that they were done');
  assertEq(next(grey(7), { ...grey(9), status: 'partial' }), 9, 'nothing says so');
  assertEq(next(grey(7), grey(undefined)), 9, 'a day from an older version');
  assertEq(next(grey(7), { ...grey(9, { actual: { kg: 5 } }), sessionId: 'base' }), 7, 'the kilos that were noted come first');
});

test('[ADR-0031] repeaters are hangs, but no load to go on from', () => {
  const base = (actual, suggestedKg, notes) => ({ status: 'completed', sessionId: 'base', exercises: [
    { kind: 'hangboard', name: '7/3 Repeaters', rpeRange: [7.5, 8.5], actual, suggestedKg: -5 }, { kind: 'hangboard', name: 'Max hangs (intro)', rpeRange: [8, 9], actual: {}, suggestedKg, notes }] });
  assertEq(hangOn('2026-02-12', 'build', BUILD_RANGE, { '2026-02-05': base({ kg: -5 }, 6.5) }).suggestedKg, 11, 'mid-range: it was 0.5, three and a half steps above the repeaters');
  for (const logged of [{}, { kg: -5 }, { rpe: 8 }]) {
    assertEq(hangOn('2026-02-26', 'build', BUILD_RANGE, { '2026-02-05': base(logged, 6.5) }).suggestedKg, 4.5, `three weeks off: a step below the 6.5 kg of the max hangs, repeaters ${JSON.stringify(logged)}`);
  }
  assertEq(hangOn('2026-02-26', 'build', BUILD_RANGE, { '2026-02-05': { ...base({ kg: -5 }, 6.5), status: 'partial' } }).suggestedKg, 4.5, 'the numbers of the repeaters speak for the max hangs beside them');
  assertEq(hangOn('2026-02-26', 'build', BUILD_RANGE, { '2026-02-05': { ...base({ kg: -5 }, 6.5, 'skipped'), status: 'partial' } }).suggestedKg, 8.5, 'unless those have a note: a step below the middle of the range');
  assertEq(hangOn('2026-02-26', 'build', BUILD_RANGE, { '2026-01-29': base({}, 6.5), '2026-02-12': base({ kg: 0 }) }).suggestedKg, 11, 'and somebody who did them two weeks ago was not off');
});

test('[ADR-0031] a phase that comes round again starts mid-range, whatever the last run felt like', () => {
  const inPhase = (phase, day) => ({ ...day, phase }), build = (kg, rpe) => inPhase('build', hangDay(kg, { sessionId: 'build', rpe }));
  const again = (...run) => {
    const days = Object.fromEntries(run.map(([kg, rpe], i) => [addIsoDays('2026-01-05', 7 * i), build(kg, rpe)]));
    for (let i = run.length; i < 12; i++) days[addIsoDays('2026-01-05', 7 * i)] = inPhase('base', hangDay(6.5));
    return hangOn('2026-03-30', 'build', BUILD_RANGE, days).suggestedKg;
  };
  assertEq(again([11, 8.5], [13, 8.5]), 11, 'it was 13 less 15%');
  assertEq(again([1, 9], [3, 9], [5, 9]), 11, 'the way back from a break, months ago');
});

test('[ADR-0031] a phase that starts months after its last run has no break in it, so it costs nothing', () => {
  // Last cycle's Build ended at 11 kg. Hangs every week since, in Base.
  const days = { '2026-01-05': hangDay(11, { sessionId: 'build' }) };
  for (let i = 1; i <= 8; i++) days[addIsoDays('2026-01-05', 7 * i)] = hangDay(6.5);
  const start = hangOn('2026-03-09', 'build', BUILD_RANGE, days);
  assertEq(start.suggestedKg, 11, 'it used to come back 15% lighter');
  assert(start.reason.some(r => /over 10 days since the last session that counts — progression held/.test(r)), JSON.stringify(start.reason));
  // Two of those weeks missed: the way back from that break is still on, although the last hang was a week ago.
  delete days['2026-02-09']; delete days['2026-02-16'];
  assertEq(hangOn('2026-03-09', 'build', BUILD_RANGE, days).suggestedKg, 8.5);
  days['2026-03-09'] = hangDay(6.5);
  assertEq(hangOn('2026-03-16', 'build', BUILD_RANGE, days).suggestedKg, 8.5, 'it lasts three weeks, like the break');
  days['2026-03-16'] = hangDay(6.5);
  assertEq(hangOn('2026-03-19', 'build', BUILD_RANGE, days).suggestedKg, 11, 'and no longer');
});

test('[ADR-0031] a week without a normal session doesn\'t count on the way back, so a bad day never makes the next load heavier', () => {
  // Base at 6.5 kg, 25 days off, and back on Mondays, at 4.5, 6.5 and 8.5 kg in Build. The fourth one is the first of Peak.
  const low = { readiness: TIRED }, hurt = { readiness: { pain: { value: 6 } } }, fine = { readiness: { pain: { value: 0 } } };
  const build = kg => hangDay(kg, { sessionId: 'build' }), peak = (kg, day) => ({ '2026-02-23': { ...hangDay(kg, { sessionId: 'peak' }), ...day } });
  const three = { '2026-02-02': build(4.5), '2026-02-09': build(6.5), '2026-02-16': build(8.5) };
  const on = (iso, more, before = { '2026-01-08': hangDay(6.5) }) => hangOn(iso, 'peak', PEAK_RANGE, { ...before, ...three, ...more, [iso]: fine }).suggestedKg;
  assertEq([on('2026-02-23'), on('2026-03-02', peak(10.5))], [10.5, 12.5], 'all fine: a step a week, and then it is over');
  const bad = { 'red pain on the first day of Peak': peak(8.5, hurt), 'a Lighter one': peak(8.5, low), missed: {} };
  for (const [what, more] of Object.entries(bad)) assertEq(on('2026-03-02', more), 10.5, `${what}: the week after is the fourth one now (it was 15.5)`);
  assertEq(on('2026-03-09', { ...peak(8.5, low), '2026-03-02': hangDay(10.5, { sessionId: 'peak' }) }), 12.5, 'and then it is over');
  // One normal day in a week is enough, in whatever session.
  const thursdays = Object.fromEntries([4.5, 6.5, 8.5, 8.5].map((kg, i) => [addIsoDays('2026-02-05', 7 * i), hangDay(kg, { sessionId: 'thu' })]));
  assertEq(on('2026-03-02', { ...peak(8.5, low), ...thursdays }), 15.5);
  const lighter = hangOn('2026-03-02', 'peak', PEAK_RANGE, { '2026-01-08': hangDay(6.5), ...three, ...peak(8.5, low), ...thursdays, '2026-03-02': low }, { readinessMultiplier: 0.85 }).suggestedKg;
  assertEq(lighter, 13, 'and a Lighter check-in on that day only takes its 15% off');
  // After weeks with pain it is the same: here from 8 January to 2 February, and hangs all the time.
  const sore = { '2026-01-08': { ...hangDay(4.5), readiness: { pain: { value: 4 } } }, '2026-01-15': hangDay(4.5), '2026-01-22': hangDay(4.5), '2026-01-29': hangDay(4.5) };
  const after = (iso, more) => on(iso, { '2026-02-02': { ...build(4.5), ...fine }, ...more }, sore);
  assertEq([after('2026-03-02', peak(10.5)), ...Object.values(bad).map(more => after('2026-03-02', more))], [12.5, 10.5, 10.5, 10.5]);
});

test('[ADR-0031] a recovery week or taper takes no step on the way back either, once the phase has begun', () => {
  // Three weeks off, and back on 23 February, the first of two taper weeks.
  const inTaper = (kg, more) => ({ '2026-02-23': { ...hangDay(kg, { sessionId: 'taper' }), phase: 'taper', ...more } }), low = { readiness: TIRED }, hurt = { readiness: { pain: { value: 4 } } };
  const on = (iso, more, holdProgression = 'taper') => hangOn(iso, 'taper', PEAK_RANGE, { '2026-02-02': { ...hangDay(11, { sessionId: 'build' }), phase: 'build' }, ...more, [iso]: { readiness: { pain: { value: 0 } } } }, { holdProgression, phaseStart: '2026-02-23' });
  assertEq([on('2026-02-23', {}).suggestedKg, on('2026-03-02', inTaper(9)).suggestedKg], [9, 9], 'all fine: the taper holds the load');
  const second = on('2026-03-02', inTaper(7, low));
  assertEq([second.suggestedKg, on('2026-03-02', inTaper(9, hurt)).suggestedKg], [9, 9], 'a Lighter first day, or a sore one, earns no step (it was 11)');
  assertEq(second.reason.at(-1), 'after 21 days off: one step a week, and none while progression is held (ADR-0031)');
  assertEq(on('2026-03-02', inTaper(7, low), null).suggestedKg, 11, 'in a normal week it takes the step');
  // The first day of a phase takes its step, whatever week it falls in.
  assertEq(hangOn('2026-03-02', 'taper', PEAK_RANGE, { '2026-02-02': hangDay(11, { sessionId: 'build' }), '2026-02-23': hangDay(9, { sessionId: 'build' }) }, { holdProgression: 'deload', phaseStart: '2026-03-02' }).suggestedKg, 11);
  // Also in the second Build block of a long plan. The first one, before Base came again, is another run of the phase.
  const [build, base] = ['build', 'base'].map(phase => kg => ({ ...hangDay(kg, { sessionId: phase }), phase }));
  const block = { '2026-01-12': build(11), '2026-01-19': build(11), '2026-02-02': base(11), '2026-02-23': base(9) };
  assertEq(hangOn('2026-03-02', 'build', PEAK_RANGE, block, { holdProgression: 'early-cut', phaseStart: '2026-03-02' }).suggestedKg, 11);
  assertEq(on('2026-03-02', { '2026-02-23': { sessionId: 'taper', phase: 'taper', status: 'completed', exercises: [{ kind: 'hangboard', rpeRange: [8, 9], suggestedKg: 9, actual: {} }] } }).suggestedKg, 9, 'nor does a first day that was only marked completed');
});

test('[ADR-0031] a phase that begins on the way back stays on it until it has a load of its own', () => {
  // Three weeks off, so the way back takes three as well. Its last day is 16 February, the first one of Peak.
  const inBuild = kg => ({ ...hangDay(kg, { sessionId: 'build' }), phase: 'build' }), inPeak = (kg, more) => ({ ...hangDay(kg, { sessionId: 'peak' }), phase: 'peak', ...more });
  const days = { '2026-01-05': inBuild(6.5), '2026-01-26': inBuild(4.5), '2026-02-02': inBuild(6.5), '2026-02-09': inBuild(8.5) }, fine = { readiness: { pain: { value: 0 } } };
  const on = (iso, more = {}, sessionId = 'peak') => hangOn(iso, sessionId, PEAK_RANGE, { ...days, ...more, [iso]: fine }, { phaseStart: '2026-02-16' }).suggestedKg;
  assertEq([on('2026-02-16'), on('2026-02-23', { '2026-02-16': inPeak(10.5) })], [10.5, 12.5], 'fixture: a good first day, and the next step');
  const bad = { nothing: {}, missed: { status: 'missed', sessionId: 'peak', phase: 'peak' }, sore: inPeak(8.5, { readiness: { pain: { value: 4 } } }), lighter: inPeak(8.5, { readiness: TIRED }) };
  for (const [name, day] of Object.entries(bad)) assertEq(on('2026-02-23', { '2026-02-16': day }), 10.5, `${name}: its first step then, and not the middle of the range (15.5)`);
  const unlogged = { sessionId: 'peak', phase: 'peak', status: 'completed', exercises: [{ kind: 'hangboard', rpeRange: [8, 9], suggestedKg: 10.5, actual: {} }] };
  assertEq(on('2026-02-23', { '2026-02-16': unlogged }), 12.5, 'done, only without its kilos: like the good day');
  assertEq(on('2026-02-23', { '2026-02-19': { ...hangDay(10.5, { sessionId: 'peak-thu' }), phase: 'peak' } }), 10.5, 'Monday was missed, and Thursday not');
  // Thursday's session has its first day after the way back, so it starts at its own load, also a week late.
  const mondays = { '2026-02-16': inPeak(10.5), '2026-02-23': inPeak(12.5) };
  assertEq([on('2026-02-19', { '2026-02-16': mondays['2026-02-16'] }, 'peak-thu'), on('2026-02-26', mondays, 'peak-thu')], [15.5, 15.5]);
  // With loads of its own a phase stays on the way back no longer than any other. Here it began a week earlier.
  const begun = { ...days, '2026-02-09': inPeak(8.5), '2026-02-16': inPeak(10.5) }, last = '2026-02-16';
  const [stillOn, over] = [last, '2026-02-23'].map(iso => hangOn(iso, 'peak', PEAK_RANGE, { ...begun, [iso]: fine }, { phaseStart: '2026-02-09' }));
  assertEq([stillOn, over].map(({ suggestedKg, isMost, reason }) => [suggestedKg, isMost, reason.some(r => /days off/.test(r))]), [[10.5, true, true], [12.5, false, false]]);
});

// ─── IB-129: a Lighter day changes that day and no other ──────────────────
const TIRED = { sleep: 3, soreness: 3, fatigue: 3 }, WORN_OUT = { sleep: 1, soreness: 1, fatigue: 1 };
// One session a week, logged as suggested. N: a normal day, L: a Lighter check-in, R: a
// rest-level one that was trained anyway, H: a Lighter day that felt too hard.
const weeksOf = (first, pattern, loadPctRange = [0.5, 0.99], maxHang20mm = 60) => {
  const days = first == null ? {} : { '2026-01-05': hangDay(first, { sessionId: 's' }) };
  return [...pattern].map((type, i) => {
    const iso = addIsoDays('2026-01-12', 7 * i), isLight = type !== 'N';
    const r = Loads.resolveForDay({
      exercise: { ...STEP_HANG, loadPctRange }, exerciseIndex: 0, sessionId: 's', dateISO: iso, days: Object.entries(days),
      benchmarks: { maxHang20mm, bodyweight: 70, history: [] }, readinessMultiplier: isLight ? 0.85 : 1
    });
    days[iso] = hangDay(r.suggestedKg, { sessionId: 's', rpe: type === 'H' ? 9.5 : 8.5, readiness: isLight ? (type === 'R' ? WORN_OUT : TIRED) : undefined });
    if (isLight) days[iso].exercises[0].actual.sets = 1; // its sets are cut as well (ADR-0015)
    return { kg: r.suggestedKg, why: r.reason };
  });
};
const kgOf = (...a) => weeksOf(...a).map(w => w.kg);

test('[IB-129] REGRESSION: Lighter days in a row don\'t add up, and the next normal day is where the last one was', () => {
  assertEq(kgOf(25, 'LLLNN'), [21.5, 21.5, 21.5, 25, 27.5], 'it was 21.5, 18.5, 15.5, 15.5, 17.5');
  assertEq(kgOf(25, 'LNLNLN'), [21.5, 25, 21.5, 25, 21.5, 25], 'every other week');
  assertEq(kgOf(25, 'RRN'), [21.5, 21.5, 25], 'the same for a day with a rest-level check-in that was trained anyway');
  assertEq(kgOf(-20, 'LLN'), [-23, -23, -20], 'assisted');
  const why = weeksOf(25, 'LN')[1].why;
  assert(why.includes('prev 25kg × auto-adj 1.000 (RPE 8.5)') && why.includes('first normal day after a Lighter one — progression held (ADR-0031)'), JSON.stringify(why));
});

test('[IB-090] a Lighter day takes at least one step, so a light load gets lighter too', () => {
  assertEq([25, 11, 5, 0].map(kg => kgOf(kg, 'L')[0]), [21.5, 9, 3, -1.5], '5 kg used to become 4.5, and bodyweight stayed bodyweight');
  assertEq(kgOf(5, 'LLNN'), [3, 3, 5, 7]);
});

test('[IB-129] a Lighter day that was still too hard does count', () => {
  assertEq(kgOf(25, 'HN'), [21.5, 19], 'a step down from the lighter load, not back to 25');
  assertEq(kgOf(25, 'HNN'), [21.5, 19, 21], 'and from there step by step');
  assertEq(kgOf(25, 'HLN'), [21.5, 16.5, 19], 'the Lighter day in between changes nothing');
});

test('[ADR-0031] whoever does more than a Lighter day asks for goes up one step after it, and not two', () => {
  // Five weeks off take 11 kg to 7, and a Lighter check-in to 5.
  const next = (kg, suggestedKg) => {
    const back = hangDay(kg, { sessionId: 'build', readiness: TIRED });
    if (suggestedKg != null) back.exercises[0].suggestedKg = suggestedKg;
    return hangOn('2026-02-16', 'build', BUILD_RANGE, { '2026-01-05': hangDay(11, { sessionId: 'build' }), '2026-02-09': back }).suggestedKg;
  };
  assertEq([next(5, 5), next(3, 5)], [9, 7], 'as shown, and less');
  assertEq([next(7, 5), next(8, 5)], [9, 10], 'it was 11 after both: 7 kg counted as 9 for a normal day');
  assertEq(next(7), 11, 'a day from an older version doesn\'t say what it showed');
});

test('[IB-129] a phase that begins on Lighter days starts on the first normal one', () => {
  const weeks = weeksOf(null, 'LLN', BUILD_RANGE, 20);
  assertEq(weeks.map(w => w.kg), [8.5, 8.5, 11], 'mid-range is 10.75');
  assert(weeks[2].why.some(r => /last session like this was on a Lighter day, so its load doesn't count/.test(r)), JSON.stringify(weeks[2].why));
});

// Weighted pull-ups, one session a week, range 39–45.5 kg. Each is logged as `facts` say, or on target.
const pullWeeks = (days, first, ...facts) => facts.map((fact, i) => {
  const dateISO = addIsoDays(first, 7 * i), { holdProgression = false, ticked, push, ...actual } = fact;
  const r = Loads.resolveForDay({ exercise: { ...STEP_HANG, kind: 'pullup', loadPctRange: [0.84, 0.89] }, exerciseIndex: 0, sessionId: 's', dateISO, days: Object.entries(days).sort(), benchmarks: { pullup1RM: 60, bodyweight: 70 }, holdProgression, readinessMultiplier: push ? 1.05 : 1 });
  days[dateISO] = ticked ? { sessionId: 's', status: 'completed', exercises: [{ kind: 'pullup', suggestedKg: r.suggestedKg, actual: {} }] } : pulled(r.suggestedKg, actual);
  return ticked === 'why' ? r.reason : r.suggestedKg;
});
const pulled = (kg, actual) => ({ sessionId: 's', exercises: [{ kind: 'pullup', actual: { kg, rpe: 8.5, sets: 2, reps: 4, ...actual } }] });

test('[IB-256] after a break the loads come back one step a week, for as long as the break lasted (ADR-0031)', () => {
  const OLD = '2026-02-16', BACK = '2026-03-16', all = {}, back = (...facts) => pullWeeks({ [OLD]: pulled(42.5) }, BACK, ...facts);
  assertEq(back(all, all, all, all), [39.5, 42, 45, 45.5], 'four weeks off cost one step');
  assertEq(back({ sets: 1 }, all, all, all), [39.5, 39.5, 42, 45], 'not every set on the first day back');
  assertEq(back({ rpe: 9 }, all, all, all), [39.5, 39.5, 42, 45], 'at the top of the effort target');
  assertEq(back(all, { holdProgression: 'deload' }, all, all, all), [39.5, 39.5, 42, 45, 45.5], 'a recovery week in between');
  assertEq(back({ rpe: 9.5 }, all, all, all), [39.5, 37, 39.5, 42], 'too hard: a step back');
  assertEq(back({ kg: 42.5, sets: 1 }, all), [39.5, 42.5], 'the old load again on the first day');
  assertEq(back({ kg: 42.5 }, all), [39.5, 45.5], 'on target');
  assertEq(pullWeeks({ [OLD]: pulled(42.5), [BACK]: pulled(39) }, '2026-04-13', all, all, all, all, all), [36.5, 39, 41.5, 44.5, 45.5], 'away twice: each break costs its own step');
});

test('[IB-256] on the way back a Push or an easy session takes no more than the one step a week (ADR-0031)', () => {
  for (const fact of [{}, { push: true }, { rpe: 7 }, { rpe: 7, push: true }]) {
    assertEq(pullWeeks({ '2026-02-16': pulled(42.5) }, '2026-03-16', fact, fact, fact), [39.5, 42, 45], JSON.stringify(fact));
  }
});

test('[IB-256] sessions that were only marked completed lead back the same way', () => {
  const OLD = '2026-02-16', BACK = '2026-03-16', all = {}, tick = { ticked: true };
  assertEq(pullWeeks({ [OLD]: pulled(42.5) }, BACK, tick, tick, tick, tick), [39.5, 42, 45, 45.5], 'the first days back');
  assertEq(pullWeeks({ [OLD]: pulled(42.5) }, BACK, tick, all, all), [39.5, 42, 45]);
  assertEq(pullWeeks({ '2026-03-02': pulled(42.5) }, BACK, tick, all, all), [42.5, 45.5, 45.5], 'two weeks off cost only the step');
  // A max tested since then starts the loads anew, whatever a page showed before it.
  const tested = Loads.resolveForDay({ exercise: { ...STEP_HANG, kind: 'pullup', loadPctRange: [0.84, 0.89] }, exerciseIndex: 0, sessionId: 's', dateISO: '2026-03-23', benchmarks: { pullup1RM: 60, bodyweight: 70, history: [{ date: '2026-03-14', pullup1RM: 60 }] },
    days: [['2026-02-16', { sessionId: 's', status: 'completed', exercises: [{ kind: 'pullup', suggestedKg: 42.5, actual: {} }] }], [BACK, pulled(41)]] });
  assertEq([tested.suggestedKg, tested.reason.some(line => /break|days off/.test(line))], [44, false]);
  // The last session before the break was the ticked one.
  assertEq(pullWeeks({ '2026-02-09': pulled(40), [OLD]: { sessionId: 's', status: 'completed', exercises: [{ kind: 'pullup', suggestedKg: 42.5, actual: {} }] } }, BACK, all, all, all, all), [37.5, 40, 43, 45.5]);
});

test('[IB-257] on the first day back after a break a Push adds nothing, or it would take back the cut', () => {
  const push = { readinessMultiplier: 1.05 };
  for (const daysSincePrevious of [11, 14, 21, 60]) eachLoad(kg => {
    const [usual, pushed] = [{}, push].map(over => stepFrom(kg, { ...over, daysSincePrevious }));
    assertEq(pushed.suggestedKg, usual.suggestedKg, `${kg} kg after ${daysSincePrevious} days`);
    assert(pushed.reason.includes('readiness Push held — ×1.05 not applied (ADR-0019)'), JSON.stringify(pushed.reason));
  });
  const fromMax = over => buildFrom(null, { ...push, previousActualSets: null, previousActualReps: null, previousAvgRpe: null, ...over }).suggestedKg;
  assertEq([7, 28].map(daysSincePrevious => fromMax({ daysSincePrevious })), [11.5, 11], 'the same where the load comes from the max alone, before the limit of ADR-0031 cuts it');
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

// ─── IB-149: an effort score also stands for the grey numbers beside it ─────

test('[IB-149] an effort beside grey numbers counts as the load, sets and reps that the page showed', () => {
  const shown = { kind: 'hangboard', rpeRange: [8, 9], suggestedKg: 8, prescribedSets: 2, prescribedReps: 4 };
  const next = (actual, was = shown) => Loads.resolveForDay({ exercise: { ...STEP_HANG, loadPctRange: [0.87, 0.92] }, exerciseIndex: 0, sessionId: 's', dateISO: '2026-06-22',
    days: [['2026-06-15', { sessionId: 's', phase: 'build', status: 'completed', exercises: [{ ...was, actual }] }]], benchmarks: { maxHang20mm: 20, bodyweight: 70 } }).suggestedKg;
  const typed = actual => next({ kg: 8, sets: 2, reps: 4, ...actual }, { kind: 'hangboard', rpeRange: [8, 9] });
  for (const rpe of [6, 8.5, 9.5]) assertEq(next({ rpe }), typed({ rpe }), `effort ${rpe}`);
  assertEq([next({ rpe: 9.5 }), next({ rpe: 8.5 })], [6, 10], 'fixture: a step down, a step up');
  // What was typed counts, and only the rest is as shown.
  assertEq([next({ rpe: 8.5, reps: 3 }), next({ rpe: 8.5, kg: 5 })], [typed({ rpe: 8.5, reps: 3 }), typed({ rpe: 8.5, kg: 5 })]);
  // Without an effort they say nothing new, and a day from before this rule has no such numbers.
  const { suggestedKg, prescribedSets, prescribedReps, ...older } = shown;
  assertEq([next({}), next({ sets: 2, reps: 4 }), next({ rpe: 85 }), next({ rpe: 9.5 }, older)], [next({}, older), next({}, older), next({}, older), next({}, older)]);
});
