import { describe, expect, it } from "vitest";
import { emptyBaton } from "../src/core/baton.js";
import { chatTurn } from "../src/core/chat.js";
import { softwareTeamLean } from "../src/core/presets.js";
import { buildPrompt, followUpPrompt } from "../src/core/prompts.js";
import { parseRecipe, Recipe, recipeToYaml } from "../src/core/recipe.js";
import { FakeAgent, ok, tempGitRepo, work } from "./helpers.js";

const ctx = {
  task: "Why can't members log in?",
  phase: { name: "answer", kind: "answer" as const, reviewer: null, maxRounds: 1, worktree: false },
  role: "author" as const,
  round: 0,
  agent: "claude" as const,
  baton: emptyBaton("r1", "task", "2026-12-24T00:00:00Z"),
  batonPath: "baton.md",
  memory: "",
  testCommand: null,
  reviewBase: null,
};

describe("short replies in the chat", () => {
  it("asks for three short sentences, in the first answer and in the ones after it", () => {
    for (const p of [buildPrompt(ctx), followUpPrompt("And on mobile?")]) {
      expect(p).toMatch(/at most 3 short sentences/);
      expect(p).toMatch(/plain words/);
      expect(p).not.toMatch(/caveman/i);
    }
  });

  it("keeps warnings, errors, lists, code and asked-for explanations whole, in both styles", () => {
    for (const replies of ["short", "caveman"] as const)
      for (const p of [buildPrompt({ ...ctx, replies }), followUpPrompt("Next?", undefined, replies)])
        for (const kept of [/warning/, /error/, /list/, /code/, /explain/]) expect(p).toMatch(kept);
  });

  it("talks caveman only when you pick it", () => {
    expect(buildPrompt({ ...ctx, replies: "caveman" })).toMatch(/caveman/i);
    expect(followUpPrompt("Next?", undefined, "caveman")).toMatch(/caveman/i);
  });

  it("leaves plans, builds and reviews alone, so commit messages never come out in caveman", () => {
    const phase = { name: "build", kind: "build" as const, reviewer: null, maxRounds: 2, worktree: true };
    for (const role of ["author", "review"] as const) {
      const p = buildPrompt({ ...ctx, phase, role, replies: "caveman" });
      expect(p).toBe(buildPrompt({ ...ctx, phase, role }));
      expect(p).not.toMatch(/caveman|at most 3 short sentences/i);
    }
  });

  it("doesn't let token saving cut an explanation you asked for to one or two sentences", () => {
    const p = buildPrompt({ ...ctx, lean: true });
    expect(p).toMatch(/Open only the files this step needs/);
    expect(p).not.toMatch(/a summary of one or two sentences/);
  });

  it("is a setting of the project, short unless you change it", () => {
    expect(Recipe.parse({}).chat.replies).toBe("short");
    expect(parseRecipe(recipeToYaml(Recipe.parse({ chat: { replies: "caveman" } }))).chat.replies).toBe("caveman");
  });

  it("reaches the AI that answers", async () => {
    for (const replies of ["short", "caveman"] as const) {
      const claude = new FakeAgent("claude").then(ok(work()));
      await chatTurn("Why is CI slow?", { repoDir: tempGitRepo(), recipe: Recipe.parse({ chat: { replies } }), adapters: { claude, codex: new FakeAgent("codex") } });
      expect(/caveman/i.test(claude.calls[0]!.prompt)).toBe(replies === "caveman");
    }
  });

  it("new low-usage teams leave out the caveman skill", () => {
    const { team } = softwareTeamLean([{ name: "caveman", description: "terse" }, { name: "writing-plans", description: "" }]);
    expect(team.members.flatMap((m) => m.skills)).toEqual(["writing-plans"]);
  });
});
