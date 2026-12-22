import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRecipe, parseRecipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore, type RunEvent } from "../src/core/store.js";
import type { TokenUse } from "../src/core/tokens.js";
import type { LimitReading } from "../src/core/usage.js";
import { blocking, FakeAgent, limit, minor, ok, planAt, review, tempDir, tempGitRepo, work } from "./helpers.js";

function setup(repoDir = tempGitRepo()) {
  const claude = new FakeAgent("claude");
  const codex = new FakeAgent("codex");
  const events: RunEvent[] = [];
  const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) });
  return { repoDir, claude, codex, events, runner };
}

describe("Runner", () => {
  it("keeps what each call used, and counts a session's cost once when it goes on", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const use = (fresh: number): TokenUse => ({ fresh, saved5m: 0, saved1h: 0, read: 0, output: 0, weighted: fresh, turns: 1, start: fresh });
    const answer = (output: unknown, sessionId: string, costUsd: number, fresh: number, limits?: LimitReading) => () => ({ ...ok(output, { sessionId, costUsd, tokens: fresh, ...(limits ? { limits } : {}) }), costOfSession: true, use: use(fresh) });
    claude.then(answer(work({ plan: "Do it" }), "c-1", 0.1, 1000, planAt(10)), answer(review(), "c-1", 0.15, 500, { ...planAt(12), windows: [{ ...planAt(12).windows[0]!, from: 11 }] }));
    codex.then(ok(review(), { sessionId: "x-1", tokens: 100 }), ok(work(), { sessionId: "x-1", tokens: 200 }));
    const state = await new Runner({ repoDir, adapters: { claude, codex } }).start("Say hello", defaultRecipe());
    expect(state.status).toBe("done");
    // The second call's 0.15 is the whole session, the first call's 0.10 in it.
    expect(state.cost.claude.usd).toBeCloseTo(0.15);
    expect(state.use!.map((u) => [u.name, u.job, u.resumed, u.use.fresh])).toEqual([
      ["Claude", "plan author", false, 1000],
      ["Claude", "build review", true, 500],
    ]);
    expect(state.use![1]!.usd).toBeCloseTo(0.05);
    expect(state.use![1]!.limits).toEqual({ five_hour: { from: 11, to: 12 } });
  });

  it("runs plan, plan review, build and code review, writing the baton at every step", async () => {
    const { repoDir, claude, codex, events, runner } = setup();
    claude.then(ok(work({ plan: "1. Add hello.txt", decisions: ["Keep it to one file"], next: "Build it" }), { sessionId: "c-1", costUsd: 0.12 }));
    codex.then(ok(review([minor("Name the file in the plan")]), { sessionId: "x-1", tokens: 100 }));
    codex.then((req) => {
      writeFileSync(join(req.cwd, "hello.txt"), "hi\n");
      return ok(work({ summary: "Added hello.txt", tests: { command: "true", passed: true } }), { sessionId: "x-1", tokens: 200 });
    });
    claude.then(ok(review([], "Change is correct."), { sessionId: "c-1", costUsd: 0.05 }));

    const state = await runner.start("Add a hello file", defaultRecipe());

    expect(state.status).toBe("done");
    expect(state.step).toBe(4);
    expect(state.cost.claude.usd).toBeCloseTo(0.17);
    expect(state.cost.codex.tokens).toBe(300);
    expect(state.sessions).toEqual({ claude: "c-1", codex: "x-1" });

    // Plan steps are read-only; the build step can write.
    expect(claude.calls[0]!.access).toBe("read");
    expect(codex.calls[0]!.access).toBe("read");
    expect(codex.calls[1]!.access).toBe("write");
    expect(claude.calls[1]!.access).toBe("read");

    // Each agent resumes its own session and sees the baton from the other.
    expect(codex.calls[1]!.sessionId).toBe("x-1");
    expect(codex.calls[0]!.prompt).toContain("1. Add hello.txt");
    expect(codex.calls[0]!.prompt).toContain("Keep it to one file");

    // The build ran in its own worktree, and git's view of changed files is kept.
    expect(state.worktree).not.toBeNull();
    expect(codex.calls[1]!.cwd).toBe(state.worktree!.path);
    expect(existsSync(join(repoDir, "hello.txt"))).toBe(false);
    expect(state.baton.filesChanged).toContain("hello.txt");
    expect(claude.calls[1]!.prompt).toContain(`git diff ${state.worktree!.base}`);

    const dir = new RunStore(repoDir).dir(state.id);
    const baton = JSON.parse(readFileSync(join(dir, "baton.json"), "utf8"));
    expect(baton.plan).toBe("1. Add hello.txt");
    expect(readFileSync(join(dir, "baton.md"), "utf8")).toContain("# Baton: Add a hello file");
    expect(readdirSync(join(dir, "steps"))).toHaveLength(4);

    const types = events.map((e) => e.type);
    expect(types[0]).toBe("run.started");
    expect(types.at(-1)).toBe("run.finished");
    expect(events.filter((e) => e.type === "handoff").map((e) => (e.type === "handoff" ? `${e.from}->${e.to}` : ""))).toEqual([
      "claude->codex",
      "codex->claude",
    ]);
  });

  it("sends blocking findings back to the author and stops once none are left", async () => {
    const { claude, codex, runner } = setup();
    claude.then(ok(work({ plan: "v1" })));
    codex.then(ok(review([blocking("Plan skips the migration", "db/schema.sql")])));
    claude.then(ok(work({ plan: "v2 with migration" })));
    codex.then(ok(review()));
    codex.then(ok(work()));
    claude.then(ok(review()));

    const state = await runner.start("Change the schema", defaultRecipe());

    expect(state.status).toBe("done");
    expect(claude.calls[1]!.prompt).toContain("Plan skips the migration");
    expect(claude.calls[1]!.prompt).toContain("Revise the plan");
    expect(state.baton.plan).toBe("v2 with migration");
  });

  it("stops at the round cap with the findings left open, and resume gives one more round", async () => {
    const { repoDir, claude, codex } = setup();
    const recipe = parseRecipe("phases:\n  - { name: build, kind: build, author: codex, reviewer: claude, maxRounds: 2 }\n");
    claude.then(ok(review([blocking("Missing test")])), ok(review([blocking("Still missing test")])));
    codex.then(ok(work()), ok(work()));

    const first = await new Runner({ repoDir, adapters: { claude, codex } }).start("Add a feature", recipe);
    expect(first.status).toBe("stopped");
    expect(first.reason).toContain("1 blocking finding still open in build after 2 review rounds");
    expect(first.baton.openFindings[0]!.note).toBe("Still missing test");

    codex.then(ok(work({ summary: "Added the test" })));
    claude.then(ok(review()));
    const resumed = await new Runner({ repoDir, adapters: { claude, codex } }).resume(first.id);
    expect(resumed.status).toBe("done");
    expect(resumed.round).toBe(0);
    expect(codex.calls.at(-1)!.prompt).toContain("Still missing test");
  });

  it("swaps to the other agent when one hits its usage limit", async () => {
    const { claude, codex, events, runner } = setup();
    claude.then(ok(work({ plan: "p" })));
    codex.then(limit());
    claude.then(ok(review())); // Claude reviews the plan instead
    claude.then(ok(work())); // and builds, since Codex is out for this run
    claude.then(ok(review()));

    const state = await runner.start("Task", defaultRecipe());
    expect(state.status).toBe("done");
    expect(state.exhausted).toEqual(["codex"]);
    expect(codex.calls).toHaveLength(1);
    expect(events.filter((e) => e.type === "swap")).toHaveLength(2);
  });

  it("pauses when both agents are out, and picks up again on resume", async () => {
    const { repoDir, claude, codex } = setup();
    claude.then(ok(work({ plan: "p" })));
    codex.then(limit());
    claude.then(limit());

    const paused = await new Runner({ repoDir, adapters: { claude, codex } }).start("Task", defaultRecipe());
    expect(paused.status).toBe("paused");
    expect(paused.reason).toContain("ai-connectors resume");
    expect(paused.stage).toBe("review");

    codex.then(ok(review()), ok(work()));
    claude.then(ok(review()));
    const done = await new Runner({ repoDir, adapters: { claude, codex } }).resume(paused.id);
    expect(done.status).toBe("done");
    expect(done.exhausted).toEqual([]);
  });

  it("pauses instead of swapping when swapping is off", async () => {
    const { claude, codex, runner } = setup();
    const recipe = defaultRecipe();
    recipe.swapOnLimit = false;
    claude.then(limit());
    const state = await runner.start("Task", recipe);
    expect(state.status).toBe("paused");
    expect(codex.calls).toHaveLength(0);
  });

  it("asks once more when an answer doesn't match the format, then fails", async () => {
    const { claude, codex, runner } = setup();
    claude.then(ok({ nope: true }), ok(work({ plan: "p" })));
    codex.then(ok({ summary: 3 }), ok({ findings: "x" }));

    const state = await runner.start("Task", defaultRecipe());
    expect(claude.calls[1]!.prompt).toContain("could not be read");
    expect(state.status).toBe("failed");
    expect(state.reason).toContain("came back twice in a form the app couldn't read");
    expect(state.reason).not.toMatch(/expected|Invalid/);
  });

  it("fails with the CLI's own error and can retry the same step on resume", async () => {
    const { repoDir, claude, codex } = setup();
    claude.then({ kind: "error", message: "claude: command not found" });
    const failed = await new Runner({ repoDir, adapters: { claude, codex } }).start("Task", defaultRecipe());
    expect(failed.status).toBe("failed");
    expect(failed.reason).toContain("command not found");

    claude.then(ok(work({ plan: "p" })), ok(review()));
    codex.then(ok(review()), ok(work()));
    const done = await new Runner({ repoDir, adapters: { claude, codex } }).resume(failed.id);
    expect(done.status).toBe("done");
  });

  it("keeps the shared brain in an Obsidian vault and feeds Memory notes into every prompt", async () => {
    const repoDir = tempGitRepo();
    const vault = tempDir("ai-connectors-vault-");
    mkdirSync(join(vault, "Team", "Memory"), { recursive: true });
    writeFileSync(join(vault, "Team", "Memory", "Style.md"), "---\ntags: [x]\n---\nAlways use pnpm, never npm.\n");
    const { claude, codex, runner } = setup(repoDir);
    const recipe = parseRecipe(`brain: { vault: ${JSON.stringify(vault)}, folder: Team }\nphases:\n  - { name: plan, kind: plan, author: claude, reviewer: codex }\n`);
    claude.then(ok(work({ plan: "Use pnpm", decisions: ["Use pnpm workspaces"] })));
    codex.then(ok(review()));

    const state = await runner.start("Set up the monorepo", recipe);
    expect(state.status).toBe("done");
    expect(claude.calls[0]!.prompt).toContain("Always use pnpm, never npm.");
    expect(claude.calls[0]!.prompt).not.toContain("tags: [x]");

    const base = join(vault, "Team");
    const batonNote = readFileSync(join(base, "Runs", state.id, "Baton.md"), "utf8");
    expect(batonNote).toMatch(/^---\n/);
    expect(batonNote).toContain("status: done");
    expect(batonNote).toContain(`[[Team/Runs/${state.id}/Plan|Plan]]`);
    expect(readFileSync(join(base, "Runs", state.id, "Plan.md"), "utf8")).toContain("Use pnpm");
    expect(readdirSync(join(base, "Runs", state.id, "Steps"))).toEqual(["01 plan author (claude).md", "02 plan review (codex).md"]);
    expect(readFileSync(join(base, "Decisions.md"), "utf8")).toContain("- Use pnpm workspaces (claude, ");
    expect(readFileSync(join(base, "Office.md"), "utf8")).toContain("Set up the monorepo");

    // The next run reads decisions from earlier runs.
    const second = setup(repoDir);
    second.claude.then(ok(work({ plan: "p" })));
    second.codex.then(ok(review()));
    await second.runner.start("Another task", recipe);
    expect(second.claude.calls[0]!.prompt).toContain("Use pnpm workspaces");
  });

  it("works outside git by building in the folder itself", async () => {
    const dir = tempDir();
    const { claude, codex, runner } = setup(dir);
    claude.then(ok(work({ plan: "p" })), ok(review()));
    codex.then(ok(review()), ok(work()));
    const state = await runner.start("Task", defaultRecipe());
    expect(state.status).toBe("done");
    expect(state.worktree).toBeNull();
    expect(codex.calls[1]!.cwd).toBe(dir);
    expect(existsSync(join(dir, ".ai-connectors", "brain", "AI Office", "Office.md"))).toBe(true);
  });
});
