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
| **Pain check-in** | Silbernagel model (the one RCT-backed rule in the sweep): 0–10 finger/elbow pain, <3 green / 3–5 amber (hold progression) / >5 **or worse next morning** red | Red → suggest skipping today's finger-loading exercises + point at the KG-A7 return-from-tweak path (since [ADR-0017](0017-finger-tweak-return-state.md), also offer to start a finger-tweak return); amber → hold the ADR-0009 progression. Both put off a start-of-cycle strength test ([ADR-0025](0025-cycle-start-strength-test.md)) |

**Rejected** (with the sweep's disqualifiers): **ACWR** (mathematically confounded per Lolli 2019 / Impellizzeri 2020, and collides with KG-A12's won't-fix), **sRPE/monotony/strain** (needs session duration the app doesn't log; duration is a poor climbing proxy), **HRV** (not collectable; weak evidence for resistance athletes), **sleep/RHR/bodyweight cuts** (blog-level numbers).

### Response posture

**Advisory flags with an explicit one-tap accept — nothing mutates without a tap** (the ADR-0008 gap-banner idiom). Display: a signals panel on the **Log tab** (KG-D6's home) plus a Today-tab banner while a flag is live.

### Storage

One schema bump covering: **benchmark history** (the retest save overwrote — the app's only climbing-validated longitudinal signal discards the data a trend needs; the sweep called this the most important feasibility fact), **daily readiness history** (until then used for one day and dropped), and a **pain field** (0–10 + "settled by morning?") distinct from the generic soreness item.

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

- **With amber or red pain, a phase starts no heavier than the last load of that lift**, whatever session that was in. The heaviest set of the latest day that has one counts, and a max test doesn't. After a break the lower of the two limits counts ([ADR-0031](0031-time-off-in-steps-of-total-load.md); until then the layoff cut came on top). A Lighter day counts with the kilos it had, or the next load would go up while it hurts. Only another Lighter day starts from what a normal one would have had, so that they don't add up. In a long cycle with two Build blocks the second one is a new phase, too. While the finger stays sore, the next sessions carry on from the last sore one, whatever a good Thursday in between was, and none gets more than the sore one before it.
- **Such days say nothing about the load of the phase**, so the first clear check-in (0–2, not worse this morning) starts it in the middle of the range, as if the phase had begun that day. Otherwise one sore Monday would have cost weeks of small steps. The next block of the same phase, like the Build of the next cycle, starts there as well when the last one only had such days. If the last such day came within one step of the start it counts like any other, because "no pain" must not cost kilos. A phase in which nothing was logged isn't seen, so the blocks before and after it count as one.
- **No check-in is no answer.** The finger counts as sore until a clear check-in, on any day, or a new max test. Until then a phase starts at the last load at most, without the extra of a Push, and goes up step by step, because missing data must not argue for more load. The page says what is missing. *(Since IB-186 it doesn't go up at all until then, and since IB-317 no max test ends it: see below.)*
- **A sore day that felt too hard does say something.** The next load is one step below it, with or without pain.
- A finger-tweak return is gone through and left step by step ([ADR-0017](0017-finger-tweak-return-state.md)), also when it was stopped by hand or nothing was hung during it. That goes by the last session of the same kind: a phase that starts after the return, and the first Thursday hangs after it, started in the middle of their range until [ADR-0031](0031-time-off-in-steps-of-total-load.md), point 3. And a recovery week keeps the load of its phase, because it cuts sets and not kilos.

## Addendum (2026-12-24) — what the last two warnings compare, and when (IB-132)

- **"No improvement" goes lift by lift.** Pain can spread a start-of-cycle test over two Mondays ([ADR-0025](0025-cycle-start-strength-test.md)). The second one was compared with the first, so a cycle that had begun far stronger got the warning. Results within the two weeks in which a test counts as fresh are one test now, and each lift is compared with its last result before that.
- **After the goal and before the start, the Log shows only the pain advice, like Today** ([ADR-0028](0028-plan-ends-on-the-comp.md)). It still offered to cut "this week's volume", and the cut landed in the first week of the next cycle.

## Addendum (2026-12-24) — what the warnings may ask for, and what the check-in asks (IB-158, IB-159, IB-161, IB-162, IB-163)

- **RPE drift is about now.** It took the last two Mondays with hangs, however long ago they were. So it came up on the first day back after three weeks off, and it set the last Monday of a taper against the first of the next cycle, with a max test in between. The two now have to be ten days apart at most, in the same phase and without a new max of that lift since, saved as a test or typed into Profile, and the latest ten days old at most. For that long a pause costs no load ([ADR-0008](0008-missed-session-replanning.md)).
- **Its advice is a max test, so it names the day: a Monday, when fresh.** The banner also shows on rest days. When the next Monday is in the taper, and as long as the finger or elbow counts as sore, it says "go lighter" instead, as it does in a finger-tweak return. A check-in without pain ends the soreness. *(A saved test did, too, until IB-317: see below.)*
- **The early cut is offered once.** The offer came back the day after it was accepted, and every tap stored seven more days, which reached into the week after. In a recovery or taper week a tap changed nothing but that next week. Now there is no offer while a cut runs, nor in a week that is cut anyway.
- **"Worse this morning" can be answered on a rest day.** It is red by itself, but the week's hardest hangs are on a Thursday and Friday's page had no pain question, except in a finger-tweak return. Every rest day has it now. It asks about "your last session", because on a Saturday "yesterday's session" was a rest day. And the advice speaks of hangs "until it settles", no longer of today's, because a rest day has none.
- **5 is the good end of sleep, soreness and fatigue.** The calculation has always read them that way, but the page didn't say so: a very sore athlete who tapped soreness 5 was offered more load. Each scale now names both of its ends, as the pain scale does.
- **Pain counts whichever plan it was entered in.** A finger-tweak return has always read every plan, "because it is the same finger", but the pain gates looked only at the plan in use. With pain 7 entered in one plan, a second one offered its strength test the same day, without a warning. Now a day has one pain row for all plans. A new answer is saved in the plan on the page, and it replaces the one of every other plan that has one for that day. Two answers can still differ, if an older version saved them or two devices that had not heard of each other. Then the sorer one counts, the number and the tick each for itself. Going by the date of each answer was built first, and a review broke it: an earlier 0 could win over a 7 once a day with a single date for all its entries had been merged ([ADR-0029](0029-sync-merges-before-it-writes.md)), and the same answer tapped again never reached the other device. A finger-tweak return reads the same row, so a correction in any plan corrects it there as well.

## Addendum (2026-12-25) — pain is asked about again the next day (IB-184)

The finger counts as sore until a clear check-in (2026-12-24, above), but the pages forgot it overnight. The day after a red check-in Today showed the hard hangs without a word about it, and after a red Sunday the retest Monday asked for a max hang.

- **As long as the last answer was amber or red, Today and the Log ask for today's.** The reminder names that answer and its day. The first answer of the day ends it, any number or the tick, but a box that is not ticked is no answer. A max hang that was saved since ends it as well. A pull-up test alone doesn't: it says nothing about a finger, and the loads of the hangs don't take it for an answer either. *(Since IB-317 no test ends it: see below.)*
- **It is a second form of the pain check-in signal, with a key of its own** (`pain-unanswered`). So "Got it" hides it for that day only, and never the advice on an answer.
- **It isn't shown** during a finger-tweak return, whose card asks already, nor on the goal day and outside the cycle. The seven days after the goal have it, because their retest is a max hang.
- **It changes no load and no session.** Whether a day without an answer is held like a sore one is IB-186, below.

## Addendum (2026-12-25) — a session without kilos counts, too (IB-205)

"No heavier than the last load" looked at logged kilos only. Whoever just marks the sessions as completed had none, so with pain on the first Monday of Build the page still went from 4.5 to 11 kg, beside "Nothing heavier or harder while it hurts". A session that was done without its kilos now counts with the load that its page showed. The last load that was logged still counts as well, each with the check-in of its own day, and the lower one is the limit, because nobody says how the session after it went. A Lighter day counts like any other, as it does when its kilos are logged (IB-129).

## Addendum (2026-12-25) — two details of the table (IB-240, IB-242)

- **The readiness trend needs data**: a full check-in on at least 4 of the last 7 days and 10 of the last 28. Below that there is no signal.
- **RPE drift compares an exercise with itself.** A Base Monday has repeaters and max hangs. The last one logged of each day was compared, so hard max hangs one week and hard repeaters the next counted as two Mondays above target, and repeaters that were too hard twice went unnoticed when the max hangs were on target.

## Addendum (2026-12-25) — what two of the banners ask for (IB-275, IB-276)

- **The early cut says that it covers the next seven days**, as decided above. "Cut this week's volume" was wrong on every Sunday: nothing of that week was left to cut.
- **It isn't offered on a Sunday before a recovery or taper week, or on the Saturday once its session is done.** Accepting it there changed nothing but the target of the finished session.
- **RPE drift names the lift and where its result goes.** "Micro-retest" is what the warm-up calls a max hang ([ADR-0012](0012-benchmark-refresh-slots.md)), so a pull-up that was too hard sent the athlete to the wrong test. The warning ends when the new max of that lift is in Profile.

## Addendum (2026-12-25) — what one tap decided can be undone (IB-287)

Accepting the early cut takes one tap, and so do both answers to a break ([ADR-0008](0008-missed-session-replanning.md)) and to a low check-in ([ADR-0015](0015-readiness-gating-climbing-sessions.md)). The banner was gone after it: nothing said what had happened, and no page could take it back.

Now a line in its place says what was decided, with "Undo" beside it. It stays until something is logged in the plan, or until the same is changed anywhere else. A longer plan and a cut hold for the other days of that week, too, so undoing them later would change sessions under their results. The answer to the offer of a light day also loses its line with a better check-in, which has no such offer. If something is logged already, there is no "Undo", and a short message says what was decided. The line is not stored, so it goes when the app is closed. Dismissing advice has no "Undo": the advice is back the next day. A finger-tweak return has its own way to end ([ADR-0017](0017-finger-tweak-return-state.md)).

## Addendum (2026-12-25) — after pain nothing goes up until a check-in without it (IB-186)

Decided by the athlete on 2026-12-28, on a recommendation.

The advice on a sore day is "Nothing heavier or harder while it hurts", but in two ways a load still went up:

- **Without an answer.** After pain the finger counts as sore until a check-in without it, and since IB-121 no new phase starts before that. Within a phase the loads went on rising all the same. With pain 4 on a Thursday of Build and no answer after it, the hangs went from 11 to 13 kg on the next Monday, for an athlete of 70 kg with a max of +20.
- **After an easy session.** The ×1.05 for a low effort still counted on a sore day: 17 kg after 16.

Now a day without an answer reads like a day with pain, everywhere. **Until a check-in without pain (0–2, not worse this morning), no load goes up:** no step, no Push and no ×1.05. This holds for the hangs and the pull-ups, because the question is about finger and elbow. A load that was too hard still goes down.

- **One tap ends it**, on any day, rest days included. The page says what is missing: "Why … kg?" always names the hold, and Today reminds of the question.
- **After up to two weeks the loads come back in one step,** because the first answer without pain starts a waiting phase as if it had begun that day (IB-121). After a longer time they come back step by step ([ADR-0031](0031-time-off-in-steps-of-total-load.md)): with pain in week 2 of 12, no answer after it and a 0 on the first Monday of Peak, the hangs of the same athlete go from 4.5 to 6.5 kg, and not to 15.
- **A session done without its kilos counts with the load it showed.** Otherwise the Monday after a Lighter one that was only marked completed would go back up to the load before it.
- **It doesn't run out by itself.** A date can't say that a finger is fine. Whoever never answers gets no heavier loads, which costs progress and no more. A Lighter day still lowers them.
- **A max test waits for that answer, too** ([ADR-0025](0025-cycle-start-strength-test.md), IB-196), and so does the extra volume of the later Base weeks ([ADR-0009](0009-intra-phase-progression.md), IB-203).
- **Days ahead show the held loads, too**, because they follow from the last session. The tests and the volume of those days stay as planned, since there is still time for an answer.
- **The pain counts from every plan, the loads only from the plan in use.** The first loads of a second plan come from the max and its phase. That was so before.
- **For pain only, this departs from [ADR-0019](0019-hold-weeks-clamp-readiness-push.md)**, which keeps the ×1.05 on a hold because it leads back to the load of the plan. In a recovery or taper week that is right, and it stays so there. With pain the plan's load is not the target.

That rising loads don't suit a finger that may still be sore is the safe reading, not a finding (KG-C7 posture).

Pinned by the `[IB-186]` cases in `tests/cases/17-deepening-refactors.js`.

## Addendum (2026-12-25) — with red pain the advice names the pull-ups for an elbow (IB-187)

Decided by the athlete on 2026-12-28, on a recommendation.

The question asks for pain in a finger or an elbow, but the red advice named only the exercises that load the fingers. Someone with a sore elbow could follow it to the letter and still do the heavy pull-ups below it. The advice now ends with "If it is your elbow, skip the pull-ups too." It stays advice: nothing is taken off the page, and the app doesn't ask which of the two it is, because the answer would change nothing but this sentence.

## Addendum (2026-12-28) — a max test is no answer (IB-317)

Until now a max that was saved on a test page ended the soreness as well: a max hang for the hangs, the tests and the reminder, a max pull-up for the pull-ups. So the page could disagree with itself. With pain on a Sunday and only the max hang tested on the Monday after it, the pull-ups were held from then on, and nothing on Today asked for the answer.

**Only a check-in without pain ends it now**, for the loads, the tests, the volume, the warm-up, the advice on effort and the reminder alike. Nothing is lost by that: since IB-196 a max test waits for that answer itself. A log can still have one without it: from before then, or if the pain was entered only after the test, or the answer taken back. There Today asks once more, and one tap ends it.

Pinned by the `[IB-317]` case in `tests/cases/14-limiter-benchmark-refresh.js`.

## Addendum (2026-12-24) — the hardest climbs at each test (IB-044)

Built on a recommendation. It goes live only with the athlete's yes.

The goal is a grade, but the app never stored one that was climbed. "No improvement" went by the hang and the pull-up alone. The retest that ends Base asked for the "max boulder grade today" and had no field for it.

- **Every test page ends with a card "Hardest climbs":** the grade of the hardest boulder and of the hardest route since the last test. That is the first Monday, the retest that ends Base and the one after the goal ([ADR-0012](0012-benchmark-refresh-slots.md)), so up to three times a cycle. The card comes last, because results are matched to exercises by position, and one logged with the version from before must keep its place.
- **Nothing is required.** The test saves without the climbs, and they save without the test, at any time. They set no loads. Entering them is no training, so it doesn't hold the page the way a result does.
- **The retest that ends Base keeps "Max boulder grade today", its hour of hard boulders.** The hour has to be visible without a tap, and so does the note that pain has switched it off. The climbs can still be entered then. If nothing is logged yet, pain makes that day a light Monday, which has no such card ([ADR-0025](0025-cycle-start-strength-test.md)).
- **Only the grade is asked, not how many goes it took.** Goes on two different problems differ by more than any progress does, and they would be recalled months later.
- **Harder is a harder grade,** as a boulder or on a route. It has to beat everything entered up to the older of the two tests, so getting an old grade back is no progress.
- **Climbs entered in the first two weeks after a test belong to it,** like a lift that is tested then. Otherwise the best climb of a cycle would look like progress since, only because it was entered two days after the test. From the 14th day on they are new, because in a short cycle the next test comes exactly then.
- **The climbs only take the warning away.** Two flat tests are no plateau for who climbed harder since the older one. If the climbs were entered and are not harder, the warning says so. It follows at once when one is entered, changed or taken back. The same grade twice raises no warning by itself: a new grade can take many months, so most of those would be false alarms.
- **The Log lists them** under Charts. Its feed shows them with the day they were entered on, by the date, because a day stored by the version from before has no such card. A date with nothing but climbs has no entry in the feed: the list under Charts has them.
- **They are kept by the date of the test, each in a field of its own:** `globalBenchmarks['climbs/2026-05-04/boulder'] = 'V6'`, or `null` once it was taken back. They are not in the history of the tests. That has one date for the whole list ([ADR-0029](0029-sync-merges-before-it-writes.md)), so a device with an old copy could undo a correction.
- **They don't share one field either,** because the other device can still run the version from before, and that one merges the benchmarks field by field. It was tried with all climbs in one field. A new bodyweight saved on that device took the climbs of the last test away, and then the two devices uploaded for ever.

Known limit: a climb can only be corrected on the page of its test. If the start of the plan moves, that page is gone.
