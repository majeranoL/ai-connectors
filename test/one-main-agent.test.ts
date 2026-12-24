import { afterEach, describe, expect, it } from "vitest";
import { aiOf, joinMain, mainMember, notOnOneAgent, oneAgentEach, settleOffices } from "../src/core/officeai.js";
import { crewOf, pmProblem, SizingReport, sizingPrompt, pmSettings } from "../src/core/pm.js";
import { worksAsOne } from "../src/core/onesession.js";
import { Recipe, recipeToYaml, parseRecipe, starterRecipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { FakeAgent, ok, tempDir, tempGitRepo } from "./helpers.js";
import type { StepRequest } from "../src/adapters/types.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { teamCommand } from "../src/cli/commands.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { loadRecipe, RECIPE_FILE } from "../src/core/recipe.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const M = (name: string, roles: string[], agent = "claude", more: object = {}) => ({ name, roles, agent, ...more });
const team = (...members: object[]) => Recipe.parse({ pm: { on: true }, team: { members } });
const clis = (r: Recipe) => r.team!.members.map((m) => `${m.name}:${m.cli}:${m.model}`);

describe("the office's main agent", () => {
  it("is the lead planner, else the first planner, else the first who does the work", () => {
    const two = [M("Dev", ["code"]), M("Pia", ["plan"]), M("Mia", ["plan"])];
    expect(mainMember(team(...two), "dev")!.name).toBe("Pia");
    expect(mainMember(Recipe.parse({ team: { members: two, leadPlanner: "Mia" } }), "dev")!.name).toBe("Mia");
    expect(mainMember(team(M("Rev", ["review"]), M("Dev", ["code"])), "dev")!.name).toBe("Dev");
    expect(mainMember(Recipe.parse({ team: { members: [] } }), "dev")).toBeNull();
  });

  it("can't be one on a plain chat API while someone else can change files", () => {
    const r = Recipe.parse({ agents: { api: { provider: "kimi", type: "custom-api" } }, team: { members: [M("Pia", ["plan"], "api"), M("Dev", ["code"])] } });
    expect(mainMember(r, "dev")!.name).toBe("Dev");
  });

  it("works alone: one session plans and builds, with nobody to hand work to", async () => {
    const r = team(M("Mia", ["plan"]));
    const crew = crewOf(r)!;
    expect(pmProblem(r)).toBeNull();
    expect(worksAsOne(r, crew)).toBe(true);
    const claude = new FakeAgent("claude").then((req: StepRequest) =>
      ok({ outcome: "done", size: "normal", why: "", touches: [], plan: "", questions: [], estimateTokens: 0, summary: "Built.", filesChanged: ["a.txt"], decisions: [], lessons: [], commit: "", ...(req.agents && { ticks: [] }) }, { sessionId: "s1", tokens: 1000 }),
    );
    const state = await new Runner({ repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") } }).start("T-1", r, { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(1);
    expect(claude.calls[0]!.agents).toEqual({});
    expect(claude.calls[0]!.tools).toContain("Edit");
    expect(claude.calls[0]!.prompt).toMatch(/^You are Mia, the one agent of this AI office/);
  });

  it("hands a normal ticket to its developer, and keeps small ones", () => {
    const r = team(M("Mia", ["plan"]), M("Dev", ["code"]));
    expect(worksAsOne(r, crewOf(r)!)).toBe(false);
    expect(pmSettings(r).pmBuildsNormal).toBe(false);
    const p = sizingPrompt({ task: "x", crew: crewOf(r)!, settings: pmSettings(r), memory: "", forced: null, feedback: null });
    expect(p).toMatch(/small: you make the change alone/);
    expect(p).toMatch(/normal: one dev builds it\. Limit/);
    expect(SizingReport).toBeDefined();
  });

  it("runs tickets in a new project from the start", () => {
    expect(starterRecipe().pm.on).toBe(true);
  });
});

describe("one AI for each office", () => {
  it("counts a provider's strong and fast agents as one AI", () => {
    Recipe.parse({ agents: { "ds-pro": { provider: "deepseek" }, "ds-flash": { provider: "deepseek" } } });
    expect(aiOf("ds-pro")).toBe(aiOf("ds-flash"));
    expect(aiOf("claude")).not.toBe(aiOf("codex"));
  });

  it("moves the whole office with its PM, to the closest models, and says who goes", () => {
    const before = team(M("Mia", ["plan"], "claude", { model: "opus" }), M("Dev", ["code"], "claude", { model: "sonnet:medium" }), M("Quinn", ["review"], "claude", { model: "haiku" }));
    const after = structuredClone(before);
    Object.assign(after.team!.members[0]!, { cli: "codex", model: "astra" });
    const s = settleOffices(before, after);
    expect(s.problem).toBeNull();
    expect(s.moves).toHaveLength(1);
    expect(s.moves[0]!.lines).toHaveLength(2);
    expect(s.moves[0]!.lines[0]).toMatch(/^Dev: .*Sonnet.* on Claude to .*Astra.* on Codex$/i);
    expect(clis(s.recipe)).toEqual(["Mia:codex:astra", "Dev:codex:astra:medium", "Quinn:codex:luna"]);
    // What was sent stays as it was.
    expect(after.team!.members[1]!.cli).toBe("claude");
    expect(parseRecipe(recipeToYaml(s.recipe)).team!.members).toHaveLength(3);
  });

  it("lets go of Only Claude when the office moves to Codex", () => {
    const before = Recipe.parse({ only: "claude", pm: { on: true }, team: { members: [M("Mia", ["plan"]), M("Dev", ["code"])] } });
    const after = structuredClone(before);
    after.team!.members[0]!.cli = "codex";
    const s = settleOffices(before, after);
    expect(s.recipe.only).toBeNull();
    expect(() => parseRecipe(recipeToYaml(s.recipe))).not.toThrow();
  });

  it("refuses a worker on another AI than its PM, new or changed", () => {
    const before = team(M("Mia", ["plan"]), M("Dev", ["code"]));
    const added = structuredClone(before);
    added.team!.members.push({ ...structuredClone(before.team!.members[1]!), name: "Rex", cli: "codex" });
    expect(settleOffices(before, added).problem).toMatch(/Everyone in Development works on Mia's AI, Claude\. Put Rex on Claude too/);
    const changed = structuredClone(before);
    changed.team!.members[1]!.cli = "codex";
    expect(settleOffices(before, changed).problem).toMatch(/Put Dev on Claude too/);
  });

  it("refuses a PM on a plain chat API", () => {
    const base = { agents: { api: { provider: "kimi", type: "custom-api" } }, pm: { on: true } };
    const before = Recipe.parse({ ...base, team: { members: [M("Mia", ["plan"])] } });
    const after = Recipe.parse({ ...base, team: { members: [M("Mia", ["plan"], "api")] } });
    expect(settleOffices(before, after).problem).toMatch(/can't change files, so Mia can't lead Development/);
  });

  it("leaves an office that mixes AIs as it is, until you put it on one", () => {
    const mixed = team(M("Mia", ["plan"]), M("Dev", ["code"], "codex", { model: "astra" }));
    expect(notOnOneAgent(mixed).map((o) => o.id)).toEqual(["dev"]);
    const renamed = structuredClone(mixed);
    renamed.team!.members[0]!.about = "Plans.";
    expect(settleOffices(mixed, renamed)).toMatchObject({ problem: null, moves: [] });
    const one = oneAgentEach({ ...mixed, pm: { ...mixed.pm, on: false } });
    expect(clis(one.recipe)).toEqual(["Mia:claude:null", "Dev:claude:sonnet"]);
    expect(one.recipe.pm.on).toBe(true);
    expect(one.lines).toHaveLength(2);
    expect(notOnOneAgent(one.recipe)).toEqual([]);
    expect(notOnOneAgent(mixed)).toHaveLength(1);
  });

  it("keeps each office to its own AI", () => {
    const r = Recipe.parse({
      pm: { on: true },
      offices: [{ id: "dev", name: "Software", flow: "development" }, { id: "social", name: "Social", flow: "simple" }],
      team: { members: [M("Mia", ["plan"]), M("Dev", ["code"]), M("Sol", ["plan", "code"], "codex", { office: "social" }), M("Pat", ["code"], "claude", { office: "social" })] },
    });
    expect(notOnOneAgent(r).map((o) => o.id)).toEqual(["social"]);
    expect(joinMain(r, "social")).toHaveLength(1);
    expect(r.team!.members.map((m) => m.cli)).toEqual(["claude", "claude", "codex", "codex"]);
  });
});

describe("two offices on one Claude account", () => {
  it("each run in a session of their own", async () => {
    const r = Recipe.parse({
      pm: { on: true },
      offices: [{ id: "dev", name: "Software", flow: "development" }, { id: "shop", name: "Shop", flow: "development" }],
      team: { members: [M("Mia", ["plan"]), M("Sam", ["plan"], "claude", { office: "shop" })] },
    });
    const { startInOffice } = await import("../src/core/offices.js");
    const repo = tempGitRepo();
    let n = 0;
    const answer = () => ok({ outcome: "done", size: "small", why: "", touches: [], plan: "", questions: [], estimateTokens: 0, summary: "Built.", filesChanged: [], decisions: [], lessons: [], commit: "" }, { sessionId: `s${++n}`, tokens: 10 });
    const claude = new FakeAgent("claude").then(answer, answer);
    const run = (office: string) => startInOffice(new Runner({ repoDir: repo, adapters: { claude, codex: new FakeAgent("codex") } }), repo, "T", r, office, { pm: { size: "small" } });
    const [a, b] = [await run("dev"), await run("shop")];
    expect(claude.calls.map((c) => c.sessionId)).toEqual([undefined, undefined]);
    expect(Object.values(a.sessions)).toEqual(["s1"]);
    expect(Object.values(b.sessions)).toEqual(["s2"]);
    expect(claude.calls[1]!.prompt).toMatch(/You are Sam/);
  });
});

describe("changing it from the terminal and the app", () => {
  const start = async (members: object[]) => {
    const dir = tempGitRepo();
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(team(...members)));
    return dir;
  };
  const two = [M("Mia", ["plan"], "claude", { model: "sonnet" }), M("Dev", ["code"], "claude", { model: "sonnet" })];

  it("asks in the terminal before a PM takes its office to another AI", async () => {
    const dir = await start(two);
    const out: string[] = [];
    await expect(teamCommand(dir, "ai", ["Mia", "codex"], {}, (l) => out.push(l))).rejects.toThrow(/Nothing was changed\. Move Development to Codex\? Add --yes/);
    await expect(teamCommand(dir, "ai", ["Mia", "codex"], {}, () => {}, async () => "")).rejects.toThrow("Nothing was changed.");
    expect((await loadRecipe(dir)).team!.members.map((m) => m.cli)).toEqual(["claude", "claude"]);
    expect(out.join("\n")).toMatch(/Dev: sonnet on Claude to astra .*on Codex/);
    await teamCommand(dir, "ai", ["Mia", "codex"], {}, () => {}, async () => "yes");
    expect((await loadRecipe(dir)).team!.members.map((m) => m.cli)).toEqual(["codex", "codex"]);
    await expect(teamCommand(dir, "ai", ["Dev", "claude"], { yes: true }, () => {})).rejects.toThrow(/Everyone in Development works on Mia's AI, Codex/);
  });

  it("puts a team that mixes AIs on one main agent", async () => {
    const dir = await start([two[0]!, { ...two[1]!, agent: "codex", model: "astra" }]);
    const out: string[] = [];
    await teamCommand(dir, "one-agent", [], {}, (l) => out.push(l));
    expect(out[0]).toMatch(/one main agent now:\n {2}Dev: /);
    expect((await loadRecipe(dir)).team!.members.map((m) => m.cli)).toEqual(["claude", "claude"]);
  });

  // Codex has no plan the app can read, so there Dev needs a yes of its own.
  it("has the app's server ask too, whatever the page sends", async () => {
    const dir = await start(two);
    app = await startApp({ configDir: tempDir(), key: "k" });
    const { id } = await app.engine.addProject(dir);
    const recipe = structuredClone((await app.engine.settings(id)).recipe);
    recipe.team!.members[0]!.cli = "codex";
    recipe.team!.members[0]!.model = "astra";
    const put = async (body: unknown) => {
      const r = await fetch(`${app!.origin}/api/projects/${id}/settings`, { method: "PUT", headers: { cookie: "aic_key=k", origin: app!.origin, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as { code?: string; ask?: { id: string; points: string[] }; recipe?: { team: { members: Array<{ cli: string }> } }; mains?: unknown; mixed?: unknown } };
    };
    const no = await put({ recipe });
    expect(no).toMatchObject({ status: 409, body: { code: "ask", ask: { id: "move:dev:Codex", points: [expect.stringContaining("Dev: ")] } } });
    expect((await loadRecipe(dir)).team!.members[0]!.cli).toBe("claude");
    const yes = await put({ recipe, allow: [no.body.ask!.id, "worker:Dev"] });
    expect(yes.status).toBe(200);
    expect(yes.body.recipe!.team.members.map((m) => m.cli)).toEqual(["codex", "codex"]);
    expect(yes.body).toMatchObject({ mains: { dev: { name: "Mia", cli: "codex" } }, mixed: [] });
  });
});
