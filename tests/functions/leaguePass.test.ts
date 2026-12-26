// League links, server side: netlify/shared/league-pass.mjs and the two
// functions on top of it. ESPN and Blobs are injected, so nothing here
// touches the network. Every key and cookie below is made up.

import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";

// @ts-expect-error -- .mjs has no type declarations
import * as sharedMod from "../../netlify/shared/league-pass.mjs";
// @ts-expect-error -- .mjs has no type declarations
import * as passMod from "../../netlify/functions/league-pass.mjs";
// @ts-expect-error -- .mjs has no type declarations
import * as espnMod from "../../netlify/functions/league-espn.mjs";
// @ts-expect-error -- .mjs has no type declarations
import { _internal as widgetMod } from "../../netlify/functions/larry-widget.mjs";

const shared = sharedMod as any;
const passFn = passMod as any;
const espnFn = espnMod as any;
const widget = widgetMod as any;

const OWNER = "o".repeat(43);
const ENV = { LEAGUE_PASS_KEY: Buffer.alloc(32, 7).toString("base64url"), LEAGUE_PASS_OWNER_KEY: OWNER };
const S2 = "FAKE%2Bs2" + "x".repeat(200);
const SWID = "{ABCDEF01-2345-6789-ABCD-EF0123456789}";
const ORIGIN = "https://larrybball.netlify.app";
const NOW = new Date("2026-12-26T18:00:00Z");

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    async get(key: string) { return data.has(key) ? JSON.parse(data.get(key)!) : null; },
    async setJSON(key: string, value: unknown) { data.set(key, JSON.stringify(value)); },
    async delete(key: string) { data.delete(key); },
    async list({ prefix }: { prefix: string }) {
      return { blobs: [...data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) };
    },
  };
}

function espn(status = 200, body: unknown = { settings: { name: "Test League" } }) {
  const calls: { url: string; init: any }[] = [];
  const impl = async (url: string, init: any) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, impl };
}

function setup() {
  const store = memoryStore();
  const upstream = espn();
  const deps: any = { env: ENV, store, fetch: upstream.impl, now: NOW, limited: () => false };
  const call = async (body: any, headers: Record<string, string> = {}, extra: any = {}) => {
    const req = new Request(ORIGIN + "/api/league-pass", {
      method: "POST", headers: { origin: ORIGIN, ...headers }, body: JSON.stringify(body),
    });
    const resp = await passFn.handle(req, {}, { ...deps, ...extra });
    const text = await resp.text();
    return { status: resp.status, text, body: JSON.parse(text), setCookie: resp.headers.get("set-cookie") || "" };
  };
  const owner = (body: any, extra: any = {}) => call({ ownerKey: OWNER, ...body }, {}, extra);
  const login = () => owner({ action: "save-login", leagueId: "555", espnS2: S2, swid: SWID });
  const link = async (label = "Pat") => {
    const made = await owner({ action: "invite", label });
    return { id: made.body.id as string, url: made.body.link as string, pass: made.body.link.split("#p=")[1] as string };
  };
  const read = async (pass: string, query = "view=mTeam", headers: Record<string, string> = {}, extra: any = {}) => {
    const req = new Request(ORIGIN + "/api/league-espn?" + query, {
      headers: { cookie: shared.COOKIE_NAME + "=" + pass, "x-espn-season": "2027", ...headers },
    });
    const resp = await espnFn.handle(req, {}, { ...deps, ...extra });
    return { status: resp.status, reason: resp.headers.get("x-larry-reason"), text: await resp.text(), headers: resp.headers };
  };
  return { store, upstream, deps, call, owner, login, link, read };
}

