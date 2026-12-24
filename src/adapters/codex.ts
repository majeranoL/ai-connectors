import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { checkSignIn, type SignIn } from "../core/connect.js";
import type { AgentSettings } from "../core/recipe.js";
import { addUse, noUse, totalOf, weigh, type TokenUse } from "../core/tokens.js";
import { epochToIso, type LimitReading, type LimitWindow } from "../core/usage.js";
import { execFileCapture, type Exec } from "./process.js";
import { resolveEffort, resolveModel } from "../core/models.js";
import {
  extractJson,
  looksLikeLimit,
  FULL_AGENT,
  type AgentAdapter,
  type AgentCheck,
  type StepOutcome,
  type StepRequest,
} from "./types.js";

export interface CodexAdapterOptions {
  command?: string;
  settings?: Partial<AgentSettings>;
  exec?: Exec;
  /** Where Codex keeps its session logs. Defaults to $CODEX_HOME/sessions or ~/.codex/sessions. */
  sessionsDir?: string;
}

export function defaultCodexSessionsDir(): string {
  return join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");
}

/**
 * Drives the installed Codex CLI non-interactively:
 * `codex exec --json --output-schema <file> --sandbox <mode> -C <dir> [resume <id>] -`,
 * where `-` tells Codex to read the prompt from standard input.
 * Read-only steps use the read-only sandbox; write steps use workspace-write.
 * It never reads or stores login tokens; the CLI signs in the way it normally does.
 * After each step it reads only the rate-limit numbers from that session's own log,
 * because `codex exec --json` doesn't print them.
 */
export class CodexAdapter implements AgentAdapter {
  readonly name = "codex" as const;
  readonly type = "codex" as const;
  readonly label = "Codex";
  readonly capabilities = FULL_AGENT;
  private readonly command: string;
  private readonly exec: Exec;
  private readonly settings: Partial<AgentSettings>;
  private readonly sessionsDir: string;

  constructor(opts: CodexAdapterOptions = {}) {
    this.command = opts.command ?? process.env.AI_CONNECTORS_CODEX_BIN ?? "codex";
    this.exec = opts.exec ?? execFileCapture;
    this.settings = opts.settings ?? {};
    this.sessionsDir = opts.sessionsDir ?? defaultCodexSessionsDir();
  }

  /** roles: the settings file of each subagent, by its name. */
  buildArgs(req: StepRequest, schemaFile: string, roles: Record<string, string> = {}): string[] {
    const args = [
      "exec",
      "--json",
      "--output-schema",
      schemaFile,
      "--sandbox",
      req.access === "write" ? "workspace-write" : "read-only",
      "-C",
      req.cwd,
      "--skip-git-repo-check",
    ];
    const model = resolveModel("codex", req.model ?? this.settings.model);
    if (model) args.push("--model", model);
    // Codex reads its effort from config; -c sets it for this run only.
    const effort = resolveEffort(req.model ?? this.settings.model);
    if (effort) args.push("-c", `model_reasoning_effort=${effort}`);
    // Codex turns its own subagents on by default; `agents.enabled` is the documented switch.
    const crew = Object.entries(roles);
    // A PM with nobody to call works alone, whatever Codex would do by itself.
    if (this.settings.subagents === false || (req.agents && !crew.length)) args.push("-c", "agents.enabled=false");
    else if (crew.length) {
      args.push("-c", "agents.enabled=true", "-c", `agents.max_concurrent_threads_per_session=${crew.length}`);
      for (const [id, file] of crew) args.push("-c", `agents.${id}.description=${JSON.stringify(req.agents![id]!.description)}`, "-c", `agents.${id}.config_file=${JSON.stringify(file)}`);
    }
    if (req.web !== undefined) args.push("-c", `web_search=${JSON.stringify(req.web ? "live" : "disabled")}`);
    args.push(...(this.settings.extraArgs ?? []));
    // Options go before `resume` so they apply to the resumed session too.
    if (req.sessionId) args.push("resume", req.sessionId);
    // "-" reads the prompt from standard input (see run), so a long one fits on Windows too.
    args.push("-");
    return args;
  }

