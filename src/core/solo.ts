// One AI only: for someone with a Claude plan and no Codex (or the other way round).
// With recipe.only set, every step, review and chat message goes to that agent; reviews still
// happen, in a fresh session, so the reviewer doesn't grade its own work from memory.
import { splitModel } from "./models.js";
import type { Recipe, TeamMember } from "./recipe.js";
import { type AgentName, AGENTS } from "./schemas.js";
import { AGENT_LABEL } from "./agents.js";
import { resolveProvider } from "./providers.js";

export { AGENT_LABEL } from "./agents.js";

/** The closest model on the other CLI, by how strong and how cheap it is. */
const SWAP_MODEL: Record<string, Record<string, string>> = {
  // Codex model -> Claude model
  claude: { astra: "sonnet", sol: "opus", terra: "sonnet", luna: "haiku" },
  // Claude model -> Codex model
  codex: { opus: "sol", fable: "sol", best: "sol", sonnet: "astra", haiku: "luna", opusplan: "sol" },
};

/** A model on one CLI, moved to the closest model on the other. The effort stays; an unknown model becomes the CLI's default. */
export function moveModel(model: string | null, to: AgentName): string | null {
  if (!model) return null;
  const { model: name, effort } = splitModel(model);
  const key = (name ?? "").toLowerCase().replace(/^gpt-[\d.]+-/, "").replace(/^claude-/, "").replace(/-[\d-]+$/, "");
  const moved = name ? SWAP_MODEL[to]?.[key] ?? null : null;
  if (!moved && !effort) return null;
  return effort ? `${moved ?? ""}:${effort}` : moved;
}

/** A team member moved onto the given CLI, with the closest model. Members already there stay as they are. */
export function moveMember(m: TeamMember, to: AgentName): TeamMember {
  if (m.cli === to) return m;
  return { ...m, cli: to, model: moveModel(m.model, to) };
}

/** The agents a recipe actually uses: the only one, the team's agents, or whoever the steps and chat name. Built-ins first, then the rest in recipe order. */
export function agentsUsed(
  recipe: Pick<Recipe, "phases" | "team" | "chat"> & { only?: AgentName | null; agents?: Record<string, { provider?: string | undefined }> },
): AgentName[] {
  const used = new Set<AgentName>();
  if (recipe.only) {
    const agents = recipe.agents ?? {};
    if (agents[recipe.only] || !recipe.agents) return [recipe.only];
    // Only one provider: every agent on it that the team or the steps use.
    const onProvider = Object.keys(agents).filter((id) => agents[id]!.provider === recipe.only);
    if (recipe.team) for (const m of recipe.team.members) if (onProvider.includes(m.cli)) used.add(m.cli);
    if (!used.size && onProvider[0]) used.add(onProvider[0]);
  } else if (recipe.team) {
    for (const m of recipe.team.members) used.add(m.cli);
  } else {
    for (const p of recipe.phases) {
      if (p.author) used.add(p.author);
      if (p.reviewer) used.add(p.reviewer);
    }
    for (const s of [recipe.chat.answer, recipe.chat.change]) {
      if (s === "auto") AGENTS.forEach((a) => used.add(a));
      else used.add(s);
    }
  }
  const order = [...AGENTS, ...Object.keys(recipe.agents ?? {}).filter((id) => !AGENTS.includes(id))];
  return [...order.filter((a) => used.has(a)), ...[...used].filter((a) => !order.includes(a))];
}

/** True when the agent can take work over from the other one when it hits a limit. */
export function canSwapTo(recipe: Recipe, agent: AgentName): boolean {
  return recipe.swapOnLimit && agentsUsed(recipe).includes(agent);
}

/**
 * Who takes work over from this agent near a limit, in order: the recipe's usage.fallback list, or
 * else every other agent the recipe uses, in order. With only Claude and Codex, that's the other one.
 */
export function fallbackOrder(recipe: Recipe, agent: AgentName): AgentName[] {
  const used = agentsUsed(recipe);
  // Agents named in usage.fallback count even when no step names them: that's what the list is for.
  const ok = (a: AgentName) => (recipe.usage.fallback ? !!recipe.agents?.[a] && (!recipe.only || used.includes(a) || recipe.agents[a]?.provider === recipe.only) : used.includes(a));
  const list = recipe.usage.fallback ?? used;
  return list.filter((a, i) => a !== agent && list.indexOf(a) === i && ok(a));
}

/**
 * With only one agent: every step's author and reviewer, and who answers and changes in chat,
 * become that agent. A team stays as written; the recipe check refuses members on the other CLI.
 */
interface SoloShape {
  only?: AgentName | null;
  agents?: Record<string, { provider?: string | undefined }>;
  phases: Array<{ author?: AgentName | null; reviewer?: AgentName | null }>;
  chat: { answer: AgentName | "auto"; change: AgentName | "auto" };
}

/** The agent that runs the steps with only set: the agent it names, or the first agent on the provider it names. */
function soloAgent(recipe: Pick<SoloShape, "only" | "agents">): AgentName | null {
  if (!recipe.only) return null;
  const agents = recipe.agents ?? {};
  if (agents[recipe.only] || !recipe.agents) return recipe.only;
  return Object.keys(agents).find((id) => agents[id]!.provider === recipe.only) ?? recipe.only;
}

export function solo<R extends SoloShape>(recipe: R): R {
  // A provider name means its first agent runs the steps; a team keeps each member on its own agent.
  const only = soloAgent(recipe);
  if (!only) return recipe;
  return {
    ...recipe,
    phases: recipe.phases.map((p) => ({
      ...p,
      ...(p.author ? { author: only } : {}),
      ...(p.reviewer ? { reviewer: only } : {}),
    })),
    chat: { ...recipe.chat, answer: only, change: only },
  } as R;
}

/** Steps that look like the built-in ones moved onto one agent: both written by and checked by that agent. */
export function looksSoloDefault(recipe: Recipe): boolean {
  const a = soloAgent(recipe);
  return (
    !!a &&
    recipe.phases.length === 2 &&
    recipe.phases[0]!.kind === "plan" &&
    recipe.phases[1]!.kind === "build" &&
    recipe.phases.every((p) => p.author === a && (p.reviewer === a || p.reviewer === null))
  );
}

/** What the person is told about running with one AI. */
export function soloNote(only: AgentName): string {
  if (only !== "claude" && only !== "codex") {
    const name = AGENT_LABEL[only] === only ? (resolveProvider(only)?.label ?? only) : AGENT_LABEL[only];
    return `Only ${name}: every step and every review uses ${name}, so Claude and Codex plans aren't needed. Each review starts a fresh session, so the checker hasn't seen the work being written.`;
  }
  const other = only === "claude" ? "Codex" : "Claude";
  return `Only ${AGENT_LABEL[only]}: every step and every review uses ${AGENT_LABEL[only]}, so ${other} doesn't need to be installed. Each review starts a fresh session, so the checker hasn't seen the work being written.`;
}
