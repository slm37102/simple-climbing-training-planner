// Split from the old monolithic tests/index.html — sections preserved
// verbatim and in original order. Cases register via test() from the harness;
// tests/index.html imports every file in tests/cases/ (import order = display
// order) and runs the suite. Unused app imports are harmless — every case
// file carries the same block so moving tests between files stays trivial.
import { test, assert, assertEq, resetStorage, localIso, addIsoDays, withToday, fingerTap } from '../harness.js';
import { Storage, newer } from '../../js/storage.js';
import { Program } from '../../js/program.js';
import { buildPhasePattern, hardPhasePos, DEFAULT_CYCLE_WEEKS, MIN_CYCLE_WEEKS, MAX_CYCLE_WEEKS } from '../../js/cycle.js';
import { Loads } from '../../js/loads.js';
import { Warmup } from '../../js/warmup.js';
import { SKILL_DRILLS, DRILL_CATEGORIES, WARMUP_DRILLS } from '../../js/drills.js';
import { Replan, MAJOR_GAP_DAYS, reopenRetests } from '../../js/replan.js';
import { limiterReadout } from '../../js/limiter.js';
import { Monitoring } from '../../js/monitoring.js';
import { inputVisibility, repsLabel, actualHasResult, howto, unitLabel } from '../../js/exercise-inputs.js';
import { today as datesToday, addDays as datesAddDays, daysBetween, snapToMonday as datesSnapToMonday } from '../../js/dates.js';
import { renderToday } from '../../js/views/today.js';
import { setSelectedDate } from '../../js/views/today-day.js';
import { renderLog }   from '../../js/views/log.js';
import { renderCalendar } from '../../js/views/calendar.js';
import { renderProfile } from '../../js/views/profile.js';

// ─── ADR-0008: missed-session detection & replanning (closes KG-A3/KG-D3) ─
// Fixed Monday anchor '2026-05-04' (already validated by earlier ADR tests).
// Replan.detectGap/Program.effectiveStart/Loads.breakSteps are all pure
// functions of their inputs — no Storage/resetStorage needed here.

test('[ADR-0008] detectGap: fresh plan (createdAt=today) ignores a stale effectiveStart', () => {
  const todayIso = addIsoDays('2026-05-04', 70); // 10 weeks in — still inside an 40-wk cycle
  const plan = {
    createdAt: todayIso,
    settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 40 },
    days: {}
  };
  assertEq(Replan.detectGap(plan, todayIso), null,
    'a plan created today should not flag a gap even though effectiveStart is 70 days old');
});

test('[ADR-0008] detectGap: null at exactly a 7-day gap (the "≤1wk" rule)', () => {
  const plan = { createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days: {} };
  assertEq(Replan.detectGap(plan, addIsoDays('2026-05-04', 7)), null, '7-day gap should be silent');
});

test('[ADR-0008] detectGap: soft severity at 8 and 13 days', () => {
  const plan = { createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days: {} };
  const g8 = Replan.detectGap(plan, addIsoDays('2026-05-04', 8));
  assert(g8 && g8.severity === 'soft', `expected soft at 8 days, got ${JSON.stringify(g8)}`);
  assertEq(g8.gapDays, 8);
  const g13 = Replan.detectGap(plan, addIsoDays('2026-05-04', 13));
  assert(g13 && g13.severity === 'soft', `expected soft at 13 days, got ${JSON.stringify(g13)}`);
});

test('[ADR-0008] detectGap: major severity at 14+ days, with a missedCount of main sessions', () => {
  const plan = { createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days: {} };
  const gap = Replan.detectGap(plan, addIsoDays('2026-05-04', 14));
  assert(gap && gap.severity === 'major', `expected major at 14 days, got ${JSON.stringify(gap)}`);
  // Mon/Thu/Sat strictly between day0 and day14: wk1 Thu/Sat + wk2 Mon/Thu/Sat = 5.
  assertEq(gap.missedCount, 5);
});

test('[ADR-0008] detectGap: anchor advances to the most recent logged main-slot day', () => {
  const loggedIso = addIsoDays('2026-05-04', 21); // a Monday — main slot
  const todayIso = addIsoDays('2026-05-04', 27);
  const withLog = {
    createdAt: '2026-05-04',
    settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 },
    days: { [loggedIso]: { sessionId: 'mon-hangboard-base', exercises: [] } }
  };
  assertEq(Replan.detectGap(withLog, todayIso), null,
    'anchor should advance to the logged day, leaving only a 6-day gap');

  const withoutLog = { ...withLog, days: {} };
  const gap = Replan.detectGap(withoutLog, todayIso);
  assert(gap && gap.severity === 'major', 'without the log, the same "today" should show a 27-day major gap');
  assertEq(gap.gapDays, 27);
});

test('[ADR-0008] detectGap: gapAcknowledgedThrough suppresses a previously-handled gap', () => {
  const ackIso = addIsoDays('2026-05-04', 30);
  const plan = {
    createdAt: '2026-05-04',
    settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, gapAcknowledgedThrough: ackIso },
    days: {}
  };
  assertEq(Replan.detectGap(plan, addIsoDays(ackIso, 5)), null, 'gap should stay suppressed shortly after acknowledgment');
  const fresh = Replan.detectGap(plan, addIsoDays(ackIso, 15));
  assert(fresh && fresh.severity === 'major', 'a new gap should open once enough time passes after the acknowledgment');
  assertEq(fresh.gapDays, 15);
});

test('[ADR-0008] detectGap: canShift is false in compDate mode (fixed goal date)', () => {
  const compDateIso = addIsoDays('2026-05-04', 83); // back-solves effectiveStart to exactly 2026-05-04
  const plan = {
    createdAt: '2026-05-04',
    settings: { anchorMode: 'compDate', compDate: compDateIso, cycleWeeks: 12 },
    days: {}
  };
  const gap = Replan.detectGap(plan, addIsoDays('2026-05-04', 20));
  assert(gap, 'expected a gap to be detected');
  assertEq(gap.severity, 'major');
  assertEq(gap.canShift, false, 'compDate mode must not offer a shift — goal date is fixed');
});

test('[ADR-0008] detectGap: shiftDays rounds DOWN to a whole week (never exceeds gapDays)', () => {
  const plan = { createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days: {} };
  const gap = Replan.detectGap(plan, addIsoDays('2026-05-04', 16));
  assertEq(gap.gapDays, 16);
  assertEq(gap.shiftDays, 14, 'floor(16/7)*7 = 14 — must stay <= gapDays, see the overshoot regression test below');
});

test('[ADR-0008] REGRESSION: accepting the extend action never pushes "today" outside the cycle', () => {
  // Caught by adversarial review: an earlier ceil()-based shiftDays could push
  // effectiveStart PAST today whenever the anchor was the raw (unlogged) cycle
  // start and gapDays wasn't an exact multiple of 7 — stranding the athlete on
  // an "Outside cycle" screen for days after clicking "Extend plan."
  // Sweep every gap size from the major threshold up through several weeks —
  // for each one, applying the offered shift must leave "today" resolvable.
  for (let gapDays = MAJOR_GAP_DAYS; gapDays <= 30; gapDays++) {
    const todayIso = addIsoDays('2026-05-04', gapDays);
    const plan = { createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days: {} };
    const gap = Replan.detectGap(plan, todayIso);
    assert(gap && gap.canShift, `gapDays=${gapDays}: expected a shiftable major gap`);
    assert(gap.shiftDays <= gapDays, `gapDays=${gapDays}: shiftDays (${gap.shiftDays}) must not exceed gapDays`);

    const shiftedStart = Program.effectiveStart({ ...plan.settings, scheduleShiftDays: gap.shiftDays });
    const ctx = Program.resolveDate(todayIso, shiftedStart, 12);
    assert(ctx && !ctx.outOfCycle,
      `gapDays=${gapDays}: shiftDays=${gap.shiftDays} pushed effectiveStart to ${shiftedStart}, ` +
      `making today (${todayIso}) unresolvable (${JSON.stringify(ctx)})`);
    assert(ctx.diffDays >= 0 && ctx.diffDays < 7,
      `gapDays=${gapDays}: post-shift offset should land within the first week (got diffDays=${ctx.diffDays})`);
  }
});

test('[ADR-0008] detectGap: null when the resolved "today" is out-of-cycle', () => {
  const plan = { createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 8 }, days: {} };
  assertEq(Replan.detectGap(plan, addIsoDays('2026-05-04', 100)), null, 'out-of-cycle "today" should not flag a gap');
});

test('[IB-281] detectGap: in the week after the plan the missed weeks can still be made up, unless its goal had a date', () => {
  // Twelve weeks to 26 July. The last session was on the Monday of week 10.
  const planOf = (settings, days = { '2026-07-06': arcDay }) => ({ createdAt: EXT_START, days, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, ...settings } });
  const on = (iso, ...plan) => { const gap = Replan.detectGap(planOf(...plan), iso); return gap && [gap.severity, gap.canShift, gap.gapDays, gap.missedCount, gap.shiftDays]; };
  assertEq([on('2026-07-26'), on('2026-07-27'), on('2026-08-02')], [['major', true, 20, 7, 14], ['major', true, 21, 7, 21], ['major', true, 27, 7, 21]]);
  assertEq(on('2026-08-03'), null, 'the week is over');
  assertEq(on('2026-07-27', {}, { '2026-07-16': arcDay }), null, '11 days off are no missed weeks, and there is no load to ease back in with');
  assertEq(on('2026-07-28', {}, { '2026-07-06': arcDay, '2026-07-27': { sessionId: 'post-goal-retest', status: 'completed', exercises: [] } }), null, 'tested, so the plan is over');
  // In a finger-tweak return the page has no retest, only the question about pain.
  for (const sessionId of ['post-goal-retest', 'out-of-cycle']) {
    assertEq(on('2026-07-28', {}, { '2026-07-06': arcDay, '2026-07-27': { sessionId, readiness: { pain: { value: 0 } }, exercises: [] } }), ['major', true, 22, 7, 21], `${sessionId}: a check-in is no test`);
  }
  assertEq(on('2026-07-28', { gapAcknowledgedThrough: '2026-07-27' }), null, 'answered');
  assertEq(on('2026-07-27', { anchorMode: 'compDate', compDate: '2026-07-26' }), null, 'the comp is over');
  assertEq(on('2026-07-27', { startDate: '2026-08-10', previousEnd: '2026-07-26' }), null, 'the next cycle is planned');
});

