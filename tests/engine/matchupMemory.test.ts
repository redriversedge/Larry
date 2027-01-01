// Larry remembers what he told the owner this matchup.
//
// Dec 2026: the owner asked for advice, asked again two minutes later and got
// a different plan, because every sync cleared the last answer and each new
// one started from nothing. These tests run the shipping client files and
// the real functions together, with ESPN, Blobs and Claude faked, and follow
// one matchup through the week. Synthetic league only.
import * as fs from "fs";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error -- .mjs has no type declarations
import moveHandler from "../../netlify/functions/larry-move.mjs";
// @ts-expect-error -- .mjs has no type declarations
import planHandler from "../../netlify/functions/larry-plan.mjs";
// @ts-expect-error -- .mjs has no type declarations
import { _internal as chat } from "../../netlify/functions/larry-chat.mjs";
// @ts-expect-error -- .mjs has no type declarations
import { handle as memoryHandler } from "../../netlify/functions/matchup-memory.mjs";

const ROOT = path.resolve(__dirname, "../..");
const ORIGIN = "https://larrybball.netlify.app";
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const SRC = ["js/core.js", "js/engines.js", "js/matchup-memory.js", "js/larry-move.js", "js/gameplan.js", "js/chat.js"].map(read).join("\n");
const CATS = ["REB", "AST", "STL", "BLK", "PTS"];

// Mon Dec 21 to Sun Dec 27 2026, one 7:00 PM slate a day.
const DAYS = Array.from({ length: 14 }, (_, i) => "2026-12-" + (21 + i)).filter((d) => d <= "2026-12-31")
  .concat(["2027-01-01", "2027-01-02", "2027-01-03"]);
const schedule = () => DAYS.map((date) => ({ date, timeLocal: "7:00 PM", opponent: "BBB", isHome: true }));

function player(id: number, name: string, over: any = {}) {
  const season: any = { REB: 5, AST: 4, STL: 1, BLK: 0.6, PTS: 14 };
  return {
    id, name, nbaTeam: "AAA", proTeamId: 1, positions: ["SG"], eligibleSlots: [1], onTeamId: 0, slotId: 0, slot: "SG",
    injuryStatus: "ACTIVE", gamesPlayed: 40, minutesPerGame: 30, durantRank: 100 + id, durantScore: 0, stats: { season, gp: { season: 40 } },
    schedule: schedule(), poolStatus: "FREEAGENT", ...over,
  };
}

// A new league each test: the Move function keeps recent answers in memory.
let leagueId = 500;
function league(over: any = {}) {
  const mine = [player(1, "Star Guard", { onTeamId: 10, durantRank: 9 }), player(2, "Bench Wing", { onTeamId: 10, slotId: 12 })];
  const theirs = [player(3, "Their Center", { onTeamId: 4, durantRank: 20 })];
  return {
    version: "x", setupComplete: true, prefs: { collapsedSections: {} },
    espn: { leagueId: String(leagueId), espnS2: "FAKE" + "x".repeat(100), swid: "{AAAAAAAA-1111-2222-3333-444444444444}", lastSync: "s0", connected: true, pass: null },
    league: {
      seasonId: 2027, currentMatchupPeriod: 10, categories: CATS.map((abbr) => ({ abbr })), schedule: [],
      rosterSlots: [{ slotId: 0, count: 10 }], teamCount: 12, matchupAcquisitionLimit: 3,
    },
    myTeam: { teamId: 10, players: mine, matchupAcquisitionsUsed: 0 },
    teams: [{ teamId: 10, name: "Mine", players: mine }, { teamId: 4, name: "Rival", players: theirs }],
    matchup: {
      opponentTeamId: 4, opponentName: "Rival", startDate: "2026-12-21", endDate: "2026-12-27", myScores: {}, oppScores: {},
      strategy: { winProb: { REB: 0.55, AST: 0.8, STL: 0.41, BLK: 0.3, PTS: 0.6 } },
    },
    allPlayers: mine.concat(theirs, [player(20, "Steals Streamer"), player(21, "Blocks Streamer")]),
    scheduleLookup: { 1: schedule() }, analysisCache: {}, watchlist: [], ...over,
  };
}

