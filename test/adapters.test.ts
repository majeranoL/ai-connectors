import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClaudeAdapter, PIPED_INSTRUCTION, countClaudeSubagents, parseClaudeOutput, withSignInHint } from "../src/adapters/claude.js";
import { CodexAdapter, parseCodexOutput, parseCodexSessionLog, readCodexSessionLimits } from "../src/adapters/codex.js";
import { tempDir } from "./helpers.js";
import type { Exec } from "../src/adapters/process.js";
import { extractJson, looksLikeLimit, type StepRequest } from "../src/adapters/types.js";

// These samples follow the documented output formats of both CLIs.
// They are hand-written, not recorded from live runs.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const req = (over: Partial<StepRequest> = {}): StepRequest => ({
  prompt: "Do it",
  cwd: "/repo",
  access: "read",
  schema: { type: "object" },
  ...over,
});

function recordingExec(stdout: string, code = 0, stderr = ""): { exec: Exec; calls: Array<{ cmd: string; args: string[]; schema?: string; input?: string }> } {
  const calls: Array<{ cmd: string; args: string[]; schema?: string; input?: string }> = [];
  const exec: Exec = async (cmd, args, opts) => {
    const i = args.indexOf("--output-schema");
    const schemaPath = i >= 0 ? args[i + 1] : undefined;
    calls.push({ cmd, args, schema: schemaPath ? readFileSync(schemaPath, "utf8") : undefined, input: opts.input });
    return { code, stdout, stderr, timedOut: false };
  };
  return { exec, calls };
}

