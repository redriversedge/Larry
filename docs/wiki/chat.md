# Larry chat

Last checked: 2027-01-01. Sources: `js/chat.js`, `js/chat-tools.js`, `netlify/functions/larry-chat.mjs`, `docs/FUNCTIONS.md`.

- The client sends structured context; the system prompt is built server-side. ESPN text (team names) is treated as untrusted data.
- Chat can ask the app through tools: player, news, free agents, team, matchup, day schedule, trade analysis, standings, league week, rankings, last night.
- Replies stream as NDJSON frames (`t` answer, `k` thinking, `done`, `error`). Streaming is why it stopped dying at 10s (Oct 23).
- Rules that break silently: nothing enters `_chatHistory` until the stream ends; error text and thinking text never enter it; Retry resends without pushing the question again.
- Chat is given the current Move and Game Plan with their reasons, and earlier advice this matchup ([matchup memory](matchup-memory.md)). It explains that advice instead of making a separate plan. Its own answers are not remembered.
- **One running chat, saved on the device** (localStorage `larry_chat|<league>|<team>`, last 100 messages, plus the half-typed question). It stays until **New chat**, Disconnect ESPN or a reset. It is never sent to a server and is not in "Export Data". A Home Screen app and Safari on the same phone each have their own.
- **Leaving mid-answer:** the question is saved before the request goes out. Coming back asks it again once by itself, after the sync, if it is under 12 hours old; after that it is a Retry button. The app's own request dies with the page, and the function stops paying Claude when it does.
- A reply that ends without `done`, `tools` or `error` is a dropped connection, not a finished answer.
- **Old messages:** the client sends the last 20 (all the function reads) and puts `day` on any not from today; the function marks those questions "(asked Thu 12/31)" and the prompt says current data wins.
- Chat never quotes internal scores or names the engine.
- On PR #1: tool answers are capped at 64 KB per question and the request at 160 KB.
