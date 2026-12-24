// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday } from '../harness.js';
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

// ─── KG-A9 addendum: expanded technique-drill library ──────────────────────

test('[KG-A9 addendum] catalog: 19 drills across 5 categories; WARMUP_DRILLS is the footwork+positioning subset', () => {
  assertEq(SKILL_DRILLS.length, 19, `expected 19 drills, got ${SKILL_DRILLS.length}`);
  assertEq(DRILL_CATEGORIES.length, 5, `expected 5 categories, got ${DRILL_CATEGORIES.length}`);
  const catKeys = new Set(DRILL_CATEGORIES.map(c => c.key));
  for (const d of SKILL_DRILLS) {
    assert(d.key && d.name && d.focus, `drill missing key/name/focus: ${JSON.stringify(d)}`);
    assert(catKeys.has(d.category), `drill ${d.key} has unknown category ${d.category}`);
    assert(Array.isArray(d.contexts) && d.contexts.includes('tuesday'), `drill ${d.key} should always be tuesday-eligible`);
  }
  assertEq(WARMUP_DRILLS.length, 8, `expected 8 warm-up drills, got ${WARMUP_DRILLS.length}`);
  for (const d of WARMUP_DRILLS) {
    assert(d.category === 'footwork' || d.category === 'positioning', `warmup drill ${d.key} should be footwork/positioning, got ${d.category}`);
    assert(d.contexts.includes('warmup'), `warmup drill ${d.key} missing warmup context`);
  }
  for (const key of ['backstep-ladder', 'open-closed-hips', 'falling-practice', 'no-take-lap']) {
    assert(!WARMUP_DRILLS.some(d => d.key === key), `${key} is tuesday-only and must not appear in WARMUP_DRILLS`);
  }
});

test('[KG-A9 addendum] Warmup.forSession: skillDrills is the WARMUP_DRILLS subset on Thu/Sat only', () => {
  const thu = Program.resolveDate('2026-05-07', '2026-05-04', 12); // Thu wk1
  const sat = Program.resolveDate('2026-05-09', '2026-05-04', 12); // Sat wk1
  const mon = Program.resolveDate('2026-05-04', '2026-05-04', 12); // Mon wk1
  const tue = Program.resolveDate('2026-05-05', '2026-05-04', 12); // Tue wk1
  assertEq(thu.slot, 'thu-main'); assertEq(sat.slot, 'sat-main');
  assertEq(mon.slot, 'mon-main'); assertEq(tue.slot, 'tue-light');

  const thuSess = Program.prescribeForContext(thu, 'hybrid');
  const satSess = Program.prescribeForContext(sat, 'hybrid');
  const monSess = Program.prescribeForContext(mon, 'hybrid');
  const tueSess = Program.prescribeForContext(tue, 'hybrid');

  assertEq(Warmup.forSession(thuSess).skillDrills.length, WARMUP_DRILLS.length, 'Thu should offer the warm-up drill picker');
  assertEq(Warmup.forSession(satSess).skillDrills.length, WARMUP_DRILLS.length, 'Sat should offer the warm-up drill picker');
  assertEq(Warmup.forSession(monSess).skillDrills, null, 'Mon hangboard should not offer the warm-up drill picker');
  assertEq(Warmup.forSession(tueSess).skillDrills, null, 'Tue light day has its own dedicated picker, not this one');
});

test('[IB-092] a drill picker shows what is stored: nothing until a tap, and a second tap takes it back', () => {
  resetStorage();
  Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    // Tuesday's own exercise, and the picker in Thursday's warm-up.
    for (const [iso, slug, stored] of [['2026-05-05', '1', day => day.exercises[1].actual], ['2026-05-07', 'warmup', day => ({ drill: day.warmupDrill, done: !!day.warmupDrill })]]) {
      const pills = () => [...root.querySelectorAll(`[data-drill-pill][data-drill-slug="${slug}"]`)];
      const seen = () => [...['.active', '[aria-pressed="true"]'].map(sel => pills().filter(b => b.matches(sel)).map(b => b.dataset.drillPill)),
        /^Focus/.test(root.querySelector(`#drill-focus-${slug}`).textContent)];
      const shows = (keys, msg) => {
        assertEq(seen(), [keys, keys, keys.length > 0], `${iso}: ${msg}`);
        renderToday(root);
        assertEq(seen(), [keys, keys, keys.length > 0], `${iso}, opened again: ${msg}`);
      };
      setSelectedDate(iso);
      renderToday(root);
      const [first, other] = pills().map(b => b.dataset.drillPill), tap = key => pills().find(b => b.dataset.drillPill === key).click();
      const line = () => root.querySelector('[data-ex="1"] .acc-sub').textContent, before = line();
      shows([], 'nothing is chosen');
      tap(first); shows([first], 'the first one');
      tap(other); shows([other], 'another one');
      assertEq(stored(Storage.getDay(iso)), { drill: other, done: true });
      tap(other); shows([], 'taken back');
      assertEq(stored(Storage.getDay(iso)), { drill: null, done: false });
      assertEq(line(), before);
    }
  } finally { root.remove(); }
});

// ─── IB-010, IB-022: Base bouldering is about technique, with a drill the app sets (ADR-0030) ──

const START = '2026-05-04', inWeek = (week, day) => addIsoDays(START, (week - 1) * 7 + day); // 0 = Mon, 3 = Thu
const planOf = (days = {}, { focus = 'hybrid', ...settings } = {}) => ({ focus, days, settings: { anchorMode: 'startDate', startDate: START, cycleWeeks: 12, peakType: 'comp', ...settings } });
const climbingOf = s => s.exercises.filter(ex => ex.kind !== 'hangboard');
const TECHNIQUE = 'Technique boulders', PROJECTING = 'Projecting (mid-grade)';

