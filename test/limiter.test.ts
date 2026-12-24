import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { limitsCommand, officesCommand, runCommand, teamCommand } from "../src/cli/commands.js";
import { claudeSays } from "../src/core/claudeplan.js";
import { readSignIn } from "../src/core/connect.js";
import { Allowed, atWork, limits, loadAllowed, pastUse, planClash, saveAllowed } from "../src/core/limiter.js";
import { crewOf, needsQa, pmSettings } from "../src/core/pm.js";
import { usePlan } from "../src/core/plans.js";
import { loadRecipe, Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { RunStore } from "../src/core/store.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import type { StepRequest } from "../src/adapters/types.js";
import { FakeAgent, ok, tempDir, tempGitRepo } from "./helpers.js";

const says = (plan: "pro" | "max" | null, pays: "plan" | "key" = "plan") => vi.mocked(claudeSays).mockImplementation(async () => ({ pays, plan }));
let app: AppServer | undefined;
beforeEach(() => void says("pro"));
afterEach(async () => {
  await app?.close();
  app = undefined;
  says(null, "key");
});

const M = (name: string, roles: string[], cli = "claude", more: object = {}) => ({ name, roles, cli, ...more });
const PM = M("Mia", ["plan"]), DEV = M("Dev", ["code"]), QA = M("Quinn", ["review"], "claude", { model: "sonnet" });
const OFFICES = [{ id: "dev", name: "Software", flow: "development" }, { id: "social", name: "Social", flow: "simple" }];
const team = (members: object[], more: object = {}) => Recipe.parse({ pm: { on: true }, team: { members }, ...more });
const pro = { allowed: Allowed.parse({}), claude: { pays: "plan" as const, plan: "pro" as const } };
const allowing = (a: object) => ({ ...pro, allowed: Allowed.parse(a) });
const names = (r: Recipe) => r.team!.members.map((m) => m.name);
const project = (r: Recipe) => {
  const dir = tempGitRepo();
  writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(r));
  return dir;
};
const quiet = () => {};

