import { describe, expect, it } from "vitest";
import { defaultRecipe } from "../src/core/recipe.js";
import { ticketBrake } from "../src/core/brake.js";
import { PLANS } from "../src/core/plans.js";
import { pressPlan } from "../src/core/planpress.js";
import { initCommand } from "../src/cli/commands.js";
import { AppEngine } from "../src/desktop/engine.js";
import { appWindow } from "./app-window.js";
import { tempDir, tempGitRepo } from "./helpers.js";

type Json = Record<string, any>;
const project = (id: string): Json => ({ id, name: id, path: "/" + id, exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null });

/** Two projects, with settings that are really saved when the page saves them. */
async function app(opts: { confirm?: (t: string) => boolean; projects?: string[]; change?: (recipe: Json) => void; settings?: Json } = {}) {
  const ids = opts.projects ?? ["shop", "blog"], recipes: Json = {};
  for (const id of ids) recipes[id] = { ...structuredClone(defaultRecipe()), team: { members: [{ name: "Sage", cli: "claude", roles: ["plan"], title: null, focus: [], model: null, skills: [], about: null, git: false }], leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {} } };
  for (const id of ids) opts.change?.(recipes[id]);
  const w = await appWindow((method, path, body) => {
    if (path === "/api/projects") return ids.map(project);
    const [, id, rest] = /^\/api\/projects\/([a-z]+)\/(.*)$/.exec(path) ?? [];
    if (!id) return path.endsWith("/runs") ? [] : { tools: [], ok: true };
    if (rest === "settings" && method === "PUT") recipes[id] = body!.recipe;
    if (rest === "settings") return { recipe: recipes[id], plans: PLANS, ticketBrake: ticketBrake(recipes[id]), keys: [], roles: [], skills: [], brain: { dir: "", vault: "" }, ...opts.settings };
    if (rest === "plan") return pressPlan(body!.team ? { ...recipes[id], team: null } : recipes[id], body!.plan, []);
    if (rest!.startsWith("chat")) return method === "POST" ? { conversation: "c1" } : { conversations: [], current: null, pending: null, members: [] };
    if (rest === "tickets") return method === "POST" ? { id: "T-1", status: "new" } : { tickets: [], line: [], labels: {}, autoShip: false };
    return {};
  }, { ...(opts.confirm ? { confirm: opts.confirm } : {}), stored: { "aic.project": ids[0] } });
  const go = (view: string) => w.press("nav", { "data-view": view });
  const pick = (id: string) => w.press("projects", { "data-id": id }, "li");
  return { ...w, go, pick, recipes };
}

describe("what you typed stays with its project", () => {
  it("doesn't carry a chat message or a half-written ticket over to another project, and gives them back", async () => {
    const w = await app();
    w.$("message").value = "Delete the old shop page";
    w.$("tktitle").value = "Half a title";
    await w.pick("blog");
    expect(w.$("message").value).toBe("");
    expect(w.$("tktitle").value).toBe("");
    w.$("message").value = "Write a post";
    await w.pick("shop");
    expect(w.$("message").value).toBe("Delete the old shop page");
    expect(w.$("tktitle").value).toBe("Half a title");
    await w.pick("blog");
    expect(w.$("message").value).toBe("Write a post");
  });

  it("clears a message once it's sent", async () => {
    const w = await app();
    w.$("message").value = "Add a page";
    await w.fire("composer", "submit");
    expect(w.calls.filter((c) => c.method === "POST" && c.path === "/api/projects/shop/chat")).toHaveLength(1);
    expect(w.$("message").value).toBe("");
  });

  it("keeps the next message you start while the last one is on its way", async () => {
    const w = await app();
    w.$("message").value = "Add a page";
    const going = w.fire("composer", "submit");
    w.$("message").value = "And a map";
    await going;
    expect(w.$("message").value).toBe("And a map");
  });
});

describe("the usage brake's setting", () => {
  it("shows what counts now, and saves your number or off", async () => {
    const w = await app();
    Object.assign(w.recipes.shop.saving, { oneSession: true });
    await w.go("settings");
    expect([w.$("brakeOn").checked, w.$("brakeAt").value]).toEqual([true, 5]);
    w.$("brakeAt").value = "8";
    await w.click("savesettings");
    expect(w.recipes.shop.usage.pauseTicketAt).toBe(8);
    w.$("brakeAt").value = "0";
    await w.click("savesettings");
    expect(w.$("settingsmsg").textContent).toContain("from 1 to 100");
    expect(w.recipes.shop.usage.pauseTicketAt).toBe(8);
    w.$("brakeOn").checked = false;
    await w.click("savesettings");
    expect(w.recipes.shop.usage.pauseTicketAt).toBeNull();
  });
});

