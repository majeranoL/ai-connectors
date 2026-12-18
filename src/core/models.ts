import type { AgentName } from "./schemas.js";
import { agentInfo } from "./agents.js";

type BuiltIn = "claude" | "codex";

/**
 * Which model table an agent uses: Claude Code on Claude's own account, Codex, or neither (an agent on
 * another provider, whose model names are the provider's own and pass through as written).
 */
export function modelFamily(agent: AgentName): BuiltIn | null {
  const a = agentInfo(agent);
  if (a.provider || a.type === "custom-api") return null;
  return a.type;
}

const ALL_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/**
 * Model names each CLI is known to take. Both CLIs accept more than these (full model names,
 * newer models), so anything not listed is passed through as written and the CLI has the
 * last word. Checked against each CLI's model docs in December 2026.
 */
export const CLAUDE_ALIASES = ["default", "best", "fable", "opus", "sonnet", "haiku", "opus[1m]", "sonnet[1m]", "opusplan"];

/** Short names for Codex models, so a recipe can say `luna` instead of `gpt-6-luna`. */
export const CODEX_SHORT_NAMES: Record<string, string> = {
  astra: "gpt-6.3-astra",
  sol: "gpt-6.2-sol",
  terra: "gpt-6.1-terra",
  luna: "gpt-6-luna",
};

/** Effort levels each CLI takes: Claude Code's --effort, and Codex's model_reasoning_effort. Checked in December 2026. */
export const EFFORTS: Record<BuiltIn, string[]> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh", "max"],
};

/** One model family and its versions, for the model menus in the app. */
export interface ModelFamily {
  name: string;
  /** The alias for the newest version, which the CLI resolves itself. */
  latest: string;
  versions: Array<{ id: string; label: string }>;
}

/**
 * The model menus. Version ids come from each CLI's model docs in December 2026; the
 * "Latest" choice is the CLI's own alias, so it follows new releases by itself.
 */
export const MODEL_CATALOG: Record<BuiltIn, ModelFamily[]> = {
  claude: [
    { name: "Haiku", latest: "haiku", versions: [{ id: "claude-haiku-5-5", label: "5.5" }, { id: "claude-haiku-4-5", label: "4.5" }] },
    { name: "Sonnet", latest: "sonnet", versions: [{ id: "claude-sonnet-5-5", label: "5.5" }, { id: "claude-sonnet-5", label: "5" }, { id: "claude-sonnet-4-5", label: "4.5" }] },
    { name: "Opus", latest: "opus", versions: [{ id: "claude-opus-5-5", label: "5.5" }, { id: "claude-opus-5", label: "5" }, { id: "claude-opus-4-6", label: "4.6" }] },
    { name: "Fable", latest: "fable", versions: [{ id: "claude-fable-5-2", label: "5.2" }, { id: "claude-fable-5-1", label: "5.1" }, { id: "claude-fable-5", label: "5" }] },
  ],
  codex: [
    { name: "Astra", latest: "astra", versions: [{ id: "gpt-6.3-astra", label: "6.3" }, { id: "gpt-6-astra", label: "6" }] },
    { name: "Sol", latest: "sol", versions: [{ id: "gpt-6.2-sol", label: "6.2" }, { id: "gpt-6.1-sol", label: "6.1" }] },
    { name: "Terra", latest: "terra", versions: [{ id: "gpt-6.1-terra", label: "6.1" }] },
    { name: "Luna", latest: "luna", versions: [{ id: "gpt-6-luna", label: "6" }] },
  ],
};

const EFFORT_WORDS: Record<string, string> = { low: "low", medium: "medium", high: "high", xhigh: "extra high", max: "max" };
const SPEC = /^(.*?)(?::(low|medium|high|xhigh|max))?$/i;

/**
 * A model setting can carry an effort after a colon: "opus:high", "claude-opus-5-5:xhigh",
 * or ":high" for the CLI's default model at high effort. Model ids never end in ":" and a word.
 */
export function splitModel(spec: string | null | undefined): { model: string | null; effort: string | null } {
  const m = SPEC.exec(spec?.trim() ?? "");
  const model = m?.[1]?.trim() || null;
  const effort = m?.[2]?.toLowerCase() ?? null;
  return { model, effort };
}

