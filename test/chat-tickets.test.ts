import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import { ConversationStore } from "../src/core/conversation.js";
import { loadRecipe, type Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import type { Ticket, TicketStatus } from "../src/core/tickets.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

type Say = Partial<{ ask: string[]; title: string; doneWhen: string[]; file: string | null; hold: Promise<unknown> }>;

/** Both CLIs, answering by what the step asks for. `build` says what each build does, in turn; the last one repeats. */
function team(build: Say[] = [{}]) {
  const calls: Array<"plan" | "build" | "review" | "answer"> = [], prompts: string[] = [];
  let n = 0;
  const answer = async (req: StepRequest): Promise<StepOutcome> => {
    const props = (req.schema as { properties?: Record<string, unknown> }).properties ?? {};
    prompts.push(req.prompt);
    if ("findings" in props) return calls.push("review"), ok(review([], "Fine."));
    const wrote = "doneWhen" in props ? { title: "Blue login button", doneWhen: ["The login button is blue"], ask: [] as string[] } : {};
    if (req.access !== "write") {
      const plan = req.prompt.includes("implementation plan");
      calls.push(plan ? "plan" : "answer");
      return ok(work({ summary: plan ? "The plan" : "Because it is.", plan: plan ? "1. Change the color" : null, ...wrote }));
    }
    calls.push("build");
    const b = build[Math.min(n++, build.length - 1)]!;
    await b.hold;
    const file = b.file === undefined ? `change-${n}.txt` : b.file;
    if (file && !b.ask) writeFileSync(join(req.cwd, file), "x\n");
    const { hold: _, file: __, ...said } = b;
    return ok(work({ summary: `Did part ${n}`, filesChanged: file && !b.ask ? [file] : [], ...wrote, ...("doneWhen" in props ? said : {}) }));
  };
  const many = (name: "claude" | "codex") => {
    const a = new FakeAgent(name);
    for (let i = 0; i < 40; i++) a.then(answer);
    return a;
  };
  return { claude: many("claude"), codex: many("codex"), calls, prompts };
}

async function open(agents: ReturnType<typeof team>, change: (r: Recipe) => void = () => {}, git = true) {
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude: agents.claude, codex: agents.codex }) });
  const dir = git ? tempGitRepo() : tempDir();
  await initCommand(dir, { classic: true }, () => {});
  const recipe = await loadRecipe(dir);
  change(recipe);
  writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
  const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
  if (git) {
    g("add", "-A");
    g("commit", "-q", "-m", "Set up ai-connectors");
  }
  const { id } = await app.engine.addProject(dir);
  const engine = app.engine;
  const say = async (text: string, conversation: string | null = null) => {
    const r = await engine.chat(id, text, conversation);
    await engine.settle(id);
    return r;
  };
  const ticket = async (n = 1): Promise<Ticket> => (await engine.tickets(id)).tickets.find((t) => t.id === `T-${n}`)!;
  const status = async (n = 1): Promise<TicketStatus> => (await ticket(n)).status;
  return { dir, id, g, engine, say, ticket, status };
}

