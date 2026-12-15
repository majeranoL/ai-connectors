import { describe, expect, it } from "vitest";
import { applyReview, applyWork, emptyBaton, renderBatonMarkdown, type StepInfo } from "../src/core/baton.js";
import { stripFrontmatter } from "../src/core/brain.js";
import { buildPrompt } from "../src/core/prompts.js";
import { defaultRecipe, parseRecipe, RecipeError, recipeToYaml } from "../src/core/recipe.js";
import { Baton, jsonSchemaFor, ReviewReport, WorkReport } from "../src/core/schemas.js";
import { makeRunId } from "../src/core/store.js";
import { blocking, minor, review, work } from "./helpers.js";

const info = (over: Partial<StepInfo> = {}): StepInfo => ({
  run: "r",
  goal: "Add login",
  step: 1,
  phase: "plan",
  role: "author",
  round: 0,
  agent: "claude",
  at: "2026-12-15T00:00:00.000Z",
  ...over,
});

describe("baton", () => {
  it("collects decisions and files across steps and keeps the latest plan", () => {
    let b = emptyBaton("r", "Add login", "t");
    b = applyWork(b, info(), work({ plan: "Plan A", decisions: ["Use sessions"], filesChanged: ["a.ts"] }));
    b = applyReview(b, info({ step: 2, role: "review", round: 1, agent: "codex" }), review([blocking("No rate limit", "a.ts"), minor("Naming")]));
    expect(b.openFindings).toHaveLength(2);
    expect(b.next).toBe("Fix the 1 blocking finding below.");
    b = applyWork(b, info({ step: 3, role: "fix", round: 1 }), work({ plan: "Plan B", decisions: ["Use sessions", "Add a rate limit"], filesChanged: ["b.ts"] }));
    expect(b.plan).toBe("Plan B");
    expect(b.decisions).toEqual(["Use sessions", "Add a rate limit"]);
    expect(b.filesChanged).toEqual(["a.ts", "b.ts"]);
    expect(b.openFindings).toHaveLength(2); // still open until the next review says otherwise
    expect(b.history.map((h) => h.role)).toEqual(["author", "review", "fix"]);
    expect(Baton.safeParse(b).success).toBe(true);
  });

  it("renders readable Markdown", () => {
    let b = emptyBaton("r", "Add login", "t");
    b = applyReview(b, info({ role: "review", agent: "codex", round: 1 }), review([blocking("Missing test", "a.test.ts")]));
    const md = renderBatonMarkdown(b);
    expect(md).toContain("# Baton: Add login");
    expect(md).toContain("**blocking** `a.test.ts`: Missing test");
    expect(md).toContain("review (round 1) by **codex**");
  });
});

describe("recipe", () => {
  it("defaults to Claude plans, Codex builds, two review rounds", () => {
    const r = defaultRecipe();
    expect(r.phases.map((p) => `${p.name}:${p.author}->${p.reviewer}:${p.maxRounds}`)).toEqual(["plan:claude->codex:2", "build:codex->claude:2"]);
    expect(r.swapOnLimit).toBe(true);
    expect(r.brain.folder).toBe("AI Office");
  });

  it("round-trips through YAML", () => {
    expect(parseRecipe(recipeToYaml(defaultRecipe()))).toEqual(defaultRecipe());
  });

  it("explains what is wrong with a bad recipe", () => {
    expect(() => parseRecipe("phases:\n  - { name: x, kind: deploy, author: gemini }\n")).toThrow(RecipeError);
    try {
      parseRecipe("phases: []\nbogus: 1\n");
    } catch (err) {
      expect((err as Error).message).toContain("phases");
      expect((err as Error).message).toContain("bogus");
    }
  });
});

describe("schemas", () => {
  it("produce JSON Schemas with every field required, as OpenAI structured outputs need", () => {
    for (const schema of [jsonSchemaFor(WorkReport), jsonSchemaFor(ReviewReport)]) {
      expect(schema.type).toBe("object");
      expect(schema.additionalProperties).toBe(false);
      expect((schema.required as string[]).sort()).toEqual(Object.keys(schema.properties as object).sort());
    }
  });
});

describe("prompts", () => {
  it("tell reviewers not to edit and authors what to fix", () => {
    const recipe = defaultRecipe();
    let b = emptyBaton("r", "Add login", "t");
    b = applyReview(b, info({ role: "review", agent: "claude", phase: "build", round: 1 }), review([blocking("Breaks logout")]));
    const base = { task: "Add login", baton: b, batonPath: "/x/baton.md", memory: "", testCommand: "npm test", reviewBase: "abc123" };
    const fix = buildPrompt({ ...base, phase: recipe.phases[1]!, role: "fix", round: 1, agent: "codex" });
    expect(fix).toContain("You are Codex, working with Claude");
    expect(fix).toContain("Breaks logout");
    expect(fix).toContain("npm test");
    const rev = buildPrompt({ ...base, phase: recipe.phases[1]!, role: "review", round: 2, agent: "claude" });
    expect(rev).toContain("git diff abc123");
    expect(rev).toContain("Do not edit any files.");
  });
});

describe("helpers", () => {
  it("makes sortable, readable run ids", () => {
    expect(makeRunId("Add email login!", new Date("2026-12-15T16:20:05Z"))).toBe("20261215-162005-add-email-login");
    expect(makeRunId("???", new Date("2026-12-15T16:20:05Z"))).toBe("20261215-162005");
  });

  it("strips Obsidian frontmatter", () => {
    expect(stripFrontmatter("---\ntags: [a]\n---\nBody\n")).toBe("Body\n");
    expect(stripFrontmatter("No frontmatter")).toBe("No frontmatter");
  });
});
