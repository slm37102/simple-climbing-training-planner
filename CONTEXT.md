# Glossary

The shared language for this project. Terms here are canonical — code, docs, and conversation should all use them consistently.

## Athlete (the user)

A **single intermediate climber**: V5–V6 boulder, ~7a lead, ~3 years of experience. The plan is built for this one person — there is no support for beginners, no multi-user, and no attempt to be a general-purpose training app.

## Macrocycle

A **single periodised training block** with a configurable length (8–40 weeks, default 12; stored as `settings.cycleWeeks`). The phase split is derived from the chosen length, not hard-coded:

- **Base** (~50% of weeks) — capacity & half-crimp finger strength
- **Build** (~25% of weeks) — power-endurance & projecting prep
- **Peak** (fixed 2 weeks) — max-intensity expression
- **Taper** (1–2 weeks by peak type) — sharpen into the comp / send window: volume cut ~40%, intensity **held** near peak (see `docs/adr/0007`)

For cycles longer than 20 weeks the schedule switches to a **double block** (two base → build cycles, then a single peak + taper) by coaching convention, not measured data. See `docs/adr/0002-configurable-cycle-length.md`.

The macrocycle is anchored either by a chosen **start date** or by a **competition date**. With a start date it ends on the Sunday of its last week. With a comp date it ends on the comp, whatever weekday that is (`docs/adr/0028`): its last week is the one whose Sunday is nearest, so a comp from Thursday to Sunday falls in the taper week, which ends with it, and one from Monday to Wednesday comes right after that week. The day before the end is always a **forced rest day** (`rest-pre-goal`), whatever weekday it lands on.

**Comp day** (`goal-day`; "Goal day" for a trip or project) is the last day of a plan with a comp date. It has no training. The cycle counts as complete from the day after.

## Peak type

`settings.peakType: 'comp' | 'trip' | 'project'` (default `comp`) — what the cycle is peaking *for*, chosen in the onboarding wizard or Profile → plan settings. It drives taper length (`docs/adr/0007`): a **comp** peaks on one day → 1-week taper; a **trip** or open-ended **project** window rides a longer peak → 2-week taper.

## Deload week

A scheduled recovery week interleaved every fourth week (3 hard : 1 deload — see `docs/adr/0004-deload-cadence-3-to-1.md`) inside Base and Build. A deload **drops prescribed volume ~40% while holding intensity** (load kg unchanged) — this preserves the neuromuscular stimulus while letting connective tissue recover. See `docs/adr/0003-deload-as-volume-cut.md`. The last Base deload is also a **retest** week, except in an 8-week trip or project cycle: its Base is only two weeks long, so its one recovery and retest week is week 5, the first Peak week (`docs/adr/0024`). Because the retest is otherwise *forced* onto the final Base week, the loading run into it is the remainder of the phase arithmetic (1–4 hard weeks depending on cycle length), not always three; the "every fourth week" cadence is uniform only up to that seam. After it up to five hard weeks follow (weeks 7–11 of the default plan), six in a plan of 21 to 24 weeks. See the deload-cadence section of `docs/training-philosophy.md` for the per-cycle table.

## Retest

A **deload Monday session at the end of the Base phase** (in week 5 of an 8-week trip or project cycle) that replaces the normal hangboard session with re-measuring benchmarks (max 10s hang on 20mm, 1RM weighted pull-up, max boulder grade). Saving the results updates the benchmarks used to prescribe future loads. With a sore finger or elbow, or after pain without a check-in since, it is left out: the Monday is a light Base one, whatever phase the week is in, and the saved maxes stay in use.

## Hardest climbs

The **grades of the hardest boulder and the hardest route since the last test**. Every test page asks for them and none needs them: the first Monday, the *retest* and the one in the week after the goal (`docs/adr/0014-monitoring-model.md`). They are what was climbed, not the target grades from the wizard, and they set no loads. The Log lists them, and the "no improvement" signal goes by them too.

## Start-of-cycle strength test

The **first Monday of a cycle**, which tests the max hang and the 1RM weighted pull-up instead of training them (`docs/adr/0025-cycle-start-strength-test.md`). The saved results set the cycle's loads. A lift tested in the two weeks before is not tested again, and a test that did not happen moves to the second Monday, once. It is kept apart from a *retest*: the history marks it, and it is only ever compared with the start test of another cycle.

## Finger-tweak return

A **declared, pain-gated state** for a finger that is sore but not injured (`docs/adr/0017-finger-tweak-return-state.md`). The athlete starts it from the red-pain banner or by hand, after a **red-flag screen** that refuses to start it if anything points to an injury. While it runs, hangs are open-hand and capped by the tweak ceiling, campus, dynamic problems, max-hang tests and Thursday's hangs are switched off, and the sets that stay are left alone. It ends in two steps: **half-crimp comes back first**, under the same cap, and the rest after two hang Mondays in a row without pain. Red pain offers to start it again, once the cap has gone up. It belongs to the athlete, not to a plan, so it carries over into a new cycle.

## Open red flag

A sign of more than a tweak that was ticked on that screen, until the athlete taps "It has been checked" and says whether a return starts. Until then the plan has **no finger training and no hard climbing**, on every device: hangs, campus, max tests, the light no-hangs and all climbing above RPE 6 are off. Easy climbing stays, with a note to keep it open-handed. A red reminder opens every page of Today. On the day of the check-up only the max tests still wait. It can also be ticked during a return, which then stands still.

