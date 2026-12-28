// Stands in for the three Firebase modules that js/sync.js loads from Google's CDN: the
// import map in tests/index.html points those URLs here, so the sync runs unchanged.
//
// It does what the real library (10.12.2) was seen doing against Google's own emulator:
//  - Without a connection a new listener gets a document that "doesn't exist", marked
//    `fromCache`. A document seen before comes back the same way.
//  - With includeMetadataChanges a listener also hears the line go down and come back.
//  - A transaction needs the server, and runs again if the document changed under it.
//  - setDoc without a connection waits, and then writes over whatever is there.
//  - A listener can be connected and hear nothing, seen for up to 45 seconds in WebKit. Transactions go another way.
//  - `undefined` anywhere in the data is refused.
//  - A sign-in lasts an hour. When it cannot be renewed, a read or a write in a transaction fails with
//    a code the library does not know, and the transaction never ends.
const copy = v => (v == null ? null : JSON.parse(JSON.stringify(v)));
const later = fn => setTimeout(fn, 0);
const path = uid => `users/${uid}/state/main`;
let docs, seen, waiting, listeners, up, user, tellAuth;

export const server = {
  reset() {
    docs = {}; seen = {}; waiting = []; listeners = new Set(); up = true; user = null; tellAuth = () => {};
    Object.assign(this, {
      transactions: 0,
      libraryDown: false,     // the CDN cannot be reached
      onLoad: null,           // called once, while the library is still loading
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

function put(ref, data) {
  docs[ref] = { data: copy(data), version: (docs[ref]?.version || 0) + 1 };
  if (up) for (const l of listeners) if (l.ref === ref) tell(l);
}
function tell(l) {
  later(() => {
    if (!listeners.has(l) || server.stuck) return;
    if (up) seen[l.ref] = copy(docs[l.ref]?.data);
    l.next(snapshot(seen[l.ref], !up));
  });
}
const snapshot = (data, fromCache) => ({ exists: () => data != null, data: () => copy(data) ?? undefined, metadata: { fromCache, hasPendingWrites: false } });
function check(value, at = 'data') {
  if (value === undefined) throw new Error(`Unsupported field value: undefined (found in field ${at})`);
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) check(v, `${at}.${k}`);
}
const notRenewed = () => Object.assign(new Error('Firebase: Error (auth/network-request-failed).'), { code: 'auth/network-request-failed' });
const unavailable = () => Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });
server.reset();

// firebase-app
export function initializeApp(config) {
  const { onLoad } = server;
  server.onLoad = null;
  onLoad?.();
  if (server.libraryDown) throw new Error('Failed to fetch dynamically imported module');
  return { config };
}

// firebase-auth
export const getAuth = () => ({});
export const onAuthStateChanged = (auth, fn) => { tellAuth = fn; later(() => fn(user)); };
export class GoogleAuthProvider {}
export const signInWithPopup = async () => { await server.signIn('me'); };
export const signOut = async () => { await server.signIn(null); };

// firebase-firestore
export const getFirestore = () => ({});
export const doc = (db, ...parts) => parts.join('/');
export function onSnapshot(ref, ...args) {
  const options = typeof args[0] === 'object' ? args.shift() : {};
  const l = { ref, metadata: !!options.includeMetadataChanges, next: args[0], error: args[1] };
  listeners.add(l); tell(l);
  return () => listeners.delete(l);
}
export function setDoc(ref, data) {
  check(data); const sent = copy(data);
  if (up) { put(ref, sent); return Promise.resolve(); }
  seen[ref] = sent; for (const l of listeners) if (l.ref === ref) tell(l);
  return new Promise(done => waiting.push(() => { put(ref, sent); done(); }));
}
export async function runTransaction(db, fn) {
  server.transactions++;
  for (let attempt = 0; attempt < 5; attempt++) {
    const read = new Map(), writes = new Map();
    await fn({
      async get(ref) {
        await 0;
        if (server.signInExpired) throw notRenewed();
        if (!up || server.failing > 0) { server.failing--; throw unavailable(); }
        read.set(ref, docs[ref]?.version || 0);
        const answer = snapshot(docs[ref]?.data, false), meanwhile = server.onRead;
        server.onRead = null; await meanwhile?.();
        return answer;
      },
      set(ref, data) { check(data); writes.set(ref, copy(data)); }
    }).catch(e => { if (/^auth/.test(e.code)) return new Promise(() => {}); throw e; });
    const meanwhile = server.onCommit;
    server.onCommit = null; await meanwhile?.();
    if (server.signInExpired) return new Promise(() => {});
    if (!up) throw unavailable();
    if ([...read].every(([ref, version]) => (docs[ref]?.version || 0) === version)) { for (const [ref, data] of writes) put(ref, data); return; }
  }
  throw Object.assign(new Error('too much contention'), { code: 'aborted' });
}
