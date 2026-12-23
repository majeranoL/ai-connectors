import { spawn, execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { packageManager, projectFolders, readPackage } from "./packages.js";
import type { Finding } from "./schemas.js";

/** Keep this much of a command's output: the end is where test runners print what failed. */
const KEEP_CHARS = 64_000;
/** What goes back to the builder: enough to see the failure, small enough to save tokens. */
const FOR_BUILDER_CHARS = 3_000;

export interface CommandResult {
  command: string;
  /** Exit code, or null if it was stopped or couldn't start. */
  code: number | null;
  passed: boolean;
  /** The command itself couldn't run (not installed, wrong name), so a builder can't fix it. */
  missing: boolean;
  timedOut: boolean;
  ms: number;
  /** The end of what it printed, stdout and stderr together. */
  output: string;
  /** Tests found in the project's folders: how each folder's went. */
  suites?: SuiteResult[];
}

/** A test command and the project folder it runs in: "" is the project itself. */
export interface TestSuite {
  dir: string;
  command: string;
}

export type SuiteResult = TestSuite & Pick<CommandResult, "code" | "passed" | "missing" | "timedOut" | "ms">;

/** What QA found on a run's branch. Kept on the run, shown on the Keep card. */
export interface QaResult {
  tests: (Omit<CommandResult, "output"> & { output: string; at: string }) | null;
  /** No test command was set or found. */
  noTests?: boolean;
  page: { url: string; ok: boolean; status: number | null; note: string; at: string } | null;
}

function tail(text: string, max: number): string {
  return text.length > max ? "…" + text.slice(text.length - max) : text;
}

/** Stop a command and everything it started. */
export function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => undefined);
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
}

/**
 * This app's environment without the package tools of whatever started it. Started with npm run, its own vitest is
 * on the path, and a project without its packages would run that one and fail, instead of saying it can't run.
 */
function ownPath(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, /^path$/i.test(k) ? v?.split(delimiter).filter((p) => !/node_modules[\\/]\.bin[\\/]?$/.test(p)).join(delimiter) : v]));
}

/**
 * Run a shell command you set (tests, deploy, start) in a folder and keep the end of its output.
 * CI=1 keeps test runners like Jest and Vitest from waiting in watch mode.
 */
export function runCommand(command: string, cwd: string, timeoutMs: number, env: Record<string, string> = {}): Promise<CommandResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let out = "";
    let timedOut = false;
    let done = false;
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== "win32",
      windowsHide: true,
      env: { ...ownPath(), CI: "1", FORCE_COLOR: "0", NO_COLOR: "1", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const add = (chunk: Buffer) => {
      out += chunk.toString("utf8");
      if (out.length > KEEP_CHARS * 2) out = out.slice(out.length - KEEP_CHARS);
    };
    child.stdout?.on("data", add);
    child.stderr?.on("data", add);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);
    const finish = (code: number | null, error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) out += `\n${error.message}`;
      // 127 is "command not found" in a POSIX shell. cmd.exe gives 9009 in some
      // cases and plain 1 in others, so its message is checked too.
      const missing =
        !!error ||
        code === 127 ||
        code === 9009 ||
        (process.platform === "win32" && code === 1 && /is not recognized as an internal or external command/i.test(out));
      resolve({
        command,
        code,
        passed: !timedOut && code === 0,
        missing,
        timedOut,
        ms: Date.now() - started,
        output: tail(stripAnsi(out).trimEnd(), KEEP_CHARS),
      });
    };
    child.on("error", (err) => finish(null, err));
    child.on("close", (code) => finish(code));
  });
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

/**
 * The tests a project has when you haven't set a command: the project's own, or each of its folders' (like
 * backend and frontend, each with its own package.json) when the top folder has none.
 */
