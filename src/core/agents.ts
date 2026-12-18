// Who the agents are: the two built in (Claude and Codex) and any the person adds under agents in
// ai-connectors.yaml. Labels and kinds are kept here so prompts, logs, the terminal and the app can
// name an agent by its id without passing the recipe around.
import { resolveProvider, type ProviderSettings } from "./providers.js";
import type { AgentName } from "./schemas.js";

/**
 * What runs an agent: Claude Code, Codex, or a provider's OpenAI-style API (text only: it plans,
 * reviews and answers, but can't edit files). Claude Code pointed at a provider runs that provider's models.
 */
export type AdapterType = "claude" | "codex" | "custom-api";
export const ADAPTER_TYPES: readonly AdapterType[] = ["claude", "codex", "custom-api"];

export interface AgentInfo {
  id: AgentName;
  type: AdapterType;
  label: string;
  /** The provider id, for an agent that runs on one. */
  provider: string | null;
  providerLabel: string | null;
}

const BUILT_IN: Record<string, AgentInfo> = {
  claude: { id: "claude", type: "claude", label: "Claude", provider: null, providerLabel: null },
  codex: { id: "codex", type: "codex", label: "Codex", provider: null, providerLabel: null },
};

const known = new Map<string, AgentInfo>();

/** What a recipe entry needs for its kind and label. */
export interface AgentEntry {
  type?: AdapterType | undefined;
  provider?: string | undefined;
  label?: string | undefined;
}

/**
 * An entry's kind: what it says, or for claude and codex their own kind. An entry with a provider and
 * no type runs through Claude Code when the provider has an Anthropic-style address, else through its API.
 */
export function agentType(id: string, entry: AgentEntry, providers: Record<string, ProviderSettings> = {}): AdapterType | null {
  if (entry.type) return entry.type;
  if (id === "claude" || id === "codex") return id;
  if (entry.provider) return resolveProvider(entry.provider, providers)?.anthropicUrl ? "claude" : "custom-api";
  return null;
}

/** Remember the agents a recipe sets up, so their labels and kinds are known everywhere. */
export function registerAgents(agents: Record<string, AgentEntry>, providers: Record<string, ProviderSettings> = {}): void {
  for (const [id, entry] of Object.entries(agents)) {
    const type = agentType(id, entry, providers);
    if (!type) continue;
    const provider = entry.provider ? resolveProvider(entry.provider, providers) : null;
    const providerLabel = provider?.label ?? null;
    const label = entry.label ?? BUILT_IN[id]?.label ?? (providerLabel ? `${providerLabel} (${id})` : id);
    known.set(id, { id, type, label, provider: entry.provider ?? null, providerLabel });
  }
}

export function agentInfo(id: AgentName): AgentInfo {
  return known.get(id) ?? BUILT_IN[id] ?? { id, type: "custom-api", label: id, provider: null, providerLabel: null };
}

/** "Claude", "Codex", or the label of an agent the person added. */
export function labelOf(id: AgentName): string {
  return agentInfo(id).label;
}

/** What runs it, in words: "Claude Code", "Codex", "Claude Code on DeepSeek" or "the Kimi API". */
export function toolName(id: AgentName): string {
  const a = agentInfo(id);
  if (a.type === "codex") return "Codex";
  if (a.type === "claude") return a.providerLabel ? `Claude Code on ${a.providerLabel}` : "Claude Code";
  return `the ${a.providerLabel ?? a.label} API`;
}

/** True for an agent that can edit files and run commands: Claude Code (on any provider) and Codex. */
export function canEdit(id: AgentName): boolean {
  return agentInfo(id).type !== "custom-api";
}

/** Labels by agent id, for code that reads them like a table. Unknown ids read as themselves. */
export const AGENT_LABEL: Record<AgentName, string> = new Proxy({} as Record<AgentName, string>, {
  get: (_t, key) => (typeof key === "string" ? labelOf(key) : undefined),
});