test('[IB-010] every bouldering Thursday in Base is technique: about 8 problems below the limit, each one twice, and nothing that says otherwise', () => {
  let found = 0;
  for (const focus of ['boulder', 'sport', 'hybrid']) for (const cycleWeeks of [8, 12, 24]) for (const belayer of [undefined, true, false]) {
    buildPhasePattern(cycleWeeks, 'comp').forEach(({ phase }, i) => {
      const thu = inWeek(i + 1, 3), s = Program.build(planOf({ [thu]: { belayer } }, { focus, cycleWeeks }), thu), at = `${focus} ${cycleWeeks} wk${i + 1}, belayer ${belayer}`;
      assertEq(s.sessionId === 'thu-technique-base', phase === 'base' && s.styleFlavor === 'boulder', at);
      if (s.sessionId !== 'thu-technique-base') return;
      const [ex, ...more] = climbingOf(s), text = `${s.label} ${ex.name} ${ex.prescribed} ${howto(ex)}`;
      assertEq([ex.kind, ex.name, ex.originalTarget ?? ex.prescribedTarget, ex.rpeRange, more], ['boulder', TECHNIQUE, { value: 8, unit: 'problems' }, [6, 8], []], at);
      assert(/below your limit/.test(text) && /each one twice, better the second time/.test(text), text);
      assert(!/projecting|target grade|4×4/i.test(text), text);
      assertEq(s.exercises.map(e => e.kind), ['hangboard', 'boulder'], `${at}: after the hangs`);
      found++;
    });
  }
  assert(found > 40, `fixture: ${found}`);
});

test('[IB-010] a Thursday that was logged as projecting keeps its page, with the minutes in their place', () => {
  const ex = (name, actual = {}, notes = '') => ({ kind: /hangs/.test(name) ? 'hangboard' : 'boulder', name, actual, notes });
  const HANG = Program.build(planOf(), inWeek(1, 3)).exercises[0].name;
  const page = (week, day, focus) => {
    const thu = inWeek(week, 3), s = Program.build(planOf({ [thu]: { week, status: 'partial', sessionId: 'thu-projecting-base', ...day } }, { focus }), thu, null, null, thu);
    return [s.sessionId, ...s.exercises.map(e => e.name)];
  };
  const before = ['thu-projecting-base', HANG, PROJECTING], now = ['thu-technique-base', HANG, TECHNIQUE];
  for (const [what, ...exercises] of [['minutes', ex(HANG), ex(PROJECTING, { reps: 60 })], ['a note', ex(HANG), ex(PROJECTING, {}, 'slabs')]]) {
    assertEq([page(1, { exercises }), page(3, { exercises }, 'boulder')], [before, before], what);
  }
  assertEq(page(1, { status: 'completed', exercises: [ex(HANG), ex(PROJECTING)] }), before, 'completed without numbers');
  assertEq(page(2, { belayer: false, exercises: [ex(HANG), ex(PROJECTING, { reps: 60 })] }), before, 'a route week without a belayer');
  assertEq(page(1, { exercises: [ex(PROJECTING, { reps: 60 })] }), [before[0], PROJECTING], 'from before Thursday had hangs');
  assertEq(page(1, { exercises: [ex(HANG), ex(PROJECTING)] }), now, 'opened, but nothing entered');
  assertEq(page(1, { exercises: [ex(HANG, { kg: 6 }), ex(PROJECTING)] }), now, 'only the hangs were done, and the climbing can still be technique');
  assertEq(page(1, { sessionId: now[0], exercises: [ex(HANG), ex(TECHNIQUE, { reps: 8 })] }), now, 'logged since');
  assertEq(page(1, { sessionId: now[0], exercises: [ex(HANG), ex(TECHNIQUE, { reps: 8 }), ex(PROJECTING, { reps: 60 })] }), now, 'what an older version logged on another device stays at the end');
  for (const status of ['partial', 'completed']) assertEq(page(1, { status, exercises: [ex(HANG), ex(PROJECTING), ex(TECHNIQUE, { reps: 8 })] }), now, `saved again by an older version, ${status}`);
  const lead = Program.build(planOf({ [inWeek(1, 3)]: { belayer: true } }), inWeek(1, 3)), [, pyramid] = lead.exercises;
  assertEq(page(1, { belayer: true, sessionId: lead.sessionId, exercises: [ex(HANG), { ...pyramid, actual: { reps: 9 } }, ex(PROJECTING, { reps: 60 })] }), [lead.sessionId, HANG, pyramid.name], 'on a lead day too');

  const thu = inWeek(4, 3), old = Program.build(planOf({ [thu]: { exercises: [ex(HANG), ex(PROJECTING, { reps: 45 })] } }, { focus: 'boulder' }), thu).exercises[1];
  assertEq([old.originalTarget, old.prescribedTarget, old.rpeRange], [{ value: 75, unit: 'min' }, { value: 45, unit: 'min' }, [7.5, 9]], 'and the recovery week still cuts it');
});

test('[IB-022] the app sets one drill for two weeks, on every day of them, and uses all eight before the first comes back', () => {
  const plan = planOf({}, { cycleWeeks: 24, peakType: 'trip' }), set = [];
  for (let week = 1; week <= 24; week++) {
    const [drill, ...others] = [0, 1, 2, 3, 4, 5, 6].map(day => Program.build(plan, inWeek(week, day)).drill);
    assert(others.every(d => d.key === drill.key), `week ${week}`);
    set.push(drill.key);
  }
  const pairs = set.filter((_, i) => i % 2 === 0);
  assertEq(set.filter((_, i) => i % 2 === 1), pairs, 'the second week has the drill of the first');
  assertEq(pairs.slice(0, 8).sort(), WARMUP_DRILLS.map(d => d.key).sort());
  assertEq(pairs.slice(8), pairs.slice(0, 4), 'then from the top');
  // The default plan has six of them: as much footwork as body positioning.
  const categories = pairs.slice(0, 6).map(key => SKILL_DRILLS.find(d => d.key === key).category);
  assertEq(categories, ['footwork', 'positioning', 'footwork', 'positioning', 'footwork', 'positioning']);
  assertEq(Program.build(plan, inWeek(30, 1)).drill, undefined, 'none outside the plan');
  for (const day of [3, 5]) assert(!/focus/i.test(Warmup.forSession(Program.build(plan, inWeek(1, day))).warmup.join()), 'the warm-up names no other focus');
});

