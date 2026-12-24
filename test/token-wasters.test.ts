import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { smallReply } from "../src/core/chat.js";
import { ConversationStore } from "../src/core/conversation.js";
import { saveDraft } from "../src/core/goal.js";
import type { Recipe } from "../src/core/recipe.js";
import type { AppEngine } from "../src/desktop/engine.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, ok, planAt, tempGitRepo, ticketForm, work } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

/** Each build makes a file of its own. `before` says what else happens in it. */
const open = async (before: (req: StepRequest, n: number) => unknown = () => undefined, change: (r: Recipe) => void = () => {}) => {
  const dir = tempGitRepo();
  const o = await officeOn(dir, async (call, req, n) => {
    if (call !== "build") return;
    await before(req, n);
    if (req.signal?.aborted) return { kind: "error", message: "Stopped." };
    writeFileSync(join(req.cwd, `f${n}.txt`), `build ${n}\n`);
    return ok(work({ summary: `Did ${n}`, filesChanged: [`f${n}.txt`] }));
  }, (r) => { r.approvePlan = false; r.only = "claude"; change(r); });
  apps.push(o.app);
  const lineOf = async (e: AppEngine) => (await e.tickets(o.id)).tickets.map((t) => `${t.id} ${t.status}`).reverse();
  return {
    ...o, dir, lineOf,
    line: () => lineOf(o.engine),
    add: async (n: number, office?: string) => { for (let i = 0; i < n; i++) await o.engine.createTicket(o.id, { ...ticketForm, ...(office ? { office } : {}) }); },
    say: async (text: string, conversation: string | null = null) => { const r = await o.engine.chat(o.id, text, conversation); await o.engine.settle(o.id); return r; },
    last: async (conversation: string) => (await new ConversationStore(dir).load(conversation)).turns.at(-1)!,
    until: async (n: number, status: string) => { for (let i = 0; i < 400 && (await o.ticket(n)).status !== status; i++) await new Promise((r) => setTimeout(r, 25)); expect((await o.ticket(n)).status).toBe(status); },
    reopen: async () => { await o.engine.stopAll(); await o.app.close(); apps.splice(0); const again = await o.start(); apps.push(again); await again.engine.projects(); await again.engine.settle(o.id); return again.engine; },
  };
};
const OFFICES = (r: Recipe) => void (r.offices = [{ id: "dev", name: "Development", flow: "development" }, { id: "mobile", name: "Mobile", flow: "development" }] as Recipe["offices"]);

describe("a message that is nothing but a short reply", () => {
  it.each(["thanks", "Thank you so much!", "ok thanks", "thx 🙏", "salamat po"])("is a thank you: %s", (t) => expect(smallReply(t)).toBe("thanks"));
  it.each(["keep it", "Looks good!", "looks good, thanks", "Perfect 👍", "ok", "yes, keep it", "nice work, love it", "lgtm", "👍"])("is happy with it: %s", (t) => expect(smallReply(t)).toBe("fine"));
  it.each(["undo that", "Undo it please", "can you undo that?", "undo the last change", "undo"])("asks for Undo: %s", (t) => expect(smallReply(t)).toBe("undo"));
  it.each([
    "thanks, now make the button blue", "undo that color change", "undo the header and keep the rest", "keep it simple", "ok go ahead", "yes", "go on", "keep going",
    "looks good but the font is too small", "looks good?", "good, add a footer", "change it", "not good", "undo that lesson", "nice, pero gawing blue", "thanks\n- add a footer", "/do thanks", "@Mia thanks", "",
  ])("is left to the team: %s", (t) => expect(smallReply(t)).toBeNull());
});

