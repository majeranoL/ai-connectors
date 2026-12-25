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
async function app(opts: { confirm?: (t: string) => boolean; refuse?: boolean; projects?: string[]; change?: (recipe: Json) => void; settings?: Json } = {}) {
  const ids = opts.projects ?? ["shop", "blog"], recipes: Json = {}, saves = { refuse: !!opts.refuse };
  for (const id of ids) recipes[id] = { ...structuredClone(defaultRecipe()), team: { members: [{ name: "Sage", cli: "claude", roles: ["plan"], title: null, focus: [], model: null, skills: [], about: null, git: false }], leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {} } };
  for (const id of ids) opts.change?.(recipes[id]);
  const w = await appWindow((method, path, body) => {
    if (path === "/api/projects") return ids.map(project);
    const [, id, rest] = /^\/api\/projects\/([a-z]+)\/(.*)$/.exec(path) ?? [];
    if (!id) return path.endsWith("/runs") ? [] : { tools: [], ok: true };
    if (rest === "settings" && method === "PUT" && saves.refuse) throw new Error("That can't be saved.");
    if (rest === "settings" && method === "PUT") recipes[id] = body!.recipe;
    if (rest === "settings") return { recipe: recipes[id], plans: PLANS, ticketBrake: ticketBrake(recipes[id]), keys: [], roles: [], skills: [], brain: { dir: "", vault: "" }, ...opts.settings };
    if (rest === "plan") return pressPlan(body!.team ? { ...recipes[id], team: null } : recipes[id], body!.plan, []);
    if (rest!.startsWith("chat")) return method === "POST" ? { conversation: "c1" } : { conversations: [], current: null, pending: null, members: [] };
    if (rest!.startsWith("issue?")) return { number: 12, title: "Dark mode", by: "sam", text: "Add it. <!-- hm -->", acceptance: ["It is dark"], hidden: ["A hidden part."] };
    if (rest === "tickets") return method === "POST" ? { id: "T-1", status: "new" } : { tickets: [], line: [], labels: {}, autoShip: false };
    return {};
  }, { ...(opts.confirm ? { confirm: opts.confirm } : {}), stored: { "aic.project": ids[0] } });
  const go = (view: string) => w.press("nav", { "data-view": view });
  const pick = (id: string) => w.press("projects", { "data-id": id }, "li");
  return { ...w, go, pick, recipes, saves };
}

const paused = (r: Json) => void (r.usage.pauseTicketAt = 5);

/** Leaves the Team page's name box with another name in it, as a person would. */
function rename(w: Awaited<ReturnType<typeof app>>, name: string) {
  const cells: Json = { name: { value: name }, cli: { value: "claude" }, git: { checked: false } };
  const find = (q: string) => (q === ".mpick" ? { getAttribute: () => "claude", querySelector: () => ({ value: "" }) } : q.includes("data-role") ? { checked: q.includes("code") } : cells[/data-k=(\w+)/.exec(q)?.[1] ?? ""] ?? { value: "" });
  const row = { nextElementSibling: { classList: { contains: () => true }, querySelector: find, querySelectorAll: () => [] }, getAttribute: () => null, querySelector: find };
  w.$("members").querySelectorAll = (q: string) => (q === "tr[data-i]" ? [row] : []);
  return w.fire("view-team", "change", { id: "", closest: () => null });
}

