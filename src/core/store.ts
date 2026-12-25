import type { LiveNote } from "./live.js";
import { uptime } from "node:os";
import type { BrakeState, LimitUsed } from "./brake.js";
import type { QaResult } from "./qa.js";
import type { PmState, Size } from "./pm.js";
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { renderBatonMarkdown } from "./baton.js";
import { readShared, writeAtomic } from "./files.js";
import type { Recipe } from "./recipe.js";
import type { AgentName, Baton, Finding, Part, PerAgent, Role, WorkReport } from "./schemas.js";
import type { PointTick } from "./ticks.js";
import type { TokenUse } from "./tokens.js";
import type { LimitReading, UsageLevel } from "./usage.js";

export interface JoinInfo {
  built: Array<{ title: string; who: string; summary: string }>;
  leftToJoin: Array<{ title: string; patch: string }>;
  notBuilt: Array<{ title: string; reason: string }>;
}

export type RunStatus = "running" | "done" | "stopped" | "paused" | "failed";

/** One call to an agent, and what it used. */
export interface StepUse {
  at: string;
  step: number;
  name: string;
  agent: AgentName;
  /** What the call was for, like "plan author" or "build review". */
  job: string;
  model: string | null;
  /** The model that answered, as the CLI named it. "sonnet" means another one after each new release. */
  ran?: string;
  /** It went on with an earlier session. */
  resumed: boolean;
  use: TokenUse;
  usd: number;
  /** The plan's windows, in percent, before and after this call. Anything else on the same account counts in it too. */
  limits: Record<string, { from: number; to: number }>;
}

export interface RunState {
  id: string;
  task: string;
  repoDir: string;
  createdAt: string;
  updatedAt: string;
  status: RunStatus;
  /** Why the run stopped, paused or failed. */
  reason: string | null;
  recipe: Recipe;
  phaseIndex: number;
  stage: Role;
  round: number;
  /** Number of steps finished so far. */
  step: number;
  /** Each desk's CLI session: "claude" and "codex" for desk 1, "claude#2" and so on for the rest. */
  sessions: Partial<Record<string, string>>;
  /** It starts from another ticket's finished work that you haven't kept yet: which ticket, and the commit of that work. */
  stack?: { ticket: string; commit: string };
  /** Agents that reported a usage limit during this run. */
  exhausted: AgentName[];
  /** The program driving the run while it's running, so one left "running" by a closed app or a crash can be told apart from one still going. */
  pid?: number;
  /** Set when the run paused because every agent hit a limit: the first time one of them resets, if their CLIs said. */
  resumeAt?: string | null;
  cost: PerAgent<{ usd: number; tokens: number; steps: number }>;
  /** A chat message that went to one member: that member does it, also when its words fit someone else's job better. */
  routed?: boolean;
  /** What each call used, in order: tokens by kind, turns, and the plan's share before and after. */
  use?: StepUse[];
  /** What each session had cost after its last call, since Claude Code reports a session's whole cost each time. */
  sessionUsd?: Record<string, number>;
  /** What each session had used after its last call, for a CLI that reports the session's whole count. */
  sessionUse?: Record<string, TokenUse>;
  /** Newest plan-limit reading per agent (from this run, or carried over from earlier runs). */
  limits?: Partial<Record<AgentName, LimitReading>>;
  /** Highest usage warning already shown per agent, so each shows once. */
  usageWarned?: Partial<Record<AgentName, UsageLevel>>;
  worktree: { path: string; branch: string; base: string } | null;
  /** The office this run was sent to, and the folder it works in when that is not a branch copy of the project. */
  office?: string;
  workDir?: string | null;
  baton: Baton;
  /** The latest plan's parts, for a build split across helpers. */
  parts?: Part[] | null;
  /** Set after a split build, until the lead's joining step has run. */
  join?: JoinInfo | null;
  /** For a chat message: the conversation so far, shown to every agent in this run. */
  conversation?: string | null;
  /** With a team that picks plans by hand: the plans waiting for you to choose one. */
  plans?: Array<{ agent: AgentName; worker: number; name: string; report: WorkReport }> | null;
  /** Set while the run waits for you to approve its plan before any file changes. */
  approval?: { plan: string; summary: string; planPhase: number; /** It has questions instead of a plan. */ questions?: boolean } | null;
  /** For a ticket made from a chat message: the title and "done when" list its first session writes, and how often it asked you something. */
  writeUp?: { title: string; doneWhen: string[]; /** You said something new, so the next session may write the list again. */ open?: boolean; asked: number; /** Every plan waits for your yes, also for what you add later. */ planFirst: boolean } | null;
  /** Its task was written by someone outside, like an issue on GitHub: it only reads until your yes to its plan, and teaches the shared memory nothing. */
  outside?: boolean;
  /** What you did with a finished run's changes. */
  changes?: { kept: boolean; target: string | null; commit: string | null; at: string; /** You took the kept work back, with this commit. */ undone?: { commit: string; at: string } } | null;
  /** What each desk spent, keyed like "claude#1" (the lead) or "codex#2" (a helper). */
  workerCost?: Record<string, { usd: number; tokens: number; steps: number }>;
  /** Set while the run is paused on its token budget, so picking it up gives it more. */
  overBudget?: boolean;
  /** The budget the run started with: picking it up after a budget stop adds this much again. */
  budgetStep?: number | null;
  /** You just asked for a fix, and whoever makes it may offer one rule from your words. */
  corrected?: boolean;
  /** What QA ran by itself on the run's branch: the tests and the app check. */
  qa?: QaResult | null;
  /** What only you can check, from the reviews: a real sign-in, a payment, how it looks on your phone. */
  checklist?: string[];
  /** The numbered points that say the work is done, for a ticket that came with them. A chat ticket's are in writeUp. */
  points?: string[];
  /** The pictures that came with a question. A ticket's are found by its number (attached.ts). */
  pictures?: string[];
  /** The pictures each session has been given, so it doesn't pay for one twice. */
  shownPictures?: Record<string, string[]>;
  /** An answer for each of those points, from the newest check. Gone while the work goes on. */
  ticks?: Array<PointTick | null> | null;
  /** How many times QA's checks failed in this build step, to stop a loop that isn't getting better. */
  qaTries?: number;
  /** Set for a ticket: how much of the 5-hour limit it used, and what the usage brake asks, if that is on. */
  brake?: BrakeState | null;
  /** Set for a ticket in PM mode: where the PM's work stands. */
  pm?: PmState | null;
}

