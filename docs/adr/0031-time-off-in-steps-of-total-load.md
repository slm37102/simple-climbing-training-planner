# After time off, pain or a Lighter day the loads come back step by step

**Status:** Prepared 2026-12-24, waiting for the athlete's decision. Settles IB-090, IB-127, IB-129 and IB-133. The sizes are app conventions, unvalidated (KG-B21, KG-C7).

## Context

A break and a Lighter check-in both took a share of the *added* kilos ([ADR-0008](0008-missed-session-replanning.md), KG-C7), and weeks with pain took nothing. That left four holes:

- **The cut fades near bodyweight** (IB-090). Eight weeks off took 25 kg to 21.5, but 5 kg only to 4.5, and 0 kg nowhere. Base hangs sit exactly there.
- **The first day back could be harder than the last one before the break** (IB-127). A break that ended in a new phase started at that phase's own load: hangs went from 6.5 to 13.5 kg after a month off.
- **Lighter days added up** (IB-129). Each took its share of the one before: 25, 21.5, 18.5, 15.5 kg over three of them, and the normal day after that went on from 15.5.
- **After weeks of pain the loads came back at once** (IB-133). With four sore weeks from the first Build Monday on, the first check-in without pain took the hangs from 6.5 to 15 kg and the pull-ups from 12 to 19. The finger guide says 2–5% a week.

## Decision

The unit is [ADR-0023](0023-progression-step-of-total-load.md)'s step: 2.5% of bodyweight plus added kilos, about 2 kg at 70 kg bodyweight. "The load of a week earlier" is the latest load of the lift that is at least seven days old, in any session. Where the kilos were left grey on an exercise that was done, the ones on the page count (`suggestedKg`, [ADR-0008](0008-missed-session-replanning.md)). A completed day goes on showing them, also after a new max. Repeaters are hangs, but their load says nothing about the max hangs and doesn't count.

**1. A break costs one step for every two weeks without the lift, four at most.** Up to 14 days cost nothing, so one missed session costs only the step it would have earned. 15 to 28 days cost one step, up to 42 two, up to 56 three, and more than that four. The lift counts in any session, and so does a max test.

**2. After a break the loads rise one step a week at most, for as long as the break lasted.** The first time back gets no more than the last load before the break, less the cut. That holds in whatever phase it is now, and also if a max was tested in between. From then on the limit is one step above the load of a week earlier, or still the first one if that is higher. A max tested after the return ends it. If the log has no load from before the break, the middle of the day's range less the cut takes its place. The first day back also leaves out the short max test in the warm-up ([ADR-0012](0012-benchmark-refresh-slots.md)).

**3. More than two weeks with pain count like a break, without the cut.** The first check-in without pain starts the phase's loads ([ADR-0014](0014-monitoring-model.md)), so that one sore Monday costs no weeks. After a month that is another matter. The time runs from the first check-in with pain to the first one without, also if a max was tested in between, and pain again within a week means that it was never over. A [finger-tweak return](0017-finger-tweak-return-state.md) counts however short it was, but only for hangs. Stopping it by hand is not a check-in without pain.

**4. A Lighter day lowers that day's load and no other.** It takes 15% of the added kilos as before, or one step where that is more. The next normal day repeats the last normal load. Wherever these rules look back at a load, a Lighter one counts with what it would have been without that check-in. A lighter load that was still too hard counts as it is, and so does any hang in a finger-tweak return, because there the ceiling sets the load. A rest-level check-in counts as a Lighter day for whoever trains anyway.

**5. A phase that comes round again starts in the middle of its range**, like the first time. Until now it went on from a load that was months old, less 15%. No phase starts during a finger-tweak return, because that goes step by step.

**6. No hang gets more than three and a half steps above the load of a week earlier**, which is 8.75% of total load. From Base to Build it is 3.3 at most, so a normal cycle never meets this limit. It is for what the other points leave over: loads that are still low when the way back ends, and somebody who hung much less than suggested. A new max starts it again. The pull-ups have no such limit. In an 8-week trip plan they rightly go up by 4.1 steps into Build, and after a break the other points keep each rise below 3.1, unless a max was tested.

**7. After two weeks off the banner offers fewer sets for the first week back.** It is a tick box, ticked, and takes the same cut as an early recovery week ([ADR-0022](0022-forced-cut-on-a-ramped-week.md)). As after any week with fewer sets, the loads then rise a week later. The app asks because it can't see climbing that wasn't logged.

