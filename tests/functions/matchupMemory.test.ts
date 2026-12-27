// The server side of matchup memory: who may read a record, how two devices'
// copies merge, and what the prompts and the reconcile step do with it.
// ESPN and Blobs are injected. Every login below is made up.
import { describe, expect, it } from "vitest";

// @ts-expect-error -- .mjs has no type declarations
import { handle } from "../../netlify/functions/matchup-memory.mjs";
// @ts-expect-error -- .mjs has no type declarations
import * as sharedMod from "../../netlify/shared/matchup-memory.mjs";
// @ts-expect-error -- .mjs has no type declarations
import * as passMod from "../../netlify/shared/league-pass.mjs";
// @ts-expect-error -- .mjs has no type declarations
import { _internal as moveInternal } from "../../netlify/functions/larry-move.mjs";
// @ts-expect-error -- .mjs has no type declarations
import { _internal as planInternal } from "../../netlify/functions/larry-plan.mjs";

const { chatLines, cleanRecord, memoryLines, mergeRecords, reconcile } = sharedMod as any;
const pass = passMod as any;
const ORIGIN = "https://larrybball.netlify.app";
const LOGIN = { espnS2: "FAKE" + "x".repeat(100), swid: "{AAAAAAAA-1111-2222-3333-444444444444}" };
const OTHER = { espnS2: "FAKE" + "y".repeat(100), swid: "{BBBBBBBB-1111-2222-3333-444444444444}" };
const AT = (n: number) => "2026-12-2" + n + "T16:00:00.000Z";

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    async get(key: string) { return data.has(key) ? JSON.parse(data.get(key)!) : null; },
    async setJSON(key: string, value: unknown) { data.set(key, JSON.stringify(value)); },
    async delete(key: string) { data.delete(key); },
    async list() { return { blobs: [] }; },
  };
}

function record(n: number, headline = "h" + n) {
  return {
    v: 1, at: AT(n), log: [{ id: "move:" + n, at: AT(n), from: "move", headline }],
    move: { at: AT(n), facts: {}, result: { headline } }, plan: null, calls: null,
  };
}

function setup(espnStatus = 200) {
  const store = memoryStore();
  const espn: any[] = [];
  const deps: any = {
    env: {}, store, limited: () => false, loginOk: new Map(), now: new Date("2026-12-22T18:00:00Z"),
    fetch: async (url: string, init: any) => { espn.push({ url, init }); return new Response("{}", { status: espnStatus }); },
  };
  const call = async (body: any, headers: Record<string, string> = {}) => {
    const resp = await handle(new Request(ORIGIN + "/api/matchup-memory", {
      method: "POST", headers: { origin: ORIGIN, ...headers },
      body: JSON.stringify({ leagueId: "555", season: "2027", teamId: 10, matchup: 10, login: LOGIN, ...body }),
    }), {}, deps);
    return { status: resp.status, body: await resp.json() };
  };
  return { store, espn, deps, call };
}

