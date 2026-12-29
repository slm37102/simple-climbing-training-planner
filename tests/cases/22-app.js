// The app as a whole: the real index.html and js/app.js in a frame, on a date of its own. The frame
// shares the storage of the tests, as a second tab would.
import { test, assert, assertEq, resetStorage, addIsoDays, withToday, fingerTap } from '../harness.js';
import { Storage } from '../../js/storage.js';

const HOME = new URL('../../', import.meta.url).href;
const NEVER = new Promise(() => {});
const sleep = ms => new Promise(done => setTimeout(done, ms));
async function until(what, why) {
  for (const end = Date.now() + 10000; Date.now() < end; await sleep(5)) if (what()) return;
  throw new Error(`waited for: ${why || what}`);
}

// The plan starts on Monday 30 November 2026. `worker` is the service worker that the page finds: the
// one it was loaded through, and the one that is installed. `script` runs before the app does. `synced`
// is the copy that the account "me" has on the server. `library`: when Google's library comes, if not at
// once. Exported for tests/index.html.
export async function openApp({ at, library, localOnly = true, worker = { controller: {}, active: {} }, prepare, script = '', synced }, fn) {
  withToday('2026-11-30', () => {
    resetStorage();
    Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-11-30', anchorMode: 'startDate' });
  });
  Storage.setLocalOnly(localOnly);
  prepare?.();
  const setup = `<base href="${HOME}">
    <script>
      parent.useTestStorage(window);
      // Where the import map below leads. The files of the stand-in, before it is here itself.
      fetch = (real => async (url, ...rest) => {
        if (!String(url).startsWith('${HOME}tests/fakes/firebasejs/')) return real(url, ...rest);
        await parent.library;
        await import('${HOME}tests/fakes/firebase.js'); // from now on it answers itself
        return fetch(url, ...rest);
      })(fetch);
      caches.open = async () => { throw new Error('This browser keeps nothing'); }; // so each frame loads the library
      window.now = ${Date.parse(at)};
      Date = (Real => class extends Real { constructor(...a) { if (a.length) super(...a); else super(window.now); } static now() { return window.now; } })(Date);
      // A real service worker would take over the test page as well.
      Object.defineProperty(navigator, 'serviceWorker', { value: Object.assign(new EventTarget(), {
        controller: ${JSON.stringify(worker.controller)}, register: async () => (${JSON.stringify({ active: worker.active })}),
        getRegistration: async () => ({ update: async () => { parent.updateChecks++; } })
      }) });
      // Another tab can only be told apart once the first page has its address.
      window.settled = !!location.hash;
      addEventListener('hashchange', () => { window.settled = true; });
      // A tab that sleeps may not hear what another tab saves.
      addEventListener('storage', e => { if (window.asleep) e.stopImmediatePropagation(); });
      ${script}
    </script>
    <script type="importmap">{ "imports": { "https://www.gstatic.com/firebasejs/": "${HOME}tests/fakes/firebasejs/" } }</script>
    ${synced ? `<script type="module">import { server } from '${HOME}tests/fakes/firebase.js'; server.write('me', ${JSON.stringify(synced)});</script>` : ''}`;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset:0;width:390px;height:800px;background:#000';
  window.updateChecks = 0;
  window.library = library;
  // An address of its own, because Firefox can't load a frame again that was made from srcdoc.
  frame.src = URL.createObjectURL(new Blob([(await (await fetch(HOME + 'index.html')).text()).replace('<head>', '<head>' + setup)], { type: 'text/html' }));
  document.body.append(frame);
  const it = {
    get win() { return frame.contentWindow; },
    get doc() { return frame.contentDocument; },
    $: sel => it.doc?.querySelector(sel), // Firefox has no document in the frame for a moment while it loads again
    text: () => it.$('#view')?.textContent.replace(/\s+/g, ' ').trim() || '',
    drawn: () => until(() => it.text() && it.win.settled, 'a page'),
    async tab(name) {
      let again = false;
      it.win.addEventListener('hashchange', e => { again ||= e.newURL.endsWith('#' + name); });
      it.$(`[data-view="${name}"]`).click();
      await until(() => again, `the ${name} page`);
    },
    set(sel, value) { const el = it.$(sel); el.value = value; el.dispatchEvent(new it.win.Event('change', { bubbles: true })); },
    // As if typed. The browser reports a change only when the field is left.
    type(sel, value) { it.win.focus(); it.$(sel).focus(); assert(it.doc.execCommand('insertText', false, value), 'fixture: typing'); },
    typeOver(sel, value) {
      it.win.focus(); it.$(sel).select(); it.$(sel).focus();
      assert(it.doc.execCommand(value ? 'insertText' : 'delete', false, value), 'fixture: typing');
    },
    // As on an iPhone. A tap on a button leaves the focus in the field there, as click() does here, and
    // a field that is taken off the page sends no event any more. In the new-plan wizard the same step
    // comes up with what was typed in its fields the last time, even in another element.
    asOnIphone() {
      const { prototype } = it.win.Element, { get, set } = Object.getOwnPropertyDescriptor(prototype, 'innerHTML');
      const steps = new Map();
      let removing = false;
      Object.defineProperty(prototype, 'innerHTML', { get, set(html) {
        const typed = (steps.get(html) ?? []).map(field => field.value);
        removing = true; set.call(this, html); removing = false;
        const fields = [...this.querySelectorAll('input')];
        if (this.className === 'wizard') steps.set(html, fields);
        fields.forEach((field, i) => { if (i in typed) field.value = typed[i]; });
      } });
      for (const type of ['change', 'blur', 'focusout']) it.win.addEventListener(type, e => { if (removing) e.stopImmediatePropagation(); }, true);
    },
    screen(on) { Object.defineProperty(it.doc, 'hidden', { value: !on, configurable: true }); it.doc.dispatchEvent(new it.win.Event('visibilitychange')); },
    storage: async () => (await it.win.eval(`import('${HOME}js/storage.js')`)).Storage, // the frame's own
    // Signs in as "me" and waits until all is synced. Resolves to the server.
    async signIn() {
      await until(() => it.$('#authGate')?.classList.contains('hidden') === false, 'the question about signing in');
      it.$('#signInBtn').click();
      await until(() => /^synced/.test(it.$('#syncStatus').textContent), 'synced');
      return (await it.win.eval(`import('${HOME}tests/fakes/firebase.js')`)).server;
    },
    leaveUntil(at) { it.screen(false); it.win.now = Date.parse(at); it.screen(true); },
    // Another version of the app has taken over. Resolves to whether the page was loaded again. That can take
    // its time on a busy machine, so only a case that expects no reload asks for a short wait.
    async newVersion(wait = 5000) {
      const { doc } = it;
      it.win.navigator.serviceWorker.dispatchEvent(new it.win.Event('controllerchange'));
      for (const end = Date.now() + wait; it.doc === doc; await sleep(5)) if (Date.now() > end) return false;
      await it.drawn();
      return true;
    }
  };
  try { await fn(it); } finally { frame.remove(); URL.revokeObjectURL(frame.src); resetStorage(); }
}
const maxes = () => ['maxHang20mm', 'pullup1RM', 'bodyweight'].map(field => JSON.parse(localStorage.getItem('climb-planner:state')).globalBenchmarks[field]);
const stored = () => Object.fromEntries(Object.values(JSON.parse(localStorage.getItem('climb-planner:state')).plans)
  .flatMap(plan => Object.entries(plan.days).map(([iso, day]) => [iso, day.sessionNotes])));

test('[IB-113] an app left open since Thursday shows Saturday, and Saturday is not logged over Thursday', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.set('#sessionNotes', 'Thursday');
    it.$('[data-fold="cooldown"]').open = true;
    it.win.scrollTo(0, 500);
    it.leaveUntil('2026-12-12T10:00');
    assertEq([it.win.scrollY, it.$('[data-fold="cooldown"]').open], [0, false], 'a new day starts at the top of its page');
    it.set('#sessionNotes', 'Saturday');
    assertEq(stored(), { '2026-12-10': 'Thursday', '2026-12-12': 'Saturday' });
    await until(() => window.updateChecks === 1, 'the look for a new version, which the browser only does when the app starts');
  });
});

test('[IB-113] a day that the last version of the app kept as chosen no longer counts', async () => {
  const prepare = () => sessionStorage.setItem('todaySelectedDate', '2026-12-10'); // it stored no more than that
  await openApp({ at: '2026-12-12T10:00', prepare }, async it => {
    await it.drawn();
    it.set('#sessionNotes', 'Saturday');
    assertEq(stored(), { '2026-12-12': 'Saturday' });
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
    assert(await it.newVersion(), 'the reload');
    assertEq(it.$('#sessionNotes').value, 'half a note, and the rest');
  });
});

test('[IB-114] on an iPhone, going to another page keeps what was being typed', async () => {
  for (const leave of [it => it.$('[data-view="log"]').click(), it => it.win.history.back()]) {
    await openApp({ at: '2026-12-10T19:00' }, async it => {
      await it.drawn();
      await it.tab('cycle');
      await it.tab('today');
      it.asOnIphone();
      it.type('#sessionNotes', 'good evening');
      leave(it);
      await until(() => !it.$('#sessionNotes'), 'the other page');
      assertEq(stored(), { '2026-12-10': 'good evening' });
    });
  }
});

test('[IB-136] on an iPhone, the tap on a button counts what was typed just before it', async () => {
  await openApp({ at: '2026-11-30T19:00' }, async it => {
    await it.drawn();
    it.asOnIphone();
    // The first Monday tests both maxes. The pull-up is typed at the last moment, then the hang is
    // corrected, and then it is taken back. Below the button a line comes and goes (IB-178).
    it.$('[data-ex="1"]').open = true;
    it.set('#ex-0-kg', '20');
    it.typeOver('#ex-1-kg', '30');
    it.$('[data-retest-benchmark]').click();
    assertEq(maxes().slice(0, 2), [20, 30], 'the results of a test day');
    it.set('#ex-1-kg', '31');
    it.typeOver('#ex-0-kg', '22');
    it.$('[data-retest-benchmark]').click();
    assertEq(maxes().slice(0, 2), [22, 31]);
    it.set('#ex-1-kg', '32');
    it.typeOver('#ex-0-kg', '');
    it.$('[data-retest-benchmark]').click();
    assertEq(maxes().slice(0, 2), [22, 32], 'only the pull-up has a result now');

    await it.tab('profile');
    it.$('#new-plan-btn').click();
    const next = () => it.$('[data-ob="next"]').click();
    next(); next();
    it.typeOver('[data-max-input="bodyKg"]', '64');
    next();
    it.$('[data-ob="back"]').click();
    assertEq(it.$('[data-max-input="bodyKg"]').value, '64', 'the wizard for a new plan');
  });
});

test('[IB-136] a selection made with the mouse ends beside the field, and the cursor stays in it', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.type('#sessionNotes', 'wrong');
    it.$('#sessionNotes').parentElement.click(); // pressed in the field, let go outside: the browser clicks what holds both
    assertEq(it.doc.activeElement.id, 'sessionNotes');
    it.$('#ex-0-rpe').focus();
    it.$('#ex-0-rpe').dispatchEvent(new it.win.WheelEvent('wheel', { bubbles: true }));
    assert(it.doc.activeElement.id !== 'ex-0-rpe', 'the wheel scrolls the page. In a number field that has the focus it would change the number');
  });
});

