// Finger-tweak return (IB-014 / ADR-0017, closes KG-B15): a declared, pain-gated
// state that caps hang intensity, forces an open-hand grip and switches campus off
// while a tweaked finger comes back. Same import block as the other case files,
// plus the two modules this feature adds.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program, buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/program.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { TweakReturn } from '../../js/tweak-return.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday, setSelectedDate } from '../../js/views/today.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── fixtures ─────────────────────────────────────────────────────────────
// 2026-05-04 is a Monday. 12-wk comp cycle: Base wk1–6 (wk4 deload, wk6 retest),
// Build wk7–9, Peak wk10–11, Taper wk12.
const START = '2026-05-04';
const BUILD_MON = '2026-06-15';   // wk7
const PEAK_THU = '2026-07-09';    // wk10
const RETEST_MON = '2026-06-08';  // wk6
const BM = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }; // total hang max 90 kg
const planOf = (over = {}, focus = 'boulder') => ({
  focus, settings: { anchorMode: 'startDate', startDate: START, cycleWeeks: 12, peakType: 'comp', ...over }
});
const armedBm = (over = {}, bm = BM) => ({
  ...bm, fingerTweak: { armedAt: START, ceilingPct: 0.85, lastRampIso: START, redFlagsAckAt: START, ...over }
});
const HANG = { kind: 'hangboard', loadPctRange: [0.87, 0.92], rpeRange: [8, 9], prescribedSets: 2, prescribedReps: 4 };
const pain = (value, settledByMorning) => ({ readiness: { pain: { value, ...(settledByMorning === undefined ? {} : { settledByMorning }) } } });

// Mounts a view on a pinned day in a fresh Build-phase plan; always cleans up,
// including any red-flag screen a failing assertion left open.
function onDay(iso, { benchmarks = BM, days = {}, render = renderToday, focus = 'boulder', settings = {} } = {}, fn) {
  withToday(iso, () => {
    resetStorage();
    const plan = Storage.getActivePlan();
    Storage.updatePlan(plan.id, { focus });
    Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: START, cycleWeeks: 12, peakType: 'comp', ...settings });
    Storage.setGlobalBenchmarks(benchmarks);
    for (const [d, log] of Object.entries(days)) Storage.setDay(d, log);
    const root = document.createElement('div');
    document.body.appendChild(root);
    try { render(root); fn(root); } finally {
      root.remove();
      document.querySelectorAll('[data-tweak-screen], [data-guide-screen]').forEach(el => el.remove());
      document.querySelectorAll('.toast').forEach(el => el.remove());
    }
  });
}
const tweakState = () => Storage.get().benchmarks.fingerTweak ?? null;
const screenEl = () => document.querySelector('[data-tweak-screen]');
const guideEl = () => document.querySelector('[data-guide-screen]');

// ─── the state ────────────────────────────────────────────────────────────

test('[IB-014] arming starts at the Base intro band top in every phase; the exit is the phase\'s own hang band', () => {
  const baseMon = Program.build(planOf(), addIsoDays(START, 7)); // wk1 is the strength test
  const intro = baseMon.exercises.find(e => e.name === 'Max hangs (intro)');
  assertEq(Program.TWEAK_START_PCT, intro.loadPctRange[1], 'the start is a band the app already ships, not a new number');
  assertEq(TweakReturn.arm('2026-06-15', Program.TWEAK_START_PCT),
    { armedAt: '2026-06-15', ceilingPct: 0.85, lastRampIso: '2026-06-15', redFlagsAckAt: '2026-06-15' });

  const bandTop = iso => Program.build(planOf(), iso).exercises.find(e => e.kind === 'hangboard').loadPctRange[1];
  assertEq(Program.tweakExitPct({ phase: 'build' }), bandTop(BUILD_MON));
  assertEq(Program.tweakExitPct({ phase: 'peak' }), bandTop('2026-07-06'));
  assertEq(Program.tweakExitPct({ phase: 'taper' }), bandTop('2026-07-20'));
  // Base's own band top IS the start value, so a tweak in Base would end on its
  // first day. It aims for Build's, the next band the finger has to meet.
  assertEq(Program.tweakExitPct({ phase: 'base' }), Program.tweakExitPct({ phase: 'build' }));
  assert(Program.tweakExitPct({ phase: 'base' }) > Program.TWEAK_START_PCT);
  // Between cycles there is no phase to rejoin: use the strictest.
  for (const ctx of [null, undefined, { outOfCycle: true }]) assertEq(Program.tweakExitPct(ctx), 0.96);
});

test('[IB-014] the state is read defensively: absent, null and malformed all mean "not armed"', () => {
  for (const fingerTweak of [undefined, null, {}, { ceilingPct: 0.85 }]) {
    assertEq(TweakReturn.armedOn({ ...BM, fingerTweak }, BUILD_MON), null, JSON.stringify(fingerTweak));
  }
  assertEq(TweakReturn.armedOn(null, BUILD_MON), null);
  assertEq(TweakReturn.armedOn(undefined, BUILD_MON), null);
  // Dates before arming keep the session that was really prescribed then.
  const bm = armedBm({ armedAt: BUILD_MON });
  assertEq(TweakReturn.armedOn(bm, addIsoDays(BUILD_MON, -1)), null);
  assert(TweakReturn.armedOn(bm, BUILD_MON), 'armed from the day it starts');
  assert(TweakReturn.armedOn(bm, addIsoDays(BUILD_MON, 30)), 'and on future dates');
});

test('[IB-014] the ceiling is a share of TOTAL load, rounded down so it never sits above itself', () => {
  assertEq(TweakReturn.ceilingKg(BM, 0.85), 6.5, "ADR-0017's worked example");
  assertEq(TweakReturn.ceilingKg(BM, 0.86), 7, '7.4 rounds DOWN to the 0.5 kg step');
  assertEq(TweakReturn.ceilingKg(BM, 0.92), 12.5);
  assertEq(TweakReturn.ceilingKg({ bodyweight: 70, maxHang20mm: -10 }, 0.85), -19, 'assisted: more help than the tested max');
  assertEq(TweakReturn.ceilingKg({ bodyweight: 70, maxHang20mm: 0 }, 0.85), -10.5);
  assertEq(TweakReturn.ceilingKg({ bodyweight: null, maxHang20mm: 20 }, 0.85), null);
  assertEq(TweakReturn.ceilingKg({ bodyweight: 70, maxHang20mm: null }, 0.85), null);
  for (let max = -30; max <= 60; max += 0.5) {
    let last = -Infinity;
    for (let p = 85; p <= 96; p++) {
      const kg = TweakReturn.ceilingKg({ bodyweight: 68.5, maxHang20mm: max }, p / 100);
      assert(kg <= (p / 100) * (68.5 + max) - 68.5 + 1e-6, `max ${max} @ ${p}%: ${kg} is above the true ceiling`);
      assert(kg >= last, `max ${max} @ ${p}%: the ceiling must never step down as the ramp climbs`);
      last = kg;
    }
  }
});

// ─── the load chain ───────────────────────────────────────────────────────

const chain = (benchmarks, over = {}) => Loads.resolveForDay({
  exercise: HANG, exerciseIndex: 0, sessionId: 'mon-hangboard-build', dateISO: BUILD_MON, benchmarks,
  days: [['2026-06-08', { sessionId: 'mon-hangboard-build', exercises: [{ actual: { kg: 14, rpe: 8.5, sets: 2, reps: 4 } }] }]],
  ...over
});

test('[IB-014] an established athlete\'s last load is really capped, not just shown a lower band', () => {
  const normal = chain(BM);
  assertEq(normal.suggestedKg, 14, 'sanity: the normal chain keeps the last actual, even above the band');
  const armed = chain(armedBm());
  assertEq(armed.suggestedKg, 6.5);
  assertEq(armed.range, [6.5, 6.5], 'the shown range is capped too, or the card would advertise a load it refuses');
  assertEq(armed.tweakCeiling, { pct: 0.85, kg: 6.5 });
  assert(armed.reason.some(r => /finger-tweak return/i.test(r) && /85%/.test(r) && /ADR-0017/.test(r)), 'the trail says what capped it');
  assert(!('tweakCeiling' in normal), 'an unarmed result keeps its old shape');
});

test('[IB-014] armed can only ever reduce, whatever the rest of the chain does', () => {
  for (const prev of [null, -5, 0, 2, 4, 6.5, 7, 10, 14, 25]) {
    for (const rpe of [6, 8.5, 10]) {
      for (const readinessMultiplier of [1.05, 1, 0.85, 0]) {
        for (const ceilingPct of [0.85, 0.88, 0.91]) {
          const days = prev == null ? [] : [['2026-06-08', { sessionId: 'mon-hangboard-build', exercises: [{ actual: { kg: prev, rpe, sets: 2, reps: 4 } }] }]];
          const at = JSON.stringify({ prev, rpe, readinessMultiplier, ceilingPct });
          const free = chain(BM, { days, readinessMultiplier });
          const armed = chain(armedBm({ ceilingPct }), { days, readinessMultiplier });
          if (readinessMultiplier === 0) {
            assert(armed.restSuggested && armed.suggestedKg === null, `${at}: a rest suggestion stays a rest suggestion`);
            assert(armed.range[1] <= armed.tweakCeiling.kg, `${at}: even the rest branch shows the capped range`);
            continue;
          }
          assert(armed.suggestedKg <= free.suggestedKg, `${at}: armed ${armed.suggestedKg} above unarmed ${free.suggestedKg}`);
          assert(armed.suggestedKg <= armed.tweakCeiling.kg, `${at}: above the ceiling`);
          if (free.suggestedKg <= armed.tweakCeiling.kg) {
            assertEq(armed.suggestedKg, free.suggestedKg, `${at}: a load already under the ceiling is left alone`);
          }
        }
      }
    }
  }
  const light = chain(armedBm(), { days: [['2026-06-08', { sessionId: 'mon-hangboard-build', exercises: [{ actual: { kg: 6, rpe: 8.5 } }] }]], readinessMultiplier: 0.85 });
  assertEq(light.suggestedKg, 4, 'Lighter still takes the load below the ceiling');
  assert(!light.reason.some(r => /finger-tweak/i.test(r)), 'and the trail does not claim a cap that did not bind');
});

test('[IB-014] only hangs are capped, and only from the day the return starts', () => {
  const pull = { kind: 'pullup', pctRange: [0.84, 0.89], rpeRange: [8.5, 9.5], prescribedSets: 5, prescribedReps: 3 };
  assertEq(chain(armedBm(), { exercise: pull }), chain(BM, { exercise: pull }), 'pull-ups must be byte-identical');
  assertEq(chain(armedBm({ armedAt: addIsoDays(BUILD_MON, 1) })), chain(BM), 'a day before arming is untouched');
});

test('[IB-014] while armed the trail never suggests refreshing the benchmark with a max test', () => {
  assert(chain(BM).reason.some(r => /due for a refresh/.test(r)), 'sanity: 14 kg sits above the 13 kg band top, so the note normally shows');
  assert(!chain(armedBm()).reason.some(r => /due for a refresh/.test(r)));
});

test('[IB-014] an assisted hanger is capped toward MORE help', () => {
  const bm = { bodyweight: 70, maxHang20mm: -10, pullup1RM: 0 };
  const days = [['2026-06-08', { sessionId: 'mon-hangboard-build', exercises: [{ actual: { kg: -12, rpe: 8.5 } }] }]];
  assertEq(chain(armedBm({}, bm), { days }).suggestedKg, -19);
});

// ─── the session ──────────────────────────────────────────────────────────

