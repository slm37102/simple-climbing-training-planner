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
    set(sel, value) { const el = it.$(sel); el.value = value; el.dispatchEvent(new it.win.Event('change', { bubbles: true })); },
    // As if typed. The browser reports a change only when the field is left.
    type(sel, value) { it.win.focus(); it.$(sel).focus(); assert(it.doc.execCommand('insertText', false, value), 'fixture: typing'); },
    screen(on) { Object.defineProperty(it.doc, 'hidden', { value: !on, configurable: true }); it.doc.dispatchEvent(new it.win.Event('visibilitychange')); },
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
    it.set('#sessionNotes', 'late, but good');
    it.leaveUntil('2026-12-11T07:00');
    assertEq(stored(), { '2026-12-10': 'late, but good' });
    assert(/11 Dec/.test(it.text()), `in the morning it is Friday: ${it.text().slice(0, 120)}`);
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
