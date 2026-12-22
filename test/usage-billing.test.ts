import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseClaudeOutput, readClaudeLimits } from "../src/adapters/claude.js";
import { codexPlanName, limitsFromEvent, parseCodexOutput } from "../src/adapters/codex.js";
import { describeRun } from "../src/cli/commands.js";
import { parseRecipe, UsageSettings } from "../src/core/recipe.js";
import type { RunState } from "../src/core/store.js";
import { billingOf, computeUsage, describeUsage, usageForRun, UsageStore, type LimitReading } from "../src/core/usage.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { accountUsage, officeApi } from "../src/office/server.js";
import { RunStore } from "../src/core/store.js";
import { tempDir } from "./helpers.js";

const settings = UsageSettings.parse({});
const now = new Date("2026-12-15T10:00:00Z");
const planReading: LimitReading = {
  at: "2026-12-15T09:59:00Z",
  windows: [{ name: "five_hour", usedPercent: 31, resetsAt: "2026-12-15T12:00:00Z", windowMinutes: null }],
  billing: "plan",
};

const deepseekRecipe = () =>
  parseRecipe(
    [
      "phases: [{ name: build, kind: build, author: ds-pro, reviewer: claude }]",
      "agents:",
      "  ds-pro: { provider: deepseek, model: deepseek-chat }",
      "  local-qa: { provider: ollama, type: custom-api, model: qwen }",
      "",
    ].join("\n"),
  );

describe("how a member is paid for", () => {
  it("takes Claude and Codex on their own sign-in to be on a plan, unless the CLI said it runs on a key", () => {
    expect(billingOf(undefined, undefined)).toBe("plan");
    expect(billingOf(undefined, planReading)).toBe("plan");
    expect(billingOf(undefined, { at: planReading.at, windows: [], billing: "api" })).toBe("api");
  });

  it("counts a member on a provider as a paid API key, or as free on this computer", () => {
    expect(billingOf({ provider: "deepseek" }, undefined)).toBe("api");
    expect(billingOf({ provider: "ollama" }, undefined)).toBe("local");
    // A plan reading for the Claude account says nothing about a member on a provider.
    expect(billingOf({ provider: "kimi" }, planReading)).toBe("api");
  });
});

describe("usage as a share of the plan, cost only on a paid key", () => {
  it("shows a plan member's percentage and keeps Claude Code's dollar estimate out", () => {
    const v = computeUsage("claude", planReading, { usd: 0.42, tokens: 9000, steps: 2 }, undefined, settings, now);
    expect(v).toMatchObject({ billing: "plan", percent: 31, basis: "plan", label: "5-hour limit", name: "Claude", tool: "Claude Code" });
    expect(describeUsage(v)).toContain("31% of the 5-hour limit used");
    expect(describeUsage(v)).not.toContain("$");
  });

  it("shows a plan member with no reading yet as no percentage, without guessing one", () => {
    const v = computeUsage("codex", undefined, { usd: 0, tokens: 500, steps: 1 }, undefined, settings, now);
    expect(v).toMatchObject({ billing: "plan", percent: null, basis: "none", level: "unknown" });
    expect(v.note).toContain("hasn't reported");
    expect(describeUsage(v)).not.toContain("$");
  });

  it("shows what an API member cost, with no plan percentage", () => {
    const r = deepseekRecipe();
    const v = computeUsage("ds-pro", undefined, { usd: 0.123, tokens: 40_000, steps: 3 }, r.agents["ds-pro"], settings, now, r.providers);
    expect(v).toMatchObject({ billing: "api", basis: "cost", percent: null, level: "ok", name: "DeepSeek (ds-pro)", tool: "Claude Code on DeepSeek" });
    expect(describeUsage(v)).toBe("DeepSeek (ds-pro): $0.12 this run on a paid API key (40,000 tokens)");
  });

  it("still gives an API member a percentage of the budget you set", () => {
    const r = deepseekRecipe();
    const v = computeUsage("ds-pro", undefined, { usd: 1, tokens: 10, steps: 1 }, { ...r.agents["ds-pro"], budgetUsd: 4 }, settings, now, r.providers);
    expect(v).toMatchObject({ billing: "api", basis: "budget", percent: 25 });
    expect(v.note).toContain("paid API key");
    expect(describeUsage(v)).toContain("$1.00");
  });

  it("shows Claude Code on an API key by cost, and ignores any old plan windows", () => {
    const v = computeUsage("claude", { ...planReading, billing: "api" }, { usd: 0.3, tokens: 100, steps: 1 }, undefined, settings, now);
    expect(v).toMatchObject({ billing: "api", basis: "cost", percent: null, windows: [] });
  });

  it("names the plan when the CLI gave it", () => {
    const v = computeUsage("codex", { ...planReading, plan: "ChatGPT Plus" }, undefined, undefined, settings, now);
    expect(v.plan).toBe("ChatGPT Plus");
  });

  it("covers every member of a DeepSeek office, by its own name", () => {
    const r = deepseekRecipe();
    const views = usageForRun({ recipe: r, cost: { claude: { usd: 0.5, tokens: 1, steps: 1 }, codex: { usd: 0, tokens: 0, steps: 0 }, "ds-pro": { usd: 0.2, tokens: 2, steps: 1 } }, limits: { claude: planReading } }, now);
    const by = Object.fromEntries(views.map((v) => [v.agent, v]));
    expect(by["ds-pro"]).toMatchObject({ billing: "api", usd: 0.2 });
    expect(by.claude).toMatchObject({ billing: "plan", percent: 31 });
  });
});

