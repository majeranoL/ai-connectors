import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRecipe, parseRecipe, UsageSettings } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import type { RunEvent } from "../src/core/store.js";
import { computeUsage, describeUsage, usageBar, UsageStore, windowLabel, type LimitReading } from "../src/core/usage.js";
import { FakeAgent, limit, ok, planAt, review, tempDir, tempGitRepo, work } from "./helpers.js";

const settings = UsageSettings.parse({});
const now = new Date("2026-12-15T10:00:00Z");
const reading = (windows: LimitReading["windows"], extra: Partial<LimitReading> = {}): LimitReading => ({
  at: "2026-12-15T09:59:00Z",
  windows,
  ...extra,
});

describe("usage percentages", () => {
  it("shows the fullest live plan window", () => {
    const v = computeUsage(
      "claude",
      reading([
        { name: "seven_day", usedPercent: 41.2, resetsAt: "2026-12-20T00:00:00Z", windowMinutes: null },
        { name: "five_hour", usedPercent: 83.33, resetsAt: "2026-12-15T12:00:00Z", windowMinutes: null },
      ]),
      { usd: 0.5, tokens: 1000, steps: 2 },
      undefined,
      settings,
      now,
    );
    expect(v).toMatchObject({ percent: 83.3, basis: "plan", label: "5-hour limit", level: "warn", resetsAt: "2026-12-15T12:00:00Z" });
    expect(v.windows).toHaveLength(2);
    expect(describeUsage(v)).toContain("Claude: 83.3% of the 5-hour limit used");
    expect(describeUsage(v)).toContain("weekly limit 41.2%");
  });

  it("ignores windows that have already reset", () => {
    const v = computeUsage(
      "codex",
      reading([{ name: "primary", usedPercent: 99, resetsAt: "2026-12-15T09:00:00Z", windowMinutes: 300 }]),
      undefined,
      undefined,
      settings,
      now,
    );
    expect(v.percent).toBeNull();
    expect(v.basis).toBe("none");
  });

  it("falls back to the recipe budget and says so", () => {
    const v = computeUsage("codex", undefined, { usd: 0, tokens: 150_000, steps: 3 }, { budgetTokens: 200_000 }, settings, now);
    expect(v).toMatchObject({ percent: 75, basis: "budget", level: "ok", label: "your 200,000-token budget for this run" });
    expect(v.note).toContain("not your plan");
  });

  it("uses the bigger of a token and a dollar budget", () => {
    const v = computeUsage("claude", undefined, { usd: 4.5, tokens: 10, steps: 1 }, { budgetTokens: 1000, budgetUsd: 5 }, settings, now);
    expect(v).toMatchObject({ percent: 90, label: "your $5.00 budget for this run", level: "warn" });
  });

  it("shows no made-up number when nothing is known", () => {
    const v = computeUsage("claude", undefined, { usd: 0.2, tokens: 5000, steps: 1 }, undefined, settings, now);
    expect(v).toMatchObject({ percent: null, basis: "none", level: "unknown" });
    expect(describeUsage(v)).toContain("no percentage yet");
  });

  it("flags a warning that came without a number", () => {
    const v = computeUsage("claude", reading([], { warning: true }), undefined, undefined, settings, now);
    expect(v).toMatchObject({ percent: null, level: "warn" });
  });

  it("labels windows and draws bars", () => {
    expect(windowLabel({ name: "primary", windowMinutes: 300 })).toBe("5-hour limit");
    expect(windowLabel({ name: "secondary", windowMinutes: 10080 })).toBe("weekly limit");
    expect(windowLabel({ name: "seven_day_opus", windowMinutes: null })).toBe("weekly Opus limit");
    expect(windowLabel({ name: "x", windowMinutes: null })).toBe("plan limit");
    expect(usageBar(62)).toBe("[######----]");
    expect(usageBar(130)).toBe("[##########]");
  });

  it("keeps the newest reading per agent across runs", async () => {
    const store = new UsageStore(tempDir());
    await store.record("claude", reading([], { at: "2026-12-15T10:00:00Z" }));
    await store.record("claude", reading([], { at: "2026-12-15T09:00:00Z" }));
    expect((await store.load()).claude?.at).toBe("2026-12-15T10:00:00Z");
  });

  it("reads usage settings and budgets from the recipe", () => {
    const r = parseRecipe("phases: [{ name: build, kind: build, author: codex }]\nusage: { warnAt: 70, swapAt: null }\nagents: { codex: { budgetTokens: 500000 } }\n");
    expect(r.usage).toEqual({ warnAt: 70, swapAt: null });
    expect(r.agents.codex.budgetTokens).toBe(500000);
    expect(defaultRecipe().usage).toEqual({ warnAt: 80, swapAt: 95 });
  });
});

