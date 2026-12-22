import type { Recipe } from "./recipe.js";

/** What the plan choice in Settings sets, all at once. Any other mix of these is "My own". */
export const PLANS = {
  pro: { saving: true, pmModel: "sonnet", workerModel: "sonnet", small: 300_000, normal: 2_000_000 },
  max: { saving: false, pmModel: "opus", workerModel: "sonnet", small: 500_000, normal: 4_000_000 },
} as const;

/** The recipe with a plan's settings. PM mode stays on or off as it was, and models set on the Team page still win. */
export function usePlan(recipe: Recipe, plan: keyof typeof PLANS): Recipe {
  const { saving, pmModel, workerModel, small, normal } = PLANS[plan];
  return { ...recipe, saving: { ...recipe.saving, on: saving }, pm: { ...recipe.pm, pmModel, workerModel, limits: { small, normal } } };
}
