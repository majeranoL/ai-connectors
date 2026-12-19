import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeEvent, describeRun } from "../src/cli/commands.js";
import { parse, stringify } from "yaml";
import { defaultRecipe, parseRecipe, recipeToYaml, type Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore, type RunEvent } from "../src/core/store.js";
import { blocking, FakeAgent, minor, ok, review, tempGitRepo, work } from "./helpers.js";

function setup(recipe: Recipe) {
  const repoDir = tempGitRepo();
  const claude = new FakeAgent("claude");
  const codex = new FakeAgent("codex");
  const events: RunEvent[] = [];
  const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) });
  return { repoDir, claude, codex, events, runner, recipe };
}

function withHelpers(claude: number, codex: number): Recipe {
  const r = defaultRecipe();
  r.agents.claude.helpers = claude;
  r.agents.codex.helpers = codex;
  return r;
}

const TWO_PARTS = [
  { title: "Greeting file", brief: "Add hello.txt", files: ["hello.txt"] },
  { title: "Farewell file", brief: "Add bye.txt", files: ["bye.txt"] },
];

describe("recipe helpers and subagents", () => {
  it("defaults to no helpers and leaves subagents to each CLI", () => {
    const r = defaultRecipe();
    expect(r.agents.claude.helpers).toBe(0);
    expect(r.agents.codex.subagents).toBeNull();
  });

  it("accepts up to two helpers per side and refuses more", () => {
    const yaml = (n: number) => {
      const doc = parse(recipeToYaml(defaultRecipe()));
      doc.agents.codex.helpers = n;
      doc.agents.codex.subagents = false;
      return stringify(doc);
    };
    const r = parseRecipe(yaml(2));
    expect(r.agents.codex.helpers).toBe(2);
    expect(r.agents.codex.subagents).toBe(false);
    expect(() => parseRecipe(yaml(3))).toThrow();
  });
});

