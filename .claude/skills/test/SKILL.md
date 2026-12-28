---
name: test
description: Run or extend this repo's in-browser smoke test suite (tests/index.html) for the simple-climbing-training-planner PWA. Run it headlessly with `node tools/run-tests.mjs`, or open the page. There is no test framework — use this skill whenever the user asks to run tests, verify a bug fix, check a storage/schema change, or add a test case for this project, even if they just say "test this" or "make sure this didn't break anything."
---

# Running this project's test suite

There is **no build, no lint, and no test framework** for this repo. Tests are an in-browser smoke suite: `tests/index.html` is the shell, `tests/harness.js` is the runner (`test`/`assert`/`assertEq`/`resetStorage`), and the cases live in **`tests/cases/*.js`** — one ES module per domain area, imported by the page in display order.

## Running the suite

**Headless (the fast path — CI, pre-push, "did I break anything"):**

```
node tools/run-tests.mjs
```

It serves the repo, loads `/tests/` in headless Chromium, waits for the harness to finish, prints the `N passed, M failed` summary with each failed case and why it failed, and exits **0 when green, 1 on any failure**. It only *drives* the existing suite — no test framework, `tests/` unchanged (IB-035). Needs **Playwright** (a dev/CI tool, not an app dependency): `npm i -g playwright && npx playwright install chromium`. If Playwright or a browser is missing the runner says exactly how to install it and exits non-zero.

**In the engine of Safari (after a change to a view, a form or the CSS):**

```
node tools/run-tests.mjs --webkit
```

The same suite in WebKitGTK, driven without Playwright. It needs Linux and `apt-get install webkit2gtk-driver xvfb`. It finds what WebKit does differently (IB-141), but not what only an iPhone does, like the focus after a tap: `asOnIphone()` in `22-app.js` imitates that.

**In a browser (for stepping through / inspecting DOM):**

1. Serve the repo root as static files (see the project's Commands): `npx http-server . -p 8765 -c-1` or `python -m http.server 8765`.
2. Open `http://127.0.0.1:8765/tests/` — tests auto-run on load, in Firefox too (IB-315).
3. **The tests have a `localStorage` and `sessionStorage` of their own** (`tests/own-storage.js`, IB-150), so what the app has stored for that address stays as it is. A case that opens a page in a frame gives it the same ones first, with `parent.useTestStorage(window)`, as `openApp()` in `22-app.js` does.

## What's covered

`Storage` round-trips + merging two devices' copies, the sync with Firebase (`21-sync.js`: the import map in `tests/index.html` leads Google's address to a folder that doesn't exist, and `tests/fakes/firebase.js` answers for it), the whole app in a frame, on a date of its own and as a second tab (`22-app.js`), `sw.js` with stand-ins for the caches and the network (`23-service-worker.js`), `Today` input persistence + pre-fill defaults, `inputVisibility` per kind, optional Done, `Program.resolveForSettings`/`resolveDate`, `buildPhasePattern` for various cycle lengths, deload semantics, the prescription pipeline (notes[] + provenance), loads chain (`resolveForDay`), monitoring signals, readiness gating, and the view smoke tests (Log is read-only; Calendar summary card).

## Running a single test

There's no filter flag. For one file, comment out the others in `tests/index.html`, but not `22-app.js` (nothing runs without it), or filter `tests` in `tests/harness.js`, then reload.

## When to add a case

Add a test case before or after any bug fix or input/storage change, so the regression can't silently come back. Put it in the matching `tests/cases/` file (when you move a case, check its file's import block: they differ); a genuinely new area gets a new numbered file plus an `import` line in `tests/index.html`.

## End-to-end checks with Playwright MCP

The Playwright MCP browser is available for driving the app live. To play another day in a script of your own, use Playwright's clock: `page.clock.install({ time })` before the page loads, then `page.clock.setFixedTime(…)`; in the suite, `openApp({ at })` in `tests/cases/22-app.js` or `withToday`. Own init scripts that replace `Date` don't reliably apply. Seed data directly via module imports, e.g.:

```js
evaluate('async () => { const {Storage} = await import("/js/storage.js"); ... }')
```

## Environment quirks on this machine (Windows, this dev's setup)

- **`node`/`npm`/`npx` and `python` are not reliably on `PATH` in a fresh Bash tool session**, even though `node.exe`/`npm.cmd`/`npx.cmd` are installed at `C:\Program Files\nodejs\` (confirm with `Test-Path` in PowerShell if `where`/`which` comes up empty — the file's usually there). Workarounds, in order of preference:
  - Prepend node's dir for that one command: `PATH="/c/Program Files/nodejs:$PATH" npx ...` (Bash), or call the `.cmd`/`.exe` by full path directly: `"/c/Program Files/nodejs/node.exe" ...`.
  - `gh` has hit the exact same stale-PATH symptom mid-conversation before resolving itself after a session/terminal restart — if a tool that should exist reports "not found," suspect PATH staleness before assuming it's uninstalled.
  - The `python` resolved by plain `python`/`py` on PATH is often just the Windows Store install-stub alias, not a real interpreter (`python -c "print(1)"` fails with an "install from the Microsoft Store" message). Prefer `node`/`npx http-server` over `python -m http.server` here unless a real Python is confirmed present.
- **Playwright MCP is not connected by default in a fresh session even after `npx @playwright/mcp@latest` + `npx playwright install chromium` are run.** Installing the npm package/browser binary does not retroactively attach the MCP server to a running session — the server connection is only established at session/plugin startup. If `mcp__*playwright*` tools don't show up via ToolSearch right after installing, that's expected. **Fix order that actually works, in sequence:** (1) get `node`/`npx` genuinely on `PATH` first (see above — a stale PATH silently breaks the MCP server's spawn even after other steps below), (2) run `/plugin` and look for "Reconnected to plugin:playwright:playwright" (a plain app/session restart alone was *not* sufficient in practice — this explicit reconnect step was the one that worked), (3) `/reload-plugins`. Only then do `mcp__plugin_playwright_playwright__*` tools appear via ToolSearch.
