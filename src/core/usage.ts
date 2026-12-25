import { AGENT_LABEL, labelOf, registerAgents, toolName } from "./agents.js";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { inTurn, readShared, writeAtomic } from "./files.js";
import { resolveProvider, type ProviderSettings } from "./providers.js";
import { UsageSettings, type AgentSettings, type Recipe } from "./recipe.js";
import type { AgentName, PerAgent } from "./schemas.js";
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
  /** Where it stood at the start of the same call, when the call moved it. */
  from?: number;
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
  /**
   * How the CLI said this account is paid for, when it said: plan (a claude.ai or ChatGPT
   * subscription, with limits) or api (an API key, paid per token). Missing when it didn't say.
   */
  billing?: "plan" | "api";
  /** The plan's name, when the CLI gave it, such as "ChatGPT Plus". */
  plan?: string | null;
}

/**
 * How a member is paid for. plan: a subscription the CLI signs in with (Claude Pro or Max, a ChatGPT
 * plan), so usage is a share of the plan's limits. api: a paid API key, so it costs money per token.
 * local: a model on this computer, which costs nothing.
 */
export type Billing = "plan" | "api" | "local";

/** plan: the plan's real limit. budget: your own cap. cost: an API member with no cap, shown by what it cost. none: no number. */
export type UsageBasis = "plan" | "budget" | "cost" | "none";
export type UsageLevel = "ok" | "warn" | "high" | "unknown";

/** What the CLI, the office and the swap logic show for one agent. */
export interface UsageView {
  agent: AgentName;
  /** The member's name, like "Claude" or "DeepSeek (ds-pro)". */
  name: string;
  /** What runs it, like "Claude Code", "Codex" or "Claude Code on DeepSeek". */
  tool: string;
  /** How it's paid for. Cost is only worth showing for api. */
  billing: Billing;
  /** The plan's name, when the CLI gave it. */
  plan: string | null;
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
  /** The 5-hour window on its own, when it is live. The office shows this one first; swaps and warnings go by percent, the fullest window. */
  session: { percent: number; label: string; resetsAt: string | null; level: UsageLevel } | null;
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

const NAME = AGENT_LABEL;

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

/**
 * How a member is paid for. An agent on a provider pays per token (nothing for one on this computer).
 * Claude and Codex on their own sign-in are taken to be on a plan, which is what this app is built
 * around, unless the CLI itself said it runs on an API key.
 */
export function billingOf(
  settings: Partial<Pick<AgentSettings, "provider">> | undefined,
  reading: LimitReading | undefined,
  providers: Record<string, ProviderSettings> = {},
): Billing {
  if (settings?.provider) return resolveProvider(settings.provider, providers)?.local ? "local" : "api";
  return reading?.billing === "api" ? "api" : "plan";
}

export function computeUsage(
  agent: AgentName,
  reading: LimitReading | undefined,
  cost: AgentCost | undefined,
  settings: Partial<AgentSettings> | undefined,
  usage: UsageSettings,
  now = new Date(),
  providers: Record<string, ProviderSettings> = {},
): UsageView {
  const spent = cost ?? { usd: 0, tokens: 0, steps: 0 };
  const billing = billingOf(settings, reading, providers);
  // Plan limits belong to the plan; a member on a key or a provider has none.
  const windows = billing === "plan" ? liveWindows(reading, now) : [];
  const levelFor = (p: number): UsageLevel =>
    usage.swapAt !== null && p >= usage.swapAt ? "high" : p >= usage.warnAt ? "warn" : "ok";
  const five = windows.find((w) => w.name === "five_hour" || w.windowMinutes === 300);
  const base = {
    agent,
    name: labelOf(agent),
    tool: toolName(agent),
    billing,
    plan: billing === "plan" ? (reading?.plan ?? null) : null,
    windows,
    session: five
      ? { percent: round1(five.usedPercent), label: windowLabel(five), resetsAt: five.resetsAt, level: levelFor(round1(five.usedPercent)) }
      : null,
    tokens: spent.tokens,
    usd: spent.usd,
    steps: spent.steps,
    checkedAt: billing === "plan" ? (reading?.at ?? null) : null,
  };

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
    const warned = billing === "plan" && reading?.warning;
    return {
      ...base,
      percent,
      basis: "budget",
      label: biggest.label,
      resetsAt: null,
      level: warned ? (levelFor(percent) === "ok" ? "warn" : levelFor(percent)) : levelFor(percent),
      note:
        billing === "plan"
          ? `${NAME[agent]} hasn't reported its plan limits, so this is against the budget you set, not your plan.`
          : billing === "api"
            ? "This runs on a paid API key, which has no plan limit, so this is against the budget you set."
            : null,
    };
  }

