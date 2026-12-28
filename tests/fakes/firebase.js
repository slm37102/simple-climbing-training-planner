// Stands in for the three Firebase modules that js/sync.js loads from Google's CDN: fetch()
// answers for them here, so the sync runs unchanged.
//
// It does what the real library (10.12.2) was seen doing against Google's own emulator:
//  - Without a connection a new listener gets a document that "doesn't exist", marked
//    `fromCache`. A document seen before comes back the same way.
//  - With includeMetadataChanges a listener also hears the line go down and come back.
//  - A transaction needs the server, and runs again if the document changed under it.
//  - setDoc without a connection waits, and then writes over whatever is there.
//  - A listener can be connected and hear nothing, seen for up to 45 seconds in WebKit. Transactions go another way.
//  - It does one thing after the other. While the write of a transaction gets no answer, nothing after it is
//    done, and no listener hears anything. Only terminate() and a new getFirestore() help.
//  - `undefined` anywhere in the data is refused.
//  - Its files import each other by their address at Google, and an app only knows what was added to its own copy
//    of the app file. Safari never asks again for a module that failed to load once, so an import from there
//    leads nowhere: see the import map in tests/index.html.
//  - getAuth() brings along what the window for signing in needs. On a phone and in Safari it loads that first, a script
//    and a hidden page from two more addresses, and tells nobody before who is signed in.
//  - A second window for signing in cancels the first.
//  - A sign-in lasts an hour. When it cannot be renewed, a read or a write in a transaction fails with
//    a code the library does not know, and the transaction never ends.
const copy = v => (v == null ? null : JSON.parse(JSON.stringify(v)));
const later = fn => setTimeout(fn, 0);
const path = uid => `users/${uid}/state/main`;
let docs, seen, waiting, listeners, up, user, tellAuth, firestore, cancelPopup;

export const server = {
  reset() {
    docs = {}; seen = {}; waiting = []; listeners = new Set(); up = true; user = firestore = null; tellAuth = cancelPopup = () => {};
    Object.assign(this, {
      starts: 0,              // of the library
      popups: 0,
      transactions: 0,
      requests: [],           // for its files: { file: 'app', cache, signal }
      onFile: null,           // called for each; what it returns, or a promise of it, is the answer unless it is null
      onFrame: null,          // called when what that window needs is loaded; may hold it up with a promise
      kept: [],               // where each start looked for the sign-in
      onPopup: null,          // called once, while the window for signing in is open; may keep it open with a promise
      stuck: false,           // the listeners hear nothing; line(true) tells them afterwards
      failing: 0,             // how many of the next transactions fail
      signInExpired: false,   // and it cannot be renewed
      onRead: null,           // called once, between a transaction's read and its write; may hold it up with a promise
      onCommit: null          // the same, between the write and its arrival
    });
  },
  read: uid => copy(docs[path(uid)]?.data),
  write(uid, data) { put(path(uid), data); }, // another device saved this
  line(on) {
    up = on;
    if (on) for (const write of waiting.splice(0)) write();
    for (const l of listeners) if (l.metadata) tell(l);
  },
  signIn: uid => tellAuth(user = uid ? { uid, getIdToken: async () => { if (server.signInExpired) throw notRenewed(); return 'token'; } } : null),
  stopListeners() { for (const l of listeners) { listeners.delete(l); l.error?.(new Error('permission-denied')); } }
};

function put(path, data) {
  docs[path] = { data: copy(data), version: (docs[path]?.version || 0) + 1 };
  if (up) for (const l of listeners) if (l.path === path) tell(l);
}
function tell(l) {
  later(async () => {
    await l.db.queue;
    if (!listeners.has(l) || server.stuck) return;
    if (up) seen[l.path] = copy(docs[l.path]?.data);
    l.next(snapshot(seen[l.path], !up));
  });
}
const snapshot = (data, fromCache) => ({ exists: () => data != null, data: () => copy(data) ?? undefined, metadata: { fromCache, hasPendingWrites: false } });
function check(value, at = 'data') {
  if (value === undefined) throw new Error(`Unsupported field value: undefined (found in field ${at})`);
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) check(v, `${at}.${k}`);
}
export const authError = code => Object.assign(new Error(`Firebase: Error (${code}).`), { code });
const notRenewed = () => authError('auth/network-request-failed');
const unavailable = () => Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });
server.reset();

// The code of one of the three files.
export const fileOf = name => (name === 'app'
  ? `import { start } from '${import.meta.url}'; export const parts = []; export const initializeApp = config => start(config, parts);`
  : `import { parts } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'; parts.push('${name}'); export * from '${import.meta.url}';`);
