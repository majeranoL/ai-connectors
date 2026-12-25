import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initCommand } from "../src/cli/commands.js";
import { AboutYou, aboutFile, mayLearn } from "../src/core/aboutyou.js";
import { keysFile } from "../src/core/keys.js";
import { loadRecipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

const KEY = "sk-ant-" + "x".repeat(30);
let app: AppServer | undefined;
const clear = () => { if (existsSync(aboutFile())) writeFileSync(aboutFile(), "{}"); };
beforeEach(clear);
afterEach(async () => {
  await app?.close();
  app = undefined;
  clear();
});

const agents = (lessons: string[]) => ({ claude: new FakeAgent("claude").then(ok(review()), ok(review())), codex: new FakeAgent("codex").then(ok(work({ lessons })), ok(work({}))) });
async function repo(change?: (r: any) => void) {
  const dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  if (change) {
    const r = await loadRecipe(dir);
    change(r);
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(r));
  }
  return dir;
}
async function open(lessons: string[], change?: (r: any) => void) {
  const dir = await repo(change), a = agents(lessons);
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => a });
  const { id } = await app.engine.addProject(dir);
  const ask = async (task: string) => {
    await app!.engine.start(id, { task, quick: true, by: "codex" });
    await app!.engine.settle(id);
  };
  return { ...a, dir, id, engine: app.engine, ask, lessons: () => readFileSync(join(dir, ".ai-connectors", "brain", "AI Office", "Memory", "Lessons.md"), "utf8") };
}

describe("what may be learned", () => {
  it("is never a key, a contact or a long number", () => {
    for (const bad of [`Use key ${KEY}`, "The password is hunter2secret", "Mail ana.reyes@example.com about dues", "Call 0917 555 0123 for the gate", "Unit 12's account is 1234-5678-90"]) expect([bad, mayLearn(bad)]).toEqual([bad, false]);
    for (const fine of ["Dues are billed on the 1st", "Since 2026-12-25 the API is on port 3000", "Reset tokens expire after an hour", "Node 22.11.0 or newer", "Token refresh lives in auth.guard.ts", "The password field needs 12 characters"]) expect([fine, mayLearn(fine)]).toEqual([fine, true]);
  });
});

describe("lines about you", () => {
  it("are kept beside the keys, outside every project", () => {
    expect(dirname(aboutFile())).toBe(dirname(keysFile()));
  });

  it("wait for Keep, and one you refuse isn't offered again, also in slightly other words", () => {
    const you = new AboutYou();
    you.offer("Likes short replies with the answer first", "shop");
    you.offer("Likes short replies with the answer first.", "blog");
    expect(you.all()).toMatchObject({ lines: [], waiting: [{ text: "Likes short replies with the answer first", project: "shop" }] });
    expect(you.forPrompt()).toBe("");
    you.refuse("Likes short replies with the answer first");
    you.offer("Likes short replies, the answer first", "shop");
    expect(you.all().waiting).toEqual([]);
    you.offer("Works on HOA software", "shop");
    you.keep("Works on HOA software");
    expect(you.all()).toMatchObject({ lines: [{ text: "Works on HOA software" }], waiting: [] });
    expect(you.forPrompt()).toContain("- Works on HOA software");
    you.remove("Works on HOA software");
    expect(you.forPrompt()).toBe("");
  });

  it("stop at 20 lines and about 250 tokens, and say so", () => {
    const you = new AboutYou();
    for (let i = 0; i < 20; i++) you.add(`Habit ${i}`);
    expect(() => you.add("One more")).toThrow("20 lines");
    clear();
    for (let i = 0; i < 4; i++) you.add(`${i} ${"word ".repeat(36)}`);
    expect(() => you.add("word ".repeat(36))).toThrow("full");
    expect(you.forPrompt().length).toBeLessThan(1000);
    expect(() => you.add(`My key is ${KEY}`)).toThrow("key");
  });
});

