# Finger-tweak return: a declared, pain-gated state that pre-softens finger load

**Status:** Implemented — decided 2026-08-03; built 2026-12-23. The [build note](#build-note-2026-12-23) covers what the text below left open and one claim that was too strong. Graduated from **IB-014** (P1, G3) via the grill queue ([#60](https://github.com/slm37102/simple-climbing-training-planner/issues/60)); source finding [`deep-audit.md` §5](../deep-audit.md). Tracked as **KG-B15**.

**Partially reverses the 2026-07-17 KG-A7 decision** that [`return-from-tweak.md`](../return-from-tweak.md) stays a printed reference with no app logic. That reversal is deliberate and is argued below, not drifted into.

## Context

The deep audit's §5 finding was framed as *"no injury-history intake — finger loading is only ever moderated reactively, never pre-softened."* Grilling the finding reframed it, because "injury history" hides two different things:

- **(a) a historical trait** — "I tore an A2 four years ago" — a set-once profile field, and
- **(b) a live episode** — "I tweaked a finger last week and I'm coming back" — a state that arms, shapes prescriptions, and expires.

Only (b) was adopted. The reasoning for dropping (a) is under *Alternatives* below.

### What the app did then, verified against source

| Channel | Trigger | Teeth? |
|---|---|---|
| Pain **amber** (3–5) | athlete types a pain value *that day* | **Yes** — `Loads.holdProgressionFor` returns `'pain-amber'`, suppressing the ADR-0009 +2.5% step |
| Pain **red** (>5, or worse next morning) | same | **No** — advisory text plus a doc link. `Monitoring.signalHasAccept` is true for exactly one actionKey (`early-deload`), so nothing mutates |
| Layoff decay (ADR-0008) | days since *that session type* was last logged | Yes — −3%/wk, floor ×0.85 |
| ADR-0001 / ADR-0016 pre-softening | phase + cohort, hardcoded | Yes — but categorical: identical for every athlete, every week |

So there is a real hole, and it is not the one the audit named. **An athlete who tweaks a finger and keeps training gets nothing**: layoff decay keys on time *off*, and they never stopped. The one signal that fires — pain-red — is the signal with no teeth. Nothing stages a return across the weeks such a return actually takes.

### Two written safety rules the code never honored

The grill surfaced a second instance of the pattern [ADR-0016](0016-weekly-finger-density-guard.md) was written to fix ("a written safety rule the code never honored — false assurance, free to drift"):

1. `js/program.js:403` — the Peak Thursday campus prescription carries, **as prose inside its `prescribed` string**, `gate: 15–20 strict pull-ups + 1-2-3-4-5 ladder without matching · skip on any finger tweak`. Nothing checks it. The app has never had the *data* to.
2. `js/program.js:333` — hangboard exercises carry `grip: 'half-crimp + open-crimp'`, and a grep across `js/` finds **no consumer**. Grip position reaches the athlete only as prose inside `BASE_REPEATERS.sets`.

Arming a tweak state is the first time either becomes enforceable.

### Two load-chain facts that shape the mechanism

- **A multiplier on suggested kg is nearly a no-op in intensity terms.** [ADR-0013](0013-total-load-intensity-convention.md) holds that physiological intensity tracks *total system load*, but suggestions are in *added* kg. At bw 70 / maxHang +20 (totalMax 90), Peak's `[0.92, 0.96]` gives ~14.6 kg added. A ×0.85 on that yields 12.4 kg added — total load 84.6 → 82.4, i.e. **×0.974**. A 15% cut in the displayed number is a 2.6% cut in the quantity that matters. Any softening expressed as a kg multiplier is therefore mostly theatre.
- **Lowering a band alone changes nothing once the athlete has history.** `Loads.resolveEffective` seeds from `previousActualKg × decay × adj` and only falls back to the band midpoint when there is *no* previous actual. There is **no clamp of the final kg into `range`** — only `clampToBenchmark` for negative benchmarks. The band is advisory for an established athlete.

Together these mean the softening must be a **clamp expressed as a total-load percentage**, or it will not be a softening at all.

## Decision

**Add a declared, pain-gated `finger-tweak return` state that lowers finger-loading intensity via a ramping ceiling, regresses grip, and enforces the campus gate — while leaving volume alone.**

### 1. Arming — one-tap accept, plus a manual control, behind a red-flag screen

A second `actionKey` (`start-tweak-return`) joins `Monitoring.signalHasAccept` / `acceptSettingsPatch`, so the **pain-red banner finally offers an action that does something**. A manual start/stop also exists, for a tweak that was never logged as a pain value.

Arming is gated on a **red-flag acknowledgement** drawn from [`return-from-tweak.md`](../return-from-tweak.md) §4 (audible pop, swelling beyond mild, bruising, visible bowstringing, pain at rest / loss of force, sharp pain beyond 1–2 weeks). One confirmation that none apply; if any do, the flow **refuses to arm** and hands off to "stop loading and get evaluated."

This gate is not decoration. Until now the app *described* a tweak and the athlete acted. Once it reshapes prescriptions around an injury, an athlete with a torn A2 tapping "Start tweak-return" would receive a structured *loading* protocol from a tool that states it is not medical advice. §4 is exactly where the tweak zone hands off to the diagnosed-injury literature, and the app must draw that line at the one moment it matters.

### 2. Levers — grip and intensity, **not** volume

This **inverts the house lever, on purpose.** ADR-0003 (deload), ADR-0007 (taper) and ADR-0016 (density guard) all cut volume and hold intensity. `return-from-tweak.md` §2 says the opposite for a tweak, explicitly:

> No source quantifies how much to cut *volume* for a tweak (this is genuinely silent in the evidence) — the deload playbook's "cut volume, hold intensity" doesn't transfer here. For a tweak, treat grip position and intensity as the levers you cut first, and reduce volume by feel rather than by a specific number.

And of that entire document, **grip regression is the one VALIDATED mechanism** — an open-hand grip keeps flexor-tendon force vectors near-parallel to the bone so A2 carries little load, while a full crimp turns A2 into a fulcrum. The stages, the pain cutoffs and the reload ramp are all CONVENTION or EXTRAPOLATION.

So while armed:

- **Grip → open-hand**, surfacing the dead `grip` field (a render path must be built; the value alone reaches nobody).
- **Intensity → the tweak ceiling** (§3).
- **Volume → untouched.** `DELOAD_VOLUME_MULTIPLIER` is deliberately *not* reused. Inventing a volume number the evidence declines to give is the KG-C7 anti-pattern this repo has spent real effort disclosing away from.

### 3. Mechanism — a ramping ceiling, applied last

```
kg = min(normal chain result, tweakCeiling)
```

applied at the end of `resolveEffective`, beside `clampToBenchmark`.

- **Starts** at `BASE_MAX_INTRO`'s band top — `0.85` of total load — **regardless of phase**. Reuses a band the app already ships rather than inventing one, and reasons in the units ADR-0013 says matter. At the worked example this is ~14.6 kg added → 2–6.5 kg.
- **Clamps.** This is the load-bearing half: without it the prev-actual seed ignores the lowered band entirely.
- **Ramps +1 percentage point of total load per week** while the pain gate is clear.
- **Disarms** when the ceiling rejoins the phase band — ~7 weeks to Build's `0.92`, ~11 to Peak's `0.96`. A manual off also exists.

Applying it **last, as a ceiling**, is what makes the composition safe: armed can only ever *reduce*. Readiness, layoff decay and the deload/taper/density passes all continue to operate underneath and can take the load lower still, but nothing can amplify a reduction into a stacked one. No combined-floor question arises, which leaves **IB-030** ([#69](https://github.com/slm37102/simple-climbing-training-planner/issues/69)) free to decide the general stacking-floor question on its own terms.

The ramp unit was grilled specifically, because "2.5%" is ambiguous here and the readings differ by an order of magnitude:

| Ramp rule | Week 0 | Week 1 | Added-kg change |
|---|---|---|---|
| ceiling ×1.025 of total load | 0.85 → 6.5 kg added | 0.871 → 8.4 kg | **+29%/wk** — far outside the doc's 2–5% |
| added kg ×1.025 | 6.5 kg | 6.66 kg | +2.5%/wk, but at 2 kg added it is +50 g/wk — **stalls** |
| **ceiling +1 pp of total load** | 0.85 → 6.5 kg | 0.86 → 7.4 kg | +14%/wk, **monotone at any base** |

The third is adopted: it never stalls near zero added kg, and it produces a plausible rehab timeline. It costs one new constant.

**The ramp is pain-gated, not calendrical**, per §3 of the guide: *"There is no validated 'safe to hang again' number — go by the pain gate clearing at each stage, not a calendar countdown."* The gate is the **existing** amber-pain hold in `holdProgressionFor`; no second progression engine is built.

### 4. Blast radius

- **Hangboard** — ceiling + open-hand grip.
- **Campus — actually suppressed while armed**, honoring the `program.js:403` prose gate for the first time.
- **limit-boulder / boulder / route** — an advisory session note only. Volume there stays "by feel," which is both what the evidence supports and what the athlete controls anyway; saying nothing would be less honest, since those sessions are genuinely unchanged.

Registered as a pass (`tweak-return-guard`) in `PRESCRIPTION_PASSES` per the ADR-0016 convention, ordered **after `finger-density-guard`**. Ordering matters: suppressing campus can drop a week's near-max-day count below `MAX_NEAR_MAX_DAYS_PER_WEEK`, which would **un-fire** the density guard and hand Saturday back its full volume — a volume *increase* caused by being injured. Running last makes that impossible. The armed state cuts no volume, so the pipeline's "exactly one volume-cut pass fires per session" contract is preserved.

### 5. Missing data never argues for more load

`painCheckInSignal(null)` returns `null`, which reads identically to green. While armed, that is not good enough: the ceiling steps up **only** off a logged, clear check-in, and the Today card states why ("log your pain to progress the return"). Deliberately scoped to the armed state, so **IB-058** ([#70](https://github.com/slm37102/simple-climbing-training-planner/issues/70)) keeps its general "what does a missing check-in mean?" question intact.

### 6. State

`globalBenchmarks.fingerTweak`, absent = disarmed:

```js
fingerTweak: { armedAt, ceilingPct, lastRampIso, redFlagsAckAt }
```

Athlete-scoped, not plan-scoped. This is a safety choice, not a tidiness one: **a plan-scoped state would silently vanish the moment the athlete starts a new cycle mid-tweak**, restoring full finger load to a still-sore finger with no notification. Starting a new cycle is a normal thing to do.

`globalBenchmarks` is the athlete profile in practice — it already carries non-measurement traits (`dominantStyle`, `dominantAngle`) alongside `history[]` — it merges LWW in `mergeRemote`, and `setGlobalBenchmarks` is the existing writer. Read defensively so **no migration bump is required**. (`globalSettings` was the semantically cleanest home but is **never merged in `mergeRemote`** and has no `updatedAt`, so state there would upload and silently never sync back.)

### 7. Vocabulary

*finger-tweak return* (the state) · *tweak ceiling* (the clamp) · `tweak-return-guard` (the pass) · `start-tweak-return` (the actionKey) · `tweakNote` (the note field, joining `NOTE_FIELDS`).

### 8. Evidence posture

Every new number — the `0.85` intro-band floor, the +1 pp/wk ramp — is an **app convention, unvalidated (KG-C7 posture)**, and must be labelled so in code and disclosed in the UI. What is evidence-backed is the *direction* (soften on a tweak) and the *grip mechanism* (VALIDATED). The pain-gate boundaries remain the Silbernagel EXTRAPOLATION they already are.

## Why reversing the doc-only decision is right

KG-A7's return-from-tweak half closed on 2026-07-17 as a printed reference, explicitly: *"every numeric constant below is practitioner convention or a cross-tissue extrapolation… Nothing in this repo enforces, checks, or gates on any of it."* That was correct **for the deliverable it was scoping** — a full three-stage rehab ladder with per-stage protocols, encoded as app logic, would bake a pile of CONVENTION into behaviour.

This decision does not do that. It app-ifies the **narrow, validated slice**:

- grip regression (VALIDATED mechanism, not a convention),
- a ceiling that can only *reduce* load,
- gated on a signal the app already computes and already acts on (amber pain),
- ramped by a rule that is disclosed as convention, in the same breath as every other constant in the chain.

The three-stage ladder, the eccentric protocol, the per-stage rep schemes and the red-flag clinical detail **all stay in the doc**. What moves into code is the thing a printed reference structurally cannot do: notice that the athlete is mid-return *every time a load is suggested*, on every device, for weeks.

## Alternatives considered

- **(a) Historical injury-trait intake, as the audit wrote it — a set-once onboarding field lowering the initial band for the first block.** Rejected. [ADR-0001](0001-soften-peak-phase-for-intermediate-athlete.md) already pre-softens *categorically* for precisely this athlete's cohort (Sjöman et al. 2023: <6 yr experience at 7a+ with regular fingerboard training, p=0.03), so the highest-value pre-softening is shipped and unconditional. A permanent history flag would also keep softening for tissue that has since adapted, and the audit itself rated it latent-not-active for the single known athlete. Reopens if the app is ever pointed at a second person; the current-ability half is separately catalogued as **IB-013**.
- **A ×0.85 kg multiplier** (reusing `LAYOFF_FLOOR` / readiness-Lighter's magnitude, no new constant). Rejected on the arithmetic above: it moves total load ~2.6%. A softening that mostly isn't one is worse than none, because it reads as protection.
- **Cutting volume too**, for consistency with the other softening passes. Rejected: the evidence explicitly declines to quantify it, and it risks double-cutting against deload/taper/density.
- **Skipping finger loading entirely while armed** (what the pain-red banner text currently suggests). Rejected: KG-A7's own framing is that a tweak needs *"structured de-escalation, not binary rest,"* and detraining has its own cost.
- **Encoding the doc's full three-stage ladder** with athlete-advanced stages. Rejected for this pass: the stages are labelled CONVENTION, and it needs alternate protocols plus a stage-advance UI for a gain the ceiling already delivers. It remains available later if the ceiling proves too blunt.
- **A fixed-length window that auto-expires** (the `earlyVolumeCuts` idiom). Rejected: it is precisely the calendar countdown §3 warns against.
- **Auto-arming on pain-red without consent.** Rejected: breaks the advisory + one-tap-accept posture of ADR-0008/0014, and cannot be declined. The consent step is also what makes the red-flag screen possible.
- **Plan-scoped state** in `plan.settings`, mirroring `earlyVolumeCuts` exactly and costing no migration. Rejected for the silent-disarm-on-new-cycle failure above.

## Consequences

- **Pain-red gains teeth for the first time.** The most severe signal the app computes stops being text-only.
- **Two prose-only safety rules become enforceable** — the campus tweak gate and grip position — closing the ADR-0016 false-assurance pattern in two more places.
- **The `grip` field gets a consumer**, which means building a render path. A field authored and never read is the same drift as KG-A10's uneditable style fields; this fixes it as a side effect.
- **A new note field** (`tweakNote`) joins `NOTE_FIELDS`; views render it through the existing `session.notes[]` array.
- **The athlete can under-load themselves** by arming and forgetting, since silence stalls the ramp rather than releasing it. That is the intended direction under G3-gates-everything, and the Today card's standing prompt is the mitigation.
- **`return-from-tweak.md` needs a header amendment** noting that its §1 pain gate and §3 reload principle now have a code consumer, so the doc's "nothing in this repo enforces any of it" line does not become the next piece of drift.
- **No migration.** `globalBenchmarks.fingerTweak` is read defensively; absent means disarmed.

## Build note (2026-12-23)

Built as decided: the rules in `js/tweak-return.js`, the ceiling as the last step of `Loads.resolveEffective`, the session changes as the `tweak-return-guard` pass, and the red-flag screen and Today card in `js/views/tweak-return.js`. Pinned by the `[IB-014]` cases in `tests/cases/20-finger-tweak.js`.

### One claim above was too strong: the loads under the ceiling can stall

§3 picked the +1 pp ramp because it "never stalls near zero added kg". That holds for the ceiling but not for the load under it. The suggestion is `min(chain, ceiling)`, and the chain starts from the last logged kg, which the ceiling has already pulled down. From there it climbs at its own pace. Simulated with the real load code for bodyweight 70, max +20, hanging +14 kg before the tweak, every session completed:

| Logged RPE | Start | After 7 weeks (return over) | After 11 weeks |
|---|---|---|---|
| On target (8.5) | 6.5 kg | 6.5 kg | 6.5 kg |
| Below target (7) | 6.5 kg | 10 kg | 12 kg |

With RPE on target the step is +2.5% of *added* kg, and below 10 kg added that rounds to nothing at the app's 0.5 kg resolution. This errs light, so the mechanism was left as decided. The card shows the room there is ("up to 8 kg" during a return, the full band after it), and logging a heavier hang moves the next suggestion up with it. The rounding stall is not specific to a return; what the +2.5% should apply to is **IB-086** ([#85](https://github.com/slm37102/simple-climbing-training-planner/issues/85)).

**Settled the same day by [ADR-0023](0023-progression-step-of-total-load.md):** the step is now 2.5% of total load, so the load follows the ceiling up. In the same simulation, with RPE on target, it goes 6.5, 7, 8, 9, 10, 11, 11.5 kg and is at 13 kg, the top of the Build band, the week the return ends. The table above shows the old step.

### What the text above left open

| Question | Built | Why |
|---|---|---|
| Max-hang tests | Off, like campus: the retest Monday's hang test, the post-goal retest, the Build micro-retest and the forearm repeater test. The test that opens a cycle ([ADR-0025](0025-cycle-start-strength-test.md), added later) isn't scheduled at all: that Monday is the usual capped one. Boulder and pull-up tests stay, and a pull-up result saves on its own: the saved max hang stands and the retest history records the hang as not tested (`null`) | A ceiling cannot cap a test that asks for the maximum |
| Where a Base return ends | At Build's 92% | Base's own band tops out at the 85% start, so a return would end the day it began |
| Where it ends between cycles | At Peak's 96% | No phase to rejoin, so the highest band applies |
| Where it ends with more than one plan | At the heaviest band any of them asks for today; archived plans and cycles that aren't running don't count | Switching to a new Base plan would otherwise take the cap off a Peak plan |
| What holds a step back | Amber or red pain, or "worse this morning" without a number, on any of the last 7 days, in any plan's log | `holdProgressionFor` only reads the session's own day, which would miss Tuesday's pain on a Monday |
| A gap in the check-ins | One step per clear check-in, however long the gap | Five silent weeks are not five clear weeks |
| Correcting a check-in the same day | Clear to painful takes that day's step back, even the one that finished the return. Since 2026-12-25 (IB-286) so does taking the clear answer back. A finished return therefore keeps its state and gains `endedAt`. ~~Only stopping by hand clears it~~ Since 2026-12-24 (IB-121) one that was stopped by hand keeps its state as well and gains `stoppedAt`: its days keep their session, and the loads go on step by step from there. Pain on that day does not bring it back | Otherwise a mis-tap raises the load on a sore finger |
| Changing the max or bodyweight during a return | The ceiling in kg moves with it | It is a share of the current max, like every other load |
| Rounding | The ceiling rounds down to 0.5 kg | Rounding to nearest could put it above itself |
| A Lighter day | Since [ADR-0031](0031-time-off-in-steps-of-total-load.md) at least a step below the ceiling. Before that it could have the same load as any other day, because the lighter load was still above the ceiling | The page promises lighter loads on a tired day |
| The red-flag list | All of the guide's §4, which is longer than the list in §1 above | The screen should not be thinner than the page it hands over to |
| Manual start | On the pain card, on rest days and on the post-goal retest, for the real today only | A tweak is often noticed on a rest day |
| Days before it started | They keep the session they had. One that isn't done carries a note on what applies if it is done late | The record should not change, but a missed Monday can still be trained on a sore finger |
| Repeaters | Both grips' sets are done open-hand: 2 sets per grip become 4 sets | Volume is not a lever (§2) |
| Dismissing a pain warning | Covers the level it was given for, so red still shows after a dismissed amber | The red one carries the start button |
| Today left open overnight | A readiness or pain check-in first moves the page to the new day, and isn't saved to the old one | It would overwrite yesterday's pain, which may be what holds the ceiling |

Since 2026-12-24 a day lasts until 4 a.m. everywhere in the app (`today()` in `js/dates.js`, IB-113), so "today" and "the new day" above mean that. A pain value or a return that is entered half an hour past midnight belongs to the evening's session.

Text that would have contradicted the state is silent while it runs: the weekly pointer to crimps or pockets, "±2–5 kg between sets by margin", the "benchmark may be due for a refresh" note, and the RPE-drift advice to confirm with a max test.

**Known limits.**

- ~~The state travels with the benchmarks, which sync as one object, last write wins (§6). A benchmark edit on a second device that hasn't synced yet can therefore overwrite a return, or bring back one that was stopped.~~ Fixed 2026-12-24 by [ADR-0029](0029-sync-merges-before-it-writes.md): the return has its own date, so only a later change of the return itself replaces it.
- ~~With no retest on record, a return could make the Build micro-retest come later.~~ Fixed 2026-12-24 (IB-135): it goes by the date of the max itself ([ADR-0012](0012-benchmark-refresh-slots.md)).

## Addendum (2026-12-23) — Thursday's hangs are off too (IB-009)

[ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md) gives Base and Build a second hard fingerboard day, on Thursday. A return switches it off in place, like campus, so a sore finger has one hard hang day a week. §2 still holds for the sessions that stay: none of them loses a set. The light no-hangs stay as well, with their "stop if it hurts". The density guard still counts that Thursday, so a sport-focus Saturday doesn't get its volume back for being injured, which is why the pass runs last (§4).

## Addendum (2026-12-25) — the warm-up stays below the day's load (IB-192)

The last two hangs of the warm-up are at 80% of the max. The cap of a return starts at 85%, but the day's load can be lower than the cap, and also lower than 80%. The same can happen with pain, on a Lighter day and on the first day back from a break. The line now ends with "but never above today's load". A day with a max test has no such load, and its line stays as it was. With IB-012 ([ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md)) the line shows that load itself, instead of these words.

## Addendum (2026-12-24) — A ticked red flag takes finger training out of the plan (IB-045)

The refusal screen used to be the end of it: once closed, nothing was kept, and the next hang day showed its normal session without a word. The risky day is the one when the finger feels better and the plan says "hang".

The tick is now saved, in a state of its own: `globalBenchmarks.fingerFlag`, `{ flaggedAt, startedAt, checkedAt? }`. It is saved at the tap, not when the screen closes. It is apart from the return so that it has its own date when two devices sync ([ADR-0029](0029-sync-merges-before-it-writes.md)): a check-in on the one that hasn't heard of the flag can't hide it. From the day of the tick until the finger has been checked:

- **The plan has no finger training and no hard climbing.** Hangs, campus, max tests and the light no-hangs are off, and so is all climbing above RPE 6: limit boulders, redpoints, circuits, pyramids, comp simulations. A Thursday or Saturday is then called "Easy climbing or rest". What is off keeps its place on the page, and what was done before the tick keeps its result. For the tests it is a day with pain ([ADR-0025](0025-cycle-start-strength-test.md)): the test Monday becomes the usual one, and the start test waits for week 2. No other session gets volume back for it.
- **Easy climbing stays**, for whoever wants to climb: ARC, the optional climb of a Sunday, and a note on every page to keep it easy and open-handed, without dynamic moves, and to stop if it hurts. The app has no plan without fingers, and how much of it a hurt finger takes is for whoever checks it. First all climbing stayed under that note. Then "keep it easy" stood above "30s all-out" and limit boulders at RPE 9.
- **Today opens with one red reminder**, on the page of every day, because a missed one can still be done late. It has one button: "It has been checked".
- **That button opens its own screen.** It doesn't ask the list again, because a pop that was felt stays a yes. It says to go on only if whoever checked the finger allows loading. "Start a return" and "No return needed" both close the flag. Cancel keeps it, also for somebody who follows a physio's own plan.
- **Nothing else offers a return**, and the effort-drift advice says nothing about hangs and asks for no max test. The pain advice stays, with the guide instead of the start button.

**On the day of the check-up the finger can hang again, but every max test still waits.** It would be the first load in weeks, a minute after the answer. A test Monday stays the usual one, and week 2 takes over the start test. The retest after the goal comes a day later. The effort-drift advice says to go lighter instead of asking for a max.

There is no end date, because only a check-up can answer it. The days it was open keep their session afterwards.

**A red flag can also come up during a return**, and until now the list could only be opened before one. The return's card has a button for it, "It got worse". Red pain offers "Start the return again", but only once the cap has gone up, because before that there is nothing to go back from. Both go through the same list. While a flag is open the return takes no step and its card is hidden. After the check-up it can go on under the cap it had, or start again at 85%. Either way the next step counts from that day, also the one that brings half-crimp back, and the days so far stay in the return.

**When two devices sync, the return with the latest start wins**, where going on after a check-up is a start too. A device that hasn't heard of it goes on with the old one, and a clear check-in there could end the return a day after it was started again. The same goes for red flags: the answer to an older one doesn't close a new one. Of the same start, the copy that was stopped wins, and of the same flag the one that was checked, because only a new start follows that. For everything else the newer entry wins ([ADR-0029](0029-sync-merges-before-it-writes.md)).

Considered and not picked: only the reminder, with the plan as it was. Every page then contradicted itself, with "Stop loading this finger" above a hang and its kilos, and a Monday marked as completed counted as hangs done.

## Addendum (2026-12-24) — Half-crimp comes back first (IB-045)

A return used to end all at once. The check-in that took the cap to the phase's own band brought back the crimp hangs, Thursday's hangs, campus and the max tests on the same day. An open hand hardly loads the pulley (§2), so that was its first real load in weeks. Simulated for 70 kg bodyweight and a max of +20 kg: a tweak in week 4 of a 12-week plan ended 62 days later, on the test Monday of the next one. The first crimp hang since the tweak was a max.

**That check-in now starts a second stage.** One more date in the state, `crimpAt`, is the first day of it.

1. **Half-crimp comes back, under the cap as it was.** The cap makes no step that day, so only the grip changes. The hangs have their usual grips and sets again.
2. **Everything else stays off:** Thursday's hangs, campus and every max-hang test. The cap stays where it is, also when the next phase has a heavier band.
3. **The return ends with the first clear check-in after two pain-free hang Mondays in a row.** That is a Monday with its hangs done and a clear check-in. The check-in that ends it is always on a later day, because the morning after tells how the finger took the second one. Its own day still belongs to the return, and everything is back from the next day (`endedAt` is that next day). Otherwise a max test could turn up in the same minute.

"Two" is an app convention, unvalidated (KG-C7 posture), and the card says so, next to the other two numbers. A plan from a physio beats it. With every Monday done, a return takes one to two weeks longer than before.

| Question | Built | Why |
|---|---|---|
| Pain in this stage, after its first day | The count starts again, and the card names the day of the pain. Half-crimp stays, and the session says to hang open-handed if crimping hurts | The same as for the cap: pain holds the next step and takes none back |
| Pain above 5 in this stage, or "worse this morning" | As in the first stage, the pain advice offers "Start the return again", also between two plans: open-handed, from 85%. Nothing changes until that is tapped. The session's note says to skip the hangs that day | The finger guide says to go back a step then. A mis-tap costs nothing |
| A red flag in this stage | All finger training goes off, as in the first stage (addendum above). A return that goes on after the check-up keeps half-crimp, and the count starts again from that day | The Mondays before it say nothing about the finger as it is now |
| A hang Monday without a check-in | The count starts again, unless there were two in a row already | Missing data never argues for more load (§5) |
| A Monday without hangs, missed or in a retest week. Or a completed one where they may have been skipped: without a number for them, but with a note on them or on the session, or numbers on other exercises only | It doesn't count, and the row goes on after it. The card asks for the effort of the hangs, because with that they always count | It says nothing about the finger |
| Hangs already done when the check-in comes | The stage starts the day after, and that Monday doesn't count. The card says "from tomorrow" | They were open-handed, and a day with something logged keeps its session |
| Pain on the first day of this stage, or on the day of the check-in that ended the return, as a correction or as real pain | It takes that back: half-crimp goes away again, or the return goes on. Half-crimp then needs a clear check-in again, a week later at the earliest. But once it was hung with that day, it stays and only the count starts again | As for a step of the cap. After the first half-crimp hangs the pain can come from those, and that evening has to offer the same way back as the next morning |
| Between cycles | It waits for the hang Mondays of the next plan, and the card says so. The retest after the goal isn't offered, and the next plan has no start test ([ADR-0025](0025-cycle-start-strength-test.md)), because its first two Mondays are the ones that count. "Stop the return" ends the wait | There is nothing to count, and both tests are max hangs |
| In the taper | Half-crimp doesn't come back. The cap still goes up, and the card says "after your goal" | The days before the goal are no time for the first crimp hang in weeks |
| A return from before this change | One that finished stays finished. One that runs gets the second stage | The older fields mean what they did |

Where the text above says that a return ends at a band, half-crimp now comes back there.

**Known limit.** The cap doesn't go down for the new grip. The first half-crimp hangs go on from the open-handed ones, up to the cap and in steps ([ADR-0031](0031-time-off-in-steps-of-total-load.md)). Simulated for the same climber with every session done: 4.5 and 6.5 kg on Base Mondays, and from 8.5 to 11.5 kg in Build and Peak, where the cap is 11.5 kg and the plan without a tweak has 11 to 16.5 kg. What this stage takes away is the maximum, the second hard day and campus.

Considered and not picked: only keeping the max tests off until two pain-free hang Mondays. That is the smaller rule, but it brings the crimp hangs, Thursday's hangs and campus back on one day, as before.

## Sources

- [`return-from-tweak.md`](../return-from-tweak.md) — §1 pain gate (Silbernagel, EXTRAPOLATION), §2 grip mechanism (**VALIDATED**) and ladder (CONVENTION), §3 reload ramp (CONVENTION), §4 red flags. Evidence mapping: [`research/return-from-tweak-evidence.md`](../research/return-from-tweak-evidence.md).
- Sjöman AE et al. *Wilderness Environ Med.* 2023;34(4):435–441. PMID 37550103 — the cohort ADR-0001 softens for.
- Vigouroux & Quaine 2006; Schweizer 2008 — crimp/A2 loading mechanism (consensus).
- [ADR-0013](0013-total-load-intensity-convention.md) (total-load convention), [ADR-0016](0016-weekly-finger-density-guard.md) (registered-pass convention, unenforced-rule pattern), [ADR-0014](0014-monitoring-model.md) (signal + one-tap-accept lifecycle), [ADR-0009](0009-intra-phase-progression.md) (progression hold), [ADR-0008](0008-missed-session-replanning.md) (layoff decay, advisory-banner idiom).
- Grill record: [#60](https://github.com/slm37102/simple-climbing-training-planner/issues/60).