describe("a change typed in the chat", () => {
  it("becomes a ticket that is written up by the session that does the work, with no session more", async () => {
    const agents = team();
    const { dir, id, engine, say, ticket } = await open(agents);
    const r = await say("make the login button blue");
    expect(r).toMatchObject({ ticket: "T-1", run: null });
    const t = await ticket();
    expect(t).toMatchObject({ status: "needs-approval", title: "Blue login button", acceptance: ["The login button is blue"], description: "make the login button blue", summary: "Did part 1" });
    // One session builds and one checks: a ticket from the form has a plan before that.
    expect(agents.calls).toEqual(["build", "review"]);
    // The check goes by the list, not only by the message.
    expect(agents.prompts[1]).toContain("1. The login button is blue");
    expect(existsSync(join(dir, "change-1.txt"))).toBe(false);
    const turns = (await engine.chats(id, r.conversation)).current!.turns;
    expect(turns.map((x) => [x.from, x.ticket])).toEqual([["you", undefined], ["ai", "T-1"]]);

    expect((await engine.approveTicket(id, "T-1", {})).status).toBe("shipped");
    expect(existsSync(join(dir, "change-1.txt"))).toBe(true);
  });

  it("is still a question when it is one, and its answer knows how the ticket stands", async () => {
    const agents = team();
    const { id, engine, say } = await open(agents);
    const { conversation } = await say("make the login button blue");
    const q = await say("why is the button blue?", conversation);
    expect(q.ticket).toBeUndefined();
    expect((await engine.tickets(id)).tickets).toHaveLength(1);
    expect(agents.prompts.at(-1)).toContain("Ticket T-1, Blue login button: Needs your approval. Did part 1");
  });

  it("asks only what it can't start without, and your next message is the answer", async () => {
    const agents = team([{ ask: ["Which blue?"] }, {}]);
    const { say, ticket, status } = await open(agents);
    const { conversation } = await say("make the login button blue");
    expect(await ticket()).toMatchObject({ status: "needs-info", questions: ["Which blue?"] });
    expect(agents.calls).toEqual(["build"]);
    await say("the dark one", conversation);
    expect(await status()).toBe("needs-approval");
    expect(agents.prompts[1]).toContain("the dark one");
    expect(agents.calls).toEqual(["build", "build", "review"]);
  });

  it("takes what you type next into the same ticket until you keep it, then starts a new one", async () => {
    const agents = team();
    const { id, g, engine, say, ticket, status } = await open(agents);
    const { conversation } = await say("make the login button blue");
    expect(await say("make the logout button blue too", conversation)).toMatchObject({ ticket: "T-1" });
    const t = await ticket();
    expect(t.status).toBe("needs-approval");
    expect(t.description).toBe("make the login button blue\n\nThen: make the logout button blue too");
    expect(agents.calls).toEqual(["build", "review", "build", "review"]);
    expect(agents.prompts[2]).toContain("with the work so far already on this branch: make the logout button blue too");
    await engine.approveTicket(id, "T-1", {});
    expect(g("ls-files")).toMatch(/change-1\.txt\nchange-2\.txt/);
    expect(await say("make the header blue", conversation)).toMatchObject({ ticket: "T-2" });
    expect(await status(2)).toBe("needs-approval");
  });

  it("waits in To do while the AI is busy, instead of being refused", async () => {
    let go!: () => void;
    const agents = team([{ hold: new Promise<void>((r) => (go = r)) }, {}]);
    const { id, engine, status, ticket } = await open(agents);
    const first = await engine.chat(id, "make the login button blue");
    // The same conversation joins the ticket the team is on; another one gets its own.
    expect(await engine.chat(id, "add a border to it", first.conversation)).toMatchObject({ ticket: "T-1" });
    expect(await engine.chat(id, "add a contact page")).toMatchObject({ ticket: "T-2" });
    expect(await status(2)).toBe("new");
    go();
    await engine.settle(id);
    expect(await status()).toBe("needs-approval");
    expect(agents.calls.filter((c) => c === "build")).toHaveLength(2);
    expect((await ticket()).more).toEqual([]);
    // One ticket at a time: the next one starts once you decided on this one.
    expect(await status(2)).toBe("new");
    await engine.closeTicket(id, "T-1");
    await engine.settle(id);
    expect(await status(2)).toBe("needs-approval");
  });
});