test('[IB-022] the exercises that are about the drill know it: technique, the light Tuesday, and a day swapped for a light one', () => {
  const light = { label: 'suggestRest', acceptRestSwap: true };
  for (const week of [1, 3, 6]) {
    for (const [what, day, focus, readiness] of [['Tuesday', 1], ['technique', 3, 'boulder'], ['a swapped Monday', 0, 'hybrid', light], ['a swapped Saturday', 5, 'hybrid', light]]) {
      const s = Program.build(planOf({}, { focus }), inWeek(week, day), null, readiness), about = s.exercises.filter(ex => ex.drill);
      assertEq(about.map(ex => ex.drill), [s.drill], `${what}, week ${week}`);
      assertEq(about[0].name, what === 'technique' ? TECHNIQUE : 'Skill drill (optional, no fingers)');
    }
  }
  // Two days before a comp on a Wednesday the light day has no strength block, but still its drill.
  const lastLight = Program.build(planOf({}, { anchorMode: 'compDate', compDate: '2026-07-22' }), '2026-07-20');
  assertEq([lastLight.exercises.length, lastLight.exercises[1].drill], [2, lastLight.drill]);
  assertEq(Program.build(planOf(), inWeek(7, 3)).exercises.filter(ex => ex.drill), [], 'limit bouldering is about something else');
});

// One day of the plan on the real page.
const onPage = (iso, fn, days = {}) => {
  resetStorage();
  Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: START, cycleWeeks: 12, peakType: 'comp' });
  for (const [date, day] of Object.entries(days)) Storage.setDay(date, day);
  setSelectedDate(iso);
  const root = document.createElement('div');
  document.body.appendChild(root);
  try { renderToday(root); return fn(root); } finally { root.remove(); }
};

test('[IB-022] a drill picker opens on the drill of these two weeks, without storing it, and goes back to it', () => {
  for (const [iso, slug] of [[inWeek(3, 1), '1'], [inWeek(4, 1), '1'], [inWeek(3, 3), 'warmup'], [inWeek(4, 5), 'warmup']]) onPage(iso, root => {
    const $ = sel => [...root.querySelectorAll(`${sel}[data-drill-slug="${slug}"]`)], text = () => root.querySelector(`#drill-focus-${slug}`).textContent;
    const open = () => $('[data-drill-cat-group]').filter(g => g.style.display !== 'none').map(g => g.dataset.drillCatGroup);
    const setDrill = SKILL_DRILLS.find(d => d.key === 'quiet-hands'), before = text(); // weeks 3 and 4
    assert(before.startsWith(`These two weeks: ${setDrill.name}`) && before.includes(setDrill.focus), `${iso}: ${before}`);
    assertEq([open(), $('.chip.active').map(c => c.dataset.drillChip), $('.pill.active').length], [['positioning'], ['positioning'], 0], iso);
    if (slug === '1') assertEq(root.querySelector('[data-ex="1"] .acc-sub').textContent, 'these two weeks: Quiet hands, easy on the fingers');
    assertEq(Storage.getDay(iso), null, `${iso}: nothing was done yet`);

    const tap = key => $('[data-drill-pill]').find(b => b.dataset.drillPill === key).click();
    tap('flagging');
    assert(text().startsWith('Focus') && !text().includes(setDrill.name), text());
    renderToday(root);
    assertEq(open(), ['footwork'], `${iso}: opened again, it shows the group of the one that was tapped`);
    tap('flagging');
    assertEq(text(), before, `${iso}: taken back`);
  });
});

test('[IB-022] a technique Thursday names its drill and says what to do, in the card and in the warm-up', () => {
  const read = root => root.querySelector('[data-ex="1"]').textContent.replace(/\s+/g, ' ');
  onPage(inWeek(5, 3), root => {
    const text = read(root), drill = SKILL_DRILLS.find(d => d.key === 'flagging');
    for (const part of [TECHNIQUE, '8 problems · RPE 6–8', 'These two weeks: Flagging', drill.focus]) assert(text.includes(part), `${part}: ${text}`);
    assert(!/near the target grade/.test(text), text);
    assert(root.querySelector('#drill-focus-warmup').textContent.includes(drill.focus));
    assertEq(root.querySelector('#ex-1-reps').value, '8');
  });
  // The page from before, with something logged on it.
  const HANG = Program.build(planOf(), inWeek(1, 3)).exercises[0].name;
  onPage(inWeek(1, 3), root => assert(/75 min|60 min/.test(read(root)) && !/These two weeks/.test(read(root)), read(root)), { [inWeek(1, 3)]: { sessionId: 'thu-projecting-base', week: 1,
    exercises: [{ kind: 'hangboard', name: HANG, actual: { kg: 6 } }, { kind: 'boulder', name: PROJECTING, prescribedTarget: { value: 75, unit: 'min' }, actual: { reps: 60 } }] } });
});

// ─── Warm-up CONTENT routing by real session type (IB-066) ──────────────────
// The skillDrills test above pins the Thu/Sat drill *picker*, but nothing pins
// the WARM-UP content: forSession appends HANGBOARD_PROGRESSION (the
// progressive-load finger warm-up before max hangs) on mon-hangboard*/mon-retest
// and CLIMBING_PROGRESSION on thu-/sat-, keyed on program.js session-id prefixes.
// The hangboard branch is the app's key pulley/tendon injury guard and had no
// coverage — a program.js sessionId rename would silently drop it. Derive the
// sessions from Program (not a stub) so this pins that cross-module coupling.
test('[IB-066] Warmup.forSession routes the progressive finger warm-up to real hangboard sessions and the climbing warm-up to Thu/Sat', () => {
  const mon = Program.resolveDate('2026-05-04', '2026-05-04', 12); // Mon wk1
  const thu = Program.resolveDate('2026-05-07', '2026-05-04', 12); // Thu wk1
  const monSess = Program.prescribeForContext(mon, 'hybrid');
  const thuSess = Program.prescribeForContext(thu, 'hybrid');
  assert(monSess.sessionId.startsWith('mon-hangboard'), `guard: Mon wk1 must be a hangboard session (got ${monSess.sessionId})`);
  assert(thuSess.sessionId.startsWith('thu-'), `guard: Thu wk1 must be a thu- session (got ${thuSess.sessionId})`);

  const monWarm = Warmup.forSession(monSess).warmup;
  assert(monWarm.some(w => /progressive hangs/i.test(w)),
    'a real Monday hangboard session must carry the progressive finger warm-up before max hangs');
  assert(!monWarm.some(w => /easy boulders/i.test(w)),
    'the hangboard warm-up must not be the climbing progression');

  const thuWarm = Warmup.forSession(thuSess).warmup;
  assert(thuWarm.some(w => /easy boulders|footwork/i.test(w)),
    'a real Thu climbing session must carry the climbing warm-up progression');

  const satWarm = Warmup.forSession(Program.prescribeForContext(Program.resolveDate('2026-05-09', '2026-05-04', 12), 'hybrid')).warmup;
  assert(!satWarm.some(w => /progressive hangs/i.test(w)),
    'the climbing warm-up must not be the hangboard progression');

  // rest day → no warm-up at all (the isRest short-circuit)
  assertEq(Warmup.forSession({ isRest: true }).warmup.length, 0, 'a rest session carries no warm-up');
});