/** The effort to hand to the CLI, or null for its default. */
export function resolveEffort(name: string | null | undefined): string | null {
  return splitModel(name).effort;
}

const LOOKS_CLAUDE = /^(claude|fable|opus|sonnet|haiku|best|opusplan)\b/i;
const LOOKS_CODEX = /^(gpt|codex|o\d|astra|sol|terra|luna)\b/i;

/** The model string to hand to the CLI: Codex short names become full ids; everything else stays as written. */
export function resolveModel(agent: AgentName, name: string | null | undefined): string | null {
  const m = splitModel(name).model;
  if (!m) return null;
  if (modelFamily(agent) === "codex") return CODEX_SHORT_NAMES[m.toLowerCase()] ?? m;
  return m;
}

/** A reason this model can't work for this agent, or null. Only catches clear mix-ups; the CLI checks the rest. */
export function modelProblem(agent: AgentName, name: string | null | undefined): string | null {
  if (name != null && !name.trim()) return "the model name is empty; use null for the CLI's default";
  const tail = /:([a-z]+)$/i.exec(name?.trim() ?? "");
  if (tail?.[1] && !EFFORT_WORDS[tail[1].toLowerCase()]) {
    const family = modelFamily(agent);
    return `"${tail[1]}" isn't an effort level. Use one of ${(family ? EFFORTS[family] : ALL_EFFORTS).join(", ")}, like "${family === "codex" ? "sol" : family === "claude" ? "opus" : "model"}:high".`;
  }
  const m = splitModel(name).model;
  if (!m) return null;
  if (/\s/.test(m)) return `"${m}" has a space in it, which no model name has`;
  const family = modelFamily(agent);
  if (family === "claude" && LOOKS_CODEX.test(m)) {
    return `"${m}" is a Codex (OpenAI) model, so Claude Code can't run it. Put it under agents.codex instead.`;
  }
  if (family === "codex" && LOOKS_CLAUDE.test(m)) {
    return `"${m}" is a Claude model, so Codex can't run it. Put it under agents.claude instead.`;
  }
  return null;
}

/** True when the name is one this file knows; unknown names still run, the CLI decides. */
export function isKnownModel(agent: AgentName, name: string): boolean {
  const m = (splitModel(name).model ?? "").toLowerCase();
  if (!m) return true;
  const family = modelFamily(agent);
  if (!family) return true;
  if (MODEL_CATALOG[family].some((f) => f.latest === m || f.versions.some((v) => v.id === m))) return true;
  if (family === "claude") return CLAUDE_ALIASES.includes(m) || m.startsWith("claude-");
  return m in CODEX_SHORT_NAMES || Object.values(CODEX_SHORT_NAMES).includes(m);
}

/** The model a desk uses: helpers fall back to their lead's model. null means the CLI's own default. */
export function deskModel(settings: { model: string | null; helperModels?: Array<string | null> }, worker = 1): string | null {
  if (worker > 1) return settings.helperModels?.[worker - 2] ?? settings.model;
  return settings.model;
}

/** How a model reads on a desk tag or in status: as written, with the full Codex id when it was a short name. */
export function modelLabel(agent: AgentName, name: string | null): string {
  const { model, effort } = splitModel(name);
  const full = resolveModel(agent, model);
  const base = !model ? "default model" : full && full !== model ? `${model} (${full})` : model;
  return effort ? `${base}, ${EFFORT_WORDS[effort]} effort` : base;
}

/** A short, friendly name for the office and lists: "Opus 5.5 · high", "Sonnet" for the newest Sonnet, or the id as written. */
export function modelShortName(agent: AgentName, name: string | null): string {
  const { model, effort } = splitModel(name);
  let base = model ?? "Default";
  const low = model?.toLowerCase();
  for (const f of MODEL_CATALOG[modelFamily(agent) ?? "claude"]) {
    if (low === f.latest) base = f.name;
    const v = f.versions.find((x) => x.id === low);
    if (v) base = `${f.name} ${v.label}`;
  }
  return effort ? `${base} · ${EFFORT_WORDS[effort]}` : base;
}
