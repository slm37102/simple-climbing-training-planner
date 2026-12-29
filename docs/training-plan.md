# Climbing Macrocycle — Training Plan Summary

A periodised plan for intermediate–advanced climbers (bouldering or sport focus). Cycle length is configurable (8–40 weeks; the phase split is derived — see `adr/0002-configurable-cycle-length.md`); the tables below show the **default 12-week** layout.  
Load targets are calculated automatically from your benchmarks (max 20mm hang, 1RM pull-up, bodyweight).

---

## Weekly Schedule

| Day | Slot | Type |
|-----|------|------|
| Mon | `mon-main` | Hangboard + S&C (primary strength session) |
| Tue | `tue-light` | Mobility / skill drills (light) |
| Wed | `rest` | Rest: light no-hangs only |
| Thu | `thu-main` | Climbing session (boulder, sport, or lead with a belayer), after max hangs in Base and Build |
| Fri | `rest` | Rest: light no-hangs only |
| Sat | `sat-main` | Climbing session (boulder, sport, or lead with a belayer) |
| Sun | `sun-optional` | Optional open climbing |

> **Light no-hangs every day** (`adr/0026-light-no-hangs-daily-second-hard-hang-day.md`): 3 sets of 6 × 7s on / 3s off, 1 min between sets, feet on the floor, big edge, open hand, 20–30% effort. Never tiring; stop if it hurts. They are part of the warm-up, and a line on the recovery list on rest days. Not on the day before the goal.

> **The drill of these two weeks** (`adr/0030-base-technique-thursday-and-set-drill.md`): the app sets one drill for every two weeks of the plan, for the light Tuesday, Base's technique Thursday and the Thursday and Saturday warm-ups. In this order: silent feet, quiet hands, flagging, turn-and-reach, target practice, straight-arm traverse, downclimbing, edge pivoting, then again from the top.

> **Flavor:** a boulder or a sport plan keeps its flavor all cycle. A hybrid plan alternates: odd weeks boulder, even weeks sport. Its Build is the exception (`adr/0010-hybrid-within-week-mixing.md`): every Thursday is limit bouldering, and Saturday alternates boulder triples (odd weeks) with 60/60 intervals (even weeks).

---

## Phase Overview (12 Weeks)

Deloads land every **4th** week (3 hard : 1 deload — `adr/0004-deload-cadence-3-to-1.md`), plus the forced retest-deload that ends each Base block — so the hard run into a retest is the phase-arithmetic remainder (1–4 weeks), not always three; see the deload-cadence table in `training-philosophy.md`. Taper length follows the plan's **peak type** (comp 1 wk · trip/project 2 wk — `adr/0007-taper-hold-intensity-peaktype.md`); the day before the goal is always a full rest day.

| Wk | Phase | Deload | Notes |
|----|-------|--------|-------|
| 1 | **Base** | — | Monday is the **strength test** → sets the cycle's loads |
| 2 | **Base** | — | |
| 3 | **Base** | — | |
| 4 | **Base** | ✓ Deload | |
| 5 | **Base** | — | |
| 6 | **Base** | ✓ Deload + **Retest** | Re-test benchmarks → loads recalculate |
| 7 | **Build** | — | |
| 8 | **Build** | — | |
| 9 | **Build** | — | |
| 10 | **Peak** | — | |
| 11 | **Peak** | — | |
| 12 | **Taper** | — | Volume cut, intensity held; full rest the day before the goal |

---

## Monday — Hangboard + S&C

The primary strength session. Protocol intensifies each phase.

### Hangboard Protocol by Phase

