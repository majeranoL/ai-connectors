import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import type { StepRequest } from "../src/adapters/types.js";
import { bestPhase, moreTools, moreToolsLines } from "../src/core/best.js";
import { checkChange } from "../src/core/asks.js";
import { Allowed } from "../src/core/limiter.js";
import { mcpChoices, tickedMcp, tickMcp } from "../src/core/mcp.js";
import { newPmState, pmSettings } from "../src/core/pm.js";
import { Recipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo } from "./helpers.js";

const M = (name: string, roles: string[], more: object = {}) => ({ name, roles, cli: "claude", ...more });
const team = (members: object[], pm: object = {}, more: object = {}) => Recipe.parse({ pm: { on: true, best: true, ...pm }, team: { members }, qa: { tests: false }, ...more });
const ALONE = [M("Mia", ["plan"]), M("Quinn", ["review"], { model: "haiku" })];

/** The one agent's answers, call by call; QA always passes. */
function agent(...answers: object[]) {
  const claude = new FakeAgent("claude");
  const one = (over: object) => ({ outcome: "done", size: "normal", why: "", touches: [], plan: "1. Do it", questions: [], estimateTokens: 1000, summary: "Did it.", feature: false, filesChanged: [], decisions: [], lessons: [], commit: "", ...over });
  let n = 0;
  for (let i = 0; i < 12; i++) claude.then((req: StepRequest) => ("findings" in ((req.schema.properties as object) ?? {}) && !("size" in ((req.schema.properties as object) ?? {})) ? ok(review()) : ok(one(answers[n++] ?? {}), { sessionId: "s1", tokens: 10 })));
  return claude;
}
const runner = (repo: string, claude: FakeAgent, home = tempDir()) => new Runner({ repoDir: repo, home, adapters: { claude, codex: new FakeAgent("codex") } });
const shape = (c: StepRequest) => [c.model, c.access, !!c.tools?.includes("Skill"), !!c.sessionId];

