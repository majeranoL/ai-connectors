import type { Recipe } from "./recipe.js";

/** What the plan choice in Settings sets, all at once. Any other mix of these is "My own". */
export const PLANS = {
  pro: { saving: true, lightStart: true, oneSession: true, pmModel: "sonnet", workerModel: "sonnet", qaModel: "haiku", countBy: "cost", small: 200_000, normal: 600_000, pauseTicketAt: 5 },
  max: { saving: false, lightStart: false, oneSession: false, pmModel: "opus", workerModel: "sonnet", qaModel: null, countBy: "tokens", small: 500_000, normal: 4_000_000, pauseTicketAt: null },
} as const;
export type PlanName = keyof typeof PLANS;

/** The recipe with a plan's settings. PM mode stays on or off as it was, and models set on the Team page still win. */
export function usePlan(recipe: Recipe, plan: PlanName): Recipe {
  const { saving: on, lightStart, oneSession, pmModel, workerModel, qaModel, countBy, small, normal, pauseTicketAt } = PLANS[plan];
  return { ...recipe, usage: { ...recipe.usage, pauseTicketAt }, saving: { ...recipe.saving, on, lightStart, oneSession }, pm: { ...recipe.pm, pmModel, workerModel, qaModel, countBy, limits: { small, normal } } };
}