Base is a two-exercise pair (`adr/0005-base-build-hangboard-protocols.md`): capacity repeaters plus an introductory low-end max-hang block. The old min-edge-to-failure protocol is deleted. Base and Build have a second hard hang day on [Thursday](#thursday--climbing-session). Load is a share of **total load**, bodyweight plus your max added weight (`adr/0013-total-load-intensity-convention.md`).

| Phase | Protocol | Duration | Sets × Reps | Edge | Load |
|-------|----------|----------|-------------|------|------|
| **Base** (pair, 1 of 2) | 7/3 Repeaters | 7s on / 3s off × 6 reps | 2 sets per grip (half-crimp + open-crimp) | 20mm | Bodyweight |
| **Base** (pair, 2 of 2) | Max hangs (intro) | 10s weighted | 2 sets × 3 hangs | 20mm | 80–85% |
| **Build** | Max-Weight 10s | 10s weighted | 2 sets × 4 hangs (RPE 8–9, leave 1–2s in reserve) | 20mm | 87–92% |
| **Peak** | 7-53 Protocol | 7s on / 53s off | 3–4 sets × 3 hangs | 20mm | 92–96% |
| **Taper** | Near-max hangs (touch) | 10s weighted | 1 set × 2–3 hangs — short & crisp, stop fresh | 20mm | 90–94% |

On a Build day whose load may rise, the next set follows the last one: more than 3 s left, add 2–5 kg; nothing left, take 2–5 kg off. The first set's load is the one to log. With pain, on a Lighter day, in a recovery week and on the first day back after a break, the suggested load is the most.

### Weighted Pull-up Protocol by Phase

The load is a share of total load here too: bodyweight plus your 1RM added weight.

| Phase | Sets × Reps | Load | RPE |
|-------|-------------|------|-----|
| **Base** | 5 × 5 | 75–82% | 7–8.5 |
| **Build** | 5 × 3 | 84–89% | 8.5–9.5 |
| **Peak** | 5 × 2 | 88–90% (capped — `adr/0001`) | 9–9.5 |
| **Taper** | 2 × 2 | 87–90% | 9–9.5 |

### Core and Press & Shoulder Block *(~40% less volume on deload weeks)*

| Exercise | Prescription |
|----------|-------------|
| Push-ups | 3 × 15–25 |
| Pike push-ups | 3 × 8–12, 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up |
| Band cactus (external rotation) | 3 × 10–15 |
| Wrist extensor curls | 3 × 20 |
| Farmer's carry | 3 × 20–30 steps |
| Core, Base | Choose 1: 3 × 60–90s plank · 3 × 10 HKR · 3 × 10s L-sit |
| Core, Build to Taper | Choose 1: 3 × 10–20s tuck front lever hold · 3 × 8 hanging leg raise to toes · 3 × 10s L-sit |

**Boulder-focus plans, Build Mondays only:** light campus warm-up ladders after the pull-ups (2–3 ladders, RPE 7–8). No campus on Peak Mondays (`adr/0001`) — Peak campus work lives in Thursday's session.

---

## Thursday — Climbing Session

Varies by phase and week flavor (boulder / sport).

### Max hangs first (Base and Build)

Thursday is the week's second hard fingerboard day in Base and Build (`adr/0026-light-no-hangs-daily-second-hard-hang-day.md`). Hang after the warm-up, then climb as below. The hangs keep their own loads, separate from Monday's. Peak and Taper Thursdays have none.

| Phase | Protocol | Sets × Reps | Edge | Load |
|-------|----------|-------------|------|------|
| **Base** | Thursday max hangs (intro), 10s | 2 sets × 3 hangs, 3 min rest (RPE 8–9) | 20mm | 80–85% of total load |
| **Build** | Thursday max hangs, 10s | 2 sets × 3 hangs, 3 min rest (RPE 8–9, leave 1–2s in reserve) | 20mm | 87–92% of total load |

### Boulder-flavor Thursdays

| Phase | Session | Prescription |
|-------|---------|-------------|
| Base | Technique boulders | About 8 problems below your limit · each one twice, better the second time · RPE 6–8 · with the drill of these two weeks (`adr/0030`) |
| Build | Limit bouldering | 3–5 problems · 3–5 attempts each · 3–5 min rest |
| Peak | Limit bouldering (boulder plan: + Campus) | 1–3 limit sequences, stop when power drops · boulder plan: + basic campus ladders only, readiness-gated (`adr/0001`) |
| Taper | Flash-grade boulders | 6–10 problems below max · long rests |
| Taper, comp | Comp-format touch | 3–4 problems below max · ~4 min each, no rehearsing · full rest between |

**Hybrid and sport plans:** the first problem of a limit-bouldering Thursday, in Build and in Peak, is a dynamic one, on big holds with a good landing. They have no campus board (`adr/0001`, last addendum). Not asked for with a sore finger, during a finger-tweak return, or on a day with less volume, like a recovery week.

### Sport-flavor Thursdays

| Phase | Session | Prescription |
|-------|---------|-------------|
| Base | Route pyramid | 4-3-2-1 routes, walking rest between them · 1 grade below redpoint |
| Build | 60/60 threshold intervals | 60s moderate-hard / 60s rest · 10–30 min · RPE ≤8.5 (band 1 — `adr/0006`) |
| Peak | 30/30 lactic sharpening | 30s all-out / 30s rest × 6 · 2–3 sets · RPE 9.5–10, rest between sets tightens 5s/week (band 2 — `adr/0006`) |
| Taper | Project / redpoint attempts | 2–3 quality goes on a project |
| Taper, comp | Comp-format touch | 2–3 unfamiliar routes · brief preview, one attempt each · full rest between |

---

## Saturday — Climbing Session

In Build and Peak, Saturday is usually the week's third hard finger day. Then its volume is cut by about 40% and the intensity stays (`adr/0016-weekly-finger-density-guard.md`), so the target on Today is lower than the range in these tables.

### Boulder-flavor Saturdays

| Phase | Session | Prescription |
|-------|---------|-------------|
| Base | Flash pyramid | 15–20 problems well below max, up and down through 2–3 grades · brief rest · RPE 6–7.5 |
| Build | Boulder triples + open climb | 4×4 triples (4 boulders, 4 min rest — tightens 5s/wk in the final 4 weeks, 3–4 sets) + *optional* 30–45 min mileage |
| Peak | Project boulder session | 1–3 hard problems · max 5 quality attempts each · 5+ min rest + flash/onsight attempts |
| Peak, comp | Comp simulation | 4–5 unseen problems · ~4 min and at most 4–5 attempts each · full rest between |
| Taper | Low-volume bouldering | 45–60 min at 2–3 grades below max · no projecting |

### Sport-flavor Saturdays

| Phase | Session | Prescription |
|-------|---------|-------------|
| Base | ARC — aerobic base | 2 × 30 min continuous easy climbing, just below the pump · 10 min rest between sets · or 90 min easy laps · RPE 4–6 |
| Build | 4×4 power-endurance | 4 routes/links · 4 min rest · 3 sets · 50–60% redpoint |
| Peak | Redpoint session | 2–4 quality redpoint attempts · 20+ min rest between goes |
| Peak, comp | Lead comp simulation | 2–3 unseen routes · brief preview, one attempt each · full rest between |
| Taper | Sport route mileage | 6–10 routes at 1–2 grades below redpoint |

---

## "Belayer today?" — Lead Sessions

In hybrid and sport plans, Today asks this on Thursdays and Saturdays (`adr/0027-lead-or-bouldering-by-belayer.md`). **Yes** gives the lead session below, **no** the boulder-flavor session above. Leave it open and the day follows the plan. Logging the climbing locks the answer.

| Phase | Thursday | Saturday |
|-------|----------|----------|
| Base | Route pyramid | 90 min easy lead laps (ARC) |
| Build | Redpoint practice · 2–4 goes · 20+ min rest · RPE 8.5–9.5 | Double route laps · lead, lower, lead again = 1 set · 5 sets · 10+ min rest · 1–2 grades below onsight · RPE 7–8.5 |
| Peak | Redpoint practice · 2–4 goes · 20+ min rest · RPE 9–9.5 | Redpoint session; for a comp, 2–3 unseen routes with one attempt each |
| Taper | 2–3 goes on a project; for a comp, 2–3 unfamiliar routes with one attempt each | 6–10 routes at 1–2 grades below redpoint |

Sunday's optional climb can be a third lead day: easy routes, still RPE 4–6.

---

## Tuesday — Light Day

| Exercise | Notes |
|----------|-------|
| Light no-hangs | The daily set, as the warm-up — the day's only finger load |
| 15–20 min mobility | Shoulders, hips, wrists |
| Skill drill (optional) | The drill of these two weeks, or another one, on the ground or on easy climbs — no hard finger load |
| Short shoulder and wrist block | Wrist extensor curls 3 × 20 · band cactus 2 × 12–15 |

---

## Strength Test (first Monday of a cycle)

Replaces that Monday's hangs and pull-ups; the core and S&C work stays (`adr/0025-cycle-start-strength-test.md`). Record both results → tap **"Save as Benchmark"**, and they set the loads from that Thursday's hangs on.

| Test | Protocol |
|------|----------|
| Max 10s hang on 20mm edge | Find heaviest 10s hold (RPE 9.5 cap; after 10+ days without hangs, stop at RPE 8.5) |
| 1RM weighted pull-up | Work up to 1 hard rep (after 10+ days without pull-ups, keep one in reserve) |
| Hardest climbs *(optional)* | Enter the grade of the hardest boulder and route since the last test (the first time: of the last few months) |

- A lift tested in the two weeks before is not tested again.
- A test that did not happen moves to the second Monday, once.
- There is no test while a finger-tweak return runs, or a week before the Base retest. After finger or elbow pain of 3 or more, or "worse this morning", it waits for a check-in without pain.

---

## Retest Session (last Base week — Deload Monday; wk 6 in the default 12-week layout, wk 5 in an 8-week trip or project cycle)

Replaces the normal Mon hangboard session. Record results → tap **"Save as Benchmark"** to auto-recalculate all future loads.

| Test | Protocol |
|------|----------|
| Max 10s hang on 20mm edge | Find heaviest 10s hold (RPE 9.5 cap) |
| 1RM weighted pull-up | Work up to 1 hard rep |
| Max boulder grade | Flash/send hardest in 60 min |
| Forearm repeater test *(optional)* | 7/3 to failure on 20mm @ bodyweight |
| Hardest climbs *(optional)* | Enter the grade of the hardest boulder and route since the last test |

With finger or elbow pain of 3 or more, or "worse this morning", it is the light Base Monday of a recovery week instead, also in an 8-week trip or project cycle. The same goes for a day that hasn't answered the pain question since.

The retest in the week after the goal (`adr/0012-benchmark-refresh-slots.md`) has the max hang, an optional pull-up, and the hardest climbs too.

---

## Deload Rules

- Cadence: every 4th week within Base and Build — 3 hard : 1 deload (see `adr/0004-deload-cadence-3-to-1.md`); uniform only up to the Base retest seam, where the run is the remainder (1–4 weeks). After it up to five hard weeks follow (weeks 7–11 of the default plan), six in a plan of 21 to 24 weeks. An 8-week trip or project cycle has one recovery week, wk 5, the first Peak week (`adr/0024-eight-week-trip-recovery-week.md`)
- Volume cut ~40% (numeric sets ×0.6, min 1) with **intensity held** — kg stays at working level (see `adr/0003-deload-as-volume-cut.md`)
- Taper weeks apply the same volume cut with intensity held (see `adr/0007-taper-hold-intensity-peaktype.md`)
- Hangboard days: the S&C / press & shoulder block stays, with every item's volume cut ~40% like the rest of the session
- Climbing sessions: same ~40% volume cut; focus on quality, not quantity. Sunday's optional easy climb keeps its target, in the taper and on a Lighter day too: it is optional and easy as it is
- No new PRs — keep efforts crisp, stop well short of failure
- Sleep, nutrition, and recovery are the priority

---

## Load Calculation Logic

1. **Benchmark %** — load range set from `maxHang20mm` or `pullup1RM`
2. **Seed** — the kilos of the last session like this in this phase, Lighter days passed over; else range midpoint. Thursday's hangs carry on from the last Thursday's, never from Monday's. On a day with finger pain a phase starts no heavier than the last load of that lift, and the first check-in without pain then starts it at the midpoint (`adr/0014-monitoring-model.md`)
3. **Adjust by last session's effort** (`adr/0009-intra-phase-progression.md`, `adr/0023-progression-step-of-total-load.md`). A **step** is **2.5% of bodyweight plus added kg**, about 2 kg at 70 kg bodyweight:
   - **All sets and reps done, RPE on target or easier** → one step up, but not past the top of the phase's range. A load already above the range stays where it is
   - **The same, but RPE at the very top of its target** (9 on a target of 8–9) → same load
   - **RPE above target** → one step back
   - **RPE on target but a set or rep short** → same load
   - **RPE below target, with a set short, or so close to the top that +5% goes further than the step** → +5% of the added kg, which can end above the range
4. **Readiness multiplier** — from daily readiness check-in: ×0.85 (or one step less, where that is more) / ×1.0 / ×1.05 (or a rest suggestion instead of a load)
5. **Upward cap** — the total upward move is capped at **one step, or +5% of the added kg** where no step was earned, so a good check-in can't stack on a step (downward moves are never capped — `adr/0009`, `adr/0023`)
6. **Limits** (`adr/0031-time-off-in-steps-of-total-load.md`) — the lowest one counts:
   - **Always, for hangs:** 8.75% of total load above the load of a week earlier. In a normal cycle only a Push in the first week of a phase can get there
   - **First day back after a break:** the last load before it, less one step for every two weeks off, four at most
   - **On the way back** from a break, from more than two weeks with finger pain or from a finger-tweak return: one step above the load of a week earlier, for as long as that lasted. A week that was missed, or had only sore or Lighter days, doesn't count for that, and a phase that begins on the way stays on it until it has a load of its own
   - **While something hurts:** no more than the last load, also if that was a Lighter day's

While progression is **held** (on a deload week or with a finger-pain check-in, for example), the two rewards are skipped: the step up in 3 and the ×1.05 in 4. The step back, the +5% for an easy session and the ×0.85 still apply (`adr/0019-hold-weeks-clamp-readiness-push.md`). With finger or elbow pain, and after it until a check-in without pain, the +5% waits as well, so nothing goes up (`adr/0014-monitoring-model.md`). The step up is also held on a Lighter day, because it would cancel the cut. On the first session after more than 10 days away both rewards are held, for the same reason (`adr/0023`).

Base-phase aerobic sessions (route and flash pyramid, ARC) **add 10% of the template's volume per hard Base week (cap ×1.3)**, with deload weeks cutting the unramped template — the verified ramp-then-halve shape (`adr/0009`).

Deload weeks do **not** scale kg — they cut prescribed volume instead (handled in `js/session-rules.js`, see the Deload Rules above).

A **max test newer than the last session of that kind** replaces step 2: the load starts at the range midpoint for the new max (`adr/0025-cycle-start-strength-test.md`).

While a **finger-tweak return** runs, hangs are capped last of all, and a Lighter day is a step below the cap (`adr/0017-finger-tweak-return-state.md`).

Today lists the steps behind each suggested load under "Why … kg?" in the exercise card.

---

## Benchmarks to Track

| Metric | Used for |
|--------|----------|
| `maxHang20mm` (kg added) | Hangboard load targets |
| `pullup1RM` (kg added) | Pull-up load targets |
| `bodyweight` (kg) | Every suggested load: the percentages are of bodyweight plus added kg. Without it there are none |

Update via the **Retest session** at the end of each Base block (week 6 in the default layout; week 5 in an 8-week trip or project cycle), or manually in Profile.

The **Strength Test** on the first Monday of a cycle updates the first two as well.

---

## Generated 12-Week Schedule (hybrid focus, comp peak)

> **Auto-generated from `js/program.js`** (`Program.build`, default 12-week cycle, `focus: hybrid`, `peakType: comp`).
> Regenerate with `node tools/generate-schedule.mjs` after changing `js/program.js` or a module behind it — do not hand-edit this section.
> Loads show the prescribed **% of total system load** (bodyweight + benchmark — ADR-0013); the app converts these to added kg from your benchmarks and adjusts them for last week's effort, readiness and time off on the day (ADR-0009, ADR-0031).
> Deload/taper volume cuts and the Base aerobic volume ramp are shown already applied. Every training day starts with the warm-up from `js/warmup.js`, light no-hangs included, and ends with its cool-down. Rest days have the light no-hangs too, except the day before the goal (ADR-0026).

### Week 1 — Base · boulder-flavor week

- **Mon** — Strength test + S&C *(Test)* — _strength test — sets this cycle's loads_
  - **Max 10s hang on 20mm edge** — find heaviest 10s hold (RPE 9.5 cap) · 3–5 min rest between attempts · after 10+ days without hangs, stop with a few seconds in reserve (RPE 8.5)
  - **1RM weighted pull-up** — work up to 1 hard rep · 3–5 min rest between attempts · after 10+ days without pull-ups, keep a rep in reserve (RPE 8.5)
  - **Core** — choose one · 3 × 60–90s plank · or 3 × 10 hanging knee raises · or 3 × 10s L-sit · 60s rest between sets
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
  - **Hardest climbs** — enter the grade of your hardest boulder and route since the last test · first test? take the last few months · the test saves without them too
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Silent feet · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Technique boulders (Base) *(Skill)*
  - **Thursday max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, before you climb · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Technique boulders** — below your limit · climb each one twice, better the second time · drill: Silent feet · RPE 6–8 · target: 8 problems
- **Fri** — Rest day
- **Sat** — Flash pyramid (Base) *(Aerobic capacity)*
  - **Flash pyramid** — well below max · pyramid up and down through 2–3 grades · brief rest between problems · RPE 6–7.5 · target: 18 problems (15–20)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–90) · *(optional)*

