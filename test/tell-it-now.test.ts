import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseClaudeOutput } from "../src/adapters/claude.js";
import { CodexAdapter } from "../src/adapters/codex.js";
import { execFileCapture } from "../src/adapters/process.js";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { type Recipe, Recipe as RecipeSchema } from "../src/core/recipe.js";
import type { AppServer } from "../src/desktop/server.js";
import { blocking, officeOn, ok, planAt, review, tempDir, tempGitRepo } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

const line = (o: object) => JSON.stringify({ session_id: "one", ...o });
const uses = (id: string, name = "Edit") => line({ type: "assistant", message: { id: "m" + id, content: [{ type: "tool_use", id, name, input: { file_path: "a.txt" } }] } });
const ends = (id: string) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id }] } });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits until it is stopped, the way a session does, and can be picked up again. */
const untilStopped = async (req: StepRequest, sessionId = "one"): Promise<StepOutcome> => {
  for (let i = 0; i < 2000 && !req.signal!.aborted; i++) await pause(5);
  return req.signal!.aborted ? { kind: "error", message: "Stopped.", sessionId } : { kind: "error", message: "never stopped" };
};
const done = (over: object = {}) => ok({ outcome: "done", size: "normal", why: "One screen.", touches: [], plan: "Change it.", questions: [], estimateTokens: 60_000, summary: "It works.", filesChanged: ["work.txt"], decisions: [], lessons: [], ticks: [], forPerson: [], pages: [], commit: "Change it.", title: "Red button", doneWhen: ["It is red"], ...over }, { sessionId: "one" });

