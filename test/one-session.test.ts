import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { partOwner, topicsInFiles, worksAsOne } from "../src/core/onesession.js";
import { chatTurn } from "../src/core/chat.js";
import { commitFromReport } from "../src/core/gitops.js";
import { crewOf } from "../src/core/pm.js";
import { parseRecipe, Recipe, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore, type RunEvent } from "../src/core/store.js";
import { FakeAgent, officeOn, ok, review, blocking, tempGitRepo, ticketForm, work } from "./helpers.js";

const TEAM = {
  members: [
    { name: "Mia", title: "Project manager", agent: "claude", roles: ["plan", "answer"] },
    { name: "Fay", title: "Frontend developer", agent: "claude", roles: ["code"] },
    { name: "Ben", title: "Backend developer", agent: "claude", roles: ["code"] },
    { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
    { name: "Ops", title: "DevOps", agent: "claude", roles: ["code"] },
  ],
};
const recipe = (extra: Record<string, unknown> = {}) => Recipe.parse({ team: TEAM, pm: { on: true, qaModel: "haiku" }, saving: { on: true, oneSession: true, lightStart: true }, ...extra });

const answer = (over: Record<string, unknown> = {}) => ({
  outcome: "done", size: "normal", why: "One screen.", touches: [], plan: "Change the form.", questions: [], estimateTokens: 60_000,
  summary: "The form works.", filesChanged: ["notes.txt"], decisions: [], lessons: [], ...over,
});
const edit = (id: string, file: string, tokens = 1000) =>
  JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id, usage: { input_tokens: tokens, output_tokens: 0 }, content: [{ type: "tool_use", id: `t${id}`, name: "Edit", input: { file_path: file } }] } });

function run(claude: FakeAgent, repo = tempGitRepo()) {
  const events: RunEvent[] = [];
  const runner = new Runner({ repoDir: repo, adapters: { claude, codex: new FakeAgent("codex") }, onEvent: (e) => events.push(e), retryWaitsMs: [0, 0] });
  return { runner, events, repo };
}
const builds = (...files: string[]) => (req: StepRequest) => {
  files.forEach((f, i) => req.onLine?.(edit(`e${i}`, join(req.cwd, f))));
  writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
  return ok(answer(), { sessionId: "one" });
};