// ─── Daily light no-hangs + the Thursday warm-up (IB-009, ADR-0026) ─────────
const warmDay = (iso, focus = 'hybrid', bm = null) => Program.build(
  { focus, settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' } }, iso, bm);

test('[IB-009] light no-hangs every day: in the warm-up when training, on the list when resting, and never the day before the goal', () => {
  const isLight = t => /light no-hangs/i.test(t);
  for (let d = 0; d < 84; d++) {
    const iso = addIsoDays('2026-05-04', d);
    const s = warmDay(iso);
    const list = s.isRest ? Warmup.restRecoveryChecklist(s) : Warmup.forSession(s).warmup;
    assertEq(list.filter(isLight).length, d === 82 ? 0 : 1, `${iso} ${s.sessionId}`);
  }
  const text = Warmup.restRecoveryChecklist(warmDay('2026-05-06')).find(isLight);
  for (const must of [/3 sets of 6/, /7s on \/ 3s off/, /feet on the floor/i, /big edge/, /open hand/, /20–30%/, /never tiring/i, /stop if it hurts/i]) {
    assert(must.test(text), `${must} missing from: ${text}`);
  }
  assertEq(Warmup.forSession(warmDay('2026-05-04')).warmup.find(isLight), text, 'one wording everywhere');
});

test('[IB-009] a rest day rules out hard hangs, the day before the goal rules out all of them', () => {
  const both = s => [Warmup.restRecoveryChecklist(s), s.recoveryChecklist].map(l => l.join(' | '));
  for (const text of both(warmDay('2026-05-06'))) assert(/no hard hangs, no climbing/i.test(text) && !/no hangboard/i.test(text), text);
  const eve = warmDay('2026-07-25');
  assertEq(eve.sessionId, 'rest-pre-goal');
  for (const text of both(eve)) assert(/no hangboard, no climbing/i.test(text) && !/hangs/i.test(text), text);
});

test('[IB-009] Thursday warms up once for both: general, light hangs, hang build-up, then a shorter climbing build-up', () => {
  const lines = (iso, focus, bm) => Warmup.forSession(warmDay(iso, focus, bm)).warmup;
  const thu = lines('2026-06-18'), mon = lines('2026-06-15'), sat = lines('2026-06-20');
  const general = sat.slice(0, 4);
  assertEq([thu.slice(0, 4), mon.slice(0, 4)], [general, general]);
  assertEq([sat.length, mon.length, thu.length], [8, 8, 11]);
  assertEq(thu.slice(4, 8), mon.slice(4, 8), 'light hangs, then the same build-up as Monday');
  assert(/^After the hangs/.test(thu[8]), `the climbing part has to say when: ${thu[8]}`);
  assert(/2–3 easy/.test(thu[8]) && /4–6 easy/.test(sat[5]), 'and is shorter, because the fingers are warm');
  assertEq(new Set(thu).size, thu.length, 'nothing twice');
  // Without hangs there is nothing to build up to: Peak, and a Thursday during a tweak return.
  assertEq(lines('2026-07-09'), sat);
  const armed = { fingerTweak: { armedAt: '2026-06-15', ceilingPct: 0.85, lastRampIso: '2026-06-15', redFlagsAckAt: '2026-06-15' } };
  assertEq(lines('2026-06-18', 'hybrid', armed), sat);
});

test('[IB-160] the warm-up hangs say what their shares are of: "load" beside a field for added kilos reads as those', () => {
  const lines = Warmup.forSession(warmDay('2026-06-15')).warmup.filter(line => /\d% /.test(line) && !/no-hangs/.test(line));
  assertEq(lines.map(line => /\d+% of your max, bodyweight included/.exec(line)?.[0]), [40, 60, 80].map(pct => `${pct}% of your max, bodyweight included`));
});

// Ticks are stored per line. Before ADR-0026 the key was the line's position, so a line
// added in the middle would have moved every later tick onto its neighbour.
test('[IB-009] ticks stored before the light no-hangs keep their line', () => {
  const at = (iso, opts) => {
    const { warmup, warmupKeys } = Warmup.forSession(warmDay(iso), opts);
    assertEq([warmupKeys.length, new Set(warmupKeys.map(String)).size], [warmup.length, warmup.length], `${iso}: one key each`);
    return key => warmup[warmupKeys.map(String).indexOf(String(key))];
  };
  const mon = at('2026-06-15', { microRetest: true }), thu = at('2026-06-18'), sat = at('2026-06-20'), tue = at('2026-06-16');
  const before = [/cardio/, /joint circles/, /dynamic mobility/, /band routine/];
  for (const line of [mon, thu, sat, tue]) before.forEach((re, i) => assert(re.test(line(i)), `${i}: ${line(i)}`));
  [/40% of/, /60% of/, /80% of/, /micro-retest/].forEach((re, i) => assert(re.test(mon(4 + i)), `Monday ${4 + i}: ${mon(4 + i)}`));
  for (const line of [thu, sat]) [/easy boulders/, /moderate problems/, /near working level/].forEach((re, i) => assert(re.test(line(4 + i)), `climbing ${4 + i}: ${line(4 + i)}`));
  assert(!tue(4), 'Tuesday had four lines');

  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  Storage.setDay('2026-06-22', { warmup: { 0: true, 4: true } }); // wk8: no micro-retest line
  Storage.setDay('2026-06-17', { sessionId: 'rest', status: 'rest', recovery: { 5: true } });
  const root = document.createElement('div');
  document.body.appendChild(root);
  const ticked = () => [...root.querySelectorAll('input[data-warmup]:checked, input[data-rest-check]:checked')].map(c => c.closest('label').textContent.trim());
  const count = () => root.querySelector('input[data-warmup]').closest('details').querySelector('.count').textContent;
  try {
    setSelectedDate('2026-06-22');
    renderToday(root);
    const [cardio, jug] = ticked();
    assert(ticked().length === 2 && /cardio/.test(cardio) && /40% of/.test(jug), ticked().join(' | '));
    assertEq(count(), '2/8');
    const light = [...root.querySelectorAll('input[data-warmup]')].find(c => /light no-hangs/i.test(c.closest('label').textContent));
    light.checked = true; light.dispatchEvent(new Event('change', { bubbles: true }));
    assertEq(Storage.getDay('2026-06-22').warmup, { 0: true, 4: true, light: true });
    assertEq(count(), '3/8');
    renderToday(root);
    assertEq(ticked().length, 3);

    // A tweak return that starts at lunch takes the hang lines away: their ticks don't count.
    Storage.setDay('2026-06-25', { warmup: { 0: true, 'hang-0': true, 4: true } });
    setSelectedDate('2026-06-25');
    renderToday(root);
    assertEq([ticked().length, count()], [3, '3/11']);
    Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: '2026-06-25', ceilingPct: 0.85, lastRampIso: '2026-06-25', redFlagsAckAt: '2026-06-25' } });
    renderToday(root);
    assertEq([ticked().length, count()], [2, '2/8']);

    setSelectedDate('2026-06-17');
    renderToday(root);
    assert(ticked().length === 1 && /no hard hangs, no climbing/i.test(ticked()[0]), ticked().join(' | '));
    assert(root.querySelector('input[data-rest-check="6"]'), 'the light no-hangs come last, on a key of their own');

    setSelectedDate('2026-07-25'); // the day before the goal
    renderToday(root);
    assert(/no hangboard, no climbing today/i.test(root.textContent) && !/light no-hangs/i.test(root.textContent), 'a full rest');
  } finally { root.remove(); }
});

