import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSignIn, type SignIn } from "../core/connect.js";
import type { AgentSettings } from "../core/recipe.js";
import type { AgentName } from "../core/schemas.js";
import { keyHint, providerKey, type Provider } from "../core/providers.js";
import { costFromPrice } from "./custom-api.js";
import { epochToIso, type LimitReading, type LimitWindow } from "../core/usage.js";
import { execFileCapture, type Exec } from "./process.js";
import { resolveEffort, resolveModel } from "../core/models.js";
import { BUILT_IN_SUBAGENTS } from "../core/pm.js";
import { TokenCounter, totalOf, type ApiUsage, type TokenUse } from "../core/tokens.js";
import {
  extractJson,
  looksLikeLimit,
  type AgentAdapter,
  type AgentCheck,
  type Capabilities,
  FULL_AGENT,
  type StepOutcome,
  type StepRequest,
} from "./types.js";

const READ_TOOLS = ["Read", "Grep", "Glob", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git status:*)", "Bash(git show:*)"];
const LIGHT_TOOLS = ["Read", "Grep", "Glob", "Bash"];
const PRACTICE_TOOLS = ["Read", "Grep", "Glob"];
const EDIT_TOOLS = ["Edit", "Write", "MultiEdit", "NotebookEdit"];
/** A skill can bring permissions of its own, like one that commits and pushes. Nothing leaves the ticket's branch without the person, so a denial goes before those. */
const NEVER_WITH_SKILLS = ["git push", "gh", "npm publish", "pnpm publish", "yarn publish"].map((c) => `Bash(${c}:*)`);
const SUBAGENT_TOOL = "Agent";
/** The instruction passed on the command line; the real prompt arrives on standard input. */
export const PIPED_INSTRUCTION = "Follow the instructions in the piped input above.";

export interface ClaudeAdapterOptions {
  command?: string;
  settings?: Partial<AgentSettings>;
  exec?: Exec;
  /** The agent's id. claude unless this is Claude Code on a provider, like ds-pro. */
  id?: AgentName;
  label?: string;
  /** Run Claude Code on this provider's Anthropic-style address and models instead of Claude's own. */
  provider?: Provider | null;
  env?: NodeJS.ProcessEnv;
}

/**
 * The environment that points Claude Code at a provider: its address, its key, and its model for every
 * tier, so Claude Code's own background calls and subagents use the provider too. ANTHROPIC_API_KEY is
 * cleared, so a key for Anthropic is never sent to the provider.
 */
export function providerEnv(provider: Provider, model: string | null, base: NodeJS.ProcessEnv, contextWindow?: number): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  delete env.ANTHROPIC_API_KEY;
  env.ANTHROPIC_BASE_URL = provider.anthropicUrl ?? "";
  const key = providerKey(provider, base);
  // Ollama takes any token; it only has to be set.
  env.ANTHROPIC_AUTH_TOKEN = key ?? (provider.local ? "ollama" : "");
  if (model) {
    env.ANTHROPIC_MODEL = model;
    for (const tier of ["OPUS", "SONNET", "HAIKU", "FABLE"]) env[`ANTHROPIC_DEFAULT_${tier}_MODEL`] = model;
    env.CLAUDE_CODE_SUBAGENT_MODEL = model;
  }
  if (contextWindow) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(contextWindow);
  return env;
}

/**
 * Drives the installed Claude Code CLI in print mode:
 * `claude -p <short instruction> --output-format stream-json --verbose --json-schema <schema> [--resume <id>]`,
 * with the full prompt piped on standard input.
 * Streaming output carries `rate_limit_event` messages, which is where Claude Code
 * reports how much of a claude.ai plan's limits are used.
 * It never reads or stores login tokens; the CLI signs in the way it normally does.
 */
export class ClaudeAdapter implements AgentAdapter {
  readonly name: AgentName;
  readonly type = "claude" as const;
  readonly label: string;
  readonly capabilities: Capabilities;
  private readonly command: string;
  private readonly exec: Exec;
  private readonly settings: Partial<AgentSettings>;
  private readonly provider: Provider | null;
  private readonly env: NodeJS.ProcessEnv;

