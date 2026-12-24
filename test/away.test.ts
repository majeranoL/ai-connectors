import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { awayStop, newAway } from "../src/core/away.js";
import type { LimitReading } from "../src/core/usage.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, ok, planAt, tempDir, tempGitRepo, ticketForm, work } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

const now = new Date("2026-12-24T10:00:00Z");
const reading = (...w: Array<[string, number, number?]>): LimitReading => ({ at: now.toISOString(), windows: w.map(([name, usedPercent, windowMinutes]) => ({ name, usedPercent, windowMinutes: windowMinutes ?? null, resetsAt: "2026-12-24T12:00:00Z" })) });

describe("when the line stops by itself", () => {
  it("is at your percentage of the 5-hour limit, for any AI at work", () => {
    const a = newAway({});
    expect(awayStop(a, ["claude"], { claude: reading(["five_hour", 49]) }, 80, now)).toBeNull();
    expect(awayStop(a, ["claude"], { claude: reading(["five_hour", 50]) }, 80, now)).toMatch(/50% of its 5-hour limit/);
    expect(awayStop(a, ["codex"], { codex: reading(["primary", 60, 300]) }, 80, now)).toMatch(/5-hour limit/);
    expect(awayStop(a, ["codex"], { claude: reading(["five_hour", 90]) }, 80, now)).toBeNull();
    expect(awayStop(newAway({ at: 70 }), ["claude"], { claude: reading(["five_hour", 60]) }, 80, now)).toBeNull();
  });

  it("is at your warning level of a weekly limit, and never at one that has reset", () => {
    const a = newAway({});
    expect(awayStop(a, ["claude"], { claude: reading(["five_hour", 5], ["seven_day", 79]) }, 80, now)).toBeNull();
    expect(awayStop(a, ["claude"], { claude: reading(["five_hour", 5], ["seven_day", 80]) }, 80, now)).toMatch(/80% of its weekly limit/);
    expect(awayStop(a, ["claude"], { claude: reading(["five_hour", 99]) }, 80, new Date("2026-12-24T12:00:01Z"))).toBeNull();
  });

  it("is after your number of tickets when an AI gives no percentage, or after two failures", () => {
    const a = { ...newAway({ tickets: 2 }), started: 2, used: new Set(["claude"]) };
    expect(awayStop(a, ["claude"], { claude: reading(["five_hour", 5]) }, 80, now)).toBeNull();
    expect(awayStop(a, ["claude"], {}, 80, now)).toMatch(/started 2 tickets/);
    expect(awayStop({ ...a, started: 1 }, ["claude"], {}, 80, now)).toBeNull();
    expect(awayStop({ ...newAway({}), failed: 2 }, [], {}, 80, now)).toMatch(/failed/);
  });

  it("takes whole numbers only", () => {
    for (const bad of [{ at: 0 }, { at: 101 }, { at: "x" }, { tickets: 0 }, { tickets: 2.5 }]) expect(() => newAway(bad)).toThrow("whole number");
  });
});

/** Every build makes a file of its own, so two tickets never clash unless they are told to. */
const open = async (o: { percent?: () => number; before?: (req: StepRequest, n: number) => Promise<unknown> | void; auto?: boolean; file?: (n: number) => string } = {}) => {
  const awake: boolean[] = [];
  let live = 0, most = 0;
  const got = await officeOn(tempGitRepo(), async (call, req, n) => {
    if (call !== "build") return;
    most = Math.max(most, ++live);
    const p = o.percent?.();
    if (p !== undefined) req.onLimits?.(planAt(p));
    await o.before?.(req, n);
    live--;
    if (req.signal?.aborted) return { kind: "error", message: "Stopped.", ...(p === undefined ? {} : { limits: planAt(p) }) };
    const file = o.file?.(n) ?? `f${n}.txt`;
    writeFileSync(join(req.cwd, file), `build ${n}\n`);
    return ok(work({ summary: `Did ${n}`, filesChanged: [file] }), p === undefined ? {} : { limits: planAt(p) });
  }, (r) => { r.approvePlan = false; r.only = "claude"; if (o.auto) r.tickets = { autoShip: true }; }, { keepAwake: (on) => awake.push(on) });
  apps.push(got.app);
  const add = async (n: number) => { for (let i = 0; i < n; i++) await got.engine.createTicket(got.id, { ...ticketForm, title: `Ticket ${i + 1}` }); };
  const line = async () => (await got.engine.tickets(got.id)).tickets.map((t) => `${t.id} ${t.status}`).reverse();
  return { ...got, awake, add, line, most: () => most };
};