test('[IB-281] Today: back in the week after the plan, "Extend plan" goes on where it stopped', () => {
  const plan = { focus: 'hybrid', days: { '2026-07-06': arcDay }, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12 } };
  const cards = root => ['[data-gap-extend]', '[data-cycle-complete]', '[data-post-goal-retest]'].map(card => !!root.querySelector(card));
  for (const [back, week] of [['2026-07-27', 10], ['2026-07-29', 10], ['2026-08-01', 10]]) {
    onExtendedPlan(plan, back, root => {
      renderToday(root);
      assertEq(cards(root), [true, true, true], back);
      assert(new RegExp(`It's been ${daysBetween('2026-07-06', back)} days since your last main session \\(7 main sessions missed\\)\\. Extend the plan to go on in week ${week}`).test(flat(root)), flat(root).slice(0, 300));
      root.querySelector('[data-gap-extend]').click();
      assertEq([/Week (\d+)/.exec(root.querySelector('.eyebrow').textContent)[1], ...cards(root)], [String(week), false, false, false], back);
      const { settings, days } = Storage.getActivePlan();
      assertEq([Program.effectiveStart(settings), Program.effectiveEnd(settings), Program.resolveDay({ settings, days }, '2026-07-06').weekIdx], [EXT_START, '2026-08-16', 10], 'what was trained stays where it was');
    });
    onExtendedPlan(plan, back, root => {
      renderToday(root);
      root.querySelector('[data-gap-ack]').click();
      assertEq(cards(root), [false, true, true], 'or it is over');
    });
  }
  // Who did the retest has decided. A number that was a slip has not.
  const retest = { week: null, phase: 'post-goal', sessionId: 'post-goal-retest', status: 'completed', exercises: [{ name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 24 }, notes: '' }] };
  onExtendedPlan(plan, '2026-07-28', root => {
    const type = kg => { const el = root.querySelector('#ex-0-kg'); el.value = kg; el.dispatchEvent(new Event('change', { bubbles: true })); };
    renderToday(root);
    assertEq([(type('24'), renderToday(root), cards(root)), (type(''), renderToday(root), cards(root))], [[false, true, true], [true, true, true]]);
    type('24');
    root.querySelector('[data-retest-benchmark]').click();
    assertEq(cards(root), [false, true, true], 'gone with the tap that saves the result');
  });
  // The retest on one device and the tap on the other: its day stays the retest, and the plan goes on from there.
  onExtendedPlan({ ...plan, days: { ...plan.days, '2026-07-28': retest }, settings: { ...plan.settings, extensions: [{ from: '2026-07-27', days: 21 }], gapAcknowledgedThrough: '2026-07-28' } }, '2026-07-28', root => {
    renderToday(root);
    assertEq([cards(root), Storage.getDay('2026-07-28').status], [[false, false, true], 'completed']);
    openDay(root, '2026-07-30');
    assert(/Week 10/.test(root.querySelector('.eyebrow').textContent), root.querySelector('.eyebrow').textContent);
  });
});

test('[IB-287] what one tap decides about a missed break can be undone, and then the page asks again', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12 };
  const schedule = () => { const s = Storage.getActivePlan().settings; return [Program.effectiveStart(s), Program.effectiveEnd(s), s.gapAcknowledgedThrough, s.earlyVolumeCuts]; };
  for (const [what, days, back, isOver] of [
    ['in the plan', { '2026-06-01': arcDay }, '2026-06-22'], ['on a rest day', { '2026-06-01': arcDay }, '2026-06-24'],
    ['in the week after it', { '2026-07-06': arcDay }, '2026-07-28', true], ['before the first session', {}, '2026-05-26']
  ]) onExtendedPlan({ focus: 'hybrid', days, settings }, back, root => {
    renderToday(root);
    const before = schedule(), note = () => root.querySelector('[data-undo-note]')?.textContent.replace(/\s+/g, ' ').trim();
    const [, weeks] = /Extend plan by (\d+) weeks?/.exec(root.querySelector('[data-gap-extend]').textContent);
    assert(!note(), 'fixture');
    const extended = `Plan extended by ${weeks} weeks.`, kept = 'Original schedule kept.';
    for (const [button, said, withoutSets] of [
      ['[data-gap-extend]', `${extended} Fewer sets for 7 days. Undo`], ['[data-gap-ack]', `${kept}${isOver ? '' : ' Fewer sets for 7 days.'} Undo`],
      ['[data-gap-extend]', `${extended} Undo`, true], ['[data-gap-ack]', `${kept} Undo`, true]
    ]) {
      const box = root.querySelector('[data-gap-fewer-sets]');
      if (box.checked === !!withoutSets) box.click();
      renderToday(root);
      const page = root.innerHTML;
      root.querySelector(button).click();
      assertEq([note(), !!root.querySelector('[data-gap-extend]'), schedule()[1] > before[1]], [said, false, button === '[data-gap-extend]'], what);
      renderToday(root);
      assertEq(note(), said, `${what}: it stays while the app is open`);
      root.querySelector('[data-undo]').click();
      assertEq([schedule(), note()], [before, undefined], what);
      renderToday(root);
      assert(root.innerHTML === page, `${what}: the page is the one before the tap`);
    }
  });
  // A fixed goal date leaves only the sets to decide.
  onExtendedPlan({ focus: 'hybrid', days: { '2026-06-01': arcDay }, settings: { anchorMode: 'compDate', compDate: '2026-07-25', cycleWeeks: 12 } }, '2026-06-22', root => {
    renderToday(root);
    root.querySelector('[data-gap-ack]').click();
    assertEq(root.querySelector('[data-undo-note] p').textContent, 'Fewer sets for 7 days.');
    root.querySelector('[data-undo]').click();
    root.querySelector('[data-gap-fewer-sets]').click();
    root.querySelector('[data-gap-ack]').click();
    assert(!root.querySelector('[data-undo-note], [data-gap-ack]'), 'only read');
  });
});

test('[IB-090] once it is unticked, "Fewer sets" stays unticked for this break, however often the page is drawn', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp' };
  onExtendedPlan({ focus: 'hybrid', settings, days: { '2026-06-01': arcDay } }, '2026-06-22', root => {
    const box = () => root.querySelector('[data-gap-fewer-sets]'), cuts = () => Storage.getActivePlan().settings.earlyVolumeCuts.length;
    renderToday(root);
    assert(box().checked, 'fixture: it is offered ticked');
    box().click();
    for (const [what, act] of [
      ['a check-in', () => root.querySelector('[data-pill="sleep"][data-val="4"]').click()],
      ['pain', () => root.querySelector('[data-pain-pill][data-val="4"]').click()],
      ['another day', () => { openDay(root, '2026-06-20'); openDay(root, '2026-06-22'); }],
      ['another tab', () => { renderLog(root); renderToday(root); }],
      ['the answer, taken back', () => { root.querySelector('[data-gap-ack]').click(); assertEq(cuts(), 0); root.querySelector('[data-undo]').click(); }]
    ]) { act(); assertEq(box().checked, false, what); }
    box().click();
    renderToday(root);
    assert(box().checked, 'ticked again');
    root.querySelector('[data-gap-ack]').click();
    assertEq(cuts(), 1);
    root.querySelector('[data-undo]').click();
    box().click();
    root.querySelector('[data-gap-ack]').click();
    withToday('2026-07-08', () => { openDay(root, '2026-07-08'); assert(box().checked, 'the next break asks anew'); });
  });
});

test('[IB-090] an unticked "Fewer sets" is remembered for each break on its own', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp' };
  onExtendedPlan({ focus: 'hybrid', settings, days: { '2026-06-01': arcDay } }, '2026-06-22', (root, id) => {
    const box = plan => { Storage.setActivePlan(plan); renderToday(root); return root.querySelector('[data-gap-fewer-sets]'); };
    const other = Storage.addPlan({ name: 'Other', ...settings });
    Storage.updatePlan(other, { createdAt: EXT_START });
    Storage.setDay(other, '2026-06-04', arcDay);
    box(id).click();
    assertEq([box(id).checked, box(other).checked], [false, true], 'fixture: another plan has its own break');
    box(other).click();
    assertEq([box(id).checked, box(other).checked], [false, false], 'it was ticked again in the first one');
    box(id).click();
    assertEq([box(id).checked, box(other).checked], [true, false]);
  });
});

