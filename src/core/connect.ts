// Connecting Claude Code and Codex from the app: their own status, their own sign-in and their own installer.
// The app starts those programs unchanged and never sees a sign-in: what one prints can hold a link or a code,
// so it's thrown away, and a code from the browser goes into the program's own window, never into the app.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Exec, ExecResult } from "../adapters/process.js";
import { resolveCommand } from "../adapters/resolve.js";
import { redact } from "./applog.js";
import { installSteps } from "./tools.js";

export const CONNECTABLE = ["claude", "codex"] as const;
export type Connectable = (typeof CONNECTABLE)[number];
/** GitHub's own tool signs in and installs the same way, though no AI runs on it. */
export type Program = Connectable | "github";

export interface SignIn {
  /** ended: it ran out, or a ticket was refused because of it. unknown: the program is too old, or didn't answer. */
  state: "in" | "out" | "ended" | "unknown";
  /** Your plan, or an API key that's paid per use. Null when the program doesn't say. */
  pays: "plan" | "key" | null;
  /** Which Claude plan, when Claude Code says. It can keep showing the old one for a while after an upgrade. */
  plan: ClaudePlan | null;
  /** When it ends at the latest, if the program knows. */
  ends: string | null;
  /** ANTHROPIC_API_KEY is set, which Claude Code uses before any sign-in. */
  envKey: boolean;
}

const CLAUDE_PLANS = ["free", "pro", "max", "team", "enterprise"] as const;
export type ClaudePlan = (typeof CLAUDE_PLANS)[number];