describe("one session for the whole team", () => {
  it("is off until a project turns it on, and needs the builders on the PM's AI", () => {
    expect(parseRecipe("version: 1\n").saving.oneSession).toBe(false);
    expect(parseRecipe(recipeToYaml(recipe())).saving.oneSession).toBe(true);
    const mixed = recipe({ team: { members: TEAM.members.map((m) => (m.name === "Ben" ? { ...m, agent: "codex" } : m)) } });
    expect([worksAsOne(recipe(), crewOf(recipe())!), worksAsOne(mixed, crewOf(mixed)!)]).toEqual([true, false]);
  });

  it("hears your note together with what QA found, also when its session is gone", async () => {
    for (const gone of [false, true]) {
      const claude = new FakeAgent("claude")
        .then(builds("notes.txt"), ok(review([blocking("Saves empty notes")])))
        .then(...(gone ? [{ kind: "error", message: "No conversation found with session ID: one" } as const] : []), builds("notes.txt"), ok(review()));
      const { runner } = run(claude);
      const paused = await runner.start("T-1", recipe({ pm: { on: true, fixRounds: 0 } }), { pm: { size: null } });
      expect(paused.pm!.ask).toMatchObject({ kind: "stuck" });
      expect((await runner.resume(paused.id, { approve: true, feedback: "Trim them first" })).status).toBe("done");
      expect(claude.calls.at(-2)!.prompt).toMatch(/Saves empty notes[\s\S]*Trim them first/);
    }
  });

  it("only reads an outsider's ticket until your yes to its plan, then builds it", async () => {
    const claude = new FakeAgent("claude").then(ok(answer({ outcome: "big", filesChanged: [] }), { sessionId: "one" })).then(builds("notes.txt")).then(ok(review(), { sessionId: "qa" }));
    const { runner, repo } = run(claude);
    const paused = await runner.start("T-1", recipe(), { pm: { size: null }, outside: true });
    expect([paused.status, paused.pm!.ask?.kind, claude.calls[0]!.access]).toEqual(["paused", "plan", "read"]);
    expect(claude.calls[0]!.tools ?? []).not.toEqual(expect.arrayContaining(["Edit"]));
    // Picked up again without your yes: nothing runs.
    expect((await runner.resume(paused.id)).status).toBe("paused");
    expect(claude.calls).toHaveLength(1);
    expect((await runner.resume(paused.id, { approve: true })).status).toBe("done");
    expect(claude.calls[1]!.access).toBe("write");
    expect(existsSync(join(repo, "notes.txt"))).toBe(false);
  });

  it("gives each file to the member whose job it is", () => {
    const crew = crewOf(recipe())!;
    expect(["src/components/Nav.tsx", "server/api/users.ts", ".github/workflows/ci.yml", "notes.txt"].map((f) => partOwner(crew, f, null)?.name)).toEqual(["Fay", "Ben", "Ops", "Fay"]);
    // A file that says nothing stays with whoever is at work.
    expect(partOwner(crew, "notes.txt", crew.devs[1]!.desk)?.name).toBe("Ben");
  });

  it("sizes and builds a ticket in one call, shows who does which part, and has only QA check apart on Haiku", async () => {
    const claude = new FakeAgent("claude").then(builds("src/components/Nav.tsx", "src/styles/nav.css", "server/api/nav.ts")).then(ok(review(), { sessionId: "qa" }));
    const { runner, events, repo } = run(claude);
    const state = await runner.start("T-1 · Nav", recipe(), { pm: { size: null } });

    expect(state.status).toBe("done");
    expect(claude.calls).toHaveLength(2);
    expect(claude.calls[0]).toMatchObject({ access: "write", light: true, model: "sonnet", agents: {} });
    expect(claude.calls[0]!.tools).toEqual(expect.arrayContaining(["Read", "Edit", "Bash"]));
    expect(claude.calls[0]!.tools).not.toContain("Agent");
    expect(claude.calls[0]!.prompt).toMatch(/Fay \(Frontend developer\)[\s\S]*Ben \(Backend developer\)/);
    // Work that goes on without a break pays less for a cache of five minutes than for one of an hour.
    expect(claude.calls.map((c) => c.short)).toEqual([true, true]);
    expect(claude.calls[1]).toMatchObject({ access: "read", light: true, model: "haiku" });
    expect(claude.calls[1]!.sessionId).toBeUndefined();

    expect(existsSync(join(state.worktree!.path, "notes.txt"))).toBe(true);
    expect(existsSync(join(repo, "notes.txt"))).toBe(false);
    expect(state.pm).toMatchObject({ size: "normal", sizeBy: "pm", workers: { Fay: 2000, Ben: 1000 } });
    const steps = events.filter((e) => e.type === "step.started").map((e) => [(e as { name?: string }).name, (e as { part?: string }).part]);
    expect(steps).toEqual([["Mia", undefined], ["Fay", "Nav.tsx"], ["Ben", "nav.ts"], ["Quinn", undefined]]);
    const fay = events.find((e) => e.type === "step.finished" && e.name === "Fay");
    expect(fay).toMatchObject({ summary: "Changed src/components/Nav.tsx and src/styles/nav.css.", files: ["src/components/Nav.tsx", "src/styles/nav.css"] });
    expect(events.filter((e) => e.type === "pm.sized")).toHaveLength(1);
  });

  it("adds up each member's tokens as tokens, also when the ticket's limit counts them by price", async () => {
    const cached = (id: string, file: string) =>
      JSON.stringify({ type: "assistant", parent_tool_use_id: null, message: { id, usage: { input_tokens: 100, cache_read_input_tokens: 10_000, output_tokens: 0 }, content: [{ type: "tool_use", id: `t${id}`, name: "Edit", input: { file_path: file } }] } });
    const claude = new FakeAgent("claude").then((req) => {
      req.onLine?.(cached("a", join(req.cwd, "src/components/Nav.tsx")));
      req.onLine?.(cached("b", join(req.cwd, "server/api/nav.ts")));
      return ok(answer({ size: "small", filesChanged: [] }), { sessionId: "one" });
    });
    const byPrice = recipe({ pm: { on: true, countBy: "cost" } });
    const state = await run(claude).runner.start("T-1 · Nav", byPrice, { pm: { size: null } });
    expect(state.pm!.workers).toMatchObject({ Fay: 600, Ben: 600 });
    expect([2, 3].map((w) => state.workerCost?.[`claude#${w}`]?.tokens)).toEqual([10_100, 10_100]);
    expect(state.workerCost?.["claude#1"]?.tokens).toBe(0);
  });

  it("shows an estimate from the project's finished tickets, and learns nothing from a number the PM wasn't asked for", async () => {
    const repo = tempGitRepo();
    const byPrice = recipe({ pm: { on: true, countBy: "cost" } });
    const small = (tokens: number) => (req: StepRequest) => {
      req.onLine?.(edit("e", join(req.cwd, "notes.txt"), tokens));
      return ok(answer({ size: "small", filesChanged: [], estimateTokens: 20_000 }), { sessionId: "one" });
    };
    const first = run(new FakeAgent("claude").then(small(60_000)), repo);
    const one = await first.runner.start("T-1", byPrice, { pm: { size: null } });
    expect(first.events.find((e) => e.type === "pm.sized")).toMatchObject({ estimate: 78_750 });
    // One session and QA's check, twice with a fix round, whatever the recipe's phases say.
    expect(first.events.find((e) => e.type === "budget")).toMatchObject({ note: expect.stringContaining("2 to 4 steps") });
    expect(one.pm).toMatchObject({ tokens: 60_000, sizing: { estimateTokens: 78_750 } });
    expect(one.pm!.guess).toBeUndefined();
    const second = run(new FakeAgent("claude").then(small(1000)), repo);
    await second.runner.start("T-2", byPrice, { pm: { size: null } });
    expect(second.events.find((e) => e.type === "pm.sized")).toMatchObject({ estimate: 60_000 });
  });

  it("shows the ticket as being built while the session works, not as being sized", async () => {
    const repo = tempGitRepo();
    let stage = "";
    const claude = new FakeAgent("claude").then(async () => {
      stage = (await new RunStore(repo).list())[0]!.pm!.stage;
      return ok(answer({ size: "small", filesChanged: [] }), { sessionId: "one" });
    });
    await run(claude, repo).runner.start("T-1 · Nav", recipe(), { pm: { size: null } });
    expect(stage).toBe("work");
  });

  it("goes on in the same session with the same tools and answer format, so its cache holds", async () => {
    const claude = new FakeAgent("claude")
      .then(builds("notes.txt"))
      .then(ok(review([blocking("The button does nothing")]), { sessionId: "qa" }))
      .then(ok(answer({ summary: "Fixed the button." }), { sessionId: "one" }))
      .then(ok(review(), { sessionId: "qa" }));
    const state = await run(claude).runner.start("T-1 · Nav", recipe(), { pm: { size: null } });
    expect(state.status).toBe("done");
    const [first, , fix] = claude.calls;
    expect(fix!.sessionId).toBe("one");
    expect(fix!.prompt).toContain("The button does nothing");
    expect(fix!.prompt).not.toContain("<ticket>");
    expect({ schema: fix!.schema, tools: fix!.tools, access: fix!.access }).toEqual({ schema: first!.schema, tools: first!.tools, access: first!.access });
  });

  it("skips QA on a small ticket, unless its files are about logins, payments or the database, whatever the session says", async () => {
    const small = answer({ size: "small", filesChanged: [] });
    const plain = new FakeAgent("claude").then(ok(small, { sessionId: "one" }));
    expect((await run(plain).runner.start("T-1 · Typo", recipe(), { pm: { size: null } })).status).toBe("done");
    expect(plain.calls).toHaveLength(1);

    const login = new FakeAgent("claude")
      .then((req) => {
        writeFileSync(join(req.cwd, "login.ts"), "x\n");
        return ok(small, { sessionId: "one" });
      })
      .then(ok(review(), { sessionId: "qa" }));
    expect((await run(login).runner.start("T-2 · Typo", recipe(), { pm: { size: null } })).status).toBe("done");
    // Haiku is for everyday checks: this one goes to the model the others use.
    expect(login.calls[1]!.model).toBe("sonnet");
    expect(topicsInFiles(["src/auth/session.ts", "db/migrations/1.sql", "src/billing/invoice.ts", "a.css"], ["logins", "payments", "deleting data", "database changes"])).toEqual(["logins", "payments", "database changes"]);
    expect(topicsInFiles(["src/auth/session.ts"], [])).toEqual([]);
  });

  it("asks before it starts when something is missing, and goes on with your answer in the same session", async () => {
    const claude = new FakeAgent("claude")
      .then(ok(answer({ outcome: "ask", questions: ["Which page?"], filesChanged: [] }), { sessionId: "one" }))
      .then(ok(answer({ size: "small", filesChanged: [] }), { sessionId: "one" }));
    const { runner } = run(claude);
    const paused = await runner.start("T-1 · Nav", recipe(), { pm: { size: null } });
    expect(paused).toMatchObject({ status: "paused", reason: "Mia has a question before the team starts" });
    const done = await runner.resume(paused.id, { feedback: "The home page" });
    expect(done.status).toBe("done");
    expect(claude.calls[1]).toMatchObject({ sessionId: "one" });
    expect(claude.calls[1]!.prompt).toContain("The home page");
  });

  it("waits for your go-ahead on a big ticket, then builds it in the same session", async () => {
    const claude = new FakeAgent("claude")
      .then(ok(answer({ outcome: "big", size: "big", plan: "1. Everything", filesChanged: [], estimateTokens: 2_000_000 }), { sessionId: "one" }))
      .then(ok(answer({ size: "big" }), { sessionId: "one" }))
      .then(ok(review(), { sessionId: "qa" }));
    const { runner } = run(claude);
    const paused = await runner.start("T-1 · Shop", recipe(), { pm: { size: null } });
    expect(paused.pm!.ask).toMatchObject({ kind: "plan" });
    const done = await runner.resume(paused.id, { approve: true });
    expect(done.status).toBe("done");
    expect(claude.calls[1]!.prompt).toMatch(/approved your plan/);
    expect(claude.calls).toHaveLength(3);
  });

  it("asks you once more, and doesn't run in circles, when the session still says big after your go-ahead", async () => {
    const big = answer({ outcome: "big", size: "big", plan: "1. Everything", summary: "Too much for one go.", filesChanged: [] });
    const claude = new FakeAgent("claude").then(ok(big, { sessionId: "one" }), ok(big, { sessionId: "one" }));
    const { runner } = run(claude);
    const paused = await runner.start("T-1 · Shop", recipe(), { pm: { size: null } });
    const again = await runner.resume(paused.id, { approve: true });
    expect(again).toMatchObject({ status: "paused", pm: { ask: { kind: "stuck" } } });
    expect(claude.calls).toHaveLength(2);
  });

  it("tells the session when you make a big ticket smaller", async () => {
    const claude = new FakeAgent("claude")
      .then(ok(answer({ outcome: "big", size: "big", filesChanged: [] }), { sessionId: "one" }))
      .then(ok(answer({ size: "small", filesChanged: [] }), { sessionId: "one" }));
    const { runner } = run(claude);
    const paused = await runner.start("T-1 · Shop", recipe(), { pm: { size: null } });
    const done = await runner.resume(paused.id, { approve: true, size: "small" });
    expect(done.status).toBe("done");
    expect(claude.calls[1]!.prompt).toContain("The person set this ticket's size to small");
  });

  it("gives a fix round room when a small ticket used more than a small one's limit", async () => {
    const claude = new FakeAgent("claude")
      .then((req) => {
        req.onLine?.(edit("e1", join(req.cwd, "login.ts"), 600_000));
        writeFileSync(join(req.cwd, "login.ts"), "x\n");
        return ok(answer({ size: "small" }), { sessionId: "one" });
      })
      .then(ok(review([blocking("It fails")]), { sessionId: "qa" }))
      .then((req) => {
        req.onLine?.(edit("e2", join(req.cwd, "login.ts"), 1000));
        return ok(answer({ size: "small" }), { sessionId: "one" });
      })
      .then(ok(review(), { sessionId: "qa" }));
    const state = await run(claude).runner.start("T-1 · Nav", recipe({ pm: { on: true, limits: { small: 500_000, normal: 700_000 } } }), { pm: { size: null } });
    expect(state.status).toBe("done");
  });

  it("asks you when the session is stuck", async () => {
    const claude = new FakeAgent("claude").then(ok(answer({ outcome: "stuck", summary: "The API is down." }), { sessionId: "one" }));
    const state = await run(claude).runner.start("T-1 · Nav", recipe(), { pm: { size: null } });
    expect(state.pm!.ask).toMatchObject({ kind: "stuck" });
    expect(state.reason).toContain("The API is down.");
  });
});