// ─── IB-012: the hang build-up in kilos, with one more hang before a big jump ───────────────
const STRONG = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, history: [{ date: '2026-05-01', maxHang20mm: 20, pullup1RM: 30 }] };
const buildUpOf = routine => routine.warmup.filter(t => /· 5s$/.test(t));
// "2 kg added", "34 kg off" or "bodyweight" → added kilos.
const kgIn = text => { const m = /([\d.]+) kg (added|off)/.exec(text); return m ? (m[2] === 'off' ? -m[1] : +m[1]) : /bodyweight/.test(text) ? 0 : null; };

// Today's page on that day: its hang build-up, and the load of its first weighted hang.
function hangPage(iso, { benchmarks = STRONG, days = {} } = {}, look = null) {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' });
  Storage.setGlobalBenchmarks(benchmarks);
  for (const [date, day] of Object.entries(days)) Storage.setDay(date, day);
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    return withToday(iso, () => {
      renderToday(root);
      const warmup = [...root.querySelectorAll('input[data-warmup]')].map(c => c.closest('label').textContent.trim());
      const hang = Program.build(Storage.getActivePlan(), iso, Storage.get().benchmarks, null, iso).exercises.findIndex(ex => ex.kind === 'hangboard' && ex.loadPctRange);
      const kg = root.querySelector(`#ex-${hang}-kg`)?.value; // filled in with the suggested load
      return { lines: buildUpOf({ warmup }), first: kg ? +kg : null, more: look?.(root) };
    });
  } finally { root.remove(); }
}

test('[IB-012] the hang build-up says it is a share of the max, in added kilos, and without benchmarks only the share', () => {
  const lines = benchmarks => buildUpOf(Warmup.forSession(warmDay('2026-05-11'), { benchmarks }));
  assertEq(lines(STRONG), [
    '3 progressive hangs on jug @ 40% of your max (34 kg off) · 5s',
    '3 progressive hangs @ 60% of your max (16 kg off) · 5s',
    '2 hangs @ 80% of your max (2 kg added) · 5s'
  ], 'of bodyweight and added kilos together, so the same 80% as in a load range');
  assertEq(lines({ bodyweight: 70, maxHang20mm: 17.5 }).map(kgIn), [-35, -17.5, 0]);
  assert(/80% of your max \(bodyweight\)/.test(lines({ bodyweight: 70, maxHang20mm: 17.5 })[2]));
  assertEq(lines({ bodyweight: 70, maxHang20mm: -10 }).map(kgIn), [-46, -34, -22], 'an assisted max');
  for (const bm of [undefined, null, {}, { bodyweight: 70 }, { maxHang20mm: 20 }]) {
    assertEq(lines(bm), ['3 progressive hangs on jug @ 40%', '3 progressive hangs @ 60%', '2 hangs @ 80%'].map(line => `${line} of your max, bodyweight included · 5s`), JSON.stringify(bm));
  }
  assertEq(hangPage('2026-06-22', { benchmarks: { maxHang20mm: 20 } }).lines, lines(null), 'and no hang halfway to a load nobody knows');
  assertEq(hangPage('2026-06-08', { benchmarks: { maxHang20mm: 20 } }).lines, lines(null), 'nor on a test');
});

test('[IB-012] one more 5-second hang halfway when the first hard hang is over 5 kg heavier than the last of the build-up', () => {
  const halfway = (iso, opts) => { const { lines, first } = hangPage(iso, opts); return [first, ...lines.slice(3)]; };
  const one = kg => `1 hang @ ${kg} kg added, halfway to the first hard one · 5s`;
  assertEq(halfway('2026-05-11'), [4.5], 'Base Monday: 2.5 kg');
  assertEq(halfway('2026-05-14'), [4.5], 'Base Thursday');
  assertEq(halfway('2026-06-22'), [11, one(6.5)], 'Build Monday');
  assertEq(halfway('2026-06-25'), [11, one(6.5)], 'Build Thursday');
  assertEq(halfway('2026-07-06'), [15, one(8.5)], 'Peak');
  assertEq(halfway('2026-07-20'), [13, one(7.5)], 'Taper');
  // Before a max the saved one counts, whatever the first hangs after it weigh.
  assertEq(halfway('2026-06-08'), [null, one(11)], 'the retest');
  assertEq(halfway('2026-05-04', { benchmarks: { ...STRONG, history: [] } }), [null, one(11)], 'the test that opens a cycle');
  assertEq(halfway('2026-06-15'), [11, one(11)], 'the short test in the warm-up');
  // A test that is off asks for no max, so there is nothing to go halfway to.
  const armed = { ...STRONG, fingerTweak: { armedAt: '2026-06-01', ceilingPct: 0.85, lastRampIso: '2026-06-01', redFlagsAckAt: '2026-06-01' } };
  assertEq(halfway('2026-06-08', { benchmarks: armed }), [null]);
  assertEq(halfway('2026-06-15', { benchmarks: armed }), [6.5], 'capped: 4.5 kg');
  const sore = { '2026-06-08': { readiness: { pain: { value: 4 } } } };
  assertEq(halfway('2026-06-08', { days: sore }), [4.5], 'a sore finger: the usual Monday instead');
});

