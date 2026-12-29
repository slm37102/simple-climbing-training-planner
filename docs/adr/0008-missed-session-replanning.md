# Missed-session detection: gap banner, whole-week extend lever, layoff decay

**Status:** Accepted — implemented 2026-07-08 (closes KG-A3/KG-D3). How an extension is stored changed on 2026-12-23, see the last addendum.

## Context

The app is pure calendar math: `Program.resolveDate` derives the prescribed session from the date alone, with no concept of whether previous sessions actually happened. KG-A3 named two concrete harms of this: (1) `Loads.resolveEffective` seeds today's suggested kg from the last logged actual for that exact session type with no decay for elapsed time — someone back from a 3-week illness gets a full-intensity suggestion, a classic pulley-injury trigger (G3); (2) a gap in Base just keeps ticking through the calendar as if nothing happened, so the taper can land on the original date despite less training actually occurring (G1/G2).

KG-A3's own resolution note names three rules: "miss ≤1 wk → resume; miss ≥2 wk in Base → extend Base/shift start; miss during Peak with a fixed comp date → decide which phase to sacrifice." This ADR encodes the first two mechanically and treats the third as a human decision (an informational banner + link to Profile), the same posture ADR-0007 took toward taper length — a lever the athlete pulls, not an algorithm that guesses for them.

## Decision

**Detect gaps from `plan.days` directly; offer a whole-week "extend" lever in `startDate` mode; decay stale load seeds; never shift anything silently.**

### Gap detection unit

A "missed session" is a main-slot day (Mon/Thu/Sat, mirroring `DOW_TO_SLOT`'s `mon-main`/`thu-main`/`sat-main`) strictly in the past with **no entry in `plan.days`**. Days are created lazily — no record exists until `Storage.setDay` is called — so "no entry" is a reliable, cheap test that needs no `actual`/`status` inspection.

### Anchor

`Replan.detectGap(plan, todayISO)` (`js/replan.js`) anchors on the **latest** of:
- the most recent logged main-slot day in `plan.days`,
- `Program.effectiveStart(settings)`,
- `plan.createdAt`,
- `settings.gapAcknowledgedThrough` (see below).

`gapDays = daysBetween(anchor, today)`.

Two failure modes this guards against, found in post-approval review before implementation:
- **Fresh-plan false positive:** in `compDate` mode, `effectiveStart` is routinely weeks in the past the moment a plan is created (the whole point of back-computing from a goal date). Without the `createdAt` floor, every new `compDate` plan would open with a false "major gap" banner. Anchoring on `createdAt` too means a brand-new plan is never flagged before the athlete has had a chance to log anything.
- **Re-offer loop:** extending the plan doesn't itself create a new logged main-slot day, so without an explicit acknowledgment the same gap would re-detect and re-offer another shift on every visit. `gapAcknowledgedThrough` is set by *both* banner actions (extend and "keep original schedule") and acts as a floor so an already-handled gap can't fire again until a new one opens up past that date.

### Thresholds

Named constants in `js/replan.js`:

| `gapDays` | Severity | Behavior |
|---|---|---|
| < 8 | — | Silent — the "≤1 wk" rule. No banner. |
| 8–13 | `soft` | Informational note only: loads below are already decayed; no schedule action offered. |
| ≥ 14 | `major` | The "≥2 wk" rule. `anchorMode === 'startDate'` → offer "Extend plan by N weeks." `anchorMode === 'compDate'` → informational only ("goal date is fixed... adjust in Profile") — this is KG-A3's "decide which phase to sacrifice" case, deliberately left as a human decision rather than an auto-compression algorithm. |

The extend action adds `shiftDays = floor(gapDays / 7) × 7` to `settings.scheduleShiftDays`, which `Program.effectiveStart` applies (then re-snaps to Monday) in `startDate` mode only. Whole weeks, rounded **down** — `shiftDays` must never exceed `gapDays`, because it shifts `effectiveStart` forward by that amount: if the shift ever exceeded the gap, the new start would land *after* today itself, and `Program.resolveDate` would resolve today as `outOfCycle` (negative `diffDays`). Flooring keeps today's post-shift offset in `[0, 6]` — always safely inside the cycle — while staying an exact multiple of 7 so the Monday re-snap in `effectiveStart` is a no-op (the shift the banner promises is the shift that's actually applied, with no silent second adjustment from the snap).

