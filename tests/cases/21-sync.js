// Syncing between devices (js/sync.js and the merge in js/storage.js; ADR-0029). Firebase is
// the stand-in from tests/fakes/firebase.js. "The phone" is this page, and other devices are
// what they leave on the server.
import { test, assert, assertEq, resetStorage, addIsoDays, stubConfirm, withToday } from '../harness.js';
import { Storage, mergeState, newer, markOf } from '../../js/storage.js';
import { TweakReturn } from '../../js/tweak-return.js';
import { Program } from '../../js/program.js';
import { renderToday } from '../../js/views/today.js';
import { hasEntry } from '../../js/exercise-inputs.js';
import { renderProfile } from '../../js/views/profile.js';
import { server, fileOf, authError } from '../fakes/firebase.js';

const KEY = 'climb-planner:state';
const SPEED = 50; // the timers below run this much faster
const realTimeout = window.setTimeout, realInterval = window.setInterval;
const sleep = ms => new Promise(done => realTimeout(done, ms));
let copies = 0;
const KEPT = new URL('../fakes/firebasejs/10.12.2/firebase-app.js', import.meta.url).href; // the browser's copy of the library

// Starts the real js/sync.js as it starts with the app. Each test gets a module of its own.
// `hanging`: a file of Google's library does not come at first, so the start is not over yet.
// `keeps`: the browser has room for a copy of the library. Else each start loads it.
async function phone({ uid = 'me', speed = SPEED, hanging = false, keeps = false, prepare }, fn) {
  resetStorage();
  server.reset();
  await caches.delete(KEPT);
  if (!keeps) caches.open = async () => { throw new DOMException('no room', 'QuotaExceededError'); };
  server.signIn(uid);
  window.setTimeout = (f, ms = 0, ...args) => { if (/giveUp/.test(f)) it.limits.push(ms); return realTimeout(f, ms / speed, ...args); };
  window.setInterval = (f, ms, ...args) => realInterval(f, ms / speed, ...args);
  const it = {
    Sync: null, status: '', statuses: [], redraws: 0, limits: [], // of the uploads
    async until(what, why) {
      for (const end = Date.now() + 10000; Date.now() < end; await sleep(5)) if (what()) return;
      throw new Error(`waited for: ${why || what} — status "${it.status}", server ${JSON.stringify(serverDays())}`);
    },
    synced: () => it.until(() => /^synced/.test(it.status), 'synced'),
    offline: () => it.until(() => /^offline/.test(it.status), 'offline'),
    async open() {
      ({ Sync: it.Sync } = await import(`../../js/sync.js?copy=${++copies}`));
      it.starting = it.Sync.init({ onStatus: s => { if (s !== it.status) it.statuses.push(it.status = s); }, onRemoteUpdate: () => { it.redraws++; } });
      if (!hanging) it.start = await it.starting;
    },
    // Closed, and opened again.
    again() { it.Sync._wake = () => {}; it.Sync._unfollow(); return it.open(); },
    async close() {
      it.Sync._wake = () => {}; // or this module would wake up again later
      await server.signIn(null);
      it.Sync.setLocalOnly(true);
      Storage.setLocalOnly(false);
    }
  };
  prepare?.(it);
  try { await it.open(); await fn(it); } finally {
    await it.close();
    Object.assign(window, { setTimeout: realTimeout, setInterval: realInterval });
    delete caches.open;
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
const look = () => document.dispatchEvent(new Event('visibilitychange'));
const online = () => window.dispatchEvent(new Event('online'));

// What a gym's line does to a file of Google's library.
const noLine = () => { throw new TypeError('Failed to fetch'); };
const refused = () => new Response('', { status: 503 });
const cutOff = () => new Response(new ReadableStream({ start(file) { file.error(new TypeError('Load failed')); } }));
const hangs = () => new Promise(() => {});
const only = (name, happens) => file => (file === name ? happens() : null);
const requests = () => server.requests.map(({ file, cache }) => `${file} ${cache}`);
const ALL = ['app default', 'auth default', 'firestore default'];
// A file that comes in parts, when the test sends them down the line.
let line;
const slowly = () => new Response(new ReadableStream({ start(file) { line = file; } }));
const partsOf = file => fileOf(file).match(/[^]{1,60}/g).map(part => new TextEncoder().encode(part));
const seconds = n => sleep(n * 1000 / SPEED);
// fn gets a function that lets time pass for Date.now(), which the timers do not follow.
async function withClock(fn) {
  const { now } = Date;
  let passed = 0;
  Date.now = () => now() + passed;
  try { await fn(ms => { passed += ms; }); } finally { Date.now = now; }
}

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
  for (const [unsynced, status] of [['0', 'offline'], ['1', 'offline — not synced yet']]) {
    await phone({ prepare() { server.onFile = noLine; localStorage.setItem('climb-planner:unsynced', unsynced); } }, async it => {
      assertEq([it.status, it.start.needsAuthGate], [status, false]);
      log('2026-12-14', 'gym');
      assertEq(it.status, 'offline — not synced yet');
      server.onFile = null;
      online();
      await it.synced();
      assertEq(serverDays(), ['2026-12-14 gym']);
    });
  }
});

test('[IB-305] whichever file of the library cannot be loaded, the next look at the app tries again, although Safari never imports a module again that failed once', async () => {
  for (const file of ['app', 'auth', 'firestore']) for (const problem of [noLine, refused, cutOff]) {
    await phone({ prepare() { server.onFile = only(file, problem); } }, async it => {
      log('2026-12-14', 'gym');
      look();
      await sleep(20);
      assertEq([requests(), it.status], [[...ALL, `${file} default`], 'offline — not synced yet'], `${problem.name}: the others are here already`);
      server.onFile = null;
      look();
      await it.synced();
      assertEq([serverDays(), requests().length, server.starts], [['2026-12-14 gym'], 5, 1], `${file}: ${problem.name}`);
    });
  }
});

test('[IB-305] one file cannot be loaded while another is on its way: that one is not asked for again', async () => {
  await phone({ hanging: true, prepare() { server.onFile = file => ({ app: noLine, firestore: slowly })[file]?.(); } }, async it => {
    log('2026-12-14', 'gym');
    await sleep(20);
    server.onFile = null;
    look();
    await sleep(20);
    for (const part of partsOf('firestore')) line.enqueue(part);
    line.close();
    await it.synced();
    assertEq([serverDays(), requests()], [['2026-12-14 gym'], [...ALL, 'app default']]);
  });
});

test('[IB-305] a file of the library that is not what it should be: at the next look all of them are loaded again', async () => {
  await phone({ prepare() { server.onFile = only('firestore', () => new Response('<h1>Sign in to this WiFi</h1>')); } }, async it => {
    log('2026-12-14', 'gym');
    server.onFile = null;
    look();
    await it.synced();
    assertEq([serverDays(), requests()], [['2026-12-14 gym'], [...ALL, ...ALL]]);
  });
});

// What the browser has kept of the library.
const kept = async () => (await (await caches.open(KEPT)).keys()).map(({ url }) => url.match(/-(\w+)\.js$/)[1]).sort();
const isKept = async () => { for (const end = Date.now() + 10000; (await kept()).length < 3; await sleep(5)) assert(Date.now() < end, 'the library is kept'); };

test('[IB-310] the library is kept, so the next starts need no line for it', async () => {
  await phone({ keeps: true }, async it => {
    await it.synced();
    await isKept();
    server.onFile = noLine;
    for (const note of ['gym', 'gym again']) {
      log('2026-12-14', note);
      await it.again();
      await it.synced();
      assertEq([serverDays(), requests()], [[`2026-12-14 ${note}`], ALL]);
    }
  });
});

test('[IB-310] only a library that works is kept, and one that is damaged is loaded again', async () => {
  // An empty file runs without an error, and so do the parts of a library that only fails when it starts.
  const failing = 'const fail = () => { throw new Error("damaged"); }; export { fail as initializeApp, fail as initializeAuth, fail as getAuth, fail as getFirestore }; export const parts = [];';
  for (const damaged of ['<h1>Sign in to this WiFi</h1>', '', failing].map(code => () => new Response(code))) {
    for (const file of ['app', 'auth', 'firestore']) {
      await phone({ keeps: true, prepare() { server.onFile = only(file, damaged); } }, async it => {
        await sleep(50);
        assertEq([/^offline/.test(it.status), await kept()], [true, []], file);
        server.onFile = null;
        look();
        await it.synced();
        await isKept();
        const store = await caches.open(KEPT), { url } = (await store.keys()).find(({ url }) => url.includes(`-${file}.`));
        await store.put(url, damaged());
        await it.again();
        await it.synced();
        assertEq(requests(), [...ALL, ...ALL, ...ALL], file);
      });
    }
  }
});

test('[IB-310] a browser that says nothing about what it has kept holds up the start for 20 seconds at most', async () => {
  for (const [wellBefore, act] of [[18, () => {}], [1, online]]) {
    await phone({ hanging: true, keeps: true, prepare() { localStorage.setItem('climb-planner:signedIn', '1'); caches.open = hangs; } }, async it => {
      await seconds(wellBefore);
      assertEq([/^offline/.test(it.status), requests()], [true, []]);
      act();
      await it.synced();
      assertEq(requests(), ALL.map(file => file.replace('default', 'reload')));
    });
  }
});

test('[IB-310] nobody signed in: the library is loaded as before, so the app asks about signing in only when there is a line for it', async () => {
  await phone({ uid: null, keeps: true }, async it => {
    await isKept();
    server.onFile = noLine;
    await it.again();
    assertEq([it.start.needsAuthGate, /^offline/.test(it.status)], [false, true]);
    server.onFile = null;
    await it.again();
    assertEq([it.start.needsAuthGate, it.status, requests()], [true, 'signed-out', [...ALL, ...ALL, ...ALL]]);
  });
});

test('[IB-310] a browser that keeps nothing: the library is loaded at each start, as before', async () => {
  await phone({}, async it => {
    await it.synced();
    await it.again();
    await it.synced();
    assertEq(requests(), [...ALL, ...ALL]);
  });
});

test('[IB-306] a download of the library that hangs is given up after 20 seconds, and what waits for it gets the next one', async () => {
  // Signed in; or not, so the question comes up then; or not, but the athlete is on the way there already.
  for (const [file, uid, signsIn] of [['app', 'me'], ['auth', null], ['firestore', null, true]]) {
    await phone({ uid, hanging: true, prepare() { server.onFile = only(file, hangs); } }, async it => {
      log('2026-12-14', 'gym');
      const signingIn = signsIn && it.Sync.signIn();
      await seconds(10);
      look();
      assertEq([requests(), it.status], [ALL, 'offline — not synced yet'], 'it may still come');
      server.onFile = null;
      const waited = performance.now();
      assertEq((await it.starting).needsAuthGate, !uid && !signsIn);
      assert(performance.now() - waited < 45000 / SPEED, 'not a minute, the first time');
      await signingIn;
      if (uid || signsIn) { await it.synced(); assertEq(serverDays(), ['2026-12-14 gym']); }
      else assertEq(it.status, 'signed-out');
      assertEq([requests(), server.starts], [[...ALL, `${file} reload`], 1], 'without `reload`, Chromium lets it wait for the one that hangs');
      assertEq(server.requests.map(({ signal }) => signal.aborted), [true, true, true, false]);
    });
  }
});

test('[IB-306] a new connection starts the download again at once', async () => {
  await phone({ hanging: true, prepare() { server.onFile = only('auth', hangs); } }, async it => {
    log('2026-12-14', 'gym');
    await sleep(20);
    server.onFile = null;
    online();
    await sleep(20);
    assertEq(requests(), [...ALL, 'auth reload']);
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 gym']);
  });
  // The new one can hang as well. Nothing says yet that it is slow, so it gets 20 seconds, too.
  const twice = [hangs, hangs];
  await phone({ hanging: true, prepare() { server.onFile = only('auth', () => twice.shift()?.()); } }, async it => {
    await sleep(20);
    online();
    const waited = performance.now();
    await it.synced();
    assert(performance.now() - waited < 55000 / SPEED, 'not a minute');
    assertEq(requests(), [...ALL, 'auth reload', 'auth reload']);
  });
});

test('[IB-306] a slow download of the library goes on, however often one looks at the app', async () => {
  await phone({ hanging: true, prepare() { server.onFile = only('firestore', slowly); } }, async it => {
    log('2026-12-14', 'gym');
    for (const part of partsOf('firestore')) {
      await seconds(12);
      look();
      line.enqueue(part);
    }
    await seconds(12);
    line.close();
    await it.synced();
    assertEq([serverDays(), requests()], [['2026-12-14 gym'], ALL]);
  });
  // The first part can take long as well. The second time there is a minute for it.
  const first = [hangs, () => seconds(40)];
  await phone({ hanging: true, prepare() { server.onFile = only('auth', () => first.shift()()); } }, async it => {
    await it.synced();
    assertEq(requests(), [...ALL, 'auth reload']);
  });
});

test('[IB-306] the phone is locked in the middle of the download: afterwards it may go on, hang or fail', async () => {
  const goesOn = parts => { for (const part of parts) line.enqueue(part); line.close(); }, isLost = () => {}, fails = () => line.error(new TypeError('Load failed'));
  for (const [then, asked] of [[goesOn, ALL], [isLost, [...ALL, 'firestore reload']], [fails, [...ALL, 'firestore default']]]) await withClock(async pass => {
    await phone({ hanging: true, prepare() { server.onFile = only('firestore', slowly); } }, async it => {
      log('2026-12-14', 'gym');
      await sleep(20);
      const [first, ...others] = partsOf('firestore');
      line.enqueue(first);
      await sleep(5);
      server.onFile = null;
      pass(60000); // asleep, so no timer runs
      look();
      await seconds(1.5);
      then(others);
      await seconds(8);
      assertEq(requests(), asked, then.name);
      await it.synced();
      assertEq([serverDays(), requests()], [['2026-12-14 gym'], asked], then.name);
    });
  });
});

test('[IB-306] given up when all of it was here but not started yet, the library starts only once', async () => {
  let start;
  window.started = new Promise(done => { start = done; });
  const late = () => new Response(`await window.started; ${fileOf('firestore')}`);
  await phone({ hanging: true, prepare() { server.onFile = only('firestore', late); } }, async it => {
    log('2026-12-14', 'gym');
    await seconds(30);
    start();
    await it.synced();
    await sleep(50);
    assertEq([serverDays(), requests(), server.starts], [['2026-12-14 gym'], ALL, 1]);
  });
  delete window.started;
});

test('[IB-306] "Local only", chosen while a download hangs, ends it', async () => {
  await phone({ hanging: true, prepare() { server.onFile = only('app', hangs); } }, async it => {
    await sleep(20);
    it.Sync.setLocalOnly(true);
    await seconds(50);
    look();
    online();
    assertEq([it.status, requests()], ['local-only', ALL]);
    // Then only "Sign in" asks for the library, and says so if it does not come.
    assertEq(await it.Sync.signIn().catch(e => e.message), 'Firebase unavailable');
    assertEq([it.status, requests()], ['local-only', [...ALL, 'app default']]);
    server.onFile = null;
    it.Sync.setLocalOnly(false);
    await it.synced();
  });
});

test('[IB-306] "Local only", and "Sign in" tapped while the line hangs: with a new connection it goes on', async () => {
  await phone({ prepare() { Storage.setLocalOnly(true); server.onFile = only('app', hangs); } }, async it => {
    const signingIn = it.Sync.signIn();
    await sleep(20);
    server.onFile = null;
    online();
    await signingIn;
    await it.synced();
    assertEq([Storage.localOnly(), requests()], [false, [...ALL, 'app reload']]);
  });
});

