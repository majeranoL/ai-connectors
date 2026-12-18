// One adapter for every agent a recipe sets up: Claude and Codex always, plus each agent the person
// added, as Claude Code on a provider or as a provider's plain API.
import { agentType } from "../core/agents.js";
import { resolveProvider } from "../core/providers.js";
import type { Recipe } from "../core/recipe.js";
import { ClaudeAdapter } from "./claude.js";
import { CodexAdapter } from "./codex.js";
import { CustomApiAdapter } from "./custom-api.js";
import type { Exec } from "./process.js";
import type { AgentAdapter, Adapters } from "./types.js";

export interface RegistryOptions {
  env?: NodeJS.ProcessEnv;
  exec?: Exec;
  fetch?: typeof fetch;
}

type Shape = Pick<Recipe, "agents" | "providers">;

/** The adapter for one agent id, or null when the recipe can't say what runs it. */
export function adapterFor(recipe: Shape, id: string, opts: RegistryOptions = {}): AgentAdapter | null {
  const a = recipe.agents[id];
  if (!a) return null;
  const type = agentType(id, a, recipe.providers);
  const provider = a.provider ? resolveProvider(a.provider, recipe.providers) : null;
  const shared = { ...(opts.exec ? { exec: opts.exec } : {}), ...(opts.env ? { env: opts.env } : {}) };
  if (type === "codex") return new CodexAdapter({ settings: a, ...(opts.exec ? { exec: opts.exec } : {}) });
  if (type === "claude") {
    return new ClaudeAdapter({ settings: a, id, provider, ...(a.label ? { label: a.label } : {}), ...shared });
  }
  if (type === "custom-api" && provider) {
    return new CustomApiAdapter({
      id,
      provider,
      settings: a,
      ...(a.label ? { label: a.label } : {}),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.env ? { env: opts.env } : {}),
    });
  }
  return null;
}

/** Every agent in the recipe. The recipe check has already refused entries that can't run. */
export function makeAdapters(recipe: Shape, opts: RegistryOptions = {}): Adapters {
  const out: Record<string, AgentAdapter> = {};
  for (const id of Object.keys(recipe.agents)) {
    const adapter = adapterFor(recipe, id, opts);
    if (adapter) out[id] = adapter;
  }
  out.claude ??= new ClaudeAdapter({ settings: recipe.agents.claude });
  out.codex ??= new CodexAdapter({ settings: recipe.agents.codex });
  return out as Adapters;
}