describe("what the CLIs report about the plan", () => {
  it("reads Claude Code's plan from its rate-limit events", () => {
    const reading = readClaudeLimits([
      { type: "system", subtype: "init", apiKeySource: "none" },
      { type: "rate_limit_event", rate_limit_info: { status: "allowed", rateLimitType: "five_hour", utilization: 0.4, resetsAt: 4102444800 } },
    ]);
    expect(reading).toMatchObject({ billing: "plan", windows: [{ name: "five_hour", usedPercent: 40 }] });
  });

  it("reads every window from the event newer Claude Code versions send, with no number at the top", () => {
    // As Claude Code 2.1.351 prints it.
    const reading = readClaudeLimits([
      { type: "system", subtype: "init", apiKeySource: "none" },
      {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "allowed", resetsAt: 4102444800, rateLimitType: "five_hour",
          unifiedWindows: {
            five_hour: { utilization: 0.17, resetsAt: 4102444800, status: "allowed" },
            seven_day: { utilization: 0.45, resetsAt: 4103049600, status: "allowed" },
          },
        },
      },
    ]);
    expect(reading!.windows.map((w) => [w.name, Math.round(w.usedPercent), w.resetsAt])).toEqual([
      ["five_hour", 17, "2100-01-01T00:00:00.000Z"],
      ["seven_day", 45, "2100-01-08T00:00:00.000Z"],
    ]);
    expect(computeUsage("claude", reading, undefined, undefined, settings, now)).toMatchObject({ basis: "plan", percent: 45, label: "weekly limit" });
  });

  it("counts a window as used up when the newer event turns the request down", () => {
    const info = { status: "rejected", rateLimitType: "five_hour", resetsAt: 4102444800, unifiedWindows: { five_hour: { utilization: 0.99, resetsAt: 4102444800, status: "rejected" }, seven_day: { utilization: 0.45, resetsAt: 4103049600 } } };
    const reading = readClaudeLimits([{ type: "rate_limit_event", rate_limit_info: info }]);
    expect(reading!.windows.map((w) => [w.name, Math.round(w.usedPercent)])).toEqual([["five_hour", 100], ["seven_day", 45]]);
  });

  it("says a reading had no number, instead of that its window has reset", () => {
    const none = computeUsage("claude", { at: now.toISOString(), windows: [], billing: "plan" }, undefined, undefined, settings, now);
    expect(none.note).not.toContain("has reset");
    expect(none.note).toContain("didn't say how much");
    const old = { at: now.toISOString(), windows: [{ name: "five_hour", usedPercent: 20, resetsAt: "2001-01-01T00:00:00.000Z", windowMinutes: null }] };
    expect(computeUsage("claude", old, undefined, undefined, settings, now).note).toContain("has reset");
  });

  it("knows Claude Code runs on an API key from its init message", () => {
    for (const source of ["ANTHROPIC_API_KEY", "apiKeyHelper", "/login managed key"]) {
      expect(readClaudeLimits([{ type: "system", subtype: "init", apiKeySource: source }])).toMatchObject({ billing: "api", windows: [] });
    }
    // A claude.ai sign-in with no limit report yet tells us nothing to show.
    expect(readClaudeLimits([{ type: "system", subtype: "init", apiKeySource: "none" }])).toBeUndefined();
  });

  it("passes the API-key reading through a whole step", () => {
    const stdout = [
      JSON.stringify({ type: "system", subtype: "init", apiKeySource: "ANTHROPIC_API_KEY", session_id: "s" }),
      JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: "s", total_cost_usd: 0.05, structured_output: { ok: true } }),
    ].join("\n");
    const out = parseClaudeOutput(stdout, "", 0);
    expect(out.kind).toBe("ok");
    expect(out.limits?.billing).toBe("api");
    expect(out.kind === "ok" && out.costUsd).toBe(0.05);
  });

  it("reads the plan Codex names, and an API key as no plan at all", () => {
    const plus = limitsFromEvent({ rate_limits: { primary: { used_percent: 12, window_minutes: 300, resets_at: 4102444800 }, plan_type: "plus" } }, now);
    expect(plus).toMatchObject({ billing: "plan", plan: "ChatGPT Plus", windows: [{ name: "primary", usedPercent: 12 }] });
    const key = limitsFromEvent({ rate_limits: { primary: { used_percent: 0, window_minutes: 300 }, plan_type: "api" } }, now);
    expect(key).toEqual({ at: now.toISOString(), windows: [], billing: "api" });
    // Older Codex versions send windows with no plan_type: still a plan.
    const older = limitsFromEvent({ rate_limits: { secondary: { used_percent: 8, window_minutes: 10080 } } }, now);
    expect(older).toMatchObject({ billing: "plan", windows: [{ name: "secondary" }] });
    expect(older?.plan).toBeUndefined();
  });

  it("names Codex plans in words", () => {
    expect(codexPlanName("pro")).toBe("ChatGPT Pro");
    expect(codexPlanName("team")).toBe("ChatGPT Business");
    expect(codexPlanName("someday")).toBe("ChatGPT Someday");
    expect(codexPlanName("api")).toBeNull();
    expect(codexPlanName(null)).toBeNull();
  });

  it("keeps the Codex plan through exec output", () => {
    const stdout = [
      JSON.stringify({ type: "thread.started", thread_id: "t" }),
      JSON.stringify({ type: "token_count", rate_limits: { primary: { used_percent: 50, window_minutes: 300 }, plan_type: "pro" } }),
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: '{"ok":true}' } }),
    ].join("\n");
    const out = parseCodexOutput(stdout, "", 0);
    expect(out.limits).toMatchObject({ plan: "ChatGPT Pro", billing: "plan" });
  });
});