// Everything the servers share, and what Claude will answer next.
let blobs: Map<string, string>;
let prompts: string[];
let answers: any[];

const store = {
  async get(key: string) { return blobs.has(key) ? JSON.parse(blobs.get(key)!) : null; },
  async setJSON(key: string, value: unknown) { blobs.set(key, JSON.stringify(value)); },
  async delete(key: string) { blobs.delete(key); },
};

function claude(input: any, tool: string) {
  const lines = [
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: tool } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  ].map((e) => "data: " + JSON.stringify(e) + "\n\n").join("");
  return new Response(lines, { status: 200 });
}

let ip = 0;
async function route(url: string, init: any): Promise<Response> {
  const target = url.startsWith("/") ? ORIGIN + url : url;
  if (url === "https://api.anthropic.com/v1/messages") {
    const body = JSON.parse(init.body);
    prompts.push(body.system);
    if (!answers.length) throw new Error("no answer scripted: an unexpected Claude call");
    return claude(answers.shift(), body.tools[0].name);
  }
  const req = new Request(target, { ...init, headers: { ...init.headers, origin: ORIGIN, "x-nf-client-connection-ip": "10.3.0." + (++ip) } });
  if (url.endsWith("/larry-move")) return moveHandler(req, {});
  if (url.endsWith("/larry-plan")) return planHandler(req, {});
  if (url === "/api/matchup-memory") {
    return memoryHandler(req, {}, {
      env: {}, store, limited: () => false, loginOk: new Map(),
      fetch: async () => new Response("{}", { status: 200 }),
    });
  }
  throw new Error("unexpected fetch " + url);
}

// One browser: its own state, its own copy of the app.
function device(state: any = league()) {
  const card = { innerHTML: "" };
  const env: any = {
    document: { addEventListener() {}, getElementById: (id: string) => (id === "larry-move-card" ? card : null), querySelectorAll: () => [] },
    window: {}, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
    fetch: route, ChatTools: { label: () => "", run: async () => "" },
    ESPNSync: { openingNightStr: () => "2026-10-20", getPerGameStats: () => ({}), windowForMatchup: () => ({ startStr: "2026-12-28", endStr: "2027-01-03" }) },
  };
  const names = Object.keys(env);
  const app = new Function(...names, "state", SRC + `
    S = state; showToast = function(m) { window.toast = m; };
    Engines.ensureDURANT = function() {}; Engines.generateRecommendations = function() { return []; };
    return { S: S, MatchupMemory: MatchupMemory, GamePlan: GamePlan, requestLarryMove: requestLarryMove,
      chatContext: buildChatContext, card: larryMoveCardHtml, loading: function() { return _larryMoveLoading; } };`)(...names.map((n) => env[n]), state);
  return {
    ...app, window: env.window,
    async ask(again = false) {
      app.requestLarryMove(again);
      for (let i = 0; i < 200 && app.loading(); i++) await new Promise((r) => setTimeout(r, 1));
      expect(app.loading()).toBe(false);
      return app.card();
    },
    // A sync: a new timestamp and whatever moved.
    sync(change: (s: any) => void = () => {}) { app.S.espn.lastSync = "s" + Math.random(); change(app.S); },
  };
}

const move = (over: any = {}) => ({
  headline: "Add Steals Streamer for tonight.", noMove: false, confidence: "medium",
  actions: [{ type: "add_drop", action: "Add Steals Streamer, drop Bench Wing", reason: "Steals are close.", players: { in: "Steals Streamer", out: "Bench Wing" } }],
  matchupRead: { summary: "Close week.", close: ["STL"] }, goingFor: ["STL", "REB"], ...over,
});