test('[IB-014] every armed hangboard exercise is open-hand, in every phase, with no set taken away', () => {
  let hangs = 0;
  // Repeaters count their sets per grip, and a return folds two grips into one.
  const totalSets = ex => ex.prescribedSets * (/per grip/.test(ex.sets) ? 2 : 1);
  // Tested the day before, so that wk1's Monday is hangs in both plans (ADR-0025).
  const tested = { ...BM, history: [{ date: addIsoDays(START, -1), maxHang20mm: 20, pullup1RM: 30 }] };
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (let d = 0; d < 84; d++) {
      const iso = addIsoDays(START, d);
      const free = Program.build(planOf({}, focus), iso, tested);
      const armed = Program.build(planOf({}, focus), iso, armedBm());
      armed.exercises?.forEach((ex, i) => {
        if (ex.kind !== 'hangboard') return;
        hangs++;
        assertEq(ex.grip, 'open-hand', `${focus} ${iso}`);
        assert(!/crimp/i.test(JSON.stringify(ex)), `${focus} ${iso}: "${ex.name}" still asks for a crimp: ${ex.sets}`);
        assert(!/[+±]\s*\d/.test(ex.sets), `${focus} ${iso}: "${ex.name}" invites adding kg past the cap: ${ex.sets}`);
        assertEq(totalSets(ex), totalSets(free.exercises[i]), 'volume is not a lever here (ADR-0017 §2)');
        if (/^\d+ sets/.test(ex.sets) && !armed.deload) assertEq(parseInt(ex.sets, 10), ex.prescribedSets, 'the text and the set count agree');
        assertEq(ex.prescribedReps, free.exercises[i].prescribedReps);
        assertEq(ex.loadPctRange, free.exercises[i].loadPctRange, 'the band is untouched: the ceiling does the lowering');
      });
    }
  }
  assert(hangs > 20, `fixture should cover many hang days, saw ${hangs}`);
});

test('[IB-014] campus is switched off in place, so exercise positions and logged notes stay lined up', () => {
  for (const [iso, index] of [[BUILD_MON, 2], [PEAK_THU, 1]]) {
    const free = Program.build(planOf(), iso, BM);
    const armed = Program.build(planOf(), iso, armedBm());
    assertEq(free.exercises[index].kind, 'campus', `fixture: ${iso} must prescribe campus at ${index}`);
    assertEq(armed.exercises.length, free.exercises.length);
    assert(!armed.exercises.some(e => e.kind === 'campus'), `${iso}: campus must be gone`);
    const off = armed.exercises[index];
    assert(/campus/i.test(off.name) && /finger-tweak return/i.test(off.prescribed), 'the slot says what is off and why');
    assert(inputVisibility(off).none, 'nothing to log');
    assert(!off.prescribedTarget && !off.rpeRange, 'and no target to chase');
    assert(!/campus/i.test(armed.label), `the session title must not promise it either: ${armed.label}`);
  }
});

test('[IB-014] climbing sessions get an honest note and are otherwise unchanged, but a sore finger catches no dynamic moves', () => {
  const seen = new Set(), still = ex => (ex.kind === 'limit-boulder' ? { ...ex, prescribed: ex.prescribed.replace(/^make the first problem a dynamic one.*? · /, '') } : ex);
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (let d = 0; d < 84; d++) {
      const iso = addIsoDays(START, d);
      const free = Program.build(planOf({}, focus), iso, BM);
      if (!/^(thu|sat)-/.test(free.sessionId)) continue;
      const armed = Program.build(planOf({}, focus), iso, armedBm());
      seen.add(free.sessionId);
      armed.exercises.forEach((ex, i) => {
        if (!['campus', 'hangboard'].includes(free.exercises[i].kind)) assertEq(ex, still(free.exercises[i]), `${focus} ${iso} ${ex.name}`);
      });
      assert(/finger-tweak return/i.test(armed.tweakNote || ''), `${iso} ${free.sessionId}: no note`);
      assert(/doesn't scale down/i.test(armed.tweakNote), 'the note must admit this session was not reduced');
      assertEq(armed.notes.filter(n => n !== armed.tweakNote), free.notes, 'every other note survives, in order');
      assertEq(armed.notes.filter(n => n === armed.tweakNote).length, 1);
    }
  }
  assert(seen.size >= 8, `fixture should cover many climbing sessions, saw ${[...seen]}`);
});

test('[IB-009] no second hard fingerboard day while a return runs, and nothing logged moves', () => {
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (let w = 0; w < 12; w++) {
      const [mon, thu] = [addIsoDays(START, w * 7), addIsoDays(START, w * 7 + 3)];
      const free = Program.build(planOf({}, focus), thu, BM);
      const armed = Program.build(planOf({}, focus), thu, armedBm());
      assert(!armed.exercises.some(e => e.kind === 'hangboard'), `${focus} ${thu}`);
      assertEq(armed.exercises.length, free.exercises.length, `${focus} ${thu}: stored results are matched by index`);
      assertEq(Program.build(planOf({}, focus), mon, armedBm()).exercises.some(e => e.kind === 'hangboard'), w !== 5, `${mon}: Monday's stay, except in the retest week`);
      if (free.exercises[0].kind !== 'hangboard') continue;
      const [off] = armed.exercises;
      assertEq(off.kind, 'switched-off');
      assertEq(off.name, `${free.exercises[0].name} — off`);
      assert(/finger-tweak return/i.test(off.prescribed), 'the slot says why');
      assert(inputVisibility(off).none && !off.loadPctRange && !off.rpeRange, 'nothing to log or chase');
      assertEq(armed.label, free.label.replace('Max hangs + ', ''), 'and the title no longer promises it');
    }
  }
  // The guard counts the week as planned, so a sore finger can't hand Saturday its volume back.
  const sat = '2026-06-27'; // wk8, sport focus: the 4×4s
  assertEq(Program.build(planOf({}, 'sport'), sat, armedBm()).densityNote, Program.build(planOf({}, 'sport'), sat, BM).densityNote);
  assert(Program.build(planOf({}, 'sport'), sat, BM).densityNote, 'fixture: this Saturday is cut');
});

// Half-crimp comes back before the rest (IB-045). A day goes by its own date, so the days before
// it keep the open hand they were done with.
test('[IB-045] once half-crimp is back, the hangs are the usual ones under the cap, and everything else stays off', () => {
  const from = '2026-05-20'; // a Wednesday in wk3: every phase has hangs after it
  const tested = { ...BM, history: [{ date: addIsoDays(START, -1), maxHang20mm: 20, pullup1RM: 30 }] };
  const phases = new Set();
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (let d = 0; d < 92; d++) {
      const iso = addIsoDays(START, d), build = bm => Program.build(planOf({}, focus), iso, bm);
      const free = build(tested), open = build(armedBm({}, tested)), crimp = build(armedBm({ crimpAt: from }, tested));
      if (iso < from || !open.exercises?.some(ex => ex.kind === 'hangboard')) { assertEq(crimp, open, `${focus} ${iso}`); continue; }
      phases.add(crimp.phase);
      crimp.exercises.forEach((ex, i) => {
        if (ex.kind !== 'hangboard') return assertEq(ex, open.exercises[i], `${focus} ${iso}`);
        assertEq(ex, { ...free.exercises[i], sets: free.exercises[i].sets.replace('; ±2–5 kg between sets by margin', '') }, `${focus} ${iso}`);
        assert(/half-crimp/.test(ex.grip), 'fixture');
      });
      assertEq(crimp.label, open.label);
      assert(/half-crimp is back/.test(crimp.tweakNote) && /stay under the cap/.test(crimp.tweakNote), crimp.tweakNote);
      assertEq(crimp.notes, open.notes.map(note => (note === open.tweakNote ? crimp.tweakNote : note)), 'in the same place');
    }
  }
  assertEq([...phases], ['base', 'build', 'peak', 'taper']);
  const at = iso => Loads.tweakCeilingFor({ exercise: HANG, dateISO: iso, benchmarks: armedBm({ ceilingPct: 0.91, crimpAt: from }) });
  assertEq([at('2026-05-18'), at(BUILD_MON)], [{ pct: 0.91, kg: 11.5 }, { pct: 0.91, kg: 11.5 }]);
});

// Four texts list what a return switches off, and none of them reads it from the program.
test('[IB-009] every text that lists what a return switches off names Thursday\'s hangs', () => {
  const said = (el, what) => assert(/campus, max-hang tests.*Thursday's hangs/i.test(el.textContent), `${what}: ${el.textContent.replace(/\s+/g, ' ').trim()}`);
  onDay(BUILD_MON, {}, root => { root.querySelector('[data-tweak-start]').click(); said(screenEl().querySelector('.tweak-does'), 'before starting'); });
  onDay(BUILD_MON, { benchmarks: armedBm() }, root => {
    said([...root.querySelectorAll('[data-tweak-card] > p')].pop(), 'the card');
    said(root.querySelector('[data-tweak-stop-ask]'), 'before stopping');
  });
  onDay(BUILD_MON, { benchmarks: armedBm({ crimpAt: BUILD_MON }) }, root => said([...root.querySelectorAll('[data-tweak-card] > p')].pop(), 'the card with half-crimp back'));
  onDay('2026-06-19', { benchmarks: armedBm({ armedAt: '2026-06-19', lastRampIso: '2026-06-19' }) }, root => {
    setSelectedDate('2026-06-18'); renderToday(root);
    said(root.querySelector('[data-before-tweak]'), 'yesterday\'s Thursday, done late');
  });
});

// The "climb your weak style" cue sends sloper and pinch climbers to crimps/pockets,
// right above a note telling them to skip crimps.
test('[IB-014] no cue points a tweaked finger at crimps or pockets; the open-handed cues still show', () => {
  for (const dominantStyle of ['crimp', 'pocket', 'sloper', 'pinch']) {
    const bm = { ...BM, dominantStyle, dominantAngle: 'steep' };
    const cues = b => ['2026-05-07', '2026-05-09', '2026-06-18', '2026-06-20'].map(iso => Program.build(planOf(), iso, b).styleNote ?? null);
    const free = cues(bm), armed = cues(armedBm({}, bm));
    assert(free.every(Boolean), `fixture: ${dominantStyle} must normally get a cue`);
    if (free[0].includes('crimps')) assertEq(armed, [null, null, null, null], dominantStyle);
    else assertEq(armed, free, dominantStyle);
  }
});

test('[IB-014] being injured can never hand back volume: the density guard still fires', () => {
  // Suppressing campus could drop Thursday below near-max and un-fire the guard.
  const iso = '2026-07-11'; // wk10 Sat, Peak
  const free = Program.build(planOf(), iso, BM);
  const armed = Program.build(planOf(), iso, armedBm());
  assert(free.densityNote, 'fixture: this Saturday must be the third near-max day');
  assertEq(armed.densityNote, free.densityNote);
  assertEq(armed.exercises, free.exercises);
});

test('[IB-014] it composes with a deload, a Lighter day and the rest swap, and leaves rest and light days alone', () => {
  const deload = Program.build(planOf(), '2026-05-25', armedBm()); // wk4 Mon
  assertEq(deload.notes, [deload.deloadNote, deload.tweakNote]);
  assertEq(deload.exercises[0].prescribedSets, 2, 'the deload still cuts sets, 4 → 2');
  assertEq(deload.exercises[0].grip, 'open-hand');

  const lighter = Program.build(planOf(), PEAK_THU, armedBm(), { label: 'lighter' });
  assertEq(lighter.notes, [lighter.readinessNote, lighter.tweakNote]);
  assert(!lighter.exercises.some(e => e.kind === 'campus'));

  // The Peak lactic swap builds a fresh session, so the guard has to run after it.
  const swapped = Program.build(planOf({}, 'sport'), PEAK_THU, armedBm(), { label: 'lighter' });
  assert(/60\/60/.test(swapped.readinessNote) && swapped.notes.includes(swapped.tweakNote), 'the swap must not lose the note');

  const swap = Program.build(planOf(), PEAK_THU, armedBm(), { label: 'suggestRest', acceptRestSwap: true });
  assertEq(swap, Program.build(planOf(), PEAK_THU, BM, { label: 'suggestRest', acceptRestSwap: true }), 'a light day has no finger work to change');
  for (const iso of ['2026-06-16', '2026-06-17', '2026-06-21']) { // Tue, Wed, Sun
    assertEq(Program.build(planOf(), iso, armedBm()), Program.build(planOf(), iso, BM), iso);
  }
});

test('[IB-014] not armed, or before arming, every session is byte-identical', () => {
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (let d = 0; d < 92; d++) {
      const iso = addIsoDays(START, d);
      const free = Program.build(planOf({}, focus), iso, BM);
      assertEq(Program.build(planOf({}, focus), iso, { ...BM, fingerTweak: null }), free, iso);
      assertEq(Program.build(planOf({}, focus), iso, armedBm({ armedAt: addIsoDays(iso, 1) })), free, iso);
    }
  }
});