/** Where a desk keeps its CLI session between steps. */
export function sessionKey(agent: AgentName, worker = 1): string {
  return worker > 1 ? workerKey(agent, worker) : agent;
}

/** Desk number: 1 is the lead, 2 and up are helpers. */
export function workerKey(agent: AgentName, worker = 1): string {
  return `${agent}#${worker}`;
}

export type RunEvent = { at: string; run: string } & (
  | { type: "run.started"; task: string }
  | { type: "run.resumed" }
  | {
      type: "step.started";
      step: number;
      phase: string;
      role: Role;
      agent: AgentName;
      round: number;
      worker?: number;
      part?: string;
      model?: string;
      /** With a team: the member's name, and whether it leads this step. */
      name?: string;
      lead?: boolean;
      /** The lead planner is merging everyone's plans into one. */
      merge?: boolean;
    }
  | {
      type: "step.finished";
      step: number;
      phase: string;
      role: Role;
      agent: AgentName;
      round: number;
      summary: string;
      findings?: Finding[];
      /** 1 (or missing) is the lead; 2 and up are helpers. */
      worker?: number;
      /** The part of a split build this step built. */
      part?: string;
      /** How many of the CLI's own subagents the step used, where the CLI reports it. */
      subagents?: number;
      name?: string;
      lead?: boolean;
      merge?: boolean;
      /** The files this desk says it changed (and, for a build lead, what git shows). */
      files?: string[];
    }
  | { type: "split"; agent: AgentName; phase: string; parts: Array<{ title: string; worker: number; agent?: AgentName; name?: string }> }
  | { type: "helper.dropped"; agent: AgentName; worker: number; reason: string; name?: string }
  | { type: "plans.merged"; agent: AgentName; name: string; from: string[]; failed?: string }
  | { type: "plans.ready"; names: string[] }
  | { type: "plan.picked"; name: string }
  | { type: "parts.merged"; agent: AgentName; applied: string[]; left: string[] }
  | { type: "handoff"; from: AgentName; to: AgentName; phase: string; note: string }
  | { type: "swap"; from: AgentName; to: AgentName; reason: string; early?: boolean; fromName?: string; toName?: string }
  | {
      type: "retry";
      agent: AgentName;
      reason: string;
      worker?: number;
      name?: string;
      /** Set for a passing problem: seconds waited before trying again, and which try comes next of how many. */
      wait?: number;
      attempt?: number;
      of?: number;
    }
  | { type: "usage.warning"; agent: AgentName; percent: number; label: string; level: "warn" | "high" }
  | { type: "memory.saved"; agent: AgentName; lessons: string[]; decisions?: string[]; worker?: number; name?: string }
  | { type: "memory.synced"; files: string[] }
  | { type: "budget"; note: string; tokens: number; limit: number | null }
  | { type: "qa.started"; command: string; what: "tests" | "page" }
  | { type: "qa.finished"; what: "tests" | "page"; command: string; passed: boolean | null; note: string; ms?: number }
  | { type: "run.finished"; status: RunStatus; reason: string | null }
  /** PM mode: the PM sized the ticket. */
  | { type: "pm.sized"; size: Size; by: "pm" | "you"; why: string; estimate: number; limit: number; name: string }
  /** How much of the 5-hour limit the ticket used so far. Told as it changes, and not kept in the run's log. */
  | ({ type: "limit.used" } & LimitUsed)
  /** A session couldn't be picked up again, so its work goes on in a new one. */
  | { type: "session.lost"; name: string }
  | { type: "model.changed"; text: string }
  /** What an agent is doing right now, in plain words. Told as it happens, and not kept in the run's log. */
  | ({ type: "live"; lead?: string } & LiveNote)
  /** PM mode: the ticket's running token total. */
  | { type: "pm.tokens"; tokens: number; limit: number | null }
  /** PM mode: the ticket stopped to ask you. */
  | { type: "pm.asked"; kind: "plan" | "limit" | "bigger" | "stuck" | "sketch"; text: string }
);

