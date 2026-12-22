import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { partOwner, topicsInFiles, worksAsOne } from "../src/core/onesession.js";
import { crewOf } from "../src/core/pm.js";
import { parseRecipe, Recipe, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import type { RunEvent } from "../src/core/store.js";
import { FakeAgent, ok, review, blocking, tempGitRepo } from "./helpers.js";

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

  it("asks you when the session is stuck", async () => {
    const claude = new FakeAgent("claude").then(ok(answer({ outcome: "stuck", summary: "The API is down." }), { sessionId: "one" }));
    const state = await run(claude).runner.start("T-1 · Nav", recipe(), { pm: { size: null } });
    expect(state.pm!.ask).toMatchObject({ kind: "stuck" });
    expect(state.reason).toContain("The API is down.");
  });
});
