# Taper: hold intensity, step-cut volume, event-type length lever

**Status:** Accepted — fully implemented 2026-07-04 (intensity fix shipped 2026-07-03; taper volume step-cut, rest-day-before-goal, and `settings.peakType` taper lever shipped 2026-07-04; closes KG-A5). The [2026-08-05 addendum](#addendum-2026-08-05--hold-the-25-targets-hit-step-on-taper-weeks-ib-056--kg-b17) was built 2026-12-23.

## Context

The taper before this decision **dropped intensity**: `HANGBOARD.taper.loadPctRange` and `pullupPrescription('taper')` were both `[0.50, 0.60]` — a ~30–45% intensity cut vs Peak's `[0.85, 0.95]`. Every credible source says the opposite: hold intensity, cut only volume/frequency. Cutting intensity 30–60% costs **20–30% of performance** [new-verified 243]. This is a genuine code/evidence conflict and the highest-priority item in the taper — that taper actively shed the fitness the whole cycle built.

## Decision

**Hold intensity, step-cut volume, rest day before the goal — plus a `peakType` length lever (brief "Option B + peakType", adopted at the owner's request).**

- **Hold intensity:** raise taper `loadPctRange` to a near-peak band (below Peak but well above "light") and RPE toward 8.5–9; keep sets/reps low. Intensity lives entirely in the prescription (no taper multiplier in `Loads.resolveEffective`). [verified 522, 530]
- **Cut volume via a step cut**, reusing `applyDeloadVolume`. For the app's short (<10-day, 2–6-session) taper windows the literature prefers **step / fast-decay**, not progressive [new-verified 244; web]. A 41–60% load reduction with intensity held matches the deload machinery already in place [new-verified 242].
- **Mandatory full rest day before the goal/send day** [new-verified 250], and one early strength touch, then freshness only (only one touch fits a 1–2-week window anyway). *Note, 2026-12-25:* the two-week taper of a trip or project plan has two Mondays, and both have the near-max hangs at the same load (IB-056 below). One touch is right for a comp.
- **`settings.peakType` length lever:**
  - `comp` — 1-week step taper + rest day before the comp.
  - `trip` — 2-week taper (rides the ~1-month peak window [new-verified 249]; rest day before each outdoor day).
  - `project` — rolling taper, strength touched every 5–10 days (open-ended send campaign [new-verified 248]).
  Event-type length scaling is evidence-backed [verified 526, 249]; keep `project`'s per-day scheduling minimal, since content differences beyond *length* rest on thinner evidence.

## Considered options

- **Progressive/exponential volume decay** — rejected: it is the best-supported *pattern* in the general literature, but that evidence is for tapers with ≥10 days to express the decay; across the app's 2–6 taper sessions it cannot be resolved, and for <10-day windows the literature explicitly recommends step/fast-decay instead.
- **Fixed cycle-length taper rule only (no `peakType`)** — superseded by the owner's decision to adopt the event-type lever now rather than deferring it.

## Consequences

- Confidence: **high** on the intensity fix (the load-bearing change); **moderate** on step-vs-progressive shape and on length. The intensity fix *reduces* an existing over-softening — it does not stack a new conservatism and never raises injury risk (volume falls, not load), so it is safe against the compounding-conservatism concern while directly serving G2.
- `peakType` is the one decision in this round that carries a **schema cost** when implemented (new setting → `SCHEMA_VERSION` bump). *Implementation note (2026-07-04): shipped without a `SCHEMA_VERSION` bump — the repo's standing convention (CLAUDE.md, ADR-0002 precedent) is that new `settings` fields backfill via `defaultSettings()` + `migrate()`'s shallow-merge; a version bump is reserved for shape changes.*

## Implementation checklist (completed 2026-07-04)

- `js/program.js`: raise `HANGBOARD.taper` load to a near-peak band + RPE ~8.5–9, rename from "7/3 Repeaters (light)" to a low-volume near-max hang; raise `pullupPrescription('taper')` to ~`[0.80, 0.90]`, RPE ~`[9, 9.5]`, low sets. Extend the deload-volume guard in `prescribeForContext` to also apply a step volume cut on taper weeks (taper-specific note, not `deloadNote`). Force a rest day on the day before the final cycle day / `compDate`.
- `settings.peakType`: add to `defaultSettings()` (backfilled by `migrate()`'s shallow-merge); **bump `SCHEMA_VERSION` in `storage.js`**. Taper length in `_composeSingle`/`_composeDouble` becomes a function of `peakType` rather than the `weeks >= 14 ? 2 : 1` rule; taper session builders branch on `peakType`. New UI in the settings/plan view; add `peakType` to `CONTEXT.md` glossary.
- `tests/index.html`: taper holds near-peak `loadPctRange` (regression against the 0.50–0.60 bug); rest-day-before-goal fires; `peakType` drives taper length.
- `sw.js`: bump `CACHE`. **Effective-from:** the intensity fix is safe to apply **immediately** (it only removes an over-softening); the `peakType` lever and length changes apply from the next cycle.

## Addendum (2026-08-05) — hold the +2.5% targets-hit step on taper weeks (IB-056 / KG-B17)

**Grilled and decided** via `/grill-queue` (issue #68). This closes the last reachable leg of the same intensity-creep defect IB-028 fixed for deload/retest ([ADR-0009 addendum](0009-intra-phase-progression.md)); it does not change this ADR's "hold intensity, cut volume, arrive fresh" decision — it *enforces* it.

**The gap (verified 2026-08-05 against current code).** `applyTaperVolume` cuts a taper session's sets and appends `"Taper — volume cut, intensity held"`, but `buildPhasePattern` stamps taper weeks `{phase:'taper', deload:false, retest:false}` (`js/program.js` `_composeSingle`/`_composeDouble`), so `Loads.holdProgressionFor({ctx, dayLog})` returns `null` and `resolveEffective` applies the ADR-0009 +2.5% targets-hit step. Unlike the retest leg — unreachable, because no retest-week session carries a `loadPctRange` (second ADR-0009 addendum) — **this one lands**: the taper Monday `mon-hangboard-taper` → "Near-max hangs (taper touch)" carries `loadPctRange [0.90, 0.94]` (one notch under Peak's `[0.92, 0.96]`) in all three focuses, and it is the *only* kg-bearing taper exercise. Two reachable paths:

- **trip/project** — 2-week taper; both Mondays share `sessionId` `mon-hangboard-taper`, so a targets-hit wk11 earns +2.5% on wk12 — **the final week before the goal date**, precisely the session this ADR exists to keep fresh.
- **comp** — 1-week taper with no in-cycle match, but `resolveForDay` scans every logged day regardless of cycle, so a *previous* cycle's taper Monday matches.

Directionally identical to IB-028 — a week whose own note says "intensity held" ratcheting intensity up — and it is strictly worse, because it lands where freshness matters most. The "targets hit" earning it is also a weak signal: it is measured against already volume-cut sets (`applyTaperVolume` ×0.6), so the previous week clears the reduced target trivially (the same trivial-clear the IB-028 addendum called out for deload).

**Decision — hold it.** Suppress the +2.5% step on taper weeks, exactly as deload/retest now do. A "near-max touch" is sharpened by *holding* intensity while volume/fatigue fall, not by adding load; overload is a *building* stimulus, out of place in the arrive-fresh week. Considered and rejected: **letting the touch creep** as final sharpening — declined because it opposes this ADR's own mandate and the strongest sharpening evidence is fatigue-drop-with-intensity-held, not load progression.

**Mechanism — one line, no schema/pattern change.** A code fact found during the grill made this simpler than the issue anticipated: `ctx.phase` is *already* on the resolved context (`resolveDate`, `js/program.js`) and *already* passed to `holdProgressionFor({ctx, dayLog})` at both `js/views/today.js` call sites. So the fix is a single predicate — `if (ctx?.phase === 'taper') return 'taper';` in `holdProgressionFor`, after the `pain-amber → retest → deload` checks — plus a `HOLD_PROGRESSION_REASONS.taper = 'taper week — progression held (ADR-0007)'` entry (keeping the greppable `"progression held"` anchor). **No `ctx.taper` flag, no `buildPhasePattern` change, no `SCHEMA_VERSION` bump, no call-site change.** Taper weeks are never `deload`/`retest` (both `false` for `taper`), so `'taper'` is disjoint from those disjuncts and they are left untouched; `pain-amber` still wins outright (safety beats phase label). The reason cites ADR-0007 because that is the mandate the hold enforces (the +2.5% rule itself is ADR-0009).

**Scope — deliberately minimal, matches IB-028.** Suppresses *only* the earned +2.5% step. The ±5% `autoAdjust` thermostat stays taper-unaware and keeps running: a below-range RPE can still earn one capped ×1.05 nudge — a real "you under-loaded the touch, come back to the held band" correction, not accumulating creep. Freezing the thermostat's upward move on taper too was considered and rejected for the same reason the IB-028 addendum rejected it for deload — the effect is a single capped nudge on one already volume-cut Monday, not worth a divergent taper-only path. The invariant restored is "freshness weeks don't ratchet load up via *earned progression*," not "intensity is frozen solid."

**Out of scope.** Peak phase (`deload:false, retest:false, phase:'peak'`) is *not* held — it is a genuine expressing/building phase where the +2.5% is intended.

**Build (separate, multi-session).** Changes prescribed kg → trip-wire; ships via `/to-spec → /to-tickets → PR`, not inline. Pin with an `[IB-056]` regression: a taper Monday following a targets-hit taper Monday **holds** (no +2.5%) and its reason trail names the taper; a non-taper week still progresses.

**Build note (2026-12-23).** Built as decided: the one predicate and the one reason entry, no call-site change. Across every day of every plan shape (8–40 weeks × comp/trip/project), only taper days changed, and only from "no hold" to `'taper'`. Pinned by the `[IB-056]` cases: trip, comp, Peak still progressing, the ±5% thermostat still running, and amber pain still winning.

Two claims above about the code were wrong. Neither changes the decision:

- **The taper hang is not the only exercise that gets a kg.** Weighted pull-ups do too (`pctRange [0.87, 0.90]`), and they took the same step: 18 → 18.5 kg on the last Monday before a trip. The hold covers both.
- **The comp path never raised the load above last cycle's.** The matching Monday is a whole cycle back, where layoff decay is already at its ×0.85 floor, so the step only softened that cut (22 → 19 instead of 18.5). Trip and project are where the load really climbed.

## Addendum (2026-12-23) — the full rest is now the day before the comp on every weekday (IB-091)

"Mandatory full rest day before the goal" only held for a comp on a Sunday. For any other weekday the plan ended the Sunday before the comp, and the rest came one to six days too soon. [ADR-0028](0028-plan-ends-on-the-comp.md) ends the plan on the comp and adds a comp day without training. The taper lengths stand: one week for a comp, two for a trip or project, give or take the days between the comp and the nearest Sunday.

## Build note (2026-12-25) — the cut reaches Core and the press block too (IB-237)

"Reusing `applyDeloadVolume`" was built as a cut of numbers only. Core and the S&C / press & shoulder block have their sets in a text, so on the Mondays of the taper they stayed at 3 × each, word for word as in Peak, under "Taper — volume cut". They now say "Taper: drop ~40% volume", as they do in a recovery week. Nothing else in these sessions changed.
