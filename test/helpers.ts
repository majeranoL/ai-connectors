import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAdapter, StepOutcome, StepRequest } from "../src/adapters/types.js";
import type { AgentName, Part, ReviewReport, WorkReport } from "../src/core/schemas.js";
import type { LimitReading } from "../src/core/usage.js";

export function tempDir(prefix = "ai-connectors-test-"): string {
  // Windows' temp folder can come back in short form (C:\Users\RUNNER~1\...), while git
  // reports the long form, so tests use the long form too.
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
}

export function tempGitRepo(): string {
  const dir = tempDir();
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "# demo\n");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  return dir;
}

export function work(partial: Partial<Omit<WorkReport, "parts">> & { parts?: Part[] | null } = {}): WorkReport {
  const { parts, ...rest } = partial;
  return {
    summary: "Did the work.",
    plan: null,
    decisions: [],
    filesChanged: [],
    tests: { command: null, passed: null },
    openQuestions: [],
    next: "Review it.",
    lessons: [],
    ...rest,
    parts: parts ? parts.map((p) => ({ owner: null, ...p })) : null,
  };
}

export function review(findings: ReviewReport["findings"] = [], summary = "Looks good."): ReviewReport {
  return { summary, findings, lessons: [] };
}

export const blocking = (note: string, file: string | null = null) => ({ severity: "blocking" as const, file, note });
export const minor = (note: string, file: string | null = null) => ({ severity: "minor" as const, file, note });

type Responder = (req: StepRequest, call: number) => StepOutcome | Promise<StepOutcome>;

/** A scripted stand-in for one CLI. Each call takes the next scripted answer. */
export class FakeAgent implements AgentAdapter {
  calls: StepRequest[] = [];
  private script: Responder[] = [];

  constructor(readonly name: AgentName) {}

  then(...responses: Array<Responder | StepOutcome>): this {
    for (const r of responses) this.script.push(typeof r === "function" ? r : () => r);
    return this;
  }

  async run(req: StepRequest): Promise<StepOutcome> {
    this.calls.push(req);
    const next = this.script.shift();
    if (!next) throw new Error(`${this.name} was called more times than scripted (call ${this.calls.length})`);
    return next(req, this.calls.length);
  }

  async check() {
    return { ok: true, version: `fake-${this.name} 1.0` };
  }
}

export const ok = (
  output: unknown,
  extra: { sessionId?: string; costUsd?: number; tokens?: number; limits?: LimitReading } = {},
): StepOutcome => ({
  kind: "ok",
  output,
  sessionId: extra.sessionId,
  costUsd: extra.costUsd,
  tokens: extra.tokens,
  limits: extra.limits,
});

/** A plan-limit reading with one window at the given percentage, resetting in an hour. */
export const planAt = (usedPercent: number, name = "five_hour"): LimitReading => ({
  at: new Date().toISOString(),
  windows: [{ name, usedPercent, resetsAt: new Date(Date.now() + 3_600_000).toISOString(), windowMinutes: 300 }],
});

export const limit = (message = "You've hit your usage limit"): StepOutcome => ({ kind: "limit", message });