test('[IB-306] signed out, "Local only" on and off again: the status says that nobody is signed in', async () => {
  await withClock(async pass => {
    await phone({ uid: null }, async it => {
      assertEq([it.status, it.start.needsAuthGate], ['signed-out', true]);
      it.Sync.setLocalOnly(true);
      assertEq(it.status, 'local-only');
      it.Sync.setLocalOnly(false);
      assertEq(it.status, 'signed-out');
      pass(60000);
      look();
      online();
      assertEq([it.status, requests()], ['signed-out', ALL], 'the library is here already');
    });
  });
});

test('[IB-308] somebody was signed in the last time: the start does not wait for what only the window for signing in needs', async () => {
  let frames = 0;
  const loads = () => { frames++; }, next = async (it, frame) => {
    it.Sync._wake = () => {}; it.Sync._unfollow(); // the app is closed
    server.onFrame = frame;
    await Promise.race([it.open(), sleep(1000).then(() => { throw new Error('the start waits'); })]);
  };
  await phone({ prepare() { server.onFrame = loads; } }, async it => {
    await it.synced();
    log('2026-12-14', 'gym');
    await next(it, hangs);
    await it.synced();
    assertEq([serverDays(), frames, new Set(server.kept).size], [['2026-12-14 gym'], 1, 1], 'the sign-in is looked for in the same places');
    // Signed out, and in again at once, or at the next start. There a tap can only open the window if all it needs is here.
    server.signIn(null);
    assertEq(await it.Sync.signIn(), true);
    await it.synced();
    server.signIn(null);
    await next(it, loads);
    assertEq([it.start.needsAuthGate, frames], [true, 2]);
  });
});

test('[IB-308] a full storage has no room to remember that somebody was signed in: the sync goes on without it', async () => {
  const store = Object.getPrototypeOf(localStorage), { setItem } = store;
  try {
    await phone({ prepare() {
      localStorage.setItem('climb-planner:lastUid', 'me');
      log('2026-12-14', 'gym');
      store.setItem = function (key, value) {
        if (value.length > (this.getItem(key) ?? '').length) throw new Error('QuotaExceededError');
        setItem.call(this, key, value);
      };
    } }, async it => {
      await it.synced();
      assertEq(serverDays(), ['2026-12-14 gym']);
    });
  } finally { store.setItem = setItem; }
});

test('[IB-308] the browser blocks the window for signing in, because what it needs came too late for the tap, or for the second of two: the app says what to do', async () => {
  await phone({ uid: null }, async it => {
    server.onPopup = () => { throw authError('auth/popup-blocked'); };
    const says = await it.Sync.signIn().catch(e => e.message);
    assertEq(says, 'Google\'s window was blocked. If none is open, tap "Sign in" once more, or allow pop-ups for this page.');
    assertEq(await it.Sync.signIn(), true);
  });
});

test('[IB-307] "Local only", chosen in another tab while the library is loading: this one does not ask about signing in', async () => {
  let arrive;
  await phone({ uid: null, hanging: true, prepare() { server.onFile = only('auth', () => new Promise(done => { arrive = done; })); } }, async it => {
    Storage.setLocalOnly(true);
    await it.until(() => arrive, 'the request');
    arrive();
    assertEq([(await it.starting).needsAuthGate, it.status], [false, 'local-only']);
  });
});

test('[IB-309] "Sign in", tapped by someone who is signed in, opens no window', async () => {
  // While the library is loading, Profile can't know it.
  let arrive;
  await phone({ hanging: true, prepare() { server.onFile = only('auth', () => new Promise(done => { arrive = done; })); } }, async it => {
    log('2026-12-14', 'gym');
    const signingIn = it.Sync.signIn();
    await it.until(() => arrive, 'the request');
    arrive();
    assertEq([await signingIn, server.popups], [true, 0]);
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 gym']);
  });
  // Nor after "Local only", which does not sign out.
  await phone({ prepare() { Storage.setLocalOnly(true); log('2026-12-14', 'gym'); } }, async it => {
    assertEq([await it.Sync.signIn(), server.popups, Storage.localOnly()], [true, 0, false]);
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 gym']);
  });
});

test('[IB-138] while the library is still loading, the status says what is not synced yet, and "Local only" stays', async () => {
  for (const localOnly of [false, true]) {
    const shown = [];
    await phone({ prepare(it) {
      localStorage.setItem('climb-planner:unsynced', '0');
      server.onFile = file => {
        if (file !== 'app') noLine();
        shown.push(it.status);
        log('2026-12-14', 'gym');
        shown.push(it.status);
        if (localOnly) it.Sync.setLocalOnly(true);
        noLine();
      };
    } }, async it => {
      assertEq(shown, ['offline', 'offline — not synced yet']);
      const after = localOnly ? 'local-only' : 'offline — not synced yet';
      assertEq(it.status, after);
      log('2026-12-17', 'crag');
      assertEq(it.status, after);
      server.onFile = null;
      if (localOnly) it.Sync.setLocalOnly(false); else online();
      await it.synced();
      assertEq(serverDays(), ['2026-12-14 gym', '2026-12-17 crag']);
    });
  }
});

test('[IB-300] connected, but the library brings no answer: what is logged goes up all the same, and what is new comes in', async () => {
  const stuck = { prepare() { laptopSaves(() => log('2026-12-19', 'laptop')); server.stuck = true; } };
  await phone(stuck, async it => {
    log('2026-12-17', 'phone');
    await it.synced();
    assertEq(serverDays(), ['2026-12-17 phone', '2026-12-19 laptop']);
    assertEq([daysOf(Storage.raw()), it.redraws], [serverDays(), 1], 'the laptop\'s session is here too, and shown');
    // When the answers come at last, there is nothing left to do.
    const before = server.transactions;
    server.stuck = false; server.line(true);
    await sleep(60);
    assertEq([server.transactions, it.redraws, /^synced/.test(it.status)], [before, 1, true]);
  });
  // Nothing is logged: it asks by itself after a while.
  await phone(stuck, async it => {
    await it.synced();
    assertEq([daysOf(Storage.raw()), it.redraws], [['2026-12-19 laptop'], 1]);
  });
  // And who signs in on a new phone finds the training there.
  await phone({ ...stuck, uid: null }, async it => {
    await it.Sync.signIn();
    assertEq(daysOf(Storage.raw()), ['2026-12-19 laptop']);
  });
  await phone({ ...stuck, uid: null }, async it => {
    let isIn = false;
    it.Sync.signIn().then(() => { isIn = true; });
    await it.until(() => /connecting/.test(it.status));
    log('2026-12-17', 'phone');
    await it.until(() => isIn, 'the page opens, also when something went up before');
    assertEq(daysOf(Storage.raw()), ['2026-12-17 phone', '2026-12-19 laptop']);
  });
  // A copy that a newer version of the app has saved is left alone, by an upload as by the listener.
  for (const isStuck of [true, false]) await phone({ prepare() { laptopSaves(() => log('2026-12-19', 'laptop')); server.write('me', { ...server.read('me'), version: 99 }); server.stuck = isStuck; } }, async it => {
    log('2026-12-17', 'phone');
    await it.until(() => it.status === 'not syncing — close the app and open it again to update it');
    await sleep(60);
    assertEq([server.read('me').version, server.transactions, daysOf(Storage.raw())], [99, +isStuck, ['2026-12-17 phone']]);
  });
});

test('[IB-300] a failed upload before the first answer is tried again, but not without a connection', async () => {
  await phone({ prepare() { server.stuck = true; server.failing = 1; } }, async it => {
    log('2026-12-17', 'phone');
    await it.synced();
    assertEq([it.statuses.includes('save failed — retrying (1/5)…'), serverDays()], [true, ['2026-12-17 phone']]);
  });
  await phone({ prepare() { server.line(false); } }, async it => {
    await it.offline();
    log('2026-12-17', 'phone');
    await sleep(200); // longer than the wait for the first answer
    assertEq([server.transactions, it.status], [0, 'offline — not synced yet']);
  });
});

// The phone was in the gym for a while, and is opened again when the line is back. The library has not noticed yet.
const outside = (then, entry = () => {}) => phone({}, async it => {
  const open = () => document.dispatchEvent(new Event('visibilitychange'));
  await it.synced();
  const laptop = elsewhere(server.read('me'), () => log('2026-12-19', 'laptop'));
  await sleep(60); // that edit here, too, made the phone upload once more
  server.line(false);
  await it.offline();
  entry();
  it.statuses.length = 0;
  open();
  await sleep(60);
  assertEq([/^offline/.test(it.status), it.statuses, daysOf(server.read('me'))], [true, [], []], 'opened in the gym, it says what it said before');
  server.write('me', laptop);
  server.stuck = true; server.line(true);
  await then(it, open);
});

test('[IB-303] opened outside the gym: what was logged goes up at once, and what the laptop has saved comes in', async () => {
  await outside(async (it, open) => {
    open();
    await it.synced();
    assertEq([serverDays(), daysOf(Storage.raw())], [['2026-12-17 gym', '2026-12-19 laptop'], serverDays()]);
    log('2026-12-18', 'crag');
    await it.until(() => serverDays().length === 3, 'and so does the next entry');
    await it.synced();
    // The laptop saves something else, and the app is opened once more.
    const laptop = elsewhere(server.read('me'), () => log('2026-12-20', 'laptop'));
    await sleep(60); // that edit here, too, made the phone upload once more
    server.write('me', laptop);
    open();
    await it.until(() => daysOf(Storage.raw()).length === 4, 'the news');
    // Once the library hears the server again, there is nothing to ask for.
    server.stuck = false; server.line(true);
    await sleep(60);
    const uploads = server.transactions;
    open();
    await sleep(60);
    assertEq(server.transactions, uploads);
  }, () => log('2026-12-17', 'gym'));
  await outside(async (it, open) => {
    assertEq(it.status, 'offline', 'nothing to send');
    open();
    await it.synced();
    assertEq(daysOf(Storage.raw()), ['2026-12-19 laptop']);
  });
});

test('[IB-303] what is entered while that upload is under way goes up too, and only then does it say "synced"', async () => {
  await outside(async (it, open) => {
    server.onCommit = () => log('2026-12-18', 'crag');
    open();
    await it.synced();
    assertEq([serverDays(), localStorage.getItem('climb-planner:unsynced')], [['2026-12-17 gym', '2026-12-18 crag', '2026-12-19 laptop'], '0']);
  }, () => log('2026-12-17', 'gym'));
});

test('[IB-303] the line is gone again before the library noticed that it was back: the status says so', async () => {
  await outside(async (it, open) => {
    open();
    await it.synced();
    server.line(false);
    it.statuses.length = 0;
    log('2026-12-18', 'cellar');
    await it.offline();
    open();
    await sleep(60);
    assertEq(it.statuses, ['saving…', 'offline — not synced yet']);
    server.line(true);
    open();
    await it.synced();
    assertEq(serverDays(), ['2026-12-18 cellar', '2026-12-19 laptop']);
  });
});

// Answers that get lost. Half a minute takes 150 ms here.
const hurried = { speed: 200 }, lost = () => new Promise(() => {});
const loseReads = n => { server.onRead = n ? () => { loseReads(n - 1); return lost(); } : null; };
const said = it => it.statuses.filter(s => !/^synced/.test(s));

test('[IB-304] an upload whose answer got lost is given up after a while, and the next one has more time', async () => {
  await phone(hurried, async it => {
    await it.synced();
    const laptop = elsewhere(server.read('me'), () => log('2026-12-19', 'laptop'));
    await sleep(60); // that edit here, too, made the phone upload once more
    server.stuck = true;
    server.write('me', laptop);
    loseReads(1);
    it.statuses.length = 0;
    log('2026-12-17', 'gym');
    await it.until(() => serverDays().length === 2);
    await it.synced();
    assertEq([it.redraws, said(it)], [1, ['saving…', 'save failed — retrying (1/5)…']]);
  });
  // A line on which an upload takes 40 seconds. The first one stops when its answer comes after all, or it would disturb the second.
  await phone(hurried, async it => {
    await it.synced();
    const slow = () => { server.onRead = slow; return sleep(200); };
    slow();
    it.statuses.length = 0;
    log('2026-12-17', 'gym');
    await it.synced();
    assertEq([said(it), serverDays()], [['saving…', 'save failed — retrying (1/5)…'], ['2026-12-17 gym']]);
  });
});

test('[IB-304] each upload has half a minute more, up to two, until one gets through or the connection is gone', async () => {
  await phone(hurried, async it => {
    await it.synced();
    it.limits.length = 0;
    loseReads(4);
    log('2026-12-17', 'gym');
    await it.until(() => it.limits.length === 2);
    log('2026-12-18', 'crag'); // an entry meanwhile changes nothing about it
    await it.synced();
    server.failing = 1; // that one gets an answer
    log('2026-12-18', 'crag, evening');
    await it.synced();
    loseReads(2);
    log('2026-12-19', 'home');
    await it.until(() => it.limits.length === 9);
    server.line(false);
    await it.offline();
    server.stuck = true; server.line(true); // the line is back, and the library has not noticed yet
    await it.until(() => { document.dispatchEvent(new Event('visibilitychange')); return it.limits.length === 10; });
    await it.until(() => serverDays().length === 3);
    assertEq(it.limits, [30000, 60000, 90000, 120000, 120000, 30000, 30000, 30000, 60000, 30000]);
  });
});

