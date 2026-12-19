import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import type { StepRequest } from "../src/adapters/types.js";
import { describeEvent } from "../src/cli/commands.js";
import { defaultRecipe, parseRecipe, recipeToYaml, type Recipe } from "../src/core/recipe.js";
import { recipeForRoute } from "../src/core/router.js";
import { Runner } from "../src/core/runner.js";
import { RunStore, type RunEvent } from "../src/core/store.js";
import { describeTeam, phasesForTeam, teamFromAgents, teamGaps, teamNotes } from "../src/core/team.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

/** One Opus coding, one Opus planning, and Astra on Codex planning at the same time. */
function teamRecipe(over: Partial<NonNullable<Recipe["team"]>> = {}): Recipe {
  const doc = parse(recipeToYaml(defaultRecipe()));
  doc.team = {
    members: [
      { name: "Opus coder", cli: "claude", model: "opus", roles: ["code"], title: null, focus: [], skills: [], about: null },
      { name: "Opus planner", cli: "claude", model: "opus", roles: ["plan", "review"] },
      { name: "Astra", cli: "codex", model: "astra", roles: ["plan", "review"] },
    ],
    leadPlanner: "Opus planner",
    ...over,
  };
  return parseRecipe(stringify(doc));
}

function setup() {
  const repoDir = tempGitRepo();
  const claude = new FakeAgent("claude");
  const codex = new FakeAgent("codex");
  const events: RunEvent[] = [];
  const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) });
  return { repoDir, claude, codex, events, runner };
}

const who = (req: StepRequest) => /You are ([^,]+), a /.exec(req.prompt)?.[1] ?? "?";

