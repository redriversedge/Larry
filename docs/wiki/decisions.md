# Decisions

Decisions that look like they could be "improved" but were made on purpose. Check here before undoing one. Newest last.

- **2026-10-14: Larry projections ship OFF.** ESPN's rates ranked players better in the backtest. (`docs/PROJECTIONS_BACKTEST.md`)
- **2026-10-15: Draft pick model uses ESPN ADP, log-rank form, fitted weights.** Do not hand-tune; rerun the fit. (`docs/DRAFT_ROOM_SPEC.md`)
- **2026-10-15: Preseason board v3 blends with the market.** Larry and the market make different mistakes. (`docs/RANKINGS_V3_BACKTEST.md`)
- **2026-10-16: League pass is link-only, no codes,** and would reverse "no server-side cookie storage". Built 2026-12-26. (`docs/LEAGUE_PASS_SPEC.md`)
- **2026-10-21: DURANT and z-scores stay off the screen.** Users see "Larry rank #N".
- **2026-10-22: Unprojected players start at the replacement line.** The in-season switch to `projectedRate` was measured and rejected. (`docs/RANKINGS_V3_INSEASON_BACKTEST.md`)
- **2026-10-23: Chat and Move stream.** Buffered replies die at 10s on Netlify. (`docs/CHAT_TIMEOUT_SPEC.md`)
- **2026-10-31: Stream hard, protect the core.** Move never drops a top-75 player.
- **2026-11-02: Game Plan numbers come from the client; the model only writes the reading.**
- **2026-11-13: No invite codes; caps count per caller IP.** George and Sid's access stays as is. (PR #1)
- **2026-12-26: The link's secret is a server-set cookie, and the owner's proof is a Netlify key.** The cookie follows Larry to the iPhone Home Screen; the key survives a lost phone. (`docs/LEAGUE_PASS_SPEC.md`)
- **2026-12-27: Larry sticks to what he said until something changes.** Same facts, same answer, no Claude call; a pivot always says what was said before and what changed. How the advice is worked out was left alone on the owner's word. ([matchup-memory.md](matchup-memory.md))
- **2027-01-01: One running chat, kept on the device.** The owner chose this over a list of past chats. New chat erases the old one, after asking. ([chat.md](chat.md))
