// The app as a whole: the real index.html and js/app.js in a frame, on a date of its own. The frame
// shares this page's LocalStorage, as a second tab would.
import { test, assert, assertEq, resetStorage, withToday } from '../harness.js';
import { Storage } from '../../js/storage.js';

const HOME = new URL('../../', import.meta.url).href;
const FIREBASE = ['app', 'auth', 'firestore'].map(name => `https://www.gstatic.com/firebasejs/10.12.2/firebase-${name}.js`);
const NEVER = 'data:text/javascript,await new Promise(() => {})'; // a file that never arrives
const sleep = ms => new Promise(done => setTimeout(done, ms));
async function until(what, why) {
  for (const end = Date.now() + 10000; Date.now() < end; await sleep(5)) if (what()) return;
  throw new Error(`waited for: ${why || what}`);
}

// The plan starts on Monday 30 November 2026.
async function openApp({ at, firebase = HOME + 'tests/fakes/firebase.js', localOnly = true, prepare }, fn) {
  resetStorage();
  withToday('2026-11-30', () => Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-11-30', anchorMode: 'startDate' }));
  Storage.setLocalOnly(localOnly);
  prepare?.();
  const setup = `<base href="${HOME}">
    <script>
      window.now = ${Date.parse(at)};
      Date = (Real => class extends Real { constructor(...a) { if (a.length) super(...a); else super(window.now); } static now() { return window.now; } })(Date);
      // A real service worker would take over the test page as well.
      Object.defineProperty(navigator, 'serviceWorker', { value: Object.assign(new EventTarget(), {
        controller: {}, register: async () => ({}), getRegistration: async () => ({ update: async () => { parent.updateChecks++; } })
      }) });
    </script>
    <script type="importmap">${JSON.stringify({ imports: Object.fromEntries(FIREBASE.map(url => [url, firebase])) })}</script>`;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset:0;width:390px;height:800px;background:#000';
  window.updateChecks = 0;
  frame.srcdoc = (await (await fetch(HOME + 'index.html')).text()).replace('<head>', '<head>' + setup);
  document.body.append(frame);
  const it = {
    get win() { return frame.contentWindow; },
    get doc() { return frame.contentDocument; },
    $: sel => it.doc.querySelector(sel),
    text: () => it.$('#view')?.textContent.replace(/\s+/g, ' ').trim() || '',
    drawn: () => until(() => it.text(), 'a page'),
    // The page is drawn twice: for the tap, and for the new address.
    async tab(name) {
      let again = false;
      it.win.addEventListener('hashchange', e => { again ||= e.newURL.endsWith('#' + name); });
      it.$(`[data-view="${name}"]`).click();
      await until(() => again, `the ${name} page`);
    },
    set(sel, value) { const el = it.$(sel); el.value = value; el.dispatchEvent(new it.win.Event('change', { bubbles: true })); },
    // As if typed. The browser reports a change only when the field is left.
    type(sel, value) { it.win.focus(); it.$(sel).focus(); assert(it.doc.execCommand('insertText', false, value), 'fixture: typing'); },
    screen(on) { Object.defineProperty(it.doc, 'hidden', { value: !on, configurable: true }); it.doc.dispatchEvent(new it.win.Event('visibilitychange')); },
    storage: async () => (await it.win.eval(`import('${HOME}js/storage.js')`)).Storage, // the frame's own
    leaveUntil(at) { it.screen(false); it.win.now = Date.parse(at); it.screen(true); }
  };
  try { await fn(it); } finally { frame.remove(); resetStorage(); }
}
const stored = () => Object.fromEntries(Object.values(JSON.parse(localStorage.getItem('climb-planner:state')).plans)
  .flatMap(plan => Object.entries(plan.days).map(([iso, day]) => [iso, day.sessionNotes])));

test('[IB-113] an app left open since Thursday shows Saturday, and Saturday is not logged over Thursday', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.set('#sessionNotes', 'Thursday');
    it.leaveUntil('2026-12-12T10:00');
    it.set('#sessionNotes', 'Saturday');
    assertEq(stored(), { '2026-12-10': 'Thursday', '2026-12-12': 'Saturday' });
    await until(() => window.updateChecks === 1, 'the look for a new version, which the browser only does when the app starts');
  });
});

test('[IB-113] a session that runs past midnight stays on its day', async () => {
  await openApp({ at: '2026-12-10T23:40' }, async it => {
    await it.drawn();
    it.set('#sessionNotes', 'late');
    it.leaveUntil('2026-12-11T00:20');
    // Whatever draws the page again: news from another tab, or a look at the Log.
    const page = it.$('#view').firstElementChild;
    Storage.setDay('2026-12-07', { sessionNotes: 'Monday' });
    await until(() => it.$('#view').firstElementChild !== page, 'the news from the other tab');
    await it.tab('log');
    await it.tab('today');
    it.set('#sessionNotes', 'late, but good');
    it.leaveUntil('2026-12-11T07:00');
    assertEq(stored(), { '2026-12-10': 'late, but good', '2026-12-07': 'Monday' });
    assert(/11 Dec/.test(it.text()), `in the morning it is Friday: ${it.text().slice(0, 120)}`);
  });
});