describe("Claude adapter", () => {
  it("runs read-only steps without edit tools and passes the schema and session", () => {
    const args = new ClaudeAdapter().buildArgs(req({ sessionId: "s-1" }));
    expect(args.slice(0, 6)).toEqual(["-p", PIPED_INSTRUCTION, "--output-format", "stream-json", "--verbose", "--json-schema"]);
    expect(args).not.toContain("Do it");
    expect(args).toContain("--resume");
    expect(args[args.indexOf("--resume") + 1]).toBe("s-1");
    expect(args).toContain("--disallowedTools");
    expect(args).not.toContain("--permission-mode");
  });

  it("lets write steps edit files and run only the test command", () => {
    const args = new ClaudeAdapter({ settings: { model: "opus", extraArgs: ["--verbose"] } }).buildArgs(
      req({ access: "write", allowedCommands: ["npm test"] }),
    );
    expect(args).toContain("acceptEdits");
    expect(args).toContain("Bash(npm test:*)");
    expect(args).not.toContain("Bash");
    expect(args.slice(-3)).toEqual(["--model", "opus", "--verbose"]);
  });

  it("starts a step light: only the built-in tools it needs, and no MCP servers", () => {
    const read = new ClaudeAdapter().buildArgs(req({ light: true }));
    expect(read).toContain("--strict-mcp-config");
    expect(read[read.indexOf("--tools") + 1]).toBe("Read,Grep,Glob,Bash");
    // What a step may do without asking is the same as before.
    expect(read.slice(read.indexOf("--allowedTools"))).toEqual(new ClaudeAdapter().buildArgs(req()).slice(new ClaudeAdapter().buildArgs(req()).indexOf("--allowedTools")));
    const write = new ClaudeAdapter({ settings: { subagents: true } }).buildArgs(req({ light: true, access: "write" }));
    expect(write[write.indexOf("--tools") + 1]).toBe("Read,Grep,Glob,Bash,Edit,Write,MultiEdit,NotebookEdit,Agent");
    expect(new ClaudeAdapter().buildArgs(req())).not.toContain("--tools");
  });

  it("keeps a short session's cache for five minutes, unless you chose how long yourself or it runs on a provider", async () => {
    const seen: Array<string | undefined> = [];
    const exec: Exec = async (_cmd, _args, opts) => {
      seen.push(opts.env?.CLAUDE_CODE_PROMPT_CACHE_TTL);
      return { code: 0, stdout: fixture("claude-success.json"), stderr: "", timedOut: false };
    };
    await new ClaudeAdapter({ exec, env: { PATH: "x" } }).run(req({ short: true }));
    await new ClaudeAdapter({ exec, env: { PATH: "x" } }).run(req());
    await new ClaudeAdapter({ exec, env: { CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" } }).run(req({ short: true }));
    expect(seen).toEqual(["5m", undefined, "1h"]);
  });

  it("reads structured output, session and cost", async () => {
    const { exec } = recordingExec(fixture("claude-success.json"));
    const out = await new ClaudeAdapter({ exec }).run(req());
    expect(out).toMatchObject({
      kind: "ok",
      sessionId: "7f3c2a10-5b1e-4c55-9f0e-2d7b8c1a9e44",
      costUsd: 0.0412,
      output: { summary: "Reviewed the plan.", findings: [] },
    });
  });

  it("reads plan usage from rate_limit_event lines, newest value per window", () => {
    const out = parseClaudeOutput(fixture("claude-stream.jsonl"), "", 0);
    expect(out.kind).toBe("ok");
    expect(out).toMatchObject({ sessionId: "7f3c2a10-5b1e-4c55-9f0e-2d7b8c1a9e44", costUsd: 0.0412, tokens: 10000 });
    const windows = out.limits!.windows;
    expect(windows.map((w) => [w.name, Math.round(w.usedPercent)])).toEqual([
      ["five_hour", 84],
      ["seven_day", 41],
    ]);
    expect(windows[0]!.resetsAt).toBe("2100-01-01T00:00:00.000Z");
  });

  it("counts tokens by kind, with each message once, subagents included and the session's own output from the result", () => {
    const asst = (id: string, model: string, usage: object, parent: string | null = null) => JSON.stringify({ type: "assistant", parent_tool_use_id: parent, message: { id, model, usage, content: [] } });
    const first = { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 9000, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 9000 } };
    const stdout = [
      asst("m1", "claude-sonnet-5-6", first),
      asst("m1", "claude-sonnet-5-6", first), // the same message, repeated for its next block
      asst("m2", "claude-sonnet-5-6", { input_tokens: 0, output_tokens: 1, cache_creation_input_tokens: 500, cache_read_input_tokens: 10_000 }),
      asst("s1", "claude-haiku-5-5", { input_tokens: 0, output_tokens: 40, cache_creation_input_tokens: 4000 }, "call-1"),
      JSON.stringify({ type: "result", subtype: "success", session_id: "s", total_cost_usd: 0.05, structured_output: {}, usage: { input_tokens: 10, output_tokens: 800, cache_creation_input_tokens: 9500, cache_read_input_tokens: 11_000 } }),
    ].join("\n");
    const out = parseClaudeOutput(stdout, "", 0);
    // Sonnet: 10 fresh, 9,500 saved for an hour (x2), 11,000 read again (x0.05), 800 written (x5). Haiku, a twentieth: 4,000 saved for five minutes (x1.25), 40 written.
    expect(out.use).toEqual({ fresh: 10, saved1h: 9500, saved5m: 4000, read: 11_000, output: 840, turns: 2, start: 10_010, weighted: 10 + 19_000 + 550 + 4000 + 0.05 * (5000 + 200) });
    expect(out).toMatchObject({ tokens: 25_350, costUsd: 0.05, costOfSession: true });
  });

  it("explains that a low credit balance means API billing, not the Claude plan", () => {
    const stdout = JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Credit balance is too low", session_id: "s" });
    const out = parseClaudeOutput(stdout, "", 1);
    expect(out.kind).toBe("error");
    if (out.kind === "error") {
      expect(out.message).toContain("Credit balance is too low. Claude Code is using an Anthropic API key");
      expect(out.message).toContain("/login");
    }
    expect(withSignInHint("Not signed in")).toBe("Not signed in");
  });

  it("treats a rejected rate limit event as a usage limit", () => {
    const stdout = [
      JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: 4102444800 } }),
      JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "Request failed", session_id: "s" }),
    ].join("\n");
    const out = parseClaudeOutput(stdout, "", 1);
    expect(out.kind).toBe("limit");
    expect(out.limits!.windows[0]!.usedPercent).toBe(100);
  });

  it("notes a warning with no number", () => {
    const stdout = [
      JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" } }),
      JSON.stringify({ type: "result", subtype: "success", result: "{}", session_id: "s", structured_output: {} }),
    ].join("\n");
    expect(parseClaudeOutput(stdout, "", 0).limits).toMatchObject({ windows: [], warning: true });
  });

  it("has no plan usage when the CLI reports none, as with an API key", () => {
    expect(parseClaudeOutput(fixture("claude-success.json"), "", 0).limits).toBeUndefined();
  });

  it("falls back to JSON in the result text", () => {
    const out = parseClaudeOutput(JSON.stringify({ type: "result", subtype: "success", result: 'Here:\n```json\n{"a":1}\n```', session_id: "s" }), "", 0);
    expect(out).toMatchObject({ kind: "ok", output: { a: 1 } });
  });

  it("reports a usage limit so the runner can swap", () => {
    const out = parseClaudeOutput(fixture("claude-limit.json"), "", 1);
    expect(out.kind).toBe("limit");
  });

  it("reports other errors as errors", () => {
    expect(parseClaudeOutput("", "Error: not logged in", 1)).toEqual({ kind: "error", message: "Error: not logged in" });
  });

  it("explains when the CLI isn't installed", async () => {
    const exec: Exec = async () => ({ code: null, stdout: "", stderr: "", timedOut: false, spawnError: "spawn claude ENOENT" });
    const out = await new ClaudeAdapter({ exec }).run(req());
    expect(out.kind).toBe("error");
    expect(out.kind === "error" && out.message).toContain("Is Claude Code installed?");
  });
});

