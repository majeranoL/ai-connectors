// The first-run check: are Claude Code, Codex and git on this computer, and how to get them if not.
import { homedir } from "node:os";
import type { Exec } from "../adapters/process.js";
import type { Adapters, AgentAdapter } from "../adapters/types.js";
import type { SignIn } from "./connect.js";
import type { AgentName } from "./schemas.js";

export interface ToolStatus {
  name: "claude" | "codex" | "git";
  label: string;
  /** The company that makes it. */
  maker: string;
  /** Runs need it. Git is only recommended: without it, builds edit the folder directly. */
  required: boolean;
  ok: boolean;
  version: string | null;
  /** Why it wasn't found or wouldn't start, in the program's own words. */
  problem: string | null;
  /** What it's for, in one line. */
  why: string;
  /** Commands that install it, best first. */
  install: string[];
  /** What to do once it's installed, such as signing in. */
  after: string;
  /** The official page with the full steps. */
  link: string;
  /** How its sign-in stands. Left out for git, and for a program that isn't here. */
  signIn?: SignIn;
  /** Why it isn't needed after all, when the other AI is here by itself. */
  optional?: string;
}

export interface FindToolsOptions {
  adapters: Adapters;
  exec: Exec;
  platform?: NodeJS.Platform;
}

const STEPS: Record<ToolStatus["name"] | "github", (p: NodeJS.Platform) => Omit<ToolStatus, "ok" | "version" | "problem" | "name">> = {
  claude: (p) => ({
    label: "Claude Code",
    maker: "Anthropic",
    required: true,
    why: "Plans, builds and reviews with your Claude plan.",
    install:
      p === "win32"
        ? ["irm https://claude.ai/install.ps1 | iex", "winget install Anthropic.ClaudeCode"]
        : ["curl -fsSL https://claude.ai/install.sh | bash", "npm install -g @anthropic-ai/claude-code@latest"],
    after: "Open a new terminal, run claude once and sign in with a Pro, Max, Team or Enterprise account.",
    link: "https://code.claude.com/docs/en/setup",
  }),
  codex: (p) => ({
    label: "Codex",
    maker: "OpenAI",
    required: true,
    why: "Plans, builds and reviews with your ChatGPT plan.",
    install:
      p === "win32"
        ? ['powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"', "npm install -g @openai/codex"]
        : ["curl -fsSL https://chatgpt.com/codex/install.sh | sh", "npm install -g @openai/codex"],
    after: "Open a new terminal, run codex once and choose Sign in with ChatGPT.",
    link: "https://github.com/openai/codex",
  }),
  github: (p) => ({
    label: "GitHub CLI",
    maker: "GitHub",
    required: false,
    why: "Publishes a project, opens pull requests and reads issues, with your own GitHub account.",
    install: p === "win32" ? ["winget install --id GitHub.cli -e --source winget"] : p === "darwin" ? ["brew install gh"] : ["sudo apt install gh"],
    after: "Run gh auth login to sign in.",
    link: "https://cli.github.com",
  }),
  git: (p) => ({
    label: "Git",
    maker: "the Git project",
    required: false,
    why: "Gives every build its own branch, so your work in progress is never touched. Claude Code also uses Git Bash on Windows.",
    install:
      p === "win32"
        ? ["winget install --id Git.Git -e"]
        : p === "darwin"
          ? ["xcode-select --install"]
          : ["sudo apt install git"],
    after: "Open the project folder in a terminal and run git init if it isn't a repository yet.",
    link: p === "win32" ? "https://git-scm.com/downloads/win" : "https://git-scm.com/downloads",
  }),
};

/** How to install a tool on this kind of computer, and what to do after. */
export function installSteps(name: ToolStatus["name"] | "github", platform: NodeJS.Platform = process.platform) {
  return STEPS[name](platform);
}

/** Checks each tool by asking it for its version, and for how its sign-in stands. Nothing is sent to Claude or Codex. */
export async function findTools(opts: FindToolsOptions): Promise<ToolStatus[]> {
  const platform = opts.platform ?? process.platform;
  const agent = async (name: "claude" | "codex"): Promise<ToolStatus> => {
    const c = await opts.adapters[name].check();
    const signIn = c.ok ? await opts.adapters[name].signIn?.() : undefined;
    return { name, ...STEPS[name](platform), ok: c.ok, version: c.ok ? (c.version ?? null) : null, problem: c.ok ? null : (c.message ?? "not found"), ...(signIn ? { signIn } : {}) };
  };
  const git = async (): Promise<ToolStatus> => {
    const r = await opts.exec("git", ["--version"], { cwd: homedir(), timeoutMs: 15_000 });
    const ok = !r.spawnError && r.code === 0;
    return {
      name: "git",
      ...STEPS.git(platform),
      ok,
      version: ok ? r.stdout.trim().replace(/^git version\s*/i, "") : null,
      problem: ok ? null : (r.spawnError ?? (r.stderr.trim() || `exited with ${r.code}`)),
    };
  };
  return Promise.all([agent("claude"), agent("codex"), git()]);
}

/**
 * On Windows, a program keeps the PATH it started with, so a tool installed while the app is open
 * isn't found until it restarts. Read the PATH Windows would give a new program, and add whatever
 * this process has that it lacks.
 */
export async function freshWindowsPath(exec: Exec, current: string): Promise<string | null> {
  const script = "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
  const r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { cwd: homedir(), timeoutMs: 15_000 });
  if (r.spawnError || r.code !== 0) return null;
  return mergePath(r.stdout.trim(), current);
}

/** The fresh PATH first, then any folder only the current one has. Windows paths ignore case. */
export function mergePath(fresh: string, current: string): string | null {
  const parts = (s: string) => s.split(";").map((d) => d.trim()).filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const d of [...parts(fresh), ...parts(current)]) {
    const key = d.replace(/[\\/]+$/, "").toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(d);
    }
  }
  return parts(fresh).length ? out.join(";") : null;
}