/** Distributes Omit over a union, so each event variant keeps its own fields. */
export type NewRunEvent = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, "at" | "run"> : never) : never;

export const STATE_DIR = ".ai-connectors";

export function runsDir(repoDir: string): string {
  return join(repoDir, STATE_DIR, "runs");
}

export function runDir(repoDir: string, id: string): string {
  return join(runsDir(repoDir), id);
}

export function makeRunId(task: string, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const slug = task
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug ? `${stamp}-${slug}` : stamp;
}

/** Runs list() has read, by file, with the file's time and size then. */
const SEEN = new Map<string, { mtimeMs: number; size: number; state: RunState }>();
const MAX_SEEN = 2000;

export class RunStore {
  constructor(readonly repoDir: string) {}

  dir(id: string): string {
    return runDir(this.repoDir, id);
  }

  /**
   * Take a run id nobody has: the one asked for, or that with -2, -3... added. Ids hold the second and
   * the task, so the same task sent to two offices at once would otherwise share one run folder.
   */
  async claim(wanted: string): Promise<string> {
    await mkdir(runsDir(this.repoDir), { recursive: true });
    for (let n = 1; ; n++) {
      const id = n === 1 ? wanted : `${wanted}-${n}`;
      try {
        await mkdir(this.dir(id));
        return id;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
  }

  async init(id: string): Promise<void> {
    await mkdir(join(this.dir(id), "steps"), { recursive: true });
    const ignore = join(this.repoDir, STATE_DIR, ".gitignore");
    if (!existsSync(ignore)) await writeFile(ignore, "worktrees/\nbrain/.obsidian/\n");
  }

  async save(state: RunState): Promise<void> {
    const dir = this.dir(state.id);
    await writeAtomic(join(dir, "run.json"), JSON.stringify(state, null, 2) + "\n");
    await writeAtomic(join(dir, "baton.json"), JSON.stringify(state.baton, null, 2) + "\n");
    await writeAtomic(join(dir, "baton.md"), renderBatonMarkdown(state.baton));
    if (state.baton.plan) await writeAtomic(join(dir, "plan.md"), state.baton.plan + "\n");
  }

  async saveStep(id: string, step: number, phase: string, role: Role, agent: AgentName, output: unknown, suffix = ""): Promise<string> {
    const name = `${String(step).padStart(2, "0")}-${phase}-${role}-${agent}${suffix}.json`;
    await writeFile(join(this.dir(id), "steps", name), JSON.stringify(output, null, 2) + "\n");
    return name;
  }

  async event(id: string, ev: NewRunEvent): Promise<RunEvent> {
    const full = { at: new Date().toISOString(), run: id, ...ev } as RunEvent;
    await appendFile(join(this.dir(id), "log.jsonl"), JSON.stringify(full) + "\n");
    return full;
  }

  async load(id: string): Promise<RunState> {
    const path = join(this.dir(id), "run.json");
    if (!existsSync(path)) throw new Error(`No run called "${id}" in ${runsDir(this.repoDir)}`);
    return JSON.parse(await readShared(path)) as RunState;
  }

  async events(id: string): Promise<RunEvent[]> {
    const path = join(this.dir(id), "log.jsonl");
    if (!existsSync(path)) return [];
    const text = await readFile(path, "utf8");
    return text
      .split("\n")
      .filter((l) => l.trim())
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as RunEvent];
        } catch {
          return [];
        }
      });
  }

  /** The newest run, or null. Reads one run instead of all of them. */
  async latest(): Promise<RunState | null> {
    const dir = runsDir(this.repoDir);
    if (!existsSync(dir)) return null;
    const ids = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    let best: RunState | null = null;
    // Run ids start with their time, so the last few by name hold the newest; createdAt decides.
    for (const id of ids.sort().slice(-5)) {
      try {
        const s = await this.load(id);
        if (!best || s.createdAt > best.createdAt) best = s;
      } catch {
        // half-written run; skip
      }
    }
    return best;
  }

  /**
   * All runs, newest first. The app asks for this every few seconds, so a run whose file hasn't changed
   * since the last look is taken from memory instead of being read and parsed again.
   */
  async list(): Promise<RunState[]> {
    const dir = runsDir(this.repoDir);
    if (!existsSync(dir)) return [];
    const ids = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
    const states: RunState[] = [];
    for (const id of ids) {
      try {
        states.push(await this.loadSeen(id));
      } catch {
        // half-written run; skip
      }
    }
    return states.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Every run's id, without reading the runs. */
  async ids(): Promise<string[]> {
    const dir = runsDir(this.repoDir);
    if (!existsSync(dir)) return [];
    return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  }

  /** One run for list(): from memory when its file is just as it was at the last look. */
  private async loadSeen(id: string): Promise<RunState> {
    const path = join(this.dir(id), "run.json");
    const info = await stat(path);
    const seen = SEEN.get(path);
    if (seen && seen.mtimeMs === info.mtimeMs && seen.size === info.size) return structuredClone(seen.state);
    const state = await this.load(id);
    SEEN.set(path, { mtimeMs: info.mtimeMs, size: info.size, state: structuredClone(state) });
    if (SEEN.size > MAX_SEEN) SEEN.delete(SEEN.keys().next().value!);
    return state;
  }
}

/** The project's folder for what stays on this computer, made with its own .gitignore. */
export async function localDir(repoDir: string): Promise<string> {
  const dir = join(repoDir, STATE_DIR, "local");
  await mkdir(dir, { recursive: true });
  const ignore = join(dir, ".gitignore");
  if (!existsSync(ignore)) await writeFile(ignore, "*\n");
  return dir;
}

/** True when a program with this id is still running on this computer. */
export function alive(pid: number | undefined, savedAt: string): boolean {
  if (!pid) return false;
  // Since the computer started again, that number belongs to another program.
  if (Date.parse(savedAt) < Date.now() - uptime() * 1000) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it's there, it just belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