describe("the chat with one session", () => {
  const ask = (repoDir: string, claude: FakeAgent, text: string, conversation: string | null, now: string, r = recipe()) =>
    chatTurn(text, { repoDir, recipe: r, adapters: { claude, codex: new FakeAgent("codex") }, conversation, now: () => new Date(now) });

  it("goes on with a follow-up question in the session that answered the last one, for as long as its cache lasts", async () => {
    const repo = tempGitRepo();
    const claude = new FakeAgent("claude").then(...["s1", "s1", "s2"].map((s) => ok(work({ summary: `From ${s}` }), { sessionId: s })));
    const first = await ask(repo, claude, "How does login work?", null, "2026-12-22T10:00:00Z");
    await ask(repo, claude, "And where is it tested?", first.conversation.id, "2026-12-22T10:30:00Z");
    await ask(repo, claude, "What about logout?", first.conversation.id, "2026-12-22T11:40:00Z");
    expect(claude.calls.map((c) => c.sessionId)).toEqual([undefined, "s1", undefined]);
    // The next question may take a while, so an answer keeps the hour.
    expect(claude.calls.every((c) => !c.short)).toBe(true);
    // The session has the conversation already; a new one gets it as text.
    expect(claude.calls.map((c) => c.prompt.includes("How does login work?"))).toEqual([true, false, true]);
    // And the rules, the memory and the format, so it only hears the new question.
    expect(claude.calls[1]!.prompt).toContain("And where is it tested?");
    expect(claude.calls[1]!.prompt.length).toBeLessThan(400);
  });

  it("has whoever the message went to do it, also when another member's job fits its words better", async () => {
    const repo = tempGitRepo();
    const claude = new FakeAgent("claude").then(ok(work(), { sessionId: "a" }), ok(work({ filesChanged: ["a.txt"] }), { sessionId: "b" }), ok(review(), { sessionId: "qa" }));
    const asked = await ask(repo, claude, "Where is the button style on the page?", null, "2026-12-22T10:00:00Z");
    const done = await ask(repo, claude, "@Ben fix the button style on the page", null, "2026-12-22T10:00:00Z");
    expect([asked.route!.name, asked.reply.name]).toEqual(["Mia", "Mia"]);
    expect([done.route!.name, done.reply.name]).toEqual(["Ben", "Ben"]);
  });

  it("starts each question on its own when it's off", async () => {
    const repo = tempGitRepo();
    const off = recipe({ saving: { on: true } });
    const claude = new FakeAgent("claude").then(...["s1", "s2"].map((s) => ok(work(), { sessionId: s })));
    const first = await ask(repo, claude, "How does login work?", null, "2026-12-22T10:00:00Z", off);
    await ask(repo, claude, "And where is it tested?", first.conversation.id, "2026-12-22T10:01:00Z", off);
    expect(claude.calls[1]!.sessionId).toBeUndefined();
  });

  it("starts over with the whole conversation when Claude Code no longer has the session", async () => {
    const repo = tempGitRepo();
    const claude = new FakeAgent("claude")
      .then(ok(work(), { sessionId: "s1" }))
      .then({ kind: "error", message: "No conversation found with session ID: s1" })
      .then(ok(work({ summary: "Here it is." }), { sessionId: "s2" }));
    const first = await ask(repo, claude, "How does login work?", null, "2026-12-22T10:00:00Z");
    const next = await ask(repo, claude, "And where is it tested?", first.conversation.id, "2026-12-22T10:01:00Z");
    expect(next.reply.text).toBe("Here it is.");
    expect(claude.calls[2]!.sessionId).toBeUndefined();
    expect(claude.calls[2]!.prompt).toContain("How does login work?");
  });

  it("gives a bigger piece of work to the one session too, instead of a plan, a build and their reviews", async () => {
    const repo = tempGitRepo();
    const claude = new FakeAgent("claude").then(builds("notes.txt")).then(ok(review(), { sessionId: "qa" }));
    const res = await ask(repo, claude, "Build a new feature: a dashboard with charts", null, "2026-12-22T10:00:00Z");
    expect(res.route!.kind).toBe("big");
    expect(res.state!.status).toBe("done");
    expect(claude.calls).toHaveLength(2);
    expect(res.reply.text).toContain("The form works.");
  });

  it("has a small change checked from the change alone, and leaves the whole test suite to the app", async () => {
    const repo = tempGitRepo();
    const r = recipe({ test: "node --version" });
    const claude = new FakeAgent("claude").then(ok(work({ filesChanged: ["a.txt"] }), { sessionId: "c" })).then(ok(review(), { sessionId: "qa" }));
    const res = await ask(repo, claude, "Fix the typo on the signup page", null, "2026-12-22T10:00:00Z", r);
    expect(res.state!.status).toBe("done");
    expect(claude.calls[0]!.prompt).toContain("The app runs `node --version` when you finish");
  });
});

