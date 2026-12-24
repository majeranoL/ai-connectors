import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CodexAdapter } from "../src/adapters/codex.js";
import type { StepRequest } from "../src/adapters/types.js";
import { moveRun, otherAi } from "../src/core/officeai.js";
import { crewOf, SessionWatch, type WatchEvent } from "../src/core/pm.js";
import { loadRecipe, Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { worksAsOne } from "../src/core/onesession.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, ticketForm } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.engine.stopAll(500);
  await app?.close();
  app = undefined;
});

const M = (name: string, roles: string[], cli = "codex", more: object = {}) => ({ name, roles, cli, ...more });
const team = (members: object[], pm: object = {}, more: object = {}) => Recipe.parse({ pm: { on: true, ...pm }, team: { members }, qa: { tests: false }, ...more });
const ALONE = [M("Mia", ["plan"]), M("Quinn", ["review"])];
const report = (over: object = {}) => ({ outcome: "done", size: "normal", why: "", touches: [], plan: "1. Do it", questions: [], estimateTokens: 10, summary: "Did it.", feature: false, filesChanged: [], decisions: [], lessons: [], commit: "", ...over });
const isQa = (req: StepRequest) => !("size" in ((req.schema.properties as object) ?? {})) && "findings" in ((req.schema.properties as object) ?? {});
/** Answers one-agent tickets, in any number of calls; QA passes. */
const scripted = (name: string, ...answers: object[]) => {
  const a = new FakeAgent(name);
  let n = 0;
  for (let i = 0; i < 12; i++) a.then((req: StepRequest) => (isQa(req) ? ok(review()) : ok(report(answers[n++]), { sessionId: `${name}-1`, tokens: 100 })));
  return a;
};

