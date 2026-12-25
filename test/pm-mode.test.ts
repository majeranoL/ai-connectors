import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import {
  crewOf,
  JOB_TOOLS,
  limitFor,
  needsQa,
  outsideQa,
  outsideWorkers,
  pmModel,
  PmSettings,
  pmEdits,
  pmProblem,
  pmProblems,
  pmTools,
  SessionWatch,
  subagentModel,
  subagentsFor,
  workPrompt,
  type SizingReport,
  type WatchEvent,
} from "../src/core/pm.js";
import { loadRecipe, parseRecipe, Recipe, recipeToYaml, RECIPE_FILE } from "../src/core/recipe.js";
import { route } from "../src/core/router.js";
import { findSkills } from "../src/core/skills.js";
import { Runner } from "../src/core/runner.js";
import type { RunEvent } from "../src/core/store.js";
import { checkTicket, type Ticket } from "../src/core/tickets.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { FakeAgent, ok, tempDir, tempGitRepo } from "./helpers.js";

const TEAM = {
  members: [
    { name: "Mia", title: "Project manager", agent: "claude", roles: ["plan", "answer"] },
    { name: "Dev", title: "Full-stack developer", agent: "claude", roles: ["code"] },
    { name: "Rex", title: "Backend developer", agent: "claude", roles: ["code"] },
    { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
    { name: "Ada", title: "UI designer", agent: "claude", roles: ["code"] },
    { name: "Ops", title: "DevOps", agent: "claude", roles: ["code"] },
  ],
};

function recipe(extra: Record<string, unknown> = {}): Recipe {
  return Recipe.parse({ team: TEAM, pm: { on: true, pmBuildsNormal: true }, ...extra });
}

function sizing(over: Partial<SizingReport> = {}): SizingReport {
  return {
    size: "normal",
    why: "One screen and its test.",
    questions: [],
    plan: "1. Change login.tsx\n2. QA checks it",
    files: ["src/login.tsx"],
    findings: ["The form posts to /api/login"],
    estimateTokens: 900_000,
    touches: [],
    needs: [],
    summary: "Change the login screen.",
    feature: false,
    ...over,
  };
}

function report(over: Record<string, unknown> = {}) {
  return {
    outcome: "done",
    summary: "Built and checked.",
    filesChanged: ["notes.txt"],
    qa: { called: true, passed: true, findings: [] },
    question: null,
    decisions: [],
    lessons: ["Run the tests from the root"],
    ...over,
  };
}

// Claude Code's stream-json lines, as the PM's session prints them.
const asst = (id: string, tokens: number, content: unknown[] = [], parent: string | null = null) =>
  JSON.stringify({ type: "assistant", parent_tool_use_id: parent, message: { id, usage: { input_tokens: tokens, output_tokens: 0 }, content } });
const call = (id: string, subagent: string, description: string) => ({ type: "tool_use", id, name: "Agent", input: { subagent_type: subagent, description, prompt: "go" } });
const result = (id: string, text: string, isError = false) =>
  JSON.stringify({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: [{ type: "text", text }] }] } });

/** A PM session that calls each subagent in turn, each using `each` tokens, and the PM `own` tokens. */
function crewRun(req: StepRequest, calls: Array<{ id: string; who: string; ok?: boolean }>, each = 10_000, own = 5_000): void {
  let n = 0;
  req.onLine?.(asst(`m${n++}`, own));
  for (const c of calls) {
    req.onLine?.(asst(`m${n++}`, 100, [call(c.id, c.who, `Job for ${c.who}`)]));
    req.onLine?.(asst(`s${n++}`, each, [], c.id));
    req.onLine?.(result(c.id, c.ok === false ? "It broke" : `${c.who} done`, c.ok === false));
  }
}

const isSizing = (req: StepRequest) => "size" in ((req.schema as { properties?: object }).properties ?? {});

function runnerFor(repoDir: string, pm: FakeAgent) {
  const events: RunEvent[] = [];
  const runner = new Runner({ repoDir, adapters: { claude: pm, codex: new FakeAgent("codex") }, onEvent: (e) => events.push(e), retryWaitsMs: [0, 0] });
  return { runner, events };
}

