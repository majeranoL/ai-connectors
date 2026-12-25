import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import type { StepRequest } from "../src/adapters/types.js";
import { emptyBaton } from "../src/core/baton.js";
import { Brain } from "../src/core/brain.js";
import { presetFor, SOFTWARE_TEAM_LEAN, softwareTeamLean } from "../src/core/presets.js";
import { buildPrompt, LEAN_NOTE } from "../src/core/prompts.js";
import { defaultRecipe, parseRecipe, Recipe, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import {
  describeEstimate,
  estimateFix,
  estimateRun,
  firstGuess,
  fitOrder,
  lean,
  overBudget,
  parseTokens,
  quickByDefault,
  tokensPerStep,
} from "../src/core/saving.js";
import { membersFor } from "../src/core/team.js";
import { setOnly } from "../src/core/useonly.js";
import type { RunEvent, RunState } from "../src/core/store.js";
import { runCommand, savingCommand } from "../src/cli/commands.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

function withTeam(team: Recipe["team"], saving?: Partial<Recipe["saving"]>): Recipe {
  const doc = parse(recipeToYaml(defaultRecipe()));
  doc.team = team;
  if (saving) doc.saving = saving;
  return parseRecipe(stringify(doc));
}

const leanTeam = () => softwareTeamLean([{ name: "caveman", description: "terse answers" }, { name: "writing-plans", description: "" }]).team;

const cost = (tokens: number, steps: number) => ({ claude: { usd: 0, tokens, steps }, codex: { usd: 0, tokens: 0, steps: 0 } });

describe("token saving settings", () => {
  it("leave the recipe alone when they're off", () => {
    const r = defaultRecipe();
    expect(lean(r)).toBe(r);
  });

  it("trim each run when they're on: one member per step, no helpers, shorter memory and chat", () => {
    const r = withTeam(leanTeam(), { on: true });
    r.team!.maxAtOnce = 4;
    r.agents.claude.helpers = 2;
    r.agents.codex.subagents = true;
    r.phases[0]!.maxRounds = 5;
    const l = lean(r);
    expect(l.team!.maxAtOnce).toBe(1);
    expect(l.agents.claude.helpers).toBe(0);
    expect(l.agents.codex.subagents).toBe(false);
    expect(l.brain.memoryBudget).toBe(4000);
    expect(l.chat.history).toBe(4);
    expect(l.phases[0]!.maxRounds).toBe(2);
    // The saved recipe stays as it was.
    expect(r.team!.maxAtOnce).toBe(4);
  });

  it("stay out of the recipe file until you change them", () => {
    expect(recipeToYaml(defaultRecipe())).not.toContain("saving");
    const r = defaultRecipe();
    r.saving.runTokens = 300000;
    expect(parseRecipe(recipeToYaml(r)).saving).toEqual({ on: false, runTokens: 300000, lightStart: false, oneSession: false });
  });

  it("read token counts the way people write them", () => {
    expect(parseTokens("300k")).toBe(300000);
    expect(parseTokens("1.5m")).toBe(1500000);
    expect(parseTokens("250,000")).toBe(250000);
    expect(parseTokens("none")).toBeNull();
    expect(parseTokens("lots")).toBeUndefined();
  });
});

describe("one member per step", () => {
  const team = () => withTeam(leanTeam()).team!;

  it("puts the reviewer whose job fits the work first", () => {
    expect(membersFor(fitOrder(team(), "review", "fix the docker build in the ci pipeline"), "review")[0]!.name).toBe("DevOps");
    expect(membersFor(fitOrder(team(), "review", "tidy the layout and typography of the login page"), "review")[0]!.name).toBe("Designer");
    expect(membersFor(fitOrder(team(), "code", "add an api endpoint for the database"), "code")[0]!.name).toBe("Backend");
  });

  it("keeps the lead planner first for plans", () => {
    expect(membersFor(fitOrder(team(), "plan", "add an api endpoint"), "plan")[0]!.name).toBe("PM");
  });

  it("sends small tasks as quick asks, and big ones through the plan", () => {
    const on = withTeam(leanTeam(), { on: true });
    expect(quickByDefault("fix the typo on the login page", on)).toBe(true);
    expect(quickByDefault("build a new feature: a dashboard with charts and an api", on)).toBe(false);
    expect(quickByDefault("fix the typo on the login page", defaultRecipe())).toBe(false);
  });
});

describe("a run with token saving and a Claude-only team", () => {
  it("runs each step on its own member's model, and QA checks in its own session", async () => {
    const repoDir = tempGitRepo();
    const only = presetFor(softwareTeamLean([]), "claude").team;
    const claude = new FakeAgent("claude");
    let sessions = 0;
    const answer = (output: unknown) => (req: StepRequest) => ok(output, { sessionId: req.sessionId ?? `s${++sessions}` });
    claude.then(answer(work({ plan: "Do it" })), answer(review()), answer(work({ filesChanged: ["a.txt"] })), answer(review()));
    const recipe = setOnly(withTeam(only, { on: true }), "claude").recipe;
    const state = await new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") } }).start("add a test for the empty field in the settings form", recipe);
    expect(state.status).toBe("done");
    expect(claude.calls.map((c) => [/You are ([^,]+),/.exec(c.prompt)![1], c.model])).toEqual([
      ["PM", "opus:medium"],
      ["QA", "haiku:low"],
      ["Frontend", "sonnet:medium"],
      ["QA", "haiku:low"],
    ]);
    // The builder starts fresh, and QA goes on in the session it reviewed the plan in, not in the builder's.
    expect(claude.calls.map((c) => c.sessionId)).toEqual([undefined, undefined, undefined, "s2"]);
  });
});

describe("the low-usage software team", () => {
  it("keeps Opus for planning and puts reviews on cheap models at low effort", () => {
    const byName = Object.fromEntries(SOFTWARE_TEAM_LEAN.map((m) => [m.name, m]));
    expect(byName.PM!.model).toBe("opus:medium");
    expect(byName.PM!.roles).toEqual(["plan"]);
    expect(byName.Frontend!.model).toBe("sonnet:medium");
    expect(byName.Designer!.model).toBe("haiku:low");
    expect(byName.Designer!.roles).toEqual(["review"]);
    expect(byName.QA!.model).toBe("luna:low");
    const opus = SOFTWARE_TEAM_LEAN.filter((m) => m.model.startsWith("opus"));
    expect(opus.map((m) => m.name)).toEqual(["PM"]);
  });

  it("works one member at a time, with one skill each and no caveman, since short replies are built in", () => {
    const p = softwareTeamLean([{ name: "caveman", description: "terse" }, { name: "writing-plans", description: "" }, { name: "frontend-design", description: "design ui" }]);
    expect(p.team.maxAtOnce).toBe(1);
    const pm = p.team.members.find((m) => m.name === "PM")!;
    expect(pm.skills).toEqual(["writing-plans"]);
    // Skills it doesn't name aren't added, even when they fit.
    expect(p.team.members.find((m) => m.name === "Frontend")!.skills).toEqual([]);
    expect(() => withTeam(p.team)).not.toThrow();
  });
});

describe("estimates and the budget", () => {
  it("count the steps a run will likely take", () => {
    const e = estimateRun(lean(withTeam(leanTeam(), { on: true })), 20000);
    // Plan + one review, build + one review, if every review passes.
    expect(e.steps).toBe(4);
    expect(e.most).toBeGreaterThan(e.steps);
    expect(e.tokens).toBe(80000);
    expect(e.guessed).toBe(false);
    expect(describeEstimate(e, 300000)).toContain("about 80k");
    expect(describeEstimate(e, 300000)).toContain("Your budget for this run is 300k tokens.");
  });

  it("use a first guess until the project has finished steps", () => {
    expect(tokensPerStep([], defaultRecipe())).toBeNull();
    expect(tokensPerStep([{ cost: cost(90000, 3), recipe: defaultRecipe() }], defaultRecipe())).toBe(30000);
    const e = estimateRun(defaultRecipe(), null);
    expect(e.perStep).toBe(firstGuess(defaultRecipe()));
    expect(describeEstimate(e, null)).toContain("first guess");
  });

  it("guess a first step by its start, paid again on every call, and less with a light one", () => {
    const light = Recipe.parse({ saving: { on: true, lightStart: true } });
    // Measured Dec 24: 97k for a question with a light start, 101k to 492k without.
    expect(firstGuess(light)).toBeGreaterThan(97_000 * 0.5);
    expect(firstGuess(light)).toBeLessThan(97_000 * 1.5);
    expect(firstGuess(defaultRecipe())).toBeGreaterThan(200_000);
    expect(firstGuess(defaultRecipe())).toBeLessThan(400_000);
  });

  it("go only by earlier runs that started the same way", () => {
    const light = Recipe.parse({ saving: { on: true, lightStart: true } });
    const runs = [{ cost: cost(90_000, 1), recipe: light }, { cost: cost(500_000, 1), recipe: defaultRecipe() }];
    expect(tokensPerStep(runs, light)).toBe(90_000);
    expect(tokensPerStep(runs, defaultRecipe())).toBe(500_000);
    expect(tokensPerStep(runs, Recipe.parse({ saving: { on: true, lightStart: true, oneSession: true } }))).toBeNull();
  });

  it("count a ticket in one session as that session and QA's check, with a fix round for each it may take", () => {
    const e = estimateRun(Recipe.parse({ pm: { on: true, fixRounds: 1 } }), 90_000, true);
    expect([e.steps, e.most, e.tokens, e.mostTokens]).toEqual([2, 4, 180_000, 360_000]);
  });

  it("correct the PM's guess by what finished tickets came to", () => {
    const byPrice = Recipe.parse({ pm: { on: true, countBy: "cost" } });
    const run = (tokens: number, guess: number, over: object = {}) => ({ status: "done", recipe: byPrice, pm: { tokens, guess, sizing: { estimateTokens: 1 } }, ...over }) as unknown as RunState;
    // Nothing to go by: the two measured tickets came to about twice the PM's guess, by price.
    expect(estimateFix([], byPrice)).toBe(2);
    expect(estimateFix([], defaultRecipe())).toBe(1);
    expect(estimateFix([run(90_000, 30_000), run(80_000, 20_000), run(900_000, 10_000)], byPrice)).toBe(4);
    // Runs that didn't finish, count another way or gave no guess say nothing.
    expect(estimateFix([run(90_000, 30_000), run(900_000, 10, { status: "paused" }), run(900_000, 10, { recipe: defaultRecipe() }), run(5, 0)], byPrice)).toBe(3);
    // One odd ticket can't make the next estimate absurd. A ticket from before this has only the PM's own number.
    expect(estimateFix([run(10_000_000, 10)], byPrice)).toBe(10);
    expect(estimateFix([run(60_000, 0, { pm: { tokens: 60_000, sizing: { estimateTokens: 20_000 } } })], byPrice)).toBe(3);
  });

  it("stop before a step that would likely go over, or once the budget is used", () => {
    const recipe = defaultRecipe();
    recipe.saving.runTokens = 100000;
    const state = (tokens: number, steps: number) => ({ id: "r1", recipe, cost: cost(tokens, steps) }) as unknown as RunState;
    expect(overBudget(state(30000, 1), null)).toBeNull();
    expect(overBudget(state(80000, 2), null)).toContain("next step would likely take about 40k more");
    expect(overBudget(state(120000, 3), null)).toContain("reaches your 100k-token budget");
    recipe.saving.runTokens = null;
    expect(overBudget(state(9_000_000, 3), null)).toBeNull();
  });
});

describe("a run with a budget", () => {
  it("shows the estimate, pauses before going over, and picks up with more", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const events: RunEvent[] = [];
    const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) });
    const recipe = defaultRecipe();
    recipe.saving.runTokens = 100000;
    claude.then(ok(work({ plan: "Do it" }), { tokens: 60000 }));
    const paused = await runner.start("add a greeting", recipe);
    expect(paused.status).toBe("paused");
    expect(paused.reason).toContain("next step would likely take about 60k more");
    expect(codex.calls).toHaveLength(0);
    const notes = events.filter((e) => e.type === "budget").map((e) => (e as { note: string }).note);
    expect(notes[0]).toMatch(/^This run will likely use about/);
    expect(notes.at(-1)).toMatch(/^Stopped before the next step/);

    codex.then(ok(review(), { tokens: 10000 }), ok(work({ filesChanged: ["a.txt"] }), { tokens: 10000 }));
    claude.then(ok(review(), { tokens: 10000 }));
    const done = await new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) }).resume(paused.id);
    expect(done.status).toBe("done");
    // Picking it up gave it the first budget again, on top of what it had used.
    expect(done.recipe.saving.runTokens).toBe(160000);
  });

  it("takes a new budget, or none, when you pick it up", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const recipe = defaultRecipe();
    recipe.saving.runTokens = 50000;
    claude.then(ok(work({ plan: "Do it" }), { tokens: 60000 }));
    const paused = await new Runner({ repoDir, adapters: { claude, codex } }).start("add a greeting", recipe);
    expect(paused.reason).toContain("reaches your 50k-token budget");
    codex.then(ok(review()), ok(work()));
    claude.then(ok(review()));
    const done = await new Runner({ repoDir, adapters: { claude, codex } }).resume(paused.id, { budget: null });
    expect(done.status).toBe("done");
    expect(done.recipe.saving.runTokens).toBeNull();
  });
});