describe("who works on a small plan", () => {
  it("is the main agent, who builds too, with a small check on Haiku", () => {
    const given = team([PM, DEV, QA, M("Dee", ["code"])]);
    const { recipe, resting } = atWork(given, pro);
    expect(names(recipe)).toEqual(["Mia", "Quinn"]);
    expect(recipe.team!.members[0]!.roles).toEqual(expect.arrayContaining(["plan", "code", "answer"]));
    expect(recipe.team!.members[1]).toMatchObject({ model: "haiku", roles: ["review"] });
    expect(resting.map((r) => r.name)).toEqual(["Dev", "Dee"]);
    // The saved team stays whole.
    expect(names(given)).toHaveLength(4);
    expect(given.team!.members[2]!.model).toBe("sonnet");
  });

  it("gets its check without a QA worker on the team, and none when you turn it off", () => {
    expect(names(atWork(team([PM]), pro).recipe)).toEqual(["Mia", "QA"]);
    const off = team([PM, QA], { pm: { on: true, qa: false } });
    expect(names(atWork(off, pro).recipe)).toEqual(["Mia"]);
    const sizing = { touches: ["logins"] };
    expect(needsQa("big", sizing, pmSettings(off))).toBe(false);
    expect(needsQa("big", sizing, pmSettings(team([PM, QA])))).toBe(true);
  });

  it("adds the workers you allowed, by the name they have", () => {
    const { recipe, resting } = atWork(team([PM, DEV, M("Rex", ["code"]), QA]), allowing({ workers: ["dev"] }));
    expect(names(recipe)).toEqual(["Mia", "Dev", "Quinn"]);
    expect(resting.map((r) => r.name)).toEqual(["Rex"]);
    expect(crewOf(recipe)!.devs.map((d) => d.desk.name)).toEqual(["Dev"]);
    expect(recipe.saving.oneSession).toBe(false);
  });

  it("works in one office, and in more once you allow them, one at a time", () => {
    const two = team([PM, M("Sam", ["code"], "claude", { office: "social" })], { offices: OFFICES });
    expect(atWork(two, pro)).toMatchObject({ offices: ["social"], turns: ["dev"] });
    expect(atWork(two, allowing({ offices: ["social"] }))).toMatchObject({ offices: [], turns: ["dev", "social"] });
    expect(atWork(two, allowing({ offices: ["social"], together: true })).turns).toEqual([]);
  });

  it("goes by the plan Claude Code names: no answer is Pro, a key or Max has no limit", () => {
    const r = team([PM, DEV]);
    const by = (plan: "pro" | "max" | "free" | null, pays: "plan" | "key" | null = "plan") => limits(r, "claude", { allowed: pro.allowed, claude: { pays, plan } });
    expect([by("pro"), by("free"), by(null), by(null, null), by("max"), by(null, "key")]).toEqual([true, true, true, true, false, false]);
    expect(limits(r, "codex", pro)).toBe(true);
    expect(limits(usePlan(r, "max"), "codex", pro)).toBe(false);
    expect(limits(Recipe.parse({ agents: { ds: { provider: "deepseek" } }, team: { members: [M("A", ["code"], "ds")] } }), "ds", pro)).toBe(false);
  });

  it("asks which plan is right when Settings says another one, and stays at one agent until you say", () => {
    const r = usePlan(team([PM, DEV]), "pro");
    const max = { allowed: Allowed.parse({}), claude: { pays: "plan" as const, plan: "max" as const } };
    expect(planClash(r, max)).toEqual({ claude: "max", settings: "pro" });
    expect(atWork(r, max).resting).toHaveLength(1);
    const said = (use: string) => ({ ...max, allowed: Allowed.parse({ plan: { claude: "max", settings: "pro", use } }) });
    expect(atWork(r, said("max")).resting).toHaveLength(0);
    expect(atWork(r, said("pro")).resting).toHaveLength(1);
    // The answer counts for those two plans only.
    expect(planClash(usePlan(r, "max"), { ...said("pro"), claude: { pays: "plan", plan: "pro" } })).not.toBeNull();
  });

  it("reads only the plan's name from Claude Code, and drops the rest", () => {
    const from = (subscriptionType: unknown) => readSignIn("claude", { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "me@example.com", subscriptionType }), stderr: "", timedOut: false } as never);
    expect(from("Pro").plan).toBe("pro");
    expect(from("me@example.com").plan).toBeNull();
    expect(JSON.stringify(from("max"))).not.toContain("me@");
  });

  it("says what your past tickets used, or that there are no numbers", () => {
    expect(pastUse([])).toBe("No numbers yet from your own tickets.");
    const run = (tokens: number, used: number) => ({ status: "done", pm: { tokens }, brake: { used: [{ from: 10, last: 10 + used }] } }) as never;
    expect(pastUse([run(100_000, 0)])).toMatch(/^Your last ticket used 100k tokens/);
    expect(pastUse([run(100_000, 0), run(250_000, 0)])).toMatch(/^Your last 2 tickets used 100k to 250k tokens each/);
  });
});

