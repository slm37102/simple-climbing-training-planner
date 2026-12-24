// Syncing between devices (js/sync.js and the merge in js/storage.js; ADR-0029). Firebase is
// the stand-in from tests/fakes/firebase.js. "The phone" is this page, and other devices are
// what they leave on the server.
import { test, assert, assertEq, resetStorage, stubConfirm, withToday } from '../harness.js';
import { Storage, mergeState } from '../../js/storage.js';
import { renderToday } from '../../js/views/today.js';
import { hasEntry, wasTakenBack } from '../../js/exercise-inputs.js';
import { server } from '../fakes/firebase.js';

const KEY = 'climb-planner:state';
const SPEED = 50; // the timers below run this much faster
const realTimeout = window.setTimeout;
const sleep = ms => new Promise(done => realTimeout(done, ms));
let copies = 0;

// Starts the real js/sync.js as it starts with the app. Each test gets a module of its own.
async function phone({ uid = 'me', speed = SPEED, prepare }, fn) {
  resetStorage();
  server.reset();
  server.signIn(uid);
  prepare?.();
  window.setTimeout = (f, ms = 0, ...args) => realTimeout(f, ms / speed, ...args);
  const { Sync } = await import(`../../js/sync.js?copy=${++copies}`);
  const it = {
    Sync, status: '', statuses: [], redraws: 0,
    async until(what, why) {
      for (const end = Date.now() + 10000; Date.now() < end; await sleep(5)) if (what()) return;
      throw new Error(`waited for: ${why || what} — status "${it.status}", server ${JSON.stringify(serverDays())}`);
    },
    synced: () => it.until(() => /^synced/.test(it.status), 'synced'),
    offline: () => it.until(() => /^offline/.test(it.status), 'offline'),
    start: () => Sync.init({ onStatus: s => { if (s !== it.status) it.statuses.push(it.status = s); }, onRemoteUpdate: () => { it.redraws++; } })
  };
  try { it.start = await it.start(); await fn(it); } finally {
    await server.signIn(null); // or this module would wake up again in a later test
    Sync.setLocalOnly(true);
    window.setTimeout = realTimeout;
    resetStorage();
  }
}

// What Storage makes of some actions, as another device would have it in its own memory.
// Leaves the phone's state as it was.
function elsewhere(state, act) {
  const [mine, choice] = [KEY, 'climb-planner:localOnly'].map(k => localStorage.getItem(k));
  if (state) localStorage.setItem(KEY, JSON.stringify(state)); else localStorage.removeItem(KEY);
  Storage.init();
  act();
  const theirs = JSON.parse(localStorage.getItem(KEY));
  localStorage.setItem(KEY, mine);
  if (choice == null) localStorage.removeItem('climb-planner:localOnly'); else localStorage.setItem('climb-planner:localOnly', choice);
  Storage.init();
  return theirs;
}
const daysOf = state => state && Object.values(state.plans).flatMap(p => Object.entries(p.days).map(([iso, d]) => `${iso} ${d.sessionNotes ?? ''}`.trim())).sort();
const plansOf = state => state && Object.values(state.plans).map(p => `${p.name}${p.archived ? ' (archived)' : ''}${p.id === state.activePlanId ? ' *' : ''}`).sort();
const serverDays = () => daysOf(server.read('me'));
const log = (iso, sessionNotes) => Storage.setDay(iso, { status: 'completed', sessionNotes });
const laptopSaves = act => server.write('me', elsewhere(server.read('me'), act));

test('[IB-106] starting without a connection does not write over the synced copy', async () => {
  await phone({
    prepare() {
      log('2026-12-14', 'phone');
      server.write('me', Storage.raw());
      laptopSaves(() => log('2026-12-17', 'laptop'));
      server.line(false);
    }
  }, async it => {
    await it.offline();
    server.line(true);
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 phone', '2026-12-17 laptop'], 'the laptop\'s session is still there');
    assertEq(daysOf(Storage.raw()), serverDays(), 'and the phone has it too');
    assertEq(it.redraws, 1, 'and shows it');
  });
});

test('[IB-106] a session logged without signal goes up at the next start, without another edit', async () => {
  await phone({
    prepare() { log('2026-12-14', 'monday'); server.write('me', Storage.raw()); log('2026-12-17', 'gym basement'); }
  }, async it => {
    await it.until(() => serverDays().length === 2, 'both days on the server');
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 monday', '2026-12-17 gym basement']);
  });
});

test('[IB-106] the line goes while the app is open: what was logged goes up when it is back, beside what another device saved', async () => {
  await phone({}, async it => {
    await it.synced();
    log('2026-12-14', 'phone 1');
    assertEq(it.status, 'saving…');
    await it.synced();
    server.line(false);
    await it.offline();
    assertEq(it.status, 'offline');
    log('2026-12-17', 'phone 2');
    assertEq(it.status, 'offline — not synced yet');
    laptopSaves(() => log('2026-12-19', 'laptop'));
    await sleep(60); // the save delay, several times over
    assertEq([it.status, serverDays()], ['offline — not synced yet', ['2026-12-14 phone 1', '2026-12-19 laptop']]);
    server.line(true);
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 phone 1', '2026-12-17 phone 2', '2026-12-19 laptop']);
    assertEq(daysOf(Storage.raw()), serverDays());
  });
});