describe("Codex adapter", () => {
  it("puts options before resume and writes the schema to a file", async () => {
    const { exec, calls } = recordingExec(fixture("codex-success.jsonl"));
    await new CodexAdapter({ exec, sessionsDir: tempDir() }).run(req({ access: "write", sessionId: "t-9", schema: { type: "object", title: "S" } }));
    const args = calls[0]!.args;
    expect(args[0]).toBe("exec");
    expect(args).toContain("--json");
    expect(args[args.indexOf("--sandbox") + 1]).toBe("workspace-write");
    expect(args[args.indexOf("-C") + 1]).toBe("/repo");
    expect(args.slice(-3)).toEqual(["resume", "t-9", "-"]);
    expect(calls[0]!.input).toBe("Do it");
    expect(args.indexOf("--sandbox")).toBeLessThan(args.indexOf("resume"));
    expect(JSON.parse(calls[0]!.schema!)).toEqual({ type: "object", title: "S" });
  });

  it("uses the read-only sandbox for read steps", () => {
    const args = new CodexAdapter().buildArgs(req(), "/tmp/s.json");
    expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
    expect(args).not.toContain("resume");
    expect(args.at(-1)).toBe("-");
  });

  it("reads the thread id, the last agent message and token use", () => {
    const out = parseCodexOutput(fixture("codex-success.jsonl"), "", 0);
    expect(out).toMatchObject({
      kind: "ok",
      sessionId: "0199a213-81c0-7800-8aa1-bbab2a035a53",
      tokens: 26000,
      output: { summary: "Built it.", plan: null, decisions: [], filesChanged: ["src/a.ts"], tests: { command: "npm test", passed: true }, openQuestions: [], next: "Review" },
    });
  });

  it("reports a usage limit from a failed turn", () => {
    expect(parseCodexOutput(fixture("codex-limit.jsonl"), "", 1)).toMatchObject({ kind: "limit", sessionId: "0199a213-0000-7000-8000-000000000001" });
  });

  it("reports a non-JSON answer as an error", () => {
    const stdout = [
      JSON.stringify({ type: "thread.started", thread_id: "t" }),
      JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "All done!" } }),
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }),
    ].join("\n");
    expect(parseCodexOutput(stdout, "", 0)).toMatchObject({ kind: "error", sessionId: "t" });
  });
});

