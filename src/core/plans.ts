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

/** Which plan choice the recipe's settings come to, or null for a mix of your own. The Settings page works it out the same way. */
export function planOf(recipe: Recipe): PlanName | null {
  const { saving, pm, usage } = recipe;
  const fits = (p: (typeof PLANS)[PlanName]) =>
    saving.on === p.saving && saving.lightStart === p.lightStart && saving.oneSession === p.oneSession && pm.pmModel === p.pmModel && pm.workerModel === p.workerModel &&
    pm.qaModel === p.qaModel && pm.countBy === p.countBy && pm.limits.small === p.small && pm.limits.normal === p.normal && (usage.pauseTicketAt ?? p.pauseTicketAt) === p.pauseTicketAt;
  return (Object.keys(PLANS) as PlanName[]).find((k) => fits(PLANS[k])) ?? null;
}