  async run(req: StepRequest): Promise<StepOutcome> {
    const dir = await mkdtemp(join(tmpdir(), "ai-connectors-codex-"));
    const schemaFile = join(dir, "schema.json");
    try {
      await writeFile(schemaFile, JSON.stringify(req.schema));
      const roles: Record<string, string> = {};
      for (const [id, a] of Object.entries(req.agents ?? {})) {
        const spec = a.model === "inherit" ? null : a.model;
        const [model, effort] = [resolveModel("codex", spec), resolveEffort(spec)];
        roles[id] = join(dir, `${id}.toml`);
        // JSON's quoted text is TOML's too.
        await writeFile(roles[id], [`developer_instructions = ${JSON.stringify(a.prompt)}`, ...(model ? [`model = ${JSON.stringify(model)}`] : []), ...(effort ? [`model_reasoning_effort = ${JSON.stringify(effort)}`] : [])].join("\n") + "\n");
      }
      const res = await this.exec(this.command, this.buildArgs(req, schemaFile, roles), {
        cwd: req.cwd,
        input: req.prompt,
        timeoutMs: (this.settings.timeoutMinutes ?? 30) * 60_000,
        ...(req.signal ? { signal: req.signal } : {}),
        ...(req.onLine ? { onLine: req.onLine } : {}),
      });
      if (res.spawnError) {
        return { kind: "error", message: `Could not start "${this.command}": ${res.spawnError}. Is the Codex CLI installed?` };
      }
    if (res.timedOut) return { kind: "error", message: "Codex took too long and was stopped." };
      const outcome = parseCodexOutput(res.stdout, res.stderr, res.code);
      if (!outcome.limits && outcome.sessionId) {
        const limits = await readCodexSessionLimits(this.sessionsDir, outcome.sessionId).catch(() => undefined);
        if (limits) outcome.limits = limits;
      }
      // Stopped halfway, the session can still be picked up, so what it read and did isn't paid for again.
      if (res.aborted && outcome.kind !== "ok") return { kind: "error", message: "Stopped.", sessionId: outcome.sessionId, limits: outcome.limits };
      return outcome;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  get program(): string {
    return this.command;
  }

  signIn(): Promise<SignIn> {
    return checkSignIn("codex", this.command, this.exec);
  }

  async check(): Promise<AgentCheck> {
    const res = await this.exec(this.command, ["--version"], { cwd: process.cwd(), timeoutMs: 15_000 });
    if (res.spawnError || res.code !== 0) {
      return { ok: false, message: res.spawnError ?? (res.stderr.trim() || `exited with ${res.code}`) };
    }
    return { ok: true, version: res.stdout.trim() };
  }
}

interface CodexWindow {
  used_percent?: number;
  window_minutes?: number;
  resets_at?: number;
  resets_in_seconds?: number;
}

interface CodexRateLimits {
  primary?: CodexWindow | null;
  secondary?: CodexWindow | null;
  /** The account's plan, in newer Codex versions: plus, pro, team, business, enterprise, edu, free, or api for an API key. */
  plan_type?: string | null;
}

const PLAN_NAMES: Record<string, string> = {
  free: "ChatGPT Free",
  go: "ChatGPT Go",
  plus: "ChatGPT Plus",
  pro: "ChatGPT Pro",
  team: "ChatGPT Business",
  business: "ChatGPT Business",
  enterprise: "ChatGPT Enterprise",
  edu: "ChatGPT Edu",
};

/** "plus" -> "ChatGPT Plus". An unknown plan keeps its own name; api isn't a plan. */
export function codexPlanName(planType: string | null | undefined): string | null {
  if (!planType || planType === "api") return null;
  const key = planType.toLowerCase();
  return PLAN_NAMES[key] ?? `ChatGPT ${key.charAt(0).toUpperCase()}${key.slice(1)}`;
}

interface CodexEvent {
  type?: string;
  timestamp?: string;
  rate_limits?: CodexRateLimits | null;
  payload?: { type?: string; rate_limits?: CodexRateLimits | null };
  thread_id?: string;
  item?: { type?: string; text?: string };
  usage?: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number; reasoning_output_tokens?: number };
  error?: { message?: string } | string;
  message?: string;
}

/** Codex counts cached tokens inside its input tokens. */
function codexUse(u: CodexEvent["usage"]): TokenUse {
  const read = u?.cached_input_tokens ?? 0;
  const input = u?.input_tokens ?? 0;
  const k = { fresh: Math.max(0, input - read), saved5m: 0, saved1h: 0, read, output: u?.output_tokens ?? 0 };
  return { ...k, weighted: weigh(k, null), turns: 1, start: input };
}

function errorText(ev: CodexEvent): string {
  if (typeof ev.error === "string") return ev.error;
  return ev.error?.message ?? ev.message ?? "Codex reported an error";
}

/** Codex answers a missing or refused sign-in with OpenAI's own 401. Say what to do about it. */
function withSignInHint(message: string): string {
  if (!/status 401|not logged in|please run `?codex login|(?:log|sign) in again/i.test(message)) return message;
  return "Codex isn't signed in on this computer. Connect it in the app, or run `codex login` in a terminal, then try again";
}

export function parseCodexOutput(stdout: string, stderr: string, code: number | null): StepOutcome {
  let sessionId: string | undefined;
  let lastMessage: string | undefined;
  let use = noUse();
  let failure: string | undefined;
  let limits: LimitReading | undefined;

  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let ev: CodexEvent;
    try {
      ev = JSON.parse(line) as CodexEvent;
    } catch {
      continue; // not an event line
    }
    limits = limitsFromEvent(ev) ?? limits;
    switch (ev.type) {
      case "thread.started":
        sessionId = ev.thread_id ?? sessionId;
        break;
      case "item.completed":
        if (ev.item?.type === "agent_message" && typeof ev.item.text === "string") lastMessage = ev.item.text;
        break;
      case "turn.completed":
        use = addUse(use, codexUse(ev.usage));
        break;
      case "turn.failed":
      case "error":
        failure = errorText(ev);
        break;
    }
  }

  if (failure || (code !== 0 && code !== null && lastMessage === undefined)) {
    const message = failure ?? (stderr.trim() || `Codex exited with code ${code}`);
    return looksLikeLimit(message) || looksLikeLimit(stderr)
      ? { kind: "limit", message, sessionId, limits }
      : { kind: "error", message: withSignInHint(message), sessionId, limits };
  }

  const output = lastMessage !== undefined ? extractJson(lastMessage) : undefined;
  if (output === undefined) {
    return { kind: "error", message: "Codex did not return a JSON answer.", sessionId, limits };
  }
  return { kind: "ok", output, sessionId, tokens: totalOf(use) || undefined, limits, ...(totalOf(use) ? { use, useOfSession: true } : {}) };
}

function toWindow(name: string, w: CodexWindow | null | undefined, eventMs: number): LimitWindow | null {
  if (!w || typeof w.used_percent !== "number" || !Number.isFinite(w.used_percent)) return null;
  let resetsAt = epochToIso(w.resets_at);
  if (!resetsAt && typeof w.resets_in_seconds === "number") {
    resetsAt = new Date(eventMs + w.resets_in_seconds * 1000).toISOString();
  }
  return {
    name,
    usedPercent: w.used_percent,
    resetsAt,
    windowMinutes: typeof w.window_minutes === "number" ? w.window_minutes : null,
  };
}

/** Rate limits from one Codex event, either printed by exec or written to its session log. */
export function limitsFromEvent(ev: CodexEvent, now = new Date()): LimitReading | undefined {
  const rl = ev.rate_limits ?? (ev.payload?.type === "token_count" ? ev.payload.rate_limits : undefined);
  if (!rl) return undefined;
  const at = ev.timestamp && !Number.isNaN(Date.parse(ev.timestamp)) ? new Date(ev.timestamp) : now;
  const planType = typeof rl.plan_type === "string" ? rl.plan_type.toLowerCase() : null;
  // An API key pays per token and has no plan limits, whatever windows come with it.
  if (planType === "api") return { at: at.toISOString(), windows: [], billing: "api" };
  const windows = [toWindow("primary", rl.primary, at.getTime()), toWindow("secondary", rl.secondary, at.getTime())].filter(
    (w): w is LimitWindow => w !== null,
  );
  const plan = codexPlanName(planType);
  if (!windows.length && !plan) return undefined;
  return { at: at.toISOString(), windows, billing: "plan", ...(plan ? { plan } : {}) };
}

/** Latest rate-limit reading in a Codex session log (rollout-*.jsonl). */
export function parseCodexSessionLog(text: string): LimitReading | undefined {
  let latest: LimitReading | undefined;
  for (const line of text.split("\n")) {
    if (!line.includes("rate_limits")) continue;
    try {
      latest = limitsFromEvent(JSON.parse(line) as CodexEvent) ?? latest;
    } catch {
      // skip a bad line
    }
  }
  return latest;
}

async function newestDirs(dir: string, take: number): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  return names.sort().reverse().slice(0, take).map((n) => join(dir, n));
}

/**
 * Find the session log for one Codex thread and read its rate limits.
 * Codex files sessions as sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl,
 * so only the newest few days are looked at.
 */
export async function readCodexSessionLimits(sessionsDir: string, threadId: string): Promise<LimitReading | undefined> {
  const days: string[] = [];
  for (const year of await newestDirs(sessionsDir, 2)) {
    for (const month of await newestDirs(year, 2)) days.push(...(await newestDirs(month, 3)));
  }
  days.sort().reverse();
  for (const day of days.slice(0, 4)) {
    const file = (await readdir(day)).find((f) => f.startsWith("rollout-") && f.endsWith(".jsonl") && f.includes(threadId));
    if (file) return parseCodexSessionLog(await readFile(join(day, file), "utf8"));
  }
  return undefined;
}
