# Larry's Move

Last checked: 2026-12-27. Sources: `js/larry-move.js`, `netlify/functions/larry-move.mjs`, `netlify/shared/app-tools.mjs`, `js/core.js` (`matchupPhase`).

The card at the top of the Roster tab that says what to do today (or next).

- **Planning (client):** `matchupPhase()` decides what "today" means: pregame (advise for today), live (pickups count tomorrow; say what is safe now), final (plan tomorrow), off. On the last day of a matchup it plans the next matchup. `larryMovePlan()` sends both teams' starters and sitters, open slots, categories still in play (15 to 85% win), free agents who play that day, and drop candidates outside Larry's top 75.
- **Model call (server):** `larry-move.mjs` streams NDJSON, forces a `report_move` tool, allows up to 3 rounds of app tools, 1800 max tokens. Model from `ANTHROPIC_MOVE_MODEL`, then `ANTHROPIC_MODEL`.
- **Validation:** `validateMove` never drops a top-75 player, never allows more adds than pickups left, never starts an OUT player or one with no game. Prompt rules are backed by code.
- **Caching:** the last Move is kept in the [matchup memory](matchup-memory.md) and stands until something that matters changes. It only calls Claude on a tap. The server cache is in memory (30 min) and only covers retries.
- **Owner's rule:** stream hard, protect the core. Today's move is treated as the next step of the Game Plan.

- **Widget:** when a Move finishes for the widget league, a short summary is saved to Netlify Blobs for the iPhone widget. See [widget.md](widget.md).

Known gaps: see [open-work.md](open-work.md) (server cache in memory, core cut of 75 hard-coded).
