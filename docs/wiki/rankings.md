# Rankings

Last checked: 2026-12-16. Sources: `src/engine/zscore.ts`, `src/engine/preseasonBoard.ts`, `js/engines.js`, `docs/KEY_CONCEPTS.md`, `docs/TOOLS.md`.

- **Larry rank (DURANT v2):** per-game z-scores against a starter-quality pool, small samples shrunk toward the player's own ESPN projection, each category capped at +/- 3. Computed by `computeBaseValues` (TS), consumed by `computeDURANT` and `ensureDURANT` in `engines.js`. Users only ever see "Larry rank #N".
- **No-evidence players** get a null score and sort below everyone. Use `durantKey()`, never `|| 0`.
- **Unprojected players** shrink to the replacement line, not the pool mean (rankings v3.1, Oct 22).
- **Preseason board v3:** expected games from the player's own attendance, value above the waiver wire times those games, then a log-rank blend with market rankings (Larry 3 to 1 each for Yahoo ADP, ESPN ADP and expert consensus). Settings can roll back to v2.
- **In season:** rest-of-season value = (rate value minus replacement) times expected remaining games / 82, in `applyRestOfSeason`. Never fed to the weekly matchup engines.
- **Availability** and the opportunity boost feed `effectiveDURANT` only (add/drop, streaming, lineup), never the rank itself.
- **Larry projections** (Marcel model) exist but ship OFF; ESPN's rates ranked better in the backtest.
- **Rule:** no ranking change ships without beating the backtest gates in `docs/TOOLS.md` and recording results in the backtest docs.

Specs: `docs/RANKING_V2_SPEC.md`, `docs/RANKINGS_V3_AND_LIVE_DRAFT_SPEC.md`, `docs/RANKINGS_V3_1_INSEASON_SPEC.md`. Results: `docs/RANKINGS_V3_BACKTEST.md`, `docs/RANKINGS_V3_INSEASON_BACKTEST.md`, `docs/PROJECTIONS_BACKTEST.md`.