test('[IB-304] a write that gets no answer makes the library stand still, so a new one takes its place', async () => {
  for (const stuck of [false, true]) for (const arrived of [false, true]) await phone(hurried, async it => {
    await it.synced();
    const laptop = elsewhere(server.read('me'), () => log('2026-12-19', 'laptop'));
    await sleep(60); // that edit here, too, made the phone upload once more
    server.stuck = stuck;
    server.write('me', laptop);
    server.onCommit = () => { if (arrived) server.write('me', Storage.raw()); return lost(); };
    const before = server.transactions;
    log('2026-12-17', 'gym');
    // What it had read is on the page already.
    await it.until(() => it.redraws === 1);
    await it.until(() => !/^synced/.test(it.status));
    await it.synced();
    const uploads = stuck || !arrived ? 2 : 1; // the first answer of the new one says whether another is needed
    assertEq([serverDays(), it.redraws, server.transactions - before], [['2026-12-17 gym', '2026-12-19 laptop'], 1, uploads], JSON.stringify({ stuck, arrived }));
  });
  // A write that is refused has got its answer.
  await phone(hurried, async it => {
    await it.synced();
    server.onCommit = () => { throw new Error('refused'); };
    it.statuses.length = 0;
    log('2026-12-17', 'gym');
    await it.synced();
    assertEq([said(it), serverDays()], [['saving…', 'save failed — retrying (1/5)…'], ['2026-12-17 gym']]);
  });
  // On a slow line that write arrives after all, in the middle of the next upload.
  await phone(hurried, async it => {
    await it.synced();
    const slow = () => { server.onCommit = slow; return sleep(200); }; // 40 seconds
    slow();
    log('2026-12-17', 'gym');
    await it.synced();
    log('2026-12-18', 'crag');
    await it.until(() => serverDays().length === 2);
    await it.synced();
  });
  // Signed out before it is given up, and in again after that.
  const errors = [], note = e => errors.push(`${e.reason}`);
  window.addEventListener('unhandledrejection', note);
  try {
    await phone(hurried, async it => {
      await it.synced();
      server.onCommit = lost;
      log('2026-12-17', 'gym');
      await it.until(() => !server.onCommit, 'the write is under way');
      await server.signIn(null);
      await sleep(250);
      assertEq([it.status, serverDays(), errors], ['signed-out', [], []]);
      await server.signIn('me');
      await it.until(() => serverDays().length === 1);
    });
  } finally { window.removeEventListener('unhandledrejection', note); }
  // Another account signs in before it is given up.
  const confirmed = stubConfirm(true);
  try {
    await phone({ ...hurried, prepare() { log('2026-12-14', 'mine'); } }, async it => {
      await it.synced();
      server.write('you', elsewhere(null, () => log('2026-12-15', 'theirs')));
      server.onCommit = lost;
      log('2026-12-17', 'mine too');
      await it.until(() => !server.onCommit, 'the write is under way');
      await server.signIn('you');
      await it.until(() => daysOf(Storage.raw()).includes('2026-12-15 theirs'));
      await it.synced();
      assertEq([daysOf(server.read('you')), serverDays()], [['2026-12-15 theirs'], ['2026-12-14 mine']]);
    });
  } finally { confirmed.restore(); }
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

test('[IB-106] the sign-in ran out while the phone was in the pocket, and there is no signal to renew it: the entry goes up later', async () => {
  await phone({ prepare() { log('2026-12-14', 'before'); } }, async it => {
    await it.synced();
    server.signInExpired = true;
    log('2026-12-17', 'gym');
    await it.until(() => /^save failed/.test(it.status), 'the upload ends');
    server.signInExpired = false;
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 before', '2026-12-17 gym']);
    // Or it runs out in the middle of an upload, between the read and the write.
    server.onRead = () => { server.signInExpired = true; };
    log('2026-12-18', 'crag');
    await it.until(() => /^save failed/.test(it.status), 'that upload ends as well');
    server.signInExpired = false;
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 before', '2026-12-17 gym', '2026-12-18 crag']);
  });
});

test('[IB-106] opened again without signal: the status still says that something is not synced yet', async () => {
  await phone({}, async it => {
    await it.synced();
    server.line(false);
    for (const [act, status] of [[() => {}, 'offline'], [() => log('2026-12-17', 'gym basement'), 'offline — not synced yet']]) {
      await it.offline();
      act();
      await it.close();
      await it.open();
      await server.signIn('me');
      await it.offline();
      assertEq(it.status, status);
    }
  });
});

test('[IB-106] a copy that a newer version of the app has saved is left alone, and the status says why', async () => {
  const newer = { version: 99, activePlanId: 'x', plans: {}, somethingNew: true };
  await phone({ prepare() { log('2026-12-14', 'x'); server.write('me', newer); } }, async it => {
    const stopped = () => /open it again to update/.test(it.status);
    await it.until(stopped);
    log('2026-12-17', 'y');
    document.dispatchEvent(new Event('visibilitychange'));
    await sleep(60);
    assertEq([server.read('me'), stopped()], [newer, true]);
    // Also when the other device updates while this one is uploading.
    server.write('me', Storage.raw());
    document.dispatchEvent(new Event('visibilitychange'));
    await it.synced();
    server.onRead = () => server.write('me', newer);
    log('2026-12-19', 'z');
    await it.until(stopped);
    await sleep(60);
    assertEq([server.read('me'), daysOf(Storage.raw())], [newer, ['2026-12-14 x', '2026-12-17 y', '2026-12-19 z']]);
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
    const laptop = elsewhere(server.read('me'), () => log('2026-12-17', 'laptop'));
    await sleep(60); // that edit here, too, made the phone upload once more
    server.write('me', laptop);
    await it.until(() => daysOf(Storage.raw()).length === 2, 'what the laptop saves arrives again');
  });
});

test('[IB-106] an edit while an upload is on its way: one upload at a time, and both edits arrive', async () => {
  await phone({}, async it => {
    await it.synced();
    const before = server.transactions;
    let finish = null;
    server.onRead = () => new Promise(done => { finish = done; });
    log('2026-12-14', 'x');
    await it.until(() => finish, 'the upload');
    log('2026-12-17', 'y');
    await sleep(60); // the save delay, several times over
    assertEq([server.transactions - before, it.status], [1, 'saving…']);
    finish();
    await it.synced();
    assertEq(serverDays(), ['2026-12-14 x', '2026-12-17 y']);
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
    Storage.setPlanSettings(Storage.activeId(), { cycleWeeks: 16 });
    Storage.setActivePlan(Storage.addPlan({ name: 'New since' }));
    await it.synced();
    await sleep(2);
    Storage.importJson(backup);
    await it.until(() => it.redraws === 1);
    await it.synced();
    for (const state of [server.read('me'), Storage.raw()]) {
      assertEq(daysOf(state), ['2026-12-14 as it was', '2026-12-17 logged since']);
      assertEq([plansOf(state), state.globalBenchmarks.maxHang20mm], [['As it was *', 'New since'], 10]);
      assertEq(state.plans[state.activePlanId].settings.cycleWeeks, 12);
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

test('[IB-108] "Local only" chosen in another tab stops this one too', async () => {
  await phone({ prepare() { log('2026-12-14', 'shared'); } }, async it => {
    await it.synced();
    localStorage.setItem('climb-planner:localOnly', '1');
    log('2026-12-17', 'private');
    await it.until(() => it.status === 'local-only', 'the choice, seen before the next upload');
    assertEq(serverDays(), ['2026-12-14 shared']);
  });
});

// What another tab stores. Prepared before this one's sync starts, which would hear the edit itself.
let otherTab;
const withOtherTab = { prepare() { log('2026-12-14', 'shared'); otherTab = JSON.stringify(elsewhere(Storage.raw(), () => log('2026-12-17', 'other tab'))); } };

test('[IB-109] what another tab has saved is news as well when a sync comes across it first', async () => {
  await phone(withOtherTab, async it => {
    await it.synced();
    localStorage.setItem(KEY, otherTab);
    const before = it.redraws;
    server.write('me', server.read('me'));
    await it.until(() => daysOf(Storage.raw()).length === 2, 'the other tab\'s entry');
    assertEq(it.redraws, before + 1);
    await it.until(() => serverDays().length === 2, 'and it goes up');
  });
});

test('[IB-109] a note saved in another tab that is then closed goes up from this one', async () => {
  await phone(withOtherTab, async it => {
    await it.synced();
    await sleep(5); // the server's answer to that upload, which looks at what is stored as well
    localStorage.setItem(KEY, otherTab);
    await sleep(60);
    assertEq(serverDays().length, 1, 'fixture: nobody has uploaded it');
    assert(Storage.hear(), 'this one hears of it');
    await it.until(() => serverDays().includes('2026-12-17 other tab'), 'the note on the server');
    await it.synced();
    const before = server.transactions;
    assert(!Storage.hear());
    await sleep(60);
    assertEq(server.transactions, before, 'and only once');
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
    server.onPopup = () => { throw authError('auth/popup-closed-by-user'); };
    assertEq([await it.Sync.signIn(), Storage.localOnly()], [false, true], 'closed again without signing in');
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
    const accounts = [], stop = Storage.onChange(() => accounts.push(localStorage.getItem('climb-planner:lastUid')));
    try {
      server.onRead = () => server.signIn('you');
      log('2026-12-17', 'mine too');
      await it.until(() => daysOf(Storage.raw()).includes('2026-12-15 theirs'));
      assertEq(accounts, ['me', 'you'], 'the emptied device is the other account\'s, as far as another tab can see');
      await it.synced();
      await sleep(60);
      assertEq([daysOf(server.read('you')), daysOf(Storage.raw())], [['2026-12-15 theirs'], ['2026-12-15 theirs']]);
      assertEq(serverDays(), ['2026-12-14 mine']);
    } finally { c.restore(); stop(); }
  });
});

test('[IB-309] signed in with another account by mistake, and "Cancel": nobody is signed in', async () => {
  const c = stubConfirm(false);
  try {
    await phone({ uid: null, prepare() { localStorage.setItem('climb-planner:lastUid', 'you'); log('2026-12-14', 'yours'); } }, async it => {
      assertEq([await it.Sync.signIn(), it.status, daysOf(Storage.raw()), serverDays()], [false, 'signed-out', ['2026-12-14 yours'], null]);
    });
    assertEq(c.asked.length, 1);
  } finally { c.restore(); }
});

test('[IB-106] another account: the question says so if something has not been synced yet', async () => {
  await phone({ prepare() { log('2026-12-14', 'mine'); } }, async it => {
    await it.synced();
    const asked = async () => { const c = stubConfirm(false); try { await server.signIn('you'); return c.asked[0]; } finally { c.restore(); await server.signIn('me'); } };
    assert(!/not been synced/i.test(await asked()), 'all is synced');
    await it.synced();
    server.line(false);
    await it.offline();
    log('2026-12-17', 'gym basement');
    assert(/not been synced/i.test(await asked()), 'the session is not');
    server.line(true);
    await it.synced();
    await it.Sync.signOut();
    log('2026-12-19', 'signed out');
    assert(/not been synced/i.test(await asked()), 'nor is this one');
  });
});

test('[IB-109] another tab changes the account: this one, which has not heard of it, mixes nothing', async () => {
  const theirs = elsewhere(null, () => log('2026-12-15', 'theirs'));
  const changeAccount = () => Object.entries({ 'climb-planner:lastUid': 'you', 'climb-planner:replaced': 'x', [KEY]: JSON.stringify(theirs) }).forEach(entry => localStorage.setItem(...entry));
  await phone({ prepare() { log('2026-12-14', 'mine'); } }, async it => {
    await it.synced();
    changeAccount();
    laptopSaves(() => log('2026-12-16', 'mine too'));
    await sleep(60);
    log('2026-12-17', 'theirs too');
    await sleep(60);
    assertEq([daysOf(Storage.raw()), serverDays()], [['2026-12-15 theirs', '2026-12-17 theirs too'], ['2026-12-14 mine', '2026-12-16 mine too']]);
  });
  // And in the middle of an upload.
  await phone({ prepare() { log('2026-12-14', 'mine'); } }, async it => {
    await it.synced();
    server.onRead = changeAccount;
    log('2026-12-16', 'mine too');
    await it.until(() => !server.onRead, 'the upload');
    await sleep(60);
    assertEq([daysOf(JSON.parse(localStorage.getItem(KEY))), serverDays()], [['2026-12-15 theirs'], ['2026-12-14 mine']]);
  });
});

// ── One day, two devices ──
// Thursday 10 December 2026, week 2. Every device has its own copy and is used on the real
// Today page, at the given time. Then they sync, in either order.
const THU = '2026-12-10';
const clone = state => JSON.parse(JSON.stringify(state));
// Firestore sorts the keys, so a copy that comes from there has them in another order.
const sorted = v => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
const base = () => withToday('2026-11-30', () => elsewhere(null, () => Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-11-30', anchorMode: 'startDate' })));
const page = {
  set: (sel, value) => root => { const el = root.querySelector(sel); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); },
  tap: sel => root => root.querySelector(sel).click()
};
const checkIn = (...values) => root => ['sleep', 'soreness', 'fatigue'].forEach((key, i) => page.tap(`[data-pill="${key}"][data-val="${values[i]}"]`)(root));
const swap = page.tap('[data-readiness-swap-accept]');
const enter = (i, numbers) => root => Object.entries(numbers).forEach(([k, v]) => page.set(`#ex-${i}-${k}`, v)(root));
const useOn = (iso, state, time, ...acts) => withToday(iso, () => elsewhere(state, () => {
  const root = document.body.appendChild(document.createElement('div'));
  try { renderToday(root); for (const act of acts) act(root); } finally { root.remove(); }
}), time);
const use = (...args) => useOn(THU, ...args);
const onlyPlan = state => Object.values(state.plans)[0];
const savedDays = state => Object.fromEntries(Object.values(state.plans).flatMap(plan => Object.entries(plan.days).map(([iso, day]) => [`${plan.id} ${iso}`, day.updatedAt])));
// Whoever syncs first: `what` must read the same on both.
function both(a, b, what) {
  const [one, two] = [[a, b], [b, a]].map(([mine, theirs]) => { const all = clone(mine); mergeState(all, clone(theirs)); return all; });
  assertEq(what(one), what(two), 'the same on both');
  for (const old of [a, b]) {
    const again = clone(one);
    mergeState(again, clone(old));
    assertEq(what(again), what(one), 'an old copy that arrives again changes nothing');
    // An older version of the app goes by the date of a day, and would put its own copy back.
    for (const [day, date] of Object.entries(savedDays(old))) assert(!(savedDays(one)[day] < date), `${day} counts as older than one of the copies it comes from`);
  }
  return one;
}
const synced = (a, b) => onlyPlan(both(a, b, state => seen(onlyPlan(state).days[THU]))).days[THU];
const seen = day => ({
  status: day.status, feel: day.sessionFeel, note: day.sessionNotes, sleep: day.readiness?.sleep, soreness: day.readiness?.soreness, pain: day.readiness?.pain?.value,
  warmup: Object.keys(day.warmup || {}).filter(i => day.warmup[i]).join(), results: day.exercises.map(ex => [ex.actual.rpe, ex.actual.reps, ex.notes].filter(v => v != null).join(' ')).join('|').replace(/\|+$/, '')
});

// What the page shows that day: the session's title, then each exercise with the numbers logged on it.
const shownOn = iso => state => {
  let lines;
  useOn(iso, state, '23:00', root => {
    const numbers = i => ['kg', 'sets', 'reps', 'rpe'].map(k => [k, root.querySelector(`#ex-${i}-${k}`)]).filter(([, el]) => el?.value && !el.hasAttribute('data-default')).map(([k, el]) => ` ${k} ${el.value}`);
    lines = [root.querySelector('.display-title').textContent, ...[...root.querySelectorAll('[data-ex]')].map((el, i) => el.querySelector('.acc-title').textContent.trim() + numbers(i).join(''))];
  });
  return lines;
};
const shown = shownOn(THU);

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
  assertEq(seen(synced(phone, laptop)), { status: 'partial', note: 'good', sleep: 3, warmup: '0', results: '9|7' });
});

test('[IB-106] a pain number on one device and the sleep on the other: the check-in has both', () => {
  const start = base();
  const phone = use(start, '08:00', page.tap('[data-pain-pill][data-val="6"]'), page.tap('[data-pill="soreness"][data-val="2"]'));
  const laptop = use(start, '09:00', page.tap('[data-pill="sleep"][data-val="4"]'));
  const day = synced(phone, laptop);
  assertEq([day.readiness.pain.value, day.readiness.soreness, day.readiness.sleep], [6, 2, 4]);
});

test('[IB-301] "Partial" tapped without signal is news for the other device, where the page had only filled it in', () => {
  const start = base(), phone = use(start, '08:00', page.tap('#markPartial')), laptop = use(start, '19:00', page.tap('[data-pill="sleep"][data-val="2"]'));
  const mark = state => markOf(onlyPlan(state).days[THU]), isNews = (state, other) => { let news; at(state, '20:00', () => { news = Storage.hasNewsFor(other); }); return news; };
  assertEq([mark(laptop), mark(phone)], [undefined, 'partial'], 'fixture');
  mergeState(phone, clone(laptop));
  assertEq([isNews(phone, laptop), isNews(laptop, phone)], [true, false]);
  assert(mergeState(laptop, clone(phone)), 'the laptop draws its page again');
  assertEq([mark(laptop), isNews(phone, laptop), isNews(laptop, phone)], ['partial', false, false]);
});

test('[IB-162] one finger, two plans and two devices: the last answer about pain counts, or the sorer one if they had not heard of each other', () => {
  let ids;
  const two = at(base(), '07:00', () => {
    ids = [Storage.activeId(), Storage.addPlan({ name: 'Boulder block', focus: 'boulder' })];
    Storage.setPlanSettings(ids[1], { startDate: '2026-11-30', anchorMode: 'startDate' });
  });
  const inPlan = (i, state, time, act) => use(at(state, time, () => Storage.setActivePlan(ids[i])), time, act);
  const pain = (i, state, time, value) => inPlan(i, state, time, page.tap(`[data-pain-pill][data-val="${value}"]`)), note = (i, state, time) => inPlan(i, state, time, page.set('#sessionNotes', 'x'));
  // What the page says in each of the two plans: the number, and whether it warns.
  const says = state => ids.map((id, i) => { let read; inPlan(i, state, '23:00', root => { read = `${root.querySelector('[data-pain-pill].active')?.dataset.val} ${!!root.querySelector('[data-signal-banner="painCheckIn"]')}`; }); return read; });
  const [clear, sore] = [['0 false', '0 false'], ['7 true', '7 true']];

  for (const [value, other, result] of [[7, 0, sore], [0, 7, clear]]) {
    const start = pain(0, pain(1, two, '08:00', value), '09:00', other);
    const phone = pain(1, start, '10:00', value), laptop = note(1, start, '11:00');
    let isNews;
    at(phone, '12:00', () => { isNews = Storage.hasNewsFor(laptop); });
    assertEq([says(both(phone, laptop, says)), isNews], [result, true], `${value}, ${other} in the other plan, and ${value} again`);
  }
  assertEq(says(both(pain(0, two, '10:00', 0), pain(1, two, '09:00', 7), says)), sore, 'one answer on each device');

  // An older version saves a day with a single date, also for what was entered hours before.
  const old = at(two, '12:00', () => {}), saved = (value, time) => ({ status: 'partial', sessionFeel: 3, readiness: { pain: { value } }, updatedAt: `${THU}T${time}:00.000Z` });
  Object.assign(old.plans[ids[0]].days, { [THU]: saved(0, '10:00') });
  Object.assign(old.plans[ids[1]].days, { [THU]: saved(7, '09:00') });
  assertEq([old, note(0, old, '20:00'), both(old, note(0, old, '20:00'), says)].map(says), [sore, sore, sore], 'days from an older version');

  // The clock was two hours ahead when the first answer was given.
  const ahead = pain(1, pain(0, two, '11:00', 0), '09:00', 7);
  assertEq([says(ahead), says(pain(0, ahead, '09:10', 0))], [sore, clear], 'a wrong clock');
});

test('[IB-106] the laptop knows only the first numbers: an entry beside them does not bring them back', () => {
  const pain = v => page.tap(`[data-pain-pill][data-val="${v}"]`), note = (i, text) => page.set(`textarea[data-ex-notes="${i}"]`, text);
  const start = use(base(), '17:00', page.set('#ex-0-rpe', '8'), page.set('#ex-0-reps', '2'), pain(1), page.tap('input[data-warmup="0"]'));
  const phone = use(start, '18:00', page.set('#ex-0-rpe', '9'), page.set('#ex-0-reps', '5'), pain(6), page.tap('input[data-warmup="0"]'));
  const laptop = use(start, '21:00', note(0, 'warm hall'), note(1, 'routes later'), page.tap('[data-pill="sleep"][data-val="4"]'), page.tap('input[data-warmup="1"]'));
  assertEq(seen(synced(phone, laptop)), { status: 'partial', note: '', sleep: 4, pain: 6, warmup: '1', results: '9 5 warm hall|routes later' });
});

test('[IB-106] a number that is emptied on the page is taken back, here and after a sync', () => {
  const kg = v => page.set('#ex-0-kg', v), rpe = v => page.set('#ex-0-rpe', v), numbers = state => onlyPlan(state).days[THU].exercises[0].actual;
  const written = use(base(), '17:00', kg('12'), rpe('8'));
  const emptied = use(written, '18:00', kg(''));
  assertEq([numbers(emptied), synced(written, emptied).exercises[0].actual], [{ rpe: 8 }, { rpe: 8 }]);
  let field;
  use(emptied, '19:00', root => { const el = root.querySelector('#ex-0-kg'); field = [el.hasAttribute('data-default') || el.value === '', root.querySelector('#ex-0-rpe').value]; });
  assertEq(field, [true, '8'], 'the page offers the suggestion again, or nothing');
  // What can't be read as a number is no reason to throw the stored one away.
  const garbled = use(written, '18:00', root => {
    const el = root.querySelector('#ex-0-kg');
    Object.defineProperty(el, 'value', { get: () => '' });
    Object.defineProperty(el, 'validity', { get: () => ({ badInput: true }) });
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assertEq(numbers(garbled), { kg: 12, rpe: 8 });
});

test('[IB-106] a number saved on a page that has not heard of the other device\'s numbers leaves those alone', () => {
  const start = use(base(), '17:00', page.set('#ex-0-kg', '12'), page.set('#ex-0-reps', '2'));
  const phone = use(start, '18:00', page.set('#ex-0-reps', '5'));
  // The field has the focus, so the page is not drawn again before it is left.
  const laptop = use(start, '19:00', root => { Storage.mergeRemote(clone(phone)); page.set('#ex-0-rpe', '9')(root); });
  assertEq(onlyPlan(laptop).days[THU].exercises[0].actual, { kg: 12, reps: 5, rpe: 9 });
});

test('[IB-106] two months after its last change a day drops the dates of its entries, and nothing else', () => {
  const day = state => onlyPlan(state).days[THU], state = use(base(), '17:00', page.set('#ex-0-rpe', '8'), page.set('#ex-0-kg', ''));
  const { at, ...rest } = day(state), later = days => withToday(addIsoDays(THU, days), () => elsewhere(state, () => {}));
  assert(Object.keys(at).length > 2, 'fixture');
  assertEq([day(later(59)).at, day(later(61))], [at, rest]);
  assert(!mergeState(clone(state), later(61)) && !mergeState(later(61), clone(state)), 'the two copies are the same day');
});

// A device that is opened again after two months, when its days have dropped their dates.
const monthsLater = state => withToday(addIsoDays(THU, 61), () => elsewhere(state, () => {}));

test('[IB-106] the laptop is opened after two months: it still gets what the phone had logged that day', () => {
  const start = base(), day = state => seen(onlyPlan(state).days[THU]);
  const phone = use(start, '18:00', page.set('#ex-0-rpe', '8'), page.set('#ex-1-reps', '6'), page.tap('#markCompleted')), laptop = use(start, '21:00', page.set('#sessionNotes', 'tired'));
  const all = both(phone, laptop, day), [old, copy] = [laptop, all].map(monthsLater);
  assertEq([day(all).results, day(all).note, day(all).status], ['8|6', 'tired', 'completed'], 'fixture');
  assertEq(day(both(old, copy, day)), day(all));
  assert(mergeState(clone(old), clone(copy)), 'and that is news for a synced copy without it');
});

test('[IB-106] what was taken back stays away after two months as well', () => {
  const entered = use(base(), '17:00', page.set('#ex-0-kg', '55'), page.set('#ex-0-rpe', '8'), page.set('#sessionNotes', 'wrong day'), page.tap('[data-pill="sessionFeel"][data-val="5"]'), page.tap('#markCompleted'));
  const back = use(entered, '18:00', page.set('#ex-0-kg', ''), page.set('#sessionNotes', ''), page.tap('[data-pill="sessionFeel"][data-val="3"]'), page.tap('#markPartial'));
  const day = state => { const { exercises: [hang], sessionNotes, sessionFeel, status } = onlyPlan(state).days[THU]; return [hang.actual.kg ?? '', hang.actual.rpe, sessionNotes, sessionFeel, status]; };
  assertEq([day(entered), day(back)], [[55, 8, 'wrong day', 5, 'completed'], ['', 8, '', 3, 'partial']], 'fixture');
  assertEq(day(both(monthsLater(entered), monthsLater(back), day)), day(back));
  // The phone's clock was wrong for one start of the app.
  assertEq(day(both(entered, monthsLater(back), day)), day(back));
  const { at } = onlyPlan(monthsLater(back)).days[THU];
  assertEq(Object.keys(at).sort(), ['*', 'exercises/Thursday max hangs (intro)/kg', 'sessionFeel', 'sessionNotes', 'status', 'updatedAt'], 'only the dates that are needed for that');
});

test('[IB-287] a choice that was undone stays undone after a sync', () => {
  const tired = use(base(), '08:00', checkIn(1, 1, 1)), undo = page.tap('[data-undo]');
  for (const choice of ['accept', 'decline']) {
    const chosen = use(tired, '08:05', page.tap(`[data-readiness-swap-${choice}]`)), undone = use(chosen, '08:06', undo);
    const flags = state => { const { acceptedReadinessSwap, declinedReadinessSwap } = onlyPlan(state).days[THU]; return [acceptedReadinessSwap || null, declinedReadinessSwap || null]; };
    assert(flags(chosen).includes(true), 'fixture');
    assertEq(flags(both(chosen, undone, flags)), [null, null], choice);
    assertEq(shown(both(chosen, undone, shown)), shown(tired), choice);
  }
});

test('[IB-286] an answer that was taken back stays away, here and after a sync, until it is given again', () => {
  const taps = [checkIn(2, 3, 4), page.tap('[data-pill="sessionFeel"][data-val="5"]'), page.tap('[data-pain-pill][data-val="4"]'), page.tap('#markMissed')];
  const given = use(base(), '08:00', ...taps), back = use(given, '09:00', ...taps);
  const answers = state => { const { readiness, sessionFeel, status } = onlyPlan(state).days[THU]; return [sorted(readiness), sessionFeel, status]; };
  const all = [{ fatigue: 4, pain: { value: 4 }, sleep: 2, soreness: 3 }, 5, 'missed'], none = [{ pain: {} }, null, null];
  assertEq([given, back].map(answers), [all, none], 'fixture');
  assertEq(answers(both(given, back, answers)), none);
  assertEq(answers(both(monthsLater(given), monthsLater(back), answers)), none, 'after two months as well');
  assertEq(answers(both(back, use(given, '10:00', page.tap('[data-pill="sleep"][data-val="1"]')), answers)), [{ pain: {}, sleep: 1 }, null, null], 'a later one from the other device counts');
  assertEq(answers(both(given, use(back, '10:00', ...taps), answers)), all);
});

test('[IB-106] one device: the copy it wrote before does not undo a note that was cleared, or a number corrected with it', () => {
  const note = text => page.set('textarea[data-ex-notes="1"]', text), rpe = v => page.set('#ex-0-rpe', v);
  const written = use(base(), '17:00', rpe('8'), note('partner is sick'));
  for (const acts of [[note(''), rpe('9')], [rpe('9'), note('')]]) assertEq(seen(synced(written, use(written, '18:00', ...acts))).results, '9');
  const moved = use(written, '18:00', note(''), page.set('textarea[data-ex-notes="0"]', 'partner is sick'));
  assertEq(seen(synced(written, moved)).results, '8 partner is sick');
});

test('[IB-106] what was taken back stays away, and is not filled in again from the older copy', () => {
  const start = use(base(), '17:00', page.set('#sessionNotes', 'wrong day'), page.set('textarea[data-ex-notes="0"]', 'wrong too'), page.set('#ex-0-rpe', '8'));
  const laptop = use(start, '18:00', page.set('#sessionNotes', ''), page.set('textarea[data-ex-notes="0"]', ''));
  const day = synced(start, laptop);
  assertEq([day.sessionNotes, day.exercises[0].notes, day.exercises[0].actual.rpe], ['', '', 8]);
  const again = use(laptop, '19:00', page.tap('[data-pill="sleep"][data-val="4"]'));
  assertEq(synced(start, again).sessionNotes, '', 'nor after another entry');
});

test('[IB-106] a day whose only entry was taken back is not turned back into the day it was, by the copy that still has it', () => {
  // Tuesday's drill, a note on the climbing, and what was chosen after that.
  const start = base();
  const note = text => page.set('textarea[data-ex-notes="1"]', text);
  const written = use(start, '17:00', note('sore'));
  assert(!synced(written, use(written, '18:00', note(''))).exercises[1].notes, 'a note');
  const TUE = '2026-12-08', drill = root => root.querySelector('[data-drill-pill="flagging"]:not([data-drill-slug="warmup"])').click();
  const chosen = useOn(TUE, start, '17:00', drill), unchosen = useOn(TUE, chosen, '18:00', drill);
  const skill = state => onlyPlan(state).days[TUE].exercises.find(ex => ex.kind === 'skill').actual;
  assertEq([skill(chosen).drill, skill(both(chosen, unchosen, skill))], ['flagging', { drill: null, done: false }], 'a drill');
  const no = page.tap('[data-belayer="no"]'), answered = use(use(written, '18:00', note('')), '19:00', no);
  assert(shown(answered)[0] !== shown(written)[0], 'fixture: the answer can be given again');
  assertEq(shown(both(written, answered, shown)), shown(answered), 'and the answer given after that stays');
  const light = use(written, '18:00', note(''), checkIn(1, 1, 1), swap);
  assert(shown(light)[0] !== shown(written)[0], 'fixture: a light day');
  assertEq(shown(both(written, light, shown)), shown(light), 'and so does the light day');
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
  assertEq(shown(both(corrected, answered, shown))[0], shown(answered)[0], 'and the answer counts');
});

test('[IB-106] the two devices show another session that day: the newer one stays, and the results of both', () => {
  const day = (time, sessionId, exercises) => withToday(THU, () => elsewhere(plan, () => Storage.setDay(THU, { exercises }, { sessionId, status: 'partial' })), time);
  const ex = (name, actual, notes) => ({ name, kind: 'x', actual, ...(notes && { notes }) });
  const plan = base();
  const bouldering = day('18:00', 'limit', [ex('Hangs', { rpe: 8 }), ex('Limit', { rpe: 9 }), ex('Core', {})]);
  const lead = day('19:00', 'lead', [ex('Hangs', { reps: 5 }), ex('Routes', { rpe: 7 }, 'pumped')]);
  const both = synced(bouldering, lead);
  assertEq([both.sessionId, both.exercises], ['lead', [ex('Hangs', { rpe: 8, reps: 5 }), ex('Routes', { rpe: 7 }, 'pumped'), ex('Limit', { rpe: 9 })]]);
});

test('[IB-106] "Belayer today?" goes with the session that was trained, not with a later or earlier answer elsewhere', () => {
  // Without an answer it is a lead week.
  const start = base(), no = page.tap('[data-belayer="no"]');
  const phone = use(start, '18:00', page.set('#ex-0-rpe', '8'), page.set('#ex-1-rpe', '7'));
  const trained = shown(phone);
  assert(/ 8$/.test(trained[1]) && / 7$/.test(trained[2]), `fixture: ${trained}`);
  for (const time of ['08:00', '21:00']) {
    const laptop = use(start, time, no);
    assert(shown(laptop)[0] !== shown(start)[0], 'fixture: the answer changes the session');
    assertEq(shown(both(phone, laptop, shown)), trained, `answered at ${time} on a laptop that had not heard of the session`);
  }
  const completed = use(start, '18:00', page.tap('#markCompleted'));
  assertEq(shown(both(completed, use(start, '08:00', no), shown)), shown(completed), 'marked as completed, without numbers');
  const takenBack = use(completed, '19:00', page.tap('#markMissed'), no);
  assert(shown(takenBack)[0] !== shown(completed)[0], 'fixture: the answer can be given again');
  assertEq(shown(both(completed, takenBack, shown)), shown(takenBack), 'no longer completed, and answered after that');
  // Until then it is the last answer that counts, on every device. The hangs come first in both sessions.
  const hangs = use(start, '10:00', page.set('#ex-0-rpe', '8')), laptop = use(hangs, '12:00', no);
  assertEq(shown(both(hangs, laptop, shown)), shown(laptop), 'only the hangs were done');
  assert(/ 8$/.test(shown(laptop)[1]), `the hangs keep their effort: ${shown(laptop)}`);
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

test('[IB-248] the weekly step of that return, which the app takes by itself, undoes neither a stop nor a new start on the other device', () => {
  const WEEK = '2026-12-17', pain = v => page.tap(`[data-pain-pill][data-val="${v}"]`), tweak = state => state.globalBenchmarks.fingerTweak;
  const change = (state, iso, next) => withToday(iso, () => elsewhere(state, () => Storage.setGlobalBenchmarks({ fingerTweak: next(tweak(Storage.raw())) })), '10:00');
  const start = change(base(), THU, () => TweakReturn.arm(THU, 0.85));
  // The phone has not heard of the laptop. Its check-in is clear, and a week is up.
  const phone = useOn(WEEK, start, '18:00', pain(0));
  assertEq([tweak(start), tweak(phone)].map(state => state.ceilingPct), [0.85, 0.86], 'fixture');
  for (const next of [state => TweakReturn.stop(state, WEEK), () => TweakReturn.arm(WEEK, 0.85)]) {
    const laptop = change(start, WEEK, next);
    assertEq(tweak(both(phone, laptop, tweak)), tweak(laptop));
  }
  assertEq(tweak(both(phone, start, tweak)), tweak(phone), 'the step gets to the other device');
  const corrected = useOn(WEEK, phone, '18:05', pain(5)), weigh = state => withToday(WEEK, () => elsewhere(state, () => Storage.setGlobalBenchmarks({ bodyweight: 71 })), '19:00');
  assertEq(tweak(corrected).ceilingPct, 0.85, 'fixture');
  for (const other of [phone, weigh(phone), both(phone, weigh(start), tweak)]) assertEq(tweak(both(corrected, other, tweak)), tweak(corrected), 'and so does one that is taken back, because the check-in was corrected');
  // A week later there has been a step already.
  const LATER = '2026-12-24', stopped = change(phone, LATER, state => TweakReturn.stop(state, LATER)), next = useOn(LATER, phone, '18:00', pain(0));
  assertEq(tweak(next).ceilingPct, 0.87, 'fixture');
  assertEq(tweak(both(next, stopped, tweak)), tweak(stopped));
  // Both start one without signal. A step in the one that loses says nothing about the one that stays.
  const go = (state, time, act) => withToday(WEEK, () => elsewhere(state, act), time), arm = (time, pct) => go(base(), time, () => Storage.setGlobalBenchmarks({ fingerTweak: TweakReturn.arm(WEEK, pct) }));
  const step = (state, time, ceilingPct) => go(state, time, () => Storage.stepFingerTweak({ ...tweak(state), ceilingPct })), [older, newer] = [arm('08:00', 0.9), arm('09:00', 0.85)];
  const lost = both(step(older, '11:00', 0.91), newer, tweak), back = step(newer, '10:00', 0.83);
  assertEq([lost, both(lost, back, tweak)].map(state => tweak(state).ceilingPct), [0.85, 0.83], 'one step back after pain, before that');
  // An older version only knows one date, so a step has to move it.
  assert(back.globalBenchmarks.at.fingerTweak > newer.globalBenchmarks.at.fingerTweak, JSON.stringify(back.globalBenchmarks.at));
  // On the laptop it leaves the date of the start as it was, or there is none. Then it gets the update.
  const byOlder = (state, made) => {
    const saved = clone(made), start = state.globalBenchmarks.at['fingerTweak/start'];
    if (start) saved.globalBenchmarks.at['fingerTweak/start'] = start; else delete saved.globalBenchmarks.at['fingerTweak/start'];
    return saved;
  };
  const FRI = '2026-12-18', stoppedFirst = change(start, WEEK, state => TweakReturn.stop(state, WEEK)), anew = byOlder(start, change(start, FRI, () => TweakReturn.arm(FRI, 0.85)));
  assertEq(tweak(both(stoppedFirst, anew, tweak)), tweak(anew), 'started again there after the stop here: the new cap counts');
  const noDate = { globalBenchmarks: { at: {} } };
  for (const running of [start, byOlder(noDate, start)]) {
    const stepped = useOn(WEEK, running, '18:00', pain(0));
    assertEq(tweak(stepped).ceilingPct, 0.86, 'fixture');
    for (const next of [state => TweakReturn.stop(state, WEEK), () => TweakReturn.arm(WEEK, 0.85)]) {
      const laptop = byOlder(running, change(running, WEEK, next));
      assertEq(tweak(both(stepped, laptop, tweak)), tweak(laptop), 'and no step undoes what was done there');
    }
  }
  // Three on one day: started, stopped a little later, and started there. The last one counts, whatever meets first.
  const halted = go(older, '08:30', () => Storage.setGlobalBenchmarks({ fingerTweak: TweakReturn.stop(tweak(Storage.raw()), WEEK) })), there = byOlder(noDate, newer);
  assertEq(tweak(both(both(older, there, tweak), halted, tweak)), tweak(there));
});

test('[IB-243] a pull-up result that turns into a copied one while the app is open: two copies do not send it back and forth', async () => {
  const D = '2026-12-21', T = `${D}T18:00:00.000Z`, hang = { name: 'Max 10s hang on 20mm edge', kind: 'test', actual: { kg: 23 } };
  const plan = (id, startDate, sessionId, pullup) => ({ id, name: id, createdAt: startDate, updatedAt: T, settings: { startDate, cycleWeeks: 12, updatedAt: T }, days: { [D]: { sessionId, status: 'completed', updatedAt: T, exercises: [hang, { name: '1RM weighted pull-up', kind: 'test', ...pullup }] } } });
  const state = {
    version: 6, activePlanId: 'winter', globalSettings: {}, deletedPlans: {},
    plans: { autumn: plan('autumn', '2026-09-28', 'post-goal-retest', { optional: true, actual: {} }), winter: plan('winter', D, 'mon-cycle-test', { actual: { kg: 31 } }) },
    globalBenchmarks: { bodyweight: 70, maxHang20mm: 23, pullup1RM: 31, history: [{ date: '2026-11-02', maxHang20mm: 21, pullup1RM: 31 }, { date: D, maxHang20mm: 23, pullup1RM: 31 }], updatedAt: T, at: { history: T, updatedAt: T } }
  };
  await phone({ prepare() { localStorage.setItem(KEY, JSON.stringify(state)); Storage.init(); server.write('me', state); } }, async it => {
    await it.synced();
    Storage.deletePlan('winter'); // it had the real test of that day
    await it.until(() => !server.read('me').plans.winter);
    await it.synced();
    const before = server.transactions;
    await sleep(150); // the save delay, many times over
    assertEq([server.transactions - before, /^synced/.test(it.status)], [0, true]);
  });
});

test('[IB-045] a red flag ticked on one device shows on the other one, until it says there that the finger has been checked', () => {
  const inScreen = sel => () => document.querySelector(`[data-tweak-screen] ${sel}`).click(), state = all => { const { startedAt, ...flag } = all.globalBenchmarks.fingerFlag ?? {}; return flag; };
  const shows = (all, time) => { let found; use(all, time, root => { found = !!root.querySelector('[data-red-flag]'); }); return found; };
  const start = base();
  const phone = use(start, '18:00', page.tap('[data-tweak-start]'), inScreen('[data-tweak-flagged]'), inScreen('[data-close]'));
  const laptop = withToday(THU, () => elsewhere(start, () => Storage.setGlobalBenchmarks({ bodyweight: 71 })), '19:00');
  const synced = both(phone, laptop, state);
  assertEq([state(synced), shows(synced, '20:00')], [{ flaggedAt: THU }, true], 'the later bodyweight says nothing about the finger');
  const checked = use(synced, '21:00', page.tap('[data-red-flag-checked]'), inScreen('[data-tweak-checked]'));
  assertEq([state(both(phone, checked, state)), shows(both(phone, checked, state), '22:00')], [{ flaggedAt: THU, checkedAt: THU }, false], 'the older copy does not bring it back');
});

test('[IB-045] a red flag ticked without signal stays when the other device ends the return after it', () => {
  const start = at(base(), '10:00', () => Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: '2026-11-02', ceilingPct: 0.92 } }));
  const phone = at(start, '18:00', () => Storage.setGlobalBenchmarks({ fingerFlag: { flaggedAt: THU } }));
  const laptop = at(start, '19:00', () => Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: '2026-11-02', ceilingPct: 0.92, endedAt: THU } }));
  const { globalBenchmarks } = both(phone, laptop, ({ globalBenchmarks: { fingerFlag, fingerTweak } }) => [fingerFlag, fingerTweak]);
  assertEq([globalBenchmarks.fingerFlag, globalBenchmarks.fingerTweak.endedAt], [{ flaggedAt: THU }, THU]);
});

test('[IB-045] a return that was started again without signal is not ended by a check-in on the device that had not heard of it', () => {
  const tweak = { armedAt: '2026-11-02', ceilingPct: 0.91, lastRampIso: '2026-11-23', redFlagsAckAt: '2026-11-02', crimpAt: '2026-11-30' };
  const again = { armedAt: tweak.armedAt, ceilingPct: 0.85, lastRampIso: THU, redFlagsAckAt: THU }, tweakOf = state => state.globalBenchmarks.fingerTweak;
  const known = () => Storage.setGlobalBenchmarks({ fingerTweak: tweak });
  // Once with a clock that was days ahead when the first of them was saved: then what comes next has the same date on both.
  for (const start of [at(base(), '10:00', known), withToday('2026-12-13', () => elsewhere(base(), known))]) {
    const phone = at(start, '18:00', () => Storage.setGlobalBenchmarks({ fingerTweak: again }));
    const laptop = at(start, '19:00', () => Storage.setGlobalBenchmarks({ fingerTweak: { ...tweak, endedAt: '2026-12-11' } }));
    const synced = both(phone, laptop, tweakOf);
    assertEq(tweakOf(synced), again);
    // An older version of the app goes by the dates alone. It must agree, or the two would send it back and forth.
    const [{ at: dates }, { at: before }] = [synced, laptop].map(state => state.globalBenchmarks);
    assert(['fingerTweak', 'fingerTweak/start'].every(path => dates[path] > before[path]) && dates.updatedAt >= dates.fingerTweak, JSON.stringify([dates, before]));
    assertEq([mergeState(clone(synced), clone(laptop)), tweakOf(both(synced, laptop, tweakOf)), tweakOf(both(synced, phone, tweakOf))], [false, again, again], 'and that settles it');
    // What comes after the restart counts by its date again.
    const stopped = at(synced, '20:00', () => Storage.setGlobalBenchmarks({ fingerTweak: { ...again, stoppedAt: THU } }));
    assertEq(tweakOf(both(stopped, synced, tweakOf)).stoppedAt, THU);
  }
});

test('[IB-045] a return that an older version of the app started again on the same day is not lost to the first start', () => {
  const inScreen = sel => () => document.querySelector(`[data-tweak-screen] ${sel}`).click(), start = [page.tap('[data-tweak-start]'), inScreen('[data-tweak-none]')];
  const stop = [page.tap('[data-tweak-stop]'), page.tap('[data-tweak-stop-yes]')], stoppedAt = state => state.globalBenchmarks.fingerTweak.stoppedAt ?? null;
  const stopped = use(use(base(), '08:00', ...start), '09:00', ...stop);
  // It stores only the day of a start.
  const older = at(stopped, '19:00', () => Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: THU, ceilingPct: 0.85, lastRampIso: THU, redFlagsAckAt: THU } }));
  const synced = both(older, stopped, stoppedAt);
  assertEq([stoppedAt(stopped), stoppedAt(synced)], [THU, null], 'it runs');
  const again = use(use(synced, '20:00', ...stop), '21:00', ...start);
  assertEq(stoppedAt(both(again, use(synced, '20:30', ...stop), stoppedAt)), null, 'and a start of this version after that one counts');
});

test('[IB-045] the last start counts, also after one that a wrong clock dated ahead, and a new red flag is not closed by the answer to an older one', () => {
  const inScreen = sel => () => document.querySelector(`[data-tweak-screen] ${sel}`).click();
  const start = [page.tap('[data-tweak-start]'), inScreen('[data-tweak-none]')], checked = [page.tap('[data-red-flag-checked]'), inScreen('[data-tweak-checked]')];
  const stop = [page.tap('[data-tweak-stop]'), page.tap('[data-tweak-stop-yes]')];
  const flag = [page.tap('[data-tweak-start]'), inScreen('[data-tweak-flagged]'), inScreen('[data-close]')];
  const [tweakOf, flagOf] = ['fingerTweak', 'fingerFlag'].map(key => state => { const { armedAt, flaggedAt, checkedAt } = state.globalBenchmarks[key]; return [armedAt ?? flaggedAt, checkedAt ?? null]; });
  const ahead = useOn('2026-12-17', base(), '10:00', ...start);
  assertEq(tweakOf(both(use(ahead, '18:00', ...stop, ...start), ahead, tweakOf)), [THU, null], 'a return');
  const flagged = useOn('2026-12-17', base(), '10:00', ...flag), again = use(use(flagged, '17:00', ...checked), '18:00', ...flag);
  assertEq(flagOf(both(again, flagged, flagOf)), [THU, null], 'a red flag');
  // The phone has no signal: checked on Wednesday, ticked again on Thursday. The laptop only knows Monday's.
  const monday = useOn('2026-12-07', base(), '18:00', ...flag), phone = use(useOn('2026-12-09', monday, '18:00', ...checked), '18:00', ...flag);
  assertEq(flagOf(both(phone, useOn('2026-12-11', monday, '18:00', ...checked), flagOf)), [THU, null], 'a new one');
  // A return that goes on after a check-up has started again. The laptop stops it as it was.
  const running = useOn('2026-12-07', base(), '18:00', ...start), worse = [page.tap('[data-tweak-worse]'), ...flag.slice(1)], stoppedAt = state => state.globalBenchmarks.fingerTweak.stoppedAt ?? null;
  const stopped = useOn('2026-12-11', running, '18:00', ...stop);
  assertEq([stoppedAt(stopped), stoppedAt(both(use(running, '18:00', ...worse, ...checked), stopped, stoppedAt))], ['2026-12-11', null], 'going on');
});

test('[IB-045] a return that was stopped without signal, or a red flag that was checked, stays so, whichever device syncs first', () => {
  const inScreen = sel => () => document.querySelector(`[data-tweak-screen] ${sel}`).click();
  const begin = { fingerTweak: [page.tap('[data-tweak-start]'), inScreen('[data-tweak-none]')], fingerFlag: [page.tap('[data-tweak-start]'), inScreen('[data-tweak-flagged]'), inScreen('[data-close]')] };
  const end = { fingerTweak: [page.tap('[data-tweak-stop]'), page.tap('[data-tweak-stop-yes]')], fingerFlag: [page.tap('[data-red-flag-checked]'), inScreen('[data-tweak-checked]')] };
  for (const key of ['fingerTweak', 'fingerFlag']) {
    const says = state => { const { armedAt, flaggedAt, stoppedAt, checkedAt } = state.globalBenchmarks[key]; return [armedAt ?? flaggedAt, stoppedAt ?? checkedAt ?? null]; };
    // Both know the first one. The phone ends it, begins the next one and syncs, and the laptop doesn't hear of that.
    const first = useOn('2026-12-07', base(), '18:00', ...begin[key]), next = useOn('2026-12-09', useOn('2026-12-08', first, '18:00', ...end[key]), '18:00', ...begin[key]);
    const phone = use(next, '18:00', ...end[key]), laptop = use(first, '20:00', ...end[key]);
    assertEq([next, phone, laptop].map(says), [['2026-12-09', null], ['2026-12-09', THU], ['2026-12-07', THU]], 'fixture');
    const synced = both(next, laptop, says);
    assertEq(says(synced), says(next), 'the laptop knows nothing of the next one');
    const settled = both(phone, synced, says);
    assertEq([says(settled), says(both(both(next, phone, says), laptop, says))], [says(phone), says(phone)], key);
    // An older version goes by the dates alone, so what was ended needs the later one.
    assert(settled.globalBenchmarks.at[key] > synced.globalBenchmarks.at[key], JSON.stringify([settled, synced].map(state => state.globalBenchmarks.at)));
    assertEq(mergeState(clone(settled), clone(synced)), false, 'and that settles it');
    // Only a new start follows, also at once.
    assertEq(says(both(use(settled, '20:01', ...begin[key]), synced, says)), [THU, null]);
  }
});

test('[IB-248][IB-045] the weekly step of a return is not lost because the other device had ended an older one', () => {
  const inScreen = sel => () => document.querySelector(`[data-tweak-screen] ${sel}`).click(), start = inScreen('[data-tweak-none]');
  const says = state => { const { startedAt, ceilingPct, stoppedAt } = state.globalBenchmarks.fingerTweak; return [startedAt.slice(0, 10), ceilingPct, stoppedAt ?? null]; };
  // The phone starts the return again without signal, and the laptop stops it as it was. Then both hear of each other.
  const first = useOn('2026-11-30', base(), '18:00', page.tap('[data-tweak-start]'), start), again = useOn('2026-12-01', first, '18:00', page.tap('[data-tweak-worse]'), start);
  const synced = both(again, useOn('2026-12-02', first, '18:00', page.tap('[data-tweak-stop]'), page.tap('[data-tweak-stop-yes]')), says);
  assertEq(says(synced), ['2026-12-01', 0.85, null]);
  // The next week brings a step on the phone, which has not synced since.
  const phone = use(again, '18:00', page.tap('[data-pain-pill][data-val="0"]'));
  assertEq([says(phone), says(both(phone, synced, says))], [['2026-12-01', 0.86, null], ['2026-12-01', 0.86, null]]);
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

test('[IB-179] the end of the last cycle, for the retest after it, goes with the dates of the next one', () => {
  // The plan is over on Sunday 21 February 2027. What each copy says: the next first Monday, and the days with the retest.
  const MON = '2027-02-22', start = base();
  const plan = startDate => [page.tap('[data-cycle-open]'), page.set('#newCycleStartDate', startDate), page.tap('[data-cycle-start]'), () => sessionStorage.removeItem('todaySelectedDate')];
  const says = state => {
    const { settings } = onlyPlan(state), days = Array.from({ length: 40 }, (_, i) => addIsoDays(MON, i - 9));
    return [settings.startDate, ...days.filter(iso => Program.build({ days: {}, settings }, iso).sessionId === 'post-goal-retest')];
  };
  const week = days => Array.from({ length: days }, (_, i) => addIsoDays(MON, i));
  const phone = useOn(MON, start, '18:00', ...plan('2027-03-08'));
  assertEq(says(phone), ['2027-03-08', ...week(7)], 'fixture');
  assertEq(says(both(phone, useOn(MON, start, '19:00', page.set('#ex-0-kg', '24')), says)), says(phone), 'a laptop that only had the retest open');
  assertEq(says(both(phone, useOn(MON, start, '19:00', ...plan('2027-03-01')), says)), ['2027-03-01', ...week(7)], 'planned on both: the later one');
  // An older version of the app stores no such end, and one that is left from before doesn't mix with its dates.
  const old = clone(start);
  delete onlyPlan(old).settings.previousEnd;
  assertEq(says(both(phone, old, says)), says(phone));
  const set = (state, time, patch) => withToday(MON, () => elsewhere(state, () => Storage.setPlanSettings(Storage.activeId(), patch)), time);
  assertEq(says(both(phone, set(old, '19:00', { startDate: '2027-03-01' }), says)), ['2027-03-01'], 'its dates, saved later, count as a whole');
});

// The laptop has a form of Profile open when the phone's copy comes in.
const inProfile = (state, time, incoming, open, ...acts) => at(state, time, () => {
  const root = document.body.appendChild(document.createElement('div'));
  try {
    renderProfile(root);
    root.querySelector(open).click();
    Storage.mergeRemote(clone(incoming));
    for (const act of acts) act(document.querySelector('.wizard') || root);
  } finally { root.remove(); document.querySelector('.wizard')?.remove(); }
});

// Two devices that share the empty first plan. The wizard, all the way through, and what is done on its page with the maxes.
const unused = () => withToday('2026-11-30', () => elsewhere(null, () => {}));
const newPlan = (...acts) => { const next = page.tap('[data-ob="next"]'); return ['#new-plan-btn', next, next, ...acts, next, page.tap('[data-cal-date]'), next, next]; };

test('[IB-106] a form that was open while the other device\'s change came in saves only what was changed in it', () => {
  const start = at(base(), '10:00', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }));
  const maxes = state => { const { bodyweight, maxHang20mm, pullup1RM } = state.globalBenchmarks; return [bodyweight, maxHang20mm, pullup1RM]; };
  const tested = at(start, '18:00', () => Storage.saveRetestBenchmarks({ maxHang20mm: 27, pullup1RM: 36 }, THU));
  const toggle = page.tap('[data-bench-toggle]');
  assertEq(maxes(both(tested, inProfile(start, '19:00', tested, '[data-bench-toggle]', page.set('[data-bench-input="bodyweight"]', '71'), toggle), maxes)), [71, 27, 36]);
  assertEq(maxes(both(tested, inProfile(start, '19:00', tested, '[data-bench-toggle]', page.tap('[data-bench-field="bodyweight"][data-bench-step="+"]'), page.set('[data-bench-input="pullup1RM"]', ''), toggle), maxes)),
    [70.5, 27, null], 'the steppers, and a field that was emptied');

  // The editor stays open when a value below zero is declined. What it saved then is not saved again.
  const weighed = at(start, '20:00', () => Storage.setGlobalBenchmarks({ bodyweight: 72 })), confirmed = stubConfirm(false);
  try {
    const saved = inProfile(start, '19:00', null, '[data-bench-toggle]', page.set('[data-bench-input="bodyweight"]', '71'), page.set('[data-bench-input="maxHang20mm"]', '-5'), toggle,
      () => Storage.mergeRemote(clone(weighed)), toggle);
    assertEq([confirmed.asked.length, maxes(saved)], [1, [72, 20, 30]]);
  } finally { confirmed.restore(); }

  const plan = state => { const { name, focus, settings: { startDate, cycleWeeks, extensions } } = onlyPlan(state); return [name, focus, startDate, cycleWeeks, extensions.length]; };
  const moved = at(start, '18:00', () => { Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-12-14', extensions: [{ from: '2027-01-11', days: 7 }] }); Storage.updatePlan(Storage.activeId(), { focus: 'sport' }); });
  const save = page.tap('#pf-save'), open = '[data-action="edit"]';
  assertEq(plan(both(moved, inProfile(start, '19:00', moved, open, page.set('#pf-name', 'Winter'), save), plan)), ['Winter', 'sport', '2026-12-14', 12, 1]);
  assertEq(plan(both(moved, inProfile(start, '19:00', moved, open, page.set('#pf-cycleWeeks', '14'), save), plan)), ['Plan 1', 'sport', '2026-12-14', 14, 1]);
  // How the dates are set belongs to a date that is chosen in the form.
  const comp = at(start, '18:00', () => Storage.setPlanSettings(Storage.activeId(), { anchorMode: 'compDate', compDate: '2027-03-20', startDate: null }));
  const dates = state => { const { anchorMode, startDate, compDate } = onlyPlan(state).settings; return [anchorMode, startDate, compDate]; };
  const chosen = page.tap('[data-anchor-pane="startDate"] [data-date="2026-12-14"]'), later = page.tap('[data-anchor-pane="startDate"] [data-dp-nav="1"]');
  assertEq(dates(both(comp, inProfile(start, '19:00', comp, open, later, chosen, save), dates)), ['startDate', '2026-12-14', null]);
  // The first plan's own colour is none of those in the form.
  const color = state => onlyPlan(state).color, painted = inProfile(start, '18:00', null, open, root => root.querySelectorAll('.color-swatch')[3].click(), save);
  assert(color(painted) !== color(start), 'fixture');
  assertEq(color(both(painted, inProfile(start, '19:00', null, open, page.set('#pf-name', 'Winter'), save), color)), color(painted), 'the colour');

  const step = page.tap('[data-ob="next"]'), pull = page.set('[data-max-input="pullMaxKg"]', '33');
  const added = inProfile(start, '19:00', tested, '#new-plan-btn', step, step, pull, step, page.tap('[data-cal-date]'), step, step);
  assertEq(Object.keys(added.plans).length, 2, 'fixture: a second plan was made');
  assertEq(maxes(added), [70, 27, 33], 'the dialog for a new plan');
});

test('[IB-107] a plan that is deleted while its form is open: the form closes, and nothing is saved', () => {
  const start = at(base(), '10:00', () => Storage.addPlan({ name: 'Second' })), id = Object.values(start.plans).find(({ name }) => name === 'Second').id;
  const edit = `[data-action="edit"][data-pid="${id}"]`, rename = page.set('#pf-name', 'Spring'), forms = [], look = root => forms.push(!!root.querySelector('#pf-save')), confirmed = stubConfirm(true);
  try {
    const gone = at(start, '18:00', () => Storage.deletePlan(id));
    const there = inProfile(start, '19:00', gone, edit, rename, look, page.tap('#pf-save'), look, () => assertEq([...document.querySelectorAll('.toast')].at(-1).textContent, 'Not saved: this plan was deleted in the meantime.'));
    const here = inProfile(start, '19:00', start, edit, rename, page.tap(`[data-action="delete"][data-pid="${id}"]`), look);
    assertEq([there, here].map(plansOf), [['Plan 1 *'], ['Plan 1 *']]);
  } finally { confirmed.restore(); }
  assertEq(forms, [true, false, false]);
});

test('[IB-107] a new length on one device leaves the name and the focus set on the other one alone', () => {
  const start = base(), plan = state => { const { name, focus, archived, settings } = onlyPlan(state); return [name, focus, archived, settings.cycleWeeks]; };
  const change = (state, time, patch) => at(state, time, () => Storage.updatePlan(Storage.activeId(), patch));
  const phone = change(start, '18:00', { name: 'Sport now', focus: 'sport' });
  const laptop = inProfile(start, '19:00', start, '[data-action="edit"]', page.set('#pf-cycleWeeks', '14'), page.tap('#pf-save'));
  assertEq(plan(both(phone, laptop, plan)), ['Sport now', 'sport', false, 14]);
  assertEq(plan(both(phone, change(start, '19:00', { focus: 'boulder' }), plan)), ['Sport now', 'boulder', false, 12], 'each of them goes by itself');
});

test('[IB-106] a max that was tested counts from the test, also if it is the one that was stored', () => {
  const start = at(base(), '10:00', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }));
  const typed = at(start, '17:00', () => Storage.setGlobalBenchmarks({ maxHang20mm: 25, bodyweight: 71 }));
  const tested = at(start, '18:00', () => Storage.saveRetestBenchmarks({ maxHang20mm: 20, pullup1RM: 30 }, THU));
  const { globalBenchmarks } = both(typed, tested, state => [state.globalBenchmarks.maxHang20mm, state.globalBenchmarks.bodyweight]);
  assertEq([globalBenchmarks.maxHang20mm, globalBenchmarks.bodyweight], [20, 71]);
});

test('[IB-247] a test result that was corrected stays corrected, also if the other device then saves the other lift', () => {
  // The hang was a typo. The phone corrects it without signal, and Today saves every lift that has a result on its page.
  const save = (state, time, iso, lifts) => withToday(iso, () => elsewhere(state, () => Storage.saveRetestBenchmarks(lifts, iso)), time);
  const says = ({ globalBenchmarks: { maxHang20mm, pullup1RM, history } }) => [maxHang20mm, pullup1RM, ...history.map(test => `${test.date} ${test.maxHang20mm} ${test.pullup1RM}`)];
  const start = save(base(), '17:00', THU, { maxHang20mm: 30, pullup1RM: 36 }), phone = save(start, '18:00', THU, { maxHang20mm: 20, pullup1RM: 36 });
  const sameDay = save(start, '19:00', THU, { maxHang20mm: 30, pullup1RM: 38 }), nextDay = save(start, '19:00', '2026-12-11', { pullup1RM: 38 });
  assertEq(says(both(phone, sameDay, says)), [20, 38, `${THU} 20 38`]);
  assertEq(says(both(phone, nextDay, says)), [20, 38, `${THU} 20 36`, '2026-12-11 null 38']);
  // An older version of the app dates the whole list, and leaves the dates of the results as they were.
  const old = clone(phone), dates = old.globalBenchmarks.at, weighed = at(start, '19:00', () => Storage.setGlobalBenchmarks({ bodyweight: 71 }));
  for (const path of Object.keys(dates)) if (path.startsWith('history/')) dates[path] = start.globalBenchmarks.at[path];
  assertEq(says(both(old, weighed, says)), says(phone), 'corrected there');
  assert(newer(both(phone, nextDay, says).globalBenchmarks.updatedAt, nextDay.globalBenchmarks.updatedAt), 'it goes by the copy that was saved last, so that has to be the merged one');
});

test('[IB-106] a strength test saved without signal reaches the other device, also when that one has a later test', () => {
  const start = base(), tests = state => state.globalBenchmarks.history.map(({ date, maxHang20mm }) => `${date} ${maxHang20mm}`);
  const save = (iso, hang) => withToday(iso, () => elsewhere(start, () => Storage.saveRetestBenchmarks({ maxHang20mm: hang, pullup1RM: 30 }, iso)));
  const laptop = save('2026-11-30', 22), phone = save('2027-01-04', 27), all = both(laptop, phone, tests);
  assertEq(tests(all), ['2026-11-30 22', '2027-01-04 27']);
  assert(mergeState(clone(phone), clone(all)), 'the first test is news for the synced copy');
  assertEq(tests(both(phone, all, tests)), tests(all));
});

test('[IB-044] the climbs of one test, entered on two devices: the boulder and the route each keep their last entry', () => {
  const MON = '2026-11-30', climbs = state => ['boulder', 'route'].map(type => state.globalBenchmarks[`climbs/${MON}/${type}`]); // a test page: the first Monday
  const boulder = grade => page.set('#climb-boulder', grade), route = grade => page.set('#climb-route', grade);
  const phone = useOn(MON, base(), '18:00', boulder('V6')), laptop = useOn(MON, base(), '19:00', route('7a'));
  laptop.plans = clone(phone.plans); laptop.activePlanId = phone.activePlanId;
  const start = both(phone, laptop, climbs);
  assertEq(climbs(start), ['V6', '7a'], 'one on each');
  assert(mergeState(clone(laptop), clone(phone)) && mergeState(clone(phone), clone(laptop)), 'and either one is news to the other');
  // One device changes the boulder without signal. The other still has the first one when it changes the route.
  const other = useOn(MON, start, '21:00', route('7a+'));
  for (const [what, grade, stored] of [['corrected', 'V7', 'V7'], ['taken back', '', null]]) assertEq(climbs(both(useOn(MON, start, '20:00', boulder(grade)), other, climbs)), [stored, '7a+'], what);
  assertEq(climbs(both(useOn(MON, start, '20:00', boulder('V7')), useOn(MON, start, '21:00', boulder('V5')), climbs)), ['V5', '7a'], 'the later one');
  // Next to a test that is saved at the same time.
  const tested = useOn(MON, start, '20:00', enter(0, { kg: 22 }), enter(1, { kg: 34 }), page.tap('[data-retest-benchmark]'));
  const all = state => [climbs(state), state.globalBenchmarks.maxHang20mm, state.globalBenchmarks.history.length];
  assertEq(all(both(tested, other, all)), [['V6', '7a+'], 22, 1]);
});

test('[IB-106] of "Swap for a light day" and "Keep planned session" the later one counts', () => {
  const start = use(base(), '08:00', checkIn(1, 1, 1)), keep = page.tap('[data-readiness-swap-decline]');
  assert(shown(use(start, '09:00', swap))[0] !== shown(start)[0], 'fixture');
  for (const [first, later] of [[swap, keep], [keep, swap]]) assertEq(shown(both(use(start, '09:00', first), use(start, '10:00', later), shown)), shown(use(start, '10:00', later)));
});

test('[IB-106] the answer about the belayer comes in while the hangs are typed: what is climbed then is logged under its own name', () => {
  const start = base(), laptop = use(start, '17:00', page.tap('[data-belayer="no"]'));
  const phone = use(start, '18:00', root => {
    Storage.mergeRemote(clone(laptop)); // the page is drawn again once the field is left
    page.set('#ex-0-rpe', '8')(root);
    renderToday(root);
    page.set('#ex-1-rpe', '7')(root);
  });
  const [title, hangs, climbing] = shown(laptop);
  assertEq(shown(phone), [title, `${hangs} rpe 8`, `${climbing} rpe 7`], 'fixture');
  assertEq(onlyPlan(phone).days[THU].exercises.map(ex => ex.name), onlyPlan(use(laptop, '19:00', page.set('#ex-0-rpe', '8'))).days[THU].exercises.map(ex => ex.name));
});

test('[IB-106] a max test on one device and an ordinary Monday on the other: the page shows the session that was kept, with its own results', () => {
  // The test that opens the cycle, and the retest that ends Base. It hurts, and the phone in the gym has not heard of the test.
  for (const MON of ['2026-11-30', '2027-01-04']) {
    const start = base(), shows = shownOn(MON), week2 = shownOn('2026-12-07');
    const tested = useOn(MON, start, '09:00', enter(0, { kg: 22, rpe: 9 }), enter(1, { kg: 34, rpe: 9 }));
    const phone = useOn(MON, start, '18:00', page.tap('[data-pain-pill][data-val="5"]'), enter(0, { rpe: 7 }), enter(1, { kg: 9 }), enter(2, { kg: 13 }));
    assert(/test/i.test(shows(tested)[0]) && !/test/i.test(shows(phone)[0]), 'fixture');
    const merged = both(phone, tested, shows);
    assertEq(shows(merged), shows(phone), MON);
    useOn(MON, merged, '22:00', root => assert(!root.querySelector('[data-retest-benchmark]'), 'nothing to save as a max'));
    assertEq(onlyPlan(merged).days[MON].exercises.filter(ex => ex.kind === 'test').map(ex => ex.actual.kg), [22, 34], 'the test results are kept');
    if (MON === '2026-11-30') assertEq(week2(merged), week2(tested), 'and a week later the test is not asked for again');
    // Core is on both pages. It was logged on the phone's, and the laptop's had a note for a moment.
    const core = useOn(MON, start, '18:00', page.tap('[data-pain-pill][data-val="5"]'), page.set('[data-ex-notes="3"]', 'planks'));
    const laptop = useOn(MON, start, '19:00', page.set('[data-ex-notes="0"]', 'x'), page.set('[data-ex-notes="0"]', ''));
    assertEq(shows(both(core, laptop, shows)), shows(core), 'the page that was used');
  }
});

test('[IB-250] what was deleted before a backup was made stays deleted when it is restored, also if the other device still has it', () => {
  const type = (rpe, note, button) => [enter(0, { rpe }), page.set('#sessionNotes', note), page.tap(button)];
  const start = at(use(base(), '17:00', ...type(9, 'left elbow hurts', '#markCompleted')), '17:05', () => Storage.setGlobalBenchmarks({ maxHang20mm: 30, bodyweight: 70 }));
  // The phone has no signal: the laptop doesn't hear of this until after the import.
  const deleted = at(use(start, '18:00', ...type('', '', '#markPartial')), '18:05', () => Storage.setGlobalBenchmarks({ maxHang20mm: null }));
  const restored = at(deleted, '18:10', () => Storage.importJson(Storage.exportJson()));
  const says = state => { const { status, note, results } = seen(onlyPlan(state).days[THU]); return [status, note, results, state.globalBenchmarks.maxHang20mm, state.globalBenchmarks.bodyweight]; };
  assertEq(says(both(deleted, start, says)), ['partial', '', '', null, 70], 'without a backup');
  assertEq(says(both(restored, start, says)), ['partial', '', '', null, 70]);
});

test('[IB-250][IB-045] a restored backup brings back the return that runs in it, or the open red flag, but one that is over there ends none that was started since', () => {
  const inScreen = sel => () => document.querySelector(`[data-tweak-screen] ${sel}`).click();
  const begin = { fingerTweak: [page.tap('[data-tweak-start]'), inScreen('[data-tweak-none]')], fingerFlag: [page.tap('[data-tweak-start]'), inScreen('[data-tweak-flagged]'), inScreen('[data-close]')] };
  const end = { fingerTweak: [page.tap('[data-tweak-stop]'), page.tap('[data-tweak-stop-yes]')], fingerFlag: [page.tap('[data-red-flag-checked]'), inScreen('[data-tweak-checked]')] };
  for (const key of ['fingerTweak', 'fingerFlag']) {
    const says = state => { const { armedAt, flaggedAt, stoppedAt, checkedAt } = state.globalBenchmarks[key]; return [armedAt ?? flaggedAt, stoppedAt ?? checkedAt ?? null]; };
    const running = useOn('2026-12-07', base(), '18:00', ...begin[key]), over = useOn('2026-12-08', running, '18:00', ...end[key]), next = useOn('2026-12-09', over, '18:00', ...begin[key]);
    const restore = (state, backup) => says(both(at(state, '18:00', () => Storage.importJson(JSON.stringify(backup))), state, says));
    assertEq([restore(over, running), restore(next, running), restore(next, over)], [['2026-12-07', null], ['2026-12-07', null], ['2026-12-09', null]], key);
  }
  // One that has run its course is over as well.
  const tweak = { armedAt: '2026-12-01', ceilingPct: 0.91, lastRampIso: '2026-12-01', redFlagsAckAt: '2026-12-01', endedAt: '2026-12-08' }, armedAt = state => state.globalBenchmarks.fingerTweak.armedAt;
  const finished = at(base(), '08:00', () => Storage.setGlobalBenchmarks({ fingerTweak: tweak })), again = use(finished, '10:00', ...begin.fingerTweak);
  assertEq(armedAt(both(at(again, '18:00', () => Storage.importJson(JSON.stringify(finished))), again, armedAt)), THU, 'one that has run its course');
});

test('[IB-252] an empty place in the exercises of an old day stops neither a change on that day nor the sync nor a backup', () => {
  // As the app could store it until 24 December 2026, when the page had more exercises than the day.
  const start = use(base(), '17:00', enter(0, { rpe: 8 }), enter(1, { rpe: 9 })), old = clone(start);
  onlyPlan(old).days[THU].exercises.splice(1, 0, null);
  const says = state => { const { note = '', results } = seen(onlyPlan(state).days[THU]); return [note, results]; };
  assertEq(says(use(old, '18:00', enter(1, { rpe: 7 }))), ['', '8|7'], 'a change');
  const noted = use(start, '18:00', page.set('#sessionNotes', 'left elbow'));
  for (const [here, synced] of [[noted, old], [old, noted]]) assertEq(says(at(here, '18:05', () => Storage.mergeRemote(clone(synced)))), ['left elbow', '8|9'], 'the sync');
  assertEq(says(at(start, '18:10', () => Storage.importJson(JSON.stringify(old)))), ['', '8|9'], 'a backup');
});

test('[IB-106] Peak Thursday: 30/30 logged on the phone, and a poor check-in with a note on the 60/60 on the laptop: the page stays the 30/30', () => {
  const iso = '2027-02-04', start = at(base(), '07:00', () => Storage.updatePlan(Storage.activeId(), { focus: 'sport' })), shows = shownOn(iso);
  const phone = useOn(iso, start, '18:00', enter(0, { reps: 1, rpe: 9.5 })), laptop = useOn(iso, start, '08:00', checkIn(2, 3, 3), page.set('[data-ex-notes="0"]', 'flat'));
  assert(/30\/30/.test(shows(phone)[1]) && /60\/60/.test(shows(laptop)[1]), `fixture: ${shows(phone)}, ${shows(laptop)}`);
  assertEq(shows(both(phone, laptop, shows)), shows(phone));
});

test('[IB-106] hangs logged at the gym without signal, and at home a light day was chosen that morning: the page shows the hangs, and next week counts them', () => {
  const MON = '2026-12-14', start = at(base(), '10:00', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }));
  const laptop = useOn(MON, start, '08:00', checkIn(1, 2, 2), swap, page.tap('[data-drill-pill="silent-feet"]:not([data-drill-slug="warmup"])'));
  const phone = useOn(MON, start, '18:00', enter(1, { kg: 4, sets: 2, reps: 3, rpe: 9.5 }));
  const suggested = state => { let kg; useOn('2026-12-21', state, '08:00', root => { kg = root.querySelector('#ex-1-kg').value; }); return kg; };
  assert(shownOn(MON)(laptop)[0] !== shownOn(MON)(phone)[0], 'fixture');
  // The check-in makes that a Lighter day, whose load counts because it was too hard even so (ADR-0031).
  const onOnePhone = suggested(useOn(MON, phone, '19:00', checkIn(1, 2, 2)));
  assertEq([onOnePhone, suggested(laptop)], ['2', '4.5'], 'fixture: a step less, and without the hangs the middle of the range');
  // Also if the light day was entered, or marked as completed, after the hangs. It has no numbers to lose.
  for (const later of [laptop, useOn(MON, laptop, '20:00', page.tap('#markCompleted')), useOn(MON, laptop, '20:00', page.set('[data-ex-notes="0"]', 'hips'))]) {
    const merged = both(phone, later, shownOn(MON));
    assertEq(shownOn(MON)(merged), shownOn(MON)(phone));
    assert(onlyPlan(merged).days[MON].exercises.some(ex => ex.actual.drill === 'silent-feet'), 'the drill is kept');
    assertEq(suggested(merged), onOnePhone);
  }
});

