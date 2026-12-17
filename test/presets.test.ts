import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { assignParts, bestFit, focusScore, focusWords, SOFTWARE_TEAM, softwareTeam, suggestSkills } from "../src/core/presets.js";
import { defaultRecipe, parseRecipe, recipeToYaml, type Recipe } from "../src/core/recipe.js";
import { route } from "../src/core/router.js";
import { Runner } from "../src/core/runner.js";
import { findSkills } from "../src/core/skills.js";
import type { RunEvent } from "../src/core/store.js";
import { describeTeam, teamNotes } from "../src/core/team.js";
import { FakeAgent, ok, review, tempGitRepo, work } from "./helpers.js";

const installed = (...names: Array<string | [string, string]>) =>
  names.map((n) => (Array.isArray(n) ? { name: n[0], description: n[1] } : { name: n, description: "" }));

function withTeam(team: Recipe["team"]): Recipe {
  const doc = parse(recipeToYaml(defaultRecipe()));
  doc.team = team;
  return parseRecipe(stringify(doc));
}

describe("job titles", () => {
  it("bring the words of the job, plus the member's own", () => {
    const w = focusWords("Frontend developer", ["Payments"]);
    expect(w).toContain("css");
    expect(w).toContain("component");
    expect(w).toContain("payments");
    expect(w).not.toContain("database");
    expect(focusWords("Backend developer")).toContain("database");
    expect(focusWords(null, [])).toEqual([]);
  });

  it("match whole words, in paths too", () => {
    expect(focusScore(["css", "components"], "Fix src/components/Nav.tsx and its styles.css")).toBe(2);
    expect(focusScore(["ui"], "Build the guide")).toBe(0);
  });

  it("pick the member whose job fits the text, or nobody", () => {
    const desks = [
      { name: "Frontend", title: "Frontend developer", focus: [] },
      { name: "Backend", title: "Backend developer", focus: [] },
    ];
    expect(bestFit(desks, "fix the button css on the login page")?.desk.name).toBe("Frontend");
    expect(bestFit(desks, "add an api endpoint that saves to the database")?.desk.name).toBe("Backend");
    expect(bestFit(desks, "rename the variable x")).toBeNull();
  });
});

describe("sharing a split build", () => {
  const coders = [
    { name: "Frontend", title: "Frontend developer", focus: [] },
    { name: "Backend", title: "Backend developer", focus: [] },
  ];
  const part = (title: string, files: string[], owner: string | null = null) => ({ title, brief: title, files, owner });

  it("gives each part to the owner the plan named", () => {
    expect(assignParts([part("API", ["a.ts"], "Backend"), part("Page", ["b.ts"], "frontend")], coders)).toEqual([1, 0]);
  });

  it("falls back to the coder whose job fits, then whoever is free, then the lead", () => {
    expect(assignParts([part("Save orders", ["src/api/orders.ts"]), part("Order page", ["src/components/Orders.tsx"])], coders)).toEqual([1, 0]);
    expect(assignParts([part("One", ["x"]), part("Two", ["y"]), part("Three", ["z"])], coders)).toEqual([0, 1, 0]);
    expect(assignParts([part("One", ["x"])], [])).toEqual([0]);
  });

  it("works without titles the way it always did: in order, the rest to the lead", () => {
    const plain = [{ name: null }, { name: null }];
    expect(assignParts([part("A", ["a"]), part("B", ["b"]), part("C", ["c"])], plain)).toEqual([0, 1, 0]);
  });
});

describe("the software team preset", () => {
  it("is a valid team with a lead planner, a backup on the other CLI and someone on git", () => {
    const { team } = softwareTeam([]);
    const recipe = withTeam(team);
    expect(recipe.team!.members.map((m) => m.title)).toEqual(["Project manager", "Frontend developer", "Backend developer", "UI/UX designer", "QA engineer", "DevOps engineer"]);
    expect(recipe.team!.leadPlanner).toBe("PM");
    expect(recipe.team!.members.filter((m) => m.git).map((m) => m.name)).toEqual(["DevOps"]);
    expect(teamNotes(recipe)).toEqual([]);
    expect(describeTeam(recipe.team!)[1]).toContain("Frontend, Frontend developer (Claude Code");
    // Three members on each CLI, so all six get a desk in the office.
    expect(team.members.filter((m) => m.cli === "claude")).toHaveLength(3);
  });

  it("ticks only the suggested skills that are on this computer, and lists the rest", () => {
    const s = suggestSkills(SOFTWARE_TEAM[0]!, installed("brainstorming", "caveman"));
    expect(s).toEqual([
      { name: "brainstorming", installed: true, ticked: true, why: "named" },
      { name: "writing-plans", installed: false, ticked: false, why: "named" },
      { name: "caveman", installed: true, ticked: false, why: "optional" },
    ]);
    const { team } = softwareTeam(installed("brainstorming", "caveman"));
    expect(team.members[0]!.skills).toEqual(["brainstorming"]);
    expect(team.members.find((m) => m.name === "DevOps")!.skills).toEqual(["caveman"]);
  });

  it("matches other skills by what their description says", () => {
    const found = installed(
      ["ponytail", "Design polished interfaces: layout, typography and visual hierarchy."],
      ["shorty", "Terse replies with fewer tokens."],
      ["weather", "Looks up the forecast."],
    );
    const designer = suggestSkills(SOFTWARE_TEAM.find((m) => m.name === "Designer")!, found);
    expect(designer.find((s) => s.name === "ponytail")).toEqual({ name: "ponytail", installed: true, ticked: true, why: "matched" });
    expect(designer.some((s) => s.name === "weather")).toBe(false);
    // A short-answers skill is offered unticked to QA, and ticked for DevOps, which mostly reports status.
    const qa = suggestSkills(SOFTWARE_TEAM.find((m) => m.name === "QA")!, found);
    expect(qa.find((s) => s.name === "shorty")).toMatchObject({ ticked: false, why: "optional" });
    const devops = suggestSkills(SOFTWARE_TEAM.find((m) => m.name === "DevOps")!, found);
    expect(devops.find((s) => s.name === "shorty")).toMatchObject({ ticked: true, why: "matched" });
    expect(suggestSkills(SOFTWARE_TEAM.find((m) => m.name === "Backend")!, found).some((s) => s.name === "shorty")).toBe(false);
  });

  it("finds skills that come with Claude Code plugins", () => {
    const home = mkdtempSync(join(tmpdir(), "aic-home-"));
    const dir = join(home, ".claude", "plugins", "cache", "market", "superpowers", "5.1.0", "skills", "brainstorming");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\nname: brainstorming\ndescription: Talk it through first.\n---\nSteps.");
    mkdirSync(join(home, ".claude", "plugins", "cache", "market", "superpowers", "4.0.0", "skills", "old"), { recursive: true });
    const found = findSkills(mkdtempSync(join(tmpdir(), "aic-repo-")), home);
    expect(found.map((s) => [s.name, s.from])).toEqual([["brainstorming", "your Claude Code plugin superpowers"]]);
  });
});

