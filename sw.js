// Service worker: the app's files come from the cache, Firestore and Auth from the network.
const CACHE = 'climb-planner-f619ba0aa7b8';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './fonts/archivo-latin-ext.woff2',
  './fonts/archivo-latin.woff2',
  './fonts/archivo-vietnamese.woff2',
  './js/app.js',
  './js/climbs.js',
  './js/cycle.js',
  './js/dates.js',
  './js/drills.js',
  './js/exercise-inputs.js',
  './js/limiter.js',
  './js/loads.js',
  './js/max-tests.js',
  './js/monitoring.js',
  './js/program.js',
  './js/replan.js',
  './js/session-rules.js',
  './js/sessions.js',
  './js/storage.js',
  './js/sync.js',
  './js/tweak-return.js',
  './js/ui.js',
  './js/warmup.js',
  './js/views/calendar.js',
  './js/views/cycle-complete.js',
  './js/views/exercise-cards.js',
  './js/views/guides.js',
  './js/views/log.js',
  './js/views/onboarding.js',
  './js/views/profile.js',
  './js/views/today-day.js',
  './js/views/today.js',
  './js/views/tweak-return.js',
  './js/views/undo.js',
  './firebase-config.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  // `reload`, because the browser's own cache may still have the files of the last version (Firebase
  // Hosting lets it keep them for an hour), and with files of two versions the app may not start.
  const files = SHELL.map(url => new Request(url, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Bypass Firebase / Google APIs. What could not be sent waits in LocalStorage (ADR-0029).
  if (/firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|googleapis\.com\/identitytoolkit|gstatic\.com|googleapis\.com\/oauth2/.test(url.href)) {
    return; // default network handling
  }
  // The page itself comes from the cache too. Asking the network for it first left the screen empty
  // in a gym with a weak signal. A new version arrives as a new sw.js, and then js/app.js reloads.
  const page = e.request.mode === 'navigate';
  e.respondWith(caches.open(CACHE).then(async cache => {
    const file = await cache.match(e.request, { ignoreSearch: page });
    if (file) return file;
    try { return await fetch(e.request); }
    catch (err) { return (page && await cache.match('./index.html')) || Promise.reject(err); }
  }));
});
