# Soften Peak phase to match an intermediate athlete's recovery capacity

The original Peak phase (weeks 10–11) was modelled on advanced/elite playbooks (Anderson brothers, Lattice peaking templates): three Mondays/week stacking 7-53 hangboard at 85–95% max-hang + weighted pull-ups at 85–95% 1RM + campus 1-5-9 / bumps, plus limit bouldering and 4×4 route circuits at RPE 9–9.5 on Thu/Sat. **For the actual athlete using this app (V5–V6 / 7a, ~3 years experience) this exceeds connective-tissue recovery ceiling.** Sjöman et al. 2023 (Wilderness Environ Med, PMID 37550103, n=434) found a statistically significant injury association (p=0.03) in climbers with <6 years experience at 7a+ performing regular high-intensity fingerboard training — exactly this profile. Independent coaching consensus (Gresham/Climbing.com, Hörst/TFC) also places the campus-board floor at "approximately V6" for *basic* moves, putting 1-5-9 a tier above the athlete's level.

We therefore soften Peak as follows:

- **Remove campus 1-5-9 / bumps entirely.** Replace with basic ladders only (1-3-5, matched feet) capped at 2–3 attempts per set, or omit campus from Peak altogether.
- **Cap weighted pull-ups at 85–90% 1RM** (was 85–95%). The 95% ceiling adds marginal neural gain at meaningful shoulder-joint cost.
- **Reduce limit-boulder volume.** Was "3–5 problems × 3–5 attempts × 2–3 sets". Now: 1–3 V7 move-sequences, 4–8 attempts each, stop when power drops. ~20–30 min of actual attempts.
- **Do not stack max stimuli in one session.** Hangboard 7-53 and campus work must not appear in the same session at max RPE.

The 7-53 hangboard protocol itself is kept as-is — it's the right tool for Peak; the issue was session density, not the protocol.

Trade-off: the athlete gives up the theoretical maximal peaking stimulus in exchange for measurably lower injury risk. For a single-user recreational app where one tendon injury wipes out the entire cycle, this is the correct trade.

## Sources
- Sjöman AE et al. *Wilderness Environ Med.* 2023;34(4):435–441. PMID 37550103.
- Hörst E. trainingforclimbing.com — campus prerequisites, tendon recovery timelines, 7-53 protocol guidance, limit bouldering guide.
- Gresham N. climbing.com — Phases 3, 5, 8 of the year-long training plan.
- López-Rivera & González-Badillo. *J Hum Kinet.* 2019;66:183–195. PMID 30988852.
- Mundry S et al. *Sci Rep.* 2021;11:13530. PMID 34188125.

## Addendum (2026-07-02) — implementation status & re-adjudication

This ADR was accepted as a docs-only change and **was never implemented** — `js/program.js` kept the original pre-ADR Peak prescriptions (tracked as KG-B1 in `../knowledge-gaps.md`). Before implementing, the four decisions were re-checked against the verified research corpus (`../research/verified-findings.md`):

- **Campus removal — confirmed, and strengthened.** The verified campus-readiness benchmarks (2–5 yr experience, V5–V6 ability, 15–20 strict pull-ups, 1-2-3-4-5 ladder without matching) put this athlete *at the floor* of campus readiness, not above it; the intermediate entry protocol is 2 sets × 2 reps of basic movements on big rungs. Addition beyond the original ADR: the basic-ladder prescription now carries an explicit **readiness gate** ("15–20 strict pull-ups + 1-2-3-4-5 ladder without matching · skip on any finger tweak").
- **Pull-up cap 85–90% — confirmed.** Peaking research holds intensity but prioritizes freshness; nothing in the corpus supports a 95% ceiling for this profile.
- **Reduced limit volume — confirmed.** Verified limit-bouldering guidance: 3–5 move problems, ~100% quality efforts, end the session before power drops ("fatigue has no place in limit bouldering").
- **No max-stimulus stacking — confirmed.** Lattice peak-phase guidance: short, intense sessions so the athlete stays recruited *and* rested. Campus is removed from Peak Mondays entirely (7-53 + max pull-ups remain); Thursday keeps the only Peak campus exposure, as gated basic ladders at RPE ≤9.

