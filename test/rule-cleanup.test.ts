import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import { AboutYou } from "../src/core/aboutyou.js";
import { agentFilesCurrent, linesRead, syncAgentFiles, withoutRead } from "../src/core/agentfiles.js";
import { Brain } from "../src/core/brain.js";
import { loadRecipe } from "../src/core/recipe.js";
import { type Place, readMeaning, type RuleLine, rulePairs } from "../src/core/rules.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, ok, tempDir, tempGitRepo } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  for (const l of new AboutYou().all().lines) new AboutYou().remove(l.text);
});

const line = (text: string, where: Place = "project"): RuleLine => ({ where, raw: `- ${text}`, text });
const found = (...lines: RuleLine[]) => rulePairs(lines).map((p) => [p.kind, p.a.text, p.b.text]);

describe("finding rules that repeat or clash", () => {
  it("names near copies, and a rule beside its opposite", () => {
    expect(found(line("Show the plan before a big change"), line("Show me the plan before big changes", "you"), line("Use pnpm"))).toEqual([["same", "Show the plan before a big change", "Show me the plan before big changes"]]);
    expect(found(line("Use pnpm, not npm"), line("Don't use pnpm in this repo"))).toEqual([["clash", "Use pnpm, not npm", "Don't use pnpm in this repo"]]);
    expect(found(line("Keep the header sticky on phones"), line("Never keep the header sticky on phones"))[0]![0]).toBe("clash");
  });
  it("leaves other rules, two lessons, and pairs you called right alone", () => {
    expect(found(line("Use pnpm"), line("Money is saved in cents"))).toEqual([]);
    expect(found(line("Use jest here", "lesson"), line("Don't use jest here", "lesson"))).toEqual([]);
    const lines = [line("Use jest here", "lesson"), line("Don't use jest here")], pair = rulePairs(lines)[0]!;
    expect([pair.kind, pair.a.where, pair.b.where]).toEqual(["clash", "project", "lesson"]);
    expect(rulePairs(lines, [pair.key])).toEqual([]);
  });
  it("takes only numbers and a reason from an AI", () => {
    const lines = [line("One"), line("Two")];
    expect(readMeaning(lines, { pairs: [{ first: 1, second: 2, kind: "clash", why: "x".repeat(500) }, { first: 1, second: 9, kind: "same", why: "" }, { first: 2, second: 2, kind: "same", why: "" }] })).toMatchObject([{ a: "One", b: "Two", kind: "clash", why: "x".repeat(200) }]);
    expect(readMeaning(lines, "nonsense")).toBeNull();
  });
});

async function open(answer: (req: StepRequest) => StepOutcome = () => ok({ pairs: [] })) {
  const claude = new FakeAgent("claude");
  for (let i = 0; i < 9; i++) claude.then(answer);
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude, codex: new FakeAgent("codex") }) });
  const engine = app.engine, dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  const { id } = await engine.addProject(dir);
  const note = async (name: string) => (await engine.memory(id)).files.find((f) => f.name === name)!.text;
  return { engine, id, dir, claude, note };
}