test('[ADR-0031] an effort stays with the kilos that its own page showed', () => {
  const MON = '2026-12-14', kgOf = state => onlyPlan(state).days[MON].exercises[1].suggestedKg;
  const start = at(base(), '10:00', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }));
  // The laptop has not heard of the check-in that lowered them.
  const phone = useOn(MON, start, '18:00', checkIn(3, 2, 3), enter(1, { rpe: 7 }));
  for (const time of ['08:00', '19:00']) {
    const laptop = useOn(MON, start, time, page.set('[data-ex-notes="1"]', 'skin'));
    assertEq([kgOf(phone), kgOf(laptop)], [2.5, 4.5], 'fixture');
    assertEq(kgOf(both(phone, laptop, kgOf)), 2.5, `a note at ${time}`);
  }
});

test('[IB-149] and with the sets and reps', () => {
  const start = base(), shownIn = state => { const { suggestedKg, prescribedSets, prescribedReps } = onlyPlan(state).days[THU].exercises[0]; return [suggestedKg, prescribedSets, prescribedReps]; };
  const save = (time, [suggestedKg, prescribedSets, prescribedReps], entry) => at(start, time, () => Storage.setDay(THU, { exercises: [{ name: 'Hangs', kind: 'hangboard', suggestedKg, prescribedSets, prescribedReps, ...entry }] }, { sessionId: 'x' }));
  const hung = save('18:00', [11, 1, 3], { actual: { rpe: 8 } });
  for (const time of ['08:00', '19:00']) assertEq(shownIn(both(hung, save(time, [13, 2, 4], { actual: {}, notes: 'skin' }), shownIn)), [11, 1, 3], `a note at ${time}`);
});

