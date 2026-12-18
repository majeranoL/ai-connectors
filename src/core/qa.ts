import { spawn, execFile } from "node:child_process";
import { existsSync, readFileSync, lstatSync } from "node:fs";
import { appendFile, mkdir, symlink, readFile } from "node:fs/promises";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { promisify } from "node:util";
import type { Finding } from "./schemas.js";

const exec = promisify(execFile);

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
}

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
      env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1", ...env },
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
 * The test command for a folder when you haven't set one: package.json's test script, or the usual
 * command for Python, Rust, Go and Makefile projects. null when there's nothing to run.
 */
export function detectTestCommand(dir: string): string | null {
  const pkg = join(dir, "package.json");
  if (existsSync(pkg)) {
    try {
      const json = JSON.parse(readFileSync(pkg, "utf8")) as { scripts?: Record<string, string>; packageManager?: string };
      const script = json.scripts?.test;
      // npm init's placeholder only prints an error.
      if (script && !/no test specified/i.test(script)) {
        const pm = json.packageManager?.split("@")[0];
        if (pm === "pnpm" || existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm test";
        if (pm === "yarn" || existsSync(join(dir, "yarn.lock"))) return "yarn test";
        if (pm === "bun" || existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock"))) return "bun test";
        return "npm test";
      }
    } catch {
      // A broken package.json: fall through to the others.
    }
  }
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

/**
 * A run's branch is a fresh checkout without node_modules, so its tests can't run. Link it to your
 * project's node_modules (read-only use; nothing is installed) and keep the link out of git.
 */
export async function linkDependencies(worktreeDir: string, repoDir: string): Promise<boolean> {
  const theirs = join(repoDir, "node_modules");
  const ours = join(worktreeDir, "node_modules");
  if (!existsSync(theirs) || existsSync(ours) || isLink(ours)) return false;
  await symlink(theirs, ours, process.platform === "win32" ? "junction" : "dir");
  try {
    await exec("git", ["check-ignore", "-q", "node_modules"], { cwd: worktreeDir });
  } catch {
    // Not ignored as a link (a "node_modules/" rule only matches folders): add it to git's own exclude list.
    const { stdout } = await exec("git", ["rev-parse", "--git-common-dir"], { cwd: worktreeDir });
    const common = stdout.trim();
    const base = common.match(/^([A-Za-z]:)?[\\/]/) ? common : join(worktreeDir, common);
    const info = join(base, "info");
    await mkdir(info, { recursive: true });
    const exclude = join(info, "exclude");
    const now = existsSync(exclude) ? await readFile(exclude, "utf8") : "";
    if (!/^\/?node_modules\/?$/m.test(now)) await appendFile(exclude, `${now && !now.endsWith("\n") ? "\n" : ""}# added by ai-connectors for run branches\n/node_modules\n`);
  }
  return true;
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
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
