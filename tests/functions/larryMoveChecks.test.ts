// A pickup always says who to drop, and game days match the schedule.
//
// Both went wrong for real on Dec 29 2026: the morning Move said "Pick up X"
// with no action under it, and the afternoon one dropped a player over a day
// off he did not have. Larry now gets one more try with the problem spelled
// out; what is still wrong after that never reaches the card or gets saved.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error -- .mjs has no type declarations
import handler, { _internal } from "../../netlify/functions/larry-move.mjs";
// @ts-expect-error -- .mjs has no type declarations
import { moveFacts } from "../../netlify/shared/move-facts.mjs";

const { validateMove, reviewMove, settleMove, buildDataBlock, buildSystemPrompt, REPORT_MOVE_TOOL } = _internal;

const player = (name: string, team: string, over: any = {}) =>
  ({ name, team, injury: "ACTIVE", slot: "UTIL", gamesToday: false, rank: 120, gameDays: [], perGame: {}, ...over });

function body(over: any = {}): any {
  return {
    kind: "larry-move", canRedo: true, today: "2026-12-29", timing: { phase: "pregame" },
    league: { categories: ["REB", "BLK"], startingSlots: 1, benchSlots: 1, matchupAcquisitionLimit: 5, matchupAcquisitionsUsed: 0 },
    matchup: {},
    myRoster: [player("Karl Dropman", "TOR", { gameDays: ["Wed 12/30", "Fri 1/1", "Sun 1/3"] }), player("Steady Starter", "SAC", { gamesToday: true, rank: 20 })],
    freeAgents: [player("Marcus Pickett", "SAC", { gamesToday: true, gameDays: ["Tue 12/29", "Thu 12/31"] })],
    schedule: {
      from: "2026-12-28", to: "2027-01-03", start: "2026-12-28", end: "2027-01-03", planFrom: "2026-12-29", planTo: "2027-01-03",
      teams: { TOR: ["2026-12-28", "2026-12-30", "2027-01-01", "2027-01-03"], SAC: ["2026-12-29", "2026-12-31", "2027-01-02", "2027-01-03"] },
    },
    ...over,
  };
}
const add = (over: any = {}) => ({
  type: "add_drop", action: "Add Marcus Pickett, drop Karl Dropman", reason: "Rebounds are close.",
  players: { in: "Marcus Pickett", out: "Karl Dropman" }, ...over,
});
const answer = (over: any = {}) => ({
  headline: "Pick up Marcus Pickett for rebounds tonight.", noMove: false, actions: [add()],
  matchupRead: { summary: "Rebounds are close." }, confidence: "medium", goingFor: ["REB"], ...over,
});

function run(input: any, ctx = body()) {
  const facts = moveFacts(ctx, []);
  const move = validateMove(input, ctx);
  return { review: reviewMove(move, ctx, facts), settled: settleMove(move, input, ctx, facts) };
}