test('[IB-090] "Fewer sets" is offered and promised only where one of the next seven days has sets to spare', () => {
  // Weeks 4 and 6 of 12 are recovery weeks, 7 to 9 Build, 10 and 11 Peak, 12 the taper.
  const dates = { startDate: EXT_START, cycleWeeks: 12, peakType: 'comp' }, trained = iso => ({ [iso]: arcDay });
  const FREE = { ...dates, anchorMode: 'startDate' }, COMP = { ...dates, anchorMode: 'compDate', compDate: '2026-07-26', startDate: null };
  const on = (settings, last, back, answer) => {
    let out;
    onExtendedPlan({ focus: 'hybrid', settings, days: trained(last) }, back, root => {
      renderToday(root);
      const box = !!root.querySelector('[data-gap-fewer-sets]');
      root.querySelector(answer).click();
      const { settings: now } = Storage.getActivePlan();
      const plain = { ...Storage.getActivePlan(), settings: { ...now, earlyVolumeCuts: [] } };
      const differs = [0, 1, 2, 3, 4, 5, 6].map(n => addIsoDays(back, n)).some(iso =>
        JSON.stringify(Program.build(Storage.getActivePlan(), iso, EXT_BM).exercises) !== JSON.stringify(Program.build(plain, iso, EXT_BM).exercises));
      out = [box, /Fewer sets for 7 days/.test(root.querySelector('[data-undo-note]')?.textContent), now.earlyVolumeCuts.length > 0, differs];
    });
    return out;
  };
  const YES = [true, true, true, true], NO = [false, false, false, false], ONLY_THE_BOX = [true, false, false, false];
  const KEEP = '[data-gap-ack]', EXTEND = '[data-gap-extend]';
  assertEq(on(COMP, '2026-07-04', '2026-07-20', KEEP), NO, 'the taper');
  assertEq(on(COMP, '2026-05-23', '2026-06-08', KEEP), NO, 'the retest week');
  assertEq(on(COMP, '2026-05-23', '2026-06-11', KEEP), YES, 'its Thursday: the Monday after it is still in the first week back');
  assertEq(on(COMP, '2026-05-23', '2026-06-07', KEEP), NO, 'the Sunday before it');
  assertEq(on(COMP, '2026-05-30', '2026-06-15', KEEP), YES, 'Build');
  assertEq([KEEP, EXTEND].map(answer => on(FREE, '2026-07-04', '2026-07-20', answer)), [ONLY_THE_BOX, YES], 'in the taper: the longer plan is in Peak again');
  assertEq([KEEP, EXTEND].map(answer => on(FREE, '2026-07-11', '2026-07-28', answer)), [ONLY_THE_BOX, YES], 'after the plan');
  assertEq([KEEP, EXTEND].map(answer => on(FREE, '2026-06-06', '2026-06-22', answer)), [YES, [true, false, false, false]], 'the longer plan is in the retest week');
  // A Saturday that is the third hard finger day has its sets cut already (ADR-0016). So late in a week there can be nothing left.
  assertEq(['2026-07-16', '2026-07-17', '2026-07-18'].map(back => on(COMP, '2026-07-02', back, KEEP)), [YES, NO, NO], 'the last days before the taper');
  for (let back = '2026-05-22'; back < '2026-07-26'; back = addIsoDays(back, 1)) {
    const [box, ...rest] = on(COMP, addIsoDays(datesSnapToMonday(back), -16), back, KEEP);
    assert(rest.every(is => is === box), `${back}: ${[box, ...rest]}`);
  }
});

test('[IB-287] a choice on a day with a logged session has no "Undo", but is confirmed, too', () => {
  const toasts = () => [...document.querySelectorAll('.toast')].map(el => el.textContent), settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12 };
  for (const [days, said] of [[{ '2026-06-01': arcDay }, false], [{ '2026-06-01': arcDay, '2026-06-22': arcDay }, true]]) onExtendedPlan({ focus: 'hybrid', days, settings }, '2026-06-22', root => {
    document.querySelectorAll('.toast').forEach(el => el.remove());
    renderToday(root);
    root.querySelector('[data-gap-extend]').click();
    assertEq([!!root.querySelector('[data-undo-note]'), toasts().some(text => text.startsWith('Plan extended by 3 weeks.'))], [!said, said]);
  });
});

test('[IB-287] "Undo" is for the last choice, on its own day and plan, until something is logged or changed again', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12 }, monday = '2026-06-22';
  const extended = fn => onExtendedPlan({ focus: 'hybrid', days: { '2026-06-01': arcDay }, settings }, monday, (root, id) => {
    renderToday(root);
    root.querySelector('[data-gap-extend]').click();
    const note = () => { renderToday(root); return !!root.querySelector('[data-undo]'); };
    assert(note(), 'fixture');
    fn({ root, id, note });
  });
  extended(({ root, id, note }) => {
    openDay(root, '2026-06-23');
    assert(!root.querySelector('[data-undo]'), 'not on the next day');
    openDay(root, monday);
    const other = Storage.addPlan({ name: 'Other', ...settings });
    Storage.setActivePlan(other);
    assert(!note(), 'not in another plan');
    Storage.setActivePlan(id);
    assert(note(), 'and back again');
    root.querySelector('[data-pill="sleep"][data-val="4"]').click();
    assert(root.querySelector('[data-undo]'), 'a check-in changes nothing');
    root.querySelector('[data-target="ex-0-sets"][data-step="+"]').click();
    assert(!root.querySelector('[data-undo]'), 'with the first result it goes at once');
    assert(!note(), 'the session is that of the longer plan now');
  });
  extended(({ id, note }) => {
    Storage.setPlanSettings(id, { startDate: '2026-05-11', extensions: [] });
    assert(!note(), 'the dates were changed in Profile');
  });
  // It is for the whole week, and the next days: a session that was logged under it, or one more result of one, holds it, too.
  for (const other of ['2026-06-23', '2026-06-25', '2026-06-01']) extended(({ note }) => {
    Storage.setDay(other, { readiness: { sleep: 4 } }, { status: 'partial', ...Storage.getDay(other) });
    assert(note(), `${other}: a check-in changes nothing`);
    Storage.setDay(other, { exercises: [...arcDay.exercises, { name: 'Core', kind: 'core', actual: { done: true } }] }, { sessionId: 'sat-arc' });
    assert(!note(), other);
  });
  extended(({ note }) => {
    // A copy that went through the server has its keys in another order.
    const state = JSON.parse(Storage.exportJson());
    for (const plan of Object.values(state.plans)) plan.settings.extensions = plan.settings.extensions.map(({ from, days }) => ({ days, from }));
    Storage.importJson(JSON.stringify(state));
    assert(note(), 'the same dates');
  });
  // A number that is still being typed is the first result of the day.
  extended(({ root }) => {
    const field = root.querySelector('#ex-0-rpe'), end = () => Program.effectiveEnd(Storage.getActivePlan().settings), was = end();
    field.focus();
    field.value = '8';
    field.addEventListener('blur', () => field.dispatchEvent(new Event('change', { bubbles: true })), { once: true });
    document.querySelectorAll('.toast').forEach(el => el.remove());
    root.querySelector('[data-undo]').click();
    assertEq([end(), Storage.getDay(monday).exercises[0].actual.rpe, !!root.querySelector('[data-undo]')], [was, 8, false]);
    assert([...document.querySelectorAll('.toast')].some(el => el.textContent.startsWith('Already logged, so nothing was undone.')), 'and says so');
  });
});

test('[IB-287] "Undo" in the Log brings the days in it up to date, too', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12 };
  onExtendedPlan({ focus: 'hybrid', days: { '2026-06-01': arcDay }, settings }, '2026-06-22', root => {
    const planOf = render => { render(root); root.querySelector('[data-log-toggle$=":2026-06-22"][aria-expanded="false"]')?.click(); return flat(root).match(/Plan: ([^·]*)/)[1].trim(); };
    Storage.setDay('2026-06-22', { readiness: { sleep: 4 } }, { status: 'partial' });
    const before = planOf(renderLog);
    renderToday(root);
    root.querySelector('[data-gap-extend]').click();
    assert(planOf(renderLog) !== before, 'fixture');
    root.querySelector('[data-undo]').click();
    assertEq(flat(root).match(/Plan: ([^·]*)/)[1].trim(), before);
  });
});

test('[IB-287] a tap on a banner whose plan was deleted in the meantime: the page says that nothing was saved', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12 }, sore = { status: 'partial', readiness: { pain: { value: 4 } } };
  for (const [days, today, banner] of [[{ '2026-06-01': arcDay }, '2026-06-22', '[data-gap-extend]'], [{ [EXT_START]: arcDay, '2026-05-18': sore }, '2026-05-18', '[data-signal-dismiss="painCheckIn"]']]) {
    onExtendedPlan({ focus: 'hybrid', days, settings }, today, (root, id) => {
      renderToday(root);
      const button = root.querySelector(banner);
      document.querySelectorAll('.toast').forEach(el => el.remove());
      Storage.addPlan({ name: 'Other', ...settings });
      Storage.deletePlan(id); // in another tab
      button.click();
      assertEq([...document.querySelectorAll('.toast')].map(el => el.textContent), ['Not saved: this plan was deleted in the meantime.'], banner);
      assert(!Storage.getPlan(id));
    });
  }
});

test('[IB-287] the second half of a double tap on a choice hits nothing on the page that comes after it', async () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12 }, aMoment = () => new Promise(done => setTimeout(done, 450));
  await aMoment(); // the test before this one tapped, too
  onExtendedPlan({ focus: 'hybrid', days: { '2026-06-01': arcDay }, settings }, '2026-06-22', root => {
    renderToday(root);
    fingerTap(root.querySelector('[data-gap-extend]'));
    for (const sel of ['[data-undo]', '[data-pill="sleep"][data-val="2"]']) fingerTap(root.querySelector(sel));
    assert(root.querySelector('[data-undo]') && !root.querySelector('.pill[aria-pressed="true"]'), 'still extended, and no answer in the check-in');
  });
  await aMoment();
  // The same for advice that was read.
  const sore = { [EXT_START]: arcDay, '2026-05-18': { status: 'partial', readiness: { pain: { value: 4 } } } }, comp = { anchorMode: 'compDate', compDate: '2026-07-25', cycleWeeks: 12 };
  for (const [days, plan, today, gotIt] of [[sore, settings, '2026-05-18', '[data-signal-dismiss="painCheckIn"]'], [{ '2026-06-01': arcDay }, comp, '2026-06-22', '[data-gap-ack]']]) {
    onExtendedPlan({ focus: 'hybrid', days, settings: plan }, today, root => {
      renderToday(root);
      fingerTap(root.querySelector(gotIt));
      fingerTap(root.querySelector('[data-pill="sleep"][data-val="2"]'));
      assertEq([!!root.querySelector(gotIt), !!root.querySelector('.pill[aria-pressed="true"]:not([data-pain-pill])')], [false, false], gotIt);
    });
    await aMoment();
  }
});

test('[ADR-0008] effectiveStart: scheduleShiftDays=14 shifts start by 14 days, stays Monday', () => {
  const start = Program.effectiveStart({ anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, scheduleShiftDays: 14 });
  assertEq(start, addIsoDays('2026-05-04', 14));
  assertEq(new Date(start + 'T00:00:00').getDay(), 1, 'shifted start should still be a Monday');
});

test('[ADR-0008] effectiveStart: a non-multiple-of-7 shift still re-snaps to Monday', () => {
  const start = Program.effectiveStart({ anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12, scheduleShiftDays: 16 });
  assertEq(new Date(start + 'T00:00:00').getDay(), 1, 'result must be a Monday even for a non-week-multiple shift');
  assertEq(start, addIsoDays('2026-05-04', 14), 'day 16 (Wed) snaps back to day 14 (Mon)');
});

