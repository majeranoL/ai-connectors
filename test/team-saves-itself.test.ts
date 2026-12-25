import { describe, expect, it } from "vitest";
import { defaultRecipe } from "../src/core/recipe.js";
import { initCommand } from "../src/cli/commands.js";
import { AppEngine } from "../src/desktop/engine.js";
import { RunStore } from "../src/core/store.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

type Json = Record<string, any>;
const ROLES = ["plan", "code", "review", "answer"];
const member = (name: string, more: Json = {}): Json => ({ name, cli: "claude", roles: ["code"], title: null, focus: [], model: null, skills: [], about: null, git: false, ...more });

/** The Team page with rows the test can change, as readMembers looks for them. */
async function app(opts: { running?: string; team?: Json | null; confirm?: (t: string) => boolean } = {}) {
  let recipe: Json = { ...structuredClone(defaultRecipe()), team: opts.team === undefined ? { members: [member("Sage", { roles: ["plan"] }), member("Cody")], leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {} } : opts.team };
  const puts: Json[] = [];
  const project = { id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: opts.running ?? null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null };
  const w = await appWindow((method, path, body) => {
    if (path === "/api/projects") return [project];
    if (path.endsWith("/settings")) {
      if (method === "PUT") puts.push((recipe = body!.recipe));
      return { recipe, plans: {}, keys: [], roles: [], skills: [], teamNotes: [], brain: { dir: "", vault: "" }, presets: { software: { team: { ...recipe.team, members: [member("Frontend")] }, suggestions: {} } } };
    }
    return path.endsWith("/runs") ? [] : path.includes("/chat") ? { conversations: [], current: null, pending: null, members: [] } : { tools: [], ok: true };
  }, { ...(opts.confirm ? { confirm: opts.confirm } : {}), stored: { "aic.project": "shop" } });
  let rows: Json[] = [];
  const box = (value: unknown) => ({ value, checked: value });
  const row = (m: Json): Json => {
    const more: Json = { classList: { contains: () => true }, remove() {}, cells: { title: box(m.title ?? ""), focus: box(""), about: box(m.about ?? ""), git: box(m.git) }, querySelector: (q: string) => more.cells[/data-k=(\w+)/.exec(q)?.[1] ?? ""] ?? null, querySelectorAll: () => [] };
    const tr: Json = {
      cells: { name: box(m.name), cli: box(m.cli) }, roles: Object.fromEntries(ROLES.map((r) => [r, box(m.roles.includes(r))])), nextElementSibling: more, previousElementSibling: { remove() {} },
      getAttribute: () => null, remove: () => void (rows = rows.filter((x) => x !== tr)),
      querySelector: (q: string) => tr.cells[/data-k=(\w+)/.exec(q)?.[1] ?? ""] ?? tr.roles[/data-role=(\w+)/.exec(q)?.[1] ?? ""] ?? (q === ".mpick" ? { getAttribute: () => m.cli, querySelector: () => box("") } : null),
    };
    return tr;
  };
  // Drawing the team fills the rows from the saved one; a test then changes a row like a person would.
  const members = w.$("members");
  let html = "";
  Object.defineProperty(members, "innerHTML", { get: () => html, set: (v: string) => { html = v; rows = [...v.matchAll(/data-k="name" value="([^"]*)"/g)].map((m) => row((recipe.team?.members ?? []).find((x: Json) => x.name === m[1]) ?? member(m[1]!))); } });
  members.querySelectorAll = (q: string) => (q === "tr[data-i]" ? rows : rows.map(() => ({})));
  await w.press("nav", { "data-view": "team" });
  const names = () => recipe.team?.members.map((m: Json) => m.name);
  return {
    ...w, puts, names, rows: () => rows, recipe: () => recipe,
    leave: (i: number, k: string, value: string) => { rows[i]!.cells[k].value = value; return w.fire("view-team", "change", { id: "", closest: () => null }); },
    tickRole: (i: number, r: string, on: boolean) => { rows[i]!.roles[r].checked = on; return w.fire("view-team", "change", { id: "", closest: () => null }); },
    drop: (i: number) => { const tr = rows[i]!; return w.fire("members", "click", { hasAttribute: (k: string) => k === "data-drop", getAttribute: () => null, closest: (q: string) => (q === "tr" ? tr : null) }); },
  };
}

describe("a Team page that saves itself", () => {
  it("saves a tick and a name you left, each with one Undo", async () => {
    const w = await app();
    await w.tickRole(1, "review", true);
    expect(w.recipe().team.members[1].roles).toEqual(["code", "review"]);
    await w.leave(1, "name", "Nova");
    expect([w.names(), w.$("teammsg").textContent, w.$("teamundo").hidden]).toEqual([["Sage", "Nova"], "Saved.", false]);
    await w.click("teamundo");
    expect([w.names(), w.recipe().team.members[1].roles]).toEqual([["Sage", "Cody"], ["code", "review"]]);
    expect([w.$("teammsg").textContent, w.$("teamundo").hidden]).toEqual(["Undone.", true]);
  });

  it("takes back what is still being saved when you press Undo", async () => {
    const w = await app();
    const left = w.leave(1, "name", "Nova");
    for (let i = 0; i < 50 && !w.puts.length; i++) await Promise.resolve();
    expect(w.names()).toEqual(["Sage", "Nova"]);
    await w.click("teamundo");
    await left;
    expect([w.names(), w.$("teammsg").textContent]).toEqual([["Sage", "Cody"], "Undone."]);
  });

  it("saves nothing while you type, or when nothing is different", async () => {
    const w = await app();
    await w.fire("view-team", "input", { id: "", closest: () => null });
    await w.fire("view-team", "change", { id: "", closest: () => null });
    expect(w.puts).toHaveLength(0);
    expect(w.$("teammsg").textContent).toBe("");
  });

  it("waits while an agent has no name, and never takes that for removing it", async () => {
    const w = await app();
    await w.leave(1, "name", "");
    expect(w.puts).toHaveLength(0);
    expect(w.$("teammsg").textContent).toContain("Give every worker a name");
    await w.leave(1, "name", "Cody 2");
    expect(w.names()).toEqual(["Sage", "Cody 2"]);
  });

  it("keeps the main planner, backups and how many work at once that you saved before, and lets go of one who left", async () => {
    const w = await app({ confirm: () => true, team: { members: [member("Sage", { roles: ["plan"] }), member("Cody"), member("Max")], leadPlanner: "Sage", mergePlans: "pick", maxAtOnce: 2, backups: { code: "Max", plan: "Cody" } } });
    await w.leave(1, "name", "Cody 2");
    expect(w.recipe().team).toMatchObject({ leadPlanner: "Sage", mergePlans: "pick", maxAtOnce: 2, backups: { code: "Max" } });
    await w.drop(2);
    expect(w.recipe().team).toMatchObject({ leadPlanner: "Sage", mergePlans: "pick", maxAtOnce: 2, backups: {} });
  });

  it("asks before it removes an agent or turns the team off", async () => {
    let yes = false;
    const w = await app({ confirm: () => yes });
    await w.drop(1);
    expect([w.asked.at(-1), w.puts.length, w.rows().length]).toEqual([expect.stringContaining("Remove Cody"), 0, 2]);
    yes = true;
    await w.drop(1);
    expect([w.names(), w.$("teammsg").textContent]).toEqual([["Sage"], "Removed Cody."]);
    await w.click("teamundo");
    expect(w.names()).toEqual(["Sage", "Cody"]);
    yes = false;
    await w.click("teamoff");
    expect([w.asked.at(-1), w.names()]).toEqual([expect.stringContaining("Turn the team off? Its 2 workers"), ["Sage", "Cody"]]);
    yes = true;
    await w.click("teamoff");
    expect(w.recipe().team).toBeNull();
    await w.click("teamundo");
    expect(w.names()).toEqual(["Sage", "Cody"]);
  });

  it("shows a ready-made team first, and puts yours back or uses it", async () => {
    const w = await app();
    await w.click("presetsoftware");
    await w.drop(0);
    expect([w.puts.length, w.asked.length]).toEqual([0, 0]);
    await w.press("presetinfo", { id: "presetundo" });
    expect(w.$("members").innerHTML).toContain("Cody");
    await w.click("presetsoftware");
    await w.press("presetinfo", { id: "presetuse" });
    expect([w.names(), w.$("presetinfo").hidden]).toEqual([["Frontend"], true]);
    await w.click("teamundo");
    expect(w.names()).toEqual(["Sage", "Cody"]);
  });

  it("forgets Undo once you leave the page, so it can't take back what came after", async () => {
    const w = await app();
    await w.leave(1, "name", "Nova");
    await w.press("nav", { "data-view": "settings" });
    await w.press("nav", { "data-view": "team" });
    expect(w.$("teamundo").hidden).toBe(true);
    await w.click("teamundo");
    expect(w.names()).toEqual(["Sage", "Nova"]);
  });

  it("says that a running ticket keeps its team", async () => {
    const w = await app({ running: "r1" });
    await w.leave(1, "name", "Nova");
    expect(w.$("teammsg").textContent).toContain("keeps the team it started with");
  });
});

describe("a team changed while work runs", () => {
  it("counts from the next task on", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, { classic: true }, () => {});
    let changed = async () => {};
    const claude = new FakeAgent("claude"), codex = new FakeAgent("codex");
    for (const a of [claude, codex]) for (let i = 0; i < 8; i++) a.then(async (req) => { await changed(); return ok((req as Json).schema?.properties?.findings ? review() : work({ summary: "Done" })); });
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude, codex }) });
    const id = (await engine.addProject(dir)).id;
    const save = async (name: string) => { const { recipe } = await engine.settings(id); await engine.saveSettings(id, { ...recipe, team: { members: [member(name, { roles: ROLES })], leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {} } }); };
    await save("Before");
    changed = () => save("After");
    const run = async (task: string) => { await engine.start(id, { task, full: true, here: true }); await engine.settle(id); return (await new RunStore(dir).list())[0]!; };
    const first = await run("Add a page");
    expect(first.recipe.team!.members[0]!.name).toBe("Before");
    expect((await run("Add another page")).recipe.team!.members[0]!.name).toBe("After");
  });
});
