import { execFile, spawn } from "node:child_process";
import { resolveCommand } from "./resolve.js";

export interface ExecOptions {
  cwd: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /**
   * Text to send on standard input, then close it. Prompts go this way rather than as an
   * argument, because Windows caps a whole command line at about 32,000 characters.
   */
  input?: string;
  /** Called for each complete line of stdout, for live progress. */
  onLine?: (line: string) => void;
  /** Ends the program and everything it started. */
  signal?: AbortSignal;
}

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Set when the signal ended it. */
  aborted?: boolean;
  /** Set when the program could not be started at all (for example, not installed). */
  spawnError?: string;
}

export type Exec = (command: string, args: string[], opts: ExecOptions) => Promise<ExecResult>;

/** Runs a program without a shell, so prompts are never interpreted by one. */
export const execFileCapture: Exec = (command, args, opts) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let pending = "";
    let timedOut = false;
    let settled = false;

    if (opts.signal?.aborted) {
      resolve({ code: null, stdout, stderr, timedOut, aborted: true });
      return;
    }
    const launch = resolveCommand(command, { env: opts.env });
    if (launch.error) {
      resolve({ code: null, stdout, stderr, timedOut, spawnError: launch.error });
      return;
    }
    const child = spawn(launch.command, [...launch.prefix, ...args], {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    if (opts.input !== undefined && child.stdin) {
      child.stdin.on("error", () => undefined); // the program may exit before reading it all
      child.stdin.end(opts.input, "utf8");
    }

    let aborted = false;
    const onAbort = () => {
      aborted = true;
      stopTree(child.pid, () => child.kill("SIGTERM"));
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    const finish = (result: ExecResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve(aborted ? { ...result, aborted: true } : result);
    };

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          stopTree(child.pid, () => child.kill("SIGTERM"));
          setTimeout(() => child.kill("SIGKILL"), 5000).unref();
        }, opts.timeoutMs)
      : undefined;

    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => {
      stdout += chunk;
      if (!opts.onLine) return;
      pending += chunk;
      let idx: number;
      while ((idx = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, idx);
        pending = pending.slice(idx + 1);
        if (line.trim()) opts.onLine(line);
      }
    });
    child.stderr!.setEncoding("utf8");
    child.stderr!.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (err) => {
      finish({ code: null, stdout, stderr, timedOut, spawnError: err.message });
    });
    child.on("close", (code) => {
      if (opts.onLine && pending.trim()) opts.onLine(pending);
      finish({ code, stdout, stderr, timedOut });
    });
  });

/**
 * Stop a program and everything it started. Killing the program alone leaves the programs it
 * started running, so on Windows ask taskkill to end the whole tree, and elsewhere end each one.
 */
function stopTree(pid: number | undefined, fallback: () => void): void {
  if (!pid) return fallback();
  if (process.platform !== "win32") {
    execFile("ps", ["-A", "-o", "pid=,ppid="], (_err, out) => {
      const rows = String(out ?? "").split("\n").map((l) => l.trim().split(/\s+/).map(Number));
      const tree = [pid];
      for (const p of tree) for (const [child, parent] of rows) if (parent === p && child && !tree.includes(child)) tree.push(child);
      fallback();
      for (const p of tree.slice(1)) {
        try {
          process.kill(p, "SIGTERM");
        } catch {
          // Already gone.
        }
      }
    });
    return;
  }
  execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, (err) => {
    if (err) fallback();
  });
}
