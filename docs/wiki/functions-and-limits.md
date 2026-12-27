# Netlify functions, models and limits

Last checked: 2026-12-27. Sources: `netlify/functions/`, `netlify/shared/`, `docs/FUNCTIONS.md`.

| Function | Job |
| --- | --- |
| `espn-proxy.js` | CORS proxy for ESPN's fantasy API |
| `league-pass.mjs` | [League links](league-links.md): make, open, turn off |
| `league-espn.mjs` | ESPN reads for devices opened from a link |
| `larry-chat.mjs` | Larry chat (streams) |
| `larry-move.mjs` | Larry's Move (streams, forced tool, validated) |
| `larry-plan.mjs` | Game Plan (streams, forced tool) |
| `matchup-memory.mjs` | [Matchup memory](matchup-memory.md) for a person's other devices. No Claude call |
| `recommend-explain.ts` | Two-sentence pickup reason |

- **Models** come from env vars (`ANTHROPIC_MODEL`, `ANTHROPIC_MOVE_MODEL`, `ANTHROPIC_PLAN_MODEL`) with a current default. Never pin a model id in code.
- **Streaming:** Netlify kills buffered responses at 10s, so the Claude-backed functions stream.
- **Origin allowlist:** the live site, its deploy previews and localhost.
- **Per-minute caps** per IP, in memory (on `main` today).
- **Daily caps** per IP per Central day in Netlify Blobs (chat 600, Move 120, Plan 30, explain 100; override with `LARRY_DAILY_CAP_<FUNCTION>`). On `main` since 2026-12-16. They fail open if Blobs is down.
- **Cost backstop:** the monthly spend limit on the Anthropic account, which the owner sets himself.