*Implementation note (2026-07-08):* the first implementation used `ceil`, reasoning (wrongly) that rounding up was the "conservative" direction. An adversarial review caught that this overshoots whenever the anchor is the raw, unlogged cycle start (the feature's central case — nothing has been logged yet) and `gapDays` isn't an exact multiple of 7 — six of every seven gap sizes. Repro: start Mon 2026-05-04, nothing logged, today Wed 2026-05-20 (`gapDays=16`) → old `shiftDays=21` → new `effectiveStart=2026-05-25` → today resolves `{outOfCycle: true, diffDays: -5}`, i.e. clicking "Extend plan" stranded the athlete on the "Outside cycle" screen for 5 days. Fixed to `floor` before shipping; a sweep regression test (`[ADR-0008] REGRESSION: ...`) now checks every `gapDays` from 14–30 that applying the offered shift always leaves today resolvable.

### Load decay

Separate from the plan-wide gap above: `Loads.layoffDecay(daysSincePrevious)` in `js/loads.js` scales the previous-actual seed for a specific exercise by how long it's been since *that session type* was last logged (via `findPrevSameSession` in `today.js`, not the gap anchor):

```
factor = 1.0                                     if daysSincePrevious ≤ 10
factor = max(0.85, 1 − 0.03 × (days − 10) / 7)    otherwise
```

Full credit inside a 10-day grace window (absorbs one skipped instance of a weekly session without penalty); −3%/week beyond that, floored at ×0.85 (~5 weeks off). Inserted into the chain between the previous-actual seed and `autoAdjust` — decay applies to the raw seed, before RPE auto-adjustment and the readiness multiplier — and appended to `reason[]` like every other step. Like the existing readiness multipliers (KG-C7), this is an **app convention**: the direction (decay after a layoff) is evidence-backed, the exact grace period/slope/floor are not independently cited and should be tuned from this athlete's own response over time.

### Explicitly rejected / out of scope

- **Automatic Base-extension or phase-compression.** The athlete always presses the button; nothing shifts without an explicit action.
- **Inferring "missed" from `status`/`actual` fields.** The existing `status: 'missed'` field (`log.js`) is a manual log annotation with no writer path found in current code and is unrelated to this detector — gap detection only asks "does a day record exist."
- **Reconciling missed *light*/*optional* sessions** (Tue/Sun). Only the three main days gate detection, matching the "3 sessions/week" core structure this app is built around.

## Considered options

- **Auto-decide which phase to sacrifice in `compDate` mode** (e.g., silently shrink Build) — rejected: KG-A3 flags this as a genuine coach judgment call with real trade-offs (goal readiness vs. injury risk vs. which quality to protect); automating it risks a confidently-wrong plan more than an honest "you're behind, here's the fixed date" note does.
- **Day-granularity shift instead of whole-week** — rejected: breaks the C1 Monday-alignment invariant that `weekIdx`/phase-pattern indexing depends on throughout `program.js`.
- **Decay keyed to the plan-wide gap instead of per-session-type recency** — rejected: a hangboard-heavy layoff shouldn't decay an unrelated exercise the athlete logged three days ago, and `findPrevSameSession` already tracks the right per-exercise recency.
- **`ceil(gapDays/7)` instead of `floor`** — tried first, rejected after adversarial review: rounding up can shift `effectiveStart` past today itself whenever the anchor is the raw cycle start and `gapDays` isn't an exact week multiple, putting the athlete out-of-cycle immediately after accepting the extend action (see the implementation note above). `floor` is the only rounding choice that's both a clean week multiple (no snap surprise) and never exceeds `gapDays` (never overshoots into the future).

## Consequences

- No `SCHEMA_VERSION` bump: `scheduleShiftDays` and `gapAcknowledgedThrough` are new `defaultSettings()` fields backfilled by `migrate()`'s existing shallow-merge, same pattern as `peakType` (ADR-0007).
- `js/replan.js` is a new module (registered in `sw.js`'s `SHELL`, `CACHE` bumped) and is a pure function of `(plan, todayISO)` — it reads `plan.days` directly rather than going through `Storage`, so it composes cleanly with `Program`'s existing pure-function style and is trivial to unit-test without a `Storage` singleton.
- The gap banner only evaluates when the Today tab is viewing the real current date, not while browsing history — browsing the past shouldn't nag about a gap that's already been resolved by whatever the athlete does today.

## Implementation checklist (completed 2026-07-08)

- `js/storage.js`: `scheduleShiftDays: 0`, `gapAcknowledgedThrough: null` added to `defaultSettings()`.
- `js/program.js`: `effectiveStart` applies `scheduleShiftDays` in `startDate` mode, re-snaps to Monday.
- `js/replan.js`: new module, `Replan.detectGap(plan, todayISO)`.
- `js/loads.js`: `Loads.layoffDecay(daysSincePrevious)`; `resolveEffective` takes `daysSincePrevious` and applies it to the seed step.
- `js/views/today.js`: gap banner (soft/major, extend/acknowledge actions) wired via `Replan.detectGap`; `daysSincePrevious` threaded into both `resolveEffective` call sites.
- `css/styles.css`: `.gap-note` / `.gap-note.major`.
- `sw.js`: `js/replan.js` added to `SHELL`; `CACHE` bumped.
- `tests/index.html`: `[ADR-0008]` cases for `detectGap` thresholds/anchor/shift rounding, `effectiveStart` shift + re-snap, and `layoffDecay` boundaries.

## Addendum (2026-12-23) — a mid-range start is cut too (IB-013)

The decay above only touched a load that was carried over from an earlier session. [ADR-0025](0025-cycle-start-strength-test.md) lets a newer max test set that load aside, which would also have set the protection aside. So a start in the middle of the range now takes the same decay, counted from the last time the lift was done in any form: sets in any session, or a test. If the plan's log does not reach back that far, nothing is cut. A load that is carried over still counts from its own session type, as decided here.

## Addendum (2026-12-23) — extending moves the weeks to come, not the ones already trained (IB-097)

"Resume where you left off" was right for the days ahead: the plan carried on with the next week. But the lever worked by moving the start of the whole plan, so it moved the past as well. With nine weeks trained and a three-week extension, 9 of the 27 logged days fell outside the cycle and another 16 opened as the session of a different week, with their results under the wrong exercises. The Cycle tab, the week and phase counts and the end-of-cycle card lost the weeks before the new start.

An extension now has a date. `settings.extensions` holds `{from, days}`: from that Monday on the plan runs `days` later, and everything before it stays as it was. The days ahead are the same as before this change, apart from the last point below. The Cycle tab shows the break as the weeks that were missed, and then the same week numbers again.

Three things follow from that:

- **With nothing trained yet, the whole plan still moves.** There is no history to keep, and the first two weeks of a plan nobody started are not missed training. This is `scheduleShiftDays`, as before.
- **A new start date is the date the plan starts on.** Starting a new cycle, or changing the start date in Profile, used to keep the old shift: after a two-week extension, a cycle set to start on 10 August started on the 24th. A new date now clears both fields.
- **An early volume cut stays with its week.** The Base ramp skips the week a cut was taken in ([ADR-0022](0022-forced-cut-on-a-ramped-week.md)). When the plan moved, that week was lost, and the ramp stepped up as if nothing had been cut. If the break came in that same week, the week runs again after it, and the second run counts as not cut.

An extension counts only if it begins inside the plan (2026-12-25: or on the Monday right after it, IB-281). It drops out when the plan is made shorter in Profile and ends before the break. The same goes for one left over from an earlier cycle, which a second device with an older version of the app can cause.

A session logged on the day of the tap stays the session it was logged as. The plan itself goes on from the week it is in after the extension.

A plan that was extended before this change keeps its moved start, because nothing in it says when it was extended. What was logged before that opens as it was logged again (`Program.resolveDay`, [ADR-0028](0028-plan-ends-on-the-comp.md)), but the Cycle tab and the week counts still start at the moved start. The next new start date clears it.

## Addendum (2026-12-23) — a day marked "Missed" is a missed session (IB-103)

The gap was counted from the last main day with any record. The rejected option above says that nothing writes `status: 'missed'`, but Today has a "Missed" button that does, and the Calendar shows its dot. So after three weeks off, marking one of the sessions made the offer to extend the plan disappear.

A main day marked "Missed" is now a missed session, for the gap and for the number in the banner, unless there are results or a note on it (2026-12-25: a note on an exercise. One on the session, like "ill", leaves it missed). Nothing else is inferred: a day with only a check-in still ends the gap, as before.

## Addendum (2026-12-24) — a session marked completed without numbers is no time off (IB-154)

The break was counted from the last session *with a load*. So one that was only marked completed read as a week off: after 13 kg and one such week, the next session said "first time back, 14 days since this session" and gave 11 kg. Whoever always logs that way got a little less every week.

Such a session now ends the break. It says nothing about the load, though, so the next one goes on from the last load that was logged, or from the middle of the range if there is none. The step still needs its numbers ([ADR-0023](0023-progression-step-of-total-load.md)): the same load comes again until some are logged.

The page now stores the load that it suggests with each exercise (`suggestedKg`). The next load is at most one step above it. That matters when the session showed less than usual: five weeks off after 12.5 kg give 11 kg on the first day back, then 13 and 14.5 (2026-12-25: 12.5 and 14.5, because the load from before the break comes first, IB-256), and the same goes for the loads under the ceiling of a finger-tweak return ([ADR-0017](0017-finger-tweak-return-state.md)). A max that was tested since then starts the loads anew ([ADR-0025](0025-cycle-start-strength-test.md)). One that was only typed in Profile lifts the limit where no load was logged in this phase, because then the load comes from the max alone. A logged load goes on, and so does the limit: whoever comes out of a finger-tweak return and then changes the max must not get the load from before it.

Some days say too little for that. They count as before, as if the day had only been opened:

- numbers on other exercises only, or a note on the exercise or the session: it may have been skipped;
- a day with a sore finger or elbow: the app advises to skip the hangs, and it holds the loads down, those of the pull-ups too ([ADR-0014](0014-monitoring-model.md));
- a Lighter day, whose load was meant for that day;
- an effort without its kilos (until IB-149: it counts for the numbers that the page showed now, [ADR-0023](0023-progression-step-of-total-load.md));
- a day from before this change, which has no `suggestedKg`.

Considered: taking the load that was shown for the last one. A Push then came on top of the last Push every week, a load that was low after a break stayed low, and a corrected max changed nothing.

## Addendum (2026-12-24) — what the days in the banner are counted from (IB-164, IB-166)

The time in the banner ran from the anchor, but the text always spoke of the last session. After "Keep original schedule" on day 23 of a break, day 33 read "10 days since your last main session", on the same page as loads that were lowered for 33 days.

- **The short note gives the real time** since the last main session, however often the banner was answered in between.
- **The offer to extend still counts from the last answer**, because the plan has gone on until then and that is the time it gives back. It now names the date if that wasn't the last session: "It's been 14 days since Mon · 29 Jun".
- **"Start New Cycle" counts as an answer too.** With a comp less than a cycle away, the new cycle began weeks ago. The app opened that first Monday, a day of the old cycle, and the next day it said "11 main sessions missed". It now opens today, and the gap is counted from there. That is the same floor as `createdAt` for a new plan.

## Addendum (2026-12-24) — what the note on a break may promise (IB-175)

The short note always said "easing back in; suggested loads below account for the time off". Within the ten days of grace nothing is cut, and a load that starts a new phase is even higher than the last one: after ten days off a Thursday said this above 11 kg, with 6.5 kg as the last load. And a check-in counted as "your last main session".

- **The note says that the loads account for the time off only if one on the page is lower for it.** `Loads.resolveForDay` compares the load with the same one without the break (`isEased`). Otherwise the note asks for it: "ease back in: start below the suggested loads".
- **The days count from the last main session that was done**: marked completed, or with a result. A check-in still ends a gap, as decided above, so after check-ins the short note can name more days than the gap has.
- **The offer to extend names the week the plan goes on in.** After "Keep original schedule" that is not the week the training stopped in, so "resume where you left off" was wrong.
- **With more than one plan the note says "in this plan"**, because each plan counts its own gap.

## Addendum (2026-12-25) — when the cut reaches its floor (IB-273)

"Floored at ×0.85 (~5 weeks off)" above counts the five weeks after the grace. The formula, which is right, reaches ×0.85 after 45 days without the session, about six and a half weeks. After five weeks the factor is ×0.89.

## Addendum (2026-12-25) — the week after the plan has the offer, too (IB-281)

The offer to extend ended with the plan's last day. Whoever came back from three weeks off on the Monday after it found "Cycle Complete!" and the retest, and no way to make up the weeks they had missed.

A gap of 14 days or more now has the same offer in the seven days in which the app also offers the retest ([ADR-0012](0012-benchmark-refresh-slots.md)). A plan with a comp date still has none, because its comp is over. The offer ends with the next session, and the retest is one on any weekday, once it has a result, also on the same day. A check-in is none, whatever the page of that day was. A shorter gap has no note there: that one is about easing back into the suggested loads, and the page has none.

Such an extension begins on the Monday after the last week, so all weeks keep their dates, the missed ones too. That is why an extension now also counts if it begins there. An older version of the app leaves it out and shows the plan as over.

## Addendum (2026-12-24) — time off costs steps, and the banner offers fewer sets (ADR-0031)

[ADR-0031](0031-time-off-in-steps-of-total-load.md) replaces the load decay above: the first day back gets the last load less one step of 2.5% of total load for every two weeks without the lift, four at most, whatever phase it is. From then on the loads rise one step a week at most, for as long as the break lasted. From 14 days on, the banner has a tick box for fewer sets in the first week back.

Marked completed without numbers, a session still is no time off, and the next load goes on from the last one that was logged. ADR-0031's limits take the place of the one step above the load that it showed, and they count that load like a logged one. With a sore finger the last logged load counts too, if it is lower. Only the hangs of a day with pain above 5, or "worse this morning", still read as time off without a result, because there the app says to skip them. The others count as done now: a day with a note, or with numbers on other exercises only, hangs with less pain than that, the pull-ups of a day with pain, hangs in a finger-tweak return also with pain, a Lighter day by ADR-0031's rule for it, and an effort without its kilos. Most notes say something else than "skipped", and four weeks of them would read as a month off. After one that was too hard there is no step up.
