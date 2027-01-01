// The saved chat (js/chat.js): what is still there after the page goes away.
//
// An iPhone drops a Home Screen app from memory soon after you leave it. Each
// "page" below is a fresh load of the script over the same phone storage,
// which is exactly what coming back to Larry does.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";

const SRC = fs.readFileSync(path.resolve(__dirname, "../../js/chat.js"), "utf8");
const KEY = "larry_chat|500|10";

let disk: Map<string, string>;
let bodies: any[];
let reply: (init: any) => Promise<Response>;

// Object.keys() on a real localStorage lists its entries, so this is a proxy
// over the map rather than an object with methods.
function storage(opts: { limit?: number } = {}) {
  const api: any = {
    getItem: (k: string) => (disk.has(k) ? disk.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (opts.limit && v.length > opts.limit) throw new Error("QuotaExceededError");
      disk.set(k, String(v));
    },
    removeItem: (k: string) => { disk.delete(k); },
  };
  return new Proxy(api, {
    ownKeys: () => Array.from(disk.keys()),
    getOwnPropertyDescriptor: (_t, k) => (disk.has(String(k)) ? { enumerable: true, configurable: true } : undefined),
  });
}

function openPage(opts: { teamId?: number; syncing?: boolean; confirm?: boolean; limit?: number } = {}) {
  const el = () => ({ innerHTML: "", value: "", disabled: false, scrollTop: 0, scrollHeight: 0, clientHeight: 0, focus() {}, setSelectionRange() {} });
  const els: Record<string, any> = { "chat-messages": el(), "chat-stream-think": el(), "chat-stream-text": el(), "chat-input": el() };
  const listeners: Array<() => void> = [];
  const doc: any = {
    hidden: false,
    activeElement: null,
    getElementById: (id: string) => els[id] || null,
    querySelector: () => el(),
    addEventListener: (_n: string, fn: () => void) => { listeners.push(fn); },
  };
  const S: any = {
    espn: { leagueId: "500" }, league: {}, matchup: {}, allPlayers: [],
    myTeam: { teamId: opts.teamId === undefined ? 10 : opts.teamId, players: [] },
  };
  const world: any = { syncing: !!opts.syncing };
  const globals: Record<string, any> = {
    document: doc, S, localStorage: storage(opts), TextDecoder, AbortController,
    console: { error: () => {} },
    confirm: () => opts.confirm !== false,
    fetch: (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return reply(init); },
    esc: (s: any) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"),
    getLarryAvatar: () => "", render: () => {}, getOrderedCategories: () => [], byDurantRank: () => 0,
    getMatchupWindow: () => ({}), pickupStartDateStr: () => "", gameDatesBetween: () => [],
    localDateStr: (d: any) => {
      const x = new Date(d);
      return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
    },
    shortDayLabel: (d: string) => {
      const [y, m, day] = String(d).split("-").map(Number);
      return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(y!, m! - 1, day).getDay()] + " " + m + "/" + day;
    },
    matchupPhase: () => ({}), pickupAllowance: () => ({}),
    ChatTools: { label: (n: string) => n, run: async () => "{}" },
    Engines: { ensureDURANT: () => {}, isValidAddCandidate: () => false, generateRecommendations: () => [] },
    world,
  };
  const names = Object.keys(globals);
  const api = new Function(...names,
    "Object.defineProperty(globalThis, 'SYNC_IN_PROGRESS', { configurable: true, get: function() { return world.syncing; } });" +
    SRC + "\n; return { renderChat: renderChat, sendChat: sendChat, retryChat: retryChat, newChat: newChat, " +
    "forgetChats: forgetChats, onChatInput: onChatInput, html: chatMessagesHtml, toSend: chatMessagesToSend, " +
    "state: function() { return { text: _chatHistory.map(function(m) { return m.content; }), error: _chatError, " +
    "canRetry: _chatCanRetry, sending: _chatSending, due: _chatResumeDue, draft: _chatDraft }; } };",
  )(...names.map((n) => globals[n]));
  const container: any = { innerHTML: "" };
  const page = {
    ...api, S, els, world, container,
    show: () => { api.renderChat(container); return container.innerHTML as string; },
    leave: () => { doc.hidden = true; listeners.forEach((f) => f()); },
    comeBack: () => { doc.hidden = false; listeners.forEach((f) => f()); },
  };
  return page;
}

const line = (o: unknown) => new TextEncoder().encode(JSON.stringify(o) + "\n");
const answer = (text: string) => async () => new Response(new ReadableStream({
  start(c) { c.enqueue(line({ t: text })); c.enqueue(line({ done: true })); c.close(); },
}));

