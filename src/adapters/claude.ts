import type { AgentSettings } from "../core/recipe.js";
import { execFileCapture, type Exec } from "./process.js";
import {
  extractJson,
  looksLikeLimit,
  type AgentAdapter,
  type AgentCheck,
  type StepOutcome,
  type StepRequest,
} from "./types.js";

const READ_TOOLS = ["Read", "Grep", "Glob", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git status:*)", "Bash(git show:*)"];
const EDIT_TOOLS = ["Edit", "Write", "MultiEdit", "NotebookEdit"];

export interface ClaudeAdapterOptions {
  command?: string;
  settings?: Partial<AgentSettings>;
  exec?: Exec;
}

/**
 * Drives the installed Claude Code CLI in print mode:
 * `claude -p <prompt> --output-format json --json-schema <schema> [--resume <id>]`.
 * It never reads or stores login tokens; the CLI signs in the way it normally does.
 */
export class ClaudeAdapter implements AgentAdapter {
  readonly name = "claude" as const;
  private readonly command: string;
  private readonly exec: Exec;
  private readonly settings: Partial<AgentSettings>;

  constructor(opts: ClaudeAdapterOptions = {}) {
    this.command = opts.command ?? process.env.AI_CONNECTORS_CLAUDE_BIN ?? "claude";
    this.exec = opts.exec ?? execFileCapture;
    this.settings = opts.settings ?? {};
  }

  buildArgs(req: StepRequest): string[] {
    const args = ["-p", req.prompt, "--output-format", "json", "--json-schema", JSON.stringify(req.schema)];
    if (req.sessionId) args.push("--resume", req.sessionId);
    if (req.access === "read") {
      args.push("--allowedTools", ...READ_TOOLS, "--disallowedTools", ...EDIT_TOOLS);
    } else {
      const commands = (req.allowedCommands ?? []).map((c) => `Bash(${c}:*)`);
      args.push("--permission-mode", "acceptEdits", "--allowedTools", ...READ_TOOLS, ...EDIT_TOOLS, ...commands);
    }
    if (this.settings.model) args.push("--model", this.settings.model);
    args.push(...(this.settings.extraArgs ?? []));
    return args;
  }

  async run(req: StepRequest): Promise<StepOutcome> {
    const res = await this.exec(this.command, this.buildArgs(req), {
      cwd: req.cwd,
      timeoutMs: (this.settings.timeoutMinutes ?? 30) * 60_000,
    });
    if (res.spawnError) {
      return { kind: "error", message: `Could not start "${this.command}": ${res.spawnError}. Is Claude Code installed?` };
    }
    if (res.timedOut) return { kind: "error", message: "Claude Code took too long and was stopped." };
    return parseClaudeOutput(res.stdout, res.stderr, res.code);
  }

  async check(): Promise<AgentCheck> {
    const res = await this.exec(this.command, ["--version"], { cwd: process.cwd(), timeoutMs: 15_000 });
    if (res.spawnError || res.code !== 0) {
      return { ok: false, message: res.spawnError ?? (res.stderr.trim() || `exited with ${res.code}`) };
    }
    return { ok: true, version: res.stdout.trim() };
  }
}

interface ClaudeResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  session_id?: string;
  total_cost_usd?: number;
  structured_output?: unknown;
}

export function parseClaudeOutput(stdout: string, stderr: string, code: number | null): StepOutcome {
  let parsed: ClaudeResult | undefined;
  const text = stdout.trim();
  if (text) {
    // With --output-format json the CLI prints one result object; be lenient about extra lines.
    const lastLine = text.split("\n").filter((l) => l.trim()).pop() ?? "";
    for (const candidate of [text, lastLine]) {
      try {
        parsed = JSON.parse(candidate) as ClaudeResult;
        break;
      } catch {
        // try next
      }
    }
  }

  if (!parsed) {
    const message = stderr.trim() || text || `Claude Code exited with code ${code}`;
    return looksLikeLimit(message) ? { kind: "limit", message } : { kind: "error", message };
  }

  const sessionId = parsed.session_id;
  if (parsed.is_error || (parsed.subtype && parsed.subtype !== "success")) {
    const message = parsed.result || parsed.subtype || stderr.trim() || "Claude Code reported an error";
    return looksLikeLimit(message) || looksLikeLimit(stderr)
      ? { kind: "limit", message, sessionId }
      : { kind: "error", message, sessionId };
  }

  const output = parsed.structured_output ?? (parsed.result ? extractJson(parsed.result) : undefined);
  if (output === undefined) {
    return { kind: "error", message: "Claude Code did not return structured output.", sessionId };
  }
  return { kind: "ok", output, sessionId, costUsd: parsed.total_cost_usd };
}
