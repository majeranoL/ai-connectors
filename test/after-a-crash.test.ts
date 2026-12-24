import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { RunStore, type RunState } from "../src/core/store.js";
import { type Ticket, TicketStore } from "../src/core/tickets.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, ok, planAt, tempGitRepo, ticketForm, work } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll(500);
    await a.close();
  }
});

const open = async (build: (req: StepRequest, nth: number) => Promise<StepOutcome | void> | StepOutcome | void = () => undefined) => {
  const dir = tempGitRepo();
  const o = await officeOn(dir, async (call, req, nth) => {
    if (call !== "build") return;
    const said = await build(req, nth);
    if (said) return said;
    writeFileSync(join(req.cwd, `f${nth}.txt`), `${nth}\n`);
    return ok(work({ summary: `Did ${nth}` }), { limits: planAt(5) });
  }, (r) => { r.approvePlan = false; r.only = "claude"; });
  apps.push(o.app);
  const add = async (n = 1) => { for (let i = 0; i < n; i++) await o.engine.createTicket(o.id, { ...ticketForm, title: `Ticket ${i + 1}` }); await o.engine.settle(o.id); };
  const line = async () => (await o.engine.tickets(o.id)).tickets.map((t) => `${t.id} ${t.status}`).reverse();
  /** What a crash leaves on the disk, and the app started again on it. */
  const crashed = async (run: Partial<RunState>, ticket: Partial<Ticket>) => {
    const runs = new RunStore(dir), tickets = new TicketStore(dir);
    const r = (await runs.list())[0]!;
    await runs.save({ ...r, ...run });
    await tickets.save({ ...(await tickets.get("T-1"))!, ...ticket });
    const again = await o.start();
    apps.push(again);
    await again.engine.projects();
    const look = async () => (await again.engine.tickets(o.id)).tickets.find((t) => t.id === "T-1")!;
    return { engine: again.engine, look };
  };
  return { ...o, dir, add, line, crashed };
};
const note = (t: Ticket) => t.history.at(-1)!.note;
const GONE = 2 ** 22 + 1;

describe("a ticket whose work a crash cut off", () => {
  it("waits for Try again, which goes on in the same run", async () => {
    const o = await open((_r, n) => (n === 1 ? { kind: "error", message: "x" } : undefined));
    await o.add();
    const run = (await o.runs())[0]!.id;
    const a = await o.crashed({ status: "running", pid: GONE }, { status: "in-progress" });
    expect(await a.look()).toMatchObject({ status: "failed", goesOn: true, run });
    expect(note(await a.look())).toContain("Try again goes on from there");
    await a.engine.retryTicket(o.id, "T-1");
    await a.engine.settle(o.id);
    expect(await a.look()).toMatchObject({ status: "needs-approval", run });
  }, 30_000);

  it("finds its run when the ticket didn't know it yet, but never one from before it started over", async () => {
    const o = await open((_r, n) => (n === 1 ? { kind: "error", message: "x" } : undefined));
    await o.add();
    const run = (await o.runs())[0]!.id;
    const a = await o.crashed({ status: "running", pid: GONE }, { status: "planning", run: null });
    expect(await a.look()).toMatchObject({ status: "failed", run });
    const at = new Date(Date.now() + 1000).toISOString();
    const b = await o.crashed({ status: "running", pid: GONE }, { status: "planning", run: null, history: [{ at, status: "new", note: "You started it over." }] });
    expect(await b.look()).toMatchObject({ status: "failed", run: null });
  }, 30_000);

  it("waits for your OK when its work was done", async () => {
    const o = await open();
    await o.add();
    const a = await o.crashed({}, { status: "pm-review", summary: undefined as never });
    expect(await a.look()).toMatchObject({ status: "needs-approval", summary: "Did 1" });
    expect((await a.engine.approveTicket(o.id, "T-1", {})).status).toBe("shipped");
  }, 30_000);

  it("isn't taken for one that still works because another program got its number after a restart of the computer", async () => {
    const o = await open((_r, n) => (n === 1 ? { kind: "error", message: "x" } : undefined));
    await o.add();
    const a = await o.crashed({ status: "running", pid: process.ppid, updatedAt: "2020-01-01T00:00:00.000Z" }, { status: "in-progress" });
    expect((await a.look()).status).toBe("failed");
    const b = await o.crashed({ status: "running", pid: process.ppid, updatedAt: new Date().toISOString() }, { status: "in-progress" });
    expect((await b.look()).status).toBe("in-progress");
  }, 30_000);

  it("stays as it is while it waits out a usage limit", async () => {
    const o = await open();
    await o.add();
    const a = await o.crashed({ status: "paused", resumeAt: new Date(Date.now() + 3_600_000).toISOString() }, { status: "in-progress" });
    expect((await a.look()).status).toBe("in-progress");
  }, 30_000);
});

