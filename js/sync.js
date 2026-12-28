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
const APP_URL  = `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-app.js`;
const AUTH_URL = `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-auth.js`;
const FS_URL   = `https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-firestore.js`;

const LAST_UID_KEY = 'climb-planner:lastUid';
const UNSYNCED_KEY = 'climb-planner:unsynced';
const SAVE_DELAY = 800;
const FIRST_ANSWER_WAIT = 5000; // after that the app asks by itself
const UPLOAD_LIMIT = 30000; // the library waits for ever for an answer that got lost (IB-304)
// A failed upload is tried again after a while, because a phone's connection comes and goes.
const UPLOAD_MAX_RETRIES = 5;

let onStatusCb = () => {};
let onRemoteCb = () => {};
let onUserCb = () => {};
let app = null, auth = null, db = null, user = null;
let started = null;       // the promise of _start(), once the library has loaded
let docRef = null;        // the synced copy of the signed-in account, while it is being followed
let stopFollowing = null;
let firstAnswer = null;   // resolves when the server, or the lack of one, is known
let connected = null;     // did the last answer come from the server? null: none yet
let heard = null;         // the same without the uploads, which can know better: the library's own last word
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

async function loadFirebase() {
  if (db) return true;
  try {
    const [appMod, authMod, fsMod] = await Promise.all([import(APP_URL), import(AUTH_URL), import(FS_URL)]);
    app  = appMod.initializeApp(firebaseConfig);
    auth = authMod.getAuth(app);
    db   = fsMod.getFirestore(app);
    Sync._auth = authMod;
    Sync._fs   = fsMod;
    return true;
  } catch (e) {
    console.warn('Firebase failed to load — running local-only', e);
    return false;
  }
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
    window.addEventListener('online', () => this._wake());
    document.addEventListener('visibilitychange', () => (document.hidden ? this._saveNow() : this._wake()));
    if (Storage.localOnly()) { setStatus('local-only'); return { needsAuthGate: false }; }
    const signedIn = await this._start();
    if (!SYNC_ENABLED) return { needsAuthGate: configValid() && !Storage.get().benchmarks.bodyweight };
    return { needsAuthGate: signedIn === false };
  },

  // Loads the library and follows the signed-in account from then on. Resolves to whether
  // someone is signed in, or to null without a connection: then _wake() tries again.
  _start() {
    if (!SYNC_ENABLED || !configValid()) { setStatus('offline'); return Promise.resolve(null); }
    if (!db) { connected = false; showOffline(); } // on a slow line the library takes a while
    started ??= loadFirebase().then(ok => {
      if (!ok) { started = null; connected = false; showOffline(); return null; }
      return new Promise(resolve => this._auth.onAuthStateChanged(auth, async u => {
        await this._onUser(u);
        onUserCb();
        resolve(!!user);
      }));
    });
    return started;
  },

  async _onUser(u) {
    this._unfollow();
    user = u;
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

  async signIn() {
    const ok = await loadFirebase();
    if (!ok) throw new Error('Firebase unavailable');
    const { GoogleAuthProvider, signInWithPopup } = this._auth;
    await signInWithPopup(auth, new GoogleAuthProvider());
    Storage.setLocalOnly(false);
    await this._start();
    if (user) this._follow();
    await firstAnswer; // so the page that opens next has the synced data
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
    else if (started) setStatus('signed-out');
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
