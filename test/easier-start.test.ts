import { describe, expect, it } from "vitest";
import { defaultRecipe, parseRecipe, recipeToYaml, type Recipe } from "../src/core/recipe.js";
import { recipeForRoute } from "../src/core/router.js";
import { NO_AGENTS_APP_MESSAGE, NO_AGENTS_MESSAGE } from "../src/core/team.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { appWords } from "../src/office/server.js";

function lastScript(page: string): string {
  const all = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  return all[all.length - 1]![1]!;
}

/** A team of three: Sage plans, Echo codes, Hawk reviews. */
function team(): Recipe {
  const r = defaultRecipe();
  r.team = {
    members: [
      { name: "Sage", title: null, focus: [], cli: "claude", model: null, roles: ["plan", "answer"], skills: [], about: null },
      { name: "Echo", title: null, focus: [], cli: "codex", model: null, roles: ["code"], skills: [], about: null },
      { name: "Hawk", title: null, focus: [], cli: "claude", model: null, roles: ["review"], skills: [], about: null },
    ],
    leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {},
  };
  return parseRecipe(recipeToYaml(r));
}

describe("a small chat change waits for you with a team too", () => {
  const change = { kind: "change" as const, agent: "codex" as const, reviewer: "claude" as const, name: "Echo", reviewerName: "Hawk", text: "Add an about page", reason: "" };

  it("gives the member who makes it a short plan first, and its own branch, when plans are approved first", () => {
    const r = team();
    r.approvePlan = true;
    const copy = recipeForRoute(r, change);
    expect(copy.phases.map((p) => [p.kind, p.worktree])).toEqual([["plan", false], ["build", true]]);
    expect(copy.team!.members.map((m) => [m.name, m.roles])).toEqual([["Echo", ["plan", "code"]], ["Hawk", ["review"]]]);
    expect(copy.team!.leadPlanner).toBe("Echo");
    expect(() => parseRecipe(recipeToYaml(copy))).not.toThrow();
  });

  it("goes straight to work in the checkout with plan approval off, as before", () => {
    const copy = recipeForRoute(team(), change);
    expect(copy.phases.map((p) => [p.kind, p.worktree])).toEqual([["build", false]]);
    expect(copy.team!.members[0]!.roles).toEqual(["code"]);
  });

  it("answers a question straight away either way", () => {
    const r = team();
    r.approvePlan = true;
    const copy = recipeForRoute(r, { ...change, kind: "question", name: "Sage", reviewerName: undefined, reviewer: null });
    expect(copy.phases.map((p) => p.kind)).toEqual(["answer"]);
  });
});

describe("the app names its own buttons, not terminal commands", () => {
  it("says resume hints with the app's button", () => {
    expect(appWords("Read the baton, then run `ai-connectors resume 2026-x` for one more round.")).toBe(
      "Read the baton, then press Pick up where it stopped in the chat for one more round.",
    );
    expect(appWords("Claude is out of usage. Run `ai-connectors resume 2026-x` once a limit resets.")).toBe(
      "Claude is out of usage. Press Pick up where it stopped in the chat once a limit resets.",
    );
    expect(appWords("3 plans are ready to pick from: a, b, c. Pick one with `ai-connectors resume 2026-x --pick <number>`, or say which.")).toContain("Pick one in the card above the chat");
    expect(appWords(null)).toBeNull();
  });

  it("has a no-agents message that points to the app's buttons", () => {
    expect(NO_AGENTS_MESSAGE).toContain("ai-connectors team add");
    expect(NO_AGENTS_APP_MESSAGE).not.toMatch(/ai-connectors [a-z]/);
    expect(NO_AGENTS_APP_MESSAGE).toContain("no AI agents yet");
  });

  it("shows a first-run guide instead of setup's terminal lines", () => {
    const s = lastScript(APP_PAGE);
    expect(() => new Function(s)).not.toThrow();
    for (const id of ["gAI", "gKeyForm", "gTeam", "noagents-add"]) expect(APP_PAGE).toContain(`id="${id}"`);
    expect(s).toContain('say("chatmsg", "Set up. Next, pick who does the work just above.", true)');
    expect(s).not.toContain('say("chatmsg", d.lines.join');
    // The starter team: someone to plan, someone to build, someone to check; a provider gets its whole office.
    expect(s).toContain('["pm", "fullstack", "reviewer"]');
    expect(s).toContain('"/office", { provider: pick.id }');
    expect(s).toContain('firstTask = current; $("message").placeholder = "Try: Add a contact page"');
  });
});
