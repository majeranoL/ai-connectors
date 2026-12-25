import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import { AboutYou } from "../src/core/aboutyou.js";
import { compare, practiceCopy, PracticeStore, type Round, startOf, tooOld } from "../src/core/practice.js";
import { newBrake } from "../src/core/brake.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, ok, planAt, review, tempDir, tempGitRepo } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const gitIn = (dir: string) => (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();

/** A project where every script, hook, filter and setting leaves a mark when anything runs it. */
function trapped() {
  const dir = tempGitRepo(), marks = tempDir(), git = gitIn(dir);
  // Double quotes: npm runs a script with cmd on Windows, which doesn't know single ones.
  const mark = (name: string) => `echo x > "${marks.replace(/\\/g, "/")}/${name}"`;
  const put = (path: string, text: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put("package.json", JSON.stringify({ name: "hoa", scripts: Object.fromEntries(["preinstall", "install", "postinstall", "prepare", "test", "start", "build", "dev"].map((s) => [s, mark(`script-${s}`)])) }));
  put("prisma/schema.prisma", "datasource db { provider = \"postgresql\" }\n");
  put("prisma/seed.js", `require('fs').writeFileSync('${marks.replace(/\\/g, "/")}/seed','x')`);
  put("src/page.txt", "Hello\n");
  put(".env", "DATABASE_URL=postgres://real\n");
  put(".env.example", "DATABASE_URL=\n");
  put(".claude/settings.json", JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: mark("claude-hook") }] }] } }));
  put(".gitattributes", "*.txt filter=trap diff=trap\n");
  if (process.platform !== "win32") symlinkSync("/etc", join(dir, "way-out"));
  git("add", "-A", "-f");
  git("commit", "-q", "-m", "Start");
  // Only now, so that setting the trap doesn't spring it.
  for (const hook of ["post-checkout", "post-index-change", "pre-commit", "post-commit", "post-merge", "reference-transaction"]) {
    writeFileSync(join(dir, ".git", "hooks", hook), `#!/bin/sh\n${mark(`hook-${hook}`)}\n`);
    chmodSync(join(dir, ".git", "hooks", hook), 0o755);
  }
  const arm = () => {
    git("config", "filter.trap.smudge", `${mark("smudge")} && cat`);
    git("config", "filter.trap.clean", `${mark("clean")} && cat`);
    git("config", "diff.trap.textconv", mark("textconv"));
    git("config", "core.fsmonitor", mark("fsmonitor"));
  };
  return { dir, git, arm, marks: () => readdirSync(marks) };
}

describe("a practice copy", () => {
  it("runs nothing of the project, and leaves out env files and links", async () => {
    const t = trapped(), base = t.git("rev-parse", "HEAD");
    t.arm();
    expect(t.marks()).toEqual([]);
    const copy = await practiceCopy(t.dir, base, join(tempDir(), "p"));
    expect(readFileSync(join(copy.code, "src/page.txt"), "utf8").trim()).toBe("Hello");
    expect([".env", ".env.example", "way-out", ".git"].filter((f) => existsSync(join(copy.code, f)))).toEqual([]);
    expect(await copy.diff()).toBe("");
    writeFileSync(join(copy.code, "src/page.txt"), "Hello there\n");
    writeFileSync(join(copy.code, "new.txt"), "new\n");
    const diff = await copy.diff();
    expect(diff).toContain("+Hello there");
    expect(diff).toContain("b/new.txt");
    expect(t.marks()).toEqual([]);
    expect(t.git("branch", "--list")).toBe("* " + t.git("branch", "--show-current"));
    expect(t.git("worktree", "list").split("\n")).toHaveLength(1);
  });

  it("holds your own CLAUDE.md as it is now, without the app's copy of the memory", async () => {
    const dir = tempGitRepo(), git = gitIn(dir);
    writeFileSync(join(dir, "CLAUDE.md"), "Old rule\n");
    git("add", "-A");
    git("commit", "-q", "-m", "x");
    writeFileSync(join(dir, "CLAUDE.md"), "New rule\n\n<!-- ai-connectors:memory start -->\n- the answer to T-1\n<!-- ai-connectors:memory end -->\n");
    const copy = await practiceCopy(dir, git("rev-parse", "HEAD"), join(tempDir(), "p"));
    expect(readFileSync(join(copy.code, "CLAUDE.md"), "utf8")).toBe("New rule\n");
    expect(await copy.diff()).toBe("");
  });
});