### Week 2 — Base · sport-flavor week

- **Mon** — Hangboard (base) + S&C *(Strength / alactic)*
  - **7/3 Repeaters** — 7s × 6 reps, 20mm edge, 2 sets per grip (half-crimp + open-crimp) · rest 3s within / 3 min between sets · bodyweight · RPE 7.5–8.5
  - **Max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, crisp form · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Weighted pull-ups** — 5 × 5 · 2 min between sets · 75–82% of 1RM total load · RPE 7–8.5
  - **Core** — choose one · 3 × 60–90s plank · or 3 × 10 hanging knee raises · or 3 × 10s L-sit · 60s rest between sets
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Silent feet · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Route pyramid (Base) *(Aerobic capacity)* — _Base hard week 2 — more aerobic volume planned than in the first (ADR-0009)_
  - **Thursday max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, before you climb · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Route pyramid** — 4-3-2-1 when the target is 10 · walking rest between routes · 1 grade below redpoint · RPE 7–8 · target today: 11 routes (ramped up from 10)
- **Fri** — Rest day
- **Sat** — ARC — aerobic base *(Aerobic base)* — _Base hard week 2 — more aerobic volume planned than in the first (ADR-0009)_
  - **ARC (continuous easy climbing)** — 2 sets, just below pump · 10 min rest between sets · OR easy laps (90 min in a full week) · RPE 4–6 · target today: 35 min per set (ramped up from 30)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–90) · *(optional)*

