# An 8-week trip or project cycle recovers and retests in week 5, not week 2

**Status:** Implemented 2026-12-23 in [PR #96](https://github.com/slm37102/simple-climbing-training-planner/pull/96). Decided by the athlete that day, without a grill: move the first deload to week 5, so the cycle gets two hard Base weeks instead of one. Graduated from IB-002; adjudicates KG-B26.

## Context

The last week of every Base block is a recovery week that also retests ([ADR-0002](0002-configurable-cycle-length.md), [ADR-0004](0004-deload-cadence-3-to-1.md)). A trip or project cycle tapers for two weeks ([ADR-0007](0007-taper-hold-intensity-peaktype.md)), so at 8 weeks, the shortest length, Base and Build share four weeks and get two each. The retest took one of the two Base weeks:

| Week | 1 | 2 | 3 | 4 | 5 | 6 | 7–8 |
|---|---|---|---|---|---|---|---|
| Before | Base | Base, **recovery + retest** | Build | Build | Peak | Peak | Taper |
| After | Base | Base | Build | Build | Peak, **recovery + retest** | Peak | Taper |

That left one hard Base week, followed by a recovery week and a test that had one week of training to measure. ADR-0002 set the 8-week floor because less would not leave "enough Base to drive meaningful capacity adaptation". One week doesn't either.

## Decision

**When Base is only two weeks long, the recovery and retest week waits until Build is done.** That is week 5, the first Peak week. Only 8-week trip and project cycles have a two-week Base, so no other plan changes. An 8-week comp cycle tapers for one week, so it has a three-week Base and already gets two hard weeks.

In week 5:

- **Monday is the retest**, the same session as at the end of any Base block. Its results set the loads of the last Peak week and the taper. With finger or elbow pain it is the light Base Monday that every other plan gives there ([ADR-0025](0025-cycle-start-strength-test.md), addendum of 2026-12-24).
- **Thursday and Saturday are the usual Peak sessions at recovery volume**, intensity held. Saturday is no shorter than before, because the finger-density guard ([ADR-0016](0016-weekly-finger-density-guard.md)) already cut Peak Saturdays by the same amount.
- **No load steps up**, as in any retest week.

## What it trades

- **One full Peak week for one hard Base week.** There are five hard weeks before and after. The full Peak week that stays is week 6, right before the taper.
- **Four hard weeks in a row, now weeks 1–4** (they were weeks 3–6). That is still the outer edge of Hörst's "every 3–4 weeks" bound, but the recovery now comes before the Peak instead of the taper having to provide it.
- **Weeks 2–4 run on the max you started with**, which used to be retested in week 2. Since [ADR-0025](0025-cycle-start-strength-test.md), week 1's Monday measures it. If that test did not happen and the max is over four weeks old, the warm-up on the first Build Monday, week 3, asks for a quick max-hang test ([ADR-0012](0012-benchmark-refresh-slots.md)).

## Considered and rejected

- **Make week 5 a third Build week.** That leaves one week of Peak, and ADR-0002 fixes Peak at two.
- **Taper for one week and give the other to Base.** ADR-0007 gives trips two weeks on purpose.
- **No recovery week at all.** Six hard weeks in a row breaks Hörst's bound.
- **Make 9 weeks the shortest trip cycle.** It has two hard Base weeks already, but it doesn't help someone who leaves in eight.
- **Move the recovery week of an 8-week comp cycle too.** It has its two hard Base weeks, and three would cost it a Build week.

## Consequences

- **A plan's shape is worked out from its settings, not stored.** An 8-week trip or project plan that is already running changes shape when this ships. Logged days keep what was logged.
- The retest no longer always closes Base, and a deload can fall in Peak. ADR-0002 and ADR-0004 carry a note.
- Two hard weeks is still a short Base. A third needs a 10-week trip cycle.

Pinned by the `[IB-002]` cases in `tests/cases/04-program-core.js` and `tests/cases/14-limiter-benchmark-refresh.js`.