describe("settling a pair", () => {
  it("removes only what you pressed, in every place a rule can be, and Undo brings it back", async () => {
    const { engine, id, dir, note, claude } = await open();
    await engine.remember(id, "Show the plan before a big change", "rule");
    await engine.remember(id, "Use pnpm, not npm", "rule");
    new AboutYou().add("Show me the plan before big changes");
    const r = await loadRecipe(dir);
    await engine.saveSettings(id, { ...r, pm: { ...r.pm, rules: "Buttons are blue\nDon't use pnpm here" } });
    let v = await engine.rules(id);
    expect([v.n, v.pairs.map((p) => [p.kind, p.a.where, p.b.where])]).toEqual([5, [["clash", "project", "settings"], ["same", "project", "you"]]]);
    expect(v.tokens).toBeGreaterThan(20);
    const before = [await note("Conventions.md"), new AboutYou().all().lines.map((l) => l.text), (await loadRecipe(dir)).pm.rules];

    v = await engine.setRules(id, { do: "first", key: v.pairs[1]!.key });
    expect([v.n, new AboutYou().all().lines, v.undo!.saved]).toEqual([4, [], 9]);
    v = await engine.setRules(id, { do: "undo" });
    expect([v.n, v.undo]).toEqual([5, null]);

    v = await engine.setRules(id, { do: "second", key: v.pairs[0]!.key });
    expect(await note("Conventions.md")).not.toContain("Use pnpm, not npm");
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).not.toContain("Use pnpm, not npm");
    await engine.setRules(id, { do: "undo" });

    v = await engine.setRules(id, { do: "write", key: (await engine.rules(id)).pairs[0]!.key, text: "Use pnpm in the app" });
    expect(await note("Conventions.md")).toMatch(/- Use pnpm in the app \(you, \d{4}-\d\d-\d\d\)/);
    expect((await loadRecipe(dir)).pm.rules).toBe("Buttons are blue");
    await engine.remember(id, "Dates are day first", "rule");
    await engine.setRules(id, { do: "undo" });
    expect([(await note("Conventions.md")).replace(/- Dates are day first.*\n/, ""), new AboutYou().all().lines.map((l) => l.text), (await loadRecipe(dir)).pm.rules]).toEqual(before);

    v = await engine.setRules(id, { do: "both", key: (await engine.rules(id)).pairs[0]!.key });
    expect(v.pairs).toHaveLength(1);
    await expect(engine.setRules(id, { do: "write", key: v.pairs[0]!.key, text: "My password is hunter22" })).rejects.toThrow("password");
    await expect(engine.setRules(id, { do: "first", key: "nope" })).rejects.toThrow("Look again");
    expect((await engine.rules(id)).n).toBe(6);
    expect(claude.calls).toHaveLength(0);
  }, 30_000);

  it("takes one rule out of the one list, wherever it is kept, and Undo brings it back", async () => {
    const { engine, id, dir, note } = await open();
    await engine.remember(id, "Use pnpm, not npm", "rule");
    new AboutYou().add("Show me the plan first");
    const r = await loadRecipe(dir);
    await engine.saveSettings(id, { ...r, pm: { ...r.pm, rules: "Buttons are blue\nUse the tdd skill" } });
    let v = await engine.rules(id);
    const all = [["project", "Use pnpm, not npm"], ["you", "Show me the plan first"], ["settings", "Buttons are blue"], ["settings", "Use the tdd skill"]];
    expect(v.list.map((l) => [l.where, l.text])).toEqual(all);
    for (const l of v.list) {
      v = await engine.setRules(id, { do: "remove", where: l.where, raw: l.raw });
      expect(v.list.map((x) => x.text)).toEqual(all.map((x) => x[1]).filter((t) => t !== l.text));
      v = await engine.setRules(id, { do: "undo" });
    }
    expect(v.list.map((l) => [l.where, l.text])).toEqual(all);
    await engine.setRules(id, { do: "remove", where: "settings", raw: "Buttons are blue" });
    expect((await loadRecipe(dir)).pm.rules).toBe("Use the tdd skill");
    await engine.setRules(id, { do: "remove", where: "project", raw: v.list[0]!.raw });
    expect(await note("Conventions.md")).not.toContain("pnpm");
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).not.toContain("pnpm");
    await expect(engine.setRules(id, { do: "remove", where: "project", raw: "- gone" })).rejects.toThrow("Look again");
    await engine.remember(id, "The login page lives in web/src/login", "lesson");
    v = await engine.rules(id);
    expect(v.lessons.map((l) => l.text)).toEqual(["The login page lives in web/src/login"]);
    v = await engine.setRules(id, { do: "remove", where: "lesson", raw: v.lessons[0]!.raw });
    expect([v.lessons, v.undo]).toEqual([[], { saved: 0, where: "lesson" }]);
    expect((await engine.setRules(id, { do: "undo" })).lessons).toHaveLength(1);
    await expect(engine.setRules(id, { do: "remove", where: "nowhere", raw: "x" })).rejects.toThrow("Pick what to do");
  }, 30_000);

  it("asks Haiku only on your press, with the rules and nothing else, and changes none", async () => {
    let files: boolean | undefined;
    const { engine, id, dir, claude, note } = await open((req) => {
      files = existsSync(join(req.cwd, ".ai-connectors"));
      return ok({ pairs: [{ first: 1, second: 2, kind: "clash", why: "Short and full can't both hold." }] });
    });
    await engine.remember(id, "Keep text on login pages to one short line", "rule");
    await engine.remember(id, "Explain every field when people sign in", "rule");
    await engine.remember(id, "The magic word is xyzzy", "lesson");
    const was = await note("Conventions.md");
    expect((await engine.rules(id)).pairs).toEqual([]);
    const v = await engine.setRules(id, { do: "look" });
    expect(v.pairs).toMatchObject([{ kind: "clash", why: "Short and full can't both hold." }]);
    expect(v.look!.fresh).toBe(true);
    expect(claude.calls).toMatchObject([{ model: "haiku", access: "read", practice: true }]);
    expect(claude.calls[0]!.prompt).toContain("2. Explain every field when people sign in");
    expect(claude.calls[0]!.prompt).not.toContain("xyzzy");
    expect([files, claude.calls[0]!.cwd.startsWith(dir), existsSync(claude.calls[0]!.cwd)]).toEqual([false, false, false]);
    expect(await note("Conventions.md")).toBe(was);
    await engine.remember(id, "Use pnpm", "rule");
    expect((await engine.rules(id)).look!.fresh).toBe(false);
    expect((await engine.setRules(id, { do: "both", key: v.pairs[0]!.key })).pairs).toEqual([]);
  }, 30_000);
});