// A 10s all-out hang is 100% of max: prescribing one mid-return would contradict
// the ceiling outright, so every max-hang test waits for the return to finish.
test('[IB-014] no max-hang test while armed: retest Monday, the post-goal retest and the micro-retest all wait', () => {
  const free = Program.build(planOf(), RETEST_MON, BM);
  const armed = Program.build(planOf(), RETEST_MON, armedBm());
  assertEq(free.exercises.filter(e => /hang on 20mm|repeater test/i.test(e.name)).length, 2, 'fixture: two tests load the edge');
  assertEq(armed.exercises.length, free.exercises.length);
  armed.exercises.forEach((ex, i) => {
    const edgeTest = /hang on 20mm|repeater test/i.test(free.exercises[i].name);
    if (!edgeTest) { assertEq(ex, free.exercises[i], 'the pull-up test and the climbs stay'); return; }
    assert(inputVisibility(ex).none && !ex.optional, `${free.exercises[i].name} must be off`);
    assert(/finger-tweak return/i.test(ex.prescribed));
  });
  assert(armed.tweakNote);
  const crimp = armedBm({ crimpAt: START }); // IB-045: nor once half-crimp is back
  assertEq(Program.build(planOf(), RETEST_MON, crimp), armed);

  const postGoal = addIsoDays(START, 84); // goal day +1
  assertEq(Program.build(planOf(), postGoal, BM).sessionId, 'post-goal-retest', 'fixture');
  const off = Program.build(planOf(), postGoal, armedBm());
  assertEq(off.sessionId, 'out-of-cycle');
  assert(!off.isRetest);
  assertEq(Program.build(planOf(), postGoal, crimp), off);

  const ctx = Program.resolveForSettings(planOf().settings, BUILD_MON);
  assert(Warmup.isMicroRetestDue({ ctx, benchmarks: BM, dateISO: BUILD_MON }), 'fixture: normally due');
  for (const benchmarks of [armedBm(), crimp]) assert(!Warmup.isMicroRetestDue({ ctx, benchmarks, dateISO: BUILD_MON }));
});

// ─── the ramp ─────────────────────────────────────────────────────────────

const A = BUILD_MON;                              // armed here in the ramp cases
const st = (over = {}) => ({ armedAt: A, ceilingPct: 0.85, lastRampIso: A, redFlagsAckAt: A, ...over });
const adv = (state, days, asOfIso, exitPct = 0.92) => TweakReturn.advance(state, { days, asOfIso, exitPct });

test('[IB-014] the ceiling rises one point, once a week, and only off a logged clear check-in', () => {
  const d7 = addIsoDays(A, 7);
  assertEq(adv(st(), [[d7, pain(1)]], d7), st({ ceilingPct: 0.86, lastRampIso: d7 }));
  assertEq(adv(st(), [[addIsoDays(A, 6), pain(1)]], addIsoDays(A, 6)), st(), 'a day early: no step');

  // Missing data never argues for more load (ADR-0017 §5).
  assertEq(adv(st(), [], d7), st(), 'no check-in at all');
  assertEq(adv(st(), [[d7, { readiness: { sleep: 5, soreness: 5, fatigue: 5 } }]], d7), st(), 'readiness without a pain value');
  assertEq(adv(st(), [[addIsoDays(d7, -1), pain(0)]], d7), st(), "yesterday's clear check-in is not today's");
  assertEq(adv(st(), [[d7, { readiness: { pain: { settledByMorning: true } } }]], d7), st(), 'a flag with no number is not a check-in');

  // A month of silence earns one step, not four.
  const d30 = addIsoDays(A, 30);
  assertEq(adv(st(), [[d30, pain(0)]], d30).ceilingPct, 0.86);
  const after = adv(st(), [[d30, pain(0)]], d30);
  assertEq(adv(after, [[d30, pain(0)]], d30), after, 'logging twice in a day steps once');
});

test('[IB-014] pain in the last week holds the ceiling: amber, red, and "worse this morning" alike', () => {
  const d10 = addIsoDays(A, 10);
  const flares = { amber: pain(4), red: pain(7), 'worse this morning at pain 0': pain(0, false), 'worse this morning, no number': { readiness: { pain: { settledByMorning: false } } } };
  for (const [what, log] of Object.entries(flares)) {
    assertEq(adv(st(), [[d10, log]], d10), st(), `${what} today`);
    assertEq(adv(st(), [[addIsoDays(d10, -3), log], [d10, pain(1)]], d10), st(), `${what} three days ago`);
    const clearWeek = adv(st(), [[addIsoDays(d10, -7), log], [d10, pain(1)]], d10);
    assertEq(clearWeek.ceilingPct, 0.86, `${what} a full week ago no longer holds it`);
  }
});

test('[IB-014] correcting a mis-tapped clear check-in takes the step back the same day', () => {
  const d7 = addIsoDays(A, 7);
  const stepped = adv(st(), [[d7, pain(1)]], d7);
  assertEq(stepped.ceilingPct, 0.86);
  const undone = adv(stepped, [[d7, pain(6)]], d7);
  assertEq(undone.ceilingPct, 0.85, 'the step came from a check-in that turned out to be red');
  assertEq(adv(undone, [[d7, pain(1)]], d7).ceilingPct, 0.86, 'and correcting it back re-earns it');
  // The day it starts has no step to take back, however red the pain is.
  assertEq(adv(st(), [[A, pain(8)]], A), st());
  // A flare on a later day holds the ceiling; it does not claw back an earned step.
  const d9 = addIsoDays(A, 9);
  assertEq(adv(stepped, [[d9, pain(6)]], d9), stepped);
});