describe("the status text and the office", () => {
  function runState(over: Partial<RunState> = {}): RunState {
    const recipe = deepseekRecipe();
    return {
      id: "r1",
      task: "Task",
      status: "done",
      reason: null,
      step: 3,
      stage: "author",
      round: 0,
      phaseIndex: 1,
      recipe,
      baton: { next: "done", openFindings: [] },
      cost: { claude: { usd: 0.5, tokens: 100, steps: 1 }, codex: { usd: 0, tokens: 0, steps: 0 }, "ds-pro": { usd: 0.25, tokens: 900, steps: 2 } },
      limits: { claude: planReading },
      ...over,
    } as unknown as RunState;
  }

  it("lists cost only for members on a paid key, and steps by member name", () => {
    const text = describeRun(runState());
    expect(text).toContain("cost:    DeepSeek (ds-pro) $0.25 (paid API key)");
    expect(text).not.toContain("Claude $0.50");
    expect(text).toMatch(/steps:\s+3 \(.*DeepSeek \(ds-pro\) 2/);
  });

  it("leaves the cost line out when everyone is on a plan", () => {
    const r = parseRecipe("phases: [{ name: build, kind: build, author: codex, reviewer: claude }]\n");
    expect(describeRun(runState({ recipe: r }))).not.toContain("cost:");
  });

  it("serves the plans' last reading before any run", async () => {
    const dir = tempDir();
    mkdirSync(join(dir, ".ai-connectors"), { recursive: true });
    await new UsageStore(join(dir, ".ai-connectors")).record("claude", { ...planReading, windows: [{ ...planReading.windows[0]!, resetsAt: "2999-01-01T00:00:00Z" }] });
    const views = await accountUsage(dir);
    expect(views.find((v) => v.agent === "claude")).toMatchObject({ billing: "plan", percent: 31 });
    expect(views.find((v) => v.agent === "codex")).toMatchObject({ billing: "plan", percent: null });
    const out = await officeApi(new RunStore(dir), "api/usage");
    expect(out.code).toBe(200);
    expect((out.body as unknown[]).length).toBe(views.length);
  });

  it("shows the plan as it is now on every run, also one from before or one Claude had no part in", async () => {
    const dir = tempDir();
    const live = (usedPercent: number, at: string): LimitReading => ({ ...planReading, at, windows: [{ ...planReading.windows[0]!, usedPercent, resetsAt: "2999-01-01T00:00:00Z" }] });
    await new UsageStore(join(dir, ".ai-connectors")).record("claude", live(46, "2026-12-15T09:00:00Z"));
    const store = new RunStore(dir);
    const claudeAt = async (r: RunState) => {
      mkdirSync(join(dir, ".ai-connectors", "runs", r.id), { recursive: true });
      writeFileSync(join(dir, ".ai-connectors", "runs", r.id, "run.json"), JSON.stringify(r));
      const { usage } = (await officeApi(store, `api/runs/${r.id}`)).body as { usage: Array<{ agent: string; percent: number | null }> };
      const claude = usage.filter((v) => v.agent === "claude");
      expect(claude).toHaveLength(1);
      return claude[0]!.percent;
    };
    const both = parseRecipe("phases: [{ name: build, kind: build, author: codex, reviewer: claude }]\n");
    const codexOnly = parseRecipe("only: codex\nphases: [{ name: build, kind: build, author: codex, reviewer: codex }]\n");
    // Its own reading is from a window that has reset since.
    expect(await claudeAt(runState({ id: "2026-12-14-old", recipe: both, limits: { claude: { ...planReading, at: "2026-12-14T09:00:00Z", windows: [{ ...planReading.windows[0]!, resetsAt: "2026-12-14T12:00:00Z" }] } } }))).toBe(46);
    expect(await claudeAt(runState({ id: "2026-12-14-codex", recipe: codexOnly }))).toBe(46);
    // A run that saw more than usage.json holds keeps its own number.
    expect(await claudeAt(runState({ id: "2026-12-15-new", recipe: both, limits: { claude: live(52, "2026-12-15T09:30:00Z") } }))).toBe(52);
  });

  it("serves a DeepSeek project's members by their own names", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "ai-connectors.yaml"), "phases: [{ name: build, kind: build, author: ds-pro }]\nagents:\n  ds-pro: { provider: deepseek }\n");
    const views = await accountUsage(dir);
    expect(views.find((v) => v.agent === "ds-pro")).toMatchObject({ name: "DeepSeek (ds-pro)", tool: "Claude Code on DeepSeek", billing: "api" });
  });

  it("has no Claude cost or Codex tokens on the office page, and asks for account usage when there's no run", () => {
    expect(OFFICE_PAGE).not.toContain("Claude cost");
    expect(OFFICE_PAGE).not.toContain("Codex tokens");
    expect(OFFICE_PAGE).toContain('id="plan-used"');
    expect(OFFICE_PAGE).toContain('id="cost-box" hidden');
    expect(OFFICE_PAGE).toContain('fetch("api/usage")');
  });
});
