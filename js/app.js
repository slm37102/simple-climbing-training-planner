// Entry point: registers SW, wires nav, mounts views, gates on auth.
import { Storage } from './storage.js';
import { Sync } from './sync.js';
import { today } from './dates.js';
import { flash, isTyping, keepFolds } from './ui.js';
import { renderToday } from './views/today.js';
import { renderCalendar } from './views/calendar.js';
import { renderLog } from './views/log.js';
import { renderProfile, profileInUse } from './views/profile.js';

const views = {
  today: renderToday,
  cycle: renderCalendar,
  calendar: renderCalendar, // legacy hash
  log: renderLog,
  profile: renderProfile,
  settings: renderProfile,  // legacy hash
  plans: renderProfile,     // legacy hash
};

const TAB_FOR = { calendar: 'cycle', settings: 'profile', plans: 'profile' };
const currentView = () => (location.hash || '#today').slice(1);
let shown = null; // the name of the view on the page
let drawAgain = null; // draws the open view again as the athlete has set it, if it has such settings

// Views take just (root) and import their own domain modules — the old `ctx`
// bundle was a seam with zero receivers (no view ever read it, no test ever
// substituted a fake), so it was deleted rather than kept as a fiction.
function navigate(name) {
  shown = views[name] ? name : 'today';
  const tab = TAB_FOR[shown] || shown, root = document.getElementById('view');
  // On iOS the tap on a tab leaves the focus in the field, and a field taken off the page saves nothing.
  if (root.contains(document.activeElement)) leaveField();
  document.querySelectorAll('#tabs .tab').forEach(b => b.classList.toggle('active', b.dataset.view === tab));
  root.innerHTML = '';
  drawAgain = show(views[shown]);
  location.hash = '#' + shown;
  window.scrollTo(0, 0);
  // In a long plan the day that matters is below the screen: the one that was opened last, or today.
  const cell = root.querySelector('.cyc-cell.selected') ?? root.querySelector('.cyc-cell.today');
  if (cell?.getBoundingClientRect().bottom > document.getElementById('tabs').getBoundingClientRect().top) cell.scrollIntoView({ block: 'center' });
}

// A page may stumble over data in a shape it does not know. That must not stop the rest: the sync,
// the backup in Profile, and the update that repairs it.
function show(render) {
  const root = document.getElementById('view');
  try { return render(root); }
  catch (e) {
    console.error('A page could not be drawn', e);
    root.innerHTML = `<div class="card"><h2>This page can't be shown</h2><p class="muted">Your training is still stored on this device. In Profile you can save a backup of it.</p></div>`;
  }
}

// It lies over the page, and may be about to replace a plan that has just come in.
const tellWizard = () => document.querySelector('.wizard')?.dispatchEvent(new Event('news'));

// Redraws the page after another device changed something. Not while a field has the focus or a
// form is open, because typed text is only saved when the field is left: then it waits for that.
let redrawDue = false;
function redraw(draw = inPlace) {
  tellWizard();
  redrawDue = isTyping() || profileInUse();
  if (!redrawDue) draw(currentView());
}

// News can come between two taps. So what was folded out stays that way, and the card in the middle
// of the screen stays where it is: a warning that appears above it would put another row under the
// thumb. At the top of the page it is meant to be seen.
function inPlace(name) {
  const root = document.getElementById('view'), y = window.scrollY;
  const cards = () => [...root.querySelectorAll('details[data-fold]:not(details details)')];
  const topOf = card => card.getBoundingClientRect().top;
  const card = y > 0 && (cards().filter(c => topOf(c) < window.innerHeight / 2).at(-1) ?? cards()[0]);
  const top = card && topOf(card);
  keepFolds(root, () => (drawAgain ? show(drawAgain) : navigate(name)));
  const same = card && cards().find(c => c.dataset.fold === card.dataset.fold);
  window.scrollTo(0, same ? window.scrollY + topOf(same) - top : y);
}

// What is being typed is only saved when the field is left.
const leaveField = () => document.activeElement?.blur();

// Was something chosen in the form for a new cycle? It is kept nowhere either until it is saved.
const isNewCycleBegun = () => [...document.querySelectorAll('[data-cycle-form]:not([hidden]) input')]
  .some(input => input.value !== input.defaultValue || input.checked !== input.defaultChecked);