describe("going around it from the command line", () => {
  it("adds nobody without a yes, and asks again for the next one", async () => {
    const dir = project(team([PM]));
    const add = (name: string, opts: object, ask?: () => Promise<string>, out: string[] = []) => teamCommand(dir, "add", [name], { as: "fullstack", cli: "claude", ...opts }, (l) => out.push(l), ask);
    const out: string[] = [];
    await expect(add("Dev", {}, undefined, out)).rejects.toThrow(/Nothing was changed\. Let Dev work too\? Add --yes/);
    await expect(add("Dev", {}, async () => "")).rejects.toThrow("Nothing was changed.");
    expect(names(await loadRecipe(dir))).toEqual(["Mia"]);
    expect(out.join("\n")).toMatch(/context of its own[\s\S]*same 5-hour and weekly limits[\s\S]*No numbers yet[\s\S]*Cheaper: stay with one agent/);
    await add("Dev", { yes: true });
    expect((await loadAllowed(dir)).workers).toEqual(["Dev"]);
    await expect(add("Rex", {})).rejects.toThrow(/Let Rex work too/);
  });

  it("starts work with one agent, however the file was edited", async () => {
    const dir = project(team([PM, DEV, M("Rex", ["code"]), QA]));
    const claude = new FakeAgent("claude");
    for (let i = 0; i < 6; i++) claude.then((_req: StepRequest) => ok({ outcome: "done", size: "small", why: "", touches: [], plan: "", questions: [], estimateTokens: 0, summary: "Built.", filesChanged: [], decisions: [], lessons: [], commit: "", verdict: "approve", findings: [] }, { sessionId: "s1", tokens: 10 }));
    const state = await runCommand(dir, "Fix the typo", { adapters: { claude, codex: new FakeAgent("codex") } }, quiet);
    expect(state.recipe.team!.members.map((m) => m.name)).toEqual(["Mia", "Quinn"]);
    expect(claude.calls.some((c) => /You are (Dev|Rex)\b/.test(c.prompt))).toBe(false);
  });

  it("keeps a second office at rest: adding one asks, and a hand-made one doesn't start", async () => {
    const dir = project(team([PM]));
    await expect(officesCommand(dir, "add", ["social"], { name: "Social" }, quiet)).rejects.toThrow(/Let Social work as a second office/);
    const by = project(team([PM, M("Sam", ["code"], "claude", { office: "social" })], { offices: OFFICES }));
    const claude = new FakeAgent("claude");
    await expect(runCommand(by, "Post", { office: "social", adapters: { claude, codex: new FakeAgent("codex") } }, quiet)).rejects.toThrow(/Social rests: on your plan one office works/);
    expect(claude.calls).toHaveLength(0);
  });

  it("doesn't start beside a run another program has going", async () => {
    const dir = project(team([PM]));
    const store = new RunStore(dir);
    mkdirSync(store.dir("r1"), { recursive: true });
    vi.spyOn(RunStore.prototype, "list").mockResolvedValue([{ id: "r1", status: "running", task: "Add a page", pid: process.ppid, updatedAt: new Date().toISOString() } as never]);
    await expect(runCommand(dir, "Fix the typo", { adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") } }, quiet)).rejects.toThrow(/Another task is running in this project: "Add a page"/);
    vi.restoreAllMocks();
  });

  it("treats a yes file it can't read as no yes", async () => {
    const dir = project(team([PM, DEV]));
    await saveAllowed(dir, Allowed.parse({ workers: ["Dev"] }));
    writeFileSync(join(dir, ".ai-connectors", "local", "limiter.json"), "{ nonsense");
    expect((await loadAllowed(dir)).workers).toEqual([]);
    expect(existsSync(join(dir, ".ai-connectors", "local", ".gitignore"))).toBe(true);
  });

  it("shows who works, lets one more work after a yes, and goes back to one", async () => {
    const dir = project(team([PM, DEV, QA]));
    const run = async (...a: [string?, string?, boolean?]) => {
      const out: string[] = [];
      await limitsCommand(dir, a[0], a[1], { yes: a[2] }, (l) => out.push(l));
      return out.join("\n");
    };
    expect(await run()).toMatch(/Development: Mia, Quinn work\. Resting: Dev\./);
    await expect(run("allow", "Dev")).rejects.toThrow(/Nothing was changed\. Let Dev work too/);
    await expect(run("allow", "Nobody")).rejects.toThrow(/no worker or office called "Nobody"/);
    expect(await run("allow", "Dev", true)).toMatch(/Mia, Dev, Quinn work\.\n.*limits one/s);
    expect((await loadRecipe(dir)).pm.pmBuildsNormal).toBe(false);
    expect(await run("one")).toMatch(/Resting: Dev/);
    expect(names(await loadRecipe(dir))).toEqual(["Mia", "Dev", "Quinn"]);
  });
});

describe("in the app", () => {
  const open = async (r: Recipe) => {
    const dir = project(r);
    app = await startApp({ configDir: tempDir(), key: "k" });
    const { id } = await app.engine.addProject(dir);
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${app!.origin}/api/projects/${id}/${path}`, { method, headers: { cookie: "aic_key=k", origin: app!.origin, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    return { dir, id, call };
  };

  it("refuses to save another worker until the server gets that worker's yes", async () => {
    const { dir, call } = await open(team([PM]));
    const { recipe } = (await call("GET", "settings")).body;
    const more = (...ms: object[]) => ({ ...recipe, team: { ...recipe.team, members: [...recipe.team.members, ...ms.map((m) => Recipe.parse({ team: { members: [m] } }).team!.members[0])] } });
    const no = await call("PUT", "settings", { recipe: more(DEV) });
    expect(no).toMatchObject({ status: 409, body: { code: "ask", ask: { id: "worker:Dev", tick: "I understand this uses more of my limit", yes: "Add anyway" } } });
    const other = await call("PUT", "settings", { recipe: more(DEV, M("Rex", ["code"])), allow: ["worker:Dev"] });
    expect(other).toMatchObject({ status: 409, body: { ask: { id: "worker:Rex" } } });
    expect(names(await loadRecipe(dir))).toEqual(["Mia"]);
    const yes = await call("PUT", "settings", { recipe: more(DEV), allow: ["worker:Dev"] });
    expect(yes.body.limiter).toMatchObject({ on: true, resting: [], allowed: { workers: ["Dev"] } });
    // A new name for Dev is the same worker.
    const renamed = structuredClone(yes.body.recipe);
    renamed.team.members[1].name = "Devon";
    expect((await call("PUT", "settings", { recipe: renamed })).body.limiter.allowed.workers).toEqual(["Devon"]);
    const one = await call("POST", "limiter", { change: "one" });
    expect(one.body.limiter).toMatchObject({ resting: ["Devon"], allowed: { workers: [] } });
    expect(names(await loadRecipe(dir))).toEqual(["Mia", "Devon"]);
  });

  it("asks a project from before the limiter once, and saves changes to it meanwhile", async () => {
    const { call } = await open(team([PM, DEV, QA]));
    const s = (await call("GET", "settings")).body;
    expect(s.limiter).toMatchObject({ on: true, resting: ["Dev"] });
    const keep = async () => (await app!.engine.projects())[0]!.keep;
    expect(await keep()).toEqual(["Dev"]);
    s.recipe.team.members[1].about = "Builds.";
    expect((await call("PUT", "settings", { recipe: s.recipe })).status).toBe(200);
    const ask = await call("POST", "limiter", { change: "keep" });
    expect(ask).toMatchObject({ status: 409, body: { ask: { id: "keep-workers" } } });
    const kept = await call("POST", "limiter", { change: "keep", allow: ["keep-workers"] });
    expect(kept.body.limiter).toMatchObject({ resting: [], allowed: { workers: ["Dev"] } });
    expect(await keep()).toEqual([]);
  });

  it("needs another yes for two offices at once, and refuses tickets for one that rests", async () => {
    const { call } = await open(team([PM, M("Sam", ["code"], "claude", { office: "social" })], { offices: OFFICES }));
    const t = await call("POST", "tickets", { title: "Write the first post", description: "A post that says what the shop sells.", acceptance: ["It is there"], type: "feature", priority: "normal", office: "social" });
    expect(t).toMatchObject({ status: 400, body: { error: expect.stringMatching(/Social rests/) } });
    expect((await call("POST", "limiter", { change: "office:social", allow: ["office:social"] })).body.limiter).toMatchObject({ offices: [], two: true, allowed: { together: false } });
    expect((await call("POST", "limiter", { change: "together" })).body.ask.id).toBe("together");
    expect((await call("POST", "limiter", { change: "together", allow: ["together"] })).body.limiter.allowed.together).toBe(true);
    expect((await call("POST", "limiter", { change: "everything" })).status).toBe(400);
  });

  it("has no limit on Max", async () => {
    says("max");
    const { call } = await open(team([PM, DEV, QA]));
    expect((await call("GET", "settings")).body.limiter).toMatchObject({ on: false, resting: [] });
  });
});