describe("league pass: encryption", () => {
  it("round trips, and hides the value", () => {
    const sealed = shared.seal(ENV, "555", { espnS2: S2, swid: SWID });
    expect(JSON.stringify(sealed)).not.toContain("FAKE");
    expect(shared.unseal(ENV, "555", sealed)).toEqual({ espnS2: S2, swid: SWID });
  });

  it("fails with the wrong key, a changed value or another league", () => {
    const sealed = shared.seal(ENV, "555", { espnS2: S2, swid: SWID });
    const other = { ...ENV, LEAGUE_PASS_KEY: Buffer.alloc(32, 8).toString("base64url") };
    const flipped = Buffer.from(sealed.data, "base64url");
    flipped[0] = flipped[0]! ^ 1;
    expect(() => shared.unseal(other, "555", sealed)).toThrow();
    expect(() => shared.unseal(ENV, "555", { ...sealed, data: flipped.toString("base64url") })).toThrow();
    expect(() => shared.unseal(ENV, "555", { ...sealed, tag: "AAAA" })).toThrow();
    expect(() => shared.unseal(ENV, "556", sealed)).toThrow();
  });

  it("refuses cookies that could add to the header", () => {
    expect(shared.cleanCookies(S2, SWID)).toEqual({ espnS2: S2, swid: SWID });
    expect(shared.cleanCookies(S2 + "\r\nX: y", SWID)).toBeNull();
    expect(shared.cleanCookies(S2 + "; a=b", SWID)).toBeNull();
    expect(shared.cleanCookies(S2, "{x}; a=b")).toBeNull();
  });
});

describe("league pass: owner actions", () => {
  it("is off until both keys are set", async () => {
    const t = setup();
    for (const env of [{}, { LEAGUE_PASS_KEY: ENV.LEAGUE_PASS_KEY }, { ...ENV, LEAGUE_PASS_KEY: "short" }]) {
      expect((await t.owner({ action: "status" }, { env })).status).toBe(503);
      expect((await t.read("x", "view=mTeam", {}, { env })).status).toBe(503);
    }
  });

  it("needs the owner key for every one of them", async () => {
    const t = setup();
    await t.login();
    for (const action of ["status", "save-login", "invite", "revoke", "remove-all"]) {
      for (const ownerKey of [undefined, "", "x".repeat(43)]) {
        expect((await t.call({ action, ownerKey })).status).toBe(401);
      }
    }
    expect(t.store.data.has("league")).toBe(true);
  });

  it("refuses other sites and requests with no origin", async () => {
    const t = setup();
    expect((await t.call({ action: "session" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await t.call({ action: "session" }, { origin: "" })).status).toBe(403);
  });

  it("checks the login with ESPN before saving it, encrypted", async () => {
    const t = setup();
    const refused = await t.owner(
      { action: "save-login", leagueId: "555", espnS2: S2, swid: SWID }, { fetch: espn(401).impl });
    expect(refused.body.error).toBe("espn_refused");
    expect(t.store.data.size).toBe(0);

    expect((await t.login()).status).toBe(200);
    expect(t.upstream.calls[0]!.url).toContain("/seasons/2027/segments/0/leagues/555?view=mSettings");
    const stored = [...t.store.data.values()].join("\n");
    expect(stored).not.toContain(S2);
    expect(stored).not.toContain(SWID);
  });

  it("will not swap the league under existing links", async () => {
    const t = setup();
    await t.login();
    const other = await t.owner({ action: "save-login", leagueId: "777", espnS2: S2, swid: SWID });
    expect(other.body.error).toBe("other_league");
  });

  it("puts the secret in the fragment and stores only its hash", async () => {
    const t = setup();
    await t.login();
    const { url, pass } = await t.link("Pat");
    expect(url.startsWith(ORIGIN + "/join#p=")).toBe(true);
    expect(new URL(url).search).toBe("");
    expect([...t.store.data.values()].join("\n")).not.toContain(pass.split(".")[1]);
  });

  it("removes the login and every link", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link();
    await t.read(pass);
    expect((await t.owner({ action: "remove-all" })).body.league).toBeNull();
    expect(t.store.data.size).toBe(0);
    expect((await t.read(pass)).status).toBe(401);
  });

  it("never returns a cookie, a key or a hash from any action", async () => {
    const t = setup();
    const texts: string[] = [];
    texts.push((await t.login()).text);
    const { id, pass } = await t.link();
    const cookie = { cookie: shared.COOKIE_NAME + "=" + pass };
    texts.push((await t.owner({ action: "status" })).text);
    texts.push((await t.call({ action: "join", pass })).text);
    texts.push((await t.call({ action: "session" }, cookie)).text);
    texts.push((await t.call({ action: "team", teamId: 3 }, cookie)).text);
    texts.push((await t.owner({ action: "revoke", id })).text);
    texts.push((await t.owner({ action: "remove-all" })).text);
    for (const text of texts) {
      expect(text).not.toContain(S2);
      expect(text).not.toContain(SWID);
      expect(text).not.toContain("secretHash");
      expect(text).not.toContain(OWNER);
      expect(text).not.toContain(ENV.LEAGUE_PASS_KEY);
      expect(text).not.toContain(pass);
    }
  });
});

describe("league pass: opening a link", () => {
  it("signs the browser in with a cookie scripts cannot read", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link("Pat");
    const joined = await t.call({ action: "join", pass });
    expect(joined.body).toEqual({ ok: true, label: "Pat", leagueId: "555", teamId: 0, expired: false });
    for (const part of ["__Host-larry_pass=" + pass, "HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
      expect(joined.setCookie).toContain(part);
    }
  });

  it("knows the person and team from the cookie alone, as a Home Screen copy has to", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link("Pat");
    const cookie = { cookie: "other=1; " + shared.COOKIE_NAME + "=" + pass };
    await t.call({ action: "team", teamId: 7 }, cookie);
    expect((await t.call({ action: "session" }, cookie)).body).toMatchObject({ ok: true, label: "Pat", teamId: 7 });
    expect((await t.call({ action: "session" })).body).toEqual({ ok: false, error: "no_link" });
  });

  it("refuses a wrong secret and a malformed link", async () => {
    const t = setup();
    await t.login();
    const { id } = await t.link();
    for (const pass of [id + "." + "A".repeat(43), "nope", "../league." + "A".repeat(43), ""]) {
      expect((await t.call({ action: "join", pass })).status).toBe(401);
    }
  });

  it("turning one link off stops it at once and leaves the other alone", async () => {
    const t = setup();
    await t.login();
    const a = await t.link("Pat");
    const b = await t.link("Sam");
    expect((await t.read(a.pass)).status).toBe(200);
    await t.owner({ action: "revoke", id: a.id });
    const off = await t.read(a.pass);
    expect([off.status, off.reason]).toEqual([401, "link-off"]);
    expect((await t.call({ action: "join", pass: a.pass })).body.error).toBe("link_off");
    expect((await t.read(b.pass)).status).toBe(200);
  });

  it("a late usage note cannot bring back a link that was turned off", async () => {
    const t = setup();
    await t.login();
    const { id, pass } = await t.link();
    await t.owner({ action: "revoke", id });
    await shared.touchInvite(t.store, id, { now: NOW });
    expect(await shared.findInvite(t.store, pass)).toBeNull();
    expect((await t.owner({ action: "status" })).body.invites).toEqual([]);
  });
});