test('[IB-106] another device saves in the middle of an upload: both stay', async () => {
  await phone({}, async it => {
    await it.synced();
    server.onRead = () => laptopSaves(() => log('2026-12-19', 'laptop'));
    log('2026-12-17', 'phone');
    await it.until(() => serverDays().length === 2);
    await it.synced();
    assertEq(serverDays(), ['2026-12-17 phone', '2026-12-19 laptop']);
    assertEq(daysOf(Storage.raw()), serverDays());
  });
});

test('[IB-106] when everything is synced, nothing more is written', async () => {
  await phone({ prepare() { log('2026-12-14', 'x'); } }, async it => {
    await it.synced();
    const before = server.transactions;
    server.line(false); await it.offline();
    server.line(true); await it.synced();
    server.write('me', server.read('me')); // another device writes the same again
    await sleep(60);
    assertEq([server.transactions, it.redraws, /^synced/.test(it.status)], [before, 0, true]);
  });
});

test('[IB-106] the app opens where Firebase cannot be loaded: sync starts once there is a connection', async () => {
  await phone({ prepare() { server.libraryDown = true; } }, async it => {
    assertEq([it.status, it.start.needsAuthGate], ['offline', false]);
    log('2026-12-14', 'gym');
    server.libraryDown = false;
    window.dispatchEvent(new Event('online'));
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 gym']);
  });
});

test('[IB-106] a failed upload is tried again, and the status says so', async () => {
  await phone({}, async it => {
    await it.synced();
    server.failing = 2;
    it.statuses.length = 0;
    log('2026-12-14', 'x');
    await it.synced();
    assertEq(it.statuses.filter(s => !/^synced/.test(s)), ['saving…', 'save failed — retrying (1/5)…', 'save failed — retrying (2/5)…']);
    assertEq(serverDays(), ['2026-12-14 x']);
    // It gives up after the fifth, until the next edit or the next time the app is opened.
    server.failing = 6;
    log('2026-12-17', 'y');
    await it.until(() => it.status === 'save failed — will retry on your next change');
    document.dispatchEvent(new Event('visibilitychange'));
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 x', '2026-12-17 y']);
  });
});

test('[IB-106] the server ends the subscription: coming back to the app starts it again', async () => {
  await phone({}, async it => {
    await it.synced();
    server.stopListeners();
    assertEq(it.status, 'error');
    log('2026-12-14', 'x');
    document.dispatchEvent(new Event('visibilitychange'));
    await it.until(() => serverDays()?.length === 1);
    await it.synced();
  });
});

test('[IB-106] going to the background saves at once', async () => {
  await phone({ speed: 1 }, async it => {
    await it.synced();
    log('2026-12-14', 'last set, phone in the pocket');
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    try { document.dispatchEvent(new Event('visibilitychange')); } finally { delete document.hidden; }
    await sleep(100);
    assertEq(serverDays(), ['2026-12-14 last set, phone in the pocket']);
  });
});

test('[IB-106] a value of undefined does not stop the upload', async () => {
  await phone({}, async it => {
    await it.synced();
    Storage.setDay('2026-12-14', { status: 'completed', sessionNotes: 'x', recovery: undefined });
    await it.until(() => serverDays()?.length === 1);
    assertEq(serverDays(), ['2026-12-14 x']);
  });
});

test('[IB-106] a synced copy that cannot be read is left alone', async () => {
  const broken = { version: 6, activePlanId: 'x', plans: { x: null } };
  await phone({ prepare() { log('2026-12-14', 'x'); server.write('me', broken); } }, async it => {
    await it.until(() => it.status === 'error');
    log('2026-12-17', 'y');
    await it.until(() => /^save failed/.test(it.status));
    assertEq(server.read('me'), broken);
    assertEq(daysOf(Storage.raw()), ['2026-12-14 x', '2026-12-17 y'], 'and the phone goes on by itself');
  });
});

test('[IB-106] "Reset this device" does not empty the synced copy', async () => {
  await phone({ prepare() { Storage.updatePlan(Storage.activeId(), { name: 'Mine' }); log('2026-12-14', 'x'); } }, async it => {
    await it.synced();
    Storage.reset();
    await it.until(() => it.redraws === 1);
    await it.synced();
    assertEq([plansOf(server.read('me')), serverDays()], [['Mine *'], ['2026-12-14 x']]);
    assertEq(plansOf(Storage.raw()), ['Mine *'], 'and the data comes back, without the empty plan');
  });
});

test('[IB-106] an imported backup wins over the synced copy where both have something, and the rest of that stays', async () => {
  await phone({ prepare() { Storage.updatePlan(Storage.activeId(), { name: 'As it was' }); log('2026-12-14', 'as it was'); Storage.setGlobalBenchmarks({ maxHang20mm: 10 }); } }, async it => {
    await it.synced();
    const backup = Storage.exportJson();
    await sleep(2); // a later date than the backup's
    Storage.updatePlan(Storage.activeId(), { name: 'Messed up' });
    log('2026-12-14', 'messed up');
    log('2026-12-17', 'logged since');
    Storage.setGlobalBenchmarks({ maxHang20mm: 99 });
    Storage.addPlan({ name: 'New since' });
    await it.synced();
    await sleep(2);
    Storage.importJson(backup);
    await it.until(() => it.redraws === 1);
    await it.synced();
    for (const state of [server.read('me'), Storage.raw()]) {
      assertEq(daysOf(state), ['2026-12-14 as it was', '2026-12-17 logged since']);
      assertEq([plansOf(state), state.globalBenchmarks.maxHang20mm], [['As it was *', 'New since'], 10]);
    }
  });
});