describe("what you typed stays with its project", () => {
  it("never loses the mark that an issue's text came from someone else", async () => {
    const w = await app();
    await w.press("tkissues", { "data-issue": "12" });
    expect([w.$("tktitle").value, w.$("tkdesc").value, w.$("tkacceptance").value]).toEqual(["Dark mode", "Add it. <!-- hm -->", "It is dark"]);
    expect(w.$("tkissue").innerHTML).toContain("A hidden part.");
    await w.pick("blog");
    expect([w.$("tkdesc").value, w.$("tkissue").hidden]).toEqual(["", true]);
    await w.pick("shop");
    expect([w.$("tkdesc").value, w.$("tkissue").hidden]).toEqual(["Add it. <!-- hm -->", false]);
    const posts = () => w.calls.filter((c) => c.method === "POST" && c.path.endsWith("/tickets")).map((c) => c.body.issue);
    await w.fire("tkform", "submit");
    await w.fire("tkform", "submit");
    expect(posts()).toEqual([12, undefined]);
  });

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
    const w = await app({ change: paused });
    Object.assign(w.recipes.shop.saving, { oneSession: true });
    await w.go("settings");
    expect([w.$("brakeOn").checked, w.$("brakeAt").value]).toEqual([true, 5]);
    await w.edit("brakeAt", "8", "view-settings");
    expect(w.recipes.shop.usage.pauseTicketAt).toBe(8);
    await w.edit("brakeAt", "0", "view-settings");
    expect(w.$("setsaid").textContent).toContain("from 1 to 100");
    expect(w.recipes.shop.usage.pauseTicketAt).toBe(8);
    await w.edit("brakeOn", false, "view-settings");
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
    expect(html).toContain("the worker reads all of it only when the work needs it");
    expect(await members(false, null)).not.toContain("too long");
  });

  it("list what the one agent changes, all that pressing Pro does", async () => {
    const w = await app({ settings: { skills, skillCap: null, presets: { software: { team: null, suggestions: {} }, softwareLean: { team: null, suggestions: {} } } } });
    await w.go("team");
    await w.click("presetlean");
    expect(w.calls.find((c) => c.path === "/api/projects/shop/plan")!.body).toEqual({ plan: "pro", team: "low-usage" });
    expect(w.$("presetinfo").innerHTML).toContain("The project manager runs tickets, in one Claude session.");
    expect(w.$("members").innerHTML).toContain('value="PM"');
    // Looking at it saves nothing until its button is pressed.
    await rename(w, "Nova");
    expect(w.calls.some((c) => c.method === "PUT")).toBe(false);
    await w.press("presetinfo", { id: "presetuse" });
    const saved = w.calls.find((c) => c.method === "PUT")!.body.recipe;
    expect(saved).toMatchObject({ only: "claude", pm: { on: true, countBy: "cost" }, saving: { on: true, oneSession: true, lightStart: true } });
  });

  it("say beside the PM's model, and only there, that it works for the whole team in one session", async () => {
    expect((await members(true, 2500)).match(/this model also builds tickets and answers chat questions/g)).toHaveLength(1);
    expect(await members(false, null)).not.toContain("this model also builds tickets");
  });
});