### Week 3 — Base · boulder-flavor week

- **Mon** — Hangboard (base) + S&C *(Strength / alactic)*
  - **7/3 Repeaters** — 7s × 6 reps, 20mm edge, 2 sets per grip (half-crimp + open-crimp) · rest 3s within / 3 min between sets · bodyweight · RPE 7.5–8.5
  - **Max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, crisp form · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Weighted pull-ups** — 5 × 5 · 2 min between sets · 75–82% of 1RM total load · RPE 7–8.5
  - **Core** — choose one · 3 × 60–90s plank · or 3 × 10 hanging knee raises · or 3 × 10s L-sit · 60s rest between sets
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Quiet hands · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Technique boulders (Base) *(Skill)*
  - **Thursday max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, before you climb · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Technique boulders** — below your limit · climb each one twice, better the second time · drill: Quiet hands · RPE 6–8 · target: 8 problems
- **Fri** — Rest day
- **Sat** — Flash pyramid (Base) *(Aerobic capacity)* — _Base hard week 3 — more aerobic volume planned than in the first (ADR-0009)_
  - **Flash pyramid** — well below max · pyramid up and down through 2–3 grades · brief rest between problems · RPE 6–7.5 · target today: 22 problems (ramped up from 18)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–90) · *(optional)*

