import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import { CodexAdapter } from "../src/adapters/codex.js";
import { agentsCommand, describeEvent, describeRun, parseDesk, runCommand } from "../src/cli/commands.js";
import { deskModel, isKnownModel, MODEL_CATALOG, modelLabel, modelProblem, modelShortName, resolveEffort, resolveModel, splitModel } from "../src/core/models.js";
import { defaultRecipe, loadRecipe, parseRecipe, recipeToYaml } from "../src/core/recipe.js";
import type { RunEvent } from "../src/core/store.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

const req = { prompt: "Do it", cwd: "/repo", access: "read" as const, schema: { type: "object" } };
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("models", () => {
  it("turns Codex short names into full ids and leaves Claude aliases alone", () => {
    expect(resolveModel("codex", "luna")).toBe("gpt-6-luna");
    expect(resolveModel("codex", "Sol")).toBe("gpt-6.2-sol");
    expect(resolveModel("codex", "gpt-6.2-sol")).toBe("gpt-6.2-sol");
    expect(resolveModel("claude", "haiku")).toBe("haiku");
    expect(resolveModel("claude", null)).toBeNull();
    expect(modelLabel("codex", "luna")).toBe("luna (gpt-6-luna)");
  });

  it("catches a model given to the wrong side, and lets unknown names through", () => {
    expect(modelProblem("codex", "haiku")).toContain("is a Claude model");
    expect(modelProblem("claude", "luna")).toContain("is a Codex (OpenAI) model");
    expect(modelProblem("claude", "gpt-6.2-sol")).toContain("Codex");
    expect(modelProblem("claude", "claude-opus-5-5")).toBeNull();
    expect(modelProblem("codex", "some-new-model")).toBeNull();
  });

  it("reads an effort after the model, and passes both to each CLI", () => {
    expect(splitModel("claude-opus-5-5:high")).toEqual({ model: "claude-opus-5-5", effort: "high" });
    expect(splitModel(":xhigh")).toEqual({ model: null, effort: "xhigh" });
    expect(splitModel("opus")).toEqual({ model: "opus", effort: null });
    // A Bedrock id ends in ":0", which is part of the name, not an effort.
    expect(splitModel("us.anthropic.claude-opus-5-v1:0").model).toBe("us.anthropic.claude-opus-5-v1:0");
    expect(resolveModel("codex", "luna:max")).toBe("gpt-6-luna");
    expect(resolveEffort("luna:MAX")).toBe("max");
    expect(modelLabel("claude", "sonnet:xhigh")).toBe("sonnet, extra high effort");
    expect(modelLabel("codex", ":low")).toBe("default model, low effort");
    expect(modelShortName("claude", "claude-opus-5-5:high")).toBe("Opus 5.5 · high");
    expect(modelShortName("claude", "haiku")).toBe("Haiku");
    expect(modelShortName("codex", "gpt-6.3-astra")).toBe("Astra 6.3");
    expect(modelProblem("claude", "opus:ultra")).toContain("isn't an effort level");
    expect(modelProblem("claude", "opus:high")).toBeNull();
    expect(modelProblem("codex", "haiku:high")).toContain("is a Claude model");
    expect(isKnownModel("claude", "claude-sonnet-5-5:medium")).toBe(true);
    expect(isKnownModel("codex", "gpt-6-astra")).toBe(true);

    const claude = new ClaudeAdapter({ settings: { model: "claude-opus-5-5:xhigh" } }).buildArgs(req);
    expect(after(claude, "--model")).toBe("claude-opus-5-5");
    expect(after(claude, "--effort")).toBe("xhigh");
    const codex = new CodexAdapter({ settings: { model: "astra:high" } }).buildArgs(req, "/tmp/s.json");
    expect(after(codex, "--model")).toBe("gpt-6.3-astra");
    expect(after(codex, "-c")).toBe("model_reasoning_effort=high");
    const plain = new ClaudeAdapter({ settings: { model: "opus" } }).buildArgs(req);
    expect(plain).not.toContain("--effort");
    const effortOnly = new ClaudeAdapter({ settings: { model: ":low" } }).buildArgs(req);
    expect(effortOnly).not.toContain("--model");
    expect(after(effortOnly, "--effort")).toBe("low");
  });

  it("lists Haiku, Sonnet and Opus with versions for Claude, and every version id is unique", () => {
    expect(MODEL_CATALOG.claude.map((f) => f.name)).toEqual(expect.arrayContaining(["Haiku", "Sonnet", "Opus"]));
    expect(MODEL_CATALOG.claude.find((f) => f.name === "Opus")?.versions[0]).toEqual({ id: "claude-opus-5-5", label: "5.5" });
    for (const agent of ["claude", "codex"] as const) {
      const ids = MODEL_CATALOG[agent].flatMap((f) => [f.latest, ...f.versions.map((v) => v.id)]);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(modelProblem(agent, id)).toBeNull();
    }
  });

  it("gives helpers their own model, or their lead's", () => {
    const a = { model: "opus", helperModels: ["haiku"] };
    expect(deskModel(a, 1)).toBe("opus");
    expect(deskModel(a, 2)).toBe("haiku");
    expect(deskModel(a, 3)).toBe("opus");
  });

  it("gives every recipe its own settings, so changing one leaves the next alone", () => {
    const a = defaultRecipe();
    a.agents.codex.model = "luna";
    a.agents.claude.helperModels.push("haiku");
    expect(defaultRecipe().agents.codex.model).toBeNull();
    expect(defaultRecipe().agents.claude.helperModels).toEqual([]);
  });

  it("refuses a recipe that puts haiku under Codex", () => {
    const doc = defaultRecipe();
    doc.agents.codex.model = "haiku";
    expect(() => parseRecipe(recipeToYaml(doc))).toThrow(/agents\.codex\.model: "haiku" is a Claude model/);
  });

  it("passes the desk's model to each CLI, over the agent's setting", () => {
    expect(after(new ClaudeAdapter({ settings: { model: "opus" } }).buildArgs({ ...req, model: "haiku" }), "--model")).toBe("haiku");
    expect(after(new ClaudeAdapter({ settings: { model: "opus" } }).buildArgs(req), "--model")).toBe("opus");
    expect(after(new CodexAdapter({ settings: {} }).buildArgs({ ...req, model: "luna" }, "/tmp/s.json"), "--model")).toBe("gpt-6-luna");
    expect(new CodexAdapter().buildArgs(req, "/tmp/s.json")).not.toContain("--model");
  });

  it("reads desks the way people write them", () => {
    expect(parseDesk("Claude 2")).toEqual({ agent: "claude", worker: 2 });
    expect(parseDesk("codex#3")).toEqual({ agent: "codex", worker: 3 });
    expect(parseDesk("codex")).toEqual({ agent: "codex", worker: 1 });
    expect(parseDesk("gemini")).toBeNull();
  });
});