describe("league pass: reading ESPN through a link", () => {
  it("adds the saved login on the server and always reads the saved league", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link();
    const out = await t.read(pass, "view=mTeam&view=mRoster&leagueId=999", { "x-espn-league-id": "999", "x-espn-s2": "mine" });
    const sent = t.upstream.calls.at(-1)!;
    expect(out.status).toBe(200);
    expect(sent.url).toBe("https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/555?view=mTeam&view=mRoster");
    expect(sent.init.headers.Cookie).toBe("espn_s2=" + S2 + "; SWID=" + SWID);
    expect(sent.init.method).toBeUndefined();
    expect(sent.init.redirect).toBe("manual");
    expect(out.headers.get("cache-control")).toContain("no-store");
    expect(out.text).not.toContain(S2);
  });

  it("only allows the views on the list, by GET", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link();
    const before = t.upstream.calls.length;
    for (const q of ["", "view=mPendingTransactions", "view=mTeam&view=kona_league_communication", "view=mTransactions2"]) {
      expect((await t.read(pass, q)).status).toBe(400);
    }
    expect((await t.read(pass, "view=kona_player_info&scoringPeriodId=1%26view%3Dx")).status).toBe(400);
    expect((await t.read(pass, "view=mTeam", { "x-espn-season": "2027/../x" })).status).toBe(400);
    const post = new Request(ORIGIN + "/api/league-espn?view=mTeam", { method: "POST" });
    expect((await espnFn.handle(post, {}, t.deps)).status).toBe(405);
    expect(t.upstream.calls.length).toBe(before);
  });

  it("allows every view js/espn.js asks for", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../js/espn.js"), "utf8");
    const used = new Set<string>();
    for (const m of src.matchAll(/fetchESPN\(\[([^\]]*)\]/g)) {
      for (const v of m[1]!.matchAll(/'(\w+)'/g)) used.add(v[1]!);
    }
    for (const line of src.split("\n")) {
      if (line.includes("leagueUrl()")) for (const v of line.matchAll(/view=(\w+)/g)) used.add(v[1]!);
    }
    expect(used.size).toBeGreaterThan(9);
    for (const v of used) expect(espnFn.VIEWS).toContain(v);
  });

  it("drops the signed-in manager's own fields if ESPN sends them", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link();
    const out = await t.read(pass, "view=mTeam", {}, { fetch: espn(200, { teams: [1], pendingTransactions: ["secret"] }).impl });
    expect(JSON.parse(out.text)).toEqual({ teams: [1] });
  });

  it("marks the login expired on a 401, and a reconnect clears it", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link();
    const out = await t.read(pass, "view=mTeam", {}, { fetch: espn(401).impl });
    expect([out.status, out.reason]).toEqual([401, "login-expired"]);
    expect((await t.owner({ action: "status" })).body.league.expired).toBe(true);
    await t.owner({ action: "save-login", leagueId: "555", espnS2: S2 + "new", swid: SWID }, { now: new Date("2026-12-27T18:00:00Z") });
    expect((await t.owner({ action: "status" })).body.league.expired).toBe(false);
    expect((await t.read(pass)).status).toBe(200);
  });

  it("does not call the login expired over an old season", async () => {
    const t = setup();
    await t.login();
    const { pass } = await t.link();
    const out = await t.read(pass, "view=mDraftDetail", { "x-espn-season": "2019" }, { fetch: espn(401).impl });
    expect(out.status).toBe(403);
    expect((await t.owner({ action: "status" })).body.league.expired).toBe(false);
  });

  it("a failure from before the reconnect does not flag the new login", async () => {
    const t = setup();
    await t.login();
    await shared.markExpired(t.store, "2020-01-01T00:00:00.000Z", NOW);
    expect((await shared.leagueInfo(t.store)).expired).toBe(false);
  });
});

