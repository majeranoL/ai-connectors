import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import { AboutYou, aboutFile } from "../src/core/aboutyou.js";
import { RULE_ASK } from "../src/core/prompts.js";
import { loadRecipe, type Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
const clear = () => { if (existsSync(aboutFile())) writeFileSync(aboutFile(), "{}"); };
beforeEach(clear);
afterEach(async () => {
  await app?.close();
  app = undefined;
  clear();
});

const RULE = "Keep text on login pages to one short line";
/** A team whose builds hand back these lessons, in turn, the last one repeating. */
async function open(lessons: string[][], change: (r: Recipe) => void = () => {}) {
  const builds: string[] = [], reviews: string[] = [], plans: string[] = [];
  const agent = (name: "claude" | "codex") => {
    const a = new FakeAgent(name);
    for (let i = 0; i < 40; i++) a.then((req: StepRequest) => {
      const props = (req.schema as { properties?: Record<string, unknown> }).properties ?? {};
      const wrote = "doneWhen" in props ? { title: "A page", doneWhen: ["It shows"], ask: [] } : {};
      if ("findings" in props) return reviews.push(req.prompt), ok(review());
      if (req.access !== "write") return plans.push(req.prompt), ok(work({ plan: "1. Do it", ...wrote }));
      const n = builds.push(req.prompt);
      writeFileSync(join(req.cwd, `f${n}.txt`), "x\n");
      return ok(work({ filesChanged: [`f${n}.txt`], lessons: lessons[Math.min(n, lessons.length) - 1] ?? [], ...wrote }));
    });
    return a;
  };
  const agents = { claude: agent("claude"), codex: agent("codex") };
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => agents });
  const engine = app.engine, dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  const recipe = await loadRecipe(dir);
  change(recipe);
  writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
  const { id } = await engine.addProject(dir);
  const say = async (text: string, conversation: string | null = null) => {
    const r = await engine.chat(id, text, conversation);
    await engine.settle(id);
    return r.conversation;
  };
  const note = (name: string) => readFileSync(join(dir, ".ai-connectors", "brain", "AI Office", "Memory", name), "utf8");
  return { engine, id, dir, say, note, builds, reviews, plans, learned: async () => (await engine.projects())[0]!.learned };
}
/** A finished ticket, then a fix you ask for. */
async function fixed(p: Awaited<ReturnType<typeof open>>, words = "use one short line on the login page, not three") {
  const c = await p.say("add a login page to the site");
  await p.say(words, c);
}

describe("a rule from your fix", () => {
  it("is asked for only with the fix, and waits for you", async () => {
    const p = await open([[], [`Rule: ${RULE}`]]);
    await fixed(p);
    expect(p.builds.map((x) => x.includes(RULE_ASK))).toEqual([false, true]);
    expect(p.reviews.some((x) => x.includes(RULE_ASK))).toBe(false);
    expect(await p.learned()).toEqual([{ text: RULE, rule: true, ticket: "T-1" }]);
    expect(p.note("Lessons.md") + p.note("Conventions.md")).not.toContain(RULE);
  });

  it("goes to its project in the words you left it in", async () => {
    const p = await open([[], [`Rule: ${RULE}`]]);
    await fixed(p);
    await p.engine.keepRule({ text: RULE, as: "Login pages get one short line of text.", where: "project" });
    expect(p.note("Conventions.md")).toContain("- Login pages get one short line of text.");
    expect(readFileSync(join(p.dir, "AGENTS.md"), "utf8")).toContain("Login pages get one short line of text.");
    expect([await p.learned(), new AboutYou().all().lines]).toEqual([[], []]);
    await expect(p.engine.keepRule({ text: RULE, where: "project" })).rejects.toThrow("isn't waiting");
  });

  it("goes to every project when you say so, and never holds a key", async () => {
    const p = await open([[], [`Rule: ${RULE}`]]);
    await fixed(p);
    await expect(p.engine.keepRule({ text: RULE, as: `Use key sk-ant-${"x".repeat(30)}`, where: "every" })).rejects.toThrow("key or a password");
    await expect(p.engine.keepRule({ text: RULE, as: "  ", where: "project" })).rejects.toThrow("Write the rule");
    expect(await p.learned()).toHaveLength(1);
    await p.engine.keepRule({ text: RULE, where: "every" });
    expect([new AboutYou().all().lines.map((l) => l.text), await p.learned()]).toEqual([[RULE], []]);
    expect(p.note("Conventions.md")).not.toContain(RULE);
  });

  it("isn't offered again once you refused it, in nearly the same words", async () => {
    const p = await open([[], [`Rule: ${RULE}`], ["Rule: Keep the text on login pages to one short line."]]);
    const c = await p.say("add a login page to the site");
    await p.say("use one short line on the login page", c);
    p.engine.aboutYou({ do: "refuse", text: RULE });
    await p.say("make the line on the login page shorter", c);
    expect(p.builds).toHaveLength(3);
    expect(await p.learned()).toEqual([]);
  });

  it("is one at most, holds nothing private, and comes from nothing but a fix", async () => {
    const p = await open([["Rule: Always use tabs"], ["Rule: Mail ana.reyes@example.com about every change", "Rule: Never use blue", "The tests need Node 22"]]);
    await fixed(p);
    expect(await p.learned()).toEqual([]);
    expect(p.note("Lessons.md")).toContain("- Always use tabs");
    expect(p.note("Lessons.md")).toContain("- The tests need Node 22");
    expect(p.note("Lessons.md")).not.toMatch(/blue|ana/);
    expect(p.note("Conventions.md")).not.toMatch(/tabs|blue|ana/);
  });

  it("isn't asked for in a project that doesn't learn", async () => {
    const p = await open([[], [`Rule: ${RULE}`]], (r) => { r.brain.learn = false; });
    await fixed(p);
    expect([p.builds.some((x) => x.includes(RULE_ASK)), await p.learned()]).toEqual([false, []]);
  });

  it("can be your own sentence on why you threw work away", async () => {
    const p = await open([[]]);
    await p.say("add a login page to the site");
    await p.engine.closeTicket(p.id, "T-1");
    await p.engine.judgeTicket(p.id, "T-1", "unneeded", "Not this");
    expect(await p.learned()).toEqual([]);
    await p.engine.judgeTicket(p.id, "T-1", "bad", "The page had too much text");
    expect(await p.learned()).toEqual([{ text: "The page had too much text", rule: true, ticket: "T-1" }]);
  });

  it("asks you to take one out first at 20 rules", async () => {
    const p = await open([[], [`Rule: ${RULE}`]]);
    await fixed(p);
    for (let i = 0; i < 20; i++) await p.engine.remember(p.id, `Rule number ${i} about thing ${i}`, "rule");
    await expect(p.engine.keepRule({ text: RULE, where: "project" })).rejects.toThrow("20 rules");
    expect(await p.learned()).toHaveLength(1);
  });
});