test('[IB-107] a new name, focus or archived plan reaches the other device, and so does the plan in use', async () => {
  await phone({
    prepare() {
      Storage.updatePlan(Storage.activeId(), { name: 'Old', focus: 'boulder' });
      Storage.addPlan({ name: 'Second' });
      server.write('me', Storage.raw());
    }
  }, async it => {
    await it.synced();
    const [first, second] = ['Old', 'Second'].map(name => Storage.listPlans().find(p => p.name === name).id);
    laptopSaves(() => { Storage.updatePlan(first, { name: 'New', focus: 'sport' }); Storage.archivePlan(first); Storage.setActivePlan(second); });
    await it.until(() => it.redraws === 1);
    assertEq(plansOf(Storage.raw()), ['New (archived)', 'Second *']);
    assertEq(Storage.getPlan(first).focus, 'sport');
    // Logging on the phone since then does not bring the old name back.
    log('2026-12-14', 'x');
    await it.synced();
    assertEq(plansOf(server.read('me')), ['New (archived)', 'Second *']);
    // Switching here holds as well. The server's older choice used to win.
    Storage.setActivePlan(first);
    await it.synced();
    assertEq([plansOf(Storage.raw()), plansOf(server.read('me'))], [['New *', 'Second'], ['New *', 'Second']]);
  });
});

test('[IB-107] a deleted plan stays deleted', async () => {
  await phone({
    prepare() { Storage.updatePlan(Storage.activeId(), { name: 'Keep' }); Storage.addPlan({ name: 'Gone' }); server.write('me', Storage.raw()); }
  }, async it => {
    await it.synced();
    const gone = Storage.listPlans().find(p => p.name === 'Gone').id, laptop = server.read('me');
    Storage.deletePlan(gone);
    await it.synced();
    assertEq(plansOf(server.read('me')), ['Keep *']);
    // A laptop with the old app writes its whole state over it, and with that the plan.
    delete laptop.deletedPlans;
    server.write('me', laptop);
    await it.until(() => plansOf(server.read('me')).length === 1, 'deleted again');
    assertEq(plansOf(Storage.raw()), ['Keep *']);
  });
});

test('[IB-108] "Local only" stops at once, and only on this device', async () => {
  await phone({ prepare() { log('2026-12-14', 'shared'); } }, async it => {
    await it.synced();
    it.Sync.setLocalOnly(true);
    assertEq(it.status, 'local-only');
    log('2026-12-17', 'private');
    server.line(false); server.line(true);
    await sleep(60);
    assertEq([serverDays(), it.status], [['2026-12-14 shared'], 'local-only']);
    assert(!JSON.stringify(server.read('me')).includes('localOnly'), 'nothing for the other device to pick up');
    // And back.
    it.Sync.setLocalOnly(false);
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 shared', '2026-12-17 private']);
  });
});

test('[IB-108] the choice made in an older version is kept once, and not taken from a synced plan later', () => {
  const stored = settings => { const s = JSON.parse(localStorage.getItem(KEY)); Object.assign(s.plans[s.activePlanId].settings, settings); localStorage.setItem(KEY, JSON.stringify(s)); };
  for (const localOnly of [true, false]) {
    resetStorage();
    stored({ localOnly });
    Storage.init();
    assertEq(Storage.localOnly(), localOnly);
    stored({ localOnly: !localOnly });
    Storage.init();
    assertEq(Storage.localOnly(), localOnly, 'from now on it is this device\'s own');
  }
  resetStorage();
});

test('[IB-108] signing in on a new device brings the synced plans, without an empty "Plan 1"', async () => {
  const cloud = elsewhere(null, () => { Storage.updatePlan(Storage.activeId(), { name: 'Mine' }); log('2026-12-14', 'x'); });
  await phone({ uid: null, prepare() { server.write('me', cloud); } }, async it => {
    assertEq([it.status, it.start.needsAuthGate], ['signed-out', true]);
    await it.Sync.signIn();
    assertEq(plansOf(Storage.raw()), ['Mine *'], 'there as soon as the sign-in is done');
    assertEq(it.Sync.user()?.uid, 'me');
    await it.synced();
    assertEq(plansOf(server.read('me')), ['Mine *']);
  });
});

test('[IB-108] signing in from "Local only" starts the sync without a restart', async () => {
  const cloud = elsewhere(null, () => { Storage.updatePlan(Storage.activeId(), { name: 'Mine' }); log('2026-12-14', 'cloud'); });
  await phone({ uid: null, prepare() { server.write('me', cloud); Storage.setLocalOnly(true); log('2026-12-17', 'here'); } }, async it => {
    assertEq([it.status, it.start.needsAuthGate], ['local-only', false]);
    await it.Sync.signIn();
    assertEq(it.Sync.user()?.uid, 'me');
    await it.synced();
    assertEq([serverDays(), Storage.localOnly()], [['2026-12-14 cloud', '2026-12-17 here'], false]);
    await it.Sync.signOut();
    assertEq([it.status, it.Sync.user()], ['signed-out', null]);
    log('2026-12-19', 'signed out');
    await sleep(60);
    assertEq(serverDays().length, 2);
  });
});