describe("what each member reads with token saving", () => {
  it("keeps rules whole but only the lessons that fit the task", async () => {
    const repoDir = tempDir();
    const brain = new Brain(repoDir, { vault: null, folder: "AI Office", memoryBudget: 4000, agentFiles: false, learn: true, keepSent: true });
    await brain.ensure();
    const mem = join(repoDir, ".ai-connectors", "brain", "AI Office", "Memory");
    mkdirSync(mem, { recursive: true });
    writeFileSync(join(mem, "Conventions.md"), "# Conventions\n\n- Use pnpm, not npm\n");
    writeFileSync(join(mem, "Lessons.md"), "# Lessons\n\n- The checkout page needs the stripe key\n- Database migrations run with make migrate\n");
    const all = await brain.readMemory();
    expect(all).toContain("stripe");
    const some = await brain.readMemory({ focus: "add a migration for the orders database table" });
    expect(some).toContain("Use pnpm");
    expect(some).toContain("Database migrations");
    expect(some).not.toContain("stripe");
  });

  it("gets a shorter baton and a note to keep things short", () => {
    const b = emptyBaton("r1", "task", new Date().toISOString());
    b.history = Array.from({ length: 12 }, (_, i) => ({ step: i + 1, phase: "build", role: "author" as const, agent: "claude", summary: `step number ${i + 1}`, at: "" }));
    const ctx = {
      task: "task",
      phase: { name: "build", kind: "build" as const, reviewer: null, maxRounds: 2, worktree: true },
      role: "author" as const,
      round: 0,
      agent: "claude" as const,
      baton: b,
      batonPath: "baton.md",
      memory: "",
      testCommand: null,
      reviewBase: null,
    };
    const full = buildPrompt(ctx);
    const short = buildPrompt({ ...ctx, lean: true });
    expect(full).toMatch(/step number 1$/m);
    expect(short).not.toMatch(/step number 1$/m);
    expect(short).toContain("step number 12");
    expect(short).toContain(LEAN_NOTE);
    expect(full).not.toContain(LEAN_NOTE);
  });
});