describe("PM mode: who works a ticket", () => {
  it("picks the PM, devs, QA, and a designer and DevOps who are called only when needed", () => {
    const crew = crewOf(recipe())!;
    expect(crew.pm.name).toBe("Mia");
    expect(crew.devs.map((d) => d.desk.name)).toEqual(["Dev", "Rex"]);
    expect(crew.qa?.desk.name).toBe("Quinn");
    expect(crew.extras.map((e) => [e.desk.name, e.job])).toEqual([
      ["Ada", "designer"],
      ["Ops", "devops"],
    ]);
    expect(crew.devs[0]!.id).toBe("dev-dev");
    expect(pmProblem(recipe())).toBeNull();
  });

  it("says why a team doesn't fit PM mode, so it keeps the full team's way", () => {
    // The PM needs nobody else: alone, or without a QA, it still runs tickets.
    expect(pmProblem(Recipe.parse({ team: { members: [TEAM.members[0]] } }))).toBeNull();
    expect(pmProblem(Recipe.parse({ team: { members: [TEAM.members[0], TEAM.members[1]] } }))).toBeNull();
    // Said before any ticket runs, on the Team page and next to the PM mode switch.
    expect(pmProblems(Recipe.parse({ team: { members: [TEAM.members[1], TEAM.members[3]] } }))).toEqual([
      expect.stringMatching(/^Project manager mode can't run the tickets: project manager mode needs a team with a planner.*\. Until then the full team works them\.$/),
    ]);
    expect(pmProblems(recipe())).toEqual([]);
    const codex = Recipe.parse({ team: { members: [TEAM.members[0], { ...TEAM.members[1], agent: "codex" }, TEAM.members[3]] } });
    // A dev on another AI works in steps of their own. (One on a plain API key can't have the code role at all.)
    expect(pmProblem(codex)).toBeNull();
    // The PM can be on Codex; on a plain API key it can't read the code.
    expect(pmProblem(Recipe.parse({ team: { members: [{ ...TEAM.members[0], agent: "codex" }, TEAM.members[1], TEAM.members[3]] } }))).toBeNull();
    const apiPm = Recipe.parse({ agents: { "kimi-api": { provider: "kimi", type: "custom-api" } }, team: { members: [{ ...TEAM.members[0], agent: "kimi-api" }, TEAM.members[1], TEAM.members[3]] } });
    expect(pmProblem(apiPm)).toMatch(/Mia is on the Kimi API, which can't open files; put the PM on Claude Code or Codex/);
  });

  it("gives each size its subagents: small alone, normal only QA (the PM builds), big up to two devs", () => {
    const r = recipe();
    const crew = crewOf(r)!;
    const settings = PmSettings.parse({ pmBuildsNormal: true });
    const prof = () => ({ about: null, preload: [] as string[], other: [] as string[] });
    expect(Object.keys(subagentsFor(crew, "small", sizing(), settings, prof, null))).toEqual([]);
    // Logins always get QA, even on a small ticket.
    expect(Object.keys(subagentsFor(crew, "small", sizing({ touches: ["Logins"] }), settings, prof, null))).toEqual(["qa-quinn"]);
    expect(needsQa("small", { touches: ["database changes"] }, settings)).toBe(true);
    expect(needsQa("small", { touches: [] }, settings)).toBe(false);
    expect(Object.keys(subagentsFor(crew, "normal", sizing(), settings, prof, "npm test"))).toEqual(["qa-quinn"]);
    expect(pmEdits("normal", settings, crew)).toBe(true);
    expect(pmEdits("big", settings, crew)).toBe(false);
    expect(pmTools("normal", true, pmEdits("normal", settings, crew))).toContain("Edit");
    // With pmBuildsNormal off, one dev builds normal tickets and the PM doesn't edit.
    const devBuilds = { ...settings, pmBuildsNormal: false };
    expect(Object.keys(subagentsFor(crew, "normal", sizing(), devBuilds, prof, "npm test"))).toEqual(["dev-dev", "qa-quinn"]);
    expect(pmEdits("normal", devBuilds, crew)).toBe(false);
    const big = subagentsFor(crew, "big", sizing({ needs: ["designer"] }), settings, prof, "npm test");
    expect(Object.keys(big)).toEqual(["dev-dev", "dev-rex", "designer-ada", "qa-quinn"]);
    // Each gets only its job's tools, and none can call another subagent.
    expect(big["qa-quinn"]!.tools).toEqual(JOB_TOOLS.qa);
    expect(big["dev-dev"]!.tools).not.toContain("Agent");
    expect(big["qa-quinn"]!.prompt).toMatch(/npm test/);
    // Balanced models: Sonnet for workers unless the Team page says otherwise.
    expect(big["dev-dev"]!.model).toBe("sonnet");
    expect(subagentModel("opus:high", "sonnet", "claude")).toBe("opus");
    expect(subagentModel("my-model", "sonnet", "claude")).toBe("inherit");
    // With extrasWhenNeeded off, the designer and DevOps come on every normal ticket.
    expect(Object.keys(subagentsFor(crew, "normal", sizing(), { ...settings, extrasWhenNeeded: false }, prof, null))).toContain("devops-ops");
    expect(pmTools("small", true)).toEqual(expect.arrayContaining(["Edit", "Agent"]));
    expect(pmTools("normal", true)).not.toContain("Edit");
  });

  it("has QA check from the diff and leave the tests to the app, unless you turn that off", () => {
    const crew = crewOf(recipe())!;
    const settings = PmSettings.parse({ pmBuildsNormal: true });
    expect(settings.qaDiffOnly).toBe(true);
    const prof = () => ({ about: null, preload: [] as string[], other: [] as string[] });
    const check = { diffOnly: true, appRunsTests: true, base: "abc123" };
    const big = subagentsFor(crew, "big", sizing(), settings, prof, "npm test", check);
    const qa = big["qa-quinn"]!.prompt;
    expect(qa).toMatch(/Start with `git diff abc123`/);
    expect(qa).toMatch(/Open a file only when the diff alone isn't enough/);
    expect(qa).toMatch(/Don't run the tests: the app runs `npm test` on the branch after you/);
    expect(qa).not.toMatch(/Run the tests with/);
    // QA keeps its tools, so it can still open a file or run git diff.
    expect(big["qa-quinn"]!.tools).toEqual(JOB_TOOLS.qa);
    expect(big["dev-dev"]!.prompt).toMatch(/run only the tests for what you changed/);
    // With no test command the app can't run tests, so QA reads the diff and says how tests could be run.
    const noTests = subagentsFor(crew, "normal", sizing(), settings, prof, null, { ...check, appRunsTests: false })["qa-quinn"]!.prompt;
    expect(noTests).toMatch(/git diff abc123/);
    expect(noTests).toMatch(/say how they could be run/);
    // Without a check, QA works the old way: no diff line, and it runs the tests itself.
    const old = subagentsFor(crew, "normal", sizing(), settings, prof, "npm test")["qa-quinn"]!.prompt;
    expect(old).not.toMatch(/git diff/);
    expect(old).toMatch(/Run the tests with `npm test`/);
    // The PM hands QA the criteria and a few lines, and leaves the whole suite to the app.
    const agents = subagentsFor(crew, "normal", sizing(), settings, prof, "npm test", check);
    const work = workPrompt({ task: "T-1", crew, size: "normal", sizing: sizing(), settings, agents, limit: 4_000_000, qaRequired: true, testCommand: "npm test", note: null, check });
    expect(work).toMatch(/give it the ticket's text word for word, the acceptance criteria and a few lines on what changed; QA reads the diff itself/);
    expect(work).toMatch(/The app runs `npm test` on the branch when you finish/);
    expect(work).not.toMatch(/The project's tests:/);
    const oldWork = workPrompt({ task: "T-1", crew, size: "normal", sizing: sizing(), settings, agents, limit: 4_000_000, qaRequired: true, testCommand: "npm test", note: null });
    expect(oldWork).toMatch(/The project's tests: `npm test`/);
    expect(oldWork).not.toMatch(/QA reads the diff itself/);
  });

  it("asks you when QA passed the change but one of its points failed", async () => {
    const pm = new FakeAgent("claude").then(ok(sizing())).then((req) => {
      crewRun(req, [{ id: "t2", who: "qa-quinn" }]);
      return ok(report({ ticks: [{ point: 1, result: "failed", note: "It is still green." }] }));
    });
    const s = await runnerFor(tempGitRepo(), pm).runner.start("T-1", recipe(), { pm: { size: null }, points: ["The button is blue"] });
    expect(s.pm!.ask).toMatchObject({ kind: "stuck", text: expect.stringContaining("The button is blue. It is still green.") });
    expect(s.ticks).toEqual([expect.objectContaining({ result: "failed" })]);
  });

  it("gives QA the branch's starting commit for its diff, and the app runs the tests after the PM", async () => {
    const repo = tempGitRepo();
    const run = (test: string, extra: Record<string, unknown> = {}) => {
      const pm = new FakeAgent("claude").then(ok(sizing())).then((req) => {
        crewRun(req, [{ id: "t2", who: "qa-quinn" }]);
        return ok(report());
      });
      return { pm, done: runnerFor(repo, pm).runner.start("T-1", recipe({ test, ...extra }), { pm: { size: null } }) };
    };
    const a = run('node -e "process.exit(0)"');
    const state = await a.done;
    expect(state.status).toBe("done");
    const qa = a.pm.calls[1]!.agents!["qa-quinn"]!.prompt;
    expect(qa).toContain(`git diff ${state.worktree!.base}`);
    expect(qa).toMatch(/Don't run the tests: the app runs/);
    expect(state.qa?.tests?.passed).toBe(true);
    // Turned off, QA runs the tests itself as before.
    const b = run('node -e "process.exit(0)"', { pm: { on: true, qaDiffOnly: false } });
    await b.done;
    const oldQa = b.pm.calls[1]!.agents!["qa-quinn"]!.prompt;
    expect(oldQa).not.toMatch(/git diff/);
    expect(oldQa).toMatch(/Run the tests with/);
  });

  it("lets QA be on another AI, outside the PM's session", () => {
    const mixed = Recipe.parse({ team: { members: TEAM.members.map((m) => (m.name === "Quinn" ? { ...m, agent: "codex" } : m)) }, pm: { on: true } });
    expect(pmProblem(mixed)).toBeNull();
    const crew = crewOf(mixed)!;
    expect(outsideQa(crew)).toBe(true);
    expect(outsideQa(crewOf(recipe())!)).toBe(false);
    const settings = PmSettings.parse({ pmBuildsNormal: true });
    const prof = () => ({ about: null, preload: [] as string[], other: [] as string[] });
    // QA isn't a subagent then, even on a small ticket that touches logins.
    const agents = subagentsFor(crew, "normal", sizing(), settings, prof, "npm test");
    expect(agents).toEqual({});
    expect(subagentsFor(crew, "small", sizing({ touches: ["Logins"] }), settings, prof, null)).toEqual({});
    const work = workPrompt({ task: "T-1", crew, size: "normal", sizing: sizing(), settings, agents, limit: 4_000_000, qaRequired: false, testCommand: null, note: null, outsideQa: { name: "Quinn", tool: "Codex" } });
    expect(work).toMatch(/finish with outcome done\. The app then has Quinn check it on Codex in a session of its own/);
    expect(work).not.toMatch(/You can't finish without QA's check/);
    // QA on a plain API key works too: it checks from the diff the app hands it.
    const apiQa = Recipe.parse({ agents: { "kimi-api": { provider: "kimi", type: "custom-api" } }, team: { members: TEAM.members.map((m) => (m.name === "Quinn" ? { ...m, agent: "kimi-api" } : m)) }, pm: { on: true } });
    expect(pmProblem(apiQa)).toBeNull();
  });

  it("hands jobs to devs on another AI instead of calling them as subagents", () => {
    const mixed = Recipe.parse({ team: { members: TEAM.members.map((m) => (m.name === "Rex" ? { ...m, agent: "codex" } : m)) }, pm: { on: true } });
    expect(pmProblem(mixed)).toBeNull();
    const crew = crewOf(mixed)!;
    const settings = PmSettings.parse({ pmBuildsNormal: true });
    const prof = () => ({ about: null, preload: [] as string[], other: [] as string[] });
    const agents = subagentsFor(crew, "big", sizing(), settings, prof, "npm test");
    expect(Object.keys(agents)).toEqual(["dev-dev", "qa-quinn"]);
    const outside = outsideWorkers(crew, "big", sizing(), settings);
    expect(outside.map((m) => m.desk.name)).toEqual(["Rex"]);
    // A normal ticket the PM builds itself has nobody to hand off to.
    expect(outsideWorkers(crew, "normal", sizing(), settings)).toEqual([]);
    const work = workPrompt({ task: "T-1", crew, size: "big", sizing: sizing(), settings, agents, limit: 4_000_000, qaRequired: true, testCommand: null, note: null, outside });
    expect(work).toMatch(/give the build to your dev \(dev-dev\) with the Agent tool, or Rex by handing off/);
    expect(work).toMatch(/Rex \(developer, on Codex\) works on another AI, outside your session[\s\S]*stop with outcome handoff and list each job in handoffs/);
    expect(work).toMatch(/You can't finish without QA's check/);
  });

  it("lets the PM run on Codex, with its devs as subagents there and QA apart", () => {
    const allCodex = Recipe.parse({ team: { members: TEAM.members.map((m) => ({ ...m, agent: "codex" })) }, pm: { on: true } });
    const crew = crewOf(allCodex)!;
    const settings = PmSettings.parse({ pmBuildsNormal: true });
    const prof = () => ({ about: null, preload: [] as string[], other: [] as string[] });
    const devs = subagentsFor(crew, "big", sizing(), settings, prof, null);
    expect(Object.entries(devs).map(([id, d]) => [id, d.model])).toEqual([["dev-dev", "astra"], ["dev-rex", "astra"]]);
    expect(outsideWorkers(crew, "big", sizing(), settings)).toEqual([]);
    expect(outsideQa(crew)).toBe(true);
    // The PM-mode models are Claude's names, so Codex gets the closest.
    expect(pmModel(crew, settings)).toBe("astra");
    expect(pmModel(crewOf(recipe())!, settings)).toBe("sonnet");
  });

  it("starts with the plan's limits, and a big ticket's limit is the estimate you approve", () => {
    const s = PmSettings.parse({ pmBuildsNormal: true });
    expect(limitFor("small", s, null)).toBe(500_000);
    expect(limitFor("normal", s, 9_000_000)).toBe(4_000_000);
    expect(limitFor("big", s, 8_000_000)).toBe(10_000_000);
    expect(limitFor("big", s, 100)).toBe(4_000_000);
  });

  it("keeps PM mode's settings out of the file until you change one, and reads your changes", () => {
    const plain = recipeToYaml(Recipe.parse({ team: TEAM }));
    expect(plain).not.toContain("pm:");
    const text = recipeToYaml(Recipe.parse({ team: TEAM, pm: { on: true, limits: { small: 300000, normal: 2000000 }, maxDevs: 3, alwaysQa: ["payments"] } }));
    const back = parseRecipe(text);
    expect(back.pm).toMatchObject({ on: true, limits: { small: 300000, normal: 2000000 }, maxDevs: 3, alwaysQa: ["payments"], chatAlone: true, retries: 1 });
    expect(() => parseRecipe("pm:\n  maxDevs: 9\n")).toThrow(/maxDevs/);
  });
});

describe("PM mode: Claude Code", () => {
  it("hands Claude Code the crew as subagents, with only the tools each needs and no built-in ones", () => {
    const args = new ClaudeAdapter().buildArgs({
      prompt: "x",
      cwd: ".",
      access: "write",
      schema: {},
      agents: { "dev-dev": { description: "Dev", prompt: "p", tools: ["Read"], model: "sonnet" } },
      tools: ["Read", "Grep", "Glob", "Agent"],
      light: true,
      allowedCommands: ["npm test"],
    });
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    expect(JSON.parse(at("--agents")!)).toEqual({ "dev-dev": { description: "Dev", prompt: "p", tools: ["Read"], model: "sonnet" } });
    expect(at("--tools")).toBe("Read,Grep,Glob,Agent");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("Agent(general-purpose)");
    expect(args).toContain("Bash(npm test:*)");
    expect(args.slice(args.indexOf("--allowedTools"), args.indexOf("--disallowedTools"))).toContain("Agent");
  });

  it("counts each message's tokens once and sees subagents start and report back", () => {
    const seen: WatchEvent[] = [];
    const w = new SessionWatch((e) => seen.push(e));
    w.feed(asst("m1", 100));
    w.feed(asst("m1", 100)); // the same message, repeated for its next block
    w.feed(asst("m2", 50, [call("t1", "dev-dev", "Change login.tsx")]));
    expect(w.running()).toEqual(["dev-dev"]);
    w.feed(asst("s1", 1000, [], "t1"));
    w.feed(result("t1", "Changed it"));
    w.feed("not json");
    expect(w.total).toBe(1150);
    expect(seen.filter((e) => e.kind === "assigned")).toEqual([{ kind: "assigned", callId: "t1", subagent: "dev-dev", job: "Change login.tsx" }]);
    expect(seen.find((e) => e.kind === "reported")).toMatchObject({ subagent: "dev-dev", ok: true, tokens: 1000, text: "Changed it" });
    expect(w.running()).toEqual([]);
  });
});

describe("PM mode: running a ticket", () => {
  it("runs a ticket through Claude Code's stand-in, watching its subagents live", async () => {
    const repo = tempGitRepo();
    const claude = new ClaudeAdapter({ command: fileURLToPath(new URL("./fixtures/bin/fake-claude.mjs", import.meta.url)) });
    const events: RunEvent[] = [];
    const state = await new Runner({ repoDir: repo, adapters: { claude, codex: new FakeAgent("codex") }, onEvent: (e) => events.push(e) }).start("T-1 · Notes", recipe(), { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(state.pm).toMatchObject({ size: "normal", workers: { Quinn: 1100 } });
    expect(state.pm!.calls.map((c) => [c.name, c.ok])).toEqual([["Quinn", true]]);
    expect(existsSync(join(state.worktree!.path, "from-claude.txt"))).toBe(true);
    expect(events.filter((e) => e.type === "step.finished").map((e) => (e as { summary: string }).summary)).toContain("qa-quinn is done.");
  });

  it("sizes a normal ticket, builds it in the PM's own session with QA checking it, and keeps the work on its branch", async () => {
    const repo = tempGitRepo();
    const pm = new FakeAgent("claude")
      .then(ok(sizing(), { sessionId: "pm-1" }))
      .then((req) => {
        writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
        req.onLine?.(asst("e1", 100, [{ type: "tool_use", id: "w1", name: "Write", input: {} }]));
        crewRun(req, [{ id: "t2", who: "qa-quinn" }]);
        return ok(report(), { sessionId: "pm-1" });
      });
    const { runner, events } = runnerFor(repo, pm);
    const state = await runner.start("T-1 · Notes", recipe(), { pm: { size: null } });

    expect(state.status).toBe("done");
    expect(state.pm).toMatchObject({ size: "normal", sizeBy: "pm", limit: 4_000_000, tokens: 100 + 5_000 + 10_100 });
    expect(state.pm!.workers).toMatchObject({ Quinn: 10_000, Mia: 5_200 });
    expect(state.pm!.calls.map((c) => c.job)).toEqual(["pm", "qa"]);
    expect(state.worktree).not.toBeNull();
    expect(existsSync(join(repo, "notes.txt"))).toBe(false);
    // The sizing step only reads; the PM's work resumes its own session, edits itself, and has only QA to call.
    expect(pm.calls[0]!.access).toBe("read");
    expect(pm.calls[0]!.tools).not.toContain("Agent");
    expect(pm.calls[1]!.sessionId).toBe("pm-1");
    expect(Object.keys(pm.calls[1]!.agents!)).toEqual(["qa-quinn"]);
    expect(pm.calls[1]!.tools).toEqual(expect.arrayContaining(["Edit", "Agent"]));
    expect(pm.calls[1]!.prompt).toMatch(/Make the change yourself/);
    // The PM built it, so the PM makes QA's fixes too.
    expect(pm.calls[1]!.prompt).toMatch(/If QA finds a problem, fix it yourself in one round of fixes/);
    expect(pm.calls[1]!.prompt).not.toMatch(/give the dev/);
    // Caveman's and Ponytail's ideas, as two lines, for the PM and for each worker.
    expect(pm.calls[1]!.prompt).toMatch(/Keep every reply and report short/);
    expect(pm.calls[1]!.prompt).toMatch(/smallest change that does everything the ticket asks/);
    expect(pm.calls[1]!.agents!["qa-quinn"]!.prompt).toMatch(/Keep every reply and report short/);
    expect(pm.calls[1]!.model).toBe("sonnet");
    expect(pm.calls[1]!.prompt).toMatch(/src\/login\.tsx/);
    expect(pm.calls[1]!.prompt).toMatch(/The form posts to \/api\/login/);
    // The office sees the PM hand the job over and QA check it.
    const started = events.filter((e) => e.type === "step.started") as Array<Extract<RunEvent, { type: "step.started" }>>;
    expect(started.map((e) => [e.name, e.phase, e.role])).toEqual([
      ["Mia", "plan", "author"],
      ["Mia", "build", "author"],
      ["Quinn", "build", "review"],
    ]);
    expect(events.find((e) => e.type === "pm.sized")).toMatchObject({ size: "normal", by: "pm", estimate: 900_000 });
    expect(state.baton.filesChanged).toContain("notes.txt");
  });

  it("has QA on another AI check the finished change after the app's tests, and sends its problems back to the PM", async () => {
    const repo = tempGitRepo();
    const mixed = (extra: Record<string, unknown> = {}) =>
      Recipe.parse({ team: { members: TEAM.members.map((m) => (m.name === "Quinn" ? { ...m, agent: "codex" } : m)) }, pm: { on: true, pmBuildsNormal: true }, test: 'node -e "process.exit(0)"', ...extra });
    const review = (findings: Array<{ severity: "blocking" | "minor"; file: string | null; note: string }>) => ok({ summary: findings.length ? "Problems found." : "Looks right.", findings, lessons: [] }, { tokens: 7_000 });
    const pm = new FakeAgent("claude")
      .then(ok(sizing(), { sessionId: "pm-1" }))
      .then((req) => {
        writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
        return ok(report({ qa: { called: false, passed: null, findings: [] } }), { sessionId: "pm-1", tokens: 3_000 });
      })
      .then(ok(report({ summary: "Fixed the empty note." }), { sessionId: "pm-1", tokens: 1_000 }));
    const codex = new FakeAgent("codex")
      .then(review([{ severity: "blocking", file: "notes.txt", note: "An empty note is saved" }]))
      .then(review([{ severity: "minor", file: null, note: "Could be shorter" }]));
    const events: RunEvent[] = [];
    const runner = new Runner({ repoDir: repo, adapters: { claude: pm, codex }, onEvent: (e) => events.push(e), retryWaitsMs: [0, 0] });
    const state = await runner.start("T-1 · Notes", mixed(), { pm: { size: null } });

    expect(state.status).toBe("done");
    // The PM's session has no QA subagent, and is told the app hands the change to Quinn on Codex.
    expect(pm.calls[1]!.agents).toEqual({});
    expect(pm.calls[1]!.prompt).toMatch(/The app then has Quinn check it on Codex/);
    // Quinn checks after the app's tests, with their result, and a blocking problem goes back to the PM's session.
    expect(codex.calls).toHaveLength(2);
    expect(codex.calls[0]!.access).toBe("read");
    expect(pm.calls[2]!.sessionId).toBe("pm-1");
    expect(pm.calls[2]!.prompt).toMatch(/Quinn checked the change on Codex and found problems:[\s\S]*An empty note is saved[\s\S]*Fix them yourself/);
    // A minor finding doesn't send it back.
    expect(state.pm!.calls.filter((c) => c.job === "qa").map((c) => c.ok)).toEqual([true, true]);
    expect(state.pm!.workers.Quinn).toBe(14_000);
    expect(state.pm!.tokens).toBe(3_000 + 1_000 + 14_000);
    const started = events.filter((e) => e.type === "step.started") as Array<Extract<RunEvent, { type: "step.started" }>>;
    expect(started.map((e) => [e.name, e.role, e.agent])).toEqual([
      ["Mia", "author", "claude"],
      ["Mia", "author", "claude"],
      ["Quinn", "review", "codex"],
      ["Mia", "author", "claude"],
      ["Quinn", "review", "codex"],
    ]);
    const testRuns = events.filter((e) => e.type === "qa.started");
    expect(testRuns).toHaveLength(2);
  });

  it("asks you when QA on another AI still finds problems after the fix rounds, and when it can't check", async () => {
    const repo = tempGitRepo();
    const mixed = Recipe.parse({ team: { members: TEAM.members.map((m) => (m.name === "Quinn" ? { ...m, agent: "codex" } : m)) }, pm: { on: true } });
    const bad = ok({ summary: "Still wrong.", findings: [{ severity: "blocking", file: null, note: "Still saves empty notes" }], lessons: [] });
    const pm = new FakeAgent("claude").then(ok(sizing())).then(ok(report())).then(ok(report()));
    const codex = new FakeAgent("codex").then(bad).then(bad);
    const runner = new Runner({ repoDir: repo, adapters: { claude: pm, codex }, retryWaitsMs: [0, 0] });
    const state = await runner.start("T-2", mixed, { pm: { size: null } });
    expect(state.status).toBe("paused");
    expect(state.pm!.ask).toMatchObject({ kind: "stuck" });
    expect(state.pm!.ask!.text).toMatch(/Quinn still finds problems after the fixes: Still saves empty notes/);

    const repo2 = tempGitRepo();
    const pm2 = new FakeAgent("claude").then(ok(sizing())).then(ok(report()));
    const codex2 = new FakeAgent("codex").then({ kind: "error", message: "codex is not signed in" });
    const state2 = await new Runner({ repoDir: repo2, adapters: { claude: pm2, codex: codex2 }, retryWaitsMs: [0, 0] }).start("T-3", mixed, { pm: { size: null } });
    expect(state2.pm!.ask!.text).toMatch(/Quinn couldn't check the change on Codex \(codex is not signed in\)/);
    expect(state2.pm!.stage).toBe("qa");
  });

  it("runs the jobs the PM hands to a dev on another AI, then gives the PM their reports", async () => {
    const repo = tempGitRepo();
    const mixed = Recipe.parse({ team: { members: TEAM.members.map((m) => (m.name === "Dev" ? { ...m, agent: "codex" } : m)) }, pm: { on: true, pmBuildsNormal: false } });
    const work = { summary: "Added the notes file.", plan: null, parts: null, decisions: [], filesChanged: ["notes.txt"], tests: { command: null, passed: null }, openQuestions: [], next: "QA", lessons: [] };
    const pm = new FakeAgent("claude")
      .then(ok(sizing(), { sessionId: "pm-1" }))
      // First it names someone who isn't on another AI, and is asked again.
      .then(ok(report({ outcome: "handoff", handoffs: [{ to: "Quinn", job: "Check it", files: [] }] }), { sessionId: "pm-1" }))
      .then(ok(report({ outcome: "handoff", handoffs: [{ to: "dev", job: "Add notes.txt with one line", files: ["notes.txt"] }] }), { sessionId: "pm-1", tokens: 2_000 }))
      .then((req) => {
        crewRun(req, [{ id: "t9", who: "qa-quinn" }]);
        return ok(report(), { sessionId: "pm-1" });
      });
    const codex = new FakeAgent("codex").then((req) => {
      writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
      return ok(work, { tokens: 6_000 });
    });
    const events: RunEvent[] = [];
    const runner = new Runner({ repoDir: repo, adapters: { claude: pm, codex }, onEvent: (e) => events.push(e), retryWaitsMs: [0, 0] });
    const state = await runner.start("T-1 · Notes", mixed, { pm: { size: null } });

    expect(state.status).toBe("done");
    expect(Object.keys(pm.calls[1]!.agents!)).toEqual(["qa-quinn"]);
    expect(pm.calls[1]!.prompt).toMatch(/Dev \(developer, on Codex\) works on another AI/);
    expect(pm.calls[2]!.prompt).toMatch(/hand off only to Dev/);
    // Dev builds on Codex in its own step, on the ticket's branch, with the PM's job and files.
    expect(codex.calls).toHaveLength(1);
    expect(codex.calls[0]!.access).toBe("write");
    expect(codex.calls[0]!.cwd).toBe(state.worktree!.path);
    expect(codex.calls[0]!.prompt).toMatch(/Add notes\.txt with one line/);
    // The PM's session goes on with Dev's report, and QA checks after Dev's build.
    expect(pm.calls[3]!.sessionId).toBe("pm-1");
    expect(pm.calls[3]!.prompt).toMatch(/Your workers on other AIs reported back:\n- Dev \(on Codex\): Added the notes file\. Files: notes\.txt\./);
    // What Dev says still has to happen goes to the PM too.
    expect(pm.calls[3]!.prompt).toMatch(/Files: notes\.txt\. Next: QA/);
    expect(state.pm!.calls.map((c) => [c.name, c.job])).toEqual([
      ["Dev", "dev"],
      ["Quinn", "qa"],
    ]);
    expect(state.pm!.workers.Dev).toBe(6_000);
    expect(state.pm!.handoffs).toEqual([]);
    const started = events.filter((e) => e.type === "step.started") as Array<Extract<RunEvent, { type: "step.started" }>>;
    expect(started.map((e) => [e.name, e.agent])).toEqual([
      ["Mia", "claude"],
      ["Mia", "claude"],
      ["Dev", "codex"],
      ["Mia", "claude"],
      ["Quinn", "claude"],
    ]);
    expect(existsSync(join(state.worktree!.path, "notes.txt"))).toBe(true);
  });

  it("asks you when a dev on another AI keeps failing its job, and keeps the job for the next try", async () => {
    const repo = tempGitRepo();
    const mixed = Recipe.parse({ team: { members: TEAM.members.map((m) => (m.name === "Dev" ? { ...m, agent: "codex" } : m)) }, pm: { on: true, pmBuildsNormal: false } });
    const pm = new FakeAgent("claude").then(ok(sizing())).then(ok(report({ outcome: "handoff", handoffs: [{ to: "Dev", job: "Build it", files: [] }] })));
    const codex = new FakeAgent("codex").then({ kind: "error", message: "codex crashed" }).then({ kind: "error", message: "codex crashed" });
    const state = await new Runner({ repoDir: repo, adapters: { claude: pm, codex }, retryWaitsMs: [0, 0] }).start("T-2", mixed, { pm: { size: null } });
    expect(state.status).toBe("paused");
    expect(state.pm!.ask!.text).toMatch(/Dev couldn't do the job Mia gave them on Codex \(codex crashed\)/);
    expect(state.pm!.handoffs).toEqual([{ to: "Dev", job: "Build it", files: [] }]);
    expect(codex.calls).toHaveLength(2);
  });

  it("runs a ticket with the PM and QA on Codex: the PM builds it, then QA checks it in its own session", async () => {
    const repo = tempGitRepo();
    const team = { members: TEAM.members.map((m) => (m.name === "Mia" || m.name === "Quinn" ? { ...m, agent: "codex" } : m)) };
    const codex = new FakeAgent("codex")
      .then(ok(sizing(), { sessionId: "cx-pm", tokens: 4_000 }))
      .then((req) => {
        writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
        return ok(report({ qa: { called: false, passed: null, findings: [] } }), { sessionId: "cx-pm", tokens: 9_000 });
      })
      .then(ok({ summary: "Looks right.", findings: [], lessons: [] }, { sessionId: "cx-qa", tokens: 3_000 }));
    const events: RunEvent[] = [];
    const runner = new Runner({ repoDir: repo, adapters: { claude: new FakeAgent("claude"), codex }, onEvent: (e) => events.push(e), retryWaitsMs: [0, 0] });
    const state = await runner.start("T-1 · Notes", Recipe.parse({ team, pm: { on: true, pmBuildsNormal: true } }), { pm: { size: null } });

    expect(state.status).toBe("done");
    expect(codex.calls).toHaveLength(3);
    expect(codex.calls[0]!.model).toBe("astra");
    expect(codex.calls[1]!.sessionId).toBe("cx-pm");
    expect(codex.calls[1]!.agents).toEqual({});
    expect(codex.calls[1]!.prompt).toMatch(/Make the change yourself/);
    expect(codex.calls[1]!.prompt).toMatch(/The app then has Quinn check it on Codex/);
    // QA starts its own Codex session, with fresh eyes.
    expect(codex.calls[2]!.sessionId).toBeUndefined();
    expect(codex.calls[2]!.access).toBe("read");
    expect(state.pm!.tokens).toBe(4_000 + 9_000 + 3_000);
    expect(state.pm!.workers).toMatchObject({ Mia: 13_000, Quinn: 3_000 });
    const started = events.filter((e) => e.type === "step.started") as Array<Extract<RunEvent, { type: "step.started" }>>;
    expect(started.map((e) => [e.name, e.agent, e.model ?? null])).toEqual([
      ["Mia", "codex", "astra"],
      ["Mia", "codex", "astra"],
      ["Quinn", "codex", null],
    ]);
  });

  it("stops at the token limit with the work kept, and goes on when you give it more", async () => {
    const repo = tempGitRepo();
    const pm = new FakeAgent("claude")
      .then(ok(sizing({ size: "small", estimateTokens: 100_000 }), { sessionId: "pm-1" }))
      .then((req) => {
        writeFileSync(join(req.cwd, "half.txt"), "half\n");
        req.onLine?.(asst("m1", 300_000));
        req.onLine?.(asst("m2", 300_000));
        return { kind: "error", message: "Stopped." } satisfies StepOutcome;
      })
      .then(() => ok(report({ qa: { called: false, passed: null, findings: [] } })));
    const { runner } = runnerFor(repo, pm);
    const paused = await runner.start("T-1 · Small", recipe(), { pm: { size: null } });
    expect(paused.status).toBe("paused");
    expect(paused.pm!.ask).toMatchObject({ kind: "limit" });
    expect(paused.reason).toMatch(/500k-token limit after using 600k/);
    expect(existsSync(join(paused.worktree!.path, "half.txt"))).toBe(true);
    // A small ticket can edit alone and calls nobody.
    expect(pm.calls[1]!.tools).toContain("Edit");
    expect(pm.calls[1]!.agents).toEqual({});

    const done = await runnerFor(repo, pm).runner.resume(paused.id, { approve: true });
    expect(done.status).toBe("done");
    expect(done.pm!.limit).toBe(1_100_000);
  });

  it("counts a ticket by cost when you say so, so tokens read again from the cache hardly count", async () => {
    // 600k tokens read again, 20k saved for an hour, 2k written: 30k + 40k + 10k by cost.
    const usage = { input_tokens: 0, output_tokens: 2_000, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 600_000 };
    const line = (id: string) => JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id, model: "claude-sonnet-5-6", usage, content: [] } });
    const run = async (countBy: "tokens" | "cost") => {
      const pm = new FakeAgent("claude")
        .then(ok(sizing({ size: "small" }), { sessionId: "pm-1" }))
        .then((req) => {
          req.onLine?.(line("m1"));
          return ok(report({ qa: { called: false, passed: null, findings: [] } }), { sessionId: "pm-1" });
        });
      return (await runnerFor(tempGitRepo(), pm).runner.start("T-1 · Small", recipe({ pm: { on: true, countBy } }), { pm: { size: null } })).pm!;
    };
    expect(await run("tokens")).toMatchObject({ tokens: 622_000, ask: { kind: "limit" } });
    expect(await run("cost")).toMatchObject({ tokens: 80_000, ask: null, workers: { Mia: 80_000 } });
  });

  it("waits for your go-ahead on a big ticket, then lets at most two devs work at once", async () => {
    const repo = tempGitRepo();
    const pm = new FakeAgent("claude")
      .then(ok(sizing({ size: "big", estimateTokens: 6_000_000 })))
      .then((req) => {
        // Three devs at once is one too many: the app stops it.
        req.onLine?.(asst("m1", 100, [call("a", "dev-dev", "Part A"), call("b", "dev-rex", "Part B"), call("c", "dev-dev", "Part C")]));
        return { kind: "error", message: "Stopped." } satisfies StepOutcome;
      });
    const { runner, events } = runnerFor(repo, pm);
    const asked = await runner.start("T-2 · Big", recipe(), { pm: { size: null } });
    expect(asked.status).toBe("paused");
    expect(asked.pm!.ask?.kind).toBe("plan");
    expect(asked.reason).toMatch(/estimates 6M tokens.*limit would be 7\.5M/);
    expect(pm.calls).toHaveLength(1);
    expect(events.some((e) => e.type === "pm.asked" && e.kind === "plan")).toBe(true);

    const stopped = await runnerFor(repo, pm).runner.resume(asked.id, { approve: true });
    expect(Object.keys(pm.calls[1]!.agents!)).toEqual(["dev-dev", "dev-rex", "qa-quinn"]);
    expect(pm.calls[1]!.prompt).toMatch(/If QA finds a problem, give the dev one round of fixes/);
    expect(stopped.pm!.ask).toMatchObject({ kind: "stuck" });
    expect(stopped.reason).toMatch(/more than 2 devs at once/);
  });

  it("lets you make a big ticket smaller instead of approving its estimate", async () => {
    const repo = tempGitRepo();
    const pm = new FakeAgent("claude")
      .then(ok(sizing({ size: "big", estimateTokens: 6_000_000 })))
      .then((req) => {
        crewRun(req, [
          { id: "t1", who: "dev-dev" },
          { id: "t2", who: "qa-quinn" },
        ]);
        return ok(report());
      });
    const asked = await runnerFor(repo, pm).runner.start("T-3", recipe(), { pm: { size: null } });
    const done = await runnerFor(repo, pm).runner.resume(asked.id, { approve: true, size: "normal" });
    expect(done.status).toBe("done");
    expect(done.pm).toMatchObject({ size: "normal", sizeBy: "you", limit: 4_000_000 });
    expect(Object.keys(pm.calls[1]!.agents!)).toEqual(["qa-quinn"]);
  });

  it("won't let the PM finish a normal ticket without QA: it reminds it once, then asks you", async () => {
    const repo = tempGitRepo();
    const devOnly = (req: StepRequest) => {
      crewRun(req, [{ id: `t${req.prompt.length}`, who: "dev-dev" }]);
      return ok(report());
    };
    const pm = new FakeAgent("claude").then(ok(sizing())).then(devOnly).then(devOnly);
    const state = await runnerFor(repo, pm).runner.start("T-4", recipe(), { pm: { size: null } });
    expect(pm.calls[2]!.prompt).toMatch(/without qa-quinn checking the change since its last edit/);
    expect(state.status).toBe("paused");
    expect(state.pm!.ask?.kind).toBe("stuck");
    expect(state.reason).toMatch(/finished twice without Quinn's QA check/);
  });

  it("has QA check again when the PM changes a file after QA's check", async () => {
    const repo = tempGitRepo();
    const edit = (id: string) => asst(id, 100, [{ type: "tool_use", id: `w-${id}`, name: "Edit", input: {} }]);
    const pm = new FakeAgent("claude")
      .then(ok(sizing()))
      .then((req) => {
        req.onLine?.(edit("e1"));
        crewRun(req, [{ id: "q1", who: "qa-quinn" }]);
        req.onLine?.(edit("e2"));
        return ok(report());
      })
      .then((req) => {
        crewRun(req, [{ id: "q2", who: "qa-quinn" }]);
        return ok(report());
      });
    const state = await runnerFor(repo, pm).runner.start("T-8", recipe(), { pm: { size: null } });
    expect(pm.calls[2]!.prompt).toMatch(/without qa-quinn checking the change since its last edit/);
    expect(state.status).toBe("done");
    expect(state.pm!.calls.map((c) => c.job)).toEqual(["pm", "qa", "pm", "qa"]);
  });

  it("has the PM fix a failing test run itself on a ticket it built, then asks you", async () => {
    const repo = tempGitRepo();
    const qaOnly = (req: StepRequest) => {
      crewRun(req, [{ id: `q${req.prompt.length}`, who: "qa-quinn" }]);
      return ok(report());
    };
    const pm = new FakeAgent("claude").then(ok(sizing())).then(qaOnly).then(qaOnly);
    const state = await runnerFor(repo, pm).runner.start("T-10", recipe({ test: 'node -e "process.exit(1)"' }), { pm: { size: null } });
    expect(pm.calls[2]!.prompt).toMatch(/failed[\s\S]*Fix the code yourself \(not the tests\)/);
    expect(state.pm!.ask?.kind).toBe("stuck");
  });

  it("stops a worker that keeps failing after one more try, and asks you", async () => {
    const repo = tempGitRepo();
    const pm = new FakeAgent("claude")
      .then(ok(sizing()))
      .then((req) => {
        crewRun(req, [
          { id: "t1", who: "qa-quinn", ok: false },
          { id: "t2", who: "qa-quinn", ok: false },
        ]);
        return { kind: "error", message: "Stopped." } satisfies StepOutcome;
      });
    const state = await runnerFor(repo, pm).runner.start("T-5", recipe(), { pm: { size: null } });
    expect(state.pm!.ask?.kind).toBe("stuck");
    expect(state.reason).toMatch(/Quinn kept failing/);
  });

  it("asks the PM's questions before any work starts, and plans again with your answer", async () => {
    const repo = tempGitRepo();
    const pm = new FakeAgent("claude")
      .then(ok(sizing({ questions: ["Which login page?"] })))
      .then(ok(sizing()))
      .then((req) => {
        crewRun(req, [
          { id: "t1", who: "dev-dev" },
          { id: "t2", who: "qa-quinn" },
        ]);
        return ok(report());
      });
    const first = await runnerFor(repo, pm).runner.start("T-6", recipe(), { pm: { size: null } });
    expect(first.status).toBe("paused");
    expect(first.baton.openQuestions).toEqual(["Which login page?"]);
    expect(first.approval).not.toBeNull();
    expect(first.pm!.ask).toBeNull();
    const done = await runnerFor(repo, pm).runner.resume(first.id, { feedback: "The admin one" });
    expect(pm.calls[1]!.prompt).toMatch(/The admin one/);
    expect(done.status).toBe("done");
  });

  it("takes the size you set on the ticket, and stops to ask when the ticket turns out bigger", async () => {
    const repo = tempGitRepo();
    const pm = new FakeAgent("claude")
      .then(ok(sizing({ size: "big" })))
      .then(ok(report({ outcome: "bigger", question: "It touches three services, not one." })))
      .then((req) => {
        crewRun(req, [
          { id: "t1", who: "dev-dev" },
          { id: "t2", who: "qa-quinn" },
        ]);
        return ok(report());
      });
    const asked = await runnerFor(repo, pm).runner.start("T-7", recipe(), { pm: { size: "normal" } });
    expect(asked.pm).toMatchObject({ size: "normal", sizeBy: "you", ask: { kind: "bigger" } });
    expect(asked.reason).toMatch(/three services/);
    const done = await runnerFor(repo, pm).runner.resume(asked.id, { approve: true });
    expect(done.status).toBe("done");
    expect(done.pm!.size).toBe("big");
    expect(Object.keys(pm.calls[2]!.agents!)).toContain("dev-rex");
  });

  it("refuses PM mode for a team it doesn't fit", async () => {
    const r = Recipe.parse({ team: { members: [TEAM.members[1], TEAM.members[3]] }, pm: { on: true } });
    await expect(runnerFor(tempGitRepo(), new FakeAgent("claude")).runner.start("x", r, { pm: { size: null } })).rejects.toThrow(/Nobody in the team plans yet/);
  });
});

describe("PM mode: chat", () => {
  it("sends chat questions to the PM alone, unless you turn that off or name someone", () => {
    const team = { ...TEAM, members: [...TEAM.members.slice(0, 4), { name: "Helper", agent: "claude", roles: ["answer"] }] };
    const r = Recipe.parse({ team, pm: { on: true } });
    expect(route("How does login work?", r).name).toBe("Mia");
    expect(route("@Helper how does login work?", r).name).toBe("Helper");
    const off = Recipe.parse({ team: { ...team, members: [team.members[4], ...team.members.slice(0, 4)] }, pm: { on: true, chatAlone: false } });
    expect(route("How does login work?", off).name).toBe("Helper");
  });
});

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const good = {
  title: "Add a notes file",
  type: "feature",
  description: "We need a notes file at the top of the repo so the team has one place to write things down.",
  acceptance: "- notes.txt exists at the top",
  area: "repo root",
  priority: "normal",
};

async function appProject(pm: FakeAgent, team: unknown = TEAM, on = true) {
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude: pm, codex: new FakeAgent("codex") }) });
  const dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  const recipe = await loadRecipe(dir);
  writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(Recipe.parse({ ...JSON.parse(JSON.stringify(recipe)), team, pm: { on, pmBuildsNormal: true } })));
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.com", "add", "-A"], { cwd: dir });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.com", "commit", "-qm", "setup"], { cwd: dir });
  const p = await app.engine.addProject(dir);
  return { dir, id: p.id };
}

describe("PM mode in the app", () => {
  it("shows a ticket's size, estimate and tokens, waits for your go-ahead on a big one, then waits for your approval", async () => {
    const pm = new FakeAgent("claude")
      .then(ok(sizing({ size: "big", estimateTokens: 5_000_000 })))
      .then((req) => {
        writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
        crewRun(req, [
          { id: "t1", who: "dev-dev" },
          { id: "t2", who: "qa-quinn" },
        ]);
        return ok(report());
      });
    const { dir, id } = await appProject(pm);
    const engine = app!.engine;
    const t = await engine.createTicket(id, good);
    await engine.settle(id);
    let now = (await engine.tickets(id)).tickets[0]!;
    expect(now.status).toBe("needs-go-ahead");
    expect(now.pm).toMatchObject({ size: "big", sizeBy: "pm", estimate: 5_000_000, limit: 6_250_000, ask: { kind: "plan" } });
    expect(now.history.at(-1)!.note).toMatch(/waits for your go-ahead/);
    expect((await engine.projects()).find((p) => p.id === id)!.tickets?.waiting).toBe(1);

    await expect(engine.goAheadTicket(id, t.id, { size: "huge" })).rejects.toThrow(/Pick a size/);
    await engine.goAheadTicket(id, t.id, { note: "Keep it plain" });
    await engine.settle(id);
    now = (await engine.tickets(id)).tickets[0]!;
    expect(now.status).toBe("needs-approval");
    expect(now.pm!.tokens).toBe(5_000 + 2 * 10_100);
    expect(now.pm!.workers).toMatchObject({ Dev: 10_000, Quinn: 10_000 });
    expect(pm.calls[1]!.prompt).toMatch(/Keep it plain/);
    expect(now.history.map((h) => h.status)).toEqual(expect.arrayContaining(["planning", "planned", "needs-go-ahead", "in-progress", "in-qa", "needs-approval"]));
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    await expect(engine.goAheadTicket(id, t.id, {})).rejects.toThrow(/isn't waiting for your go-ahead/);
  });

  it("takes a ticket that names one worker too, so its limit and the model you picked still count", async () => {
    const pm = new FakeAgent("claude").then(ok(sizing())).then((req) => {
      writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
      crewRun(req, [{ id: "t2", who: "qa-quinn" }]);
      return ok(report());
    });
    const { id } = await appProject(pm);
    const engine = app!.engine;
    await engine.chat(id, "@Dev add a notes file", null, null, undefined, false, "haiku");
    await engine.settle(id);
    const t = (await engine.tickets(id)).tickets[0]!;
    expect(t.pm).toMatchObject({ size: "normal", limit: expect.any(Number) });
    expect(pm.calls[0]!.model).toMatch(/haiku/);
    // The project manager hears whom you named.
    expect(pm.calls[0]!.prompt).toContain("The person named Dev for this.");
    expect(t.description).toBe("add a notes file");
  });

  it("takes a size on the ticket form", () => {
    expect(checkTicket({ ...good, size: "small" }).size).toBe("small");
    expect(checkTicket({ ...good, size: "auto" }).size).toBeUndefined();
    expect(() => checkTicket({ ...good, size: "tiny" })).toThrow(/Pick a size/);
  });

  it("keeps the full team's way, and says so, when PM mode is on but the team doesn't fit it", async () => {
    const pm = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    for (let i = 0; i < 10; i++) {
      pm.then((req) => ok(isSizing(req) ? sizing() : { summary: "plan", plan: "1. x", parts: null, decisions: [], filesChanged: [], tests: { command: null, passed: null }, openQuestions: [], next: "go", lessons: [] }));
    }
    app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude: pm, codex, "kimi-api": pm }) });
    const { id } = await (async () => {
      const dir = tempGitRepo();
      await initCommand(dir, { classic: true }, () => {});
      const recipe = await loadRecipe(dir);
      const team = { members: [{ ...TEAM.members[0], agent: "kimi-api" }, TEAM.members[1]] };
      const plain = JSON.parse(JSON.stringify(recipe));
      writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(Recipe.parse({ ...plain, agents: { ...plain.agents, "kimi-api": { provider: "kimi", type: "custom-api" } }, team, pm: { on: true } })));
      execFileSync("git", ["add", "-A"], { cwd: dir });
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.com", "commit", "-qm", "setup"], { cwd: dir });
      return { dir, id: (await app!.engine.addProject(dir)).id };
    })();
    const t = await app!.engine.createTicket(id, good);
    const first = (await app!.engine.tickets(id)).tickets.find((x) => x.id === t.id)! as Ticket;
    expect(first.history.some((h) => /Project manager mode is on, but .*full team works this ticket/.test(h.note))).toBe(true);
    await app!.engine.closeTicket(id, t.id).catch(() => undefined);
  });

  it("has the Tickets page show the size, the tokens and a go-ahead button, and Settings turn PM mode on", () => {
    expect(APP_PAGE).toContain('id="tksize"');
    expect(APP_PAGE).toContain('data-act="go"');
    expect(APP_PAGE).toContain('id="pmon"');
    expect(APP_PAGE).toContain("needs-go-ahead");
    expect(readFileSync(join(process.cwd(), "README.md"), "utf8")).toMatch(/roject manager mode/);
  });
});