export function detectSuites(root: string): TestSuite[] {
  const own = testCommandOf(root);
  if (own) return [{ dir: "", command: own }];
  const found: TestSuite[] = [];
  for (const dir of projectFolders(root).slice(1)) {
    // A folder inside one that has tests is part of those.
    if (found.some((s) => dir.startsWith(`${s.dir}/`))) continue;
    const command = testCommandOf(join(root, dir));
    if (command) found.push({ dir, command });
  }
  return found;
}

/** The suites as one command line you could run in the project's folder, for prompts and settings. null when there are none. */
export function suitesCommand(suites: readonly TestSuite[]): string | null {
  let at = "";
  const steps: string[] = [];
  for (const s of suites) {
    if (s.dir) {
      const to = (at ? "../".repeat(at.split("/").length) : "") + s.dir;
      steps.push(`cd ${/^[\w./-]+$/.test(to) ? to : `"${to}"`}`);
      at = s.dir;
    }
    steps.push(s.command);
  }
  return steps.join(" && ") || null;
}

/** The project's test command when you haven't set one, or null when there's nothing to run. */
export function detectTestCommand(dir: string): string | null {
  return suitesCommand(detectSuites(dir));
}

/** Run every suite, each in its own folder, and put the results together. A failure in one doesn't hide the others. */
export async function runSuites(suites: readonly TestSuite[], root: string, timeoutMs: number): Promise<CommandResult> {
  const results: CommandResult[] = [];
  for (const s of suites) results.push(await runCommand(s.command, join(root, s.dir), timeoutMs));
  if (results.length === 1 && !suites[0]!.dir) return results[0]!;
  const failed = results.filter((r) => !r.passed && !r.missing);
  const show = results.map((r, i) => ({ r, dir: suites[i]!.dir })).filter(({ r }) => (failed.length ? failed.includes(r) : !r.passed));
  return {
    command: suitesCommand(suites) ?? "",
    code: failed.length ? failed[0]!.code : (results.find((r) => !r.passed)?.code ?? 0),
    passed: results.every((r) => r.passed),
    missing: !failed.length && results.some((r) => r.missing),
    timedOut: failed.some((r) => r.timedOut),
    ms: results.reduce((n, r) => n + r.ms, 0),
    // The builder gets only the end of this, so with more than one failure each keeps a share of it.
    output: show.map(({ r, dir }) => `In ${dir}, ${r.command}:\n${tail(r.output, show.length > 1 ? Math.floor(FOR_BUILDER_CHARS / show.length) - 100 : KEEP_CHARS)}`).join("\n\n"),
    suites: results.map((r, i) => ({ dir: suites[i]!.dir, command: r.command, code: r.code, passed: r.passed, missing: r.missing, timedOut: r.timedOut, ms: r.ms })),
  };
}

/** How a test run went, in one line: each folder's command, and what came of it. */
export function testNote(res: CommandResult, timeoutMinutes: number): string {
  return (res.suites ?? [{ ...res, dir: "" }])
    .map((s) => {
      const what = `\`${s.command}\`${s.dir ? ` in ${s.dir}` : ""}`;
      if (s.missing) return `${what} couldn't run on this computer, so QA skipped ${s.dir ? "those" : "the"} tests.`;
      if (s.timedOut) return `${what} took longer than ${timeoutMinutes} minutes, so QA stopped it.`;
      return s.passed ? `${what} passed in ${formatMs(s.ms)}.` : `${what} failed (exit code ${s.code}).`;
    })
    .join(" ");
}

/** What to put on your checklist when tests couldn't run on this computer. */
export function testsToRun(qa: QaResult | null | undefined): string[] {
  const t = qa?.tests;
  return (t?.suites ?? (t ? [{ ...t, dir: "" }] : [])).filter((s) => s.missing).map((s) => `Run the tests: \`${s.command}\`${s.dir ? ` in ${s.dir}` : ""} couldn't run on this computer.`);
}

