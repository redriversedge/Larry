# Larry's Move

Last checked: 2026-12-31. Sources: `js/larry-move.js`, `netlify/functions/larry-move.mjs`, `netlify/shared/move-facts.mjs`, `netlify/shared/app-tools.mjs`, `js/core.js` (`matchupPhase`).

The card at the top of the Roster tab that says what to do today (or next).

- **Planning (client):** `matchupPhase()` decides what "today" means: pregame (advise for today), live (pickups count tomorrow; say what is safe now), final (plan tomorrow), off. On the last day of a matchup it plans the next matchup. `larryMovePlan()` sends both teams' starters and sitters, open slots, categories still in play (15 to 85% win), free agents who play that day, and drop candidates outside Larry's top 75.
- **Model call (server):** `larry-move.mjs` streams NDJSON, forces a `report_move` tool, allows up to 3 rounds of app tools, 1800 max tokens. Model from `ANTHROPIC_MOVE_MODEL`, then `ANTHROPIC_MODEL`.
- **Validation:** `validateMove` never drops a top-75 player, never allows more adds than pickups left, never starts an OUT player or one with no game. Prompt rules are backed by code.
- **Checks on the finished answer (Dec 2026).** `reviewMove` looks for three things. A pickup must name the player to add and say which roster player goes, unless a roster spot is open or an IR move in the same answer opens one. And what it says about who plays when, or how many games are left, must match the schedule the app sends (`larryMoveSchedule()`, `move-facts.mjs`). And nobody whose status is OUT may be counted as starting, active or playing (`injuredClaims`). A pickup that is only promised ("tomorrow's pickup") counts as one with no name. If any fails, the function answers `{"redo":...}`, the client posts once more, and the model gets its answer back with what was wrong. That costs one extra Claude request, only when a check fails. `settleMove` then deals with what is still wrong: a sentence the schedule or the injury list contradicts is taken out, and a pickup with no name or no drop is never shown or saved. Who to pick up or drop stays the model's call.
- **Games line.** Every pickup shows both players' games left. The code writes it from the schedule, not the model.
- **Why the checks exist.** On Dec 29 2026 one Move said to pick a player up and never said who to drop (`actions` was optional, so the headline was shown over an empty list), and the next said the drop had no game the next day when he did (the prompt listed his days, nothing checked the sentence). On Dec 31 a Move counted two injured players as "already starting" (their lines in the prompt said PLAYS TODAY whenever their team did; they now say they are out) and promised "tomorrow's pickup" in the headline.
- **Caching:** the last Move is kept in the [matchup memory](matchup-memory.md) and stands until something that matters changes. It only calls Claude on a tap. The server cache is in memory (30 min) and only covers retries.
- **Owner's rule:** stream hard, protect the core. Today's move is treated as the next step of the Game Plan.

- **Widget:** when a Move finishes for the widget league, a short summary is saved to Netlify Blobs for the iPhone widget. See [widget.md](widget.md).

Known gaps: the day check reads sentences it can tie to one player, and leaves alone what it cannot; the Game Plan's and chat's own sentences are not checked. Also see [open-work.md](open-work.md) (server cache in memory, core cut of 75 hard-coded).