test('[IB-012] the last step: only over 5 kg, rounded down, and measured to a hang, not to a pull-up', () => {
  const session = warmDay('2026-07-06'); // Peak Monday: hangs, then pull-ups
  const steps = (kg, exercises = session.exercises) => buildUpOf(Warmup.forSession({ ...session, exercises }, {
    benchmarks: STRONG, loads: exercises.map(ex => ({ suggestedKg: ex.kind === 'hangboard' ? kg : 40 }))
  })).map(kgIn);
  assertEq(steps(7), [-34, -16, 2], 'exactly 5');
  assertEq(steps(7.5), [-34, -16, 2, 4.5]);
  assertEq(steps(16.5), [-34, -16, 2, 9]);
  assertEq(steps(2), [-34, -16, 2], 'as heavy as the hang itself is fine');
  assertEq([steps(1.5), steps(-16), steps(-17)], [[-34, -16, 1.5], [-34, -16], [-34, -17]], 'a heavier line goes down to it, and is the last');
  assertEq(steps(11, [...session.exercises].reverse()), [-34, -16, 2, 6.5]);
  // A Lighter day with a strong max: 80% is 18, the hang 17.5. Without that line it went from 6.5 to 17.5.
  const light = Warmup.forSession(warmDay('2026-05-11'), { benchmarks: { bodyweight: 70, maxHang20mm: 40 }, loads: [null, { suggestedKg: 17.5 }] });
  assertEq(buildUpOf(light).slice(1), ['3 progressive hangs @ 60% of your max (4 kg off) · 5s', '2 hangs @ 17.5 kg added · 5s']);
});

test('[IB-012] nothing in the build-up is heavier than the first hard hang, also assisted, on a Lighter day or under a finger-tweak cap', () => {
  const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' };
  let lowered = 0, added = 0;
  for (const maxHang20mm of [45, 20, 5, 0, -10]) for (const ceilingPct of [null, 0.85, 0.9]) for (const readinessMultiplier of [0.85, 1, 1.05]) {
    const benchmarks = { bodyweight: 70, maxHang20mm, pullup1RM: 30, history: STRONG.history,
      ...(ceilingPct && { fingerTweak: { armedAt: '2026-05-04', ceilingPct, lastRampIso: '2026-05-04', redFlagsAckAt: '2026-05-04' } }) };
    for (const iso of Program.planDays(settings)) {
      const session = Program.build({ focus: 'hybrid', settings, days: {} }, iso, benchmarks, null, iso);
      const loads = (session.exercises || []).map((exercise, i) => Loads.resolveForDay({ exercise, exerciseIndex: i, sessionId: session.sessionId, dateISO: iso, days: [], readinessMultiplier, benchmarks }));
      const first = loads.find((l, i) => l && session.exercises[i].kind === 'hangboard')?.suggestedKg;
      if (first == null) continue;
      const lines = buildUpOf(Warmup.forSession(session, { benchmarks, loads })), kg = lines.map(kgIn);
      const what = `${iso}, max ${maxHang20mm}, cap ${ceilingPct}, ×${readinessMultiplier}: ${lines.join(' | ')}, then ${first}`;
      assert(kg.every((x, i) => Number.isFinite(x) && (i === 0 || x > kg[i - 1])), `rises: ${what}`);
      assert(kg.at(-1) <= first, `not above the first hard hang: ${what}`);
      const isHalfway = /halfway/.test(lines.at(-1)), from = isHalfway ? kg.at(-2) : kg.at(-1);
      assertEq(isHalfway, first - from > 5, what);
      if (isHalfway) { added++; assert(Math.abs(kg.at(-1) - (from + first) / 2) <= 0.25 && kg.at(-1) * 2 % 1 === 0, what); }
      if (!lines.some(l => /80%/.test(l))) { lowered++; assertEq(kg.at(-1), first, what); }
    }
  }
  assert(added > 100 && lowered > 10, `fixture: both happen (${added}, ${lowered})`);
  // On the page: two weeks that were far too hard took the load under 80% of the saved max.
  const hard = { sessionId: 'mon-hangboard-build', status: 'completed', exercises: [{ kind: 'hangboard', name: 'Max-Weight 10s', rpeRange: [8, 9], actual: { kg: 1, rpe: 10, sets: 2, reps: 4 } }] };
  const { lines, first } = hangPage('2026-06-22', { days: { '2026-06-15': hard } });
  assertEq([first, lines.map(kgIn)], [-1, [-34, -16, -1]]);
});

test('[IB-012] the hang halfway has a tick of its own, and the others stay on their lines', () => {
  const ticks = { 0: true, 4: true, 6: true };
  const { more } = hangPage('2026-06-22', { days: { '2026-06-22': { warmup: ticks } } }, root => {
    const boxes = () => [...root.querySelectorAll('input[data-warmup]')], label = box => box.closest('label').textContent.trim();
    const before = boxes().filter(b => b.checked).map(label), halfway = boxes().find(b => /halfway/.test(label(b)));
    assert(/After|halfway/.test(label(boxes().at(-1))), 'last, because the hangs come next');
    halfway.checked = true; halfway.dispatchEvent(new Event('change', { bubbles: true }));
    renderToday(root);
    return { before, count: root.querySelector('details[data-fold="warm-up"] .count').textContent, saved: Storage.getDay('2026-06-22').warmup, after: boxes().filter(b => b.checked).map(label) };
  });
  assert(more.before.length === 3 && /@ 40%/.test(more.before[1]) && /@ 80%/.test(more.before[2]), more.before.join(' | '));
  assertEq([more.count, more.saved, more.after.length], ['4/9', { ...ticks, halfway: true }, 4]);
  const thursday = hangPage('2026-06-25', {}, root => [...root.querySelectorAll('input[data-warmup]')].map(b => b.dataset.warmup)).more;
  assertEq(thursday, ['0', '1', '2', '3', 'light', 'hang-0', 'hang-1', 'hang-2', 'halfway', '4', '5', '6'], 'before the climbing');
});

