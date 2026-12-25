import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { parseClaudeOutput } from "../src/adapters/claude.js";
import { initCommand } from "../src/cli/commands.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function open() {
  let n = 0;
  const agent = (name: "claude" | "codex") => {
    const a = new FakeAgent(name);
    for (let i = 0; i < 40; i++) a.then((req: StepRequest) => {
      const props = (req.schema as { properties?: Record<string, unknown> }).properties ?? {};
      if ("findings" in props) return ok(review());
      if (req.access === "write") writeFileSync(join(req.cwd, `f${++n}.txt`), "x\n");
      return ok(work({ filesChanged: [`f${n}.txt`], ...("doneWhen" in props ? { title: "A page", doneWhen: ["It shows"], ask: [] } : {}) }));
    });
    return a;
  };
  const agents = { claude: agent("claude"), codex: agent("codex") };
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => agents });
  const engine = app.engine, dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  const { id } = await engine.addProject(dir);
  const say = async (text: string, conversation: string | null = null) => {
    const r = await engine.chat(id, text, conversation);
    await engine.settle(id);
    return r.conversation;
  };
  return { engine, id, say };
}

describe("the Results view's numbers", () => {
  it("counts a fix you asked for, and a closed ticket once you say why", async () => {
    const { engine, id, say } = await open();
    const c = await say("add a contact page to the site");
    await say("also make its heading blue", c);
    const t = (await engine.tickets(id)).tickets[0]!;
    expect(t.status).toBe("needs-approval");
    expect((await engine.results(id)).counted).toBe(0);
    await expect(engine.judgeTicket(id, t.id, "bad")).rejects.toThrow("isn't closed");
    await engine.approveTicket(id, t.id, {}).catch(() => undefined);
    await engine.settle(id);
    await say("add a pricing page to the site");
    await engine.closeTicket(id, "T-2");

    let r = await engine.results(id);
    expect([r.counted, r.ask.map((l) => l.id)]).toEqual([1, ["T-2"]]);
    expect(r.ends.fixed).toBe(1);
    await expect(engine.judgeTicket(id, "T-2", "nonsense")).rejects.toThrow("three answers");
    await engine.judgeTicket(id, "T-2", "bad");
    r = await engine.results(id, { all: true, days: 30 });
    expect([r.counted, r.well, r.ends.bad, r.ask.length, r.said.map((l) => l.why)]).toEqual([2, 1, 1, 0, ["bad"]]);
  });

  it("learns the full name of the model that answered", () => {
    const lines = [
      { type: "assistant", message: { id: "m1", model: "claude-sonnet-5-6", usage: { input_tokens: 10, output_tokens: 5 } } },
      { type: "result", subtype: "success", session_id: "s", structured_output: { a: 1 }, usage: { input_tokens: 10, output_tokens: 5 } },
    ];
    expect(parseClaudeOutput(lines.map((l) => JSON.stringify(l)).join("\n"), "", 0)).toMatchObject({ kind: "ok", ran: "claude-sonnet-5-6" });
  });
});

describe("the Results view", () => {
  const ticket = { id: "T-1", title: "A <b>page", type: "change", description: "x", status: "needs-approval", column: "you", run: "r1", history: [{ at: "2026-12-25T00:00:00Z", status: "needs-approval", note: "Done." }], acceptance: [], questions: [], answers: [], later: [], saved: [] };
  const card = { counted: 1, well: 1, ends: { first: 1, fixed: 0, refixed: 0, undone: 0, bad: 0 }, tokens: 140_000, percent: 0.4, models: [{ size: "small", model: "Sonnet", n: 1, well: 1, tokens: 140_000, percent: null }], change: null, ask: [{ id: "T-9", title: "A <b>page", project: "shop", name: "shop" }], said: [], auto: 0 };
  const window_ = () => appWindow((method, path) => {
    if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null }];
    if (path.includes("/results")) return card;
    if (path.includes("/changes")) return { files: [], diff: "", warnings: [] };
    if (method === "GET" && path.endsWith("/tickets")) return { tickets: [ticket], line: [], labels: {}, away: { on: false, at: 50, tickets: 3 }, autoShip: false, checkoutBusy: false };
    return {};
  }, { stored: { "aic.project": "shop" } });

  it("shows the counts, says when they are few, and takes your answer for an older ticket", async () => {
    const w = await window_();
    await w.click("tkv-results");
    expect([w.$("results").hidden, w.$("tkboard").hidden]).toEqual([false, true]);
    const html = w.$("resbody").innerHTML;
    for (const x of ["1 of 1 went well", "140k", "under 1%", "Too few to compare", "How did these go?", "A &lt;b&gt;page"]) expect(html).toContain(x);
    await w.press("resbody", { "data-judge": "elsewhere", "data-id": "T-9", "data-project": "shop" });
    expect(w.calls.find((c) => c.path.endsWith("/T-9/why"))?.body).toEqual({ why: "elsewhere" });
  });

  it("asks why in the ticket itself, and closes it also without an answer", async () => {
    const w = await window_();
    await w.press("nav", { "data-view": "tickets" });
    await w.press("tkboard", { "data-open": "T-1" });
    await w.press("tklist", { "data-act": "close", "data-id": "T-1" });
    expect(w.calls.some((c) => c.path.endsWith("/close"))).toBe(false);
    expect(w.$("tklist").innerHTML).toContain("Why? You can skip this.");
    expect(w.$("tklist").innerHTML).not.toContain("What was wrong?");
    await w.fire("document", "change", { getAttribute: (k: string) => ({ "data-why": "bad", "data-id": "T-1" })[k] ?? null });
    expect(w.$("tklist").innerHTML).toContain("What was wrong?");
    await w.press("tklist", { "data-act": "closeno", "data-id": "T-1" });
    await w.press("tklist", { "data-act": "close", "data-id": "T-1" });
    await w.press("tklist", { "data-act": "closego", "data-id": "T-1" });
    expect(w.calls.filter((c) => c.method === "POST").map((c) => c.path.split("/").pop())).toEqual(["close"]);
  });
});