  constructor(opts: ClaudeAdapterOptions = {}) {
    this.command = opts.command ?? process.env.AI_CONNECTORS_CLAUDE_BIN ?? "claude";
    this.exec = opts.exec ?? execFileCapture;
    this.settings = opts.settings ?? {};
    this.provider = opts.provider ?? null;
    this.env = opts.env ?? process.env;
    this.name = opts.id ?? "claude";
    this.label = opts.label ?? (this.provider ? this.provider.label : "Claude");
    this.capabilities = this.provider ? { ...FULL_AGENT, billing: this.provider.local ? "free" : "metered" } : FULL_AGENT;
  }

  /** The model Claude Code runs: as written for a provider, which names its own models. */
  private model(req: StepRequest): string | null {
    return resolveModel(this.name, req.model ?? this.settings.model) ?? this.provider?.models[0] ?? null;
  }

  /** mcpConfig: the file that names the tool servers. A key in it stays out of the command line, which other programs can read. */
  buildArgs(req: StepRequest, mcpConfig?: string): string[] {
    // The full prompt goes on standard input (see run), so a long one fits on Windows too.
    // Claude Code reads piped input together with this short instruction.
    const args = ["-p", PIPED_INSTRUCTION, "--output-format", "stream-json", "--verbose", "--json-schema", JSON.stringify(req.schema)];
    if (req.sessionId) args.push("--resume", req.sessionId);
    // Claude Code's own subagents run through the Agent tool (called Task before 2.1.63).
    const sub = this.settings.subagents;
    const allowSub = sub === true ? [SUBAGENT_TOOL] : [];
    const denySub = sub === false ? [SUBAGENT_TOOL] : [];
    if (req.practice) {
      // No tool here is allowed ahead, so a file outside the folder stays out of reach. The person's extra arguments are
      // left out as well: one of them could hand a tool back.
      args.push("--restricted", "--tools", [...PRACTICE_TOOLS, ...(req.access === "write" ? ["Edit", "Write"] : [])].join(","), "--strict-mcp-config", "--settings", '{"disableAllHooks":true}');
      args.push("--disable-slash-commands", "--no-session-persistence", "--permission-mode", req.access === "write" ? "acceptEdits" : "dontAsk");
    } else if (req.page) {
      args.push("--tools", "", "--strict-mcp-config", "--mcp-config", mcpConfig ?? "", "--allowedTools", "mcp__page");
    } else if (req.agents) {
      // PM mode: the crew's own subagents, each with its own model and tools, and none of Claude Code's built-in ones.
      const crew = Object.keys(req.agents);
      if (crew.length) args.push("--agents", JSON.stringify(req.agents));
      if (req.tools) args.push("--tools", req.tools.join(","));
      // Your ticked connected tools, and no others.
      if (req.light || req.mcp) args.push("--strict-mcp-config");
      if (mcpConfig) args.push("--mcp-config", mcpConfig);
      const commands = (req.allowedCommands ?? []).map((c) => `Bash(${c}:*)`);
      const allowed = [...READ_TOOLS, ...(req.access === "write" ? EDIT_TOOLS : []), ...(crew.length ? [SUBAGENT_TOOL] : []), ...(req.allow ?? []), ...commands];
      if (req.access === "write" || crew.length) args.push("--permission-mode", "acceptEdits");
      args.push("--allowedTools", ...allowed);
      const denied = [...BUILT_IN_SUBAGENTS.map((a) => `${SUBAGENT_TOOL}(${a})`), ...(req.access === "read" ? EDIT_TOOLS : []), ...(req.allow ? NEVER_WITH_SKILLS : [])];
      args.push("--disallowedTools", ...denied);
    } else {
      // A light start loads only the tools the step may use, and no MCP servers: each of them is in every session's first tokens.
      // Searching is allowed; a page opens only on the sites Claude Code trusts by itself.
      const search = req.web ? ["WebSearch"] : [];
      if (req.light) args.push("--tools", [...LIGHT_TOOLS, ...(req.web ? ["WebSearch", "WebFetch"] : []), ...(req.access === "write" ? EDIT_TOOLS : []), ...allowSub].join(","), "--strict-mcp-config");
      if (req.access === "read") {
        args.push("--allowedTools", ...READ_TOOLS, ...search, ...allowSub, "--disallowedTools", ...EDIT_TOOLS, ...denySub);
      } else {
        const commands = (req.allowedCommands ?? []).map((c) => `Bash(${c}:*)`);
        args.push("--permission-mode", "acceptEdits", "--allowedTools", ...READ_TOOLS, ...search, ...EDIT_TOOLS, ...commands, ...allowSub);
        if (denySub.length) args.push("--disallowedTools", ...denySub);
      }
    }
    const model = this.model(req);
    if (model) args.push("--model", model);
    const effort = this.provider ? null : resolveEffort(req.model ?? this.settings.model);
    if (effort) args.push("--effort", effort);
    if (!req.practice) args.push(...(this.settings.extraArgs ?? []));
    return args;
  }

