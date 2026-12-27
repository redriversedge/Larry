# Larry wiki: index

This is Larry's working wiki: a short, linked map of how the app works, what was decided and why, and what is still open. It follows the "LLM Wiki" pattern: Claude reads this index first, answers from the pages, and keeps the pages current as the code changes.

The wiki is a map, not the source of truth. Code and `CLAUDE.md` win over anything written here. The detailed specs and backtests stay in `docs/`; wiki pages summarize them and link to them.

Last full pass: 2026-12-16, against `main` at 64d56d6 plus the open setup PR (#1).

## Pages

| Page | What it covers |
| --- | --- |
| [overview.md](overview.md) | What Larry is, who uses it, where it runs |
| [architecture.md](architecture.md) | Frontend, TypeScript engine, Netlify functions, data files, deploy and CI |
| [espn-data-and-state.md](espn-data-and-state.md) | ESPN sync, the `S` state object, cookies, scoring vs matchup periods |
| [rankings.md](rankings.md) | Larry rank (DURANT v2), preseason board v3, rest-of-season value, backtest gates |
| [larrys-move.md](larrys-move.md) | The Larry's Move card: planning, model call, validation, caching |
| [game-plan.md](game-plan.md) | Game Plan on the Matchup tab and pickup Targets |
| [matchup-memory.md](matchup-memory.md) | What Larry already said this matchup, and how a change of plan is explained |
| [widget.md](widget.md) | The iPhone widget feed at /api/widget |
| [league-links.md](league-links.md) | Opening Larry from a personal link, and the saved ESPN login behind it |
| [chat.md](chat.md) | Larry chat, its app tools, streaming rules |
| [draft-room.md](draft-room.md) | Mock drafts, manager profiles, live draft sync |
| [functions-and-limits.md](functions-and-limits.md) | The Claude-backed functions, models, rate and daily caps, cost |
| [decisions.md](decisions.md) | Decisions that are easy to undo by accident, with dates and reasons |
| [open-work.md](open-work.md) | Open PRs, stale branches, unbuilt specs, known gaps |
| [log.md](log.md) | Append-only record of wiki updates |

## How Claude uses this wiki

- **Before work:** read this index, then the pages for the area you will touch, then the linked spec in `docs/`.
- **Answering "how does X work" or "where is X":** answer from the wiki, check the cited file, and say if the two disagree.
- **After a change merges:** update every page the change touches, fix the "Last checked" line on those pages, and append one entry to `log.md`.
- **Lint now and then:** look for pages that cite files or functions that no longer exist, decisions the code has reversed, and items in `open-work.md` that are done.
- Never put league members' data, cookies, keys or manager names in the wiki. The repo is public.