### Week 4 — Base (deload) · sport-flavor week

- **Mon** — Hangboard (base) + S&C *(Strength / alactic)* — _deload: volume −40%, intensity held_
  - **7/3 Repeaters** — 7s × 6 reps, 20mm edge, 2 sets per grip (half-crimp + open-crimp) · Deload: 1 instead of 2 · rest 3s within / 3 min between sets · bodyweight · RPE 7.5–8.5
  - **Max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, crisp form · Deload: 1 instead of 2 · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Weighted pull-ups** — 3 × 5 · 2 min between sets · 75–82% of 1RM total load · RPE 7–8.5
  - **Core** — choose one · 3 × 60–90s plank · or 3 × 10 hanging knee raises · or 3 × 10s L-sit · 60s rest between sets · Deload: drop ~40% volume
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets · Deload: drop ~40% volume; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled · Deload: drop ~40% volume; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets · Deload: drop ~40% volume; Wrist extensor curls: 3 × 20 · 60s rest between sets · Deload: drop ~40% volume; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets · Deload: drop ~40% volume
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Quiet hands · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Route pyramid (Base) *(Aerobic capacity)* — _deload: volume −40%, intensity held_
  - **Thursday max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, before you climb · Deload: 1 instead of 2 · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Route pyramid** — 4-3-2-1 when the target is 10 · walking rest between routes · 1 grade below redpoint · RPE 7–8 · target today: 6 routes (cut from 10)