describe("the Team page's notes on what a choice costs", () => {
  const skills = [{ name: "long", description: "", from: "here", size: 33_500 }, { name: "short", description: "", from: "here", size: 800 }];
  const members = async (oneSession: boolean, skillCap: number | null) => {
    const w = await app({ settings: { skills, skillCap }, change: (r) => {
      r.pm.on = true;
      r.saving.oneSession = oneSession;
      r.team.members.push({ ...r.team.members[0], name: "Pat" }, { ...r.team.members[0], name: "Cody", roles: ["code"] });
    } });
    await w.go("team");
    return w.$("members").innerHTML as string;
  };

  it("mark a skill that's too long to include whole", async () => {
    const html = await members(true, 2500);
    expect(html).toContain("~8.4k, too long");
    expect(html).not.toContain("~200, too long");
    expect(html).toContain("the agent reads all of it only when the work needs it");
    expect(await members(false, null)).not.toContain("too long");
  });

  it("list what the low-usage team changes, all that pressing Pro does", async () => {
    const w = await app({ settings: { skills, skillCap: null, presets: { software: { team: null, suggestions: {} }, softwareLean: { team: null, suggestions: {} } } } });
    await w.go("team");
    await w.click("presetlean");
    expect(w.calls.find((c) => c.path === "/api/projects/shop/plan")!.body).toEqual({ plan: "pro", team: "low-usage" });
    expect(w.$("presetinfo").innerHTML).toContain("The project manager runs tickets, in one Claude session for the whole team.");
    expect(w.$("members").innerHTML).toContain('value="Frontend"');
    await w.click("saveteam");
    const saved = w.calls.find((c) => c.method === "PUT")!.body.recipe;
    expect(saved).toMatchObject({ only: "claude", pm: { on: true, countBy: "cost" }, saving: { on: true, oneSession: true, lightStart: true } });
  });

  it("say beside the PM's model, and only there, that it works for the whole team in one session", async () => {
    expect((await members(true, 2500)).match(/this model also builds tickets and answers chat questions/g)).toHaveLength(1);
    expect(await members(false, null)).not.toContain("this model also builds tickets");
  });
});

