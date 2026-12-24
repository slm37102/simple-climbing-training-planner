# Benchmark refresh: post-goal retest slot + staleness-gated Build-Monday micro-retest

**Status:** Implemented — decided 2026-07-15 ([wayfinder ticket #31](https://github.com/slm37102/simple-climbing-training-planner/issues/31)); shipped 2026-07-17 via [issue #51](https://github.com/slm37102/simple-climbing-training-planner/issues/51). Adjudicates coach-review W13 (tracked inside KG-A8).

## Context

The only benchmark measurement closes Base (week 6 of 12). Build/Peak percentages ride those numbers for the rest of the cycle, Build+Peak strength gains are never captured, and cycle N+1 starts from a benchmark 7+ weeks old (coach-review W13, Medium; KG-A8-adjacent). The retest-week fix (KG-B10, ticket #35) makes the week-6 numbers *fresh*, and the ADR-0009 targets-hit ratchet compensates upward between tests — but nothing measures the cycle's actual outcome.

## Decision

Two refresh slots, both feeding the existing `setGlobalBenchmarks` path (a dated history came with ADR-0014):

1. **Post-goal retest slot (unconditional).** In the days immediately after the goal/comp day (the out-of-cycle window), the Today tab offers an end-of-cycle retest session — max hang, optionally pull-up 1RM while fresh. Maximum-validity measurement (tapered, peaked, zero training cost since the cycle is over); captures Build+Peak gains; hands cycle N+1 an honest starting benchmark; feeds the end-of-cycle review checklist (KG-D7, ticket #43) and the inter-cycle progression question (KG-A8).
2. **Build-Monday micro-retest (staleness-gated).** The first Build Monday's warm-up includes a 15-minute max-hang-only micro-retest **only when the stored benchmark is older than ~4 weeks**. Silent at the default 12-week shape (the week-6 retest just ran); fires on long single-block cycles, the second block of double-block cycles, and any cycle where the retest week was skipped. Gate threshold is an app convention (unvalidated — KG-C7 posture).

## Considered and rejected

- **Post-goal only** (the session's original recommendation) — the owner chose both; the staleness gate removes the redundant-measurement cost that argued against the mid-cycle slot.
- **Unconditional Build-Monday micro-retest** — at the default length it re-measures 1-week-old numbers; the gate keeps the freshness spend proportional to what it buys.
- **Neither** — leaves cycle N+1 keyed to mid-cycle numbers; rejected as under-serving KG-A8.

## Consequences

- The out-of-cycle state gains its first real behavior (until then an empty "Outside cycle" session) — implementation defines the post-goal window (proposal: goal day +1 through +7).
- Micro-retest needs a "benchmark age" lookup (benchmarks carry `updatedAt` already).
- W14's layoff-decay-floor question (out of the current map's scope) noted: a forced re-benchmark after long layoffs could reuse this same micro-retest slot machinery when it's eventually decided.

## Addendum (2026-12-23) — the post-goal result opens the next cycle (IB-013)

[ADR-0025](0025-cycle-start-strength-test.md) starts every cycle with a test of both maxes, and the newest test now sets the loads. Before, a new cycle carried on from last cycle's loads, whatever this slot had measured. A lift measured here in the two weeks before the next cycle's first Monday is not tested again.

The optional pull-up had only a "Done" tick, so its result could not be recorded and the next cycle always tested it. Since IB-092 it has the same fields as the hang. Left empty, it still doesn't stop the hang from being saved. A pull-up alone can't be saved, and the page then says that the hang is missing. *(Since 2026-12-25, IB-178, it can: see below.)*

The Build-Monday micro-retest is unchanged. It goes by the newest measured max hang, and a start-of-cycle test counts as one.

## Addendum (2026-12-23) — the window opens after the comp, not before it (IB-091)

The retest slot was meant for "the days immediately after the goal/comp day". A plan with a comp on Monday to Saturday ended the Sunday before, so the offer came during comp week and on comp day itself. Since [ADR-0028](0028-plan-ends-on-the-comp.md) such a plan ends on the comp, and the retest is offered on days 1 to 7 after it.

## Addendum (2026-12-24) — a max that was typed in has a date of its own (IB-135)

A max that was never tested took the date of the last save in Profile. So a new bodyweight made an old max count as fresh, and the Build-Monday micro-retest stayed away. Now it is the date of the max itself, which [ADR-0029](0029-sync-merges-before-it-writes.md) keeps for every number.

## Addendum (2026-12-24) — a test comes with its warm-up (IB-137)

The page of the post-goal retest showed a max hang and no warm-up. It has the same one now as every hangboard day: the general part, the light no-hangs of [ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md) and the three build-up steps of hangs. If pain has switched both tests off, there is none.

The build-up hangs now go with the day's hangs instead of with the name of the session. So the retest that ends Base no longer asks for hangs at up to 80% during a finger-tweak return, where its hang test is off ([ADR-0017](0017-finger-tweak-return-state.md)).

## Addendum (2026-12-25) — one result is enough to save (IB-178)

"Save as Benchmark" used to wait for every lift that the page tests. Whoever did only one of the two could save nothing, and the loads went on from the old max. Now every test page has the button from the first result on, and a line below it says which lift has none yet. A lift that wasn't tested keeps its saved max and is `null` in the history. A second result later that day goes into the same entry.

An older test can be opened and saved again, to correct it. That used to put its result back over the max of a newer test. Now it corrects the history, and the newest test of each lift sets the max (IB-197). The page says so, with the day of that test and the max. A result on a day still to come doesn't count as newer: with the retest on offer for a week, one page too far is quickly saved. A max that came from the corrected test follows the correction, whatever was saved on another day, and an empty max takes any result (IB-204). Only a newer test with the same result keeps the max where it is (IB-206).

The page of a saved test says so whenever it is open, and has the button again once a number on it changes or another max was typed in since (IB-198). It used to forget that after the tap, and asked to save the same result again. Emptying a field doesn't take a saved result back, because the history only grows ([ADR-0014](0014-monitoring-model.md)). So the page says that it still counts, and how to correct it.

What the next Monday asks for hasn't changed ([ADR-0025](0025-cycle-start-strength-test.md)). On the Monday that opens a cycle, one of the two tests is enough, unless pain or a light day put the other one off.

## Addendum (2026-12-25) — the short hang test says where its result goes (IB-183)

The page of the first Build Monday has no field for the micro-retest, because it is a line in the warm-up. That line named Profile only for someone without a saved max. Now it always says to enter the result there.

## Addendum (2026-12-25) — the retest after the goal counts for its cycle, and completes its day (IB-182)

The card "Cycle Complete" stands on the same page as the retest, and it kept the best hang of the training weeks after a better one had been saved. Its best hang and pull now count the retest too, and so do those on the Cycle tab. The number of sessions doesn't, because it counts the days of the plan.

That page has no "Mark completed", so its day stayed partial in the Log for good. Now "Save as Benchmark" marks it as completed. Elsewhere that word stands for every exercise on the page, but here one of the two lifts can still be without a result. So only a result counts on such a day (`isAllDone` in `js/exercise-inputs.js`): with pain the open test goes off, and the next loads don't take the lift for trained. The mark goes when the page has no result any more, and when new dates put that day inside a cycle, because its first Monday has more to do (`reopenRetests` in `js/replan.js`).

## Addendum (2026-12-25) — the retest stays when the next cycle is planned (IB-179)

The app only knew the dates of the plan as they are now. Whoever planned the next cycle right after the goal had no retest any more: until the new first Monday, Today said "Outside cycle". Now the plan remembers when the cycle before ended (`settings.previousEnd`), and the retest is offered on days 1 to 7 after that, up to the day before the next cycle starts. The card on top gives the new dates then. "Cycle Complete" doesn't come back, and nothing else shows the old end.

`Program.newStart` works it out wherever a plan gets new dates: on Today, in Profile, and for a new plan from the wizard, which takes over from the plan in use. It keeps the last cycle that got to its end, so choosing another start before the first Monday loses nothing. A cycle that was given up earlier leaves no retest.

## Addendum (2026-12-25) — after the goal, a lift is tested once (IB-199)

The retest is on offer for seven days, and it was the same page on each of them: a max hang on Tuesday, too, when the one from Monday had been saved. That is a second near-maximal load on the fingers for a number the app already has. A lift with a saved test since the goal is now off for the rest of the week, and its card says "Already tested on Monday. To correct the result, open that day". The other lift stays, so the pull-up can still be done on another day. The warm-up has no hangs left when the hang is off. The page itself stays, because the pain check-in on it matters most on the day after a max test. Whatever was logged on a day stays on its page, and the field of a result that was saved on it does, too. A lift whose max was taken out in Profile has its test again.

## Addendum (2026-12-25) — "Sessions logged" counts sessions (IB-200)

The card "Cycle Complete" compared the sessions with all days of the plan, so a cycle without one missed session read "59 / 84 days". Now it counts the days that have a session, without rest days and the comp, as the Cycle tab does for a week (`Program.sessionDays`). A week that came again after "Extend plan" counts once, as in the Log.

Later the same day this became the plan's *main* sessions (IB-226). With the light Tuesdays and the optional Sundays in the count, a week with all three main sessions still read "3 / 5", and a cycle that the Log's Phases tab gave as 33 of 35 read "34 / 58" on the card.

## Addendum (2026-12-25) — a plan made early waits for the one in use (IB-285)

"A new plan from the wizard … takes over from the plan in use", it says above, and that also held for one that was made weeks before the running plan ends. Today then showed "Not started yet", and the last weeks before the goal were gone from it.

A new plan that starts after the running one ends now waits, and the wizard says so before it saves. It keeps the id of the plan that was in use then (`settings.follows`). When a plan is over, its "Cycle Complete" card names the next one and offers "Go on with it". Only a plan that was made that way is offered there, and only while nothing was trained in it. So with a season made in advance each card leads to the plan whose turn it is. One that was made for the same weeks is on the card as well, and so is one whose first week has come because the plan before it took longer. The tap decides between them: the ones that are left keep their tabs but wait no longer, except for a plan that was made for after the chosen one. A plan that starts earlier still takes the place of the running one at once, as the wizard says, too.

`previousEnd` is set by that tap and not before, because the running plan can still be extended, get another comp date, or be given up. In the last case there was no goal, so the plan that waited has no retest in front of it.

If the plan before took longer, or nobody looked at the card, the first week of the next one may be over by the time of the tap. A plan with a start date then starts anew, on that day if it is a Monday and else on the next one, and the card says so. Otherwise it would begin with a week in which nothing can be trained any more. One with a comp date keeps its dates, and the card says in which week it would go on. As with "Start New Cycle", the weeks before the tap don't count as missed.

## Addendum (2026-12-24) — not on the first day back after a break (ADR-0031)

After more than two weeks without hangs the first ones are light, down to 3 kg where Build would have 11. The warm-up of the same session still built up to a max hang. So the Build-Monday micro-retest is left out on that day.