- **Fri** — Rest day
- **Sat** — ARC — aerobic base *(Aerobic base)* — _deload: volume −40%, intensity held_
  - **ARC (continuous easy climbing)** — 2 sets, just below pump · 10 min rest between sets · OR easy laps (90 min in a full week) · RPE 4–6 · target today: 20 min per set (cut from 30)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–90) · *(optional)*

### Week 5 — Base · boulder-flavor week

- **Mon** — Hangboard (base) + S&C *(Strength / alactic)*
  - **7/3 Repeaters** — 7s × 6 reps, 20mm edge, 2 sets per grip (half-crimp + open-crimp) · rest 3s within / 3 min between sets · bodyweight · RPE 7.5–8.5
  - **Max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, crisp form · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Weighted pull-ups** — 5 × 5 · 2 min between sets · 75–82% of 1RM total load · RPE 7–8.5
  - **Core** — choose one · 3 × 60–90s plank · or 3 × 10 hanging knee raises · or 3 × 10s L-sit · 60s rest between sets
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Flagging · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Technique boulders (Base) *(Skill)*
  - **Thursday max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, before you climb · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Technique boulders** — below your limit · climb each one twice, better the second time · drill: Flagging · RPE 6–8 · target: 8 problems
- **Fri** — Rest day
- **Sat** — Flash pyramid (Base) *(Aerobic capacity)* — _Base hard week 4 — more aerobic volume planned than in the first (ADR-0009)_
  - **Flash pyramid** — well below max · pyramid up and down through 2–3 grades · brief rest between problems · RPE 6–7.5 · target today: 23 problems (ramped up from 18)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–90) · *(optional)*

### Week 6 — Base (deload + retest) · sport-flavor week

- **Mon** — Re-test benchmarks *(Test)* — _retest — benchmarks recalculate after this_
  - **Max 10s hang on 20mm edge** — find heaviest 10s hold (RPE 9.5 cap) · 3–5 min rest between attempts · after 10+ days without hangs, stop with a few seconds in reserve (RPE 8.5)
  - **1RM weighted pull-up** — work up to 1 hard rep · 3–5 min rest between attempts · after 10+ days without pull-ups, keep a rep in reserve (RPE 8.5)
  - **Max boulder grade today** — hardest send in 60 min · RPE · grade below
  - **(optional) Forearm repeater test** — 7/3 to failure on 20mm @ BW · *(optional)*
  - **Hardest climbs** — enter the grade of your hardest boulder and route since the last test · first test? take the last few months · the test saves without them too
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Flagging · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Route pyramid (Base) *(Aerobic capacity)* — _deload: volume −40%, intensity held_
  - **Thursday max hangs (intro)** — 10s, 20mm edge, 3 hangs × 2 sets in all — low-end load, before you climb · Deload: 1 instead of 2 · rest 3 min · 80–85% of max-hang total load · RPE 8–9
  - **Route pyramid** — 4-3-2-1 when the target is 10 · walking rest between routes · 1 grade below redpoint · RPE 7–8 · target today: 6 routes (cut from 10)
- **Fri** — Rest day
- **Sat** — ARC — aerobic base *(Aerobic base)* — _deload: volume −40%, intensity held_
  - **ARC (continuous easy climbing)** — 2 sets, just below pump · 10 min rest between sets · OR easy laps (90 min in a full week) · RPE 4–6 · target today: 20 min per set (cut from 30)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–60) · *(optional)*

### Week 7 — Build · boulder-flavor week

