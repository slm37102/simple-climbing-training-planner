// The guides the pages point to. They open over the page and come with the app, because a sore
// finger is noticed at the gym, where there may be no signal. They are the short form of
// docs/return-from-tweak.md and docs/end-of-cycle-review.md, which hold the sources and are not
// on the site: a change to one belongs in the other too.
import { openScreen, screenHtml } from '../ui.js';

// The whole of return-from-tweak.md §4: this is where a tweak hands over to a professional,
// so the list must not be thinner than there. The red-flag screen asks the same list.
export const RED_FLAGS = [
  'You heard or felt a <b>pop or snap</b> when it happened',
  '<b>Swelling</b> that is more than mild, or keeps coming back',
  '<b>Bruising</b>',
  '<b>Bowstringing</b>: the tendon lifts away from the bone when you load the finger',
  '<b>Pain at rest</b>, or the finger has lost <b>strength</b> or range of motion',
  '<b>Sharp pain for more than 1–2 weeks</b>, numbness or tingling, or a finger that locks or catches'
];

const FINGER_TWEAK = `
  <p>For a finger that got sore, not for an injured one. This is not medical advice.</p>
  <h2>Stop and have it checked if</h2>
  <ul class="tweak-flags">${RED_FLAGS.map(flag => `<li>${flag}</li>`).join('')}</ul>
  <p>Tick one of them when the app asks, and your plan has no finger training until you tap that the finger has been checked.</p>
  <h2>Can you load it today?</h2>
  <p>Rate the pain from 0 to 10 while you climb, afterwards and the next morning.</p>
  <ul>
    <li><b>0–2:</b> carry on with the step you are on.</li>
    <li><b>3–5:</b> hold the load where it is.</li>
    <li><b>Above 5, or worse the next morning:</b> no finger training today, and go back a step.</li>
    <li><b>More pain or stiffness than last week:</b> go back a step. If it doesn't get better, have it checked.</li>
  </ul>
  <h2>Three steps back to normal</h2>
  <p>Change the grip before anything else. An open hand hardly loads the pulley, and a full crimp loads it most.</p>
  <ol>
    <li><b>Open hand on big holds.</b> 3–5 easy hangs of 30–45 seconds at 20–40% effort. No crimping yet.</li>
    <li><b>Slow eccentrics,</b> still open-handed, once step 1 is free of pain: let the fingers open slowly against a light load.</li>
    <li><b>Back to crimping.</b> Half crimp first. Full crimp last, and only without any pain or swelling.</li>
  </ol>
  <p>Do fewer sets as well, by feel. Nobody has measured how many a tweaked finger can take.</p>
  <h2>Adding load again</h2>
  <ul>
    <li>Add 2–5% a week once the step you are on doesn't hurt.</li>
    <li>Easy hangs are not lost training: in healthy climbers they built about as much finger strength as hard ones.</li>
    <li>Nobody knows how many days a finger needs. Go by the pain, not by the calendar.</li>
  </ul>
  <h2>What the app does</h2>
  <p>A finger-tweak return caps your hangs, keeps them open-handed and switches off campus and dynamic moves, max-hang tests and Thursday's hangs. Half-crimp comes back first, under the same cap, and the rest after two hang Mondays in a row without pain. The cap is an upper limit, so start lower if the finger asks for it. Your climbing and the number of sets stay as they are in the plan, so keep those easy by feel. The three steps are up to you.</p>
  <p class="muted">How sure is this? What the grip does to the pulley has been measured. The pain limits come from a study on the Achilles tendon. The steps, weeks and percentages are what coaches and therapists agree on, and nobody has tested them on tweaked fingers.</p>`;

const CYCLE_REVIEW = `
  <p>Go through these with your Log at hand. Most of them are judgement calls, not tested rules.</p>
  <h2>1. Your tests</h2>
  <ul>
    <li>Compare the last tests of this cycle with the ones that opened it: hang, pull-up and hardest climbs (the Log lists them under Charts). Write down the difference.</li>
    <li>Have you done the retest that Today offers in the week after the plan ends? You are rested then, so it is the fairest number of the cycle. During a finger-tweak return there is none, so skip it and don't test on your own.</li>
    <li>Lower than before? After a break, an illness or a busy time that is no surprise. Without one, something in the plan should change.</li>
    <li>Flat or lower for the second cycle in a row? Then change something in the points below.</li>
  </ul>
  <h2>2. The same again?</h2>
  <ul>
    <li>The app repeats its sessions every cycle. After two cycles with the same hangs and pull-ups, think about another edge, hang time or rhythm.</li>
    <li>Did the 60/60 and 30/30 intervals feel routine by the end? Then do more of them next time, up to 30 minutes and up to 3 sets. Leave the rests as they are.</li>
    <li>The app sets a new footwork or body-position drill every two weeks. Was it route reading, pacing or nerves that held you back? Then pick those drills on Tuesdays.</li>
  </ul>
  <h2>3. What holds you back</h2>
  <ul>
    <li>Profile compares your hang with what is usual for your target grade, and your pull-ups with the point from which more strength hardly helps. Strength explains only a small part of a grade, so take both as a hint.</li>
    <li>Is it something else than last cycle? Then a plan that is two weeks longer can help: the added weeks go to Base and Build.</li>
    <li>Is bouldering or sport climbing behind? A cycle with only that focus gives it more than a hybrid one.</li>
  </ul>
  <h2>4. How hard was Peak?</h2>
  <ul>
    <li>Peak is softer here than in the published plans, to protect your fingers. Reaching V7 or 7b+ is the point to look at that again. Until then, leave it.</li>
    <li>Did you tweak a finger in Peak, or nearly? Then keep it as it is or make it easier, whatever your grades say.</li>
  </ul>
  <h2>5. The next cycle</h2>
  <ul>
    <li><b>Focus:</b> hybrid, bouldering or sport. Pick the one that helps what is behind.</li>
    <li><b>Goal:</b> a fixed date or an open start. The taper takes one week for a comp and two for a trip or a project.</li>
    <li><b>Length:</b> longer for more Base and Build, shorter for a goal that is close. Above 20 weeks the plan has two blocks of Base and Build.</li>
    <li>Write down in one sentence what the next cycle is for, where you will see it on the first day.</li>
  </ul>`;

export const GUIDES = {
  'finger-tweak': { title: 'After a finger tweak', body: FINGER_TWEAK },
  'cycle-review': { title: 'Before the next cycle', body: CYCLE_REVIEW }
};

export const guideButton = (guide, label, className = 'ghost') =>
  `<button type="button" class="${className}" data-guide="${guide}">${label}</button>`;

// One listener for all of them, so that no page can show such a button without it working.
document.addEventListener('click', e => {
  const guide = e.target.closest('[data-guide]')?.dataset.guide;
  if (!guide) return;
  openScreen('guideTitle', screenHtml({
    id: 'guideTitle',
    ...GUIDES[guide],
    foot: '<button type="button" class="primary" data-close>Close</button>'
  })).dataset.guideScreen = guide;
});