describe("a Codex project manager", () => {
  it("does a ticket alone in one session on Astra, and QA checks read-only in its own", async () => {
    const codex = scripted("codex");
    const r = team(ALONE);
    expect(worksAsOne(r, crewOf(r)!)).toBe(true);
    const state = await new Runner({ repoDir: tempGitRepo(), adapters: { claude: new FakeAgent("claude"), codex } }).start("Fix the menu", r, { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(codex.calls.map((c) => [c.model ?? null, c.access, c.sessionId ?? null])).toEqual([["astra", "write", null], [codex.calls[1]!.model ?? null, "read", null]]);
    expect(codex.calls[0]!.agents).toEqual({});
  });

  it("plans on Sol and builds on Astra at best quality, with web search, but none for a stranger's ticket", async () => {
    for (const outside of [false, true]) {
      const codex = scripted("codex", { outcome: "big" }, { outcome: "big" }, {});
      const repo = tempGitRepo(), run = () => new Runner({ repoDir: repo, adapters: { claude: new FakeAgent("claude"), codex } });
      const state = await run().start("Fix the menu", team(ALONE, { best: true }), { pm: { size: null }, ...(outside ? { outside } : {}) });
      if (outside) await run().resume(state.id, { approve: true });
      expect(codex.calls.slice(0, 3).map((c) => [c.model, c.access, c.web ?? null])).toEqual(outside ? [["astra", "read", false], ["sol", "read", false], ["astra", "write", false]] : [["astra", "write", null], ["sol", "read", true], ["astra", "write", true]]);
    }
  });

  it("calls its developers as Codex subagents, with their words in the prompt too", async () => {
    const codex = new FakeAgent("codex");
    const sized = { size: "normal", why: "", questions: [], plan: "1. x", files: [], findings: [], estimateTokens: 10, touches: [], needs: [], summary: "", feature: false };
    codex.then(() => ok(sized, { sessionId: "s" }), (req) => {
      req.onLine?.(JSON.stringify({ type: "item.completed", item: { type: "collab_tool_call", tool: "spawn_agent", status: "completed", prompt: "dev-dev: change a.ts", receiver_thread_ids: ["t1"] } }));
      return ok({ outcome: "done", summary: "Built.", filesChanged: [], qa: { called: false, passed: null, findings: [] }, question: null, decisions: [], lessons: [], handoffs: [] }, { sessionId: "s", tokens: 50 });
    });
    const state = await new Runner({ repoDir: tempGitRepo(), adapters: { claude: new FakeAgent("claude"), codex } }).start("Fix the menu", team([M("Mia", ["plan"]), M("Dev", ["code"], "codex", { about: "Knows the menu." })]), { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(codex.calls[1]!.agents).toMatchObject({ "dev-dev": { model: "astra", prompt: expect.stringContaining("Knows the menu.") } });
    expect(codex.calls[1]!.prompt).toMatch(/dev \(dev-dev\) as subagents: spawn one/);
    expect(codex.calls[1]!.prompt).toMatch(/<dev-dev>\nYou are Dev,[\s\S]*Knows the menu\.[\s\S]*<\/dev-dev>/);
    expect(state.pm!.calls).toEqual([{ name: "Dev", job: "dev", task: "change a.ts", ok: true, tokens: 0 }]);
  });
});

describe("the Codex program", () => {
  const args = async (req: Partial<StepRequest>) => {
    let seen: string[] = [], files: Record<string, string> = {};
    const codex = new CodexAdapter({
      sessionsDir: tempDir(),
      exec: (async (_c: string, a: string[]) => {
        seen = a;
        for (const x of a) { const m = /^agents\.([\w-]+)\.config_file=(.*)$/.exec(x); if (m) files[m[1]!] = readFileSync(JSON.parse(m[2]!), "utf8"); }
        return { code: 0, stdout: "", stderr: "", timedOut: false };
      }) as never,
    });
    await codex.run({ prompt: "x", cwd: ".", access: "write", schema: {}, ...req });
    return { seen, files };
  };

  it("gets each subagent as an agent of its own settings, outside the project", async () => {
    const { seen, files } = await args({ agents: { "dev-dev": { description: 'Dev, "the builder"', prompt: 'Say "hi".\nThen stop.', tools: [], model: "astra:high" } } });
    expect(seen).toContain("agents.max_concurrent_threads_per_session=1");
    expect(seen).toContain('agents.dev-dev.description="Dev, \\"the builder\\""');
    expect(files["dev-dev"]).toMatch(/^developer_instructions = "Say \\"hi\\"\.\\nThen stop\."\nmodel = "[^"]*astra[^"]*"\nmodel_reasoning_effort = "high"\n$/);
  });

  it("starts no subagents for a PM who works alone, and searches the web only when told", async () => {
    expect((await args({ agents: {} })).seen).toContain("agents.enabled=false");
    expect((await args({ web: true })).seen).toContain('web_search="live"');
    expect((await args({ web: false })).seen).toContain('web_search="disabled"');
    expect((await args({})).seen.join(" ")).not.toMatch(/web_search|agents\./);
  });

  it("says which files change and which workers start and finish", () => {
    const seen: WatchEvent[] = [];
    const w = new SessionWatch((e) => seen.push(e), "tokens", ["dev-dev", "dev-rex"]);
    const item = (i: object) => w.feed(JSON.stringify({ type: "item.completed", item: i }));
    item({ type: "file_change", changes: [{ path: "a.ts", kind: "update" }], status: "completed" });
    item({ type: "collab_tool_call", tool: "spawn_agent", status: "completed", prompt: "dev-rex: tests", receiver_thread_ids: ["t1"] });
    item({ type: "collab_tool_call", tool: "spawn_agent", status: "failed", prompt: "dev-dev", receiver_thread_ids: [] });
    item({ type: "file_change", changes: [{ path: "b.ts" }] });
    item({ type: "collab_tool_call", tool: "wait", status: "completed", receiver_thread_ids: ["t1"], agents_states: { t1: { status: "errored", message: "No." } } });
    expect(seen).toMatchObject([{ kind: "edited", files: ["a.ts"] }, { kind: "assigned", subagent: "dev-rex", job: "tests" }, { kind: "reported", subagent: "dev-rex", ok: false, text: "No." }]);
  });
});

describe("moving an office at a usage limit", () => {
  it("knows the other AI, and none for a provider", () => {
    expect([otherAi("claude"), otherAi("codex"), otherAi("ds-pro")]).toEqual(["codex", "claude", null]);
  });

  it("carries the ticket's plan, work and next step over to new sessions", async () => {
    const claude = scripted("claude", {});
    const state = await new Runner({ repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") } }).start("Fix the menu", team([M("Mia", ["plan"], "claude", { model: "opus" })]), { pm: { size: null } });
    Object.assign(state.pm!, { nextPrompt: "Fix the test.", commit: "Adds the menu." });
    state.exhausted = ["claude"];
    moveRun(state, "codex");
    expect(state.recipe.team!.members[0]).toMatchObject({ cli: "codex", model: "sol" });
    expect(state).toMatchObject({ sessions: {}, exhausted: [], resumeAt: null });
    expect(state.pm!.note).toMatch(/usage limit[\s\S]*1\. Do it[\s\S]*Adds the menu\.[\s\S]*Fix the test\./);
  });

  it("happens only when you press it, after you see who moves, and the ticket goes on there", async () => {
    const dir = tempGitRepo();
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(team([M("Mia", ["plan"], "claude"), M("Quinn", ["review"], "claude")])));
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const claude = new FakeAgent("claude").then(() => ({ kind: "limit", message: "You've hit your limit", limits: { at: new Date().toISOString(), windows: [{ name: "five_hour", usedPercent: 100, resetsAt: at, windowMinutes: 300 }] } }) as never);
    const codex = scripted("codex", { summary: "Built on Codex." });
    app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude, codex }) });
    const { engine } = app;
    const { id } = await engine.addProject(dir);
    await engine.createTicket(id, { ...ticketForm, title: "Fix the menu" });
    await engine.settle(id);
    const look = async () => (await engine.tickets(id)).tickets[0]!;
    expect(await look()).toMatchObject({ status: "in-progress", moveTo: "Codex" });
    await expect(engine.moveTicket(id, "T-1")).rejects.toMatchObject({ ask: { id: "move:dev:Codex", points: [expect.stringContaining("Quinn")] } });
    expect((await loadRecipe(dir)).team!.members.map((m) => m.cli)).toEqual(["claude", "claude"]);
    expect(codex.calls).toHaveLength(0);
    await engine.moveTicket(id, "T-1", ["move:dev:Codex"]);
    await engine.settle(id);
    expect((await loadRecipe(dir)).team!.members.map((m) => m.cli)).toEqual(["codex", "codex"]);
    expect(await look()).toMatchObject({ status: "needs-approval", moveTo: null });
    expect(codex.calls[0]!.prompt).toMatch(/Another AI worked on this ticket[\s\S]*Fix the menu/);
    expect(codex.calls[0]!.sessionId).toBeUndefined();
    await expect(engine.moveTicket(id, "T-1")).rejects.toThrow(/isn't waiting for a usage limit/);
  }, 30_000);
});
