import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyQuick, initCommand, runCommand, teamCommand } from "../src/cli/commands.js";
import { chatTurn } from "../src/core/chat.js";
import { focusWords, softwareTeam } from "../src/core/presets.js";
import { hasNoAgents, loadRecipe, parseRecipe, Recipe, recipeToYaml, starterRecipe } from "../src/core/recipe.js";
import { memberFromRole, nextRole, ROLE_TEMPLATES, roleChoices, roleTemplate, suggestName, suggestRole } from "../src/core/roles.js";
import { NO_AGENTS_MESSAGE, needAgents, readyToRun, teamGaps, teamNotes } from "../src/core/team.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { officeApi } from "../src/office/server.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { RunStore } from "../src/core/store.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

const SKILLS = [
  { name: "writing-plans", description: "Write a plan" },
  { name: "test-driven-development", description: "Tests first" },
  { name: "frontend-design", description: "Design web pages" },
];

describe("notes about a team", () => {
  it("leaves out what the Team page has no box for, and the terminal still says it", () => {
    const r = { ...starterRecipe(), only: null };
    const team = softwareTeam(SKILLS).team;
    r.team = { ...team, members: team.members.map((m) => ({ ...m, cli: "claude" })), maxAtOnce: 1, backups: { plan: "Backend" } };
    expect(teamNotes(r).join(" ")).toContain("Backend is the backup for planning");
    expect(teamNotes(r, true).join(" ")).not.toMatch(/backup|at most/);
  });
});