  keyProblem(): string | null {
    if (!this.provider?.apiKeyEnv || providerKey(this.provider, this.env)) return null;
    return `${this.label} needs its key. ${keyHint(this.provider)}.`;
  }

  async run(req: StepRequest): Promise<StepOutcome> {
    const servers = req.page ? { page: { type: "http", url: req.page.url, headers: { Authorization: `Bearer ${req.page.key}` } } } : req.mcp;
    if (!servers || !Object.keys(servers).length) return this.call(req);
    const dir = await mkdtemp(join(tmpdir(), "ai-connectors-tools-"));
    try {
      const config = join(dir, "tools.json");
      await writeFile(config, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
      return await this.call(req, config);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async call(req: StepRequest, mcpConfig?: string): Promise<StepOutcome> {
    const p = this.provider;
    const missing = this.keyProblem();
    if (missing) return { kind: "error", message: missing };
    const { onLine, onLimits } = req;
    // Plan limits are Claude's own, so a provider's session says nothing about them.
    const watch = onLimits && !p ? (line: string) => (onLine?.(line), limitsIn(line, onLimits)) : onLine;
    const res = await this.exec(this.command, this.buildArgs(req, mcpConfig), {
      cwd: req.cwd,
      input: req.prompt,
      // Claude Code before 2.1.242 doesn't know this setting and keeps the hour.
      ...(p ? { env: providerEnv(p, this.model(req), this.env, this.settings.contextWindow) } : req.short || req.practice ? { env: { CLAUDE_CODE_PROMPT_CACHE_TTL: "5m", ...this.env, ...(req.practice ? { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } : {}) } } : {}),
      timeoutMs: (this.settings.timeoutMinutes ?? 30) * 60_000,
      ...(req.signal ? { signal: req.signal } : {}),
      ...(watch ? { onLine: watch } : {}),
    });
    if (res.spawnError) {
      return { kind: "error", message: `Could not start "${this.command}": ${res.spawnError}. Is Claude Code installed?` };
    }
    if (res.timedOut) return { kind: "error", message: "Claude Code took too long and was stopped." };
    const out = parseClaudeOutput(res.stdout, res.stderr, res.code, p ? { price: this.settings.price, local: p.local, label: this.label } : undefined);
    // Stopped halfway, the session can still be picked up, so what it read and did isn't paid for again.
    if (res.aborted && out.kind !== "ok") return { kind: "error", message: "Stopped.", sessionId: out.sessionId, limits: out.limits, use: out.use };
    return out;
  }

  get program(): string | undefined {
    return this.provider ? undefined : this.command;
  }

  signIn(): Promise<SignIn> {
    return checkSignIn("claude", this.command, this.exec);
  }

  async check(): Promise<AgentCheck> {
    const res = await this.exec(this.command, ["--version"], { cwd: process.cwd(), timeoutMs: 15_000 });
    if (res.spawnError || res.code !== 0) {
      return { ok: false, message: res.spawnError ?? (res.stderr.trim() || `exited with ${res.code}`) };
    }
    const p = this.provider;
    const missing = this.keyProblem();
    if (missing) return { ok: false, version: res.stdout.trim(), message: `Claude Code is installed, but ${missing}` };
    return { ok: true, version: p ? `${res.stdout.trim()} on ${p.label}` : res.stdout.trim() };
  }
}

interface ClaudeResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  /** Why it failed, when there is no result, like a session that is gone. */
  errors?: string[];
  session_id?: string;
  total_cost_usd?: number;
  structured_output?: unknown;
  usage?: ApiUsage;
  num_turns?: number;
}

interface RateLimitInfo {
  status?: string;
  resetsAt?: number;
  resets_at?: number;
  utilization?: number;
  rateLimitType?: string;
  rate_limit_type?: string;
  /** Newer versions put every window's share here, by name, and leave out the one at the top. */
  unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number; status?: string } | null>;
}

/** Claude Code gives a share as a fraction from 0 to 1. */
function shareOf(utilization: unknown): number | undefined {
  if (typeof utilization !== "number" || !Number.isFinite(utilization)) return undefined;
  return utilization <= 1.5 ? utilization * 100 : utilization;
}

interface ClaudeMessage extends ClaudeResult {
  rate_limit_info?: RateLimitInfo;
  /** On the init message: where the API key came from, or "none" for a claude.ai sign-in (or a cloud provider). */
  apiKeySource?: string;
  parent_tool_use_id?: string | null;
  message?: { id?: string; model?: string; usage?: ApiUsage; content?: Array<{ type?: string; name?: string }> };
}

/** Count the subagents Claude started: Agent (or the older Task) tool calls in the stream. */
export function countClaudeSubagents(messages: ClaudeMessage[]): number {
  let n = 0;
  for (const m of messages) {
    if (m.type !== "assistant" || !Array.isArray(m.message?.content)) continue;
    for (const c of m.message.content) if (c?.type === "tool_use" && (c.name === "Agent" || c.name === "Task")) n++;
  }
  return n;
}

/**
 * The init message's apiKeySource values that mean Claude Code pays per token with an API key:
 * ANTHROPIC_API_KEY, an apiKeyHelper command, or a key stored by a Claude Console login.
 * "none" means it signed in another way, usually a claude.ai plan.
 */
const API_KEY_SOURCES = new Set(["ANTHROPIC_API_KEY", "apiKeyHelper", "/login managed key"]);

/**
 * Fold Claude Code's rate_limit_event messages into one reading (newest value per window wins).
 * The init message says whether it runs on an API key, which has no plan limits; then the reading
 * says so, with no windows. With neither, there's nothing to read.
 */
export function readClaudeLimits(messages: ClaudeMessage[], at = new Date()): LimitReading | undefined {
  const windows = new Map<string, LimitWindow>();
  // Where each window stood at the call's first reading, so a step can show its own share of the plan.
  const first = new Map<string, number>();
  const put = (w: LimitWindow) => {
    if (!first.has(w.name)) first.set(w.name, w.usedPercent);
    const from = first.get(w.name)!;
    windows.set(w.name, from < w.usedPercent ? { ...w, from } : w);
  };
  let warning = false;
  let seen = false;
  let apiKey = false;
  for (const m of messages) {
    if (m.type === "system" && m.subtype === "init" && typeof m.apiKeySource === "string" && API_KEY_SOURCES.has(m.apiKeySource)) apiKey = true;
    if (m.type !== "rate_limit_event" || !m.rate_limit_info) continue;
    seen = true;
    const info = m.rate_limit_info;
    const name = info.rateLimitType ?? info.rate_limit_type ?? "plan";
    const resetsAt = epochToIso(info.resetsAt ?? info.resets_at);
    for (const [key, w] of Object.entries(info.unifiedWindows ?? {})) {
      const share = shareOf(w?.utilization);
      if (share !== undefined) put({ name: key, usedPercent: share, resetsAt: epochToIso(w?.resetsAt), windowMinutes: null });
    }
    const used = shareOf(info.utilization) ?? (info.status === "rejected" ? 100 : undefined);
    if (info.status === "allowed_warning" && used === undefined && !windows.has(name)) warning = true;
    if (used !== undefined) put({ name, usedPercent: used, resetsAt, windowMinutes: null });
  }
  if (seen) return { at: at.toISOString(), windows: [...windows.values()], billing: "plan", ...(warning ? { warning } : {}) };
  if (apiKey) return { at: at.toISOString(), windows: [], billing: "api" };
  return undefined;
}

/** Pass on the plan's limits when this line of the stream gives them. */
function limitsIn(line: string, tell: (reading: LimitReading) => void): void {
  if (!line.includes('"rate_limit_event"')) return;
  let m: ClaudeMessage;
  try {
    m = JSON.parse(line) as ClaudeMessage;
  } catch {
    return; // not a whole JSON line
  }
  const reading = readClaudeLimits([m]);
  if (reading) tell(reading);
}

/** What the call used, its subagents included, and the model that answered. Nothing where the CLI didn't say. */
function useOf(messages: ClaudeMessage[], result: ClaudeResult | undefined): { use: TokenUse | undefined; ran?: string } {
  const counter = new TokenCounter();
  for (const m of messages) counter.feed(m);
  const use = counter.total(result);
  return { use: totalOf(use) ? use : undefined, ...(counter.model ? { ran: counter.model } : {}) };
}

/** For Claude Code on a provider: its price, and its name for error messages. */
export interface ProviderParse {
  price?: { inputPerM: number; outputPerM: number; cachedInputPerM?: number | undefined } | undefined;
  local?: boolean;
  label?: string;
}

export function parseClaudeOutput(stdout: string, stderr: string, code: number | null, provider?: ProviderParse): StepOutcome {
  const text = stdout.trim();
  const messages: ClaudeMessage[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const m = JSON.parse(line) as unknown;
      if (m && typeof m === "object") messages.push(m as ClaudeMessage);
    } catch {
      // not a JSON line
    }
  }
  // stream-json ends with a "result" message; plain json prints only that object.
  let parsed: ClaudeResult | undefined = [...messages].reverse().find((m) => m.type === "result");
  if (!parsed && text) {
    try {
      parsed = JSON.parse(text) as ClaudeResult;
    } catch {
      parsed = messages[messages.length - 1];
    }
  }
  // Plan limits are Claude's own; on a provider, cost and budgets do that job.
  const limits = provider ? undefined : readClaudeLimits(messages);
  const { use, ran } = useOf(messages, parsed);
  const rejected = limits?.windows.some((w) => w.usedPercent >= 100) ?? false;

