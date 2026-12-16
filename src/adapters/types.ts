import type { AgentName } from "../core/schemas.js";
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
  /** Shell commands a write step may run without asking (Claude only). */
  allowedCommands?: string[];
  /** Model for this desk; falls back to the agent's settings. */
  model?: string | null | undefined;
  /** Ends the CLI (and everything it started) when the person stops the run. */
  signal?: AbortSignal | undefined;
}

/** Plan-limit reading the CLI reported during the step, if any. */
interface WithLimits {
  limits?: LimitReading | undefined;
}

export type StepOutcome =
  | ({
      kind: "ok";
      sessionId?: string | undefined;
      output: unknown;
      costUsd?: number | undefined;
      tokens?: number | undefined;
      /** Built-in subagents the step started, where the CLI's output shows them. */
      subagents?: number | undefined;
    } & WithLimits)
  | ({ kind: "limit"; message: string; sessionId?: string | undefined } & WithLimits)
  | ({ kind: "error"; message: string; sessionId?: string | undefined } & WithLimits);

export interface AgentCheck {
  ok: boolean;
  version?: string;
  message?: string;
}

export interface AgentAdapter {
  readonly name: AgentName;
  run(req: StepRequest): Promise<StepOutcome>;
  check(): Promise<AgentCheck>;
}

const LIMIT_PATTERNS = [
  /usage limit/i,
  /rate limit/i,
  /limit (?:has been )?(?:reached|exceeded|hit)/i,
  /quota (?:exceeded|reached)/i,
  /too many requests/i,
  /out of (?:credits|usage)/i,
  /hit your limit/i,
];

/** Best-effort check for a usage-limit message from either CLI. */
export function looksLikeLimit(text: string | undefined | null): boolean {
  if (!text) return false;
  return LIMIT_PATTERNS.some((p) => p.test(text));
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