describe("Codex usage", () => {
  it("takes the newest rate limits from a session log", () => {
    const reading = parseCodexSessionLog(fixture("codex-session.jsonl"))!;
    expect(reading.at).toBe("2026-12-15T10:01:00.000Z");
    expect(reading.windows).toEqual([
      { name: "primary", usedPercent: 47.5, resetsAt: "2026-12-15T12:01:00.000Z", windowMinutes: 300 },
      { name: "secondary", usedPercent: 9, resetsAt: "2100-01-08T00:00:00.000Z", windowMinutes: 10080 },
    ]);
  });

  it("finds the log for the step's thread and attaches its limits", async () => {
    const sessions = tempDir();
    const day = join(sessions, "2026", "12", "15");
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, "rollout-2026-12-15T09-00-00-someone-else.jsonl"), "");
    writeFileSync(join(day, "rollout-2026-12-15T10-00-00-0199a213-81c0-7800-8aa1-bbab2a035a53.jsonl"), fixture("codex-session.jsonl"));
    expect((await readCodexSessionLimits(sessions, "0199a213-81c0-7800-8aa1-bbab2a035a53"))?.windows[0]?.usedPercent).toBe(47.5);
    expect(await readCodexSessionLimits(sessions, "missing")).toBeUndefined();

    const { exec } = recordingExec(fixture("codex-success.jsonl"));
    const out = await new CodexAdapter({ exec, sessionsDir: sessions }).run(req());
    expect(out.kind).toBe("ok");
    expect(out.limits?.windows.map((w) => w.usedPercent)).toEqual([47.5, 9]);
  });

  it("works when Codex has no session folder at all", async () => {
    const { exec } = recordingExec(fixture("codex-success.jsonl"));
    const out = await new CodexAdapter({ exec, sessionsDir: join(tempDir(), "nope") }).run(req());
    expect(out.kind).toBe("ok");
    expect(out.limits).toBeUndefined();
  });
});

describe("helpers", () => {
  it("spots usage-limit messages and nothing else", () => {
    expect(looksLikeLimit("Claude AI usage limit reached|1734200000")).toBe(true);
    expect(looksLikeLimit("You've hit your session limit · resets 3pm")).toBe(true);
    expect(looksLikeLimit("You've hit your weekly limit")).toBe(true);
    expect(looksLikeLimit("429 Too Many Requests")).toBe(true);
    expect(looksLikeLimit("You've hit your limit · resets 5pm")).toBe(true);
    expect(looksLikeLimit("TypeError: cannot read properties of undefined")).toBe(false);
  });

  it("extracts JSON from fenced or surrounded text", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('text\n```json\n{"b":2}\n```')).toEqual({ b: 2 });
    expect(extractJson('Sure! {"c":3} hope that helps')).toEqual({ c: 3 });
    expect(extractJson("no json")).toBeUndefined();
  });
});

describe("built-in subagents", () => {
  it("lets Claude use its Agent tool when subagents is on, and blocks it when off", () => {
    const on = new ClaudeAdapter({ settings: { subagents: true } }).buildArgs(req());
    expect(on.slice(on.indexOf("--allowedTools"), on.indexOf("--disallowedTools"))).toContain("Agent");
    const off = new ClaudeAdapter({ settings: { subagents: false } }).buildArgs(req({ access: "write" }));
    expect(off.slice(off.indexOf("--disallowedTools"))).toContain("Agent");
    expect(off.slice(off.indexOf("--allowedTools"), off.indexOf("--disallowedTools"))).not.toContain("Agent");
    const unset = new ClaudeAdapter().buildArgs(req({ access: "write" }));
    expect(unset.join(" ")).not.toContain("Agent");
  });

  it("turns Codex subagents off only when asked", () => {
    const off = new CodexAdapter({ settings: { subagents: false } }).buildArgs(req(), "/tmp/s.json");
    expect(off.join(" ")).toContain("-c agents.enabled=false");
    expect(new CodexAdapter().buildArgs(req(), "/tmp/s.json").join(" ")).not.toContain("agents.enabled");
  });

  it("counts the subagents Claude started in a step", () => {
    const msg = (name: string) => ({ type: "assistant", message: { content: [{ type: "tool_use", name }] } });
    expect(countClaudeSubagents([msg("Agent"), msg("Task"), msg("Read"), { type: "result" }] as never)).toBe(2);
  });
});
