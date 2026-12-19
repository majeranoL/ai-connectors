import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { applyQuick, runCommand, teamCommand } from "../src/cli/commands.js";
import { defaultRecipe, loadRecipe, recipeToYaml } from "../src/core/recipe.js";
import type { AgentCheck } from "../src/adapters/types.js";
import { AppEngine } from "../src/desktop/engine.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

class Missing extends FakeAgent {
  override async check(): Promise<AgentCheck & { version: string }> {
    return { ok: false, message: `spawn ${this.name} ENOENT` } as AgentCheck & { version: string };
  }
}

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

describe("the app's check for missing programs with a DeepSeek office", () => {
  it("lets a send through when Claude Code is here, since DeepSeek runs through it", async () => {
    const repoDir = await deepseekRepo();
    const pro = new FakeAgent("ds-pro").then(...anyStep(4));
    const flash = new FakeAgent("ds-flash").then(...anyStep(4));
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude: new FakeAgent("claude"), codex: new Missing("codex"), "ds-pro": pro, "ds-flash": flash }) });
    await engine.tools();
    const p = await engine.addProject(repoDir);
    const { run } = await engine.start(p.id, { task: "fix the typo in the readme" });
    expect(run).toBeTruthy();
    await engine.settle(p.id);
  });

  it("names Claude Code once when it's missing, and doesn't suggest Only Codex", async () => {
    const repoDir = await deepseekRepo();
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude: new Missing("claude"), codex: new FakeAgent("codex") }) });
    await engine.tools();
    const p = await engine.addProject(repoDir);
    const err = await engine.start(p.id, { task: "fix the typo in the readme" }).then(() => null, (e: Error) => e);
    expect(err?.message).toBe("This project uses Claude Code, which isn't on this computer. Install it, then press Check again.");
  });
});

describe("the app's settings with a DeepSeek office", () => {
  async function opened() {
    const repoDir = await deepseekRepo();
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }) });
    const p = await engine.addProject(repoDir);
    return { repoDir, engine, id: p.id };
  }

  it("lists the DeepSeek agents with what runs them, their models and the provider", async () => {
    const { engine, id } = await opened();
    const s = await engine.settings(id);
    expect(s.agentList.map((a) => a.id)).toEqual(expect.arrayContaining(["claude", "codex", "ds-pro", "ds-flash"]));
    expect(s.agentList.find((a) => a.id === "ds-pro")).toMatchObject({ tool: "Claude Code on DeepSeek", provider: "deepseek" });
    expect(s.providers).toEqual([{ id: "deepseek", label: "DeepSeek", tool: "Claude Code" }]);
    const proModel = s.recipe.agents["ds-pro"]!.model!;
    expect(s.models.catalog["ds-pro"]!.map((f) => f.latest)).toContain(proModel);
    expect(s.onlyAgent).toBe("ds-pro");
  });

  it("saves the team as the Team page reads it, members still on DeepSeek", async () => {
    const { repoDir, engine, id } = await opened();
    const before = readFileSync(join(repoDir, "ai-connectors.yaml"), "utf8");
    const s = await engine.settings(id);
    const recipe = JSON.parse(JSON.stringify(s.recipe));
    recipe.team.members[0].title = "Project lead";
    await engine.saveSettings(id, recipe);
    const after = await loadRecipe(repoDir);
    expect(after.team!.members.map((m) => m.cli)).toEqual(s.recipe.team!.members.map((m) => m.cli));
    expect(after.team!.members[0]!.title).toBe("Project lead");
    expect(before).not.toBe(readFileSync(join(repoDir, "ai-connectors.yaml"), "utf8"));
  });

  it("offers the software presets on DeepSeek agents, and they save", async () => {
    const { engine, id } = await opened();
    const s = await engine.settings(id);
    expect(s.presets.software.team.members.every((m) => m.cli === "ds-pro")).toBe(true);
    const recipe = JSON.parse(JSON.stringify(s.recipe));
    recipe.team = s.presets.software.team;
    await expect(engine.saveSettings(id, recipe)).resolves.toBeTruthy();
  });

  it("switches between only DeepSeek and both from Which AI does the work", async () => {
    const { engine, id } = await opened();
    const both = await engine.only(id, null);
    expect(both.recipe.only).toBeNull();
    const back = await engine.only(id, "deepseek");
    expect(back.recipe.only).toBe("deepseek");
    expect(back.onlyNote).toMatch(/^Only DeepSeek:/);
    await expect(engine.only(id, "nobody")).rejects.toThrow(/deepseek/);
  });
});
