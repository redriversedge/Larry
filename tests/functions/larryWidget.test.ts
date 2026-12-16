// The iPhone widget's endpoint (netlify/functions/larry-widget.mjs) and the
// Move hand-off it reads (netlify/shared/widget-move.mjs). ESPN, the news
// feed and Blobs are all injected, so nothing here touches the network.

import { describe, expect, it } from "vitest";

// @ts-expect-error -- .mjs has no type declarations
import { _internal as widget } from "../../netlify/functions/larry-widget.mjs";
// @ts-expect-error -- .mjs has no type declarations
import * as handoff from "../../netlify/shared/widget-move.mjs";

const { buildWidget, buildMatchup, isClose, seasonFor, findMyTeam } = widget as any;
const { swingCategory, summarizeMove, saveWidgetMove, loadWidgetMove, widgetOwner } = handoff as any;

const SWID = "{ABCD-1234}";

function player(id: number, name: string, injuryStatus: string, slot = 0) {
  return {
    lineupSlotId: slot,
    playerPoolEntry: { player: { id, fullName: name, injuryStatus, proTeamId: 7, defaultPositionId: 5 } },
  };
}

function stats(reb: number, ast: number, stl: number, blk: number, pts: number) {
  return { scoreByStat: { "6": { score: reb }, "3": { score: ast }, "2": { score: stl }, "1": { score: blk }, "0": { score: pts } } };
}

function league() {
  return {
    status: { currentMatchupPeriod: 9 },
    settings: { scoringSettings: { scoringItems: [0, 1, 2, 3, 6].map((statId) => ({ statId })) } },
    teams: [
      {
        id: 4, name: "Cliff's Team", abbrev: "CLF", owners: ["{abcd-1234}"],
        record: { overall: { wins: 30, losses: 15, ties: 3 } },
        roster: { entries: [
          player(11, "Healthy Guy", "ACTIVE"),
          player(12, "Day Guy", "DAY_TO_DAY"),
          player(13, "Out Guy", "OUT", 13),
        ] },
      },
      { id: 7, name: "Rival <b>Team</b>", abbrev: "RVL", owners: ["{other}"], roster: { entries: [] } },
    ],
    schedule: [
      { matchupPeriodId: 8, home: { teamId: 4, cumulativeScore: stats(1, 1, 1, 1, 1) }, away: { teamId: 7 } },
      {
        matchupPeriodId: 9,
        home: { teamId: 7, cumulativeScoreLive: stats(150, 80, 20, 12, 520) },
        away: { teamId: 4, cumulativeScoreLive: stats(162, 77, 21, 9, 540), cumulativeScore: stats(0, 0, 0, 0, 0) },
      },
    ],
  };
}

const ENV = { LARRY_WIDGET_LEAGUE_ID: "555", LARRY_WIDGET_SWID: SWID, LARRY_WIDGET_ESPN_S2: "s2" };

function memoryStore() {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(key: string) { return data.has(key) ? data.get(key) : null; },
    async setJSON(key: string, value: unknown) { data.set(key, value); return {}; },
  };
}

describe("larry-widget: matchup", () => {
  it("finds the owner's team by SWID, braces and case aside", () => {
    expect(findMyTeam(league(), ENV).id).toBe(4);
    expect(findMyTeam(league(), { LARRY_WIDGET_TEAM_ID: "7" }).id).toBe(7);
    expect(findMyTeam(league(), {})).toBeNull();
  });

  it("scores the current matchup by category from the owner's side, in league order", () => {
    const m = buildMatchup(league(), findMyTeam(league(), ENV));
    expect(m.period).toBe(9);
    expect(m.cats.map((c: any) => c.cat)).toEqual(["REB", "AST", "STL", "BLK", "PTS"]);
    expect(m.cats.map((c: any) => c.leader)).toEqual(["me", "opp", "me", "opp", "me"]);
    expect([m.wins, m.losses, m.ties]).toEqual([3, 2, 0]);
    // Live score wins over the stale cumulative one.
    expect(m.cats[0].me).toBe(162);
    // Team names are other managers' text: no markup gets through.
    expect(m.opponent.name).toBe("Rival b Team /b");
  });

  it("flags close categories by share or by a small raw gap", () => {
    expect(isClose("STL", 21, 20)).toBe(true);
    expect(isClose("PTS", 540, 520)).toBe(true);
    expect(isClose("REB", 162, 150)).toBe(true);
    expect(isClose("AST", 50, 70)).toBe(false);
    expect(isClose("FG%", 0.481, 0.475)).toBe(true);
  });

  it("works out the season the way ESPN numbers it", () => {
    expect(seasonFor(new Date("2026-12-16T20:00:00Z"), {})).toBe("2027");
    expect(seasonFor(new Date("2027-03-01T20:00:00Z"), {})).toBe("2027");
    expect(seasonFor(new Date("2027-03-01T20:00:00Z"), { LARRY_WIDGET_SEASON: "2026" })).toBe("2026");
  });
});