describe("rules going out once", () => {
  it("leaves out of the prompt what an older CLAUDE.md in the copy says already, and names what no longer holds", async () => {
    const { engine, id, dir } = await open();
    await engine.remember(id, "Use pnpm, not npm", "rule");
    await engine.remember(id, "Old rule about tabs", "rule");
    const recipe = await loadRecipe(dir), brain = new Brain(dir, recipe.brain);
    await syncAgentFiles(dir, brain);
    const copy = join(tempDir(), "copy");
    mkdirSync(copy);
    for (const f of ["CLAUDE.md", "AGENTS.md"]) writeFileSync(join(copy, f), readFileSync(join(dir, f)));
    expect(await agentFilesCurrent(copy, dir, brain, "claude")).toBe(true);
    await engine.saveMemoryFile(id, "Conventions.md", "# Conventions\n\n- Use pnpm, not npm\n- Money is saved in cents\n");
    const read = await linesRead(copy, "claude"), said = withoutRead(await brain.readMemory(), read, ["Use pnpm, not npm", "Money is saved in cents"], "CLAUDE.md");
    expect(said).not.toContain("Use pnpm");
    expect(said).toContain("Money is saved in cents");
    expect(said).toContain("no longer hold:\n- Old rule about tabs");
    writeFileSync(join(copy, "AGENTS.md"), readFileSync(join(copy, "AGENTS.md"), "utf8").replace(/- Old rule about tabs.*/, "- Old rule ab\n…(more in the brain)"));
    expect((await linesRead(copy, "claude")).rules).toEqual(["Use pnpm, not npm"]);
    expect(withoutRead("### Conventions\n- A", { rules: [], all: [] }, ["A"], "CLAUDE.md")).toBe("### Conventions\n- A");
  }, 30_000);

  it("sends them once to the one agent of an office", async () => {
    const outcome = { outcome: "done", size: "normal", why: "x", touches: [], plan: "x", questions: [], estimateTokens: 1, summary: "Did it.", feature: false, filesChanged: ["f.txt"], decisions: [], lessons: [], forPerson: [], pages: [], ticks: [], asks: [], preview: "", commit: "x", title: "A page", doneWhen: ["It shows"] };
    let read = "";
    const { engine, id, dir, claude } = await open((req) => {
      if ("findings" in ((req.schema as { properties: object }).properties)) return ok({ summary: "Fine.", findings: [], lessons: [], ticks: [], asks: [] });
      read = ["CLAUDE.md", "AGENTS.md"].map((f) => (existsSync(join(req.cwd, f)) ? readFileSync(join(req.cwd, f), "utf8") : "")).join("\n");
      writeFileSync(join(req.cwd, "f.txt"), "x\n");
      return ok(outcome);
    });
    const { recipe } = await engine.planPress(id, "pro", "low-usage");
    await engine.saveSettings(id, recipe);
    await engine.remember(id, "Use pnpm, not npm", "rule");
    const { execFileSync } = await import("node:child_process");
    for (const args of [["add", "-A"], ["commit", "-q", "-m", "Set up"]]) execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: dir });
    await engine.remember(id, "Money is saved in cents", "rule");
    await engine.chat(id, "Add a contact page to the site", null);
    await engine.settle(id);
    const all = `${read}\n${claude.calls.find((c) => c.access === "write")!.prompt}`;
    expect(all.split("Use pnpm, not npm")).toHaveLength(2);
    expect(all.split("Money is saved in cents")).toHaveLength(2);
  }, 30_000);
});

describe("the rules card", () => {
  const pair = { key: "k1", kind: "clash", why: "<b>why", a: { where: "project", raw: "", text: "Short <b>text" }, b: { where: "you", raw: "", text: "Long text" } };
  it("shows the pair with four ways to settle it, and sends the one you press", async () => {
    const w = await appWindow((_m, path) => {
      if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null }];
      if (path.endsWith("/rules")) return { n: 13, tokens: 330, list: [{ where: "settings", raw: "Blue <i>", text: "Blue <i>" }, { where: "you", raw: "Plan", text: "Plan" }], pairs: [pair], undo: { saved: 12 }, look: null, looking: false };
      if (path.endsWith("/memory")) return { folder: "/x", files: [], history: [] };
      return {};
    });
    const tab: Record<string, unknown> = { getAttribute: () => "memory", dataset: { view: "memory" } };
    tab.closest = () => tab;
    await w.fire("rulepairs", "click", { closest: () => ({ getAttribute: (k: string) => (k === "data-rule" ? "first" : "k1") }) });
    const html = w.$("rulepairs").innerHTML as string;
    expect(w.$("rulesum").textContent).toBe("13 lines, about 330 tokens in every session. Every ticket follows them.");
    for (const word of ["These two clash", "Keep the first", "Keep the second", "Write one line", "Both are right", "about 12 tokens shorter", "Short &lt;b&gt;text"]) expect(html).toContain(word);
    expect(html).not.toContain("<b>why");
    expect(w.calls.filter((c) => c.path.endsWith("/rules") && c.method === "POST").map((c) => c.body)).toEqual([{ do: "first", key: "k1" }]);
    const list = w.$("rulelist").innerHTML as string;
    for (const word of ["Blue &lt;i&gt;", "This project", "Every project"]) expect(list).toContain(word);
    await w.fire("rulelist", "click", { closest: () => ({ getAttribute: () => "0" }) });
    expect(w.calls.filter((c) => c.path.endsWith("/rules") && c.method === "POST").at(-1)!.body).toEqual({ do: "remove", where: "settings", raw: "Blue <i>" });
  });
});