test('[IB-106] another account: nothing of the first one gets into it, not even from an upload that is under way', async () => {
  await phone({ prepare() { log('2026-12-14', 'mine'); } }, async it => {
    await it.synced();
    const theirs = elsewhere(null, () => { Storage.updatePlan(Storage.activeId(), { name: 'Theirs' }); log('2026-12-15', 'theirs'); });
    server.write('you', theirs);
    let c = stubConfirm(false);
    try {
      await server.signIn('you');
      assertEq([c.asked.length, it.status, daysOf(Storage.raw())], [1, 'signed-out', ['2026-12-14 mine']], 'Cancel keeps the data and stays signed out');
    } finally { c.restore(); }
    await server.signIn('me');
    await it.synced();
    c = stubConfirm(true);
    try {
      server.onRead = () => server.signIn('you');
      log('2026-12-17', 'mine too');
      await it.until(() => daysOf(Storage.raw()).includes('2026-12-15 theirs'));
      await it.synced();
      await sleep(60);
      assertEq([daysOf(server.read('you')), daysOf(Storage.raw())], [['2026-12-15 theirs'], ['2026-12-15 theirs']]);
      assertEq(serverDays(), ['2026-12-14 mine']);
    } finally { c.restore(); }
  });
});

// ── One day, two devices ──
// Thursday 10 December 2026, week 2. Every device has its own copy and is used on the real
// Today page, at the given time. Then they sync, in either order.
const THU = '2026-12-10';
const clone = state => JSON.parse(JSON.stringify(state));
const base = () => withToday('2026-11-30', () => elsewhere(null, () => Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-11-30', anchorMode: 'startDate' })));
const page = {
  set: (sel, value) => root => { const el = root.querySelector(sel); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); },
  tap: sel => root => root.querySelector(sel).click()
};
const useOn = (iso, state, time, ...acts) => withToday(iso, () => elsewhere(state, () => {
  const root = document.body.appendChild(document.createElement('div'));
  try { renderToday(root); for (const act of acts) act(root); } finally { root.remove(); }
}), time);
const use = (...args) => useOn(THU, ...args);
const onlyPlan = state => Object.values(state.plans)[0];
// Whoever syncs first: `what` must read the same on both.
function both(a, b, what) {
  const [one, two] = [[a, b], [b, a]].map(([mine, theirs]) => { const all = clone(mine); mergeState(all, clone(theirs)); return all; });
  assertEq(what(one), what(two), 'the same on both');
  return one;
}
const synced = (a, b) => onlyPlan(both(a, b, state => seen(onlyPlan(state).days[THU]))).days[THU];
const seen = day => ({
  status: day.status, feel: day.sessionFeel, note: day.sessionNotes, sleep: day.readiness?.sleep, soreness: day.readiness?.soreness, pain: day.readiness?.pain?.value,
  warmup: Object.keys(day.warmup || {}).filter(i => day.warmup[i]).join(), results: day.exercises.map(ex => [ex.actual.rpe, ex.actual.reps, ex.notes].filter(v => v != null).join(' ')).join('|').replace(/\|+$/, '')
});

// What the page shows for each exercise: its name and the effort logged for it.
const shown = state => {
  let list;
  use(state, '22:00', root => { list = [...root.querySelectorAll('[data-ex]')].map((el, i) => `${el.querySelector('.acc-title').textContent.trim()} ${root.querySelector(`#ex-${i}-rpe`)?.value || '–'}`); });
  return list;
};

test('[IB-106] logged at the gym without signal, then a check-in and a note at home on the laptop: the day has all of it', () => {
  const start = base();
  const phone = use(start, '18:00', page.set('#ex-0-rpe', '8'), page.set('#ex-0-reps', '3'), page.set('#ex-1-rpe', '7'),
    page.tap('[data-pill="sessionFeel"][data-val="4"]'), page.tap('#markCompleted'));
  const laptop = use(start, '21:00', page.tap('[data-pill="sleep"][data-val="2"]'), page.set('#sessionNotes', 'tired after'));
  assertEq(seen(synced(phone, laptop)), { status: 'completed', feel: 4, note: 'tired after', sleep: 2, warmup: '', results: '8 3|7' });
});

test('[IB-106] the laptop has the first results, the phone logs the rest without signal, then a tap on the laptop: the rest stays', () => {
  const start = use(base(), '17:00', page.set('#ex-0-rpe', '8'));
  const phone = use(start, '18:00', page.set('#ex-0-rpe', '9'), page.set('#ex-1-rpe', '7'), page.set('#sessionNotes', 'good'));
  const laptop = use(start, '21:00', page.tap('[data-pill="sleep"][data-val="3"]'), page.tap('input[data-warmup="0"]'));
  assertEq(seen(synced(phone, laptop)), { status: 'partial', feel: 3, note: 'good', sleep: 3, warmup: '0', results: '9|7' });
});

test('[IB-106] a pain number on one device and the sleep on the other: the check-in has both', () => {
  const start = base();
  const phone = use(start, '08:00', page.tap('[data-pain-pill][data-val="6"]'), page.tap('[data-pill="soreness"][data-val="2"]'));
  const laptop = use(start, '09:00', page.tap('[data-pill="sleep"][data-val="4"]'));
  const day = synced(phone, laptop);
  assertEq([day.readiness.pain.value, day.readiness.soreness, day.readiness.sleep], [6, 2, 4]);
});

test('[IB-106] what was taken back stays away, and is not filled in again from the older copy', () => {
  const start = use(base(), '17:00', page.set('#sessionNotes', 'wrong day'), page.set('textarea[data-ex-notes="0"]', 'wrong too'), page.set('#ex-0-rpe', '8'));
  const laptop = use(start, '18:00', page.set('#sessionNotes', ''), page.set('textarea[data-ex-notes="0"]', ''));
  const day = synced(start, laptop);
  assertEq([day.sessionNotes, day.exercises[0].notes, day.exercises[0].actual.rpe], [null, null, 8]);
  const again = use(laptop, '19:00', page.tap('[data-pill="sleep"][data-val="4"]'));
  assertEq(synced(start, again).sessionNotes, null, 'nor after another entry');
});

test('[IB-106] a day whose only entry was taken back is not turned back into the day it was, by the copy that still has it', () => {
  const start = base(), title = state => { let t; use(state, '22:00', root => { t = root.querySelector('.display-title').textContent; }); return t; };
  // Tuesday's drill, a note on the climbing, and a "Done" before the belayer turned up.
  const note = text => page.set('textarea[data-ex-notes="1"]', text);
  const written = use(start, '17:00', note('sore'));
  assertEq(synced(written, use(written, '18:00', note(''))).exercises[1].notes, null, 'a note');
  const TUE = '2026-12-08', drill = root => root.querySelector('[data-drill-pill="flagging"]:not([data-drill-slug="warmup"])').click();
  const chosen = useOn(TUE, start, '17:00', drill), unchosen = useOn(TUE, chosen, '18:00', drill);
  const skill = state => onlyPlan(state).days[TUE].exercises.find(ex => ex.kind === 'skill').actual;
  assertEq([skill(chosen).drill, skill(both(chosen, unchosen, skill))], ['flagging', { drill: null, done: false }], 'a drill');
  const no = page.tap('[data-belayer="no"]'), answered = use(use(written, '18:00', note('')), '19:00', no);
  assert(title(answered) !== title(written), 'fixture: the answer can be given again');
  assertEq(title(both(written, answered, title)), title(answered), 'and the answer given after that stays');
  // What another device logged in the meantime is no reason to lose it.
  const elsewhereLogged = use(start, '17:30', page.set('#ex-1-rpe', '7'));
  assertEq(synced(elsewhereLogged, use(written, '18:00', note(''))).exercises[1].actual.rpe, 7);
});

test('[IB-106] what was taken back stays away with three devices, also when the third has another session that day', () => {
  const start = base(), note = text => page.set('textarea[data-ex-notes="1"]', text);
  const written = use(start, '17:00', note('sore')), takenBack = use(written, '18:00', note(''));
  // The third device has seen neither. It hears of the correction first, and of the note itself after that.
  for (const acts of [[page.set('#ex-0-rpe', '8')], [page.tap('[data-belayer="no"]'), page.set('#ex-1-rpe', '7')]]) {
    const third = use(start, '19:00');
    const logged = acts.reduce((state, act, i) => use(state, `19:0${i}`, act), third);
    const day = synced(written, both(logged, takenBack, shown));
    assertEq(day.exercises.map(ex => ex.notes).filter(Boolean), [], `${acts.length} entries on the third device`);
  }
});

test('[IB-106] of two results for the same exercise the newer one counts, whichever device has the session', () => {
  const start = use(base(), '17:00', page.set('#ex-0-rpe', '8')), rpe = (...devices) => synced(...devices).exercises.map(ex => ex.actual.rpe).filter(v => v != null);
  // The laptop corrects the hang without having heard of the climbing, which keeps the session.
  const climbed = use(start, '18:00', page.set('#ex-1-rpe', '7'));
  assertEq(rpe(climbed, use(start, '19:00', page.set('#ex-0-rpe', '9'))), [9, 7]);
  // The answer about the belayer is later than the correction, but it is no result.
  const corrected = use(start, '18:00', page.set('#ex-0-rpe', '9')), answered = use(start, '19:00', page.tap('[data-belayer="no"]'));
  assertEq(rpe(corrected, answered), [9]);
  assertEq(shown(both(corrected, answered, shown))[1], shown(answered)[1], 'and the answer counts');
});

test('[IB-106] the two devices show another session that day: the newer one stays, and the results of both', () => {
  const day = (time, sessionId, exercises) => withToday(THU, () => elsewhere(plan, () => Storage.setDay(THU, { exercises }, { sessionId, status: 'partial' })), time);
  const ex = (name, actual, notes) => ({ name, kind: 'x', actual, ...(notes && { notes }) });
  const plan = base();
  const bouldering = day('18:00', 'limit', [ex('Hangs', { rpe: 8 }), ex('Limit', { rpe: 9 }), ex('Core', {})]);
  const lead = day('19:00', 'lead', [ex('Hangs', { reps: 5 }), ex('Routes', { rpe: 7 }, 'pumped')]);
  const both = synced(bouldering, lead);
  assertEq([both.sessionId, both.exercises], ['lead', [ex('Hangs', { reps: 5, rpe: 8 }), ex('Routes', { rpe: 7 }, 'pumped'), ex('Limit', { rpe: 9 })]]);
});

test('[IB-106] "Belayer today?" goes with the session that was trained, not with a later or earlier answer elsewhere', () => {
  // Without an answer it is a lead week.
  const start = base(), no = page.tap('[data-belayer="no"]');
  const phone = use(start, '18:00', page.set('#ex-0-rpe', '8'), page.set('#ex-1-rpe', '7'));
  const trained = shown(phone);
  assert(/ 8$/.test(trained[0]) && / 7$/.test(trained[1]), `fixture: ${trained}`);
  for (const time of ['08:00', '21:00']) {
    const laptop = use(start, time, no);
    assert(shown(laptop)[1] !== shown(start)[1], 'fixture: the answer changes the session');
    assertEq(shown(both(phone, laptop, shown)), trained, `answered at ${time} on a laptop that had not heard of the session`);
  }
  const completed = use(start, '18:00', page.tap('#markCompleted'));
  assertEq(shown(both(completed, use(start, '08:00', no), shown)), shown(completed), 'marked as completed, without numbers');
  const takenBack = use(completed, '19:00', page.tap('#markMissed'), no);
  assert(shown(takenBack)[1] !== shown(completed)[1], 'fixture: the answer can be given again');
  assertEq(shown(both(completed, takenBack, shown)), shown(takenBack), 'no longer completed, and answered after that');
  // Until then it is the last answer that counts, on every device. The hangs come first in both sessions.
  const hangs = use(start, '10:00', page.set('#ex-0-rpe', '8')), laptop = use(hangs, '12:00', no);
  assertEq(shown(both(hangs, laptop, shown)), shown(laptop), 'only the hangs were done');
  assert(/ 8$/.test(shown(laptop)[0]), `the hangs keep their effort: ${shown(laptop)}`);
  assertEq(shown(both(hangs, use(start, '12:00', no), shown)), shown(laptop), 'only the hangs were done, and the laptop had not heard of them');
  assertEq(shown(both(use(start, '09:00', page.tap('[data-pill="sleep"][data-val="4"]')), laptop, shown)), shown(laptop), 'only a check-in');
});

test('[IB-106] "Keep today\'s session" on the laptop says nothing about the rest of the day', () => {
  const start = use(base(), '08:00', ...['sleep', 'soreness', 'fatigue'].map(key => page.tap(`[data-pill="${key}"][data-val="1"]`)));
  const phone = use(start, '18:00', page.set('#ex-0-rpe', '8'), page.tap('#markCompleted'));
  const laptop = use(start, '19:00', page.tap('[data-readiness-swap-decline]'));
  const day = synced(phone, laptop);
  assertEq([day.status, day.exercises[0].actual.rpe, day.declinedReadinessSwap], ['completed', 8, true]);
});

const at = (state, time, act) => withToday(THU, () => elsewhere(state, act), time);

test('[IB-106] a finger-tweak return started without signal is not ended by a new bodyweight on the other device', () => {
  const start = base();
  const phone = at(start, '18:00', () => Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: THU, ceilingPct: 30 } }));
  // The form in Profile saves all of its fields.
  const laptop = at(start, '19:00', () => Storage.setGlobalBenchmarks({ bodyweight: 71, maxHang20mm: null, pullup1RM: null, dominantStyle: 'crimp' }));
  const { globalBenchmarks } = both(phone, laptop, state => [state.globalBenchmarks.bodyweight, state.globalBenchmarks.fingerTweak]);
  assertEq([globalBenchmarks.bodyweight, globalBenchmarks.fingerTweak], [71, { armedAt: THU, ceilingPct: 30 }]);
});

test('[IB-106] on a rest day during that return, a pain number does not bring back a tick that was taken away', () => {
  const FRI = '2026-12-11', tick = on => root => { const box = root.querySelector('[data-rest-check="0"]'); box.checked = on; box.dispatchEvent(new Event('change', { bubbles: true })); };
  const start = useOn(FRI, at(base(), '10:00', () => Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: THU, ceilingPct: 30 } })), '08:00', tick(true));
  const phone = useOn(FRI, start, '18:00', tick(false));
  const laptop = useOn(FRI, start, '19:00', page.tap('[data-pain-pill][data-val="2"]'));
  const day = state => { const { recovery, readiness, status, sessionId } = onlyPlan(state).days[FRI]; return [recovery, readiness?.pain?.value, status, sessionId]; };
  assertEq(day(both(phone, laptop, day)), [{ 0: false }, 2, 'rest', 'rest']);
});