  if (billing === "api") {
    return {
      ...base,
      percent: null,
      basis: "cost",
      label: "paid per token",
      resetsAt: null,
      level: "ok",
      note: null,
    };
  }
  if (billing === "local") {
    return {
      ...base,
      percent: null,
      basis: "none",
      label: "runs on this computer",
      resetsAt: null,
      level: "ok",
      note: null,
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
    note: !reading
      ? agent === "codex"
        ? "Codex hasn't reported how much of your ChatGPT plan is used yet. It does after its first step."
        : `${base.tool} hasn't reported how much of your plan is used yet. It does after its first step on a claude.ai sign-in.`
      : !reading.windows.length
        ? `${base.tool} didn't say how much of your plan is used in its last step, so there's no number until it does.`
        : `The last reading from ${base.tool} is from a window that has reset, so there's no number until its next step.`,
  };
}

/** All agents' views for one run. */
export function usageForRun(
  state: {
    recipe: Recipe;
    cost: PerAgent<AgentCost>;
    limits?: Partial<Record<AgentName, LimitReading>>;
  },
  now = new Date(),
): UsageView[] {
  const settings = usageSettings(state.recipe);
  // A run read back from disk hasn't been through the recipe parser, so name its added agents here.
  registerAgents(state.recipe.agents, state.recipe.providers);
  return agentsUsed(state.recipe).map((agent) =>
    computeUsage(agent, state.limits?.[agent], state.cost[agent], state.recipe.agents[agent], settings, now, state.recipe.providers),
  );
}

/**
 * When an agent that hit its limit can work again, from what its CLI last said: the latest reset among
 * windows that are used up, or else the soonest reset still to come. null when the CLI said nothing.
 */
export function freeAgainAt(reading: LimitReading | undefined, now = new Date()): string | null {
  const live = (reading?.windows ?? []).filter((w) => w.resetsAt && Date.parse(w.resetsAt) > now.getTime());
  if (!live.length) return null;
  const full = live.filter((w) => w.usedPercent >= 100);
  const times = (full.length ? full : live).map((w) => Date.parse(w.resetsAt!));
  return new Date(full.length ? Math.max(...times) : Math.min(...times)).toISOString();
}

export function timeText(iso: string): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** One line for the terminal. */
export function describeUsage(v: UsageView): string {
  const who = NAME[v.agent];
  // Cost only means something on a paid key; on a plan, the CLI's dollar figure is an estimate nobody pays.
  const spent =
    v.billing === "api"
      ? `${v.tokens.toLocaleString("en-US")} tokens, $${v.usd.toFixed(2)}`
      : `${v.tokens.toLocaleString("en-US")} tokens`;
  if (v.basis === "cost") return `${who}: $${v.usd.toFixed(2)} this run on a paid API key (${v.tokens.toLocaleString("en-US")} tokens)`;
  if (v.billing === "local") return `${who}: runs on this computer, nothing to pay (${spent} this run)`;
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
      return JSON.parse(await readShared(this.path)) as Partial<Record<AgentName, LimitReading>>;
    } catch {
      return {};
    }
  }

  /** Offices report at the same time, so each reading is added in turn. */
  record(agent: AgentName, reading: LimitReading): Promise<void> {
    return inTurn(this.path, () => this.recordNow(agent, reading));
  }

  private async recordNow(agent: AgentName, reading: LimitReading): Promise<void> {
    const all = await this.load();
    const prev = all[agent];
    if (prev && Date.parse(prev.at) > Date.parse(reading.at)) return; // keep the newer one
    all[agent] = reading;
    await mkdir(this.stateDir, { recursive: true });
    await writeAtomic(this.path, JSON.stringify(all, null, 2) + "\n");
  }
}

/** The newer reading for each agent: the one a run holds, or the one in usage.json. */
export function newestLimits(
  run: Partial<Record<AgentName, LimitReading>> | undefined,
  saved: Partial<Record<AgentName, LimitReading>>,
): Partial<Record<AgentName, LimitReading>> {
  const merged = { ...run };
  for (const [agent, s] of Object.entries(saved)) {
    const c = merged[agent];
    if (s && (!c || Date.parse(s.at) > Date.parse(c.at))) merged[agent] = s;
  }
  return merged;
}

/** Turn a Unix time in seconds (or milliseconds) into an ISO string. */
export function epochToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const ms = value > 1e12 ? value : value * 1000;
  return new Date(ms).toISOString();
}