describe("larry-widget: whole reply", () => {
  const now = new Date("2026-12-16T20:00:00Z");
  const news = async (id: number) => ({ text: id === 13 ? "Out at least a week" : "", published: "2026-12-15" });

  it("returns matchup, injuries most serious first, and today's Move", async () => {
    let seenUrl = "";
    let seenCookie = "";
    const out = await buildWidget(ENV, now, {
      espn: async (url: string, headers: any) => { seenUrl = url; seenCookie = headers.Cookie; return league(); },
      news,
      loadMove: async () => ({ planDate: "2026-12-16", planDay: "Wed", headline: "Stream a big", action: "Add X, drop Y", cat: "BLK", savedAt: "x" }),
    });
    expect(out.status).toBe(200);
    expect(seenUrl).toContain("/seasons/2027/segments/0/leagues/555?");
    expect(seenCookie).toBe("espn_s2=s2; SWID=" + SWID);
    expect(out.body.injuries.map((p: any) => p.name)).toEqual(["Out Guy", "Day Guy"]);
    expect(out.body.injuries[0]).toMatchObject({ label: "Out", onIR: true, note: "Out at least a week", team: "DEN", pos: "C" });
    expect(out.body.move).toMatchObject({ cat: "BLK", forToday: true });
    expect(out.body.team.record).toEqual({ wins: 30, losses: 15, ties: 3 });
  });

  it("drops a Move planned for an earlier day", async () => {
    const out = await buildWidget(ENV, now, {
      espn: async () => league(), news,
      loadMove: async () => ({ planDate: "2026-12-15", headline: "old" }),
    });
    expect(out.body.move).toBeNull();
  });

  it("says so when the team is not in the league", async () => {
    const out = await buildWidget({ LARRY_WIDGET_LEAGUE_ID: "555", LARRY_WIDGET_SWID: "{nobody}" }, now, {
      espn: async () => league(), news, loadMove: async () => null,
    });
    expect(out.status).toBe(404);
  });
});

describe("widget-move hand-off", () => {
  const move = {
    headline: "Pick up a shot blocker for tonight",
    actions: [{ type: "stream", action: "Add Walker Kessler, drop Day Guy", reason: "Blocks are within 3" }],
    matchupRead: { winning: ["REB", "PTS"], losing: ["AST"], close: ["STL", "BLK"], summary: "" },
    confidence: "high",
  };
  const body = { widgetOwner: { leagueId: "555", teamId: 4 }, timing: { planDate: "2026-12-16", planDay: "Wed" }, matchup: { period: 9 } };

  it("ties the Move to the close category its action names", () => {
    expect(swingCategory(move)).toBe("BLK");
    expect(swingCategory({ ...move, actions: [{ action: "Start Day Guy" }] })).toBe("STL");
    expect(swingCategory({ headline: "Hold", matchupRead: {} })).toBeNull();
  });

  it("keeps a short summary only", () => {
    const s = summarizeMove(move, body, new Date("2026-12-16T15:00:00Z"));
    expect(s).toMatchObject({ planDate: "2026-12-16", planDay: "Wed", cat: "BLK", action: "Add Walker Kessler, drop Day Guy", matchupPeriod: 9 });
    expect(Object.keys(s)).not.toContain("actions");
  });

  it("saves only the widget's league", async () => {
    const store = memoryStore();
    expect(await saveWidgetMove(body, move, { store, env: { LARRY_WIDGET_LEAGUE_ID: "555" } })).toBe(true);
    expect(await saveWidgetMove({ ...body, widgetOwner: { leagueId: "999", teamId: 4 } }, move, { store, env: { LARRY_WIDGET_LEAGUE_ID: "555" } })).toBe(false);
    expect(await saveWidgetMove(body, move, { store, env: {} })).toBe(false);
    expect(store.data.size).toBe(1);
    expect((await loadWidgetMove("555", 4, { store })).cat).toBe("BLK");
  });

  it("rejects a malformed owner", () => {
    expect(widgetOwner({ widgetOwner: { leagueId: "555", teamId: "abc" } }, { LARRY_WIDGET_LEAGUE_ID: "555" })).toBeNull();
    expect(widgetOwner({}, { LARRY_WIDGET_LEAGUE_ID: "555" })).toBeNull();
  });

  it("never throws when Blobs is down", async () => {
    const broken = { async get() { throw new Error("down"); }, async setJSON() { throw new Error("down"); } };
    expect(await saveWidgetMove(body, move, { store: broken, env: { LARRY_WIDGET_LEAGUE_ID: "555" } })).toBe(false);
    expect(await loadWidgetMove("555", 4, { store: broken })).toBeNull();
  });
});
