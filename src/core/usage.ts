import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { UsageSettings, type AgentSettings, type Recipe } from "./recipe.js";
import type { AgentName } from "./schemas.js";
import { agentsUsed } from "./solo.js";

/**
 * One rolling limit window, as the agent's own CLI reports it.
 * Claude Code reports these for claude.ai subscriptions; Codex for ChatGPT plans.
 */
export interface LimitWindow {
  /** The CLI's name for the window, such as five_hour, seven_day or primary. */
  name: string;
  /** Share of the window used, 0 to 100 (it can pass 100 on paid overage). */
  usedPercent: number;
  /** When the window resets, as an ISO time, if the CLI said. */
  resetsAt: string | null;
  /** Length of the window, if the CLI said. */
  windowMinutes: number | null;
}

/** What one agent's CLI last said about its plan limits. */
export interface LimitReading {
  at: string;
  windows: LimitWindow[];
  /** The CLI warned that the account is close to a limit but gave no number. */
  warning?: boolean;
}

export type UsageBasis = "plan" | "budget" | "none";
export type UsageLevel = "ok" | "warn" | "high" | "unknown";

/** What the CLI, the office and the swap logic show for one agent. */
export interface UsageView {
  agent: AgentName;
  /** Percentage used, or null when nothing honest can be shown. */
  percent: number | null;
  /** plan: the account's real limit from the CLI. budget: your own cap from the recipe. none: no percentage. */
  basis: UsageBasis;
  /** What the percentage is of, in words: "5-hour limit", "your 200,000-token budget for this run". */
  label: string;
  resetsAt: string | null;
  /** Every live plan window, highest first. */
  windows: LimitWindow[];
  level: UsageLevel;
  tokens: number;
  usd: number;
  steps: number;
  /** When the CLI last reported plan limits. */
  checkedAt: string | null;
  /** Plain-words caveat, shown under the number. */
  note: string | null;
}

export interface AgentCost {
  usd: number;
  tokens: number;
  steps: number;
}

const NAME: Record<AgentName, string> = { claude: "Claude", codex: "Codex" };

const WINDOW_NAMES: Record<string, string> = {
  five_hour: "5-hour limit",
  seven_day: "weekly limit",
  seven_day_opus: "weekly Opus limit",
  seven_day_sonnet: "weekly Sonnet limit",
  spend_limit: "spend limit",
  overage: "extra usage",
};

export function windowLabel(w: Pick<LimitWindow, "name" | "windowMinutes">): string {
  const named = WINDOW_NAMES[w.name];
  if (named) return named;
  const m = w.windowMinutes;
  if (m === 300) return "5-hour limit";
  if (m === 10080) return "weekly limit";
  if (m && m % 1440 === 0) return `${m / 1440}-day limit`;
  if (m && m % 60 === 0) return `${m / 60}-hour limit`;
  if (m) return `${m}-minute limit`;
  return "plan limit";
}

/** Settings for older run files that predate the usage block. */
export function usageSettings(recipe: Pick<Recipe, "usage"> | undefined): UsageSettings {
  return UsageSettings.parse(recipe?.usage ?? {});
}