describe("the line of tickets", () => {
  it("stops at your percentage while you're away, also when the first ticket gets there", async () => {
    let p = 45;
    const o = await open((req, n) => {
      req.onLimits?.(planAt((p += 10)));
      if (req.signal?.aborted) return { kind: "error", message: "Stopped.", limits: planAt(p) };
      writeFileSync(join(req.cwd, `f${n}.txt`), "x\n");
      return ok(work(), { limits: planAt(p) });
    });
    await o.engine.setAway(o.id, { on: true, at: 50 });
    await o.add(3);
    expect(await o.line()).toEqual(["T-1 needs-go-ahead", "T-2 new", "T-3 new"]);
    // You're back: the line goes on the usual way.
    o.engine.here(o.id);
    await o.engine.goAheadTicket(o.id, "T-1", {});
    await o.engine.settle(o.id);
    await o.engine.approveTicket(o.id, "T-1", {});
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 shipped", "T-2 needs-approval", "T-3 new"]);
  }, 30_000);

  it("stops after two failures in a row while you're away", async () => {
    const o = await open(() => ({ kind: "error", message: "Please run /login" }));
    await o.engine.setAway(o.id, { on: true });
    await o.add(4);
    expect(await o.line()).toEqual(["T-1 failed", "T-2 failed", "T-3 new", "T-4 new"]);
    expect((await o.engine.tickets(o.id)).away.ended).toMatch(/Two tickets in a row failed/);
  }, 30_000);

  it("waits with a ticket that waits out a usage limit, and goes on one at a time after", async () => {
    // The reset counts from the answer: on a slow computer a time picked before it could be over already.
    const o = await open((_r, n) => (n === 1 ? { kind: "limit", message: "You've hit your limit", limits: { at: new Date().toISOString(), windows: [{ name: "five_hour", usedPercent: 100, resetsAt: new Date(Date.now() + 4000).toISOString(), windowMinutes: 300 }] } } : undefined));
    await o.add(2);
    expect(await o.line()).toEqual(["T-1 in-progress", "T-2 new"]);
    for (let i = 0; i < 100 && (await o.ticket()).status !== "needs-approval"; i++) await new Promise((r) => setTimeout(r, 100));
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 new"]);
  }, 30_000);
});

describe("closing the app", () => {
  it("ends the AI that sorts out a clash, and leaves the ticket's work as it was", async () => {
    let started = false;
    const o = await open(async (req, n) => {
      if (n === 1) return void writeFileSync(join(req.cwd, "README.md"), "# theirs\n");
      started = true;
      while (!req.signal?.aborted) await new Promise((r) => setTimeout(r, 20));
      return { kind: "error", message: "Stopped." };
    });
    await o.add();
    writeFileSync(join(o.dir, "README.md"), "# mine\n");
    o.git("commit", "-qam", "Mine");
    const run = (await o.runs())[0]!;
    const cut = o.engine.catchUp(o.id, run.id).catch((e: Error) => e.message);
    while (!started) await new Promise((r) => setTimeout(r, 20));
    await o.engine.stopAll(5000);
    expect(await cut).toContain("Nothing changed");
    const c = await o.engine.changes(o.id, run.id);
    expect([c.diff.includes("<<<<<<<"), c.diff.includes("+# theirs")]).toEqual([false, true]);
  }, 30_000);
});