describe("routing by job title", () => {
  const recipe = withTeam(softwareTeam([]).team);

  it("sends frontend work to the frontend developer and backend work to the backend developer", () => {
    const front = route("fix the button css on the settings page", recipe);
    expect(front.name).toBe("Frontend");
    expect(front.reason).toContain("Frontend's job as Frontend developer");
    expect(route("add an api endpoint that writes to the database", recipe).name).toBe("Backend");
    // Nothing that fits a job: the first coder, as before.
    expect(route("rename foo to bar", recipe).name).toBe("Frontend");
  });

  it("answers a backend question from the backend developer", () => {
    expect(route("why does the api return a 500 from the database?", recipe).name).toBe("Backend");
  });

  it("still lets an @name win, and moves on when the fitting member is out of usage", () => {
    expect(route("@Backend fix the button css", recipe).name).toBe("Backend");
    const reading = { at: new Date().toISOString(), windows: [{ usedPercent: 100, resetsAt: new Date(Date.now() + 3600_000).toISOString(), minutes: 300 }] };
    const r = route("fix the button css", recipe, { limits: { claude: reading as never } });
    expect(r.name).toBe("Backend");
  });

  it("asks the reviewer whose job fits the change first", () => {
    const r = route("fix the docker build in the ci pipeline", recipe);
    // The change is on Claude (Frontend), so a Codex reviewer checks it: DevOps fits CI work.
    expect(r.reviewerName).toBe("DevOps");
  });
});

describe("a split build by job title", () => {
  it("names the coders in the plan prompt and gives each part to its owner", async () => {
    const repoDir = tempGitRepo();
    const claude = new FakeAgent("claude");
    const codex = new FakeAgent("codex");
    const events: RunEvent[] = [];
    const runner = new Runner({ repoDir, adapters: { claude, codex }, onEvent: (e) => events.push(e) });
    const recipe = withTeam({
      members: [
        { name: "PM", title: "Project manager", focus: [], cli: "claude", model: null, roles: ["plan"], skills: [], about: null },
        { name: "Frontend", title: "Frontend developer", focus: [], cli: "claude", model: null, roles: ["code"], skills: [], about: null },
        { name: "Backend", title: "Backend developer", focus: [], cli: "codex", model: null, roles: ["code", "review"], skills: [], about: null },
      ],
      leadPlanner: "PM",
      mergePlans: "auto",
      maxAtOnce: 4,
      backups: {},
    });
    let planPrompt = "";
    claude.then((req) => {
      planPrompt = req.prompt;
      return ok(
        work({
          plan: "API and page",
          parts: [
            { title: "Orders API", brief: "Add the API", files: ["api.txt"], owner: "Backend" },
            { title: "Orders page", brief: "Add the page", files: ["page.txt"], owner: "Frontend" },
          ],
        }),
      );
    });
    codex.then(ok(review()));
    claude.then((req) => {
      expect(req.prompt).toContain("Orders page");
      expect(req.prompt).toContain("Your job in this team: Frontend developer.");
      writeFileSync(join(req.cwd, "page.txt"), "page\n");
      return ok(work({ summary: "Added the page" }));
    });
    codex.then((req) => {
      expect(req.prompt).toContain("Orders API");
      writeFileSync(join(req.cwd, "api.txt"), "api\n");
      return ok(work({ summary: "Added the API" }));
    });
    claude.then(ok(work({ summary: "Joined" })));
    codex.then(ok(review()));

    const state = await runner.start("Add orders", recipe);

    expect(planPrompt).toContain("The coders are: Frontend (Frontend developer); Backend (Backend developer).");
    expect(state.status).toBe("done");
    const split = events.find((e) => e.type === "split");
    expect(split && split.type === "split" && split.parts.map((p) => [p.name, p.title])).toEqual([
      ["Frontend", "Orders page"],
      ["Backend", "Orders API"],
    ]);
  });
});