describe("a short reply on a finished ticket", () => {
  it("starts no AI and keeps nothing: it points to the button", async () => {
    const o = await open();
    const { conversation } = await o.say("Make the login button red");
    expect((await o.ticket()).status).toBe("needs-approval");
    const calls = o.calls.length, head = o.git("rev-parse", "HEAD");
    for (const [text, answer] of [["looks good", /press Keep/], ["keep it", /press Keep/], ["thanks", /press Keep/], ["undo that", /Throw it away/]] as const) {
      expect(await o.say(text, conversation)).toMatchObject({ ticket: "T-1", run: null });
      expect(await o.last(conversation)).toMatchObject({ from: "ai", ticket: "T-1", aside: true, text: expect.stringMatching(answer) });
    }
    expect([o.calls.length, o.git("rev-parse", "HEAD"), await o.line()]).toEqual([calls, head, ["T-1 needs-approval"]]);
    expect((await o.ticket()).more ?? []).toEqual([]);
    // A real request still goes to the team.
    await o.say("thanks, now make the button blue", conversation);
    expect(o.calls.length).toBeGreaterThan(calls);
  }, 30_000);

  it("points to Undo once it is kept, and undoes nothing itself", async () => {
    const o = await open();
    const { conversation } = await o.say("Make the login button red");
    await o.engine.approveTicket(o.id, "T-1", {});
    const calls = o.calls.length, head = o.git("rev-parse", "HEAD");
    await o.say("undo that", conversation);
    expect((await o.last(conversation)).text).toMatch(/Press Undo/);
    await o.say("thanks", conversation);
    expect([o.calls.length, o.git("rev-parse", "HEAD"), existsSync(join(o.dir, "f1.txt")), await o.line()]).toEqual([calls, head, true, ["T-1 shipped"]]);
    await o.engine.undoTicket(o.id, "T-1", { head });
    await o.say("undo that", conversation);
    expect((await o.last(conversation)).text).toMatch(/undone already/);
    expect(o.calls.length).toBe(calls);
  }, 30_000);

  it("goes to the team when it isn't clear what it is about", async () => {
    const o = await open();
    const { conversation } = await o.say("Make the login button red");
    await o.say("Also make it bigger", conversation);
    // Undo that: the last addition, or all of it?
    let calls = o.calls.length;
    await o.say("undo that", conversation);
    expect(o.calls.length).toBeGreaterThan(calls);
    // After an answer, "looks good" may be a yes to what it said. A thank you is only that.
    await o.say("Why is the button red?", conversation);
    calls = o.calls.length;
    await o.say("thanks", conversation);
    expect(o.calls.length).toBe(calls);
    await o.say("Why is the button red?", conversation);
    calls = o.calls.length;
    await o.say("looks good", conversation);
    expect(o.calls.length).toBeGreaterThan(calls);
  }, 30_000);
});

describe("a ticket at its usage pause", () => {
  const brake = (req: StepRequest, n: number) => { if (n === 1) for (const p of [5, 10]) req.onLimits?.(planAt(p)); };
  const at5 = (r: Recipe) => void (r.usage.pauseTicketAt = 5);

  it("holds the next one, says so on it, also after a new start, and Go on lets the line go on", async () => {
    const o = await open(brake, at5);
    await o.add(2);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-go-ahead", "T-2 new"]);
    expect((await o.ticket(2)).held).toMatch(/T-1/);
    const e = await o.reopen();
    expect(await o.lineOf(e)).toEqual(["T-1 needs-go-ahead", "T-2 new"]);
    await e.goAheadTicket(o.id, "T-1", {});
    await e.settle(o.id);
    expect(await o.lineOf(e)).toEqual(["T-1 needs-approval", "T-2 new"]);
    await e.approveTicket(o.id, "T-1", {});
    await e.settle(o.id);
    expect(await o.lineOf(e)).toEqual(["T-1 shipped", "T-2 needs-approval"]);
  }, 30_000);

  it("lets the next one start once you stop it", async () => {
    const o = await open(brake, at5);
    await o.add(2);
    await o.engine.settle(o.id);
    await o.engine.stopHere(o.id, "T-1");
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 closed", "T-2 needs-approval"]);
  }, 30_000);

  it("holds nobody while you're away, as that switch says", async () => {
    const o = await open(brake, at5);
    await o.engine.setAway(o.id, { on: true });
    await o.add(2);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-go-ahead", "T-2 needs-approval"]);
    expect((await o.ticket(2)).held).toBeNull();
  }, 30_000);

  it("holds its own office's line only", async () => {
    const o = await open(brake, (r) => { at5(r); OFFICES(r); });
    await o.add(1);
    await o.engine.settle(o.id);
    await o.add(1);
    await o.add(1, "mobile");
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 needs-go-ahead", "T-2 new", "T-3 needs-approval"]);
  }, 30_000);
});

