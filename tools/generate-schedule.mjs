// Regenerate the "Generated 12-Week Schedule" section of docs/training-plan.md
// from the app's real Program module (js/program.js). Run from the repo root:
//
//   node tools/generate-schedule.mjs
//
// No flag needed — the .mjs extension already tells Node to treat this file
// (and its imports from js/*.js, which the browser also loads as ES modules)
// as ESM, regardless of the repo having no package.json. The script replaces
// everything from the section marker to end-of-file; content above the marker
// is untouched. Uses a nominal Monday start so day-of-week slots resolve
// exactly as in the app; dates themselves are not shown.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Program } from '../js/program.js';
import { addDays } from '../js/dates.js';
import { unitLabel } from '../js/exercise-inputs.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOC_PATH = join(REPO_ROOT, 'docs', 'training-plan.md');
const MARKER = '## Generated 12-Week Schedule';

const START = '2024-01-01'; // a Monday — only used to resolve weekday slots
const plan = { focus: 'hybrid', settings: { cycleWeeks: 12, peakType: 'comp', anchorMode: 'startDate', startDate: START } };
const WEEKS = 12;

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function pct(range) {
  if (!range) return null;
  return `${Math.round(range[0] * 100)}–${Math.round(range[1] * 100)}%`;
}

function targetBit(ex) {
  const t = ex.prescribedTarget;
  if (!t) return null;
  const label = unitLabel(t.value, t.unit);
  if (ex.originalTarget && ex.originalTarget.value !== t.value) {
    return `target today: ${t.value} ${label} (cut from ${ex.originalTarget.value})`;
  }
  if (ex.rampedFrom && ex.rampedFrom.value !== t.value) {
    return `target today: ${t.value} ${label} (ramped up from ${ex.rampedFrom.value})`;
  }
  return `target: ${t.value} ${label}`;
}

function exLine(ex) {
  const bits = [];
  if (ex.kind === 'hangboard') {
    bits.push(`${ex.hang}, ${ex.sets}`.replace(/\s+/g, ' '));
    if (ex.rest) bits.push(`rest ${ex.rest}`);
    if (ex.loadPctRange) bits.push(`${pct(ex.loadPctRange)} of max-hang total load`);
    else bits.push('bodyweight');
  } else if (ex.kind === 'pullup') {
    bits.push(`${ex.reps}`);
    if (typeof ex.prescribedSets === 'number' && `${ex.prescribedSets} × ${ex.prescribedReps}` !== ex.reps.replace(/\s/g, ' ')) {
      bits.push(`(sets today: ${ex.prescribedSets} × ${ex.prescribedReps})`);
    }
    if (ex.rest) bits.push(ex.rest);
    if (ex.pctRange) bits.push(`${pct(ex.pctRange)} of 1RM total load`);
  } else if (ex.kind === 'antagonist-block') {
    bits.push(ex.items.map(i => `${i.name}: ${i.prescribed}`).join('; '));
  } else if (ex.prescribed) {
    bits.push(ex.prescribed);
  }
  if (ex.drill) bits.push(`drill: ${ex.drill.name}`);
  if (ex.rpeRange) bits.push(`RPE ${ex.rpeRange[0]}–${ex.rpeRange[1]}`);
  const target = targetBit(ex);
  if (target) bits.push(target);
  if (ex.optional) bits.push('*(optional)*');
  return `  - **${ex.name}** — ${bits.join(' · ')}`;
}

function sessionBlock(dayName, s) {
  if (s.isRest) {
    const label = s.sessionId === 'rest-pre-goal' ? '**Full rest — goal day tomorrow**' : 'Rest day';
    return [`- **${dayName}** — ${label}`];
  }
  const flags = [];
  if (s.deloadNote) flags.push('deload: volume −40%, intensity held');
  if (s.taperNote) flags.push('taper: volume cut, intensity held');
  if (s.rampNote) flags.push(s.rampNote.replace(/\.$/, '') + ' (ADR-0009)');
  if (s.isRetest) flags.push(s.cycleStart ? "strength test — sets this cycle's loads" : 'retest — benchmarks recalculate after this');
  const head = `- **${dayName}** — ${s.label}${s.energySystem && s.energySystem !== '—' ? ` *(${s.energySystem})*` : ''}${flags.length ? ` — _${flags.join('; ')}_` : ''}`;
  return [head, ...s.exercises.map(exLine)];
}

const out = [];
out.push(MARKER + ' (hybrid focus, comp peak)');
out.push('');
out.push('> **Auto-generated from `js/program.js`** (`Program.build`, default 12-week cycle, `focus: hybrid`, `peakType: comp`).');
out.push('> Regenerate with `node tools/generate-schedule.mjs` after changing `js/program.js` — do not hand-edit this section.');
out.push('> Loads show the prescribed **% of total system load** (bodyweight + benchmark — ADR-0013); the app converts these to added kg from your benchmarks and applies targets-hit progression / auto-adjust / readiness / layoff-decay on the day (ADR-0009).');
out.push('> Deload/taper volume cuts and the Base aerobic volume ramp are shown already applied. Every training day starts with the warm-up from `js/warmup.js`, light no-hangs included, and ends with its cool-down. Rest days have the light no-hangs too, except the day before the goal (ADR-0026).');
out.push('');

for (let wk = 1; wk <= WEEKS; wk++) {
  const monSession = Program.build(plan, addDays(START, (wk - 1) * 7));
  const { phase, deload, retest, flavor } = monSession;
  const tags = [];
  if (deload && retest) tags.push('deload + retest');
  else if (deload) tags.push('deload');
  out.push(`### Week ${wk} — ${phase[0].toUpperCase()}${phase.slice(1)}${tags.length ? ` (${tags.join(', ')})` : ''} · ${flavor}-flavor week`);
  out.push('');
  for (let d = 0; d < 7; d++) {
    const dayIdx = (wk - 1) * 7 + d;
    const s = Program.build(plan, addDays(START, dayIdx));
    if (dayIdx === WEEKS * 7 - 1) {
      out.push(`- **${DAY_NAMES[d]}** — 🏁 **Goal / comp day** *(with a comp date the app shows “Comp day” and no session, without one “${s.label}”)*`);
      continue;
    }
    out.push(...sessionBlock(DAY_NAMES[d], s));
  }
  out.push('');
}

out.push('_Here the goal is the Sunday of week 12. With a comp on another weekday, the last week ends on the comp instead (ADR-0028). The day before is always full rest (ADR-0007)._');
out.push('');

const doc = readFileSync(DOC_PATH, 'utf8');
const idx = doc.indexOf(MARKER);
if (idx === -1) throw new Error(`Marker "${MARKER}" not found in ${DOC_PATH}`);
writeFileSync(DOC_PATH, doc.slice(0, idx) + out.join('\n'));
console.log(`Regenerated "${MARKER}" section of ${DOC_PATH}`);