function clock(day: number, h: number, m = 0, month = 11, year = 2026) { vi.setSystemTime(new Date(year, month, day, h, m)); }

const realFetch = globalThis.fetch;
beforeEach(() => {
  blobs = new Map(); prompts = []; answers = []; leagueId++;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  globalThis.fetch = route as any;
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(21, 10);
});
afterEach(() => { vi.useRealTimers(); globalThis.fetch = realFetch; });

describe("asking again when nothing has changed", () => {
  it("gives the same advice two minutes and a sync later, with no Claude call", async () => {
    const d = device();
    answers = [move()];
    expect(await d.ask()).toContain("Add Steals Streamer for tonight.");
    clock(21, 10, 2);
    d.sync((s: any) => { s.matchup.strategy.winProb.STL = 0.44; });
    expect(d.card()).not.toContain("something changed");
    const html = await d.ask();
    expect(html).toContain("Add Steals Streamer for tonight.");
    expect(html).toContain("Nothing that matters has changed");
    expect(prompts).toHaveLength(1);
  });

  it("still lets the owner ask for a fresh take, which is told about the last one", async () => {
    const d = device();
    answers = [move(), move({ headline: "Same call." })];
    await d.ask();
    expect(await d.ask(true)).toContain("Same call.");
    expect(prompts[1]).toContain("EARLIER ADVICE THIS MATCHUP");
    expect(prompts[1]).toContain("nothing that matters");
  });

  it("is not thrown by win chances that sag while games are being played", async () => {
    const d = device();
    answers = [move()];
    clock(22, 20); // Tue 8 PM, games on: advice is for Wednesday
    await d.ask();
    d.sync((s: any) => { s.matchup.strategy.winProb = { REB: 0.1, AST: 0.3, STL: 0.05, BLK: 0.1, PTS: 0.1 }; });
    expect(d.card()).not.toContain("something changed");
    await d.ask();
    expect(prompts).toHaveLength(1);
    // After midnight but before the late games end, still nothing to compare.
    clock(23, 0, 30);
    expect(d.MatchupMemory._internal.gamesOn()).toBe(false);
    d.S.scheduleLookup[1].find((g: any) => g.date === "2026-12-22").timeLocal = "10:00 PM";
    expect(d.MatchupMemory._internal.gamesOn()).toBe(true);
  });
});

