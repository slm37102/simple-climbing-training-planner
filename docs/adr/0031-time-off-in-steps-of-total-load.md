# Time off costs one step per two weeks, and a Lighter day costs that day only

**Status:** Prepared 2026-12-24, waiting for the athlete's decision. Settles IB-090, IB-127, IB-129 and IB-133. The sizes are app conventions, unvalidated (KG-B21, KG-C7).

## Context

A break and a Lighter check-in both took a share of the *added* kilos ([ADR-0008](0008-missed-session-replanning.md), KG-C7). That left three holes:

- **The cut fades near bodyweight** (IB-090). Eight weeks off took 25 kg to 21.5, but 5 kg only to 4.5, and 0 kg nowhere. Base hangs sit exactly there.
- **The first day back could be harder than the last one before the break** (IB-127). A break that ended in a new phase started at that phase's own load: hangs went from 6.5 to 13.5 kg after a month off.
- **Lighter days added up** (IB-129). Each took its share of the one before: 25, 21.5, 18.5, 15.5 kg over three of them, and the normal day after that went on from 15.5.

## Decision

The unit is [ADR-0023](0023-progression-step-of-total-load.md)'s step: 2.5% of bodyweight plus added kilos, about 2 kg at 70 kg bodyweight.

**1. A break costs one step for every two weeks off, four at most.** Up to 14 days since the lift was last done cost nothing, so one missed session costs only the step it would have earned. 15 to 28 days cost one step, up to 42 two, up to 56 three, and more than that four. The longest stretch without the lift since the last session like today's counts, whatever session it was done in. A phase whose last run was months ago but that had hangs every week since has no break in it. It used to start 15% lighter from the second cycle on.

**2. The first time back is no heavier than the last load before the break, whatever phase it is now.** From then on the load rises at most one step a week until it is back there. A newly tested max ends that, and so does time: once the way back has taken as long as the break. A Lighter day is lighter on the way back too, and a Push adds nothing.

**3. A Lighter day lowers that day's load and no other.** It takes 15% of the added kilos as before, or one step where that is more. The next normal day goes on from the last normal one and repeats its load. A rest-level check-in counts as a Lighter day for whoever trains anyway. Three exceptions: a lighter load that was still too hard does count, a finger that is still sore gets no more than last time ([ADR-0014](0014-monitoring-model.md)), and from the start of a finger-tweak return on every day counts, because that goes step by step ([ADR-0017](0017-finger-tweak-return-state.md)).

**4. After two weeks off the banner offers fewer sets for the first week back.** It is a tick box, ticked, and takes the same cut as an early recovery week ([ADR-0022](0022-forced-cut-on-a-ramped-week.md)). It asks because the app can't see climbing that wasn't logged.

**5. After more than two weeks with pain the loads come back one step a week, too** (IB-133). The first check-in without pain starts the phase's loads ([ADR-0014](0014-monitoring-model.md)), so that one sore Monday costs no weeks. After a month that is another matter: with four sore weeks from the first Build Monday on, the hangs went from 10 to 18.5 kg and the pull-ups from 20 to 28 in one session, while the finger guide says 2–5% a week. So from the first check-in with pain to the first without one, more than 14 days count like a break. The most is then one step above the load of a week earlier, for as long as the pain lasted or until a new max is tested.

A **finger-tweak return** counts like days with pain, however short it was. [ADR-0017](0017-finger-tweak-return-state.md) leaves it step by step, but that went by the last session of the same kind. So the first Thursday hangs of a phase, or a new phase, took the full load at once: stopped on a Tuesday after 9.5 kg, 14.5 on the Thursday after. And its loads say nothing about the next cycle. The Build after a cycle with a return starts in the middle of its range instead of where the return was (9 kg instead of 14.5).

| Last load | 1 week off | 2 or 3 | 4 or 5 | 6 | 8 or more | Lighter today |
|---|---|---|---|---|---|---|
| 25 kg | 25 (was 24.5) | 22.5 (23) | 20.5 (21.5) | 18 (21.5) | 15.5 (21.5) | 21.5 |
| 11 kg | 11 | 9 (10) | 7 (9.5) | 5 (9.5) | 3 (9.5) | 9 (9.5) |
| 5 kg | 5 | 3 (4.5) | 1.5 (4.5) | −0.5 (4.5) | −2.5 (4.5) | 3 (4.5) |
| 0 kg | 0 | −1.5 (0) | −3.5 (0) | −5 (0) | −7 (0) | −1.5 (0) |

At 70 kg bodyweight. In brackets what it was, where it differs, at the longest time off in the column.

## Considered and rejected

- **15% of total load.** It takes 12 kg to −0.3 kg on one Lighter day ([ADR-0021](0021-signed-load-autoregulation.md)).
- **Only the bigger cut, without fewer sets.** The question to the athlete offered it as option B, for somebody who climbs in breaks without logging. The box can be unticked instead.
- **Cut the sets without asking.** Same reason.
- **Count the days since the same session, as before.** Somebody who hangs on Mondays and Thursdays and misses two Mondays has had no two weeks without hangs.

## Consequences

- This replaces ADR-0008's layoff decay and the last sentence of ADR-0023's point 6. The way back to the old load is now point 2's, in any session.
- After more than ten days without a session its step is still held, as in ADR-0023.
- The number of steps rests on the direction only: loading a finger hard right after a break is a known trigger for injuries, and no study says how much less is right.
- The first normal day after a Lighter one repeats the last normal load. So a Lighter day still costs a week, as ADR-0023 says.

Pinned by the `[ADR-0031]`, `[IB-090]`, `[IB-127]`, `[IB-129]` and `[IB-133]` cases in `tests/cases/11-loads-taper.js`, `17-deepening-refactors.js` and `05-replan.js`.
