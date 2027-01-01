# ESPN data and app state

Last checked: 2026-12-16. Sources: `js/espn.js`, `js/core.js`, `docs/KEY_CONCEPTS.md`.

- **State:** everything lives in the global `S` object, saved to localStorage as `larry_state`. Shape changes go through `migrateState()` in `core.js` with an `APP_VERSION` bump. The Larry chat is saved under its own key ([chat.md](chat.md)).
- **Stats are per-game** once `parsePlayer` runs. Raw totals sit under `p.stats.totals`. Never divide `stats.season` by games again.
- **Season id** is the year the season ends (2026-27 is 2027). Never hardcode it.
- **Cookies:** `espn_s2` and `SWID` stay on the device in `S.espn`. Linked by manual paste or the Larry Link bookmarklet via `/link`. A 401 marks them expired. A device opened from a [league link](league-links.md) has `S.espn.pass` set and no cookies.
- **Scoring period vs matchup period:** a scoring period is one day; a matchup period covers one or more weeks. `scheduleSettings.matchupPeriods` values are week numbers. Use `getMatchupWindow()` for anything the user sees. The All-Star week is 14 days and is found from the schedule, not a date.
- **Games remaining** count the current matchup window, never a calendar week.
- **Pickup limits:** the per-matchup limit binds, not the season one. `pickupAllowance()` reads ESPN's limit or the owner's override in Settings.
- **Pickup timing:** after the day's first tip, an add plays from tomorrow (`pickupStartDateStr()`).
- **NBA schedule** is refetched when over 24 hours old, because NBA Cup games and reschedules get added.
- **Reports** (Last Night, Rookie Report, LM Notes) read ESPN's public site API, not the fantasy API.

Detail: `docs/KEY_CONCEPTS.md`.