describe("league pass: the widget", () => {
  const env = { ...ENV, LARRY_WIDGET_LEAGUE_ID: "555", LARRY_WIDGET_ESPN_S2: "old", LARRY_WIDGET_SWID: SWID };
  const league = { teams: [{ id: 4, owners: [SWID], roster: { entries: [] } }], schedule: [], status: {} };
  const deps = (store: any, reads: string[], refuse = "") => ({
    store, news: async () => ({ text: "", published: "" }), loadMove: async () => null,
    espn: async (_url: string, headers: any) => {
      reads.push(headers.Cookie);
      if (refuse && headers.Cookie.includes(refuse)) throw Object.assign(new Error("ESPN"), { status: 401 });
      return league;
    },
  });

  it("uses the saved login first", async () => {
    const t = setup();
    await t.login();
    const reads: string[] = [];
    expect((await widget.readWidget(env, NOW, deps(t.store, reads))).status).toBe(200);
    expect(reads).toEqual(["espn_s2=" + S2 + "; SWID=" + SWID]);
  });

  it("falls back to the environment variables", async () => {
    const t = setup();
    const old = "espn_s2=old; SWID=" + SWID;
    let reads: string[] = [];
    await widget.readWidget(env, NOW, deps(t.store, reads));
    expect(reads).toEqual([old]);
    // Saved, but ESPN no longer accepts it.
    await t.login();
    reads = [];
    expect((await widget.readWidget(env, NOW, deps(t.store, reads, S2))).status).toBe(200);
    expect(reads.at(-1)).toBe(old);
    // Links never set up, or saved for another league.
    reads = [];
    await widget.readWidget({ ...env, LEAGUE_PASS_KEY: "" }, NOW, deps(t.store, reads));
    await widget.readWidget({ ...env, LARRY_WIDGET_LEAGUE_ID: "1" }, NOW, deps(t.store, reads));
    expect(reads).toEqual([old, old]);
  });
});
