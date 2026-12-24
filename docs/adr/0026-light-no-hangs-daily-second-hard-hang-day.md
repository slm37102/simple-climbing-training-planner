# Light no-hangs every day, and a second hard fingerboard day in Base and Build

**Status:** Implemented 2026-12-23 in [PR #97](https://github.com/slm37102/simple-climbing-training-planner/pull/97). Decided by the athlete that day, without a grill: light no-hang repeaters every day as a warm-up (7 s on / 3 s off, low intensity), and hard fingerboard days twice a week in Base and Build, once a week in Peak and Taper. The details below were settled while building it. Graduated from IB-009; adjudicates KG-B28.

## Context

The plan had one fingerboard session a week, on Monday, in every phase. The philosophy calls half-crimp strength the best single predictor of climbing grade, and the protocols the plan borrows are written for two sessions a week. [ADR-0005](0005-base-build-hangboard-protocols.md) held a second one back as the first thing to try if the retests stalled, and by then a whole cycle is gone ([`deep-audit.md`](../deep-audit.md) §4).

## Decision

1. **Light no-hangs every day.** 3 sets of 6 × 7 s on / 3 s off, 1 minute between sets: feet on the floor, big edge, open hand, 20–30% effort. Never tiring, and stop if it hurts. It is a warm-up step on every training day and a line on the Wednesday and Friday recovery list, with nothing to log except the tick. The day before the goal stays a full rest day ([ADR-0007](0007-taper-hold-intensity-peaktype.md)).

2. **Thursday opens with max hangs in Base and Build**, then the usual climbing. 10 s on 20 mm, 2 sets of 3, 3 minutes' rest, RPE 8–9, in the same band as that phase's Monday (percent of total load, [ADR-0013](0013-total-load-intensity-convention.md)):

   | Phase | Monday, unchanged | Thursday |
   |---|---|---|
   | Base | 7/3 repeaters, then max hangs 2 × 3 at 80–85% | **max hangs 2 × 3 at 80–85%** |
   | Build | max hangs 2 × 4 at 87–92% | **max hangs 2 × 3 at 87–92%** |
   | Peak | 7-53, 3–4 × 3 at 92–96% | none |
   | Taper | near-max touch, 1 × 2–3 at 90–94% | none |

3. **Thursday, because it is already a climbing day.** It adds no extra day on the fingers, and it is 72 hours after Monday. The corpus caps the week at four climbing and finger-training days, and the optional Sunday already makes four.

4. **These hangs keep their own loads.** Loads normally carry on from the same place in the same session. Hybrid Base alternates two Thursday sessions, so each comes back after two weeks, which would read as a break and cut the load ([ADR-0008](0008-missed-session-replanning.md); no longer since [ADR-0031](0031-time-off-in-steps-of-total-load.md), which counts the lift in any session). So the last load is found by the exercise's name instead. The name differs from Monday's and between the phases, so Monday and Thursday never feed each other, and Build starts from the middle of its own band.

5. **Recovery weeks cut them like everything else**, to one set of 3 with the load held. That includes the retest week, where Monday's max test is the other hard finger day.

6. **They are off during a finger-tweak return** ([ADR-0017](0017-finger-tweak-return-state.md)). Monday's hangs stay, open-hand and capped. The light no-hangs stay too.

7. **A Thursday logged without them keeps the list it was logged with.** Results are stored by position, so a new first line would move every one of them down. A Thursday marked completed counts as logged even without numbers. That week's Saturday follows the old Thursday.

8. **Two readouts compare like with like.** The RPE-drift warning ([ADR-0014](0014-monitoring-model.md)) compares the latest hangs with the last ones on the same weekday. The Log chart draws one point a week, the heaviest hang.

## What it does to a sport-focus Saturday

The hangs top out at RPE 9, so Thursday now counts as a near-maximal day whatever it climbs, and the finger-density guard ([ADR-0016](0016-weekly-finger-density-guard.md)) sees it. In a **sport-focus Build** that makes Saturday's 4×4 the third such day of the week, and the guard cuts it **from 3 sets to 1**. The rule aims at about 40%; rounding down makes it two thirds. Hybrid and boulder focus stay as they are, because limit bouldering already counted.

This is the guard doing its job, but it takes power-endurance from the one focus that trains only for routes. If any part of this decision needs revisiting first, it is this one.

## Evidence, and what is convention

Line numbers are in [`verified-findings.md`](../research/verified-findings.md).

**Supported:**

- Hard fingerboard training on two days a week is the usual dose (877, 1097) and also the limit (666, 917).
- About six minutes of low-to-moderate finger loading "almost daily", as rest-day prehab or before climbing (Hörst, 1143–1153). It is safe that often because it doesn't tire the fingers (1203). The four-day cap above comes from the same site, so it is read here as a cap on hard training.
- 7 s on / 3 s off, three sets, open hand, 20–30% effort is the first stage of a published pulley rehab plan (Hooper's Beta, 1155–1161). An open hand barely loads the A2 pulley (1167).
- In healthy climbers, light finger loading built strength about as well as max hangs, and the two added up (Gilmore et al. 2024, PMID 39560837).

**This app's convention, unvalidated** (the KG-C7 posture):

- The exact light routine. It merges the two published ones: Hooper's is 3 × 7 with 3 minutes' rest, three times a week; Hörst's is 10 s on / 5 s off on large to medium holds.
- 2 × 3 on Thursday. Six hangs is the low end of the 6–8 a max-hang session aims for (663).
- Hanging before climbing, and the shorter climbing warm-up after it. The corpus says nothing about the order; the usual reasoning is that the heaviest work goes first, on fresh fingers.

**Against it:**

- [ADR-0001](0001-soften-peak-phase-for-intermediate-athlete.md) softened Peak because Sjöman et al. 2023 linked regular high-intensity fingerboard training to injury in climbers with under six years of experience at 7a+. That is this athlete's group, and this decision gives them more of it: hard hangs go from 6 to 12 a week in Base and from 8 to 14 in Build. Peak has 9 to 12.
- One source says to keep fingerboard work to one or two days a week "and never back-to-back with climbing" (`deep-research-report.md` line 85). The first half holds. Thursday breaks the second.
- The audit that raised this asked for a light second stimulus, because a second max-hang day adds tendon load to a three-day week.

What holds the risk down: 1–2 seconds left on every hang, 72 hours between the two days, half the hangs in recovery weeks, the density guard, and a red pain check-in that offers the finger-tweak return, which takes the second day away.

## Rules this bends

- **"Do not stack max stimuli in one session"** ([ADR-0001](0001-soften-peak-phase-for-intermediate-athlete.md)) was about 7-53 plus campus in Peak. That still never happens: Thursday campus is Peak only, and Peak Thursdays have no hangs. But Build Thursdays now put max hangs in front of limit bouldering.
- **"Each session trains a single system"** ([ADR-0006](0006-power-endurance-two-band-model.md)). Thursday now trains max strength first, then its own system. The tag on the session still names the climbing.

## Considered and rejected

- **Only the light daily loading**, as the audit suggested. The athlete chose both.
- **A second Monday** (repeaters in Base, 2 × 4 in Build). Too much for a session with climbing after it, and repeaters tire the forearms before it starts.
- **A day of its own, Tuesday or Friday.** That is a fifth finger day, 24 hours from a hard one.
- **Saturday.** It is 48 hours from the hard days on both sides, and ADR-0016 already takes volume from it.
- **Exempting the 4×4 from the guard.** That leaves three hard finger days at full volume, which is what the guard exists to stop.

## Consequences

- The light no-hangs take about five minutes. Thursday takes about 20 minutes longer in Base and Build.
- A cycle that is already running gets the hangs from its next Base or Build Thursday that isn't logged yet.
- A retest week now holds a weighted exercise. The "hold in a retest week" that the second [ADR-0009](0009-intra-phase-progression.md) addendum called unreachable is now used, and tested end to end.
- The lever ADR-0005 kept in reserve is spent. If the retests still stall, two hard days is the limit, so the next thing to change is the protocol.
- To take the second day out of a phase, delete that phase from `THURSDAY_HANGS` in `js/program.js`. The density guard follows by itself.

## Addendum (2026-12-24) — The hang build-up shows kilos, and ends closer to the first hard hang (IB-012)

Before the hard hangs the warm-up has three steps of 5-second hangs, at "40%, 60% and 80% load". It didn't say of what. They are shares of the max, so of bodyweight and added kilos together, like every load range ([ADR-0013](0013-total-load-intensity-convention.md)). For 70 kg with a max of +20 kg, 80% is +2 kg. The first hard hang was then 9 kg heavier in Build, 13 in Peak and 18 on a test.

- **Each line gives the added kilos beside its share of the max**, rounded down to 0.5 kg. Without a bodyweight or a max hang only the share is left, "bodyweight included" as before (IB-160).
- **One more 5-second hang comes halfway** if the first hard hang is more than 5 kg heavier than the last line: 6.5 kg before 11, 8.5 before 15, 11 before a test at 20. In Base the jump is smaller, so nothing is added. The first hard hang is the suggested load of the day's first weighted hang. Before a max-hang test, the short one in the warm-up included, it is the saved max. A test that is off doesn't count.
- **Nothing in the build-up is heavier than that hang.** An assisted load on a Lighter day, or a load that came down after hangs that were too hard, can be under 80% of the max. The line that gets there goes no further, and is the last one: "2 hangs @ 17.5 kg added" on a Lighter day where 80% is 18. During a finger-tweak return this keeps the build-up under the ceiling too, because the hang itself is.

The steps, the 5 kg and "halfway" are this app's convention, unvalidated. The evidence is weak and was read as search summaries only: a [US trainers' body](https://www.acefitness.org/fitness-certifications/ace-answers/exam-preparation-blog/2894/understanding-1-rm-and-predicted-1-rm-assessments/) puts 85–90% last before a max attempt, a 90% set brought [14 lifters](https://peerj.com/articles/17347) no gain, and a [climbing review](https://pmc.ncbi.nlm.nih.gov/articles/PMC10756908/) found no link between warm-ups and overuse injuries. It costs one hang of 5 seconds on every hard hang day of Build, Peak and Taper. A hang day from before this shows the new line without a tick.
