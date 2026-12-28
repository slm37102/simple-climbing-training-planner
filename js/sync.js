// Google sign-in, and a copy of the whole state in Firestore that the athlete's devices share.
// Loaded as ES modules from the gstatic CDN, so no build step is needed.
//
// Gyms have bad signal, so two rules hold here (ADR-0029):
// - Nothing is written over the synced copy unread. An upload reads it, merges it into this
//   device's state and writes the result, in one transaction.
// - Only the server's own answer counts. After each one the two are compared, and whatever
//   this device has and the synced copy lacks goes up, however long ago it was logged.
//
// An upload does not wait for the first of these answers. The library can be connected and bring
// none for up to 45 seconds, seen in the engine of Safari, but an upload asks in another way (IB-300).
import { Storage } from './storage.js';
import { firebaseConfig, SYNC_ENABLED } from '../firebase-config.js';

const FB_VERSION = '10.12.2';
const LIBRARY = ['app', 'auth', 'firestore'].map(part => `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-${part}.js`);

const LAST_UID_KEY = 'climb-planner:lastUid';
const UNSYNCED_KEY = 'climb-planner:unsynced';
const SIGNED_IN_KEY = 'climb-planner:signedIn';
const SAVE_DELAY = 800;
const FIRST_ANSWER_WAIT = 5000; // after that the app asks by itself
const UPLOAD_LIMIT = 30000; // the library waits for ever for an answer that got lost (IB-304)
// A failed upload is tried again after a while, because a phone's connection comes and goes.
const UPLOAD_MAX_RETRIES = 5;

let onStatusCb = () => {};
let onRemoteCb = () => {};
let onUserCb = () => {};
let app = null, auth = null, db = null, user = null;
const arrived = {};       // the files of the library that are here, by their address
let loading = null;       // the download of the others. Resolves to whether the library is here
let startAnew = null;     // gives up what that waits for, and asks again
let firstUser = null;     // resolves to whether someone was signed in when the library had loaded
let docRef = null;        // the synced copy of the signed-in account, while it is being followed
let stopFollowing = null;
let firstAnswer = null;   // resolves when the server, or the lack of one, is known
let connected = null;     // did the last answer come from the server? null: none yet
let heard = null;         // the same without the uploads, which can know better: the library's own last word
let lastTap = null;       // on "Sign in"
let saveTimer = null;
let uploading = false;
let uploadAttempt = 0;
let uploadLimit = UPLOAD_LIMIT; // of the next one

function setStatus(s) { onStatusCb(s); }
const showOffline = () => setStatus(Storage.localOnly() ? 'local-only' : isUnsynced() ? 'offline — not synced yet' : 'offline');

// Does this device have something the server has not confirmed? Stored, because the app may be
// closed before there is a connection again.
const isUnsynced = () => localStorage.getItem(UNSYNCED_KEY) === '1';
const setUnsynced = on => {
  if (on === isUnsynced()) return;
  try { localStorage.setItem(UNSYNCED_KEY, on ? '1' : '0'); } catch (_) { /* the storage is full: Storage says so */ }
};
function showSynced() { setUnsynced(false); setStatus('synced ' + new Date().toLocaleTimeString()); }

// Another tab may have changed accounts. What is stored here then belongs to the new one, and must
// not meet the copy that this tab still follows until the sign-in library tells it (_onUser).
const isOurs = () => (localStorage.getItem(LAST_UID_KEY) ?? user.uid) === user.uid;

// Pure retry policy (exported for tests): ms to wait before retry `attempt`
// (0-based) — 1s, 2s, 4s, 8s, 16s, capped at 30s — or null once the max is
// reached and we stop until the next edit re-arms the pipeline.
export function uploadRetryDelay(attempt, max = UPLOAD_MAX_RETRIES) {
  if (attempt >= max) return null;
  return Math.min(30000, 1000 * 2 ** attempt);
}

// Where an import would go. The tests lead it to a stand-in, and must never get at the real account.
const addressOf = url => import.meta.resolve?.(url) ?? url;

// What has worked once stays on the device, because Safari would load it again at every start (IB-310). sw.js removes
// it with each new version of the app. A browser can refuse, for example when there is no room.
const inStore = async use => { try { return await use(await caches.open(addressOf(LIBRARY[0]))); } catch (_) { return null; } };