  if (!parsed) {
    const said = stderr.trim() || text || `Claude Code exited with code ${code}`;
    const message = provider ? said : withSignInHint(said);
    return looksLikeLimit(message) || rejected ? { kind: "limit", message, limits, use } : { kind: "error", message, limits, use };
  }

  const sessionId = parsed.session_id;
  if (parsed.is_error || (parsed.subtype && parsed.subtype !== "success")) {
    const raw = parsed.result || parsed.errors?.[0] || parsed.subtype || stderr.trim() || "Claude Code reported an error";
    const message = provider ? withProviderHint(raw, provider.label ?? "the provider") : withSignInHint(raw);
    return looksLikeLimit(message) || looksLikeLimit(stderr) || rejected
      ? { kind: "limit", message, sessionId, limits, use }
      : { kind: "error", message, sessionId, limits, use };
  }

  const output = parsed.structured_output ?? (parsed.result ? extractJson(parsed.result) : undefined);
  if (output === undefined) {
    return { kind: "error", message: "Claude Code did not return structured output.", sessionId, limits, use };
  }
  const subagents = countClaudeSubagents(messages);
  return {
    kind: "ok",
    output,
    sessionId,
    // Claude Code prices tokens at Anthropic's rates; a provider charges its own.
    costUsd: provider ? providerCost(parsed, provider) : parsed.total_cost_usd,
    ...(provider ? {} : { costOfSession: true }),
    tokens: use && totalOf(use),
    use,
    ...(ran ? { ran } : {}),
    limits,
    ...(subagents ? { subagents } : {}),
  };
}

