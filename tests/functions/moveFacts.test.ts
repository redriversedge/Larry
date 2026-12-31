// What a Move says about game days, checked against the schedule.
//
// Dec 29 2026: Move told the owner to drop a player who "has no game today or
// tomorrow". He played the next day. Invented players on real NBA teams.
import { describe, expect, it } from "vitest";
// @ts-expect-error -- .mjs has no type declarations
import { falseGameClaims, findPlayer, gamesLeft, injuredClaims, moveFacts, withoutFalseClaims } from "../../netlify/shared/move-facts.mjs";

// Tuesday, day 2 of a Monday to Sunday matchup.
const ctx = {
  today: "2026-12-29",
  myRoster: [
    { name: "Karl Dropman", team: "TOR", injury: "ACTIVE" },
    { name: "Hurt Wingman", team: "ORL", injury: "OUT" },
  ],
  freeAgents: [{ name: "Marcus Pickett Jr.", team: "SAC", injury: "ACTIVE" }],
  schedule: {
    from: "2026-12-28", to: "2027-01-03", start: "2026-12-28", end: "2027-01-03", planFrom: "2026-12-29", planTo: "2027-01-03",
    teams: {
      TOR: ["2026-12-28", "2026-12-30", "2027-01-01", "2027-01-03"],
      SAC: ["2026-12-29", "2026-12-31", "2027-01-02", "2027-01-03"],
      ORL: ["2026-12-29", "2027-01-01"],
      DEN: ["2026-12-30"],
    },
  },
};
const facts = moveFacts(ctx, []);

describe("statements the schedule contradicts", () => {
  const wrong = [
    "Dropman has no game today or tomorrow, Pickett plays four times this matchup including tonight.",
    "Add Pickett and drop Dropman, who has no game tomorrow.",
    "Dropman does not play until Friday.",
    "Dropman has 2 games left.",
    "Dropman is idle Wednesday.",
    "Pickett plays tonight and tomorrow.",
    "Pickett plays Tue, Wed and Sun.",
    "Pickett has five games left this week.",
    "Hurt Wingman has no game tonight.",
  ];
  wrong.forEach((t) => it("catches: " + t, () => expect(falseGameClaims(t, facts)).toHaveLength(1)));

  const right = [
    "Pick up Marcus Pickett Jr. for Karl Dropman, he plays tonight and three more times this week.",
    "Dropman has no game tonight.",
    "Dropman plays tomorrow, Friday and Sunday.",
    "Dropman has three games left.",
    "Dropman plays four times this week.", // counting Monday
    "Dropman is off until Wednesday.",
    "Pickett has no game tomorrow but plays Thursday.",
    "Dropman has no game today, so Pickett plays tonight in his slot.",
    "Wingman does not play tonight.", // hurt, though his team plays
  ];
  right.forEach((t) => it("leaves alone: " + t, () => expect(falseGameClaims(t, facts)).toEqual([])));

  const unsure = [
    "You have no game tomorrow.",
    "Your opponent has 12 games left this week.",
    "The Raptors play tonight.",
    "Somebody Unknown plays tomorrow.",
    "Pickett plays Monday.", // after the dates the app sent
  ];
  unsure.forEach((t) => it("does not guess about: " + t, () => expect(falseGameClaims(t, facts)).toEqual([])));

  it("ties a sentence with no name to the players the action is about", () => {
    const about = [findPlayer(facts, "Marcus Pickett Jr.")];
    expect(falseGameClaims("He plays tomorrow.", facts, about)).toHaveLength(1);
    expect(falseGameClaims("He plays tonight.", facts, about)).toEqual([]);
  });

  it("knows a player Larry looked up with an app tool", () => {
    const looked = moveFacts(ctx, [{ results: [{ content: JSON.stringify({ results: [{ name: "Nick Lookup", team: "DEN" }] }) }] }]);
    expect(falseGameClaims("Lookup plays tonight.", looked)).toHaveLength(1);
    expect(falseGameClaims("Lookup plays tomorrow.", looked)).toEqual([]);
  });

  it("checks nothing without a schedule, so an older app still gets its answer", () => {
    const old = moveFacts({ ...ctx, schedule: undefined }, []);
    expect(falseGameClaims(wrong[0], old)).toEqual([]);
    expect(gamesLeft(old, findPlayer(old, "Dropman"))).toBe("");
  });

  it("takes out only the wrong sentence", () => {
    expect(withoutFalseClaims("He is your worst rebounder. Dropman has no game tomorrow. Blocks are close.", facts))
      .toBe("He is your worst rebounder. Blocks are close.");
  });

  it("writes the games line from the schedule", () => {
    expect(gamesLeft(facts, findPlayer(facts, "Dropman"))).toBe("Karl Dropman 3 (Wed, Fri, Sun)");
    expect(gamesLeft(facts, findPlayer(facts, "Pickett"))).toBe("Marcus Pickett Jr. 4 (Tue, Thu, Sat, Sun)");
  });
});