// Safari never asks again for a module that failed to load once, so after a start without signal the app
// stayed offline until it was opened anew (IB-305). So the files are fetched, and imported from what is here then.
async function importLibrary(options, onPart) {
  const run = async ([appFile, ...others]) => {
    const local = code => URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), appUrl = local(appFile);
    const library = await Promise.all([appUrl, ...others.map(code => local(code.replaceAll(LIBRARY[0], appUrl)))].map(url => import(url))); // these import the app file
    if (!library[1].getAuth || !library[2].getFirestore) throw new Error('These are not the files of the library'); // an empty one runs as well
    return library;
  };
  // Whoever is signed out has nothing to sync, and signing in needs a line anyway. The next tries do without what is
  // kept as well, in case the browser says nothing about it.
  const givenUp = new Promise(done => options.signal.addEventListener('abort', () => done(null)));
  const kept = options.cache === 'default' && localStorage.getItem(SIGNED_IN_KEY)
    && await Promise.race([givenUp, inStore(store => Promise.all(LIBRARY.map(async url => (await store.match(addressOf(url))).text())))]);
  if (kept) try { return await run(kept); } catch (_) { /* damaged, so it is loaded again */ }

  const load = async url => {
    const file = await fetch(addressOf(url), options);
    if (!file.ok) throw new Error(`${url}: ${file.status}`);
    return new Response(file.body.pipeThrough(new TransformStream({ transform(part, out) { onPart(); out.enqueue(part); } }))).text();
  };
  const files = await Promise.allSettled(LIBRARY.map(async url => arrived[url] ??= await load(url)));
  const failed = files.find(file => file.reason);
  if (failed) throw failed.reason;
  const codes = files.map(file => file.value);
  try {
    const library = await run(codes);
    inStore(store => Promise.all(LIBRARY.map((url, i) => store.put(addressOf(url), new Response(codes[i])))));
    return library;
  } finally { for (const url of LIBRARY) delete arrived[url]; } // the library runs now, or these are not its files
}

// On a phone and in Safari getAuth() first loads what the window for signing in needs, from two more addresses. Without
// it the browser may block that window. But the library says only after it who is signed in, and one of them can hang.
// So whoever was signed in the last time starts without it (IB-308).
function startAuth({ getAuth, initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence }) {
  if (!localStorage.getItem(SIGNED_IN_KEY)) return getAuth(app);
  return initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] }); // as in getAuth()
}
const rememberSignedIn = on => {
  try { if (on) localStorage.setItem(SIGNED_IN_KEY, '1'); else localStorage.removeItem(SIGNED_IN_KEY); } catch (_) { /* the storage is full: Storage says so */ }
};

// A line can hang without breaking off, so what gets nothing for a while is asked for again (IB-306).
async function download() {
  // Chromium lets a second request for an address wait for the first one, unless it is told to load it anew.
  for (let limit = 20, cache = 'default'; ; cache = 'reload') {
    const line = new AbortController();
    let quiet = 0, lastTick = Date.now(); // the seconds without a part
    startAnew = () => line.abort();
    const clock = setInterval(() => {
      // After a locked phone wakes up, what came meanwhile is here a moment later, or the line is lost.
      const wasLocked = Date.now() - lastTick > 10000;
      quiet = wasLocked ? Math.max(quiet, limit - 3) : quiet + 1;
      lastTick = Date.now();
      if (quiet >= limit) startAnew();
    }, 1000);
    try {
      const [appMod, authMod, fsMod] = await importLibrary({ signal: line.signal, cache }, () => { quiet = 0; });
      app  = appMod.initializeApp(firebaseConfig);
      auth = startAuth(authMod);
      db   = fsMod.getFirestore(app);
      Sync._auth = authMod;
      Sync._fs   = fsMod;
      return true;
    } catch (e) {
      const tooLong = quiet >= limit; // or there is a new connection
      if (line.signal.aborted && !(tooLong && Storage.localOnly())) {
        limit = tooLong ? 60 : 20; // the next one may take longer, in case the line is slow
        continue;
      }
      console.warn('Firebase failed to load — running local-only', e);
      return false;
    } finally { clearInterval(clock); }
  }
}

// Resolves to whether the library is here. Whoever needs it waits for the same download. When one from before
// fails, that may be over by now, as after a locked phone wakes up, so there is another one.
async function loadFirebase() {
  if (db || loading && await loading) return true;
  return loading ??= download().finally(() => { loading = startAnew = null; });
}

const configValid = () => !!firebaseConfig?.apiKey && firebaseConfig.apiKey !== 'REPLACE_ME';

