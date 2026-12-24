# Simple Climbing Training Planner

A personal, single-user **PWA** that prescribes training every day for a periodized macrocycle (Base → Build → Peak → Taper, configurable 8–40 weeks, default 12) for one intermediate climber (V5–V6 boulder / ~7a lead) doing **both bouldering and sport**.

- **Static**: plain HTML / CSS / vanilla JS ES modules. **No build step, no bundler, no npm runtime deps.**
- **Offline-first**: PWA (service worker + manifest). Installable to phone home screen.
- **Sync (optional)**: Firebase Auth (Google sign-in) + Firestore mirror so phone & laptop stay in sync. JSON import/export as a separate manual backup.
- **Autoregulated**: loads adjust from logged RPE, time off, and a daily readiness check-in; the app also watches its own history for drift (readiness trend, rising effort at the same load, stalled retests, finger and elbow pain, missed sessions) and surfaces one-tap advisories rather than silently changing the plan.

## Quick start (local-only)

1. Serve the folder on `http://localhost`. Any static server works:
   ```powershell
   npx http-server . -c-1
   # or:  python -m http.server 8080
   ```
2. Open the URL in a browser.
3. On the auth gate, click **"Use locally only"**.
4. A 5-step onboarding wizard walks a new plan through goal (discipline + target grade), current maxes, and schedule (anchor mode, calendar, cycle length). Or fill in **Benchmarks** (bodyweight, max 10s hang on 20mm, 1RM weighted pull-up, target grade, dominant style/angle) directly on the **Profile** tab. Estimates will do: the first Monday is a strength test that measures both maxes.
5. The **Today** tab is your default view. Each main day (Mon/Thu/Sat) gets a session; hangs and pull-ups show a load range and a suggested kg. Use the ◀ / ▶ arrows above the session card to log a day you missed; tap the date to return. Today is read/write; **Log** is a read-only feed of past days — to correct a past entry, navigate Today to that date instead.
6. The **Cycle** tab shows the whole macrocycle as a month-grouped week grid with phase colors, deload hatching, and a comp-day marker. Tap any day for its session detail, then open it in Today. Benchmarks, plans, and app settings live in the **Profile** tab, which also shows the limiter readout (how your strength benchmarks compare to norms for your target grade) when enough data is present.

## Smoke tests

Open `/tests/` at the same address to run the in-browser smoke suite (`tests/index.html`, cases under `tests/cases/*.js`, one file per domain area — no test framework), or run it from a terminal with `node tools/run-tests.mjs` (needs Playwright). It covers storage round-trips, Today input persistence, the optional-exercise Done checkbox, `Program.resolveDate`/phase math, replan/gap detection, the technique-drill library, progression templates, the Calendar view, total-load kg math, style cues, hybrid-mode mixing, the limiter readout, benchmark-refresh slots, monitoring signals, and readiness gating. The tests have a storage of their own (IB-150), so they touch no plans and sessions. The page is online with the app too, at `/tests/`, for a phone for example.

## Enable Firebase sync

1. Create a Firebase project at <https://console.firebase.google.com>. Enable:
   - **Authentication** → Sign-in method → Google.
   - **Firestore Database** → Production mode.
2. Copy the web app config into `firebase-config.js` (replacing the values there).
3. Deploy `firestore.rules` (in this repo) — they restrict each user to their own document:
   ```
   match /users/{uid}/state/main { allow read, write: if request.auth.uid == uid; }
   ```
4. Reload the app. Click **"Sign in with Google"**. Your data will sync to `users/{uid}/state/main`.

Set `SYNC_ENABLED = false` in `firebase-config.js` for a local-only build.

## Deploy

Any static host works:

- **Firebase Hosting** (recommended — same project as Firestore):
  ```powershell
  npm i -g firebase-tools
  firebase login
  firebase init hosting   # public dir = .   single-page app = no
  firebase deploy
  ```
- GitHub Pages: push to a repo and enable Pages on the branch.
- Netlify / Vercel: drag-and-drop the folder.