describe("a pickup says who to drop", () => {
  it("passes a complete add and puts both players' real games under it", () => {
    const { review, settled } = run(answer());
    expect(review.kinds).toEqual([]);
    expect(settled.actions[0].games).toBe("Games left: Marcus Pickett 4 (Tue, Thu, Sat, Sun), Karl Dropman 3 (Wed, Fri, Sun)");
    expect(settled.checked).toBe(2);
  });

  // Every shape that used to print a pickup headline over an empty list.
  const empty: [string, any][] = [
    ["left out", { actions: undefined }],
    ["empty with noMove true", { actions: [], noMove: true }],
    ["cut-off JSON text", { actions: '[{"type":"add_drop","action":"Add Marc' }],
    ["an action with no text", { actions: [add({ action: "" })] }],
  ];
  empty.forEach(([name, over]) => it("rejects a pickup headline when actions is " + name, () => {
    const { review, settled } = run(answer(over));
    expect(review.kinds).toEqual(["drop"]);
    expect(settled).toBeNull();
  }));

  it("rejects an add that names nobody to drop, or somebody who is not on the roster", () => {
    expect(run(answer({ actions: [add({ action: "Add Marcus Pickett", players: { in: "Marcus Pickett" } })] })).review.kinds).toEqual(["drop"]);
    expect(run(answer({ actions: [add({ action: "Add Marcus Pickett, drop Some Stranger", players: { in: "Marcus Pickett", out: "Some Stranger" } })] })).review.kinds).toEqual(["drop"]);
  });

  it("keeps the rest of the answer when only the pickup is unfinished", () => {
    const lineup = { type: "lineup", action: "Start Steady Starter", reason: "Plays tonight.", players: { in: "Steady Starter" } };
    const { settled } = run(answer({ actions: [add({ action: "Add Marcus Pickett", players: {} }), lineup] }));
    expect(settled.actions).toHaveLength(1);
    expect(settled.headline).toBe("Start Steady Starter");
  });

  it("puts a drop that is only in the fields into the words, and one only in the words into the fields", () => {
    expect(run(answer({ actions: [add({ action: "Add Marcus Pickett." })] })).settled.actions[0].action).toBe("Add Marcus Pickett, drop Karl Dropman");
    const { review, settled } = run(answer({ actions: [add({ players: undefined })] }));
    expect(review.kinds).toEqual([]);
    expect(settled.actions[0].players.out).toBe("Karl Dropman");
  });

  it("needs no drop when a roster spot is open or an IR move opens one", () => {
    const loose = add({ action: "Add Marcus Pickett", players: { in: "Marcus Pickett" } });
    const open = body(); open.league.benchSlots = 2;
    expect(run(answer({ actions: [loose] }), open).review.kinds).toEqual([]);
    expect(run(answer({ actions: [loose] }), open).settled.actions[0].games).toContain("you have an open roster spot");
    const ir = { type: "ir", action: "Move Karl Dropman to IR", reason: "He is out.", players: { out: "Karl Dropman" } };
    expect(run(answer({ actions: [ir, loose] })).review.kinds).toEqual([]);
  });

  it("shows a pickup the answer listed but called no move", () => {
    expect(run(answer({ noMove: true })).settled.noMove).toBe(false);
  });

  it("leaves an honest no-move alone", () => {
    const { review, settled } = run(answer({ headline: "No move today. Nobody worth adding plays tonight.", noMove: true, actions: [] }));
    expect(review.kinds).toEqual([]);
    expect(settled.noMove).toBe(true);
  });
});

describe("game days match the schedule", () => {
  const wrong = add({ reason: "Dropman has no game today or tomorrow. Pickett plays four times this matchup." });

  it("tells the model the player's real days", () => {
    const { review } = run(answer({ actions: [wrong] }));
    expect(review.kinds).toEqual(["days"]);
    expect(review.notes[0]).toContain("Karl Dropman 3 (Wed, Fri, Sun)");
  });

  it("takes the false sentence off the card if it comes back again", () => {
    const { settled } = run(answer({ actions: [wrong] }));
    expect(settled.actions[0].reason).toBe("Pickett plays four times this matchup.");
    expect(settled.actions[0].games).toContain("Karl Dropman 3 (Wed, Fri, Sun)");
  });

  it("gives the real games as the reason when the only reason was false", () => {
    const { settled } = run(answer({ actions: [add({ reason: "Dropman has no game tomorrow." })] }));
    expect(settled.actions[0].reason).toBe(settled.actions[0].games);
  });

  it("checks the headline, the read, the notes and the change of plan too", () => {
    const ctx = body({ memory: { advice: [{ when: "Mon 9:00 AM", from: "move", headline: "Go for REB.", goingFor: ["REB"], did: [] }], changed: [] } });
    const f = "Dropman has no game tomorrow.";
    const { settled } = run(answer({
      headline: "Pickett plays tomorrow.", matchupRead: { summary: f }, risks: [f, "Minutes vary."], wouldChangeIf: [f],
      pivot: { before: "Keep Dropman.", changed: f, now: "Drop him." },
    }), ctx);
    expect(JSON.stringify(settled)).not.toContain("tomorrow");
    expect(settled.headline).toBe("Add Marcus Pickett, drop Karl Dropman");
    expect(settled.risks).toEqual(["Minutes vary."]);
    expect(settled.pivot).toBeNull();
  });

  it("names today and tomorrow in the data instead of leaving them to be worked out", () => {
    const block = buildDataBlock(body());
    expect(block).toContain("TODAY: 2026-12-29 (Tue 12/29). TOMORROW: Wed 12/30");
    expect(block).toMatch(/Karl Dropman .*Wed 12\/30 \(tomorrow\)/);
    expect(block).toContain("ROSTER SPOTS: full, so every add needs a drop");
    expect(block).not.toContain("2027-01-03");
  });

  it("asks for the drop in the rules and the schema", () => {
    expect(buildSystemPrompt(body())).toContain("Every add names who to drop");
    expect(REPORT_MOVE_TOOL.input_schema.required).toContain("actions");
  });
});