describe("a commit message with no AI", () => {
  it("takes the task as its subject and every build's report as its body, without plans, reviews or AI credits", () => {
    const history = [
      { phase: "plan", role: "author", summary: "Read the form." },
      { phase: "build", role: "author", summary: "The form trims names." },
      { phase: "build", role: "review", summary: "Looks wrong." },
      { phase: "build", role: "fix", summary: "The form saves again.\nCo-Authored-By: Claude <x@y.z>" },
      { phase: "build", role: "review", summary: "Fine." },
      { phase: "build", role: "fix", summary: "The form saves again.\nCo-Authored-By: Claude <x@y.z>" },
    ];
    expect(commitFromReport("Fix the form", history)).toBe("Fix the form\n\nThe form trims names.\n\nThe form saves again.");
    expect(commitFromReport("Fix the form", history, "The form trims names and saves.")).toBe("Fix the form\n\nThe form trims names and saves.");
    expect(commitFromReport("Fix the form", [])).toBe("Fix the form");
  });

  /** Keeps a ticket whose first build QA sent back, and gives the commit's body. */
  async function keptBody(first: Record<string, unknown>, fix: Record<string, unknown>) {
    const office = await officeOn(tempGitRepo(), (call, req, nth) => {
      if (call === "review") return ok(review(nth === 1 ? [blocking("The label is missing")] : []), { sessionId: "qa" });
      writeFileSync(join(req.cwd, "work.txt"), `build ${nth}\n`);
      return ok(answer({ filesChanged: ["work.txt"], ...(nth === 1 ? first : fix) }), { sessionId: "one" });
    }, (r) => Object.assign(r, recipe()));
    try {
      await office.engine.createTicket(office.id, ticketForm);
      await office.engine.settle(office.id);
      expect(office.calls).toEqual(["build", "review", "build", "review"]);
      await office.engine.approveTicket(office.id, "T-1", {});
      expect((await office.ticket()).status).toBe("shipped");
      return office.git("log", "-1", "--format=%b", "HEAD^2");
    } finally {
      await office.app.close();
    }
  }

  it("describes the whole ticket after a fix round, not only the fix", async () => {
    const whole = "Redesign the page around one form, with a label on every field.";
    expect(await keptBody({ summary: "Redesigned the page. Changes are uncommitted.", commit: "Redesign the page around one form." }, { summary: "Added the label.", commit: whole })).toBe(whole);
  });

  it("puts the build and the fix together when the session gives no commit text", async () => {
    expect(await keptBody({ summary: "Redesigned the page." }, { summary: "Added the label." })).toBe("Redesigned the page.\n\nAdded the label.");
  });

  it("tells a new session what the ticket did so far when the first one is gone", async () => {
    const claude = new FakeAgent("claude")
      .then((req) => {
        writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
        return ok(answer({ commit: "Redesign the page." }), { sessionId: "one" });
      })
      .then(ok(review([blocking("No label")])), { kind: "error", message: "No conversation found with session ID: one" })
      .then(builds("notes.txt"), ok(review()));
    const state = await run(claude).runner.start("T-1", recipe(), { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(claude.calls.at(-2)!.prompt).toMatch(/Redesign the page\.[\s\S]*No label/);
    // An answer with no commit text leaves the last one standing.
    expect(state.pm!.commit).toBe("Redesign the page.");
  });
});