describe("when something does change", () => {
  it("an injury shows on the card, reaches the prompt, and the pivot is explained", async () => {
    const d = device();
    answers = [move(), move({
      headline: "Switch to blocks.", goingFor: ["REB", "BLK"],
      pivot: { before: "On Monday I said to go for steals and rebounds.", changed: "Star Guard is out.", now: "Go for rebounds and blocks." },
    })];
    await d.ask();
    clock(21, 15);
    d.sync((s: any) => {
      s.allPlayers[0].injuryStatus = "OUT";
      s.matchup.strategy.winProb.STL = 0.12;
    });
    expect(d.card()).toContain("Star Guard went from healthy to out.");
    const html = await d.ask();
    expect(prompts[1]).toContain("Star Guard went from healthy to out.");
    expect(prompts[1]).toContain("going for STL 41%, REB 55%");
    expect(html).toContain("Change of plan");
    expect(html).toContain("On Monday I said to go for steals and rebounds.");
    expect(html).toContain("Go for rebounds and blocks.");
  });

  it("a category falling out of reach is explained even if Claude does not say so", async () => {
    const d = device();
    answers = [move(), move({ headline: "Chase boards.", goingFor: ["REB", "BLK"] })];
    await d.ask();
    clock(23, 10);
    d.sync((s: any) => { s.matchup.strategy.winProb.STL = 0.08; });
    const html = await d.ask();
    expect(html).toContain("Mon 10:00 AM: go for STL and REB.");
    expect(html).toContain("STL went from 41% to 8% to win.");
    expect(html).toContain("Go for REB and BLK. Stop chasing STL.");
  });

  it("keeps a category Claude forgot when nothing supports dropping it", async () => {
    const d = device();
    answers = [move(), move({ headline: "Rebounds today.", goingFor: ["REB"] })];
    await d.ask();
    clock(22, 10);
    d.sync();
    const html = await d.ask();
    expect(html).not.toContain("Change of plan");
    expect(html).toContain("Going for: REB, STL");
  });

  it("notices the owner's move, a lost target and a good free agent, but not a rank drifting", async () => {
    const d = device();
    d.S.allPlayers.push(player(30, "Dropped Star", { onTeamId: 7, durantRank: 30 }), player(31, "Drifter", { durantRank: 78 }));
    answers = [move()];
    await d.ask();
    d.sync((s: any) => { s.allPlayers.find((p: any) => p.id === 31).durantRank = 74; });
    expect(d.MatchupMemory.moveChanges(false)).toEqual([]);
    d.sync((s: any) => {
      s.allPlayers.find((p: any) => p.id === 20).onTeamId = 7;
      s.allPlayers.find((p: any) => p.id === 30).onTeamId = 0;
      s.myTeam.players = s.myTeam.players.concat([s.allPlayers.find((p: any) => p.id === 21)]);
    });
    const said = d.MatchupMemory.moveChanges(false).map((c: any) => c.text);
    expect(said).toContain("You added Blocks Streamer.");
    expect(said).toContain("Steals Streamer is no longer a free agent.");
    expect(said).toContain("Dropped Star (Larry rank #30) is now a free agent.");
  });
});

describe("one memory per matchup, team and person", () => {
  it("starts over with a new matchup", async () => {
    const d = device();
    answers = [move(), move({ headline: "New week." })];
    await d.ask();
    clock(28, 10);
    d.sync((s: any) => { s.league.currentMatchupPeriod = 11; s.matchup.startDate = "2026-12-28"; s.matchup.endDate = "2027-01-03"; });
    expect(d.card()).toContain("Get Larry's Move");
    await d.ask();
    expect(prompts[1]).not.toContain("EARLIER ADVICE THIS MATCHUP");
  });

  it("carries advice given on the last night into the matchup it was for", async () => {
    const d = device();
    answers = [move({ headline: "Set up Monday." })];
    clock(27, 21); // Sunday, games on: planning the next matchup
    await d.ask();
    clock(28, 9);
    d.sync((s: any) => { s.league.currentMatchupPeriod = 11; s.matchup.startDate = "2026-12-28"; s.matchup.endDate = "2027-01-03"; });
    expect(d.card()).toContain("Set up Monday.");
    expect(prompts).toHaveLength(1);
  });

  it("gives a second device the same advice without asking Claude again", async () => {
    const phone = device();
    answers = [move()];
    await phone.ask();
    const laptop = device();
    expect(laptop.card()).toContain("Get Larry's Move");
    expect(await laptop.ask()).toContain("Add Steals Streamer for tonight.");
    expect(prompts).toHaveLength(1);
  });

  it("never shows one person's advice to another", async () => {
    const mine = device();
    const theirs = { type: "add_drop", action: "Add Blocks Streamer, drop Rival Wing", reason: "Blocks are close.", players: { in: "Blocks Streamer", out: "Rival Wing" } };
    answers = [move(), move({ headline: "Different team.", actions: [theirs] })];
    await mine.ask();
    // Another manager in the same league, on his own device and team.
    const other = league();
    other.teams[1]!.players.push(player(4, "Rival Wing", { onTeamId: 4 }));
    other.espn.swid = "{BBBBBBBB-1111-2222-3333-444444444444}";
    other.myTeam = { teamId: 4, players: other.teams[1]!.players, matchupAcquisitionsUsed: 0 } as any;
    other.matchup.opponentTeamId = 10;
    const html = await device(other).ask();
    expect(html).toContain("Different team.");
    expect(html).not.toContain("Steals Streamer for tonight");
    expect(prompts[1]).not.toContain("EARLIER ADVICE");
    // Even when he looks at the first manager's team.
    const nosy = league();
    nosy.espn.swid = "{BBBBBBBB-1111-2222-3333-444444444444}";
    const d = device(nosy);
    await d.MatchupMemory.pull(false, 0);
    expect(d.card()).toContain("Get Larry's Move");
    // And on one device, changing team changes the memory.
    mine.S.myTeam.teamId = 4;
    expect(mine.card()).toContain("Get Larry's Move");
  });

  it("works on the device's own copy when the server is down", async () => {
    const d = device();
    d.S.espn.espnS2 = ""; // no login to prove who it is, so nothing is sent
    answers = [move()];
    await d.ask();
    expect(blobs.size).toBe(0);
    expect(await d.ask()).toContain("still stands");
  });
});