describe("a project that starts with only the brain", () => {
  it("is a valid recipe with an empty team that survives a save", () => {
    const r = starterRecipe();
    expect(r.team?.members).toEqual([]);
    expect(hasNoAgents(r)).toBe(true);
    const again = parseRecipe(recipeToYaml(r));
    expect(again.team?.members).toEqual([]);
    expect(hasNoAgents(again)).toBe(true);
    expect(teamNotes(r)).toEqual([expect.stringContaining("No AI agents yet")]);
    // The classic setup is still there for anyone who asks for it.
    expect(hasNoAgents(Recipe.parse({}))).toBe(false);
  });

  it("refuses a run, a quick ask and a chat message with a clear next step, but still remembers things", async () => {
    const r = starterRecipe();
    expect(() => needAgents(r)).toThrow(NO_AGENTS_MESSAGE);
    expect(NO_AGENTS_MESSAGE).toContain("Team page");
    expect(() => applyQuick(r, { quick: true })).toThrow(/no AI agents yet/);

    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    await expect(runCommand(dir, "Add a thing", { adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") } }, () => {})).rejects.toThrow(/no AI agents yet/);
    const recipe = await loadRecipe(dir);
    const saved = await chatTurn("remember that we use tabs", { repoDir: dir, recipe, adapters: {} as never });
    expect(saved.reply.text).toContain("Saved to the shared memory");
    await expect(chatTurn("fix the login page", { repoDir: dir, recipe, adapters: {} as never })).rejects.toThrow(/no AI agents yet/);
  });
});

describe("jobs for a new agent", () => {
  it("suggests a job from what was typed, the longest match first", () => {
    expect(suggestRole("front end developer")?.id).toBe("frontend");
    expect(suggestRole("Frontend")?.id).toBe("frontend");
    expect(suggestRole("QA")?.id).toBe("qa");
    expect(suggestRole("full stack developer")?.id).toBe("fullstack");
    expect(suggestRole("developer")?.id).toBe("fullstack");
    expect(suggestRole("security")?.id).toBe("security");
    expect(suggestRole("banana")).toBeNull();
    expect(suggestRole("")).toBeNull();
  });

  it("suggests someone to plan, then build, then check, then the specialists", () => {
    expect(nextRole([]).id).toBe("pm");
    expect(nextRole([{ roles: ["plan", "answer"] }]).id).toBe("fullstack");
    expect(nextRole([{ roles: ["plan"] }, { roles: ["code"] }]).id).toBe("reviewer");
    expect(nextRole([{ roles: ["plan"] }, { roles: ["code"] }, { roles: ["review"] }]).id).toBe("frontend");
    expect(nextRole([{ roles: ["plan"] }, { roles: ["code"], title: "Front-end developer" }, { roles: ["review"] }]).id).toBe("backend");
  });

  it("gives each job a name nobody has yet", () => {
    const fe = roleTemplate("frontend")!;
    expect(suggestName(fe, [])).toBe("Pixel");
    expect(suggestName(fe, ["pixel"])).toBe("Nova");
    expect(suggestName(fe, fe.names)).toBe("Pixel 2");
    // Every job has names, a description and at least one role.
    for (const t of ROLE_TEMPLATES) {
      expect(t.names.length).toBeGreaterThan(0);
      expect(t.about.length).toBeGreaterThan(20);
      expect(t.roles.length).toBeGreaterThan(0);
    }
    expect(new Set(ROLE_TEMPLATES.map((t) => t.id)).size).toBe(ROLE_TEMPLATES.length);
  });

  it("fills a member from a job with only the skills on this computer, and it passes the recipe check", () => {
    const m = memberFromRole(roleTemplate("frontend")!, { name: "  ", cli: "claude" }, SKILLS, ["Pixel"]);
    expect(m).toMatchObject({ name: "Nova", title: "Front-end developer", cli: "claude", roles: ["code", "answer"], model: null });
    expect(m.skills).toEqual(["test-driven-development", "frontend-design"]);
    const named = memberFromRole(roleTemplate("devops")!, { name: "Rook", cli: "codex" }, []);
    expect(named).toMatchObject({ name: "Rook", git: true, skills: [] });
    const r = Recipe.parse({ team: { members: [m, named, memberFromRole(roleTemplate("pm")!, { cli: "claude" }, SKILLS)] } });
    expect(r.team?.members.map((x) => x.name)).toEqual(["Nova", "Rook", "Sage"]);
  });

  it("lists the jobs with their skills checked against this computer", () => {
    const choices = roleChoices(SKILLS);
    const fe = choices.find((c) => c.id === "frontend")!;
    expect(fe.skills.filter((s) => s.ticked).map((s) => s.name)).toEqual(["test-driven-development", "frontend-design"]);
    expect(fe.skills.find((s) => s.name === "systematic-debugging")).toMatchObject({ installed: false, ticked: false });
    expect(fe.keywords).toContain("front end");
  });

  it("steers work by the new job titles too", () => {
    expect(focusWords("Mobile developer")).toContain("ios");
    expect(focusWords("Security reviewer")).toContain("auth");
    expect(focusWords("Technical writer")).toContain("readme");
    expect(focusWords("Data engineer")).toContain("sql");
    expect(focusWords("Software architect")).toContain("refactor");
  });
});

describe("the command line", () => {
  it("init starts with no agents, and --classic keeps Claude and Codex", async () => {
    const dir = tempGitRepo();
    const out: string[] = [];
    await initCommand(dir, {}, (l) => out.push(l));
    expect(hasNoAgents(await loadRecipe(dir))).toBe(true);
    expect(out.join("\n")).toContain("no AI agents yet, only the shared brain");
    expect(out.join("\n")).toContain("team jobs");
    expect(readFileSync(join(dir, ".ai-connectors", "brain", "AI Office", "Memory", "Conventions.md"), "utf8")).toBeTruthy();

    const classic = tempGitRepo();
    await initCommand(classic, { classic: true }, () => {});
    expect((await loadRecipe(classic)).team).toBeNull();
  });

  it("adds named agents from jobs, lists the jobs, and goes back to only the brain", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    const out: string[] = [];
    const print = (l: string) => out.push(l);
    await teamCommand(dir, "list", [], {}, print);
    expect(out.join("\n")).toContain("No AI agents yet");

    out.length = 0;
    await teamCommand(dir, "jobs", [], {}, print);
    expect(out.join("\n")).toMatch(/pm\s+Project manager {2}\(suggested next\)/);
    expect(out.join("\n")).toContain("Front-end developer");

    await teamCommand(dir, "add", ["Pixel"], { as: "frontend", cli: "claude" }, print);
    await teamCommand(dir, "add", [], { as: "backend", model: "sonnet" }, print);
    await expect(teamCommand(dir, "add", ["X"], { as: "astronaut" }, print)).rejects.toThrow(/no job called "astronaut"/);
    await expect(teamCommand(dir, "add", ["X"], { as: "qa", cli: "nobody" }, print)).rejects.toThrow(/Say which AI runs it/);
    let r = await loadRecipe(dir);
    expect(r.team?.members).toMatchObject([
      { name: "Pixel", title: "Front-end developer", cli: "claude", roles: ["code", "answer"] },
      { name: "Atlas", title: "Back-end developer", cli: "claude", model: "sonnet" },
    ]);
    expect(r.team!.members[0]!.about).toContain("user interface");

    await teamCommand(dir, "remove", ["Pixel"], {}, print);
    await teamCommand(dir, "remove", ["Atlas"], {}, print);
    r = await loadRecipe(dir);
    expect(hasNoAgents(r)).toBe(true);
  });

  it("saves a team built one agent at a time, and a run says who is still missing", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    await teamCommand(dir, "add", ["Pixel"], { as: "frontend", cli: "claude" }, () => {});
    const r = await loadRecipe(dir);
    expect(teamGaps(r)).toEqual([expect.stringContaining("Nobody in the team plans yet, so the plan step can't run. Add a project manager")]);
    expect(teamNotes(r)[0]).toContain("Nobody in the team plans yet");
    expect(() => readyToRun(r)).toThrow(/Add a project manager/);
    await expect(runCommand(dir, "Add a thing", { adapters: { claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }, full: true }, () => {})).rejects.toThrow(/Nobody in the team plans yet/);
  });

  it("runs a task once you've added a planner, a builder and a reviewer", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    await teamCommand(dir, "add", ["Sage"], { as: "pm", cli: "claude" }, () => {});
    await teamCommand(dir, "add", ["Echo"], { as: "fullstack" }, () => {});
    await teamCommand(dir, "add", ["Hawk"], { as: "reviewer", cli: "claude" }, () => {});
    const claude = new FakeAgent("claude").then(ok(work({ plan: "Plan" })), ok(review()), ok(work({ summary: "Built it" })), ok(review()));
    const codex = new FakeAgent("codex");
    const out: string[] = [];
    const state = await runCommand(dir, "Add a thing", { adapters: { claude, codex }, full: true }, (l) => out.push(l));
    expect(state.status).toBe("done");
    expect(out.join("\n")).toContain("Sage");
  });
});

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const KEY = "test-key-no-agents";

