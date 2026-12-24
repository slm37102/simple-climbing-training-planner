// Finger-tweak return (IB-014 / ADR-0017, closes KG-B15): a declared, pain-gated
// state that caps hang intensity, forces an open-hand grip and switches campus off
// while a tweaked finger comes back. Same import block as the other case files,
// plus the two modules this feature adds.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday, fingerTap } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { TweakReturn } from '../../js/tweak-return.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';
import { GUIDES } from '../../js/views/guides.js';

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
    withToday(START, () => Storage.setGlobalBenchmarks(benchmarks)); // a max typed in since would be a newer one (IB-158)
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
// Without the time of its start, which only the sync reads (21-sync.js).
const stored = key => () => { const { startedAt, ...state } = Storage.get().benchmarks[key] ?? {}; return state.armedAt || state.flaggedAt ? state : null; };
const tweakState = stored('fingerTweak');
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
  assert(chain(BM).reason.some(r => /saved max/.test(r)), 'sanity: 14 kg sits above the 13 kg band top, so the note normally shows');
  assert(!chain(armedBm()).reason.some(r => /saved max/.test(r)));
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
        assert(!ex.betweenSets && !/[+±]\s*\d/.test(ex.sets), `${focus} ${iso}: "${ex.name}" invites adding kg past the cap: ${ex.sets}`);
        assertEq(totalSets(ex), totalSets(free.exercises[i]), 'volume is not a lever here (ADR-0017 §2)');
        if (/^\d+ sets/.test(ex.sets)) assertEq(parseInt(ex.sets, 10), ex.prescribedSets, 'the text and the set count agree');
        if (!/per grip/.test(free.exercises[i].sets)) assertEq(ex.sets, free.exercises[i].sets, 'one grip was one grip before');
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

// Why a third hard day is cut, without the part about Monday and Thursday: they are not at full volume then (IB-276).
const shorter = note => note.replace(', so only Mon/Thu (72h apart) carry full-volume maximal work', '');

test('[IB-014] climbing sessions get an honest note and are otherwise unchanged, but a sore finger catches no dynamic moves', () => {
  const seen = new Set(), still = ex => (ex.kind === 'limit-boulder' ? { ...ex, prescribed: ex.prescribed.replace(/^make the first one dynamic.*? · /, '') } : ex);
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (let d = 0; d < 84; d++) {
      const iso = addIsoDays(START, d);
      const free = Program.build(planOf({}, focus), iso, BM);
      if (!/^(thu|sat)-/.test(free.sessionId)) continue;
      const armed = Program.build(planOf({}, focus), iso, armedBm());
      seen.add(free.sessionId);
      armed.exercises.forEach((ex, i) => {
        const { targetRange, ...same } = still(free.exercises[i]); // how far the target may go is not for a sore finger (IB-260)
        if (!['campus', 'hangboard'].includes(same.kind)) assertEq(ex, same, `${focus} ${iso} ${ex.name}`);
      });
      assert(/finger-tweak return/i.test(armed.tweakNote || ''), `${iso} ${free.sessionId}: no note`);
      assert(/doesn't scale down/i.test(armed.tweakNote), 'the note must admit this session was not reduced');
      assertEq(armed.notes.filter(n => n !== armed.tweakNote), free.notes.map(shorter), 'every other note survives, in order');
      assertEq(armed.notes.filter(n => n === armed.tweakNote).length, 1);
    }
  }
  assert(seen.size >= 8, `fixture should cover many climbing sessions, saw ${[...seen]}`);
});

test('[IB-224] on a red day the note of a return says to skip, like the pain advice on the same page', () => {
  const noteOn = (iso, day) => Program.build({ ...planOf(), days: { [iso]: day } }, iso, armedBm()).tweakNote;
  const thursday = addIsoDays(BUILD_MON, 3);
  for (const red of [pain(6), pain(null, false)]) {
    assert(/skip the hangs today/.test(noteOn(BUILD_MON, red)) && !/stay under the cap/.test(noteOn(BUILD_MON, red)), noteOn(BUILD_MON, red));
    assert(/leave out what loads the finger/i.test(noteOn(thursday, red)) && !/open-handed/.test(noteOn(thursday, red)), noteOn(thursday, red));
    assert(/doesn't scale down your climbing/.test(noteOn(thursday, red)), 'the sessions below it still are the full ones');
  }
  for (const other of [pain(5), pain(0), {}]) {
    assert(/stay under the cap/.test(noteOn(BUILD_MON, other)) && /Stay open-handed/.test(noteOn(thursday, other)), JSON.stringify(other));
  }
  // Once Monday's hangs are done there is nothing left to skip.
  const monday = Program.build(planOf(), BUILD_MON, armedBm()), logged = { sessionId: monday.sessionId, status: 'partial', exercises: [{ ...monday.exercises[0], actual: { kg: 6, rpe: 9 } }, ...monday.exercises.slice(1)] };
  for (const done of [logged, { ...logged, status: 'completed', exercises: monday.exercises }]) assert(/no more hangs today/.test(noteOn(BUILD_MON, { ...done, ...pain(7) })), noteOn(BUILD_MON, { ...done, ...pain(7) }));
  const pullsOnly = { ...logged, exercises: monday.exercises.map(ex => (ex.kind === 'pullup' ? { ...ex, actual: { kg: 10, rpe: 8 } } : ex)) };
  assert(/skip the hangs today/.test(noteOn(BUILD_MON, { ...pullsOnly, ...pain(7) })), 'the pull-ups are no hangs');
  // A return that starts after Thursday's hangs: they are done and stay, and the climbing is to come.
  const { sessionId, exercises } = Program.build(planOf(), thursday, BM), hangsDone = { sessionId, status: 'partial', exercises: [{ ...exercises[0], actual: { kg: 11, rpe: 9 } }, ...exercises.slice(1)] };
  assertEq(exercises[0].kind, 'hangboard', 'fixture');
  assert(/leave out what loads the finger/i.test(noteOn(thursday, { ...hangsDone, ...pain(7) })), noteOn(thursday, { ...hangsDone, ...pain(7) }));
  assert(/Stay open-handed/.test(noteOn(thursday, { ...hangsDone, ...pain(4) })), noteOn(thursday, { ...hangsDone, ...pain(4) }));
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
  const [cut, armedCut] = [BM, armedBm()].map(bm => Program.build(planOf({}, 'sport'), sat, bm));
  assert(cut.densityNote && cut.exercises[0].originalTarget, 'fixture: this Saturday is cut');
  assertEq([armedCut.densityNote, armedCut.exercises], [shorter(cut.densityNote), cut.exercises]);
});

// Four texts list what a return switches off, and none of them reads it from the program.
test('[IB-009] every text that lists what a return switches off names Thursday\'s hangs', () => {
  const said = (el, what) => assert(/campus, max-hang tests.*Thursday's hangs/i.test(el.textContent), `${what}: ${el.textContent.replace(/\s+/g, ' ').trim()}`);
  onDay(BUILD_MON, {}, root => { root.querySelector('[data-tweak-start]').click(); said(screenEl().querySelector('.tweak-does'), 'before starting'); });
  onDay(BUILD_MON, { benchmarks: armedBm() }, root => {
    said([...root.querySelectorAll('[data-tweak-card] > p')].pop(), 'the card');
    said(root.querySelector('[data-tweak-stop-ask]'), 'before stopping');
  });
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
    const free = cues(bm);
    assert(free.every(Boolean), `fixture: ${dominantStyle} must normally get a cue`);
    assertEq(cues(armedBm({}, bm)), free[0].includes('crimps') ? [null, null, null, null] : free, dominantStyle);
    // While a red flag is open there is no hard climbing at all (IB-045).
    assertEq(cues({ ...bm, fingerFlag: { flaggedAt: START } }), [null, null, null, null], dominantStyle);
  }
});

test('[IB-238] nor a finger that hurts that day', () => {
  const THURSDAY = '2026-05-07', cue = (dominantStyle, value) => Program.build({ ...planOf(), days: { [THURSDAY]: { readiness: { pain: { value } } } } }, THURSDAY, { ...BM, dominantStyle, dominantAngle: 'steep' }).styleNote ?? '';
  for (const value of [4, 7]) for (const style of ['sloper', 'pinch']) assertEq(cue(style, value), '', `${style}, pain ${value}`);
  assert(/crimps\/pockets/.test(cue('sloper', 2)), 'clear again');
  for (const style of ['crimp', 'pocket']) assertEq(cue(style, 7), cue(style, 0), `${style}: open-handed climbing stays`);
});

test('[IB-014] being injured can never hand back volume: the density guard still fires', () => {
  // Suppressing campus could drop Thursday below near-max and un-fire the guard.
  const iso = '2026-07-11'; // wk10 Sat, Peak
  const free = Program.build(planOf(), iso, BM);
  const armed = Program.build(planOf(), iso, armedBm());
  assert(free.densityNote, 'fixture: this Saturday must be the third near-max day');
  assertEq(armed.densityNote, shorter(free.densityNote));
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
  for (const iso of ['2026-06-16', '2026-06-17']) { // Tue, Wed
    assertEq(Program.build(planOf(), iso, armedBm()), Program.build(planOf(), iso, BM), iso);
  }
  const [{ sunHint, notes, exercises: [short], ...usual }, { notes: none, exercises: [climb], ...sunday }] = [BM, armedBm()].map(bm => Program.build(planOf(), '2026-06-21', bm));
  delete short.targetRange;
  assertEq([notes, none, sunday, climb], [[sunHint], [], usual, short], 'on a Sunday only the hint about a hard Monday goes (IB-258), and the range beside the target (IB-260)');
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
    if (!edgeTest) { assertEq(ex, free.exercises[i], 'the pull-up and boulder tests and the climbs stay'); return; }
    assert(inputVisibility(ex).none && !ex.optional, `${free.exercises[i].name} must be off`);
    assert(/finger-tweak return/i.test(ex.prescribed));
  });
  assert(armed.tweakNote);

  const postGoal = addIsoDays(START, 84); // goal day +1
  assertEq(Program.build(planOf(), postGoal, BM).sessionId, 'post-goal-retest', 'fixture');
  const off = Program.build(planOf(), postGoal, armedBm());
  assertEq(off.sessionId, 'out-of-cycle');
  assert(!off.isRetest);

  const ctx = Program.resolveForSettings(planOf().settings, BUILD_MON);
  assert(Warmup.isMicroRetestDue({ ctx, benchmarks: BM, dateISO: BUILD_MON }), 'fixture: normally due');
  assert(!Warmup.isMicroRetestDue({ ctx, benchmarks: armedBm(), dateISO: BUILD_MON }));
});

