# A cycle opens with a strength test, and the newest test sets the loads

**Status:** Implemented 2026-12-23 in [PR #99](https://github.com/slm37102/simple-climbing-training-planner/pull/99). Decided by the athlete that day, without a grill: a strength test (such as max hang and max pull-up) at the start of each cycle, to set its loads. Graduated from IB-013; adjudicates KG-B27.

## Context

Every hang and weighted pull-up is prescribed as a share of a max ([ADR-0013](0013-total-load-intensity-convention.md)). Nothing measured the max a cycle started from. In the first cycle it was a number typed into the wizard. Later it was the last test, usually weeks old.

A new max did not change much either. A load carries on from the last session of the same kind, so a new cycle opened at 85% of last cycle's load, whatever the max said by then. This is a 70 kg athlete with a full cycle logged at maxes of +22 kg (hang) and +32 kg (pull-up), who starts the next cycle stronger or weaker and still tests the same at the end of Base:

| New max (hang / pull-up) | Lift | Range for that max | Before | After |
|---|---|---|---|---|
| Stronger: +25 / +36 kg | Base max hangs | 6 to 11 kg | 4 kg | 8.5 kg |
| | Base pull-ups | 9.5 to 17 kg | 7.5 kg | 13.5 kg |
| | Build max hangs | 12.5 to 17.5 kg | 12 kg | 15 kg |
| Weaker: +14 / +24 kg | Base max hangs | −3 to 1.5 kg | 4 kg | −0.5 kg |
| | Base pull-ups | 0.5 to 7 kg | 7.5 kg | 4 kg |
| | Build max hangs | 3 to 7.5 kg | **12 kg** | 5.5 kg |

A stronger athlete started below the range. A weaker one started above it: 12 kg in Build is 98% of a +14 kg max, for two sets of four hangs. So a test alone would have fixed nothing. Its result also has to win.

## Decision

**1. Week 1's Monday measures both maxes.** They are the first two tests of the retest that ends Base: the heaviest 10-second hang on the 20 mm edge, and the one-rep-max weighted pull-up. They replace that day's hangs and pull-ups. The core and S&C work stays. There is no boulder-grade test, because it sets no load. (Since 2026-12-24 the page does ask what was climbed: [ADR-0014](0014-monitoring-model.md), addendum on the hardest climbs.)

**2. One test between two cycles, not two.** A lift tested in the 14 days before the first Monday is still fresh.

- Both fresh: a normal Monday, from those numbers. Missing it does not bring a test in week 2.
- Only the hang fresh, which is what the retest after a goal ([ADR-0012](0012-benchmark-refresh-slots.md)) leaves behind: the usual hangs, and a pull-up test in place of the pull-ups.
- Only the pull-up fresh: both are tested. This is rare. It takes a retest during a finger-tweak return, which has no hang test.

**3. A test that did not happen moves to the second Monday, once.** That covers a missed Monday, one swapped for a light day, one with a sore finger or elbow, one where only the core and S&C work got done (2026-12-25: until the day is marked as completed, which counts as tested), and a plan worked back from a comp date whose first Monday is already gone. It stops there. Otherwise someone who trains but doesn't log would be asked for a max test every week.

**4. Some first Mondays have no test.**

- While a finger-tweak return runs ([ADR-0017](0017-finger-tweak-return-state.md)), the first Monday is the usual capped one.
- With an amber or red pain check-in that day, or "worse this morning", it is the usual Monday too, and the page says why. Amber means "don't advance load" ([ADR-0014](0014-monitoring-model.md)), and a max test is the opposite of that.
- If the retest that ends Base is due the very next Monday, that is the test. Since the retest of 8-week trip and project cycles moved to week 5 ([ADR-0024](0024-eight-week-trip-recovery-week.md)), this only stops a test that would have moved to week 2 of a cycle with a three-week Base.

**5. The newest test sets the loads.** When a lift has been tested since the last session of that kind, the load of that session is set aside, and the next one starts in the middle of the range for the new max. This holds for every saved test, so from the second cycle on the retest at the end of Base does it too. Sets logged on the day of the test stand. Thursday's hangs ([ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md)) follow the newest test too, three days after it.

**6. A start in the middle of the range takes the cut for time off too** (as the limit in [ADR-0031](0031-time-off-in-steps-of-total-load.md), point 2, since 2026-12-24). Until now only a load that was carried over did ([ADR-0008](0008-missed-session-replanning.md)). Without this, a test followed by three weeks off would have led straight back to full loads. The days are counted from the last time the lift was done in any form: sets in any session, or a test. A note alone is not enough, because it may say "skipped". If the plan's log does not reach back that far, nothing is cut, as before.

**7. After a break, the test stops earlier.** It can follow weeks off that the app never saw. So the text says: after 10 or more days without the lift, keep a few seconds or a rep in reserve (RPE 8.5, not the usual 9.5 cap). A max that reads a little low only makes the first loads lighter. The page also asks for a bodyweight check, because every load depends on it.

**8. The history knows which tests open a cycle.** The "no improvement" signal ([ADR-0014](0014-monitoring-model.md)) compares a start test with the last start test, and any other test with the last other one. Otherwise two flat tests six weeks apart would have read as two flat cycles. Tests saved on one day become one entry.

The 14 days and the RPE 8.5 are app conventions, not validated numbers (KG-C7 posture). The test itself is on firm ground: max finger strength on a fixed edge of 20–23 mm is consistently a reliable measurement (median ICC 0.85–0.99 in 12 of 15 studies, [verified findings](../research/verified-findings.md)).

## What it trades

- **One Base hangboard session per cycle becomes a test.** The default 12-week Base has four hangboard Mondays instead of five.
- **One more day of maximal finger load.** A Base Monday already counted as near-maximal for the finger-density guard ([ADR-0016](0016-weekly-finger-density-guard.md)), so no week gets a third hard finger day.
- **Cycles with a three-week Base test twice in three weeks**: 8-week comp, and 9-week trip and project. The second result says little about progress. It is still there because it closes the block and carries the boulder test.
- **Small gains between tests are dropped.** After a test the load restarts mid-range, even if the athlete had worked up to the top of the old range.

## Considered and rejected

- **Ask for current grade or training age, and scale the amount of work** (the audit's proposal, [deep-audit §5](../deep-audit.md)). The athlete chose to measure instead. Sets, reps and sessions stay the same for every level. Only the loads follow the test.
- **Always test, even right after the retest that follows a goal.** That is two maximal days within two weeks to learn one number.
- **Keep last cycle's load and move it to the nearest edge of the new range.** That is backwards: a stronger athlete would start at the bottom of the range, a weaker one at the top.
- **Test before the cycle starts.** Nothing is scheduled on those days, so nothing would ask for it.

## Consequences

- **A plan's shape is worked out from its settings, not stored.** A plan in its first two weeks when this ships shows the test if its first Monday has nothing logged. A day with something logged keeps the session it was logged as.
- **Results count once "Save as Benchmark" is tapped.** A max that is logged but not saved sets nothing. A max typed into Profile moves the ranges, as before, but it is not a dated test: it neither skips the start test nor sets an old load aside.
- Accepting a gap offer ([ADR-0008](0008-missed-session-replanning.md)) that moves the start of the plan makes a new first Monday. It tests again, unless the last test is under two weeks old.
- A retest after a goal that skipped its pull-up, which is optional there, leaves only the hang fresh. The next cycle then asks for the pull-up.

Pinned by the `[IB-013]` cases, mainly in `tests/cases/04-program-core.js`, `14-limiter-benchmark-refresh.js`, `15-monitoring.js` and `17-deepening-refactors.js`.

## Addendum (2026-12-23) — the retest later in the cycle waits for pain and rest days too (IB-092)

Section 4 kept a sore athlete away from the start test only. The four other places that ask for a max now follow the same rule.

- **The retest week's Monday.** With an amber or red pain check-in, or "worse this morning", it is the usual Monday of a recovery week: about 40% less volume, loads held. The page says why.
- **The short hang test in the warm-up of the Monday that opens Build** ([ADR-0012](0012-benchmark-refresh-slots.md)) is left out on such a day.
- **The advice after two sessions in a row that were too hard** ([ADR-0014](0014-monitoring-model.md)) asks for a micro-retest. On such a day it says to go lighter instead.
- **The retest in the week after the goal** ([ADR-0012](0012-benchmark-refresh-slots.md)) has a pain check-in on its page now. With pain, both tests are off for that day.

**Pain that comes after something was logged.** The page has to stay then, because results belong to the exercises they were logged on. So the max tests without a result go off, each in its place, until the check-in is corrected. One with a result stays, and so do the tests of a day that was already marked as completed. A test that was off when the day was completed was not done, whatever the check-in says later. On the Monday that opens a cycle, whatever wasn't tested is asked for a week later, lift by lift. If only the hang is missing, the pull-up test stays on that page, but it is optional. The same now holds for a first Monday with only the pull-up fresh, where section 2 asked for both.

**Pain from the test itself, logged before its result** (IB-140, 2026-12-24), takes the fields away. The note then says how to get them back: clear the check-in, enter the result, log the pain again. Without that a finished start test would come round again a week later, on the same finger. The note says it only where it works. A Monday that got something logged after the pain stays the usual Monday, so no test comes back there. During a finger-tweak return the pull-up test comes back and the hang test doesn't.

"Swap for a light day" now works on the retest Monday as well. It was offered there after a poor check-in, but tapping it changed nothing. On every day, the swap follows the check-in until something is logged. After that the day stays what it was logged as, the light day or the planned session. The other two swaps that can come after an entry do the same. A Peak Thursday keeps the 30/30s or 60/60s its reps were logged on. A finger-tweak return switches off only what has no result yet.

Unlike the start test, a retest that was skipped does not move to the next Monday, because the next block starts then. The saved maxes stay in use. If the hang max is over four weeks old by then, the first Build Monday's warm-up asks for it, as ADR-0012 already has it for a retest week that was skipped. In an 8-week trip or project cycle the retest is in the first Peak week ([ADR-0024](0024-eight-week-trip-recovery-week.md)), so no Build Monday follows and nothing asks again before the retest after the goal. The usual Monday there is a Peak Monday, which holds its loads like any other day with pain. (Since 2026-12-24 it is the light Base Monday: see the last addendum.)

## Addendum (2026-12-24) — the retest that ends Base can follow a break too (IB-125)

Section 7 asked for a margin on the start test only. The retest that ends Base can just as well be the first session after two weeks off, so its hang and pull-up carry the same text now, and so does the short hang test on the first Build Monday. The one after the goal doesn't, because the taper and the goal come right before it.

## Addendum (2026-12-25) — a cycle that starts on the day of a retest (IB-259)

The retest after a goal and the first Monday of the next cycle can be the same day. What was logged on the retest page keeps its place then, so that Monday stays a test page. Two things were wrong with it.

- **The max hang came again** although it had been tested days before: saved on Saturday, the pull-up on Monday, and the next cycle started right after it. The hang is off now, as it was on the retest page ([ADR-0012](0012-benchmark-refresh-slots.md), IB-199), and the note says "pull-ups only". This holds for every Monday that has to stay a test page: a max hang from the two weeks before the cycle is not repeated, as in section 2. Its card gives the date, because two weeks have two Mondays. A hang with a result on that Monday keeps its field.
- **A page with both tests off counted as a test page** once there was a note on it, and asked for both. They were off because both had been tested, or because of pain. Such a Monday is an ordinary one now. After pain, the test comes a week later.

## Addendum (2026-12-25) — so can the one after the goal (IB-280)

The addendum of 2026-12-24 left out the retest after the goal, "because the taper and the goal come right before it". That is so only if the plan was trained to its end. After three weeks off, the first hang was a full max, and nothing on the page said to hold back.

Its two tests now carry the same text, but from two weeks without the lift on. The last hangs of a full taper are up to 13 days back in that week (up to 16 with a comp from Monday to Wednesday), and after a taper a max is meant to be a max ([ADR-0012](0012-benchmark-refresh-slots.md)). The card no longer calls it "a fresh, tapered measurement" either, because the app can't know that.

## Addendum (2026-12-25) — a retest week right after the retest of the last goal (IB-282)

Section 2 leaves out a lift that was tested in the two weeks before the cycle. But with the next comp less than a cycle away, a new cycle began weeks ago, and the athlete can step right into the week of its retest. The max hang from Wednesday's retest was then asked for again on Monday, five days later.

A retest now leaves out a lift that was tested less than two weeks before. If that goes for both, the Monday is the usual one of a recovery week, as when the retest was done the Monday before ([ADR-0028](0028-plan-ends-on-the-comp.md)). Two weeks to the day don't count here, because that is how far apart the first test and the retest of an 8-week comp plan are.

## Addendum (2026-12-25) — a test of the same day, and a Monday of the cycle before (IB-295, IB-296)

- **Tested that day in another plan.** Section 2 counts results up to the day before, so that saving one does not change the page under it. But with two plans the retest after the goal can be done on the page of the old plan, and the new one opened on the same Monday. It asked for both maxes again, and saving them there took the place of the first results. A lift that was tested on the day itself, and never had a result on this page, is now no longer due. The day is what it is without that test: the page of the other test, or with both done the usual Monday. The hangs are off after a hang test, and the pull-ups after a pull-up test, whatever session the new plan has on that day (the `tested-today-guard` pass). The rest of it is still to do, and what has a result already stays. A page on which only a check-in was saved holds no test. The retest after a goal and the one at the end of Base go by the same rule.
- **Where a wrong result is corrected.** "Open that day" led to a page without a field when the day is in another plan, or is a rest day of the new cycle. There the card now says to change the max in Profile.
- **A start inside the cycle before.** Week 2 takes over a test that week 1 did not get, and an ordinary Monday with either lift done counted as a week 1 that was over. With "Start New Cycle" on the last Sunday the new cycle starts on the Monday before it, and that is a taper day of the old cycle. The week a session was logged in tells the two apart now. A test counts in whatever week it was done.

## Addendum (2026-12-25) — after pain a max test waits for an answer (IB-196)

Built on a recommendation, together with IB-186 ([ADR-0014](0014-monitoring-model.md)). It goes live only with the athlete's yes.

The rule above goes by the check-in of the day itself. With pain on Sunday and nothing entered on Monday, the page asked for a max hang, the heaviest load of the cycle, on a finger that was sore the day before.

Now a day without an answer counts as sore if the last check-in was with pain, as it does for the loads. **Until there is one without pain (0–2, not worse this morning), no page asks for a max test:** not on the Monday that opens a cycle or ends Base, not in the week after the goal, not in the warm-up of the first Build Monday. The page then says what it is waiting for, and one tap brings the test back at once.

- **A max hang saved since the pain counts as an answer.** Someone who could hang their max has tested the finger. A pull-up says nothing about it.
- **Looking ahead, the plan counts.** Next Monday's test stays in the Cycle tab, because the question can still be answered by then.
- **A test put off on the first Monday comes a week later**, as with pain logged on the day, also when a clear answer comes on a later day. Only pain entered on that Monday and then changed to none there is gone, and the reason with it. A finger-tweak return that ran on that Monday stays a reason of its own (§4).

Pinned by the `[IB-196]` cases in `tests/cases/04-program-core.js` and `14-limiter-benchmark-refresh.js`.

## Addendum (2026-12-24) — pain gives the light Base Monday in every plan (IB-131)

The first addendum gave a sore athlete "the usual Monday of a recovery week" instead of the retest. Every plan has its retest at the end of Base, so that is a light Monday, except in an 8-week trip or project plan. There the retest week is in Peak ([ADR-0024](0024-eight-week-trip-recovery-week.md)), and its usual Monday goes close to the limit: 7-second hangs at effort 9 to 9.5 and pull-up doubles. A finger too sore for a max test should not do those either.

**With pain, the Monday of a retest week is the Base Monday, whatever phase the week is in.** For an athlete of 70 kg with maxes of +20 kg (hang) and +30 kg (pull-up):

| Week 5 of an 8-week trip, pain 4 | Before | After |
|---|---|---|
| Hangs | 1 × 3 at 13 kg, effort 9 to 9.5 | 1 × 3 at 4.5 kg, effort 8 to 9, and one set per grip at bodyweight |
| Pull-ups | 3 × 2 at 18.5 kg | 3 × 5 at 8.5 kg |

Those are the middle of Base's ranges, because Base was over ([ADR-0031](0031-time-off-in-steps-of-total-load.md)).

- **The week after, without pain, the hangs go up from there,** by three and a half steps at most: to 11 kg after the 4.5 above. The pull-ups are back at 19 kg. Without the sore Monday, Peak starts at 15 and 19 kg.
- **Without pain nothing changes.** A retest that was done the Monday before ([ADR-0028](0028-plan-ends-on-the-comp.md)) is still followed by a Peak Monday at recovery volume.
- **Hangs that were done keep their page**, light or not. With only something else logged, like the pull-ups, a sore finger still gets the light hangs, and a page that was light stays light.

What it gives up is one short set of Peak hangs on a day with pain. That light hangs suit a sore finger better than hard ones is an app convention, unvalidated (KG-C7 posture). Above pain 5 the page suggests skipping them.

Pinned by the `[IB-131]` cases in `tests/cases/04-program-core.js` and `14-limiter-benchmark-refresh.js`.