test('[ADR-0008] effectiveStart: compDate mode ignores scheduleShiftDays entirely', () => {
  const compDateIso = addIsoDays('2026-05-04', 83);
  const withShift = Program.effectiveStart({ anchorMode: 'compDate', compDate: compDateIso, cycleWeeks: 12, scheduleShiftDays: 30 });
  const withoutShift = Program.effectiveStart({ anchorMode: 'compDate', compDate: compDateIso, cycleWeeks: 12 });
  assertEq(withShift, withoutShift, 'scheduleShiftDays must not affect compDate-mode start');
  assertEq(withShift, '2026-05-04');
});

test('[ADR-0031] a break costs one step for every two weeks without the lift, four at most', () => {
  assertEq([null, 0, 7, 10, 14].map(days => Loads.breakSteps(days)), [0, 0, 0, 0, 0], 'a missed weekly session costs no kilos');
  assertEq([15, 28, 29, 42, 43, 56, 57, 400].map(days => Loads.breakSteps(days)), [1, 1, 2, 2, 3, 3, 4, 4]);
});

test('[ADR-0031] each step takes 2.5% of all that is held, so a light load gets lighter too', () => {
  const exercise = { kind: 'hangboard', loadPctRange: [0.5, 0.9], rpeRange: [8, 9] };
  const after = (kg, daysOff) => Loads.resolveEffective({ exercise, previousActualKg: kg, previousAvgRpe: 8.5, daysSincePrevious: daysOff, daysOff, benchmarks: { maxHang20mm: 20, bodyweight: 70 } });
  const table = kg => [7, 21, 32, 60].map(days => after(kg, days).suggestedKg);
  assertEq(table(11), [11, 9, 7, 3], 'one week, three, four and a half, eight and a half');
  assertEq(table(0), [0, -1.5, -3.5, -7], 'bodyweight used to stay bodyweight after any break');
  assertEq(table(-20), [-20, -21, -22.5, -25], 'help grows');
  assert(after(11, 32).reason.includes('32 days without this lift → −5% of total load (ADR-0031)'), JSON.stringify(after(11, 32).reason));
  assert(!after(11, 14).reason.some(r => /without this lift/.test(r)), 'no word of a break when it took nothing');
});

test('[ADR-0008] detectGap: what a gap is counted from, and which sessions it counts', () => {
  const settings = { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 };
  const gapOn = (iso, plan) => { const gap = Replan.detectGap({ settings, days: {}, createdAt: '2026-05-04', ...plan }, iso); return gap && [gap.gapDays, gap.missedCount]; };
  const made = { createdAt: '2026-06-01T08:30:00.000Z' }; // as the app stores it, with the time
  assertEq([gapOn('2026-06-08', made), gapOn('2026-06-09', made)], [null, [8, 3]], 'a plan made on a Monday: Thursday, Saturday and the next Monday');
  assertEq(gapOn('2026-05-14', { days: { '2026-05-12': { status: 'completed' } } }), gapOn('2026-05-14', {}), 'a light Tuesday is none of the main sessions');
  assertEq(gapOn('2026-05-18', { settings: { ...settings, gapAcknowledgedThrough: '2026-05-10' } }), [8, 3], 'answered on a Sunday: the Monday after it counts');
});

test('[ADR-0012] new dates that take the retest after a goal into the cycle reopen a finished one, not one that was missed', () => {
  resetStorage();
  const id = Storage.addPlan({ name: 'P', anchorMode: 'startDate', startDate: '2026-05-04' }), retest = status => ({ sessionId: 'post-goal-retest', status, exercises: [] });
  Storage.setDay(id, '2026-07-28', retest('completed'));
  Storage.setDay(id, '2026-07-29', retest('missed'));
  const statuses = () => { reopenRetests(id); return Object.values(Storage.getPlan(id).days).map(day => day.status); };
  assertEq(statuses(), ['completed', 'missed'], 'after the cycle');
  Storage.setPlanSettings(id, { startDate: '2026-05-11' });
  assertEq(statuses(), ['partial', 'missed'], 'within it');
});

test('[IB-008] detectGap: answering "Belayer today?" is not training, so it does not hide a gap', () => {
  const planWith = days => ({ createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days });
  const thu = addIsoDays('2026-05-04', 10), todayIso = addIsoDays('2026-05-04', 14);
  const none = Replan.detectGap(planWith({}), todayIso);
  assertEq([none.gapDays, none.missedCount], [14, 5], 'fixture');
  for (const belayer of [true, false, null]) {
    assertEq(Replan.detectGap(planWith({ [thu]: { belayer, updatedAt: 'x' } }), todayIso), none, `answer ${belayer}: still five missed sessions`);
  }
  assertEq(Replan.detectGap(planWith({ [thu]: { belayer: true, status: 'partial', exercises: [] } }), todayIso), null, 'a day that was also saved from still counts');
});

test('[IB-095] detectGap: dismissing a signal is not training either', () => {
  const plan = days => ({ createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days });
  const thu = addIsoDays('2026-05-04', 17), todayIso = addIsoDays('2026-05-04', 21); // three weeks without training
  const none = Replan.detectGap(plan({}), todayIso);
  assertEq([none.severity, none.gapDays, none.missedCount], ['major', 21, 8], 'fixture');
  for (const before of [null, { belayer: true }]) {
    const day = { ...before, ...Monitoring.dismissPatch(before, 'rpeDrift', { key: 'rpe-high' }), updatedAt: 'x' };
    assertEq(Replan.detectGap(plan({ [thu]: day }), todayIso), none, JSON.stringify(before));
  }
  const saved = { status: 'partial', exercises: [], ...Monitoring.dismissPatch(null, 'rpeDrift', { key: 'rpe-high' }) };
  assertEq(Replan.detectGap(plan({ [thu]: saved }), todayIso), null, 'a day that was also saved from still counts');
});

test('[IB-103] detectGap: a day marked "Missed" is a missed session, not training', () => {
  const plan = days => ({ createdAt: '2026-05-04', settings: { anchorMode: 'startDate', startDate: '2026-05-04', cycleWeeks: 12 }, days });
  const todayIso = addIsoDays('2026-05-04', 21), thu = addIsoDays('2026-05-04', 17);
  const none = Replan.detectGap(plan({}), todayIso);
  assertEq([none.severity, none.missedCount], ['major', 8], 'fixture');
  const missed = { week: 3, sessionId: 'thu-limit', status: 'missed', exercises: [{ name: 'Limit problems', kind: 'limit-boulder', actual: {}, notes: '' }] };
  assertEq(Replan.detectGap(plan({ [thu]: missed }), todayIso), none, 'the offer to extend stays, and the count too');
  const trainedAfterAll = { ...missed, exercises: [{ name: 'Limit problems', kind: 'limit-boulder', actual: { sets: 4 }, notes: '' }] };
  assertEq(Replan.detectGap(plan({ [thu]: trainedAfterAll }), todayIso), null, 'with results on it, it was trained');
  const today = Replan.detectGap(plan({ [addIsoDays('2026-05-04', 14)]: missed, [thu]: missed, [addIsoDays('2026-05-04', 19)]: missed }), todayIso);
  assertEq(today, none, 'the whole week marked');
});

test('[IB-091] detectGap: nothing to replan on comp day', () => {
  const plan = { createdAt: '2026-04-27', settings: { anchorMode: 'compDate', compDate: '2026-07-23', cycleWeeks: 12 }, days: {} };
  assertEq(Replan.detectGap(plan, '2026-07-22')?.severity, 'major', 'fixture: nothing was logged');
  assertEq(Replan.detectGap(plan, '2026-07-23'), null);
});

test('[IB-091] detectGap: the light days before the comp are not missed sessions', () => {
  // Wednesday comp. After the last logged Saturday come Monday, Thursday and Saturday, and then
  // a Monday that is only a light day.
  const plan = comp => ({ createdAt: '2026-04-27', settings: { anchorMode: 'compDate', compDate: comp, cycleWeeks: 12 }, days: { '2026-07-11': { status: 'completed' } } });
  const gap = Replan.detectGap(plan('2026-07-22'), '2026-07-21');
  assertEq([gap.gapDays, gap.missedCount], [10, 3]);
  // Friday comp: the Thursday before it is the full rest.
  const friday = Replan.detectGap({ ...plan('2026-07-24'), days: { '2026-07-11': { status: 'completed' } } }, '2026-07-23');
  assertEq([friday.gapDays, friday.missedCount], [12, 4], 'Monday, Thursday, Saturday, Monday');
});

// ─── IB-097: "Extend plan" moves the weeks to come, not the ones already trained ───
const EXT_START = '2026-05-04'; // a Monday
const EXT_BM = { bodyweight: 70, maxHang20mm: 20, pullup1RM: 30, history: [{ date: EXT_START, maxHang20mm: 20, pullup1RM: 30 }] };
const isMainDay = iso => [1, 4, 6].includes(new Date(iso + 'T00:00:00').getDay());

