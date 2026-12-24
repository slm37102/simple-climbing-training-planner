# Thursday and Saturday are lead or bouldering, depending on the belayer

**Status:** Implemented 2026-12-23 in [PR #98](https://github.com/slm37102/simple-climbing-training-planner/pull/98). Decided by the athlete that day, without a grill: lead climbing for the 7b goal, up to 2 or 3 lead sessions a week when a belayer is available, with a bouldering session in its place when not. Graduated from IB-008; adjudicates KG-B29.

## Context

One of the two G1 goals is 7b, but a hybrid Build block has no lead climbing in it. Thursday is always limit bouldering, and Saturday alternates boulder triples with 60/60 intervals ([ADR-0010](0010-hybrid-within-week-mixing.md)). None of these train pacing, clipping, resting on a route or falling. [deep-audit §3](../deep-audit.md) confirmed that gap for Build, and only for Build.

A fixed lead day doesn't solve it. Lead needs a second person, and the plan can't know when there is one.

## Decision

**On Thursday and Saturday, Today asks "Belayer today?"** Yes gives the day's lead version, no its bouldering version. Unanswered, the day is exactly what it was before. A second tap takes the answer back, and a coming day can be answered ahead. Boulder-focus plans don't ask.

| Phase | Thursday with a belayer | Saturday with a belayer |
|---|---|---|
| Base | Route pyramid | ARC, as easy lead laps |
| Build | **Redpoint practice:** 2–4 goes, 20+ min rest, RPE 8.5–9.5 | **Double route laps:** 5 sets, at least 10 min rest, RPE 7–8.5 |
| Peak | **Redpoint practice**, RPE 9–9.5 | Redpoint session, or the lead comp simulation |
| Taper | Project routes, or the comp touch | Route mileage |

- **Without a belayer**, the day is the session a boulder-focus plan has there. (Since 2026-12-24 without its campus board, and with a dynamic problem first: [ADR-0001](0001-soften-peak-phase-for-intermediate-athlete.md), last addendum.)
- **Only the bold sessions are new.** The others are the app's own sport sessions. They keep every number and gain a line or two on how to lead them.
- **Sunday can be the third lead day**, still easy and optional. Only its how-to changes, not its effort or length.
- **A week still has at most two hard days at full volume.** The finger-density guard ([ADR-0016](0016-weekly-finger-density-guard.md)) counts Thursday as it was answered.
- **Logging locks the answer.** Results are matched to exercises by their place in the list, so switching afterwards would file a redpoint go under limit boulders. Clearing the entries unlocks it. Thursday's hangs ([ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md)) don't lock it: every version opens with the same ones, so they keep their place when the answer changes.

## Where the content comes from

- **Double route laps** are Lattice's protocol (`research/verified-findings.md` L463): climb a route, lower, climb it again straight away, 1–2 grades below onsight, 5 sets, at least 10 minutes' rest. The source gives no RPE. **7–8.5 is this app's reading**, the same band as the 60/60, and it is the safer one. The source says to try hard on the second lap, and another finding (L1023) wants power-endurance work close to failure. But this Saturday comes 48 hours after a hard Thursday, and [ADR-0006](0006-power-endurance-two-band-model.md) keeps Build below the deep pump.
- **Redpoint practice** is the app's Peak redpoint session. Long rests are supported; "2–4 goes" is author judgment ([prescription research](../research/climbing-kind-exercise-prescriptions.md), Tier 3). In Build it has the RPE band of the limit bouldering it replaces.
- **The cues are coaching convention**, not measured doses: plan the rests and clipping stances from the ground, climb the hard parts fast, shake out at every rest, don't grab the draw ([technique-drill research](../research/technique-drill-candidates.md) §3.3, §4.2, §4.3, §5.2). Every cue to commit starts with "when the fall is clean".

## What it trades

- **In hybrid Build, a lead Thursday replaces the week's limit bouldering.** ADR-0010 made it weekly on purpose, for max strength and power. Answer yes every Thursday, and the V7 goal loses its hardest climbing for the whole block. The case for route-specific work is itself only coaching consensus, so this stays the athlete's call, one day at a time.
- **In hybrid Base, a no on a route week costs an aerobic day.** The Thursday route pyramid becomes boulder projecting (since [ADR-0030](0030-base-technique-thursday-and-set-drill.md): technique boulders), which leaves Saturday as the week's only aerobic session besides the optional Sunday. Leaving the question open keeps the pyramid.
- **In Peak, a lead Thursday has no 30/30 intervals.**
- **In a sport Build, either answer makes Thursday a hard day**, which the 60/60 is not. An unanswered Saturday 4×4 then gets its volume cut. *Note, 2026-12-25:* the answer no longer decides that. Thursday's own hangs ([ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md)) make it a hard day already, so the 4×4 is cut whenever Thursday has them.

## Considered and rejected

- **Call the 60/60 a lead session**, the audit's low-cost fix. Intervals train endurance, not clipping, pacing or falling.
- **One setting for the week or the plan.** Whether there is a belayer is known per day.
- **Lead unless told otherwise.** The plan would ask for a session nobody can do alone.
- **A lead day on top of the week.** Monday's hangs, Thursday, Saturday and the optional Sunday already make four finger days, the most the evidence allows (L917).
- **30/30s on a rope.** All-out 30-second efforts with 30 seconds off leave no room for clipping and lowering.

## Consequences

- The answer is `belayer` on the day record: `true`, `false`, or `null` once taken back. No schema change. It syncs in the same record as the day's entries, so the two can't come apart.
- A day with only an answer was planned, not trained. The Log doesn't list it, Profile doesn't count it as logged, and the missed-session check ([ADR-0008](0008-missed-session-replanning.md)) still counts it as missed.
- `styleFlavor` can now be `'lead'`. The week's own `flavor` ignores the answer.
- The anti-style cue (KG-A10) follows the session, so a "no" in a sport plan now shows it in Base and Build.

Pinned by the `[IB-008]` cases in `tests/cases/` (02, 03, 05, 09 and 13).