describe("settings you haven't saved yet", () => {
  it("are still there after a look at another tab, and say so", async () => {
    const w = await app();
    await w.go("settings");
    expect(w.$("setbar").classList.contains("on")).toBe(false);
    await w.edit("deploycmd", "npm run ship", "settings-advanced");
    await w.edit("autoship", true, "settings-advanced");
    await w.go("office");
    await w.go("settings");
    expect(w.$("deploycmd").value).toBe("npm run ship");
    expect(w.$("autoship").checked).toBe(true);
    expect(w.$("setbar").classList.contains("on")).toBe(true);
    await w.click("savesettings");
    expect(w.recipes.shop.deploy.command).toBe("npm run ship");
    expect(w.$("setbar").classList.contains("on")).toBe(false);
  });

  it("wait to be saved or undone before a plan is picked, on the Team page too", async () => {
    const w = await app();
    await w.go("team");
    await w.edit("mergeplans", "pick", "view-team");
    await w.go("settings");
    await w.press("planpick", { "data-plan": "pro" });
    expect(w.$("planmsg").textContent).toContain("Team page");
    expect(w.$("planbox").hidden).toBe(true);
    await w.click("teamundo");
    await w.press("planpick", { "data-plan": "pro" });
    expect(w.$("planbox").hidden).toBe(false);
    await w.edit("deploycmd", "npm run ship", "settings-advanced");
    expect(w.$("planbox").hidden).toBe(true);
    expect(w.$("deploycmd").value).toBe("npm run ship");
    expect(w.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("go back to what's saved with Undo my changes", async () => {
    const w = await app();
    await w.go("settings");
    await w.edit("deploycmd", "npm run ship", "settings-advanced");
    await w.click("setundo");
    expect(w.$("deploycmd").value).toBe("");
    expect(w.$("setbar").classList.contains("on")).toBe(false);
  });

  it("keep a team you're changing, until you save it or undo it", async () => {
    const w = await app();
    await w.go("team");
    w.$("members").innerHTML = "my rows";
    await w.edit("mergeplans", "pick", "view-team");
    await w.go("office");
    await w.go("team");
    expect(w.$("members").innerHTML).toBe("my rows");
    expect(w.$("mergeplans").value).toBe("pick");
    await w.click("teamundo");
    expect(w.$("members").innerHTML).toContain("Sage");
    expect(w.$("mergeplans").value).toBe("auto");
  });

  it("say so beside Save defaults too, with their own undo", async () => {
    const w = await app();
    await w.go("team");
    await w.fire("view-team", "change", { id: "claude-helpers", closest: (q: string) => (q === "#sides" ? {} : null) });
    expect(w.$("agentsundo").hidden).toBe(false);
    expect(w.$("teamundo").hidden).toBe(true);
    await w.click("agentsundo");
    expect(w.$("agentsundo").hidden).toBe(true);
  });

  it("asks before you leave the project without saving them", async () => {
    let yes = false;
    const w = await app({ confirm: () => yes });
    await w.go("settings");
    await w.edit("deploycmd", "npm run ship", "settings-advanced");
    await w.pick("blog");
    expect(w.asked).toHaveLength(1);
    expect(w.stored["aic.project"]).toBe("shop");
    expect(w.$("deploycmd").value).toBe("npm run ship");
    yes = true;
    await w.pick("blog");
    expect(w.stored["aic.project"]).toBe("blog");
    expect(w.$("deploycmd").value).toBe("");
    // Nothing is left to ask about.
    await w.pick("shop");
    expect(w.asked).toHaveLength(2);
  });
});

describe("a memory note you're editing", () => {
  it("keeps a lesson the team saved while you were typing", async () => {
    const dir = tempGitRepo();
    await initCommand(dir, { classic: true }, () => {});
    const engine = new AppEngine({ configDir: tempDir(), adapters: () => ({}) as never });
    const id = (await engine.addProject(dir)).id;
    const read = async () => (await engine.memory(id)).files.find((f) => f.name === "Lessons.md")!.text;
    const opened = await read();
    await engine.remember(id, "Run the tests from the root folder", "lesson");
    const saved = await engine.saveMemoryFile(id, "Lessons.md", opened + "- Use pnpm\n", opened);
    expect(saved.lines.join(" ")).toContain("Kept 1 line added while you were editing.");
    expect(await read()).toBe(saved.text);
    expect(saved.text).toContain("- Use pnpm");
    expect(saved.text).toContain("Run the tests from the root folder");
    // A line you took out yourself stays out.
    const again = await engine.saveMemoryFile(id, "Lessons.md", saved.text.replace("- Use pnpm\n", ""), saved.text);
    expect(again.text).not.toContain("Use pnpm");
    expect(again.lines.join(" ")).not.toContain("Kept");
  });
});

describe("one line per agent, and the reply style", () => {
  const roles = [{ id: "frontend", title: "Front-end developer", summary: "Builds the screens", roles: ["code"], keywords: [], names: [] }];
  it("shows what each agent does and what runs it, with its boxes closed until you press it", async () => {
    const w = await app({ settings: { roles }, change: (r) => {
      const m = r.team.members[0];
      r.team.members = [{ ...m, name: "Nova", title: "Frontend developer", about: "Long text." }, { ...m, name: "Ann", title: "Bookkeeper", about: "Checks the dues. Leaves the code alone." }];
    } });
    await w.go("team");
    const html = w.$("members").innerHTML as string;
    expect(html).toContain("<b>Nova</b><span>Builds the screens</span><small>Claude Code</small>");
    expect(html).toContain("<b>Ann</b><span>Checks the dues.</span>");
    expect(html.match(/<tr data-i="\d" hidden/g)).toHaveLength(2);
    expect(html.match(/class="memmore" data-more="\d" hidden/g)).toHaveLength(2);
  });

  it("saves the reply style as soon as you pick it", async () => {
    const w = await app();
    await w.go("settings");
    expect(w.$("replies").value).toBe("short");
    w.$("replies").value = "caveman";
    await w.fire("replies", "change");
    expect(w.recipes.shop.chat.replies).toBe("caveman");
    expect(w.$("repliesmsg").textContent).toBe("Saved.");
  });
});
