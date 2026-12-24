import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { MAX_PARTS, readSplit } from "../src/core/goal.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, ok, planAt, tempGitRepo, ticketForm, work } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

const part = (n: number) => ({ title: `Part ${n}`, description: `Build part ${n} of the billing page so that people can use it on their own.`, acceptance: [`Part ${n} shows`] });
const LIST = { title: "Billing page", tickets: [part(1), part(2), part(3)] };

/** Each part writes a file of its own, and says which files it found. */
const open = async (o: { fail?: number; list?: unknown; build?: (part: number, req: StepRequest) => void } = {}) => {
  const seen: Record<number, string[]> = {}, splits: StepRequest[] = [];
  const got = await officeOn(tempGitRepo(), (call, req) => {
    if ("tickets" in ((req.schema as { properties?: object }).properties ?? {})) {
      splits.push(req);
      return ok(o.list ?? LIST, { tokens: 1234, limits: planAt(10) });
    }
    if (call !== "build") return;
    const n = Number(/Part (\d)/.exec(req.prompt)?.[1] ?? 9);
    seen[n] = [1, 2, 3].filter((i) => existsSync(join(req.cwd, `p${i}.txt`))).map((i) => `p${i}`);
    if (o.fail === n) return { kind: "error", message: "It broke." };
    if (o.build) o.build(n, req);
    else writeFileSync(join(req.cwd, `p${n}.txt`), `part ${n}\n`);
    return ok(work({ summary: `Did ${n}`, filesChanged: [`p${n}.txt`] }), { limits: planAt(10) });
  }, (r) => { r.approvePlan = false; r.only = "claude"; });
  apps.push(got.app);
  const line = async () => (await got.engine.tickets(got.id)).tickets.map((t) => `${t.id} ${t.status}`).reverse();
  const here = (f: string) => existsSync(join(got.git("rev-parse", "--show-toplevel"), f));
  const split = async () => { await got.engine.splitGoal(got.id, { message: "Build the billing page" }); await got.engine.settle(got.id); };
  const make = async (away: boolean) => { await split(); if (away) await got.engine.setAway(got.id, { on: true }); await got.engine.makeGoal(got.id, { tickets: LIST.tickets }); await got.engine.settle(got.id); };
  const run = async (n: number) => (await got.runs()).find((r) => r.id === undefined || r.task.startsWith(`T-${n} `))!;
  return { ...got, line, seen, splits, here, split, make, run };
};

