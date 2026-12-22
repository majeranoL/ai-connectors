import { afterEach, describe, expect, it } from "vitest";
import { withSignInHint } from "../src/adapters/claude.js";
import { initCommand } from "../src/cli/commands.js";
import { defaultRecipe } from "../src/core/recipe.js";
import { AppEngine } from "../src/desktop/engine.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, tempDir, tempGitRepo } from "./helpers.js";

type Json = Record<string, any>;
const tool = (name: string, ok: boolean): Json => ({ name, label: name, ok, required: false, optional: null, version: "1", install: [], after: "", link: "", why: "", problem: null });
const tools = (claude: boolean, codex: boolean, git = true): Json => ({ ok: claude || codex, platform: "linux", alone: claude === codex ? null : claude ? "claude" : "codex", tools: [{ ...tool("claude", claude), required: !claude }, tool("codex", codex), tool("git", git)] });
const project = (more: Json = {}): Json => ({ id: "shop", name: "Shop", path: "/shop", exists: true, setUp: true, noAgents: false, noHistory: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null, ...more });

async function app(server: Json) {
  const s: Json = { tools: tools(true, false), projects: [], chat: { conversations: [], current: null, pending: null, members: [] }, runs: [], push: { blocked: "no" }, stored: {}, ...server };
  const w = await appWindow((method, path, body) => {
    if (path.startsWith("/api/tools")) return s.tools;
    if (path === "/api/projects") return s.projects;
    if (path.endsWith("/api/runs")) return s.runs;
    const rest = path.replace(/^\/api\/projects\/[a-z]+\//, "");
    if (rest === "settings") return { recipe: defaultRecipe(), plans: {}, keys: [], roles: [], skills: [], offices: [{ id: "deepseek", label: "DeepSeek", keyReady: false }], brain: { dir: "", vault: "" } };
    if (rest === "keep") { s.runs = []; return { target: "main" }; }
    if (rest === "changes?run=r1") return { files: [], diff: "", qa: null, warnings: [], target: "main" };
    if (rest === "push") return s.push;
    if (rest.startsWith("chat")) return s.chat;
    return s.answer?.(method, path, body) ?? {};
  }, { stored: { "aic.firstrun": "", ...s.stored } });
  return { ...w, server: s };
}

describe("the first start", () => {
  it("is one screen when an AI is here, and the install steps only when none is", async () => {
    const ready = await app({});
    expect([ready.$("firstrun").hidden, ready.$("none").hidden]).toEqual([true, false]);
    expect(ready.$("st-toolsmsg").textContent).toContain("Claude Code is here");
    const bare = await app({ tools: tools(false, false) });
    expect([bare.$("firstrun").hidden, bare.$("none").hidden]).toEqual([false, true]);
  });

  it("says when Git is missing, with the way to get it", async () => {
    const w = await app({ tools: tools(true, false, false) });
    expect(w.$("st-toolsmsg").textContent).toContain("Git isn't");
    expect(w.$("st-toolsbtn").hidden).toBe(false);
  });

  it("picks the AI you have, and holds back the choices that can't run", async () => {
    const w = await app({ projects: [project({ noAgents: true })] });
    const html = w.$("gAI").innerHTML as string;
    expect(html).toMatch(/data-ai="claude" aria-pressed="true">/);
    expect(html).toMatch(/data-ai="codex" aria-pressed="false" disabled title="Codex isn't on this computer"|disabled title="Codex isn&#39;t on this computer"/);
    expect(html).toMatch(/data-ai="deepseek" aria-pressed="false">/);
    expect(w.$("gTeamStep").hidden).toBe(false);
  });

  it("asks you to set the project up instead of sending, and keeps the message", async () => {
    const w = await app({ projects: [project({ setUp: false })] });
    w.$("message").value = "Add a page";
    await w.fire("composer", "submit");
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
    expect(w.$("chatmsg").textContent).toContain("Set it up");
    expect(w.$("message").value).toBe("Add a page");
  });
});

describe("what the chat says", () => {
  const turn = (more: Json): Json => ({ from: "ai", text: "x", agent: "claude", name: "Echo", kind: "change", ...more });
  it("doesn't say a member changed something when it only planned, paused or failed", async () => {
    const turns = [turn({ status: "paused", waits: "plan" }), turn({ status: "paused" }), turn({ status: "failed" }), turn({ status: "done" })];
    const w = await app({ projects: [project()], chat: { conversations: [], current: { id: "c", turns }, pending: null, members: [] } });
    const said = [...(w.$("messages").innerHTML as string).matchAll(/<\/span> ([^<]*)<\/div>/g)].map((m) => m[1]);
    expect(said).toEqual(["wrote the plan", "paused", "couldn't finish", "changed it"]);
  });

  it("puts a sign-in problem in plain words", () => {
    for (const said of ["Invalid API key · Please run /login", "OAuth token has expired. Please obtain a new token"]) expect(withSignInHint(said)).toMatch(/^Claude Code isn't signed in on this computer\./);
  });
});

describe("keeping the changes", () => {
  const done = { id: "r1", status: "done", branch: "ai-connectors/r1", changes: null };
  it("opens the push card after Keep only when a push could go", async () => {
    for (const [push, open] of [[{ blocked: "This project isn't on GitHub yet." }, false], [{ blocked: null, remote: { name: "origin", url: "u" }, upstream: "origin/main", branch: "main", ahead: 1, commits: [], head: "abc" }, true]] as const) {
      const w = await app({ projects: [project()], runs: [done], push });
      w.$("pushcard").hidden = true; w.$("plans").hidden = true;
      await w.press("review", { "data-run": "r1", id: "keepchanges" });
      expect(w.$("pushcard").hidden).toBe(!open);
    }
  });
});

describe("a folder with no git history", () => {
  let engine: AppEngine | undefined;
  afterEach(async () => { await engine?.stopAll(); });
  it("is named as one, until it has a commit", async () => {
    const plain = tempDir(), repo = tempGitRepo();
    await initCommand(plain, { classic: true }, () => {});
    await initCommand(repo, { classic: true }, () => {});
    engine = new AppEngine({ configDir: tempDir(), adapters: () => ({ claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }) });
    await engine.addProject(plain); await engine.addProject(repo);
    expect((await engine.projects()).map((p) => p.noHistory)).toEqual([true, false]);
  });

  it("says that approving changes your files directly", async () => {
    const run = { id: "r1", status: "paused", approval: { plan: "1. Add it" } };
    const w = await app({ projects: [project({ noHistory: true })], runs: [run] });
    expect(w.$("nohistory").hidden).toBe(false);
    expect(w.$("review").innerHTML).toContain("Approving changes your files directly.");
    const usual = await app({ projects: [project()], runs: [run] });
    expect(usual.$("nohistory").hidden).toBe(true);
    expect(usual.$("review").innerHTML).not.toContain("directly");
  });
});
