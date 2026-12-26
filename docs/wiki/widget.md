# iPhone widget feed

Last checked: 2026-12-16. Sources: `netlify/functions/larry-widget.mjs`, `netlify/shared/widget-move.mjs`, `netlify/functions/larry-move.mjs`, `js/tabs.js` (`copyWidgetSetup`), `docs/FUNCTIONS.md`.

- **What it is:** `GET /api/widget` returns one small JSON reply for a Home Screen widget: this week's head-to-head category score (categories won, lost, tied), each category's leader with close ones flagged, the saved Larry's Move for today, and injury news for the owner's rostered players.
- **Whose team:** one owner per deploy, set in Netlify env vars `LARRY_WIDGET_LEAGUE_ID`, `LARRY_WIDGET_ESPN_S2`, `LARRY_WIDGET_SWID`, optional `LARRY_WIDGET_TEAM_ID` and `LARRY_WIDGET_SEASON`. Settings > iPhone Widget > Copy widget setup copies these from the app. With no league id set the endpoint answers 503 `not_configured`.
- **Cookies:** stay on the server. The login saved for [league links](league-links.md) is used first when it is for the same league, then the env vars. The widget sends no key, token or cookie, and the reply carries none.
- **Public by design:** anyone with the URL can read the owner's matchup and injuries. It never writes to ESPN.
- **Larry's Move:** no Claude call per refresh. When a Move finishes for the widget league and team, `larry-move.mjs` saves a short summary to Netlify Blobs (`larry-widget` store). The feed shows it only while its plan date is today or later (Central time).
- **Close categories:** percentages within 0.01, or counting gaps under REB 4, AST 3, STL 2, BLK 2, PTS 10, 3PM 3, TO 2, or within 8% of the total.
- **Limits:** 2-minute response cache, 20-minute news cache, 30 requests a minute per IP.