describe("team in the settings file", () => {
  it("reads members, roles and the lead planner, and leaves old files alone", () => {
    const r = teamRecipe();
    expect(r.team!.members.map((m) => m.name)).toEqual(["Opus coder", "Opus planner", "Astra"]);
    expect(r.team!.mergePlans).toBe("auto");
    expect(r.team!.maxAtOnce).toBe(4);
    expect(defaultRecipe().team).toBeNull();
    // Round trip through YAML keeps it.
    expect(parseRecipe(recipeToYaml(r)).team).toEqual(r.team);
  });

  it("refuses duplicate names, a bad lead or a model from the other CLI, and names a step nobody can do", () => {
    const bad = (change: (doc: any) => void) => {
      const doc = parse(recipeToYaml(teamRecipe()));
      change(doc);
      return () => parseRecipe(stringify(doc));
    };
    // Nobody to code is allowed while the team is being built; a run refuses it (teamGaps).
    expect(bad((d) => (d.team.members[0].roles = ["review"]))).not.toThrow();
    const gaps = parse(recipeToYaml(teamRecipe()));
    gaps.team.members[0].roles = ["review"];
    expect(teamGaps(parseRecipe(stringify(gaps)))).toEqual([expect.stringMatching(/Nobody in the team writes code yet, so the build step can't run/)]);
    expect(bad((d) => (d.team.members[2].name = "opus planner"))).toThrow(/name/i);
    expect(bad((d) => (d.team.leadPlanner = "Opus coder"))).toThrow(/plan/);
    expect(bad((d) => (d.team.members[2].model = "opus"))).toThrow(/cli/);
  });

  it("describes the team and warns about gaps", () => {
    const r = teamRecipe();
    const lines = describeTeam(r.team!);
    expect(lines[1]).toContain("Opus planner (Claude Code");
    expect(lines[1]).toContain("lead planner");
    const noReview = teamRecipe({ members: r.team!.members.map((m) => ({ ...m, roles: m.roles.filter((x) => x !== "review") })) });
    expect(teamNotes(noReview).join(" ")).toMatch(/review/i);
  });

  it("turns the old two-agent setup into a team", () => {
    const r = defaultRecipe();
    r.agents.codex.helpers = 1;
    const team = teamFromAgents(r);
    expect(team.members.map((m) => [m.cli, m.roles])).toEqual([
      ["claude", ["plan", "review", "answer"]],
      ["codex", ["review", "code"]],
      ["codex", ["review", "code"]],
    ]);
    expect(team.leadPlanner).toBe(team.members[0]!.name);
    expect(phasesForTeam(r.phases).every((p) => p.review !== false)).toBe(true);
  });
});

describe("a run with a team", () => {
  it("has every planner plan at once, merges the plans, then builds and reviews with the right people", async () => {
    const { repoDir, claude, codex, events, runner } = setup();
    let started = 0;
    let bothStarted!: () => void;
    const together = new Promise<void>((r) => (bothStarted = r));
    // Both planners must be working at the same time: each waits until the other has started.
    const planner = (plan: string) => async () => {
      if (++started === 2) bothStarted();
      await together;
      return ok(work({ plan, summary: `Wrote ${plan}` }));
    };
    claude.then(planner("Plan A"));
    codex.then(planner("Plan B"));
    claude.then((req) => {
      expect(who(req)).toBe("Opus planner");
      expect(req.prompt).toContain('<plan by="Opus planner">');
      expect(req.prompt).toContain('<plan by="Astra">');
      return ok(work({ plan: "Plan A+B", summary: "Merged both plans" }));
    });
    // Plan review: both reviewers at once.
    claude.then(ok(review([], "Plan is fine.")));
    codex.then(ok(review([], "Agreed.")));
    // Build: the coder.
    claude.then((req) => {
      expect(who(req)).toBe("Opus coder");
      writeFileSync(join(req.cwd, "hello.txt"), "hi\n");
      return ok(work({ summary: "Added hello.txt" }));
    });
    claude.then(ok(review()));
    codex.then(ok(review()));

    const state = await runner.start("Add a hello file", teamRecipe());

    expect(state.status).toBe("done");
    expect(state.baton.plan).toBe("Plan A+B");
    // The planners and the merge ran on the team's models.
    expect(claude.calls[0]!.model).toBe("opus");
    expect(codex.calls[0]!.model).toBe("astra");
    expect(claude.calls.slice(0, 2).map(who)).toEqual(["Opus planner", "Opus planner"]);
    expect(who(codex.calls[0]!)).toBe("Astra");
    expect(events.some((e) => e.type === "plans.merged" && e.from.join() === "Opus planner,Astra" && !e.failed)).toBe(true);
    const merging = events.find((e) => e.type === "step.started" && e.merge);
    expect(merging && describeEvent(merging)).toMatch(/Opus planner .* is merging the plans/);
    // Every planner's own plan is kept with the run.
    const steps = join(new RunStore(repoDir).dir(state.id), "steps");
    expect(existsSync(steps)).toBe(true);
    expect(events.filter((e) => e.type === "step.finished" && e.role === "review").length).toBe(4);
    expect(readFileSync(join(state.worktree!.path, "hello.txt"), "utf8")).toBe("hi\n");
  });

  it("waits for you to pick a plan when merging is set to pick, then goes on with the one you chose", async () => {
    const { claude, codex, events, runner } = setup();
    claude.then(ok(work({ plan: "Plan A" })));
    codex.then(ok(work({ plan: "Plan B" })));

    const paused = await runner.start("Add a hello file", teamRecipe({ mergePlans: "pick" }));
    expect(paused.status).toBe("paused");
    expect(paused.plans?.map((p) => p.name)).toEqual(["Opus planner", "Astra"]);
    expect(paused.reason).toContain("--pick");
    await expect(runner.resume(paused.id, { pick: 3 })).rejects.toThrow();

    claude.then(ok(review()));
    codex.then(ok(review()));
    claude.then(ok(work({ summary: "Built it" })));
    claude.then(ok(review()));
    codex.then(ok(review()));
    const state = await runner.resume(paused.id, { pick: 2 });

    expect(state.status).toBe("done");
    expect(state.baton.plan).toBe("Plan B");
    expect(state.plans ?? null).toBeNull();
    expect(events.some((e) => e.type === "plan.picked" && e.name === "Astra")).toBe(true);
  });

  it("splits a build across coders on both CLIs", async () => {
    const { claude, codex, events, runner } = setup();
    const recipe = teamRecipe({
      members: [
        { name: "Planner", cli: "claude", model: null, roles: ["plan", "review"], title: null, focus: [], skills: [], about: null },
        { name: "Opus coder", cli: "claude", model: "opus", roles: ["code"], title: null, focus: [], skills: [], about: null },
        { name: "Codex coder", cli: "codex", model: null, roles: ["code", "review"], title: null, focus: [], skills: [], about: null },
      ],
      leadPlanner: null,
    });
    claude.then(
      ok(
        work({
          plan: "Two files",
          parts: [
            { title: "Greeting file", brief: "Add hello.txt", files: ["hello.txt"] },
            { title: "Farewell file", brief: "Add bye.txt", files: ["bye.txt"] },
          ],
        }),
      ),
    );
    codex.then(ok(review()));
    claude.then(ok(review()));
    claude.then((req) => {
      expect(who(req)).toBe("Opus coder");
      writeFileSync(join(req.cwd, "hello.txt"), "hi\n");
      return ok(work({ summary: "Added hello.txt" }));
    });
    codex.then((req) => {
      expect(who(req)).toBe("Codex coder");
      writeFileSync(join(req.cwd, "bye.txt"), "bye\n");
      return ok(work({ summary: "Added bye.txt" }));
    });
    // The lead coder joins the parts, then two reviewers check it.
    claude.then(ok(work({ summary: "Joined" })));
    claude.then(ok(review()));
    codex.then(ok(review()));

    const state = await runner.start("Add two files", recipe);

    expect(state.status).toBe("done");
    const split = events.find((e) => e.type === "split");
    expect(split && split.type === "split" && split.parts.map((p) => p.name)).toEqual(["Opus coder", "Codex coder"]);
    expect(existsSync(join(state.worktree!.path, "bye.txt"))).toBe(true);
  });

  it("sends chat questions to one agent with its team member's model", () => {
    const r = teamRecipe();
    const q = recipeForRoute(r, { kind: "question", agent: "codex", reviewer: null, text: "why?", reason: "" });
    expect(q.team).toBeNull();
    expect(q.agents.codex.model).toBe("astra");
    const big = recipeForRoute(r, { kind: "big", agent: "codex", reviewer: null, text: "do it", reason: "" });
    expect(big.team).not.toBeNull();
  });
});
