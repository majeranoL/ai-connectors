import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import type { ExecOptions } from "../src/adapters/process.js";
import { limitUsed } from "../src/core/brake.js";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore } from "../src/core/store.js";
import { type LimitReading, UsageStore } from "../src/core/usage.js";
import type { AppServer } from "../src/desktop/server.js";
import { blocking, FakeAgent, officeOn, ok, planAt, review, tempGitRepo, ticketForm, work } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

/** Works while its limit goes through these percentages, as Claude Code would: it ends the moment it is stopped. */
const works = (percents: number[], then: (req: StepRequest) => StepOutcome, sessionId = "one") => (req: StepRequest): StepOutcome => {
  for (const p of percents) {
    if (req.signal?.aborted) break;
    writeFileSync(join(req.cwd, "work.txt"), `at ${p}%\n`);
    req.onLimits?.(planAt(p));
  }
  return req.signal?.aborted ? { kind: "error", message: "Stopped.", sessionId } : then(req);
};

describe("Claude Code's readings", () => {
  const line = (o: object) => JSON.stringify({ session_id: "s1", ...o });
  const event = (utilization: number) => line({ type: "rate_limit_event", rate_limit_info: { status: "allowed", rateLimitType: "five_hour", resetsAt: 1798000000, unifiedWindows: { five_hour: { utilization, resetsAt: 1798000000 } } } });
  const stream = [line({ type: "system", subtype: "init" }), event(0.05), line({ type: "assistant", message: { id: "m1", usage: { input_tokens: 700, output_tokens: 5 }, content: [{ type: "text", text: 'about "rate_limit_event"' }] } }), event(0.1)];
  const exec = async (_c: string, _a: string[], o: ExecOptions) => {
    stream.forEach((l) => o.onLine?.(l));
    return { code: null, stdout: stream.join("\n"), stderr: "", timedOut: false, aborted: true };
  };
  const req = { prompt: "x", cwd: ".", access: "write" as const, schema: {} };

  it("come through while it works, and a session that was stopped can be picked up", async () => {
    const seen: LimitReading[] = [], lines: string[] = [];
    const out = await new ClaudeAdapter({ exec }).run({ ...req, onLimits: (r) => seen.push(r), onLine: (l) => lines.push(l) });
    expect(seen.map((r) => r.windows[0]!.usedPercent)).toEqual([5, 10]);
    expect(lines).toHaveLength(4);
    expect(out).toMatchObject({ kind: "error", message: "Stopped.", sessionId: "s1", use: { fresh: 700 }, limits: { windows: [{ name: "five_hour", usedPercent: 10 }] } });
  });

  it("aren't read from a session on another provider", async () => {
    const seen: LimitReading[] = [];
    const provider = { id: "p", label: "P", anthropicUrl: "https://p.example", models: ["m"] } as never;
    await new ClaudeAdapter({ exec, provider, env: {} }).run({ ...req, onLimits: (r) => seen.push(r) });
    expect(seen).toEqual([]);
  });
});

