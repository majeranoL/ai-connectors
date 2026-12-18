// One AI only: for someone with a Claude plan and no Codex (or the other way round).
// With recipe.only set, every step, review and chat message goes to that agent; reviews still
// happen, in a fresh session, so the reviewer doesn't grade its own work from memory.
import { splitModel } from "./models.js";
import type { Recipe, TeamMember } from "./recipe.js";
import { type AgentName, AGENTS } from "./schemas.js";

export const AGENT_LABEL: Record<AgentName, string> = { claude: "Claude", codex: "Codex" };

/** The closest model on the other CLI, by how strong and how cheap it is. */
const SWAP_MODEL: Record<AgentName, Record<string, string>> = {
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
  const moved = name ? SWAP_MODEL[to][key] ?? null : null;
  if (!moved && !effort) return null;
  return effort ? `${moved ?? ""}:${effort}` : moved;
}

/** A team member moved onto the given CLI, with the closest model. Members already there stay as they are. */
export function moveMember(m: TeamMember, to: AgentName): TeamMember {
  if (m.cli === to) return m;
  return { ...m, cli: to, model: moveModel(m.model, to) };
}

/** The agents a recipe actually uses: the only one, the team's CLIs, or whoever the steps and chat name. */
export function agentsUsed(recipe: Pick<Recipe, "phases" | "team" | "chat"> & { only?: AgentName | null }): AgentName[] {
  if (recipe.only) return [recipe.only];
  const used = new Set<AgentName>();
  if (recipe.team) {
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
  return AGENTS.filter((a) => used.has(a));
}

/** True when the agent can take work over from the other one when it hits a limit. */
export function canSwapTo(recipe: Recipe, agent: AgentName): boolean {
  return recipe.swapOnLimit && agentsUsed(recipe).includes(agent);
}

/**
 * With only one agent: every step's author and reviewer, and who answers and changes in chat,
 * become that agent. A team stays as written; the recipe check refuses members on the other CLI.
 */
interface SoloShape {
  only?: AgentName | null;
  phases: Array<{ author?: AgentName | null; reviewer?: AgentName | null }>;
  chat: { answer: AgentName | "auto"; change: AgentName | "auto" };
}

export function solo<R extends SoloShape>(recipe: R): R {
  const only = recipe.only;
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
  const a = recipe.only;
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
  const other = only === "claude" ? "Codex" : "Claude";
  return `Only ${AGENT_LABEL[only]}: every step and every review uses ${AGENT_LABEL[only]}, so ${other} doesn't need to be installed. Each review starts a fresh session, so the checker hasn't seen the work being written.`;
}
