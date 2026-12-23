import { describe, expect, it } from "vitest";
import { pressPlan } from "../src/core/planpress.js";
import { usePlan } from "../src/core/plans.js";
import { oneSessionFor } from "../src/core/onesession.js";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { initCommand, teamCommand } from "../src/cli/commands.js";
import { defaultRecipe, parseRecipe, Recipe } from "../src/core/recipe.js";
import { tempGitRepo } from "./helpers.js";

const members = [
  { name: "Mia", title: "Project manager", agent: "claude", model: "opus:high", roles: ["plan", "answer"] },
  { name: "Ben", title: "Backend developer", agent: "codex", model: "astra:medium", roles: ["code"] },
  { name: "Fay", title: "Frontend developer", agent: "claude", model: "sonnet:medium", roles: ["code"] },
  { name: "Quinn", title: "QA engineer", agent: "claude", model: "haiku:low", roles: ["review"] },
];

describe("pressing Pro", () => {
  it("lists everything it changes, and moves the whole project to what saves the most", () => {
    const { recipe, changes } = pressPlan(Recipe.parse({ team: { members } }), "pro", []);
    expect(changes).toEqual([
      "Only Claude works here. Ben moves from Codex to Claude.",
      "Mia goes from Opus to Sonnet. Opus stays in the model menus.",
      "Claude's own model, for anyone with none set, becomes Sonnet.",
      "The project manager runs tickets, in one Claude session for the whole team.",
      "QA is the only one who checks apart. It uses Haiku when it has no model of its own.",
      "Token saving is on, and agents load only the tools they need.",
      "Limits count tokens weighted by price: 200k for a small ticket, 600k for a normal one.",
      "Each ticket pauses and asks you once it has used 5% of your 5-hour limit.",
    ]);
    expect(recipe).toMatchObject({ only: "claude", approvePlan: false, pm: { on: true, countBy: "cost", qaModel: "haiku" }, saving: { on: true, lightStart: true, oneSession: true } });
    expect(recipe.team!.members.map((m) => [m.name, m.cli, m.model])).toEqual([["Mia", "claude", "sonnet:medium"], ["Ben", "claude", "sonnet:medium"], ["Fay", "claude", "sonnet:medium"], ["Quinn", "claude", "haiku:low"]]);
    expect(recipe.agents.claude.model).toBe("sonnet");
    expect(oneSessionFor(recipe)).toBe(true);
    // The recipe it was given stays as it was, and a second press has nothing left to do.
    expect(pressPlan(recipe, "pro", []).changes).toEqual([]);
  });

  it("adds the low-usage team to a project with nobody in it", () => {
    const { recipe, changes } = pressPlan(defaultRecipe(), "pro", []);
    expect(changes[1]).toBe("Adds the low-usage team: PM, Frontend, Backend, Designer, QA and DevOps.");
    expect(recipe.team!.members.every((m) => m.cli === "claude" && !/opus|fable/.test(m.model ?? ""))).toBe(true);
    expect(oneSessionFor(recipe)).toBe(true);
  });

  it("puts members who only check on Haiku, and leaves the ones who build or plan on Sonnet", () => {
    const team = { members: [...members.slice(0, 3), { ...members[3], model: "opus:high" }, { name: "Dee", title: "Designer", agent: "codex", model: "sol:high", roles: ["review"] }] };
    const { recipe, changes } = pressPlan(Recipe.parse({ team }), "pro", []);
    expect(changes).toContain("Quinn and Dee, who only check, use Haiku. In tickets, logins, payments and the like still get their check on Sonnet.");
    expect(changes).toContain("Mia goes from Opus to Sonnet. Opus stays in the model menus.");
    expect(recipe.team!.members.slice(3).map((m) => m.model)).toEqual(["haiku:medium", "haiku:medium"]);
  });

  it("names the model of Claude's own that it replaces", () => {
    const { recipe, changes } = pressPlan(Recipe.parse({ team: { members }, agents: { claude: { model: "opus:high" } } }), "pro", []);
    expect(changes).toContain("Claude's own model, for anyone with none set, goes from Opus to Sonnet.");
    expect(recipe.agents.claude.model).toBe("sonnet:medium");
  });

  it("says why tickets can't run in one session yet when the team doesn't fit", () => {
    const { changes } = pressPlan(Recipe.parse({ team: { members: [members[2]] } }), "pro", []);
    expect(changes.find((c) => /roject manager mode/.test(c))).toBe("Project manager mode can't run the tickets: project manager mode needs a team with a planner, who acts as the PM. Until then the full team works them.");
  });

  it("keeps what you set that has nothing to do with the plan", () => {
    const mine = Recipe.parse({ team: { members }, test: "npm test", saving: { runTokens: 9 }, pm: { alwaysQa: ["emails"], fixRounds: 3 } });
    const { recipe } = pressPlan(mine, "pro", []);
    expect(recipe).toMatchObject({ test: "npm test", saving: { runTokens: 9 }, pm: { alwaysQa: ["emails"], fixRounds: 3 } });
  });

  it("goes to Max without touching the team, PM mode or which AIs work", () => {
    const pro = pressPlan(Recipe.parse({ team: { members } }), "pro", []).recipe;
    const { recipe, changes } = pressPlan(pro, "max", []);
    expect(recipe).toEqual(usePlan(pro, "max"));
    expect(recipe).toMatchObject({ only: "claude", pm: { on: true, countBy: "tokens", qaModel: null, pmModel: "opus" }, saving: { on: false, lightStart: false, oneSession: false } });
    expect(changes).toEqual([
      "The PM runs on Opus when it has no model of its own.",
      "Each member works in a session of its own again.",
      "Token saving is off, and agents load all their tools.",
      "Limits count every token: 500k for a small ticket, 4M for a normal one.",
      "Tickets no longer pause at 5% of your 5-hour limit.",
    ]);
  });
});

describe("the low-usage team from the command line", () => {
  it("leaves the same settings as pressing Pro", async () => {
    const dir = tempGitRepo(), said: string[] = [];
    await initCommand(dir, { classic: true }, () => {});
    const before = parseRecipe(readFileSync(join(dir, "ai-connectors.yaml"), "utf8"));
    await teamCommand(dir, "preset", ["software-lean"], {}, (l) => said.push(l));
    const after = parseRecipe(readFileSync(join(dir, "ai-connectors.yaml"), "utf8"));
    const pro = pressPlan(before, "pro", []).recipe;
    expect([after.only, after.saving, after.pm, after.usage, after.approvePlan]).toEqual([pro.only, pro.saving, pro.pm, pro.usage, pro.approvePlan]);
    expect(oneSessionFor(after)).toBe(true);
    expect(said.join("\n")).toContain("Only Claude works here.");
  });
});