test('[IB-290] the checklist before the next cycle asks for the retest of the week after the plan, and says that a finger return has none', () => {
  const asked = /<li>(Have you done the retest[^]*?)<\/li>/.exec(GUIDES['cycle-review'].body)[1];
  assert(/finger-tweak return/.test(asked) && /none/.test(asked), asked);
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

test('[IB-286] a clear check-in that is taken back takes its step back, too', () => {
  const d7 = addIsoDays(A, 7), stepped = adv(st(), [[d7, pain(1)]], d7);
  for (const day of [{ readiness: { pain: {} } }, { readiness: { sleep: 4 } }, {}]) {
    const undone = adv(stepped, [[d7, day]], d7);
    assertEq([undone.ceilingPct, adv(undone, [[d7, pain(1)]], d7).ceilingPct], [0.85, 0.86], JSON.stringify(day));
  }
  const last = adv(st({ ceilingPct: 0.91 }), [[d7, pain(0)]], d7);
  assertEq([last.endedAt, adv(last, [[d7, {}]], d7).endedAt], [d7, undefined], 'the last one, which had ended the return');
  assertEq(adv(st(), [[A, {}]], A), st(), 'the day it started has none');
  assertEq(adv(stepped, [[addIsoDays(d7, 1), {}]], addIsoDays(d7, 1)), stepped, 'nor has the day after');
  onDay(BUILD_MON, { benchmarks: armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' }) }, root => {
    const tap = () => { root.querySelector('button[data-pain-pill][data-val="1"]').click(); return [tweakState().ceilingPct, root.querySelector('#ex-0-kg').value]; };
    assertEq([tap(), tap(), tap()], [[0.86, '7'], [0.85, '6.5'], [0.86, '7']]);
  });
});

test('[IB-014] it ends when the ceiling meets the phase band: 7 clear weeks to Build, 11 to Peak', () => {
  for (const [exitPct, weeks] of [[0.92, 7], [0.96, 11]]) {
    let state = st(), iso = A, n = 0;
    while (!state.endedAt && n < 20) { iso = addIsoDays(iso, 7); n++; state = adv(state, [[iso, pain(0)]], iso, exitPct); }
    assertEq(state.endedAt, iso);
    assertEq(n, weeks);
    // Over from that day on, while the days it did cover keep the session they had.
    const on = d => !!TweakReturn.armedOn({ fingerTweak: state }, d);
    assertEq([addIsoDays(A, -1), A, addIsoDays(iso, -1), iso, addIsoDays(iso, 1)].map(on), [false, true, true, false, false]);
  }
  // Peak → Taper lowers the band under a ceiling already above it: nothing is left
  // to cap, so the next clear check-in ends it without waiting out the week.
  const late = st({ ceilingPct: 0.95, lastRampIso: addIsoDays(A, 70) });
  const d72 = addIsoDays(A, 72);
  assertEq(adv(late, [], d72, 0.94), late, 'still not without a check-in');
  assertEq(adv(late, [[addIsoDays(d72, -2), pain(4)], [d72, pain(0)]], d72, 0.94), late, 'nor in a week with pain');
  assertEq(adv(late, [[d72, pain(0)]], d72, 0.94).endedAt, d72);
});

test('[IB-014] a painful correction on the day it finishes brings the return back', () => {
  const d7 = addIsoDays(A, 7), d8 = addIsoDays(A, 8);
  const last = st({ ceilingPct: 0.91 });
  const done = adv(last, [[d7, pain(1)]], d7);
  assertEq(done.endedAt, d7);
  assertEq(adv(done, [[d7, pain(2)]], d7), done, 'another clear value that day changes nothing');
  for (const log of [pain(4), pain(7), pain(1, false)]) {
    const back = adv(done, [[d7, log]], d7);
    assertEq(back.ceilingPct, 0.91);
    assert(TweakReturn.armedOn({ fingerTweak: back }, d7), 'running again');
    assertEq(adv(back, [[d7, pain(1)]], d7), done, 'and a clear value finishes it again');
  }
  assertEq(adv(done, [[d8, pain(7)]], d8), done, 'the day after, new pain needs a new start and its red-flag check');
});

test('[IB-014] it always ends: a year of weekly clear check-ins finishes from any ceiling, and pain never raises it', () => {
  for (const exitPct of [0.92, 0.94, 0.96]) {
    for (let start = 85; start <= 97; start++) {
      let state = st({ ceilingPct: start / 100 }), iso = A, n = 0, last = state.ceilingPct;
      while (!state.endedAt && n < 52) {
        iso = addIsoDays(iso, 7); n++;
        const hurt = adv(state, [[iso, pain(4)]], iso, exitPct);
        assertEq(hurt, state, `pain moved the ceiling at ${last}`);
        state = adv(state, [[iso, pain(2)]], iso, exitPct);
        if (!state.endedAt) { assert(state.ceilingPct > last && state.ceilingPct < exitPct); last = state.ceilingPct; }
      }
      assertEq(state.endedAt, iso, `${start}% never reached ${exitPct}`);
    }
  }
});

test('[IB-014] progress() says what the ceiling is waiting for, and what a clear check-in would do', () => {
  const at = (days, asOfIso, state = st(), exitPct = 0.92) => TweakReturn.progress(state, { days, asOfIso, exitPct });
  const d3 = addIsoDays(A, 3), d7 = addIsoDays(A, 7), d9 = addIsoDays(A, 9);
  assertEq(at([], d3), { status: 'waiting', nextIso: d7, flareIso: null, nextPct: 0.86 });
  assertEq(at([], d9), { status: 'log-pain', nextIso: d7, flareIso: null, nextPct: 0.86 });
  assertEq(at([[d7, pain(5)]], d9), { status: 'held', nextIso: addIsoDays(d7, 7), flareIso: d7, nextPct: 0.86 });
  assertEq(at([[d9, pain(5)]], d9), { status: 'held', nextIso: addIsoDays(d9, 7), flareIso: d9, nextPct: 0.86 }, 'pain of that very day');
  // A step has waited out the pain before it. The next one takes a week from that step, not from the pain.
  const afterStep = st({ ceilingPct: 0.86, lastRampIso: addIsoDays(A, 14) });
  assertEq(at([[d7, pain(5)]], addIsoDays(A, 16), afterStep), { status: 'waiting', nextIso: addIsoDays(A, 21), flareIso: null, nextPct: 0.87 });
  // Pain on the day it started is why it started, not a hold on top of it.
  assertEq(at([[A, pain(8)]], d3), { status: 'waiting', nextIso: d7, flareIso: null, nextPct: 0.86 });
  // Future-dated entries (another device's clock) say nothing about today.
  assertEq(at([[addIsoDays(d3, 2), pain(8)]], d3), { status: 'waiting', nextIso: d7, flareIso: null, nextPct: 0.86 });
  // The last step ends it, and a ceiling already at the band has nothing to wait for.
  assertEq(at([], d9, st({ ceilingPct: 0.91 })).nextPct, null);
  const atTheBand = st({ armedAt: START, redFlagsAckAt: START, ceilingPct: 0.95 });
  assertEq(at([], d3, atTheBand, 0.94), { status: 'log-pain', nextIso: d3, flareIso: null, nextPct: null });
  // (IB-045) But not when it has only just gone on after a check-up: that takes its week like any other step.
  assertEq(at([], d3, TweakReturn.resume(atTheBand, A), 0.94), { status: 'waiting', nextIso: d7, flareIso: null, nextPct: null });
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

  const signals = tweakArmed => Monitoring.activeSignals({ days: [], benchmarks: null, dayLog: pain(7), asOfIso: A, tweakArmed });
  assertEq(signals(false).painCheckIn.actionKey, 'start-tweak-return');
  const whileArmed = signals(true).painCheckIn;
  assert(!Monitoring.signalHasAccept(whileArmed), 'already running: nothing to start');
  assert(/skipping finger-loading/.test(whileArmed.message) && whileArmed.guide, 'but red pain still says to skip the hangs, with the guide');
});

test('[IB-014] dismissing an amber warning does not hide a red one later that day', () => {
  const active = dayLog => Monitoring.activeSignals({ days: [], benchmarks: null, dayLog, asOfIso: A }).painCheckIn;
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
  const drift = tweakArmed => Monitoring.activeSignals({ days, benchmarks: null, dayLog: {}, asOfIso: A, tweakArmed }).rpeDrift;
  assert(/^Test your max hang/.test(drift(false).action), drift(false).action);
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

const FLAGGED = { ...BM, fingerFlag: { flaggedAt: BUILD_MON } };
const flagState = stored('fingerFlag');
const reminder = root => root.querySelector('[data-red-flag]');
const tapPain = (root, value) => root.querySelector(`button[data-pain-pill][data-val="${value}"]`).click();
const lastToast = () => [...document.querySelectorAll('.toast')].pop()?.textContent ?? '';
const again = root => root.querySelector('[data-signal-accept="painCheckIn"]');
const isFingerWork = ex => ['hangboard', 'campus'].includes(ex.kind) || !!ex.edgeTest;
const isHardClimb = ex => ['boulder', 'limit-boulder', 'route', 'circuit', 'arc', 'open-climb'].includes(ex.kind) && !(ex.rpeRange?.[1] <= 6);

test('[IB-045] Today: a ticked red flag stays as one red reminder with one button, and is kept before the screen is closed', () => {
  for (const [iso, from] of [[BUILD_MON, '[data-signal-accept="painCheckIn"]'], ['2026-06-19', '[data-tweak-start]']]) onDay(iso, { days: iso === BUILD_MON ? { [iso]: pain(7) } : {} }, root => {
    assert(!reminder(root), 'fixture');
    root.querySelector(from).click();
    screenEl().querySelector('[data-tweak-flagged]').click();
    assertEq([flagState(), tweakState()], [{ flaggedAt: iso }, null], 'the back gesture closes the screen without another tap');
    const names = /hangs, campus, hard climbing/;
    assert(/Today reminds you/.test(screenEl().textContent) && names.test(screenEl().textContent), 'the screen says what is off, and where the reminder is');
    screenEl().dispatchEvent(new Event('cancel', { cancelable: true }));
    assertEq(root.querySelectorAll('[data-red-flag]').length, 1);
    assert(reminder(root).classList.contains('major'), 'red');
    assertEq(reminder(root).querySelectorAll('button').length, 1);
    const text = reminder(root).textContent;
    assert(text.includes(iso === BUILD_MON ? 'Mon 15 Jun' : 'Fri 19 Jun') && names.test(text), text);
    assert(!root.querySelector('[data-tweak-start], [data-signal-accept="painCheckIn"]'), 'and nothing on the page offers a return now');
  });
});

test('[IB-045] Today: the reminder is on every kind of page, also weeks later, and on the pages of other days', () => {
  const pages = { '2026-06-16': 'a light Tuesday', '2026-06-17': 'a rest day', '2026-06-18': 'a Thursday', '2026-07-25': 'the day before the goal', '2026-07-29': 'the retest after the goal', '2026-08-20': 'a cycle that is over', '2026-04-20': 'before the cycle' };
  for (const [iso, page] of Object.entries(pages)) onDay(iso, { benchmarks: FLAGGED }, root => assertEq(root.querySelectorAll('[data-red-flag]').length, 1, page));
  onDay(BUILD_MON, { benchmarks: FLAGGED, settings: { startDate: null } }, root => assert(/Set up your cycle/.test(root.textContent) && reminder(root), 'a plan without a date'));
  onDay('2026-06-16', { benchmarks: { ...FLAGGED, fingerFlag: { flaggedAt: '2026-06-16' } } }, root => {
    for (const iso of [BUILD_MON, '2026-06-18']) {
      setSelectedDate(iso);
      renderToday(root);
      assert(reminder(root), `${iso}: a missed day can be done late, and a later one is planned by it`);
    }
  });
});

test('[IB-045] while a red flag is open the plan has no finger training and no hard climbing, and is that of a sore finger otherwise', () => {
  const kinds = new Set(), easy = new Set();
  for (const focus of ['boulder', 'sport', 'hybrid']) for (const over of [{}, { cycleWeeks: 8, peakType: 'trip' }, { cycleWeeks: 24 }]) {
    const plan = planOf(over, focus), flagged = { ...BM, fingerFlag: { flaggedAt: '2026-05-06' } };
    for (const iso of Program.planDays(plan.settings)) {
      const free = Program.build(plan, iso, BM), session = Program.build(plan, iso, flagged), at = `${focus} ${over.cycleWeeks ?? 12} ${iso}`;
      if (iso < '2026-05-06') { assertEq(session, free, `${at}: a day from before it`); continue; }
      const sore = Program.build({ ...plan, days: { [iso]: pain(4) } }, iso, BM);
      assert(!(session.exercises || []).some(ex => isFingerWork(ex) || isHardClimb(ex) || ex.kind === 'test'), at);
      assert(!/hang|campus|boulder|route|lead|interval|lactic|4×4|touch/i.test(session.label), `${at}: ${session.label}`);
      const rest = ex => (isFingerWork(ex) || isHardClimb(ex) ? kinds.add(ex.kind) && null : ex.kind === 'switched-off' ? null : ex);
      assertEq((session.exercises || []).map(rest), (sore.exercises || []).map(rest), `${at}: everything else, in its place`);
      for (const ex of session.exercises || []) if (['arc', 'open-climb'].includes(ex.kind)) easy.add(ex.kind);
      if (session.isRest || !/^(mon|thu|sat|sun)-/.test(session.sessionId)) continue;
      // Neither the notes nor the warm-up speak of the climbing that is off, and nothing asks who belays it.
      assert(!session.notes.some(note => /climb/i.test(note) && !/finger has been checked/.test(note)), `${at}: ${session.notes}`);
      assert(!/working level/.test(Warmup.forSession(session).warmup.join()) && !Program.asksForBelayer(session), `${at}: ${Warmup.forSession(session).warmup}`);
      for (const ex of session.exercises.filter(ex => ex.kind === 'switched-off')) assert(/until your finger has been checked/.test(ex.prescribed), `${at}: ${ex.prescribed}`);
      assertEq(session.notes.filter(note => /finger has been checked/.test(note)).length, 1, at);
      assert(!session.notes.some(note => /pain check-in|finger-tweak return/i.test(note)), `${at}: ${session.notes}`);
      assert(!session.notes.some(note => /heavy fingers|maximal/i.test(note)), `${at}: speaks of finger training that is off: ${session.notes}`);
    }
  }
  assertEq([...kinds].sort(), ['boulder', 'campus', 'circuit', 'hangboard', 'limit-boulder', 'open-climb', 'route'], 'what goes off');
  assertEq([...easy].sort(), ['arc', 'open-climb'], 'what stays: ARC and the optional climb of a Sunday');
  // What was climbed before the tick keeps its place and its result, and the rest of that day is off.
  const TRIPLES = '2026-06-20', benchmarks = { ...BM, fingerFlag: { flaggedAt: TRIPLES } }, plan = planOf(), { exercises, sessionId } = Program.build(plan, TRIPLES, BM);
  const half = Program.build({ ...plan, days: { [TRIPLES]: { sessionId, status: 'partial', exercises: exercises.map((ex, i) => ({ kind: ex.kind, name: ex.name, actual: i ? {} : { reps: 2, rpe: 9 } })) } } }, TRIPLES, benchmarks);
  assertEq(half.exercises.slice(0, 2).map(ex => ex.kind), ['circuit', 'switched-off']);
  assertEq([Program.build(plan, TRIPLES, benchmarks).label, half.label], ['Easy climbing or rest', 'Boulder triples + open climb']);
});

test('[IB-045] a red flag that was ticked on a phone where it was tomorrow already counts from today', () => {
  const flagged = { ...BM, fingerFlag: { flaggedAt: '2026-06-16' } }, hangs = (benchmarks, iso, today = BUILD_MON) => withToday(today, () => Program.build(planOf(), iso, benchmarks).exercises.filter(ex => ex.kind === 'hangboard').length);
  assertEq([hangs(BM, BUILD_MON), hangs(flagged, BUILD_MON), hangs(flagged, '2026-06-22')], [1, 0, 0]);
  assertEq(hangs(flagged, BUILD_MON, '2026-06-16'), 1, 'a day before it keeps its session');
  assertEq(hangs({ ...BM, fingerFlag: { flaggedAt: '2026-06-16', checkedAt: BUILD_MON } }, BUILD_MON), 1, 'checked today');
  onDay(BUILD_MON, { benchmarks: flagged }, root => assert(reminder(root) && !root.querySelector('#ex-0-kg'), 'Today too'));
  // So does a check-up there: the hangs are back, and a max test still waits for another day.
  const checked = { ...BM, fingerFlag: { flaggedAt: '2026-06-01', checkedAt: '2026-06-09' } }, RETEST = '2026-06-08';
  assertEq([hangs(BM, '2026-06-01', RETEST), hangs(checked, '2026-06-01', RETEST), hangs(checked, RETEST, RETEST) > 0], [2, 0, true]);
  withToday(RETEST, () => assertEq([BM, checked].map(benchmarks => Program.build(planOf(), RETEST, benchmarks).sessionId), ['mon-retest', 'mon-hangboard-base']));
});

test('[IB-045] a finger with a red flag gets no light no-hangs', () => {
  const lists = benchmarks => ['2026-06-16', '2026-06-17', '2026-06-18', '2026-06-21'].map(iso => {
    const session = Program.build(planOf(), iso, benchmarks);
    return (session.isRest ? Warmup.restRecoveryChecklist(session) : Warmup.forSession(session).warmup).some(line => /no-hangs/.test(line));
  });
  assertEq([lists(BM), lists(FLAGGED)], [[true, true, true, true], [false, false, false, false]]);
});

test('[IB-045] a red flag on a test day: the test waits, also on the day of the check-up, and comes back after it', () => {
  const RETEST = '2026-06-08', NEXT = '2026-05-11', GOAL_PAST = '2026-07-29';
  const id = (iso, benchmarks, over = {}) => Program.build({ ...planOf(), ...over }, iso, benchmarks, null, iso).sessionId;
  const flag = (flaggedAt, checkedAt) => ({ ...BM, fingerFlag: { flaggedAt, ...(checkedAt && { checkedAt }) } });
  assertEq([id(START, BM), id(START, flag(START))], ['mon-cycle-test', 'mon-hangboard-base']);
  const first = { days: { [START]: { sessionId: 'mon-hangboard-base', status: 'completed', exercises: Program.build(planOf(), START, flag(START)).exercises.map(ex => ({ ...ex, actual: {} })) } } };
  assertEq([id(NEXT, flag(START, '2026-05-07'), first), id(NEXT, flag('2026-04-30', START), first), id(NEXT, flag(START), first)], ['mon-cycle-test', 'mon-cycle-test', 'mon-hangboard-base'], 'week 2 takes over the test, unless it is still open');
  const around = iso => [BM, flag('2026-04-20'), flag('2026-04-20', iso), flag('2026-04-20', addIsoDays(iso, -1))].map(benchmarks => id(iso, benchmarks));
  assertEq(around(START), ['mon-cycle-test', 'mon-hangboard-base', 'mon-hangboard-base', 'mon-cycle-test']);
  assertEq(around(RETEST), ['mon-retest', 'mon-hangboard-base', 'mon-hangboard-base', 'mon-retest']);
  assertEq(around(GOAL_PAST), ['post-goal-retest', 'out-of-cycle', 'out-of-cycle', 'post-goal-retest']);

  const on = (iso, benchmarks, day) => Program.build({ ...planOf(), days: day ? { [iso]: day } : {} }, iso, benchmarks, null, iso);
  const why = /because your finger has only just been checked/, wrong = /pain check-in|Already done/;
  for (const iso of [START, RETEST]) for (const day of [undefined, pain(6)]) {
    const said = on(iso, flag('2026-04-20', iso), day).notes.join(' ');
    assert(why.test(said) && !wrong.test(said), `${iso}: ${said}`);
  }
  // With the pull-up logged before the tick, the page stays. What was not tested yet still waits.
  const page = on(RETEST, BM), logged = { sessionId: page.sessionId, status: 'partial', exercises: page.exercises.map((ex, i) => ({ ...ex, actual: i === 1 ? { kg: 31 } : {} })) };
  const { exercises, notes } = on(RETEST, flag(RETEST, RETEST), logged), off = exercises.filter(ex => ex.kind === 'switched-off');
  assertEq([exercises[1].kind, off.map(ex => ex.name)], ['test', page.exercises.filter((ex, i) => ex.kind === 'test' && i !== 1).map(ex => `${ex.name} — off`)]);
  assert([...off.map(ex => ex.prescribed), notes.join(' ')].every(text => why.test(text) && !wrong.test(text)), notes.join(' '));
});

test('[IB-196] a red flag and the pain question: while the flag is open only its own reminder shows, and after the check-up a test still waits for an answer', () => {
  const RETEST = '2026-06-08', TEXTS = [/Nothing since/, /Off until your finger has been checked/, /has only just been checked/, /No strength test yet/];
  const on = (checkedAt, today = {}) => {
    const fingerFlag = { flaggedAt: '2026-06-04', ...(checkedAt && { checkedAt }) };
    let seen;
    onDay(RETEST, { benchmarks: { ...BM, fingerFlag }, days: { '2026-06-04': pain(6), [RETEST]: today } }, root => { seen = [Program.build(Storage.getActivePlan(), RETEST, Storage.get().benchmarks, null, RETEST).sessionId, ...TEXTS.map(text => text.test(root.textContent))]; });
    return seen;
  };
  assertEq(on(null), ['mon-hangboard-base', false, true, false, false], 'open');
  assertEq(on(RETEST), ['mon-hangboard-base', true, false, true, false], 'checked today');
  assertEq(on('2026-06-06'), ['mon-hangboard-base', true, false, false, true], 'checked on Saturday');
  assertEq(on('2026-06-06', pain(1)), ['mon-retest', false, false, false, false], 'and fine today');
});

test('[IB-045] the days until the check-up keep their session, and what was done before the tick keeps its place', () => {
  const checked = { ...BM, fingerFlag: { flaggedAt: BUILD_MON, checkedAt: '2026-06-25' } };
  for (const iso of Program.planDays(planOf().settings)) {
    const usual = Program.build(planOf(), iso, iso >= BUILD_MON && iso < '2026-06-25' ? FLAGGED : BM);
    if (iso === '2026-06-25') usual.exercises.forEach(ex => { delete ex.targetRange; }); // on the day of the check-up no more than the target
    assertEq(Program.build(planOf(), iso, checked), usual, iso);
  }
  assertEq(['2026-06-14', BUILD_MON, '2026-06-24', '2026-06-25'].map(iso => TweakReturn.flaggedOn(checked, iso)), [false, true, true, false]);
  assertEq([TweakReturn.openFlag(FLAGGED), TweakReturn.openFlag(checked), TweakReturn.openFlag(BM), TweakReturn.openFlag(null)], [BUILD_MON, null, null, null]);

  // Hangs and campus are both on this Monday. One was done, or all of it.
  const free = Program.build(planOf(), BUILD_MON, BM), stored = { sessionId: free.sessionId, exercises: free.exercises.map((ex, i) => ({ ...ex, actual: i ? {} : { kg: 10 } })) };
  const offOn = day => Program.build({ ...planOf(), days: { [BUILD_MON]: day } }, BUILD_MON, FLAGGED).exercises.flatMap((ex, i) => (ex.kind === 'switched-off' ? [i] : []));
  assertEq([offOn({ ...stored, status: 'partial' }), offOn({ ...stored, status: 'completed' })], [[2], []]);
});

test('[IB-045] Today: "It has been checked" offers the return, and only an answer takes the reminder away', () => {
  const later = '2026-06-25', open = root => reminder(root).querySelector('button').click();
  onDay(later, { benchmarks: FLAGGED }, root => {
    open(root);
    assert(screenEl().querySelector('.wizard-foot').inert, 'the second half of a double tap answers nothing');
    assert(!screenEl().querySelector('.tweak-flags'), 'not the list again: a pop that was felt stays a yes');
    assert(/checked the finger/.test(screenEl().textContent) && /85%/.test(screenEl().textContent), screenEl().textContent);
    screenEl().querySelector('.wizard-top [data-close]').click();
    assertEq([flagState(), !!reminder(root)], [{ flaggedAt: BUILD_MON }, true], 'Cancel');
    open(root);
    screenEl().dispatchEvent(new Event('cancel', { cancelable: true }));
    assertEq([flagState(), !!reminder(root)], [{ flaggedAt: BUILD_MON }, true], 'Escape');
    open(root);
    assertEq(screenEl().querySelector('[data-tweak-checked]').textContent, 'No return needed');
    screenEl().querySelector('[data-tweak-checked]').click();
    assertEq([flagState(), tweakState(), !!reminder(root), !!screenEl()], [{ flaggedAt: BUILD_MON, checkedAt: later }, null, false, false]);
    assert(root.querySelector('[data-tweak-start]'), 'and one can be started by hand again');
  });
  onDay(later, { benchmarks: FLAGGED }, root => {
    open(root);
    screenEl().querySelector('[data-tweak-none]').click();
    assertEq([flagState(), tweakState()], [{ flaggedAt: BUILD_MON, checkedAt: later }, TweakReturn.arm(later, 0.85)]);
    assert(!reminder(root) && root.querySelector('[data-tweak-card]'), 'the return took its place');
  });
});

test('[IB-045] Today: during a return the card has a way to the red flags, and while one is open the return stands still', () => {
  const armedAt = '2026-05-25', running = armedBm({ armedAt, ceilingPct: 0.88, lastRampIso: '2026-06-08', redFlagsAckAt: armedAt });
  const card = root => root.querySelector('[data-tweak-card]'), WED = '2026-06-17', FRI = '2026-06-26';
  onDay(WED, { benchmarks: running }, root => {
    root.querySelector('[data-tweak-worse]').click();
    assert(/start the return again/.test(screenEl().textContent) && /start again$/.test(screenEl().querySelector('[data-tweak-none]').textContent), screenEl().textContent);
    screenEl().querySelector('[data-tweak-flagged]').click();
    screenEl().querySelector('[data-close]').click();
    assertEq([flagState(), tweakState()], [{ flaggedAt: WED }, running.fingerTweak]);
    assert(reminder(root) && !card(root), 'what the card says about hangs would contradict the reminder');
  });
  const behind = { ...running, fingerFlag: { flaggedAt: WED } };
  onDay('2026-06-22', { benchmarks: behind }, root => {
    root.querySelector('[data-pain-pill][data-val="0"]').click();
    assertEq([tweakState(), !!card(root)], [running.fingerTweak, false], 'a clear check-in takes no step');
    assert(!root.querySelector('[data-suggest-btn][data-kind="hangboard"]') && /Off until your finger has been checked/.test(root.textContent) && !/under the cap/.test(root.textContent), 'and nothing says how to hang');
  });
  const answer = (sel, label) => { let left; onDay(FRI, { benchmarks: behind }, root => {
    reminder(root).querySelector('button').click();
    assert(/was at 88% of your max/.test(screenEl().textContent), screenEl().textContent);
    assertEq(screenEl().querySelector(sel).textContent, label);
    screenEl().querySelector(sel).click();
    assert(!reminder(root) && card(root));
    left = [flagState(), tweakState(), card(root).textContent];
  }); return left; };
  const flag = { flaggedAt: WED, checkedAt: FRI };
  const [onFlag, on, says] = answer('[data-tweak-checked]', 'Go on with the return');
  assertEq([onFlag, on], [flag, { armedAt, ceilingPct: 0.88, lastRampIso: FRI, redFlagsAckAt: FRI }]);
  assert(/From Fri 3 Jul, a clear pain check-in .* raises the cap to 89%/.test(says), 'the next step counts from that day');
  assertEq(answer('[data-tweak-none]', 'Start it again').slice(0, 2), [flag, { armedAt, ceilingPct: 0.85, lastRampIso: FRI, redFlagsAckAt: FRI }]);
});

test('[IB-045] a return that starts again keeps its days so far, and pain on that day takes no step back', () => {
  const armedAt = '2026-05-25', THU = '2026-06-04', running = armedBm({ armedAt, ceilingPct: 0.88, lastRampIso: BUILD_MON, redFlagsAckAt: armedAt }), days = { [BUILD_MON]: pain(7) };
  onDay(BUILD_MON, { benchmarks: running, days }, root => {
    const offer = root.querySelector('[data-signal-accept="painCheckIn"]');
    assertEq(offer.textContent.trim(), 'Start the return again');
    offer.click();
    screenEl().querySelector('[data-tweak-none]').click();
    const again = { armedAt, ceilingPct: 0.85, lastRampIso: BUILD_MON, redFlagsAckAt: BUILD_MON };
    assertEq(tweakState(), again);
    assert(!root.querySelector('[data-signal-accept="painCheckIn"]') && /From Mon 22 Jun/.test(root.querySelector('[data-tweak-card]').textContent), 'there is nothing to go back from now');
    root.querySelector('[data-pain-pill][data-val="6"]').click();
    assertEq(tweakState(), again, 'the cap was not raised that day');
    assert(Program.build(planOf(), THU, Storage.get().benchmarks).exercises[0].kind === 'switched-off', 'a Thursday of the return so far has its hangs off, as it had');
  });
  onDay(BUILD_MON, { benchmarks: armedBm({ armedAt: '2026-06-11', lastRampIso: '2026-06-11', redFlagsAckAt: '2026-06-11' }), days }, root =>
    assert(!root.querySelector('[data-signal-accept="painCheckIn"]') && root.querySelector('[data-signal-banner="painCheckIn"] [data-guide]'), 'in its first days the pain advice points at the guide'));
});

test('[IB-045] Today: a missed day from before the red flag says to skip the hangs, not how to do them late', () => {
  const at = (benchmarks, sel) => { let found; onDay('2026-06-23', { benchmarks }, root => { setSelectedDate('2026-06-22'); renderToday(root); found = !!root.querySelector(sel); }); return found; };
  const back = armedBm({ armedAt: '2026-06-23', lastRampIso: '2026-06-23' });
  assertEq([at(back, '[data-before-tweak]'), at({ ...back, fingerFlag: { flaggedAt: '2026-06-23' } }, '[data-before-tweak]')], [true, false]);
  assert(at({ ...BM, fingerFlag: { flaggedAt: '2026-06-23' } }, '[data-red-flag]'));
});

test('[IB-045] while a red flag is open, no other advice offers a return or asks for a max hang', () => {
  const tooHard = kg => ({ exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', rpeRange: [8, 9], actual: { kg, rpe: 9.5 } }] });
  const days = { '2026-06-01': tooHard(6), '2026-06-08': tooHard(6), [BUILD_MON]: pain(7) };
  const advice = (benchmarks, render, sel) => { let el; onDay(BUILD_MON, { benchmarks, days, render }, root => { el = ['painCheckIn', 'rpeDrift'].map(key => root.querySelector(sel(key))?.cloneNode(true)); }); return el; };
  for (const [render, sel, accept] of [[renderToday, key => `[data-signal-banner="${key}"]`, '[data-signal-accept]'], [renderLog, key => `[data-log-signal="${key}"]`, '[data-log-signal-accept]']]) {
    assert(advice(BM, render, sel)[0].querySelector(accept), 'fixture: red pain offers one');
    const [red, drift] = advice(FLAGGED, render, sel);
    assert(!red.querySelector(accept) && red.querySelector('[data-guide]') && /skipping finger-loading/.test(red.textContent), 'the pain advice stays, with the guide');
    assertEq(drift, undefined, 'hangs that were too hard say nothing while there are none');
  }
  // Pull-ups go on, but not up to a max.
  const pulled = Object.entries(days).slice(0, 2).map(([iso, { exercises: [ex] }]) => [iso, { exercises: [{ ...ex, kind: 'pullup' }] }]);
  const quiet = Monitoring.activeSignals({ days: pulled, benchmarks: {}, dayLog: {}, asOfIso: A, flagged: true });
  assert(/no max test/i.test(quiet.rpeDrift.action), 'also without pain today');
});

test('[IB-045] hangs that were too hard ask for no max hang on the day of the check-up, and for one the day after', () => {
  const tooHard = { exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', rpeRange: [8, 9], actual: { kg: 6, rpe: 9.5 } }] };
  for (const [render, sel] of [[renderToday, '[data-signal-banner="rpeDrift"]'], [renderLog, '[data-log-signal="rpeDrift"]']]) {
    const asks = checkedAt => {
      let text;
      onDay(BUILD_MON, { benchmarks: { ...BM, fingerFlag: { flaggedAt: '2026-06-11', checkedAt } }, days: { '2026-06-01': tooHard, '2026-06-08': tooHard }, render }, root => { text = root.querySelector(sel).textContent; });
      return [/Test your max hang/.test(text), /No max test on the day of a check-up/.test(text)];
    };
    assertEq([asks('2026-06-14'), asks(BUILD_MON)], [[true, false], [false, true]]);
  }
});

test('[IB-045] the warm-up of the first Build Monday asks for no max hang while a red flag is open, nor on the day of the check-up', () => {
  const page = Program.build(planOf(), BUILD_MON, BM), done = { sessionId: page.sessionId, status: 'partial', exercises: page.exercises.map((ex, i) => ({ ...ex, actual: i ? {} : { kg: 10 } })) };
  const warmup = (benchmarks, day) => { let text; onDay(BUILD_MON, { benchmarks: { ...benchmarks, history: [{ date: START, maxHang20mm: 20 }] }, days: day ? { [BUILD_MON]: day } : {} }, root => { text = [...root.querySelectorAll('[data-warmup]')].map(box => box.closest('li').textContent).join(' | '); }); return text; };
  const checked = { ...BM, fingerFlag: { flaggedAt: '2026-06-11', checkedAt: BUILD_MON } };
  for (const day of [undefined, done]) assertEq([BM, FLAGGED, checked].map(benchmarks => /15-min micro-retest/.test(warmup(benchmarks, day))), [true, false, false], day ? 'hangs done' : 'nothing done');
  assert(/hangs @/.test(warmup(BM, done)) && !/hang/i.test(warmup(FLAGGED, done)), 'and with hangs done before the tick it lists no more of them: ' + warmup(FLAGGED, done));
});

test('[IB-045] the retest after the goal, with a max hang done before the tick: the rest is off, and the warm-up has no hangs', () => {
  const iso = '2026-07-29', page = Program.build(planOf(), iso, BM), day = { sessionId: page.sessionId, status: 'partial', exercises: page.exercises.map((ex, i) => ({ ...ex, actual: i ? {} : { kg: 21 } })) };
  const session = Program.build({ ...planOf(), days: { [iso]: day } }, iso, { ...BM, fingerFlag: { flaggedAt: iso } }), off = session.exercises.filter(ex => ex.kind === 'switched-off');
  assertEq([page.sessionId, session.sessionId, session.exercises[0].kind], ['post-goal-retest', 'post-goal-retest', 'test']);
  assert(off.length && off.every(ex => /Off until your finger has been checked/.test(ex.prescribed)), JSON.stringify(session.exercises));
  assert(!Warmup.forSession(session, { benchmarks: BM }).warmup.some(line => /hang/i.test(line)));
});

test('[IB-045] while a red flag is open during a return, nothing on the page is about the cap', () => {
  const armedAt = '2026-05-25', benchmarks = { ...armedBm({ armedAt, ceilingPct: 0.88, lastRampIso: BUILD_MON, redFlagsAckAt: armedAt }), fingerFlag: { flaggedAt: BUILD_MON } };
  onDay(BUILD_MON, { benchmarks }, root => {
    tapPain(root, 7);
    assertEq(tweakState().ceilingPct, 0.87, 'fixture: the step of that day is taken back');
    assert(!again(root) && reminder(root), 'the reminder has the only button');
    assert(!/hang cap/i.test(lastToast() ?? ''), lastToast());
  });
});

test('[IB-045] Log: a red flag ticked there takes the offer away at once', () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) }, render: renderLog }, root => {
    root.querySelector('[data-log-signal-accept="painCheckIn"]').click();
    screenEl().querySelector('[data-tweak-flagged]').click();
    screenEl().querySelector('[data-close]').click();
    assertEq(flagState(), { flaggedAt: BUILD_MON });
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
    assertEq([flagState(), tweakState()], [{ flaggedAt: BUILD_MON }, finished.fingerTweak]);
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
    fingerTap(btn);
    assert(!guideEl(), 'a double tap on Close does nothing on that page');

    root.querySelector('[data-signal-accept="painCheckIn"]').click();
    const asked = flags(screenEl());
    screenEl().querySelector('[data-guide]').click();
    assertEq(flags(guideEl()), asked, 'the guide and the question before a return name the same signs');
    guideEl().dispatchEvent(new Event('cancel', { cancelable: true }));
    assert(!guideEl() && screenEl().open, 'Escape goes back to the question');
    screenEl().querySelector('[data-tweak-flagged]').click();
    screenEl().querySelector('[data-guide]').click();
    assert(guideEl().open, 'also from the advice to stop');
    assertEq([flagState(), tweakState()], [{ flaggedAt: BUILD_MON }, null]);
  });
});

test('[IB-112] a moment after a screen has closed, the page takes taps again', async () => {
  onDay(BUILD_MON, { days: { [BUILD_MON]: pain(7) } }, root => {
    root.querySelector('[data-signal-banner="painCheckIn"] [data-guide]').click();
    guideEl().querySelector('[data-close]').click();
  });
  const btn = document.body.appendChild(document.createElement('button'));
  let taps = 0;
  btn.onclick = () => { taps++; };
  try {
    fingerTap(btn);
    assertEq(taps, 0, 'fixture: it takes none at first');
    btn.click();
    assertEq(taps, 1, 'a key on the keyboard is no tap');
    await new Promise(done => setTimeout(done, 600));
    fingerTap(btn);
    assertEq(taps, 2);
  } finally { btn.remove(); }
});

test('[IB-014] Today: logging red pain shows the banner straight away, and open cards are left alone', () => {
  // On Monday the cards name the most for a sore finger (IB-167), so they are drawn again. Saturday's stay.
  for (const [iso, isDrawnAgain] of [[BUILD_MON, true], [addIsoDays(BUILD_MON, 5), false]]) onDay(iso, {}, root => {
    assert(!root.querySelector('[data-signal-banner]'), 'fixture: a quiet day');
    const card = root.querySelector('[data-ex="1"]'), isOpen = card.open = true;
    root.querySelector('button[data-pain-pill][data-val="7"]').click();
    assert(root.querySelector('[data-signal-accept="painCheckIn"]'), 'the banner must not wait for the next visit');
    assertEq([root.querySelector('[data-ex="1"]').open, !root.contains(card)], [isOpen, isDrawnAgain], iso);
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
    assert(/85%/.test(card.textContent) && /6\.5 kg/.test(card.textContent) && /It ends on its own at 92%, which a new phase can change\./.test(card.textContent), card.textContent);
    assert(/log your pain to progress the return/i.test(card.textContent));
    assert(/convention/i.test(card.textContent), 'KG-C7: the numbers are disclosed as unvalidated');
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
  // Above the phase's band already (Peak → Taper): "ends at 92%" beside "capped at 94%"
  // would read as a mistake.
  onDay(BUILD_MON, { benchmarks: armedBm({ ceilingPct: 0.94 }) }, root => {
    const text = root.querySelector('[data-tweak-card]').textContent;
    assert(/94%/.test(text) && !/92%/.test(text) && /ends the return/.test(text), text);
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
  for (const iso of [BUILD_MON, '2026-06-17']) {
    onDay(iso, { benchmarks: armedBm({ ceilingPct: 0.91, lastRampIso: addIsoDays(iso, -7) }) }, root => {
      const card = () => root.querySelector('[data-tweak-card]')?.textContent ?? 'no card';
      const campus = () => /Campus warmup/.test(root.textContent);
      root.querySelector('button[data-pain-pill][data-val="1"]').click();
      assertEq(tweakState().endedAt, iso);
      assert(/Finished today/.test(card()) && !/capped/.test(card()), `${iso}: ${card()}`);
      for (const answer of ['sleep', 'soreness', 'fatigue']) root.querySelector(`[data-pill="${answer}"][data-val="4"]`)?.click();
      renderToday(root);
      assert(root.querySelector('[data-pain-worse]').closest('details')?.open ?? true, `${iso}: "Correct it below" is on the page, not in a closed fold`);
      assertEq(campus(), iso === BUILD_MON, 'the normal session is back');
      const worse = root.querySelector('[data-pain-worse]');
      worse.checked = true; worse.dispatchEvent(new Event('change', { bubbles: true }));
      assert(/capped at 91%/.test(card()) && !campus(), `${iso}, running again: ${card()}`);
      assert(!tweakState().endedAt && root.querySelector('[data-tweak-stop]'));
      assertEq(root.querySelector('[data-signal-accept="painCheckIn"]').textContent.trim(), 'Start the return again');
    });
  }
  onDay('2026-06-16', { benchmarks: armedBm({ endedAt: BUILD_MON }) }, root =>
    assert(!root.querySelector('[data-tweak-card]') && root.querySelector('[data-tweak-start]'), 'the day after, it is simply over'));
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
  assertEq(noteOn('2026-06-22', { benchmarks: armedBm({ armedAt: '2026-06-01', stoppedAt: '2026-06-17' }) }), null, 'a day after one that was stopped where it was tomorrow already');
});

test('[IB-156] a return that was started on a phone where it was tomorrow already counts from today', () => {
  const benchmarks = armedBm({ armedAt: '2026-06-16', lastRampIso: '2026-06-16', redFlagsAckAt: '2026-06-16' });
  onDay(BUILD_MON, { benchmarks }, root => {
    assertEq(root.querySelector('#ex-0-kg').value, '6.5', 'capped');
    assert(root.querySelector('[data-tweak-card]') && !root.querySelector('[data-before-tweak], [data-tweak-start]'), 'and the page says why');
    root.querySelector('[data-pain-pill][data-val="1"]').click();
    assertEq(tweakState(), benchmarks.fingerTweak, 'the first step is still a week away');
    assertEq(TweakReturn.armedOn(benchmarks, '2026-06-14'), null, 'yesterday keeps its session');
    root.querySelector('[data-tweak-stop]').click();
    root.querySelector('[data-tweak-stop-yes]').click();
    assertEq([TweakReturn.armedOn(Storage.get().benchmarks, BUILD_MON), TweakReturn.armedOn(Storage.get().benchmarks, '2026-06-16')], [null, null], 'stopped, tomorrow as well');
  });
  // So does its end.
  for (const armedAt of ['2026-06-01', '2026-06-16']) {
    const stopped = armedBm({ armedAt, stoppedAt: '2026-06-16' });
    onDay(BUILD_MON, { benchmarks: stopped }, root => assert(root.querySelector('[data-tweak-start]') && !root.querySelector('[data-tweak-card]'), `from ${armedAt}, stopped there`));
    withToday(BUILD_MON, () => assertEq(['2026-06-08', BUILD_MON, '2026-06-16'].map(iso => !!TweakReturn.armedOn(stopped, iso)), [armedAt < '2026-06-08', false, false]));
  }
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

test('[IB-014] Today: pain logged in another plan still holds the ceiling, until that day is corrected (IB-162)', () => {
  for (const [corrected, pct] of [[false, 0.85], [true, 0.86]]) onDay(BUILD_MON, { benchmarks: armedBm({ armedAt: '2026-06-01', lastRampIso: '2026-06-01' }), days: { '2026-06-13': pain(6) } }, root => {
    const old = Storage.activeId();
    Storage.setActivePlan(Storage.addPlan({ name: 'Next cycle', anchorMode: 'startDate', startDate: BUILD_MON }));
    if (corrected) Storage.setDay(old, '2026-06-13', pain(1));
    renderToday(root);
    assert(root.querySelector('[data-tweak-card]'), 'a new cycle must not silently end the return');
    root.querySelector('button[data-pain-pill][data-val="0"]').click();
    assertEq(tweakState().ceilingPct, pct, 'Saturday\'s red pain happened to the same finger');
  });
});

test('[IB-014] Today: with two plans on the go, the return ends at the heavier one\'s band', () => {
  const tapInNewPlan = (oldPlan, settings) => { let state; onDay(PEAK_THU, { benchmarks: armedBm({ ceilingPct: 0.92, lastRampIso: addIsoDays(PEAK_THU, -1) }), settings }, root => {
    const old = Storage.getActivePlan();
    Storage.setActivePlan(Storage.addPlan({ name: 'Next cycle', anchorMode: 'startDate', startDate: '2026-07-06' }));
    Storage.updatePlan(old.id, oldPlan);
    renderToday(root);
    root.querySelector('button[data-pain-pill][data-val="1"]').click();
    state = tweakState();
  }); return state; };
  assert(!tapInNewPlan({}).endedAt, 'the other plan is in Peak and still asks for 96%');
  assertEq(tapInNewPlan({ archived: true }).endedAt, PEAK_THU, 'archived, it asks for nothing: Base ends at 92%');
  assertEq(tapInNewPlan({}, { startDate: '2026-01-05' }).endedAt, PEAK_THU, 'nor does a cycle that is over');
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
  onDay('2026-07-28', { benchmarks: armedBm({ armedAt: '2026-06-01', ceilingPct: 0.99, lastRampIso: '2026-07-20' }) }, root => {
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
});

test('[IB-161] Today: a rest day asks for the pain as well, because "worse this morning" is about the hangs of the day before', () => {
  const thursday = '2026-06-18', friday = '2026-06-19', rows = root => root.querySelectorAll('[data-pill-group="pain"]').length;
  onDay(friday, { days: { [thursday]: { sessionId: 'thu-limit', status: 'completed', exercises: [{ name: 'Max hangs', kind: 'hangboard', actual: { kg: 12, rpe: 9 } }] } } }, root => {
    assertEq([!!root.querySelector('[data-rest-check]'), rows(root)], [true, 1]);
    const box = root.querySelector('[data-pain-worse]');
    assert(/Worse this morning than after your last session/.test(box.closest('label').textContent), 'and on a Saturday "yesterday" was a rest day');
    box.click();
    const { sessionId, label, status, readiness } = Storage.getDay(friday);
    assertEq([sessionId, label, status, readiness], ['rest', root.querySelector('.display-title').textContent, 'rest', { pain: { settledByMorning: false } }]);
    assert(root.querySelector('[data-signal-banner="painCheckIn"] [data-signal-accept]'), 'the advice, with the offer of a return');
    assert(root.querySelector('[data-pain-worse]').checked && rows(root) === 1);
    root.querySelector('[data-pain-pill][data-val="1"]').click();
    root.querySelector('[data-pain-worse]').click();
    assertEq([Storage.getDay(friday).readiness.pain, root.querySelector('[data-signal-banner="painCheckIn"]')], [{ settledByMorning: true, value: 1 }, null]);
    root.querySelector('[data-rest-check="0"]').click();
    renderToday(root);
    assertEq([root.querySelector('[data-pain-pill].active').dataset.val, root.querySelector('[data-rest-check="0"]').checked], ['1', true], 'beside the checklist');
  });
  // A return asks on its own card. Its last check-in ends it, and the question stays there that day.
  onDay('2026-06-17', { benchmarks: armedBm({ armedAt: '2026-05-04', ceilingPct: 0.99, lastRampIso: '2026-06-08' }) }, root => {
    assertEq([rows(root), !!root.querySelector('[data-tweak-card] [data-pain-pill]')], [1, true]);
    root.querySelector('[data-pain-pill][data-val="0"]').click();
    assertEq([tweakState().endedAt, rows(root), !!root.querySelector('[data-tweak-start]')], ['2026-06-17', 1, true]);
  });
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
    const yes = root.querySelector('[data-tweak-stop-yes]');
    assert(yes.inert, 'nor can the second half of a double tap, which lands on "yes" on a narrow phone');
    root.querySelector('[data-tweak-stop-no]').click();
    assert(armed());
    root.querySelector('[data-tweak-stop]').click();
    // Stopping alone brings no max test back while the finger counts as sore (ADR-0025).
    assert(/After pain, a test waits for a check-in without it\./.test(root.querySelector('[data-tweak-stop-ask]').textContent));
    yes.click();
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
  const isPlain = root => /^load\s*bodyweight$/i.test(loadRow(root).textContent.trim());
  onDay(baseMon, { benchmarks: armedBm() }, root => assert(isPlain(root), '70 of 90 kg is already under the cap'));
  onDay(baseMon, { benchmarks: { ...BM, maxHang20mm: 5 } }, root => assert(isPlain(root), 'and unarmed nothing comes off'));
});

test('[IB-014] Today: a retest Monday saves the pull-up on its own and leaves the max hang alone', () => {
  onDay(RETEST_MON, { benchmarks: armedBm() }, root => {
    assert(!root.querySelector('#ex-0-kg'), 'no input for the switched-off hang test');
    assert(!root.querySelector('[data-retest-benchmark]'), 'nothing measured yet');
    const pull = root.querySelector('#ex-1-kg');
    pull.value = '32'; pull.dispatchEvent(new Event('change', { bubbles: true }));
    assert(!/hang result/.test(root.querySelector('#retestBenchmarkBox').textContent), 'the hang test is off, so nothing is missing');
    root.querySelector('[data-retest-benchmark]').click();
    const { maxHang20mm, pullup1RM, bodyweight, history } = Storage.get().benchmarks;
    assertEq({ maxHang20mm, pullup1RM, bodyweight }, { maxHang20mm: 20, pullup1RM: 32, bodyweight: 70 });
    assertEq(history, [{ date: RETEST_MON, maxHang20mm: null, pullup1RM: 32 }], 'the hang is "not tested", not a repeat of 20');
    assert(tweakState(), 'the return goes on');
  });
  onDay(RETEST_MON, {}, root => {
    const pull = root.querySelector('#ex-1-kg');
    pull.value = '32'; pull.dispatchEvent(new Event('change', { bubbles: true }));
    assert(/No max hang result yet/.test(root.querySelector('#retestBenchmarkBox').textContent), 'not armed, the hang test is on');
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

test('[IB-295] a return that starts with a new plan, and a pull-up that is tested already: the page asks for no max', () => {
  const page = (days, history) => Program.build({ ...planOf(), days }, START, armedBm({}, { ...BM, history }), null, START), tested = [{ date: START, pullup1RM: 30 }];
  const s = page({}, tested), usual = page({}, []);
  assertEq([s.sessionId, s.testNote, s.exercises.map(ex => ex.name)], [usual.sessionId, undefined, usual.exercises.map(ex => ex.name + (ex.kind === 'pullup' ? ' — off' : ''))]);
  assertEq(s.tweakNote, usual.tweakNote, 'the hangs of the return are there');
  // Work that was logged on the page of the tests, before the return was started.
  const day = { sessionId: 'mon-cycle-test', status: 'partial', exercises: [{ name: 'Max 10s hang on 20mm edge', kind: 'test', actual: {} }, { name: '1RM weighted pull-up', kind: 'test', actual: {} }, { name: 'Core', kind: 'core', actual: { done: true } }] }, logged = page({ [START]: day }, tested);
  assertEq([logged.sessionId, logged.exercises.map(ex => ex.kind).slice(0, 2)], ['mon-cycle-test', ['switched-off', 'switched-off']], 'fixture');
  assertEq(logged.testNote, 'Your pull-up is already tested, so today is only the rest of the session.');
});

test('[IB-014] Log: the signals panel opens the same screen', () => {
  const thursday = addIsoDays(BUILD_MON, 3);
  onDay(thursday, {}, root => {
    Storage.setDay(thursday, pain(7), { status: 'partial' });
    renderLog(root);
    const inPanel = sel => root.querySelector(`#logSignalsPanel ${sel}`), plan = () => root.textContent.match(/Plan: ([^·]*)/)?.[1].trim();
    root.querySelector('[data-log-toggle]').click();
    assertEq(plan(), 'Max hangs + Limit Bouldering (Build)');
    assert(inPanel('[data-guide="finger-tweak"]'));
    inPanel('[data-log-signal-accept="painCheckIn"]').click();
    assertEq(tweakState(), null);
    screenEl().querySelector('[data-tweak-none]').click();
    assertEq(tweakState().armedAt, thursday);
    assert(!inPanel('[data-log-signal-accept="painCheckIn"]'), 'the panel refreshes');
    assert(inPanel('[data-log-signal="painCheckIn"]'), 'red pain is still red pain');
    assertEq(plan(), 'Limit Bouldering (Build)', 'and the day itself says what is left of it');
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

test('[IB-013] a return started after the test was logged keeps the page, and never mentions a boulder test', () => {
  const tested = { [START]: { sessionId: 'mon-cycle-test', exercises: [
    { kind: 'test', name: 'Max 10s hang on 20mm edge', actual: {} }, { kind: 'test', name: '1RM weighted pull-up', actual: { kg: 32 } }
  ] } };
  const s = Program.build({ ...planOf(), days: tested }, START, armedBm());
  assertEq(s.sessionId, 'mon-cycle-test');
  assert(inputVisibility(s.exercises[0]).none && /off/.test(s.exercises[0].name), 'the hang test is off');
  assert(/hang tests are off/.test(s.tweakNote) && !/boulder/.test(s.tweakNote), s.tweakNote);
  assert(/boulder test/.test(Program.build(planOf(), RETEST_MON, armedBm()).tweakNote), 'the end-of-Base retest has one');
});

test('[IB-044] the return says how to climb the boulder test of a retest, but not when pain has taken that test off', () => {
  // With the pull-up logged the page stays the retest, whatever the check-in says next.
  const says = checkIn => {
    const day = { sessionId: 'mon-retest', status: 'partial', ...checkIn, exercises: [{}, { actual: { kg: 32 } }] };
    const s = Program.build({ ...planOf(), days: { [RETEST_MON]: day } }, RETEST_MON, armedBm());
    return [s.exercises[2].name, /hang tests are off/.test(s.tweakNote), /boulder test/.test(s.tweakNote)];
  };
  assertEq(says({}), ['Max boulder grade today', true, true]);
  assertEq(says(pain(4)), ['Max boulder grade today — off', true, false]);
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
  assert(!/boulder/.test(build('2026-07-29', [{}, { kg: 37 }]).tweakNote), 'there is no boulder test after the goal');
});

test('[IB-145] the note of a return speaks of the boulder test only while that one is still to come', () => {
  const speaks = (results, day) => {
    const exercises = Program.build(planOf(), RETEST_MON, BM).exercises.map(({ name, kind }, i) => ({ name, kind, actual: results[i] || {} }));
    const { tweakNote } = Program.build({ ...planOf(), days: { [RETEST_MON]: { sessionId: 'mon-retest', status: 'partial', exercises, ...day } } }, RETEST_MON, armedBm());
    assert(/hang tests are off/.test(tweakNote), tweakNote);
    return /boulder test/.test(tweakNote);
  };
  const pullup = [{}, { kg: 32 }], boulder = [{}, {}, { reps: 1 }];
  assertEq([speaks([]), speaks(pullup), speaks(pullup, pain(2))], [true, true, true]);
  assertEq([speaks(pullup, pain(4)), speaks(boulder), speaks(boulder, pain(4)), speaks(pullup, { status: 'completed' })], [false, false, false, false], 'off, or done');
});

test('[IB-013] Profile shows no pull-up range on the day the pull-up is tested', () => {
  const suggests = (iso, days) => {
    let text;
    onDay(iso, { render: renderProfile, days }, root => { text = root.textContent; });
    return /pull-up range/.test(text);
  };
  const secondMonday = addIsoDays(START, 7);
  assertEq([suggests(START), suggests(secondMonday)], [false, false], 'the first Monday, and the next one when that was missed');
  assertEq(suggests(secondMonday, { [START]: { sessionId: 'mon-cycle-test', status: 'completed', exercises: [] } }), true, 'an ordinary Monday');
});

test('[IB-174] Profile names the pull-up range of the phase, and no load for today', () => {
  const shown = (benchmarks, days) => {
    let text;
    onDay(BUILD_MON, { render: renderProfile, benchmarks, days }, root => { text = root.querySelector('.callout').textContent; });
    return text;
  };
  assertEq(shown(BM), "→ This phase's pull-up range+14–19 kg"); // 84–89% of 100 kg, with 70 kg of bodyweight
  assertEq(shown(BM, { [BUILD_MON]: pain(4) }), shown(BM), 'the load of a sore day is on Today');
  // Below zero it is help.
  assertEq([{ bodyweight: 80, pullup1RM: 5 }, { bodyweight: 70, pullup1RM: 10 }].map(bm => shown({ ...BM, ...bm }).split('range')[1]), ['4.5–8.5 kg of assistance', '3 kg of assistance to +1 kg']);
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