test('[IB-106] the dates of the plan stay together, and saving the form without a change is no change', () => {
  const start = base();
  const set = (time, patch) => at(start, time, () => Storage.setPlanSettings(Storage.activeId(), patch));
  const extended = set('18:00', { scheduleShiftDays: 7, extensions: [{ from: '2026-12-07', days: 7 }], gapAcknowledgedThrough: THU });
  const form = { startDate: '2026-11-30', anchorMode: 'startDate', compDate: null, cycleWeeks: 12, scheduleShiftDays: 0, extensions: [] };
  const dates = state => { const { startDate, cycleWeeks, scheduleShiftDays, extensions } = onlyPlan(state).settings; return [startDate, cycleWeeks, scheduleShiftDays, extensions.length]; };
  assertEq(dates(both(extended, set('19:00', form), dates)), ['2026-11-30', 12, 7, 1], 'the plan was extended on the phone, and the form was saved as it was');
  assertEq(dates(both(extended, set('19:00', { ...form, startDate: '2026-12-14' }), dates)), ['2026-12-14', 12, 0, 0], 'a new start date goes with its own extensions, not with those of the old one');
});

test('[IB-106] the same answer on two devices counts from the later one', () => {
  const start = base(), says = (time, status) => at(start, time, () => Storage.setDay(THU, { status }));
  const phone = says('10:00', 'completed'), laptop = says('12:00', 'completed'), tablet = says('11:00', 'missed');
  // Also when something else on the phone is newer still.
  for (const own of [phone, at(phone, '13:00', () => Storage.setDay(THU, { sessionNotes: 'good' }))]) {
    mergeState(own, clone(laptop));
    mergeState(own, clone(tablet));
    assertEq(onlyPlan(own).days[THU].status, 'completed');
  }
});