// P3: an update is installed, so reload to get its files. An open form comes first, because what is
// typed there is kept nowhere until it is saved.
function reload() {
  if (profileInUse() || isNewCycleBegun() || document.querySelector('.wizard')) { setTimeout(reload, 1000); return; }
  leaveField();
  location.reload();
}

// A phone keeps this page open for days. It would still say "Today", and log Saturday's session over
// Thursday's. So the app starts over when it is opened again on another day.
let openedOn = today();
function onOpened() {
  if (document.hidden) { leaveField(); return; } // from now on the phone may stop the app
  tellWizard();
  if (today() === openedOn) return;
  openedOn = today();
  leaveField();
  redraw(isNewCycleBegun() ? inPlace : navigate); // in place, that form stays as it is
  // The browser looks for a new version only when the app starts.
  navigator.serviceWorker?.getRegistration().then(r => r?.update()).catch(console.warn);
}

function init() {
  Storage.onProblem(line => flash(line, 6000));
  Storage.init();
  document.querySelectorAll('#tabs .tab').forEach(b =>
    b.addEventListener('click', () => navigate(b.dataset.view))
  );
  // On an iPhone a tap on a button leaves the focus in the field, and what is typed there counts only
  // once the field is left. So that comes first.
  document.addEventListener('click', e => { if (isTyping() && e.target.closest('button, a, summary')) leaveField(); }, true);
  // Over a number field that has the focus, the mouse wheel changes the number instead of scrolling.
  document.addEventListener('wheel', e => { if (e.target === document.activeElement && e.target.type === 'number') leaveField(); }, { capture: true, passive: true });
  // Later, so the tap that ended the typing still finds its button.
  document.addEventListener('focusout', () => setTimeout(() => { if (redrawDue) redraw(); }, 400));
  // The Back button, or a typed address. After a tap on a tab the page is there already (IB-254).
  window.addEventListener('hashchange', () => { if (currentView() !== shown) navigate(currentView()); });
  // Before Sync.init, so that what leaving the field saves is uploaded before the phone sleeps.
  document.addEventListener('visibilitychange', onOpened);
  window.addEventListener('focus', onOpened); // a laptop that woke up with the page in view
  // The app open in another tab saved something. A tab that was asleep may have missed that.
  const hearOtherTabs = () => { if (Storage.hear()) redraw(); };
  window.addEventListener('storage', hearOtherTabs);
  document.addEventListener('visibilitychange', hearOtherTabs);

  // The page comes first: with a weak signal, Google's library can take half a minute.
  navigate(currentView());
  // Auth gate: show if first run and sync available
  Sync.init({
    onStatus: s => {
      const el = document.getElementById('syncStatus');
      if (!el) return;
      el.textContent = s;
      el.classList.toggle('on', /^(synced|signed-in)/.test(s));
      const inProfile = document.querySelector('.profile-head .p-sub');
      if (inProfile) inProfile.textContent = s;
    },
    onRemoteUpdate: () => redraw(),
    onUser: () => { if (document.getElementById('signedAs')) redraw(); } // Profile says who is signed in
  }).then(({ needsAuthGate }) => {
    if (needsAuthGate) showAuthGate();
  });

  // The browser may otherwise delete the training when the phone runs out of space (IB-255). Firefox
  // puts the question to the athlete, so it waits until there is something to lose.
  if (Storage.listPlans().some(plan => Object.keys(plan.days).length)) navigator.storage?.persist?.().catch(console.warn);

  if ('serviceWorker' in navigator) {
    // On a first-ever visit the worker takes over the page it was installed from. That is not an
    // update. Any later one is, also for a page that was loaded past the worker (Ctrl+Shift+R).
    let firstEver = false;
    navigator.serviceWorker.register('./sw.js').then(r => { firstEver = !r.active; }).catch(console.warn);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (firstEver) firstEver = false;
      else reload();
    });
  }
}

function showAuthGate() {
  const gate = document.getElementById('authGate');
  gate.classList.remove('hidden');
  setTimeout(() => gate.querySelector('button')?.focus(), 50);
  document.getElementById('signInBtn').onclick = async () => {
    try {
      await Sync.signIn();
      gate.classList.add('hidden');
      navigate('today');
    } catch (e) {
      // User closing the popup is not an error worth alerting
      if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
        alert('Sign-in failed: ' + e.message);
      }
    }
  };
  document.getElementById('localOnlyBtn').onclick = () => {
    Sync.setLocalOnly(true);
    gate.classList.add('hidden');
    navigate('today');
  };
}

init();
