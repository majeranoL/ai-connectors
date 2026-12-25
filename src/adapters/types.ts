import type { AdapterType } from "../core/agents.js";
import type { SignIn } from "../core/connect.js";
import type { AgentName, PerAgent } from "../core/schemas.js";
import type { TokenUse } from "../core/tokens.js";
import type { LimitReading } from "../core/usage.js";

export type Access = "read" | "write";

export interface StepRequest {
  prompt: string;
  cwd: string;
  access: Access;
  /** JSON Schema the final answer must match. */
  schema: Record<string, unknown>;
  /** Session to continue, from an earlier step of the same agent. */
  sessionId?: string | undefined;
  /** Shell commands a write step may run without asking (agents that run commands).*/
  allowedCommands?: string[];
  /** Model for this desk; falls back to the agent's settings. */
  model?: string | null | undefined;
  /** Ends the CLI (and everything it started) when the person stops the run. */
  signal?: AbortSignal | undefined;
  /**
   * PM mode: the subagents this session may call, by name, as Claude Code's --agents takes
   * them. Codex gets each as an agent of its own settings, with the prompt and the model. Built-in subagents are turned off, so the PM's crew is its only team.
   */
  agents?: Record<string, { description: string; prompt: string; tools: string[]; model: string; skills?: string[] }> | undefined;
  /** Only these built-in tools are loaded (Claude Code's --tools), in place of the step's usual set. */
  tools?: string[] | undefined;
  /** Tools beyond the step's usual ones that it may use without asking, and the connected tools (MCP servers) it starts with (Claude Code only). */
  allow?: string[] | undefined;
  mcp?: Record<string, unknown> | undefined;
  /** Whether it may search the web. Codex has a switch for it; Claude Code gets the tools for it, and in PM mode `tools` and `allow` say so instead. Left out: as it's set up. */
  web?: boolean | undefined;
  /** Only the page tools of a browser test (Claude Code only): no files, no commands, and none of the person's own MCP servers. */
  page?: { url: string; key: string } | undefined;
  /** A practice run (Claude Code only): it reads, and edits where access allows, files in its own folder, and gets no way to run anything. */
  practice?: boolean | undefined;
  /** Start light: skip MCP servers, and load only the built-in tools the step needs. */
  light?: boolean | undefined;
  /** The work goes on without a long break, so a cache of five minutes will do: saving to it costs less than to the hour's. */
  short?: boolean | undefined;
  /** Each line of the CLI's output as it comes, for watching a session live. */
  onLine?: ((line: string) => void) | undefined;
  /** Each time the CLI says how much of the plan's limits is used, while it works. Claude Code only; the others say it at the end. */
  onLimits?: ((reading: LimitReading) => void) | undefined;
}

/** What the CLI reported during the step besides its answer: the plan's limits, and the tokens used by kind. */
interface WithLimits {
  limits?: LimitReading | undefined;
  use?: TokenUse | undefined;
  /** The full name of the model that answered, where the CLI says. */
  ran?: string | undefined;
}

export type StepOutcome =
  | ({
      kind: "ok";
      sessionId?: string | undefined;
      output: unknown;
      costUsd?: number | undefined;
      /** costUsd is the session's whole cost, earlier calls included, as Claude Code gives it since 2.1.277. */
      costOfSession?: boolean | undefined;
      /** use may be the session's whole count, earlier calls included, as Codex gives it when a session goes on. */
      useOfSession?: boolean | undefined;
      tokens?: number | undefined;
      /** Built-in subagents the step started, where the CLI's output shows them. */
      subagents?: number | undefined;
    } & WithLimits)
  | ({ kind: "limit"; message: string; sessionId?: string | undefined } & WithLimits)
  | ({
      kind: "error";
      message: string;
      sessionId?: string | undefined;
      /** A passing problem (the network, a busy server, a crash) that is worth one or two more tries. */
      transient?: boolean | undefined;
      /** How long the provider asked us to wait before the next try, when it said. */
      retryAfterMs?: number | undefined;
    } & WithLimits);

export interface AgentCheck {
  ok: boolean;
  version?: string;
  message?: string;
}

