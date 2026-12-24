// Changes to the team that need your yes first. The app and the terminal save through the same check, so neither can
// go around it: a change that needs a yes is refused with the question, and goes through once its id comes back.
import { settleOffices } from "./officeai.js";
import { RecipeError, type Recipe } from "./recipe.js";

export interface Ask {
  /** What a yes is for. Sent back in allow. */
  id: string;
  title: string;
  text: string;
  points: string[];
  /** A sentence to tick before the button works. */
  tick: string | null;
  yes: string;
  no: string;
}

export class NeedsYes extends RecipeError {
  constructor(readonly ask: Ask) {
    super(ask.title);
  }
}

/** The team as it may be saved: a PM on another AI takes its office along. Throws NeedsYes, or a RecipeError with what's wrong. */
export function checkChange(before: Recipe, after: Recipe, allow: readonly string[] = []): Recipe {
  const { recipe, moves, problem } = settleOffices(before, after);
  if (problem) throw new RecipeError(problem);
  for (const m of moves) {
    const id = `move:${m.office.id}:${m.ai}`;
    if (allow.includes(id)) continue;
    throw new NeedsYes({
      id,
      title: `Move ${m.office.name} to ${m.ai}?`,
      text: "Everyone in an office works on its project manager's AI, so they move too:",
      points: m.lines,
      tick: null,
      yes: "Move the office",
      no: "Leave it as it is",
    });
  }
  return recipe;
}
