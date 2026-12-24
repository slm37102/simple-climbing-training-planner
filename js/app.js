// Entry point: registers SW, wires nav, mounts views, gates on auth.
import { Storage } from './storage.js';
import { Sync } from './sync.js';
import { today } from './dates.js';
import { flash } from './ui.js';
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

// Views take just (root) and import their own domain modules — the old `ctx`
// bundle was a seam with zero receivers (no view ever read it, no test ever
// substituted a fake), so it was deleted rather than kept as a fiction.
function navigate(name) {
  const tab = TAB_FOR[name] || name;
  document.querySelectorAll('#tabs .tab').forEach(b => b.classList.toggle('active', b.dataset.view === tab));
  const root = document.getElementById('view');
  root.innerHTML = '';
  (views[name] || renderToday)(root);
  location.hash = '#' + (views[name] ? name : 'today');
  window.scrollTo(0, 0);
}

// Redraws the page after another device changed something. Not while a field has the focus or a
// form is open, because typed text is only saved when the field is left: then it waits for that.
let redrawDue = false;
function redraw() {
  const name = currentView();
  const typing = document.activeElement?.matches('#view input:not([type="checkbox"]), #view textarea, #view select');
  redrawDue = typing || ((TAB_FOR[name] || name) === 'profile' && profileInUse());
  if (!redrawDue) navigate(name);
}

// What is being typed is only saved when the field is left.
const leaveField = () => document.activeElement?.blur();

// A phone keeps this page open for days. It would still say "Today", and log Saturday's session over
// Thursday's. So the app starts over when it is opened again on another day. Not before 4 a.m.,
// because a session that runs past midnight belongs to the evening it began on.
let openedOn = today();
function onOpened() {
  if (document.hidden) { leaveField(); return; } // from now on the phone may stop the app
  if (today() === openedOn || new Date().getHours() < 4) return;
  openedOn = today();
  sessionStorage.removeItem('todaySelectedDate');
  leaveField();
  redraw();
  // The browser looks for a new version only when the app starts.
  navigator.serviceWorker?.getRegistration().then(r => r?.update()).catch(console.warn);
}

function init() {
  Storage.onProblem(line => flash(line, 6000));
  Storage.init();
  document.querySelectorAll('#tabs .tab').forEach(b =>
    b.addEventListener('click', () => navigate(b.dataset.view))
  );
  // Later, so the tap that ended the typing still finds its button.
  document.getElementById('view').addEventListener('focusout', () => setTimeout(() => { if (redrawDue) redraw(); }, 400));
  window.addEventListener('hashchange', () => navigate(currentView()));
  // Before Sync.init, so that what leaving the field saves is uploaded before the phone sleeps.
  document.addEventListener('visibilitychange', onOpened);
  window.addEventListener('focus', onOpened); // a laptop that woke up with the page in view
  // The app open in another tab saved something. A tab that was asleep may have missed that.
  const hearOtherTabs = () => { if (Storage.refresh()) redraw(); };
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
    },
    onRemoteUpdate: redraw
  }).then(({ needsAuthGate }) => {
    if (needsAuthGate) showAuthGate();
  });

  if ('serviceWorker' in navigator) {
    // On a first-ever visit there is no controller yet; the initial clients.claim() fires
    // controllerchange once — that is NOT an update and must not trigger a reload.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('./sw.js').catch(console.warn);
    // P3: reload the page when a NEW SW takes over an already-controlled page (a genuine update),
    // so users get the fresh shell immediately. Guard against the first-visit claim and double-fire.
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      leaveField();
      location.reload();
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