// A day with its hangs done. Half-crimp comes back before the rest, and the rest after two of
// those in a row without pain (IB-045).
const hung = (log = pain(1), actual = { kg: 11, rpe: 8.5, sets: 2, reps: 4 }) =>
  ({ ...log, exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', actual }, { kind: 'pullup', name: 'Weighted pull-ups', actual: {} }] });

test('[IB-045] where the ceiling meets the phase band, half-crimp comes back under the same cap: 7 clear weeks to Build, 11 to Peak', () => {
  for (const [exitPct, weeks] of [[0.92, 7], [0.96, 11]]) {
    let state = st(), before, iso = A, n = 0;
    while (!state.crimpAt && n < 20) { before = state; iso = addIsoDays(iso, 7); n++; state = adv(state, [[iso, pain(0)]], iso, exitPct); }
    assertEq(n, weeks);
    assertEq(state, { ...before, crimpAt: iso }, 'the grip changes, and nothing else on the same day');
    assert(TweakReturn.armedOn({ fingerTweak: state }, iso), 'the return is still running');
  }
  // Peak → Taper lowers the band under a ceiling already above it: nothing is left
  // to cap, so the next clear check-in is enough, without waiting out the week.
  const late = st({ ceilingPct: 0.95, lastRampIso: addIsoDays(A, 70) });
  const d72 = addIsoDays(A, 72);
  assertEq(adv(late, [], d72, 0.94), late, 'still not without a check-in');
  assertEq(adv(late, [[addIsoDays(d72, -2), pain(4)], [d72, pain(0)]], d72, 0.94), late, 'nor in a week with pain');
  assertEq(adv(late, [[d72, pain(0)]], d72, 0.94), { ...late, crimpAt: d72 });
});

// The stage with half-crimp back, from a Monday on.
const C = addIsoDays(A, 42), onC = n => addIsoDays(C, n);
const cr = (over = {}) => st({ ceilingPct: 0.91, lastRampIso: addIsoDays(A, 35), crimpAt: C, ...over });
const clearOn = n => [onC(n), pain(0)];

test('[IB-045] the rest comes back after two pain-free hang Mondays in a row, on the next clear check-in', () => {
  const two = [[C, hung()], [onC(7), hung()]];
  assertEq(adv(cr(), two.slice(0, 1), C), cr(), 'the first Monday');
  assertEq(adv(cr(), two.slice(0, 1).concat([clearOn(1)]), onC(1)), cr(), 'one is not enough');
  assertEq(adv(cr(), two, onC(7)), cr(), 'the second one has to be over, because the morning after counts too');
  assertEq(adv(cr(), two, onC(8)), cr(), 'and silence ends nothing');
  const over = adv(cr(), [...two, clearOn(8)], onC(8));
  assertEq(over, cr({ endedAt: onC(8) }));
  // Over from that day on, while the days it did cover keep the session they had.
  const on = d => !!TweakReturn.armedOn({ fingerTweak: over }, d);
  assertEq([addIsoDays(A, -1), A, onC(7), onC(8), onC(9)].map(on), [false, true, true, false, false]);
  // The phase does not matter any more: a heavier one only keeps the cap below its own range.
  for (const exitPct of [0.92, 0.94, 0.96]) assertEq(adv(cr(), [...two, clearOn(8)], onC(8), exitPct), over, `exit ${exitPct}`);
  assertEq(adv(cr(), [...two, clearOn(14)], onC(14)), cr({ endedAt: onC(14) }), 'a check-in on Mondays only is enough');
});

test('[IB-045] which Mondays count: hangs that were done, with a clear check-in that day, and no pain since', () => {
  const ends = (...days) => { const last = days[days.length - 1][0]; return adv(cr(), days, last).endedAt === last; };
  const mon = (n, day) => [onC(7 * n), day];
  assert(ends(mon(0, hung()), mon(1, hung()), clearOn(8)), 'fixture');
  const no = {
    'hangs, but no check-in': hung({}), 'amber pain': hung(pain(4)), 'red pain': hung(pain(7)), 'worse this morning': hung(pain(0, false)),
  };
  for (const [what, day] of Object.entries(no)) {
    assert(!ends(mon(0, hung()), mon(1, day), clearOn(8)), what);
    assert(!ends(mon(0, hung()), mon(1, day), mon(2, hung()), clearOn(15)), `${what}: the count starts again`);
    assert(ends(mon(0, day), mon(1, hung()), mon(2, hung()), clearOn(15)), `${what}: and two after it are enough`);
  }
  const none = {
    'a Monday off': pain(0), 'only a note on the hangs': { ...hung(pain(0), {}), exercises: [{ kind: 'hangboard', name: 'x', actual: {}, notes: 'skipped' }] },
    'a hang test that was off': { ...pain(0), exercises: [{ kind: 'switched-off', name: 'Max-hang test — off', actual: {} }, { kind: 'pullup', name: 'x', actual: { kg: 15 } }] },
  };
  for (const [what, day] of Object.entries(none)) {
    assert(!ends(mon(0, hung()), mon(1, day), clearOn(8)), `${what} is no hang Monday`);
    assert(ends(mon(0, hung()), mon(1, day), mon(2, hung()), clearOn(15)), `${what}, and the row goes on after it`);
  }
  assert(ends(mon(0, hung()), mon(1, { ...hung(pain(1), {}), status: 'completed' }), clearOn(8)), 'marked completed, without numbers');
  // Pain on any other day starts the count again, also when it is filled in later.
  for (const n of [1, 3, 6]) assert(!ends(mon(0, hung()), [onC(n), pain(3)], mon(1, hung()), clearOn(8)), `pain ${n} days after the first`);
  assert(!ends(mon(0, hung()), mon(1, hung()), [onC(8), pain(0, false)], clearOn(9)), 'worse the morning after the second');
  // Two in a row are two in a row: from then on only pain can start the count again.
  assert(ends(mon(0, hung()), mon(1, hung()), mon(2, hung({})), clearOn(15)), 'a third without a check-in');
  assert(!ends(mon(0, hung()), mon(1, hung()), mon(2, hung(pain(4))), clearOn(15)), 'a third with pain');
  // Open-handed Mondays from before don't count.
  assert(!ends([onC(-7), hung()], mon(0, hung()), clearOn(1)));
  // Two plans are one finger: hangs in one log, the check-in in the other.
  const { readiness, ...noCheckIn } = hung();
  assert(ends(mon(0, noCheckIn), mon(0, pain(0)), mon(1, pain(0)), mon(1, noCheckIn), clearOn(8)));
  assert(!ends(mon(0, hung()), mon(0, pain(5)), mon(1, hung()), clearOn(8)), 'pain in either one is pain');
  assert(!ends(mon(0, pain(5)), mon(0, hung()), mon(1, hung()), clearOn(8)), 'in any order');
});

test('[IB-045] hangs already done open-handed that day: half-crimp comes back the day after, and that Monday does not count', () => {
  const due = cr({ crimpAt: undefined }), done = hung();
  for (const day of [done, { ...pain(0), status: 'completed', exercises: hung(pain(0), {}).exercises }]) assertEq(adv(due, [[C, day]], C), { ...due, crimpAt: onC(1) });
  assertEq(adv(due, [[C, pain(0)], [C, done]], C).crimpAt, onC(1), 'in the log of another plan as well');
  assertEq(adv(due, [[onC(-7), done], [C, pain(0)]], C).crimpAt, C, "last week's hangs don't matter");
  const later = cr({ crimpAt: onC(1) });
  assertEq(adv(later, [[C, done], [onC(7), hung()], clearOn(8)], onC(8)), later);
  assert(adv(later, [[onC(7), hung()], [onC(14), hung()], clearOn(15)], onC(15)).endedAt);
});

test('[IB-045] a painful correction takes back what the check-in brought that day: half-crimp, or the end', () => {
  const due = cr({ crimpAt: undefined }), two = [[C, hung()], [onC(7), hung()]], d8 = onC(8), d9 = onC(9);
  const back = adv(due, [[C, pain(1)]], C), over = adv(cr(), [...two, clearOn(8)], d8);
  assertEq([back.crimpAt, over.endedAt], [C, d8], 'fixture');
  assertEq([adv(back, [[C, pain(2)]], C), adv(over, [...two, [d8, pain(2)]], d8)], [back, over], 'another clear value changes nothing');
  for (const log of [pain(4), pain(7), pain(1, false)]) {
    assertEq(adv(back, [[C, log]], C), due, 'open-handed again, at the cap it had');
    assertEq(adv(due, [[C, pain(1)]], C), back, 'and a clear value brings half-crimp back again');
    assertEq(adv(adv(due, [[C, hung(pain(0))]], C), [[C, hung(log)]], C), due, 'also when it was to come the day after');
    const running = adv(over, [...two, [d8, log]], d8);
    assertEq(running, cr(), 'running again, still with half-crimp');
    assertEq(adv(running, [...two, clearOn(8)], d8), over);
  }
  assertEq(adv(due, [[C, pain(4)], clearOn(1)], onC(1)), due, 'real pain that day: a week open-handed first');
  assertEq(adv(back, [[onC(2), pain(7)]], onC(2)), back, 'pain on a later day only starts the count again');
  assertEq(adv(over, [...two, clearOn(8), [d9, pain(7)]], d9), over, 'the day after the end, new pain needs a new start and its red-flag check');
  // A return that finished under the old rule, on the day the app was updated.
  assertEq(adv(st({ ceilingPct: 0.92, lastRampIso: C, endedAt: C }), [[C, pain(5)]], C), st({ ceilingPct: 0.91, lastRampIso: onC(-7) }));
});

test('[IB-014] it always ends: a year of pain-free hang Mondays finishes from any ceiling, and pain never raises it', () => {
  for (const exitPct of [0.92, 0.94, 0.96]) {
    for (let start = 85; start <= 97; start++) {
      let state = st({ ceilingPct: start / 100 }), iso = A, n = 0, last = state.ceilingPct;
      const days = [];
      while (!state.endedAt && n < 52) {
        iso = addIsoDays(iso, 7); n++;
        assertEq(adv(state, [...days, [iso, hung(pain(4))]], iso, exitPct), state, `pain moved something at ${last}`);
        state = adv(state, [...days, [iso, pain(2)]], iso, exitPct);
        days.push([iso, hung(pain(2))]);
        if (!state.crimpAt) { assert(state.ceilingPct > last && state.ceilingPct < exitPct); last = state.ceilingPct; }
        else assertEq(state.ceilingPct, last, 'the cap stays where it is once half-crimp is back');
      }
      assertEq(state.endedAt, iso, `${start}% never finished at ${exitPct}`);
      assertEq(daysBetween(state.crimpAt, state.endedAt), 14);
    }
  }
});

test('[IB-014] progress() says what the ceiling is waiting for, and what a clear check-in would do', () => {
  const at = (days, asOfIso, state = st(), exitPct = 0.92) => TweakReturn.progress(state, { days, asOfIso, exitPct });
  const d3 = addIsoDays(A, 3), d7 = addIsoDays(A, 7), d9 = addIsoDays(A, 9);
  assertEq(at([], d3), { status: 'waiting', nextIso: d7, flareIso: null, nextPct: 0.86 });
  assertEq(at([], d9), { status: 'log-pain', nextIso: d7, flareIso: null, nextPct: 0.86 });
  assertEq(at([[d7, pain(5)]], d9), { status: 'held', nextIso: addIsoDays(d7, 7), flareIso: d7, nextPct: 0.86 });
  // Pain on the day it started is why it started, not a hold on top of it.
  assertEq(at([[A, pain(8)]], d3), { status: 'waiting', nextIso: d7, flareIso: null, nextPct: 0.86 });
  // Future-dated entries (another device's clock) say nothing about today.
  assertEq(at([[addIsoDays(d3, 2), pain(8)]], d3), { status: 'waiting', nextIso: d7, flareIso: null, nextPct: 0.86 });
  // After the last step comes half-crimp, and a ceiling already at the band has nothing to wait for.
  assertEq(at([], d9, st({ ceilingPct: 0.91 })).nextPct, null);
  assertEq(at([], d3, st({ ceilingPct: 0.95 }), 0.94), { status: 'log-pain', nextIso: d3, flareIso: null, nextPct: null });
});

test('[IB-045] progress() counts the pain-free hang Mondays, and says from when a check-in ends the return', () => {
  const at = (n, ...days) => TweakReturn.progress(cr(), { days, asOfIso: onC(n), exitPct: 0.92 });
  const count = row => ({ status: 'crimp', row });
  assertEq(at(0), count(0));
  assertEq(at(0, [C, hung()]), count(1), 'counted the same day');
  assertEq(at(3, [C, hung()], clearOn(3)), count(1));
  assertEq(at(7, [C, hung()], [onC(7), hung({})]), count(1), 'hangs before the check-in: today can still be logged');
  assertEq(at(8, [C, hung()], [onC(7), hung({})]), count(0), 'the day after, that is a Monday without a check-in');
  assertEq(at(5, [C, hung()], [onC(5), pain(4)]), count(0), 'pain today shows at once');
  assertEq(at(5, [C, hung()], [onC(6), pain(8)]), count(1), 'a date still to come says nothing about today');
  const two = [[C, hung()], [onC(7), hung()]];
  const over = status => ({ status, nextIso: onC(8), flareIso: null, nextPct: null });
  assertEq(at(7, ...two), over('waiting'));
  assertEq(at(8, ...two), over('log-pain'));
  assertEq(at(21, ...two, [onC(14), hung()]), over('log-pain'), 'a third one changes nothing');
});

// ─── the signal ───────────────────────────────────────────────────────────

test('[IB-014] pain-red finally offers an action, behind the red-flag screen; amber still only advises', () => {
  const red = Monitoring.painCheckInSignal({ value: 7 });
  assertEq(red.actionKey, 'start-tweak-return');
  assert(Monitoring.signalHasAccept(red));
  assert(Monitoring.acceptNeedsRedFlagScreen(red), 'it must never be a bare one-tap accept');
  assertEq(red.guide, 'finger-tweak', 'the guide stays');
  assertEq(Monitoring.acceptSettingsPatch(red, {}, A), null, 'the state is the athlete\'s, not a plan setting');

  const amber = Monitoring.painCheckInSignal({ value: 4 });
  assert(!Monitoring.signalHasAccept(amber));
  const early = { actionKey: 'early-deload' };
  assert(Monitoring.signalHasAccept(early) && !Monitoring.acceptNeedsRedFlagScreen(early), 'the early deload is still one tap');

  const signals = tweakArmed => Monitoring.activeSignals({ days: [], benchmarkHistory: [], dayLog: pain(7), asOfIso: A, tweakArmed });
  assertEq(signals(false).painCheckIn.actionKey, 'start-tweak-return');
  const whileArmed = signals(true).painCheckIn;
  assert(!Monitoring.signalHasAccept(whileArmed), 'already running: nothing to start');
  assert(/skipping today/.test(whileArmed.message) && whileArmed.guide, 'but red pain still says skip today, with the guide');
});

test('[IB-014] dismissing an amber warning does not hide a red one later that day', () => {
  const active = dayLog => Monitoring.activeSignals({ days: [], benchmarkHistory: [], dayLog, asOfIso: A }).painCheckIn;
  const amberDay = Monitoring.dismissPatch(pain(4), 'painCheckIn', active(pain(4)));
  assertEq(active(amberDay), null, 'the amber one stays dismissed');
  const redDay = { ...amberDay, ...pain(8) };
  assertEq(active(redDay)?.actionKey, 'start-tweak-return');
  assertEq(active(Monitoring.dismissPatch(redDay, 'painCheckIn', active(redDay))), null, 'red can be dismissed as well');
  assertEq(active({ ...pain(8), dismissedSignals: { painCheckIn: true } }), null, 'the shape stored before this still counts');
});

test('[IB-014] RPE drift does not send an armed athlete to a micro-retest', () => {
  const days = [
    ['2026-06-01', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 6, rpe: 9.5 } }] }],
    ['2026-06-08', { exercises: [{ kind: 'hangboard', rpeRange: [8, 9], actual: { kg: 6, rpe: 9.5 } }] }],
  ];
  const drift = tweakArmed => Monitoring.activeSignals({ days, benchmarkHistory: [], dayLog: {}, asOfIso: A, tweakArmed }).rpeDrift;
  assert(/with a micro-retest/i.test(drift(false).action), 'unarmed wording unchanged');
  assert(drift(true), 'the drift itself is still worth knowing');
  assert(/no max test/i.test(drift(true).action), drift(true).action);
});

// ─── Today and Log ────────────────────────────────────────────────────────

test('[IB-014] Today: red pain → banner → red-flag screen → armed, and nothing is armed before the last tap', () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) } }, root => {
    const btn = root.querySelector('[data-signal-accept="painCheckIn"]');
    assert(btn, 'the pain-red banner needs an accept');
    assert(root.querySelector('[data-signal-banner="painCheckIn"] [data-guide="finger-tweak"]'), 'and keeps the guide');
    btn.click();
    assert(screenEl(), 'accepting opens the red-flag screen');
    assertEq(tweakState(), null, 'opening it arms nothing');
    assert(screenEl().querySelector('.wizard-foot').inert, 'nor can the second half of a double tap');
    for (const flag of [/pop or snap/i, /swelling/i, /bruis/i, /bowstring/i, /at rest/i, /strength/i, /range of motion/i, /1–2 weeks/, /numb/i, /locks/i]) {
      assert(flag.test(screenEl().textContent), `the screen must ask about ${flag}`);
    }
    screenEl().querySelector('[data-tweak-none]').click();
    assertEq(tweakState(), { armedAt: BUILD_MON, ceilingPct: 0.85, lastRampIso: BUILD_MON, redFlagsAckAt: BUILD_MON });
    assert(!screenEl(), 'the screen closes');
    assert(root.querySelector('[data-tweak-card]'), 'and Today now shows the return');
    assert(root.querySelector('[data-signal-banner="painCheckIn"]'), 'today is still a red-pain day, so that advice stays');
    assert(!root.querySelector('[data-signal-accept="painCheckIn"]'));
  });
});

test('[IB-014] Today: any red flag refuses to arm and says to stop loading and get evaluated', () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) } }, root => {
    root.querySelector('[data-signal-accept="painCheckIn"]').click();
    screenEl().querySelector('[data-tweak-flagged]').click();
    assertEq(tweakState()?.armedAt, undefined);
    assert(/stop loading/i.test(screenEl().textContent) && /evaluated/i.test(screenEl().textContent));
    assert(!screenEl().querySelector('[data-tweak-none]'), 'no way to arm from the refusal');
    screenEl().querySelector('[data-close]').click();
    assert(!screenEl());
    assertEq(tweakState()?.armedAt, undefined);
    assert(root.querySelector('[data-signal-banner="painCheckIn"]'), 'the warning is not dismissed by refusing');
  });
});

// ─── IB-045: a red flag that was ticked stays on Today until the finger has been checked ───

const FLAGGED = { ...BM, fingerTweak: { flaggedAt: BUILD_MON } };
const reminder = root => root.querySelector('[data-red-flag]');