test('[IB-013] both forms of the start-of-cycle test get the hang build-up in the warm-up', () => {
  const plan = { focus: 'boulder', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' } };
  const buildUp = history => Warmup.forSession(Program.build(plan, '2026-05-04', { history })).warmup.filter(w => /progressive hangs|@ 80%/.test(w)).length;
  const retest = Warmup.forSession(Program.build(plan, '2026-06-08')).warmup.filter(w => /progressive hangs|@ 80%/.test(w)).length;
  assertEq([buildUp([]), buildUp([{ date: '2026-05-01', maxHang20mm: 20, pullup1RM: null }])], [retest, retest]);
  assertEq(retest, 3, 'fixture: the retest has the three build-up sets');
});

test('[IB-137] the hangs of a warm-up go with the hangs of the day: the retest after the goal has them, a test Monday whose hang is off has not', () => {
  const plan = { focus: 'hybrid', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' } };
  const tweak = { history: [], fingerTweak: { armedAt: '2026-05-30', ceilingPct: 0.6, lastRampIso: null } };
  const buildUp = (iso, bm = { history: [] }) => {
    const session = Program.build(plan, iso, bm);
    return [session.sessionId, Warmup.forSession(session).warmup.filter(w => /progressive hangs|@ 80%/.test(w)).length];
  };
  assertEq(buildUp('2026-07-28'), ['post-goal-retest', 3], 'a max hang');
  assertEq([buildUp('2026-06-08'), buildUp('2026-06-08', tweak)], [['mon-retest', 3], ['mon-retest', 0]], 'the retest that ends Base, without and in a finger-tweak return');
  assertEq(buildUp('2026-06-15', tweak), ['mon-hangboard-build', 3], 'the hangs of the return itself');
});

test('[IB-092] the short hang test in a warm-up waits for pain, and has no place on a light day', () => {
  const plan = { focus: 'boulder', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType: 'comp' } };
  const monday = '2026-06-15', ctx = Program.resolveForSettings(plan.settings, monday); // opens Build
  const due = (pain, dateISO = monday) => Warmup.isMicroRetestDue({ ctx, benchmarks: {}, dateISO, dayLog: pain && { readiness: { pain } } });
  assertEq([due(null), due({ value: 2 }), due({ value: 3 }), due({ value: 7 }), due({ settledByMorning: false })], [true, true, false, false, false]);
  // Pain on Sunday, and no answer since (IB-196).
  const sunday = ['2026-06-14', { readiness: { pain: { value: 4 } } }], after = (own, history = [], today = monday) => withToday(today, () =>
    Warmup.isMicroRetestDue({ ctx, benchmarks: { history }, dateISO: monday, dayLog: own && { readiness: { pain: own } }, days: [sunday, ...(own ? [[monday, { readiness: { pain: own } }]] : [])] }));
  assertEq([after(null), after({ value: 1 }), after({ settledByMorning: true }), after(null, [], '2026-06-14')], [false, true, false, true], 'no answer, a clear one, a box that is not ticked, looking ahead');

  const asks = readiness => Warmup.forSession(Program.build(plan, monday, null, readiness), { microRetest: true }).warmup.some(w => /micro-retest/.test(w));
  assert(asks(null), 'fixture');
  assert(!asks({ label: 'suggestRest', acceptRestSwap: true }), 'a max hang before a day of mobility');
});

test('[KG-A9 addendum] REGRESSION: picking a warm-up drill on the Today tab persists dayLog.warmupDrill without touching exercises', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-07'); // Thu wk1
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const warmupPills = root.querySelectorAll('button[data-drill-pill][data-drill-slug="warmup"]');
    assert(warmupPills.length >= 3, `expected several warm-up drill pills, got ${warmupPills.length}`);

    const silentFeet = [...warmupPills].find(p => /silent feet/i.test(p.textContent));
    assert(silentFeet, 'expected a Silent feet pill in the warm-up picker');
    silentFeet.click();

    const back = Storage.getDay('2026-05-07');
    assertEq(back.warmupDrill, 'silent-feet');
    assert(back.exercises.every(ex => ex.actual?.drill == null), 'warm-up pick must not write to any exercise.actual.drill');

    const focusText = root.querySelector('#drill-focus-warmup')?.textContent || '';
    assert(/foot/i.test(focusText), `warm-up focus panel should update, got "${focusText}"`);
  } finally { root.remove(); }
});

test('[KG-A9 addendum] category chips filter the visible pill-group without changing the selection', () => {
  resetStorage();
  const plan = Storage.getActivePlan();
  Storage.setPlanSettings(plan.id, { anchorMode: 'startDate', startDate: '2026-05-04' });
  setSelectedDate('2026-05-05'); // Tue wk1 — full 19-drill Tuesday picker
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    renderToday(root);
    const slug = [...root.querySelectorAll('button[data-drill-chip]')][0]?.dataset.drillSlug;
    assert(slug, 'expected at least one category chip');

    const mentalChip = [...root.querySelectorAll(`button[data-drill-chip][data-drill-slug="${slug}"]`)]
      .find(c => /mental/i.test(c.textContent));
    assert(mentalChip, 'expected a Mental & composure chip');
    mentalChip.click();

    const mentalGroup = root.querySelector(`[data-drill-cat-group="mental"][data-drill-slug="${slug}"]`);
    const footworkGroup = root.querySelector(`[data-drill-cat-group="footwork"][data-drill-slug="${slug}"]`);
    assert(mentalGroup && mentalGroup.style.display !== 'none', 'mental group should now be visible');
    assert(footworkGroup && footworkGroup.style.display === 'none', 'footwork group should now be hidden');

    // Switching categories is a view-only filter — it must not touch storage.
    const back = Storage.getDay('2026-05-05');
    assert(!back, 'switching category chips must not persist anything');
  } finally { root.remove(); }
});

