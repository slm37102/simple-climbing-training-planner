# Sync reads and merges before it writes, and every entry has its own date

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
3. **Every entry has its own date**, in `at`: each number, note, tick and answer of a day (`exercises/Core/notes`), each benchmark, and a plan's name, focus, colour and archiving. The newer one wins, entry by entry, so the numbers of one set can come from two devices. Two groups have one date each, because their keys only make sense together: the session of a day, with the "Belayer today?" answer it was made for, and the dates of the plan. Results are matched by the name of the exercise.
4. **Which session a day keeps depends on what was logged on it**, and only then on the date. A session with numbers beats one with only a note, a tick or "completed", and that beats one with nothing. So a belayer answer or a light day from a laptop that had not heard of the training changes nothing. Once two copies are merged, that session is the day's session on both devices, also when what decided it is taken back later. Hangs count only if the other session has none like them (ADR-0027). Results are kept whichever session wins. Those with no place in it follow at the end of the list.
5. **What the page fills in by itself has no date** and never beats an entry. `Storage.setDay(date, entry, filledIn)` keeps the two apart. Where only that differs, both devices take it from the copy that was saved last.
6. **Taking an entry back is an entry:** its value goes and its date stays, also after the 60 days of point 11, so the older copy can't bring it back (but see the consequences).
7. **A new date is always later than the one it replaces**, so a clock that was wrong once does not make later entries look old.
8. **A deleted plan is remembered** in `deletedPlans`. It only comes back if it was used on another device after that.
9. **"Local only" belongs to the device**, beside the state, and stops at once. **Reset** clears this device; signed in, the synced copy comes back. **Importing a backup** is the newest change there is, and what only the synced copy has stays.
10. **A form saves only what was changed in it.** Otherwise one that was open while the other device's change came in would undo it. A date of the plan is saved together with how the dates are set (start date or competition date). If the plan was deleted on the other device, the form says so and closes. The new-plan wizard asks whether to go on when another plan has come into use while it was open, as after a late sign-in: the new plan would take its place on every device. Closing it without asking would throw away what was typed.
11. **After 60 days without a change a day has one date again** (`DATED_DAYS`), and only what was taken back keeps its own. The dates take more room than the entries, and a Firestore document can hold 1 MiB. A year in which every field is filled in takes 576 KB with all of them, 270 KB with this rule and 212 KB without any. From then on the two copies of a day can have the same date and different contents. So the contents say whether there is something to merge, never the dates alone. An entry that only one copy has stays, and where both have one with the same date, both devices take the same one of the two.
12. **A copy that a newer version of the app has saved is left alone.** This version would drop what it does not know. The status asks to open the app again, which updates it.
13. **What the server has not confirmed is remembered** in `climb-planner:unsynced`, also when the app is closed. The status says so without a connection, and so does the question before another account replaces the data on this device.
14. **Two open tabs are two devices that share LocalStorage** (IB-109). Before each save, a tab merges what another one has written since (`Storage.refresh`). A reset, an import and another account replace everything, so they leave a new id in `climb-planner:replaced`, and the other tabs drop their copy instead of merging it back. A tab only syncs while the account it follows is the one the stored data belongs to, because another tab may have changed that. A tab also answers: when it hears of a save that lacks something it has, it puts that back (`Storage.hear`). A tab with an older version of the app writes its own state without looking, and what this one had saved would be gone with the next reload. It answers only if something is missing, or two tabs would answer each other for ever. And what it hears goes up from here too, because the other tab may have been closed before its upload.

## Considered and rejected

- **One date per day, with gaps filled from the older copy.** The laptop has the first set of the day, the phone logs the rest without signal, then someone writes a note on the laptop. The laptop's day is the newer one, and the phone's sets are gone.
- **One date for all results of a day.** This was built first, and a review broke it: a laptop that knew only the first numbers brought them back with its next entry, over the ones the phone had corrected since.
- **Firestore's own offline storage.** It queues whole documents, and the last one written wins.
- **One document per day.** Cleaner, but an older version of the app could not read it, and the phone and the laptop update at different times. The size limits of one document may force it one day (IB-111).
- **Asking which copy to keep.** It needs an answer in the gym, about data nobody can see.

## Consequences