test('[IB-045] Today: a ticked red flag stays as one red reminder with one button, and is kept before the screen is closed', () => {
  for (const [iso, from] of [[BUILD_MON, '[data-signal-accept="painCheckIn"]'], ['2026-06-19', '[data-tweak-start]']]) onDay(iso, { days: iso === BUILD_MON ? { [iso]: pain(7) } : {} }, root => {
    assert(!reminder(root), 'fixture');
    root.querySelector(from).click();
    screenEl().querySelector('[data-tweak-flagged]').click();
    assertEq(tweakState(), { flaggedAt: iso }, 'the back gesture closes the screen without another tap');
    assert(/Today/.test(screenEl().textContent), 'the screen says where the reminder is');
    screenEl().dispatchEvent(new Event('cancel', { cancelable: true }));
    assertEq(root.querySelectorAll('[data-red-flag]').length, 1);
    assert(reminder(root).classList.contains('major'), 'red');
    assertEq(reminder(root).querySelectorAll('button').length, 1);
    const text = reminder(root).textContent;
    assert(text.includes(iso === BUILD_MON ? 'Mon 15 Jun' : 'Fri 19 Jun') && /hangs, campus and hard crimping/.test(text), text);
    assert(!root.querySelector('[data-tweak-start], [data-signal-accept="painCheckIn"]'), 'and nothing on the page offers a return now');
  });
});

test('[IB-045] Today: the reminder is on every kind of page, also weeks later, but not on another day\'s page', () => {
  const pages = { '2026-06-16': 'a light Tuesday', '2026-06-17': 'a rest day', '2026-06-18': 'a Thursday', '2026-07-25': 'the day before the goal', '2026-07-29': 'the retest after the goal', '2026-08-20': 'a cycle that is over', '2026-04-20': 'before the cycle' };
  for (const [iso, page] of Object.entries(pages)) onDay(iso, { benchmarks: FLAGGED }, root => assertEq(root.querySelectorAll('[data-red-flag]').length, 1, page));
  onDay(BUILD_MON, { benchmarks: FLAGGED, settings: { startDate: null } }, root => assert(/Set up your cycle/.test(root.textContent) && reminder(root), 'a plan without a date'));
  onDay(BUILD_MON, { benchmarks: FLAGGED }, root => {
    setSelectedDate('2026-06-18');
    renderToday(root);
    assert(!reminder(root), 'like the other banners');
  });
});

test('[IB-045] a red flag starts no return and changes nothing in the plan, and a return that is over stays on record', () => {
  for (const iso of Program.planDays(planOf().settings)) assertEq(Program.build(planOf(), iso, FLAGGED), Program.build(planOf(), iso, BM), iso);
  assertEq(chain(FLAGGED), chain(BM));
  const over = armedBm({ endedAt: '2026-06-01' }).fingerTweak;
  assertEq(TweakReturn.flag(over, BUILD_MON), { ...over, flaggedAt: BUILD_MON }, 'the days of that return keep their sessions');
  assertEq(TweakReturn.unflag(TweakReturn.flag(over, BUILD_MON)), over);
  assertEq(TweakReturn.unflag(TweakReturn.flag(null, BUILD_MON)), null);
  assertEq(TweakReturn.unflag(null), null, 'answered on the other device while this screen was open');
});

test('[IB-045] Today: "It has been checked" offers the return, and only an answer takes the reminder away', () => {
  const later = '2026-06-25', open = root => reminder(root).querySelector('button').click();
  onDay(later, { benchmarks: FLAGGED }, root => {
    open(root);
    assert(screenEl().querySelector('.wizard-foot').inert, 'the second half of a double tap answers nothing');
    assert(!screenEl().querySelector('.tweak-flags'), 'not the list again: a pop that was felt stays a yes');
    assert(/checked the finger/.test(screenEl().textContent) && /85%/.test(screenEl().textContent), screenEl().textContent);
    screenEl().querySelector('.wizard-top [data-close]').click();
    assertEq([tweakState(), !!reminder(root)], [{ flaggedAt: BUILD_MON }, true], 'Cancel');
    open(root);
    screenEl().dispatchEvent(new Event('cancel', { cancelable: true }));
    assertEq([tweakState(), !!reminder(root)], [{ flaggedAt: BUILD_MON }, true], 'Escape');
    open(root);
    screenEl().querySelector('[data-tweak-unflag]').click();
    assertEq([tweakState(), !!reminder(root), !!screenEl()], [null, false, false], 'no return needed');
    assert(root.querySelector('[data-tweak-start]'), 'and one can be started by hand again');
  });
  onDay(later, { benchmarks: FLAGGED }, root => {
    open(root);
    screenEl().querySelector('[data-tweak-none]').click();
    assertEq(tweakState(), TweakReturn.arm(later, 0.85));
    assert(!reminder(root) && root.querySelector('[data-tweak-card]'), 'the return took its place');
  });
});

test('[IB-045] while a red flag is open, no other advice offers a return or asks for a max hang', () => {
  const tooHard = kg => ({ exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', rpeRange: [8, 9], actual: { kg, rpe: 9.5 } }] });
  const days = { '2026-06-01': tooHard(6), '2026-06-08': tooHard(6), [BUILD_MON]: pain(7) };
  const advice = (benchmarks, render, sel) => { let el; onDay(BUILD_MON, { benchmarks, days, render }, root => { el = ['painCheckIn', 'rpeDrift'].map(key => root.querySelector(sel(key)).cloneNode(true)); }); return el; };
  for (const [render, sel, accept] of [[renderToday, key => `[data-signal-banner="${key}"]`, '[data-signal-accept]'], [renderLog, key => `[data-log-signal="${key}"]`, '[data-log-signal-accept]']]) {
    assert(advice(BM, render, sel)[0].querySelector(accept), 'fixture: red pain offers one');
    const [red, drift] = advice(FLAGGED, render, sel);
    assert(!red.querySelector(accept) && red.querySelector('[data-guide]') && /skipping today/.test(red.textContent), 'the pain advice stays, with the guide');
    assert(/no max test/i.test(drift.textContent), drift.textContent);
  }
  const quiet = Monitoring.activeSignals({ days: Object.entries(days).slice(0, 2), benchmarkHistory: [], dayLog: {}, asOfIso: A, flagged: true });
  assert(/no max test/i.test(quiet.rpeDrift.action), 'also without pain today');
});

test('[IB-045] Log: a red flag ticked there takes the offer away at once', () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) }, render: renderLog }, root => {
    root.querySelector('[data-log-signal-accept="painCheckIn"]').click();
    screenEl().querySelector('[data-tweak-flagged]').click();
    screenEl().querySelector('[data-close]').click();
    assertEq(tweakState(), { flaggedAt: BUILD_MON });
    assert(root.querySelector('[data-log-signal="painCheckIn"]') && !root.querySelector('[data-log-signal-accept]'));
  });
});

test('[IB-045] a finger that goes on the day a return finished: the page says stop, not that normal hangs are back', () => {
  const finished = armedBm({ ceilingPct: 0.92, lastRampIso: BUILD_MON, endedAt: BUILD_MON });
  onDay(BUILD_MON, { benchmarks: finished, days: { [BUILD_MON]: pain(1) } }, root => {
    assert(/hangs, campus and max-hang tests are back/.test(root.querySelector('[data-tweak-card]').textContent), 'fixture');
    root.querySelector('[data-tweak-start]').click();
    screenEl().querySelector('[data-tweak-flagged]').click();
    screenEl().querySelector('[data-close]').click();
    assert(reminder(root) && !root.querySelector('[data-tweak-card]'));
    assertEq(tweakState(), { ...finished.fingerTweak, flaggedAt: BUILD_MON });
    root.querySelector('button[data-pain-pill][data-val="7"]').click();
    assert(tweakState().ceilingPct === 0.91 && !tweakState().endedAt && reminder(root), 'the pain brings the cap back, and the reminder stays');
  });
});

test('[IB-014] Today: cancelling the screen, by button or Escape, changes nothing', () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) } }, root => {
    root.querySelector('[data-signal-accept="painCheckIn"]').click();
    screenEl().querySelector('[data-close]').click();
    assert(!screenEl());
    root.querySelector('[data-signal-accept="painCheckIn"]').click();
    // What the browser sends a dialog for Escape and for a phone's back gesture.
    screenEl().dispatchEvent(new Event('cancel', { cancelable: true }));
    assert(!screenEl());
    assertEq(tweakState(), null);
  });
});

test('[IB-112] Today: "Read the guide" opens the guide over the page, with every red flag in it, and closing it changes nothing', () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) } }, root => {
    const btn = root.querySelector('[data-signal-banner="painCheckIn"] [data-guide]');
    btn.focus(); // what a tap does
    btn.click();
    assertEq(btn.textContent, 'Read the guide', 'beside the button that starts a return');
    assert(guideEl().matches(':modal') && guideEl().contains(document.activeElement), 'it opens over the page, at its heading');
    assertEq(document.activeElement.textContent, 'After a finger tweak');
    const flags = el => [...el.querySelectorAll('.tweak-flags li')].map(li => li.textContent);
    assertEq(flags(guideEl()).length, 6);
    assert(/not medical advice/i.test(guideEl().textContent));
    guideEl().querySelector('[data-close]').click();
    assert(!guideEl() && root.contains(btn), 'back on the same page');
    assertEq(document.activeElement, btn, 'at the button it was opened with');
    assertEq(getComputedStyle(btn).pointerEvents, 'none', 'a double tap on Close does nothing on that page');

    root.querySelector('[data-signal-accept="painCheckIn"]').click();
    const asked = flags(screenEl());
    screenEl().querySelector('[data-guide]').click();
    assertEq(flags(guideEl()), asked, 'the guide and the question before a return name the same signs');
    guideEl().dispatchEvent(new Event('cancel', { cancelable: true }));
    assert(!guideEl() && screenEl().open, 'Escape goes back to the question');
    screenEl().querySelector('[data-tweak-flagged]').click();
    screenEl().querySelector('[data-guide]').click();
    assert(guideEl().open, 'also from the advice to stop');
    assertEq(tweakState(), { flaggedAt: BUILD_MON });
  });
});

test('[IB-112] a moment after a screen has closed, the page takes taps again', async () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) } }, root => {
    root.querySelector('[data-signal-banner="painCheckIn"] [data-guide]').click();
    guideEl().querySelector('[data-close]').click();
  });
  assertEq(document.body.style.pointerEvents, 'none', 'fixture: it takes none at first');
  await new Promise(done => setTimeout(done, 600));
  assertEq(document.body.style.pointerEvents, '');
});

test('[IB-014] Today: logging red pain shows the banner straight away, and open cards are left alone', () => {
  onDay(BUILD_MON, {}, root => {
    assert(!root.querySelector('[data-signal-banner]'), 'fixture: a quiet day');
    const card = root.querySelector('[data-ex="1"]');
    card.open = true;
    root.querySelector('button[data-pain-pill][data-val="7"]').click();
    assert(root.querySelector('[data-signal-accept="painCheckIn"]'), 'the banner must not wait for the next visit');
    assert(root.contains(card) && card.open, 'the rest of the page is not rebuilt under the athlete');
    root.querySelector('button[data-pain-pill][data-val="1"]').click();
    assert(!root.querySelector('[data-signal-banner="painCheckIn"]'), 'correcting the value clears it again');
  });
});

test('[IB-014] Today and Log: red pain shows again after an amber warning was dismissed', () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(4) } }, root => {
    root.querySelector('[data-signal-dismiss="painCheckIn"]').click();
    assert(!root.querySelector('[data-signal-banner="painCheckIn"]'), 'fixture: dismissed');
    root.querySelector('button[data-pain-pill][data-val="8"]').click();
    assert(root.querySelector('[data-signal-accept="painCheckIn"]'), 'Today');
  });
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(4) }, render: renderLog }, root => {
    root.querySelector('[data-log-signal-dismiss="painCheckIn"]').click();
    assert(!root.querySelector('[data-log-signal="painCheckIn"]'), 'fixture: dismissed');
    Storage.setDay(BUILD_MON, pain(8));
    renderLog(root);
    assert(root.querySelector('[data-log-signal-accept="painCheckIn"]'), 'Log');
  });
});

test('[IB-014] Today: a tweak that never got a pain value can be started by hand, today only', () => {
  onDay(BUILD_MON, {}, root => {
    root.querySelector('[data-tweak-start]').click();
    screenEl().querySelector('[data-tweak-none]').click();
    assertEq(tweakState().armedAt, BUILD_MON);
    assert(!root.querySelector('[data-tweak-start]'), 'nothing to start once it runs');
    Storage.setGlobalBenchmarks({ fingerTweak: null });
    setSelectedDate('2026-06-18');
    renderToday(root);
    assert(!root.querySelector('[data-tweak-start]'), 'not from a browsed date');
  });
});