The service worker requires the app to be served over **https** (or localhost) to work. Its `SHELL` list and `CACHE` key are generated: run `node tools/generate-sw.mjs`.

## How the program is built

- **Macrocycle**: length is configurable (8–40 weeks, default 12), and the phase split is *derived* from length, not hardcoded (`docs/adr/0002`). Deloads land every **4th** week (3 hard : 1 deload — `docs/adr/0004`) and cut **volume ~40% (sets ×0.6) while holding intensity** — kg is never scaled down on a deload (`docs/adr/0003`). The **last Base week** of each block is also the **retest** session (in an 8-week trip or project cycle it is week 5, the first Peak week — `docs/adr/0024`). Taper length follows the plan's **peak type** (comp 1 wk, trip/project 2 wk — `docs/adr/0007`), keeps near-peak loads with cut volume, and the day before the goal is a forced rest day.
- **Cycles above 20 weeks run a double block** (two Base→Build cycles before Peak/Taper) instead of one long block.
- **Two anchor modes**: `startDate` (plan begins on a chosen Monday; a missed-session gap can offer to shift the schedule forward, `docs/adr/0008`) or `compDate` (the plan is built backwards from a fixed goal date and ends on it, whatever weekday it is, `docs/adr/0028`; a gap is shown as information only — the goal date never moves).
- **Weekly schedule**: Mon/Thu/Sat main, Wed/Fri rest, Tue/Sun light/optional. 3 days/week that train the fingers (within Hörst's ≤4 cap, with 48–72h tendon recovery between hard days), plus light no-hangs as a warm-up every day but the one before the goal (`docs/adr/0026`). At most **two** carry *full-volume* near-maximal work (RPE ≥9), 72h apart (Mon/Thu); a third near-max day keeps its intensity but has its volume cut (`docs/adr/0016`).
- **Hangboard protocols by phase**: 7/3 Repeaters + intro max-hangs (Base) → Max-Weight 10s, 2×4 @ RPE 8–9 (Build) → 7-53 (Peak) → near-max taper touch, all on Monday. Base and Build have a second hard hang day: Thursday opens with 2×3 max hangs in the same load band, on their own load history (`docs/adr/0026`). Drawn from the Hörst / López / Lattice protocol families — see `docs/training-philosophy.md` and `docs/adr/0005`.
- **Power-endurance** runs a two-band model (`docs/adr/0006`): 60/60 threshold intervals in Build (sport weeks), 30/30 lactic sharpening only in the final ≤4 weeks, with interval rest tightening 5s/week toward the goal.
- **Hybrid focus mixes within the week in Build** (`docs/adr/0010`): Thursday is always limit bouldering, Saturday alternates a boulder with a sport format. In the other phases the whole week alternates.
- **Lead or bouldering, day by day** (`docs/adr/0027`): in hybrid and sport plans, Today asks "Belayer today?" on Thursdays and Saturdays. Yes gives a lead session, no a bouldering one, and an unanswered day follows the plan. Sunday's optional climb can be a third, easy lead day.
- **Base bouldering is about technique** (`docs/adr/0030`): that Thursday is about 8 problems below the limit, each one climbed twice, better the second time. The app sets one drill for two weeks, also for the light Tuesday and the Thu/Sat warm-ups, and another one can be picked.
- **Loads are % of total system load** (bodyweight + benchmark), not added weight alone (`docs/adr/0013`) — a set bodyweight benchmark is required before hangboard/pull-up kg can be computed.
- **Start-of-cycle strength test** (`docs/adr/0025`): the first Monday of a cycle tests the max hang and the 1RM pull-up instead of training them. A lift tested in the two weeks before is skipped, a missed test moves to the second Monday, and there is none on a sore finger or during a finger-tweak return. **The newest test sets the loads**: the next session of that kind starts mid-range from the new max instead of carrying on from an old load.
- **Hardest climbs** (`docs/adr/0014`, addendum): every test page also takes the grade of the hardest boulder and route since the last test. None is required. The Log lists them, and two flat tests are no plateau for who climbed harder since.
- **Load resolution**: the last normal day's load → less after a break, one step for every two weeks off → adjust by last week's effort: one step up after a week that hit every target, one step back after one that felt too hard, where a step is 2.5% of bodyweight plus added kg and never goes past the top of the phase's range (`docs/adr/0023`); ±5% of the added kg otherwise → readiness multiplier (×0.85 or one step less, whichever is lower, /1.0/1.05, or a rest suggestion), capped upward at one step or +5% per session → never more than 8.75% of total load above a week earlier, and at most one step after a break, more than two weeks with finger pain or a finger-tweak return (`docs/adr/0031`) → the finger-tweak cap, if a return is running. While progression is held (on a deload week or with amber finger pain, for example), neither reward applies (the step up, the ×1.05); the correction by effort still runs (`docs/adr/0019`), but with finger or elbow pain, and after it until a check-in without pain, only downwards (`docs/adr/0014`). No deload step here — deload is a volume cut, not an intensity cut.
- **Readiness gating** (`docs/adr/0015`) can scale down or swap a finger-loading session based on the day's readiness check-in, independent of the deload cadence — both can apply to the same day, but volume is cut only once.
- **Finger-tweak return** (`docs/adr/0017`): a red pain check-in offers a state that caps hangs at 85% of max total load, open-hand, and switches campus, dynamic problems, max-hang tests and Thursday's hangs off. The cap rises one point a week while pain check-ins stay clear. Then half-crimp comes back first, and the rest after two hang Mondays in a row without pain. A red-flag check comes first, and it can also be started by hand. A ticked red flag takes all finger training out of the plan until the finger has been checked.
- **Press & shoulder block** (push-ups / pike push-ups / band cactus / wrist extensors / farmer's carry — `docs/adr/0018`) plus a standalone **Core** exercise on Monday main days; volume-cut, not dropped, during deloads and the taper.
- **Campus board** work is in boulder-focus plans only: a few light ladders on Build Mondays, basic ladders on Peak Thursdays. In the other plans, a limit-bouldering Thursday starts with a dynamic problem instead, unless a finger hurts or the day has less volume (`docs/adr/0001`, last addendum). **ARC** sessions appear on sport-emphasis Saturdays during Base.
- **Technique drills** (19, in five groups) back the Tuesday light-day picker, and 8 of the 10 on footwork and positioning the Thu/Sat warm-up picker — see `js/drills.js`.
- **Benchmark retests** append to a dated history (`docs/adr/0014`) rather than overwriting, feeding a stalled-progress monitoring signal; the **limiter readout** (`docs/adr/0011`, Profile tab) is a separate, purely informational comparison of current benchmarks against grade-anchored norms — it never changes a prescription.
- **Optional exercises** (e.g. easy open climbing, optional forearm repeater test) render as a single "Done ✓" checkbox instead of numeric inputs — no need to log sets/reps/kg for things that aren't prescribed loads.

## Sync model

- LocalStorage is the **primary local cache** (instant first paint, full offline). Firestore is mirrored at `users/{uid}/state/main`.
- On open: render from LocalStorage, then take in what the server has. Whatever this device has and the server lacks goes up, however long ago it was logged.
- On edit: write LocalStorage immediately, then after 800 ms read the synced copy, merge and write, in one transaction. So nothing is written over a copy that was not read.
- Every part of a day (check-in, session, note, status, …) has its own date and the newer one wins, so a session logged without signal survives a check-in on the laptop. If the *same* part was changed on two devices, the later change wins. See [ADR-0029](docs/adr/0029-sync-merges-before-it-writes.md).
- "Local only" and "Reset this device" are about this device, not the synced copy.
- The Firebase web config is **public** by design; security is enforced by Firestore rules tied to your Google UID.

## Files

```
index.html               App shell, tabs, auth gate
manifest.webmanifest     PWA manifest
sw.js                    Service worker (generated — see tools/generate-sw.mjs)
firebase-config.js       Public Firebase web config (edit me)
firestore.rules          Per-user access rules
icons/                   192/512/apple-touch (placeholders — replace with your own)
css/styles.css           Mobile-first styles
js/app.js                Entry, router, SW registration, auth gate
js/program.js            The session of any date: Program is the door for all pages
js/cycle.js              Weeks, phases and dates of a plan (configurable length)
js/sessions.js           Session library: what each kind of day looks like
js/session-rules.js      What changes a session: recovery weeks, check-in, tests, finger-tweak return
js/loads.js              Load ranges → kg, auto-adjust, readiness, time off
js/max-tests.js          Max tests: which lift an exercise is, and when it was last tested
js/climbs.js             The hardest climbs entered at each test: their grades, text and comparison
js/monitoring.js         Reactive drift signals (readiness trend, RPE drift, retest trajectory, pain check-in)
js/tweak-return.js       Finger-tweak return state: the hang ceiling and its pain-gated ramp
js/limiter.js            Informational benchmark-vs-norm readout for the Profile tab
js/replan.js             Missed-session gap detection (feeds the Today gap banner)
js/drills.js             Technique-drill catalog (Tuesday picker + Thu/Sat warm-up picker) and the drill the app sets
js/storage.js            LocalStorage + JSON import/export + merging two devices' copies, schema migrations
js/sync.js               Firebase Google sign-in + Firestore mirror
js/warmup.js             Warm-up & cooldown checklists
js/exercise-inputs.js    Which inputs an exercise shows, and what counts as trained
js/dates.js              Shared local-time date helpers
js/ui.js                 Shared UI helpers (toast, HTML escape, full-screen dialog)
js/views/                Today, Calendar (Cycle), Log, Profile, Onboarding wizard, the two guides
tests/index.html         In-browser smoke-test runner (shell only)
tests/cases/*.js         Smoke-test cases, one file per domain area
tools/run-tests.mjs      Runs the smoke tests from a terminal (exit 0 = all green)
tools/generate-sw.mjs    Regenerates sw.js's cached SHELL list and bumps CACHE
tools/generate-schedule.mjs  Regenerates docs/training-plan.md's schedule tables from js/program.js
```

## Documentation

Start at [`docs/project-goals.md`](docs/project-goals.md) — why this exists, the three goals, and how the other docs relate.

```
docs/project-goals.md         Goals & design principles (entry point)
docs/knowledge-gaps.md        What we don't know yet — gaps, divergences, open decisions
docs/training-philosophy.md   What we believe and why (protocols, sources, evidence tiers)
docs/training-plan.md         Human-readable prescription tables (mirror of js/sessions.js and js/session-rules.js)
docs/benchmark-norms.md       Grade-anchored finger/pulling-strength norms behind the limiter readout
docs/adr/                     Decisions and their trade-offs
docs/specs/                   Locked feature specs awaiting or guiding implementation
docs/research/                Evidence corpus (verified claims + raw gathered claims)
docs/improvement-backlog.md   Live to-do ledger (IB-*) — what to improve next, drained by /audit-loop
docs/coach-review.md          External coaching audit — adversarial review of the plan the code generates
docs/deep-audit.md            Deep audit (2026-07-25) — 46 findings across coaching, sport-science and software
docs/improvement-audit.md     Engineering audit (2026-06-24) — historical record, superseded as a tracker
docs/trip-conversion-note.md  Converting Peak/Taper for an outdoor trip instead of a comp/gym goal
docs/end-of-cycle-review.md   Manual walkthrough checklist after each macrocycle completes
docs/return-from-tweak.md     Return-from-finger-tweak guide — pain gate, de-escalation, reload ramp (partly app logic since ADR-0017)
CONTEXT.md                    Domain glossary (repo root by convention)
```

## Disclaimer

Not medical advice. Listen to your body — pain ≠ progress. Stop and consult a professional if anything hurts.