test('[Gym-ready] howto(): per-kind default, per-exercise override', () => {
  assert(howto({ kind: 'limit-boulder' }).length > 0, 'limit-boulder should have a per-kind default how-to');
  assert(howto({ kind: 'arc' }).length > 0, 'arc should have a per-kind default how-to');
  assertEq(howto(null), '');
  assertEq(howto({ kind: 'unknown-kind-xyz' }), '', 'unknown kind with no override should return empty string');
  const overridden = howto({ kind: 'boulder', howto: 'custom cue' });
  assertEq(overridden, 'custom cue', 'a per-exercise howto override must win over the kind default');
});

test('[IB-170] the How line fits the prescription under it, in every climbing session there is', () => {
  const how = {};
  for (const focus of ['boulder', 'sport', 'hybrid']) {
    for (const peakType of ['comp', 'trip', 'project']) {
      for (let day = 0; day < 84; day++) {
        const plan = { focus, settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, peakType } };
        for (const ex of Program.build(plan, addIsoDays('2026-05-04', day)).exercises || []) if (ex.prescribedTarget) how[ex.name] = howto(ex);
      }
    }
  }
  for (const [name, text] of Object.entries(how)) {
    assert(text, `${name}: how?`);
    // In the wizard the target grade is the goal of the whole plan, and most sessions are well below it.
    assert(!/target grade/i.test(text), `${name}: "${text}"`);
  }
  const fits = (name, says, not) => assert(says.test(how[name]) && !not.test(how[name]), `${name}: "${how[name]}"`);
  fits('Technique boulders', /before the second go/, /near/);                      // below the limit, each one twice
  fits('Flash/onsight attempts', /not tried before.*Rest until fresh/, /near/);    // 1 grade below max, full rest
  fits('Route mileage', /below your limit.*walk around/, /full/i);                 // 1–2 grades below redpoint, walking rest
  fits('Route pyramid', /walk around to rest.*isn’t 10.*the first 4/, /back-to-back/); // IB-202: walking rest, and 6 to 13 routes instead of 10
  fits('60/60 intervals', /60 seconds, rest for 60/, /fully|\bsets?\b/);           // IB-202: one minute on, one off, without sets
  fits('Unseen problems — comp rounds', /between rounds/, /between attempts/);     // 4–5 attempts in ~4 minutes
  for (const name of ['Redpoint attempts', 'Unseen routes — single-attempt simulation']) fits(name, /rest fully/i, /grade/);
  fits('Limit boulders', /One quality go per attempt/, /all-out/);                 // on a Lighter day the effort stops at 8.5
  // ADR-0001: basic ladders only, no big dynamic moves.
  for (const name of ['Campus warmup ladders', 'Campus board: basic ladders (1-3-5, matched feet)']) fits(name, /controlled ladders.*finger tweak/, /big moves|contact time/i);
});

test('[IB-091] comp day has the climbing warm-up, light no-hangs included, but no drill to practise', () => {
  const settings = { anchorMode: 'compDate', compDate: '2026-07-22', cycleWeeks: 12, peakType: 'comp' };
  const comp = Warmup.forSession(Program.build({ focus: 'hybrid', days: {}, settings }, '2026-07-22'));
  const saturday = Warmup.forSession(warmDay('2026-06-20'));
  assertEq([comp.warmup, comp.warmupKeys, comp.cooldown], [saturday.warmup, saturday.warmupKeys, saturday.cooldown]);
  assertEq(comp.warmup.filter(line => /light no-hangs/i.test(line)).length, 1);
  assert(saturday.skillDrills && !comp.skillDrills, 'drills are practice');
});

test('[IB-274] the two drills with falls say when falling is safe, and stay away with pain or after a low check-in', () => {
  const falls = SKILL_DRILLS.filter(d => /\bfall/i.test(d.focus));
  assertEq(falls.map(d => d.key), ['falling-practice', 'no-take-lap'], 'fixture');
  // ADR-0027: every cue to commit has this condition. A spotter is no help a few bolts up.
  for (const { key, focus } of falls) assert(/the fall is clean/i.test(focus) && !/spotter/i.test(focus), `${key}: ${focus}`);

  resetStorage();
  Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 });
  const root = document.body.appendChild(document.createElement('div')), keys = SKILL_DRILLS.map(d => d.key), safe = keys.filter(key => !falls.some(d => d.key === key));
  const offered = (iso, readiness, more) => {
    Storage.setDay(iso, { readiness, ...more });
    setSelectedDate(iso);
    renderToday(root);
    return [...root.querySelectorAll('[data-drill-pill][data-drill-slug="1"]')].map(b => b.dataset.drillPill);
  };
  try {
    const [tuesday, thursday] = ['2026-05-05', '2026-05-07'], low = { sleep: 1, soreness: 1, fatigue: 1 };
    for (const [what, readiness, drills] of [
      ['no check-in', undefined, keys],
      ['a good day', { sleep: 4, soreness: 4, fatigue: 4, pain: { value: 2, settledByMorning: true } }, keys],
      ['pain', { pain: { value: 3 } }, safe],
      ['worse this morning', { pain: { settledByMorning: false } }, safe],
      ['a Lighter day', { sleep: 3, soreness: 3, fatigue: 3 }, safe],
      ['rest suggested', low, safe]
    ]) assertEq(offered(tuesday, readiness), drills, what);
    assertEq(offered(thursday, low, { acceptedReadinessSwap: true }), safe, 'a Thursday that was swapped for a light day');

    // One that is picked, and maybe done, by the time the check-in is made stays on the card. Taken back, it is gone.
    offered(tuesday, undefined);
    root.querySelector('[data-drill-pill="falling-practice"]').click();
    assertEq(offered(tuesday, { pain: { value: 4 } }), keys.filter(key => key !== 'no-take-lap'));
    const pill = root.querySelector('[data-drill-pill="falling-practice"]');
    assertEq([pill.getAttribute('aria-pressed'), pill.closest('details.acc').textContent.includes(falls[0].focus)], ['true', true]);
    pill.click();
    assertEq(offered(tuesday, { pain: { value: 4 } }), safe);
  } finally { root.remove(); resetStorage(); }
});
