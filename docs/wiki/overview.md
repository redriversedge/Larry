# Overview

Last checked: 2026-12-16

Larry is a fantasy basketball command center for one private ESPN league (H2H each category, 5 categories: REB, AST, STL, BLK, PTS). It is a mobile-first PWA at larrybball.netlify.app, deployed from `main` on GitHub by Netlify.

- **Users:** the owner plus a couple of league mates (George and Sid) on their own devices. Each device links its own ESPN cookies; nothing is stored server-side.
- **Tabs:** Roster, Matchup, Players, League, Chat (5-tab bottom nav in `index.html`).
- **What makes it Larry:** its own player ranking (shown as "Larry rank #N", never as a score), matchup odds that count real games left, and three Claude-backed helpers: Larry chat, Larry's Move and Game Plan.
- **Season facts:** 2026-27 season (seasonId 2027). Opening night was Tue Oct 20 2026; the draft was Sun Oct 18.

See [architecture.md](architecture.md) for how the pieces fit, and [open-work.md](open-work.md) for what is pending.