function call(path: string, method = "GET", body?: unknown): Promise<{ status: number; body: any }> {
  const url = new URL(app!.origin);
  const headers: Record<string, string> = { host: url.host, cookie: `aic_key=${KEY}` };
  if (method !== "GET") headers.origin = app!.origin;
  const data = body === undefined ? undefined : JSON.stringify(body);
  if (data) headers["content-type"] = "application/json";
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: Number(url.port), path, method, headers }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

describe("the desktop app", () => {
  it("sets a project up with only the brain, says so, and offers jobs and provider agents", async () => {
    app = await startApp({ configDir: tempDir(), key: KEY, adapters: () => ({ claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }) });
    const dir = tempGitRepo();
    const { id } = (await call("/api/projects", "POST", { path: dir })).body;
    expect((await call(`/api/projects/${id}/setup`, "POST", {})).status).toBe(200);
    const list = (await call("/api/projects")).body;
    expect(list[0]).toMatchObject({ setUp: true, noAgents: true });

    const s = (await call(`/api/projects/${id}/settings`)).body;
    expect(s.noAgents).toBe(true);
    expect(s.recipe.team.members).toEqual([]);
    expect(s.roles.map((r: { id: string }) => r.id)).toEqual(ROLE_TEMPLATES.map((t) => t.id));
    const ds = s.newAgents.find((a: { id: string }) => a.id === "ds-pro");
    expect(ds).toMatchObject({ provider: "deepseek", type: "claude", entry: { provider: "deepseek" } });
    // A DeepSeek member gets DeepSeek models in its menu before the agent is even added.
    expect(s.models.catalog["ds-pro"].length).toBeGreaterThan(0);
    // The same provider's plain API is offered too, for a member who only plans, reviews or answers.
    const api = s.newAgents.find((a: { id: string }) => a.id === "ds-api");
    expect(api).toMatchObject({ type: "custom-api", provider: "deepseek", entry: { provider: "deepseek", type: "custom-api" } });

    // Sending work is refused with what to do; remembering still works.
    const chat = await call(`/api/projects/${id}/chat`, "POST", { message: "fix the login page" });
    expect(chat.status).toBe(409);
    expect(chat.body.error).toContain("no AI agents yet");
    expect((await call(`/api/projects/${id}/chat`, "POST", { message: "remember that we use tabs" })).status).toBe(200);
    expect((await call(`/api/projects/${id}/runs`, "POST", { task: "Add a thing" })).body.error).toContain("no AI agents yet");
    expect((await call(`/api/projects/${id}/tickets`, "POST", { title: "Add a thing", body: "Make it" })).status).toBe(409);

    // Save one agent from a job on DeepSeek: the agent entry comes along, and the office is no longer empty.
    const recipe = s.recipe;
    recipe.agents["ds-pro"] = ds.entry;
    recipe.team.members = [memberFromRole(roleTemplate("fullstack")!, { name: "Remy", cli: "ds-pro" }, [])];
    const saved = await call(`/api/projects/${id}/settings`, "PUT", { recipe });
    expect(saved.status).toBe(200);
    expect(saved.body.noAgents).toBe(false);
    expect(saved.body.recipe.team.members[0]).toMatchObject({ name: "Remy", cli: "ds-pro", title: "Full-stack developer" });
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toContain("ds-pro:");

    // A reviewer on the plain API saves, and its agent comes along; a developer there is turned back.
    const withApi = saved.body.recipe;
    withApi.agents["ds-api"] = api.entry;
    withApi.team.members.push(memberFromRole(roleTemplate("reviewer")!, { name: "Vera", cli: "ds-api" }, []));
    const reviewer = await call(`/api/projects/${id}/settings`, "PUT", { recipe: withApi });
    expect(reviewer.status).toBe(200);
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toMatch(/ds-api:[\s\S]*type: custom-api/);
    withApi.team.members.push(memberFromRole(roleTemplate("fullstack")!, { name: "Dex", cli: "ds-api" }, []));
    expect((await call(`/api/projects/${id}/settings`, "PUT", { recipe: withApi })).status).toBe(400);
    withApi.team.members.pop();
    saved.body.recipe = withApi;

    // And back to only the brain.
    saved.body.recipe.team.members = [];
    const empty = await call(`/api/projects/${id}/settings`, "PUT", { recipe: saved.body.recipe });
    expect(empty.status).toBe(200);
    expect(empty.body.noAgents).toBe(true);
    expect(readFileSync(join(dir, ".ai-connectors", "brain", "AI Office", "Team.md"), "utf8")).toContain("No AI agents yet");
  });

  it("has the add-an-agent picker and the only-the-brain banner on the page", () => {
    for (const bit of ['id="addmember"', "Add a worker", 'id="rolepick"', "Suggested next", 'id="noagents"', 'id="emptyteam"', "From your AI providers", "Set up your team"]) {
      expect(APP_PAGE).toContain(bit);
    }
  });

  it("tells the office who sits there before any run, so a project with no agents shows just the brain", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, {}, () => {});
    const empty = await officeApi(new RunStore(dir), "api/team");
    expect(empty.code).toBe(200);
    expect(empty.body).toMatchObject({ team: { members: [] }, only: null });
    await teamCommand(dir, "add", ["Pixel"], { as: "frontend", cli: "claude" }, () => {});
    const one = (await officeApi(new RunStore(dir), "api/team")).body as { team: { members: Array<{ name: string; cli: string }> } };
    expect(one.team.members).toMatchObject([{ name: "Pixel", cli: "claude" }]);
    expect(OFFICE_PAGE).toContain('fetch("api/team")');
    expect(OFFICE_PAGE).toContain("function idleAgents(r)");
    // Rooms list the team's named agents before any run too.
    expect(OFFICE_PAGE).toContain("idle ? idle.agents : null");
  });

  it("keeps an older project with no team file working the classic way", async () => {
    const dir = tempGitRepo();
    writeFileSync(join(dir, "ai-connectors.yaml"), "version: 1\n");
    expect((await loadRecipe(dir)).team).toBeNull();
  });
});
