import { describe, expect, it } from "vitest";
import { usePlan } from "../src/core/plans.js";
import { defaultRecipe, parseRecipe, recipeToYaml, starterRecipe } from "../src/core/recipe.js";

describe("the plan choice", () => {
  it("starts new projects on Pro, and keeps it in the file", () => {
    for (const r of [starterRecipe(), parseRecipe(recipeToYaml(starterRecipe()))]) {
      expect(r.saving).toEqual({ on: true, runTokens: null, lightStart: false, oneSession: false });
      expect(r.pm).toMatchObject({ on: false, limits: { small: 300_000, normal: 2_000_000 }, pmModel: "sonnet", workerModel: "sonnet" });
    }
  });

  it("leaves a project from before as it was", () => {
    const old = parseRecipe("version: 1\n");
    expect([old.saving.on, old.pm.limits, old.pm.pmModel]).toEqual([false, { small: 500_000, normal: 4_000_000 }, "sonnet"]);
  });

  it("sets Max without touching anything else", () => {
    const r = defaultRecipe();
    r.pm.on = true;
    r.saving.runTokens = 9;
    expect(usePlan(r, "max")).toEqual({ ...r, saving: { ...r.saving, on: false, runTokens: 9 }, pm: { ...r.pm, pmModel: "opus", workerModel: "sonnet", limits: { small: 500_000, normal: 4_000_000 } } });
  });
});
