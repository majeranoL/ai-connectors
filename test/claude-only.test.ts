import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentCheck, StepOutcome, StepRequest } from "../src/adapters/types.js";
import { applyQuick, doctorCommand, initCommand } from "../src/cli/commands.js";
import { softwareTeam, softwareTeamLean, presetFor } from "../src/core/presets.js";
import { defaultRecipe, parseRecipe, Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { route } from "../src/core/router.js";
import { Runner } from "../src/core/runner.js";
import { agentsUsed, moveModel } from "../src/core/solo.js";
import { RunStore, type RunEvent } from "../src/core/store.js";
import { usageForRun } from "../src/core/usage.js";
import { setOnly, parseOnly } from "../src/core/useonly.js";
import { AppEngine, whoChanged } from "../src/desktop/engine.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

/** Codex isn't installed: any call to it fails the test. */
class NoCodex extends FakeAgent {
  constructor() {
    super("codex");
  }
  override async run(): Promise<StepOutcome> {
    throw new Error("Codex was called, but it isn't installed");
  }
  override async check(): Promise<AgentCheck & { version: string }> {
    return { ok: false, message: "spawn codex ENOENT" } as AgentCheck & { version: string };
  }
}

const isReview = (req: StepRequest) => "findings" in ((req.schema as { properties?: object }).properties ?? {});

/** Claude answering every step: a plan, a build that changes the given files, and clean reviews. */
function claudeDoesAll(files: Record<string, string[]> = {}) {
  const claude = new FakeAgent("claude");
  const answer = (req: StepRequest): StepOutcome => {
    if (isReview(req)) return ok(review(), { sessionId: `s${claude.calls.length}` });
    if (req.access === "write") {
      const who = Object.keys(files).find((name) => req.prompt.includes(name));
      const changed = who ? files[who]! : ["src/app.ts"];
      for (const f of changed) writeFileSync(join(req.cwd, f.replace(/\//g, "_")), "x\n");
      return ok(work({ filesChanged: changed }), { sessionId: `s${claude.calls.length}` });
    }
    return ok(work({ plan: "1. Change the page\n2. Change the API" }), { sessionId: `s${claude.calls.length}` });
  };
  for (let i = 0; i < 40; i++) claude.then(answer);
  return claude;
}

const claudeOnly = (): Recipe => setOnly(defaultRecipe(), "claude").recipe;

describe("one AI only", () => {
  it("puts every step, review and chat message on Claude, and keeps the setting in the file", () => {
    const r = claudeOnly();
    expect(r.only).toBe("claude");
    expect(r.phases.map((p) => [p.author, p.reviewer])).toEqual([["claude", "claude"], ["claude", "claude"]]);
    expect([r.chat.answer, r.chat.change]).toEqual(["claude", "claude"]);
    expect(agentsUsed(r)).toEqual(["claude"]);
    const yaml = recipeToYaml(r);
    expect(yaml).toContain("only: claude");
    expect(parseRecipe(yaml).only).toBe("claude");
    // Left at both, the file doesn't mention it.
    expect(recipeToYaml(defaultRecipe())).not.toContain("only:");
    expect(agentsUsed(defaultRecipe())).toEqual(["claude", "codex"]);
  });

  it("refuses a team member on Codex in a Claude-only project, and says how to fix it", () => {
    const r = JSON.parse(JSON.stringify(defaultRecipe()));
    r.team = softwareTeam([]).team;
    r.only = "claude";
    expect(() => Recipe.parse(r)).toThrow(/Backend runs on Codex, but this project uses only Claude/);
  });

  it("moves team members to the closest Claude model, and back to both", () => {
    const base = defaultRecipe();
    base.team = softwareTeamLean([]).team;
    const { recipe, moved } = setOnly(base, "claude");
    const models = Object.fromEntries(recipe.team!.members.map((m) => [m.name, `${m.cli} ${m.model}`]));
    expect(models).toEqual({
      PM: "claude opus:medium",
      Frontend: "claude sonnet:medium",
      Backend: "claude sonnet:medium",
      Designer: "claude haiku:low",
      QA: "claude haiku:low",
      DevOps: "claude haiku:low",
    });
    expect(moved).toHaveLength(3);
    expect(moved[0]).toMatch(/^Backend: .* on Codex -> .* on Claude$/);
    const back = setOnly(claudeOnly(), null).recipe;
    expect(back.only).toBeNull();
    expect(back.phases.map((p) => [p.author, p.reviewer])).toEqual([["claude", "codex"], ["codex", "claude"]]);
  });

  it("maps models and reads the setting in plain words", () => {
    expect(moveModel("astra:high", "claude")).toBe("sonnet:high");
    expect(moveModel("gpt-6-luna", "claude")).toBe("haiku");
    expect(moveModel("sol", "claude")).toBe("opus");
    expect(moveModel("claude-opus-5-5:max", "codex")).toBe("sol:max");
    expect(moveModel("something-new:low", "claude")).toBe(":low");
    expect(moveModel(null, "claude")).toBeNull();
    expect(parseOnly("claude")).toBe("claude");
    expect(parseOnly("only codex")).toBe("codex");
    expect(parseOnly("both")).toBeNull();
    expect(parseOnly("gemini")).toBeUndefined();
  });

  it("follows the setting in the presets", () => {
    const full = presetFor(softwareTeam([]), "claude").team.members;
    expect(full.every((m) => m.cli === "claude")).toBe(true);
    expect(full.find((m) => m.name === "QA")!.model).toBe("opus");
    expect(presetFor(softwareTeam([]), null).team.members.some((m) => m.cli === "codex")).toBe(true);
  });
});

describe("a full run with only Claude and no Codex installed", () => {
  it("plans, builds and reviews with Claude, each review in its own session", async () => {
    const repoDir = tempGitRepo();
    const claude = claudeDoesAll();
    const state = await new Runner({ repoDir, adapters: { claude, codex: new NoCodex() } }).start("add a greeting", claudeOnly());
    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(4);
    // The writer keeps its session; the checker has one of its own, so it hasn't seen the work being written.
    expect(Object.keys(state.sessions).sort()).toEqual(["claude", "claude:review"]);
    const reviews = claude.calls.filter(isReview);
    expect(reviews.every((r) => r.sessionId !== "s1")).toBe(true);
    expect(usageForRun(state).map((u) => u.agent)).toEqual(["claude"]);
  });

  it("pauses at Claude's limit instead of handing work to Codex", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude").then({ kind: "limit", message: "You've hit your limit" });
    const state = await new Runner({ repoDir, adapters: { claude, codex: new NoCodex() } }).start("add a greeting", claudeOnly());
    expect(state.status).toBe("paused");
    expect(state.reason).toMatch(/^Claude has hit a usage limit\. Run `ai-connectors resume/);
  });

  it("does a quick ask with Claude and a Claude check", async () => {
    const recipe = claudeOnly();
    applyQuick(recipe, { quick: true });
    expect(recipe.phases.map((p) => [p.author, p.reviewer])).toEqual([["claude", "claude"]]);
    expect(() => applyQuick(claudeOnly(), { quick: true, by: "codex" })).toThrow(/uses only Claude/);
    const repoDir = tempGitRepo();
    const claude = claudeDoesAll();
    const state = await new Runner({ repoDir, adapters: { claude, codex: new NoCodex() } }).start("fix the typo", recipe);
    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(2);
  });

  it("runs the low-usage software team on Claude, and says who changed which files", async () => {
    const repoDir = tempGitRepo();
    const base = defaultRecipe();
    base.team = softwareTeamLean([]).team;
    base.saving.on = true;
    const recipe = setOnly(base, "claude").recipe;
    const claude = claudeDoesAll();
    const events: RunEvent[] = [];
    const state = await new Runner({ repoDir, adapters: { claude, codex: new NoCodex() }, onEvent: (e) => events.push(e) }).start("add the orders api endpoint and database table", recipe);
    expect(state.status).toBe("done");
    const builds = events.filter((e) => e.type === "step.finished" && e.role === "author" && e.phase === "build") as Array<Extract<RunEvent, { type: "step.finished" }>>;
    expect(builds.at(-1)!.name).toBe("Backend");
    expect(builds.at(-1)!.files).toContain("src/app.ts");
    // The Keep card lists each file with who changed it.
    const by = await whoChanged(new RunStore(repoDir), state.id, state);
    expect(by["src/app.ts"]).toEqual(["Backend"]);
    expect(Object.values(by).flat().every((n) => n === "Backend")).toBe(true);
  });

  it("sends chat messages to Claude, even ones for @codex", () => {
    const r = route("@codex rename the button", claudeOnly());
    expect(r.agent).toBe("claude");
    expect(r.reviewer).toBe("claude");
    expect(r.reason).toContain("uses only Claude");
  });
});

describe("setting up and checking without Codex", () => {
  it("writes a Claude-only recipe when only Claude Code is on the computer", async () => {
    const repoDir = tempGitRepo();
    const lines: string[] = [];
    await initCommand(repoDir, { classic: true, check: { claude: new FakeAgent("claude"), codex: new NoCodex() } }, (l) => lines.push(l));
    expect(parseRecipe(readFileSync(join(repoDir, RECIPE_FILE), "utf8")).only).toBe("claude");
    expect(lines.join("\n")).toContain("for Claude only, since Codex isn't on this computer");
  });

  it("passes the checks without Codex when the project uses only Claude, and suggests it otherwise", async () => {
    const repoDir = tempGitRepo();
    const adapters = { claude: new FakeAgent("claude"), codex: new NoCodex() };
    const before: string[] = [];
    expect(await doctorCommand(repoDir, (l) => before.push(l), adapters)).toBe(false);
    expect(before.join("\n")).toContain("ai-connectors agents only claude");
    writeFileSync(join(repoDir, RECIPE_FILE), recipeToYaml(claudeOnly()));
    const after: string[] = [];
    expect(await doctorCommand(repoDir, (l) => after.push(l), adapters)).toBe(true);
    expect(after.join("\n")).toContain("skip codex: not installed, and this project doesn't use it (it uses only Claude)");
  });

  it("switches a project to Claude only from the app, and stops a run that needs a missing Codex", async () => {
    const repoDir = tempGitRepo();
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude: claudeDoesAll(), codex: new NoCodex() }) });
    const tools = await engine.tools();
    expect(tools.ok).toBe(true);
    expect(tools.alone).toBe("claude");
    const p = await engine.addProject(repoDir);
    writeFileSync(join(repoDir, RECIPE_FILE), recipeToYaml(defaultRecipe()));
    await expect(engine.start(p.id, { task: "add a greeting" })).rejects.toThrow(/uses Codex, which isn't on this computer\. In Settings, under Which AI does the work, pick Only Claude/);
    const s = await engine.only(p.id, "claude");
    expect(s.recipe.only).toBe("claude");
    expect(s.onlyNote).toMatch(/^Only Claude:/);
    expect(existsSync(join(repoDir, RECIPE_FILE))).toBe(true);
    const { run } = await engine.start(p.id, { task: "add a greeting", full: true });
    expect(run).toBeTruthy();
  });
});