const TEAM = { members: [
  { name: "Mia", title: "Project manager", agent: "claude", roles: ["plan", "answer"] },
  { name: "Ben", title: "Developer", agent: "claude", roles: ["code"] },
  { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
] };
const pro = (extra: object = {}) => Recipe.parse({ only: "claude", team: TEAM, pm: { on: true, qaModel: "haiku" }, saving: { on: true, oneSession: true, lightStart: true }, ...extra });
const done = (over: object = {}) => ok({ outcome: "done", size: "normal", why: "One screen.", touches: [], plan: "Change it.", questions: [], estimateTokens: 60_000, summary: "It works.", filesChanged: ["work.txt"], decisions: [], lessons: [], ...over }, { sessionId: "one" });
const runner = (claude: FakeAgent) => new Runner({ repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") }, retryWaitsMs: [0, 0] });
const ticket = { ticket: true, pm: { size: null } };

describe("a ticket in one session", () => {
  it("stops at 5%, keeps its work, and goes on in the same session with 5% more", async () => {
    const claude = new FakeAgent("claude").then(works([5, 8, 10, 11], () => done()));
    const r = runner(claude);
    const paused = await r.start("T-1", pro(), ticket);
    expect(paused).toMatchObject({ status: "paused", brake: { ask: expect.stringMatching(/^This ticket has used 5% of your 5-hour limit, from 5% to 10%\./) } });
    expect(paused.resumeAt ?? null).toBeNull();
    expect(readFileSync(join(paused.worktree!.path, "work.txt"), "utf8")).toBe("at 10%\n");
    expect(claude.calls).toHaveLength(1);

    claude.then(works([10, 14, 15], () => done()));
    const again = await r.resume(paused.id, { approve: true });
    expect(claude.calls[1]!.sessionId).toBe("one");
    expect(claude.calls[1]!.prompt).toMatch(/^Go on with the ticket/);
    expect(claude.calls[1]!.prompt).not.toContain("Work the ticket to the end now");
    expect(again.brake!.ask).toMatch(/used 10% of your 5-hour limit/);

    claude.then(works([15, 16], () => done()), () => ok(review()));
    const end = await r.resume(paused.id, { approve: true, feedback: "Keep the logo" });
    expect(claude.calls[2]!.prompt).toContain("Keep the logo");
    expect(end).toMatchObject({ status: "done", brake: { ask: null } });
  });

  it("lets a session that already finished count, and stops before the next one starts", async () => {
    // The last reading came too late to stop the session, which had its answer ready.
    const claude = new FakeAgent("claude").then((req) => (works([5, 10], () => done())(req), done()));
    const r = runner(claude);
    const paused = await r.start("T-1", pro(), ticket);
    expect(paused).toMatchObject({ status: "paused", pm: { stage: "qa" } });
    expect(claude.calls).toHaveLength(1);
    claude.then(() => ok(review()));
    expect((await r.resume(paused.id, { approve: true })).status).toBe("done");
    expect(claude.calls).toHaveLength(2);
  });

  it("stops QA's check too, and has it check again after your yes", async () => {
    const claude = new FakeAgent("claude").then(works([5, 9], () => done()), works([9, 10], () => ok(review()), "qa"));
    const r = runner(claude);
    const paused = await r.start("T-1", pro(), ticket);
    expect(paused).toMatchObject({ status: "paused", pm: { stage: "qa", ask: null }, brake: { ask: expect.any(String) } });
    claude.then(() => ok(review()));
    expect((await r.resume(paused.id, { approve: true })).status).toBe("done");
  });

  it("still tells the team what QA found when it stopped before the fix", async () => {
    const claude = new FakeAgent("claude").then(works([5, 9], () => done()), (req) => (works([10], () => done())(req), ok(review([blocking("The button is red.")]))));
    const r = runner(claude);
    const paused = await r.start("T-1", pro(), ticket);
    expect(paused.status).toBe("paused");
    claude.then(() => done(), () => ok(review()));
    expect((await r.resume(paused.id, { approve: true })).status).toBe("done");
    expect(claude.calls[2]!.prompt).toContain("The button is red.");
  });

  it("leaves chat and other runs alone, and tickets with the brake off", async () => {
    for (const [recipe, extra, used] of [[pro(), { pm: { size: null } }, null], [pro({ usage: { pauseTicketAt: null } }), ticket, { used: 35, of: null }]] as const) {
      const claude = new FakeAgent("claude").then(works([5, 40], () => done()), () => ok(review()));
      const state = await runner(claude).start("T-1", recipe, extra);
      // With the brake off it only counts, so the ticket can say what it used.
      expect([state.status, limitUsed(state.brake)]).toEqual(["done", used]);
    }
  });

  it("counts the first answer too, from a reading of just before, but not from an older one", async () => {
    for (const [minutes, status] of [[2, "paused"], [60, "done"]] as const) {
      const claude = new FakeAgent("claude").then(works([10], () => done()), () => ok(review()));
      const repoDir = tempGitRepo();
      await new UsageStore(join(repoDir, ".ai-connectors")).record("claude", { ...planAt(5), at: new Date(Date.now() - minutes * 60_000).toISOString() });
      const state = await new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") } }).start("T-1", pro(), ticket);
      expect(state.status).toBe(status);
      if (status === "paused") expect(state.brake!.ask).toContain("from 5% to 10%");
    }
  });

  it("goes by your own number", async () => {
    const claude = new FakeAgent("claude").then(works([5, 10, 16, 17], () => done()));
    expect((await runner(claude).start("T-1", pro({ usage: { pauseTicketAt: 12 } }), ticket)).brake!.ask).toContain("used 12%");
  });
});

/** The app with a classic team and the brake on; the first build moves the limit from 5% to 10%. */
async function atBrake(build: (req: StepRequest) => StepOutcome = works([5, 10], () => ok(work())), dir = tempGitRepo()) {
  const o = await officeOn(dir, (call, req, nth) => (call === "build" && nth === 1 ? build(req) : undefined), (r) => void (r.usage.pauseTicketAt = 5));
  apps.push(o.app);
  await o.engine.createTicket(o.id, ticketForm);
  await o.engine.settle(o.id);
  return { ...o, dir };
}

describe("a ticket at the brake in the app", () => {
  it("waits for you, and Go on doesn't pay for the plan again", async () => {
    const { engine, id, ticket, calls } = await atBrake();
    expect(await ticket()).toMatchObject({ status: "needs-go-ahead", column: "you", brake: expect.stringContaining("from 5% to 10%") });
    const plans = calls.filter((c) => c === "plan").length;
    await engine.goAheadTicket(id, "T-1", { note: "Use the brand blue" });
    await engine.settle(id);
    expect(await ticket()).toMatchObject({ status: "needs-approval", brake: null });
    expect(calls.filter((c) => c === "plan")).toHaveLength(plans);
  });

  it("passes a note on when it goes on without PM mode", async () => {
    const { engine, id, prompts } = await atBrake();
    await engine.goAheadTicket(id, "T-1", { note: "Use the brand blue" });
    await engine.settle(id);
    expect(prompts.at(-2)).toContain("Use the brand blue");
  });

  it("stays where it is when the app starts again", async () => {
    const { app, engine, start, id, ticket, calls } = await atBrake();
    const before = calls.length;
    await engine.stopAll();
    await app.close();
    apps.splice(0);
    const again = await start();
    apps.push(again);
    await again.engine.projects();
    await new Promise((r) => setTimeout(r, 300));
    await again.engine.settle(id);
    expect(calls).toHaveLength(before);
    expect((await again.engine.tickets(id)).tickets[0]!.status).toBe("needs-go-ahead");
    void ticket;
  });

  it("Stop here ends it, keeps the work and says where", async () => {
    const { engine, id, ticket, runs, dir } = await atBrake();
    await engine.stopHere(id, "T-1");
    const run = (await runs())[0]!;
    const t = await ticket();
    expect(t.status).toBe("closed");
    expect(t.history.at(-1)!.note).toBe(`Closed. The work so far is saved on ${run.worktree!.branch}.`);
    expect(t.saved).toMatchObject([{ branch: run.worktree!.branch, files: 1, finished: false }]);
    expect(readFileSync(join(run.worktree!.path, "work.txt"), "utf8")).toBe("at 10%\n");
    expect(existsSync(join(dir, "work.txt"))).toBe(false);
    expect((await new RunStore(dir).load(run.id)).changes ?? null).toBeNull();
  });

  it("covers a ticket from the chat, where typing stop here stops it too, but not a question", async () => {
    const o = await officeOn(tempGitRepo(), (call, req) => (call === "build" || call === "answer" ? works([5, 10], () => ok(work({ summary: "Because it is." })))(req) : undefined), (r) => void (r.usage.pauseTicketAt = 5));
    apps.push(o.app);
    await o.engine.chat(o.id, "Why is the button blue?");
    await o.engine.settle(o.id);
    const asked = (await o.runs())[0]!;
    expect([asked.status, asked.brake]).toEqual(["done", undefined]);
    const { conversation } = await o.engine.chat(o.id, "Make the login button red");
    await o.engine.settle(o.id);
    expect(await o.ticket()).toMatchObject({ status: "needs-go-ahead", brake: expect.any(String) });
    const before = o.calls.length;
    await o.engine.chat(o.id, "Stop here.", conversation);
    await o.engine.settle(o.id);
    expect(await o.ticket()).toMatchObject({ status: "closed", saved: [{ files: 1 }] });
    expect(o.calls).toHaveLength(before);
  });

  it("Stop here says so when no file changed yet, and is only for a ticket at the brake", async () => {
    const { engine, id, ticket } = await atBrake((req) => (req.onLimits?.(planAt(5)), req.onLimits?.(planAt(10)), { kind: "error", message: "Stopped." }));
    await engine.stopHere(id, "T-1");
    expect((await ticket()).history.at(-1)!.note).toBe("Closed. It hadn't changed any files yet.");
    await engine.createTicket(id, ticketForm);
    await engine.settle(id);
    await expect(engine.stopHere(id, "T-2")).rejects.toThrow("isn't waiting at the usage brake");
  });
});

describe("what a ticket shows of the limit while it works", () => {
  it.each([["on", 5, { used: 3, of: 5 }], ["off", null, { used: 3, of: null }]])("moves with each reading, with the brake %s", async (_word, share, last) => {
    const seen: unknown[] = [];
    const look = async () => void seen.push((await o.ticket()).limit);
    const o = await officeOn(tempGitRepo(), async (call, req, nth) => {
      if (call !== "build" || nth > 1) return;
      await look();
      for (const p of [10, 11, 13]) (req.onLimits?.(planAt(p)), await look());
    }, (r) => void (r.usage.pauseTicketAt = share));
    apps.push(o.app);
    await o.engine.createTicket(o.id, ticketForm);
    await o.engine.settle(o.id);
    // Nothing until the first reading, and nothing once it waits for you.
    expect(seen).toEqual([null, { ...last, used: 0 }, { ...last, used: 1 }, last]);
    expect(await o.ticket()).toMatchObject({ status: "needs-approval", limit: null });
  });
});
