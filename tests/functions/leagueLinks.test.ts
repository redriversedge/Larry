// League links, browser side: js/league-links.js, and the headers js/espn.js
// sends on a linked device. Both are browser IIFEs, loaded here with the
// globals they close over.

import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const PASS = "0123456789abcdef01." + "A".repeat(43);

function freshState(): any {
  return {
    setupComplete: false,
    espn: { leagueId: "", espnS2: "", swid: "", connected: false, lastSync: null, pass: null },
    league: { seasonId: 2027 }, myTeam: { teamId: 0 }, teams: [], matchup: {}, allPlayers: [], freeAgents: [],
    analysisCache: {},
  };
}

function load(opts: any = {}) {
  const S = Object.assign(freshState(), opts.state || {});
  const storage = new Map<string, string>(Object.entries(opts.storage || {}));
  const posts: any[] = [];
  const log: string[] = [];
  const location = { hash: opts.hash || "", pathname: opts.path || "/" };
  const win: any = {
    location, confirm: () => opts.confirm !== false, prompt: () => opts.typed ?? null,
    history: { replaceState: (_a: any, _b: any, url: string) => { log.push("url " + url); location.hash = ""; } },
    crypto: globalThis.crypto, matchMedia: () => ({ matches: !!opts.installed }),
  };
  const g: Record<string, any> = {
    window: win, S, SYNC_IN_PROGRESS: false, console,
    navigator: { userAgent: opts.ua || "", clipboard: { writeText: async (t: string) => { log.push("copied " + t); } } },
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); },
    },
    fetch: async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      posts.push(body);
      const [status, data] = (opts.server || (() => [200, { ok: false }]))(body);
      return { ok: status < 400, status, json: async () => data };
    },
    initState: freshState, render: () => {}, buildNav: () => {}, updateNav: () => {}, saveState: () => {}, autosave: () => {},
    startAutoRefresh: () => { log.push("refresh"); }, showToast: (m: string) => { log.push("toast " + m); },
    fallbackCopy: () => {}, getLarryAvatar: () => "",
    esc: (s: any) => String(s ?? "").replace(/</g, "&lt;").replace(/'/g, "&#39;"),
    ESPNSync: { syncAll: async () => { log.push("sync"); S.espn.connected = opts.syncWorks !== false; } },
  };
  const src = fs.readFileSync(path.join(ROOT, "js/league-links.js"), "utf8");
  const L = new Function(...Object.keys(g), src + "\nreturn LeagueLinks;")(...Object.values(g));
  return { L, S, posts, log, storage, settle: () => new Promise((r) => setTimeout(r, 10)) };
}

const joined = (teamId = 0) => () => [200, { ok: true, label: "Pat", leagueId: "555", teamId, expired: false }];