describe("the Game Plan and Larry's Move share the memory", () => {
  const plan = (over: any = {}) => ({
    headline: "Win steals and boards.", pickupSteps: [],
    categories: [{ cat: "STL", label: "Chase" }, { cat: "REB", label: "Fight for it" }, { cat: "BLK", label: "Let it go" }, { cat: "PTS", label: "Hold" }], ...over,
  });
  const settle = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 1));
    expect(done()).toBe(true);
  };

  it("the Move is told what the plan was going for, and Refresh keeps an unchanged plan", async () => {
    const d = device();
    answers = [plan(), move()];
    d.GamePlan.refresh();
    await settle(() => !!d.S.gamePlan && !!d.S.gamePlan.plan);
    await d.ask();
    expect(prompts[1]).toContain("Game Plan: Win steals and boards. | going for STL 41%, REB 55% | letting go BLK 30%");
    const at = d.S.gamePlan.generatedAt;
    d.sync();
    d.GamePlan.refresh();
    expect(d.window.toast).toContain("the plan still stands");
    expect(d.S.gamePlan.generatedAt).toBe(at);
  });

  it("a second device opens on the same plan and the owner's calls", async () => {
    const phone = device();
    answers = [plan()];
    phone.GamePlan.refresh();
    await settle(() => !!phone.S.gamePlan && !!phone.S.gamePlan.plan);
    phone.S.gamePlanIntents = {};
    phone.MatchupMemory.saveCalls([{ id: 1, text: "Punt AST this week", key: phone.MatchupMemory.keyFor(false) }]);
    await settle(() => [...blobs.values()].some((v) => v.includes("Punt AST")));
    const laptop = device();
    await laptop.MatchupMemory.pull(false, 0);
    expect(laptop.S.gamePlan.plan.headline).toBe("Win steals and boards.");
    expect(laptop.GamePlan.summary().intents).toEqual(["Punt AST this week"]);
    expect(prompts).toHaveLength(1);
  });
});

