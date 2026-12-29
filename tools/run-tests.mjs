// Headless CLI runner for the in-browser smoke suite (tests/index.html).
// Run from the repo root:
//
//   node tools/run-tests.mjs
//   node tools/run-tests.mjs --webkit   (in the engine of Safari, see runInWebKit)
//
// Exit code 0 when every case passes, 1 on any failure or setup error — so it
// drops straight into CI or a pre-push hook.
//
// IB-035: the suite has always been browser-only — open tests/index.html and
// read the summary by eye. This does NOT add a test framework: tests/cases/*.js
// and tests/harness.js are untouched, and the app still ships with zero runtime
// deps. It only *drives* the existing suite — serves the repo, loads the page in
// headless Chromium via Playwright, waits for harness.js to write #summary, and
// reports the result. Playwright is an optional dev/CI tool (not an app dep); if
// it or a browser is missing the runner says exactly how to install it and exits
// non-zero rather than failing obscurely. The Playwright-MCP browser (see the
// `test` skill) is still the tool for interactive/e2e work — this is for "did I
// break anything" in one command.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html',
  '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

// Resolve Playwright from the local install, a global one, or bail with help.
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const name of ['playwright', 'playwright-core']) {
    try { return require(name); } catch { /* try next */ }
  }
  try {
    const { execSync } = require('node:child_process');
    const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
    for (const name of ['playwright', 'playwright-core']) {
      const p = join(globalRoot, name);
      if (existsSync(p)) return require(p);
    }
  } catch { /* npm not on PATH — fall through to the help message */ }
  return null;
}

// Launch headless Chromium. Try Playwright's own resolution first; fall back to
// an explicit executable (PW_CHROMIUM, or the path used by this project's
// preconfigured browsers) so it works where only a bare Chromium is present.
async function launchChromium(chromium) {
  const opts = { headless: true, args: ['--no-sandbox'] };
  try {
    return await chromium.launch(opts);
  } catch (firstErr) {
    const candidates = [process.env.PW_CHROMIUM, '/opt/pw-browsers/chromium'].filter(Boolean);
    for (const executablePath of candidates) {
      if (existsSync(executablePath)) {
        try { return await chromium.launch({ ...opts, executablePath }); } catch { /* try next */ }
      }
    }
    throw firstErr;
  }
}

// Runs in the page: how far the suite is.
const progress = () => {
  const texts = (selector, el = document) => [...el.querySelectorAll(selector)].map(el => el.textContent);
  const failures = [...document.querySelectorAll('.case.fail')].map(el => `${texts('.name', el)}\n    ${texts('.err', el)[0].split('\n')[0]}`);
  return { summary: texts('#summary')[0] || '', failures, last: texts('.case .name').at(-1) };
};
// Waits for the end of it. `read` asks the page, and `seen` hears of each answer.
async function untilDone(read, seconds, seen = () => {}) {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await read();
    if (/passed,.*failed/.test(now.summary)) return now;
    seen(now);
    if (Date.now() > end) throw new Error(`"${now.summary}", and the last one was "${now.last ?? 'none'}"`);
    await sleep(500);
  }
}

