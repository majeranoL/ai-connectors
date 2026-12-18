// Turning "one AI only" on and off for a project, and what the person is told about it.
import { modelLabel } from "./models.js";
import { ChatSettings, defaultRecipe, onlyAgent, Recipe, RecipeError, usesOnly } from "./recipe.js";
import { looksSoloDefault, moveMember } from "./solo.js";
import { AGENT_LABEL } from "./agents.js";
import type { AgentName } from "./schemas.js";

export interface OnlyChange {
  recipe: Recipe;
  /** One line per team member that moved to the other CLI, with its old and new model. */
  moved: string[];
}

/**
 * Use one AI only (claude, codex, another agent, or every agent on one provider), or everyone again
 * (null). Team members on the other CLI move over with the closest model; a git job on the other side
 * moves too. Members moved onto another provider's agent use that agent's own model. Turning it off
 * puts the built-in steps back when the steps are still the built-in ones moved onto one AI.
 */
export function setOnly(recipe: Recipe, only: AgentName | null): OnlyChange {
  const copy: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
  const moved: string[] = [];
  if (only && only !== "claude" && only !== "codex") {
    const shape = { ...copy, only };
    const target = onlyAgent(shape);
    if (!target || (!copy.agents[only] && !Object.values(copy.agents).some((a) => a.provider === only))) {
      throw new RecipeError(`There's no agent or provider called "${only}" in this project. Add it under agents in ai-connectors.yaml first.`);
    }
    if (copy.team) {
      copy.team.members = copy.team.members.map((m) => {
        if (usesOnly(shape, m.cli)) return m;
        moved.push(`${m.name}: ${modelLabel(m.cli, m.model)} on ${AGENT_LABEL[m.cli]} -> ${AGENT_LABEL[target]}`);
        return { ...m, cli: target, model: null };
      });
    }
  } else if (only) {
    const side = only as "claude" | "codex";
    const other = side === "claude" ? "codex" : "claude";
    if (copy.team) {
      copy.team.members = copy.team.members.map((m) => {
        const next = moveMember(m, only);
        if (next !== m) moved.push(`${m.name}: ${modelLabel(m.cli, m.model)} on ${AGENT_LABEL[m.cli]} -> ${modelLabel(only, next.model)} on ${AGENT_LABEL[only]}`);
        return next;
      });
    }
    if (copy.agents[other].git) {
      copy.agents[other].git = false;
      copy.agents[side].git = true;
    }
    copy.agents[other].helpers = 0;
    copy.agents[other].helperModels = [];
  } else if (looksSoloDefault(copy)) {
    copy.phases = defaultRecipe().phases;
    const chat = ChatSettings.parse({});
    copy.chat.answer = chat.answer;
    copy.chat.change = chat.change;
  }
  copy.only = only;
  return { recipe: Recipe.parse(copy), moved };
}

/**
 * Read "claude", "only claude", "codex", "both", "none" or "off", or one of the ids in known (agents
 * and providers the project has). undefined when it isn't one of them.
 */
export function parseOnly(text: string | undefined, known: readonly string[] = []): AgentName | null | undefined {
  const t = (text ?? "").trim().toLowerCase().replace(/^only\s+/, "");
  if (t === "claude") return "claude";
  if (t === "codex") return "codex";
  if (t === "both" || t === "none" || t === "off" || t === "all") return null;
  return known.find((k) => k.toLowerCase() === t);
}