## Tweak ceiling

The most a hang may load during a finger-tweak return, as a percentage of **total system load** (see below). It starts at 85% and goes up one point at most once a week, only on a clear pain check-in. Instead of the step that would reach the top of the phase's hang band (in Base: of Build's; with several plans: the heaviest one's), half-crimp comes back, and the ceiling stays where it is until the return ends. It can only ever lower a suggested load.

## Load percentage (hangboard / pull-up)

Every `loadPctRange`/`pctRange` in the session library is a percentage of **total system load** — bodyweight plus the stored added-kg benchmark — not the added weight alone (`docs/adr/0013-total-load-intensity-convention.md`). `added = pct × (bodyweight + benchmark) − bodyweight`. Bodyweight is therefore required to compute a kg range at all; the app never falls back to the older added-only math.

A result below zero is an **assisted load**: weight taken off, so more negative is easier. It comes from a negative benchmark, and also from a small positive one in a light phase. Lighter days and layoffs add help to it, and progression takes help away (`docs/adr/0021-signed-load-autoregulation.md`).

## Progression step

What a hang or a weighted pull-up gains after a week that hit every target: **2.5% of total system load** (`docs/adr/0023-progression-step-of-total-load.md`), about 2 kg at 70 kg bodyweight. Steps stop at the top of the current phase's range, and from there the next phase or a max test moves the range. A week at the very top of its effort target repeats the load, and one that felt too hard takes a step back. The step up is **held** in deload, taper, retest and early-cut weeks, with amber or red finger pain and until a check-in without it, on a Lighter day, and on the first session after a break. It is also the unit of what is taken off: one step for every two weeks without the lift, four at most, and at least one on a Lighter day (`docs/adr/0031-time-off-in-steps-of-total-load.md`). After a break, after more than two weeks with finger pain and after a finger-tweak return the load goes back up at most one step a week, for as long as that lasted. No week ever adds more than three and a half.

## Session slot

One of the seven weekly slots, determined by day-of-week (not cycle day index):

- `mon-main` — Hangboard + S&C (a hard fingerboard day)
- `tue-light` — mobility / skill drills
- `rest` — Wed, Fri
- `thu-main`, `sat-main` — climbing session (boulder or sport flavor, or lead with a belayer). In Base and Build, Thursday opens with max hangs and is a hard fingerboard day too
- `sun-optional` — open climbing, on easy lead routes when there is a belayer

The last days of a plan with a comp date are the exception (`docs/adr/0028`): the comp is `goal`, the day before it is rest, and two days before it a Saturday or a Monday is light (`last-light`).

## Hard fingerboard day

A day with near-maximal hangs (RPE 8–9 or more): Monday and Thursday in Base and Build, Monday only in Peak and Taper (`docs/adr/0026-light-no-hangs-daily-second-hard-hang-day.md`). Two a week is the limit. Thursday's hangs keep their own loads, separate from Monday's. Not the same thing as a *near-maximal finger day* (`docs/adr/0016-weekly-finger-density-guard.md`), which also counts hard climbing.

## Technique boulders

What Thursday climbs in Base when it is a bouldering day: problems below the limit, each one twice, with the *set drill* (`docs/adr/0030-base-technique-thursday-and-set-drill.md`). Days logged before that were called **projecting** and are counted in minutes.

## Set drill

The technique drill **the app picks for two weeks of the plan** ("These two weeks: Flagging"). It is a suggestion: the drill that was done is the one the athlete tapped, which can be another one.

## Light no-hangs

The daily finger warm-up: repeaters at 20–30% effort with the feet on the floor. On every training day and rest day, never on the day before the goal. They are a checklist line, not an exercise: no load, no log, and they don't count as a hard fingerboard day.

## Week flavor

Each week is biased toward either **boulder** or **sport** climbing. The plan's `focus` field determines this:

- `focus: 'boulder'` → all Thu/Sat sessions are boulder-flavored
- `focus: 'sport'` → all Thu/Sat sessions are sport-flavored
- `focus: 'hybrid'` → odd weeks boulder, even weeks sport (alternating) — **except in Build**

This affects what Thu/Sat climb. The hangs, Monday's and Thursday's, are determined by phase, not flavor.

**In Build, hybrid mixes within the week instead (ADR-0010):** the energy system is fixed per slot and `weekFlavor` just picks Saturday's format, not the identity of the whole week. Base needs no special case (its Saturdays alternate two aerobic formats anyway). In Build, Thursday is always limit bouldering (`thu-limit`); Saturday alternates boulder triples (odd weeks) with the 60/60 threshold session (even weeks, `sat-6060-threshold` — the same content that serves sport-focus Thursday). `sat-4x4-build` (route 4×4) no longer appears in hybrid mode at all.

## Belayer answer

The athlete's yes or no to **"Belayer today?"** on a Thursday or Saturday (`docs/adr/0027-lead-or-bouldering-by-belayer.md`). Yes makes the day a **lead session**, no a bouldering session, whatever the week flavor or the Build mix says. An unanswered day follows the plan. The answer belongs to that one day, locks once its climbing is logged, and does not exist in boulder-focus plans.

## Lead session

A session climbed on a rope, clipping on the way up. Not the same as **sport** flavor, which also covers route-style training done without a belayer, such as 60/60 intervals.