describe("settings that save themselves", () => {
  const saves = (w: Json) => w.calls.filter((c: Json) => c.method === "PUT").length;

  it("save a tick at once and a box when you leave it, each with Undo", async () => {
    const w = await app();
    await w.go("settings");
    await w.fire("view-settings", "input", Object.assign(w.$("testcmd"), { value: "npm run te" }));
    expect(saves(w)).toBe(0);
    await w.edit("testcmd", "npm run test:all", "view-settings");
    expect([w.recipes.shop.test, w.$("setsaid").textContent, w.$("setundo").hidden]).toEqual(["npm run test:all", "Saved.", false]);
    await w.edit("pmqa", !w.recipes.shop.pm.qa, "view-settings");
    const changed = w.recipes.shop.pm.qa;
    // Undo is for the last change only.
    await w.click("setundo");
    expect([w.recipes.shop.pm.qa, w.recipes.shop.test]).toEqual([!changed, "npm run test:all"]);
    expect([w.$("pmqa").checked, w.$("setsaid").textContent, w.$("setundo").hidden]).toEqual([!changed, "Undone.", true]);
    await w.edit("testcmd", "npm test", "view-settings");
    await w.go("office");
    expect(w.$("setnote").hidden).toBe(true);
    await w.click("setundo");
    expect(w.recipes.shop.test).toBe("npm test");
  });

  it("keep the old value while a box holds something wrong, and save the others", async () => {
    const w = await app({ change: paused });
    await w.go("settings");
    const budget = w.recipes.shop.usage.pauseTicketAt;
    await w.edit("brakeAt", "a lot", "view-settings");
    expect(w.$("setsaid").textContent).toContain("Give a whole number");
    await w.edit("testcmd", "make test", "view-settings");
    expect([w.recipes.shop.test, w.recipes.shop.usage.pauseTicketAt, w.$("brakeAt").value]).toEqual(["make test", budget, "a lot"]);
    await w.go("office");
    await w.go("settings");
    expect(w.$("brakeAt").value).toBe("a lot");
  });

  it("save the start command and its page together", async () => {
    const w = await app();
    await w.go("settings");
    await w.edit("qaStart", "npm run dev", "view-settings");
    expect([saves(w), w.$("setsaid").textContent]).toEqual([0, expect.stringContaining("save together")]);
    await w.edit("qaUrl", "http://localhost:3000", "view-settings");
    expect(w.recipes.shop.qa).toMatchObject({ start: "npm run dev", url: "http://localhost:3000" });
    await w.pick("blog");
    expect(w.asked).toEqual([]);
  });

  it("ask before tickets ship by themselves, before a command that would then run, and before the memory moves", async () => {
    let yes = false;
    const w = await app({ confirm: () => yes });
    await w.go("settings");
    await w.edit("deploycmd", "npm run ship", "view-settings");
    expect([w.recipes.shop.deploy.command, w.asked]).toEqual(["npm run ship", []]);
    await w.edit("autoship", true, "view-settings");
    expect(w.asked.at(-1)).toContain("npm run ship");
    expect([!!w.recipes.shop.tickets?.autoShip, w.$("autoship").checked]).toEqual([false, false]);
    yes = true;
    await w.edit("autoship", true, "view-settings");
    expect(w.recipes.shop.tickets.autoShip).toBe(true);
    yes = false;
    await w.edit("deploycmd", "rm -rf /", "view-settings");
    expect([w.recipes.shop.deploy.command, w.$("deploycmd").value]).toEqual(["npm run ship", "npm run ship"]);
    await w.edit("vault", "D:/Notes", "view-memory");
    expect([w.recipes.shop.brain.vault, w.asked.at(-1)]).toEqual([null, expect.stringContaining("D:/Notes")]);
    const n = w.asked.length;
    await w.edit("autoship", false, "view-settings");
    expect([w.recipes.shop.tickets.autoShip, w.asked.length]).toEqual([false, n]);
    // Undo turns it back on, so that asks too.
    await w.click("setundo");
    expect([w.recipes.shop.tickets.autoShip, w.asked.length]).toEqual([false, n + 1]);
  });

  it("undo nothing when leaving another box for Undo saved that box first", async () => {
    const w = await app({ change: paused });
    await w.go("settings");
    await w.edit("testcmd", "make test", "view-settings");
    w.$("brakeAt").value = "60";
    await Promise.all([w.fire("view-settings", "change", w.$("brakeAt")), w.click("setundo")]);
    expect([w.recipes.shop.usage.pauseTicketAt, w.recipes.shop.test]).toEqual([60, "make test"]);
    await w.click("setundo");
    expect([w.recipes.shop.usage.pauseTicketAt === 60, w.recipes.shop.test]).toEqual([false, "make test"]);
  });

  it("never land in another project you went to while they waited", async () => {
    const w = await app();
    await w.go("team");
    await w.go("settings");
    const blog = structuredClone(w.recipes.blog);
    w.$("testcmd").value = "make test";
    await Promise.all([w.fire("view-settings", "change", w.$("testcmd")), rename(w, "Nova"), w.pick("blog")]);
    expect(w.recipes.blog).toEqual(blog);
  });

  it("don't lose a change when two are made in a row", async () => {
    const w = await app({ change: paused });
    await w.go("settings");
    w.$("brakeAt").value = "60"; w.$("testcmd").value = "make test";
    await Promise.all([w.fire("view-settings", "change", w.$("brakeAt")), w.fire("view-settings", "change", w.$("testcmd"))]);
    expect([w.recipes.shop.usage.pauseTicketAt, w.recipes.shop.test]).toEqual([60, "make test"]);
  });
});