const MAXES = { maxHang20mm: 20, pullup1RM: 30, bodyweight: 70 };

test('[IB-135] a number typed in Profile is saved without "Done" too', async () => {
  const leave = {
    '"Done"': it => it.$('[data-bench-toggle]').click(),
    'another page': it => it.$('[data-view="log"]').click(),
    'the phone is locked': it => it.screen(false)
  };
  for (const [how, act] of Object.entries(leave)) {
    await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setGlobalBenchmarks(MAXES) }, async it => {
      await it.drawn();
      await it.tab('profile');
      it.asOnIphone();
      it.$('[data-bench-toggle]').click();
      it.typeOver('[data-bench-input="maxHang20mm"]', '23');
      act(it);
      assertEq(maxes(), [23, 30, 70], how);
    });
  }
});

test('[IB-135] a max below zero that was a mistake: the tap that ended the typing does not count on from it', async () => {
  await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setGlobalBenchmarks(MAXES) }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.asOnIphone();
    it.$('[data-bench-toggle]').click();
    it.win.confirm = () => false;
    const max = '[data-bench-input="maxHang20mm"]', plus = field => it.$(`[data-bench-step="+"][data-bench-field="${field}"]`).click();
    it.typeOver(max, '-5');
    plus('maxHang20mm');
    assertEq([maxes()[0], it.$(max).value], [20, '20'], 'it stays what it was');
    it.typeOver(max, '-5');
    plus('bodyweight');
    assertEq(maxes(), [20, 30, 70.5], 'a tap on another number does');
  });
});

test('[IB-135] a max below zero, and then the phone is locked: the question comes when somebody can see it', async () => {
  await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setGlobalBenchmarks(MAXES) }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.$('[data-bench-toggle]').click();
    const asked = [];
    it.win.confirm = () => { asked.push(it.doc.hidden); return !it.doc.hidden; }; // a hidden page gets a "no" from the browser
    it.typeOver('[data-bench-input="maxHang20mm"]', '-5');
    it.screen(false);
    assertEq([asked, maxes()[0]], [[], 20]);
    it.screen(true);
    assertEq([asked, maxes()[0], it.$('[data-bench-input="maxHang20mm"]').value], [[false], -5, '-5']);
    it.typeOver('[data-bench-input="maxHang20mm"]', '-7');
    it.screen(false);
    assertEq([asked.length, maxes()[0]], [1, -7], 'from one below zero to the next there is no question');
  });
});

test('[IB-141] a new-plan wizard that was cancelled leaves nothing in the next one, on an iPhone too', async () => {
  const next = it => it.$('[data-ob="next"]').click();
  const toTheName = it => { next(it); it.$('[data-cal-date]').click(); next(it); }; // from the maxes, over the schedule
  const changes = {
    'typed': it => it.typeOver('[data-max-input="bodyKg"]', '85'),
    'stepped': it => it.$('[data-field="pullMaxKg"][data-max-step="+"]').click(),
    'named': it => { toTheName(it); it.typeOver('#ob-name', 'Other'); }
  };
  for (const [what, change] of Object.entries(changes)) await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setGlobalBenchmarks(MAXES) }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.asOnIphone();
    const open = () => { it.$('#new-plan-btn').click(); next(it); next(it); };
    open();
    change(it);
    it.$('[data-ob="cancel"]').click();
    open();
    assertEq([...it.doc.querySelectorAll('[data-max-input]')].map(field => field.value), ['20', '30', '70'], what);
    toTheName(it);
    assertEq(it.$('#ob-name').value, 'Hybrid 12wk', what);
    next(it);
    const { plans, activePlanId } = JSON.parse(localStorage.getItem('climb-planner:state'));
    assertEq([maxes(), plans[activePlanId].name], [[20, 30, 70], 'Hybrid 12wk'], what);
  });
});

test('[IB-141] a number that the new-plan wizard refuses goes from its field on an iPhone too', async () => {
  await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setGlobalBenchmarks(MAXES) }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.asOnIphone();
    it.win.confirm = () => false;
    it.$('#new-plan-btn').click();
    const next = () => it.$('[data-ob="next"]').click(), field = name => it.$(`[data-max-input="${name}"]`);
    next(); next();
    for (const [name, typed] of [['bodyKg', '7'], ['hangAddKg', '-10']]) {
      const { value } = field(name);
      it.typeOver(`[data-max-input="${name}"]`, typed);
      next();
      assertEq([/3 \/ 5/.test(it.$('.stepno').textContent), field(name).value], [true, value], name);
    }
  });
});

test('[IB-142] the schedule step stays where it was scrolled to, so the second of two quick taps hits the same button', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.win.frameElement.style.height = '480px'; // low enough for every step to scroll
    it.$('#new-plan-btn').click();
    const next = () => it.$('[data-ob="next"]').click(), body = () => it.$('.wizard-body'), scrollTo = y => { body().scrollTop = y; assertEq(body().scrollTop, y, 'fixture: it scrolls'); };
    next(); next(); next();
    await sleep(450); // a new page takes no taps at first (IB-209)
    scrollTo(350);
    const { left, top } = it.$('[data-cal-nav="1"]').getBoundingClientRect();
    for (const month of ['2027-01-01', '2027-02-01']) {
      it.doc.elementFromPoint(left + 9, top + 9).click();
      assertEq([it.$('.dp-cell:not(.dp-other-month)').dataset.calDate, body().scrollTop], [month, 350]);
    }
    it.$('[data-cal-date="2027-02-22"]').click();
    assertEq([it.$('.dp-selected').dataset.calDate, body().scrollTop], ['2027-02-22', 350]);
    next();
    assertEq(body().scrollTop, 0, 'a new step starts at its top');
    scrollTo(60);
    it.$('[data-ob="back"]').click();
    assertEq(body().scrollTop, 0, 'also on the way back');
  });
});

test('[IB-209] in the new-plan wizard a double tap on "Next" goes one page on, not two', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    const page = () => it.$('.wizard .stepno')?.textContent.slice(-5) ?? null, grade = () => it.$('.bs-val').textContent;
    const next = '[data-ob="next"]', tap = (...sels) => { for (const sel of sels) fingerTap(it.$(sel)); };
    tap('#new-plan-btn', next);
    assertEq(page(), '1 / 5');
    await sleep(450);
    tap(next, next);
    assertEq(page(), '2 / 5', 'the second tap hits the next page');
    // Only the taps are off for that moment. A swipe has to scroll this page, not the one behind it.
    assertEq(it.win.getComputedStyle(it.$('.wizard-body')).pointerEvents, 'auto');
    await sleep(450);
    assertEq(grade(), 'V6', 'fixture');
    tap('[data-grade="1"]', '[data-grade="1"]');
    assertEq(grade(), 'V8', 'two quick taps on + still count twice');
    tap('[data-ob="back"]', '[data-ob="cancel"]');
    assertEq(page(), '1 / 5', 'also on the way back, where "Cancel" is in its place');
    await sleep(450);
    tap('[data-ob="cancel"]', '#new-plan-btn');
    assertEq(page(), null, 'and what was under "Cancel" is not hit');
    await sleep(450);
    tap('#new-plan-btn');
    assertEq(page(), '1 / 5');
  });
});

test('[IB-222] whoever goes by the keys is in the new-plan wizard while it is open, and back at its button after "Cancel"', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    const button = it.$('#new-plan-btn'), here = () => it.doc.activeElement, press = el => { el.focus(); el.click(); };
    press(button);
    const wizard = it.$('.wizard');
    assert(wizard.contains(here()), `the focus is at ${here().outerHTML.slice(0, 80)}`);
    for (const behind of [button, it.$('#tabs [data-view="log"]'), it.$('header')]) {
      behind.focus();
      assert(wizard.contains(here()) && behind.closest('[inert]'), `out of reach: ${behind.outerHTML.slice(0, 80)}`);
    }
    press(it.$('[data-ob="next"]'));
    assertEq(here(), it.$('[data-ob="next"]'), 'also on the next page');
    press(it.$('[data-ob="cancel"]'));
    assertEq([here() === button, it.$('[inert]')], [true, null]);
    press(button);
    for (let i = 0; i < 4; i++) {
      it.$('[data-cal-date="2026-12-14"]')?.click();
      it.$('[data-ob="next"]').click();
    }
    it.$('[data-ob="next"]').click();
    assertEq([it.$('.wizard'), it.$('[inert]')], [null, null], 'after "Create plan", too');
  });
});

test('[IB-211] the back gesture goes one page back in the new-plan wizard, and closes it on the first', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    const waiting = []; // the watchers that have not heard of a Back yet
    it.win.CloseWatcher = class { constructor() { waiting.push(this); } destroy() { if (waiting.includes(this)) waiting.splice(waiting.indexOf(this), 1); } };
    const page = () => it.$('.wizard .stepno')?.textContent.slice(-5) ?? null, tap = sel => it.$(sel).click(), next = '[data-ob="next"]';
    const back = () => { assertEq(waiting.length, 1, 'one of them listens'); waiting.pop().onclose(); return page(); };
    tap('#new-plan-btn'); tap(next); tap(next);
    assertEq([page(), back(), back(), back()], ['3 / 5', '2 / 5', '1 / 5', null]);
    assertEq([waiting.length, it.$('#tabs .active').dataset.view], [0, 'profile'], 'the page that it was opened from');
    tap('#new-plan-btn'); tap('[data-ob="cancel"]');
    assertEq(waiting.length, 0, 'after "Cancel", Back is about the page again');
    delete it.win.CloseWatcher;
    it.win.CloseWatcher = undefined;
    tap('#new-plan-btn');
    assertEq(page(), '1 / 5', 'a browser that does not have it');
  });
});

test('[IB-135] news shows in the open benchmark editor, and an update does not wait for it', async () => {
  await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setGlobalBenchmarks(MAXES) }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.$('[data-bench-toggle]').click();
    Storage.init();
    Storage.setGlobalBenchmarks({ maxHang20mm: 25 });
    await until(() => it.$('[data-bench-input="maxHang20mm"]')?.value === '25', 'the new max');
    it.$('[data-bench-step="+"][data-bench-field="maxHang20mm"]').click();
    assertEq(maxes()[0], 26);
    assertEq(await it.newVersion(), true);
  });
});

test('[IB-135] the plan form keeps what was typed when another button in Profile redraws the page', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.asOnIphone();
    const edited = Storage.activeId(), edit = `[data-action="edit"][data-pid="${edited}"]`;
    it.$(edit).click();
    it.typeOver('#pf-name', 'Winter');
    it.$('#pf-startDate-picker [data-date="2026-11-23"]').click();
    for (const button of ['[data-bench-toggle]', '[data-action="duplicate"]']) it.$(button).click();
    assertEq([it.$('#pf-name').value, it.$('.dp-selected').dataset.date], ['Winter', '2026-11-23']);
    it.$('#pf-save').click();
    const { plans } = JSON.parse(localStorage.getItem('climb-planner:state')), plan = plans[edited];
    assertEq([plan.name, plan.settings.startDate, it.$('#pf-card')], ['Winter', '2026-11-23', null]);
    it.$(edit).click();
    it.typeOver('#pf-name', 'Spring');
    it.$(edit).click();
    assertEq(it.$('#pf-name').value, 'Winter', '"Edit" itself starts over');
  });
});