- **The same thing entered on two devices is still a choice**, and the later one wins. If the same number of the same exercise was typed on both, one of the two is dropped. If both logged numbers in different sessions of one day, Today shows the newer session, and the other's results are in the Log.
- **After 60 days an entry can lose to an older one of itself.** That takes a correction on the phone, or an entry taken back there, and something else logged for the same day later on a laptop that had not heard of it. If one of the two is then closed for two months, the older number or note is back.
- **"Keep original schedule" is no answer to an extension it had not heard of.** If one device extended the plan, the plan stays extended.
- **An older version on the other device keeps writing whole copies** until it updates. Nothing is lost for good: a device with this version puts back what it has the next time it sees the synced copy. A day changed by an older version counts as changed in everything, except for the "partial" and the feel of 3 that version stored with every tap.
- **A plan's name, focus, colour or archiving that already differs** when both devices get this version has no date on either. It stays different until it is set again.
- **A plan deleted before this version** is not remembered, so it can come back once from another device. If each of two devices deleted the plan the other one had left, both plans come back.
- **Nothing deletes whole days today.** If that is ever added, it needs a memory like the one for plans.
- `globalSettings` is still not merged; nothing uses it.
- `js/sync.js` can be tested without a seam in the app: the test page's import map points Google's three URLs at `tests/fakes/firebase.js`, which does what the real library was seen doing.

Pinned by the `[IB-106]`, `[IB-107]` and `[IB-108]` cases in `tests/cases/21-sync.js`, among them 400 random histories on three devices that must end up equal without losing an entry. In every other one a device is closed for two months.

## Addendum (2026-12-25) — what two devices could still lose

- **The empty first plan** (point 8, IB-245) is deleted as it was last seen here, not as of now. If the other device has given it dates or logged in it since, it comes back with that, beside the plan from the wizard.
- **What the new-plan wizard starts from** (points 5 and 10, IB-246): +10 kg, +20 kg, 70 kg and V6 or 7a+ are suggestions while nothing is stored. They are kept with the plan, but only one that was changed there is an entry.
- **Each result of a max test has its own date** (point 3, IB-247): `history/2026-12-10/pullup1RM`. Until now the whole list had one, so a result that was corrected on the phone went back to the old one when the laptop then saved another test. `history` is still dated along with it, because that is all an older version knows. It takes the list of the copy that was saved last, so a merged list that is neither of the two makes its copy count as saved a millisecond after both. As long as one of the devices has the older version, a correction can still go back. And saving a test again only dates the lifts that are new, not the ones that the page sends along.
- **The weekly step of a finger-tweak return** (point 5, IB-248), which the app takes by itself, no longer undoes a stop on a device that has not heard of it, or a new start with its lower cap. `fingerTweak/start` has the date when somebody last started or stopped the return, and it decides first. `fingerTweak` is dated by the last change, steps included, and decides between two copies of the same start. It is also the only date that an older version knows, so until both devices have this one, a step there can still undo a stop. A start or a stop there leaves the date of the start as it was. So that one only counts while the return is running, and if it is not from before the day the return started on. Otherwise the last change decides. The merged copy takes both dates from the same side.
- **A restored backup** (point 9, IB-250) also counts as the newest change for what was deleted before it was made: a note, a number, or a max in Profile. Until now only the entries that were still there got the date of the import, and a device that had not heard of the deletion brought the rest back.
- **An empty place in the exercises of a day** (IB-252), which the app could leave until 24 December 2026, stopped the whole sync as soon as the two copies of that day differed. `migrate` takes it out, here and in the synced copy.
- **What `migrate` clears** (an empty place, or a pull-up max that an older version copied into a result, IB-243) must be cleared in both copies before they are compared. `hasNewsFor` only did that with the synced one, so a result that turned into a copied one while the app was open was uploaded again and again.
- **`globalSettings`**, named in the consequences above, is gone (IB-278). Nothing ever used it.


## Addendum (2026-12-24) — a finger-tweak return and a red flag go by their last start (IB-045)

Two entries don't go by their date alone. Of two copies of a finger-tweak return, or of a red flag, the one that was started last wins, also if the other device changed its own later: that one had not heard of the start ([ADR-0017](0017-finger-tweak-return-state.md)). Only between two copies of the same start does the date of the last start or stop decide, and then that of the last step (IB-248). `startedAt` holds the time, and like every date (point 7) it is later than the one it replaces. Otherwise a return that was started while a clock was a week ahead would undo every new start for a week, and the hangs would have no cap. The copy that wins then gets a date just after the other one's. So a device with an older version, which goes by the dates, takes it over too, and the two don't send their copies back and forth.