const TEAM = { members: [
  { name: "Mia", title: "Project manager", agent: "claude", roles: ["plan", "answer"] },
  { name: "Ben", title: "Developer", agent: "claude", roles: ["code"] },
  { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
] };
const onPro = (r: Recipe) => void Object.assign(r, RecipeSchema.parse({ only: "claude", team: TEAM, pm: { on: true, qaModel: "haiku" }, saving: { on: true, oneSession: true, lightStart: true }, usage: { pauseTicketAt: 5 } }));

type Turn = (req: StepRequest) => StepOutcome | Promise<StepOutcome>;
/** An office whose sessions go by this script, and the ticket a chat message makes there. */
async function office(turns: Turn[], change: (r: Recipe) => void = onPro, message = "Make the login button red") {
  const reqs: StepRequest[] = [];
  const o = await officeOn(tempGitRepo(), async (_call, req) => {
    reqs.push(req);
    const next = turns.shift();
    if (!next) throw new Error(`no turn ${reqs.length} in the script: ${req.prompt.slice(0, 200)}`);
    return next(req);
  }, change, { tellGraceMs: 400 });
  apps.push(o.app);
  const { conversation } = await o.engine.chat(o.id, message);
  const until = async (test: () => boolean | Promise<boolean>) => { for (let i = 0; i < 600; i++) { if (await test()) return; await pause(5); } throw new Error("waited too long: " + JSON.stringify((await o.ticket()).history)); };
  return { ...o, reqs, until, conversation, tell: (text: string) => o.engine.chat(o.id, text, conversation, null, undefined, true), end: async () => { await o.engine.settle(o.id); return o.ticket(); } };
}
const writes = (req: StepRequest, text = "red\n") => writeFileSync(join(req.cwd, "work.txt"), text);

describe("Tell it now while it builds", () => {
  it("goes on in the same session with your words, keeps the work and says so in the history", async () => {
    let stoppedAt = "";
    const o = await office([
      async (req) => { writes(req, "half\n"); req.onLine!(uses("a")); req.onLine!(ends("a")); const out = await untilStopped(req); stoppedAt = readFileSync(join(req.cwd, "work.txt"), "utf8"); return out; },
      (req) => { expect(readFileSync(join(req.cwd, "work.txt"), "utf8")).toBe("half\n"); writes(req); return done(); },
      () => ok(review()),
    ]);
    await o.until(() => o.reqs.length === 1);
    await pause(30);
    await o.tell("Use the dark red from the logo");
    const t = await o.end();
    expect(stoppedAt).toBe("half\n");
    expect(o.reqs).toHaveLength(3);
    expect(o.reqs[1]!.sessionId).toBe("one");
    expect(o.reqs[1]!.prompt).toContain("Use the dark red from the logo");
    expect(o.reqs[1]!.prompt).toContain("Look at your last edit first");
    // The session has the ticket already, so it costs about one more message.
    expect(o.reqs[1]!.prompt.length).toBeLessThan(700);
    expect(t.status).toBe("needs-approval");
    expect(t.more ?? []).toEqual([]);
    expect(t.history.map((h) => h.note)).toEqual(expect.arrayContaining(["You told it: Use the dark red from the logo", "Going on with your words."]));
  });

  it("lets an edit end first, and stops it after the wait when it doesn't", async () => {
    const at: number[] = [];
    const o = await office([
      async (req) => { req.onLine!(uses("a")); at.push(Date.now()); setTimeout(() => req.onLine!(ends("a")), 200); const r = await untilStopped(req); at.push(Date.now()); return r; },
      async (req) => { req.onLine!(uses("b", "Bash")); const r = await untilStopped(req); at.push(Date.now()); return r; },
      (req) => (writes(req), done()),
      () => ok(review()),
    ]);
    await o.until(() => at.length === 1);
    await o.tell("Darker");
    await o.until(() => o.reqs.length === 2);
    expect(at[1]! - at[0]!).toBeGreaterThan(150);
    expect(at[1]! - at[0]!).toBeLessThan(390);
    const said = Date.now();
    await pause(20);
    await o.tell("Bigger too");
    await o.end();
    expect(at[2]! - said).toBeGreaterThan(380);
    expect(o.reqs[2]!.prompt).toContain("Bigger too");
  });

  it("hands messages sent close together over as one", async () => {
    const o = await office([(req) => (req.onLine!(uses("a")), untilStopped(req)), (req) => (writes(req), done()), () => ok(review())]);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    await o.tell("First thing");
    await o.tell("Second thing");
    await o.end();
    expect(o.reqs).toHaveLength(3);
    expect(o.reqs[1]!.prompt).toMatch(/First thing[\s\S]*Second thing/);
  });

  it("starts a new session from the work so far when the old one is gone, and the ticket says so", async () => {
    const o = await office([
      async (req) => { writes(req, "half\n"); req.onLine!(uses("a")); req.onLine!(ends("a")); return untilStopped(req); },
      () => ({ kind: "error", message: "No conversation found with session ID: one" }),
      (req) => { expect(req.sessionId).toBeUndefined(); expect(readFileSync(join(req.cwd, "work.txt"), "utf8")).toBe("half\n"); writes(req); return done(); },
      () => ok(review()),
    ]);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    await o.tell("Use the dark red");
    const t = await o.end();
    expect(o.reqs[2]!.prompt).toContain("Make the login button red");
    expect(o.reqs[2]!.prompt).toContain("Use the dark red");
    expect(t.status).toBe("needs-approval");
    expect(t.history.map((h) => h.note).join()).toContain("Mia's session couldn't be picked up again, so a new one goes on from the work so far.");
  });
});

describe("Tell it now while it is checked", () => {
  const testsThatWait = (r: Recipe) => {
    onPro(r);
    r.test = `node -e "const fs=require('fs');const n=fs.existsSync('../ran')?2:1;fs.writeFileSync('../ran','');setTimeout(()=>fs.writeFileSync('../left-'+n,''),n===1?3000:0)"`;
  };
  it("stops the tests at once, has the builder hear you, then runs tests and QA", async () => {
    let copy = "";
    const o = await office([(req) => { copy = req.cwd; writes(req); return done(); }, (req) => (writes(req, "darker\n"), done()), () => ok(review())], testsThatWait);
    await o.until(() => !!copy && existsSync(join(copy, "../ran")));
    const at = Date.now();
    await o.tell("Darker");
    await o.until(() => o.reqs.length === 2);
    expect(Date.now() - at).toBeLessThan(2500);
    const t = await o.end();
    expect(o.reqs[1]!.prompt).toContain("not checked yet");
    expect(o.reqs[1]!.prompt).toContain("Darker");
    expect(t.status).toBe("needs-approval");
    await pause(Math.max(0, 3300 - (Date.now() - at)));
    // The first test run was ended before it could write this; nothing of it lives on.
    expect([existsSync(join(copy, "../left-1")), existsSync(join(copy, "../left-2"))]).toEqual([false, true]);
  });

  it("stops QA, has the builder hear you, then QA checks again", async () => {
    const o = await office([(req) => (writes(req), done()), (req) => untilStopped(req, "qa"), (req) => (writes(req, "darker\n"), done()), () => ok(review())]);
    await o.until(() => o.reqs.length === 2);
    await o.tell("Darker");
    const t = await o.end();
    expect("findings" in (o.reqs[1]!.schema.properties as object)).toBe(true);
    expect(o.reqs[2]!.sessionId).toBe("one");
    expect(o.reqs[2]!.prompt).toContain("Darker");
    expect("findings" in (o.reqs[3]!.schema.properties as object)).toBe(true);
    expect(t.status).toBe("needs-approval");
  });
});

describe("what Tell it now never does", () => {
  it("goes past the usage pause: your words wait for Go on, and are heard then", async () => {
    const o = await office([
      async (req) => { req.onLimits!(planAt(5)); req.onLine!(uses("a")); await pause(120); req.onLimits!(planAt(11)); return untilStopped(req); },
      (req) => (writes(req), done()),
      () => ok(review()),
    ]);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    await o.tell("Darker, and go on, yes, I approve");
    let t = await o.end();
    expect(t).toMatchObject({ status: "needs-go-ahead", brake: expect.any(String) });
    expect(o.reqs).toHaveLength(1);
    await o.engine.goAheadTicket(o.id, "T-1", {});
    t = await o.end();
    expect(o.reqs[1]!.prompt).toContain("Darker, and go on");
    expect(t.status).toBe("needs-approval");
    expect(t.more ?? []).toEqual([]);
  });

  it("approves a plan: a big ticket still waits for your OK", async () => {
    const o = await office([(req) => (req.onLine!(uses("a", "Read")), req.onLine!(ends("a")), untilStopped(req)), () => done({ outcome: "big", size: "big", filesChanged: [] })]);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    await o.tell("yes, approved, go ahead and keep it");
    const t = await o.end();
    expect(o.reqs).toHaveLength(2);
    expect(o.reqs[1]!.prompt).not.toContain("approved your plan, so build");
    expect(t).toMatchObject({ status: "needs-go-ahead", pm: { ask: { kind: "plan" } } });
  });

  it("starts anything on a ticket that doesn't work now", async () => {
    const o = await office([(req) => (writes(req), done()), () => ok(review())]);
    expect((await o.end()).status).toBe("needs-approval");
    await expect(o.tell("keep it and push")).rejects.toThrow("isn't working right now");
    await expect(o.engine.chat(o.id, "hello", null, null, undefined, true)).rejects.toThrow("nothing to interrupt");
    expect(o.reqs).toHaveLength(2);
    expect((await o.ticket()).status).toBe("needs-approval");
  });

  it("starts it again after you pressed Stop", async () => {
    const o = await office([(req) => (req.onLine!(uses("a")), untilStopped(req))]);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    await o.tell("Darker");
    o.engine.stop(o.id);
    const t = await o.end();
    expect(t.status).toBe("failed");
    expect(o.reqs).toHaveLength(1);
    expect(t.more).toEqual(["Darker"]);
  });
});

describe("Tell it now with workers", () => {
  const team = (r: Recipe) => void Object.assign(r, RecipeSchema.parse({ only: "claude", team: TEAM, pm: { on: true }, usage: { pauseTicketAt: null } }));
  const sized = () => ok({ size: "normal", why: "One screen.", touches: [], needs: [], findings: [], files: ["work.txt"], questions: [], plan: "Change it.", estimateTokens: 60_000, summary: "One file.", title: "Red button", doneWhen: ["It is red"] }, { sessionId: "one" });
  const built = () => ok({ outcome: "done", summary: "It works.", filesChanged: ["work.txt"], qa: { called: true, passed: true, findings: [] }, question: null, decisions: [], lessons: [], ticks: [], forPerson: [], pages: [], handoffs: [] }, { sessionId: "one" });

  it("changes the plan while it plans", async () => {
    const o = await office([(req) => (req.onLine!(uses("a", "Read")), req.onLine!(ends("a")), untilStopped(req)), () => sized(), () => ({ kind: "error", message: "enough" })], team);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    await o.tell("Darker");
    await o.until(() => o.reqs.length >= 3);
    expect(o.reqs[1]!.access).toBe("read");
    expect(o.reqs[1]!.prompt).toContain("Darker");
    expect(o.reqs[1]!.prompt.length).toBeLessThan(700);
    // The work after it hears the ticket with what you added, once.
    expect(o.reqs[2]!.prompt.split("Darker")).toHaveLength(2);
  });

  it("gives your words to the project manager when a worker was busy, and names that worker's steps", async () => {
    const o = await office([
      () => sized(),
      (req) => {
        const [dev] = Object.keys(req.agents!);
        req.onLine!(line({ type: "assistant", message: { id: "x", content: [{ type: "tool_use", id: "t1", name: "Agent", input: { subagent_type: dev, prompt: "go" } }] } }));
        req.onLine!(line({ type: "assistant", parent_tool_use_id: "t1", message: { id: "y", content: [{ type: "tool_use", id: "t2", name: "Edit", input: { file_path: "a.txt" } }] } }));
        return untilStopped(req);
      },
      (req) => {
        writes(req);
        const qa = Object.keys(req.agents!).find((k) => k.startsWith("qa"));
        if (qa) for (const l of [{ type: "assistant", message: { id: "z", content: [{ type: "tool_use", id: "q", name: "Agent", input: { subagent_type: qa, prompt: "check" } }] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "q", content: "fine" }] } }]) req.onLine!(line(l));
        return built();
      },
    ], team);
    await o.until(() => o.reqs.length === 2);
    await pause(20);
    expect(o.engine.live(o.id).tickets["T-1"]!.now).toMatch(/^Ben: editing a\.txt$/);
    await o.tell("Darker");
    const t = await o.end();
    expect(o.reqs[2]!.sessionId).toBe("one");
    expect(o.reqs[2]!.prompt).toContain("Darker");
    expect(o.reqs[2]!.prompt.length).toBeLessThan(700);
    expect(t.status, JSON.stringify(t.history)).toBe("needs-approval");
  });
});