test('[IB-114] every page follows an update; only the worker of a first visit is no update', async () => {
  const controller = {}, active = {};
  await openApp({ at: '2026-12-10T19:00', worker: { controller: null, active: null } }, async it => {
    await it.drawn();
    assertEq(await it.newVersion(100), false, 'the first worker takes over the page it was installed from');
    assertEq(await it.newVersion(), true, 'the next one is an update');
  });
  await openApp({ at: '2026-12-10T19:00', worker: { controller: null, active } }, async it => {
    await it.drawn();
    assertEq(await it.newVersion(), true, 'loaded with Ctrl+Shift+R, past the worker that is there');
  });
});

test('[IB-116] the page is there while Google\'s library is still loading, and without it', async () => {
  await openApp({ at: '2026-12-10T19:00', library: NEVER, localOnly: false }, async it => {
    await until(() => it.$('#sessionNotes'), "today's page");
    await sleep(200);
    assert(it.$('#authGate').classList.contains('hidden'), 'nobody knows yet whether someone is signed in');
  });
});

test('[IB-114] an update and news wait until an open form is closed, because what is typed there is kept nowhere yet', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    const click = sel => () => it.$(sel).click();
    const forms = { // where it is, what opens it, what closes it
      'the plan form': ['profile', click('[data-action="edit"]'), click('#pf-cancel')],
      'the new-plan wizard': ['profile', click('#new-plan-btn'), click('[data-ob="cancel"]')],
      'a pasted backup': ['profile', () => { it.$('#importBtn').click(); it.type('#ioArea', '{'); }, () => it.tab('today')],
      'the finger-tweak screen': ['today', click('[data-tweak-start]'), click('[data-tweak-screen] [data-close]')]
    };
    const overThePage = ['the new-plan wizard', 'the finger-tweak screen'];
    await it.drawn();
    for (const [name, [tab, open, close]] of Object.entries(forms)) {
      const { setTimeout } = it.win, { doc } = it;
      it.win.setTimeout = (fn, ms, ...args) => setTimeout.call(it.win, fn, ms / 20, ...args);
      if (it.win.location.hash !== '#' + tab) await it.tab(tab);
      open();
      const page = it.$('#view').firstElementChild;
      Storage.setDay('2026-12-07', { sessionNotes: name });
      assertEq(await it.newVersion(100), false, `${name} is open`);
      assertEq(it.$('#view').firstElementChild === page, !overThePage.includes(name), `the page with ${name}`);
      close();
      await until(() => it.doc !== doc, `the reload once ${name} is closed`);
      await it.drawn();
    }
  });
});

test('[IB-116] nobody signed in: the question comes up over the page', async () => {
  await openApp({ at: '2026-12-10T19:00', localOnly: false }, async it => {
    await until(() => it.$('#authGate')?.classList.contains('hidden') === false, 'the question');
    it.$('#localOnlyBtn').click();
    assert(it.$('#authGate').classList.contains('hidden') && it.$('#sessionNotes'), 'locally only');
  });
});

test('[IB-254] a tap on a tab draws its page once, and the Back button still finds the page before', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    let draws = 0;
    new it.win.MutationObserver(() => { draws++; }).observe(it.$('#view'), { childList: true });
    await it.tab('log');
    assertEq(draws, 1);
    it.win.location.hash = '#today'; // as Back does
    await until(() => it.$('#sessionNotes') && it.$('[data-view="today"]').classList.contains('active'), 'Today');
    it.$('[data-view="today"]').click();
    await sleep(20);
    assertEq(draws, 3, 'a tap on the tab that is open draws it again, from the top');
    await it.tab('log');
    it.win.location.hash = '#nothing-like-this'; // a mistyped or very old address
    await until(() => it.$('#sessionNotes'), 'Today');
    assertEq([...it.doc.querySelectorAll('#tabs .active')].map(tab => tab.dataset.view), ['today'], 'the tab of the page that is there');
  });
});

test('[IB-116] a page that can\'t be drawn says so, and the rest of the app starts all the same', async () => {
  // Data that no version stores: a note and a title that can't be made into text. Today stumbles over the one, the Log over the other.
  const breakDay = () => {
    const state = JSON.parse(localStorage.getItem('climb-planner:state')), noText = { toString: null };
    Object.values(state.plans)[0].days['2026-12-10'] = { status: 'completed', sessionNotes: noText, label: noText, exercises: [] };
    localStorage.setItem('climb-planner:state', JSON.stringify(state));
  };
  const says = /can't be shown/;
  await openApp({ at: '2026-12-10T19:00', localOnly: false, prepare: breakDay }, async it => {
    await until(() => it.$('#authGate')?.classList.contains('hidden') === false, 'the question about signing in');
    assert(says.test(it.text()), `Today: ${it.text()}`);
    await it.tab('profile');
    assert(it.$('#exportBtn') && !says.test(it.text()), 'Profile still works, with the backup');
    assert(await it.newVersion(), 'an update still gets in');
  });
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('log');
    breakDay();
    await until(() => says.test(it.text()), 'the same words when such data comes from another tab');
  });
});