describe("league links: opening one", () => {
  it("reads a pass from a link, a message or a fragment, and nothing else", () => {
    const { L } = load();
    expect(L.parseLink("#p=" + PASS)).toBe(PASS);
    expect(L.parseLink("https://larrybball.netlify.app/join#p=" + PASS)).toBe(PASS);
    expect(L.parseLink("Your Larry link: https://larrybball.netlify.app/join#p=" + PASS + " enjoy")).toBe(PASS);
    for (const bad of ["", "#p=abc", "#p=" + PASS + "x", "hello", null]) expect(L.parseLink(bad)).toBe("");
  });

  it("clears the address bar, joins, keeps no ESPN login and loads the league", async () => {
    const t = load({ hash: "#p=" + PASS, path: "/join", server: joined() });
    t.L.boot();
    expect(t.log[0]).toBe("url /");
    await t.settle();
    expect(t.posts[0]).toEqual({ action: "join", pass: PASS });
    expect(t.S.espn).toMatchObject({ leagueId: "555", espnS2: "", swid: "", pass: { label: "Pat", off: false } });
    expect(t.log).toContain("sync");
    expect(JSON.stringify(t.S)).not.toContain(PASS);
    expect([...t.storage.values()].join("")).not.toContain(PASS);
  });

  it("opens the Home Screen copy on the right team from the cookie alone", async () => {
    const t = load({ server: joined(7) });
    t.L.boot();
    await t.settle();
    expect(t.posts[0]).toEqual({ action: "session" });
    expect(t.S.setupComplete).toBe(true);
    expect(t.S.myTeam.teamId).toBe(7);
  });

  it("keeps the team someone already had in the same league, and only then", async () => {
    const state = (leagueId: string) => ({ setupComplete: true, myTeam: { teamId: 3 },
      espn: { leagueId, espnS2: "mine", swid: "x", connected: true, lastSync: "t", pass: null } });
    const same = load({ hash: "#p=" + PASS, server: joined(), state: state("555") });
    same.L.boot();
    await same.settle();
    expect(same.S.myTeam.teamId).toBe(3);
    const other = load({ hash: "#p=" + PASS, server: joined(), state: state("9") });
    other.L.boot();
    await other.settle();
    expect(other.S.myTeam.teamId).toBe(0);
  });

  it("asks before replacing a device's own ESPN login", async () => {
    const t = load({ hash: "#p=" + PASS, confirm: false, server: joined(),
      state: { setupComplete: true, espn: { leagueId: "555", espnS2: "mine", swid: "x", connected: true, pass: null } } });
    t.L.boot();
    await t.settle();
    expect(t.posts).toEqual([]);
    expect(t.S.espn.espnS2).toBe("mine");
  });

  it("leaves people who paste their own cookies alone", async () => {
    const t = load({ state: { setupComplete: true, espn: { leagueId: "1", espnS2: "mine", swid: "x", connected: true, pass: null } } });
    t.L.boot();
    t.L.afterSync();
    await t.settle();
    expect(t.posts).toEqual([]);
  });

  it("says when a link is off, with no Try again", async () => {
    const t = load({ hash: "#p=" + PASS, server: () => [401, { ok: false, error: "link_off", message: "This Larry link is not active." }] });
    t.L.boot();
    await t.settle();
    const box = { innerHTML: "" };
    expect(t.L.renderScreen(box)).toBe(true);
    expect(box.innerHTML).toContain("not active");
    expect(box.innerHTML).toContain("Paste your Larry link");
    expect(box.innerHTML).not.toContain("Try again");
  });

  it("shows the Home Screen tip only in a browser tab on an iPhone", () => {
    const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)";
    const state = { setupComplete: true, espn: { pass: { label: "Pat" } } };
    expect(load({ ua, state }).L.renderInstallTip()).toContain("Add to Home Screen");
    expect(load({ ua, state, installed: true }).L.renderInstallTip()).toBe("");
    expect(load({ ua: "Android", state }).L.renderInstallTip()).toBe("");
    expect(load({ ua }).L.renderInstallTip()).toBe("");
  });
});

describe("league links: the owner's device", () => {
  const own = { setupComplete: true, espn: { leagueId: "555", espnS2: "new", swid: "x", connected: true, pass: null } };

  it("makes two different 32-byte keys, and keeps the owner key out of app state", () => {
    const t = load({ state: own });
    t.L.copySetupKeys();
    const text = t.log.find((l) => l.startsWith("copied"))!;
    const enc = /LEAGUE_PASS_KEY=([\w-]{43})\n/.exec(text)![1]!;
    const owner = /LEAGUE_PASS_OWNER_KEY=([\w-]{43})$/.exec(text)![1]!;
    expect(enc).not.toBe(owner);
    expect(Buffer.from(enc, "base64url").length).toBe(32);
    expect(JSON.parse(t.storage.get("larry_links_owner")!).key).toBe(owner);
    expect(JSON.stringify(t.S)).not.toContain(owner);
    expect([...t.storage.values()].join("")).not.toContain(enc);
  });

  it("sends a reconnected login once, and not when nothing changed", async () => {
    const t = load({ state: own, storage: { larry_links_owner: JSON.stringify({ key: "k", sent: "old" }) },
      server: () => [200, { ok: true, league: {}, invites: [] }] });
    t.L.afterSync();
    await t.settle();
    t.L.afterSync();
    await t.settle();
    expect(t.posts).toEqual([{ action: "save-login", ownerKey: "k", leagueId: "555", espnS2: "new", swid: "x" }]);
  });

  it("never sends the login before the owner has chosen to save it", async () => {
    const t = load({ state: own, storage: { larry_links_owner: JSON.stringify({ key: "k" }) } });
    t.L.afterSync();
    await t.settle();
    expect(t.posts).toEqual([]);
  });

  it("escapes names from the server", async () => {
    const t = load({ state: own, storage: { larry_links_owner: JSON.stringify({ key: "k" }) },
      server: () => [200, { ok: true, league: { savedAt: "2026-12-26" }, invites: [{ id: "a", label: "<img>" }] }] });
    await t.L.refresh();
    expect(t.L.renderSettingsCard()).toContain("&lt;img>");
  });
});

