import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { initCommand } from "../src/cli/commands.js";
import { hideKeys } from "../src/core/safety.js";
import { costParts, dropSent, partsOf, sentFor, SentWatch, sweepSent, watchSent, whyAgain } from "../src/core/sent.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const use = (o: object = {}) => ({ fresh: 0, saved5m: 0, saved1h: 0, read: 0, output: 0, weighted: 0, turns: 1, start: 0, ...o });

describe("hiding keys in saved text", () => {
  it("blanks keys and passwords, and leaves code as it was", () => {
    const secrets = [
      "sk-ant-" + "a1".repeat(20), "ghp_" + "b2".repeat(18), "DATABASE_URL=postgres://hoa:s3cretpw@db.example.com:5432/x",
      'JWT_SECRET="only-letters-here"', 'const apiKey = "k9dk3jf8w0qz"', "Authorization: Bearer abcdef1234567890abcdef", "the password is hunter22",
      "-----BEGIN PRIVATE KEY-----\nMIIabc\nxyz\n-----END PRIVATE KEY-----",
    ];
    const out = hideKeys(secrets.join("\n"));
    for (const s of ["a1a1a1", "b2b2b2", "s3cretpw", "only-letters", "k9dk3jf8w0qz", "abcdef1234567890", "hunter22", "MIIabc"]) expect(out).not.toContain(s);
    expect(out).toContain("JWT_SECRET=");
    expect(out).toContain("db.example.com");
    const code = "function f(token: string, password?: string) {\n  return user.password === input.password && estimateTokens > 100;\n}\nThe password is required.";
    expect(hideKeys(code)).toBe(code);
  });
  it("stays quick on long lines without spaces", () => {
    const began = Date.now();
    for (const bit of ["a-", "KEY", "pin:", "a+", "x"]) hideKeys(bit.repeat(200_000 / bit.length));
    expect(Date.now() - began).toBeLessThan(3000);
  });
});

describe("the parts of what was sent", () => {
  it("names each part and loses no text", () => {
    const prompt = [
      "You are the whole team.", "- Read only the code the ticket needs.", "",
      "<skills>", '<skill name="ponytail">', "Be lazy.", "</skill>", "</skills>", "",
      "<memory>", "### About the person, in every project", "- Short answers", "", "### Conventions", "- Use pnpm", "", "### Lessons", "- Tests need a build", "", "### Map of the project, read from its code", "src/a.ts", "</memory>", "",
      "<ticket>", "Add a guest list", "</ticket>",
    ].join("\n");
    const parts = partsOf({ prompt, schema: '{"a":1}', helpers: null });
    expect(parts.map((p) => p.name).sort()).toEqual(["About you", "Answer format", "Lessons", "Map of the code", "Project rules", "Skills", "The app's own instructions", "Your ticket"]);
    const all = parts.map((p) => p.text).join("\n");
    for (const line of prompt.split("\n").filter(Boolean)) expect(all).toContain(line);
    expect(parts.find((p) => p.name === "Project rules")!.text).toBe("### Conventions\n- Use pnpm");
    expect(parts[0]!.tokens).toBeGreaterThanOrEqual(parts.at(-1)!.tokens);
  });

  it("finds the ticket in a prompt that has no mark for it", () => {
    const parts = partsOf({ prompt: "You are Quinn.\nTask: Add a guest list to the page\n\nReview it.", schema: null, helpers: null, task: "Add a guest list to the page" });
    expect(parts.map((p) => [p.name, p.text.trim()])).toContainEqual(["Your ticket", "Add a guest list to the page"]);
  });
});

describe("why a session went on", () => {
  it("says it in the words it was told", () => {
    expect(whyAgain("The app ran `npm test` on the branch and it failed:\n> test\n> vitest run\n FAIL guests.test.ts\nmore")).toBe("The app ran `npm test` on the branch and it failed: FAIL guests.test.ts");
    expect(whyAgain("Go on with the ticket by the same rules.\nFrom the person: Make the heading blue")).toBe("You said: Make the heading blue");
    expect(whyAgain("Do it.\n\nYour last answer didn't match the format asked (size: Required). Answer again in that format.")).toBe("Its last answer had the wrong form, so it was asked again");
  });
});