export type Way = "plan" | "key" | "company" | "own";
const WAYS: Record<Program, Partial<Record<Way, string[]>>> = {
  claude: { plan: ["auth", "login"], key: ["auth", "login", "--console"], company: ["auth", "login", "--sso"] },
  // Codex asks for an API key or a code from another device on its own first screen.
  codex: { plan: ["login"], own: [] },
  // It shows a code to type on GitHub, so it only works in a window of its own.
  github: { own: ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"] },
};
const STATUS: Record<Program, string[]> = { claude: ["auth", "status"], codex: ["login", "status"], github: ["auth", "status", "--hostname", "github.com"] };

/** What a status says, and only that: the email and the piece of an API key they also print go no further. */
export function readSignIn(ai: Program, r: ExecResult, now = new Date()): SignIn {
  const as = (state: SignIn["state"], more: Partial<SignIn> = {}): SignIn => ({ state, pays: null, plan: null, ends: null, envKey: false, ...more });
  if (r.spawnError || r.timedOut) return as("unknown");
  // What it prints can hold a piece of the token, so only its answer counts.
  if (ai === "github") return as(r.code === 0 ? "in" : /not logged in/i.test(`${r.stdout}\n${r.stderr}`) ? "out" : "unknown");
  if (ai === "codex") {
    // Codex writes it as a sentence, on standard error.
    const said = `${r.stdout}\n${r.stderr}`;
    if (/^not logged in/im.test(said)) return as("out");
    if (r.code !== 0) return as("unknown");
    return as("in", { pays: /^logged in using chatgpt/im.test(said) ? "plan" : /^(?:api key configured|logged in using an api key)/im.test(said) ? "key" : null });
  }
  let s: { loggedIn?: unknown; authMethod?: unknown; apiKeySource?: unknown; loginExpiresAt?: unknown; subscriptionType?: unknown } | null;
  try {
    s = JSON.parse(r.stdout);
  } catch {
    return as("unknown");
  }
  if (typeof s?.loggedIn !== "boolean") return as("unknown");
  if (!s.loggedIn) return as("out");
  const plan = s.authMethod === "claude.ai" || s.authMethod === "oauth_token";
  const at = plan && typeof s.loginExpiresAt === "string" ? Date.parse(s.loginExpiresAt) : NaN;
  return as(at <= now.getTime() ? "ended" : "in", {
    pays: plan ? "plan" : s.authMethod === "api_key" || s.authMethod === "api_key_helper" ? "key" : null,
    // Only a plan's name that is known: whatever else stands there goes no further.
    plan: plan ? (CLAUDE_PLANS.find((p) => String(s!.subscriptionType).toLowerCase() === p) ?? null) : null,
    ends: Number.isNaN(at) ? null : new Date(at).toISOString(),
    envKey: s.apiKeySource === "ANTHROPIC_API_KEY",
  });
}

/** Ask the program itself. It reads this computer only: nothing goes to an AI. */
export async function checkSignIn(ai: Program, program: string, exec: Exec): Promise<SignIn> {
  return readSignIn(ai, await exec(program, STATUS[ai], { cwd: homedir(), timeoutMs: 15_000 }));
}

/** Which program a failed step says isn't signed in: the adapters put that in these words. */
export function signedOutOf(message: string): Connectable | null {
  const m = /^(Claude Code|Codex) isn't signed in on this computer\b/.exec(message);
  return m ? (m[1] === "Codex" ? "codex" : "claude") : null;
}

export interface ConnectJob {
  kind: "sign-in" | "install";
  state: "working" | "failed";
  way: Way;
  /** Going on in the program's own window. */
  window: boolean;
  note: string | null;
  /** What to run by hand when it failed. */
  command: string | null;
  /** The end of what a failed installer printed. Always empty for a sign-in. */
  output: string;
}

/** Opens a script in a window the person can type in. */
export type OpenWindow = (dir: string, script: string, env: NodeJS.ProcessEnv) => Promise<void>;

export interface ConnectOptions {
  /** The app's own folder for the script a window runs. */
  dir: string;
  exec: Exec;
  program: (ai: Program) => string;
  onConnected: (ai: Program) => void;
  /** Looks for the program again after its installer ran. */
  afterInstall: (ai: Program) => Promise<boolean>;
  platform?: NodeJS.Platform;
  openWindow?: OpenWindow;
  waitMs?: number;
  pollMs?: number;
}

const LABEL: Record<Program, string> = { claude: "Claude Code", codex: "Codex", github: "GitHub" };
const SIGN_IN_MS = 10 * 60_000;
const INSTALL_MS = 15 * 60_000;

export class ConnectError extends Error {}

export class Connect {
  private readonly now = new Map<Program, { job: ConnectJob; stop: AbortController }>();
  private readonly platform: NodeJS.Platform;

  constructor(private readonly o: ConnectOptions) {
    this.platform = o.platform ?? process.platform;
  }

  jobs(): Record<Connectable, ConnectJob | null> {
    return { claude: this.now.get("claude")?.job ?? null, codex: this.now.get("codex")?.job ?? null };
  }

  github(): ConnectJob | null {
    return this.now.get("github")?.job ?? null;
  }

  /** Start the program's own sign-in. It opens the official page in the browser itself. */
  signIn(ai: Program, way: Way, inWindow = false): void {
    const args = Object.hasOwn(WAYS[ai], way) ? WAYS[ai][way] : undefined;
    if (!args) throw new ConnectError(`${LABEL[ai]} can't sign in that way.`);
    const window = inWindow || way === "own";
    const before = this.now.get(ai);
    if (before?.job.state === "working" && !(window && before.job.kind === "sign-in" && !before.job.window)) throw this.already(ai);
    before?.stop.abort();
    const command = [ai === "github" ? "gh" : ai, ...args].join(" ");
    this.begin(ai, { kind: "sign-in", state: "working", way, window, note: null, command, output: "" }, (stop) => (window ? this.inWindow(ai, args, stop) : this.hidden(ai, args, stop)));
  }

  /** Run the maker's own installer: the command the person was shown, from the app's fixed list. */
  install(ai: Program): void {
    if (this.now.get(ai)?.job.state === "working") throw this.already(ai);
    const command = installSteps(ai, this.platform).install[0]!;
    this.begin(ai, { kind: "install", state: "working", way: "plan", window: false, note: null, command, output: "" }, async (stop) => {
      const [shell, args] = this.platform === "win32" ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command]] : ["bash", ["-c", command]];
      const r = await this.o.exec(shell as string, args as string[], {
        cwd: homedir(),
        timeoutMs: INSTALL_MS,
        signal: stop,
        // Codex's installer asks nothing with this: it never removes another install or starts Codex.
        env: { ...process.env, CODEX_NON_INTERACTIVE: "1" },
      });
      // `curl ... | sh` can answer 0 when the download failed, so what counts is whether the program is here.
      if (stop.aborted || (await this.o.afterInstall(ai))) return null;
      const output = redact(`${r.stdout}\n${r.stderr}\n${r.spawnError ?? ""}`).trim().split(/\r?\n/).slice(-12).join("\n");
      return r.code === 0
        ? { note: `The installer finished, but ${LABEL[ai]} isn't found yet. Close ai-connectors and open it again.`, output }
        : { note: r.timedOut ? "The installer took too long and was stopped." : "The installer didn't finish.", output };
    });
  }

  /** Stop waiting. Whatever the person was signed in with before stays. */
  cancel(ai: Program): void {
    const n = this.now.get(ai);
    if (!n || (n.job.kind === "install" && n.job.state === "working")) return;
    n.stop.abort();
    this.now.delete(ai);
  }

  /** The app is closing. */
  end(): void {
    for (const n of this.now.values()) n.stop.abort();
    this.now.clear();
  }

  private already(ai: Program): ConnectError {
    return new ConnectError(`${LABEL[ai]} is already being connected or installed.`);
  }

  private begin(ai: Program, job: ConnectJob, go: (stop: AbortSignal) => Promise<{ note: string; output?: string } | null>): void {
    const mine = { job, stop: new AbortController() };
    this.now.set(ai, mine);
    void go(mine.stop.signal)
      // The reason can name a path or carry the program's words, so a sign-in's stays out of sight.
      .catch((err: Error) => ({ note: job.kind === "install" ? err.message : "The sign-in couldn't start." }))
      .then((failed) => {
        if (this.now.get(ai) !== mine) return;
        if (failed) Object.assign(job, { state: "failed", ...failed });
        else {
          this.now.delete(ai);
          if (job.kind === "sign-in") this.o.onConnected(ai);
        }
      });
  }

  private async hidden(ai: Program, args: string[], stop: AbortSignal): Promise<{ note: string } | null> {
    const r = await this.o.exec(this.o.program(ai), args, { cwd: homedir(), timeoutMs: this.o.waitMs ?? SIGN_IN_MS, signal: stop });
    if (!r.spawnError && !r.timedOut && r.code === 0) return null;
    return { note: r.timedOut ? "The sign-in took too long, so it was stopped. Nothing changed." : `The sign-in didn't finish. Nothing changed. Try again, or sign in from ${LABEL[ai]}'s own window.` };
  }

  private async inWindow(ai: Program, args: string[], stop: AbortSignal): Promise<{ note: string } | null> {
    const program = this.o.program(ai);
    const check = () => checkSignIn(ai, program, this.o.exec);
    const wasIn = (await check()).state === "in";
    if (stop.aborted) return null;
    const launch = resolveCommand(program, { platform: this.platform });
    const done = join(this.o.dir, `${ai}-done`);
    const script = signInScript(this.platform, { program: launch.command, args: [...launch.prefix, ...args], done, label: LABEL[ai] });
    await mkdir(this.o.dir, { recursive: true });
    await rm(done, { force: true });
    await writeFile(join(this.o.dir, script.name), script.text, { mode: 0o700 });
    try {
      if (launch.error) throw new Error(launch.error);
      await (this.o.openWindow ?? openWindow)(this.o.dir, script.name, script.env);
    } catch {
      return { note: "No window opened. Run this command in a terminal, then press Check again." };
    }
    const until = Date.now() + (this.o.waitMs ?? SIGN_IN_MS);
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, this.o.pollMs ?? 2000));
      if (stop.aborted) return null;
      const over = existsSync(done);
      // Someone who was signed in already still is while they sign in again, so only the end of the window counts then.
      if (!over && wasIn) continue;
      const { state } = await check();
      if (state === "in" || (over && state === "unknown")) return null;
      if (over) return { note: "That window closed before the sign-in finished. Nothing changed." };
    }
    return { note: "The sign-in took too long, so the app stopped waiting for it." };
  }
}