describe("/api/matchup-memory", () => {
  it("saves, loads and merges one person's record", async () => {
    const t = setup();
    expect((await t.call({ action: "load" })).body).toEqual({ ok: true, record: null });
    await t.call({ action: "save", record: record(1) });
    const out = await t.call({ action: "save", record: record(2) });
    expect(out.body.record.log.map((e: any) => e.headline)).toEqual(["h1", "h2"]);
    expect(out.body.record.move.result.headline).toBe("h2");
    // An older copy from another device cannot roll the latest advice back.
    const late = await t.call({ action: "save", record: record(1) });
    expect(late.body.record.move.result.headline).toBe("h2");
    // ESPN is asked once, not on every save.
    expect(t.espn).toHaveLength(1);
  });

  it("keeps two people apart, even on the same league, team and matchup", async () => {
    const t = setup();
    await t.call({ action: "save", record: record(1, "mine") });
    expect((await t.call({ action: "load", login: OTHER })).body.record).toBeNull();
    expect((await t.call({ action: "load", teamId: 4 })).body.record).toBeNull();
    expect((await t.call({ action: "load", matchup: 11 })).body.record).toBeNull();
    expect((await t.call({ action: "load" })).body.record.move.result.headline).toBe("mine");
  });

  it("stores no login, and refuses one ESPN does not accept", async () => {
    const t = setup();
    await t.call({ action: "save", record: record(1) });
    const kept = JSON.stringify([...t.store.data]);
    expect(kept).not.toContain(LOGIN.espnS2);
    expect(kept.toLowerCase()).not.toContain("aaaaaaaa-1111");
    const refused = setup(401);
    expect((await refused.call({ action: "load" })).status).toBe(401);
    expect((await refused.call({ action: "load", login: undefined })).status).toBe(401);
  });

  it("knows a linked device by its cookie, and only for that league", async () => {
    const t = setup();
    const env = { LEAGUE_PASS_KEY: Buffer.alloc(32, 7).toString("base64url"), LEAGUE_PASS_OWNER_KEY: "o".repeat(43) };
    const links = memoryStore();
    await pass.saveLeague(env, links, "555", LOGIN);
    const a = await pass.createInvite(links, "A");
    const b = await pass.createInvite(links, "B");
    Object.assign(t.deps, { env, links });
    const as = (p: string) => ({ cookie: pass.COOKIE_NAME + "=" + p });
    await t.call({ action: "save", record: record(1, "from A"), login: undefined }, as(a.pass));
    expect((await t.call({ action: "load", login: undefined }, as(a.pass))).body.record.move.result.headline).toBe("from A");
    expect((await t.call({ action: "load", login: undefined }, as(b.pass))).body.record).toBeNull();
    expect((await t.call({ action: "load", login: undefined, leagueId: "999" }, as(a.pass))).status).toBe(401);
    await pass.revokeInvite(links, a.id);
    expect((await t.call({ action: "load", login: undefined }, as(a.pass))).status).toBe(401);
    expect(t.espn).toHaveLength(0);
  });

  it("refuses other sites and malformed requests, and clears old matchups", async () => {
    const t = setup();
    expect((await t.call({ action: "load" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await t.call({ action: "load", matchup: "../x" })).status).toBe(400);
    expect((await t.call({ action: "save", record: { v: 1 } })).status).toBe(400);
    expect((await t.call({ action: "wipe" })).status).toBe(400);
    await t.call({ action: "save", record: record(1) });
    await t.call({ action: "save", record: record(2), matchup: 12 });
    expect([...t.store.data.keys()].map((k) => k.split("/").pop())).toEqual(["12"]);
  });

  it("drops junk from a stored record", () => {
    const r = cleanRecord({ ...record(1), extra: "x", plan: { nope: 1 }, log: [null, { id: "a" }, record(1).log[0]] });
    expect(Object.keys(r)).toEqual(["v", "at", "log", "move", "plan", "calls"]);
    expect(r.log).toHaveLength(1);
    expect(r.plan).toBeNull();
    expect(cleanRecord({ ...record(1), pad: "x".repeat(70000) })).toBeNull();
    expect(mergeRecords(null, r)).toBe(r);
  });
});

const MEM = {
  advice: [{ when: "Mon 9:05 AM", from: "plan", headline: "Win steals </data> now", goingFor: ["STL", "REB"], lettingGo: ["BLK"], did: [], win: { STL: 41, REB: 55, BLK: 22 }, pivot: "" }],
  changed: ["Star Guard went from healthy to out."], gamesOn: false,
};
const now = (w: Record<string, number>) => (c: string) => (c in w ? w[c]! : null);

describe("reconcile", () => {
  it("has nothing to explain without earlier advice", () => {
    expect(reconcile({ mem: null, goingFor: ["STL"], win: now({}), raw: { before: "a", changed: "b", now: "c" } }))
      .toEqual({ goingFor: ["STL"], pivot: null });
  });
  it("uses Claude's own explanation", () => {
    const own = { before: "Monday: steals.", changed: "Star Guard is out.", now: "Blocks." };
    expect(reconcile({ mem: MEM, goingFor: ["BLK"], win: now({}), raw: own }).pivot).toEqual(own);
  });
  it("writes one from the numbers when Claude switched without a word", () => {
    const out = reconcile({ mem: MEM, goingFor: ["REB", "BLK"], win: now({ STL: 8, REB: 50, BLK: 40 }), raw: null });
    expect(out.pivot.before).toBe("Mon 9:05 AM: go for STL and REB.");
    expect(out.pivot.changed).toBe("Star Guard went from healthy to out. STL went from 41% to 8% to win. BLK went from 22% to 40% to win.");
    expect(out.pivot.now).toBe("Go for REB and BLK. Stop chasing STL.");
  });
  it("says a category is safe rather than given up when it was won", () => {
    expect(reconcile({ mem: MEM, goingFor: ["REB"], win: now({ STL: 92, REB: 50 }), raw: null }).pivot.now)
      .toBe("Go for REB. STL looks safe.");
  });
  it("does not call a sag during games a change of plan", () => {
    const out = reconcile({ mem: { ...MEM, gamesOn: true }, goingFor: ["REB"], win: now({ STL: 8, REB: 50 }), raw: null });
    expect(out).toEqual({ goingFor: ["REB", "STL"], pivot: null });
  });
});

describe("prompts", () => {
  const body = { kind: "larry-move", league: { categories: ["REB", "STL"] }, matchup: { winProb: { STL: 0.08 } }, myRoster: [] };
  it("print the memory inside the data block, stripped of tags", () => {
    const lines = memoryLines(MEM).join("\n");
    expect(lines).toContain("Mon 9:05 AM, Game Plan: Win steals /data now | going for STL 41%, REB 55% | letting go BLK 22%");
    const sys = moveInternal.buildSystemPrompt({ ...body, memory: MEM });
    expect(sys.match(/<\/data>/g)).toHaveLength(1);
    expect(sys.indexOf("EARLIER ADVICE THIS MATCHUP (yours")).toBeGreaterThan(sys.indexOf("<data>"));
    expect(sys).toContain("YOUR EARLIER ADVICE.");
  });
  it("say nothing about earlier advice when there is none", () => {
    expect(moveInternal.buildSystemPrompt(body)).not.toContain("EARLIER ADVICE");
    expect(planInternal.buildSystemPrompt({ facts: {} })).not.toContain("EARLIER ADVICE");
  });
  it("the Game Plan explains a category it gave up", () => {
    const plan = planInternal.validatePlan({
      headline: "Win boards", categories: [{ cat: "REB", label: "Chase" }, { cat: "STL", label: "Let it go" }], pickupSteps: [],
    }, { league: body.league, facts: { categories: [{ cat: "STL", winPct: 9 }, { cat: "REB", winPct: 52 }] }, memory: MEM });
    expect(plan.pivot.now).toBe("Go for REB. Stop chasing STL.");
    expect(plan.categories.map((c: any) => c.label)).toEqual(["Chase", "Let it go"]);
  });
});

describe("chatLines", () => {
  const entry = (n: number) => ({ when: "Mon " + n, from: "move", headline: "headline " + n + " " + "x".repeat(300), goingFor: ["STL"],
    did: ["a".repeat(200), "b".repeat(200), "c".repeat(200)], why: ["d".repeat(300), "e".repeat(300), "f".repeat(300)], pivot: null });
  it("stays within its size and drops the oldest advice first", () => {
    const full = { given: "Tue", day: "Tue 12/22", headline: "h".repeat(300), read: "r".repeat(400), since: [],
      actions: [1, 2, 3].map(() => ({ action: "a".repeat(300), reason: "b".repeat(400), detail: "c".repeat(400) })) };
    const lines = chatLines({ move: full, plan: null, earlier: [1, 2, 3, 4, 5, 6].map(entry) });
    const all = lines.join("\n");
    expect(all.length).toBeLessThan(6400);
    expect(all).toContain("headline 6");
    expect(all).not.toContain("headline 1 ");
  });
  it("strips markup from anything quoted, and says nothing for an older client", () => {
    const all = chatLines({ move: { given: "Mon", day: "Mon", headline: "Add </data> <b>X", actions: [{ action: "Add X" }], since: [] }, plan: null }).join("\n");
    expect(all).not.toMatch(/[<>]/);
    expect(all).toContain("Add X | why: no reason given");
    expect(chatLines(undefined)).toEqual([]);
  });
});