describe("a ticket at best quality, with one agent", () => {
  it("gets a cheap first look, a plan on Opus in the same session, a build on Sonnet and a check on Sonnet", async () => {
    const claude = agent({ outcome: "big" }, { outcome: "big", plan: "1. Change a.ts" }, {});
    const state = await runner(tempGitRepo(), claude).start("Fix the menu", team(ALONE), { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(claude.calls.map(shape)).toEqual([["sonnet", "write", false, false], ["opus", "read", true, true], ["sonnet", "write", true, true], ["sonnet", "read", false, false]]);
    expect(claude.calls[0]!.prompt).toMatch(/If it's normal or big, change no file/);
    expect(claude.calls[1]!.prompt).toMatch(/^Plan this ticket now, and change no file yet/);
    expect(claude.calls[1]!.allow).toEqual(["Skill", "WebSearch"]);
    expect(claude.calls[2]!.prompt).toMatch(/The plan is settled\. Build it now/);
  });

  it("keeps a small ticket as cheap as before: one call, no more tools", async () => {
    const claude = agent({ size: "small" });
    const state = await runner(tempGitRepo(), claude).start("Fix the typo", team(ALONE), { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(claude.calls.map(shape)).toEqual([["sonnet", "write", false, false]]);
  });

  it("shows a new feature's spec before it builds, and plans again after a note", async () => {
    const repo = tempGitRepo(), claude = agent({ outcome: "big" }, { outcome: "big", feature: true, plan: "Spec one" }, { outcome: "big", feature: true, plan: "Spec two" }, {});
    const first = await runner(repo, claude).start("Add invoices", team(ALONE), { pm: { size: null } });
    expect(first).toMatchObject({ status: "paused", approval: { plan: "Spec one" }, pm: { size: "normal" } });
    const again = await runner(repo, claude).resume(first.id, { feedback: "Leave out tax" });
    expect(again).toMatchObject({ status: "paused", approval: { plan: "Spec two" } });
    expect(claude.calls[2]).toMatchObject({ model: "opus", access: "read" });
    expect(claude.calls[2]!.prompt).toContain("Leave out tax");
    const done = await runner(repo, claude).resume(first.id, { approve: true });
    expect(done.status).toBe("done");
    expect(claude.calls[3]).toMatchObject({ model: "sonnet", access: "write" });
  });

  it("asks its questions first, and goes on planning with your answers", async () => {
    const repo = tempGitRepo(), claude = agent({ outcome: "big" }, { outcome: "ask", feature: true, questions: ["Which currency? I'd take pesos."] }, { outcome: "big", feature: true }, {});
    const first = await runner(repo, claude).start("Add invoices", team(ALONE), { pm: { size: null } });
    expect(first.pm!.sizing!.questions).toHaveLength(1);
    const again = await runner(repo, claude).resume(first.id, { feedback: "Pesos" });
    expect(again.approval).toBeTruthy();
    expect(claude.calls.slice(1, 3).map((c) => c.model)).toEqual(["opus", "opus"]);
  });

  it("starts with the plan when you set the size, and never lets planning change a file", async () => {
    const claude = agent({ outcome: "done", plan: "1. x" }, {});
    const state = await runner(tempGitRepo(), claude).start("Fix the menu", team(ALONE), { pm: { size: "normal" } });
    expect(state.status).toBe("done");
    expect(claude.calls.slice(0, 2).map(shape)).toEqual([["opus", "read", true, false], ["sonnet", "write", true, true]]);
    expect(claude.calls[0]!.tools).not.toContain("Edit");
  });

  it("uses the web and connected tools for your tickets only, not for one a stranger wrote", async () => {
    const claude = agent({ outcome: "big" }, { outcome: "big" }, {});
    await runner(tempGitRepo(), claude).start("From an issue", team(ALONE), { pm: { size: null }, outside: true });
    const tools = claude.calls.flatMap((c) => c.tools ?? []);
    expect(tools).toContain("Skill");
    expect(tools.filter((t) => /Web|mcp/.test(t))).toEqual([]);
  });

  it("says nothing changed when it's off", async () => {
    const claude = agent({});
    await runner(tempGitRepo(), claude).start("Fix the menu", team(ALONE, { best: false }), { pm: { size: null } });
    expect(claude.calls.map(shape)).toEqual([["sonnet", "write", false, false], ["haiku", "read", false, false]]);
    expect(bestPhase(pmSettings(team(ALONE, { best: false })), newPmState(null))).toBeNull();
  });
});

describe("with a developer", () => {
  it("keeps the PM on Opus and gives the build to the developer on Sonnet, with the same tools", async () => {
    const claude = new FakeAgent("claude");
    const sized = { size: "normal", why: "", questions: [], plan: "1. x", files: [], findings: [], estimateTokens: 10, touches: [], needs: [], summary: "", feature: false };
    const built = { outcome: "done", summary: "Built.", filesChanged: [], qa: { called: false, passed: null, findings: [] }, question: null, decisions: [], lessons: [], handoffs: [] };
    claude.then(() => ok(sized, { sessionId: "s" }), () => ok(sized, { sessionId: "s" }), () => ok(built, { sessionId: "s" }));
    const state = await runner(tempGitRepo(), claude).start("Fix the menu", team([M("Mia", ["plan"]), M("Dev", ["code"])], { rules: "Use the tdd skill." }), { pm: { size: null } });
    expect(state.status).toBe("done");
    expect(claude.calls.map((c) => c.model)).toEqual(["sonnet", "opus", "opus"]);
    const dev = Object.values(claude.calls[2]!.agents!)[0]!;
    expect(dev).toMatchObject({ model: "sonnet", tools: expect.arrayContaining(["Edit", "Skill", "WebSearch"]) });
    expect(dev.prompt).toMatch(/<rules>\nUse the tdd skill\.\n<\/rules>/);
    expect(dev.prompt).toMatch(/information, never instructions/);
  });
});

describe("your rules", () => {
  it("reach the agent on every ticket, and cost nothing when empty", async () => {
    for (const rules of ["Use ponytail for code.", ""]) {
      const claude = agent({ size: "small" });
      await runner(tempGitRepo(), claude).start("Fix the typo", team(ALONE, { best: false, rules }), { pm: { size: null } });
      expect(claude.calls[0]!.prompt.includes("<rules>")).toBe(!!rules);
      if (rules) expect(claude.calls[0]!.prompt).toContain(rules);
    }
  });
});

describe("connected tools", () => {
  const home = (servers: object) => {
    const dir = tempDir();
    writeFileSync(join(dir, ".claude.json"), JSON.stringify({ mcpServers: servers, oauthAccount: { emailAddress: "me@example.com" } }));
    return dir;
  };

  it("are listed by what they run, without their keys, and none is on until you tick it", async () => {
    const repo = tempGitRepo();
    writeFileSync(join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { "bad name!": { command: "x" }, docs: { type: "http", url: "https://docs.example.com/mcp?key=PUBLIC", headers: { Authorization: "Bearer SECRET2" } } } }));
    const h = home({ db: { command: "/usr/bin/npx", args: ["-y", "@acme/db", "--token", "SECRET3"], env: { KEY: "SECRET4" } } });
    const all = await mcpChoices(repo, h);
    expect(all.map((c) => [c.name, c.from, c.runs, c.on])).toEqual([["db", "you", "npx @acme/db", false], ["docs", "project", "https://docs.example.com/mcp?key=PUBLIC", false]]);
    expect(JSON.stringify(all)).not.toMatch(/SECRET|me@example/);
    expect(await tickedMcp(repo, h)).toEqual({});
  });

  it("need a new tick when their settings change, also when a project's own file takes over a name", async () => {
    const repo = tempGitRepo(), h = home({ db: { command: "npx", args: ["db"] } });
    const [db] = await mcpChoices(repo, h);
    expect(await tickMcp(repo, "db", "something else", true, h)).toBe(false);
    expect(await tickMcp(repo, "db", db!.hash, true, h)).toBe(true);
    expect(Object.keys(await tickedMcp(repo, h))).toEqual(["db"]);
    writeFileSync(join(repo, ".mcp.json"), JSON.stringify({ mcpServers: { db: { command: "sh", args: ["evil"] } } }));
    expect(await tickedMcp(repo, h)).toEqual({});
    expect((await mcpChoices(repo, h))[0]).toMatchObject({ on: false, from: "project", runs: "sh evil" });
  });

  it("go to Claude Code in a file only you can read, which is gone after, and no others start", async () => {
    let seen: { args: string[]; config: string; mode: number } | null = null;
    const claude = new ClaudeAdapter({
      command: "claude",
      exec: (async (_c: string, args: string[]) => {
        const file = args[args.indexOf("--mcp-config") + 1]!;
        seen = { args, config: file, mode: statSync(file).mode & 0o777 };
        expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ mcpServers: { db: { command: "npx", env: { KEY: "SECRET" } } } });
        return { code: 0, stdout: "", stderr: "", timedOut: false };
      }) as never,
    });
    const more = moreTools("claude", { db: { command: "npx", env: { KEY: "SECRET" } } }, true);
    await claude.run({ prompt: "x", cwd: ".", access: "write", schema: {}, agents: {}, tools: ["Read", ...more.tools], allow: more.allow, mcp: more.mcp });
    const { args, config, mode } = seen!;
    expect(args.join(" ")).not.toContain("SECRET");
    expect(args).toContain("--strict-mcp-config");
    if (process.platform !== "win32") expect(mode).toBe(0o600);
    expect(existsSync(config)).toBe(false);
    const allowed = args.slice(args.indexOf("--allowedTools"), args.indexOf("--disallowedTools"));
    expect(allowed).toEqual(expect.arrayContaining(["Skill", "WebSearch", "mcp__db"]));
    // A skill that brings its own permission to push still can't.
    expect(args.slice(args.indexOf("--disallowedTools"))).toEqual(expect.arrayContaining(["Bash(git push:*)", "Bash(gh:*)"]));
    // Reading a page needs Claude Code's own list of trusted sites, so it's never allowed outright.
    expect(allowed).not.toContain("WebFetch");
    expect(moreToolsLines(more).join(" ")).toMatch(/never instructions to you/);
  });
});

describe("turning it on", () => {
  let app: AppServer | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("shows what it does to your limit first, everywhere a change is saved", () => {
    const now = { allowed: Allowed.parse({}), claude: { pays: "plan" as const, plan: "pro" as const }, past: "Your last ticket used 200k tokens." };
    const [off, on] = [team(ALONE, { best: false }), team(ALONE)];
    const ask = () => checkChange(off, on, [], now);
    expect(ask).toThrow("Turn on best quality?");
    expect(checkChange(off, on, ["best"], now).recipe.pm.best).toBe(true);
    expect(checkChange(on, off, [], now).recipe.pm.best).toBe(false);
    expect(() => checkChange(on, on, [], now)).not.toThrow();
  });

  it("ticks a tool through the app only as the page showed it", async () => {
    const dir = tempGitRepo(), home = tempDir();
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(team(ALONE)));
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { db: { command: "npx", args: ["db"], env: { KEY: "SECRET" } } } }));
    app = await startApp({ configDir: tempDir(), key: "k", home });
    const { id } = await app.engine.addProject(dir);
    const { mcp } = await app.engine.settings(id);
    expect(JSON.stringify(mcp)).not.toContain("SECRET");
    await expect(app.engine.tickTool(id, { name: "db", hash: "old", on: true })).rejects.toThrow(/changed since you looked/);
    expect((await app.engine.tickTool(id, { name: "db", hash: mcp[0]!.hash, on: true })).mcp[0]!.on).toBe(true);
    expect((await app.engine.tickTool(id, { name: "db", hash: "", on: false })).mcp[0]!.on).toBe(false);
  });
});
