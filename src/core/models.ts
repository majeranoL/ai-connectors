import type { AgentName } from "./schemas.js";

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

const LOOKS_CLAUDE = /^(claude|fable|opus|sonnet|haiku|best|opusplan)\b/i;
const LOOKS_CODEX = /^(gpt|codex|o\d|astra|sol|terra|luna)\b/i;

/** The model string to hand to the CLI: Codex short names become full ids; everything else stays as written. */
export function resolveModel(agent: AgentName, name: string | null | undefined): string | null {
  const m = name?.trim();
  if (!m) return null;
  if (agent === "codex") return CODEX_SHORT_NAMES[m.toLowerCase()] ?? m;
  return m;
}

/** A reason this model can't work for this agent, or null. Only catches clear mix-ups; the CLI checks the rest. */
export function modelProblem(agent: AgentName, name: string | null | undefined): string | null {
  const m = name?.trim();
  if (name != null && !m) return "the model name is empty; use null for the CLI's default";
  if (!m) return null;
  if (/\s/.test(m)) return `"${m}" has a space in it, which no model name has`;
  if (agent === "claude" && LOOKS_CODEX.test(m)) {
    return `"${m}" is a Codex (OpenAI) model, so Claude Code can't run it. Put it under agents.codex instead.`;
  }
  if (agent === "codex" && LOOKS_CLAUDE.test(m)) {
    return `"${m}" is a Claude model, so Codex can't run it. Put it under agents.claude instead.`;
  }
  return null;
}

/** True when the name is one this file knows; unknown names still run, the CLI decides. */
export function isKnownModel(agent: AgentName, name: string): boolean {
  const m = name.trim().toLowerCase();
  if (agent === "claude") return CLAUDE_ALIASES.includes(m) || m.startsWith("claude-");
  return m in CODEX_SHORT_NAMES || Object.values(CODEX_SHORT_NAMES).includes(m);
}

/** The model a desk uses: helpers fall back to their lead's model. null means the CLI's own default. */
export function deskModel(settings: { model: string | null; helperModels?: Array<string | null> }, worker = 1): string | null {
  if (worker > 1) return settings.helperModels?.[worker - 2] ?? settings.model;
  return settings.model;
}

/** How a model reads on a desk tag or in status: as written, with the full Codex id when it was a short name. */
export function modelLabel(agent: AgentName, name: string | null): string {
  if (!name) return "default model";
  const full = resolveModel(agent, name);
  return full && full !== name ? `${name} (${full})` : name;
}