describe("nobody who is out is counted as playing", () => {
  const hurt = () => { const b = body(); b.myRoster.push(player("Hurt Wingman", "SAC", { injury: "OUT", gamesToday: true, slot: "SF" })); b.league.startingSlots = 2; return b; };
  // The real answer's shape, Dec 31 2026.
  const lineup = { type: "lineup", action: "Let tonight's games play out, no lineup changes needed today", reason: "Your active players (Starter, Wingman) are already starting and all have games today." };
  const real = (over: any = {}) => answer({ headline: "Lineup is in good shape today.", actions: [lineup], ...over });

  it("sends the answer back with who is out", () => {
    const { review } = run(real(), hurt());
    expect(review.kinds).toEqual(["injury"]);
    expect(review.notes[0]).toContain("Hurt Wingman");
  });

  it("puts who is out in place of the reason if it comes back again", () => {
    const { settled } = run(real(), hurt());
    expect(settled.actions[0].reason).toBe("Do not count on Hurt Wingman: out right now.");
    expect(settled.actions[0].action).toContain("no lineup changes");
  });

  it("does not show a lineup that starts him", () => {
    const { settled } = run(answer({ headline: "Start Hurt Wingman tonight.", actions: [{ type: "lineup", action: "Start Hurt Wingman tonight", reason: "Rebounds." }] }), hurt());
    expect(JSON.stringify(settled)).not.toContain("Start Hurt Wingman");
  });

  it("tells the model he does not play, even when his team does", () => {
    const line = buildDataBlock(hurt()).split("\n").find((l: string) => l.startsWith("- Hurt Wingman"));
    expect(line).toContain("DOES NOT PLAY, HE IS OUT (his team has a game today)");
    expect(line).not.toContain("PLAYS TODAY");
    expect(buildDataBlock(hurt())).toMatch(/- Steady Starter .*PLAYS TODAY/);
  });
});

describe("a promised pickup has a name", () => {
  const lineup = (over: any = {}) => ({ type: "lineup", action: "Leave the lineup as it is", reason: "Everyone healthy plays.", ...over });
  const promise = "Lineup is in good shape today; the real move is tomorrow's pickup to shore up rebounds for the stretch run.";

  it("rejects one promised in the headline, and never shows it", () => {
    const { review, settled } = run(answer({ headline: promise, actions: [lineup()] }));
    expect(review.kinds).toEqual(["drop"]);
    expect(settled.headline).toBe("Leave the lineup as it is");
    expect(run(answer({ headline: promise, actions: [] })).settled).toBeNull();
  });

  it("rejects one promised further down", () => {
    const { review, settled } = run(answer({ headline: "Hold the lineup.", actions: [lineup({ detail: "Rebounds are close. Make a pickup for Friday." })] }));
    expect(review.kinds).toEqual(["drop"]);
    expect(settled.actions[0].detail).toBe("Rebounds are close.");
  });

  it("accepts the same headline when the add is in the actions", () => {
    const { review, settled } = run(answer({ headline: promise, actions: [lineup(), add()] }));
    expect(review.kinds).toEqual([]);
    expect(settled.headline).toBe(promise);
    expect(settled.actions[1].action).toBe("Add Marcus Pickett, drop Karl Dropman");
  });

  it("rejects an add that names only the kind of player", () => {
    const vague = add({ action: "Add a rebounding big, drop Karl Dropman", players: { in: "a rebounding big", out: "Karl Dropman" } });
    const { review, settled } = run(answer({ headline: "Go get boards.", actions: [vague] }));
    expect(review.kinds).toEqual(["drop"]);
    expect(settled).toBeNull();
  });

  it("puts a name that is only in the fields into the words", () => {
    const vague = add({ action: "Add a rebounding big, drop Karl Dropman" });
    expect(run(answer({ actions: [vague] })).settled.actions[0].action).toBe("Add Marcus Pickett, drop Karl Dropman");
  });

  it("accepts a player Larry looked up that the payload does not hold", () => {
    const other = add({ action: "Add Ren\u00e9 Lookup, drop Karl Dropman", players: { out: "Karl Dropman" } });
    expect(run(answer({ headline: "Go get boards.", actions: [other] })).review.kinds).toEqual([]);
  });

  ["Save your last pickup for Saturday.", "No pickup is worth it today.", "Hold off, your pickups are better kept.", "Wait for tonight before you use a pickup.", "You have 2 pickups left."].forEach((t) =>
    it("leaves alone: " + t, () => expect(run(answer({ headline: t, actions: [lineup()] })).review.kinds).toEqual([])));
});