/** Windows that haven't reset yet. A window past its reset time says nothing about now. */
export function liveWindows(reading: LimitReading | undefined, now: Date): LimitWindow[] {
  if (!reading) return [];
  return reading.windows
    .filter((w) => Number.isFinite(w.usedPercent))
    .filter((w) => !w.resetsAt || Date.parse(w.resetsAt) > now.getTime())
    .sort((a, b) => b.usedPercent - a.usedPercent);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function computeUsage(
  agent: AgentName,
  reading: LimitReading | undefined,
  cost: AgentCost | undefined,
  settings: Partial<AgentSettings> | undefined,
  usage: UsageSettings,
  now = new Date(),
): UsageView {
  const spent = cost ?? { usd: 0, tokens: 0, steps: 0 };
  const windows = liveWindows(reading, now);
  const base = {
    agent,
    windows,
    tokens: spent.tokens,
    usd: spent.usd,
    steps: spent.steps,
    checkedAt: reading?.at ?? null,
  };
  const levelFor = (p: number): UsageLevel =>
    usage.swapAt !== null && p >= usage.swapAt ? "high" : p >= usage.warnAt ? "warn" : "ok";

  const top = windows[0];
  if (top) {
    const percent = round1(top.usedPercent);
    return {
      ...base,
      percent,
      basis: "plan",
      label: windowLabel(top),
      resetsAt: top.resetsAt,
      level: levelFor(percent),
      note: null,
    };
  }

  const shares: { share: number; label: string }[] = [];
  if (settings?.budgetTokens) {
    shares.push({
      share: (spent.tokens / settings.budgetTokens) * 100,
      label: `your ${settings.budgetTokens.toLocaleString("en-US")}-token budget for this run`,
    });
  }
  if (settings?.budgetUsd) {
    shares.push({
      share: (spent.usd / settings.budgetUsd) * 100,
      label: `your $${settings.budgetUsd.toFixed(2)} budget for this run`,
    });
  }
  const biggest = shares.sort((a, b) => b.share - a.share)[0];
  if (biggest) {
    const percent = round1(biggest.share);
    return {
      ...base,
      percent,
      basis: "budget",
      label: biggest.label,
      resetsAt: null,
      level: reading?.warning ? (levelFor(percent) === "ok" ? "warn" : levelFor(percent)) : levelFor(percent),
      note: `${NAME[agent]} hasn't reported its plan limits, so this is against the budget you set, not your plan.`,
    };
  }

  if (reading?.warning) {
    return {
      ...base,
      percent: null,
      basis: "none",
      label: "plan limit",
      resetsAt: null,
      level: "warn",
      note: `${NAME[agent]} says the account is close to a limit but didn't give a number.`,
    };
  }

  return {
    ...base,
    percent: null,
    basis: "none",
    label: "no limit data",
    resetsAt: null,
    level: "unknown",
    note:
      agent === "claude"
        ? "Claude Code reports plan limits for claude.ai subscriptions once it has used some of them; API keys don't have them. Set agents.claude.budgetTokens or budgetUsd for a percentage."
        : "Codex reports plan limits for ChatGPT plans in its session log; none was found yet. Set agents.codex.budgetTokens for a percentage.",
  };
}

/** All agents' views for one run. */
export function usageForRun(
  state: {
    recipe: Recipe;
    cost: Record<AgentName, AgentCost>;
    limits?: Partial<Record<AgentName, LimitReading>>;
  },
  now = new Date(),
): UsageView[] {
  const settings = usageSettings(state.recipe);
  return agentsUsed(state.recipe).map((agent) =>
    computeUsage(agent, state.limits?.[agent], state.cost[agent], state.recipe.agents[agent], settings, now),
  );
}

function timeText(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** One line for the terminal. */
export function describeUsage(v: UsageView): string {
  const who = NAME[v.agent];
  const spent =
    v.agent === "claude"
      ? `${v.tokens.toLocaleString("en-US")} tokens, $${v.usd.toFixed(2)}`
      : `${v.tokens.toLocaleString("en-US")} tokens`;
  if (v.percent === null) {
    return `${who}: no percentage yet (${spent} this run). ${v.note ?? ""}`.trimEnd();
  }
  const mark = v.level === "high" ? " (near the limit)" : v.level === "warn" ? " (getting close)" : "";
  if (v.basis === "plan") {
    const others = v.windows.slice(1).map((w) => `${windowLabel(w)} ${round1(w.usedPercent)}%`);
    const reset = v.resetsAt ? `, resets ${timeText(v.resetsAt)}` : "";
    return `${who}: ${v.percent}% of the ${v.label} used${reset}${mark}${others.length ? `; ${others.join(", ")}` : ""}`;
  }
  return `${who}: ${v.percent}% of ${v.label} used${mark} (${spent})`;
}

/** A text bar for the terminal, like [######----] 62%. */
export function usageBar(percent: number, width = 10): string {
  const filled = Math.max(0, Math.min(width, Math.round((percent / 100) * width)));
  return `[${"#".repeat(filled)}${"-".repeat(width - filled)}]`;
}

/**
 * The newest plan-limit reading for each agent, kept across runs in
 * .ai-connectors/usage.json. Plan limits belong to the account, not to one run.
 */
export class UsageStore {
  constructor(private readonly stateDir: string) {}

  get path(): string {
    return join(this.stateDir, "usage.json");
  }

  async load(): Promise<Partial<Record<AgentName, LimitReading>>> {
    if (!existsSync(this.path)) return {};
    try {
      return JSON.parse(await readFile(this.path, "utf8")) as Partial<Record<AgentName, LimitReading>>;
    } catch {
      return {};
    }
  }

  async record(agent: AgentName, reading: LimitReading): Promise<void> {
    const all = await this.load();
    const prev = all[agent];
    if (prev && Date.parse(prev.at) > Date.parse(reading.at)) return; // keep the newer one
    all[agent] = reading;
    await mkdir(this.stateDir, { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(all, null, 2) + "\n");
    await rename(tmp, this.path);
  }
}

/** Turn a Unix time in seconds (or milliseconds) into an ISO string. */
export function epochToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const ms = value > 1e12 ? value : value * 1000;
  return new Date(ms).toISOString();
}
