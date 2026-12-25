import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { loadRecipe, Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { scorecard, type Judged } from "../src/core/scorecard.js";
import type { RunState, StepUse } from "../src/core/store.js";
import type { Ticket } from "../src/core/tickets.js";
import { noUse } from "../src/core/tokens.js";
import { lastOf, sensitiveWords, trialOf } from "../src/core/trial.js";
import { pmSettings } from "../src/core/pm.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { blocking, FakeAgent, ok, review, tempDir, tempGitRepo } from "./helpers.js";

const at = (n: number) => new Date(Date.UTC(2026, 11, 1, n)).toISOString(), START = at(0);
const step = (model: string, n: number, ran?: string): StepUse => ({ at: at(n), step: 1, name: "Mia", agent: "claude", job: "the whole ticket", model, resumed: false, usd: 0, limits: {}, use: { ...noUse(), weighted: 10 }, ...(ran ? { ran } : {}) });
let n = 0;
/** One finished ticket that Haiku built. */
function one(well: boolean | null, o: { left?: "stuck" | "you"; ran?: string; use?: StepUse[]; size?: string; built?: boolean } = {}): Judged {
  const i = ++n, id = `T-${i}`;
  const run = { id: `r${i}`, status: "done", use: o.use ?? [step("haiku", i, o.ran)], changes: { kept: well === true, at: at(i) }, pm: { size: o.size ?? "small", haiku: { check: true, built: o.built ?? true, ...(o.left ? { left: o.left } : {}) } } } as unknown as RunState;
  return { project: "p", runs: [run], ticket: { id, title: id, run: run.id, status: well === true ? "shipped" : "closed", updatedAt: at(i), history: [], ...(well === false ? { why: "bad" } : {}) } as unknown as Ticket };
}
const play = (...wells: Array<boolean | null>) => trialOf(wells.map((w) => one(w)), START);

describe("Haiku's turn, going by what you did with its tickets", () => {
  it("is checked for its first 5, and keeps the job with at most one bad", () => {
    expect(play()).toEqual({ stage: "checking", n: 0, well: 0 });
    expect(play(true, true, true, true).stage).toBe("checking");
    expect(play(true, true, false, true, true)).toEqual({ stage: "trusted", n: 5, well: 4 });
  });

  it("goes back after 2 bad ones, also before the first 5 are done, and stays back", () => {
    expect(play(false, false)).toEqual({ stage: "back", n: 2, well: 0 });
    expect(play(true, true, true, true, true, false, true, false).stage).toBe("back");
    expect(play(false, true, true, true, true, false).stage).toBe("trusted");
    expect(play(true, false, false, true, true, true, true, true).stage).toBe("back");
  });

  it("leaves out tickets you gave no answer on, ones from before your press, and other sizes and models", () => {
    expect(play(true, null, null).n).toBe(1);
    const old = one(true);
    expect(trialOf([old, one(true, { size: "normal" }), one(true, { use: [step("sonnet", 99)], built: false })], at(n + 1)).n).toBe(0);
  });

  it("counts one that a stronger model had to finish as bad, but not one you moved yourself", () => {
    expect(trialOf([one(true, { left: "stuck" })], START)).toMatchObject({ n: 1, well: 0 });
    expect(trialOf([one(true, { left: "you" })], START)).toMatchObject({ n: 1, well: 1 });
  });

  it("starts from none when a new version comes out", () => {
    const old = Array.from({ length: 5 }, () => one(true, { ran: "claude-haiku-4-5" }));
    expect(trialOf(old, START).stage).toBe("trusted");
    expect(trialOf([...old, one(true, { ran: "claude-haiku-5-5-20260901" })], START)).toEqual({ stage: "checking", n: 1, well: 1 });
  });

  it("gives Haiku the ticket it built, also when Sonnet fixed it later", () => {
    const i = one(true, { left: "you" });
    i.runs[0]!.use!.push(step("sonnet", n));
    expect(scorecard([i], { days: null }).models[0]!.model).toBe("Haiku builds, Sonnet fixes");
    expect(trialOf([i], START).n).toBe(1);
  });

  it("knows how a model's last normal tickets went", () => {
    const normal = [true, false, false].map((w) => one(w, { size: "normal", built: false, use: [step("sonnet", 1)] }));
    expect(lastOf(normal, "normal", "Sonnet")).toEqual([false, false, true]);
  });
});

const M = (name: string, roles: string[], more: object = {}) => ({ name, roles, cli: "claude", ...more });
const team = (members: object[] = [M("Mia", ["plan"]), M("Quinn", ["review"], { model: "haiku" })], pm: object = {}) => Recipe.parse({ pm: { on: true, ...pm }, team: { members }, qa: { tests: false } });
const found = () => ok(review([blocking("Wrong word", "a.txt")]));

function agents(answers: object[], checks: Array<ReturnType<typeof ok>> = [], write: string[] = []) {
  const claude = new FakeAgent("claude");
  let i = 0, q = 0;
  for (let k = 0; k < 16; k++) claude.then((req: StepRequest) => {
    const props = (req.schema.properties ?? {}) as object;
    if ("findings" in props && !("size" in props)) return checks[q++] ?? ok(review());
    const over = answers[i] ?? {}, file = write[i];
    i++;
    if (file) writeFileSync(join(req.cwd, file), "x\n");
    return ok({ outcome: "done", size: "small", why: "", touches: [], plan: "", questions: [], estimateTokens: 1000, summary: "Did it.", feature: false, filesChanged: [], decisions: [], lessons: [], commit: "", ...over }, { sessionId: `s${i}`, tokens: 10 });
  });
  return claude;
}
const go = (claude: FakeAgent, task: string, recipe = team(), pm: object = { haiku: { check: true } }, repo = tempGitRepo()) =>
  new Runner({ repoDir: repo, home: tempDir(), adapters: { claude, codex: new FakeAgent("codex") } }).start(task, recipe, { pm: { size: null, ...pm } });
const models = (c: FakeAgent) => c.calls.map((x) => x.model);

describe("a small ticket while Haiku has its turn", () => {
  it("is built on Haiku and checked on Sonnet, until Haiku is trusted", async () => {
    const claude = agents([{}]);
    const state = await go(claude, "Rename the Save button");
    expect([state.status, models(claude), state.pm!.haiku]).toEqual(["done", ["haiku", "sonnet"], { check: true, built: true }]);
    expect(claude.calls[0]!.prompt).toMatch(/If it's normal or big, change no file/);
    expect(claude.calls[0]!.prompt).toMatch(/touches logins, payments, deleting data or the database: change no file/);
    const later = agents([{}]);
    await go(later, "Rename the Save button", team(), { haiku: { check: false } });
    expect(models(later)).toEqual(["haiku"]);
  });

  it("goes to Sonnet in a new session when it isn't small", async () => {
    const claude = agents([{ outcome: "big", size: "normal" }, { size: "normal" }]);
    const state = await go(claude, "Add a contact page");
    expect(models(claude).slice(0, 2)).toEqual(["haiku", "sonnet"]);
    expect(claude.calls[1]!.sessionId).toBeUndefined();
    expect(claude.calls[1]!.prompt).toContain("Add a contact page");
    expect([state.status, state.pm!.haiku]).toEqual(["done", { check: true, left: "size" }]);
  });

  it("never starts on Haiku when the words are about a login, a payment, deleting or the database", async () => {
    for (const task of ["Fix the login page", "Show the payment date", "Add a delete button", "Add a column to the database", "Change the sign-in text", "Run the migration"]) {
      const claude = agents([{}]);
      await go(claude, task);
      expect(claude.calls[0]!.model, task).toBe("sonnet");
    }
    expect(sensitiveWords("Change the footer color", pmSettings({}))).toBe(false);
  });

  it("goes to Sonnet when the files or its own word say it touched one of those", async () => {
    for (const [over, file] of [[{ touches: ["payments"] }, "a.txt"], [{}, "schema.prisma"]] as const) {
      const claude = agents([over, {}], [], [file]);
      const state = await go(claude, "Tidy the settings", team(undefined, { alwaysQa: [] }));
      expect([models(claude).slice(0, 2), state.pm!.haiku]).toEqual([["haiku", "sonnet"], { check: true, left: "topic" }]);
      expect(claude.calls[1]!.prompt).toMatch(/A faster model had this ticket first/);
    }
  });

  it("fixes what the check found once, then Sonnet takes over with what was wrong", async () => {
    const claude = agents([{}, {}, {}], [found(), found()]);
    const state = await go(claude, "Rename the Save button");
    expect(models(claude)).toEqual(["haiku", "sonnet", "haiku", "sonnet", "sonnet"]);
    expect(claude.calls[4]!.prompt).toMatch(/What was wrong with the first try:[^]*Wrong word/);
    expect([state.status, state.pm!.haiku]).toEqual(["done", { check: true, built: true, left: "stuck" }]);
  });

  it("asks you, and stays on Haiku, when the check itself couldn't run", async () => {
    const claude = new FakeAgent("claude");
    const real = agents([{}]);
    for (let i = 0; i < 6; i++) claude.then((req: StepRequest) => ("size" in ((req.schema.properties ?? {}) as object) ? real.run(req) : { kind: "error", message: "No connection" }));
    const state = await go(claude, "Rename the Save button");
    expect([state.status, state.pm!.ask?.kind, state.pm!.haiku!.left]).toEqual(["paused", "stuck", undefined]);
  });

  it("goes by your picks first: the ticket's model, then the Team page's", async () => {
    const claude = agents([{}]);
    await go(claude, "Rename the Save button", team(), { model: "opus", haiku: { check: true } });
    expect(models(claude)).toEqual(["opus"]);
    const own = agents([{}]);
    await go(own, "Rename the Save button", team([M("Mia", ["plan"], { model: "sonnet" }), M("Quinn", ["review"])]));
    expect(own.calls[0]!.model).toBe("sonnet");
  });

  it("isn't for a stranger's ticket, a normal one, or a team with nobody to check", async () => {
    const run = async (recipe: Recipe, pm: object, more: object = {}) => {
      const claude = agents([{}]);
      await new Runner({ repoDir: tempGitRepo(), home: tempDir(), adapters: { claude, codex: new FakeAgent("codex") } }).start("Rename the Save button", recipe, { pm: { size: null, haiku: { check: true }, ...pm }, ...more });
      return claude.calls[0]!.model;
    };
    expect(await run(team(), {}, { outside: true })).toBe("sonnet");
    expect(await run(team(), { size: "normal" })).toBe("sonnet");
    expect(await run(team([M("Mia", ["plan"])]), {})).toBe("sonnet");
  });
});

describe("Haiku's turn in the app", () => {
  let app: AppServer | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  async function open(claude: FakeAgent, recipe = team()) {
    app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude, codex: new FakeAgent("codex") }) });
    const dir = tempGitRepo(), e = app.engine;
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    const { id } = await e.addProject(dir);
    const ticket = async (title: string, more: object = {}) => {
      await e.createTicket(id, { title, type: "change", description: "Please change the wording of this one thing on the page for me.", acceptance: ["It reads right"], priority: "normal", ...more });
      await e.settle(id);
      return (await e.tickets(id)).tickets.find((t) => t.title === title)!;
    };
    return { e, id, dir, ticket };
  }

  it("starts only when you press, shows on the ticket, and goes back after 2 bad ones, saying so once", async () => {
    let i = 0;
    const claude = agents(Array.from({ length: 8 }, () => ({})), [], Array.from({ length: 8 }, () => `f${++i}.txt`));
    const { e, id, ticket } = await open(claude);
    expect((await e.results(id)).haiku).toMatchObject({ stage: "offer", usual: "Sonnet", problem: null });
    await e.closeTicket(id, (await ticket("One")).id);
    expect(models(claude)).toEqual(["sonnet"]);
    await e.setHaiku(id, { do: "try" });
    const two = await ticket("Two");
    expect(models(claude)).toEqual(["sonnet", "haiku", "sonnet"]);
    expect(two.haiku).toEqual({ n: 0, well: 0, check: true, usual: "Sonnet" });
    for (const t of [two, null]) {
      const { id: tid } = t ?? (await ticket("Three"));
      await e.closeTicket(id, tid);
      await e.judgeTicket(id, tid, "bad");
    }
    expect((await e.results(id)).haiku).toMatchObject({ stage: "back", n: 2, well: 0 });
    const before = claude.calls.length;
    await ticket("Four");
    expect(claude.calls[before]!.model).toBe("sonnet");
    expect((await e.tickets(id)).haikuLost).toBe(true);
    await e.setHaiku(id, { do: "seen" });
    expect((await e.tickets(id)).haikuLost).toBeUndefined();
    await e.setHaiku(id, { do: "try" });
    expect((await e.results(id)).haiku).toMatchObject({ stage: "checking", n: 0 });
  }, 30_000);

  it("takes your model for one ticket, on the form and while it is open", async () => {
    const claude = agents([{}, {}, {}], [], ["a.txt", "b.txt", "c.txt"]);
    const { e, id, ticket } = await open(claude);
    await e.closeTicket(id, (await ticket("One", { model: "opus" })).id);
    expect(claude.calls[0]!.model).toBe("opus");
    await expect(e.createTicket(id, { title: "x", type: "change", description: "a b c d e f g h", acceptance: ["y"], priority: "normal", model: "gpt" })).rejects.toThrow("Pick Haiku, Sonnet or Opus");
    await e.setHaiku(id, { do: "try" });
    const two = await ticket("Two");
    expect(two.haiku).toBeDefined();
    const t = await e.pickModel(id, two.id, "usual");
    expect([t.model, t.history.at(-1)!.note]).toEqual(["sonnet", "You picked Sonnet for it."]);
    expect((await e.tickets(id)).tickets.find((x) => x.id === two.id)!.haiku).toBeUndefined();
  }, 30_000);

  it("hands a ticket over while Haiku is at work on it, when you ask for that", async () => {
    let press: () => Promise<unknown> = async () => {};
    const claude = agents([{}, {}, {}], [], ["a.txt", "b.txt", "c.txt"]), run = claude.run.bind(claude);
    claude.run = async (req) => {
      if (req.model === "haiku") await press();
      return run(req);
    };
    const { e, id, ticket } = await open(claude);
    await e.setHaiku(id, { do: "try" });
    press = () => e.pickModel(id, "T-1", "usual");
    const t = await ticket("One");
    const built = claude.calls.filter((c) => c.access === "write");
    expect(built.at(-1)).toMatchObject({ model: "sonnet" });
    expect(built.at(-1)!.sessionId).toBeUndefined();
    expect([t.status, t.history.some((h) => h.note === "Sonnet takes over from Haiku: you asked for it.")]).toEqual(["needs-approval", true]);
  }, 30_000);

  it("takes the model you picked in the chat", async () => {
    const claude = agents([{ title: "A", doneWhen: ["b"] }], [], ["a.txt"]);
    const { e, id } = await open(claude);
    await e.chat(id, "change the footer color to blue", null, null, undefined, false, "haiku");
    await e.settle(id);
    expect([claude.calls[0]!.model, (await e.tickets(id)).tickets[0]!.model]).toEqual(["haiku", "haiku"]);
  }, 30_000);

  it("says when your Team page pick wins, and clears that only when you say so", async () => {
    const { e, id, dir } = await open(agents([]), team([M("Mia", ["plan"], { model: "sonnet" }), M("Quinn", ["review"])]));
    expect((await e.results(id)).haiku!.problem).toEqual({ kind: "own", name: "Mia" });
    await expect(e.setHaiku(id, { do: "try" })).rejects.toThrow("Team page");
    await e.setHaiku(id, { do: "try", usual: true });
    expect((await loadRecipe(dir)).team!.members[0]!.model).toBeNull();
    expect((await e.results(id)).haiku).toMatchObject({ stage: "checking", problem: null });
  });
});
