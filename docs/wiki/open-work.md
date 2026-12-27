# Open work

Last checked: 2026-12-26. Move items out of here when they ship, and log it.

## Waiting on the owner
- **League links setup:** two Netlify keys, then a test link opened on a real iPhone and added to the Home Screen (see [league-links.md](league-links.md)).
- **Stale branches** (8): `claude/lilac-recipe-app-fi9pF`, `dev`, `feat/phase-0-audit`, `feature/hide-durant`, `feature/in-season-fixes`, `feature/matchup-projection-and-polish`, `feature/phase-1-engine`, `feature/phase-2-cookies`. Deleting them waits on the owner's yes.
- **Turn on branch protection for `main`** so CI must pass before a merge.

## Known gaps
- Larry's Move server cache is in memory and is lost on a cold start; moving it to Netlify Blobs would make it survive.
- The top-75 "core" cut for Move and roster tags is hard-coded; could become a setting.
- Daily caps are per IP, not per person. A per-person limit could now use the league link.

## Specs not built
- Follow-ups F1 and F3 (`docs/FOLLOWUPS_2026-10-14.md`): compare the two ESPN projection feeds; in-season prior study. `docs/PROJECTION_FEEDS.md` does not exist yet.