// A plan trained as prescribed on every main day up to and including lastDay.
function trainedUntil(lastDay, { focus = 'hybrid', settings = {}, from = EXT_START, days = {} } = {}) {
  const plan = { focus, createdAt: EXT_START, days: { ...days }, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp', ...settings } };
  for (let iso = from; iso <= lastDay; iso = addIsoDays(iso, 1)) {
    if (!isMainDay(iso)) continue;
    const s = Program.build(plan, iso, EXT_BM, null, iso);
    plan.days[iso] = { week: s.weekIdx, sessionId: s.sessionId, status: 'partial', exercises: s.exercises.map(({ name, kind }) => ({ name, kind, actual: { rpe: 8 }, notes: '' })) };
  }
  return plan;
}
// The plan after the athlete taps "Extend plan" on that day.
function extendOn(plan, todayIso) {
  const gap = Replan.detectGap(plan, todayIso);
  assert(gap?.canShift && gap.severity === 'major', `fixture: ${todayIso} offers an extension`);
  return [{ ...plan, settings: { ...plan.settings, ...Replan.extendPatch(plan, gap, todayIso) } }, gap.shiftDays];
}

test('[IB-097] REGRESSION: an extended plan keeps every trained day where it was, and carries on with the weeks it had left', () => {
  const page = (plan, iso) => [Program.resolveDay(plan, iso).weekIdx, Program.build(plan, iso, EXT_BM)];
  const later = days => days.map(d => addIsoDays(EXT_START, d));
  let tried = 0, afterTheEnd = 0;
  for (const focus of ['hybrid', 'sport']) for (const lastDay of later([5, 21, 35, 61, 68])) for (let off = MAJOR_GAP_DAYS; off <= 24; off++) {
    const plan = trainedUntil(lastDay, { focus }), back = addIsoDays(lastDay, off);
    const isAfter = daysBetween(Program.effectiveEnd(plan.settings), back);
    if (isAfter > 7) continue; // the week for it is over
    if (isAfter > 0) afterTheEnd++;
    tried++;
    const [after, shift] = extendOn(plan, back), msg = `${focus}, trained to ${lastDay}, back on ${back}`;
    for (const [iso, day] of Object.entries(plan.days)) {
      const [week, session] = page(after, iso);
      assertEq([week, session.sessionId], [day.week, day.sessionId], `${msg}: ${iso}`);
      assertEq(session, page(plan, iso)[1], `${msg}: ${iso}`);
    }
    const now = Program.resolveForSettings(after.settings, back);
    assert(now.weekIdx >= plan.days[lastDay].week && now.weekIdx <= plan.days[lastDay].week + 1, `${msg}: week ${now.weekIdx}`);
    // From that day on the plan is the one it was, `shift` days later. The whole week is, too.
    const resumed = { ...after, days: {} }, original = { ...plan, days: {} };
    for (let iso = back; iso <= Program.effectiveEnd(after.settings); iso = addIsoDays(iso, 1)) {
      assertEq(page(resumed, iso), page(original, addIsoDays(iso, -shift)), `${msg}: ${iso}`);
    }
    assertEq(Program.resolveForSettings(after.settings, datesSnapToMonday(back)).weekIdx, now.weekIdx, msg);
    assertEq([Program.effectiveStart(after.settings), Program.effectiveEnd(after.settings), Program.planDays(after.settings).length],
      [EXT_START, addIsoDays(Program.effectiveEnd(plan.settings), shift), 84 + shift], msg);
  }
  assert(tried > 80 && afterTheEnd > 5, `fixture: ${tried} breaks tried, ${afterTheEnd} of them past the last day of the plan`);
});

test('[IB-097] a plan extended by the older version: what was logged before it opens as it was logged', () => {
  // That version only moved the start of the whole plan. The first break is 2 weeks, the second 3.
  const extend = (plan, days) => ({ ...plan, settings: { ...plan.settings, scheduleShiftDays: (plan.settings.scheduleShiftDays || 0) + days } });
  const once = extend(trainedUntil('2026-05-30'), 14);
  const again = trainedUntil('2026-07-04', { from: '2026-06-15', settings: once.settings, days: once.days });
  const twice = extend(again, 21);
  for (const [plan, before] of [[once, 12], [twice, 21]]) {
    let moved = 0;
    for (const [iso, day] of Object.entries(plan.days)) {
      const s = Program.build(plan, iso, EXT_BM), byDates = Program.build({ ...plan, days: {} }, iso, EXT_BM);
      assertEq([s.weekIdx, s.sessionId], [day.week, day.sessionId], iso);
      if (byDates.weekIdx !== s.weekIdx) moved++;
    }
    assertEq([Object.keys(plan.days).length, moved], [before, before], 'fixture: every one of them is in another week by the dates');
    // Days without results go by the dates, and so does the plan itself.
    for (let iso = EXT_START; iso <= '2026-09-30'; iso = addIsoDays(iso, 1)) if (!plan.days[iso]) assertEq(Program.resolveDay(plan, iso), Program.resolveForSettings(plan.settings, iso), iso);
  }
});

test('[IB-097] a second break extends it again, and every week still keeps its dates', () => {
  const [once] = extendOn(trainedUntil('2026-05-30'), '2026-06-15');           // four weeks, then two off
  const plan = trainedUntil('2026-07-04', { from: '2026-06-15', settings: once.settings, days: once.days }); // three more
  assertEq([plan.days['2026-06-15'].week, plan.days['2026-07-04'].week], [5, 7], 'fixture');
  const [twice] = extendOn(plan, '2026-07-30');                               // and three weeks and five days off, back on a Thursday
  assertEq(twice.settings.extensions, [{ from: '2026-06-15', days: 14 }, { from: '2026-07-27', days: 21 }]);
  for (const [iso, day] of Object.entries(plan.days)) assertEq([Program.resolveForSettings(twice.settings, iso).weekIdx, Program.build(twice, iso, EXT_BM).sessionId], [day.week, day.sessionId], iso);
  assertEq(Program.resolveForSettings(twice.settings, '2026-07-30').weekIdx, 8);
  assertEq(Program.effectiveEnd(twice.settings), addIsoDays('2026-07-26', 14 + 21));
});

test('[IB-097] an early volume cut stays with the week it was taken in when the plan is extended later', () => {
  // The Base ramp skips a week that was cut (ADR-0022), so it has to know which one that was.
  const settings = { earlyVolumeCuts: [{ from: '2026-05-11', to: '2026-05-18' }] }; // week 2
  const plan = trainedUntil('2026-05-16', { focus: 'boulder', settings }), [after, shift] = extendOn(plan, '2026-06-01');
  const target = (p, iso) => JSON.stringify(Program.build({ ...p, days: {} }, iso, EXT_BM).exercises.map(ex => ex.prescribedTarget));
  const uncut = p => ({ ...p, settings: { ...p.settings, earlyVolumeCuts: [] } });
  const wk3 = '2026-05-23'; // the Saturday of week 3, as first scheduled
  assert(target(plan, wk3) !== target(uncut(plan), wk3), 'fixture: the ramp steps up less after a cut week');
  assertEq(target(after, addIsoDays(wk3, shift)), target(plan, wk3));
});

test('[IB-097] REGRESSION: a week that runs again after a break is not the one that was cut', () => {
  const targets = (p, from, to) => Program.planDays(p.settings).filter(iso => iso >= from && iso <= to)
    .map(iso => [iso, Program.build({ ...p, days: {} }, iso, EXT_BM).exercises?.map(ex => ex.prescribedTarget)]);
  const withCuts = (p, ...from) => ({ ...p, settings: { ...p.settings, earlyVolumeCuts: from.map(f => ({ from: f, to: addIsoDays(f, 7) })) } });
  const differ = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  // Week 3 is cut and trained on Monday. Two weeks off, and week 3 runs again.
  const plan = withCuts(trainedUntil('2026-05-18', { focus: 'sport' }), '2026-05-18'), [after] = extendOn(plan, '2026-06-01');
  assertEq(Program.resolveForSettings(after.settings, '2026-06-01').weekIdx, 3, 'fixture');
  assertEq(targets(after, '2026-06-01', '9999'), targets(withCuts(after), '2026-06-01', '9999'), 'from the return on, as if it was never cut');
  assertEq(targets(after, EXT_START, '2026-05-31'), targets(plan, EXT_START, '2026-05-31'), 'and the first run as it was');
  assert(differ(targets(plan, EXT_START, '2026-05-24'), targets(withCuts(plan), EXT_START, '2026-05-24')), 'fixture: the cut shows');
  // The other way round: a cut in the second run leaves the first one alone.
  const later = withCuts(after, '2026-06-01');
  assertEq(targets(later, EXT_START, '2026-05-31'), targets(withCuts(after), EXT_START, '2026-05-31'));
  assert(differ(targets(later, '2026-06-08', '9999'), targets(withCuts(after), '2026-06-08', '9999')), 'the weeks after it count the cut');
});

test('[IB-097] REGRESSION: a session logged on the day of the tap stays what it was logged as, and the plan goes on from there', () => {
  for (const focus of ['hybrid', 'sport', 'boulder']) for (const back of ['2026-06-22', '2026-06-25', '2026-06-27']) {
    const before = trainedUntil('2026-06-06', { focus });
    const plan = trainedUntil(back, { focus, from: back, settings: before.settings, days: before.days }), [after, shift] = extendOn(plan, back);
    assertEq(Program.build(after, back, EXT_BM), Program.build(plan, back, EXT_BM), `${focus} ${back}`);
    assertEq([Program.resolveDay(after, back).weekIdx, Program.resolveForSettings(after.settings, back).weekIdx], [8, 8 - shift / 7], 'the plan itself goes on from the week it is in now');
  }
});

test('[IB-097] REGRESSION: "Extend plan" leaves the ramp around an early cut as it was, up to the session logged that day', () => {
  // The ramp leaves out the week a cut starts in (ADR-0022): here week 2, from its Thursday on.
  const settings = { earlyVolumeCuts: [{ from: '2026-05-14', to: '2026-05-21' }] }, sport = { focus: 'sport', settings };
  const target = (plan, iso) => Program.build(plan, iso, EXT_BM).exercises.at(-1).prescribedTarget.value;
  for (const [lastDay, back, amount] of [['2026-05-21', '2026-06-04', 12], ['2026-05-23', '2026-06-06', 35]]) { // routes, minutes
    const plan = trainedUntil(back, { ...sport, from: back, days: trainedUntil(lastDay, sport).days }), [after] = extendOn(plan, back);
    assertEq([target(plan, back), target(after, back)], [amount, amount], `logged on ${back}, then the tap`);
  }
  // Two weeks off after week 2, so it runs again. Its first run and the days after that are the past.
  const plan = trainedUntil('2026-05-16', sport), [after] = extendOn(plan, '2026-05-30');
  assertEq(Program.resolveForSettings(after.settings, '2026-05-30').weekIdx, 2, 'fixture');
  for (const [iso, amount] of [['2026-05-14', 6], ['2026-05-21', 11], ['2026-05-23', 35]]) assertEq([target(plan, iso), target(after, iso)], [amount, amount], iso);
  // The cut week is left out as a whole: this Thursday comes before the cut of its Saturday.
  assertEq(target(trainedUntil('2026-05-11', { ...sport, settings: { earlyVolumeCuts: [{ from: '2026-05-16', to: '2026-05-23' }] } }), '2026-05-14'), 10);
});

test('[IB-097][IB-281] an extension counts only inside the plan or right after it, and entries that make no sense are left out', () => {
  const settings = more => ({ anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp', ...more });
  const holds = (s, msg) => {
    const days = Program.planDays(s), out = iso => Program.resolveForSettings(s, iso).outOfCycle;
    assert(days.every(iso => !out(iso)) && out(addIsoDays(days.at(-1), 1)), `${msg}: the plan's days run from the first to the last without a hole`);
    return days.at(-1);
  };
  // Extended in week 12, then the plan was made shorter in Profile. With 11 weeks it is one extended right after its last week (IB-281).
  const extensions = [{ from: '2026-07-20', days: 14 }];
  assertEq([8, 9, 10, 11, 12, 13].map(cycleWeeks => holds(settings({ cycleWeeks, extensions }), `${cycleWeeks} weeks`)),
    ['2026-06-28', '2026-07-05', '2026-07-12', '2026-08-02', '2026-08-09', '2026-08-16']);
  // Extended twice, the second time in a week that the plan only has because of the first.
  assertEq(holds(settings({ extensions: [{ from: '2026-06-15', days: 21 }, { from: '2026-08-03', days: 7 }] }), 'twice'), '2026-08-23');
  // Left over from the cycle before: a device with an older version of the app started this one.
  const leftover = { from: '2026-03-16', days: 14 };
  for (const entry of [leftover, null, {}, 'x', { from: '2026-06-15' }, { days: 14 }, { from: null, days: 14 }, { from: '2026-06-15', days: '14' }]) {
    assertEq(holds(settings({ extensions: [entry] }), JSON.stringify(entry)), '2026-07-26', JSON.stringify(entry));
    assertEq(holds(settings({ extensions: [entry, { from: '2026-06-15', days: 7 }] }), JSON.stringify(entry)), '2026-08-02', JSON.stringify(entry));
  }
});

test('[IB-097] with nothing trained yet, extending moves the whole plan: there is no history to keep', () => {
  const day = more => ({ sessionId: 'thu-limit', status: 'partial', exercises: [{ name: 'x', kind: 'boulder', actual: {}, notes: '' }], ...more });
  for (const [msg, days] of [
    ['nothing logged', {}],
    ['a check-in is not training', { '2026-05-14': day({ readiness: { sleep: 2 } }) }],
    ['the cycle before this one is over', { '2026-04-16': day({ status: 'completed' }) }]
  ]) {
    const plan = { createdAt: '2026-04-01', days, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, scheduleShiftDays: 7 } };
    const [{ settings }] = extendOn(plan, '2026-05-28');
    assertEq([settings.scheduleShiftDays, settings.extensions], [21, undefined], msg);
    assertEq([Program.effectiveStart(settings), Program.resolveForSettings(settings, '2026-05-28').weekIdx], ['2026-05-25', 1], msg);
  }
  // One session is enough, also on the very first day. The plan's own first day, that is: this one was moved a week.
  for (const [trained, moved, kept] of [['2026-05-11', 7, [{ from: '2026-05-25', days: 14 }]], ['2026-05-10', 21, undefined]]) {
    const plan = { createdAt: '2026-04-01', days: { [trained]: day({ status: 'completed' }) }, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, scheduleShiftDays: 7 } };
    const [{ settings }] = extendOn(plan, '2026-05-28');
    assertEq([settings.scheduleShiftDays, settings.extensions], [moved, kept], trained);
  }
});

test('[IB-097] a comp date is fixed, so extensions left over from a start date change nothing', () => {
  const comp = { anchorMode: 'compDate', compDate: '2026-07-25', cycleWeeks: 12 }, left = { ...comp, extensions: [{ from: '2026-06-15', days: 14 }] };
  for (const iso of ['2026-05-04', '2026-06-20', '2026-07-25', '2026-07-26']) assertEq(Program.resolveForSettings(left, iso), Program.resolveForSettings(comp, iso), iso);
  assertEq(Program.effectiveEnd(left), '2026-07-25');
  // Nothing readable in the field is no extension either.
  for (const extensions of [null, undefined, 'x', {}]) assertEq(Program.effectiveEnd({ anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, extensions }), '2026-07-26');
});

// Stores the plan as the active one and opens a tab on that day.
function onExtendedPlan(plan, todayIso, fn) {
  withToday(todayIso, () => {
    resetStorage();
    const id = Storage.getActivePlan().id;
    Storage.updatePlan(id, { focus: plan.focus, createdAt: EXT_START });
    Storage.setPlanSettings(id, plan.settings);
    Storage.setGlobalBenchmarks(EXT_BM);
    for (const [iso, day] of Object.entries(plan.days)) Storage.setDay(iso, day);
    const root = document.createElement('div');
    document.body.appendChild(root);
    try { fn(root, id); } finally { root.remove(); }
  });
}
const openDay = (root, iso) => { setSelectedDate(iso); renderToday(root); };
const flat = el => el.textContent.replace(/\s+/g, ' ').trim();

test('[IB-097] Today: after "Extend plan" the page carries on with the next week, and old days open as they were logged', () => {
  const plan = trainedUntil('2026-05-30'); // weeks 1 to 4
  onExtendedPlan(plan, '2026-06-15', root => {
    renderToday(root);
    assert(/Extend plan by 2 weeks/.test(flat(root)), 'fixture');
    const titles = Object.keys(plan.days).map(iso => { openDay(root, iso); return [root.querySelector('.eyebrow').textContent, root.querySelector('.display-title').textContent]; });
    openDay(root, '2026-06-15');
    root.querySelector('[data-gap-extend]').click();
    assert(/Week 5/.test(root.querySelector('.eyebrow').textContent), root.querySelector('.eyebrow').textContent);
    assert(!root.querySelector('[data-gap-extend]'), 'asked and answered');
    Object.keys(plan.days).forEach((iso, i) => {
      openDay(root, iso);
      assertEq([root.querySelector('.eyebrow').textContent, root.querySelector('.display-title').textContent], titles[i], iso);
    });
  });
});

test('[IB-097] Cycle and Log: an extended plan still shows and counts the weeks before the break', () => {
  const [plan, shift] = extendOn(trainedUntil('2026-05-28'), '2026-06-16'); // to the Thursday of week 4, back on a Tuesday
  assertEq(shift, 14, 'fixture');
  const done = trainedUntil('2026-06-16', { from: '2026-06-15', settings: plan.settings, days: plan.days }); // Monday of week 5
  onExtendedPlan(done, '2026-06-16', root => {
    renderCalendar(root);
    assertEq(root.querySelectorAll('.cyc-cell .cmark').length, Object.keys(done.days).length, 'a mark for every trained day');
    assertEq([...root.querySelectorAll('.wk-row .rail')].slice(0, 9).map(r => r.textContent), ['1', '2', '3', '4', '5', '6', '5', '6', '7'], 'two missed weeks, then the plan goes on');
    assertEq(root.querySelectorAll('.cyc-cell.out').length, 0);
    assert(/4 May.*9 Aug 12 weeks \+ 2 missed/.test(flat(root.querySelector('.cycle-range'))), flat(root.querySelector('.cycle-range')));
    const card = flat(root.querySelector('[data-cycle-summary]'));
    assert(/Week 5 of 12/.test(card) && /1 \/ 3 sessions/.test(card), card);
    renderLog(root);
    root.querySelector('[data-log-tab="phases"]').click();
    assert(new RegExp(`Base.*?${Object.keys(done.days).length}/18 sessions`).test(flat(root)), flat(root));
  });
});

test('[IB-097] a new cycle starts on the date that was picked, also after an extended one', () => {
  for (const settings of [{ extensions: [{ from: '2026-06-15', days: 14 }] }, { scheduleShiftDays: 14 }]) {
    const plan = { focus: 'hybrid', days: {}, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp', ...settings } };
    onExtendedPlan(plan, '2026-08-12', root => {
      renderToday(root);
      assert(/Cycle end: 9 Aug 2026/.test(flat(root)), flat(root).slice(0, 300));
      root.querySelector('[data-cycle-open]').click();
      root.querySelector('#newCycleStartDate').value = '2026-08-17';
      root.querySelector('[data-cycle-start]').click();
      assertEq([Program.effectiveStart(Storage.getActivePlan().settings), Program.effectiveEnd(Storage.getActivePlan().settings)], ['2026-08-17', '2026-11-08']);
    });
  }
});

test('[IB-125] the time-off note speaks of loads only on a page that suggests some', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp' };
  const day = sessionId => ({ sessionId, status: 'completed', exercises: [{ name: 'Weighted pull-ups', kind: 'pullup', actual: { kg: 5, rpe: 8 } }] });
  const note = (last, now, more = {}) => {
    let text;
    onExtendedPlan({ focus: 'hybrid', settings, days: { [last]: day('mon-hangboard-base'), ...more } }, now, root => {
      renderToday(root);
      text = flat(root.querySelector('.gap-note'));
      assertEq(/suggested loads/.test(text), /kg suggested/.test(root.textContent), `${now}: ${text}`);
    });
    return text;
  };
  assertEq(note('2026-05-16', '2026-05-25'), '⏸ 9 days since your last main session — ease back in: start below the suggested loads.', 'a hangboard Monday');
  assertEq(note('2026-05-30', '2026-06-08'), '⏸ 9 days since your last main session — ease back in.', 'the retest Monday');
  assertEq(note('2026-05-16', '2026-05-26'), '⏸ 10 days since your last main session — ease back in.', 'a light Tuesday');
  // A check-in that takes the loads off the page takes the promise with them.
  note('2026-05-16', '2026-05-25', { '2026-05-25': { readiness: { sleep: 1, soreness: 1, fatigue: 1 } } });
});

test('[IB-090] fewer sets for the first week back: offered after two weeks off, ticked, and taken with either answer', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp' };
  const comp = { anchorMode: 'compDate', compDate: '2026-07-26', cycleWeeks: 12, peakType: 'comp' };
  const trained = { '2026-05-16': { sessionId: 'sat-arc', status: 'completed', exercises: [{ name: 'ARC', kind: 'arc', actual: { reps: 20 } }] } };
  const back = (settings, answer, tick, from = '2026-06-01') => {
    let after;
    onExtendedPlan({ focus: 'hybrid', settings, days: trained }, from, (root, id) => {
      renderToday(root);
      const box = root.querySelector('[data-gap-fewer-sets]');
      assertEq([box.checked, box.closest('label').textContent.trim()], [true, 'Fewer sets for the first week back. The loads usually rise a week later then.']);
      if (!tick) box.click();
      root.querySelector(answer).click();
      const { earlyVolumeCuts } = Storage.getActivePlan().settings;
      const pageOn = iso => { openDay(root, iso); return { sets: Program.build(Storage.getActivePlan(), iso, EXT_BM).exercises.map(ex => ex.prescribedSets ?? 0), note: /First week back after a break — fewer sets, same effort\./.test(root.textContent) }; };
      after = { earlyVolumeCuts, now: pageOn(from), later: pageOn(addIsoDays(from, 7)) };
    });
    return after;
  };
  for (const [settingsOf, answer] of [[settings, '[data-gap-extend]'], [settings, '[data-gap-ack]'], [comp, '[data-gap-ack]']]) {
    const cut = back(settingsOf, answer, true), full = back(settingsOf, answer, false);
    assertEq(cut.earlyVolumeCuts, [{ from: '2026-06-01', to: '2026-06-08', afterBreak: true }]);
    assertEq(full.earlyVolumeCuts, []);
    assertEq([cut.now.note, cut.later.note, full.now.note], [true, false, false], answer);
    assert(cut.now.sets.some((n, i) => n < full.now.sets[i]) && cut.now.sets.every((n, i) => n <= full.now.sets[i]), JSON.stringify([cut.now, full.now]));
    assertEq(cut.later.sets, full.later.sets, 'a week later all of them are back');
  }
  // Nine days are no break.
  onExtendedPlan({ focus: 'hybrid', settings, days: trained }, '2026-05-25', root => {
    renderToday(root);
    assertEq([flat(root.querySelector('.gap-note')), root.querySelector('[data-gap-fewer-sets]')], ['⏸ 9 days since your last main session — ease back in: start below the suggested loads.', null]);
  });
});

