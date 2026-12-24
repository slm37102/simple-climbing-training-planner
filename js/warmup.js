// Warm-up & cooldown checklists by session type.
import { WARMUP_DRILLS } from './drills.js';
// Named functions, not the Program singleton — this module needs two pure
// helpers, not the macrocycle entry point. Direction is warmup → program and
// must stay that way: program.js already shares drills.js with this file, so if
// Program ever needs a warm-up, import it from a third module rather than
// reaching back here and closing a cycle.
import { buildPhasePattern, isBuildRunStart } from './program.js';
import { daysBetween, dayOf, today } from './dates.js';
import { armedOn, ceilingKg, checkedOn, checkIn } from './tweak-return.js';
import { liftOf, lastTested } from './max-tests.js';
import { isSoreOn } from './monitoring.js';
import { Loads } from './loads.js';
import { dateOf } from './storage.js';

const TWO_STAGE_WARMUP = [
  '5 min easy cardio (jog / bike / row)',
  'Synovial: wrist / elbow / shoulder / hip joint circles 30s each',
  'Fascial: dynamic mobility — arm swings, leg swings, T-spine rotations',
  'Shoulder band routine: external rotations, Y-T-W (10–12 reps each)'
];

// The build-up to the first hard hang, in shares of the max: bodyweight and added kilos
// together, like every load range (ADR-0013).
const HANG_BUILD_UP = [
  { what: '3 progressive hangs on jug', pct: 0.40 },
  { what: '3 progressive hangs', pct: 0.60 },
  { what: '2 hangs', pct: 0.80 }
];
// A bigger jump than this to the first hard hang gets one more hang, halfway (ADR-0026).
// App convention, unvalidated.
const MAX_JUMP_KG = 5;

const CLIMBING_PROGRESSION = [
  '4–6 easy boulders / routes V0–V3 (or 5.7–5.9), climbed neatly',
  '2–3 moderate problems (~2 grades below working level)',
  '1 problem near working level to flip the switch'
];

// ADR-0026: every day, training or rest, except the day before the goal. A warm-up for the
// fingers, not training: the dose is an app convention built from two published routines.
const LIGHT_NO_HANGS = 'Light no-hangs: 3 sets of 6 × 7s on / 3s off, 1 min between sets. Feet on the floor, big edge, open hand, 20–30% effort. Never tiring; stop if it hurts.';

// The climbing build-up when hangs come first (Base and Build Thursdays): the fingers are
// warm by then, so it is about half as long.
const CLIMBING_AFTER_HANGS = [
  'After the hangs: 2–3 easy boulders / routes V0–V3 (or 5.7–5.9), climbed neatly',
  '1–2 moderate problems (~2 grades below working level)',
  CLIMBING_PROGRESSION[2]
];

// Ticks are stored per line under these keys. A number is the line's position from before
// the light no-hangs, so days ticked back then still read right. A new line gets a name.
const numbered = (lines, first) => lines.map((text, i) => ({ key: first + i, text }));

const kgText = kg => (kg === 0 ? 'bodyweight' : kg < 0 ? `${-kg} kg off` : `${kg} kg added`);

// first: the day's first hard hang in added kilos, or null. Nothing here may be heavier. On a
// Lighter day, after a break or with an assisted load 80% of the max can be, so the line that
// gets there goes no further, and is the last one.
function hangBuildUp(benchmarks, first, keyOf) {
  const steps = [];
  for (const [i, { what, pct }] of HANG_BUILD_UP.entries()) {
    const share = ceilingKg(benchmarks, pct), isThere = share != null && first != null && share >= first;
    const kg = isThere ? first : share, shareText = `${pct * 100}% of your max${kg == null ? ', bodyweight included' : ` (${kgText(kg)})`}`;
    steps.push({ key: keyOf(i), kg, text: `${what} @ ${kg === share ? shareText : kgText(kg)} · 5s` });
    if (isThere) break;
  }
  const last = steps.at(-1)?.kg;
  if (first != null && last != null && first - last > MAX_JUMP_KG) {
    const kg = Math.floor(first + last) / 2; // down to the app's 0.5 kg step
    steps.push({ key: 'halfway', text: `1 hang @ ${kgText(kg)}, halfway to the first hard one · 5s` });
  }
  return steps;
}