describe("ai-connectors agents", () => {
  it("adds a Haiku helper and a Luna helper, sets a model and removes a helper", async () => {
    const dir = tempGitRepo();
    const out: string[] = [];
    const print = (l: string) => out.push(l);
    await agentsCommand(dir, "add", ["claude"], { model: "haiku" }, print);
    await agentsCommand(dir, "add", ["codex"], { model: "luna" }, print);
    await agentsCommand(dir, "model", ["codex"], {}, print).catch((e: Error) => out.push(e.message));
    await agentsCommand(dir, "model", ["codex", "sol"], {}, print);
    expect(out[0]).toContain("Added Claude 2 (haiku)");
    expect(out[1]).toContain("Added Codex 2 (luna (gpt-6-luna))");
    expect(out[2]).toContain("Say the desk and the model");
    expect(out[3]).toContain("Codex now uses sol (gpt-6.2-sol)");

    let r = await loadRecipe(dir);
    expect(r.agents.claude.helpers).toBe(1);
    expect(r.agents.claude.helperModels).toEqual(["haiku"]);
    expect(r.agents.codex.model).toBe("sol");
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toContain("- luna");

    await expect(agentsCommand(dir, "add", ["codex"], { model: "haiku" }, print)).rejects.toThrow(/is a Claude model/);
    r = await loadRecipe(dir);
    expect(r.agents.codex.helpers).toBe(1); // the bad change was not saved

    out.length = 0;
    await agentsCommand(dir, "list", [], {}, print);
    expect(out.join("\n")).toMatch(/Claude 2\s+haiku\s+\(helper\)/);
    await agentsCommand(dir, "remove", ["claude"], {}, print);
    expect((await loadRecipe(dir)).agents.claude.helpers).toBe(0);
  });

  it("runs with models chosen on the command line and shows them", async () => {
    const dir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    claude.then(ok(work({ plan: "p" })));
    codex.then(ok(review()));
    codex.then(ok(work()));
    claude.then(ok(review()), ok(review()));
    const out: string[] = [];
    const state = await runCommand(
      dir,
      "Task",
      { adapters: { claude, codex }, claudeModel: "opus", codexModel: "luna", claudeHelpers: 1, claudeHelperModel: "haiku" },
      (l) => out.push(l),
    );
    expect(state.status).toBe("done");
    expect(claude.calls[0]!.model).toBe("opus");
    expect(codex.calls[0]!.model).toBe("luna");
    // Code review: the helper on haiku and the lead on opus.
    expect(claude.calls.slice(1).map((c) => c.model).sort()).toEqual(["haiku", "opus"]);
    expect(out.join("\n")).toContain("> Claude 2 [haiku] is reviewing build");
    expect(describeRun(state)).toContain("models:  Claude opus; Claude 2 haiku; Codex luna (gpt-6-luna)");

    const started = { type: "step.started", at: "", run: "r", step: 1, phase: "plan", role: "author", agent: "codex", round: 0, model: "luna" } as RunEvent;
    expect(describeEvent(started)).toContain("Codex [luna]");
  });

  it("stops before running when a command-line model is on the wrong side", async () => {
    const dir = tempGitRepo();
    await expect(
      runCommand(dir, "Task", { adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }, codexModel: "haiku" }, () => {}),
    ).rejects.toThrow(/the command line has problems/);
  });
});