const quoted = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * The script a window runs: the program's own sign-in, then a file that says it's over. On Windows the paths go in
 * through the environment, because a batch file reads its text in an old code page and would break on many names.
 */
export function signInScript(platform: NodeJS.Platform, o: { program: string; args: string[]; done: string; label: string }): { name: string; text: string; env: NodeJS.ProcessEnv } {
  if (platform === "win32") {
    const env: NodeJS.ProcessEnv = { AIC_PROGRAM: o.program, AIC_DONE: o.done };
    const args = o.args.map((a, i) => ((env[`AIC_ARG${i}`] = a), `"%AIC_ARG${i}%"`));
    const lines = ["@echo off", `title Sign in to ${o.label}`, ['"%AIC_PROGRAM%"', ...args].join(" "), "set AIC_CODE=%errorlevel%", '> "%AIC_DONE%" echo done', 'if not "%AIC_CODE%"=="0" pause', "exit"];
    return { name: "sign-in.cmd", text: lines.join("\r\n") + "\r\n", env };
  }
  const lines = [
    "#!/bin/sh",
    `export PATH=${quoted(process.env.PATH ?? "")}`,
    [o.program, ...o.args].map(quoted).join(" "),
    "code=$?",
    `echo done > ${quoted(o.done)}`,
    `[ "$code" = 0 ] || { printf 'Press Enter to close this window. '; read -r _; }`,
  ];
  // macOS opens a .command file in Terminal.
  return { name: "sign-in.command", text: lines.join("\n") + "\n", env: {} };
}

/** Start a program and leave it running. Fails when it can't start. */
function leave(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: "ignore", detached: process.platform !== "win32" });
    child.once("error", fail);
    child.once("spawn", () => {
      child.unref();
      done();
    });
  });
}

const openWindow: OpenWindow = async (dir, script, env) => {
  // `start` gives it a console window of its own. The first "" is that window's title, which start always takes first.
  if (process.platform === "win32") return leave("cmd.exe", ["/d", "/c", "start", "", `.\\${script}`], dir, env);
  const path = join(dir, script);
  if (process.platform === "darwin") return leave("open", ["-a", "Terminal", path], dir, env);
  for (const [term, flag] of [["x-terminal-emulator", "-e"], ["gnome-terminal", "--"], ["konsole", "-e"], ["xterm", "-e"]] as const) {
    if (await leave(term, [flag, path], dir, env).then(() => true, () => false)) return;
  }
  throw new Error("no terminal");
};