/**
 * What an agent can do, so the runner and the recipe check don't need to know which program it is.
 * Claude Code (on Claude's account or a provider's) and Codex can do everything; a provider's plain
 * API reads nothing itself and edits nothing, so the runner puts what it needs in the prompt.
 */
export interface Capabilities {
  /** Opens files itself. false: the runner puts the diff in the prompt. */
  readRepo: boolean;
  /** May take build and fix steps. */
  editFiles: boolean;
  /** May run the test command itself. */
  runCommands: boolean;
  /** native: the CLI or API enforces the JSON schema. prompted: the schema goes in the prompt, then the runner's check and one retry. */
  schema: "native" | "prompted";
  /** Can continue a session by id. */
  sessions: "by-id" | "none";
  subagents: boolean;
  /** plan: plan limits (Claude, Codex). metered: pay per token. free: on this computer. */
  billing: "plan" | "metered" | "free";
}

/** Claude Code and Codex on their own accounts: everything, with plan limits. */
export const FULL_AGENT: Capabilities = {
  readRepo: true,
  editFiles: true,
  runCommands: true,
  schema: "native",
  sessions: "by-id",
  subagents: true,
  billing: "plan",
};

export interface AgentAdapter {
  /** The agent's id: claude, codex, or one the person added, like ds-pro. */
  readonly name: AgentName;
  /** What runs it. Left out by stand-ins, which count as Claude Code. */
  readonly type?: AdapterType;
  /** Shown in prompts, the app and the office, like "DeepSeek". */
  readonly label?: string;
  readonly capabilities?: Capabilities;
  run(req: StepRequest): Promise<StepOutcome>;
  check(): Promise<AgentCheck>;
  /** What to tell the person when its provider's key is missing, or null. Costs nothing to ask. */
  keyProblem?(): string | null;
  /** The program that holds the sign-in, for Claude Code and Codex on your own account. Left out on a provider's key. */
  readonly program?: string;
  /** How that sign-in stands, from the program itself. */
  signIn?(): Promise<SignIn>;
}

/** An adapter's capabilities, or a full agent's for stand-ins that don't say. */
export function capabilitiesOf(adapter: AgentAdapter | undefined): Capabilities {
  return adapter?.capabilities ?? FULL_AGENT;
}

/** One adapter per agent id: Claude and Codex always, and any agent the recipe adds. */
export type Adapters = PerAgent<AgentAdapter>;

const LIMIT_PATTERNS = [
  /usage limit/i,
  /rate limit/i,
  /limit (?:has been )?(?:reached|exceeded|hit)/i,
  /quota (?:exceeded|reached)/i,
  /too many requests/i,
  /out of (?:credits|usage)/i,
  // "hit your limit", and with its kind in between: "session limit", "weekly limit".
  /hit your (?:[\w-]+ ){0,2}limit/i,
];

/** Best-effort check for a usage-limit message from a CLI or a provider. */
export function looksLikeLimit(text: string | undefined | null): boolean {
  if (!text) return false;
  return LIMIT_PATTERNS.some((p) => p.test(text));
}

const TRANSIENT_PATTERNS = [
  /\boverloaded\b/i,
  /\b(?:internal server error|bad gateway|service unavailable|gateway time-?out|temporarily unavailable)\b/i,
  /\b(?:api error|status|http|error)[:\s]*(?:500|502|503|504|520|522|524|529)\b/i,
  /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|ENETUNREACH|UND_ERR_\w+)\b/,
  /socket hang up|fetch failed|network (?:error|is unreachable)|connection (?:reset|closed|error|refused)|stream (?:ended|closed) unexpectedly|stream disconnected|error sending request/i,
];

/**
 * Best-effort check for a problem that tends to go away by itself: a dropped connection, a busy or
 * briefly broken server. These are worth another try before the run stops.
 */
export function looksTransient(text: string | undefined | null): boolean {
  if (!text) return false;
  return TRANSIENT_PATTERNS.some((p) => p.test(text));
}

/** A Retry-After header (seconds, or an HTTP date) in milliseconds, or undefined when it says nothing useful. */
export function retryAfterMs(header: string | null | undefined, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const secs = Number(header.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** Pull a JSON object out of an agent's final message (bare, or inside a ```json fence). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      // fall through
    }
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      // fall through
    }
  }
  return undefined;
}