describe("tickets while you're away", () => {
  it("go on past one that waits for you, one at a time, each from your main code, and keep nothing", async () => {
    const o = await open({ percent: () => 10 });
    await o.add(3);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 new", "T-3 new"]);
    const head = o.git("rev-parse", "HEAD");
    expect(await o.engine.setAway(o.id, { on: true })).toMatchObject({ on: true, at: 50, tickets: 3 });
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 needs-approval", "T-3 needs-approval"]);
    expect([o.most(), o.git("rev-parse", "HEAD"), o.awake.at(-1), o.awake.includes(true)]).toEqual([1, head, false, true]);
    const runs = await o.runs();
    expect(new Set(runs.map((r) => r.worktree!.base))).toEqual(new Set([head]));
    expect(existsSync(join(runs[0]!.worktree!.path, "f3.txt")) && !existsSync(join(runs[0]!.worktree!.path, "f1.txt"))).toBe(true);

    // Kept one after the other. The rest then say your code moved on, and are tested again once brought up to date.
    await o.engine.approveTicket(o.id, "T-1", {});
    const two = (await o.ticket(2)).run!;
    expect((await o.engine.changes(o.id, two))).toMatchObject({ behind: true, clash: false });
    expect(await o.engine.catchUp(o.id, two)).toMatchObject({ conflicts: 0 });
    expect((await o.engine.changes(o.id, two))).toMatchObject({ behind: false, files: [{ path: "f2.txt" }] });
    await o.engine.approveTicket(o.id, "T-3", {});
    await o.engine.approveTicket(o.id, "T-2", {});
    expect(["f1.txt", "f2.txt", "f3.txt"].map((f) => existsSync(join((await_path(o)), f)))).toEqual([true, true, true]);
  }, 60_000);
  const await_path = (o: Awaited<ReturnType<typeof open>>) => o.git("rev-parse", "--show-toplevel");

  it("never ship by themselves, not even with shipping without asking on", async () => {
    const o = await open({ percent: () => 10, auto: true });
    await o.engine.setAway(o.id, { on: true });
    await o.add(2);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 needs-approval"]);
    await o.engine.setAway(o.id, { on: false });
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 needs-approval"]);
  }, 60_000);

  it("stop in the middle of one at your percentage, with its work saved, and stay stopped", async () => {
    let p = 20;
    const o = await open({ percent: () => (p += 20) });
    await o.engine.setAway(o.id, { on: true, at: 55 });
    await o.add(3);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 needs-go-ahead", "T-3 new"]);
    const t = await o.ticket(2), view = (await o.engine.tickets(o.id)).away;
    expect([t.brake, view.on, view.ended]).toEqual([expect.stringMatching(/reached 55%/), false, expect.stringMatching(/reached 55%/)]);
    await expect(o.engine.setAway(o.id, { on: true, at: 55 })).rejects.toThrow("60% of its 5-hour limit");
    // Go on is yours: it isn't held at that percentage any more.
    await o.engine.goAheadTicket(o.id, "T-2", {});
    await o.engine.settle(o.id);
    expect((await o.ticket(2)).status).toBe("needs-approval");
  }, 60_000);

  it("stop after your number of tickets when no percentage comes", async () => {
    const o = await open();
    await o.engine.setAway(o.id, { on: true, tickets: 2 });
    await o.add(3);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 needs-approval", "T-3 new"]);
    expect((await o.engine.tickets(o.id)).away.ended).toMatch(/started 2 tickets/);
  }, 60_000);

  it("let you keep a finished one while the next is being built: it goes in as soon as that ends, before another starts", async () => {
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    const o = await open({ percent: () => 10, before: (_r, n) => (n === 2 ? held : undefined) });
    await o.engine.setAway(o.id, { on: true });
    await o.add(3);
    for (let i = 0; i < 200 && (await o.ticket(2)).status !== "in-progress"; i++) await new Promise((r) => setTimeout(r, 25));
    let done = false;
    const kept = o.engine.approveTicket(o.id, "T-1", {}).then((t) => { done = true; return t; });
    await new Promise((r) => setTimeout(r, 300));
    expect([done, (await o.ticket(3)).status]).toEqual([false, "new"]);
    go();
    expect((await kept).status).toBe("shipped");
    await o.engine.settle(o.id);
    const three = (await o.runs()).find((r) => r.task.startsWith("T-3"))!;
    expect(existsSync(join(three.worktree!.path, "f1.txt"))).toBe(true);
  }, 60_000);

  it("wait for you as before once it's off, and it is off in a new start", async () => {
    const o = await open({ percent: () => 10 });
    await o.engine.setAway(o.id, { on: true });
    await o.engine.setAway(o.id, { on: false });
    await o.add(2);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 new"]);
    await o.engine.setAway(o.id, { on: true });
    await o.engine.settle(o.id);
    const again = await o.start();
    apps.push(again);
    expect((await again.engine.tickets(o.id)).away.on).toBe(false);
  }, 60_000);

  it("need git, because without it nothing is kept apart", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "a.txt"), "a\n");
    const o = await open();
    const { id } = await o.engine.addProject(dir);
    await expect(o.engine.setAway(id, { on: true })).rejects.toThrow("needs git");
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("a\n");
  }, 60_000);
});
