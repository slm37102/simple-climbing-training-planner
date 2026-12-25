# A plan with a comp date ends on the comp, whatever weekday it is

**Status:** Implemented 2026-12-23. The athlete asked for the fix that day, after a description of what each weekday would get. There was no grill, so the smaller choices below are the app's own. Graduated from IB-091; adjudicates KG-B30.

## Context

A cycle is made of whole weeks, Monday to Sunday. A plan with a comp date counted back `cycleWeeks × 7 − 1` days from the comp and then moved the start back to a Monday. The end moved back with it, so the plan only ended on the comp if that was a Sunday.

A 12-week plan for Saturday 25 July 2026 ended on Sunday 19 July:

- The full rest before the goal ([ADR-0007](0007-taper-hold-intensity-peaktype.md)) was on 18 July instead of 24 July.
- All of comp week said "Cycle Complete!" and had no sessions.
- Every day of it offered the max-hang retest that belongs after the goal ([ADR-0012](0012-benchmark-refresh-slots.md)). **On comp day too**, so the app asked for a near-maximal finger test on the one day it had been planning for.
- The Cycle tab stopped before the comp.

With a Sunday comp the week was right, but comp day itself said "Optional: easy open climb or rest".

## Decision

**The plan's last week is the one whose Sunday is nearest the comp, and the plan ends on the comp.**

| Comp on | The last week is | Last full Peak session, one-week taper |
|---|---|---|
| Thursday to Sunday | comp week itself, up to the comp | 5, 6, 7 or 8 days before |
| Monday to Wednesday | the week before, which runs on until the comp | 9, 10 or 11 days before |

- **Comp day has no training.** The page says "Comp day" ("Goal day" for a trip or project), keeps the climbing warm-up, and has room to note how it went. There is no session to swap for a light day and no load to progress. Of the warnings, only the pain advice can still show: the others cut the coming week, which is no longer this plan's, or ask for a max hang.
- **The day before is always a full rest**, as ADR-0007 decided.
- **Two days before the comp there is no long session.** For a comp on Monday that day is the Saturday with the taper's routes or easy bouldering, for one on Wednesday it is a Monday with hangs. Both become mobility and an optional skill drill. A goal on Saturday keeps its Thursday session, which the taper has already made short: 3 problems or 2 routes for a comp, 8 easier problems or 2 goes on a project for a trip or project.
- **The cycle is complete from the day after the comp.** The retest is offered on days 1 to 7 after it.

## Why the nearest Sunday

- **It keeps the taper close to the length it was built for.** A Sunday comp was the only one that worked, and its last full Peak session is 8 days before. This rule stays within 3 days of that. The distance is an app convention, not a researched number.
- **It matches the wizard.** With a start and an end date, the wizard picks the nearest number of weeks. Before, an end on a Thursday, Friday or Saturday moved a chosen Monday start a week earlier. Now the plan starts on the Monday that was picked.

## Considered and rejected

- **Always taper in comp week.** For a comp on Monday to Wednesday, the last full Peak session would be 2 to 4 days before it.
- **Always taper in the week before**, as the old start date did. A Saturday comp would be 14 days from the last full Peak session, with most of a week left empty.
- **Start the plan on any weekday, so the days add up.** The week is built around Monday, Thursday and Saturday, and phases change on Mondays.
- **Move the week's sessions around the comp.** Many more rules, to win at most 3 days.
- **Make that Thursday light as well.** With a goal on Saturday there would then be no climbing at all in the last week.
- **Show the rest-day page on comp day.** Its list says not to climb.
- **Let every logged day in every plan keep the week it was stored with.** Days of an earlier cycle would then count as days of this one, and plans with a start date would change.

## Consequences

- **A plan that is already running changes when this ships**, because its dates are worked out, not stored. With a comp on a Thursday, Friday or Saturday, everything left moves one week later, so someone in week 1 is outside the cycle until the next Monday, and a recovery week can come twice. With a comp on Monday to Wednesday the weeks stay where they were, the full rest moves from the last Saturday to the day before the comp, and the days up to it are added.
- **A day logged under the old dates opens as it was logged** (`Program.resolveDay`). Results are matched to a session by position. Under another session, the loads of a training Monday would read as a strength test, one tap away from being saved as new maxes. A day is stored with its week and its session: if the old dates give exactly those and the new dates don't, its page uses the old dates. The week alone is not enough, because the plan may have been made longer or shorter since. A day without results follows the new dates, and so do the Cycle grid and the counts.
- **A strength test done the Monday before is not asked for again.** When a plan moves a week, its test Monday comes round a second time: the end-of-Base retest, or the test that opens the cycle ([ADR-0025](0025-cycle-start-strength-test.md)). If the first one was logged, saved as a benchmark or not, the second is an ordinary Monday. This also holds when the comp date itself changes by a week.
- **A second phone that still runs the old version can store a day under the old dates again**, and then the day opens there. The app updates itself the next time it is opened online.
- **A plan with a start date does not change.** It has no comp day, ends on its last Sunday, and counts as complete from that day. Its last Saturday has always been the full rest before that day, and since IB-101 the counts no longer expect a session there. Since IB-228 it says "the plan ends tomorrow", no longer "goal day tomorrow": the Sunday after it is an optional easy climb.
- **The last week has 4 to 10 days.** The Cycle tab numbers the extra days as the last week, and "This week" counts all of it. The Log's Phases tab expects only the sessions that week has.
- ~~After a spring clock change the app's day count is one short, so the retest offer can start or stop a day off.~~ Fixed later the same day (IB-093): the count is exact in every time zone. A day logged while the count was short opens as it was logged too, also in a plan with a start date: `resolveDay` tries the same dates counted from a day later. It does so on every phone, because the day can have been logged on a trip. One day it can't bring back is a retest logged on the eighth day after a comp on Monday to Wednesday: Today only says "Cycle Complete!" there, and the Log still shows the retest.

Pinned by the `[IB-091]` cases in `tests/cases/`: the training core, Today, the Log, the Cycle tab, Profile, the wizard, the warm-up and the gap notice.
