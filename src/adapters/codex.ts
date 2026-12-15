import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

export interface CodexAdapterOptions {
  command?: string;
  settings?: Partial<AgentSettings>;
  exec?: Exec;
}

/**
 * Drives the installed Codex CLI non-interactively:
 * `codex exec --json --output-schema <file> --sandbox <mode> -C <dir> [resume <id>] <prompt>`.
 * Read-only steps use the read-only sandbox; write steps use workspace-write.
 * It never reads or stores login tokens; the CLI signs in the way it normally does.
 */
export class CodexAdapter implements AgentAdapter {
  readonly name = "codex" as const;
  private readonly command: string;
  private readonly exec: Exec;
  private readonly settings: Partial<AgentSettings>;

  constructor(opts: CodexAdapterOptions = {}) {
    this.command = opts.command ?? process.env.AI_CONNECTORS_CODEX_BIN ?? "codex";
    this.exec = opts.exec ?? execFileCapture;
    this.settings = opts.settings ?? {};
  }

  buildArgs(req: StepRequest, schemaFile: string): string[] {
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
    if (this.settings.model) args.push("--model", this.settings.model);
    args.push(...(this.settings.extraArgs ?? []));
    // Options go before `resume` so they apply to the resumed session too.
    if (req.sessionId) args.push("resume", req.sessionId);
    args.push(req.prompt);
    return args;
  }

  async run(req: StepRequest): Promise<StepOutcome> {
    const dir = await mkdtemp(join(tmpdir(), "ai-connectors-codex-"));
    const schemaFile = join(dir, "schema.json");
    try {
      await writeFile(schemaFile, JSON.stringify(req.schema));
      const res = await this.exec(this.command, this.buildArgs(req, schemaFile), {
        cwd: req.cwd,
        timeoutMs: (this.settings.timeoutMinutes ?? 30) * 60_000,
      });
      if (res.spawnError) {
        return { kind: "error", message: `Could not start "${this.command}": ${res.spawnError}. Is the Codex CLI installed?` };
      }
      if (res.timedOut) return { kind: "error", message: "Codex took too long and was stopped." };
      return parseCodexOutput(res.stdout, res.stderr, res.code);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async check(): Promise<AgentCheck> {
    const res = await this.exec(this.command, ["--version"], { cwd: process.cwd(), timeoutMs: 15_000 });
    if (res.spawnError || res.code !== 0) {
      return { ok: false, message: res.spawnError ?? (res.stderr.trim() || `exited with ${res.code}`) };
    }
    return { ok: true, version: res.stdout.trim() };
  }
}

interface CodexEvent {
  type?: string;
  thread_id?: string;
  item?: { type?: string; text?: string };
  usage?: { input_tokens?: number; output_tokens?: number; reasoning_output_tokens?: number };
  error?: { message?: string } | string;
  message?: string;
}

function errorText(ev: CodexEvent): string {
  if (typeof ev.error === "string") return ev.error;
  return ev.error?.message ?? ev.message ?? "Codex reported an error";
}

export function parseCodexOutput(stdout: string, stderr: string, code: number | null): StepOutcome {
  let sessionId: string | undefined;
  let lastMessage: string | undefined;
  let tokens = 0;
  let failure: string | undefined;

  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let ev: CodexEvent;
    try {
      ev = JSON.parse(line) as CodexEvent;
    } catch {
      continue; // not an event line
    }
    switch (ev.type) {
      case "thread.started":
        sessionId = ev.thread_id ?? sessionId;
        break;
      case "item.completed":
        if (ev.item?.type === "agent_message" && typeof ev.item.text === "string") lastMessage = ev.item.text;
        break;
      case "turn.completed":
        tokens += (ev.usage?.input_tokens ?? 0) + (ev.usage?.output_tokens ?? 0);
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
      ? { kind: "limit", message, sessionId }
      : { kind: "error", message, sessionId };
  }

  const output = lastMessage !== undefined ? extractJson(lastMessage) : undefined;
  if (output === undefined) {
    return { kind: "error", message: "Codex did not return a JSON answer.", sessionId };
  }
  return { kind: "ok", output, sessionId, tokens: tokens || undefined };
}
