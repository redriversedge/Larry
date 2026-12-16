# Architecture

Last checked: 2026-12-16. Sources: `CLAUDE.md`, `package.json`, `netlify.toml`, `.github/workflows/ci.yml` (on PR #1).

## Three layers

1. **Legacy frontend (what users see):** vanilla JS in `js/`, no framework and no build step; files ship to the browser as-is. House style is `var`, `function`, string concatenation, ES2017, ASCII only. Main files: `core.js` (state, nav, utils), `espn.js` (sync and parsing), `engines.js` (analysis engines), `tabs.js` (all tab renderers, the biggest file), `draft.js`, `chat.js` and `chat-tools.js`, `larry-move.js`, `gameplan.js`, `reports.js`.
2. **TypeScript engine:** `src/engine/*.ts` (pure functions: z-scores, replacement line, durability, blend, projections, draft models) and `src/cookies/`. Strict TS, tested with vitest in `tests/`. `npm run build` bundles to `dist/larry-engine.js` and `dist/larry-cookies.js` as browser globals (`window.LarryEngine`, `window.LarryCookies`). `dist/` is committed because Netlify has no build step.
3. **Netlify functions:** `netlify/functions/` (ESPN proxy plus four Claude-backed functions) and `netlify/shared/` (tool schemas, validation, daily caps). See [functions-and-limits.md](functions-and-limits.md).

## Data files

- `data/` holds public, committed data: ranking and ADP history, market rankings, durability history, projection overrides.
- League members' data (draft history, real exports) never goes in git. Real exports live in git-ignored `tests/fixtures/users/`.

## Deploy and CI

- Netlify auto-deploys `main`. Deploy previews run on PRs.
- `sw.js` caches the app; bump `CACHE_VERSION` in any PR that changes a shipped file.
- CI (added by PR #1, not on `main` yet): syntax check, ASCII check on `js/` and `netlify/`, typecheck, tests, and a check that `dist/` matches `src/`.
- Branch off `dev` or `main` as `feature/*` or `fix/*`; open a PR into `main`; the owner merges.