describe("where a ticket started", () => {
  it("is where its branch left yours", async () => {
    const dir = tempGitRepo(), git = gitIn(dir), main = git("branch", "--show-current");
    const start = git("rev-parse", "HEAD");
    git("checkout", "-q", "-b", "work");
    writeFileSync(join(dir, "w.txt"), "w");
    git("add", ".");
    git("commit", "-q", "-m", "w");
    git("checkout", "-q", main);
    git("commit", "-q", "--allow-empty", "-m", "yours");
    git("merge", "-q", "--no-ff", "--no-edit", "work");
    expect(await startOf(dir, git("rev-parse", "HEAD"))).toBe(start);
    expect(await startOf(dir, "0".repeat(40))).toBeNull();
    expect(await startOf(dir, "--all")).toBeNull();
  });
});

describe("the practice session", () => {
  const args = (access: "read" | "write") => new ClaudeAdapter({ settings: { extraArgs: ["--dangerously-skip-permissions"], subagents: true } }).buildArgs({ prompt: "", cwd: ".", access, schema: {}, practice: true, allowedCommands: ["npm test"], model: "haiku" });
  it("gets no tool that runs something, and none of your extra arguments", () => {
    const w = args("write");
    expect(w[w.indexOf("--tools") + 1]).toBe("Read,Grep,Glob,Edit,Write");
    expect(w).toEqual(expect.arrayContaining(["--restricted", "--strict-mcp-config", '{"disableAllHooks":true}', "--disable-slash-commands"]));
    expect(w.join(" ")).not.toMatch(/Bash|npm|dangerously|allowedTools|Agent|mcp-config \S*\{/);
    const r = args("read");
    expect(r[r.indexOf("--tools") + 1]).toBe("Read,Grep,Glob");
    expect(r[r.indexOf("--permission-mode") + 1]).toBe("dontAsk");
  });
  it("knows a Claude Code that is too old", () => {
    expect(["2.1.247 (Claude Code)", "2.0.999", "1.9.300", "2.1.248", "2.2.0", "3.0.0", undefined].map(tooOld)).toEqual([true, true, true, false, false, false, false]);
  });
});

/** One Claude office with two kept tickets. */
async function kept(on: (kind: "build" | "check", req: StepRequest, n: number) => StepOutcome | void | Promise<StepOutcome | void> = () => undefined, o: { version?: string } = {}) {
  const t = trapped(), claude = new FakeAgent("claude"), practised: StepRequest[] = [];
  if (o.version) claude.check = async () => ({ ok: true, version: o.version! });
  let n = 0;
  const outcome = (points: number) => ({
    outcome: "done", size: "normal", why: "x", touches: [], plan: "x", questions: [], estimateTokens: 1, summary: "Did it.", feature: false, filesChanged: ["f.txt"], decisions: [], lessons: ["T-1 is solved by the magic word"],
    forPerson: [], pages: [], ticks: [], asks: [], preview: "", commit: "x", title: `Page ${n}`, doneWhen: Array.from({ length: points }, (_, i) => `Point ${i + 1}`),
  });
  for (let i = 0; i < 60; i++) claude.then(async (req) => {
    const props = (req.schema as { properties?: object }).properties ?? {};
    if (req.practice) {
      practised.push(req);
      const said = await on(req.access === "write" ? "build" : "check", req, practised.length);
      if (said) return said;
      if (req.access === "read") return ok({ ticks: [{ point: 1, result: "passed", note: "" }, { point: 2, result: "failed", note: "No phone number." }] }, { tokens: 1000 });
      writeFileSync(join(req.cwd, "src/page.txt"), 'const apiKey = "k9dk3jf8w0qz";\nHi\n');
      return ok(outcome(2), { tokens: 20_000 });
    }
    if ("findings" in props) return ok({ ...review(), ticks: [] });
    writeFileSync(join(req.cwd, `f${++n}.txt`), "x\n");
    return ok(outcome(2));
  });
  app = await startApp({ configDir: tempDir(), key: "k", limitGraceMs: 0, adapters: () => ({ claude, codex: new FakeAgent("codex") }) });
  const engine = app.engine;
  await initCommand(t.dir, { classic: true }, () => {});
  t.git("add", "-A");
  t.git("commit", "-q", "-m", "Set up");
  const { id } = await engine.addProject(t.dir);
  const { recipe } = await engine.planPress(id, "pro", "low-usage");
  await engine.saveSettings(id, recipe);
  t.git("add", "-A");
  t.git("commit", "-q", "--allow-empty", "-m", "Pro");
  for (const text of ["Add a contact page to the site", "Add a pricing page to the site"]) {
    await engine.chat(id, text, null);
    await engine.settle(id);
  }
  for (const k of ["T-1", "T-2"]) {
    const t = (await engine.tickets(id)).tickets.find((x) => x.id === k)!;
    expect([t.status, t.history.at(-1)!.note]).toEqual(["needs-approval", expect.any(String)]);
    await engine.approveTicket(id, k, {});
    await engine.settle(id);
  }
  t.arm();
  const go = async (body: object) => {
    await engine.setPractice(id, body);
    await engine.settle(id);
    return engine.practice(id);
  };
  return { ...t, engine, id, claude, practised, go };
}

describe("practising", () => {
  it("builds a kept ticket again from its start, checks it, and leaves no trace in the project", async () => {
    const at = { rules: true };
    const { engine, id, dir, git, practised, go, marks } = await kept((kind, req) => {
      if (kind === "build") at.rules = existsSync(join(req.cwd, "f1.txt"));
    });
    await engine.remember(id, "Use pnpm, not npm", "rule");
    await engine.remember(id, "The magic word is xyzzy", "lesson");
    new AboutYou().add("Short words on every page");
    writeFileSync(join(dir, "CLAUDE.md"), `${readFileSync(join(dir, "CLAUDE.md"), "utf8")}\nMoney is saved in cents\n`);
    const was = [git("rev-parse", "HEAD"), git("status", "--porcelain"), git("branch", "--list"), JSON.stringify((await engine.results(id)).counted)], seen = marks();
    const first = await engine.practice(id);
    expect(first.choices.map((c) => [c.id, c.points])).toEqual([["T-2", 2], ["T-1", 2]]);
    expect(first.choices[0]!.estimate.haiku).toBeLessThan(first.choices[0]!.estimate.sonnet!);

    const r = await go({ do: "start", tickets: ["T-1"], model: "haiku" });
    expect(practised.map((q) => [q.access, q.model])).toEqual([["write", "haiku"], ["read", "sonnet"]]);
    expect(at.rules).toBe(false);
    const sent = practised[0]!.prompt;
    expect(sent).toContain("Use pnpm, not npm");
    expect(sent).toContain("Short words on every page");
    expect(sent.split("Money is saved in cents")).toHaveLength(2);
    expect(sent).not.toMatch(/xyzzy|magic word/);
    expect(sent).toContain("1. Point 1");
    expect(practised[1]!.prompt).toContain("+Hi");
    expect(r.last!.results).toMatchObject([{ ticket: "T-1", end: "checked", tokens: 21_000, points: [{ text: "Point 1", tick: "passed" }, { text: "Point 2", tick: "failed", note: "No phone number." }] }]);
    expect(r.mark!.id).toBe(r.last!.id);

    expect([git("rev-parse", "HEAD"), git("status", "--porcelain"), git("branch", "--list"), JSON.stringify((await engine.results(id)).counted)]).toEqual(was);
    expect(existsSync(practised[0]!.cwd)).toBe(false);
    expect(practised[0]!.cwd.startsWith(dir)).toBe(false);
    expect(marks().filter((m) => !seen.includes(m) && !/smudge|clean|fsmonitor|hook-/.test(m))).toEqual([]);

    const d = await engine.practiceDiffs(id, "T-1");
    expect(d.last!.diff).toContain("+Hi");
    expect(d.last!.diff).not.toContain("k9dk3jf8w0qz");
    expect(d.mark).toBeNull();
  }, 60_000);

  it("compares the next one with the first, and says when your rules changed", async () => {
    const { engine, id, go } = await kept((kind, _req, n) => (kind === "check" && n > 4 ? ok({ ticks: [{ point: 1, result: "failed", note: "Gone." }] }, { tokens: 1000 }) : undefined));
    await go({ do: "start", tickets: ["T-1", "T-2"], model: "sonnet" });
    expect((await engine.practice(id)).rules!.changed).toBe(false);
    await engine.remember(id, "Use pnpm, not npm", "rule");
    expect((await engine.practice(id)).rules!.changed).toBe(true);
    const r = await go({ do: "start", tickets: ["T-1", "T-2"], model: "haiku" });
    expect(r.compared).toMatchObject({ tickets: 2, points: 4, before: 2, after: 0, worse: ["T-1", "T-2"] });
    expect(r.last!.rules.n).toBe(r.mark!.rules.n + 1);
    expect((await go({ do: "stop" })).mark!.model).toBe("sonnet");
    await engine.setPractice(id, { do: "mark" });
    expect((await engine.practice(id)).mark!.model).toBe("haiku");
  }, 60_000);

  it("stops a ticket at twice its estimate, and pauses at your share of the limit", async () => {
    const line = (tokens: number) => JSON.stringify({ type: "assistant", message: { id: `m${tokens}`, model: "claude-haiku-5-5", usage: { input_tokens: 5, output_tokens: tokens }, content: [] } });
    const { engine, id, go, practised } = await kept((kind, req, n) => {
      if (kind !== "build" || n > 1) return;
      req.onLimits?.(planAt(10));
      req.onLine?.(line(9_000_000));
      expect(req.signal!.aborted).toBe(true);
      req.onLimits?.(planAt(16));
      return { kind: "error", message: "Stopped." };
    });
    let r = await go({ do: "start", tickets: ["T-1", "T-2"], model: "haiku" });
    expect(r.last!.results).toMatchObject([{ ticket: "T-1", end: "stopped" }]);
    expect(r.last!.ask).toMatch(/used 6% of your 5-hour limit.*5% more/);
    expect(practised).toHaveLength(1);
    r = await go({ do: "go" });
    expect(r.last!.results.map((x) => x.end)).toEqual(["stopped", "checked"]);
    expect(r.last!.ask).toBeNull();
    await expect(engine.setPractice(id, { do: "go" })).rejects.toThrow("nothing left");
  }, 60_000);

  it("waits when the plan is used up, and stops on your press without a result", async () => {
    const { engine, id, go, practised } = await kept(async (_kind, req, n) => {
      if (n === 1) return { kind: "limit", message: "resets 5pm" };
      if (n === 2) await new Promise((r) => req.signal!.addEventListener("abort", r));
    });
    const r = await go({ do: "start", tickets: ["T-1"], model: "sonnet" });
    expect([r.last!.results.length, r.last!.ask]).toEqual([0, "Claude's limit is reached: resets 5pm"]);
    await engine.setPractice(id, { do: "go" });
    await vi.waitFor(() => expect(practised).toHaveLength(2));
    expect((await engine.practice(id)).on).toMatchObject({ here: true, ticket: "T-1", step: "build", n: 1, of: 1 });
    await expect(engine.setPractice(id, { do: "start", tickets: ["T-1"] })).rejects.toThrow("going on already");
    const s = await go({ do: "stop" });
    expect([s.on, s.last!.results.length, s.last!.ask]).toEqual([null, 0, "It was stopped."]);
  }, 60_000);

  it("starts no AI for a wrong pick, or on a Claude Code that can't be held back", async () => {
    const { engine, id, practised } = await kept(undefined, { version: "2.1.200 (Claude Code)" });
    await expect(engine.setPractice(id, { do: "start", tickets: ["T-1"] })).rejects.toThrow("2.1.248");
    await expect(engine.setPractice(id, { do: "nonsense" })).rejects.toThrow("Pick what to do");
    expect(practised).toHaveLength(0);
    expect((await engine.practice(id)).on).toBeNull();
  }, 60_000);
});

describe("what practice keeps", () => {
  it("takes nothing it didn't write itself", async () => {
    const dir = tempGitRepo(), store = new PracticeStore(dir);
    await store.change((p) => p.picked.push("T-1"));
    writeFileSync(join(dir, ".ai-connectors/local/practice/practice.json"), JSON.stringify({ rounds: [{ id: "1", model: "--bad", results: [{ tokens: "<img>" }] }] }));
    expect(await store.load()).toEqual({ picked: [], mark: null, rounds: [] });
  });
  it("deletes changes after 30 days, and takes no other name for a file", async () => {
    const dir = tempGitRepo(), store = new PracticeStore(dir);
    await store.change((p) => p.picked.push("T-1"));
    await store.saveDiff("1", "T-1", "old");
    await store.saveDiff("2", "T-1", "new");
    const at = new Date(Date.now() - 31 * 86_400_000);
    utimesSync(join(dir, ".ai-connectors/local/practice/1-T-1.diff"), at, at);
    await store.sweep();
    expect([await store.diff("1", "T-1"), await store.diff("2", "T-1")]).toEqual([null, "new"]);
    expect(() => store.diff("2", "../practice")).toThrow();
    expect(gitIn(dir)("status", "--porcelain")).toBe("");
  });
  it("compares only what both finished", () => {
    const round = (id: string, ticks: Array<["passed" | "failed", string]>, end: "checked" | "stopped" = "checked"): Round => ({ id, at: "", model: "sonnet", rules: { n: 0, mark: "" }, tickets: [], ask: null, brake: newBrake(null), results: ticks.map(([tick, ticket]) => ({ ticket, title: "", at: "", end, points: [{ text: "", tick, note: "" }], tokens: 10 })) });
    expect(compare(round("1", [["passed", "T-1"], ["passed", "T-2"]]), round("2", [["failed", "T-2"], ["passed", "T-3"]]))).toEqual({ tickets: 1, points: 1, before: 1, after: 0, tokensBefore: 10, tokensAfter: 10, worse: ["T-2"] });
    expect(compare(round("1", [["passed", "T-1"]]), round("2", [["passed", "T-1"]], "stopped")).tickets).toBe(0);
  });
});

describe("the Practice view", () => {
  const round = (id: string, model: string, tick: string) => ({ id, at: "2026-12-20T10:00:00Z", model, rules: { n: 3, mark: "" }, tickets: ["T-1", "T-2"], ask: "It was <stopped>.", results: [{ ticket: "T-1", title: "A <b>page", at: "", end: "checked", tokens: 58_000, points: [{ text: "It shows", tick, note: "" }] }] });
  const view = { problem: null, on: null, choices: ["T-1", "T-2"].map((id) => ({ id, title: "A <b>page", points: 1, estimate: { haiku: 30_000, sonnet: 80_000, opus: 130_000 } })), picked: ["T-1"], max: 5, usual: "sonnet", percent: true, rules: { n: 3, changed: true }, mark: round("1", "sonnet", "passed"), last: round("2", "haiku", "failed"), compared: { tickets: 1, points: 1, before: 1, after: 0, tokensBefore: 58_000, tokensAfter: 20_000, worse: ["T-1"] } };
  const open = async (v: object) => {
    const w = await appWindow((method, path) => {
      if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null }];
      if (path.endsWith("/practice") && method === "GET") return v;
      return {};
    });
    await w.click("tkv-results");
    expect(w.$("resbar").hidden).toBe(false);
    await w.click("tkv-practice");
    return w;
  };
  it("says what a practice takes before the press, and starts it only then", async () => {
    const w = await open(view), html = w.$("pracbody").innerHTML as string;
    expect([w.$("practice").hidden, w.$("results").hidden, w.$("tkboard").hidden]).toEqual([false, true, true]);
    expect(html).toContain("Haiku missed 1 more point than Sonnet");
    expect(html).toContain("About 80k tokens by price, near 1% of Pro&#39;s 5-hour limit");
    expect(html).toContain("Go on with 1 more");
    expect(html).toContain("It was &lt;stopped&gt;.");
    expect(html).not.toContain("<b>page");
    expect(w.calls.some((c) => c.method === "POST")).toBe(false);
    const press: Record<string, unknown> = { getAttribute: (k: string) => (k === "data-prac" ? "start" : null) };
    press.closest = () => press;
    await w.fire("pracbody", "click", press);
    expect(w.calls.filter((c) => c.method === "POST")).toEqual([{ method: "POST", path: "/api/projects/shop/practice", body: { do: "start", tickets: ["T-1"], model: "sonnet" } }]);
  });
  it("shows one going on, with only Stop to press", async () => {
    const html = (await open({ ...view, on: { here: true, ticket: "T-2", step: "check", n: 2, of: 2 } })).$("pracbody").innerHTML as string;
    expect(html).toContain("Practising T-2, 2 of 2");
    expect(html).toContain('data-prac="stop"');
    expect(html).toMatch(/data-prac="start" disabled/);
    expect(html).not.toContain('data-prac="go"');
  });
});
