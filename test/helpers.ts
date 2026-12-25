import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAdapter, StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import { loadRecipe, type Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { RunStore } from "../src/core/store.js";
import { startApp, type AppServerOptions } from "../src/desktop/server.js";
import type { AgentName, Part, ReviewReport, WorkReport } from "../src/core/schemas.js";
import type { LimitReading } from "../src/core/usage.js";

export function tempDir(prefix = "ai-connectors-test-"): string {
  // Windows' temp folder can come back in short form (C:\Users\RUNNER~1\...), while git
  // reports the long form, so tests use the long form too.
  return realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
}

/**
 * A port nothing listens on, for a program a test starts a moment later. It stays below 32768: from there up the system
 * hands ports out by itself, so another test could get the same one in between.
 */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    const free = await new Promise<boolean>((done) => {
      const s = createServer().once("error", () => done(false)).listen(port, "127.0.0.1", () => s.close(() => done(true)));
    });
    if (free) return port;
  }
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
  return { summary, findings, ticks: [], asks: [], lessons: [] };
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

/** The two folders of a CommunityOS-like project, each with its own packages and tests. */
export const COMMUNITY = { back: "Community-os-backend", front: "Community-os-frontend" };

/**
 * A git project laid out like CommunityOS: a backend tested by jest and a frontend tested by vitest, each in its own
 * folder with its own package.json and lock file, and a top package.json that lists packages but has no test script.
 * The runners are stand-ins (see installCommunity) that fail while the folder's result.txt says "fail".
 */
export function communityRepo(): string {
  const dir = tempGitRepo();
  const pkg = (at: string, body: object) => {
    mkdirSync(join(dir, at, "src"), { recursive: true });
    writeFileSync(join(dir, at, "package.json"), JSON.stringify(body, null, 2));
    writeFileSync(join(dir, at, "package-lock.json"), "{}");
    writeFileSync(join(dir, at, "src", "index.ts"), "export {};\n");
    writeFileSync(join(dir, at, "result.txt"), "pass\n");
  };
  pkg(COMMUNITY.back, { name: "community-os-backend", scripts: { build: "nest build", test: "jest" }, devDependencies: { jest: "^30.0.0" } });
  pkg(COMMUNITY.front, { name: "community-os-frontend", scripts: { build: "vite build", test: "vitest run" }, devDependencies: { vitest: "^4.0.0" } });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ license: "MIT", dependencies: { ms: "^2.1.3" } }));
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n/package-lock.json\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" });
  git("add", ".");
  git("commit", "-q", "-m", "community");
  return dir;
}

/** What npm would put in place: the folder's test runner, and the top folder's own package. */
export function installCommunity(dir: string, only: string[] = ["", COMMUNITY.back, COMMUNITY.front]): void {
  for (const at of only) {
    const modules = join(dir, at, "node_modules");
    const name = at === COMMUNITY.back ? "jest" : at === COMMUNITY.front ? "vitest" : "ms";
    mkdirSync(join(modules, name), { recursive: true });
    mkdirSync(join(modules, ".bin"), { recursive: true });
    writeFileSync(join(modules, name, "package.json"), JSON.stringify({ name }));
    writeFileSync(
      join(modules, name, "run.cjs"),
      `const said = require("fs").readFileSync("result.txt", "utf8").trim();\nconsole.log("${name}: " + said + " in " + process.cwd());\nprocess.exit(said === "fail" ? 1 : 0);\n`,
    );
    writeFileSync(join(modules, ".bin", name), `#!/bin/sh\nexec node "$(dirname "$0")/../${name}/run.cjs" "$@"\n`);
    chmodSync(join(modules, ".bin", name), 0o755);
    writeFileSync(join(modules, ".bin", `${name}.cmd`), `@node "%~dp0\\..\\${name}\\run.cjs" %*\r\n`);
  }
}

export const ticketForm = {
  title: "Restyle the login page",
  type: "change",
  priority: "normal",
  area: "Frontend",
  description: "The login page still has the old colors, so it should match the new homepage in every part.",
  acceptance: ["Same colors and buttons as the homepage"],
};

export type Call = "plan" | "build" | "review" | "answer";

/**
 * The app on a project, with a team that plans, builds and reviews by itself. `on` changes what a step does: throw
 * nothing, return an outcome to use it, or nothing for the usual answer. Every build writes its number to work.txt.
 */
export async function officeOn(dir: string, on: (call: Call, req: StepRequest, nth: number) => StepOutcome | void | Promise<StepOutcome | void> = () => undefined, change: (r: Recipe) => void = () => {}, more: Partial<AppServerOptions> = {}) {
  const calls: Call[] = [], prompts: string[] = [];
  const answer = async (req: StepRequest): Promise<StepOutcome> => {
    const props = (req.schema as { properties?: object }).properties ?? {};
    const call: Call = "findings" in props ? "review" : req.access === "write" ? "build" : req.prompt.includes("implementation plan") ? "plan" : "answer";
    calls.push(call);
    prompts.push(req.prompt);
    const nth = calls.filter((c) => c === call).length;
    const said = await on(call, req, nth);
    if (said) return said;
    if (call === "review") return ok(review());
    if (call === "build") writeFileSync(join(req.cwd, "work.txt"), `build ${nth}\n`);
    return ok(work({ summary: `Did ${call} ${nth}`, plan: call === "plan" ? `Plan ${nth}` : null, filesChanged: call === "build" ? ["work.txt"] : [] }));
  };
  const agent = (name: "claude" | "codex") => {
    const a = new FakeAgent(name);
    for (let i = 0; i < 60; i++) a.then(answer);
    return a;
  };
  const claude = agent("claude"), codex = agent("codex");
  const configDir = tempDir();
  const start = () => startApp({ configDir, key: "k", limitGraceMs: 0, adapters: () => ({ claude, codex }), ...more });
  const app = await start();
  await initCommand(dir, { classic: true }, () => {});
  const recipe = await loadRecipe(dir);
  change(recipe);
  writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
  git("add", "-A");
  git("commit", "-q", "-m", "Set up ai-connectors");
  const { id } = await app.engine.addProject(dir);
  const ticket = async (n = 1) => (await app.engine.tickets(id)).tickets.find((t) => t.id === `T-${n}`)!;
  return { app, start, configDir, id, engine: app.engine, calls, prompts, git, ticket, runs: () => new RunStore(dir).list() };
}