describe("espn.js on a linked device", () => {
  function sync(pass: any, status = 200, reason = "") {
    const S: any = { espn: { leagueId: "555", espnS2: "s2", swid: "sw", pass }, league: { seasonId: 2027 } };
    const calls: any[] = [];
    const g: Record<string, any> = {
      S, window: {}, console, setEspnExpired: (v: boolean) => { S.espn.cookieExpired = v; },
      fetch: async (url: string, init: any) => {
        calls.push({ url, headers: init.headers });
        return { ok: status === 200, status, json: async () => ({}), headers: { get: () => reason } };
      },
    };
    const src = fs.readFileSync(path.join(ROOT, "js/espn.js"), "utf8");
    const E = new Function(...Object.keys(g), src + "\nreturn ESPNSync;")(...Object.values(g));
    return { E, S, calls };
  }

  it("sends no ESPN credentials, to the link endpoint", async () => {
    const t = sync({ label: "Pat" });
    await t.E.fetchLeague();
    expect(t.calls[0].url.startsWith("/api/league-espn?view=mTeam")).toBe(true);
    expect(t.calls[0].headers).toEqual({ "x-espn-season": "2027" });
  });

  it("is unchanged for everyone else", async () => {
    const t = sync(null);
    await t.E.fetchLeague();
    expect(t.calls[0].url.startsWith("/.netlify/functions/espn-proxy?view=mTeam")).toBe(true);
    expect(t.calls[0].headers).toEqual({
      "x-espn-season": "2027", "x-espn-league-id": "555", "x-espn-s2": "s2", "x-espn-swid": "sw",
    });
  });

  it("tells a link that was turned off from an expired login", async () => {
    const off = sync({ label: "Pat" }, 401, "link-off");
    await off.E.fetchLeague().catch(() => {});
    expect(off.S.espn).toMatchObject({ cookieExpired: true, pass: { off: true } });
    const expired = sync({ label: "Pat" }, 401, "login-expired");
    await expired.E.fetchLeague().catch(() => {});
    expect(expired.S.espn).toMatchObject({ cookieExpired: true, pass: { off: false } });
  });
});

describe("the background update and an opening link", () => {
  function worker(controller: any, busy: boolean) {
    const core = fs.readFileSync(path.join(ROOT, "js/core.js"), "utf8");
    const src = core.slice(core.indexOf("function registerServiceWorker"), core.indexOf("function showUpdateToast"));
    const log: string[] = [];
    let changed = () => {};
    const navigator = { serviceWorker: {
      controller, addEventListener: (_n: string, fn: () => void) => { changed = fn; }, register: async () => {},
    } };
    new Function("navigator", "location", "SYNC_IN_PROGRESS", "LeagueLinks", "showUpdateToast", src + "\nregisterServiceWorker();")(
      navigator, { reload: () => log.push("reload") }, false, { isBusy: () => busy }, () => log.push("toast"));
    return { log, change: () => changed() };
  }

  it("does not reload a first visit, which would lose the link", () => {
    const t = worker(null, true);
    t.change();
    expect(t.log).toEqual([]);
    // A real update later in the same visit still arrives.
    const later = worker(null, false);
    later.change();
    later.change();
    expect(later.log).toEqual(["reload"]);
  });

  it("waits while a link opens, and otherwise still reloads for a new build", () => {
    const busy = worker({}, true);
    busy.change();
    expect(busy.log).toEqual(["toast"]);
    const idle = worker({}, false);
    idle.change();
    expect(idle.log).toEqual(["reload"]);
  });
});
