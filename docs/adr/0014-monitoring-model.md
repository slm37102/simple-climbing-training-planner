# Monitoring model: four exception-catcher signals, advisory + one-tap responses

**Status:** Implemented — decided 2026-07-16 ([wayfinder ticket #26](https://github.com/slm37102/simple-climbing-training-planner/issues/26), grounded in the [monitoring-signals evidence sweep](../research/monitoring-signals-evidence.md), ticket #25); shipped 2026-07-17 via [issue #52](https://github.com/slm37102/simple-climbing-training-planner/issues/52). Adjudicates KG-A4.

## Context

The app logs readiness and RPE and retests once per Base block, but nothing watches trends — no overreach flag, no plateau detection, no pain check-in distinct from generic soreness (KG-A4, P1, "the highest-value unfinished feature for G3" per the coach review). The evidence sweep's headline: the in-repo corpus has no trend thresholds, and the public sport-science thresholds are either unvalidated in climbers, practitioner convention, or actively contested — so every rule here beyond "deviation from your own baseline" is an **app convention, labelled unvalidated** (KG-C7 posture). Framing adopted from the sweep: these signals are the **reactive exception-catchers on top of the already-implemented proactive system** (3:1 deloads, taper, readiness multiplier, layoff decay) — not a training-load model (KG-A12 stays won't-fix).

## Decision

### The four signals (and the four rejections)

| Signal | Rule (app convention unless noted) | Response (advisory + one-tap accept) |
|---|---|---|
| **Readiness trend** | 7-day avg of the daily readiness score ≥0.5 pt (1–5 scale) below the athlete's 28-day rolling baseline | Banner suggesting an early volume cut; accepting applies a deload-style cut (existing `applyDeloadVolume` mechanism) to the coming week's sessions |
| **RPE drift at constant load** | 2 consecutive load-matched `hangboard`/`pullup` sessions with avg RPE above the target range at non-increased kg | Flag + suggest confirming via the ADR-0012 micro-retest (the literature treats drift as nonspecific — confirm with a performance test before acting) |
| **Retest trajectory** | 2 consecutive retests with no improvement → plateau flag (since [ADR-0025](0025-cycle-start-strength-test.md), start-of-cycle tests are compared with each other, and other retests with each other) | Pointer to the end-of-cycle review checklist's stimulus-rotation questions — a between-cycles conversation, not a mid-week mutation |
| **Pain check-in** | Silbernagel model (the one RCT-backed rule in the sweep): 0–10 finger/elbow pain, ≤3 green / 3–5 amber (hold progression) / >5 **or worse next morning** red | Red → suggest skipping today's finger-loading exercises + point at the KG-A7 return-from-tweak path (since [ADR-0017](0017-finger-tweak-return-state.md), also offer to start a finger-tweak return); amber → hold the ADR-0009 progression. Both put off a start-of-cycle strength test ([ADR-0025](0025-cycle-start-strength-test.md)) |

**Rejected** (with the sweep's disqualifiers): **ACWR** (mathematically confounded per Lolli 2019 / Impellizzeri 2020, and collides with KG-A12's won't-fix), **sRPE/monotony/strain** (needs session duration the app doesn't log; duration is a poor climbing proxy), **HRV** (not collectable; weak evidence for resistance athletes), **sleep/RHR/bodyweight cuts** (blog-level numbers).

### Response posture

**Advisory flags with an explicit one-tap accept — nothing mutates without a tap** (the ADR-0008 gap-banner idiom). Display: a signals panel on the **Log tab** (KG-D6's home) plus a Today-tab banner while a flag is live.

### Storage

One schema bump covering: **benchmark history** (the retest save currently overwrites — the app's only climbing-validated longitudinal signal discards the data a trend needs; the sweep called this the most important feasibility fact), **daily readiness history** (today it feeds a single-day multiplier and is dropped), and a **pain field** (0–10 + "settled by morning?") distinct from the generic soreness item.

## Considered and rejected

- **Auto-modulation on high-confidence flags** — breaks the plan-adapts-with-consent posture (ADR-0007/0008 precedent: judgment calls stay with the athlete).
- **Advisory-only without actions** — leaves the loop open; the one-tap lever closes it at zero autonomy cost.
- **A UI prototype pass** — declined by the owner; flags reuse the existing banner/note idioms and the pain input is one pill row.
- **Adding session duration** to unlock sRPE — data-entry burden every session for a contested downstream payoff.

## Consequences

- KG-A4 closes when the signals ship (KG-D6). The readiness-gating decision (KG-A14, ticket #30) can now be made against a concrete monitoring backdrop.
- Schema bump + `sw.js` cache bump per convention; readiness/pain history syncs through the existing Firestore path.
- All four thresholds are tuning candidates once the athlete's own history accumulates — that self-tuning was KG-C7's stated endgame for the autoregulation constants.

## Addendum (2026-12-23) — red pain holds the progression too (IB-086)

The table above gives amber pain a hold and red pain the advice to skip the session. The code took that literally, so on a red day the load beside the warning still stepped up, while an amber day held it. [ADR-0023](0023-progression-step-of-total-load.md) made that step four times bigger, so red now holds it as well. The advice to skip stands.

## Addendum (2026-12-23) — RPE drift compares the same weekday (IB-009)

Base and Build weeks now hold two hang sessions, each with its own load ([ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md)). The last two of any day would set Thursday's hangs against Monday's, which says nothing about drift. The signal therefore compares the latest one with the one before it on the same weekday, and names the day in its message. With one session a week it fires exactly as before.

## Addendum (2026-12-24) — pain on the first day of a new phase (IB-121)

"Hold today's progression" held only the weekly step. A new phase has its own sessions, and they start in the middle of their own range. So a sore finger on the first Monday of Build went from 5 kg to 14.5 kg while the page said that the load was held.

- **With amber or red pain, a phase starts no heavier than the last load of that lift**, whatever session that was in. The heaviest set of the latest day that has one counts, and a max test doesn't. After a break the layoff cut ([ADR-0008](0008-missed-session-replanning.md)) comes on top. In a long cycle with two Build blocks the second one is a new phase, too. While the finger stays sore, the next sessions carry on from the last sore one, whatever a good Thursday in between was, and none gets more than the sore one before it.
- **Such days say nothing about the load of the phase**, so the first clear check-in (0–2, not worse this morning) starts it in the middle of the range, as if the phase had begun that day. Otherwise one sore Monday would have cost weeks of small steps. The next block of the same phase, like the Build of the next cycle, starts there as well when the last one only had such days. If the last such day came within one step of the start it counts like any other, because "no pain" must not cost kilos. A phase in which nothing was logged isn't seen, so the blocks before and after it count as one.
- **No check-in is no answer.** The finger counts as sore until a clear check-in, on any day, or a new max test. Until then a phase starts at the last load at most, without the extra of a Push, and goes up step by step, because missing data must not argue for more load. The page says what is missing.
- **A sore day that felt too hard does say something.** The next load is one step below it, with or without pain.
- A finger-tweak return is gone through and left step by step ([ADR-0017](0017-finger-tweak-return-state.md)), also when it was stopped by hand or nothing was hung during it. That goes by the last session of the same kind: a phase that starts after the return, and the first Thursday hangs after it, started in the middle of their range until [ADR-0031](0031-time-off-in-steps-of-total-load.md), point 5. And a recovery week keeps the load of its phase, because it cuts sets and not kilos.

## Addendum (2026-12-24) — what the last two warnings compare, and when (IB-132)

- **"No improvement" goes lift by lift.** Pain can spread a start-of-cycle test over two Mondays ([ADR-0025](0025-cycle-start-strength-test.md)). The second one was compared with the first, so a cycle that had begun far stronger got the warning. Results within the two weeks in which a test counts as fresh are one test now, and each lift is compared with its last result before that.
- **After the goal and before the start, the Log shows only the pain advice, like Today** ([ADR-0028](0028-plan-ends-on-the-comp.md)). It still offered to cut "this week's volume", and the cut landed in the first week of the next cycle.

## Addendum (2026-12-24) — the hardest climbs at each test (IB-044)

Built on a recommendation. It goes live only with the athlete's yes.

The goal is a grade, but the app never stored one that was climbed. "No improvement" went by the hang and the pull-up alone. The retest that ends Base asked for the "max boulder grade today" and had no field for it.

- **Every test page has a card "Hardest climbs":** the hardest boulder and the hardest route since the last test, and how many goes each took. That is the first Monday, the retest that ends Base and the one after the goal ([ADR-0012](0012-benchmark-refresh-slots.md)), so up to three times a cycle.
- **Nothing is required.** The test saves without the climbs, and they save without the test, at any time. They set no loads. Entering them is no training, so it doesn't hold the page the way a result does.
- **On the retest that ends Base the card takes the place of "Max boulder grade today".** The hour of hard boulders is its first line. Pain makes that day the usual Monday, which has no such card ([ADR-0025](0025-cycle-start-strength-test.md)). If a result is already on the page, only the hour goes, and what was climbed before can still be entered. A test that was logged before this keeps its old page.
- **Harder is a harder grade, or the same grade in fewer goes.** It has to beat everything entered up to the older of the two tests, so getting an old grade back is no progress. Without the goes of both, the same grade counts as the same.
- **The climbs only take the warning away.** Two flat tests are no plateau for who climbed harder since the older one. If the climbs were entered and are not harder, the warning says so. The same grade twice raises no warning by itself: a new grade can take many months, so most of those would be false alarms.
- **The Log lists them** under Charts and with the test in the feed.
- **They are kept by the date of the test**, in `globalBenchmarks.climbs` and not in the history of the tests. That history has one date for the whole list ([ADR-0029](0029-sync-merges-before-it-writes.md)), so a device with an old copy could undo a correction. Here every climb has its own date. A grade and its goes are one entry, because goes say nothing about another grade.

Known limit: a climb can only be corrected on the page of its test. If the start of the plan moves, that page is gone.