test('[IB-106] what is being typed goes to its own exercise when another session comes in from the laptop', () => {
  const start = at(base(), '10:00', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }));
  const S_AND_C = 'S&C / press & shoulder block', results = (state, iso) => onlyPlan(state).days[iso].exercises.filter(hasEntry).map(ex => [ex.name, ex.actual.kg ?? ex.actual.drill ?? ex.notes]);
  // The phone's page still has Monday's hangs, and the laptop's drill sits where the second of them is.
  const light = useOn('2026-12-14', start, '08:00', checkIn(1, 2, 2), swap, page.tap('[data-drill-pill="silent-feet"]:not([data-drill-slug="warmup"])'));
  const hung = useOn('2026-12-14', start, '18:00', () => Storage.mergeRemote(clone(light)), enter(1, { kg: 6 }));
  assertEq(results(hung, '2026-12-14'), [['Max hangs (intro)', 6], ['Skill drill (optional, no fingers)', 'silent-feet']]);
  // The strength test is on the phone's page, and the usual Monday comes in with a note on an exercise that both have.
  const sore = useOn('2026-11-30', start, '17:00', page.tap('[data-pain-pill][data-val="4"]'), page.set('[data-ex-notes="4"]', 'press 3x8'));
  const tested = useOn('2026-11-30', start, '18:00', () => Storage.mergeRemote(clone(sore)), enter(0, { kg: 22 }));
  assertEq(results(tested, '2026-11-30'), [['Max 10s hang on 20mm edge', 22], [S_AND_C, 'press 3x8']]);
  assertEq(onlyPlan(tested).days['2026-11-30'].exercises.filter(ex => ex.name === S_AND_C).length, 1);
});