// Dec 31 2026: "Your active players (nine names) are already starting and
// all have games today." Two of the nine were out. Invented names again.
describe("players who are out counted as playing", () => {
  const league = moveFacts({
    today: "2026-12-29",
    myRoster: [
      { name: "Karl Dropman", team: "TOR", injury: "ACTIVE" },
      { name: "Hurt Wingman", team: "ORL", injury: "OUT" },
      { name: "Irwin Reserve", team: "SAS", injury: "OUT", slot: "IR" },
      { name: "Gus Maybe", team: "SAC", injury: "GTD" },
    ],
    // Shares a last name with the owner's injured player.
    freeAgents: [{ name: "Other Wingman", team: "SAC", injury: "ACTIVE" }],
  }, []);
  const who = (t: string) => injuredClaims(t, league).map((f: any) => f.player.name).sort();

  const wrong: [string, string[]][] = [
    ["Your active players (Dropman, Reserve, Stranger, Wingman) are already starting and all have games today; nothing on the bench beats them.", ["Hurt Wingman", "Irwin Reserve"]],
    ["Start Dropman and Hurt Wingman tonight.", ["Hurt Wingman"]],
    ["Hurt Wingman plays tonight.", ["Hurt Wingman"]],
    ["Dropman, Maybe and Reserve are healthy and in your lineup.", ["Irwin Reserve"]],
    ["Wait on the wire until Friday; Reserve is starting.", ["Irwin Reserve"]],
    ["Your healthy starters are Dropman, Reserve and Maybe.", ["Irwin Reserve"]],
  ];
  wrong.forEach(([t, names]) => it("catches: " + t, () => expect(who(t)).toEqual(names)));

  const right = [
    "Hurt Wingman is out, so start Dropman.",
    "Wingman and Reserve are out.",
    "Start Dropman over Hurt Wingman.",
    "Start Dropman for Hurt Wingman tonight.",
    "Hurt Wingman does not play tonight.",
    "Drop Hurt Wingman, start Dropman.",
    "Bench Hurt Wingman and start Dropman.",
    "Reserve could return Friday, so keep him in the IR slot.",
    "If Hurt Wingman plays, bench Maybe.",
    "Dropman plays instead of Hurt Wingman.",
    "Hurt Wingman is starting to practice.",
    "Hurt Wingman has two games left this week.",
    "Other Wingman plays tonight.",
    "Maybe is starting tonight.",
    "Move Hurt Wingman to IR.",
    "Dropman starts, Hurt Wingman sits.",
  ];
  right.forEach((t) => it("leaves alone: " + t, () => expect(who(t)).toEqual([])));

  it("takes the sentence out and keeps the rest", () => {
    expect(withoutFalseClaims("Boards are close. Hurt Wingman plays tonight. Add a big.", league)).toBe("Boards are close. Add a big.");
  });
});