describe("PM mode: the skills you tick on the Team page", () => {
  function home() {
    const h = tempDir();
    const skill = (dir: string, name: string, body: string) => {
      mkdirSync(join(h, dir, name), { recursive: true });
      writeFileSync(join(h, dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} things\n---\n${body}\n`);
    };
    skill(".claude/skills", "caveman", "Talk short.");
    skill(".codex/skills", "codex-only", "Codex things.");
    skill(".claude/plugins/cache/market/superpowers/1.0.0/skills", "brainstorming", "Think first. ".repeat(100));
    return h;
  }

  it("finds each skill's size and the name Claude Code knows it by", () => {
    const skills = findSkills(tempDir(), home());
    const by = (n: string) => skills.find((k) => k.name === n)!;
    expect(by("caveman").claudeName).toBe("caveman");
    expect(by("brainstorming").claudeName).toBe("superpowers:brainstorming");
    expect(by("codex-only").claudeName).toBeNull();
    expect(by("brainstorming").size).toBeGreaterThan(1200);
  });

  it("loads a worker's ticked skills into its subagent, and gives the PM its own once", async () => {
    const team = {
      members: [
        { ...TEAM.members[0], skills: ["caveman"] },
        TEAM.members[1],
        { ...TEAM.members[3], skills: ["brainstorming", "codex-only"] },
      ],
    };
    const pm = new FakeAgent("claude")
      .then(ok(sizing()))
      .then((req) => {
        crewRun(req, [{ id: "t2", who: "qa-quinn" }]);
        return ok(report());
      });
    const runner = new Runner({ repoDir: tempGitRepo(), home: home(), adapters: { claude: pm, codex: new FakeAgent("codex") } });
    const state = await runner.start("T-9", Recipe.parse({ team, pm: { on: true, pmBuildsNormal: true } }), { pm: { size: null } });
    expect(state.status).toBe("done");
    const qa = Object.values(pm.calls[1]!.agents!).find((a) => a.description.startsWith("Quinn"))!;
    expect(qa.skills).toEqual(["superpowers:brainstorming"]);
    expect(qa.prompt).toMatch(/Your skills: codex-only/);
    // On a normal ticket the PM builds, so QA is the only subagent.
    expect(Object.keys(pm.calls[1]!.agents!)).toEqual(["qa-quinn"]);
    // The PM's own skill is written out once, in its first step; its work step continues that session.
    expect(pm.calls[0]!.prompt).toMatch(/<skill name="caveman">[\s\S]*Talk short/);
    expect(pm.calls[1]!.prompt).not.toMatch(/Talk short/);
    // The Claude Code flag carries them.
    const args = new ClaudeAdapter().buildArgs({ ...pm.calls[1]!, prompt: "x" });
    expect(JSON.parse(args[args.indexOf("--agents") + 1]!)["qa-quinn"].skills).toEqual(["superpowers:brainstorming"]);
  });

  it("shows on the Team page about how many tokens each skill adds", () => {
    expect(APP_PAGE).toContain('class="sz"');
    expect(APP_PAGE).toContain("how many tokens a skill adds each time this worker starts");
  });
});
