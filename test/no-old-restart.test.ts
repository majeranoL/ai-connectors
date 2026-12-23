import { afterEach, describe, expect, it } from "vitest";
import type { StepOutcome } from "../src/adapters/types.js";
import { RunStore } from "../src/core/store.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, tempGitRepo, ticketForm } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

/** A ticket whose first build waits out a usage limit that resets in `ms`. Every call after that goes through. */
async function waiting(ms: number) {
  const dir = tempGitRepo();
  let limited = true;
  // Counted from when the limit is hit: setting the project up takes longer than that on a slow computer.
  let resetsAt = "";
  const out = (): StepOutcome => ({ kind: "limit", message: "You've hit your usage limit", limits: { at: new Date().toISOString(), windows: [{ name: "five_hour", usedPercent: 100, resetsAt, windowMinutes: 300 }] } });
  const office = await officeOn(dir, (call) => (call === "build" && limited ? ((resetsAt ||= new Date(Date.now() + ms).toISOString()), out()) : undefined));
  apps.push(office.app);
  await office.engine.createTicket(office.id, ticketForm);
  await office.engine.settle(office.id);
  const store = new RunStore(dir);
  const first = (await office.ticket()).run!;
  expect((await store.load(first)).resumeAt).toBe(resetsAt);
  limited = false;
  const resumed = async (run = first) => (await store.events(run)).some((e) => e.type === "run.resumed" && Date.parse(e.at) >= Date.parse(resetsAt));
  /** Past the reset, with whatever that set off done. */
  const past = async () => {
    await new Promise((r) => setTimeout(r, Math.max(0, Date.parse(resetsAt) - Date.now()) + 700));
    for (const a of apps) await a.engine.settle(office.id);
  };
  return { ...office, dir, store, first, resumed, past, before: office.calls.length };
}

describe("a run that waited out a usage limit", () => {
  it("still goes on by itself when its ticket is open", async () => {
    const { past, ticket, resumed, first } = await waiting(1500);
    await past();
    expect(await resumed()).toBe(true);
    expect(await ticket()).toMatchObject({ status: "needs-approval", run: first });
  });

  it("stays put when its ticket was closed", async () => {
    const { id, engine, past, resumed, calls, before, store, first } = await waiting(1500);
    await engine.closeTicket(id, "T-1");
    await past();
    expect(await resumed()).toBe(false);
    expect(calls).toHaveLength(before);
    expect((await store.load(first)).resumeAt).toBeNull();
  });

  it("stays put when its ticket was closed and the app started again", async () => {
    const { id, app, engine, start, past, resumed, calls, before } = await waiting(1500);
    await engine.closeTicket(id, "T-1");
    await engine.stopAll();
    await app.close();
    apps.splice(0);
    const again = await start();
    apps.push(again);
    // What the app's window asks for first: it looks over the saved runs.
    await again.engine.projects();
    await past();
    expect(await resumed()).toBe(false);
    expect(calls).toHaveLength(before);
  });

  it("stays put when its ticket has a newer run, also one started before this version", async () => {
    const { id, dir, engine, past, resumed, ticket, first, runs } = await waiting(2500);
    // The version before put a ticket back in line with its run forgotten.
    const { TicketStore } = await import("../src/core/tickets.js");
    await new TicketStore(dir).move("T-1", "new", "Back in line to try again.", { run: null });
    await engine.createTicket(id, { ...ticketForm, title: "Another" });
    await engine.settle(id);
    const t = await ticket();
    expect(t.status).toBe("needs-approval");
    expect(t.run).not.toBe(first);
    await past();
    expect(await resumed()).toBe(false);
    expect((await runs()).filter((r) => r.task.startsWith("T-1 "))).toHaveLength(2);
  });
});
