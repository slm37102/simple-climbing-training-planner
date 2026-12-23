# The readiness-trend forced cut is a deload week: it scales the authored template, and the Base ramp does not count it

**Status:** Implemented — decided 2026-08-26 via `/grill-queue` ([issue #84](https://github.com/slm37102/simple-climbing-training-planner/issues/84)); built 2026-12-23. Graduated from IB-085; adjudicates KG-B24. Where the text below gives a cut ARC session as 18 min, the app gives 20: see the [addendum](#addendum-2026-12-23--built-with-one-correction).

## Context

[ADR-0014](0014-monitoring-model.md) gives the athlete one volume lever they trigger themselves. When the 7-day readiness average falls ≥0.5 pt below the 28-day baseline, a banner offers an early volume cut, and accepting "applies a **deload-style cut** (existing `applyDeloadVolume` mechanism) to the coming week's sessions."

[ADR-0009](0009-intra-phase-progression.md) separately ramps aerobic Base volume by `×(1 + 0.10 × (hardWeekPos − 1))`, capped `×1.30`.

The prescription pipeline states a contract for how these compose (`js/program.js:1049-1051`):

> The ramp runs before the volume cuts (mutually exclusive by guard — `hardPhasePos` returns null on deload/retest weeks, **so a cut always scales the unramped template**)

**That reasoning covers the deload cut only.** The forced cut has its own guard, and the two are independently satisfiable on any hard Base week inside an accepted range:

- `base-volume-ramp` — `phase === 'base' && !deload && !retest`
- `forced-volume-cut` — `forceVolumeCut && !deload && phase !== 'taper' && !isRest && !isRetest`

So on a hard Base week the ramp fires first and the cut then scales the **ramped** number.

### Measured, not asserted

Swept the plan space (3 focuses × 3 peak types × 4 cycle lengths): **190 sessions** are affected. Worst cases:

| exercise | authored | ramped | athlete gets | a real deload gives |
|---|---|---|---|---|
| **ARC** | 30 min | 40 | **25 min — 83% of authored** | 18 min (60%) |
| Flash pyramid | 18 problems | 22 | 13 (72%) | 10 (56%) |
| Route pyramid | 10 routes | 13 | 7 (70%) | 6 (60%) |

An athlete who accepted a recovery prompt because their readiness trended down can therefore receive a **17% trim** where ADR-0014 promises a deload-style (~40%) cut. This under-delivers the app's only athlete-triggered volume lever, at the moment they asked for it.

Two side effects confirmed in the same run: the session renders **both notes at once** ("Early volume cut" beside "Base hard week 2 — aerobic volume +10%"), and `originalTarget` is stamped with the **ramped** value, so Today's struck-through "original" shows a number that was never the authored template.

## Decision

**A forced cut makes the week a recovery week, in full and for both purposes.**

### 1. The cut scales the authored template

ARC goes to **18 min**, not 25 — the same number a scheduled deload produces. Rejected: **a deliberately shallower cut on a ramped week** (arguing mid-ramp fitness is higher, so less is enough). It would require amending ADR-0014, and under-delivering a self-triggered recovery lever is worse than not offering it, because the athlete believes they took a recovery week.

### 2. The Base ramp does not count a forced-cut week

`hardPhasePos` already **excludes** deload and retest weeks from its running position. A forced-cut week is now excluded the same way. ARC across six hard Base weeks, with a cut in week 2:

```
baseline      30 → 35 → 35 → 40 → 40 → 40
after a cut   30 → 18* → 35 → 35 → 40 → 40      (* = the cut week)
```

The week after the cut delivers the ramp step the cut week never delivered, and the ramp reaches its cap one week later.

The argument is **consistency, not jump size** — see the correction below. Excluding non-hard weeks is `hardPhasePos`'s existing rule, and honouring it for the forced cut is precisely what ADR-0014's "deload-style cut" means. The alternative — letting the cut week keep counting as hard — permanently **consumes** a ramp step while delivering a cut, so the athlete never receives that volume. That option is cheaper (one guard predicate, no plumbing) and was seriously considered once the jump argument collapsed; it was rejected because it leaves the forced cut a second-class deload in exactly the dimension ADR-0014 said it was not.

### 3. Correction to the record — the jump out of a recovery week is pre-existing and unchanged

The first grill round argued for §2 on the grounds that it would prevent a 1.9× volume jump the week after a cut. **That was wrong, and the ADR records it rather than quietly dropping it.** Measured:

- For ARC the jump is **1.94× either way** — the two options are identical.
- For the flash pyramid it is 2.20× vs 2.00× — a marginal softening.
- More importantly, a **scheduled deload already does this by design**. Traced through a real cycle: `week 3: 35 → week 4: 20 (deload) → week 5: 40`, a 2.0× jump, shipped and deliberate.

So the resume-from-recovery jump is the app's normal deload shape, is not introduced by this item, and is **not** addressed here. If it is ever judged too steep, that is a question about every deload in the plan and belongs in its own item.

## Mechanism

- `hardPhasePos(pattern, weekIdx, isCutWeek)` returns `null` when the week is forced-cut, and skips forced-cut weeks when counting the position.
- `build()` derives the set of cut week indices from `plan.settings.earlyVolumeCuts` and passes it through `overrides`; today `env` carries only a per-day `forceVolumeCut` boolean, which cannot answer "was an *earlier* week cut?".
- **No `PRESCRIPTION_PASSES` guard changes.** `applyBaseVolumeRamp` already returns the session untouched when `pos == null` (`js/program.js:885`), so a null position is sufficient to suppress the ramp and its note.
- **Straddling ranges.** `monitoring.js` writes `{from: asOfIso, to: asOfIso + 7d}`, so an accepted cut spans two cycle weeks unless accepted on a Monday. The week containing the range's **start** date is the cut week — exactly one per acceptance. Days on either side of the boundary still receive the cut itself (their own `forceVolumeCut` is true); only the ramp-position bookkeeping uses the start-week rule.
- Callers that do not pass the set degrade to today's counting behaviour, and the current week's ramp is still suppressed via the existing boolean.

### Fixed for free

With no ramp on the cut week there is no ramp note, so the contradictory note pair disappears; and the cut stamps `originalTarget` with the **authored** value, so Today's struck-through "original" becomes truthful.

## Consequences

- The contract comment at `js/program.js:1049-1051` becomes **true as written** for every cut, not just the deload one. It should be reworded to state the rule (non-hard weeks are excluded from the ramp count) rather than the deload-specific reason.
- The Base ramp reaches `BASE_RAMP_CAP` one week later per accepted cut. Accepted: the athlete asked for a recovery week, and the ramp is a sequence of steps to be delivered rather than a calendar entitlement.
- No schema change — `settings.earlyVolumeCuts` already exists (ADR-0014).
- The [ADR-0015 addendum](0015-readiness-gating-climbing-sessions.md)'s "volume is cut once" rule is untouched and still composes: the readiness gate skips volume-scaling any exercise already carrying `originalTarget`, which a forced cut still stamps.

## Build (separate, multi-session)

Trip-wire 1 (`js/program.js`). Pin with an `[IB-085]` regression:

- ARC with a cut in hard Base week 2 → `30 → 18 → 35 → 35 → 40` (both the depth and the repeated step);
- flash pyramid equivalently → `18 → 10 → 20 → 22 → 23`;
- the cut week carries **only** the early-cut note, with no ramp note;
- `originalTarget` on a cut ramped week equals the **authored** target, never the ramped one;
- a scheduled deload week is unchanged (`35 → 20 → 40`), guarding the correction in §3.

## Addendum (2026-12-23) — built, with one correction

Built as decided: `hardPhasePos(pattern, weekIdx, cutWeeks)` takes the set of forced-cut weeks, `build()` derives it from `settings.earlyVolumeCuts`, and no pass guard changed. A before/after sweep of the plan space found no difference on any day of a plan with no accepted cut.

**Correction: a cut ARC session is 20 min, not 18.** `scaleTarget` rounds minutes to the nearest 5, so 30 × 0.6 gives 20. A scheduled deload gives the same 20, so the decision to match it stands and only the number was wrong; §3's own `35 → 20 → 40` trace already shows it.

| | as written above | in the app |
|---|---|---|
| ARC on a scheduled deload or a forced cut | 18 min (60%) | 20 min (67%) |
| ARC, cut in hard Base week 2 | `30 → 18* → 35 → 35 → 40 → 40` | `30 → 20* → 35 → 35 → 40 → 40` |
| ARC jump out of the cut week, either option | 1.94× | 1.75× |

The flash-pyramid and route-pyramid figures are right.

**Spill-over days need the per-day flag as well as the week rule.** When an accepted range runs into the next week, that week is not the cut week, so it keeps its ramp position, and its days inside the range would have been ramped and then cut: the defect this ADR fixes. So the ramp pass gives a day no position when its own `forceVolumeCut` is set. The rest of that week ramps at the step the cut week missed.

**The cut days hold the weekly load step as well**, since [ADR-0023](0023-progression-step-of-total-load.md). A scheduled deload always did. The forced cut was missed because the hold read the calendar, which doesn't know about it.

**Edges of the start-week rule, left as decided:**

- *Mid-week acceptance.* Sessions already trained earlier in the cut week show the authored target instead of the ramped one when looked back at. What was logged is unchanged.
- *Sunday acceptance.* The start week is the one just trained, not the one about to be cut. Later weeks usually come out the same, with two exceptions. If the start week falls before the plan or at the end of a Build block, the fully cut week still counts and the ramp after it can run one step high. If the next week is a scheduled deload, the accepted cut changes no session but a later week can ramp one step low.
