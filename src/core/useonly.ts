// Turning "one AI only" on and off for a project, and what the person is told about it.
import { modelLabel } from "./models.js";
import { ChatSettings, defaultRecipe, Recipe } from "./recipe.js";
import { AGENT_LABEL, looksSoloDefault, moveMember } from "./solo.js";
import type { AgentName } from "./schemas.js";

export interface OnlyChange {
  recipe: Recipe;
  /** One line per team member that moved to the other CLI, with its old and new model. */
  moved: string[];
}

/**
 * Use one AI only (claude or codex), or both again (null). Team members on the other CLI move over
 * with the closest model; a git job on the other side moves too. Turning it off puts the built-in
 * steps back when the steps are still the built-in ones moved onto one AI.
 */
export function setOnly(recipe: Recipe, only: AgentName | null): OnlyChange {
  const copy: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
  const moved: string[] = [];
  if (only) {
    const other: AgentName = only === "claude" ? "codex" : "claude";
    if (copy.team) {
      copy.team.members = copy.team.members.map((m) => {
        const next = moveMember(m, only);
        if (next !== m) moved.push(`${m.name}: ${modelLabel(m.cli, m.model)} on ${AGENT_LABEL[m.cli]} -> ${modelLabel(only, next.model)} on ${AGENT_LABEL[only]}`);
        return next;
      });
    }
    if (copy.agents[other].git) {
      copy.agents[other].git = false;
      copy.agents[only].git = true;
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

/** Read "claude", "only claude", "codex", "both", "none" or "off". undefined when it isn't one of them. */
export function parseOnly(text: string | undefined): AgentName | null | undefined {
  const t = (text ?? "").trim().toLowerCase().replace(/^only\s+/, "");
  if (t === "claude") return "claude";
  if (t === "codex") return "codex";
  if (t === "both" || t === "none" || t === "off" || t === "all") return null;
  return undefined;
}