test('[IB-106] a cleared note or number leaves nothing behind that changes the session, the next load or a max', () => {
  const start = at(base(), '10:00', () => Storage.setGlobalBenchmarks({ bodyweight: 70, maxHang20mm: 20, pullup1RM: 30 }));
  const note = text => page.set('[data-ex-notes="0"]', text), pain = page.tap('[data-pain-pill][data-val="4"]');
  // The first Monday: the sore finger puts the test off, and the usual Monday is logged.
  const work = [enter(1, { kg: 5, sets: 2, reps: 3, rpe: 8.5 }), enter(2, { kg: 9, sets: 5, reps: 5, rpe: 8 })];
  const [plain, noted] = [[], [note('x'), note('')]].map(first => useOn('2026-11-30', start, '18:00', ...first, renderToday, pain, ...work));
  assert(!/test/i.test(shownOn('2026-11-30')(plain)[0]), 'fixture');
  for (const iso of ['2026-11-30', '2026-12-07']) assertEq(shownOn(iso)(noted), shownOn(iso)(plain), iso);
  // A Thursday in Peak: 60/60 was on the page while the note was typed, 30/30 is what was done.
  const peak = useOn('2027-02-04', start, '18:00', checkIn(2, 3, 3), note('x'), note(''), checkIn(4, 4, 4), enter(0, { reps: 1, rpe: 9.5 }));
  assertEq(shownOn('2027-02-04')(peak)[1], '30/30 intervals reps 1 rpe 9.5');

  const numbers = { kg: 25, sets: 2, reps: 3, rpe: 8 }, suggested = state => { let kg; useOn('2026-12-21', state, '08:00', root => { kg = +root.querySelector('#ex-1-kg').value; }); return kg; };
  assert(suggested(useOn('2026-12-14', start, '18:00', enter(1, numbers))) > 20, 'fixture');
  const load = suggested(useOn('2026-12-14', start, '18:00', enter(1, numbers), enter(1, { kg: '' })));
  assert(load < 10, `a week later: ${load} kg`);
  useOn('2026-11-30', start, '18:00', enter(0, { kg: 60 }), enter(1, { kg: 34 }), enter(0, { kg: '' }), page.tap('[data-retest-benchmark]'),
    () => assertEq(['maxHang20mm', 'pullup1RM'].map(lift => Storage.get().benchmarks[lift]), [20, 34], 'nothing to save as a max hang'));
});