// Dec 27: the owner asked that chat understand the Move and Game Plan. What
// is checked is what chat is told; how Claude words it is Claude's.
describe("chat knows the Move and the Game Plan", () => {
  const plan = {
    headline: "Win steals and boards.", gamesNote: "Thursday is your big night.",
    categories: [{ cat: "STL", label: "Chase", note: "One hot game swings it." }, { cat: "BLK", label: "Let it go", note: "Their center owns it." }],
    pickupSteps: [{ when: "Thu am", title: "Add a guard", detail: "Two games left for guards.", status: "planned", needCats: ["STL"] }],
  };
  const writePlan = async (d: any) => {
    d.GamePlan.refresh();
    for (let i = 0; i < 200 && !(d.S.gamePlan && d.S.gamePlan.plan); i++) await new Promise((r) => setTimeout(r, 1));
  };
  const told = (d: any) => chat.buildDataBlock(d.chatContext()) as string;

  it("says neither has been run at the start of a matchup", () => {
    const text = told(device());
    expect(text).toContain("LARRY'S MOVE: not run yet for this matchup.");
    expect(text).toContain("GAME PLAN: not written yet for this matchup.");
  });

  it("gets both as they are on screen, reasons included", async () => {
    const d = device();
    answers = [plan, move({
      actions: [{ type: "add_drop", action: "Add Steals Streamer, drop Bench Wing", reason: "Steals are close.",
        detail: "Bench Wing has no games before Friday.", players: { in: "Steals Streamer", out: "Bench Wing" } }],
      wouldChangeIf: ["Star Guard sits"],
    })];
    await writePlan(d);
    await d.ask();
    const text = told(d);
    expect(text).toContain("LARRY'S MOVE (Roster tab) (given Mon 10:00 AM, for Mon 12/21): Add Steals Streamer for tonight.");
    expect(text).toContain("Add Steals Streamer, drop Bench Wing | why: Steals are close. Bench Wing has no games before Friday.");
    expect(text).toContain("would change if: Star Guard sits");
    expect(text).toContain("STL: Chase | why: One hot game swings it.");
    expect(text).toContain("BLK: Let it go | why: Their center owns it.");
    expect(text).toContain("pickup step Thu am: Add a guard [planned] for STL | Two games left for guards.");
    expect(text).toContain("nothing that matters, so it still stands.");
    // Not sent twice.
    expect(text.match(/Win steals and boards\./g)).toHaveLength(1);
    expect(text).not.toContain("EARLIER ADVICE");
  });

  it("can explain a pivot, and an older move after a newer one replaced it", async () => {
    const d = device();
    answers = [move(), move({ headline: "Chase boards.", goingFor: ["REB", "BLK"], actions: [], noMove: true })];
    await d.ask();
    clock(23, 10);
    d.sync((s: any) => { s.matchup.strategy.winProb.STL = 0.08; });
    await d.ask();
    d.sync((s: any) => { s.allPlayers[0].injuryStatus = "OUT"; });
    const text = told(d);
    expect(text).toContain("CHANGE OF PLAN, before: Mon 10:00 AM: go for STL and REB. | what changed: STL went from 41% to 8% to win. | now: Go for REB and BLK. Stop chasing STL.");
    expect(text).toContain("Mon 10:00 AM, Larry's Move: Add Steals Streamer for tonight. | going for STL 41%, REB 55% | told them to: Add Steals Streamer, drop Bench Wing (why: Steals are close.)");
    expect(text).toContain("CHANGED SINCE THEN: Star Guard went from healthy to out.");
  });

  it("has the next matchup's Move on the last night, next to this matchup's advice", async () => {
    const d = device();
    answers = [move(), move({ headline: "Set up Monday." })];
    clock(27, 10);
    await d.ask();
    clock(27, 21);
    await d.ask();
    const text = told(d);
    expect(text).toContain("LARRY'S MOVE FOR THE NEXT MATCHUP (Roster tab) (given Sun 9:00 PM, for Mon 12/28): Set up Monday.");
    expect(text).toContain("LARRY'S MOVE (Roster tab) (given Sun 10:00 AM");
  });

  it("still sees a plan written before the memory existed", () => {
    const d = device();
    d.S.gamePlan = { mp: 10, plan: { headline: "Old plan.", pickupSteps: [] }, generatedAt: "2026-12-21T12:00:00.000Z" };
    const text = told(d);
    expect(text).toContain("GAME PLAN THIS WEEK: Old plan.");
    expect(text).not.toContain("not written yet");
  });
});