function setup(repoDir = tempGitRepo()) {
  const claude = new FakeAgent("claude");
  const codex = new FakeAgent("codex");
  const events: RunEvent[] = [];
  const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) });
  return { repoDir, claude, codex, events, runner };
}

describe("usage in a run", () => {
  it("warns once at the warning level and saves the reading for later runs", async () => {
    const { repoDir, claude, codex, events, runner } = setup();
    claude.then(ok(work({ plan: "p" }), { limits: planAt(85) }));
    codex.then(ok(review()));
    codex.then(ok(work()));
    claude.then(ok(review(), { limits: planAt(88) }));

    const state = await runner.start("Task", defaultRecipe());
    expect(state.status).toBe("done");
    const warnings = events.filter((e) => e.type === "usage.warning");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ agent: "claude", percent: 85, label: "5-hour limit", level: "warn" });

    const saved = await new UsageStore(join(repoDir, ".ai-connectors")).load();
    expect(saved.claude?.windows[0]?.usedPercent).toBe(88);
    expect(runner.usageOf(state, "claude").percent).toBe(88);
  });

  it("hands a step to the other agent before the limit hits", async () => {
    const { claude, codex, events, runner } = setup();
    // Claude plans and lands at 97%; Codex reviews; Codex builds; Claude's code review goes to Codex instead.
    claude.then(ok(work({ plan: "p" }), { limits: planAt(97) }));
    codex.then(ok(review(), { limits: planAt(20, "primary") }));
    codex.then(ok(work()));
    codex.then(ok(review([], "Reviewed for Claude.")));

    const state = await runner.start("Task", defaultRecipe());
    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(1);
    expect(codex.calls).toHaveLength(3);
    const swap = events.find((e) => e.type === "swap");
    expect(swap).toMatchObject({ from: "claude", to: "codex", early: true });
    expect(swap && "reason" in swap && swap.reason).toContain("97% of its 5-hour limit");
    expect(events.some((e) => e.type === "usage.warning" && e.level === "high")).toBe(true);
  });

  it("starts a new run from the last reading, so an agent near its limit isn't picked", async () => {
    const repoDir = tempGitRepo();
    await new UsageStore(join(repoDir, ".ai-connectors")).record("claude", planAt(99));
    const { claude, codex, runner } = setup(repoDir);
    codex.then(ok(work({ plan: "p" })), ok(review()), ok(work()), ok(review()));
    const state = await runner.start("Task", defaultRecipe());
    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(0);
  });

  it("keeps the assigned agent when both are near the limit, and swaps on a real limit as before", async () => {
    const { claude, codex, runner } = setup();
    claude.then(ok(work({ plan: "p" }), { limits: planAt(98) }));
    codex.then(ok(review(), { limits: planAt(99, "primary") }));
    codex.then(limit());
    claude.then(ok(work()), ok(review()));
    const state = await runner.start("Task", defaultRecipe());
    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(3);
  });

  it("does no early swap when swapAt is off", async () => {
    const { claude, codex, events, runner } = setup();
    const recipe = defaultRecipe();
    recipe.usage.swapAt = null;
    claude.then(ok(work({ plan: "p" }), { limits: planAt(99) }));
    codex.then(ok(review()), ok(work()));
    claude.then(ok(review()));
    const state = await runner.start("Task", recipe);
    expect(state.status).toBe("done");
    expect(events.some((e) => e.type === "swap")).toBe(false);
  });

  it("swaps on a recipe budget too", async () => {
    const { claude, codex, events, runner } = setup();
    const recipe = defaultRecipe();
    recipe.agents.codex.budgetTokens = 1000;
    claude.then(ok(work({ plan: "p" })));
    codex.then(ok(review(), { tokens: 960 }));
    claude.then(ok(work()), ok(review()));
    const state = await runner.start("Task", recipe);
    expect(state.status).toBe("done");
    const swap = events.find((e) => e.type === "swap");
    expect(swap && "reason" in swap && swap.reason).toContain("96% of your 1,000-token budget");
  });
});