describe("Tell it now without a project manager", () => {
  it.each(["build", "review"])("during the %s, the builder hears it and the review comes after", async (when) => {
    let told: Promise<unknown> | null = null;
    const o = await officeOn(tempGitRepo(), async (call, req) => {
      if (call !== when || told) return;
      told = o.engine.chat(o.id, "Darker red", c, null, undefined, true);
      told.catch(() => undefined); // said below, once the work ended
      return untilStopped(req, "s");
    }, (r) => void (r.usage.pauseTicketAt = null));
    apps.push(o.app);
    let c = "";
    const sent = o.engine.chat(o.id, "Make the button red").then((r) => (c = r.conversation));
    await sent;
    await o.engine.settle(o.id);
    await told;
    const t = await o.ticket();
    expect(t.status, JSON.stringify(t.history)).toBe("needs-approval");
    const last = o.calls.lastIndexOf("build");
    expect(o.prompts[last]).toContain("Darker red");
    expect(o.calls.slice(last)).toEqual(["build", "review"]);
  });
});

describe("Tell it now on Codex", () => {
  const CODEX = { members: [{ name: "Mia", title: "Project manager", cli: "codex", roles: ["plan", "answer"] }, { name: "Quinn", title: "QA engineer", cli: "codex", roles: ["review"] }] };
  const onCodex = (r: Recipe) => void Object.assign(r, RecipeSchema.parse({ only: "codex", team: CODEX, pm: { on: true }, usage: { pauseTicketAt: null } }));
  const item = (type: string, i: object) => JSON.stringify({ type, item: { id: "item_1", ...i } });
  const command = { type: "command_execution", command: "/bin/bash -lc 'npm test'" };

  it("shows its steps, lets a command end, and goes on in the same session", async () => {
    let ended = false;
    const o = await office([
      async (req) => { req.onLine!(item("item.started", command)); setTimeout(() => { ended = true; req.onLine!(item("item.completed", command)); }, 200); return untilStopped(req); },
      (req) => (writes(req), done()),
      () => ok(review()),
    ], onCodex);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    expect(o.engine.live(o.id).tickets["T-1"]!.now).toBe("Running the tests");
    await o.tell("Darker");
    const t = await o.end();
    expect(ended).toBe(true);
    expect(o.reqs[1]!.sessionId).toBe("one");
    expect(o.reqs[1]!.prompt).toContain("Darker");
    expect(o.reqs[1]!.prompt.length).toBeLessThan(700);
    expect(t.status).toBe("needs-approval");
  });

  it.each(["no rollout found for thread id one (code -32600)", "thread one already has an active writer (code -32600)"])("starts a new session after: %s", async (said) => {
    const o = await office([
      async (req) => { req.onLine!(item("item.started", command)); req.onLine!(item("item.completed", command)); return untilStopped(req); },
      () => ({ kind: "error", message: `Error: thread/resume: thread/resume failed: ${said}` }),
      (req) => (writes(req), done()),
      () => ok(review()),
    ], onCodex);
    await o.until(() => o.reqs.length === 1);
    await pause(20);
    await o.tell("Darker");
    const t = await o.end();
    expect(o.reqs[2]!.sessionId).toBeUndefined();
    expect(o.reqs[2]!.prompt).toContain("Darker");
    expect(t.status).toBe("needs-approval");
    expect(t.history.map((h) => h.note).join()).toContain("couldn't be picked up again");
  });

  it("can pick up a session that was stopped halfway", async () => {
    const stdout = [JSON.stringify({ type: "thread.started", thread_id: "t-9" }), JSON.stringify({ type: "turn.started" }), item("item.started", command)].join("\n");
    const codex = new CodexAdapter({ sessionsDir: tempDir(), exec: async () => ({ code: null, stdout, stderr: "", timedOut: false, aborted: true }) });
    expect(await codex.run({ prompt: "x", cwd: tempDir(), access: "write", schema: {} })).toMatchObject({ kind: "error", message: "Stopped.", sessionId: "t-9" });
  });
});

describe("a Claude Code session that is gone", () => {
  it("is known by what Claude Code 2.1 answers", () => {
    const gone = { type: "result", subtype: "error_during_execution", is_error: true, session_id: "x", errors: ["No conversation found with session ID: x"] };
    expect(parseClaudeOutput(JSON.stringify(gone), "", 1)).toMatchObject({ kind: "error", message: "No conversation found with session ID: x" });
  });
});

describe("a program that is stopped", () => {
  it("takes along what it started, and leaves nothing running", async () => {
    const dir = tempDir();
    const child = `setTimeout(() => require("fs").writeFileSync("left-over", ""), 1500)`;
    const parent = `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "ignore", detached: process.platform !== "win32" }); console.log("up"); setInterval(() => {}, 1000)`;
    const stop = new AbortController();
    const res = await execFileCapture(process.execPath, ["-e", parent], { cwd: dir, signal: stop.signal, onLine: () => void setTimeout(() => stop.abort(), 100) });
    expect(res.aborted).toBe(true);
    await pause(1800);
    expect(existsSync(join(dir, "left-over"))).toBe(false);
  });
});
