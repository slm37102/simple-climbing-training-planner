# Autoregulation on a signed load: the adjustment chain works in added-kg space, and inverts its multipliers on an assisted benchmark

**Status:** Accepted — decided 2026-08-25 via `/grill-queue` ([issue #83](https://github.com/slm37102/simple-climbing-training-planner/issues/83)). Graduated from IB-084; adjudicates KG-B23. Build via `/to-spec → /to-tickets → PR` (changes prescribed kg → trip-wire 2).

## Context

`maxHang20mm` and `pullup1RM` are **signed** benchmarks. A positive value is added weight on the belt. A negative value is *assistance* — the athlete cannot hold their own bodyweight on the edge, so weight is taken off. Both fields accept down to **−30 kg** in Profile (`js/views/profile.js`), and three prior decisions deliberately support the negative case: ADR-0013 (the total-load convention), KG-B11a (the negative-benchmark clamp), and `docs/specs/total-load-bands-spec.md`, which states that under total-load math "assisted repeaters are now mathematically safe."

**ADR-0013 fixed the prescription and left the adjustment chain behind.** It converted `prescribeLoadKg` to compute on total system load (`added = pct × (bodyweight + benchmark) − bodyweight`), which does make the *band* correct for an assisted athlete: verified, `maxHang20mm −10` at 70 kg bodyweight yields `−22 … −19 kg`, i.e. **more** assistance than the tested max. Correct.

But `resolveEffective`'s multiplier chain — layoff decay, the RPE thermostat, the targets-hit step, the readiness multiplier, the `+5%` cap — still multiplies **added kg**. Multiplying a *signed* quantity by a factor inverts the factor's meaning once the quantity is negative. Verified by executing the chain (70 kg bodyweight, `maxHang20mm −10`, previous actual `−20 kg`):

| lever | intent | result | true effect |
|---|---|---|---|
| `layoffDecay ×0.85` | back off after time away | `−17` | **3 kg less assistance — harder** |
| readiness Lighter `×0.85` | back off today | `−17` | **harder** |
| `autoAdjust ×0.95` (RPE too high) | back off | `−19` | **harder** |
| targets-hit `×1.025` | add load | `−20.5` | more assistance — easier |

The layoff row is the serious one. `layoffDecay`'s own comment says it "guards the classic pulley-injury trigger of resuming at full load after a layoff." On an assisted benchmark it *causes* that trigger: five weeks off returns the athlete at **less** assistance than they left. Direction reversed on the app's most explicitly G3-motivated lever.

**Autoregulation is also inert there.** Every input collapses to the same answer. In-range RPE, RPE 9.8, RPE 5, Lighter, Push — all return **`−21 kg`**. The `+5%` cap is computed as `previousActualKg × decay × 1.05`, which for a negative seed is *more negative* than every value it is meant to bound, so `kg > cap` is always true and the cap wins unconditionally. The KG-B11a clamp does not catch any of this: it only stops a value harder than the benchmark itself (`−21` against `baseMax −10` passes).

## Decision

### 1. Assisted benchmarks stay supported

The branch is fixed, not removed. Deleting it would reverse ADR-0013's assisted-safe property and KG-B11a, and it would turn a mistyped `−10` into a silent `0` rather than a clamped, visible state. Considered and rejected: **setting the input minimum to 0** (reverses three prior decisions to work around a bug in a fourth place), and **holding the load flat on the assisted branch** (leaves a real athlete with no autoregulation at the moment they most need it).

### 2. The chain stays in added-kg space, and reflects the multiplier when the previous load is negative

Each multiplier `m` is applied as `prev × m` when `prev ≥ 0`, and as `prev × (2 − m)` when `prev < 0`. So a lever that means "15% less load" becomes "15% more assistance," and one that means "add 2.5%" becomes "take 2.5% of the assistance away." Verified against the prototype:

| lever | intent | before | after |
|---|---|---|---|
| layoff `×0.85` | more help | `−17` ✗ | **`−23`** ✓ |
| Lighter `×0.85` | more help | `−17` ✗ | **`−23`** ✓ |
| RPE too high `×0.95` | more help | `−19` ✗ | **`−21`** ✓ |
| targets-hit `×1.025` | less help | `−20.5` ✗ | **`−19.5`** ✓ |
| Push `×1.05` | less help | `−21` ✗ | **`−19`** ✓ |

**Rejected: applying the multipliers to total load.** This is the intuitive completion of ADR-0013 and it does fix the assisted case, but it breaks the positive case badly. Verified: at 70 kg bodyweight with `+12 kg` added (82 kg total), `×0.85` gives `82 × 0.85 − 70 = −0.30 kg` — a single Lighter day, or one layoff, would drop the athlete from +12 kg to *assisted*. The cause is that total load here is 6.8× the added load, so the same constant means a 6.8× larger cut. That also makes it the wrong move on a second ground: [ADR-0020](0020-autoregulation-magnitudes-are-permanent-conventions.md) fixed these constants as permanent, honestly-labeled conventions and explicitly changed none of them. Re-reading them in total-load space would multiply every one of them by roughly seven while claiming nothing had changed.

**Rejected: the reciprocal (`prev ÷ m`) instead of reflection.** It differs by 0.5 kg at the `×0.85` levers (`−23.5` vs `−23`). Reflection preserves the percentage-point meaning ADR-0020 froze — `×0.85` reads as "15%" on both signs — whereas the reciprocal silently turns Lighter into 17.6%. A consistency call, not a dosing one.

### 3. The harder-direction bound applies on both signs

The `+5%` cap is computed in the same reflected space, so it bounds movement toward *less* assistance rather than always sitting below the value it guards. The KG-B11a clamp continues to stop any value harder than the tested max. Verified: from `−12 kg` a Push resolves to `−11.5 kg` and never passes the `−10 kg` benchmark.

### 4. A below-zero benchmark is confirmed once, at entry

When a benchmark is set below zero, Profile asks once: *"Below zero means assisted — you need help to hold the edge. Is that right?"* One tap.

This is the residual guard for the typo path, which fixing the math does not close: the steppers move in 1 kg increments, so `−10` is two taps from `10`, and after this ADR a mistyped value produces a coherent, correctly autoregulated assisted prescription that looks like any other load. It matters more than it used to, because the one accidental signal is gone: a negative benchmark used to drive the limiter's finger line far below the norm band and read as "a limiter candidate," and the [ADR-0011 addendum](0011-limiter-readout.md) (IB-020, 2026-08-09) suppressed exactly that verdict. That suppression was right on its own terms, but it removed the only thing that would have surfaced this by accident.

Rejected: **doing nothing** (relies on the typo never happening, with no detector left), and **a permanent line in the load trail** (labels a legitimate athlete state on every session, reading as a warning about the athlete rather than about the data).

## Out of scope — filed separately

On the **positive** path the shipped targets-hit step moves true intensity far less than its name implies: `+2.5%` of *added* load at 70 kg bodyweight and `+12 kg` added is `+0.30 kg`, which is **`+0.37%` of the 82 kg total** the athlete actually lifts. ADR-0009 anticipated this ("+2.5% targets-hit step — deferred: revisit … if +2.5% proves too slow"). It is real, it is reachable today, and unlike the assisted branch it affects every session — which is exactly why it does not ride along here. A G3 safety fix must not carry a change to every load the athlete lifts. Filed as its own queue item.

## Consequences

- **Positive-path behaviour is byte-identical.** Verified: `+12 kg` with layoff → `10`, with targets-hit → `12.5`, both unchanged. This ADR cannot move a load for an athlete whose benchmarks are positive, which is this athlete's normal state.
- The fix is contained to `resolveEffective` (`js/loads.js`), so every caller inherits it by construction — the same reasoning `resolveForDay` already states, and the reason this is not done in the two `js/views/today.js` call sites.
- No schema change, and no new constant: reflection reuses the existing multipliers rather than introducing an assisted-specific one.
- ADR-0013's "negative benchmarks become naturally correct under this math" now holds for the whole chain, not just the band. The KG-B11a clamp stays belt-and-braces.

## Build (separate, multi-session)

Changes prescribed kg → **trip-wire 2**; ships via `/to-spec → /to-tickets → PR`. Locus: the multiplier applications and the cap in `resolveEffective` (`js/loads.js`), plus the Profile confirmation. Pin with an `[IB-084]` regression covering the whole table above:

- assisted seed `−20`: layoff → `−23`, Lighter → `−23`, RPE-high → `−21`, targets-hit → `−19.5`, Push → `−19`;
- clamp guard: from `−12`, Push stops at `−11.5` and never passes `baseMax −10`;
- **positive control unchanged**: `+12` with layoff → `10`, with targets-hit → `12.5`;
- autoregulation is live on the assisted branch — different RPE inputs must produce different answers (the current `−21`-for-everything collapse is the bug being pinned against).
