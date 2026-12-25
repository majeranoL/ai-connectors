import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { looksTransient, retryAfterMs, type StepOutcome } from "../src/adapters/types.js";
import { forApp } from "../src/core/appwords.js";
import { defaultRecipe, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore, type RunEvent } from "../src/core/store.js";
import { AppEngine, INTERRUPTED_REASON } from "../src/desktop/engine.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

function setup(retryWaitsMs = [0, 0]) {
  const repoDir = tempGitRepo();
  const claude = new FakeAgent("claude");
  const codex = new FakeAgent("codex");
  const events: RunEvent[] = [];
  const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e), retryWaitsMs });
  return { repoDir, claude, codex, events, runner };
}

const overloaded = { kind: "error" as const, message: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}' };
const dropped = { kind: "error" as const, message: "Could not reach DeepSeek: fetch failed", transient: true };

describe("passing problems", () => {
  it("recognises dropped connections and busy servers, and nothing else", () => {
    expect(looksTransient(overloaded.message)).toBe(true);
    expect(looksTransient("stream disconnected before completion: error sending request")).toBe(true);
    expect(looksTransient("read ECONNRESET")).toBe(true);
    expect(looksTransient("503 Service Unavailable")).toBe(true);
    expect(looksTransient("Claude Code did not return structured output.")).toBe(false);
    expect(looksTransient("Invalid API key")).toBe(false);
    expect(retryAfterMs("12")).toBe(12_000);
    expect(retryAfterMs(new Date(Date.now() + 30_000).toUTCString())).toBeGreaterThan(25_000);
    expect(retryAfterMs("soon")).toBeUndefined();
  });

  it("waits and asks again after a busy server, and the run finishes", async () => {
    const { claude, codex, events, runner } = setup();
    claude.then(overloaded, ok(work({ plan: "1. Do it" })));
    codex.then(dropped, ok(review()), ok(work({ summary: "Built" })));
    claude.then(ok(review([], "Fine.")));
    const state = await runner.start("Add a file", defaultRecipe());
    expect(state.status).toBe("done");
    const retries = events.filter((e) => e.type === "retry" && e.wait !== undefined);
    expect(retries).toHaveLength(2);
    expect(retries[0]).toMatchObject({ agent: "claude", attempt: 2, of: 3 });
  });

  it("pauses, rather than fails, when the problem outlasts the tries, and picks back up", async () => {
    const { claude, codex, runner } = setup();
    claude.then(overloaded, overloaded, overloaded);
    const paused = await runner.start("Add a file", defaultRecipe());
    expect(paused.status).toBe("paused");
    expect(paused.reason).toContain("passing problem");
    expect(paused.reason).not.toContain("ai-connectors resume");
    claude.then(ok(work({ plan: "1. Do it" })));
    codex.then(ok(review()), ok(work({ summary: "Built" })));
    claude.then(ok(review([], "Fine.")));
    const done = await runner.resume(paused.id);
    expect(done.status).toBe("done");
  });

  it("still fails at once on a problem that won't pass by itself", async () => {
    const { claude, runner } = setup();
    claude.then({ kind: "error", message: "Unknown model: claude-nonsense" });
    const state = await runner.start("Add a file", defaultRecipe());
    expect(state.status).toBe("failed");
    expect(claude.calls).toHaveLength(1);
  });

  it("stops waiting the moment you press Stop", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const stop = new AbortController();
    const runner = new Runner({ repoDir, adapters: { claude, codex }, signal: stop.signal, retryWaitsMs: [60_000] });
    claude.then(() => {
      setTimeout(() => stop.abort(), 20);
      return overloaded;
    });
    const started = Date.now();
    const state = await runner.start("Add a file", defaultRecipe());
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(state.status).toBe("paused");
    expect(claude.calls).toHaveLength(1);
  });
});


const out = (agent: string, resetsAt: string): StepOutcome => ({
  kind: "limit",
  message: "You've hit your usage limit",
  limits: { at: new Date().toISOString(), windows: [{ name: "five_hour", usedPercent: 100, resetsAt, windowMinutes: 300 }] },
});