test('[IB-113] an entry emptied on a page left open overnight moves it on to today, from the top', async () => {
  await openApp({ at: '2026-11-30T19:00' }, async it => {
    await it.drawn();
    it.$('[data-ex="3"]').open = true;
    it.set('[data-ex-notes="3"]', 'press 3x8');
    it.$('[data-pain-pill][data-val="4"]').click(); // no max test today, unless something is logged already
    it.win.now = Date.parse('2026-12-01T08:00');
    const note = it.$('[data-ex-notes="3"]');
    note.style.display = '';
    it.win.focus();
    note.focus();
    note.select();
    it.doc.execCommand('delete');
    note.blur();
    await until(() => !note.isConnected, 'the usual Monday, but Monday is over');
    assert(/1 Dec \(Today\)/.test(it.text()) && it.win.scrollY === 0, it.text().slice(0, 80));
    assert(/Saved on Mon · 30 Nov/.test(it.$('.toast')?.textContent), 'it says where the change went');
  });
});

test('[IB-113] a laptop that wakes up with the page in view moves on too, and what was being typed stays on its day', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    const wakeUp = at => { it.win.now = Date.parse(at); it.win.dispatchEvent(new it.win.Event('focus')); };
    it.type('#sessionNotes', 'half a note');
    wakeUp('2026-12-12T10:00');
    assertEq([stored(), it.$('#sessionNotes').value], [{ '2026-12-10': 'half a note' }, '']);
    assert(/12 Dec \(Today\)/.test(it.text()), it.text().slice(0, 120));
    const page = it.$('#view').firstElementChild;
    wakeUp('2026-12-12T19:00');
    assert(it.$('#view').firstElementChild === page, 'once a day');
    wakeUp('2026-12-14T19:00');
    assert(/14 Dec \(Today\)/.test(it.text()), it.text().slice(0, 120));
  });
});

test('[IB-113] opened again on the same day, the page stays as it is', async () => {
  await openApp({ at: '2026-12-10T17:00' }, async it => {
    await it.drawn();
    const page = it.$('#view').firstElementChild;
    it.leaveUntil('2026-12-10T19:00');
    assert(it.$('#view').firstElementChild === page, 'not drawn again');
  });
});

test('[IB-114] a note that is being typed survives the phone being locked, and an update of the app', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.type('#sessionNotes', 'half a note');
    assertEq(stored(), {}, 'fixture: nothing is saved while typing');
    it.screen(false);
    assertEq(stored(), { '2026-12-10': 'half a note' }, 'the phone may stop the app now');
    it.screen(true);
    it.type('#sessionNotes', ', and the rest');
    const { doc } = it;
    it.win.navigator.serviceWorker.dispatchEvent(new it.win.Event('controllerchange'));
    await until(() => it.doc !== doc && it.text(), 'the reload');
    assertEq(it.$('#sessionNotes').value, 'half a note, and the rest');
  });
});

test('[IB-116] the page is there while Google\'s library is still loading, and without it', async () => {
  await openApp({ at: '2026-12-10T19:00', firebase: NEVER, localOnly: false }, async it => {
    await until(() => it.$('#sessionNotes'), "today's page");
    assert(it.$('#authGate').classList.contains('hidden'), 'nobody knows yet whether someone is signed in');
  });
});

test('[IB-116] nobody signed in: the question comes up over the page', async () => {
  await openApp({ at: '2026-12-10T19:00', localOnly: false }, async it => {
    await until(() => it.$('#authGate')?.classList.contains('hidden') === false, 'the question');
    it.$('#localOnlyBtn').click();
    assert(it.$('#authGate').classList.contains('hidden') && it.$('#sessionNotes'), 'locally only');
  });
});

test('[IB-109] open in two tabs, the app keeps what both have saved and shows it in both', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    // This page is the other tab. It has not heard of what the frame saves, because it does not listen.
    Storage.setDay('2026-12-07', { sessionNotes: 'Monday' });
    it.set('#sessionNotes', 'Thursday');
    Storage.setDay('2026-12-08', { sessionNotes: 'Tuesday' });
    assertEq(stored(), { '2026-12-07': 'Monday', '2026-12-08': 'Tuesday', '2026-12-10': 'Thursday' });
    Storage.setDay('2026-12-10', { sessionNotes: 'changed in the other tab' });
    await until(() => it.$('#sessionNotes').value === 'changed in the other tab', 'the note on the open page');
  });
});