test('[IB-252] a day with an empty place in its exercises, as older versions could leave it, no longer blanks Today and the Log', async () => {
  const leaveHole = () => {
    Storage.setDay('2026-12-07', { status: 'completed' });
    const state = JSON.parse(localStorage.getItem('climb-planner:state'));
    Object.values(state.plans)[0].days['2026-12-07'].exercises = [{ name: 'Hang', kind: 'hangboard', actual: { kg: 10 } }, null];
    localStorage.setItem('climb-planner:state', JSON.stringify(state));
  };
  await openApp({ at: '2026-12-10T19:00', prepare: leaveHole }, async it => {
    await it.drawn();
    const today = it.text();
    await it.tab('log');
    assertEq([today, it.text()].map(text => /can't be shown/.test(text)), [false, false]);
  });
});

test('[IB-106] signing in with the new-plan wizard open: it asks, before a new plan takes the place of the synced one', async () => {
  const account = named => {
    resetStorage();
    if (named) Storage.updatePlan(Storage.activeId(), { name: named });
    Storage.setGlobalBenchmarks({ maxHang20mm: 33, pullup1RM: 44, bodyweight: 71 });
    return JSON.parse(localStorage.getItem('climb-planner:state'));
  };
  for (const [synced, answer] of [[account('Spring'), true], [account('Spring'), false], [account(), null]]) {
    await openApp({ at: '2026-12-10T19:00', localOnly: false, prepare: () => localStorage.clear(), synced }, async it => {
      const asked = [], typed = () => it.$('[data-max-input="hangAddKg"]')?.value, next = () => it.$('[data-ob="next"]').click();
      await until(() => it.$('#authGate')?.classList.contains('hidden') === false, 'the question about signing in, which can come late');
      it.win.confirm = question => { asked.push(question); return answer; };
      await it.tab('profile');
      it.$('#new-plan-btn').click();
      next(); next();
      it.set('[data-max-input="hangAddKg"]', '25');
      if (answer) it.screen(false); // Google's window can cover the app until all is there
      it.$('#signInBtn').click();
      await until(() => it.$('#authGate').classList.contains('hidden'), 'signed in');
      if (answer) { assertEq(asked, [], 'a browser may answer for a page that nobody sees'); it.screen(true); }
      const once = answer === null ? [] : [true];
      assertEq(asked.map(question => /"Spring"/.test(question)), once);
      const storage = await it.storage(), maxes = () => ['maxHang20mm', 'pullup1RM', 'bodyweight'].map(key => storage.get().benchmarks[key]);
      if (answer) {
        assertEq([it.$('.wizard'), storage.listPlans().map(plan => plan.name), maxes()], [null, ['Spring'], [33, 44, 71]]);
        return;
      }
      it.screen(true);
      assertEq([typed(), asked.length], ['25', once.length], 'the setup goes on, and it does not ask again');
      next();
      it.$('[data-cal-date="2026-12-14"]').click();
      next();
      it.$('#ob-name').value = 'New';
      it.$('#ob-name').dispatchEvent(new it.win.Event('input'));
      next();
      assertEq([storage.getActivePlan().name, storage.listPlans().length, maxes()], ['New', answer === null ? 1 : 2, [25, 44, 71]], 'the empty plan of a new device makes way (IB-208)');
      await until(() => /New/.test(it.text()) && it.$('#tabs .active').dataset.view === 'profile', 'the page the setup was opened from');
    });
  }
});

test('[IB-116] Profile says who is signed in as soon as that is known, but not over an open form', async () => {
  await openApp({ at: '2026-12-10T19:00', localOnly: false }, async it => {
    await until(() => it.$('#authGate')?.classList.contains('hidden') === false, 'nobody is signed in');
    await it.tab('profile');
    assert(it.$('#signInBtn2') && /signed-out/.test(it.$('.p-sub').textContent), 'fixture');
    const { server } = await it.win.eval(`import('${HOME}tests/fakes/firebase.js')`);
    it.$('[data-action="edit"]').click();
    server.signIn('me');
    await until(() => /^synced/.test(it.$('#syncStatus').textContent), 'synced');
    assert(it.$('#pf-card') && it.$('#signInBtn2'), 'the form stays open');
    assertEq(it.$('.p-sub').textContent, it.$('#syncStatus').textContent, 'the two lines about the sync');
    it.$('#pf-cancel').click();
    assert(it.$('#signOutBtn'), 'signed in');
    server.signIn(null);
    await until(() => it.$('#signInBtn2'), 'signed out, in another tab for example');
  });
});

test('[IB-307] "Sign in" tapped in Profile before the app could ask: the question does not come up as well, and one window is enough', async () => {
  let arrive;
  const library = new Promise(done => { arrive = done; });
  await openApp({ at: '2026-12-10T19:00', library, localOnly: false }, async it => {
    await it.drawn();
    const { server, authError } = await it.win.eval(`import('${HOME}tests/fakes/firebase.js')`), asks = () => !it.$('#authGate').classList.contains('hidden');
    await it.tab('profile');
    let answer;
    const open = () => new Promise(done => { answer = done; }), fails = code => () => { throw authError(code); };
    server.onPopup = open;
    it.$('#signInBtn2').click();
    it.$('#signInBtn2').click(); // nothing seemed to happen
    arrive();
    await until(() => answer, 'the window');
    answer();
    await until(() => it.$('#signOutBtn'), 'signed in');
    assertEq([asks(), server.popups], [false, 1]);
    // Closed without signing in: no error, and the next tap opens it again. A second window ends the first.
    server.signIn(null);
    await until(() => it.$('#signInBtn2'), 'signed out');
    it.$('#importBtn').click();
    it.type('#ioArea', '{');
    for (const happens of [fails('auth/popup-closed-by-user'), open, open]) {
      server.onPopup = happens;
      it.$('#signInBtn2').click();
      await sleep(20);
      assertEq([it.$('.toast')?.textContent, it.$('#ioArea').value], [undefined, '{'], 'a pasted backup is still there');
    }
    server.onPopup = fails('auth/network-request-failed');
    it.$('#signInBtn2').click();
    await until(() => it.$('.toast'), 'what is wrong');
    assertEq([it.$('.toast').textContent, server.popups], ['Sign-in failed: Firebase: Error (auth/network-request-failed).', 5]);
  });
});

test('[IB-307] the question about signing in: it stays until someone is signed in, here or in another tab, and their data is here', async () => {
  for (const elsewhere of [false, true]) await openApp({ at: '2026-12-10T19:00', localOnly: false }, async it => {
    const asks = () => it.$('#authGate')?.classList.contains('hidden') === false, alerts = [];
    await until(asks, 'the question');
    const { server, authError } = await it.win.eval(`import('${HOME}tests/fakes/firebase.js')`);
    it.win.alert = text => alerts.push(text);
    for (const code of ['auth/popup-closed-by-user', 'auth/network-request-failed']) {
      server.onPopup = () => { throw authError(code); };
      it.$('#signInBtn').click();
      await sleep(20);
    }
    assertEq([asks(), alerts], [true, ['Sign-in failed: Firebase: Error (auth/network-request-failed).']]);
    server.stuck = true;
    if (elsewhere) server.signIn('me'); else it.$('#signInBtn').click();
    await sleep(50);
    assertEq([asks(), it.$('#syncStatus').textContent], [true, 'signed-in: connecting…']);
    server.stuck = false;
    server.line(true);
    await until(() => !asks(), 'the question goes');
    assert(!/connecting/.test(it.$('#syncStatus').textContent), 'not before the server has answered');
  });
});

test('[IB-106] the phone is locked while a note is typed: the note goes up at once too', async () => {
  await openApp({ at: '2026-12-10T19:00', localOnly: false }, async it => {
    const server = await it.signIn();
    it.type('#sessionNotes', 'good session');
    it.screen(false);
    await sleep(100);
    assert(JSON.stringify(server.read('me')).includes('good session'), 'the phone may stop the app now');
  });
});

test('[IB-106] another account signs in: the page no longer shows the plan of the first one', async () => {
  await openApp({ at: '2026-12-10T19:00', localOnly: false }, async it => {
    const server = await it.signIn();
    assert(it.$('#sessionNotes'), 'fixture: a session');
    it.win.confirm = () => true;
    server.signIn('you');
    await until(() => /Set up your cycle/.test(it.text()), 'a page without a plan, because this account has none');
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

test('[IB-264] the folded check-in opens when another device brings pain, and with the next day, which has no answer yet', async () => {
  const answered = pain => ({ readiness: { sleep: 4, soreness: 4, fatigue: 4, pain: { value: pain } } });
  await openApp({ at: '2026-12-10T19:00', prepare: () => Storage.setDay('2026-12-10', answered(0)) }, async it => {
    await it.drawn();
    const isOpen = () => it.$('[data-fold="check-in"]').open, says = text => until(() => it.$('[data-check-in-line]').textContent === text, text);
    assertEq([isOpen(), it.$('.acc[data-ex]').open], [false, true]);
    it.$('.acc[data-ex]').open = false;
    Storage.setDay('2026-12-10', answered(1));
    await says('Normal · pain 1');
    assertEq([isOpen(), it.$('.acc[data-ex]').open], [false, false], 'news leave a fold as it is');
    Storage.setDay('2026-12-10', answered(6));
    await says('Normal · pain 6');
    assertEq(isOpen(), true, 'with the way to a finger-tweak return in it');
    Storage.setDay('2026-12-10', answered(0));
    await says('Normal · pain 0');
    it.$('[data-fold="check-in"]').open = false;
    it.leaveUntil('2026-12-12T10:00');
    await says('');
    assertEq(isOpen(), true, 'Saturday');
  });
});

test('[IB-134] a new day and an update leave the form for a new cycle open, with the date typed there', async () => {
  await openApp({ at: '2027-02-25T19:00' }, async it => {
    await it.drawn();
    const form = () => [it.$('[data-cycle-form]').hidden, it.$('#newCycleStartDate').value];
    it.$('[data-cycle-open]').click();
    assertEq(form(), [false, '2027-03-01']);
    it.leaveUntil('2027-03-02T08:00');
    assertEq(form(), [true, '2027-03-08'], 'a form that nobody touched starts over, with a new proposal');
    it.$('[data-cycle-open]').click();
    it.set('#newCycleStartDate', '2027-03-15');
    it.$('#newCycleStartDate').blur();
    it.leaveUntil('2027-03-03T08:00');
    assertEq(form(), [false, '2027-03-15'], 'the next morning');
    const { setTimeout } = it.win, { doc } = it;
    it.win.setTimeout = (fn, ms, ...args) => setTimeout.call(it.win, fn, ms / 20, ...args);
    assertEq(await it.newVersion(100), false, 'the update waits');
    assertEq(form(), [false, '2027-03-15']);
    it.$('[data-cycle-start]').click();
    await until(() => it.doc !== doc, 'the reload once the new cycle is there');
    assertEq(Object.values(JSON.parse(localStorage.getItem('climb-planner:state')).plans)[0].settings.startDate, '2027-03-15');
  });
});

test('[IB-134] a new cycle starts in the plan on the page, also when another device has put a different one in use', async () => {
  // Both plans are over, or the second one is in week 2. The first one is in use when the form is opened.
  const over = '2026-11-30', running = '2027-02-15', state = () => JSON.parse(localStorage.getItem('climb-planner:state'));
  const changeOver = (start, deleteFirst = false) => {
    Storage.init();
    const first = Storage.activeId(), second = Storage.addPlan({ name: 'Second' });
    Storage.setPlanSettings(second, { startDate: start, anchorMode: 'startDate' });
    Storage.setActivePlan(second);
    if (deleteFirst) Storage.deletePlan(first);
    return [first, second];
  };
  const fill = it => { it.$('[data-cycle-open]').click(); it.set('#newCycleStartDate', '2027-03-08'); it.win.focus(); it.$('#newCycleStartDate').focus(); };
  await openApp({ at: '2027-02-25T19:00' }, async it => {
    await it.drawn();
    fill(it);
    const [first, second] = changeOver(running);
    await sleep(100);
    it.$('[data-cycle-start]').click();
    const { plans, activePlanId } = state();
    assertEq([plans[first].settings.startDate, plans[second].settings.startDate, activePlanId], ['2027-03-08', running, first], 'and that plan is in use again');
    await until(() => /Week 1/.test(it.text()), 'its first week');
  });
  await openApp({ at: '2027-02-25T19:00' }, async it => {
    await it.drawn();
    fill(it);
    const [, second] = changeOver(over, true);
    await sleep(100);
    it.$('[data-cycle-start]').click();
    assert(/plan was deleted/.test(it.$('.toast')?.textContent), 'it says why nothing was saved');
    assertEq(state().plans[second].settings.startDate, over);
  });
  await openApp({ at: '2027-02-25T19:00' }, async it => {
    await it.drawn();
    fill(it);
    it.$('#newCycleStartDate').blur();
    const [, second] = changeOver(over);
    await until(() => it.$('.plan-tab.active')?.dataset.planId === second, 'the page of the other plan');
    assertEq(it.$('[data-cycle-form]').hidden, true, 'the open form belongs to the first one');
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
    assertEq([it.doc.activeElement.id, it.doc.activeElement.value], ['sessionNotes', 'typing'], 'the page waits until the field is left');
    it.$('#sessionNotes').blur();
    await until(() => it.$('[data-ex-notes="0"]').value === 'from the other tab', 'the news, a moment later');
    const day = Object.values(JSON.parse(localStorage.getItem('climb-planner:state')).plans)[0].days['2026-12-10'];
    assertEq([day.exercises[0].actual.rpe, day.exercises[0].notes, day.exercises[1].actual.rpe, day.sessionNotes], [8, 'from the other tab', 7, 'typing']);
  });
});

test('[IB-134] the plan in use changes while something is typed: it stays in the plan it was typed in', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.set('#ex-0-rpe', '8');
    it.type('#sessionNotes', 'typing');
    Storage.init();
    const first = Storage.activeId(), second = Storage.addPlan({ name: 'Second' });
    Storage.setPlanSettings(second, { startDate: '2026-11-30', anchorMode: 'startDate' });
    Storage.setActivePlan(second);
    await sleep(100);
    assertEq(it.doc.activeElement.id, 'sessionNotes', 'the page waits until the field is left');
    it.$('#sessionNotes').blur();
    await until(() => it.$('.plan-tab.active')?.dataset.planId === second, 'the page of the other plan');
    const { plans } = JSON.parse(localStorage.getItem('climb-planner:state')), day = plans[first].days['2026-12-10'];
    assertEq([day.sessionNotes, day.exercises[0].actual.rpe, Object.keys(plans[second].days)], ['typing', 8, []]);
  });
});

test('[IB-134] the plan on the page is deleted while something is typed: the app says so, and it does not go into another plan', async () => {
  const deletePlan = () => {
    Storage.init();
    const first = Storage.activeId(), second = Storage.addPlan({ name: 'Second' });
    Storage.setActivePlan(second);
    Storage.deletePlan(first);
    return sleep(100);
  };
  const check = async it => {
    assert(/deleted/.test(it.$('.toast')?.textContent), 'it says why nothing was saved');
    await until(() => /Set up your cycle/.test(it.text()), 'the page of the other plan');
    assertEq(stored(), {});
  };
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.type('#sessionNotes', 'typing');
    await deletePlan();
    it.$('#sessionNotes').blur();
    await check(it);
  });
  // The same for a tap that changes the plan itself.
  await openApp({ at: '2026-12-31T19:00', prepare: () => Storage.setDay('2026-12-07', { status: 'completed' }) }, async it => {
    await it.drawn();
    it.win.focus();
    it.$('#sessionNotes').focus();
    await deletePlan();
    it.$('[data-gap-extend]').click();
    await check(it);
  });
});

test('[IB-143] the page follows an entry made with "+" or typed, and quick taps on "+" all count', async () => {
  // The check-in suggests rest, and the athlete trains all the same: a Monday with loads, a Saturday without.
  const tired = iso => () => {
    Storage.setGlobalBenchmarks({ ...MAXES, history: [{ date: '2026-11-30', maxHang20mm: 20, pullup1RM: 30, cycleStart: true }] });
    Storage.setDay(iso, { readiness: { sleep: 1, soreness: 1, fatigue: 1 } });
  };
  for (const [iso, field, loads] of [['2026-12-07', 'ex-1-kg', ['rest suggested', 'kg']], ['2026-12-12', 'ex-0-reps', [undefined, undefined]]]) {
    const asksForRest = it => [!!it.$('[data-readiness-swap-banner]'), it.$(`[data-ex="${field[3]}"] .acc-sub`).textContent.match(/rest suggested|kg/)?.[0]];
    await openApp({ at: `${iso}T19:00`, prepare: tired(iso) }, async it => {
      await it.drawn();
      assertEq(asksForRest(it), [true, loads[0]], 'fixture');
      const plus = () => it.$(`[data-step="+"][data-target="${field}"]`), first = Number(it.$('#' + field).value);
      plus().closest('details').open = true;
      plus().scrollIntoView({ block: 'center' });
      const { left, top } = plus().getBoundingClientRect();
      for (const taps of [1, 2, 3]) {
        const hit = it.doc.elementFromPoint(left + 9, top + 9);
        hit.focus(); hit.click();
        assertEq([Number(it.$('#' + field).value), asksForRest(it), it.doc.activeElement === plus()], [first + taps * plus().dataset.stepAmount, [false, loads[1]], true], `${iso}, tap ${taps}`);
        assert(Math.abs(plus().getBoundingClientRect().top - top) <= 1, `${iso}: the button moved by ${plus().getBoundingClientRect().top - top}`);
      }
    });
    // A tap beside the field leaves nothing with the focus, and the page draws no frame around a title. After
    // the Tab key the next one is within the same card.
    for (const [leave, focused] of [[el => el.blur(), 'BODY'], [el => el.closest('.stepper').querySelector('[data-step="+"]').focus(), 'SUMMARY']]) {
      await openApp({ at: `${iso}T19:00`, prepare: tired(iso) }, async it => {
        await it.drawn();
        it.$('#' + field).closest('details').open = true;
        it.typeOver('#' + field, '3');
        leave(it.$('#' + field));
        await until(() => !asksForRest(it)[0], 'the page without the offer');
        assertEq([asksForRest(it), it.doc.activeElement.tagName], [[false, loads[1]], focused], `${iso}, typed`);
      });
    }
  }
  // A question that was opened right after typing stays open when the page follows.
  const inReturn = () => { tired('2026-12-07')(); Storage.setGlobalBenchmarks({ fingerTweak: { armedAt: '2026-11-30', ceilingPct: 0.85, lastRampIso: '2026-11-30', redFlagsAckAt: '2026-11-30' } }); };
  await openApp({ at: '2026-12-07T19:00', prepare: inReturn }, async it => {
    await it.drawn();
    const asks = () => ['[data-tweak-stop-ask]', '[data-tweak-actions]'].map(part => !it.$(part).hidden);
    it.$('[data-ex="1"]').open = true;
    it.typeOver('#ex-1-kg', '9');
    it.$('#ex-1-kg').blur();
    it.$('[data-tweak-stop]').click();
    assertEq([asks(), !!it.$('[data-readiness-swap-banner]')], [[true, false], true], 'fixture');
    await until(() => !it.$('[data-readiness-swap-banner]'), 'the page without the offer');
    assertEq(asks(), [true, false]);
    it.$('[data-tweak-stop-no]').click();
    assertEq(asks(), [false, true], 'and it can still be answered');
  });
  // So does the red-flag screen, and the focus stays in it. It lies outside of the page.
  await openApp({ at: '2026-12-07T19:00', prepare: tired('2026-12-07') }, async it => {
    await it.drawn();
    it.$('[data-ex="1"]').open = true;
    it.typeOver('#ex-1-kg', '9');
    it.$('#ex-1-kg').blur();
    it.$('[data-tweak-start]').click();
    const isIn = () => it.$('.wizard')?.contains(it.doc.activeElement);
    assertEq([isIn(), !!it.$('[data-readiness-swap-banner]')], [true, true], 'fixture');
    await until(() => !it.$('[data-readiness-swap-banner]'), 'the page without the offer');
    assertEq(isIn(), true, 'or Page Down scrolls the page behind it');
  });
  // On an iPhone the cursor stays in a field while a button is tapped.
  await openApp({ at: '2026-12-07T19:00', prepare: tired('2026-12-07') }, async it => {
    await it.drawn();
    it.asOnIphone();
    it.$('[data-ex="1"]').open = true;
    it.typeOver('#ex-1-reps', '4');
    it.$('[data-step="+"][data-target="ex-1-kg"]').click();
    Storage.init();
    assertEq([Storage.getDay('2026-12-07').exercises[1].actual, it.$('#ex-1-reps').value], [{ reps: 4, kg: 0.5 }, '4']);
  });
});

// How many pixels down the middle of an element does a finger reach it on? And from edge to edge?
function reachOf(el) {
  const { left, top, width, height } = el.getBoundingClientRect(), [x, y] = [left + width / 2, top + height / 2];
  const isOn = (dx, dy) => el.contains(el.ownerDocument.elementFromPoint(x + dx, y + dy));
  const span = at => { let from = 0, to = 0; while (isOn(...at(from - 1))) from--; while (isOn(...at(to + 1))) to++; return to - from + 1; };
  return { wide: span(d => [d, 0]), high: span(d => [0, d]) };
}

test('[IB-144] a row of the Log reacts to a tap wherever it is touched, and "Cancel" is 44 pixels high to a finger', async () => {
  const prepare = () => Storage.setDay('2026-12-07', { sessionNotes: 'Short on time', readiness: { pain: { value: 6 } } }, { status: 'partial' });
  await openApp({ at: '2026-12-08T19:00', prepare }, async it => {
    await it.drawn();
    await it.tab('log');
    const row = () => it.$('.log-row-header'), card = () => row().closest('.card').getBoundingClientRect(), isOpen = () => row().getAttribute('aria-expanded') === 'true';
    const { wide, high } = reachOf(row());
    assert(wide >= card().width - 3 && high >= card().height - 3, `${wide} x ${high} of ${card().width} x ${card().height}`);
    it.doc.elementFromPoint(card().left + 4, card().bottom - 4).click();
    assert(isOpen());
    const note = it.$('#feedList p').getBoundingClientRect();
    it.doc.elementFromPoint(note.left + 9, note.top + 9).click();
    assert(isOpen(), 'what is below the row does not close it');

    await it.tab('profile');
    it.$('#new-plan-btn').click();
    for (const step of [1, 2, 3]) { await sleep(450); assert(reachOf(it.$('.wizard .cancel')).high >= 44, `step ${step}`); it.$('[data-ob="next"]').click(); }
    it.$('.wizard .cancel').click();
  });
});

test('[IB-152] a row of the Log says in full what was trained, also on a narrow phone', async () => {
  const hung = { sessionId: 'mon-hangboard-base', label: 'Hangboard (base) + S&C', phase: 'taper', isDeload: true, exercises: ['Max hangs (intro)', 'Weighted pull-ups'].map(name => ({ name, actual: { kg: 16.5, rpe: 8.5 } })) };
  const climbed = { sessionId: 'thu-limit', label: 'Max hangs + Limit Bouldering', phase: 'build', isDeload: true, exercises: [{ name: 'Limit bouldering', actual: { rpe: 9 } }] };
  const prepare = () => { Storage.setDay('2026-12-21', { status: 'completed' }, hung); Storage.setDay('2026-12-24', { status: 'completed' }, climbed); };
  await openApp({ at: '2027-01-08T19:00', prepare }, async it => {
    await it.drawn();
    await it.tab('log');
    for (const width of [320, 390]) {
      it.win.frameElement.style.width = `${width}px`;
      const rows = [...it.doc.querySelectorAll('.log-row-header')];
      assertEq(rows.map(row => row.querySelector('.muted').textContent), ['Max hangs + Limit Bouldering · RPE 9', 'Hangboard (base) + S&C · Max hangs (intro) 16.5kg @8.5 · Weighted pull-ups 16.5kg @8.5']);
      for (const row of rows) {
        assert(/2026/.test(row.textContent) && /Deload/.test(row.textContent), 'fixture');
        for (const el of [row, row.querySelector('.muted')]) assert(el.scrollWidth <= el.clientWidth, `${width}: ${el.textContent.trim()} is cut off`);
        assertEq(row.querySelector('.muted').getBoundingClientRect().left, row.querySelector('b').getBoundingClientRect().left, 'a line of its own');
      }
      assert(it.doc.documentElement.scrollWidth <= width, `${width}: the page is ${it.doc.documentElement.scrollWidth} wide`);
    }
  });
});

test('[IB-212] the plan that a row of the Log is from does not make the page wider than a narrow phone', async () => {
  const names = ['Trip to Railay with the whole gym crew, second attempt', 'Wettkampfvorbereitungsphase2027FrühlingBouldernUndSeilklettern'];
  await openApp({ at: '2027-01-08T19:00', prepare: () => names.forEach(name => Storage.setDay(Storage.addPlan({ name }), '2027-01-07', { status: 'completed', label: 'Limit Bouldering' })) }, async it => {
    await it.drawn();
    await it.tab('log');
    for (const width of [320, 375]) {
      it.win.frameElement.style.width = `${width}px`;
      const lines = [...it.doc.querySelectorAll('.log-row-header .muted')];
      assertEq(lines.map(el => el.textContent).sort(), names.map(name => `${name} · Limit Bouldering`));
      for (const el of lines) assert(el.getBoundingClientRect().right <= width - 16, `${width}: ${el.textContent} ends at ${el.getBoundingClientRect().right}`);
      assert(it.doc.documentElement.scrollWidth <= width, `${width}: the page is ${it.doc.documentElement.scrollWidth} wide`);
    }
  });
});

test('[IB-314] a plan name that is one long word makes no page wider than a narrow phone', async () => {
  const name = 'Wettkampfvorbereitungsphase2027FrühlingBouldernUndSeilklettern';
  const prepare = () => {
    Storage.updatePlan(Storage.activeId(), { name });
    for (const plan of [Storage.activeId(), Storage.addPlan({ name, startDate: '2026-11-30' })]) Storage.setDay(plan, '2026-12-07', { status: 'completed', exercises: [{ name: 'Max hangs', kind: 'hangboard', actual: { kg: 10, rpe: 8 } }] });
  };
  await openApp({ at: '2026-12-10T19:00', prepare }, async it => {
    await it.drawn();
    for (const page of ['today', 'cycle', 'log', 'log charts', 'log phases', 'log one', 'profile']) {
      const [tab, part] = page.split(' ');
      if (it.win.location.hash !== `#${tab}`) await it.tab(tab);
      if (part === 'one') it.set('#logPlanFilter', it.$('#logPlanFilter').options[1].value);
      else if (part) it.$(`[data-log-tab="${part}"]`).click();
      if (page !== 'cycle') await until(() => it.text().includes(name), `the name on ${page}`);
      for (const width of [320, 375]) {
        it.win.frameElement.style.width = `${width}px`;
        assert(it.doc.documentElement.scrollWidth <= width, `${page}, ${width}: the page is ${it.doc.documentElement.scrollWidth} wide`);
        if (part !== 'phases') continue;
        const [dot, title] = [...it.$('#logContent .row').children].map(el => el.getBoundingClientRect());
        assert(title.top < dot.bottom, 'the name stands beside its dot, not below it');
      }
    }
    it.win.frameElement.style.width = '320px';
    it.$('[data-action="archive"]').click();
    const news = it.$('.toast').getBoundingClientRect();
    assert(it.$('.toast').textContent.includes(name) && news.left >= 0 && news.right <= 320, `the message that names it goes from ${news.left} to ${news.right}`);
  });
});

test('[IB-155] every button has a name for a screen reader, and pale numbers can still be read', async () => {
  const prepare = () => { Storage.setGlobalBenchmarks(MAXES); Storage.setDay('2026-12-07', { status: 'completed' }); Storage.setPlanSettings(Storage.getActivePlan().id, { anchorMode: 'compDate', compDate: '2027-02-25' }); };
  await openApp({ at: '2026-12-08T19:00', prepare }, async it => {
    await it.drawn();
    const rgb = color => color.match(/[\d.]+/g).map(Number), over = ([r, g, b, a = 1], below) => [r, g, b].map((v, i) => v * a + below[i] * (1 - a));
    const light = color => color.map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const groundOf = el => (el ? over(rgb(it.win.getComputedStyle(el).backgroundColor), groundOf(el.parentElement)) : [0, 0, 0]);
    const contrastOf = el => {
      const { color, opacity } = it.win.getComputedStyle(el), page = groundOf(el.parentElement);
      const [a, b] = [rgb(color), groundOf(el)].map(part => light(over([...part, Number(opacity)], page))).sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    };
    const check = page => {
      const pale = [...it.doc.querySelectorAll('.badge, .cyc-cell, .dp-cell')].filter(el => contrastOf(el) < 4.5);
      assertEq(pale.map(el => `${el.className} ${contrastOf(el).toFixed(2)}`), [], page);
      const unnamed = [...it.doc.querySelectorAll('button')].filter(btn => !(btn.getAttribute('aria-label') ?? btn.textContent).trim());
      assertEq(unnamed.map(btn => btn.outerHTML.slice(0, 90)), [], page);
      assertEq([...it.doc.querySelectorAll('[role="tablist"]')].filter(list => !list.querySelector('[role="tab"]')).length, 0, `${page}: tabs without a tab`);
    };
    check('Today');
    const chips = [...it.doc.querySelectorAll('[data-drill-chip]')];
    chips[1].click();
    assertEq(chips.map(chip => chip.getAttribute('aria-pressed')), chips.map((_, i) => String(i === 1)));
    await it.tab('log');
    check('Log');
    it.$('[data-log-tab="charts"]').click();
    const levels = [...it.doc.querySelectorAll('h1, #view h2, #view h3')].map(el => +(el.getAttribute('aria-level') ?? el.tagName[1]));
    assertEq(levels, [1, 2, 2, 2], 'no level of the titles is skipped');
    it.$('[data-log-tab="phases"]').click();
    check('Phases');
    await it.tab('profile');
    it.$('[data-action="edit"]').click();
    check('Profile');
    const colours = () => [...it.doc.querySelectorAll('.color-swatch')].map(btn => [btn.getAttribute('aria-label'), btn.getAttribute('aria-pressed')]);
    assertEq(new Set(colours().map(([name]) => name)).size, 6, 'six names');
    for (const color of ['#F0607A', '#6E8BF0']) it.$(`.color-swatch[data-color="${color}"]`).click();
    assertEq(colours().filter(([, pressed]) => pressed === 'true'), [['blue', 'true']]);

    await it.tab('cycle');
    check('Cycle');
    const nameOf = iso => it.$(`[data-date="${iso}"]`).getAttribute('aria-label');
    assertEq(['2026-12-07', '2026-12-09', '2026-12-28', '2027-02-25'].map(nameOf), ['Mon 7 Dec: base, done', 'Wed 9 Dec: base, rest day', 'Mon 28 Dec: base, deload', 'Thu 25 Feb: taper, goal']);
  });
});

test('[IB-213] Cycle: a tapped day stays under the finger, and the page moves only as far as its card needs', async () => {
  for (const [cycleWeeks, width, height] of [[8, 320, 568], [40, 375, 667]]) await openApp({ at: '2026-12-08T19:00', prepare: () => Storage.setPlanSettings(Storage.activeId(), { cycleWeeks }) }, async it => {
    Object.assign(it.win.frameElement.style, { width: `${width}px`, height: `${height}px` });
    await it.drawn();
    await it.tab('cycle');
    const day = iso => it.$(`[data-date="${iso}"]`), boxOf = el => el.getBoundingClientRect(), last = [...it.doc.querySelectorAll('.cyc-cell')].at(-1).dataset.date;
    it.doc.documentElement.style.overflowAnchor = 'none'; // Safari does not keep things in their place by itself
    // The card opens below the open one, then above it, and high and low on the screen.
    for (const [iso, block] of [['2026-11-30', 'center'], ['2026-12-23', 'center'], [last, 'end'], ['2027-01-02', 'center'], ['2026-12-12', 'end'], ['2026-12-10', 'nearest']]) {
      day(iso).scrollIntoView({ block });
      const { top } = boxOf(day(iso)), bar = boxOf(it.$('#tabs')).top;
      assert(top > 43 && top < bar, `fixture: ${iso} is at ${top}`);
      day(iso).click();
      // Below the card there is a little room up to the bar, as at the end of every page.
      const moved = () => top - boxOf(day(iso)).top, room = () => bar - 13 - boxOf(it.$('.detail-card')).bottom;
      const isRight = () => moved() >= -1 && room() >= -1 && (moved() <= 1 || room() <= 1) && boxOf(day(iso)).top > 43;
      await until(isRight, `${iso}, tapped at ${top}`);
      await sleep(60);
      assert(isRight(), `${iso}, tapped at ${top}: it moved by ${moved()}, with ${room()} left below the card`);
    }
    assert(boxOf(it.$('#dayPanel + .wk-row')).top - boxOf(it.$('.detail-card')).bottom >= 5, 'the card does not touch the next week');
  });
});

test('[IB-218] Profile: the edit form opens with its heading below the header', async () => {
  await openApp({ at: '2026-12-08T19:00', prepare: () => ['Spring', 'Summer'].forEach(name => Storage.addPlan({ name })) }, async it => {
    Object.assign(it.win.frameElement.style, { width: '375px', height: '667px' });
    await it.drawn();
    await it.tab('profile');
    it.$('[data-action="edit"]').click();
    const top = () => it.$('#pf-card h2').getBoundingClientRect().top, header = it.$('.app-header').getBoundingClientRect().bottom;
    await until(() => top() < 200, 'the page scrolls to the form');
    for (let was; was !== top(); await sleep(80)) was = top();
    assert(top() >= header, `the heading is at ${top()}, and the header ends at ${header}`);
  });
});

test('[IB-144] on a narrow phone no word on a button is cut in two', async () => {
  await openApp({ at: '2026-12-07T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    it.$('[data-bench-toggle]').click();
    for (const width of [320, 375, 402, 430]) {
      it.win.frameElement.style.width = `${width}px`;
      const pills = [...it.doc.querySelectorAll('[data-style-pill], [data-angle-pill]')];
      assertEq(pills.length, 9, 'fixture');
      for (const pill of pills) {
        const range = it.doc.createRange();
        range.selectNodeContents(pill);
        const lines = new Set([...range.getClientRects()].map(line => Math.round(line.top))).size;
        assert(lines <= pill.textContent.split(' ').length, `${width}: ${pill.textContent} on ${lines} lines`);
        assert(pill.scrollWidth <= pill.clientWidth, `${width}: ${pill.textContent} sticks out`);
      }
      const rows = new Set(pills.slice(4).map(pill => pill.getBoundingClientRect().top));
      assertEq(rows.size, 1, `${width}: the angles side by side`);
    }
  });
});

test('[IB-144] the box for "worse this morning" looks like those of the checklists', async () => {
  await openApp({ at: '2026-12-07T19:00' }, async it => {
    await it.drawn();
    const look = sel => { const { accentColor, width, height } = it.win.getComputedStyle(it.$(sel)); return { accentColor, width, height }; };
    assert(look('[data-warmup]').accentColor !== 'auto', 'fixture');
    assertEq(look('[data-pain-worse]'), look('[data-warmup]'));
  });
});

test('[IB-223] the steps of the warm-up, the cooldown and a rest day are sentences, not small capitals', async () => {
  const look = (it, sel) => { const { textTransform, fontSize, letterSpacing } = it.win.getComputedStyle(it.$(sel).closest('label')); return [textTransform, fontSize, letterSpacing]; };
  const sentence = ['none', '13px', 'normal'];
  await openApp({ at: '2026-12-07T19:00' }, async it => {
    await it.drawn();
    assertEq([look(it, '[data-warmup]'), look(it, '[data-cooldown]')], [sentence, sentence]);
  });
  await openApp({ at: '2026-12-09T19:00' }, async it => {
    await it.drawn();
    assertEq(look(it, '[data-rest-check]'), sentence);
  });
});

test('[IB-144] a second message does not cover the first, and a screen reader hears each once', async () => {
  const prepare = () => Storage.setGlobalBenchmarks(MAXES);
  await openApp({ at: '2026-12-10T19:00', prepare }, async it => {
    await it.drawn();
    const messages = () => [...it.doc.querySelectorAll('.toast')], spoken = it.$('.toasts');
    assert(spoken?.getAttribute('aria-live') === 'polite' && !spoken.hasAttribute('aria-atomic'), 'it is there before there is something to say');
    it.$('[data-ex="0"]').open = true;
    it.set('#ex-0-rpe', '12');
    it.$('[data-pain-pill][data-val="6"]').scrollIntoView({ block: 'center' });
    it.win.scrollBy(0, 400);
    it.$('[data-pain-pill][data-val="6"]').click();
    assertEq(messages().map(el => el.textContent.slice(0, 11)), ['RPE goes fr', 'Pain logged']);
    const [first, second] = messages().map(el => el.getBoundingClientRect());
    assert(first.bottom < second.top && second.bottom <= it.$('#tabs').getBoundingClientRect().top && first.left >= 0 && first.right <= 390, JSON.stringify([first, second]));
    assert(messages().every(el => el.parentElement === spoken));
    // Tapped again and again, "−" at zero says the same each time.
    for (let i = 0; i < 9; i++) it.$('[data-step="-"][data-target="ex-0-sets"]').click();
    assertEq(messages().filter(el => /below zero/.test(el.textContent)).length, 1);
    assert(!it.doc.elementFromPoint(195, messages()[0].getBoundingClientRect().top + 5).closest('.toasts'), 'a tap goes through to the page');
  });
});

test('[IB-145] "Save as Benchmark" with flat results brings the warning at once, and nothing on the screen moves', async () => {
  const prepare = () => Storage.setGlobalBenchmarks({ ...MAXES, history: [{ date: '2026-10-05', maxHang20mm: 20, pullup1RM: 30 }] });
  await openApp({ at: '2027-01-04T19:00', prepare }, async it => { // the retest that ends Base
    await it.drawn();
    const box = () => it.$('#retestBenchmarkBox'), warning = () => it.$('[data-signal-banner="retestPlateau"]');
    it.set('#ex-0-kg', '20');
    it.set('#ex-1-kg', '30');
    it.type('#sessionNotes', 'Tired');
    it.doc.documentElement.style.overflowAnchor = 'none'; // Safari does not keep the place by itself
    it.win.scrollTo(0, 99999); // the end of the page, where what is above moves if the page gets shorter
    const { top } = box().getBoundingClientRect();
    assert(top > 0 && top < 700 && !warning(), 'fixture');
    it.$('[data-retest-benchmark]').click();
    assert(/no improvement/.test(warning()?.textContent) && /Benchmarks updated/.test(box().textContent), it.text());
    assert(Math.abs(box().getBoundingClientRect().top - top) <= 1, `the page moved by ${box().getBoundingClientRect().top - top}`);
    assertEq(it.$('#sessionNotes').value, 'Tired');
    warning().querySelector('[data-guide]').click();
    assert(it.$('[data-guide-screen]'), 'its button works');
    it.$('[data-guide-screen] [data-close]').click();
    it.set('#ex-0-kg', '21');
    it.$('[data-retest-benchmark]').click();
    assertEq(warning(), null, 'corrected to a better result');
  });
});

test('[IB-178] what stands below "Mark completed" on a test day comes and goes, and the buttons stay under the thumb', async () => {
  await openApp({ at: '2026-11-30T19:00' }, async it => { // the first Monday tests both maxes
    await it.drawn();
    it.doc.documentElement.style.overflowAnchor = 'none'; // Safari does not keep the place by itself
    it.doc.head.insertAdjacentHTML('beforeend', '<style>#retestBenchmarkBox button{line-height:30px}</style>'); // how tall a line is depends on the phone
    const box = it.$('#retestBenchmarkBox'), top = el => Math.round(el.getBoundingClientRect().top), missed = it.$('#markMissed');
    it.set('#ex-0-kg', '20');
    it.win.scrollTo(0, 99999); // the end of the page, where everything moves down if the page gets shorter
    const before = top(missed);
    for (const [act, text] of [
      [() => it.set('#ex-1-kg', '30'), '📊 Save as Benchmark'],
      [() => it.set('#ex-1-kg', ''), '📊 Save as Benchmark No pull-up result yet. You can save without it.'],
      [() => it.set('#ex-0-kg', ''), ''],
      [() => it.set('#ex-0-kg', '21'), '📊 Save as Benchmark No pull-up result yet. You can save without it.'],
      [() => it.$('[data-retest-benchmark]').click(), '✓ Benchmarks updated — future loads recalculated'],
      [() => it.set('#ex-0-kg', ''), 'Still saved from this day: max hang 21 kg. To correct it, enter the right number and save it.']
    ]) {
      act();
      assertEq([[...box.children].map(part => part.textContent).join(' ').trim(), top(missed)], [text, before], String(act));
    }
    assert(top(box.lastChild) - top(box) < 20, 'no hole where the button was');
  });
});

test('[IB-316] + and − stay under the thumb, also when the line under the title gets longer', async () => {
  for (const day of ['2026-11-30', '2026-12-03']) { // a test day, and one with sets and reps
    await openApp({ at: `${day}T19:00`, prepare: () => day === '2026-12-03' && Storage.setGlobalBenchmarks(MAXES) }, async it => {
      await it.drawn();
      it.win.frameElement.style.width = '320px';
      it.doc.documentElement.style.overflowAnchor = 'none'; // Safari does not keep the place by itself
      // The effort first, because a load makes the line shorter, and all − before the +, so down to 0 sets.
      const buttons = () => ['+', '-'].flatMap(step => [...it.doc.querySelectorAll(`[data-ex] [data-step="${step}"]`)]), moved = [];
      for (let i = buttons().length - 1; i >= 0; i--) {
        buttons()[i].closest('details').open = true;
        buttons()[i].scrollIntoView({ block: 'center' });
        const top = () => buttons()[i].getBoundingClientRect().top, before = top();
        for (let tap = 1; tap <= 3; tap++) {
          buttons()[i].click();
          const by = Math.round(top() - before), { target, step } = buttons()[i].dataset;
          if (by) moved.push(`${target} ${step}, tap ${tap}: ${by} px`);
        }
      }
      assertEq(moved, [], day);
    });
  }
});

test('[IB-109] news leaves the page where it is, with the same cards open', async () => {
  // In the first week: later there is more volume, and pain would take it away inside a card.
  const prepare = () => Storage.setPlanSettings(Storage.activeId(), { startDate: '2026-12-07' });
  await openApp({ at: '2026-12-10T19:00', prepare }, async it => {
    await it.drawn();
    const open = () => [...it.doc.querySelectorAll('details[open]')].map(d => d.dataset.fold);
    it.$('[data-ex="1"]').open = it.$('[data-fold="cooldown"]').open = true;
    it.$('[data-fold="readiness"]').open = false;
    it.set('#ex-0-rpe', '8');
    Storage.init();
    const [first, ...others] = Storage.getDay('2026-12-10').exercises;
    // From the other tab: a warning at the top of the page comes or goes, and so does a note in the first card.
    const news = async pain => {
      Storage.setDay('2026-12-10', { readiness: { pain: { value: pain } }, exercises: [{ ...first, notes: pain > 5 ? 'sore' : null }, ...others] });
      await until(() => !!it.$('[data-signal-banner]') === pain > 5 && !!it.$('[data-ex-notes="0"]').value === pain > 5, 'the news');
    };
    const isOpen = open();
    for (const [control, pain] of [['[data-pill="soreness"][data-val="3"]', 8], ['[data-target="ex-1-rpe"][data-step="+"]', 0], ['#markCompleted', 8]]) {
      it.$(control).scrollIntoView({ block: 'center' });
      const top = () => it.$(control).getBoundingClientRect().top, before = top();
      await news(pain);
      assertEq(open(), isOpen, control);
      assert(it.win.scrollY > 0 && Math.abs(top() - before) <= 1, `${control} moved by ${top() - before} under the thumb`);
    }
    await news(0);
    it.win.scrollTo(0, 0);
    await news(8);
    assertEq(it.win.scrollY, 0, 'at the top, the warning comes into view');
  });
});

test('[IB-109] news leaves the Log as it is: its tab, filters and open rows', async () => {
  const log = iso => Storage.setDay(iso, { status: 'completed', sessionNotes: `note of ${iso}` });
  await openApp({ at: '2026-12-10T19:00', prepare: () => ['2026-12-01', '2026-12-07', '2026-12-08'].forEach(log) }, async it => {
    await it.drawn();
    await it.tab('log');
    const rows = () => [...it.doc.querySelectorAll('[data-log-toggle]')].map(row => [row.dataset.logToggle.slice(-10), row.ariaExpanded === 'true']);
    it.set('#logFrom', '2026-12-05');
    it.$('[data-log-toggle$="2026-12-07"]').click();
    log('2026-12-09');
    await until(() => rows().length === 3, 'the news');
    assertEq([rows(), it.$('#logFrom').value], [[['2026-12-09', false], ['2026-12-08', false], ['2026-12-07', true]], '2026-12-05']);
    assert(/note of 2026-12-07/.test(it.text()));

    const other = Storage.addPlan({ name: 'Other plan' });
    await until(() => it.$(`#logPlanFilter [value="${other}"]`), 'the other plan');
    it.set('#logPlanFilter', other);
    it.$('[data-log-tab="charts"]').click();
    it.$('[data-chart-range="4w"]').click();
    log('2026-12-02');
    const shown = () => ['[data-log-tab].active', '[data-chart-range].active', '#logPlanFilter :checked'].map(sel => it.$(sel)?.textContent);
    await sleep(100);
    assertEq(shown(), ['Charts', '4w', 'Other plan']);
    Storage.deletePlan(other);
    await until(() => !it.$(`#logPlanFilter [value="${other}"]`), 'the plan is gone');
    assertEq(shown(), ['Charts', '4w', 'All plans']);
    it.$('[data-log-tab="feed"]').click();
    assertEq(rows().length, 3, 'and its filter with it');
  });
});

test('[IB-109] a tab that slept through a save of another one looks when it is opened', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.screen(false);
    it.win.asleep = true;
    Storage.setDay('2026-12-10', { sessionNotes: 'from the other tab' });
    await sleep(100);
    assertEq(it.$('#sessionNotes').value, '', 'fixture: not heard');
    it.screen(true);
    assertEq(it.$('#sessionNotes').value, 'from the other tab');
  });
});