describe("a goal as a list of tickets", () => {
  it("fits what the AI wrote to what a list takes", () => {
    expect(readSplit("no")).toBeNull();
    expect(readSplit({ title: "x", tickets: [] })).toBeNull();
    expect(readSplit({ title: "", tickets: Array(12).fill(part(1)) })).toMatchObject({ title: "Part 1", tickets: { length: MAX_PARTS } });
    expect(readSplit({ title: "x", tickets: [{ title: " ", description: "d", acceptance: [] }, { ...part(2), acceptance: [" a ", ""] }] })!.tickets).toEqual([{ ...part(2), acceptance: ["a"] }]);
  });

  it("takes one read-only call, waits for your OK, and starts nothing before it", async () => {
    const o = await open();
    await o.split();
    expect([o.splits.length, o.splits[0]!.access, await o.line()]).toEqual([1, "read", []]);
    expect(await o.engine.goal(o.id)).toMatchObject({ working: false, failed: null, draft: { title: "Billing page", tokens: 1234, tickets: LIST.tickets } });
    await expect(o.engine.splitGoal(o.id, { message: "Another" })).rejects.toThrow("waiting for your OK");
    await expect(o.engine.makeGoal(o.id, { tickets: [part(1), { ...part(2), acceptance: [] }] })).rejects.toThrow("Ticket 2: Add at least one");
    await expect(o.engine.makeGoal(o.id, { tickets: Array(9).fill(part(1)) })).rejects.toThrow("8 tickets");
    expect(await o.line()).toEqual([]);
    // Edited, reordered and with one taken out.
    const made = await o.engine.makeGoal(o.id, { tickets: [part(3), { ...part(1), title: "Part 1 but short" }] });
    expect(made.map((t) => [t.title, t.goal!.n, t.goal!.of])).toEqual([["Part 3", 1, 2], ["Part 1 but short", 2, 2]]);
    expect((await o.engine.goal(o.id)).draft).toBeNull();
    await o.engine.settle(o.id);
  }, 60_000);

  it("says so when no list comes back, and can be thrown away", async () => {
    const o = await open({ list: { nope: 1 } });
    await o.split();
    expect(await o.engine.goal(o.id)).toMatchObject({ failed: expect.stringMatching(/didn't come back as a list/), draft: null });
    await o.engine.dropGoal(o.id);
    expect((await o.engine.goal(o.id)).failed).toBeNull();
  }, 60_000);

  it("goes one at a time while you're here: the next starts from your code once you kept the one before", async () => {
    const o = await open();
    await o.make(false);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 new", "T-3 new"]);
    await o.engine.approveTicket(o.id, "T-1", {});
    await o.engine.settle(o.id);
    expect([await o.line(), o.seen[2], (await o.run(2)).stack]).toEqual([["T-1 shipped", "T-2 needs-approval", "T-3 new"], ["p1"], undefined]);
  }, 60_000);
});

describe("while you're away, each part builds on the one before", () => {
  it("and you keep them first to last, each with only its own changes", async () => {
    const o = await open();
    await o.make(true);
    expect([await o.line(), o.seen]).toEqual([["T-1 needs-approval", "T-2 needs-approval", "T-3 needs-approval"], { 1: [], 2: ["p1"], 3: ["p1", "p2"] }]);
    const three = await o.ticket(3), changes = await o.engine.changes(o.id, three.run!);
    expect([three.first, changes.files.map((f) => f.path), changes.clash, changes.behind]).toEqual(["T-2", ["p3.txt"], null, false]);
    expect((await o.ticket(1)).later).toEqual(["T-2", "T-3"]);
    await o.engine.approveTicket(o.id, "T-3", {}).catch(() => undefined);
    expect([(await o.ticket(3)).status, o.here("p3.txt")]).toEqual(["needs-approval", false]);
    await expect(o.engine.keep(o.id, three.run!)).rejects.toThrow("Keep T-2 first");
    await expect(o.engine.catchUp(o.id, three.run!)).rejects.toThrow("Keep T-2 first");
    for (const n of [1, 2, 3]) {
      await o.engine.approveTicket(o.id, `T-${n}`, {});
      expect(["p1.txt", "p2.txt", "p3.txt"].map(o.here)).toEqual([true, n > 1, n > 2]);
      expect(o.git("show", "--name-only", "--format=", "-m", "--first-parent", "HEAD")).toBe(`p${n}.txt`);
    }
  }, 60_000);

  it("and are undone last to first", async () => {
    const o = await open();
    await o.make(true);
    await o.engine.approveTicket(o.id, "T-1", {});
    expect((await o.engine.undoInfo(o.id, "T-1")).blocked).toMatch(/T-2 and T-3 are built on it. Throw away T-3 first/);
    await expect(o.engine.undoTicket(o.id, "T-1", { head: o.git("rev-parse", "HEAD") })).rejects.toThrow("T-3 first");
    await o.engine.approveTicket(o.id, "T-2", {});
    await o.engine.approveTicket(o.id, "T-3", {});
    for (const n of [3, 2, 1]) {
      const info = await o.engine.undoInfo(o.id, `T-${n}`);
      expect([n, info.blocked]).toEqual([n, null]);
      await o.engine.undoTicket(o.id, `T-${n}`, { head: info.head });
    }
    expect(["p1.txt", "p2.txt", "p3.txt"].map(o.here)).toEqual([false, false, false]);
  }, 60_000);

  it("and throwing one away takes the later ones along, or starts them again without it", async () => {
    const o = await open();
    await o.make(true);
    await expect(o.engine.closeTicket(o.id, "T-2")).rejects.toThrow("T-3 is built on T-2");
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 needs-approval", "T-3 needs-approval"]);
    const before = (await o.ticket(3)).run;
    await o.engine.closeTicket(o.id, "T-2", "restart");
    await o.engine.settle(o.id);
    const three = await o.ticket(3);
    expect([await o.line(), o.seen[3], three.run === before, three.first]).toEqual([["T-1 needs-approval", "T-2 closed", "T-3 needs-approval"], ["p1"], false, "T-1"]);
    await o.engine.closeTicket(o.id, "T-1", "close");
    expect(await o.line()).toEqual(["T-1 closed", "T-2 closed", "T-3 closed"]);
    expect(o.git("branch", "--list", "ai-connectors/*")).toBe("");
  }, 60_000);

  it("and one that fails holds the rest of its goal, not other tickets", async () => {
    const o = await open({ fail: 2 });
    await o.make(true);
    await o.engine.createTicket(o.id, { ...ticketForm, title: "Something else" });
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-approval", "T-2 failed", "T-3 new", "T-4 needs-approval"]);
    expect(o.seen[9]).toEqual([]);
  }, 60_000);

  it("and a fix to an earlier one after the later ones were built still goes in with them", async () => {
    const o = await open();
    await o.make(true);
    await o.engine.commentTicket(o.id, "T-1", [{ file: "p1.txt", line: 1, gone: false, code: "part 1", text: "Part 1 needs more." }]);
    await o.engine.settle(o.id);
    for (const n of [1, 2, 3]) await o.engine.approveTicket(o.id, `T-${n}`, {});
    expect((await o.line()).every((x) => x.endsWith("shipped"))).toBe(true);
  }, 60_000);
});
