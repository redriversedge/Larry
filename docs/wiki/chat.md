# Larry chat

Last checked: 2026-12-27. Sources: `js/chat.js`, `js/chat-tools.js`, `netlify/functions/larry-chat.mjs`, `docs/FUNCTIONS.md`.

- The client sends structured context; the system prompt is built server-side. ESPN text (team names) is treated as untrusted data.
- Chat can ask the app through tools: player, news, free agents, team, matchup, day schedule, trade analysis, standings, league week, rankings, last night.
- Replies stream as NDJSON frames (`t` answer, `k` thinking, `done`, `error`). Streaming is why it stopped dying at 10s (Oct 23).
- Rules that break silently: nothing enters `_chatHistory` until the stream ends; error text and thinking text never enter it; Retry resends without pushing the question again.
- Chat is given the current Move and Game Plan with their reasons, and earlier advice this matchup ([matchup memory](matchup-memory.md)). It explains that advice instead of making a separate plan. Its own answers are not remembered.
- Chat never quotes internal scores or names the engine.
- On PR #1: tool answers are capped at 64 KB per question and the request at 160 KB.