// A max test goes to the saved max, and so does the short one at the end of the warm-up. One
// that is off is no test any more.
function firstHardHang(session, { microRetest, benchmarks, loads }) {
  const toTheMax = microRetest || session.exercises?.some(ex => ex.kind === 'test' && liftOf(ex) === 'maxHang20mm');
  return (toTheMax ? benchmarks?.maxHang20mm
    : loads?.find((load, i) => load?.suggestedKg != null && session.exercises[i].kind === 'hangboard')?.suggestedKg) ?? null;
}

const COOLDOWN_GENERIC = [
  'Easy traverse 5–10 min OR walk 5 min',
  'Forearm flexor + extensor stretches (30s × 2 each)',
  'Shoulder & lat stretches (30s each)',
  'Hydrate, refuel within 30 min'
];

// ADR-0012: staleness-gated Build-Monday micro-retest — a 15-minute max-hang
// -only re-measurement folded into the first Build Monday's warm-up, only
// when the stored benchmark is older than ~4 weeks (silent at the default
// 12-week cycle shape, where the week-6 retest just ran). Threshold is an
// app convention (unvalidated — KG-C7 posture), not a validated cutoff.
const MICRO_RETEST_STALE_DAYS = 28;

export const Warmup = {
  // opts.microRetest (ADR-0012, optional): true when this session is the
  // first Build Monday AND the stored benchmark is stale — appends a
  // 15-minute max-hang-only micro-retest step to the warm-up.
  // opts.benchmarks and opts.loads (the suggested load of each exercise): the hang build-up
  // shows kilos and ends near the first hard hang (ADR-0026).
  // warmupKeys[i] is the key warmup[i] is ticked under.
  forSession(session, opts = {}) {
    if (!session) return { warmup: [], warmupKeys: [], cooldown: [], skillDrills: null };
    const id = session.sessionId || '';
    const isGoalDay   = id === 'goal-day';
    const isClimbing  = (/^(thu|sat)-/.test(id) && !session.flagged) || isGoalDay; // hard climbing is off with a red flag
    if (session.isRest) return { warmup: [], warmupKeys: [], cooldown: [], skillDrills: null };
    // By what the session holds: a finger-tweak return takes Thursday's hangs and the hang test away.
    // With an open red flag any hangs on the page are done already (ADR-0017).
    const hasHangs = !session.flagged && !!session.exercises?.some(ex => liftOf(ex) === 'maxHang20mm');
    const isHangboard = hasHangs && !isClimbing, hangsFirst = hasHangs && isClimbing;

    const steps = numbered(TWO_STAGE_WARMUP, 0);
    if (!session.flagged) steps.push({ key: 'light', text: LIGHT_NO_HANGS });
    if (isHangboard || hangsFirst) {
      steps.push(...hangBuildUp(opts.benchmarks, firstHardHang(session, opts), i => (isHangboard ? 4 + i : `hang-${i}`)));
    }
    if (isClimbing)  steps.push(...numbered(hangsFirst ? CLIMBING_AFTER_HANGS : CLIMBING_PROGRESSION, 4));
    if (opts.microRetest && isHangboard) { // not when the session was swapped for a light day
      steps.push({ key: 7, text: '15-min micro-retest: find today\'s heaviest 10s max hang on 20mm (RPE 9.5 cap) · after 10+ days without hangs, stop with a few seconds in reserve (RPE 8.5) — '
        + `${opts.benchmarks?.maxHang20mm == null ? 'you have no saved max' : 'your last benchmark is 4+ weeks old'}: enter the result in Profile` });
    }

    return {
      warmup: steps.map(s => s.text),
      warmupKeys: steps.map(s => s.key),
      cooldown: COOLDOWN_GENERIC,
      // Technique-drill picker (KG-A9 addendum), Thu/Sat only — narrowed to
      // footwork+positioning so it doesn't clutter the pre-session checklist.
      // It opens on session.drill, the one the app sets (ADR-0030).
      skillDrills: isClimbing && !isGoalDay ? WARMUP_DRILLS : null
    };
  },
  MICRO_RETEST_STALE_DAYS,

  // ADR-0012: is a Build-Monday micro-retest due for this day? Four conditions,
  // all domain rules, so they belong beside the threshold and the warm-up step
  // they gate rather than in the view (IB-032 — inline in the Today view this
  // could only be exercised by mounting the view):
  //
  //   1. The day is the Monday opening a Build run — both blocks of a
  //      double-block cycle qualify (`isBuildRunStart`).
  //   2. The stored max-hang benchmark is older than MICRO_RETEST_STALE_DAYS.
  //   3. No finger-tweak return is running, no red flag is open, the finger wasn't checked that
  //      day, and it doesn't count as sore: this is a max hang (ADR-0017, ADR-0025). dayLog is the
  //      day's stored entry, days the whole log. Ahead of today only the plan counts.
  //   4. It is not the first day back after a break (ADR-0031), when the hangs are light for a
  //      reason.
  //
  // The phase pattern is rebuilt from `ctx` alone: `resolveDate` carries the
  // clamped `cycleWeeks` and the normalized `peakType` precisely so a caller can
  // reproduce the pattern it used (ADR-0009), so there is no reason to also take
  // `settings` and re-derive it from the same plan a second time.
  //
  // Benchmark age is anchored on the last retest-save history entry (ADR-0014's
  // history is the canonical freshness record) — NOT `benchmarks.updatedAt`,
  // which any Profile edit (even bodyweight-only) bumps and which would
  // therefore silently suppress a due micro-retest. A max that was typed in and
  // never tested has the date it was entered (converted to a LOCAL date — it is
  // a UTC timestamp). No max at all → treat as maximally stale.
  //
  // A null / out-of-cycle `ctx` reads as "not due". That is deliberately one
  // step safer than the inline version this replaced, which indexed `ctx.slot`
  // unguarded: `resolveForSettings` returns null for a plan with no resolvable
  // start, so that throw was latent rather than impossible.
  isMicroRetestDue({ ctx, benchmarks, dateISO, dayLog = null, days = [] }) {
    if (ctx?.slot !== 'mon-main' || ctx?.phase !== 'build') return false;
    if ([armedOn, checkedOn].some(is => is(benchmarks, dateISO)) || checkIn(dayLog) === 'flare') return false;
    if (dateISO <= today() && isSoreOn(days, dateISO, lastTested(benchmarks, 'maxHang20mm', dateISO))) return false;
    if (Loads.breakSteps(Loads.daysWithout('maxHang20mm', { days, dateISO, benchmarks }))) return false;
    if (!isBuildRunStart(buildPhasePattern(ctx.cycleWeeks, ctx.peakType), ctx.weekIdx)) return false;
    // null = no hang tested (a retest during a finger-tweak return), so not a refresh.
    const lastRetest = (benchmarks?.history || []).filter(e => e?.date && e.maxHang20mm !== null).map(e => e.date).sort().pop();
    const entered = benchmarks?.maxHang20mm != null && dateOf(benchmarks, 'maxHang20mm', benchmarks.maxHang20mm);
    const anchor = lastRetest || (entered ? dayOf(new Date(entered)) : null);
    if (!anchor) return true;
    return daysBetween(anchor, dateISO) > MICRO_RETEST_STALE_DAYS;
  },

  // Ticks are stored by position here, so a new line goes at the end.
  restRecoveryChecklist(session = null) {
    const basics = [
      'Sleep 8h target',
      'Hydration: water + electrolytes throughout day',
      'Protein with each meal (~20–25g)',
      'Optional: 20–30 min easy walk / bike / swim',
      '5–10 min mobility (hips, shoulders, wrists)'
    ];
    // ADR-0007: the day before the goal is a full rest, light no-hangs included.
    return session?.sessionId === 'rest-pre-goal'
      ? [...basics, 'No hangboard, no climbing today']
      : [...basics, 'No hard hangs, no climbing today', ...(session?.flagged ? [] : [LIGHT_NO_HANGS])];
  }
};