test('[IB-106] a notice that was dismissed on one device does not show another one again', () => {
  const start = base(), dismiss = (time, key) => at(start, time, () => Storage.setDay(THU, { dismissedSignals: { [key]: true } }));
  const dismissed = state => Object.keys(onlyPlan(state).days[THU].dismissedSignals).sort();
  assertEq(dismissed(both(dismiss('10:00', 'grip'), dismiss('12:00', 'sleep'), dismissed)), ['grip', 'sleep']);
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

test('[IB-106] only a check-in so far, and the plan was changed on one device: both show that day under the same name', () => {
  const named = state => { const { sessionId, status, exercises } = onlyPlan(state).days[THU]; return [sessionId, status, exercises.map(ex => ex.name)]; };
  const start = base(), boulder = at(start, '07:00', () => Storage.updatePlan(Storage.activeId(), { focus: 'boulder' }));
  const phone = use(boulder, '08:00', checkIn(4, 4, 4)), laptop = use(start, '09:00', page.tap('[data-pain-pill][data-val="2"]'));
  assert(named(phone)[0] !== named(laptop)[0], 'fixture: the two plans have another session that day');
  assertEq(named(both(phone, laptop, named)), named(laptop), 'the one saved last');
  // A day off in one plan and not in the other.
  const rest = at(start, '08:00', () => Storage.setDay(THU, { recovery: { 0: true } }, { status: 'rest', sessionId: 'rest', exercises: [] }));
  assertEq(named(both(rest, laptop, named)), named(laptop));
  assertEq(named(both(laptop, at(rest, '10:00', () => Storage.setDay(THU, { recovery: { 0: false } })), named)), ['rest', 'rest', []]);
});

const withPlans = (activePlanId, activePlanAt, ids, deletedPlans = {}) => {
  const s = base(), plan = onlyPlan(s);
  return { ...s, activePlanId, activePlanAt, deletedPlans, plans: Object.fromEntries(ids.map(id => [id, { ...clone(plan), id, name: id }])) };
};

test('[IB-107] the empty plan that a new device starts with does not get into a copy that has another one', () => {
  const used = at(base(), '10:00', () => Storage.updatePlan(Storage.activeId(), { name: 'mine' })), unused = elsewhere(null, () => {});
  assertEq(plansOf(both(used, unused, plansOf)), ['mine *']);
});

test('[IB-107] a deleted plan comes back when it was used on another device after that', () => {
  const start = withPlans('a', '2026-12-01T10:00:00.000Z', ['a', 'b']), used = state => [plansOf(state), daysOf(state)];
  const phone = at(start, '10:00', () => Storage.deletePlan('b')), laptop = at(start, '12:00', () => Storage.setDay('b', THU, { sessionNotes: 'x' }));
  assertEq([phone, both(phone, laptop, used)].map(used), [[['a *'], []], [['a *', 'b'], [`${THU} x`]]]);
  // The tablet has the plan from before. It hears of the day first, and then that the plan was deleted.
  const tablet = clone(start);
  for (const copy of [laptop, phone]) mergeState(tablet, clone(copy));
  assertEq(used(tablet), [['a *', 'b'], [`${THU} x`]]);
  const later = at(start, '14:00', () => Storage.deletePlan('b'));
  assertEq(used(both(both(later, phone, used), laptop, used)), [['a *'], []], 'deleted again after that');
});

test('[IB-245] the wizard clears away the empty first plan, but not the sessions that the other device has logged in it', () => {
  const start = unused(), used = state => [plansOf(state), daysOf(state)];
  // The laptop has not heard of the session yet.
  const phone = at(start, '18:00', () => log(THU, 'gym')), laptop = inProfile(start, '19:00', start, ...newPlan());
  assertEq([start, laptop].map(plansOf), [['Plan 1 *'], ['Hybrid 12wk *']], 'fixture');
  assertEq(used(both(phone, laptop, used)), [['Hybrid 12wk *', 'Plan 1'], [`${THU} gym`]]);
  assertEq(plansOf(both(start, laptop, plansOf)), ['Hybrid 12wk *'], 'unused on both, it stays away');
});

test('[IB-246] the maxes and the grade that the wizard starts from do not replace the ones the other device has', () => {
  const start = unused(), maxes = state => { const { maxHang20mm, pullup1RM, bodyweight, boulderGrade } = state.globalBenchmarks; return [maxHang20mm, pullup1RM, bodyweight, boulderGrade]; };
  const phone = at(start, '18:00', () => Storage.setGlobalBenchmarks({ maxHang20mm: 27, pullup1RM: 36, bodyweight: 64, boulderGrade: 'V8' }));
  // The laptop has not heard of those. In its wizard only the pull-up is typed.
  const laptop = inProfile(start, '19:00', start, ...newPlan(page.set('[data-max-input="pullMaxKg"]', '33')));
  assertEq(maxes(laptop), [10, 33, 70, 'V6'], 'fixture');
  assertEq(maxes(both(phone, laptop, maxes)), [27, 33, 64, 'V8']);
  assertEq(maxes(both(start, laptop, maxes)), maxes(laptop), 'and with nothing entered anywhere the new plan keeps them');
});

test('[IB-107] each device deleted the plan that the other one kept: both plans stay', () => {
  const start = withPlans('a', '2026-12-01T10:00:00.000Z', ['a', 'b']), names = state => plansOf(state).map(name => name[0]);
  const phone = at(start, '10:00', () => Storage.deletePlan('b')), laptop = at(start, '12:00', () => { Storage.setActivePlan('b'); Storage.deletePlan('a'); });
  assertEq([phone, laptop, both(phone, laptop, plansOf)].map(names), [['a'], ['b'], ['a', 'b']]);
});

test('[IB-107] a device that has not chosen a plan since the choice has a date goes along with the synced copy', () => {
  const inUse = (mine, theirs) => { mergeState(mine, theirs); return mine.activePlanId; };
  const phone = date => withPlans('a', date, ['a', 'b']), server = date => withPlans('b', date, ['a', 'b']), early = '2026-12-01T10:00:00.000Z', late = '2026-12-10T10:00:00.000Z';
  assertEq([inUse(phone(), server()), inUse(phone(), server(early)), inUse(phone(early), server()), inUse(phone(late), server(early))], ['b', 'b', 'a', 'a']);
  // A choice keeps its date on the way, so an earlier one from a third device doesn't undo it.
  const laptop = withPlans('a', early, ['a', 'b', 'c']), after = ['b', 'c'].map((id, i) => inUse(laptop, withPlans(id, [late, '2026-12-05T10:00:00.000Z'][i], ['a', 'b', 'c'])));
  assertEq(after, ['b', 'b']);
});

test('[IB-107] the plan in use was deleted on the other device: the one in use there takes over', () => {
  const phone = withPlans('c', '2026-12-10T10:00:00.000Z', ['a', 'b', 'c']);
  const laptop = withPlans('b', '2026-12-01T10:00:00.000Z', ['a', 'b'], { c: '2026-12-10T12:00:00.000Z' });
  assertEq(both(phone, laptop, plansOf).activePlanId, 'b');
  // And each device deleted the one that the other uses: the plan that is left.
  const [one, other] = ['bc', 'cb'].map(([uses, deleted]) => withPlans(uses, '2026-12-10T10:00:00.000Z', ['a', uses], { [deleted]: '2026-12-10T12:00:00.000Z' }));
  assertEq(plansOf(both(one, other, plansOf)), ['a *']);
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

test('[IB-106] an old day that has the same exercise twice keeps the results of both', () => {
  const start = at(base(), '10:00', () => Storage.setDay(THU, { exercises: [7, 9].map(rpe => ({ name: 'Boulders', kind: 'boulder', actual: { rpe } })) }));
  const phone = at(start, '11:00', () => Storage.setDay(THU, { sessionNotes: 'good' })), laptop = at(start, '12:00', () => Storage.setDay(THU, { status: 'completed' }));
  assertEq(synced(phone, laptop).exercises.map(ex => ex.actual.rpe), [7, 9]);
});

test('[IB-106] a value from before the app kept dates stays when the newer copy has none', () => {
  const old = base(), maxes = ({ globalBenchmarks: b }) => [b.bodyweight, b.pullup1RM];
  const laptop = at(old, '10:00', () => Storage.setGlobalBenchmarks({ pullup1RM: 30 }));
  old.globalBenchmarks = { ...old.globalBenchmarks, bodyweight: 70 };
  assert(!old.globalBenchmarks.updatedAt && !laptop.globalBenchmarks.bodyweight, 'fixture');
  assertEq(maxes(both(old, laptop, maxes)), [70, 30]);
});

test('[IB-106] two entries with the same date: both devices keep the same one, whatever order its keys come in', () => {
  const [phone, laptop] = [{ armedAt: THU, ceilingPct: 0.9 }, { ceilingPct: 0.9, armedAt: '2026-12-09' }].map(fingerTweak => {
    const state = base();
    Object.assign(state.globalBenchmarks, { fingerTweak, updatedAt: '2026-12-10T10:00:00.000Z' });
    return state;
  });
  const kept = [[phone, laptop], [laptop, phone]].map(([mine, theirs]) => { const all = clone(mine); mergeState(all, sorted(theirs)); return all.globalBenchmarks.fingerTweak.armedAt; });
  assertEq(kept[0], kept[1]);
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

// Three devices that sync now and then, and an athlete who logs on any of them. In the end each
// number, note and answer must be what was entered last, on all of them. `node`-style random
// numbers from a seed, so a failure comes back: its number is in the message.
test('[IB-106] 400 random histories: all devices end up the same, with the last entry of everything', () => {
  const DAYS = ['2026-12-07', THU];
  const RealDate = Date;
  let seed, now, entries;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const oneOf = list => list[random(list.length)];
  // Like the page of a Thursday: what is climbed goes by the belayer answer, until more than the hangs
  // is logged (ADR-0027), and what is stored is matched to it by position.
  const underWay = day => (day?.exercises || []).some(ex => ex.kind !== 'hangboard' && hasEntry(ex));
  const session = day => `session ${day?.belayer ?? null}`, NAMES = day => ['Hangs', { true: 'Routes', false: 'Boulders' }[day?.belayer] ?? 'Laps', 'Core'];
  const filledIn = iso => {
    const day = Storage.getDay(iso), stored = day?.exercises || [];
    const exercises = NAMES(day).map((name, i) => hasEntry(stored[i]) ? stored[i] : { name, kind: i ? 'x' : 'hangboard', actual: {} });
    return { status: 'partial', sessionNotes: '', ...day, sessionId: session(day), exercises: [...exercises, ...stored.slice(3).filter(hasEntry)] };
  };
  const enter = (iso, path, entry, value) => { Storage.setDay(iso, entry, filledIn(iso)); entries.set(`${iso} ${path}`, value); };
  const setResult = (iso, i, field, value) => enter(iso, `${NAMES(Storage.getDay(iso))[i]} ${field}`, {
    exercises: filledIn(iso).exercises.map((ex, j) => j !== i ? ex : field === 'notes' ? { ...ex, notes: value } : { ...ex, actual: { ...ex.actual, [field]: value } })
  }, value);
  const answer = (iso, key, value) => enter(iso, key, { readiness: { ...Storage.getDay(iso)?.readiness, [key]: key === 'pain' ? { value } : value } }, value);
  const EMPTY = [undefined, null, '', false]; // whichever way an entry is taken back
  const acts = {
    day: [
      iso => setResult(iso, random(3), oneOf(['kg', 'rpe', 'notes']), now),
      iso => setResult(iso, random(3), oneOf(['kg', 'rpe', 'notes']), now),
      iso => {
        const i = random(3), ex = Storage.getDay(iso)?.exercises?.[i];
        if (hasEntry(ex)) setResult(iso, i, oneOf(Object.entries({ ...ex.actual, notes: ex.notes }).filter(([, v]) => !EMPTY.includes(v)))[0], oneOf(EMPTY));
      },
      iso => { const key = oneOf(['sleep', 'pain']); answer(iso, key, found(Storage.raw(), `${iso} ${key}`) ? oneOf([now, undefined]) : now); },
      iso => { const key = random(2); enter(iso, `tick${key}`, { warmup: { ...Storage.getDay(iso)?.warmup, [key]: !Storage.getDay(iso)?.warmup?.[key] } }, !Storage.getDay(iso)?.warmup?.[key]); },
      iso => { const value = oneOf([now, now, '']); enter(iso, 'note', { sessionNotes: value }, value); },
      iso => { const key = oneOf(['sleep', 'pain']); answer(iso, key, now); now += 60000; answer(iso, key, undefined); }, // a wrong tap, and the second one a minute later
      iso => { const day = Storage.getDay(iso); if (!underWay(day)) Storage.setDay(iso, { belayer: oneOf([true, false, null]) }, day?.exercises && { sessionId: null, exercises: day.exercises.filter(hasEntry) }); }
    ],
    state: [
      () => { const key = oneOf(['bodyweight', 'maxHang20mm']); Storage.setGlobalBenchmarks({ ...Storage.get().globalBenchmarks, [key]: now }); entries.set(key, now); },
      () => { const key = `climbs/${THU}/${oneOf(['boulder', 'route'])}`, climb = oneOf([now, Storage.get().globalBenchmarks[key] ? null : now]); Storage.setGlobalBenchmarks({ [key]: climb }); entries.set(key, climb); },
      () => { const key = oneOf(['cycleWeeks', 'gapAcknowledgedThrough']); Storage.setPlanSettings(Storage.activeId(), { [key]: now }); entries.set(key, now); },
      () => { const key = oneOf(['name', 'color']); Storage.updatePlan(Storage.activeId(), { name: Storage.getActivePlan().name, color: Storage.getActivePlan().color, [key]: now }); entries.set(key, now); }
    ]
  };
  const found = (state, path) => {
    const [iso, what, field] = path.split(' '), plan = onlyPlan(state), day = plan.days[iso];
    if (!day) return { ...state.globalBenchmarks, ...plan.settings, name: plan.name, color: plan.color }[path];
    if (!field) return { sleep: day.readiness?.sleep, pain: day.readiness?.pain?.value, note: day.sessionNotes, tick0: day.warmup?.[0], tick1: day.warmup?.[1] }[what];
    const ex = day.exercises.find(ex => ex.name === what);
    return field === 'notes' ? ex?.notes : ex?.actual[field];
  };
  const start = base();
  try {
    globalThis.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(now); } static now() { return now; } };
    for (let history = 1; history <= 400; history++) {
      seed = history * 7919; now = RealDate.parse('2026-12-10T08:00:00Z'); entries = new Map();
      let devices = [clone(start), clone(start), clone(start)];
      let copy = clone(start);
      const sync = i => { mergeState(devices[i], clone(copy)); copy = sorted(clone(devices[i])); };
      for (let step = 5 + random(25); step > 0; step--) {
        const i = random(3);
        now += 60000;
        if (random(3)) devices[i] = elsewhere(devices[i], () => oneOf(oneOf([acts.day, acts.day, acts.day, acts.state]))(oneOf(DAYS))); else sync(i);
      }
      // Every other time one of them is not opened for two months. By then a day has one date for all its entries.
      const isLate = history % 2 === 0;
      if (isLate) { now += 70 * 864e5; [copy, ...devices] = [copy, ...devices].map(state => sorted(elsewhere(state, () => {}))); }
      for (const i of [0, 1, 2, 0, 1, 2]) sync(i);
      // Without the dates, and the difference between no entry and one that was taken back.
      const [one, ...others] = devices.map(d => JSON.stringify(sorted(d), (key, value) => (['at', 'detailsAt', 'updatedAt'].includes(key) || EMPTY.includes(value) ? undefined : value)));
      assert(others.every(other => other === one), `history ${history}: the devices differ`);
      assert(!mergeState(clone(copy), clone(devices[0])), `history ${history}: there is still something to upload`);
      for (const day of Object.values(onlyPlan(devices[0]).days)) {
        assert(day.sessionId === session(day) || (!day.sessionId && !underWay(day)), `history ${history}: ${day.sessionId} does not go with the answer ${day.belayer}`);
        assert(NAMES(day).every((name, i) => !hasEntry(day.exercises?.[i]) || day.exercises[i].name === name), `history ${history}: the page shows a result under another name`);
      }
      for (const [path, value] of entries) {
        // With one date per day, a number can lose to an older one from a device that never heard of it.
        if (isLate) assert(found(devices[0], path) || !value, `history ${history}: ${path} is gone`);
        else assertEq(found(devices[0], path) || '', value || '', `history ${history}: the last entry of ${path} is gone`);
      }
    }
  } finally { globalThis.Date = RealDate; }
});