describe("usage limit pauses", () => {
  it("say when the first limit resets, and the app's words leave out the terminal command", async () => {
    const { claude, codex, runner } = setup();
    const soon = new Date(Date.now() + 90 * 60_000).toISOString();
    const later = new Date(Date.now() + 5 * 3600_000).toISOString();
    claude.then(out("claude", later));
    codex.then(out("codex", soon));
    const state = await runner.start("Add a file", defaultRecipe());
    expect(state.status).toBe("paused");
    expect(state.resumeAt).toBe(soon);
    expect(state.reason).toContain("Codex's limit resets");
    expect(state.reason).toContain(`ai-connectors resume ${state.id}`);
    const words = forApp(state.reason);
    expect(words).not.toContain("ai-connectors");
    // The app picks it up by itself, so it doesn't also ask you to.
    expect(words).toContain("the app picks the task back up by itself then if it's open.");
    expect(words).not.toContain("Pick it up once a limit resets.");
    // Without a reset time, the app can't pick it up by itself, so it asks you to.
    expect(forApp("Codex has hit a usage limit. Run `ai-connectors resume r1` once a limit resets.")).toBe("Codex has hit a usage limit. Pick it up once a limit resets.");
  });

  it("app words cover the other terminal hints too", () => {
    expect(forApp("2 plans are ready to pick from: 1 by A, 2 by B. Pick one with `ai-connectors resume r1 --pick <number>`, or leave out --pick to have Sage merge them.")).toBe(
      "2 plans are ready to pick from: 1 by A, 2 by B. Pick one, or let Sage merge them.",
    );
    expect(forApp("Read the baton, then run `ai-connectors resume r1` for one more round.")).toBe("Read the baton, then pick it up for one more round.");
    expect(forApp("Pick it up to give it another 50k tokens, or run `ai-connectors resume r1 --budget <tokens>`.")).toBe("Pick it up to give it another 50k tokens.");
  });

  it("are picked back up by the app once the limit resets", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    // Far enough ahead that a slow machine (Windows CI) is still before it when the run pauses.
    const soon = new Date(Date.now() + 3_000).toISOString();
    claude.then(out("claude", soon));
    codex.then(out("codex", soon));
    const answer = (req: { schema?: unknown }) => (JSON.stringify(req.schema ?? {}).includes("findings") ? ok(review()) : ok(work({ plan: "1. Do it" })));
    claude.then(...Array.from({ length: 6 }, () => answer));
    codex.then(...Array.from({ length: 6 }, () => answer));
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex }), limitGraceMs: 50 });
    await engine.tools();
    const p = await engine.addProject(repoDir);
    const { run } = await engine.start(p.id, { task: "add a greeting", full: true });
    await engine.settle(p.id);
    const store = new RunStore(repoDir);
    expect((await store.load(run)).resumeAt).toBe(soon);
    let events = await store.events(run);
    for (let i = 0; i < 150 && !events.some((e) => e.type === "run.resumed"); i++) {
      await new Promise((r) => setTimeout(r, 100));
      events = await store.events(run);
    }
    expect(events.some((e) => e.type === "run.resumed")).toBe(true);
    await engine.settle(p.id);
    expect((await store.load(run)).resumeAt).toBeNull();
    await engine.stopAll();
  });
});

describe("a closed app", () => {
  it("turns a run that nobody is driving any more into one you can pick up", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    const { claude, codex, runner } = (() => {
      const claude = new FakeAgent("claude");
      const codex = new FakeAgent("codex");
      return { claude, codex, runner: new Runner({ repoDir, adapters: { claude, codex }, retryWaitsMs: [0] }) };
    })();
    claude.then(ok(work({ plan: "1. Do it" })));
    codex.then({ kind: "error", message: "Unknown model" });
    const failed = await runner.start("Add a file", defaultRecipe());
    // As if the app closed in the middle: still marked running, by a program that is gone.
    const store = new RunStore(repoDir);
    const st = await store.load(failed.id);
    st.status = "running";
    st.reason = null;
    st.pid = 999_999_999;
    await store.save(st);
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex }) });
    await engine.addProject(repoDir);
    await engine.projects();
    const after = await store.load(failed.id);
    expect(after.status).toBe("paused");
    expect(after.reason).toBe(INTERRUPTED_REASON);
  });

  it("stops every running task first, so it pauses instead of running on unseen", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    // The planner works until it is told to stop.
    claude.then((req) => new Promise<StepOutcome>((resolve) => req.signal?.addEventListener("abort", () => resolve({ kind: "error", message: "Stopped." }))));
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex }) });
    await engine.tools();
    const p = await engine.addProject(repoDir);
    const { run } = await engine.start(p.id, { task: "add a greeting", full: true });
    // The planner is at work: stopped any earlier, it would never hear of it.
    while (!claude.calls.length) await new Promise((r) => setTimeout(r, 10));
    await engine.stopAll();
    const saved = await new RunStore(repoDir).load(run);
    expect(saved.status).toBe("paused");
  });
});