// An answer that starts and then hangs, until the test breaks or ends it.
function hanging(first: string) {
  let ctrl: any;
  const fn = async () => new Response(new ReadableStream({
    start(c) { ctrl = c; if (first) c.enqueue(line({ t: first })); },
  }));
  return { fn, breakIt: () => ctrl.error(new TypeError("Load failed")), cutSilently: () => ctrl.close(), push: (o: unknown) => ctrl.enqueue(line(o)) };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  disk = new Map();
  bodies = [];
  reply = answer("Start Star Guard.");
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 1, 9, 30));
});

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as any).SYNC_IN_PROGRESS;
});

describe("saved chat: coming back to Larry", () => {
  it("still has the conversation, and Larry still has its context", async () => {
    await openPage().sendChat("Who should I start?");

    const back = openPage();
    const html = back.show();
    expect(back.state().text).toEqual(["Who should I start?", "Start Star Guard."]);
    expect(html).toContain("Start Star Guard.");
    expect(html).not.toContain("quick-asks");

    await back.sendChat("And on Saturday?");
    expect(bodies[1].messages).toEqual([
      { role: "user", content: "Who should I start?" },
      { role: "assistant", content: "Start Star Guard." },
      { role: "user", content: "And on Saturday?" },
    ]);
  });

  it("does not ask anything again when the last answer was finished", async () => {
    await openPage().sendChat("q");
    openPage().show();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bodies).toHaveLength(1);
  });

  it("keeps a half-typed question, through a reload and through a sync", async () => {
    const first = openPage();
    first.show();
    first.onChatInput({ value: 'Is "Wag' });
    expect(first.show()).toContain('value="Is &quot;Wag"');
    first.leave();

    const back = openPage();
    expect(back.show()).toContain('value="Is &quot;Wag"');
    back.els["chat-input"].value = "Is Wagner out?";
    await back.sendChat();
    expect(openPage().show()).toContain('value=""');
  });

  it("keeps each team's chat apart", async () => {
    await openPage().sendChat("mine");
    const other = openPage({ teamId: 4 });
    other.show();
    expect(other.state().text).toEqual([]);
    await other.sendChat("theirs");
    const back = openPage();
    back.show();
    expect(back.state().text[0]).toBe("mine");
  });

  it("starts empty on a damaged save rather than failing", () => {
    for (const bad of ["{not json", "[]", "null", '{"messages":[null,{"role":"system","content":"x"},{"role":"user"}]}']) {
      disk.set(KEY, bad);
      const page = openPage();
      expect(page.show()).toContain("quick-asks");
      expect(page.state().error).toBe("");
    }
  });

  it("keeps the recent part when the phone's storage is full", async () => {
    const page = openPage({ limit: 3000 });
    for (let i = 0; i < 20; i++) await page.sendChat("question " + i);
    const back = openPage();
    back.show();
    expect(back.state().text).toHaveLength(20);
    expect(back.state().text[18]).toBe("question 19");
  });
});

describe("saved chat: leaving while Larry is answering", () => {
  it("asks again once after a reload, after the sync, without repeating the question on screen", async () => {
    reply = hanging("Start St").fn;
    openPage().sendChat("Who should I start?");
    await settle();

    reply = answer("Start Star Guard.");
    const back = openPage({ syncing: true });
    expect(back.show()).toContain("Going back to your question");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(bodies).toHaveLength(1); // waiting for fresh numbers
    back.world.syncing = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(bodies).toHaveLength(2);
    expect(back.state().text).toEqual(["Who should I start?", "Start Star Guard."]);
    expect(back.state().error).toBe("");
  });

  it("does not try a second time by itself: the next one is a Retry button", async () => {
    reply = hanging("").fn;
    openPage().sendChat("q");
    await settle();
    openPage().show();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(bodies).toHaveLength(2);

    const third = openPage();
    const html = third.show();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bodies).toHaveLength(2);
    expect(html).toContain("retryChat()");

    reply = answer("Here.");
    await third.retryChat();
    expect(third.state().text).toEqual(["q", "Here."]);
  });

  it("leaves a question from yesterday to a Retry button", async () => {
    reply = hanging("").fn;
    openPage().sendChat("q");
    await settle();
    vi.setSystemTime(new Date(2027, 0, 2, 9, 30));
    const back = openPage();
    expect(back.show()).toContain("retryChat()");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bodies).toHaveLength(1);
  });

  it("asks again when the phone only cut the connection", async () => {
    const h = hanging("Start St");
    reply = h.fn;
    const page = openPage();
    page.show();
    page.sendChat("q");
    await settle();
    page.leave();
    h.breakIt();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bodies).toHaveLength(1); // not while the app is in the background

    reply = answer("Start Star Guard.");
    page.comeBack();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(page.state().text).toEqual(["q", "Start Star Guard."]);
    expect(bodies).toHaveLength(2);
  });

  it("does not pass half an answer off as a whole one when the reply just stops", async () => {
    const h = hanging("Start St");
    reply = h.fn;
    const page = openPage();
    page.show();
    page.sendChat("q");
    await settle();
    h.cutSilently();
    await settle();
    expect(page.state().text[1]).toContain("(answer was cut short)");
  });

  it("offers Retry when the connection drops with the app open", async () => {
    const h = hanging("Start St");
    reply = h.fn;
    const page = openPage();
    page.show();
    page.sendChat("q");
    await settle();
    h.breakIt();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(bodies).toHaveLength(1);
    expect(page.state().canRetry).toBe(true);
    expect(page.html()).toContain("retryChat()");
    expect(page.state().text).toEqual(["q"]);
  });

  it("gives up on a connection that never says it died", async () => {
    reply = hanging("").fn;
    const page = openPage();
    page.show();
    page.sendChat("q");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.state().sending).toBe(false);
    expect(page.state().canRetry).toBe(true);
  });

  it("a new question typed first goes instead of the repeat", async () => {
    reply = hanging("").fn;
    openPage().sendChat("first");
    await settle();
    reply = answer("Both answered.");
    const back = openPage();
    back.show();
    await back.sendChat("second");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bodies).toHaveLength(2);
    expect(back.state().text).toEqual(["first", "second", "Both answered."]);
  });
});