describe("changes that wait for you", () => {
  it("hold a plan back until the team can be saved, or a setting is fixed", async () => {
    const w = await app({ change: paused, refuse: true });
    await w.go("team");
    await rename(w, "Nova");
    expect([w.$("teammsg").textContent, w.$("teamundo").hidden]).toEqual(["That can't be saved.", false]);
    await w.go("settings");
    await w.press("planpick", { "data-plan": "pro" });
    expect(w.$("planmsg").textContent).toContain("Team page");
    expect(w.$("planbox").hidden).toBe(true);
    await w.click("teamundo");
    expect(w.$("teammsg").textContent).toBe("");
    w.saves.refuse = false;
    await w.edit("brakeAt", "x", "view-settings");
    await w.press("planpick", { "data-plan": "pro" });
    expect(w.$("planmsg").textContent).toContain("isn't saved yet");
    await w.edit("brakeAt", "80", "view-settings");
    await w.press("planpick", { "data-plan": "pro" });
    expect(w.$("planbox").hidden).toBe(false);
    // What Pro would change was worked out from the settings as they were.
    await w.edit("deploycmd", "npm run ship", "view-settings");
    expect(w.$("planbox").hidden).toBe(true);
  });

  it("keep a team that couldn't be saved as you left it", async () => {
    const w = await app({ refuse: true });
    await w.go("team");
    await rename(w, "Nova");
    w.$("members").innerHTML = "my rows";
    await w.go("office");
    await w.go("team");
    expect(w.$("members").innerHTML).toBe("my rows");
    await w.click("teamundo");
    expect(w.$("members").innerHTML).toContain("Sage");
  });

  it("asks before you leave the project without saving them", async () => {
    let yes = false;
    const w = await app({ change: paused, confirm: () => yes });
    await w.go("settings");
    await w.edit("brakeAt", "x", "view-settings");
    await w.pick("blog");
    expect(w.asked).toHaveLength(1);
    expect(w.stored["aic.project"]).toBe("shop");
    expect(w.$("brakeAt").value).toBe("x");
    yes = true;
    await w.pick("blog");
    expect(w.stored["aic.project"]).toBe("blog");
    expect(w.$("brakeAt").value).toBe(w.recipes.blog.usage.pauseTicketAt);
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
  it("shows each worker's job and what runs it, with its boxes closed until you press it", async () => {
    const w = await app({ settings: { roles }, change: (r) => {
      const m = r.team.members[0];
      r.team.members = [{ ...m, name: "Nova", title: "Frontend developer", about: "Long text." }, { ...m, name: "Ann", title: "Bookkeeper", about: "Checks the dues. Leaves the code alone." }];
    } });
    await w.go("team");
    const html = w.$("members").innerHTML as string;
    expect(html).toContain("<b>Nova</b><span>Frontend developer</span><small>Claude Code</small>");
    expect(html).toContain("<b>Ann</b><span>Bookkeeper</span>");
    expect(html).toContain('aria-expanded="false">More</button>');
    expect(html.match(/<tr data-i="\d" hidden/g)).toHaveLength(2);
    expect(html.match(/class="memmore" data-more="\d" hidden/g)).toHaveLength(2);
  });

  it("saves the reply style as soon as you pick it", async () => {
    const w = await app();
    await w.go("settings");
    expect(w.$("replies").value).toBe("short");
    await w.edit("replies", "caveman", "view-settings");
    expect(w.recipes.shop.chat.replies).toBe("caveman");
    expect(w.$("setsaid").textContent).toBe("Saved.");
  });
});
