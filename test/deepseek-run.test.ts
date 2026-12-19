import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { applyQuick, runCommand, teamCommand } from "../src/cli/commands.js";
import { defaultRecipe, loadRecipe, recipeToYaml } from "../src/core/recipe.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

/** A git repo whose recipe has the DeepSeek office from `team preset deepseek`. */
async function deepseekRepo(): Promise<string> {
  const repoDir = tempGitRepo();
  writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
  await teamCommand(repoDir, "preset", ["deepseek"], {}, () => {});
  return repoDir;
}

/** Answers any step: a review for a review, else finished work with a plan. */
function anyStep(n: number) {
  const answer = (req: StepRequest) => (JSON.stringify(req.schema ?? {}).includes("findings") ? ok(review()) : ok(work({ plan: "Change a.txt", filesChanged: ["a.txt"] })));
  return Array.from({ length: n }, () => answer);
}

describe("a run on a project with a team", () => {
  it("doesn't take run options like the adapters, the signal or the budget as model flags", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    await teamCommand(repoDir, "set", ["Planner:claude:opus:plan,review", "Coder:codex:astra:code,review"], {}, () => {});
    const claude = new FakeAgent("claude").then(...anyStep(12));
    const codex = new FakeAgent("codex").then(...anyStep(12));
    const ctl = new AbortController();
    const state = await runCommand(repoDir, "build the whole billing system", { full: true, adapters: { claude, codex }, signal: ctl.signal, budget: 5_000_000 }, () => {});
    expect(state.status).toBe("done");
    expect(claude.calls.length + codex.calls.length).toBeGreaterThan(2);
  });

  it("still refuses a real model flag", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    await teamCommand(repoDir, "set", ["Planner:claude:opus:plan,review", "Coder:codex:astra:code,review"], {}, () => {});
    await expect(runCommand(repoDir, "build the whole billing system", { claudeModel: "sonnet", adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") } }, () => {})).rejects.toThrow(/has a team/);
  });
});

describe("token saving's quick path with a DeepSeek office", () => {
  it("lets a DeepSeek member do a quick ask, checked by another DeepSeek member", async () => {
    const repoDir = await deepseekRepo();
    const recipe = await loadRecipe(repoDir);
    applyQuick(recipe, { quick: true }, "fix the typo in the readme");
    const quick = recipe.phases[0]!;
    expect(quick.author).toMatch(/^ds-/);
    expect(quick.reviewer).toMatch(/^ds-/);
  });

  it("takes --by with an added agent's id, and names the agents in the error", async () => {
    const repoDir = await deepseekRepo();
    const recipe = await loadRecipe(repoDir);
    applyQuick(recipe, { quick: true, by: "ds-flash" }, "fix the typo");
    expect(recipe.phases[0]!.author).toBe("ds-flash");
    const again = await loadRecipe(repoDir);
    expect(() => applyQuick(again, { quick: true, by: "nobody" }, "fix the typo")).toThrow(/ds-pro/);
  });

  it("runs a small task end to end on the DeepSeek agents", async () => {
    const repoDir = await deepseekRepo();
    const pro = new FakeAgent("ds-pro");
    const flash = new FakeAgent("ds-flash");
    pro.then(...anyStep(2));
    flash.then(...anyStep(2));
    const lines: string[] = [];
    const state = await runCommand(repoDir, "fix the typo in the readme", { adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex"), "ds-pro": pro, "ds-flash": flash } }, (l) => lines.push(l));
    expect(state.status).toBe("done");
    expect(state.recipe.phases.map((p) => p.name)).toEqual(["quick"]);
    expect(pro.calls.length + flash.calls.length).toBe(2);
    expect(readFileSync(join(repoDir, "ai-connectors.yaml"), "utf8")).toContain("ds-pro");
  });
});
