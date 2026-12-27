# Matchup memory

Last checked: 2026-12-27. Sources: `js/matchup-memory.js`, `netlify/shared/matchup-memory.mjs`, `netlify/functions/matchup-memory.mjs`, `js/larry-move.js`, `js/gameplan.js`, `js/chat.js`.

Larry remembers what he told the owner this matchup, builds on it, and gives the reason when the plan changes. It does not change how advice is worked out: with no earlier advice, the Move and Game Plan prompts are the same as before it existed.

**Why it exists (Dec 2026).** The app syncs every 2 minutes, and the old Move cache was keyed on the sync time, so asking again two minutes later was a new Claude call that knew nothing about the last one. The Game Plan was told its previous headline and pickup steps, not which categories it had been going for.

- **One record per season, league, team and matchup** (`S.matchupMemory`): a log of advice (when, which feature, headline, categories it was going for, win % then, any pivot), the last Move, the last Game Plan and the owner's own calls. A new matchup is a new record. A Move planned on the last night goes in the next matchup's record.
- **Same answer when nothing changed.** `changes()` compares the facts the last answer rested on with now. These count: the day the advice is for, tonight's games ending, a status change on the owner's roster, a top-75 opponent going out or coming back, an add, drop or lineup change, a recommended player being taken or hurt, a top-75 player becoming free, one of the owner's calls, and a category's win % moving 15 points or more. If none did, no Claude call is made. "Ask again anyway" makes one.
- **Win % is ignored while games are on.** `projectRestOfMatchup` stops counting a game at tip-off while ESPN's score is still filling, so every win % sags until the games end. `gamesOn()` covers late games after midnight too.
- **Pivots.** The model gets its last five pieces of advice and what changed, and fills in `pivot` (before, changed, now) when it departs from them. `reconcile()` backs that up in code: a dropped category the numbers support gets an explanation written from those numbers; one nothing supports stays on the Move's list. It never changes a Game Plan label or a Move's actions.
- **Other devices.** `/api/matchup-memory` keeps a copy in Netlify Blobs (`larry-matchup-memory`), merged on every save. The key is a hash of the person (the league link in the cookie, or the SWID of an ESPN login that ESPN accepted for that league) plus season, league, team and matchup. The login is checked and never stored. If the server is unreachable the device's own copy is used.
- **Known limit:** ESPN shows a league's members each other's SWIDs. The app never sends anyone else's, but a leaguemate who forged a request by hand could read a record. It holds fantasy advice only.
- **Chat** reads the memory but its own answers are not added to it.