/** One folder's own test command: package.json's test script, or the usual command for Python, Rust, Go and Makefile projects. */
function testCommandOf(dir: string): string | null {
  const pkg = readPackage(dir);
  const script = pkg?.scripts?.test;
  // npm init's placeholder only prints an error.
  if (pkg && script && !/no test specified/i.test(script)) return `${packageManager(dir, pkg)} test`;
  if (existsSync(join(dir, "pytest.ini")) || existsSync(join(dir, "conftest.py")) || hasText(join(dir, "pyproject.toml"), "pytest")) return "python -m pytest -q";
  if (existsSync(join(dir, "manage.py"))) return "python manage.py test";
  if (existsSync(join(dir, "Cargo.toml"))) return "cargo test";
  if (existsSync(join(dir, "go.mod"))) return "go test ./...";
  if (/^test:/m.test(readSafe(join(dir, "Makefile")))) return "make test";
  return null;
}

function readSafe(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function hasText(path: string, text: string): boolean {
  return readSafe(path).includes(text);
}

/** Ask a local address once. Resolves with the status code, or null when nothing answers. */
export function probe(url: string, timeoutMs = 3000): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: number | null) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    try {
      const req = (url.startsWith("https:") ? httpsRequest : httpRequest)(url, { method: "GET", timeout: timeoutMs, rejectUnauthorized: false }, (res) => {
        res.resume();
        done(res.statusCode ?? null);
      });
      req.on("timeout", () => {
        req.destroy();
        done(null);
      });
      req.on("error", () => done(null));
      req.end();
    } catch {
      done(null);
    }
  });
}

/**
 * Start your app from the run's branch, wait for its page to answer, and stop it again.
 * Says plainly when something else is already answering there, so the check can't mix up the two.
 */
export async function checkPage(
  opts: { start: string; url: string; cwd: string; waitMs?: number },
): Promise<{ ok: boolean; status: number | null; note: string; output: string }> {
  const waitMs = opts.waitMs ?? 90_000;
  if ((await probe(opts.url, 1500)) !== null) {
    return {
      ok: true,
      status: null,
      note: `Something is already answering at ${opts.url}, so I couldn't check this run's version. Stop your own copy of the app to have QA open the page.`,
      output: "",
    };
  }
  let out = "";
  let exited: number | null | undefined;
  const child = spawn(opts.start, {
    cwd: opts.cwd,
    shell: true,
    detached: process.platform !== "win32",
    windowsHide: true,
    env: { ...process.env, CI: "1", BROWSER: "none", FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const add = (c: Buffer) => {
    out = tail(out + stripAnsi(c.toString("utf8")), 8000);
  };
  child.stdout?.on("data", add);
  child.stderr?.on("data", add);
  child.on("exit", (code) => (exited = code));
  child.on("error", (err) => {
    exited = null;
    out += `\n${err.message}`;
  });
  const started = Date.now();
  try {
    while (Date.now() - started < waitMs) {
      if (exited !== undefined) {
        return { ok: false, status: null, note: `\`${opts.start}\` stopped before ${opts.url} answered (exit code ${exited ?? "unknown"}).`, output: out.trim() };
      }
      const status = await probe(opts.url, 2000);
      if (status !== null) {
        const ok = status < 500;
        return {
          ok,
          status,
          note: ok ? `${opts.url} answered with ${status} after starting \`${opts.start}\`.` : `${opts.url} answered with an error (${status}).`,
          output: out.trim(),
        };
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return { ok: false, status: null, note: `${opts.url} didn't answer within ${Math.round(waitMs / 1000)} seconds of starting \`${opts.start}\`.`, output: out.trim() };
  } finally {
    killTree(child.pid);
  }
}

/** A failed check, as a blocking finding the builder fixes next. */
export function qaFinding(kind: "tests" | "page", note: string, output: string): Finding {
  const end = tail(output.trim(), FOR_BUILDER_CHARS);
  return {
    severity: "blocking",
    file: null,
    note: `${kind === "tests" ? "Tests failed" : "The app check failed"}: ${note}${end ? `\nLast lines of the output:\n${end}` : ""}`,
  };
}

export function formatMs(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
