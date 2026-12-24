# A week that hits its targets adds 2.5% of total load, up to the top of the range

**Status:** Implemented 2026-12-23 in [PR #95](https://github.com/slm37102/simple-climbing-training-planner/pull/95). Graduated from IB-086 ([issue #85](https://github.com/slm37102/simple-climbing-training-planner/issues/85)); adjudicates KG-B25. **Not grilled:** the athlete asked for the step to be fixed, and the choices below were made while building it. They are the athlete's to confirm or change in the PR.

## Context

[ADR-0009](0009-intra-phase-progression.md) gives a week that hit every target a +2.5% step. The code took the 2.5% from the *added* kilos. [ADR-0013](0013-total-load-intensity-convention.md) then moved the load ranges to total load (bodyweight plus added kilos), because that is what the fingers hold, and left the step behind. Measured with the shipped code at 70 kg bodyweight, effort on target and every set done:

| Last hang | Next hang | Real change |
|---|---|---|
| 0 kg | 0 kg | none |
| 5 kg | 5 kg | none |
| 12 kg | 12.5 kg | +0.6% (+0.4% before rounding) |
| 20 kg | 20.5 kg | +0.6% |
| 30 kg | 30.5 kg | +0.5% |

Below 10 kg the step was under a quarter of a kilo, so rounding to 0.5 kg removed it: 52 on-target weeks from 6.5 kg ended at 6.5 kg. The weaker the fingers, the slower they progressed.

ADR-0009 chose 2.5% as the bottom of the verified "+2.5–10% once all targets are hit" band, for two reasons. One was that percentages of added kilos already squeezed the room above a load (KG-B11). ADR-0013 ended that convention, so the reason is gone. The other was that fingers progress on tendon time. That still stands, and it is why the step stays at the bottom of the band.

## Decision

**1. A step is 2.5% of bodyweight plus added kilos** (`LOAD_STEP` in `js/loads.js`). At 70 kg bodyweight, 12 kg becomes 14 kg. The number does not move. Its unit does, to the one the ranges already use, so [ADR-0020](0020-autoregulation-magnitudes-are-permanent-conventions.md)'s permanent constants stay permanent.

A step is now bigger than any other lever at ordinary loads, and on its own it overshoots (see the middle columns below). The other points contain it.

**2. Steps stop at the top of the phase's range**, until the next phase or a max test moves the range. A load already above the range is kept, not pulled down. The old step rarely got that far. With a real one, only the logged effort would stop the climb, which fails for anyone who logs every session as "on target".

**3. A week that felt too hard takes a whole step back.** ×0.95 of the added kilos is 0.6 kg at 12 kg and rounds to nothing at 5 kg, so one step too many would take weeks to undo. ×0.95 still applies where it is the bigger cut (more than about 23 kg of assistance at 70 kg bodyweight). This makes a protective lever stronger, on recovery weeks too, so it is an explicit exception to ADR-0020.

**4. An easy week earns the step too.** Its ×1.05 of the added kilos is worth less than a step, and easy must not gain less than on target. Above the range the ×1.05 still applies, as before.

**5. A week at the very top of the effort target repeats the load.** A step costs most of an RPE point, so from the top it lands above the target, is taken back, and comes round again two weeks later. In Peak the effort Today fills in (9.5) is the top of its target, so a Peak week confirmed as shown repeats its load.

**6. The step is held after more than 10 days away from a session, and on a Lighter day.** It is about as big as those two cuts and would cancel them: 12 kg after two months off would come back as 12 kg instead of 10. After a break, the next steps lead back to the load from before it first, and only then past it (until 2026-12-24; [ADR-0031](0031-time-off-in-steps-of-total-load.md), points 1 and 2, has replaced both the cuts and this way back).

**7. A Push check-in does not stack on a step.** The cap stays at +5% of the added kilos, or the step where that is more.

Deload, taper, retest and amber-pain weeks hold the step as before, and the finger-tweak ceiling still has the last word.

### Three gaps the old step hid

At half a kilo these hardly showed. At two kilos they matter, so they are fixed here:

- **Red finger pain did not hold the step; amber did.** A 7/10 finger was offered the heavier load. Now any pain signal holds it.
- **An accepted early volume cut did not hold it either**, although [ADR-0022](0022-forced-cut-on-a-ramped-week.md) makes that week a recovery week.
- **A Monday that was opened but not logged wiped the last load.** A check-in or a "missed" mark counted as the last session, so the next one restarted mid-range: 9 kg that had felt too hard came back as 11. Days without a logged load are now skipped.

## What it does

At 70 kg bodyweight and a +20 kg max hang, so a Build range of 8.5–13 kg:

| Last session | Before | 2.5% of total alone | Built |
|---|---|---|---|
| 9 kg, on target | 9 | 11 | **11** |
| 12 kg, on target | 12.5 | 14 | **13**, the top |
| 13 kg, on target | 13.5 | 15 | **13** |
| 9 kg, too easy | 9.5 | 9.5 | **11** |
| 9 kg, at the top of the effort target | 9 | 11 | **9** |
| 12 kg, too hard | 11.5 | 11.5 | **10** |
| 12 kg, a set missed | 12 | 12 | **12** |
| 12 kg, Lighter today | 10.5 | 12 | **10** |
| 12 kg, two weeks ago | 12 | 14 | **12** |
| 12 kg, 60 days ago | 10.5 | 12 | **10** |
| 9 kg, Push today | 9.5 | 11.5 | **11** |

**Within a phase that is one or two steps and then flat, not 2.5% every week.** The phases carry the rest of the climb. A whole 12-week cycle, every session done and confirmed as Today fills it in, with the max left at +20 kg:

| Hang, kg | Base, weeks 1–5 | Build, weeks 7–9 | Peak | Taper |
|---|---|---|---|---|
| Before | 4.5, 4.5, 4.5, 4.5, 4.5 | 11, 11.5, 12 | 15, 15.5 | 13 |
| Built | 4.5, 6.5, 6.5, 6.5, 6.5 | 11, 13, 13 | 15, 15 | 13 |

A made-up climber then ran the real program and load code for four 12-week cycles, 400 times. This is a model, not evidence. It assumes strength grows 0.25% a week and effort rises one RPE point for every 3% more load, with some random error.

| Hangs | Before | 2.5% of total alone | Built |
|---|---|---|---|
| Sessions that felt too hard | 0.5% | 20.6% | 3.8% |
| Sessions that felt too easy | 73% | 30% | 47% |
| Average added load | 8.6 kg | 12.7 kg | 11.1 kg |
| Furthest above the range | never | 5.2 points | 0.2 points |
| The same, logging every session as on target | never | 8.3 points | 0.2 points |
| The same on a 20-week plan | never | 18.2 points | 0.2 points |
| Sessions with failed hangs when the saved max is 6% too high | 72% | 73% | 40% |

Old and new code also ran side by side on 31.5 million inputs. Nothing changed for first sessions, missed sets, unlogged effort or held weeks, and no too-hard week got a heavier load than before.

## Considered and rejected

- **Recalibrate the added-kilo constant** (option 2 in the issue). 2.5% of total is ×1.17 at 12 kg and ×1.38 at 5 kg, and no multiplier works at 0 kg.
- **Keep the small step and say so** (option 3). Most loads under 10 kg would still never move between max tests, which is the flat stimulus ADR-0009 set out to fix.
- **Change the unit and nothing else** (option 1 as written). See the middle columns.
- **A smaller step, such as 1.25%.** It is below the verified band, and a newly invented number.
- **Pull loads above the range down to its top.** The range rests on a max that may be out of date, and the [total-load spec](../specs/total-load-bands-spec.md) leaves such loads alone on purpose.
- **Hold the step on the second session after a break as well.** Tried first. From the second cycle on, every phase starts months after its last session of that type, so it also cost each phase a week and 1.2 kg of average load. Stopping at the load from before the break protects the same way without that.
- **Stop a Push at the top of the range too.** A Push there still adds 5% of the added kilos, as before: half a kilo at 6.5 kg.
- **Move every lever to total load.** ADR-0021 rejected this and still holds: ×0.85 of 82 kg is −0.3 kg added, on one Lighter day.

## Consequences

- This replaces ADR-0009 §1's ×1.025, and lets a step through §2's +5% cap. ADR-0020 §2 names that cap as what contains the upward levers. For the step, points 2, 3, 5 and 6 do that now.
- A hang goes from the bottom of the Build range to its top in three on-target weeks. From there only the next phase or a max test raises it, so an out-of-date max costs more than it did. The app already asks for a test at the end of Base, on the first Build Monday if the last one is over four weeks old, and after the goal date ([ADR-0012](0012-benchmark-refresh-slots.md)). A week that is still easy at the top of the range now says the saved max may be out of date.
- A Lighter day costs one week, not four: 10 kg is back at 12 kg after one on-target session.
- During a finger-tweak return the load now follows the ceiling up instead of stalling under it ([ADR-0017](0017-finger-tweak-return-state.md) build note).
- From the second cycle on, a phase's first Monday comes months after the last session of that type. The layoff cut already applied there, and the step is now held too, for that one week.
- The step needs effort, sets and reps logged, as before. Today shows the planned sets and reps in grey until they are tapped, and grey numbers are not stored, so that week repeats its load. With a real step at stake this costs more than it used to. Settled by the addendum below.
- **Settled by [ADR-0031](0031-time-off-in-steps-of-total-load.md) (2026-12-24):** the cuts for a break and a Lighter day work on added kilos, so near bodyweight they hardly lighten anything. At 5 kg both take off 0.5 kg, 0.7% of what is held, and at 0 kg nothing. ADR-0021 had left that to this decision; it is now IB-090.

Pinned by the `[IB-086]` cases in `tests/cases/11-loads-taper.js` and, end to end through Today, in `tests/cases/07-progression-templates.js`.

## Addendum (2026-12-25) — what is missing for a step is named (IB-181)

The step needs the sets and an RPE, and nothing said so. Whoever logged kilos without them got the same load week after week, and "Why 6 kg?" only said "prev 6kg × auto-adj 1.000 (RPE —)". It now adds "you logged no RPE last time. Log it to step up", or "no sets", or both. The sets are easy to miss: their field shows the planned number in grey, and only what was tapped is stored.

That line stands only where it is true. `Loads.resolveForDay` works out the day a second time with the missing part on target, and says it if that gives more kilos. So it is missing where something else holds the load (pain, a recovery or taper week, a Lighter day, the first day back), where a set or a rep was missed, at the top of the range, and at the cap of a finger-tweak return. It is also missing after a check-in with pain that has had no answer since: no text may ask a sore finger for more, and since IB-186 the step is held then, too ([ADR-0014](0014-monitoring-model.md)). No load changed.

Pinned by the `[IB-181]` cases in `tests/cases/17-deepening-refactors.js` and, on Today, in `tests/cases/07-progression-templates.js`.

## Addendum (2026-12-25) — a session with fewer sets is named, too (IB-201)

The first week after a recovery week repeats its load, because the step goes by today's sets and the week before had fewer ([ADR-0009](0009-intra-phase-progression.md)). Nothing said so. "Why 5.5 kg?" now adds "last time had 1 of today's 2 sets. Do them all to step up", and the same for reps. Whatever was not logged is named as well, because the step needs all of it: "…, and you logged no RPE. Do them all and log the RPE to step up". The rules are those of the line above: only where all of them on target would mean more kilos today. A session that was too easy goes up without them, so it says nothing there, except on a light load, where 5% of the added kilos rounds to nothing. No load changed.

## Addendum (2026-12-25) — the way back can take more than one step (IB-256), and a Push is no way around it (IB-257)

*[ADR-0031](0031-time-off-in-steps-of-total-load.md) has other steps for the way back, so the kilos below are from before it. What is said about a Push still holds.*

Point 6 leads back to the load from before a break first, and only then past it. The app kept to that on the second session only. Where the way back took longer, a later step went past the old load before any session had repeated it: weighted pull-ups at 42.5 kg, four weeks off, then 39, 41.5 and 44.5 kg. The same happened where the first day back had a set missing, was at the very top of its effort target, or was followed by a recovery week. Now the steps stop at the old load until a session has repeated it, however long that takes: 39, 41.5, 42.5 and then 45.5 kg. After two breaks, the load from before the second one comes first, then the one from before the first. The page shows half kilos, so 42 kg repeats a 42.2 that was typed in.

On the way there the +5% for an easy session and a Push stop at the old load as well. The step was held for that reason, and either of them went past it: 42 kg on the second day back, and then 44.

A session that was only marked completed counts here with the load that its page showed ([ADR-0008](0008-missed-session-replanning.md)). Five weeks off after 12.5 kg now give 11, 12.5 and 14.5 kg. Before, the second of those days gave 13.

A Push check-in took back the cut of a short break: 20.5 kg, two weeks off, and then 21 kg, under a line that said "progression held". On the first day back it is now held like the step, for the same reason. The line under the check-in reads "Normal (no Push: first time in over 10 days)".

Both were found by a second program that was written from these documents alone. With the two rules above it gets the same load as the app in all 51,640 cases without pain that it compared.

Pinned by the `[IB-256]` and `[IB-257]` cases in `tests/cases/11-loads-taper.js` and `tests/cases/16-readiness-gating.js`.

## Addendum (2026-12-24) — An effort score also counts for the grey numbers beside it (IB-149)

Somebody who does exactly what Today shows, and only taps the effort, had logged too little. Without kilos the whole entry was skipped. Simulated for 70 kg bodyweight and a max of +20 kg: an effort of 9.5 at 11 kg gave 11 kg again on every Monday of Build, where typed kilos give 9 and then 7. An effort on target never earned a step.

**An effort now stands for the grey kilos, sets and reps beside it too**, on every exercise with a load. The day stores what the page showed (`suggestedKg`, `prescribedSets`, `prescribedReps`). `doneAs` in `js/exercise-inputs.js` fills in what was not typed, for the loads, the drift signal, the Log with its charts, and the Cycle tab. On the page the numbers turn from grey to white, so it shows that they count.

- **A typed number comes first.** Only the others are taken as shown.
- **The entry itself stays as it was typed.** Taking the effort back undoes all of it.
- **What counts is the load at the moment of the effort.** A check-in after it changes nothing. After a check-in that suggests rest the page has no load. There it is the lighter one that comes with the first entry.
- **"Completed" without an effort is no effort.** The next week repeats its load, as before, and "Why … kg?" asks for the numbers (IB-181). It has nothing to ask for once there is an effort.
- **Days from before this change** already have the suggested kilos, without the sets and reps. So an old effort beside grey kilos counts from now on, too: a 10 in week 7 brings the hangs of week 8 to 9 kg instead of 11.

**Known limit.** Somebody who did less than the page shows, and only logs the effort, gets a step too early. The effort of the next session corrects it.

Considered and not picked: storing the grey numbers as if they had been typed. Taking back a mis-tap would then mean emptying four fields.