export const Sync = {
  _auth: null, _fs: null,

  async init({ onStatus, onRemoteUpdate, onUser } = {}) {
    if (onStatus) onStatusCb = onStatus;
    if (onRemoteUpdate) onRemoteCb = onRemoteUpdate;
    if (onUser) onUserCb = onUser;
    Storage.onChange(() => { // also while signed out or local only
      setUnsynced(true);
      if (connected === false) showOffline();
    });
    window.addEventListener('online', () => { startAnew?.(); this._wake(); }); // what hung on the old line is lost
    document.addEventListener('visibilitychange', () => (document.hidden ? this._saveNow() : this._wake()));
    if (Storage.localOnly()) { setStatus('local-only'); return { needsAuthGate: false }; }
    const signedIn = await this._start();
    if (!SYNC_ENABLED) return { needsAuthGate: configValid() && !Storage.get().benchmarks.bodyweight };
    // A tap on "Sign in" in Profile is an answer already, and so is "Local only" in another tab (IB-307).
    return { needsAuthGate: signedIn === false && !lastTap && !Storage.localOnly() };
  },

  // Loads the library and follows the signed-in account from then on. Resolves to whether someone
  // was signed in at first, or to null without a connection. _wake() calls it until someone is.
  async _start() {
    if (!SYNC_ENABLED || !configValid()) { setStatus('offline'); return null; }
    if (!db) { connected = false; showOffline(); } // on a slow line the library takes a while
    if (!await loadFirebase()) return null;
    return firstUser ??= new Promise(resolve => this._auth.onAuthStateChanged(auth, async u => {
      await this._onUser(u);
      onUserCb();
      resolve(!!user);
    }));
  },

  async _onUser(u) {
    this._unfollow();
    user = u;
    rememberSignedIn(!!u);
    if (!u) { setStatus(Storage.localOnly() ? 'local-only' : 'signed-out'); return; }
    // Another account: what is stored here must not get into it.
    const lastUid = localStorage.getItem(LAST_UID_KEY);
    if (lastUid && lastUid !== u.uid) {
      const ok = confirm(
        'You signed in with a different Google account.\n\n' +
        (isUnsynced() ? 'Something on this device has not been synced yet. OK deletes it for good.\n\n' : '') +
        'OK = clear this device\'s local data and load the new account\'s data.\n' +
        'Cancel = stay signed out (keeps current local data).'
      );
      if (!ok) { await this._auth.signOut(auth); return; }
      localStorage.setItem(LAST_UID_KEY, u.uid); // before the data goes, for the other tabs (isOurs)
      Storage.clearLocal();
      onRemoteCb();
    }
    localStorage.setItem(LAST_UID_KEY, u.uid);
    if (!Storage.localOnly()) this._follow();
  },

  // Resolves to whether someone is signed in then. To close Google's window without it is no error.
  async signIn() {
    const tap = lastTap = {};
    if (await this._start() === null) throw new Error('Firebase unavailable');
    if (tap !== lastTap) return false; // tapped again meanwhile, and only one window should open
    const { GoogleAuthProvider, signInWithPopup, browserPopupRedirectResolver } = this._auth;
    // Before the library is here, nobody knows who is signed in, so whoever is can tap "Sign in" too (IB-309).
    if (!user) try { await signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver); }
    catch (e) {
      // What the window needs came too late for this tap, and is here for the next one. Or it is the second of
      // two taps, and a window is open. Or this browser blocks them all.
      if (e.code === 'auth/popup-blocked') throw new Error('Google\'s window was blocked. If none is open, tap "Sign in" once more, or allow pop-ups for this page.');
      if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) return false;
      throw e;
    }
    Storage.setLocalOnly(false);
    if (user) this._follow();
    await firstAnswer; // so the page that opens next has the synced data
    return !!user;
  },

  async signOut() {
    if (!auth) return;
    this._unfollow();
    await this._auth.signOut(auth);
  },

  setLocalOnly(on) {
    Storage.setLocalOnly(on);
    if (on) { this._unfollow(); setStatus('local-only'); }
    else if (user) this._follow();
    else if (firstUser) setStatus('signed-out');
    else this._start();
  },

  _follow() {
    if (docRef) return;
    const { doc, onSnapshot } = this._fs;
    const ref = docRef = doc(db, 'users', user.uid, 'state', 'main');
    setStatus('signed-in: connecting…');
    firstAnswer = new Promise(answered => {
      // Metadata changes too: they say when the connection goes and when it is back.
      const stopSnapshots = onSnapshot(ref, { includeMetadataChanges: true }, snap => {
        try { if (ref === docRef) this._onAnswer(snap); }
        catch (e) { console.error('The synced copy cannot be read', e); setStatus('error'); }
        answered();
      }, err => {
        console.warn('snapshot error', err);
        if (ref === docRef) { this._unfollow(); setStatus('error'); } // _wake() starts over
        answered();
      });
      const stopEdits = Storage.onChange(() => this._save());
      stopFollowing = () => { stopSnapshots(); stopEdits(); };
      setTimeout(async () => { if (connected === null) await this._upload(); answered(); }, FIRST_ANSWER_WAIT);
    });
  },

  _unfollow() {
    stopFollowing?.();
    clearTimeout(saveTimer);
    stopFollowing = docRef = saveTimer = connected = heard = null;
  },

  _onAnswer(snap) {
    if (!isOurs()) { this._unfollow(); return; }
    // Without a connection the library answers from memory, and a document it has not seen yet
    // "does not exist". That says nothing about the synced copy.
    connected = heard = !snap.metadata.fromCache;
    if (!connected) { showOffline(); return; }
    if (this._isTooNew(snap)) return;
    // mergeRemote returns true only if something here changed, and does not count as an edit.
    if (snap.exists() && Storage.mergeRemote(snap.data())) onRemoteCb();
    if (!snap.exists() || Storage.hasNewsFor(snap.data())) this._save();
    else if (!saveTimer && !uploading) showSynced();
  },

  // This version would drop what it does not know, so it leaves such a copy alone.
  _isTooNew(snap) {
    if (!Storage.isNewer(snap.data())) return false;
    this._unfollow();
    setStatus('not syncing — close the app and open it again to update it');
    return true;
  },

  // After an edit here, or when the synced copy turns out to lack something.
  _save() {
    setUnsynced(true);
    uploadAttempt = 0; // a fresh edit restarts the backoff and supersedes any pending retry
    if (connected === false) return; // the next answer from the server brings it up
    setStatus('saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => this._upload(), SAVE_DELAY);
  },

  // The app goes to the background, and a phone may stop it there.
  _saveNow() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    this._upload();
  },

  // Back in the foreground, or the browser says there is a connection again.
  _wake() {
    if (Storage.localOnly()) return;
    if (!user) this._start();
    else if (!docRef) this._follow();
    else if (saveTimer || uploading) return;
    // Without a connection the library waits up to a minute and a half between its own tries. That is longer
    // than a look at the phone, so the app tries by itself, which also brings what is new (IB-303).
    else if (heard === false) this._upload();
    else if (isUnsynced()) this._save();
  },

  async _upload() {
    saveTimer = null;
    if (!docRef) return;
    if (Storage.localOnly()) { this.setLocalOnly(true); return; } // chosen in another tab
    if (uploading) { this._save(); return; } // one at a time
    if (!isOurs()) { this._unfollow(); return; }
    const ref = docRef, late = new Error('no answer');
    let sent, failed = null;
    uploading = true;
    try {
      const limit = new Promise((_, giveUp) => setTimeout(() => giveUp(late), uploadLimit));
      await Promise.race([limit, this._fs.runTransaction(db, async tx => {
        // A sign-in that can't be renewed for lack of signal fails with a code this library
        // (10.12.2) does not know, and then it never ends the transaction. It does for a plain error.
        const plainError = e => { throw /^auth/.test(e.code) ? new Error(e.code) : e; };
        const snap = await tx.get(ref).catch(plainError);
        await user?.getIdToken().catch(plainError); // the write needs the sign-in too, and it may have run out since
        if (failed || ref !== docRef || !isOurs()) throw new Error('given up, or no longer signed in to this account');
        if (this._isTooNew(snap)) throw new Error('saved by a newer version of the app');
        if (snap.exists() && Storage.mergeRemote(snap.data())) onRemoteCb();
        sent = JSON.parse(JSON.stringify(Storage.raw())); // as JSON, because Firestore refuses `undefined`
        tx.set(ref, sent);
      })]);
    } catch (e) { failed = e; }
    uploading = false;
    // The next one has more time, up to two minutes, in case the line is slow.
    uploadLimit = failed === late && heard !== false ? Math.min(uploadLimit + UPLOAD_LIMIT, 4 * UPLOAD_LIMIT) : UPLOAD_LIMIT;
    // The library does one thing after the other. If a write gets no answer, it does nothing any more and
    // doesn't tell what the server says, so it has to be a new one, as when the app starts.
    if (failed === late && sent) {
      this._fs.terminate(db);
      db = this._fs.getFirestore(app);
      if (docRef) { this._unfollow(); this._follow(); }
    }
    if (ref !== docRef) return;
    connected = failed ? heard : true;
    if (saveTimer) return; // edited meanwhile, so another upload is on its way
    if (!failed) {
      uploadAttempt = 0;
      if (Storage.hasNewsFor(sent)) this._save(); // edited meanwhile too, but while there seemed to be no connection
      else showSynced();
      return;
    }

    console.warn('upload failed', failed);
    if (connected === false) { showOffline(); return; }
    const delay = uploadRetryDelay(uploadAttempt);
    if (delay == null) { setStatus('save failed — will retry on your next change'); return; }
    uploadAttempt++;
    setStatus(`save failed — retrying (${uploadAttempt}/${UPLOAD_MAX_RETRIES})…`);
    saveTimer = setTimeout(() => this._upload(), delay);
  },

  user() { return user; }
};
