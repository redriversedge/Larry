# Game Plan and pickup Targets

Last checked: 2026-12-27. Sources: `js/gameplan.js`, `netlify/functions/larry-plan.mjs`, `docs/KEY_CONCEPTS.md`. Shipped 2026-11-02.

- First sub-tab of Matchup. Rewritten the first time the tab opens each day, and on Refresh when something that matters has changed. It builds on the [matchup memory](matchup-memory.md) and says why when the plan changes.
- The client computes every number (usable games per day, win %, pickups left, targets); the model only writes the reading through a forced `report_plan` tool. The validator caps planned steps at pickups left.
- Each version stores a roster snapshot in `S.gamePlan`, so "since the last plan" is a real diff, not a guess.
- The owner's own calls ("Punt AST", "Save a pickup for Fri") live in `S.gamePlanIntents` and also reach Larry's Move and chat.
- Pickup targets come from client scoring (`stepTargets`), shared with the Players tab Targets view, so the two cannot disagree. "Add on ESPN" only opens ESPN; Larry never makes the add.
