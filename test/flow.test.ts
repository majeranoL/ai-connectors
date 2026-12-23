import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { approvesPlan } from "../src/core/chat.js";
import { createWorktree, isSharedMemoryPath, keepChanges, KeepError, runChanges } from "../src/core/git.js";
import { defaultRecipe } from "../src/core/recipe.js";
import { recipeForRoute } from "../src/core/router.js";
import { PLAN_READY_REASON, Runner } from "../src/core/runner.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();

describe("approving a plan", () => {
  it("knows a plain yes from what to change", () => {
    for (const yes of ["yes", "Yes, looks good", "approve", "Approved. Go ahead and make the changes.", "go on", "ok go ahead", "LGTM!", "sounds good, ship it"]) {
      expect(approvesPlan(yes), yes).toBe(true);
    }
    for (const no of ["change it", "yes but keep the old API", "use tabs", "no", "please", "", "go ahead and rename the file instead"]) {
      expect(approvesPlan(no), no).toBe(false);
    }
  });

  it("pauses after the plan when asked, and goes on to the build once approved", async () => {
    const repo = tempGitRepo();
    const claude = new FakeAgent("claude").then(ok(work({ summary: "Planned.", plan: "1. Add hello.txt" })), ok(review()), ok(review()));
    const codex = new FakeAgent("codex").then(ok(review()), ok(work({ summary: "Built." })));
    const recipe = defaultRecipe();
    recipe.approvePlan = true;
    const first = await new Runner({ repoDir: repo, adapters: { claude, codex } }).start("Say hello", recipe);
    expect(first.status).toBe("paused");
    expect(first.reason).toBe(PLAN_READY_REASON);
    expect(first.approval).toMatchObject({ plan: "1. Add hello.txt", planPhase: 0 });
    expect(first.worktree).toBeNull();
    expect(codex.calls).toHaveLength(1);

    const done = await new Runner({ repoDir: repo, adapters: { claude, codex } }).resume(first.id, { approve: true });
    expect(done.status).toBe("done");
    expect(done.approval).toBeNull();
    expect(codex.calls).toHaveLength(2);
    expect(codex.calls[1]!.access).toBe("write");
  });

  it("goes straight on when approval is off, as the command line does", async () => {
    const repo = tempGitRepo();
    const claude = new FakeAgent("claude").then(ok(work({ plan: "1. x" })), ok(review()));
    const codex = new FakeAgent("codex").then(ok(review()), ok(work()));
    const state = await new Runner({ repoDir: repo, adapters: { claude, codex } }).start("Do it", defaultRecipe());
    expect(state.status).toBe("done");
  });

  it("gives a chat change a short plan and its own branch when plans are approved first", () => {
    const recipe = defaultRecipe();
    const route = { kind: "change" as const, agent: "codex" as const, reviewer: "claude" as const, text: "x", reason: "" };
    expect(recipeForRoute(recipe, route).phases.map((p) => [p.kind, p.worktree])).toEqual([["build", false]]);
    recipe.approvePlan = true;
    expect(recipeForRoute(recipe, route).phases.map((p) => [p.kind, p.worktree])).toEqual([["plan", false], ["build", true]]);
  });
});