describe("saved chat: New chat", () => {
  it("erases it only after a yes", async () => {
    await openPage().sendChat("q");
    const no = openPage({ confirm: false });
    no.show();
    no.newChat();
    expect(no.state().text).toHaveLength(2);

    const yes = openPage();
    yes.show();
    yes.newChat();
    expect(disk.size).toBe(0);
    expect(openPage().show()).toContain("quick-asks");
  });

  it("does not let the old answer land in the new chat", async () => {
    const h = hanging("Old ");
    reply = h.fn;
    const page = openPage();
    page.show();
    page.sendChat("old question");
    await settle();
    page.newChat();
    reply = answer("New answer.");
    await page.sendChat("new question");
    try { h.push({ t: "answer" }); h.push({ done: true }); } catch { /* already cancelled */ }
    await settle();
    expect(page.state().text).toEqual(["new question", "New answer."]);
  });

  it("does not show the old question's failure in the new chat", async () => {
    const h = hanging("Old ");
    reply = h.fn;
    const page = openPage();
    page.show();
    page.sendChat("old question");
    await settle();
    page.newChat();
    h.breakIt();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.state()).toMatchObject({ text: [], error: "", canRetry: false, sending: false, due: false });
    expect(bodies).toHaveLength(1);
  });

  it("disconnecting or resetting erases every saved chat and nothing else", async () => {
    await openPage().sendChat("a");
    await openPage({ teamId: 4 }).sendChat("b");
    disk.set("larry_state", "{}");
    openPage().forgetChats();
    expect(Array.from(disk.keys())).toEqual(["larry_state"]);
  });
});

describe("saved chat: a chat that runs for days", () => {
  it("shows the day, and tells Larry which questions are old", async () => {
    vi.setSystemTime(new Date(2026, 11, 30, 21, 0));
    await openPage().sendChat("two days ago");
    vi.setSystemTime(new Date(2026, 11, 31, 23, 50)); // late, still the 31st here
    await openPage().sendChat("last night");
    vi.setSystemTime(new Date(2027, 0, 1, 0, 10));
    const page = openPage();
    page.show();
    await page.sendChat("now");

    const days = (page.html().match(/chat-day">[^<]+/g) || []).map((d: string) => d.slice(10));
    expect(days).toEqual(["Wed 12/30", "Yesterday", "Today"]);
    expect(bodies[2].messages.map((m: any) => m.day)).toEqual(
      ["Wed 12/30", "Wed 12/30", "Thu 12/31", "Thu 12/31", undefined]);
  });

  it("shows no day line on a chat that is all from today", async () => {
    const page = openPage();
    await page.sendChat("q");
    expect(page.html()).not.toContain("chat-day");
  });

  it("sends only the 20 messages the function reads, and saves the last 100", async () => {
    const page = openPage();
    for (let i = 0; i < 70; i++) await page.sendChat("question " + i);
    expect(bodies[69].messages).toHaveLength(20);
    expect(bodies[69].messages[19].content).toBe("question 69");
    expect(JSON.parse(disk.get(KEY)!).messages).toHaveLength(100);
  });
});