test('[IB-109] a tab with an older version writes over what this one saved, and it is put back', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    const theirs = JSON.parse(localStorage.getItem('climb-planner:state'));
    it.set('#sessionNotes', 'Thursday');
    // It writes the state it has, with an entry of its own, and does not look at what is stored.
    Object.values(theirs.plans)[0].days['2026-12-07'] = { sessionNotes: 'Monday', exercises: [], updatedAt: '2026-12-10T18:59:00.000Z' };
    localStorage.setItem('climb-planner:state', JSON.stringify(theirs));
    await until(() => Object.keys(stored()).length === 2, 'the entries of both');
    assertEq(stored(), { '2026-12-10': 'Thursday', '2026-12-07': 'Monday' });
  });
});

test('[IB-109] a tab that hears of a save writes nothing when it has nothing to add, or two tabs would answer each other for ever', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    it.set('#sessionNotes', 'Thursday');
    const store = Object.getPrototypeOf(it.win.localStorage), { setItem } = store;
    let writes = 0;
    store.setItem = function (...entry) { writes++; setItem.apply(this, entry); };
    Storage.init();
    Storage.setDay('2026-12-10', { sessionNotes: 'changed in the other tab' });
    await until(() => it.$('#sessionNotes').value === 'changed in the other tab', 'the news');
    assertEq(writes, 0);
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

test('[IB-110] a storage that is full or blocked does not leave the page blank', async () => {
  const script = "Object.getPrototypeOf(localStorage).setItem = () => { throw new Error('QuotaExceededError'); };";
  for (const prepare of [() => localStorage.clear(), () => localStorage.setItem('climb-planner:state', '{"version":6,"pl')]) {
    await openApp({ at: '2026-12-10T19:00', prepare, script }, async it => {
      await it.drawn();
      assert(/Not saved/.test([...it.doc.querySelectorAll('.toast')].map(el => el.textContent)), 'the page says so');
      await it.tab('log');
      assert(it.$('[data-log-tab]'), 'and the other tabs work');
    });
  }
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

test('[IB-150] the tests have a storage of their own, so what this browser has stored for the app stays as it is', async () => {
  const frame = document.body.appendChild(document.createElement('iframe')); // an empty page has the browser's own storage
  const stored = () => ['localStorage', 'sessionStorage'].map(name => JSON.stringify({ ...frame.contentWindow[name] })), before = stored();
  try {
    resetStorage();
    sessionStorage.setItem('a test', '1');
    Storage.setDay('2026-11-30', { status: 'completed', sessionNotes: 'a test' });
    assertEq(stored(), before, 'after what a case does');
    await openApp({ at: '2026-12-10T19:00' }, async it => {
      await it.drawn();
      it.set('#sessionNotes', 'a test');
      await it.tab('profile');
      assert(/a test/.test(localStorage.getItem('climb-planner:state')), 'fixture: the app has saved it');
      assertEq(stored(), before, 'after what the app in a frame does');
    });
  } finally { frame.remove(); }
});

test('[IB-255] the browser is asked not to delete the training when the phone runs out of space, once there is some', async () => {
  for (const [days, asks] of [[0, 0], [1, 1]]) {
    await openApp({
      at: '2026-12-10T19:00',
      script: `window.asks = 0; Object.defineProperty(navigator, 'storage', { value: { persist: async () => { window.asks++; return true; } } });`,
      prepare() { if (days) withToday('2026-12-07', () => Storage.setDay('2026-12-07', { status: 'completed' })); }
    }, async it => {
      await it.drawn();
      assertEq(it.win.asks, asks, `${days} days logged`); // Firefox puts the question to the athlete
    });
  }
});

test('[IB-148] "Local only": Profile says that the training is only in this browser, and when Safari can delete it', async () => {
  const warns = async options => {
    let text;
    await openApp({ at: '2026-12-10T19:00', ...options }, async it => { await it.drawn(); await it.tab('profile'); text = it.text(); });
    assert(/Backup of your plans and training/.test(text), text);
    // On the home screen of an iPhone the app does not see what Safari has stored.
    assertEq(/starts empty: Export here, then Import there/.test(text), /only in this browser, and Safari can delete them/.test(text), text);
    return /only in this browser/.test(text);
  };
  assert(await warns({ localOnly: true }), 'in a tab');
  assert(!await warns({ localOnly: true, script: `window.matchMedia = query => ({ matches: query === '(display-mode: standalone)' });` }), 'on the home screen');
  assert(!await warns({ localOnly: false, library: NEVER }), 'an account can still be there while the line is down');
});

test('[IB-266] Profile has the switch between sync and "Local only" for who is signed in, and else only the way to sign in', async () => {
  const buttons = it => ['#signInBtn2', '#signOutBtn', '#toggleLocal'].filter(sel => it.$(sel));
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    await it.tab('profile');
    assertEq(buttons(it), ['#signInBtn2'], 'used without an account');
  });
  await openApp({ at: '2026-12-10T19:00', localOnly: false }, async it => {
    await it.signIn();
    await it.tab('profile');
    assertEq([buttons(it), it.$('#toggleLocal').textContent], [['#signOutBtn', '#toggleLocal'], 'Local only']);
    it.$('#toggleLocal').click();
    await until(() => it.$('#toggleLocal')?.textContent === 'Enable sync', 'the way back');
  });
});

test('[IB-267] the Cycle tab opens where today is, or the day that was chosen, also far down in a long plan', async () => {
  const prepare = () => Storage.setPlanSettings(Storage.activeId(), { cycleWeeks: 40 });
  for (const [at, isFar] of [['2026-12-10T19:00', false], ['2027-07-08T19:00', true]]) await openApp({ at, prepare }, async it => {
    const place = sel => {
      const { top, bottom } = it.$(sel).getBoundingClientRect();
      return [it.win.scrollY > 0, top > it.$('header').getBoundingClientRect().bottom, bottom < it.$('#tabs').getBoundingClientRect().top];
    };
    await it.drawn();
    await it.tab('cycle');
    assertEq(place('.cyc-cell.today'), [isFar, true, true], at);
    it.$('.cyc-cell[data-date="2027-05-06"]').click();
    const [day, today] = ['.selected', '.today'].map(sel => it.win.getComputedStyle(it.$(`.cyc-cell${sel}`)).backgroundColor);
    assert(day !== today, 'the opened day does not look like today');
    await it.tab('log');
    await it.tab('cycle');
    assertEq(place('.cyc-cell.selected'), [true, true, true], `${at}: the chosen day`);
    await it.tab('profile');
    assertEq(it.win.scrollY, 0, 'any other page starts at its top');
    it.leaveUntil(`${addIsoDays(at.slice(0, 10), 1)}T19:00`);
    await it.tab('cycle');
    assertEq([it.$('.selected'), ...place('.cyc-cell.today')], [null, isFar, true, true], `${at}: a choice counts on the day it was made`);
  });
  sessionStorage.removeItem('cycleSelectedDay');
});

test('[IB-265] the note about pain has the colour of the pill that was tapped', async () => {
  await openApp({ at: '2026-12-10T19:00' }, async it => {
    await it.drawn();
    const colour = sel => it.win.getComputedStyle(it.$(sel)).color, seen = [];
    for (const pain of [4, 6]) {
      it.$(`[data-pain-pill][data-val="${pain}"]`).click();
      seen.push(colour('[data-signal-banner="painCheckIn"]'));
      await until(() => colour('[data-pain-pill].active') === seen.at(-1), `the colour of pain ${pain}`); // the pill fades over
    }
    assert(seen[0] !== seen[1], `two colours: ${seen}`);
  });
});

test('[IB-268] on a narrow phone the buttons of a card are big enough for a thumb, and its numbers are not cut off', async () => {
  const prepare = () => Storage.setGlobalBenchmarks({ bodyweight: 85, maxHang20mm: -10, pullup1RM: 10 });
  for (const [at, count] of [['2026-12-21T19:00', 5], ['2027-02-24T19:00', 4]]) await openApp({ at, prepare }, async it => { // a Monday, and the retest after the plan
    await it.drawn();
    for (const width of [320, 375]) {
      it.win.frameElement.style.width = `${width}px`;
      for (const card of it.doc.querySelectorAll('.acc[data-ex]')) card.open = true;
      const size = el => { const { width, height } = el.getBoundingClientRect(); return [width, height]; };
      for (const btn of it.doc.querySelectorAll('.stepper button')) assert(size(btn).every(px => px >= 42), `${width}: ${btn.dataset.target} ${size(btn)}`);
      for (const btn of it.doc.querySelectorAll('.notes-toggle')) assert(size(btn)[1] >= 36, `${width}: + note ${size(btn)}`);
      const canvas = it.doc.createElement('canvas').getContext('2d'), fields = [...it.doc.querySelectorAll('.stepper input')];
      for (const field of fields) {
        const { fontWeight, fontSize, fontFamily } = it.win.getComputedStyle(field);
        canvas.font = `${fontWeight} ${fontSize} ${fontFamily}`;
        const text = /-kg$/.test(field.id) ? '-12.5' : '100', needs = canvas.measureText(text).width;
        assert(field.clientWidth >= needs, `${width}: ${field.id} has ${field.clientWidth} px for ${text}, which takes ${needs}`);
      }
      assert(fields.length >= count, `fixture: ${fields.length} fields`);
      assert(it.doc.documentElement.scrollWidth <= width, `${width}: the page is ${it.doc.documentElement.scrollWidth} wide`);
    }
    // Two quick taps on "+" are two taps. An iPhone would zoom the page with them.
    assertEq(it.win.getComputedStyle(it.doc.documentElement).touchAction, 'manipulation');
  });
});

test('[IB-294] what a mouse shows by hovering doesn\'t stay on a phone after the tap', async () => {
  await openApp({ at: '2026-12-02T10:00' }, async it => {
    await it.drawn();
    // A phone keeps :hover on what was tapped last, so an answer that was taken back still looked chosen.
    const all = list => [...list].flatMap(rule => [rule, ...all(rule.cssRules || [])]);
    const hover = all([...it.doc.styleSheets].flatMap(sheet => [...sheet.cssRules])).filter(rule => rule.selectorText?.includes(':hover'));
    assert(hover.length > 5, `fixture: ${hover.length} rules`);
    for (const rule of hover) assertEq([rule.selectorText, rule.parentRule?.conditionText], [rule.selectorText, '(hover: hover)']);
  });
});

test('[IB-293] a date field keeps to its card on an iPhone, and has its height when it is empty', async () => {
  await openApp({ at: '2026-12-02T10:00' }, async it => {
    await it.drawn(); await it.tab('log');
    it.$('[data-log-tab="feed"]').click();
    // Only an iPhone draws the difference, so this reads the style: with the phone's own look (appearance)
    // Safari there ignores the page's box-sizing.
    const look = sel => { const { appearance, boxSizing, minHeight } = it.win.getComputedStyle(it.$(sel)); return [appearance, boxSizing, minHeight].join(' '); };
    assertEq([look('#logFrom'), look('#logTo')].join(', '), 'none border-box 40px, none border-box 40px');
  });
});

test('[IB-292] the page and its full-screen forms keep both edges free for the notch of a phone turned sideways', async () => {
  await openApp({ at: '2026-12-02T10:00' }, async it => {
    await it.drawn();
    // No browser on a desk has a notch to measure, so this reads the rule itself.
    const rules = [...it.doc.styleSheets].flatMap(sheet => [...sheet.cssRules]);
    for (const [selector, edge] of ['body', '.wizard'].flatMap(s => [[s, 'left'], [s, 'right']])) {
      const last = rules.filter(r => r.selectorText?.split(',').some(s => s.trim() === selector) && r.style.getPropertyValue(`padding-${edge}`)).at(-1);
      assert(last?.style.getPropertyValue(`padding-${edge}`).includes(`safe-area-inset-${edge}`), `${selector}: ${last?.cssText}`);
    }
    // The dialogs wear the wizard's clothes and must not take the room away again.
    const dialog = rules.find(r => r.selectorText === 'dialog.wizard').style;
    assertEq([dialog.paddingLeft, dialog.paddingRight, dialog.paddingTop].join('|'), '||0px');
  });
});

test('[IB-269] a card inside another card has one sign for opening it', async () => {
  await openApp({ at: '2027-02-24T19:00' }, async it => { // after the plan: the retest
    await it.drawn();
    const signs = [...it.doc.querySelectorAll('.card details')].map(fold => [fold.classList.contains('acc'), it.win.getComputedStyle(fold.querySelector('summary'), '::before').content !== 'none']);
    assert(signs.some(([isCard]) => isCard) && signs.some(([isCard]) => !isCard), 'fixture: both kinds');
    assert(signs.every(([isCard, hasArrow]) => isCard !== hasArrow), JSON.stringify(signs));
  });
});

test('[IB-045] a finger-tweak return that waits for two hang Mondays: its card follows the hangs that are typed in', async () => {
  const at = '2026-12-14', prepare = () => {
    Storage.setGlobalBenchmarks({ ...MAXES, fingerTweak: { armedAt: '2026-11-02', ceilingPct: 0.91, lastRampIso: '2026-12-07', redFlagsAckAt: '2026-11-02', crimpAt: at } });
    Storage.setDay(at, { readiness: { pain: { value: 1 } } });
  };
  await openApp({ at: `${at}T19:00`, prepare }, async it => {
    await it.drawn();
    const count = () => it.$('[data-tweak-card]').textContent.match(/So far (\d) of 2/)?.[1], field = '[data-ex] input[id$="-kg"]';
    assertEq(count(), '0', 'fixture');
    it.$(field).closest('details').open = true;
    for (const [typed, then] of [['5', '1'], ['', '0']]) {
      it.typeOver(field, typed);
      it.$(field).blur();
      await until(() => count() === then, `${then} of 2 after typing "${typed}"`);
    }
  });
});

test('[IB-149] beside an effort, a field that is emptied shows the number that counts then', async () => {
  const at = '2026-12-07', prepare = () => Storage.setGlobalBenchmarks({ ...MAXES, history: [{ date: '2026-11-30', maxHang20mm: 20, pullup1RM: 30, cycleStart: true }] });
  await openApp({ at: `${at}T19:00`, prepare }, async it => {
    await it.drawn();
    const kg = () => it.$('#ex-1-kg'), shown = kg().value, type = (field, text) => { it.typeOver(`#ex-1-${field}`, text); it.$(`#ex-1-${field}`).blur(); };
    it.$('[data-ex="1"]').open = true;
    type('rpe', '8.5');
    await until(() => !kg().closest('.stepper-default'), 'the effort stands for the grey load');
    type('kg', '30');
    type('kg', '');
    await until(() => kg().value === shown, `the load that counts, ${shown}`);
    assert(!kg().closest('.stepper-default'), 'and it counts');
  });
});

test('[IB-149] an effort that is typed in makes the grey numbers beside it count, and taking it back undoes that', async () => {
  const at = '2026-12-07';
  const prepare = () => Storage.setGlobalBenchmarks({ ...MAXES, history: [{ date: '2026-11-30', maxHang20mm: 20, pullup1RM: 30, cycleStart: true }] });
  await openApp({ at: `${at}T19:00`, prepare }, async it => {
    await it.drawn();
    const i = 1, card = `[data-ex="${i}"]`;
    const isGrey = () => ['kg', 'sets', 'reps'].map(k => !!it.$(`#ex-${i}-${k}`).closest('.stepper-default'));
    const kg = it.$(`#ex-${i}-kg`).value;
    it.$(card).open = true;
    for (const [typed, grey] of [['8.5', false], ['', true]]) {
      it.typeOver(`#ex-${i}-rpe`, typed);
      it.$(`#ex-${i}-rpe`).blur();
      await until(() => isGrey()[0] === grey, `grey numbers after typing "${typed}": ${grey}`);
      assertEq([isGrey(), it.$(`#ex-${i}-kg`).value, it.$(card).open], [[grey, grey, grey], kg, true]);
    }
    Storage.init();
    assertEq(Storage.getDay(at).exercises[i].actual.rpe ?? null, null);
  });
});