describe("keeping a run's changes", () => {
  it("won't merge over a clash, and leaves your checkout and the run's branch as they were", async () => {
    const repo = tempGitRepo();
    const wt = await createWorktree(repo, "run-1");
    writeFileSync(join(wt.path, "README.md"), "# from the run\n");
    expect((await runChanges(wt, repo)).files).toEqual([{ path: "README.md", added: 1, removed: 1, status: "changed" }]);
    writeFileSync(join(repo, "README.md"), "# yours\n");
    git(repo, "commit", "-qam", "mine");
    const err = await keepChanges(repo, wt, "keep").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KeepError);
    expect((err as Error).message).toContain("clash");
    // Git on Windows may check the file back out with CRLF line endings.
    expect(readFileSync(join(repo, "README.md"), "utf8").replace(/\r\n/g, "\n")).toBe("# yours\n");
    expect(git(repo, "status", "--porcelain", "--untracked-files=no")).toBe("");
    expect(git(repo, "branch", "--list", wt.branch)).toContain(wt.branch);
  });

  it("asks you to commit your own work first, so nothing of yours gets mixed in", async () => {
    const repo = tempGitRepo();
    const wt = await createWorktree(repo, "run-2");
    writeFileSync(join(wt.path, "new.txt"), "x\n");
    writeFileSync(join(repo, "README.md"), "# edited, not committed\n");
    await expect(keepChanges(repo, wt, "keep")).rejects.toThrow("aren't committed yet");
    expect(existsSync(wt.path)).toBe(true);
  });

  it("doesn't count the shared memory's own files as your uncommitted work", async () => {
    const repo = tempGitRepo();
    mkdirSync(join(repo, ".ai-connectors", "brain", "AI Office"), { recursive: true });
    mkdirSync(join(repo, "notes", "vault"), { recursive: true });
    writeFileSync(join(repo, ".ai-connectors", "brain", "AI Office", "Decisions.md"), "# Decisions\n");
    writeFileSync(join(repo, "notes", "vault", "Memory.md"), "# Memory\n");
    writeFileSync(join(repo, "AGENTS.md"), "# Agents\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "commit the shared memory");
    const wt = await createWorktree(repo, "run-3");
    writeFileSync(join(wt.path, "new.txt"), "x\n");
    // A run adds to the memory in your checkout, as it does after every step.
    writeFileSync(join(repo, ".ai-connectors", "brain", "AI Office", "Decisions.md"), "# Decisions\n- Use zod\n");
    writeFileSync(join(repo, "notes", "vault", "Memory.md"), "# Memory\n- Run the tests\n");
    writeFileSync(join(repo, "AGENTS.md"), "# Agents\n- Use zod\n");
    const kept = await keepChanges(repo, wt, "keep", ["notes/vault"]);
    expect(kept.files).toBe(1);
    expect(readFileSync(join(repo, "new.txt"), "utf8").replace(/\r\n/g, "\n")).toBe("x\n");
    // The memory stays as the run left it, ready for you to commit.
    expect(readFileSync(join(repo, ".ai-connectors", "brain", "AI Office", "Decisions.md"), "utf8")).toContain("Use zod");

    // Your own edit next to them still stops Keep.
    const wt2 = await createWorktree(repo, "run-4");
    writeFileSync(join(wt2.path, "other.txt"), "y\n");
    writeFileSync(join(repo, "README.md"), "# edited, not committed\n");
    await expect(keepChanges(repo, wt2, "keep", ["notes/vault"])).rejects.toThrow("aren't committed yet");
  });

  it("doesn't count a setting you saved, unless the ticket changed that file too", async () => {
    const repo = tempGitRepo();
    writeFileSync(join(repo, "ai-connectors.yaml"), "a: 1\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "set up");
    const wt = await createWorktree(repo, "run-5"), both = await createWorktree(repo, "run-6");
    writeFileSync(join(wt.path, "new.txt"), "x\n");
    writeFileSync(join(both.path, "ai-connectors.yaml"), "a: 3\n");
    writeFileSync(join(repo, "ai-connectors.yaml"), "a: 2\n");
    expect((await keepChanges(repo, wt, "keep")).files).toBe(1);
    expect(readFileSync(join(repo, "ai-connectors.yaml"), "utf8")).toBe("a: 2\n");
    await expect(keepChanges(repo, both, "keep")).rejects.toThrow("aren't committed yet");
  });

  it("doesn't count a changed AGENTS.md when it is the only one", async () => {
    const repo = tempGitRepo();
    writeFileSync(join(repo, "AGENTS.md"), "# Agents\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "set up");
    const wt = await createWorktree(repo, "run-7");
    writeFileSync(join(wt.path, "new.txt"), "x\n");
    writeFileSync(join(repo, "AGENTS.md"), "# Agents\n- Use zod\n");
    expect((await keepChanges(repo, wt, "keep")).files).toBe(1);
  });

  it("knows which paths the shared memory writes", () => {
    expect(isSharedMemoryPath(".ai-connectors/brain/AI Office/Memory/Lessons.md")).toBe(true);
    expect(isSharedMemoryPath('".ai-connectors/brain/AI Office/Decisions.md"')).toBe(true);
    expect(isSharedMemoryPath("docs/AGENTS.md")).toBe(true);
    expect(isSharedMemoryPath("notes/vault/x.md", ["notes/vault/"])).toBe(true);
    expect(isSharedMemoryPath("notes/vaulted.md", ["notes/vault"])).toBe(false);
    expect(isSharedMemoryPath("src/app.ts", ["..", "."])).toBe(false);
    expect(isSharedMemoryPath(".ai-connectors.yaml")).toBe(false);
  });
});