test('[IB-109] the same day in two tabs: the results of both stay, and what is being typed too', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.set('#ex-0-rpe', '8');
    const { exercises } = JSON.parse(JSON.stringify(Storage.getDay('2026-12-10') || (Storage.init(), Storage.getDay('2026-12-10'))));
    it.set('#ex-1-rpe', '7');
    it.type('#sessionNotes', 'typing');
    exercises[0].notes = 'from the other tab';
    Storage.setDay('2026-12-10', { exercises });
    await sleep(100);
    assertEq(it.$('#sessionNotes').value, 'typing', 'the page waits until the field is left');
    it.$('#sessionNotes').blur();
    const day = Object.values(JSON.parse(localStorage.getItem('climb-planner:state')).plans)[0].days['2026-12-10'];
    assertEq([day.exercises[0].actual.rpe, day.exercises[0].notes, day.exercises[1].actual.rpe, day.sessionNotes], [8, 'from the other tab', 7, 'typing']);
  });
});

test('[IB-109] a reset or another account in one tab is not undone by the other', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.set('#sessionNotes', 'before');
    const theirs = await it.storage();
    for (const replace of ['reset', 'clearLocal']) {
      Storage[replace]();
      theirs.setGlobalBenchmarks({ bodyweight: 70 }); // the frame may not have heard of it yet
      assertEq(stored(), {}, replace);
      Storage.init();
      Storage.setDay('2026-12-07', { sessionNotes: 'since then' });
      await until(() => theirs.getDay('2026-12-07'), 'the other tab');
      assertEq(stored(), { '2026-12-07': 'since then' }, replace);
    }
  });
});

test('[IB-110] a save that fails is not silent', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    const store = Object.getPrototypeOf(it.win.localStorage), real = store.setItem;
    store.setItem = () => { throw new Error('QuotaExceededError'); };
    it.set('#sessionNotes', 'not saved');
    assert(/Not saved/.test(it.$('.toast')?.textContent), 'the page says so');
    store.setItem = real;
    it.set('#ex-0-rpe', '8');
    assertEq(stored(), { '2026-12-10': 'not saved' }, 'the next save that works has it');
  });
});

test('[IB-119] a backup goes out as a copy or a file, and comes in from a file', async () => {
  await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setDay('2026-12-07', { sessionNotes: 'Monday' }) }, async it => {
    await it.drawn();
    await it.tab('profile');
    let copied, saved;
    const asked = [];
    Object.defineProperty(it.win.navigator, 'clipboard', { value: { writeText: async text => { copied = text; } } });
    it.win.HTMLAnchorElement.prototype.click = function () { saved = [this.download, this.href]; };
    it.win.confirm = question => asked.push(question);
    it.$('#exportBtn').click();
    it.$('#copyBackupBtn').click();
    it.$('#saveBackupBtn').click();
    assertEq(JSON.parse(copied).version, 6, 'the copy is the backup');
    assertEq([saved[0], await (await fetch(saved[1])).text()], ['climb-planner-2026-12-10.json', copied], 'and so is the file');
    assertEq([it.$('#exportActions').hidden, it.$('#importActions').hidden], [false, true]);

    const open = async text => {
      it.$('#importBtn').click();
      const files = new it.win.DataTransfer();
      files.items.add(new it.win.File([text], 'any name.json'));
      it.$('#backupFile').files = files.files;
      it.$('#backupFile').dispatchEvent(new it.win.Event('change'));
      await until(() => it.$('#ioArea').value === text, 'the text of the file');
      it.$('#importConfirmBtn').click();
    };
    it.set('#ioArea', '');
    Storage.setDay('2026-12-07', { sessionNotes: 'changed since' });
    await open('{"plans":{"free":{"price":0}}}');
    assertEq([asked.length, stored()], [0, { '2026-12-07': 'changed since' }], 'another file: no question, nothing changes');
    assert(/not a backup/.test(it.$('.toast:last-of-type').textContent), 'and the page says why');
    await open(copied);
    assertEq([asked.length, stored()], [1, { '2026-12-07': 'Monday' }]);
  });
});

test('[IB-110] data that could not be read is said once, and stays within reach in Profile', async () => {
  const broken = '{"version":6,"plans":{"p":';
  await openApp({ at: '2026-12-10T19:00', prepare: () => localStorage.setItem('climb-planner:state', broken) }, async it => {
    await it.drawn();
    assert(/could not be read/.test(it.$('.toast')?.textContent), 'the page says so');
    await it.tab('profile');
    it.$('[data-unreadable]').click();
    assertEq(it.$('#ioArea').value, broken);
  });
});

test('[IB-117] the only plan in use has no "Archive", and archiving the one in use names the next', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    assertEq(it.$('[data-action="archive"]'), null);
    it.$('[data-action="duplicate"]').click();
    it.$('.active-plan [data-action="archive"]').click();
    assert(/In use: .*\(copy\)/.test(it.$('.toast:last-of-type').textContent), it.$('.toast:last-of-type').textContent);
    assertEq(it.doc.querySelectorAll('.active-plan.archived-plan').length, 0);
  });
});