describe("which chat tickets show their plan first", () => {
  it.each([
    ["a small change", undefined, "make the login button blue", false],
    ["a big one", undefined, "build a new feature from scratch: a dashboard", true],
    ["a small one with /plan", undefined, "/plan make the login button blue", true],
    ["a small one with the box ticked in Settings", true, "make the login button blue", true],
    ["a small one with the box unticked", false, "make the login button blue", false],
  ] as const)("%s", async (_, approvePlan, text, waits) => {
    const agents = team();
    const { dir, say, ticket, status } = await open(agents, (r) => { if (approvePlan !== undefined) r.approvePlan = approvePlan; });
    const { conversation } = await say(text);
    const t = await ticket();
    expect([t.status, t.plan ?? null]).toEqual(waits ? ["needs-go-ahead", "1. Change the color"] : ["needs-approval", null]);
    if (!waits) return;
    expect(agents.calls).not.toContain("build");
    // Anything but a yes changes the plan.
    await say("use a darker one", conversation);
    expect(await status()).toBe("needs-go-ahead");
    expect(agents.prompts.at(-1)! + agents.prompts.at(-2)!).toContain("use a darker one");
    await say("yes, go ahead", conversation);
    expect(await status()).toBe("needs-approval");
    expect(existsSync(join(dir, "change-1.txt"))).toBe(false);
  });

  it("a folder with no git history, where there is nothing to keep or throw away", async () => {
    const { dir, say, status, ticket } = await open(team(), undefined, false);
    const { conversation } = await say("make the login button blue");
    expect(await status()).toBe("needs-go-ahead");
    await say("yes", conversation);
    expect(await ticket()).toMatchObject({ status: "shipped", history: expect.arrayContaining([expect.objectContaining({ note: expect.stringMatching(/no git history/) })]) });
    expect(existsSync(join(dir, "change-1.txt"))).toBe(true);
  });
});

describe("a chat ticket and the rest", () => {
  it("never ships on autopilot, while a ticket from the form does", async () => {
    const { id, engine, say, status } = await open(team(), (r) => { r.tickets = { autoShip: true }; });
    await say("make the login button blue");
    expect(await status()).toBe("needs-approval");
    await engine.closeTicket(id, "T-1");
    await engine.createTicket(id, { title: "Notes", type: "feature", description: "We need a notes file at the top of the repo so the team can write.", acceptance: ["it exists"], priority: "normal" });
    await engine.settle(id);
    expect(await status(2)).toBe("shipped");
  });

  it("ends by itself when no file had to change", async () => {
    const { g, say, ticket } = await open(team([{ file: null }]));
    await say("make the login button blue");
    expect(await ticket()).toMatchObject({ status: "shipped", summary: "Did part 1" });
    expect(g("worktree", "list").split("\n")).toHaveLength(1);
  });

  it("waits to be brought up to date when it clashes with your branch, instead of failing", async () => {
    const { dir, id, g, engine, say, status, ticket } = await open(team());
    await say("make the login button blue");
    writeFileSync(join(dir, "change-1.txt"), "mine\n");
    g("add", "-A"); g("commit", "-q", "-m", "Mine");
    const t = await engine.approveTicket(id, "T-1", {});
    expect([t.status, t.history.at(-1)!.note]).toEqual(["needs-approval", expect.stringMatching(/clash[\s\S]*Bring it up to date first/)]);
    expect((await engine.changes(id, t.run!)).clash).toBe(true);
    expect(await status()).toBe("needs-approval");
    expect(readFileSync(join(dir, "change-1.txt"), "utf8").trim()).toBe("mine");
    expect((await ticket()).run).toBe(t.run);
  });

  it("leaves a plan that waited before tickets to finish the old way", async () => {
    const agents = team();
    const { dir, id, engine, say } = await open(agents);
    const { run } = await engine.start(id, { task: "make the login button blue" });
    await engine.settle(id);
    const chats = new ConversationStore(dir), c = chats.create("make the login button blue");
    c.turns.push({ at: c.createdAt, from: "you", text: "make the login button blue" }, { at: c.createdAt, from: "ai", text: "Here's the plan", kind: "change", run, status: "paused", waits: "plan" });
    await chats.save(c);
    expect(await say("yes", c.id)).toMatchObject({ run });
    expect((await engine.tickets(id)).tickets).toEqual([]);
  });
});