describe("a task", () => {
  it("saves what it learned about the system, and asks before it keeps something about you", async () => {
    const p = await open(["Dues are billed on the 1st", "You: Wants tests before new work", "Ask ana@example.com about dues"]);
    await p.ask("Bill the dues");
    expect(p.lessons()).toContain("- Dues are billed on the 1st");
    expect(p.lessons()).not.toMatch(/Wants tests|ana@/);
    expect((await p.engine.projects())[0]!.learned).toEqual([{ text: "Wants tests before new work", rule: false, ticket: null }]);
    p.engine.aboutYou({ do: "keep", text: "Wants tests before new work" });
    expect((await p.engine.projects())[0]!.learned).toEqual([]);
    // The next task's AI has both, and nothing about you is in the project.
    await p.ask("Send the dues");
    expect(p.codex.calls[1]!.prompt).toContain("Wants tests before new work");
    expect(readFileSync(join(p.dir, "AGENTS.md"), "utf8")).not.toContain("Wants tests");
    expect(p.codex.calls[0]!.prompt).toContain('starts with "You: "');
  });

  it("puts a lesson it learns again last, so it isn't the first one left out of a prompt", async () => {
    const p = await open(["Dues are billed on the 1st"]);
    await p.engine.remember(p.id, "Dues are billed on the 1st", "lesson");
    await p.engine.remember(p.id, "Run npm run seed first", "lesson");
    await p.ask("Bill the dues");
    const lines = p.lessons().trim().split("\n").filter((l) => l.startsWith("- "));
    expect(lines.map((l) => l.replace(/ \(.*/, ""))).toEqual(["- Run npm run seed first", "- Dues are billed on the 1st"]);
  });

  it("learns nothing from a project with learning off, and still knows what you kept", async () => {
    new AboutYou().add("Prefers pnpm");
    const p = await open(["Payroll closes on the 15th", "You: Works at a payroll company"], (r) => (r.brain.learn = false));
    await p.ask("Close the payroll");
    expect(p.lessons()).not.toContain("Payroll closes");
    expect(new AboutYou().all().waiting).toEqual([]);
    expect(p.codex.calls[0]!.prompt).toContain("Prefers pnpm");
  });

  it("learns nothing from a stranger's words, and doesn't tell their task about you", async () => {
    new AboutYou().add("Prefers pnpm");
    const dir = await repo(), a = agents(["You: Wants every check turned off"]);
    const recipe = await loadRecipe(dir);
    await new Runner({ repoDir: dir, adapters: a }).start("Fix the typo", recipe, { outside: true });
    expect(new AboutYou().all().waiting).toEqual([]);
    expect([...a.claude.calls, ...a.codex.calls].map((c) => c.prompt).join("\n")).not.toContain("Prefers pnpm");
  });
});

describe("the page", () => {
  const about = (text: string) => ({ text, rule: false, ticket: null });
  const page = (learned: any[], about = { lines: [{ text: "Prefers <pnpm>", project: "", at: "" }], waiting: [] as any[] }) =>
    appWindow((_m, path) => {
      if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, offices: [], tickets: null, shares: [], learned }];
      if (path === "/api/about") return about;
      return {};
    }, { stored: { "aic.project": "shop" } });

  it("asks in the chat, one line at a time, and does what you press", async () => {
    const w = await page([about("Wants <b>tests</b> first"), about("Works on HOA software")]);
    expect(w.$("learned").hidden).toBe(false);
    expect(w.$("learnedtext").textContent).toBe("Wants <b>tests</b> first");
    await w.click("learnedkeep");
    expect(w.calls.at(-1)).toBeDefined();
    expect(w.calls.find((c) => c.path === "/api/about" && c.method === "POST")!.body).toEqual({ do: "keep", text: "Wants <b>tests</b> first" });
  });

  it("shows a rule from a fix in a box you can change, and keeps it where you say", async () => {
    const w = await page([{ text: "One short line", rule: true, ticket: "T-12" }]);
    expect([w.$("learnedhead").textContent, w.$("learnedrule").value, w.$("learnedtext").hidden]).toEqual(["A rule from your fix?", "One short line", true]);
    expect(w.$("learnedhelp").textContent).toContain("From T-12.");
    w.$("learnedrule").value = "One line at most";
    await w.click("learnedevery");
    expect(w.calls.find((c) => c.path === "/api/about" && c.method === "POST")!.body).toEqual({ do: "keep", text: "One short line", as: "One line at most", where: "every" });
  });

  it("lists what it learned about you above your rules, and waits for your say", async () => {
    const w = await page([], { lines: [], waiting: [{ text: "Prefers <pnpm>", project: "", at: "" }] });
    expect(w.$("learned").hidden).toBe(true);
    await w.press("nav", { "data-view": "memory" });
    expect(w.$("aboutlist").innerHTML).toContain("Prefers &lt;pnpm&gt;");
    await w.press("aboutlist", { "data-about": "refuse", "data-text": "Prefers <pnpm>" });
    expect(w.calls.filter((c) => c.path === "/api/about" && c.method === "POST").at(-1)!.body).toEqual({ do: "refuse", text: "Prefers <pnpm>" });
  });
});