// Dec 29 2026: the morning Move named a pickup and no drop, and Check again
// kept it. The afternoon one gave a day off the schedule does not have, and
// the memory passed it on. Neither may become the plan.
describe("a wrong answer does not become the plan", () => {
  // Bench Wing (ATL) plays Wednesday and Friday. It is Monday.
  function days() {
    const s = league();
    s.scheduleLookup = { 1: ["2026-12-21", "2026-12-23", "2026-12-25"].map((date) => ({ date, timeLocal: "7:00 PM", opponent: "BOS", isHome: true })) } as any;
    s.allPlayers.forEach((p: any) => { p.nbaTeam = "ATL"; p.schedule = s.scheduleLookup[1]; });
    return s;
  }
  const dayOff = { type: "add_drop", action: "Add Steals Streamer, drop Bench Wing", reason: "Bench Wing has no game Wednesday.", players: { in: "Steals Streamer", out: "Bench Wing" } };

  it("asks once more when a pickup names no drop, and shows the finished answer", async () => {
    const d = device();
    answers = [move({ actions: undefined }), move()];
    const html = await d.ask();
    expect(html).toContain("drop Bench Wing");
    expect(prompts).toHaveLength(2);
    expect(answers).toHaveLength(0);
  });

  it("keeps nothing when the second answer is unfinished too", async () => {
    const d = device();
    answers = [move({ actions: undefined }), move({ actions: undefined }), move()];
    const html = await d.ask();
    expect(html).toContain("without naming who to add and who to drop");
    expect(html).not.toContain("Add Steals Streamer");
    expect(d.MatchupMemory.lastMove(false)).toBeNull();
    // The next tap is a real new question, not "nothing has changed".
    expect(await d.ask()).toContain("drop Bench Wing");
    expect(prompts).toHaveLength(3);
  });

  it("shows the real games, and passes only the true reason to chat and the next plan", async () => {
    const d = device(days());
    answers = [move({ actions: [dayOff] }), move({ actions: [dayOff] })];
    const html = await d.ask();
    expect(prompts).toHaveLength(2);
    expect(html).not.toContain("no game Wednesday");
    expect(html).toContain("Bench Wing 3 (Mon, Wed, Fri)");
    const told = JSON.stringify(d.MatchupMemory.forChat()) + JSON.stringify(d.MatchupMemory.forPrompt("plan", false, [])) + JSON.stringify(d.S.matchupMemory);
    expect(told).not.toContain("no game Wednesday");
    expect(chat.buildSystemPrompt(d.chatContext())).toContain("Bench Wing 3 (Mon, Wed, Fri)");
  });

  it("does not lean on a Move saved before injured players were checked", async () => {
    const d = device();
    answers = [move(), move({ headline: "Second look." })];
    await d.ask();
    Object.values(d.S.matchupMemory).forEach((rec: any) => {
      if (rec && rec.move) rec.move.result.checked = 1;
      // The version before this one stored true.
      if (rec && rec.log) rec.log.forEach((e: any) => { e.checked = true; });
    });
    expect(d.card()).toContain("Get Larry's Move");
    expect(chat.buildSystemPrompt(d.chatContext())).not.toContain("Steals are close.");
    expect(await d.ask()).toContain("Second look.");
    expect(prompts[1]).toContain("Steals Streamer");
  });

  it("does not lean on a Move saved before the checks existed", async () => {
    const d = device();
    answers = [move({ actions: [{ ...dayOff, reason: "Bench Wing is off all week." }] }), move()];
    await d.ask();
    // As the version before this one stored it.
    Object.values(d.S.matchupMemory).forEach((rec: any) => {
      if (!rec || !rec.log) return;
      if (rec.move) delete rec.move.result.checked;
      rec.log.forEach((e: any) => { delete e.checked; });
    });
    d.S.analysisCache = {};
    expect(d.card()).toContain("Get Larry's Move");
    expect(chat.buildSystemPrompt(d.chatContext())).not.toContain("off all week");
    await d.ask();
    expect(prompts).toHaveLength(2);
    // He is still told what he recommended, so he builds on it.
    expect(prompts[1]).toContain("EARLIER ADVICE THIS MATCHUP");
    expect(prompts[1]).toContain("Steals Streamer");
    expect(prompts[1]).not.toContain("off all week");
  });
});
