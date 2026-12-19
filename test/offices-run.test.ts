import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startInOffice } from "../src/core/offices.js";
import { parseRecipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import type { StepRequest } from "../src/adapters/types.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";
import { stringify } from "yaml";

const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString().trim();

const recipeWith = (members: unknown[], extra: Record<string, unknown> = {}) =>
  parseRecipe(
    stringify({
      offices: [{ id: "dev", name: "Development", flow: "development" }, { id: "social", name: "Social media" }],
      team: { members },
      ...extra,
    }),
  );

/** Answers any step: work for the writers, a clean review for reviewers, a plan for planners. */
const everything = (agent: FakeAgent) => {
  for (let i = 0; i < 12; i++) {
    agent.then((req: StepRequest) => ("findings" in ((req.schema.properties as object) ?? {}) ? ok(review()) : ok(work({ plan: "1. Post it" }))));
  }
  return agent;
};

describe("runs in an office", () => {
  it("does a simple office's work in its own folder, with no worktree or branch", async () => {
    const repo = tempGitRepo();
    const claude = everything(new FakeAgent("claude"));
    const codex = new FakeAgent("codex").then(ok(review()), ok(review()));
    const recipe = recipeWith([{ name: "Writer", agent: "claude", roles: ["code"], office: "social" }, { name: "Dev", agent: "codex", roles: ["code"] }]);
    const state = await startInOffice(new Runner({ repoDir: repo, adapters: { claude, codex } }), repo, "Write a post", recipe, "social");
    expect(state.status).toBe("done");
    expect(state.office).toBe("social");
    expect(state.worktree).toBeNull();
    const folder = join(repo, ".ai-connectors", "offices", "social");
    expect(claude.calls.length).toBeGreaterThan(0);
    for (const c of claude.calls) expect(c.cwd).toBe(folder);
    expect(codex.calls).toHaveLength(0);
    expect(git(repo, "branch", "--list", "ai-connectors/*")).toBe("");
    expect(readFileSync(join(repo, ".ai-connectors", "offices", ".gitignore"), "utf8")).toContain("*");
  });

  it("keeps the office folder when a plan is approved and the run is resumed", async () => {
    const repo = tempGitRepo();
    const claude = everything(new FakeAgent("claude"));
    const recipe = recipeWith(
      [{ name: "Planner", agent: "claude", roles: ["plan"], office: "social" }, { name: "Writer", agent: "claude", roles: ["code"], office: "social" }],
      { approvePlan: true },
    );
    const first = await startInOffice(new Runner({ repoDir: repo, adapters: { claude, codex: new FakeAgent("codex") } }), repo, "Write a post", recipe, "social");
    expect(first.status).toBe("paused");
    const folder = join(repo, ".ai-connectors", "offices", "social");
    expect(claude.calls[0]!.cwd).toBe(folder);
    const before = claude.calls.length;
    const done = await new Runner({ repoDir: repo, adapters: { claude, codex: new FakeAgent("codex") } }).resume(first.id, { approve: true });
    expect(done.status).toBe("done");
    expect(done.office).toBe("social");
    expect(done.worktree).toBeNull();
    expect(claude.calls.length).toBeGreaterThan(before);
    for (const c of claude.calls) expect(c.cwd).toBe(folder);
  });

  it("tells a simple office's members the office's purpose and folder, and asks for the task, not code and tests", async () => {
    const repo = tempGitRepo();
    const claude = everything(new FakeAgent("claude"));
    const recipe = parseRecipe(
      stringify({
        offices: [{ id: "dev", name: "Development", flow: "development" }, { id: "social", name: "Social media", purpose: "Posts for our followers" }],
        team: {
          members: [
            { name: "Planner", agent: "claude", roles: ["plan"], office: "social" },
            { name: "Writer", agent: "claude", roles: ["code"], office: "social", about: "Writes friendly posts." },
            { name: "Checker", agent: "claude", roles: ["review"], office: "social" },
          ],
        },
        test: "npm test",
      }),
    );
    const state = await startInOffice(new Runner({ repoDir: repo, adapters: { claude, codex: new FakeAgent("codex") } }), repo, "Write a post", recipe, "social");
    expect(state.status).toBe("done");
    const folder = join(repo, ".ai-connectors", "offices", "social");
    expect(claude.calls.length).toBeGreaterThan(2);
    for (const c of claude.calls) {
      expect(c.prompt).toContain("Social media");
      expect(c.prompt).toContain("Posts for our followers");
      expect(c.prompt).toContain(folder);
      expect(c.prompt).not.toMatch(/Run the tests|Run the project's tests|npm test|implementation plan|name the files to change|git diff/);
      expect(c.allowedCommands ?? []).toEqual([]);
    }
    expect(claude.calls.some((c) => c.prompt.includes("Writes friendly posts."))).toBe(true);
  });

  it("keeps the development office's prompts about code and tests", async () => {
    const repo = tempGitRepo();
    const claude = everything(new FakeAgent("claude"));
    const codex = everything(new FakeAgent("codex"));
    const recipe = recipeWith([{ name: "A", agent: "claude", roles: ["plan", "review"] }, { name: "B", agent: "codex", roles: ["code", "review"] }], { test: "npm test" });
    await startInOffice(new Runner({ repoDir: repo, adapters: { claude, codex } }), repo, "Do it", recipe);
    expect(claude.calls[0]!.prompt).toContain("write an implementation plan");
    expect(codex.calls.some((c) => c.prompt.includes("Run the tests with `npm test`"))).toBe(true);
    for (const c of [...claude.calls, ...codex.calls]) expect(c.prompt).not.toMatch(/office folder/);
  });

  it("runs the development office as before: no office folder, a worktree for the build", async () => {
    const repo = tempGitRepo();
    const claude = everything(new FakeAgent("claude"));
    const codex = everything(new FakeAgent("codex"));
    const recipe = recipeWith([{ name: "A", agent: "claude", roles: ["plan", "review"] }, { name: "B", agent: "codex", roles: ["code", "review"] }]);
    const state = await startInOffice(new Runner({ repoDir: repo, adapters: { claude, codex } }), repo, "Do it", recipe);
    expect(state.status).toBe("done");
    expect(state.office).toBe("dev");
    expect(state.workDir ?? null).toBeNull();
    expect(state.worktree).not.toBeNull();
    expect(existsSync(join(repo, ".ai-connectors", "offices"))).toBe(false);
  });
});