describe("light start", () => {
  it("is off until you turn it on, and then every step starts with only its own tools", async () => {
    for (const lightStart of [false, true]) {
      const r = Recipe.parse({ saving: { lightStart }, phases: [{ name: "build", kind: "build", author: "claude", reviewer: "claude", maxRounds: 1 }] });
      expect(parseRecipe(recipeToYaml(r)).saving.lightStart).toBe(lightStart);
      const claude = new FakeAgent("claude").then(ok(work())).then(ok(review()));
      const repoDir = tempGitRepo();
      await new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") } }).start("Add a page", r);
      expect(claude.calls.map((c) => !!c.light)).toEqual([lightStart, lightStart]);
    }
  });
});

describe("the saving command", () => {
  it("turns saving on, sets a budget and shows what a run will likely use", async () => {
    const repoDir = tempGitRepo();
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(defaultRecipe()));
    const lines: string[] = [];
    const print = (l: string) => lines.push(l);
    await savingCommand(repoDir, "on", [], print);
    await savingCommand(repoDir, "budget", ["300k"], print);
    const saved = parseRecipe(readFileSync(join(repoDir, "ai-connectors.yaml"), "utf8"));
    expect(saved.saving).toEqual({ on: true, runTokens: 300000, lightStart: false, oneSession: false });
    expect(lines.join("\n")).toContain("Token saving: on. Budget per run: 300k tokens.");
    expect(lines.join("\n")).toContain("A quick ask:");
    await expect(savingCommand(repoDir, "budget", ["lots"], print)).rejects.toThrow("300k");
  });

  it("runs a small task as a quick ask when saving is on", async () => {
    const repoDir = tempGitRepo();
    const r = defaultRecipe();
    r.saving.on = true;
    writeFileSync(join(repoDir, "ai-connectors.yaml"), recipeToYaml(r));
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    codex.then(ok(work({ filesChanged: ["a.txt"] })));
    claude.then(ok(review()));
    const lines: string[] = [];
    const state = await runCommand(repoDir, "fix the typo in the readme", { adapters: { claude, codex } }, (l) => lines.push(l));
    expect(state.status).toBe("done");
    expect(state.recipe.phases.map((p) => p.name)).toEqual(["quick"]);
    expect(lines.join("\n")).toContain("Add --full");
  });
});
