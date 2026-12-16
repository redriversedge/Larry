# Draft Room

Last checked: 2026-12-16. Sources: `js/draft.js`, `src/engine/draftProfiles.ts`, `src/engine/mockDraft.ts`, `src/engine/draftFit.ts`, `src/engine/draftTeamFit.ts`, `docs/DRAFT_ROOM_SPEC.md`.

- Mock drafts against AI managers built from the league's real draft history (League tab, Draft Room).
- Pick model is based on ESPN ADP with a log-rank term; weights were fitted on 2019 to 2025 drafts and held out on 2026. Two gates: the ADP #1 player goes in the first 3 picks in 95% of sims, and reach rates match real drafts.
- Live draft sync follows the real ESPN draft read-only (polls every 4s while visible). Larry never makes a pick on ESPN.
- Draft history is league members' data: kept in the browser only, never committed or sent to the Claude functions.
- Mostly dormant until next season's draft. Before it: refresh market rankings and ADP history (`docs/TOOLS.md`).