const ADDRESS = new URL('firebasejs/10.12.2/firebase-', import.meta.url).href; // the import map leads there
const { fetch } = window;
window.fetch = async (url, options = {}) => {
  if (new URL(url, document.baseURI).origin !== new URL(ADDRESS).origin) throw new TypeError(`The tests must not ask ${url}`);
  if (!String(url).startsWith(ADDRESS)) return fetch(url, options);
  const file = url.slice(ADDRESS.length, -3), { cache = 'default', signal } = options;
  signal?.throwIfAborted(); // given up before the browser asks
  server.requests.push({ file, cache, signal });
  const comes = new Promise(done => done(server.onFile?.(file)));
  const givenUp = new Promise((_, stop) => signal?.addEventListener('abort', () => stop(signal.reason)));
  const answer = await Promise.race([comes, givenUp]) ?? new Response(fileOf(file));
  return new Response(answer.body.pipeThrough(new TransformStream(), { signal }), answer);
};

// firebase-app
export function start(config, parts) { server.starts++; return { config, parts }; }
const need = (app, part) => { if (!app.parts.includes(part)) throw new Error(`Component ${part} has not been registered yet`); };

// firebase-auth
export const [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] = ['IndexedDB', 'LocalStorage', 'sessionStorage'];
export const browserPopupRedirectResolver = 'what the window needs';
export function initializeAuth(app, { persistence, popupRedirectResolver: resolver }) {
  need(app, 'auth');
  server.kept.push(persistence.join(', '));
  return { resolver, ready: resolver && server.onFrame?.() };
}
export const getAuth = app => initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence], popupRedirectResolver: browserPopupRedirectResolver
});
export const onAuthStateChanged = async (auth, fn) => { await auth.ready; tellAuth = fn; later(() => fn(user)); };
export class GoogleAuthProvider {}
export const signInWithPopup = async (auth, provider, resolver = auth.resolver) => {
  if (!resolver) throw authError('auth/argument-error');
  server.popups++;
  cancelPopup();
  const cancelled = new Promise((_, stop) => { cancelPopup = () => stop(authError('auth/cancelled-popup-request')); }), { onPopup } = server;
  server.onPopup = null; await Promise.race([(async () => onPopup?.())(), cancelled]);
  await server.signIn('me');
};
export const signOut = async () => { await server.signIn(null); };

// firebase-firestore
export const getFirestore = app => { need(app, 'firestore'); return firestore ??= { queue: Promise.resolve() }; };
export async function terminate(db) {
  if (db === firestore) firestore = null;
  db.isTerminated = true;
  for (const l of listeners) if (l.db === db) listeners.delete(l);
}
const inUse = db => { if (db.isTerminated) throw new Error('The client has already been terminated.'); };
export const doc = (db, ...parts) => ({ db, path: parts.join('/') });
export function onSnapshot({ db, path }, ...args) {
  inUse(db);
  const options = typeof args[0] === 'object' ? args.shift() : {};
  const l = { db, path, metadata: !!options.includeMetadataChanges, next: args[0], error: args[1] };
  listeners.add(l); tell(l);
  return () => listeners.delete(l);
}
export function setDoc({ path }, data) {
  check(data); const sent = copy(data);
  if (up) { put(path, sent); return Promise.resolve(); }
  seen[path] = sent; for (const l of listeners) if (l.path === path) tell(l);
  return new Promise(done => waiting.push(() => { put(path, sent); done(); }));
}
export async function runTransaction(db, fn) {
  inUse(db);
  server.transactions++;
  for (let attempt = 0; attempt < 5; attempt++) {
    await db.queue;
    const read = new Map(), writes = new Map();
    await fn({
      async get({ path }) {
        await 0;
        if (server.signInExpired) throw notRenewed();
        if (!up || server.failing > 0) { server.failing--; throw unavailable(); }
        read.set(path, docs[path]?.version || 0);
        const answer = snapshot(docs[path]?.data, false), meanwhile = server.onRead;
        server.onRead = null; await meanwhile?.();
        return answer;
      },
      set({ path }, data) { check(data); writes.set(path, copy(data)); }
    }).catch(e => { if (/^auth/.test(e.code)) return new Promise(() => {}); throw e; });
    const written = db.queue.then(async () => {
      const meanwhile = server.onCommit;
      server.onCommit = null; await meanwhile?.();
      if (server.signInExpired) return new Promise(() => {});
      if (!up) throw unavailable();
      if ([...read].some(([path, version]) => (docs[path]?.version || 0) !== version)) return false;
      for (const [path, data] of writes) put(path, data);
      return true;
    });
    db.queue = written.catch(() => {});
    if (await written) return;
  }
  throw Object.assign(new Error('too much contention'), { code: 'aborted' });
}