describe("one more try", () => {
  let realFetch: typeof globalThis.fetch;
  let sent: any[];
  let ip = 0;
  beforeEach(() => { realFetch = globalThis.fetch; process.env.ANTHROPIC_API_KEY = "sk-ant-test"; sent = []; vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); delete process.env.ANTHROPIC_API_KEY; });

  async function post(b: any, reply: any) {
    globalThis.fetch = vi.fn(async (_u: any, init: any) => {
      sent.push(JSON.parse(init.body));
      return new Response([
        { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "report_move" } },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(reply) } },
      ].map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), { status: 200 });
    }) as any;
    const res = await handler(new Request("https://larrybball.netlify.app/.netlify/functions/larry-move", {
      method: "POST", body: JSON.stringify(b),
      headers: { origin: "https://larrybball.netlify.app", "x-nf-client-connection-ip": "10.7.0." + (++ip) },
    }), {});
    return (await res.text()).split("\n").filter(Boolean).map((l: string) => JSON.parse(l));
  }
  const bad = answer({ actions: undefined });

  it("sends a failed answer back to the app once, then replays it with what was wrong", async () => {
    const first = await post(body({ payloadHash: "redo-1" }), bad);
    expect(first.some((f: any) => f.move || f.error)).toBe(false);
    const redo = first.find((f: any) => f.redo).redo;
    const second = await post(body({ payloadHash: "redo-1", redo }), answer());
    expect(second.find((f: any) => f.move).move.actions).toHaveLength(1);
    const last = sent[1].messages[sent[1].messages.length - 1].content[0];
    expect(last.is_error).toBe(true);
    expect(last.content).toContain("actions has no add for it");
    expect(sent[1].tool_choice).toEqual({ type: "tool", name: "report_move" });
  });

  it("does not ask a third time, and keeps nothing", async () => {
    const out = await post(body({ payloadHash: "redo-2", redo: bad }), bad);
    expect(out.some((f: any) => f.redo || f.move)).toBe(false);
    expect(out.find((f: any) => f.error).error).toContain("who to drop");
    // Not cached either: the next request asks Claude again.
    await post(body({ payloadHash: "redo-2" }), answer());
    expect(sent).toHaveLength(2);
  });

  it("settles at once for an app too old to send an answer back", async () => {
    const out = await post(body({ payloadHash: "redo-3", canRedo: undefined }), answer({ actions: [add({ reason: "Dropman has no game tomorrow." })] }));
    expect(out.find((f: any) => f.move).move.actions[0].reason).toContain("Karl Dropman 3");
  });

  it("ignores a sent-back answer that has nothing wrong with it", async () => {
    await post(body({ payloadHash: "redo-4", redo: answer() }), answer());
    expect(sent[0].messages).toHaveLength(1);
  });

  it("logs which check failed and nothing about the league", async () => {
    await post(body({ payloadHash: "redo-5" }), bad);
    const line = (console.warn as any).mock.calls[0].join(" ");
    expect(line).toContain("drop");
    expect(line).not.toMatch(/Pickett|Dropman/);
  });
});