function providerCost(r: ClaudeResult, p: ProviderParse): number | undefined {
  if (p.local) return 0;
  const u = r.usage;
  if (!u) return undefined;
  const cached = u.cache_read_input_tokens ?? 0;
  const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached;
  return costFromPrice(p.price, input, u.output_tokens ?? 0, cached);
}

/** A 401 from a provider means its key, not a Claude sign-in. */
export function withProviderHint(message: string, label: string): string {
  if (!/\b401\b|unauthori[sz]ed|invalid (?:api )?key|authentication/i.test(message)) return message;
  return `${message}. ${label} turned the key down: check the key in its environment variable.`;
}

/**
 * "Credit balance is too low" comes from Anthropic API billing, not from a Claude plan: Claude Code
 * is signed in with an API key or a Console account that has no credit. Say how to switch.
 */
export function withSignInHint(message: string): string {
  if (/please run \/login|oauth token (?:has )?(?:expired|been revoked)/i.test(message)) {
    return "Claude Code isn't signed in on this computer. Connect it in the app, or run `claude auth login` in a terminal, then try again";
  }
  if (!/credit balance is too low/i.test(message)) return message;
  return (
    `${message}. Claude Code is using an Anthropic API key or Console account, not your Claude plan. ` +
    "If ANTHROPIC_API_KEY is set, remove it, then run claude, type /login and choose your Claude account (Pro, Max, Team or Enterprise)"
  );
}
