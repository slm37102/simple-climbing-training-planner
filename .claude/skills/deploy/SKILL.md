---
name: deploy
description: Deploy or redeploy the simple-climbing-training-planner PWA to Firebase Hosting, or explain its deploy/CI pipeline. Use this whenever the user asks to deploy, ship, push a release, redeploy, or asks how the app gets to production, even if they just say "deploy this" or "is this live yet."
---

# Deploying this project

Canonical target is **Firebase Hosting** (`public: "."` in `firebase.json` — serves the repo root as-is, no build step).

## Manual deploy

```powershell
firebase deploy --only hosting
```

Hosting URL: <https://simple-climbing-planner.web.app>.

## Auto-deploy

Every push to `origin/main` (repo: <https://github.com/slm37102/simple-climbing-training-planner>) deploys the site, not the rules, via `.github/workflows/firebase-deploy.yml`. This needs the `FIREBASE_SERVICE_ACCOUNT_SIMPLE_CLIMBING_PLANNER` repo secret (a service-account JSON with Firebase Hosting Admin) to be present.

The run fails if `js/` or `css/` changed and `CACHE` in `sw.js` didn't: installed apps would keep the old files. It doesn't notice a change to `index.html`, the fonts, the icons or `firebase-config.js`, so run `node tools/generate-sw.mjs` after any change to a file of the app.

To trigger a manual re-deploy instead of pushing to `main`, use the workflow's "Run workflow" button in GitHub Actions, or run the CLI command above.

## Notes

- The workflow runs the test suite (`node tools/run-tests.mjs`, see the `test` skill) before it deploys, and a failing test stops the release. If a run failed because of the browser, the network or GitHub itself, use "Run workflow": "Re-run jobs" deploys the commit of that run, also when a newer one is live by then. A manual `firebase deploy` runs no tests.
- GitHub Pages is switched on for the repo as well (Settings → Pages). It publishes each push at <https://slm37102.github.io/simple-climbing-training-planner/> by itself, at once and whatever the tests say.
- Use conventional-commit subjects + the `Co-authored-by` trailer for commits (check `git log` for the exact style used in this repo).
