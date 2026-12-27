# League links

Last checked: 2026-12-26. Sources: `js/league-links.js`, `netlify/shared/league-pass.mjs`, `netlify/functions/league-pass.mjs`, `netlify/functions/league-espn.mjs`, `docs/LEAGUE_PASS_SPEC.md`.

- **What it is:** the owner saves his ESPN login once, encrypted, and sends each person a link. They open it, pick their team, and never paste a cookie or league ID.
- **Off by default:** nothing works until `LEAGUE_PASS_KEY` and `LEAGUE_PASS_OWNER_KEY` are set in Netlify, for production only. Settings, League Links, "Copy setup keys" makes both.
- **A link** is `/join#p=<id>.<secret>`. The fragment never reaches the server when the page opens. The app clears it from the address bar and trades it for an HttpOnly cookie. Only a hash of the secret is stored.
- **One link per person,** any number of devices, until it is turned off in Settings.
- **Reads** go to `/api/league-espn`, which pins the saved league and allows only the views on `VIEWS`. ESPN sees the owner, so a view that shows his claims or offers must never be added.
- **ESPN login expired:** linked devices say to ask whoever sent the link. The owner reconnects as usual, and the next good sync on a device that saved the login before updates the server by itself.
- **iPhone:** iOS copies cookies when a site is added to the Home Screen, so the link should follow. A link always opens in the browser, never in an icon already on the Home Screen. Fallback: "Paste your Larry link".
- **Losing the owner key's device:** the key is in Netlify; enter it under "I already have an owner key".
- **Emergency stop:** "Remove saved login and all links", or delete either key in Netlify and redeploy.