describe("helper agents in a run", () => {
  it("reviews in parallel and merges the findings, dropping duplicates", async () => {
    const { claude, codex, events, runner } = setup(withHelpers(1, 0));
    claude.then(ok(work({ plan: "1. Add hello.txt" })));
    codex.then(ok(review()));
    codex.then((req) => {
      writeFileSync(join(req.cwd, "hello.txt"), "hi\n");
      return ok(work({ summary: "Added hello.txt" }));
    });
    // Code review: the helper's call starts first, the lead's second.
    claude.then((req) => {
      expect(req.prompt).toContain("You are a helper");
      expect(req.prompt).toContain("tests and edge cases");
      expect(req.access).toBe("read");
      expect(req.sessionId).toBeUndefined();
      return ok(review([minor("No test for an empty file", "hello.txt"), minor("Missing newline at the end", "hello.txt")]), { costUsd: 0.02 });
    });
    claude.then((req) => {
      expect(req.prompt).not.toContain("You are a helper");
      expect(req.prompt).toContain("correctness");
      return ok(review([minor("missing newline at the END.", "hello.txt")], "Fine."), { costUsd: 0.05 });
    });

    const state = await runner.start("Add a hello file", withHelpers(1, 0));

    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(3);
    // One merged review step on the baton; the helper's raw answer is kept beside it.
    expect(state.step).toBe(4);
    const dir = new RunStore(state.repoDir).dir(state.id);
    const steps = (await import("node:fs")).readdirSync(join(dir, "steps"));
    expect(steps.some((f) => f.includes("-helper-2"))).toBe(true);
    const last = events.filter((e) => e.type === "step.finished").at(-1);
    expect(last && last.type === "step.finished" && last.findings?.map((f) => f.note)).toEqual([
      "missing newline at the END.",
      "No test for an empty file",
    ]);
    expect(last && last.type === "step.finished" && last.summary).toContain("Also reviewed by Claude 2");

    // Each desk keeps its own share; the side's total holds both.
    expect(state.workerCost?.["claude#2"]?.usd).toBeCloseTo(0.02);
    expect(state.workerCost?.["claude#1"]?.usd).toBeCloseTo(0.05);
    expect(state.cost.claude.usd).toBeCloseTo(0.07);
    // Claude here is on its plan, so the desks show steps and tokens, not Claude Code's dollar estimate.
    expect(describeRun(state)).toContain("Claude 2 1 step, 0 tokens");
    expect(describeRun(state)).not.toContain("$0.02");
  });

  it("keeps going when a helper fails, with the lead's review alone", async () => {
    const { claude, codex, events, runner } = setup(withHelpers(1, 0));
    claude.then(ok(work({ plan: "p" })));
    codex.then(ok(review()));
    codex.then(ok(work()));
    claude.then({ kind: "error", message: "crashed" });
    claude.then(ok(review([blocking("Breaks the build")])));
    codex.then(ok(work({ summary: "Fixed" })));
    claude.then({ kind: "error", message: "crashed again" });
    claude.then(ok(review()));

    const state = await runner.start("Task", withHelpers(1, 0));

    expect(state.status).toBe("done");
    const dropped = events.filter((e) => e.type === "helper.dropped");
    expect(dropped).toHaveLength(2);
    expect(describeEvent(dropped[0]!)).toContain("Claude 2 stopped (crashed)");
  });

  it("asks the plan author to split the build when the builder has helpers", async () => {
    const { claude, codex, runner } = setup(withHelpers(0, 1));
    claude.then((req) => {
      expect(req.prompt).toContain("2 agents");
      return ok(work({ plan: "p" }));
    });
    codex.then(ok(review()), ok(review())); // Codex and its helper review the plan
    codex.then(ok(work()));
    claude.then(ok(review()));
    const state = await runner.start("Task", withHelpers(0, 1));
    expect(state.status).toBe("done");
  });

  it("splits a build across a helper, applies its patch and lets the lead join", async () => {
    const { repoDir, claude, codex, events, runner } = setup(withHelpers(0, 1));
    claude.then(ok(work({ plan: "Two files", parts: TWO_PARTS })));
    codex.then(ok(review()), ok(review()));
    let leadCwd = "";
    let helperCwd = "";
    const part = (req: { prompt: string; cwd: string }) => {
      if (req.prompt.includes('"Greeting file"') && req.prompt.includes("one part of a split build") && !req.prompt.includes("You are a helper")) {
        leadCwd = req.cwd;
        writeFileSync(join(req.cwd, "hello.txt"), "hi\n");
        return ok(work({ summary: "Added hello.txt" }), { tokens: 10 });
      }
      helperCwd = req.cwd;
      expect(req.prompt).toContain('"Farewell file"');
      writeFileSync(join(req.cwd, "bye.txt"), "bye\n");
      return ok(work({ summary: "Added bye.txt" }), { tokens: 20 });
    };
    codex.then(part, part);
    codex.then((req) => {
      expect(req.prompt).toContain("Added bye.txt");
      expect(existsSync(join(req.cwd, "bye.txt"))).toBe(true);
      return ok(work({ summary: "Joined both parts", tests: { command: "true", passed: true } }), { tokens: 5 });
    });
    claude.then(ok(review()));

    const state = await runner.start("Two files", withHelpers(0, 1));

    expect(state.status).toBe("done");
    expect(leadCwd).toBe(state.worktree!.path);
    expect(helperCwd).not.toBe(leadCwd);
    // The helper's worktree is gone and its patch is kept with the run.
    expect(existsSync(helperCwd)).toBe(false);
    const dir = new RunStore(repoDir).dir(state.id);
    expect(readFileSync(join(dir, "parts", "part-2.patch"), "utf8")).toContain("bye.txt");
    expect(state.baton.filesChanged.sort()).toEqual(["bye.txt", "hello.txt"]);
    const merged = events.find((e) => e.type === "parts.merged");
    expect(merged && merged.type === "parts.merged" && merged.left).toEqual([]);
    expect(describeEvent(events.find((e) => e.type === "split")!)).toContain('Codex 2 takes "Farewell file"');
    expect(state.workerCost?.["codex#2"]?.tokens).toBe(20);
  });

  it("leaves a clashing part for the lead to join by hand", async () => {
    const { claude, codex, events, runner } = setup(withHelpers(0, 1));
    claude.then(ok(work({ plan: "Two edits", parts: [
      { title: "Top", brief: "Edit README", files: ["README.md"] },
      { title: "Bottom", brief: "Edit README too", files: ["README.md"] },
    ] })));
    codex.then(ok(review()), ok(review()));
    const part = (req: { prompt: string; cwd: string }) => {
      const helper = req.prompt.includes("You are a helper");
      writeFileSync(join(req.cwd, "README.md"), helper ? "# from helper\n" : "# from lead\n");
      return ok(work());
    };
    codex.then(part, part);
    codex.then((req) => {
      expect(req.prompt).toContain("part-2.patch");
      return ok(work({ summary: "Joined by hand" }));
    });
    claude.then(ok(review()));

    const state = await runner.start("Two edits", withHelpers(0, 1));

    expect(state.status).toBe("done");
    const merged = events.find((e) => e.type === "parts.merged");
    expect(merged && merged.type === "parts.merged" && merged.left).toEqual(["Bottom"]);
  });
});