Implemented in `js/program.js` (`pullupPrescription`, `buildMonHangboard`, `buildThuMain` peak-boulder, `buildSatMain` peak-boulder) with regression tests in `tests/index.html` (`[ADR-0001]` cases). Closes **KG-B1** / **KG-D1**.

## Addendum (2026-07-17) — the 90% pull-up cap is now literally true

[ADR-0013](0013-total-load-intensity-convention.md) switched percentage prescriptions from %-of-added-weight to %-of-total-system-load. Under the old added-only math, this ADR's "cap weighted pull-ups at 85–90% 1RM" actually landed at ~94–97% of true 1RM — the cap was real in the code's own units but not in the units this ADR reasons in. Peak's pull-up band is now `[0.88, 0.90]` of total load (see `pullupPrescription('peak')` in `js/program.js`), so the 90% ceiling this addendum discusses is now the actual percentage applied, not a mislabelled added-weight fraction.

## Addendum (2026-12-24) — a dynamic problem instead of campus, outside bouldering plans (IB-018)

Built on a recommendation. It goes live only with the athlete's yes. Adjudicates KG-B33.

A hybrid plan had the campus board once a cycle, on Peak's bouldering Thursday (week 11 of 12): four to six goes, without a build-up, ten days before the goal. That was so at every plan length, because Peak is always two weeks. Only without a belayer on both Peak Thursdays did it come twice. Our own sources want it once or twice a week, in phases of three to six weeks ([verified-findings](../research/verified-findings.md)). One session trains too little to matter, yet loads the fingers. And nothing in the plan trained dynamic moves, not even one of the 19 drills.

- **A hybrid or a sport plan has no campus board.** This ADR allowed that from the start: "or omit campus from Peak altogether".
- **The first problem of a limit-bouldering Thursday is a dynamic one instead, on big holds with a good landing.** It is one of the day's problems, so the session gets no longer. In a hybrid plan that is every Thursday of Build and one of the two in Peak: weeks 7, 8, 9 and 11 of 12. An 8-week plan has two or three such days, a 24-week plan seven.
- **Not on a day with less volume:** a recovery week, also one taken early, the first week back from a break if it has fewer sets ([ADR-0031](0031-time-off-in-steps-of-total-load.md), point 7), or a Lighter day. In Peak such a day has only one sequence left, and that would be the dynamic one.
- **In a sport plan** limit bouldering comes only on a Thursday without a belayer ([ADR-0027](0027-lead-or-bouldering-by-belayer.md)). In Peak that day had campus too, so it changes the same way.
- **A bouldering plan stays as it was.** There campus has a build-up, with light ladders on every Build Monday, and it comes in both Peak weeks.
- **Not with a sore finger** (pain of 3 or more, or "worse this morning"), **nor during a finger-tweak return.** Catching a hold is a jolt for the finger, like the campus board that a return switches off ([ADR-0017](0017-finger-tweak-return-state.md)). The page opens before the day's check-in, so without one the last answer of the past week counts.
- **This settles IB-130**, campus ladders that stay on the page when a finger hurts, for every plan but a bouldering one. There the ladders stay, with "Skip entirely on any finger tweak" under them.
- **Thursday stays a hard finger day**, because limit boulders count as one ([ADR-0016](0016-weekly-finger-density-guard.md)).
- **A Peak Thursday that was logged with campus keeps it** (`hadCampus`). The new one has its own id, `thu-limit-peak`. A Build Thursday from before keeps its exercises and only gets the new line in its text.

It is an app convention, unvalidated. The studies were read as search summaries only: two campus sessions a week for five weeks improved bouldering in about 16 advanced to elite climbers ([jssm 20-438](https://www.jssm.org/jssm-20-438.xml-Fulltext)), and in World Cups more than half of the cruxes were dynamic ([summary](https://econpapers.repec.org/RePEc:taf:rpanxx:v:21:y:2021:i:3:p:409-420)). Nothing was found at this athlete's level.

Considered and rejected: keep campus and build up to it with easy ladders on Build Mondays. That adds load right after the hard hangs, which went from 8 to 14 a week in Build ([ADR-0026](0026-light-no-hangs-daily-second-hard-hang-day.md)). For an athlete who already campuses regularly it is the better choice.

Pinned by the `[IB-018]` cases in `tests/cases/04-program-core.js`.