test('[IB-164] after "Keep original schedule" the time off is still counted from the last session', () => {
  const settings = { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 16, peakType: 'comp' };
  const day = { sessionId: 'sat-arc', status: 'completed', exercises: [{ name: 'ARC', kind: 'arc', actual: { done: true } }] };
  const note = (now, { kept, days = { '2026-06-06': day } } = {}) => {
    let text;
    onExtendedPlan({ focus: 'hybrid', settings: { ...settings, gapAcknowledgedThrough: kept ?? null }, days, createdAt: EXT_START }, now, root => {
      renderToday(root);
      text = flat(root.querySelector('.gap-note')).split(/ — |\. /)[0];
    });
    return text;
  };
  assertEq(note('2026-06-29'), "⏸ It's been 23 days since your last main session (9 main sessions missed)");
  assertEq(note('2026-07-09', { kept: '2026-06-29' }), '⏸ 33 days since your last main session', 'the loads on that page go by those 33 days as well');
  // What a new offer is about is the time since the tap, because the plan has gone on until then.
  assertEq(note('2026-07-13', { kept: '2026-06-29' }), "⏸ It's been 14 days since Mon · 29 Jun (5 main sessions missed)");
  assertEq(note('2026-05-12', { days: {} }), '⏸ No main session logged for 8 days');
});