test('[IB-107] the plan in use was deleted on the other device: the one in use there takes over', () => {
  const state = (activePlanId, activePlanAt, ids, deletedPlans = {}) => {
    const s = base(), plan = onlyPlan(s);
    return { ...s, activePlanId, activePlanAt, deletedPlans, plans: Object.fromEntries(ids.map(id => [id, { ...clone(plan), id, name: id }])) };
  };
  const phone = state('c', '2026-12-10T10:00:00.000Z', ['a', 'b', 'c']);
  const laptop = state('b', '2026-12-01T10:00:00.000Z', ['a', 'b'], { c: '2026-12-10T12:00:00.000Z' });
  assertEq(both(phone, laptop, plansOf).activePlanId, 'b');
});

test('[IB-106] days saved by an older version, which has one date for the whole day', () => {
  // That version stored every part with any tap, also what nobody had chosen.
  const old = (time, day) => {
    const state = base();
    Object.values(state.plans)[0].days[THU] = { sessionId: 's', status: 'partial', sessionFeel: 3, sessionNotes: '', ...day, updatedAt: new Date(`2026-12-10T${time}`).toISOString() };
    return state;
  };
  const hangs = (actual, notes = '') => [{ name: 'Hangs', actual, notes }];
  const phone = old('10:00', { status: 'completed', sessionFeel: 4, sessionNotes: 'good', exercises: hangs({ rpe: 8 }, 'left hand') });
  const laptop = old('13:00', { readiness: { sleep: 2 }, exercises: hangs({}) });
  laptop.plans = { [Object.keys(phone.plans)[0]]: Object.values(laptop.plans)[0] };
  assertEq(seen(synced(phone, laptop)), { status: 'completed', feel: 4, note: 'good', sleep: 2, warmup: '', results: '8 left hand' });
  // And it leaves the dates of the parts as they are when it changes a day that has some.
  const now = use(base(), '18:00', page.set('#ex-0-rpe', '8'), page.set('#sessionNotes', 'new'));
  const later = clone(now), day = Object.values(later.plans)[0].days[THU];
  Object.assign(day, { sessionNotes: 'changed in the old version', updatedAt: new Date('2026-12-10T23:00').toISOString() });
  assertEq(synced(now, later).sessionNotes, 'changed in the old version');
});

