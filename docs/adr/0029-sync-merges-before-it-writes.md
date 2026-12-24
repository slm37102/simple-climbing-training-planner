# Sync reads and merges before it writes, and every part of a day has its own date

**Status:** Implemented 2026-12-24. An engineering decision, made while fixing IB-106, IB-107 and IB-108. No training content changes.

## Context

The phone and the laptop share one Firestore document that holds the whole state. Gyms have bad signal. With the released app and the real Firebase library against Google's own emulator, a logged session was lost in ordinary use:

- **Opened without a connection.** The library then answers from memory that the document "doesn't exist". The app took that for a new account and queued its own state, which replaced everything the other device had saved as soon as the connection was back.
- **Logged without signal, then closed.** Only an edit started an upload, so the session stayed on the phone until the next edit there.
- **The same day on two devices.** The copy saved last replaced the whole day. Any tap stores a complete, empty session, so a check-in at home replaced the session logged at the gym.
- **"Reset"** emptied the synced copy along with the device.
- A new name, focus or colour, archiving, deleting and switching plans never reached the other device, and "Local only" did, as a setting of the plan.

## Decision

1. **An upload is one transaction: read the synced copy, merge it into this device's state, write the result.** Nothing is written over a copy that was not read.
2. **Only the server's own answer counts** (`metadata.fromCache` is false). After each one the app compares, and what this device has and the synced copy lacks goes up, however long ago it was logged.
3. **Every part of a day, of the plan's settings and of the benchmarks has its own date**, in `at`. The newer one wins, part by part. A session is one part, with the "Belayer today?" answer it was made for, and so are the dates of the plan, because their keys only make sense together. The results of a day are a part of their own. Inside a part, what is missing in the newer version is filled in from the older one, so a pain number and the sleep of one morning can come from two devices. Results are matched by the name of the exercise.
4. **A session that is under way beats one that isn't**, whatever their dates. Once more than the hangs is logged, or the day is marked as completed, a day keeps its session (ADR-0027). So a belayer answer from a laptop that had not heard of it changes nothing. That ends when the entries, or the mark, are taken back. Results are kept whichever session wins, and of two for the same thing the newer one counts.
5. **What the page fills in by itself has no date** and never beats an entry. `Storage.setDay(date, entry, filledIn)` keeps the two apart.
6. **Taking an entry back is an entry:** `null` or `false`, never a missing key or an empty text. Those mean "never entered here" and are filled in.
7. **A new date is always later than the one it replaces**, so a clock that was wrong once does not make later entries look old.
8. **A deleted plan is remembered** in `deletedPlans`. It only comes back if it was used on another device after that.
9. **"Local only" belongs to the device**, beside the state, and stops at once. **Reset** clears this device; signed in, the synced copy comes back. **Importing a backup** is the newest change there is, and what only the synced copy has stays.
10. **Two open tabs are two devices that share LocalStorage** (IB-109). Before each save, a tab merges what another one has written since (`Storage.refresh`). A reset, an import and another account replace everything, so they leave a new id in `climb-planner:replaced`, and the other tabs drop their copy instead of merging it back.

## Considered and rejected

- **One date per day, with gaps filled from the older copy.** The laptop has the first set of the day, the phone logs the rest without signal, then someone writes a note on the laptop. The laptop's day is the newer one, and the phone's sets are gone.
- **Firestore's own offline storage.** It queues whole documents, and the last one written wins.
- **One document per day.** Cleaner, but an older version of the app could not read it, and the phone and the laptop update at different times. The size limits of one document may force it one day (IB-111).
- **Asking which copy to keep.** It needs an answer in the gym, about data nobody can see.

## Consequences

- **The same part changed on two devices is still a choice**, and the later one wins. If two devices show different sessions for one day, the newer session stays and the other's results follow at the end of the list. If the same number of the same exercise was typed on both, one of the two is dropped.
- **An older version on the other device keeps writing whole copies** until it updates. Nothing is lost for good: a device with this version puts back what it has the next time it sees the synced copy. A day changed by an older version counts as changed in all its parts, except for the "partial" and the feel of 3 that version stored with every tap.
- **A plan deleted before this version** is not remembered, so it can come back once from another device.
- **No code may take a key out of a day.** Nothing deletes whole days today. If that is ever added, it needs a memory like the one for plans.
- `globalSettings` is still not merged; nothing uses it.
- `js/sync.js` can be tested without a seam in the app: the test page's import map points Google's three URLs at `tests/fakes/firebase.js`, which does what the real library was seen doing.

Pinned by the `[IB-106]`, `[IB-107]` and `[IB-108]` cases in `tests/cases/21-sync.js`, among them 400 random histories on three devices that must end up equal without losing an entry.
