# Base bouldering is about technique, with a drill that the app sets

**Status:** Built 2026-12-24 on a recommendation. It goes live only with the athlete's yes. Graduated from IB-010 and IB-022; adjudicates KG-B32.

## Context

Thursday's bouldering in Base was called projecting: 75 minutes at RPE 7.5–9. The page contradicted itself. It asked for submaximal problems in a 4×4 style, and its how-to said to pick problems near the target grade ([deep-audit §4](../deep-audit.md)). Since [ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md), hard hangs come first that day.

Technique only reached the athlete as a list to pick from. Nothing said which drill to take, and the picker always opened on the first group ([deep-audit §6](../deep-audit.md)). [KG-A9](../knowledge-gaps-archive.md#kg-a9--no-techniqueskill-programming-p2-g1) had called a rotating drill proportionate, but the [drill spec](../specs/technique-drill-library-spec.md) left the choice to the athlete.

## Decision

**1. The bouldering Thursday of Base is a technique session:** about 8 problems below the limit, each one climbed twice, better the second time, at RPE 6–8. The max hangs still come first.

**2. The app sets one drill for two weeks.** The eight drills of the warm-up list take turns, one on footwork, then one on body positioning: silent feet, quiet hands, flagging, turn-and-reach, target practice, straight-arm traverse, downclimbing, edge pivoting. A plan of 12 weeks uses the first six, a longer one starts again from the top.

| Where | What it shows |
|---|---|
| Technique Thursday | The drill and what to focus on, on the card |
| Light Tuesday, and any day swapped for a light one | The picker opens on it |
| Warm-up on Thursday and Saturday | The picker opens on it |

- **Nothing is stored until a tap.** The athlete taps the drill they did, this one or another.
- **The light day stays optional**, and so does its drill.
- **The other eleven drills are never set** (reading, pacing, mental, and two on body position for easy routes). The warm-up list doesn't have them, and most need a route. They stay a choice for Tuesdays.

**Which Thursdays:** every bouldering one in Base. Those are the odd weeks of a hybrid plan, every week of a bouldering plan, and a no to "Belayer today?" ([ADR-0027](0027-lead-or-bouldering-by-belayer.md)). Route Thursdays are as before. A recovery week cuts the 8 problems to 4. They don't ramp, because only aerobic sessions do ([ADR-0009](0009-intra-phase-progression.md)).

## Where the content comes from

- **All numbers are app conventions, unvalidated:** 8 problems, two goes, RPE 6–8, two weeks for a drill, and the order of the drills. "Up to 8" keeps the climbing below the effort of the hangs before it.
- **The evidence for technique training is weak.** These studies were read as search summaries only. In 30 experienced climbers, technique explained 33% of performance and physical traits 38% ([PMC3661882](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC3661882/)). In 31 women, five weeks of technique bouldering showed only a trend ([PMC11230541](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11230541/)).
- The focus texts of the drills are the ones that were there.

## What it trades

- **Base has less hard bouldering.** The old session went up to RPE 9. So the step to Build's limit bouldering is bigger, most of all in a bouldering plan, where Saturday is easy too. If Build feels like a shock, take the first alternative below.
- **The drill is a turn, not a diagnosis.** Nothing in the app measures technique, so it can't tell which drill an athlete needs.

## Considered and rejected

- **Hard problems:** about 4 near the limit with full rest, drills optional. That clears up the page too, but it puts near-limit climbing right after hard hangs.
- **Only a better text.** Then no session is about technique, and drills stay a matter of chance.
- **A required drill on Tuesday**, the audit's idea. That day is light on purpose.

## Consequences

- **A Thursday whose projecting was logged keeps that page** (`wasProjecting`). Its result is in minutes, and the new field counts problems. A day that was only opened, or has only its hangs logged, gets the new session.
- The new session has its own id, `thu-technique-base`.
- The drill comes from the week of the plan (`drillOfWeek`) and is never stored as set. If the plan moves, the drills move with it.
- The warm-up list no longer says "focus footwork", because the drill below it says what to focus on.

Pinned by the `[IB-010]` and `[IB-022]` cases in `tests/cases/08-drills.js`.
