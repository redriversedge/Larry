# Larry wiki: log

Append-only. Newest at the bottom. One entry per change, in this form:

`## [YYYY-MM-DD] <ingest|update|lint> | <short title>` then one to three lines on what changed and which pages.

## [2026-12-16] ingest | Wiki created
Built the first pass of every page from `CLAUDE.md`, `docs/KEY_CONCEPTS.md`, `docs/FUNCTIONS.md`, `docs/TOOLS.md`, the specs in `docs/`, and the git history on `main` (64d56d6) plus the open setup PR (#1, c95d541).

## History before the wiki (from git, for context)
- 2026-02-20: first commit.
- 2026-10-13: matchup windows fixed (spans of weeks, All-Star 14-day week).
- 2026-10-14 to 10-15: preseason board, Larry projections (shipped off), Draft Room, rankings v3 and live draft sync.
- 2026-10-16: league pass spec written (not built).
- 2026-10-22: rankings v3.1 (unprojected players start at replacement level).
- 2026-10-23: chat and Larry's Move switched to streaming to stop 10s timeouts.
- 2026-10-26 to 10-31: trade analyzer and finder, Team of the Week, reports, Must Roster tags, Move and chat can call app tools, pickup timing rule.
- 2026-11-02: Game Plan and pickup Targets. Last merge to `main`.
- 2026-11-13: setup PR #1 opened (CI, daily caps, shorter CLAUDE.md). Still open.

## [2026-12-16] update | iPhone widget feed
Added widget.md for GET /api/widget (matchup score, saved Move, injuries). Linked it from index.md and larrys-move.md.

## [2026-12-26] update | League links
Added league-links.md for personal links (league pass). Updated widget, functions, state, decisions and open-work, and corrected lines that still called PR #1 open.

## [2026-12-27] update | Matchup memory
Added matchup-memory.md: Larry keeps his earlier advice for each matchup and explains a change of plan. Updated larrys-move, game-plan, chat, functions, decisions and open-work.

## [2026-12-29] update | Move checks its drop and game days
A pickup always names a drop, and what a Move says about game days is checked against the schedule (`netlify/shared/move-facts.mjs`). Updated larrys-move and matchup-memory.

## [2026-12-31] update | Move checks injured players and promised pickups
Nobody who is out is counted as playing, and a pickup always has a name. Moves saved before this are asked for again. Updated larrys-move and matchup-memory.

## [2027-01-01] update | Saved chat
The Larry chat survives a page reload, and a question left mid-answer is asked again once. Updated chat, state and decisions.