// What the note on a break says on that day.
const breakNote = (now, days, { settings = {}, plans = [] } = {}) => {
  let text;
  const plan = { focus: 'hybrid', days, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp', ...settings } };
  onExtendedPlan(plan, now, root => {
    for (const other of plans) Storage.addPlan(other);
    renderToday(root);
    text = flat(root.querySelector('.gap-note'));
  });
  return text;
};
const arcDay = { sessionId: 'sat-arc', status: 'completed', exercises: [{ name: 'ARC', kind: 'arc', actual: { done: true } }] };

test('[IB-175] the note on a break says that the loads account for it only where one is lower', () => {
  const now = '2026-06-01', ago = n => addIsoDays(now, -n); // a hangboard Monday in Base, nine days after the last session
  const pulls = (kg, rpe) => ({ sessionId: 'mon-hangboard-base', phase: 'base', status: 'completed', exercises: [
    ...['Fingerboard warm-up', 'Max hangs'].map(name => ({ name, kind: 'other', actual: {} })), { name: 'Weighted pull-ups', kind: 'pullup', actual: { kg, rpe, sets: 5, reps: 5 } }] });
  const advice = days => breakNote(now, { [ago(9)]: arcDay, ...days }).split(' — ')[1];
  for (const [days, isLower, why] of [
    [{ [ago(9)]: pulls(8, 7) }, false, 'nine days cost nothing'],
    [{ [ago(14)]: pulls(8, 7) }, true, 'the step up is held: 8 instead of 10 kg'],
    [{ [ago(14)]: pulls(8, 8.5) }, false, 'no step was due, and 2% less than 8 kg is 8 kg'],
    [{ [ago(28)]: pulls(8, 8.5) }, true, '7.5 instead of 8 kg'],
    [{ [ago(28)]: pulls(-8, 8.5) }, true, 'below zero: more help'],
    [{}, false, 'a start in the middle of the range']
  ]) assertEq(advice(days), isLower ? 'easing back in; suggested loads below account for the time off.' : 'ease back in: start below the suggested loads.', why);
  // With a sore finger a phase starts at the last load, and that one is lower after a break: 11 instead of 12 kg.
  assert(/account for the time off/.test(breakNote('2026-06-15', { '2026-05-18': pulls(12, 8.5), '2026-06-06': arcDay, '2026-06-15': { readiness: { pain: { value: 4 } } } })));
});

test('[IB-175] on the first day back no card asks for more than its suggested load, as the note above it says', () => {
  // Up to ten days off the loads are the usual ones (ADR-0008).
  const hangs = { sessionId: 'mon-hangboard-build', phase: 'build', status: 'completed', exercises: [{ name: 'Max-Weight 10s', kind: 'hangboard', actual: { kg: 11, sets: 2, reps: 4, rpe: 8.5 } }] };
  const cards = daysOff => {
    let got;
    const plan = { focus: 'hybrid', days: { '2026-06-15': hangs }, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp' } };
    onExtendedPlan(plan, addIsoDays('2026-06-15', daysOff), root => {
      renderToday(root);
      const text = [...root.querySelectorAll('.acc[data-ex] .rx-grid')].map(flat).join(' ');
      got = [!!root.querySelector('.gap-note'), /Load\+\d/.test(text), /add 2–5 kg/.test(text), /Loadup to \d/.test(text)];
    });
    return got;
  };
  assertEq(cards(3), [false, true, true, false], 'Thursday of the same week');
  assertEq(cards(7), [false, true, true, false], 'a week later');
  assertEq(cards(10), [true, false, false, true], 'ten days');
  assertEq(cards(14), [true, false, false, true], 'two weeks');
});

test('[IB-175] the note on a break counts from the last session that was done, and a check-in still ends the break', () => {
  const checkIn = { sessionId: 'mon-hangboard-base', status: 'partial', sessionFeel: 3, readiness: { pain: { value: 1 } } };
  const noted = { ...checkIn, exercises: [{ name: 'Weighted pull-ups', kind: 'pullup', actual: {}, notes: 'skipped' }] };
  const days = { '2026-05-23': arcDay, '2026-05-28': checkIn, '2026-06-01': noted, '2026-06-04': checkIn };
  const starts = (now, more) => breakNote(now, days, more).split(/ — |\. /)[0];
  assertEq(starts('2026-06-15'), '⏸ 23 days since your last main session');
  assertEq(starts('2026-06-18'), "⏸ It's been 14 days since Thu · 4 Jun (5 main sessions missed)");
  assertEq(breakNote('2026-06-15', { '2026-06-04': checkIn }).split(' — ')[0], '⏸ No main session logged for 11 days');
});

test('[IB-175] with a second plan the note on a break speaks of the plan it is in', () => {
  const plans = [{ name: 'Lead season' }], starts = (now, days) => breakNote(now, days, { plans }).split(/ — |\. | \(/)[0];
  assertEq(starts('2026-06-01', { '2026-05-23': arcDay }), '⏸ 9 days since your last main session in this plan');
  assertEq(starts('2026-06-08', { '2026-05-23': arcDay }), "⏸ It's been 16 days since your last main session in this plan");
  assertEq(starts('2026-05-14', {}), '⏸ No main session logged in this plan for 10 days');
});

test('[IB-175] the offer to extend names the week the plan goes on in', () => {
  const offer = (now, days, settings) => breakNote(now, days, { settings }).split('. ')[1];
  // Trained to week 3. Answered in week 6, the time given back is only that since the answer.
  assertEq(offer('2026-06-08', { '2026-05-23': arcDay }), 'Extend the plan to go on in week 4, or keep the original schedule');
  assertEq(offer('2026-06-22', { '2026-05-23': arcDay }, { gapAcknowledgedThrough: '2026-06-08' }), 'Extend the plan to go on in week 6, or keep the original schedule');
  assertEq(offer('2026-05-20', {}), 'Extend the plan to go on in week 1, or keep the original schedule');
  // And that is where it goes on.
  onExtendedPlan({ focus: 'hybrid', days: { '2026-05-23': arcDay }, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, gapAcknowledgedThrough: '2026-06-08' } }, '2026-06-22', root => {
    renderToday(root);
    root.querySelector('[data-gap-extend]').click();
    assert(/Week 6/.test(root.querySelector('.eyebrow').textContent), root.querySelector('.eyebrow').textContent);
  });
});

test('[IB-166] "Start New Cycle" with a comp that is less than a cycle away opens today, and nothing was missed before it', () => {
  // [comp, today]: the first Monday was four weeks ago, was yesterday, is today, is to come.
  for (const [comp, now, start] of [['2026-08-09', '2026-06-15', '2026-05-18'], ['2026-09-06', '2026-06-16', '2026-06-15'], ['2026-09-06', '2026-06-15', '2026-06-15'], ['2026-09-20', '2026-06-16', '2026-06-29']]) {
    const plan = { focus: 'hybrid', createdAt: '2026-02-01', days: {}, settings: { anchorMode: 'startDate', startDate: '2026-03-02', cycleWeeks: 12, peakType: 'comp', gapAcknowledgedThrough: null } };
    onExtendedPlan(plan, now, root => {
      renderToday(root);
      root.querySelector('[data-cycle-open]').click();
      root.querySelector('input[name="cycleAnchorMode"][value="compDate"]').click();
      root.querySelector('#newCycleCompDate').value = comp;
      root.querySelector('[data-cycle-start]').click();
      assertEq([Program.effectiveStart(Storage.getActivePlan().settings), sessionStorage.getItem('todaySelectedDate')?.split(' ')[0] ?? now], [start, start > now ? start : now], comp);
    });
    const { settings } = Storage.getActivePlan(), after = days => Replan.detectGap({ ...plan, settings, days: {} }, addIsoDays(now, days));
    assertEq([after(1), after(7)], [null, null], `${comp}: the weeks before it began are no missed ones`);
    if (start < now) assertEq([after(8).gapDays, after(8).missedCount], [8, 3], 'from the day it was started');
  }
});

test('[IB-283] "Start New Cycle" says what the dates mean, as the setup of a plan does: weeks that are over, and the Monday it starts on', () => {
  const plan = { focus: 'hybrid', days: {}, settings: { anchorMode: 'startDate', startDate: '2026-03-02', cycleWeeks: 12, peakType: 'comp' } };
  onExtendedPlan(plan, '2026-06-17', root => { // a Wednesday
    renderToday(root);
    const note = () => root.querySelector('[data-cycle-note]').textContent;
    const pick = (id, iso) => { const input = root.querySelector(id); input.value = iso; input.dispatchEvent(new Event('change', { bubbles: true })); return note(); };
    const mode = value => { root.querySelector(`input[name="cycleAnchorMode"][value="${value}"]`).click(); return note(); };
    root.querySelector('[data-cycle-open]').click();
    assertEq(note(), '', 'the next Monday');
    assertEq([pick('#newCycleStartDate', '2026-06-25'), pick('#newCycleStartDate', '2026-06-15'), pick('#newCycleStartDate', '2026-06-01'), pick('#newCycleStartDate', '')], [
      'Plans start on a Monday, so this one starts on Mon 22 Jun 2026.', '', 'The first 2 weeks are already over: you would start in week 3.', '']);
    assertEq(mode('compDate'), '', 'the comp it proposes is a cycle away');
    assertEq([pick('#newCycleCompDate', '2026-09-06'), pick('#newCycleCompDate', '2026-08-30'), pick('#newCycleCompDate', '2026-07-25'), pick('#newCycleCompDate', '2026-06-13')], [
      '', 'The first week is already over: you would start in week 2.', 'The first 6 weeks are already over: you would start in week 7.', 'These dates are already over.']);
    assertEq(mode('startDate'), '');
  });
});

test('[IB-124] "Start New Cycle" proposes the next Monday, never one that is already over', () => {
  // [comp, today, proposed]. "Tomorrow" was in the week of the comp for the first two, and the plan went back to its Monday.
  for (const [compDate, now, monday] of [['2026-07-24', '2026-07-25', '2026-07-27'], ['2026-07-22', '2026-07-23', '2026-07-27'], ['2026-07-26', '2026-07-27', '2026-07-27'], ['2026-07-26', '2026-07-28', '2026-08-03']]) {
    const plan = { focus: 'hybrid', days: {}, settings: { anchorMode: 'compDate', compDate, startDate: null, cycleWeeks: 12, peakType: 'comp' } };
    onExtendedPlan(plan, now, root => {
      renderToday(root);
      root.querySelector('[data-cycle-open]').click();
      const [start, comp] = ['#newCycleStartDate', '#newCycleCompDate'].map(id => root.querySelector(id).value);
      assertEq([start, comp], [monday, addIsoDays(monday, 83)], `${now}, after a comp on ${compDate}`);
      root.querySelector('[data-cycle-start]').click();
      assertEq(Program.effectiveStart(Storage.getActivePlan().settings), monday);
      assert(/Strength test/.test(root.querySelector('.display-title').textContent), 'and opens with the test');
    });
  }
  // A plan without a comp counts as complete on its last Sunday.
  onExtendedPlan({ focus: 'hybrid', days: {}, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp' } }, '2026-07-26', root => {
    renderToday(root);
    assertEq(root.querySelector('#newCycleStartDate').value, '2026-07-27');
  });
});

test('[IB-284] Profile: new dates for a running plan say which sessions they leave out, and which length keeps its start', () => {
  const comp = { anchorMode: 'compDate', startDate: null, compDate: '2026-07-25' }; // twelve weeks from 4 May
  const form = (plan, todayIso, change) => {
    let hint;
    onExtendedPlan(plan, todayIso, root => {
      renderProfile(root);
      root.querySelector('[data-action="edit"]').click();
      const mode = root.querySelector('input[name="pf-anchor"]:checked').value;
      change({
        weeks: n => { const input = root.querySelector('#pf-cycleWeeks'); input.value = n; input.dispatchEvent(new Event('input', { bubbles: true })); },
        date: iso => {
          const cell = () => root.querySelector(`#pf-${mode}-picker [data-date="${iso}"]`);
          for (let i = 0; i < 12 && !cell(); i++) root.querySelector(`#pf-${mode}-picker [data-dp-nav="1"]`).click();
          cell().click();
        }
      });
      hint = flat(root.querySelector(mode === 'compDate' ? '#pf-comp-hint' : '#pf-start-hint')).split('). ')[1] ?? '';
    });
    return hint;
  };
  const trained = settings => trainedUntil('2026-05-16', { settings }); // the first two weeks: six sessions
  const leavesOut = n => `That leaves out ${n} session${n === 1 ? '' : 's'} you have logged.`;
  for (const [msg, change, expected] of [
    ['nothing changed', () => {}, 'Today is in week 3.'],
    ['the comp is two weeks later', f => f.date('2026-08-08'), `${leavesOut(6)} With 14 weeks the plan keeps its start.`],
    ['and the plan longer', f => { f.date('2026-08-08'); f.weeks(14); }, 'Today is in week 3.'],
    ['one week later', f => f.date('2026-08-01'), `Today is in week 2. ${leavesOut(3)} With 13 weeks the plan keeps its start.`],
    ['one week shorter', f => f.weeks(11), `Today is in week 2. ${leavesOut(3)} With 12 weeks the plan keeps its start.`],
    ['four weeks longer', f => f.weeks(16), 'Today is in week 7. With 12 weeks the plan keeps its start.']
  ]) assertEq(form(trained(comp), '2026-05-19', change), expected, msg);
  assertEq(form(trained({}), '2026-05-19', f => f.date('2026-05-12')), `Today is in week 2. ${leavesOut(3)}`, 'a start date is the start, whatever the length');
  assertEq(form(trained({ compDate: '2026-07-25' }), '2026-05-19', f => f.date('2026-05-12')), `Today is in week 2. ${leavesOut(3)}`, 'also with an old comp date');
  assertEq(form({ focus: 'hybrid', days: {}, settings: comp }, '2026-05-19', f => f.date('2026-08-08')), '', 'nothing trained, nothing left out');
  const once = trainedUntil('2026-05-04', { settings: comp });
  once.days['2026-05-07'] = { readiness: { sleep: 4, soreness: 4, fatigue: 4 } };
  assertEq(form(once, '2026-05-19', f => f.date('2026-08-01')), `Today is in week 2. ${leavesOut(1)} With 13 weeks the plan keeps its start.`, 'a check-in is no session');
  assertEq(form(trained({}), '2026-08-05', f => f.date('2026-08-10')), '', 'the plan is over, and this is the next one');
});

test('[IB-097] Profile: a changed start date is the date the plan starts, and other edits leave an extension alone', () => {
  const extensions = [{ from: '2026-06-15', days: 14 }];
  const plan = { focus: 'hybrid', days: {}, settings: { anchorMode: 'startDate', startDate: EXT_START, cycleWeeks: 12, peakType: 'comp', scheduleShiftDays: 7, extensions } };
  const edit = change => onExtendedPlan(plan, '2026-06-20', (root, id) => {
    renderProfile(root);
    root.querySelector(`[data-action="edit"][data-pid="${id}"]`).click();
    assertEq(flat(root.querySelector('#pf-start-hint')), 'Cycle: 11 May → 16 Aug 2026 (12 wk + 2 missed). Today is in week 4.', 'the form shows the dates the plan has');
    change(root);
    root.querySelector('#pf-save').click();
  });
  edit(root => {
    root.querySelector('#pf-name').value = 'Spring';
    const shaded = () => [...root.querySelectorAll('#pf-startDate-picker .dp-in-band')].map(cell => cell.dataset.date);
    assertEq(shaded()[0], '2026-05-11', 'the calendar shades the days of the plan');
    for (let i = 0; i < 3; i++) root.querySelector('#pf-startDate-picker [data-dp-nav="1"]').click();
    assertEq(shaded().at(-1), '2026-08-16', 'up to its last day');
  });
  let { name, settings } = Storage.getActivePlan();
  assertEq([name, settings.startDate, settings.scheduleShiftDays, settings.extensions], ['Spring', EXT_START, 7, extensions]);
  edit(root => {
    root.querySelector('#pf-startDate-picker [data-date="2026-05-20"]').click(); // a Wednesday
    assertEq(flat(root.querySelector('#pf-start-hint')), 'Cycle: 18 May → 9 Aug 2026 (12 wk). Today is in week 5.');
  });
  settings = Storage.getActivePlan().settings;
  assertEq([Program.effectiveStart(settings), Program.effectiveEnd(settings)], ['2026-05-18', '2026-08-09']);
});