describe("what a session opened", () => {
  it("keeps names and sizes, never the content", () => {
    const w = new SentWatch("/repo");
    const call = (id: string, name: string, input: object) => w.feed(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } }));
    const back = (id: string, text: string) => w.feed(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }] }] } }));
    call("1", "Read", { file_path: "/repo/src/a.ts" }); back("1", "x".repeat(400));
    call("2", "Read", { file_path: "/repo/src/a.ts" }); back("2", "x".repeat(400));
    call("3", "Bash", { command: "git diff" }); back("3", "SECRET CONTENT");
    w.feed("not json");
    w.feed(JSON.stringify({ type: "item.completed", item: { id: "4", type: "command_execution", command: "cat b.ts", aggregated_output: "y".repeat(80) } }));
    expect(w.opened).toEqual([
      { what: "src/a.ts", kind: "file", tokens: 200, times: 2 },
      { what: "git diff", kind: "command", tokens: 4, times: 1 },
      { what: "cat b.ts", kind: "command", tokens: 20, times: 1 },
    ]);
  });
});

describe("where a step's tokens went", () => {
  it("adds up to the step's own total", () => {
    // Sonnet: 15,200 at the start, 27,000 of files, 420,000 read again, 4,400 written.
    const u = use({ saved5m: 42_200, read: 420_000, output: 4_400, start: 15_200, weighted: 95_750, turns: 14 });
    const parts = costParts({ use: u, model: "sonnet", resumed: false, sent: 3_200, opened: 27_000 });
    expect(parts.map((p) => [p.key, Math.round(p.weighted / 1000)])).toEqual([["sent", 4], ["start", 15], ["opened", 34], ["again", 21], ["wrote", 22]]);
    expect(Math.round(parts.reduce((n, p) => n + p.weighted, 0))).toBe(95_750);
  });
  it("says nothing without a count", () => expect(costParts({ use: null, model: null, resumed: false, sent: 1, opened: 0 })).toEqual([]));
});

async function open(brain: object = {}) {
  let n = 0;
  const claude = new FakeAgent("claude");
  for (let i = 0; i < 20; i++) claude.then((req: StepRequest) => {
    const props = (req.schema as { properties?: Record<string, unknown> }).properties ?? {};
    req.onLine?.(JSON.stringify({ type: "assistant", message: { id: `m${i}`, usage: { input_tokens: 5 }, content: [{ type: "tool_use", id: "r", name: "Read", input: { file_path: join(req.cwd, "README.md") } }] } }));
    req.onLine?.(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "r", content: "the readme's words" }] } }));
    if ("findings" in props) return { ...ok(review()), use: use({ fresh: 10, weighted: 10 }) } as never;
    if (req.access === "write") writeFileSync(join(req.cwd, `f${++n}.txt`), "x\n");
    return { ...ok(work({ filesChanged: [`f${n}.txt`], ...("doneWhen" in props ? { title: "A page", doneWhen: ["It shows"], ask: [] } : {}) } as never)), use: use({ fresh: 1000, weighted: 1000 }) } as never;
  });
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude, codex: new FakeAgent("codex") }) });
  const engine = app.engine, dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  const { id } = await engine.addProject(dir);
  const { recipe } = await engine.settings(id);
  recipe!.brain = { ...recipe!.brain, ...brain };
  recipe!.chat = { ...recipe!.chat, answer: "claude", change: "claude", review: false } as never;
  await engine.saveSettings(id, recipe);
  const say = async (text: string) => { await engine.chat(id, text, null); await engine.settle(id); };
  return { engine, id, dir, say, claude };
}