test('[IB-014] Today: a rest day offers the same start, since a tweak often shows the morning after', () => {
  onDay('2026-06-19', {}, root => { // the Friday after a limit-bouldering Thursday
    assert(/recovery checklist/i.test(root.textContent), 'fixture');
    root.querySelector('[data-tweak-start]').click();
    screenEl().querySelector('[data-tweak-none]').click();
    assertEq(tweakState().armedAt, '2026-06-19');
    assert(root.querySelector('[data-tweak-card]') && !root.querySelector('[data-tweak-start]'));
  });
});

test('[IB-014] Today: the card shows the cap and what it is waiting for, and labels its numbers as convention', () => {
  const due = armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' });
  onDay(BUILD_MON, { benchmarks: due }, root => {
    const card = root.querySelector('[data-tweak-card]');
    assert(/85%/.test(card.textContent) && /6\.5 kg/.test(card.textContent) && /Instead of the step to 92%, half-crimp comes back/.test(card.textContent), card.textContent);
    assert(/log your pain to progress the return/i.test(card.textContent));
    assert(/start, the one-point weekly step and the two Mondays are this app's\s+convention/.test(card.textContent), 'KG-C7: the numbers are disclosed as unvalidated');
    assert(card.querySelector('[data-guide="finger-tweak"]'));
  });
  onDay(BUILD_MON, { benchmarks: armedBm({ armedAt: BUILD_MON, lastRampIso: BUILD_MON }) }, root => {
    const card = root.querySelector('[data-tweak-card]');
    assert(/22 Jun/.test(card.textContent), 'the next step has a date');
    assert(!/log your pain to progress/i.test(card.textContent), 'and nothing to do before it');
  });
  onDay(BUILD_MON, { benchmarks: due, days: { '2026-06-13': pain(5) } }, root => {
    const text = root.querySelector('[data-tweak-card]').textContent;
    assert(/13 Jun/.test(text) && /20 Jun/.test(text), `a hold names the pain day and when it lifts: ${text}`);
  });
  // The next check-in is that step, also above the phase's band already (Peak → Taper): "the step
  // to 92%" beside "capped at 94%" would read as a mistake.
  for (const [ceilingPct, shown] of [[0.94, /94%/], [0.91, /91%/]]) onDay(BUILD_MON, { benchmarks: armedBm({ ceilingPct }) }, root => {
    const text = root.querySelector('[data-tweak-card]').textContent;
    assert(shown.test(text) && !/92%/.test(text) && /brings half-crimp back, under the same cap/.test(text) && !/ends the return/.test(text), text);
  });
});

test('[IB-014] Today: an assisted hanger is told the least help to use, not "up to" a negative number', () => {
  onDay(BUILD_MON, { benchmarks: armedBm({}, { bodyweight: 70, maxHang20mm: -10, pullup1RM: 0 }) }, root => {
    const text = root.querySelector('[data-ex="0"]').textContent;
    assert(/at least 19 kg of assistance/.test(text) && !/up to -/.test(text), text);
  });
});

test('[IB-014] Today: a check-in that finished the return can still be corrected that day', () => {
  // On the rest day the pain row sits in the return's own card, so that card has to stay.
  const crimpAt = '2026-05-25', days = { [crimpAt]: hung(), '2026-06-01': hung() };
  for (const iso of [BUILD_MON, '2026-06-17']) {
    onDay(iso, { benchmarks: armedBm({ ceilingPct: 0.91, lastRampIso: '2026-05-18', crimpAt }), days }, root => {
      const card = () => root.querySelector('[data-tweak-card]')?.textContent ?? 'no card';
      const campus = () => /Campus warmup/.test(root.textContent);
      root.querySelector('button[data-pain-pill][data-val="1"]').click();
      assertEq(tweakState().endedAt, iso);
      assert(/Finished today/.test(card()) && !/capped/.test(card()), `${iso}: ${card()}`);
      assertEq(campus(), iso === BUILD_MON, 'the normal session is back');
      const worse = root.querySelector('[data-pain-worse]');
      worse.checked = true; worse.dispatchEvent(new Event('change', { bubbles: true }));
      assert(/capped at 91%/.test(card()) && !campus(), `${iso}, running again: ${card()}`);
      assert(!tweakState().endedAt && root.querySelector('[data-tweak-stop]') && /running again/.test(lastToast()), lastToast());
      assert(!root.querySelector('[data-signal-accept="painCheckIn"]'), 'so there is nothing to start');
    });
  }
  onDay('2026-06-16', { benchmarks: armedBm({ endedAt: BUILD_MON }) }, root =>
    assert(!root.querySelector('[data-tweak-card]') && root.querySelector('[data-tweak-start]'), 'the day after, it is simply over'));
});

const rxRow = (root, i, name) => [...root.querySelectorAll(`[data-ex="${i}"] .rx-row`)].find(r => r.textContent.trim().toLowerCase().startsWith(name))?.textContent ?? '';
const tapPain = (root, value) => root.querySelector(`button[data-pain-pill][data-val="${value}"]`).click();
const lastToast = () => [...document.querySelectorAll('.toast')].pop()?.textContent ?? '';

test('[IB-045] Today: on the test Monday of a new cycle, the last check-in brings half-crimp back and not a max', () => {
  const benchmarks = armedBm({ armedAt: addIsoDays(START, -49), ceilingPct: 0.91, lastRampIso: addIsoDays(START, -7) });
  onDay(START, { benchmarks }, root => {
    const card = () => root.querySelector('[data-tweak-card]').textContent;
    assert(/open-hand/.test(rxRow(root, 0, 'grip')) && /Hangs are open-hand and capped at 91%/.test(card()), 'fixture');
    tapPain(root, 0);
    assertEq(tweakState(), { ...benchmarks.fingerTweak, crimpAt: START });
    assert(!/Max 10s hang/.test(root.textContent), 'the first crimp hang after weeks open-handed must not be a max');
    for (const i of [0, 1]) assert(/half-crimp \+ open-crimp/.test(rxRow(root, i, 'grip')), rxRow(root, i, 'grip'));
    assert(/half-crimp is back/.test(root.querySelector('.deload-note')?.textContent ?? ''), 'and the session says so');
    assert(/Half-crimp is back/.test(card()) && /0 of 2/.test(card()), card());
    assert(/usual grips, still capped at 91% of your max \(up to 11\.5 kg added\)/.test(card()), card());
    assert(!/open-hand|Instead of the step|then bring back/.test(card().split('About')[0]), 'and nothing of the first stage is left');
    assert(/half-crimp/i.test(lastToast()) && /same cap/.test(lastToast()), lastToast());
    tapPain(root, 4);
    assertEq(tweakState(), benchmarks.fingerTweak, 'a corrected mis-tap takes it back');
    assert(/open-hand/.test(rxRow(root, 0, 'grip')) && /open-hand/.test(lastToast()), lastToast());
  });
});

test('[IB-045] Today: the card counts the pain-free hang Mondays, then a check-in the day after ends the return', () => {
  const benchmarks = armedBm({ ceilingPct: 0.91, lastRampIso: RETEST_MON, crimpAt: BUILD_MON });
  const second = '2026-06-22', days = { [BUILD_MON]: hung(), [second]: hung() };
  const card = (iso, log) => { let text; onDay(iso, { benchmarks, days: log }, root => { text = root.querySelector('[data-tweak-card]').textContent.replace(/\s+/g, ' '); }); return text; };
  assert(/1 of 2/.test(card('2026-06-17', days)), 'the second one is still to come');
  assert(/0 of 2/.test(card('2026-06-20', { ...days, '2026-06-19': pain(4) })), 'after pain in between');
  const monday = card(second, days);
  assert(/From Tue 23 Jun, a clear pain check-in .* ends the return/.test(monday) && !/of 2/.test(monday), monday);
  onDay('2026-06-23', { benchmarks, days }, root => {
    assert(/A clear check-in today .* ends the return/.test(root.querySelector('[data-tweak-card]').textContent.replace(/\s+/g, ' ')));
    tapPain(root, 0);
    assertEq(tweakState(), { ...benchmarks.fingerTweak, endedAt: '2026-06-23' });
    assert(/finished/.test(lastToast()) && /Finished today/.test(root.querySelector('[data-tweak-card]').textContent));
    setSelectedDate('2026-06-25'); renderToday(root);
    assert(/Thursday max hangs/.test(root.textContent) && !/finger-tweak/i.test(root.textContent), "and Thursday's hangs are back");
  });
});

test('[IB-045] Today: hangs logged before the check-in keep their open hand, and the next Monday has half-crimp', () => {
  onDay(BUILD_MON, { benchmarks: armedBm({ ceilingPct: 0.91, lastRampIso: RETEST_MON }) }, root => {
    const kg = root.querySelector('#ex-0-kg');
    kg.value = '11'; kg.dispatchEvent(new Event('change', { bubbles: true }));
    tapPain(root, 1);
    assertEq(tweakState().crimpAt, '2026-06-16', 'from the day after');
    assert(/open-hand/.test(rxRow(root, 0, 'grip')) && root.querySelector('#ex-0-kg').value === '11', rxRow(root, 0, 'grip'));
    assert(/0 of 2/.test(root.querySelector('[data-tweak-card]').textContent));
    setSelectedDate('2026-06-22'); renderToday(root);
    assert(/half-crimp \+ open-crimp/.test(rxRow(root, 0, 'grip')));
  });
});

// The screen before a start, the card and the guide each say it in their own words.
test('[IB-045] every text that says how a return ends names both steps', () => {
  const said = (el, what) => { const text = el.textContent.replace(/\s+/g, ' ').trim(); assert(/half-crimp.*two hang Mondays in a row without pain/i.test(text), `${what}: ${text}`); };
  onDay(BUILD_MON, {}, root => {
    root.querySelector('[data-tweak-start]').click();
    said(screenEl().querySelector('.tweak-does'), 'before starting');
    screenEl().querySelector('[data-guide="finger-tweak"]').click();
    said(guideEl(), 'the guide');
  });
  for (const ceilingPct of [0.85, 0.91]) onDay(BUILD_MON, { benchmarks: armedBm({ ceilingPct }) }, root => said(root.querySelector('[data-tweak-card]'), `the card at ${ceilingPct}`));
});

test('[IB-014] Today: a check-in on a page left open overnight cannot overwrite yesterday\'s', () => {
  const thu = '2026-06-18', fri = '2026-06-19';
  const benchmarks = armedBm({ ceilingPct: 0.86, lastRampIso: '2026-06-12' });
  const days = { [thu]: { readiness: { sleep: 2, soreness: 4, fatigue: 4, pain: { value: 6 } } } };
  for (const first of ['[data-pain-pill][data-val="1"]', '[data-pill="sleep"][data-val="5"]']) {
    onDay(thu, { benchmarks, days }, root => withToday(fri, () => {
      root.querySelector('[data-pill="sessionFeel"][data-val="4"]').click();
      assertEq(Storage.getDay(thu).sessionFeel, 4, 'a late session still logs to its own day');
      root.querySelector(first).click();
      const { sleep, pain: logged } = Storage.getDay(thu).readiness;
      assertEq([sleep, logged.value], [2, 6], `${first}: Thursday stands`);
      assert(/19 Jun.*Today/.test(root.querySelector('.date-nav-card').textContent), 'the page moved on to Friday');
      assert(/wasn't saved/.test([...document.querySelectorAll('.toast')].pop().textContent), 'and says what happened to the tap');
      root.querySelector('[data-pain-pill][data-val="1"]').click();
      assertEq(Storage.getDay(fri).readiness.pain.value, 1);
      assertEq(tweakState().ceilingPct, 0.86, "and Thursday's pain still holds the cap");
    }));
  }
  // From a rest day, whose check-in sits in the return's own card. "Tap for today" had
  // stored the date, which must not pin the page to yesterday either.
  onDay('2026-06-17', { benchmarks, days: { '2026-06-17': pain(6) } }, root => {
    for (const to of ['1', 'today']) root.querySelector(`[data-date-nav="${to}"]`).click();
    withToday(thu, () => {
      root.querySelector('[data-pain-pill][data-val="1"]').click();
      assertEq(Storage.getDay('2026-06-17').readiness.pain.value, 6);
      assert(/18 Jun.*Today/.test(root.querySelector('.date-nav-card').textContent));
    });
  });
  // Opening yesterday on purpose is not a stale page: that check-in is a backfill.
  onDay(fri, { benchmarks }, root => {
    root.querySelector('[data-date-nav="-1"]').click();
    root.querySelector('[data-pain-pill][data-val="3"]').click();
    assertEq(Storage.getDay(thu).readiness.pain.value, 3);
  });
});

test('[IB-014] Today: a redraw keeps a note that is still being typed', () => {
  // On iOS a tap on a button leaves focus in the field, just as click() does here.
  const typeThenTap = root => {
    root.querySelector('#sessionNotes').focus();
    document.execCommand('insertText', false, 'left ring finger felt odd'); // real typing: setting .value never fires change
    root.querySelector('button[data-pain-pill][data-val="1"]').click();
    assertEq(Storage.getDay(BUILD_MON).sessionNotes, 'left ring finger felt odd');
  };
  onDay(BUILD_MON, { benchmarks: armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' }) }, root => {
    typeThenTap(root);
    assertEq(tweakState().ceilingPct, 0.86, 'fixture: the cap moved, so the page was redrawn');
    assertEq(root.querySelector('#sessionNotes').value, 'left ring finger felt odd');
  });
  onDay(BUILD_MON, {}, root => withToday('2026-06-16', () => {
    typeThenTap(root);
    assertEq(Storage.getDay('2026-06-16'), null, 'the page moved to the new day; the note stayed with its own');
  }));
  // Focus outside the page is left alone: on the tab bar it is the keyboard's place.
  onDay(BUILD_MON, {}, root => {
    const tab = document.body.appendChild(document.createElement('button'));
    tab.focus(); renderToday(root);
    const kept = document.activeElement === tab; tab.remove();
    assert(kept);
  });
});

test('[IB-014] Today: a missed day from before the return says what applies if it is done late', () => {
  const benchmarks = armedBm({ armedAt: '2026-06-16', lastRampIso: '2026-06-16' });
  const noteOn = (iso, { now = '2026-06-16', ...opts } = {}) => { let note; onDay(now, { benchmarks, ...opts }, root => {
    setSelectedDate(iso); renderToday(root);
    note = root.querySelector('[data-before-tweak]')?.textContent ?? null;
  }); return note; };
  assert(/open-handed.*85%.*up to 6\.5 kg added.*skip campus/.test(noteOn(BUILD_MON)), noteOn(BUILD_MON));
  assertEq(noteOn(BUILD_MON, { days: { [BUILD_MON]: { status: 'completed' } } }), null, 'already trained: just history');
  for (const iso of ['2026-06-09', '2026-06-12', '2026-06-14']) assertEq(noteOn(iso), null, `${iso}: a light, rest or optional day`);
  assertEq(noteOn('2026-06-18', { now: '2026-06-19' }), null, 'a day the return covers is capped already');
  assertEq(noteOn(BUILD_MON, { benchmarks: BM }), null, 'no return running');
  // IB-045: with half-crimp back, the normal session is right about the grip.
  const crimp = noteOn(BUILD_MON, { benchmarks: armedBm({ armedAt: '2026-06-16', lastRampIso: '2026-06-16', crimpAt: '2026-06-16' }) });
  assert(/Cap your hangs at 85%.*up to 6\.5 kg added.*skip campus/.test(crimp) && !/open-handed/.test(crimp), crimp);
});

test('[IB-014] Today: a clear check-in steps the ceiling and the suggested load with it', () => {
  const benchmarks = armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' });
  const days = { '2026-06-08': { sessionId: 'mon-hangboard-build', exercises: [{ actual: { kg: 14, rpe: 8.5, sets: 2, reps: 4 } }] } };
  onDay(BUILD_MON, { benchmarks, days }, root => {
    assertEq(root.querySelector('#ex-0-kg').value, '6.5');
    root.querySelector('button[data-pain-pill][data-val="1"]').click();
    assertEq(tweakState().ceilingPct, 0.86);
    assertEq(root.querySelector('#ex-0-kg').value, '7', 'the load on screen follows');
    assert(/86%/.test(root.querySelector('[data-tweak-card]').textContent));
    root.querySelector('button[data-pain-pill][data-val="4"]').click();
    assertEq(tweakState().ceilingPct, 0.85, 'a corrected mis-tap takes it back');
    assertEq(root.querySelector('#ex-0-kg').value, '6.5');
  });
});

test('[IB-014] Today: only today\'s check-in counts; backfilling an old day moves nothing', () => {
  onDay(BUILD_MON, { benchmarks: armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' }) }, root => {
    setSelectedDate('2026-06-13');
    renderToday(root);
    root.querySelector('button[data-pain-pill][data-val="0"]').click();
    assertEq(tweakState().ceilingPct, 0.85);
    assert(!root.querySelector('[data-tweak-card]'), 'the card belongs to the real today');
    assert(/finger-tweak return/i.test(root.textContent), 'the session itself still says why it is different');
  });
});

test('[IB-014] Today: pain logged in another plan still holds the ceiling', () => {
  onDay(BUILD_MON, { benchmarks: armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' }), days: { '2026-06-13': pain(6) } }, root => {
    Storage.setActivePlan(Storage.addPlan({ name: 'Next cycle', anchorMode: 'startDate', startDate: BUILD_MON }));
    renderToday(root);
    assert(root.querySelector('[data-tweak-card]'), 'a new cycle must not silently end the return');
    root.querySelector('button[data-pain-pill][data-val="0"]').click();
    assertEq(tweakState().ceilingPct, 0.85, 'Saturday\'s red pain happened to the same finger');
  });
});

test('[IB-014] Today: with two plans on the go, half-crimp comes back at the heavier one\'s band', () => {
  const tapInNewPlan = (oldPlan, settings) => { let state; onDay(PEAK_THU, { benchmarks: armedBm({ ceilingPct: 0.92, lastRampIso: addIsoDays(PEAK_THU, -1) }), settings }, root => {
    const old = Storage.getActivePlan();
    Storage.setActivePlan(Storage.addPlan({ name: 'Next cycle', anchorMode: 'startDate', startDate: '2026-07-06' }));
    Storage.updatePlan(old.id, oldPlan);
    renderToday(root);
    root.querySelector('button[data-pain-pill][data-val="1"]').click();
    state = tweakState();
  }); return state; };
  assert(!tapInNewPlan({}).crimpAt, 'the other plan is in Peak and still asks for 96%');
  assertEq(tapInNewPlan({ archived: true }).crimpAt, PEAK_THU, 'archived, it asks for nothing: in Base that is 92%');
  assertEq(tapInNewPlan({}, { startDate: '2026-01-05' }).crimpAt, PEAK_THU, 'nor does a cycle that is over');
});

test('[IB-014] Today: the post-goal retest offers a start, and starting one takes its max hang away', () => {
  onDay('2026-07-28', {}, root => {
    assert(/Max 10s hang/.test(root.textContent), 'fixture: the page asks for a max hang');
    root.querySelector('[data-tweak-start]').click();
    screenEl().querySelector('[data-tweak-none]').click();
    assert(tweakState() && root.querySelector('[data-tweak-card]'));
    assert(!/Max 10s hang/.test(root.textContent));
  });
});

test('[IB-092] Today: a return that finishes in the week after the goal brings the retest at once', () => {
  const benchmarks = armedBm({ armedAt: '2026-06-01', ceilingPct: 0.95, lastRampIso: '2026-07-06', crimpAt: '2026-07-13' });
  onDay('2026-07-28', { benchmarks, days: { '2026-07-13': hung(), '2026-07-20': hung() } }, root => {
    assert(!root.querySelector('[data-post-goal-retest]'), 'fixture: not during the return');
    root.querySelector('[data-pain-pill][data-val="0"]').click();
    assertEq(tweakState().endedAt, '2026-07-28', 'fixture');
    assert(root.querySelector('[data-post-goal-retest]'));
  });
});

test('[IB-014] Today: rest days and days between cycles show the card with a pain check-in of its own', () => {
  const benchmarks = armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' });
  for (const [iso, settings] of [['2026-06-17', {}], ['2026-06-17', { startDate: '2026-08-03' }], ['2026-07-29', {}]]) {
    onDay(iso, { benchmarks, settings }, root => {
      const at = `${iso} ${JSON.stringify(settings)}`;
      const card = root.querySelector('[data-tweak-card]');
      assert(card, `${at}: no card`);
      assertEq(root.querySelectorAll('[data-pill-group="pain"]').length, 1, `${at}: "log your pain" needs somewhere to log it`);
      root.querySelector('button[data-pain-pill][data-val="1"]').click();
      assertEq(Storage.getDay(iso).readiness.pain.value, 1);
      assertEq(tweakState().ceilingPct, 0.86, at);
      root.querySelector('button[data-pain-pill][data-val="6"]').click();
      assertEq(tweakState().ceilingPct, 0.85, at);
    });
  }
  onDay('2026-06-17', {}, root => assert(!root.querySelector('[data-pain-pill]'), 'an ordinary rest day stays as it was'));
});

test('[IB-014] Today: while a return runs, a page asks for the pain once, on a training day and on a rest day', () => {
  for (const iso of [BUILD_MON, '2026-06-16', '2026-06-17', '2026-07-29']) {
    onDay(iso, { benchmarks: armedBm() }, root => {
      assert(root.querySelector('[data-tweak-card]'), `fixture: ${iso}`);
      assertEq(root.querySelectorAll('[data-pain-pill][data-val="0"]').length, 1, iso);
    });
  }
});

test('[IB-014] Today: stopping asks once, then hands the normal plan back. The days of the return keep their session', () => {
  onDay(BUILD_MON, { benchmarks: armedBm() }, root => {
    const armed = () => !!TweakReturn.armedOn(Storage.get().benchmarks, BUILD_MON), campus = () => root.querySelector('[data-ex="2"]').textContent;
    root.querySelector('[data-tweak-stop]').click();
    assert(armed(), 'the first tap only asks');
    root.querySelector('[data-tweak-stop-no]').click();
    assert(armed());
    root.querySelector('[data-tweak-stop]').click();
    root.querySelector('[data-tweak-stop-yes]').click();
    assertEq([armed(), tweakState().stoppedAt], [false, BUILD_MON]);
    assert(!root.querySelector('[data-tweak-card]'));
    assert(/campus/i.test(campus()) && !/finger-tweak/i.test(campus()));
    assert(root.querySelector('[data-tweak-start]'), 'a new one can be started');
    // Pain on the same day does not bring it back.
    root.querySelector('button[data-pain-pill][data-val="4"]').click();
    assert(!armed());
  });
  const stopped = armedBm({ stoppedAt: '2026-06-25' });
  onDay('2026-06-29', { benchmarks: stopped }, root => assert(!/finger-tweak/i.test(root.querySelector('[data-ex="2"]').textContent), 'fixture'));
  const past = withToday('2026-06-29', () => Program.build(planOf(), BUILD_MON, stopped, null, '2026-06-29'));
  assert(/finger-tweak/i.test(JSON.stringify(past.exercises)), 'a day within it');
});

test('[IB-014] Today: a test that comes back when the return is stopped is stored as that test, with the note it had', () => {
  onDay(RETEST_MON, { benchmarks: armedBm({ armedAt: '2026-06-05', lastRampIso: '2026-06-05' }) }, root => {
    const enter = (sel, value) => {
      const field = root.querySelector(sel);
      field.value = value; field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    enter('[data-ex-notes="0"]', 'feels fine');
    const stored = () => { const { name, kind, actual, notes } = Storage.getDay(RETEST_MON).exercises[0]; return { name, kind, kg: actual.kg, notes }; };
    assertEq(stored(), { name: 'Max-hang test — off', kind: 'switched-off', notes: 'feels fine' });
    root.querySelector('[data-tweak-stop]').click();
    root.querySelector('[data-tweak-stop-yes]').click();
    enter('#ex-0-kg', '22');
    assertEq(stored(), { name: 'Max 10s hang on 20mm edge', kind: 'test', kg: 22, notes: 'feels fine' }, 'not a result for a test that is off');
  });
});

test('[IB-014] Today: the grip field finally reaches the athlete, armed or not', () => {
  const gripRow = root => [...root.querySelectorAll('[data-ex="0"] .rx-row')].find(r => /^grip/i.test(r.textContent.trim()));
  onDay(BUILD_MON, {}, root => assert(/half-crimp \+ open-crimp/.test(gripRow(root)?.textContent || ''), 'no Grip row'));
  onDay(BUILD_MON, { benchmarks: armedBm() }, root => {
    assert(/open-hand/.test(gripRow(root).textContent));
    const load = [...root.querySelectorAll('[data-ex="0"] .rx-row')].find(r => /^load/i.test(r.textContent.trim()));
    assert(/up to 6\.5 kg/.test(load.textContent), `a cap below the band reads as a cap: ${load.textContent}`);
  });
});

test('[IB-014] Today: bodyweight repeaters say how much to take off when bodyweight is above the cap', () => {
  const baseMon = '2026-05-18'; // wk3 Mon
  const loadRow = root => [...root.querySelectorAll('[data-ex="0"] .rx-row')].find(r => /^load/i.test(r.textContent.trim()));
  onDay(baseMon, { benchmarks: armedBm({}, { ...BM, maxHang20mm: 5 }) }, root => {
    assert(/repeaters/i.test(root.querySelector('[data-ex="0"] .acc-title').textContent), 'fixture');
    assert(/6\.5 kg off/.test(loadRow(root)?.textContent || ''), '70 kg is 93% of a 75 kg max: over an 85% cap');
  });
  onDay(baseMon, { benchmarks: armedBm() }, root => assert(!loadRow(root), '70 of 90 kg is already under the cap'));
  onDay(baseMon, { benchmarks: { ...BM, maxHang20mm: 5 } }, root => assert(!loadRow(root), 'and unarmed nothing changes'));
});

test('[IB-014] Today: a retest Monday saves the pull-up on its own and leaves the max hang alone', () => {
  onDay(RETEST_MON, { benchmarks: armedBm() }, root => {
    assert(!root.querySelector('#ex-0-kg'), 'no input for the switched-off hang test');
    assert(!root.querySelector('[data-retest-benchmark]'), 'nothing measured yet');
    const pull = root.querySelector('#ex-1-kg');
    pull.value = '32'; pull.dispatchEvent(new Event('change', { bubbles: true }));
    root.querySelector('[data-retest-benchmark]').click();
    const { maxHang20mm, pullup1RM, bodyweight, history } = Storage.get().benchmarks;
    assertEq({ maxHang20mm, pullup1RM, bodyweight }, { maxHang20mm: 20, pullup1RM: 32, bodyweight: 70 });
    assertEq(history, [{ date: RETEST_MON, maxHang20mm: null, pullup1RM: 32 }], 'the hang is "not tested", not a repeat of 20');
    assert(tweakState(), 'the return goes on');
  });
  // Not armed, both results are still needed before anything can be saved.
  onDay(RETEST_MON, {}, root => {
    const pull = root.querySelector('#ex-1-kg');
    pull.value = '32'; pull.dispatchEvent(new Event('change', { bubbles: true }));
    assert(!root.querySelector('[data-retest-benchmark]'), 'the hang test is on, so it is not optional');
  });
});

test('[IB-014] a retest that tested no hang does not make the hang benchmark look fresh', () => {
  const ctx = Program.resolveForSettings(planOf().settings, BUILD_MON);
  const due = lastWeek => Warmup.isMicroRetestDue({ ctx, dateISO: BUILD_MON, benchmarks: { ...BM, history: [
    { date: '2026-04-01', maxHang20mm: 20, pullup1RM: 30 }, { date: RETEST_MON, pullup1RM: 32, ...lastWeek }
  ] } });
  assert(due({ maxHang20mm: null }), 'last week only tested the pull-up');
  assert(!due({ maxHang20mm: 21 }), 'last week tested the hang too');
});

test('[IB-014] Log: the signals panel opens the same screen', () => {
  onDay(BUILD_MON, { render: renderLog, days: { [BUILD_MON]: pain(7) } }, () => {
    const panel = document.getElementById('logSignalsPanel');
    assert(panel.querySelector('[data-guide="finger-tweak"]'));
    panel.querySelector('[data-log-signal-accept="painCheckIn"]').click();
    assertEq(tweakState(), null);
    screenEl().querySelector('[data-tweak-none]').click();
    assertEq(tweakState().armedAt, BUILD_MON);
    assert(!panel.querySelector('[data-log-signal-accept="painCheckIn"]'), 'the panel refreshes');
    assert(panel.querySelector('[data-log-signal="painCheckIn"]'), 'red pain is still red pain');
  });
});

// ─── IB-013 / ADR-0025: the start-of-cycle test, during a return and by date ─

test('[IB-013] while a return runs the cycle opens with the normal capped Monday, not a strength test', () => {
  assertEq(Program.build(planOf(), START, BM).sessionId, 'mon-cycle-test', 'fixture');
  const armed = Program.build(planOf(), START, armedBm({ armedAt: addIsoDays(START, -3) }));
  assertEq([armed.sessionId, armed.isRetest, armed.testNote], ['mon-hangboard-base', undefined, undefined]);
  assert(armed.exercises.filter(e => e.kind === 'hangboard').every(e => e.grip === 'open-hand') && armed.tweakNote);
  // Over by the second Monday: that one is the test, because the first was not done.
  const over = armedBm({ armedAt: addIsoDays(START, -30), endedAt: addIsoDays(START, 5) });
  assertEq(Program.build(planOf(), addIsoDays(START, 7), over, null, addIsoDays(START, 7)).sessionId, 'mon-cycle-test');
});

test('[IB-013] a return started after the test was logged keeps the page, and never mentions hard boulders', () => {
  const tested = { [START]: { sessionId: 'mon-cycle-test', exercises: [
    { kind: 'test', name: 'Max 10s hang on 20mm edge', actual: {} }, { kind: 'test', name: '1RM weighted pull-up', actual: { kg: 32 } }
  ] } };
  const s = Program.build({ ...planOf(), days: tested }, START, armedBm());
  assertEq(s.sessionId, 'mon-cycle-test');
  assert(inputVisibility(s.exercises[0]).none && /off/.test(s.exercises[0].name), 'the hang test is off');
  assert(/hang tests are off/.test(s.tweakNote) && !/boulder/.test(s.tweakNote), s.tweakNote);
  assert(/hour of hard boulders/.test(Program.build(planOf(), RETEST_MON, armedBm()).tweakNote), 'the end-of-Base retest has an hour of them');
});

test('[IB-092] REGRESSION: a return started on a test day leaves a logged result on the page, and it is saved', () => {
  const enter = (root, sel, kg) => { const el = root.querySelector(sel); el.value = kg; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const cards = root => [...root.querySelectorAll('.acc-title')].slice(0, 2).map(el => el.textContent);
  // The test that opens a cycle, the retest that ends Base, and the one after the goal.
  for (const iso of [START, RETEST_MON, '2026-07-29']) for (const hangFirst of [true, false]) {
    onDay(iso, {}, root => {
      const [hang, pull] = cards(root), msg = `${iso}, ${hangFirst ? 'hang' : 'pull-up'} logged first`;
      enter(root, hangFirst ? '#ex-0-kg' : '#ex-1-kg', hangFirst ? '23' : '37');
      root.querySelector('[data-tweak-start]').click();
      screenEl().querySelector('[data-tweak-none]').click();
      assertEq(cards(root), [hangFirst ? hang : 'Max-hang test — off', pull], msg);
      if (hangFirst) enter(root, '#ex-1-kg', '37');
      assertEq([root.querySelector('#ex-0-kg')?.value ?? null, root.querySelector('#ex-1-kg').value], [hangFirst ? '23' : null, '37'], msg);
      root.querySelector('[data-retest-benchmark]').click();
      assertEq(Storage.get().benchmarks.history, [{ date: iso, maxHang20mm: hangFirst ? 23 : null, pullup1RM: 37, ...(iso === START && { cycleStart: true }) }], msg);
      // After the goal the pain row is the return card's own, next to the results.
      const errors = [], onError = e => errors.push(e.message);
      window.addEventListener('error', onError);
      root.querySelector('[data-pain-pill][data-val="4"]').click();
      window.removeEventListener('error', onError);
      const { readiness, exercises } = Storage.getDay(iso);
      assertEq([errors, readiness.pain.value, exercises.slice(0, 2).map(ex => ex.actual.kg ?? null)], [[], 4, [hangFirst ? 23 : null, 37]], msg);
      assertEq(cards(root), [hangFirst ? hang : 'Max-hang test — off', pull], `${msg}, then pain`);
    });
  }
});

test('[IB-092] a return switches off only what has no result yet, and its note and the title go by that', () => {
  const armed = iso => armedBm({ armedAt: iso, lastRampIso: iso });
  const build = (iso, results, focus) => {
    const exercises = Program.build(planOf({}, focus), iso, BM).exercises.map(({ name, kind }, i) => ({ name, kind, actual: results[i] || {} }));
    return Program.build({ ...planOf({}, focus), days: { [iso]: { status: 'partial', exercises } } }, iso, armed(iso));
  };
  const off = s => s.exercises.filter(ex => ex.kind === 'switched-off').map(ex => ex.name);
  // Peak Thursday: limit boulders, then campus.
  assertEq([off(build(PEAK_THU, [])), /campus/i.test(build(PEAK_THU, []).label)], [['Campus board — off'], false], 'fixture');
  let s = build(PEAK_THU, [{ reps: 4 }, { reps: 5 }]);
  assertEq([off(s), /campus/i.test(s.label)], [[], true]);
  // A Base Thursday: its hangs stay, under the cap and open-handed like Monday's.
  const thu = '2026-05-14';
  assertEq([off(build(thu, [])).length, /^Max hangs/.test(build(thu, []).label)], [1, false], 'fixture');
  s = build(thu, [{ kg: 6 }]);
  assertEq([off(s), /^Max hangs/.test(s.label), s.exercises[0].grip], [[], true, 'open-hand']);
  // With both hang results in, the note still tells the finger not to try for more.
  s = build(RETEST_MON, [{ kg: 23 }, {}, {}, { done: true }]);
  assertEq([off(s), /hang tests are off/.test(s.tweakNote)], [[], true]);
  assertEq(off(build(RETEST_MON, [{ kg: 23 }])), ['Forearm repeater test — off']);
  assertEq(off(build(RETEST_MON, [{}, {}, {}, { done: false }])), ['Max-hang test — off', 'Forearm repeater test — off'], 'un-ticked is no result');
  const noted = Program.build({ ...planOf({}), days: { [RETEST_MON]: { status: 'partial', sessionId: 'mon-retest', exercises: [{ name: 'Max 10s hang on 20mm edge', kind: 'test', actual: {}, notes: 'finger feels odd' }] } } }, RETEST_MON, armed(RETEST_MON));
  assertEq([noted.sessionId, off(noted)[0]], ['mon-retest', 'Max-hang test — off'], 'and neither is a note');
  assert(!/boulder/.test(build('2026-07-29', [{}, { kg: 37 }]).tweakNote), 'there are none after the goal');
});

test('[IB-013] Profile suggests no working pull-up load on the day the pull-up is tested', () => {
  const suggests = (iso, days) => {
    let text;
    onDay(iso, { render: renderProfile, days }, root => { text = root.textContent; });
    return /Suggested pull-up work load/.test(text);
  };
  const secondMonday = addIsoDays(START, 7);
  assertEq([suggests(START), suggests(secondMonday)], [false, false], 'the first Monday, and the next one when that was missed');
  assertEq(suggests(secondMonday, { [START]: { sessionId: 'mon-cycle-test', status: 'completed', exercises: [] } }), true, 'an ordinary Monday');
});

// ─── the athlete's, not the plan's ────────────────────────────────────────

test('[IB-014] the state lives with the athlete: new plans, benchmark edits, retests, export and sync all keep it', () => {
  resetStorage();
  const state = TweakReturn.arm(BUILD_MON, Program.TWEAK_START_PCT);
  Storage.setGlobalBenchmarks({ ...BM, fingerTweak: state });
  Storage.setActivePlan(Storage.addPlan({ name: 'Next cycle' }));
  assertEq(tweakState(), state, 'starting a new cycle mid-tweak must not restore full finger load');
  Storage.setGlobalBenchmarks({ bodyweight: 71 });
  Storage.saveRetestBenchmarks({ bodyweight: 71, maxHang20mm: 21, pullup1RM: 31 }, '2026-06-08');
  assertEq(tweakState(), state);

  const json = Storage.exportJson();
  Storage.importJson(json);
  assertEq(tweakState(), state, 'no migration needed: the field rides along');

  const later = new Date(Date.now() + 60000).toISOString();
  Storage.mergeRemote({ version: 6, activePlanId: Storage.activeId(), plans: {}, globalSettings: {}, globalBenchmarks: { ...BM, history: [], fingerTweak: { ...state, ceilingPct: 0.87 }, updatedAt: later } });
  assertEq(tweakState().ceilingPct, 0.87, 'and a step taken on the other device arrives here');
});
