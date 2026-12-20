import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeAdapter, providerEnv } from "../src/adapters/claude.js";
import { costFromPrice, CustomApiAdapter } from "../src/adapters/custom-api.js";
import { makeAdapters } from "../src/adapters/registry.js";
import type { ExecOptions } from "../src/adapters/process.js";
import type { AgentAdapter, Capabilities, StepRequest } from "../src/adapters/types.js";
import { labelOf, toolName } from "../src/core/agents.js";
import { providerOffice } from "../src/core/presets.js";
import { resolveProvider, type Provider } from "../src/core/providers.js";
import { parseRecipe, recipeToYaml, RecipeError } from "../src/core/recipe.js";
import { route } from "../src/core/router.js";
import { Runner } from "../src/core/runner.js";
import { fallbackOrder } from "../src/core/solo.js";
import { FakeAgent, limit, ok, review, tempGitRepo, work } from "./helpers.js";

const schema = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] };
const req = (extra: Partial<StepRequest> = {}): StepRequest => ({ prompt: "Review the plan.", cwd: process.cwd(), access: "read", schema, ...extra });

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Record<string, unknown> | null;
}

/** A stand-in provider on this computer that answers with whatever the test hands it. */
async function fakeProvider(answer: (seen: Seen) => { status?: number; body: unknown; headers?: Record<string, string> }) {
  const seen: Seen[] = [];
  const server = createServer((rq: IncomingMessage, rs: ServerResponse) => {
    let raw = "";
    rq.on("data", (c) => (raw += c));
    rq.on("end", () => {
      const s: Seen = { method: rq.method ?? "", url: rq.url ?? "", headers: rq.headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null };
      seen.push(s);
      const a = answer(s);
      rs.writeHead(a.status ?? 200, { "Content-Type": "application/json", ...(a.headers ?? {}) });
      rs.end(typeof a.body === "string" ? a.body : JSON.stringify(a.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, seen };
}
const servers: Array<ReturnType<typeof createServer>> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

function provider(url: string, extra: Partial<Provider> = {}): Provider {
  return {
    id: "test",
    label: "TestAI",
    baseUrl: url,
    anthropicUrl: null,
    apiKeyEnv: "TEST_AI_KEY",
    authHeader: "bearer",
    headers: {},
    json: "schema",
    local: false,
    models: ["test-large"],
    note: null,
    ...extra,
  };
}
const chat = (content: string, usage = { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 }) => ({
  body: { choices: [{ message: { content }, finish_reason: "stop" }], usage },
});
const env = { TEST_AI_KEY: "sk-secret-123" };

describe("custom provider adapter (OpenAI-style API)", () => {
  it("sends the prompt, the key and the schema, and returns the answer, tokens and cost", async () => {
    const p = await fakeProvider(() => chat('{"summary":"Plan looks fine."}'));
    const a = new CustomApiAdapter({ id: "rev", provider: provider(p.url), env, settings: { price: { inputPerM: 0.5, outputPerM: 2 } } });
    const out = await a.run(req());
    expect(out).toMatchObject({ kind: "ok", output: { summary: "Plan looks fine." }, tokens: 1200 });
    expect(out.kind === "ok" && out.costUsd).toBeCloseTo((1000 * 0.5 + 200 * 2) / 1e6);
    const s = p.seen[0]!;
    expect(s.url).toBe("/chat/completions");
    expect(s.headers.authorization).toBe("Bearer sk-secret-123");
    expect(s.body!.model).toBe("test-large");
    expect(s.body!.response_format).toMatchObject({ type: "json_schema", json_schema: { schema } });
    expect(a.capabilities).toMatchObject({ readRepo: false, editFiles: false, runCommands: false, sessions: "none", billing: "metered" });
  });

  it("uses DeepSeek's JSON mode with the schema in the prompt", async () => {
    const p = await fakeProvider(() => chat('```json\n{"summary":"ok"}\n```'));
    const ds = { ...resolveProvider("deepseek")!, baseUrl: p.url };
    const a = new CustomApiAdapter({ id: "ds-flash", provider: ds, env: { DEEPSEEK_API_KEY: "k" }, settings: { model: "deepseek-flash" } });
    const out = await a.run(req());
    expect(out).toMatchObject({ kind: "ok", output: { summary: "ok" } });
    const body = p.seen[0]!.body!;
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.model).toBe("deepseek-flash");
    const user = (body.messages as Array<{ content: string }>)[1]!.content;
    expect(user).toContain("JSON Schema");
    expect(user).toContain('"summary"');
    expect(a.capabilities.schema).toBe("prompted");
  });

  it("hands a blank answer back as the wrong format, so the runner asks once more", async () => {
    const p = await fakeProvider(() => chat("   "));
    const out = await new CustomApiAdapter({ id: "rev", provider: provider(p.url), env }).run(req());
    expect(out).toMatchObject({ kind: "ok", output: null });
  });

  it("says to check the key on a 401, and never repeats the key", async () => {
    const p = await fakeProvider(() => ({ status: 401, body: { error: { message: "Invalid key sk-secret-123" } } }));
    const out = await new CustomApiAdapter({ id: "rev", provider: provider(p.url), env }).run(req());
    expect(out.kind).toBe("error");
    expect(out.kind !== "ok" && out.message).toContain("TEST_AI_KEY");
    expect(JSON.stringify(out)).not.toContain("sk-secret-123");
  });

  it("treats an empty balance or quota as a usage limit, and a busy 429 or a 5xx as worth another try", async () => {
    const busy = await fakeProvider(() => ({ status: 429, body: { error: { message: "Rate limit reached" } }, headers: { "Retry-After": "7" } }));
    const b = await new CustomApiAdapter({ id: "rev", provider: provider(busy.url), env }).run(req());
    expect(b.kind).toBe("error");
    expect(b.kind === "error" && b.transient).toBe(true);
    expect(b.kind === "error" && b.retryAfterMs).toBe(7000);
    const broke = await fakeProvider(() => ({ status: 402, body: { error: { message: "Insufficient Balance" } } }));
    expect((await new CustomApiAdapter({ id: "rev", provider: provider(broke.url), env }).run(req())).kind).toBe("limit");
    // Kimi says it's out of quota with a 429.
    const quota = await fakeProvider(() => ({ status: 429, body: { error: { message: "exceeded_current_quota_error: your account is suspended" } } }));
    expect((await new CustomApiAdapter({ id: "rev", provider: provider(quota.url), env }).run(req())).kind).toBe("limit");
    const down = await fakeProvider(() => ({ status: 503, body: "upstream unavailable" }));
    const d = await new CustomApiAdapter({ id: "rev", provider: provider(down.url), env }).run(req());
    expect(d.kind === "error" && d.transient).toBe(true);
    const nobody = await new CustomApiAdapter({ id: "rev", provider: provider("http://127.0.0.1:9"), env }).run(req());
    expect(nobody.kind === "error" && nobody.transient).toBe(true);
    const wrong = await fakeProvider(() => ({ status: 400, body: { error: { message: "bad model" } } }));
    const w = await new CustomApiAdapter({ id: "rev", provider: provider(wrong.url), env }).run(req());
    expect(w.kind === "error" && !w.transient).toBe(true);
  });

  it("asks for the key before calling, and refuses to edit files", async () => {
    const p = await fakeProvider(() => chat("{}"));
    const a = new CustomApiAdapter({ id: "rev", provider: provider(p.url), env: {} });
    const out = await a.run(req());
    expect(out.kind !== "ok" && out.message).toContain("TEST_AI_KEY");
    expect((await new CustomApiAdapter({ id: "rev", provider: provider(p.url), env }).run(req({ access: "write" }))).kind).toBe("error");
    expect(p.seen).toHaveLength(0);
  });

  it("checks the address and key by listing models, and Ollama needs no key and costs nothing", async () => {
    const p = await fakeProvider(() => ({ body: { data: [{ id: "llama" }] } }));
    const check = await new CustomApiAdapter({ id: "rev", provider: provider(p.url), env }).check();
    expect(check.ok).toBe(true);
    expect(p.seen[0]).toMatchObject({ method: "GET", url: "/models" });

    const local = await fakeProvider(() => chat('{"summary":"hi"}'));
    const ollama = { ...resolveProvider("ollama")!, baseUrl: local.url, local: true, models: ["qwen"] };
    const a = new CustomApiAdapter({ id: "local", provider: ollama, env: {} });
    expect(await a.run(req())).toMatchObject({ kind: "ok", costUsd: 0 });
    expect(local.seen[0]!.headers.authorization).toBeUndefined();
    expect(a.capabilities.billing).toBe("free");
  });

  it("prices cached input at the cached rate", () => {
    expect(costFromPrice({ inputPerM: 1, outputPerM: 4, cachedInputPerM: 0.1 }, 1_000_000, 0, 500_000)).toBeCloseTo(0.55);
    expect(costFromPrice(undefined, 10, 10)).toBeUndefined();
  });
});

describe("Claude Code on a provider", () => {
  const ds = resolveProvider("deepseek")!;

  it("points Claude Code at the provider and clears an Anthropic key", () => {
    const e = providerEnv(ds, "deepseek-v4-pro", { ANTHROPIC_API_KEY: "anthropic", DEEPSEEK_API_KEY: "ds-key", PATH: "/bin" }, 128000);
    expect(e.ANTHROPIC_API_KEY).toBeUndefined();
    expect(e).toMatchObject({
      ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic",
      ANTHROPIC_AUTH_TOKEN: "ds-key",
      ANTHROPIC_MODEL: "deepseek-v4-pro",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "deepseek-v4-pro",
      CLAUDE_CODE_SUBAGENT_MODEL: "deepseek-v4-pro",
      CLAUDE_CODE_AUTO_COMPACT_WINDOW: "128000",
      PATH: "/bin",
    });
  });

  it("runs the CLI with the provider's model and counts cost at the provider's price", async () => {
    let seen: { args: string[]; opts: ExecOptions } | null = null;
    const result = { type: "result", subtype: "success", session_id: "s1", total_cost_usd: 9, structured_output: { summary: "done" }, usage: { input_tokens: 2_000_000, output_tokens: 1_000_000 } };
    const limitEvent = { type: "rate_limit_event", rate_limit_info: { rateLimitType: "five_hour", utilization: 0.5 } };
    const exec = async (_c: string, args: string[], opts: ExecOptions) => {
      seen = { args, opts };
      return { code: 0, stdout: [JSON.stringify(limitEvent), JSON.stringify(result)].join("\n"), stderr: "", timedOut: false };
    };
    const a = new ClaudeAdapter({ id: "ds-pro", provider: ds, exec, env: { DEEPSEEK_API_KEY: "k" }, settings: { model: "deepseek-v4-pro:high", price: { inputPerM: 0.5, outputPerM: 1 } } });
    const out = await a.run(req());
    expect(out).toMatchObject({ kind: "ok", output: { summary: "done" } });
    expect(out.kind === "ok" && out.costUsd).toBeCloseTo(2);
    expect(out.kind === "ok" && out.limits).toBeUndefined();
    expect(seen!.args).toContain("deepseek-v4-pro");
    expect(seen!.args).not.toContain("--effort");
    expect(seen!.opts.env?.ANTHROPIC_BASE_URL).toBe("https://api.deepseek.com/anthropic");
    expect(a.capabilities).toMatchObject({ editFiles: true, billing: "metered" });
  });

  it("asks for the key before starting the CLI", async () => {
    let started = false;
    const exec = async () => {
      started = true;
      return { code: 0, stdout: "", stderr: "", timedOut: false };
    };
    const out = await new ClaudeAdapter({ id: "ds-pro", provider: ds, exec, env: {} }).run(req());
    expect(out.kind !== "ok" && out.message).toContain("DEEPSEEK_API_KEY");
    expect(started).toBe(false);
  });
});

const PHASES = "phases: [{ name: plan, kind: plan, author: claude, reviewer: codex }, { name: build, kind: build, author: codex, reviewer: claude }]";

describe("recipes with added agents", () => {
  it("runs an entry on a provider with an Anthropic address through Claude Code", () => {
    const r = parseRecipe(`${PHASES}\nagents:\n  ds-pro: { provider: deepseek, model: deepseek-v4-pro }\n  kimi-api: { provider: kimi, type: custom-api, model: kimi-k3.1-pro }\n`);
    const ads = makeAdapters(r);
    expect(ads["ds-pro"]!.type).toBe("claude");
    expect(ads["kimi-api"]!.type).toBe("custom-api");
    expect(ads.claude.type).toBe("claude");
    expect(ads.codex.type).toBe("codex");
    expect(labelOf("ds-pro")).toBe("DeepSeek (ds-pro)");
    expect(toolName("ds-pro")).toBe("Claude Code on DeepSeek");
    expect(toolName("kimi-api")).toBe("the Kimi API");
  });

  it("refuses jobs a text-only agent can't do", () => {
    const api = "agents:\n  rev: { provider: kimi, type: custom-api }\n";
    expect(() => parseRecipe(`phases: [{ name: build, kind: build, author: rev, reviewer: claude }]\n${api}`)).toThrow(/edit files|can't/i);
    expect(() => parseRecipe(`${PHASES}\nchat: { change: rev }\n${api}`)).toThrow(RecipeError);
    const team = `${PHASES}\n${api}team:\n  members:\n    - { name: Dev, agent: rev, roles: [code] }\n`;
    expect(() => parseRecipe(team)).toThrow(RecipeError);
    // Reviews and answers are fine.
    const ok = parseRecipe(`phases: [{ name: plan, kind: plan, author: claude, reviewer: rev }]\n${api}chat: { answer: rev }\n`);
    expect(ok.phases[0]!.reviewer).toBe("rev");
  });

  it("refuses unsafe providers and unknown agents", () => {
    expect(() => parseRecipe(`${PHASES}\nproviders:\n  mine: { baseUrl: "http://example.com/v1" }\nagents:\n  m: { provider: mine }\n`)).toThrow(/https/);
    expect(() => parseRecipe(`${PHASES}\nproviders:\n  mine: { baseUrl: "https://x.example/v1", headers: { Authorization: "Bearer k" } }\n`)).toThrow(/environment variable/);
    expect(() => parseRecipe(`${PHASES}\nagents:\n  codex: { provider: deepseek }\n`)).toThrow(RecipeError);
    expect(() => parseRecipe(`phases: [{ name: plan, kind: plan, author: ghost, reviewer: claude }]`)).toThrow(/ghost/);
  });

  it("hands work to usage.fallback in order, or else to every other agent", () => {
    const r = parseRecipe(`${PHASES}\nagents:\n  ds-pro: { provider: deepseek }\n  ds-flash: { provider: deepseek }\nusage: { fallback: [ds-flash, codex] }\nteam:\n  members:\n    - { name: A, cli: claude, roles: [plan, code] }\n    - { name: B, cli: codex, roles: [review] }\n    - { name: C, agent: ds-flash, roles: [review] }\n`);
    expect(fallbackOrder(r, "claude")).toEqual(["ds-flash", "codex"]);
    const plain = parseRecipe(PHASES);
    expect(fallbackOrder(plain, "claude")).toEqual(["codex"]);
  });
});

describe("chat routing with added agents", () => {
  const r = parseRecipe(`${PHASES}\nagents:\n  rev: { provider: kimi, type: custom-api }\n`);

  it("takes @id for any agent, and sends a change to an agent that can edit", () => {
    expect(route("@rev what does this do?", r)).toMatchObject({ kind: "question", agent: "rev" });
    const change = route("@rev fix the login bug", r);
    expect(change.kind).toBe("change");
    expect(change.agent).not.toBe("rev");
    expect(change.reason).toMatch(/can only answer/);
  });
});

describe("the one-provider office", () => {
  it("puts the whole software team on DeepSeek, strong model for building and fast for reviews", () => {
    const office = providerOffice("deepseek", []);
    expect(office.agents).toEqual({
      "ds-pro": { provider: "deepseek", model: "deepseek-v4-pro", label: "DeepSeek Pro" },
      "ds-flash": { provider: "deepseek", model: "deepseek-flash", label: "DeepSeek Flash" },
    });
    const by = Object.fromEntries(office.team.members.map((m) => [m.name, m.cli]));
    expect(by).toMatchObject({ PM: "ds-pro", Frontend: "ds-pro", Backend: "ds-pro", Designer: "ds-flash", QA: "ds-flash", DevOps: "ds-flash" });
    expect(office.fallback).toEqual(["ds-pro", "ds-flash"]);
  });

  it("saves as a recipe that loads again and uses no Claude or Codex plan", () => {
    const office = providerOffice("deepseek", []);
    const base = parseRecipe(PHASES);
    const yaml = recipeToYaml({
      ...base,
      agents: { ...base.agents, ...Object.fromEntries(Object.entries(office.agents).map(([id, a]) => [id, { ...base.agents.claude, ...a }])) },
      team: office.team,
      phases: base.phases.map((p) => ({ ...p, author: "ds-pro", reviewer: "ds-flash" })),
      only: "deepseek",
      usage: { ...base.usage, fallback: office.fallback },
    });
    expect(yaml).not.toMatch(/sk-|API_KEY:/);
    const again = parseRecipe(yaml);
    expect(again.chat.change).toBe("ds-pro");
    expect(again.team!.members.every((m) => m.cli.startsWith("ds-"))).toBe(true);
  });

  it("refuses a provider whose models can't edit files", () => {
    expect(() => providerOffice("mine", [], { mine: { baseUrl: "https://llm.example.com/v1" } })).toThrow(/Anthropic-style/);
  });
});

/** A stand-in for a provider's plain API: reads nothing itself. */
class TextOnlyAgent extends FakeAgent implements AgentAdapter {
  readonly type = "custom-api" as const;
  readonly capabilities: Capabilities = { readRepo: false, editFiles: false, runCommands: false, schema: "prompted", sessions: "none", subagents: false, billing: "metered" };
}

describe("runner with added agents", () => {
  it("gives a text-only reviewer the build's changes in its prompt, and no commands to run", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const rev = new TextOnlyAgent("rev");
    const codex = new FakeAgent("codex");
    claude.then((q) => {
      writeFileSync(join(q.cwd, "hello.txt"), "hello from the build\n");
      return ok(work({ summary: "Added hello.txt" }));
    });
    rev.then(ok(review([], "Change is correct.")));
    const recipe = parseRecipe("phases: [{ name: build, kind: build, author: claude, reviewer: rev }]\nagents:\n  rev: { provider: kimi, type: custom-api }\n");
    const state = await new Runner({ repoDir, adapters: { claude, codex, rev } }).start("Add a hello file", recipe);
    expect(state.status).toBe("done");
    expect(rev.calls[0]!.prompt).toContain("hello from the build");
    expect(rev.calls[0]!.prompt).toContain("can't open files");
    expect(rev.calls[0]!.allowedCommands ?? []).toEqual([]);
  });

  it("moves a step to the next agent in usage.fallback when one runs out", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const ds = new FakeAgent("ds-pro");
    claude.then(limit("You've hit your limit"));
    ds.then(ok(work({ plan: "1. Do it" })));
    codex.then(ok(review([])));
    const recipe = parseRecipe("phases: [{ name: plan, kind: plan, author: claude, reviewer: codex }]\nagents:\n  ds-pro: { provider: deepseek }\nusage: { fallback: [ds-pro, codex] }\n");
    const state = await new Runner({ repoDir, adapters: { claude, codex, "ds-pro": ds } }).start("Plan it", recipe);
    expect(ds.calls).toHaveLength(1);
    expect(state.baton.plan).toBe("1. Do it");
  });
});