Where several limits apply, the lowest one counts, and a Push adds nothing above it. "Why … kg?" on Today names it.

| Last load | 1 week off | 2 or 3 | 4 or 5 | 6 or 7 | 8 or more | Lighter today |
|---|---|---|---|---|---|---|
| 25 kg | 25 (was 24.5) | 22.5 (23) | 20.5 (21.5) | 18 (21.5) | 15.5 (21.5) | 21.5 |
| 11 kg | 11 | 9 (10) | 7 (9.5) | 5 (9.5) | 3 (9.5) | 9 (9.5) |
| 5 kg | 5 | 3 (4.5) | 1.5 (4.5) | −0.5 (4.5) | −2.5 (4.5) | 3 (4.5) |
| 0 kg | 0 | −1.5 (0) | −3.5 (0) | −5 (0) | −7 (0) | −1.5 (0) |

The first session back, at 70 kg bodyweight. In brackets what it was, where it differs, at the longest time off in the column.

## Considered and rejected

- **15% of total load.** It takes 12 kg to −0.3 kg on one Lighter day ([ADR-0021](0021-signed-load-autoregulation.md)).
- **Only the bigger cut, without fewer sets.** The question to the athlete offered it as option B, for somebody who climbs in breaks without logging. The box can be unticked instead.
- **Cut the sets without asking.** Same reason.
- **Count the days since the same session, as before.** Somebody who hangs on Mondays and Thursdays and misses two Mondays has had no two weeks without hangs.
- **End the way back once the old load is reached.** After a break in Base that is on the first or second day back, and the Build load would follow three days later.
- **Three steps a week as the limit in point 6.** It would have changed one in ten loads in cycles without any break, by up to 1.5 kg.
- **A phase starts from the last load that took full effort, if that is below the middle of its range.** It would save one session that is too hard for somebody whose max is out of date. But the light loads of a way back can take full effort as well, and then the next cycle's Build began at 1 kg instead of 11. A wrong max is what the strength test is for.
- **With a sore finger, no more than was lifted on the last Lighter day.** Sore Lighter days in a row would add up again (IB-129). The load is held where it was on normal days.

## Consequences

- This replaces ADR-0008's layoff decay and the last sentence of ADR-0023's point 6, with its addendum of 25 December on the way back (IB-256). After more than ten days without a session its step is still held, as there, and so is a Push (IB-257).
- **A long break costs the heaviest weeks.** Five weeks off across the start of Build, with the goal date kept, give hangs of 2.5 to 8.5 kg until the goal instead of 9.5 to 16.5, or 2.5 to 10.5 without the week of fewer sets. A max test on the way ends the limit.
- **One break makes no big jump any more.** Two to eight weeks off, in every week of a 12-week plan: the biggest rise from one hang day to the next is 3.5 steps, or 6.5 kg. Until now it was 5.1 steps.
- A cycle without a break, pain or a Lighter day keeps every load it had, up to 20 weeks long. In a longer one the second Build starts in the middle of its range now.
- Two breaks soon after each other both count, so the loads can go lower than four steps. Somebody who hangs only every third week loses one each time.
- **It goes by the log.** Hangs that were skipped on a day marked "completed" count as done with the load shown ("Partial" is for that), also if a note says so. Only on a day with a sore finger they don't, because there the app says to skip them. Somebody who hangs less than shown and doesn't write it down gets a limit that is too high. A plan joined in the middle has no earlier load, so after weeks with pain its first hangs are mid-range, like on any first day.
- The number of steps rests on the direction only. Loading a finger hard right after a break is a known trigger for injuries, and no study says how much less is right.
- A Lighter day still costs a week, as ADR-0023 says, because the next normal one repeats the last normal load.
- The app keeps one finger-tweak return. A second one ends the way back from the first, because its own begins then.
- A break between two plans shows in neither log. The [strength test](0025-cycle-start-strength-test.md) on the first Monday is for that.

Pinned by the `[ADR-0031]`, `[IB-090]`, `[IB-127]`, `[IB-129]` and `[IB-133]` cases in `tests/cases/11-loads-taper.js`, `14-limiter-benchmark-refresh.js`, `17-deepening-refactors.js` and `05-replan.js`.