describe("a ticket's saved text", () => {
  it("keeps every call's exact text beside the ticket, out of git, with keys hidden, until you delete it", async () => {
    const { engine, id, dir, say, claude } = await open();
    const key = "sk-ant-" + "a1".repeat(20);
    await say(`add a contact page to the site, the test key is ${key}`);
    const t = (await engine.tickets(id)).tickets[0]!;
    const seen = await engine.sent(id, t.id);
    expect(seen.steps).toHaveLength(claude.calls.length);
    expect(claude.calls[0]!.prompt).toContain(key);
    expect(seen.steps[0]!.text).toBe(claude.calls[0]!.prompt.replace(/sk-ant-\w+/g, "[key hidden]"));
    expect(seen.steps[0]!.opened).toEqual([{ what: "README.md", kind: "file", tokens: 5, times: 1 }]);
    expect(seen.steps[0]!.weighted).toBe(1000);
    const folder = join(dir, ".ai-connectors/local/sent", t.id);
    const saved = readdirSync(folder).map((f) => readFileSync(join(folder, f), "utf8")).join();
    expect(saved).not.toContain(key);
    expect(saved).not.toContain("the readme's words");
    expect(execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: dir }).toString()).not.toContain("local/sent");

    await say("what does the site do?");
    expect(readdirSync(join(dir, ".ai-connectors/local/sent"))).toEqual([t.id]);
    await engine.deleteSent(id, t.id);
    expect((await engine.sent(id, t.id)).steps).toEqual([]);
    expect(existsSync(folder)).toBe(false);
    await expect(engine.sent(id, "../../x")).rejects.toThrow("isn't in this project");
  });

  it("saves nothing when you turned it off", async () => {
    const { engine, id, dir, say } = await open({ keepSent: false });
    await say("add a contact page to the site");
    expect((await engine.sent(id, "T-1")).steps).toEqual([]);
    expect(existsSync(join(dir, ".ai-connectors/local/sent"))).toBe(false);
  });

  it("is deleted after 30 days, and the oldest goes first past the size it may take", async () => {
    const dir = tempGitRepo();
    for (const t of ["T-1", "T-2", "T-3"]) await watchSent(dir, t, { name: "Mia", agent: "claude", job: "build", model: null, resumed: false, task: t }, { prompt: "Go", schema: {}, cwd: dir }).save(undefined);
    const root = join(dir, ".ai-connectors/local/sent"), files = (t: string) => readdirSync(join(root, t)).map((f) => join(root, t, f));
    const age = (t: string, days: number) => files(t).forEach((f) => utimesSync(f, new Date(Date.now() - days * 864e5), new Date(Date.now() - days * 864e5)));
    age("T-1", 31); age("T-2", 5);
    await sweepSent(dir);
    expect(readdirSync(root).sort()).toEqual(["T-2", "T-3"]);
    await sweepSent(dir, 1);
    expect(existsSync(root) ? readdirSync(root) : []).toEqual([]);
    await dropSent(dir);
    expect(await sentFor(dir, "T-3")).toEqual([]);
  });
});

describe("the What the AI saw window", () => {
  const step = { at: "2026-12-26T00:00:00Z", name: "Mia", job: "the whole ticket", model: "sonnet", resumed: false, why: null, text: "You are <b>the team</b>.\nKey: [key hidden]", sent: 1200, weighted: 96_000, turns: 14, start: 15_200, parts: [{ name: "Project rules", tokens: 240, text: "- Use <i>pnpm" }], opened: [{ what: "a<b>.ts", kind: "file", tokens: 200, times: 2 }], cost: [{ key: "sent", weighted: 4000 }, { key: "wrote", weighted: 92_000 }] };
  const ticket = { id: "T-1", title: "A page", type: "change", description: "x", status: "shipped", column: "done", run: "r1", history: [{ at: "2026-12-25T00:00:00Z", status: "shipped", note: "Kept." }], acceptance: [], questions: [], answers: [], later: [], saved: [] };
  const window_ = (steps: unknown[]) => appWindow((method, path) => {
    if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null }];
    if (path.includes("/sent")) return method === "DELETE" ? { ok: true } : { ticket: "T-1", title: "A page", on: true, steps };
    if (path.endsWith("/tickets")) return { tickets: [ticket], line: [], labels: {}, away: { on: false, at: 50, tickets: 3 }, autoShip: false, checkoutBusy: false };
    return {};
  }, { stored: { "aic.project": "shop" } });

  it("lists the steps, says why one went back, escapes what it shows, and deletes only after a yes", async () => {
    const w = await window_([step, { ...step, resumed: true, why: "The tests <u>failed" }]);
    await w.press("nav", { "data-view": "tickets" });
    await w.press("tklist", { "data-act": "sent", "data-id": "T-1" });
    expect(w.$("sentbox").hidden).toBe(false);
    let h = w.$("sentbody").innerHTML;
    for (const s of ["1. Mia builds it", "2. Mia goes on with it", "96k", "The tests &lt;u&gt;failed", "a&lt;b&gt;.ts", "opened 2 times", "≈ 240"]) expect(h).toContain(s);
    expect(h).not.toContain("pnpm");
    await w.press("sentbody", { "data-part": "0" });
    expect(w.$("sentbody").innerHTML).toContain("- Use &lt;i&gt;pnpm");
    await w.press("sentbody", { "data-part": "" });
    h = w.$("sentbody").innerHTML;
    expect(h).toContain("You are &lt;b&gt;the team&lt;/b&gt;.");
    expect(h).not.toContain("pnpm");

    await w.click("sentdrop");
    expect(w.calls.some((c) => c.method === "DELETE")).toBe(false);
    await w.click("askno");
    await w.click("sentdrop");
    await w.click("askyes");
    expect(w.calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/api/projects/shop/sent/T-1"]);
    expect(w.$("sentbody").innerHTML).toContain("Nothing is saved");
  });
});