- **Mon** — Hangboard (build) + S&C *(Strength / alactic)*
  - **Max-Weight 10s** — 10s, 20mm edge, 4 hangs × 2 sets in all — leave 1–2s in reserve · rest 3 min · 87–92% of max-hang total load · RPE 8–9
  - **Weighted pull-ups** — 5 × 3 · 3 min between sets · 84–89% of 1RM total load · RPE 8.5–9.5
  - **Core** — choose one · 3 × 10–20s tuck front lever hold · or 3 × 8 hanging leg raises to toes · or 3 × 10s L-sit · 60s rest between sets · increase hold time or reps week to week as each becomes controlled
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Turn-and-reach · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Limit Bouldering (Build) *(Strength)*
  - **Thursday max hangs** — 10s, 20mm edge, 3 hangs × 2 sets in all — leave 1–2s in reserve · rest 3 min · 87–92% of max-hang total load · RPE 8–9
  - **Limit boulders** — make the first one dynamic, on big holds with a good landing · 3–5 attempts each · 3–5 min rest · RPE 8.5–9.5 · target: 4 problems (3–5)
- **Fri** — Rest day
- **Sat** — Boulder triples + open climb *(Anaerobic capacity)*
  - **Boulder triples (4×4)** — 4 boulders back-to-back = 1 set · 4 min rest between sets · 2–3 grades below max · RPE 8.5–9.5 · target today: 2 sets (cut from 4)
  - **Open climbing (technique)** — mileage on submax problems · RPE 6–7.5 · target today: 25 min (cut from 40) · *(optional)*
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–60) · *(optional)*

### Week 8 — Build · sport-flavor week

- **Mon** — Hangboard (build) + S&C *(Strength / alactic)*
  - **Max-Weight 10s** — 10s, 20mm edge, 4 hangs × 2 sets in all — leave 1–2s in reserve · rest 3 min · 87–92% of max-hang total load · RPE 8–9
  - **Weighted pull-ups** — 5 × 3 · 3 min between sets · 84–89% of 1RM total load · RPE 8.5–9.5
  - **Core** — choose one · 3 × 10–20s tuck front lever hold · or 3 × 8 hanging leg raises to toes · or 3 × 10s L-sit · 60s rest between sets · increase hold time or reps week to week as each becomes controlled
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Turn-and-reach · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Limit Bouldering (Build) *(Strength)*
  - **Thursday max hangs** — 10s, 20mm edge, 3 hangs × 2 sets in all — leave 1–2s in reserve · rest 3 min · 87–92% of max-hang total load · RPE 8–9
  - **Limit boulders** — make the first one dynamic, on big holds with a good landing · 3–5 attempts each · 3–5 min rest · RPE 8.5–9.5 · target: 4 problems (3–5)
- **Fri** — Rest day
- **Sat** — 60/60 threshold intervals (Build, Sat) *(Aerobic power)*
  - **60/60 intervals** — 60s moderately hard climbing / 60s rest · stop before the deep pump (never above 8.5) · RPE 7–8.5 · target: 20 min (10–30)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–60) · *(optional)*

### Week 9 — Build · boulder-flavor week

- **Mon** — Hangboard (build) + S&C *(Strength / alactic)*
  - **Max-Weight 10s** — 10s, 20mm edge, 4 hangs × 2 sets in all — leave 1–2s in reserve · rest 3 min · 87–92% of max-hang total load · RPE 8–9
  - **Weighted pull-ups** — 5 × 3 · 3 min between sets · 84–89% of 1RM total load · RPE 8.5–9.5
  - **Core** — choose one · 3 × 10–20s tuck front lever hold · or 3 × 8 hanging leg raises to toes · or 3 × 10s L-sit · 60s rest between sets · increase hold time or reps week to week as each becomes controlled
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Target practice · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Max hangs + Limit Bouldering (Build) *(Strength)*
  - **Thursday max hangs** — 10s, 20mm edge, 3 hangs × 2 sets in all — leave 1–2s in reserve · rest 3 min · 87–92% of max-hang total load · RPE 8–9
  - **Limit boulders** — make the first one dynamic, on big holds with a good landing · 3–5 attempts each · 3–5 min rest · RPE 8.5–9.5 · target: 4 problems (3–5)
- **Fri** — Rest day
- **Sat** — Boulder triples + open climb *(Anaerobic capacity)*
  - **Boulder triples (4×4)** — 4 boulders back-to-back = 1 set · 3:55 rest between sets · 2–3 grades below max · RPE 8.5–9.5 · target today: 2 sets (cut from 4)
  - **Open climbing (technique)** — mileage on submax problems · RPE 6–7.5 · target today: 25 min (cut from 40) · *(optional)*
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–60) · *(optional)*

### Week 10 — Peak · sport-flavor week

- **Mon** — Hangboard (peak) + S&C *(Strength / alactic)*
  - **7-53 protocol** — 7s, 20mm edge, 3 hangs × 3–4 sets in all · rest 53s within set, 3 min between sets · 92–96% of max-hang total load · RPE 9–9.5
  - **Weighted pull-ups** — 5 × 2 · 3 min between sets · 88–90% of 1RM total load · RPE 9–9.5
  - **Core** — choose one · 3 × 10–20s tuck front lever hold · or 3 × 8 hanging leg raises to toes · or 3 × 10s L-sit · 60s rest between sets · increase hold time or reps week to week as each becomes controlled
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Target practice · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — 30/30 lactic sharpening (Peak) *(Anaerobic lactic)*
  - **30/30 intervals** — 30s all-out / 30s rest × 6 = 1 set · 3:50 between sets · deep pump expected, stop when movement degrades · RPE 9.5–10 · target: 2 sets (2–3)