describe("Stop while you're away", () => {
  /** Builds that wait until they are stopped, as long as `on` says so. */
  const hold = { on: true };
  const waits = (req: StepRequest) => (hold.on ? new Promise((r) => (req.signal!.aborted ? r(0) : req.signal!.addEventListener("abort", r))) : undefined);
  const stopped = async (change?: (r: Recipe) => void) => {
    hold.on = true;
    const o = await open(waits, change);
    await o.engine.setAway(o.id, { on: true });
    await o.add(3);
    await o.until(1, "in-progress");
    o.engine.here(o.id);
    o.engine.stop(o.id);
    await o.engine.settle(o.id);
    hold.on = false;
    return o;
  };

  it("stops the whole line, and other presses or a new start don't set it going", async () => {
    const o = await stopped();
    expect(await o.line()).toEqual(["T-1 failed", "T-2 new", "T-3 new"]);
    expect((await o.engine.tickets(o.id)).away).toMatchObject({ on: false, stopped: true });
    expect((await o.ticket(2)).held).toMatch(/line is stopped/);
    expect((await o.engine.projects())[0]!.tickets).toMatchObject({ stopped: true });
    o.engine.here(o.id);
    await o.engine.closeTicket(o.id, "T-1");
    await o.engine.settle(o.id);
    const e = await o.reopen();
    expect(await o.lineOf(e)).toEqual(["T-1 closed", "T-2 new", "T-3 new"]);
    expect((await e.tickets(o.id)).away.stopped).toBe(true);
    // Start the line again: the switch stays off, so it waits for you after each ticket.
    expect(await e.setAway(o.id, { on: false })).toMatchObject({ on: false, stopped: false });
    await e.settle(o.id);
    expect(await o.lineOf(e)).toEqual(["T-1 closed", "T-2 needs-approval", "T-3 new"]);
  }, 30_000);

  it("starts again when you switch it on, or ask for work", async () => {
    const o = await stopped();
    await o.engine.setAway(o.id, { on: true });
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 failed", "T-2 needs-approval", "T-3 needs-approval"]);

    const again = await stopped();
    await again.engine.retryTicket(again.id, "T-1");
    await again.engine.settle(again.id);
    expect(await again.line()).toEqual(["T-1 needs-approval", "T-2 new", "T-3 new"]);
    expect((await again.engine.tickets(again.id)).away.stopped).toBe(false);

    const chat = await stopped();
    await chat.say("Make the login button red");
    expect(await chat.line()).toEqual(["T-1 failed", "T-2 needs-approval", "T-3 new", "T-4 new"]);
  }, 60_000);

  it("holds every office, and nothing ships by itself after it", async () => {
    hold.on = true;
    const gate: { go?: () => void } = {};
    const o = await open((req, n) => (n === 2 ? new Promise<void>((r) => (gate.go = r)) : waits(req)), (r) => { OFFICES(r); r.tickets = { autoShip: true }; });
    await o.engine.setAway(o.id, { on: true });
    await o.add(2);
    for (let i = 0; i < 200 && !o.calls.includes("build"); i++) await new Promise((r) => setTimeout(r, 25));
    await o.add(2, "mobile");
    await o.until(3, "in-progress");
    for (let i = 0; i < 200 && !gate.go; i++) await new Promise((r) => setTimeout(r, 25));
    o.engine.stop(o.id, "dev");
    await o.until(1, "failed");
    gate.go!();
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 failed", "T-2 new", "T-3 needs-approval", "T-4 new"]);
  }, 30_000);

  it("holds the parts of a split goal too, and they go on after Try again", async () => {
    hold.on = true;
    const o = await open(waits);
    await o.engine.setAway(o.id, { on: true });
    const parts = [1, 2].map((n) => ({ title: `Part ${n}`, description: ticketForm.description, acceptance: ["It works"] }));
    await saveDraft(o.dir, { message: "Big", office: null, title: "Billing", tickets: parts, tokens: null, at: new Date().toISOString() });
    await o.engine.makeGoal(o.id, { tickets: parts });
    await o.until(1, "in-progress");
    o.engine.stop(o.id);
    await o.engine.settle(o.id);
    hold.on = false;
    expect(await o.line()).toEqual(["T-1 failed", "T-2 new"]);
    await o.engine.retryTicket(o.id, "T-1");
    await o.engine.settle(o.id);
    await o.engine.approveTicket(o.id, "T-1", {});
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 shipped", "T-2 needs-approval"]);
  }, 30_000);

  it("stops only that ticket with the switch off, as before", async () => {
    hold.on = true;
    const o = await open((req, n) => (n === 1 ? waits(req) : undefined));
    await o.add(2);
    await o.until(1, "in-progress");
    o.engine.stop(o.id);
    await o.engine.settle(o.id);
    expect(await o.line()).toEqual(["T-1 failed", "T-2 needs-approval"]);
    expect((await o.engine.tickets(o.id)).away.stopped).toBe(false);
  }, 30_000);
});