test('[IB-106] a clock that was wrong for a while does not make later entries look old', () => {
  const act = (state, iso, fn) => withToday(iso, () => elsewhere(state, fn));
  const ahead = act(base(), '2027-03-01', () => {
    Storage.setDay(THU, { sessionNotes: 'first' });
    Storage.updatePlan(Storage.activeId(), { name: 'first' });
    Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-12-07' });
  });
  const right = act(ahead, THU, () => {
    Storage.setDay(THU, { sessionNotes: 'second' });
    Storage.updatePlan(Storage.activeId(), { name: 'second' });
    Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-12-14' });
  });
  mergeState(right, clone(ahead));
  const [plan] = Object.values(right.plans);
  assertEq([plan.days[THU].sessionNotes, plan.name, plan.settings.startDate], ['second', 'second', '2026-12-14']);
  const deleted = act(ahead, THU, () => { const id = Storage.activeId(); Storage.addPlan({ name: 'new' }); Storage.deletePlan(id); });
  mergeState(deleted, clone(ahead));
  assertEq(plansOf(deleted), ['new *'], 'a deleted plan as well');
});

// Three devices that sync now and then, and an athlete who logs on any of them. In the end the
// last entry of every part must be on all of them. `node`-style random numbers from a seed, so
// a failure comes back: its number is in the message.
test('[IB-106] 400 random histories: all devices end up the same, and nothing entered is lost', () => {
  const NAMES = ['Hangs', 'Pull-ups', 'Boulders'], DAYS = ['2026-12-07', THU];
  const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
  const RealDate = Date;
  let seed, now, entries;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  // The session on the page goes by the belayer answer, until more than the hangs is logged (ADR-0027).
  const logged = day => (day?.exercises || []).filter(ex => Object.values(ex.actual).some(v => v != null));
  const underWay = day => logged(day).some(ex => ex.kind !== 'hangboard');
  const session = day => `session ${day?.belayer ?? null}`;
  const filledIn = iso => {
    const day = Storage.getDay(iso), exercises = NAMES.map(name => day?.exercises?.find(ex => ex.name === name) || { name, kind: name === 'Hangs' ? 'hangboard' : 'boulder', actual: {} });
    return { status: 'partial', sessionNotes: '', ...day, ...(!underWay(day) && { sessionId: session(day), exercises }) };
  };
  const enter = (iso, part, entry, value = now) => { Storage.setDay(iso, entry, filledIn(iso)); entries.set(`${iso} ${part}`, value); };
  const setResult = (iso, name, actual, value) => enter(iso, 'results', { exercises: filledIn(iso).exercises.map(ex => ex.name === name ? { ...ex, actual: { ...ex.actual, ...actual } } : ex) }, value);
  const read = {
    // What was emptied stays empty.
    results: (day, value) => value.emptied ? (value.emptied.every(k => day.exercises.find(ex => ex.name === value.name)?.actual[k] == null) ? [value] : []) : logged(day).flatMap(ex => Object.values(ex.actual)),
    readiness: day => Object.values(day.readiness), note: day => [day.sessionNotes]
  };
  const acts = [
    iso => setResult(iso, NAMES[random(3)], { [['kg', 'rpe'][random(2)]]: now }),
    iso => {
      const had = logged(Storage.getDay(iso)), ex = had[random(had.length)];
      if (ex) setResult(iso, ex.name, Object.fromEntries(Object.keys(ex.actual).map(k => [k, null])), { name: ex.name, emptied: Object.keys(ex.actual) });
    },
    iso => enter(iso, 'readiness', { readiness: { ...Storage.getDay(iso)?.readiness, [['sleep', 'soreness'][random(2)]]: now } }),
    iso => enter(iso, 'note', { sessionNotes: now }),
    iso => { const day = Storage.getDay(iso); if (!underWay(day)) Storage.setDay(iso, { belayer: [true, false, null][random(3)] }, day?.exercises && { sessionId: null, exercises: day.exercises.filter(ex => hasEntry(ex) || wasTakenBack(ex)) }); },
    () => { const key = ['bodyweight', 'maxHang20mm'][random(2)]; Storage.setGlobalBenchmarks({ ...Storage.get().benchmarks, [key]: now }); entries.set(key, now); },
    () => { const [key, part] = [['cycleWeeks', 'schedule'], ['gapAcknowledgedThrough', 'gap']][random(2)]; Storage.setPlanSettings(Storage.activeId(), { [key]: now }); entries.set(part, `${key} ${now}`); }
  ];
  const start = base();
  try {
    globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(now); } static now() { return now; } };
    for (let history = 1; history <= 400; history++) {
      seed = history * 7919; now = RealDate.parse('2026-12-10T08:00:00Z'); entries = new Map();
      const devices = [clone(start), clone(start), clone(start)];
      let copy = clone(start);
      const sync = i => { mergeState(devices[i], clone(copy)); copy = sorted(clone(devices[i])); }; // Firestore sorts the keys
      for (let step = 5 + random(25); step > 0; step--) {
        const i = random(3);
        now += 60000;
        if (random(3)) devices[i] = elsewhere(devices[i], () => acts[random(acts.length)](DAYS[random(2)])); else sync(i);
      }
      for (const i of [0, 1, 2, 0, 1, 2]) sync(i);
      // Without the dates, which can be written down in two ways, the sessions that a page has only
      // named so far, and the difference between no answer and one that was taken back.
      const [one, ...others] = devices.map(d => JSON.stringify(sorted(d), (key, value) => (key === 'at' ? undefined
        : value?.exercises && !underWay(value) ? { ...value, exercises: logged(value), sessionId: null } : value ?? undefined)));
      assert(others.every(other => other === one), `history ${history}: the devices differ`);
      assert(!mergeState(clone(copy), clone(devices[0])), `history ${history}: there is still something to upload`);
      const plan = onlyPlan(devices[0]);
      for (const day of Object.values(plan.days)) assert(day.sessionId === session(day) || (!day.sessionId && !underWay(day)), `history ${history}: ${day.sessionId} does not go with the answer ${day.belayer}`);
      for (const [part, value] of entries) {
        const [iso, what] = part.split(' ');
        const found = what ? read[what](plan.days[iso], value) : part in devices[0].globalBenchmarks ? [devices[0].globalBenchmarks[part]] : Object.entries(plan.settings).map(([k, v]) => `${k} ${v}`);
        assert(found.includes(value), `history ${history}: the last entry of ${part} is gone`);
      }
    }
  } finally { globalThis.Date = RealDate; }
});