// The suite in WebKit, the engine of Safari, as Linux has it: WebKitGTK, on a screen that nobody sees.
// It shows what WebKit does differently, not what only an iPhone does. Playwright's own WebKit would
// be another download. Resolves to the exit code.
async function runInWebKit(url) {
  const display = `:${100 + process.pid % 800}`, port = 20000 + process.pid % 20000;
  // Drawing in layers is off, because with it WebKitGTK can lock itself up after some 100 pages.
  const env = { ...process.env, DISPLAY: display, GDK_BACKEND: 'x11', LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_COMPOSITING_MODE: '1' };
  const started = [['Xvfb', display, '-screen', '0', '1280x1000x24'], ['WebKitWebDriver', `--port=${port}`]]
    .map(([command, ...args]) => spawn(command, args, { env, stdio: 'ignore', detached: true }).on('error', () => {}));
  const stop = () => {
    for (const { pid } of started) try { process.kill(-pid); } catch { /* it never ran, or has ended */ } // with all that they have started
  };
  // Each runs in a group of its own, which Ctrl-C does not reach. After that the signal ends the runner as usual.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { stop(); process.kill(process.pid, signal); });
  const ask = async (method, path, body) => {
    const answer = await fetch(`http://127.0.0.1:${port}/session${path}`, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    const { value } = await answer.json();
    if (value?.error) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  let id;
  try {
    await sleep(1500);
    const browser = { binary: '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation'] };
    id = (await ask('POST', '', { capabilities: { alwaysMatch: { pageLoadStrategy: 'none', 'webkitgtk:browserOptions': browser } } })).sessionId;
    await ask('POST', `/${id}/url`, { url });
    const { summary, failures } = await untilDone(() => ask('POST', `/${id}/execute/sync`, { script: `return (${progress})()`, args: [] }), 240);
    console.log([`WebKit: ${summary}`, ...failures.map(name => '  ' + name)].join('\n'));
    return failures.length ? 1 : 0;
  } catch (err) {
    console.error(`The suite did not finish in WebKit: ${err.message}\nIt needs Linux and: apt-get install webkit2gtk-driver xvfb`);
    return 1;
  } finally {
    if (id) await ask('DELETE', `/${id}`).catch(() => {});
    stop();
  }
}

function fail(msg) { console.error(msg); process.exit(1); }

const inWebKit = process.argv.includes('--webkit'), pw = !inWebKit && loadPlaywright();
if (!pw && !inWebKit) {
  fail([
    'Playwright is not available — the headless runner needs it.',
    'Install it (a dev/CI tool, not an app dependency):',
    '  npm i -g playwright && npx playwright install chromium',
    'or run the suite by hand: serve the repo and open /tests/ (see the `test` skill).',
  ].join('\n'));
}

const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const fp = normalize(join(REPO_ROOT, p));
    if (!fp.startsWith(REPO_ROOT)) { res.writeHead(403); return res.end('forbidden'); }
    const body = await readFile(fp);
    res.writeHead(200, { 'Content-Type': MIME[extname(fp)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
if (inWebKit) process.exit(await runInWebKit(`http://127.0.0.1:${port}/tests/`));

// Once in some hundred runs Chromium itself hangs, and then no call to the page ever ends. A push goes live only after
// this runner, so it tries again by itself, once. That is for a hang only: a test that has failed gets no second try.
let last = 'the start', failed = [];
sleep(270000).then(() => {
  console.error(`The page no longer answers, after "${last}".`);
  if (failed.length) fail(['Failures before that:', ...failed.map(f => '  ' + f)].join('\n'));
  if (process.argv.includes('--again')) fail('That is the second time, so the next test never ends.');
  console.error('Now and then that is Chromium itself, so it gets another try.');
  spawn(process.execPath, [fileURLToPath(import.meta.url), '--again'], { stdio: 'inherit' }).on('exit', code => process.exit(code ?? 1));
});

let browser;
try {
  browser = await launchChromium(pw.chromium);
} catch (err) {
  server.close();
  fail([
    'Could not launch a Chromium browser for Playwright.',
    'Install one with:  npx playwright install chromium',
    `(underlying error: ${err.message})`,
  ].join('\n'));
}

let exitCode = 1;
try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/tests/`, { waitUntil: 'commit' });
  const { summary, failures } = await untilDone(() => page.evaluate(progress), 240, now => { last = now.last ?? last; failed = now.failures; });
  console.log(summary);
  if (failures.length) {
    console.log('\nFailures:');
    for (const f of failures) console.log('  ' + f);
  }
  if (pageErrors.length) {
    console.log('\nPage errors:');
    for (const e of pageErrors.slice(0, 10)) console.log('  ' + e);
  }
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.error('The suite did not finish: ' + err.message);
  exitCode = 1;
} finally {
  await Promise.race([browser.close(), sleep(10000)]); // the result stands, also if this hangs
  server.close();
}
process.exit(exitCode);
