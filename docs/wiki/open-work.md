# Open work

Last checked: 2026-12-16. Move items out of here when they ship, and log it.

## Waiting on the owner
- **PR #1** (`feature/ci-limits-claude-md`, opened 2026-11-13): CI checks, daily caps on the Claude functions, smaller chat requests, shorter CLAUDE.md. Open, not merged.
- **Stale branches** (8): `claude/lilac-recipe-app-fi9pF`, `dev`, `feat/phase-0-audit`, `feature/hide-durant`, `feature/in-season-fixes`, `feature/matchup-projection-and-polish`, `feature/phase-1-engine`, `feature/phase-2-cookies`. Deleting them waits on the owner's yes.
- **Turn on branch protection for `main`** so CI must pass before a merge (after PR #1).

## Known gaps
- Larry's Move server cache is in memory and is lost on a cold start; moving it to Netlify Blobs would make it survive.
- The top-75 "core" cut for Move and roster tags is hard-coded; could become a setting.
- Daily caps are per IP, not per person. A per-person limit would need accounts or league pass.

## Specs not built
- League pass (`docs/LEAGUE_PASS_SPEC.md`): share league access with a link instead of re-pasting cookies on every device.
- Follow-ups F1 and F3 (`docs/FOLLOWUPS_2026-10-14.md`): compare the two ESPN projection feeds; in-season prior study. `docs/PROJECTION_FEEDS.md` does not exist yet.