- **Fri** — Rest day
- **Sat** — Lead comp simulation (Peak) *(Sport-specific)*
  - **Unseen routes — single-attempt simulation** — unseen (or long-unseen) routes · brief preview only, no beta rehearsal · one onsight-style attempt each · full rest between routes · RPE 9–9.5 · target today: 1 route (cut from 2)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–60) · *(optional)*

### Week 11 — Peak · boulder-flavor week

- **Mon** — Hangboard (peak) + S&C *(Strength / alactic)*
  - **7-53 protocol** — 7s, 20mm edge, 3 hangs × 3–4 sets in all · rest 53s within set, 3 min between sets · 92–96% of max-hang total load · RPE 9–9.5
  - **Weighted pull-ups** — 5 × 2 · 3 min between sets · 88–90% of 1RM total load · RPE 9–9.5
  - **Core** — choose one · 3 × 10–20s tuck front lever hold · or 3 × 8 hanging leg raises to toes · or 3 × 10s L-sit · 60s rest between sets · increase hold time or reps week to week as each becomes controlled
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets; Wrist extensor curls: 3 × 20 · 60s rest between sets; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Straight-arm traverse · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Limit Bouldering (Peak) *(Strength → Power)*
  - **Limit boulders** — make the first one dynamic, on big holds with a good landing · limit sequences of 3–5 moves · 4–8 attempts each · 3–5 min rest · stop when power drops (~20–30 min) · RPE 9–9.5 · target: 2 sequences (1–3)
- **Fri** — Rest day
- **Sat** — Boulder comp simulation (Peak) *(Strength / Power)*
  - **Unseen problems — comp rounds** — unseen (or long-unseen) problems · one round each, ~4 min limit · max 4–5 attempts per problem, no beta rehearsal · full rest between rounds · RPE 8.5–9.5 · target today: 2 problems (cut from 4)
- **Sun** — Optional: easy open climb or rest *(Aerobic base)*
  - **Easy open climbing (optional)** — mileage well below max · RPE 4–6 · target: 60 min (45–90) · *(optional)*

### Week 12 — Taper · sport-flavor week

- **Mon** — Hangboard (taper) + S&C *(Strength / alactic)* — _taper: volume cut, intensity held_
  - **Near-max hangs (taper touch)** — 10s, 20mm edge, 2–3 hangs × 1 set in all — short & crisp, stop fresh · rest 3 min · 90–94% of max-hang total load · RPE 8.5–9
  - **Weighted pull-ups** — 2 × 2 · 3 min between sets · 87–90% of 1RM total load · RPE 9–9.5
  - **Core** — choose one · 3 × 10–20s tuck front lever hold · or 3 × 8 hanging leg raises to toes · or 3 × 10s L-sit · 60s rest between sets · Taper: drop ~40% volume
  - **S&C / press & shoulder block** — Push-ups: 3 × 15–25 · 60–90s rest between sets · Taper: drop ~40% volume; Pike push-ups: 3 × 8–12 · 60–90s rest between sets · 1–2 reps in reserve · full lockout, reach/shrug tall at the top (serratus) · progress by elevating the feet toward a wall handstand push-up as these become controlled · Taper: drop ~40% volume; Band cactus (external rotation): 3 × 10–15 · 60–90s rest between sets · Taper: drop ~40% volume; Wrist extensor curls: 3 × 20 · 60s rest between sets · Taper: drop ~40% volume; Farmer's carry: 3 × 20–30 steps · 60–90s rest between sets · Taper: drop ~40% volume
- **Tue** — Light: mobility or skill drills
  - **15–20 min mobility** — shoulders, hips, wrists
  - **Skill drill (optional, no fingers)** — the drill of these two weeks, or another one · drill: Straight-arm traverse · *(optional)*
  - **Short antagonist/shoulder block** — Wrist extensor curls: 3 × 20 · 60s rest between sets; Band cactus (external rotation): 2 × 12–15 · 45–60s rest between sets
- **Wed** — Rest day
- **Thu** — Comp-format touch — sport (Taper) *(Sport-specific)* — _taper: volume cut, intensity held_
  - **Unseen-route touches — comp touch** — ideally unfamiliar routes · brief preview only (no beta rehearsal), one attempt each · full rest between · RPE 8–9 · target today: 2 routes (cut from 4)
- **Fri** — Rest day
- **Sat** — **Full rest — goal day tomorrow**
- **Sun** — 🏁 **Goal / comp day** *(with a comp date the app shows “Comp day” and no session, without one “Optional: easy open climb or rest”)*

_Here the goal is the Sunday of week 12. With a comp on another weekday, the last week ends on the comp instead (ADR-0028). The day before is always full rest (ADR-0007)._
