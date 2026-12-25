import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentAdapter, StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand, officesCommand, runCommand, teamCommand } from "../src/cli/commands.js";
import type { AgentName } from "../src/core/schemas.js";
import { RunStore, type RunState } from "../src/core/store.js";
import { STOPPED_REASON } from "../src/core/runner.js";
import { loadRecipe, recipeToYaml, RECIPE_FILE } from "../src/core/recipe.js";
import { TicketStore, type Ticket } from "../src/core/tickets.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const KEY = "test-key-parallel";

function call(path: string, opts: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: string }> {
  const url = new URL(app!.origin);
  const headers: Record<string, string> = { host: url.host, cookie: `aic_key=${KEY}` };
  if (opts.method && opts.method !== "GET") headers.origin = app!.origin;
  const data = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  if (data) headers["content-type"] = "application/json";
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: Number(url.port), path, method: opts.method ?? "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const json = (r: { body: string }) => JSON.parse(r.body) as any;

/** A gate a step waits at until the test opens it. */
class Gate {
  open!: () => void;
  readonly opened = new Promise<void>((r) => (this.open = r));
  /** Resolves once a step reached the gate. */
  reached!: () => void;
  readonly waiting = new Promise<void>((r) => (this.reached = r));
}

/**
 * An agent that answers any step, but first waits at the gate of the office the step works in:
 * a step in the social office's folder waits at the social gate, one whose task says MOBILE-<x> at the
 * mobile gate, any other at the dev gate.
 * It gives up when the run is stopped.
 */
class GatedAgent implements AgentAdapter {
  calls: StepRequest[] = [];
  /** Whether a build step also writes notes.txt, so there are changes to keep. */
  builds = false;
  constructor(
    readonly name: AgentName,
    private readonly gates: { dev: Gate; social: Gate; mobile: Gate },
  ) {}
  async run(req: StepRequest): Promise<StepOutcome> {
    this.calls.push(req);
    const mobile = /MOBILE-(\w+)/.exec(req.prompt)?.[1];
    const gate = req.cwd.split("\\").join("/").includes("offices/social") ? this.gates.social : mobile ? this.gates.mobile : this.gates.dev;
    gate.reached();
    const stopped = new Promise<"stopped">((resolve) => {
      if (req.signal?.aborted) resolve("stopped");
      req.signal?.addEventListener("abort", () => resolve("stopped"));
    });
    if ((await Promise.race([gate.opened, stopped])) === "stopped") return { kind: "error", message: "Stopped." };
    if (this.builds && req.access === "write") writeFileSync(join(req.cwd, mobile ? `mobile-${mobile}.txt` : "notes.txt"), "notes\n");
    return "findings" in ((req.schema.properties as object) ?? {}) ? ok(review()) : ok(work({ plan: "1. Do it" }));
  }
  async check() {
    return { ok: true, version: `gated-${this.name} 1.0` };
  }
}

async function open(withOffices: boolean) {
  const gates = { dev: new Gate(), social: new Gate(), mobile: new Gate() };
  const agents = { claude: new GatedAgent("claude", gates), codex: new GatedAgent("codex", gates) };
  app = await startApp({ configDir: tempDir(), key: KEY, adapters: () => agents });
  const dir = tempGitRepo();
  await initCommand(dir, { classic: true }, () => {});
  if (withOffices) {
    await officesCommand(dir, "add", ["social"], { name: "Social media" }, () => {});
    await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
  }
  const r = await call("/api/projects", { method: "POST", body: { path: dir } });
  expect(r.status).toBe(200);
  return { dir, id: json(r).id as string, gates, agents };
}

const run = (id: string, office?: string) => call(`/api/projects/${id}/runs`, { method: "POST", body: { task: office ? `Work in ${office}` : "Fix the typo", quick: true, ...(office ? { office } : {}) } });
/** Loads a run, retrying a read that hits the engine's temp-file + rename save (EPERM/EBUSY/ENOENT or a partial file on Windows). */
async function load(dir: string, runId: string): Promise<RunState> {
  for (let i = 0; ; i++) {
    try {
      return await new RunStore(dir).load(runId);
    } catch (err) {
      if (i >= 80) throw err;
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}
/** Waits until the run's status is (or, with `not`, is no longer) the given one. */
async function waitStatus(dir: string, runId: string, status: string, not = false): Promise<void> {
  for (let i = 0; i < 400 && ((await load(dir, runId)).status === status) === not; i++) await new Promise((r) => setTimeout(r, 25));
}

describe("offices work at the same time", () => {
  it("runs two offices at the same time", async () => {
    const { dir, id, gates } = await open(true);
    const dev = await run(id, "dev");
    expect(dev.status).toBe(200);
    await gates.dev.waiting;
    const social = await run(id, "social");
    expect(social.status).toBe(200);
    await gates.social.waiting;
    expect((await load(dir, json(dev).run)).office).toBe("dev");
    expect((await load(dir, json(social).run)).office).toBe("social");
    gates.dev.open();
    gates.social.open();
    await app!.engine.settle(id);
    expect((await load(dir, json(dev).run)).status).toBe("done");
    expect((await load(dir, json(social).run)).status).toBe("done");
  });

  it("refuses a second task in the same office", async () => {
    const { id, gates } = await open(true);
    expect((await run(id, "social")).status).toBe(200);
    await gates.social.waiting;
    const again = await run(id, "social");
    expect(again.status).toBe(409);
    expect(json(again).error).toBe("Social media is already working on a task. Wait for it to finish first.");
    gates.social.open();
    await app!.engine.settle(id);
  });

  it("stops only the office you name", async () => {
    const { dir, id, gates } = await open(true);
    const dev = json(await run(id, "dev")).run as string;
    await gates.dev.waiting;
    const social = json(await run(id, "social")).run as string;
    await gates.social.waiting;
    await waitStatus(dir, social, "running");
    const stop = await call(`/api/projects/${id}/stop`, { method: "POST", body: { office: "social" } });
    expect(stop.status).toBe(200);
    // The social run ends stopped while dev keeps working.
    await waitStatus(dir, social, "running", true);
    const stopped = await load(dir, social);
    expect(stopped.status).toBe("paused");
    expect(stopped.reason).toBe(STOPPED_REASON);
    expect((await load(dir, dev)).status).toBe("running");
    // Nothing is running in social any more, once its slot lets go (just after the run is saved).
    const stopSocial = () => call(`/api/projects/${id}/stop`, { method: "POST", body: { office: "social" } });
    let last = await stopSocial();
    for (let i = 0; i < 200 && last.status === 200; i++) {
      await new Promise((r) => setTimeout(r, 25));
      last = await stopSocial();
    }
    expect(last.status).toBe(409);
    expect((await load(dir, dev)).status).toBe("running");
    gates.dev.open();
    await app!.engine.settle(id);
    expect((await load(dir, dev)).status).toBe("done");
  });

  it("stops everything when no office is named", async () => {
    const { dir, id, gates } = await open(true);
    const dev = json(await run(id, "dev")).run as string;
    await gates.dev.waiting;
    const social = json(await run(id, "social")).run as string;
    await gates.social.waiting;
    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: {} })).status).toBe(200);
    await app!.engine.settle(id);
    for (const r of [dev, social]) {
      const s = await load(dir, r);
      expect(s.status).toBe("paused");
      expect(s.reason).toBe(STOPPED_REASON);
    }
    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: {} })).status).toBe(409);
  });

  it("runs a plan approved from a social chat in the social office's slot", async () => {
    const { dir, id, gates } = await open(true);
    beforeTickets(app!);
    // A planner in the social office, so its work stops at a plan for you to approve.
    await teamCommand(dir, "add", ["Pam"], { as: "pm", cli: "claude", office: "social" }, () => {});
    // The chat writes its plan with every gate open.
    gates.dev.open();
    gates.social.open();
    const sent = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "/plan write the weekly post", office: "social" } });
    expect(sent.status).toBe(200);
    const planned = json(sent).run as string;
    await app!.engine.settle(id);
    const waiting = await load(dir, planned);
    expect(waiting.status).toBe("paused");
    expect(waiting.approval).toBeTruthy();
    expect(waiting.office).toBe("social");

    // From here on every step waits again.
    gates.dev = new Gate();
    gates.social = new Gate();
    const approved = await call(`/api/projects/${id}/approve`, { method: "POST", body: { run: planned } });
    expect(approved.status).toBe(200);
    expect(json(approved).conversation).toBe(json(sent).conversation);
    await gates.social.waiting;
    await waitStatus(dir, planned, "running");

    const again = await run(id, "social");
    expect(again.status).toBe(409);
    expect(json(again).error).toBe("Social media is already working on a task. Wait for it to finish first.");
    const dev = await run(id, "dev");
    expect(dev.status).toBe(200);
    await gates.dev.waiting;

    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: { office: "social" } })).status).toBe(200);
    await waitStatus(dir, planned, "running", true);
    const stopped = await load(dir, planned);
    expect(stopped.status).toBe("paused");
    expect(stopped.reason).toBe(STOPPED_REASON);
    expect((await load(dir, json(dev).run)).status).toBe("running");
    gates.dev.open();
    await app!.engine.settle(id);
    expect((await load(dir, json(dev).run)).status).toBe("done");
  });

  it("answers a pick-up with no run id with the old busy message without offices", async () => {
    const { id, gates } = await open(false);
    expect((await run(id)).status).toBe(200);
    await gates.dev.waiting;
    const resume = await call(`/api/projects/${id}/resume`, { method: "POST", body: {} });
    expect(resume.status).toBe(409);
    expect(json(resume).error).toBe("A task is already running in this project.");
    gates.dev.open();
    await app!.engine.settle(id);
  });

  it("lets each office chat at the same time and lists each office's pending message", async () => {
    const { id, gates } = await open(true);
    const chat = (office: string, message: string, conversation?: string) =>
      call(`/api/projects/${id}/chat`, { method: "POST", body: { message, office, ...(conversation ? { conversation } : {}) } });
    const dev = await chat("dev", "What is in the readme?");
    expect(dev.status).toBe(200);
    await gates.dev.waiting;
    // An idle conversation never shows another conversation's pending message.
    const idle = json(await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "remember that the brand is blue", office: "social" } })).conversation as string;
    const idleState = json(await call(`/api/projects/${id}/chat?conversation=${idle}`));
    expect(idleState.pending).toBeNull();
    expect(idleState.error).toBeNull();
    expect(idleState.pendingByOffice.dev.message).toBe("What is in the readme?");
    const social = await chat("social", "What is in the weekly post?");
    expect(social.status).toBe(200);
    await gates.social.waiting;
    const again = await chat("social", "And in the second post?");
    expect(again.status).toBe(409);
    expect(json(again).error).toBe("Social media is already working on a task. Wait for it to finish first.");

    const state = json(await call(`/api/projects/${id}/chat?conversation=${json(social).conversation}`));
    expect(Object.keys(state.pendingByOffice).sort()).toEqual(["dev", "social"]);
    expect(state.pendingByOffice.dev.message).toBe("What is in the readme?");
    expect(state.pendingByOffice.social.message).toBe("What is in the weekly post?");
    expect(state.pendingByOffice.social.stopping).toBe(false);
    // pending follows the conversation asked for
    expect(state.pending.message).toBe("What is in the weekly post?");
    const devState = json(await call(`/api/projects/${id}/chat?conversation=${json(dev).conversation}`));
    expect(devState.pending.message).toBe("What is in the readme?");

    gates.dev.open();
    gates.social.open();
    await app!.engine.settle(id);
    const done = json(await call(`/api/projects/${id}/chat`));
    expect(done.pending).toBeNull();
    expect(done.pendingByOffice).toEqual({});
  });

  it("keeps pending as it was without offices", async () => {
    const { id, gates } = await open(false);
    const sent = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "What is in the readme?" } });
    expect(sent.status).toBe(200);
    await gates.dev.waiting;
    const state = json(await call(`/api/projects/${id}/chat`));
    expect(state.pending.message).toBe("What is in the readme?");
    expect(state.pending.stopping).toBe(false);
    expect(Object.keys(state.pendingByOffice)).toEqual(["dev"]);
    gates.dev.open();
    await app!.engine.settle(id);
  });

  it("keeps the old message without offices", async () => {
    const { id, gates } = await open(false);
    expect((await run(id)).status).toBe(200);
    await gates.dev.waiting;
    const again = await run(id);
    expect(again.status).toBe(409);
    expect(json(again).error).toBe("A task is already running in this project. Wait for it to finish first.");
    gates.dev.open();
    await app!.engine.settle(id);
  });
});

/** Opens a project (with offices unless told otherwise) whose agents write a file when they build, set up and committed. */
async function openBuilding(setup: (dir: string) => Promise<void> = async () => {}, withOffices = true) {
  const opened = await open(withOffices);
  const { dir, agents } = opened;
  for (const a of Object.values(agents)) a.builds = true;
  await setup(dir);
  const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
  g("add", "-A");
  g("commit", "-q", "-m", "Set up ai-connectors");
  return { ...opened, g };
}

const ticket = (title: string, office?: string, priority = "normal") => ({
  title,
  type: "feature",
  description: "We need a notes file so that the whole team has one place to write things down.",
  acceptance: "- it is there",
  area: "",
  priority,
  ...(office ? { office } : {}),
});
const getTicket = async (dir: string, t: string) => (await new TicketStore(dir).get(t))!;
const history = (t: Ticket) => t.history.map((h) => h.status);
/** What happened to a ticket, for a failing assertion to show: its status lines, and how its run ended. */
async function story(dir: string, id: string): Promise<string> {
  const t = await getTicket(dir, id);
  const r = t.run ? await load(dir, t.run).catch(() => null) : null;
  return `${id}: ${t.history.map((h) => `[${h.status}] ${h.note}`).join(" | ")} || run ${t.run}: ${r?.status}, ${r?.reason}`;
}
async function expectStatus(dir: string, id: string, status: string): Promise<void> {
  expect((await getTicket(dir, id)).status, await story(dir, id)).toBe(status);
}
async function expectNeverFailed(dir: string, id: string): Promise<void> {
  expect(history(await getTicket(dir, id)), await story(dir, id)).not.toContain("failed");
}

describe("one ticket queue per office", () => {
  it("starts a dev ticket and a social ticket at the same time", async () => {
    const { dir, id, gates } = await openBuilding();
    const [dev, social] = await Promise.all([app!.engine.createTicket(id, ticket("Dev notes")), app!.engine.createTicket(id, ticket("Weekly post", "social"))]);
    expect(dev.id).not.toBe(social.id);
    await gates.dev.waiting;
    await gates.social.waiting;
    // A second ticket for a busy office waits its turn.
    const later = await app!.engine.createTicket(id, ticket("Another post", "social"));
    expect(later.status).toBe("new");
    gates.dev.open();
    gates.social.open();
    await app!.engine.settle(id);
    await expectStatus(dir, dev.id, "needs-approval");
    await expectStatus(dir, social.id, "shipped");
    await expectStatus(dir, later.id, "shipped");
  });

  it.each(["needs-approval", "needs-info"] as const)("holds only the social office's queue for a social ticket in %s", async (status) => {
    const { dir, id, gates } = await openBuilding();
    gates.dev.open();
    gates.social.open();
    const store = new TicketStore(dir);
    const held = await app!.engine.createTicket(id, ticket("Weekly post", "social"));
    await app!.engine.settle(id);
    await store.move(held.id, status, "Waits on you.");
    const dev = await app!.engine.createTicket(id, ticket("Dev notes"));
    const social = await app!.engine.createTicket(id, ticket("Another post", "social"));
    await app!.engine.settle(id);
    await expectStatus(dir, dev.id, "needs-approval");
    await expectStatus(dir, social.id, "new");
  });

  it("answers a social ticket's questions while dev is busy", async () => {
    const { dir, id, gates } = await openBuilding();
    gates.social.open();
    const t = await app!.engine.createTicket(id, ticket("Weekly post", "social"));
    await app!.engine.settle(id);
    const done = await getTicket(dir, t.id);
    // Put it back to where the project manager asks: its plan waits, with a question.
    const saved = await load(dir, done.run!);
    await new RunStore(dir).save({ ...saved, status: "paused", approval: { phase: "work", planPhase: 0 } as never, reason: null });
    await new TicketStore(dir).move(t.id, "needs-info", "Needs one answer.", { questions: ["Which brand?"] });
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.social = new Gate();
    await app!.engine.answerTicket(id, t.id, "The blue one");
    await gates.social.waiting;
    // While its own office is busy the next answer is turned back.
    await new TicketStore(dir).move(t.id, "needs-info", "Needs one answer.", { questions: ["Which brand?"] });
    await expect(app!.engine.answerTicket(id, t.id, "Again")).rejects.toThrow("Social media is already working on a task. Wait for it to finish first.");
    gates.social.open();
    gates.dev.open();
    await app!.engine.settle(id);
  });

  it("keeps a finished dev run while a social run is busy", async () => {
    const { dir, id, gates } = await openBuilding();
    const dev = json(await run(id, "dev")).run as string;
    gates.dev.open();
    await app!.engine.settle(id);
    expect((await load(dir, dev)).worktree).toBeTruthy();
    expect((await run(id, "social")).status).toBe(200);
    await gates.social.waiting;
    const kept = await call(`/api/projects/${id}/keep`, { method: "POST", body: { run: dev } });
    expect(kept.status, kept.body).toBe(200);
    expect(readFileSync(join(dir, "notes.txt"), "utf8")).toContain("notes");
    gates.social.open();
    await app!.engine.settle(id);
  });

  it("still refuses git work while the main office is busy", async () => {
    const { id, gates } = await openBuilding();
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    const e = app!.engine;
    for (const go of [() => e.keep(id, "x"), () => e.push(id, {}), () => e.finish(id, "x", {}), () => e.deploy(id, {}), () => e.discard(id, "x")]) {
      await expect(go()).rejects.toThrow("Wait for the running task to finish first.");
    }
    gates.dev.open();
    await e.settle(id);
  });

  it("locks the checkout in the same step as the busy check, and lets go only of its own lock", async () => {
    const { dir, id, gates } = await openBuilding();
    gates.dev.open();
    const dev = json(await run(id, "dev")).run as string;
    await app!.engine.settle(id);
    const e = app!.engine;
    const recipe = await loadRecipe(dir);
    // The deploy goes on until the test makes a file, so the checkout stays held for as long as it needs.
    const outside = tempDir();
    writeFileSync(join(outside, "wait.cjs"), `const t = setInterval(() => { if (require("fs").existsSync(${JSON.stringify(join(outside, "go"))})) clearInterval(t); }, 20);`);
    recipe.deploy = { command: `node "${join(outside, "wait.cjs")}"`, timeoutMinutes: 1 };
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    const head = (await e.deployInfo(id)).head;
    const deploying = e.deploy(id, { command: recipe.deploy.command, head });
    // Each call reads the project list first, and those reads can finish in any order: wait until the deploy holds the checkout.
    const held = (e as unknown as { held: Set<string> }).held;
    for (let i = 0; i < 200 && !held.has(id); i++) await new Promise((r) => setTimeout(r, 5));
    // Every other piece of git work is turned back while it runs, and being turned back doesn't free the checkout.
    const others = await Promise.allSettled([e.keep(id, dev), e.discard(id, dev), e.push(id, {}), e.deploy(id, {})]);
    expect(others.map((r) => (r.status === "rejected" ? (r.reason as Error).message : r.status))).toEqual(Array(4).fill("Wait for the running task to finish first."));
    expect((await run(id, "dev")).status).toBe(409);
    // A simple office doesn't touch the checkout, so it can start.
    expect((await run(id, "social")).status).toBe(200);
    writeFileSync(join(outside, "go"), "");
    expect((await deploying).ok).toBe(true);
    gates.dev = new Gate();
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.dev.open();
    gates.social.open();
    await e.settle(id);
  });

  it("never starts one ticket twice when many pumps come at once", async () => {
    const { dir, id, gates } = await openBuilding();
    // Tickets put in line without a pump, as if both offices finished and each looked for the next one.
    const store = new TicketStore(dir);
    const dev = await store.create(ticket("Dev notes") as never).then((t) => store.move(t.id, "new", "In line.", { acceptance: ["it is there"] }));
    const social = await store.create(ticket("Weekly post", "social") as never).then((t) => store.move(t.id, "new", "In line.", { acceptance: ["it is there"] }));
    const pump = () => (app!.engine as unknown as { pumpTickets(id: string): Promise<void> }).pumpTickets(id);
    await Promise.all(Array.from({ length: 6 }, pump));
    await gates.dev.waiting;
    await gates.social.waiting;
    gates.dev.open();
    gates.social.open();
    await app!.engine.settle(id);
    for (const t of [dev!, social!]) {
      const now = await getTicket(dir, t.id);
      await expectNeverFailed(dir, t.id);
      expect(history(now).filter((s) => s === "planned").length).toBeLessThanOrEqual(1);
    }
    expect((await new RunStore(dir).list()).length).toBe(2);
  });

  it("works through several tickets submitted at once across offices, and none fails", async () => {
    for (let round = 0; round < 3; round++) {
      const { dir, id, gates } = await openBuilding();
      gates.dev.open();
      gates.social.open();
      const made = await Promise.all([ticket("One", "social"), ticket("Two"), ticket("Three", "social")].map((t) => app!.engine.createTicket(id, t)));
      expect(new Set(made.map((t) => t.id)).size).toBe(3);
      await app!.engine.settle(id);
      await expectStatus(dir, made[0]!.id, "shipped");
      await expectStatus(dir, made[1]!.id, "needs-approval");
      await expectStatus(dir, made[2]!.id, "shipped");
      for (const t of made) await expectNeverFailed(dir, t.id);
      await app!.close();
      app = undefined;
    }
  });

  it("doesn't lose a pump asked for while another is going", async () => {
    const { id, gates } = await openBuilding();
    const engine = app!.engine as unknown as { waitingFor(...a: unknown[]): Promise<unknown>; pumpTickets(id: string): Promise<void> };
    const waitingFor = engine.waitingFor.bind(engine);
    const pumpTickets = engine.pumpTickets.bind(engine);
    const hold = new Gate();
    const asked = new Gate();
    let pumps = 0;
    // The first pump stops here, after it read the list of tickets.
    engine.waitingFor = async (...a) => {
      engine.waitingFor = waitingFor;
      hold.reached();
      await hold.opened;
      return waitingFor(...a);
    };
    engine.pumpTickets = (x) => {
      const done = pumpTickets(x);
      if (++pumps === 2) asked.open();
      return done;
    };
    const dev = app!.engine.createTicket(id, ticket("Dev notes"));
    await hold.waiting;
    const social = app!.engine.createTicket(id, ticket("Weekly post", "social"));
    await asked.opened;
    hold.open();
    // Every gate is still closed, so no run can end and look for tickets: the second request has to count.
    expect((await dev).status).toBe("planning");
    expect((await social).status).toBe("planning");
    gates.dev.open();
    gates.social.open();
    await app!.engine.settle(id);
  });

  it("still starts the other offices' tickets when one office's queue can't be read", async () => {
    const { id, gates } = await openBuilding();
    const engine = app!.engine as unknown as { pumpOffice(...a: unknown[]): Promise<void>; pumpTickets(id: string): Promise<void> };
    const pumpOffice = engine.pumpOffice.bind(engine);
    const store = new TicketStore((await app!.engine.project(id)).path);
    const social = await store.create({ ...ticket("Weekly post", "social"), acceptance: ["it is there"] } as never);
    await store.create({ ...ticket("Dev notes"), acceptance: ["it is there"] } as never);
    engine.pumpOffice = async (...a) => {
      if (a[4] === "dev") throw new Error("The disk is busy.");
      return pumpOffice(...a);
    };
    await expect(engine.pumpTickets(id)).rejects.toThrow("The disk is busy.");
    expect((await store.get(social.id))!.status).toBe("planning");
    gates.social.open();
    engine.pumpOffice = pumpOffice;
    gates.dev.open();
    await app!.engine.settle(id);
  });

  it("lets go of the checkout when git work fails while holding it", async () => {
    const { dir, id, gates } = await openBuilding();
    const e = app!.engine;
    const head = (await e.deployInfo(id)).head;
    await expect(e.keep(id, "no-such-run")).rejects.toThrow("That run isn't in this project.");
    await expect(e.deploy(id, { command: "not the command", head })).rejects.toThrow();
    await expect(e.push(id, { remote: "origin", branch: "main", head: "x" })).rejects.toThrow();
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.dev.open();
    await e.settle(id);
    expect((await new RunStore(dir).list())[0]!.status).toBe("done");
  });

  it("goes on to the next ticket while one needs info in a project without offices, as before", async () => {
    const { dir, id, gates } = await open(false);
    const store = new TicketStore(dir);
    const asking = await store.create({ ...ticket("First"), acceptance: ["it is there"] } as never);
    await store.move(asking.id, "needs-info", "Needs one answer.", { questions: ["Which one?"] });
    const next = await app!.engine.createTicket(id, ticket("Second"));
    expect(next.status).toBe("planning");
    gates.dev.open();
    await app!.engine.settle(id);
  });

  it("doesn't give an office's slot away while its ticket moves from plan to build", async () => {
    const { dir, id, gates } = await openBuilding(async (d) => {
      // A planner in the social office, so its tickets stop at a plan and go on in a second run.
      await teamCommand(d, "add", ["Pam"], { as: "pm", cli: "claude", office: "social" }, () => {});
    });
    gates.social.open();
    const engine = app!.engine as unknown as { pumpTickets(id: string): Promise<void>; ticketAfterRun(...a: unknown[]): Promise<void> };
    const real = engine.ticketAfterRun.bind(engine);
    // Another office finishes (and pumps) right while the first ticket is between its plan and its build.
    engine.ticketAfterRun = async (...a) => {
      await engine.pumpTickets(id);
      return real(...a);
    };
    const first = await app!.engine.createTicket(id, ticket("First post", "social"));
    const second = await app!.engine.createTicket(id, ticket("Second post", "social"));
    await app!.engine.settle(id);
    await expectNeverFailed(dir, first.id);
    await expectStatus(dir, first.id, "shipped");
    await expectStatus(dir, second.id, "shipped");
  });

  it("leaves a ticket in line when a task of yours takes the office first", async () => {
    const { dir, id, gates } = await openBuilding();
    const engine = app!.engine as unknown as { needTools(r: unknown): void; busy: Map<string, unknown>; pumpTickets(id: string): Promise<void> };
    const key = `${id}\u0000dev`;
    const real = engine.needTools.bind(engine);
    // Your task takes the office right after the ticket was picked, while its recipe is read.
    engine.needTools = () => engine.busy.set(key, { id: "dev", name: "Development", hasOffices: true, main: true });
    const t = await app!.engine.createTicket(id, ticket("Dev notes"));
    expect(history(t)).toEqual(["new"]);
    engine.needTools = real;
    engine.busy.delete(key);
    gates.dev.open();
    await engine.pumpTickets(id);
    await app!.engine.settle(id);
    await expectStatus(dir, t.id, "needs-approval");
  });

  it("runs office-less tickets in the real main office, whatever its id", async () => {
    const { dir, id, gates } = await openBuilding(async (d) => {
      const path = join(d, RECIPE_FILE);
      const recipe = await loadRecipe(d);
      recipe.offices[0]!.id = "eng";
      for (const m of recipe.team?.members ?? []) if (m.office === "dev") m.office = "eng";
      writeFileSync(path, recipeToYaml(recipe));
    });
    const plain = await app!.engine.createTicket(id, ticket("Dev notes"));
    const named = await app!.engine.createTicket(id, ticket("More notes", "eng"));
    await gates.dev.waiting;
    await expectStatus(dir, plain.id, "planning");
    await expectStatus(dir, named.id, "new");
    expect((await load(dir, (await getTicket(dir, plain.id)).run!)).office).toBe("eng");
    gates.dev.open();
    await app!.engine.settle(id);
    // It waits for approval, and holds the other ticket of the same office.
    await expectStatus(dir, plain.id, "needs-approval");
    await expectStatus(dir, named.id, "new");
  });

  it("approves a dev ticket while a social run is busy", async () => {
    const { dir, id, gates } = await openBuilding();
    gates.dev.open();
    const t = await app!.engine.createTicket(id, ticket("Dev notes"));
    await app!.engine.settle(id);
    expect((await run(id, "social")).status).toBe(200);
    await gates.social.waiting;
    const done = await app!.engine.approveTicket(id, t.id, {});
    expect(done.history.at(-1)!.note).toMatch(/^You approved it\. Kept on main/);
    expect(done.status).toBe("shipped");
    await expectStatus(dir, t.id, "shipped");
    gates.social.open();
    await app!.engine.settle(id);
  });
});

/** A project with a second development office (and a third), next to the main one. */
async function openMobile(autoShip = false) {
  return openBuilding(async (d) => {
    for (const [office, coder] of [["mobile", "Mo"], ["web", "Wes"]] as const) {
      await officesCommand(d, "add", [office], { name: office === "mobile" ? "Mobile" : "Web", flow: "development" }, () => {});
      await teamCommand(d, "add", [coder], { as: "fullstack", cli: "claude", office }, () => {});
      await teamCommand(d, "add", [`${coder} plans`], { as: "pm", cli: "claude", office }, () => {});
    }
    const recipe = await loadRecipe(d);
    recipe.tickets = { autoShip };
    writeFileSync(join(d, RECIPE_FILE), recipeToYaml(recipe));
  });
}
/** Turns off "approve the plan first", so a chat change goes straight to work as it does with that setting off. */
async function plansOff(dir: string) {
  const recipe = await loadRecipe(dir);
  recipe.approvePlan = false;
  writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
  // Committed when the setup committed the recipe, so Keep finds nothing of yours to mix in.
  const tracked = execFileSync("git", ["ls-files", RECIPE_FILE], { cwd: dir, encoding: "utf8" }).trim();
  if (tracked) execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qam", "plans off"], { cwd: dir, stdio: "pipe" });
}
const writes = (agents: Record<string, GatedAgent>) => Object.values(agents).flatMap((a) => a.calls.filter((c) => c.access === "write").map((c) => c.cwd));

describe("a second development office", () => {
  it.each(["chat", "quick ask", "command line"] as const)("makes a %s change on its own branch, never in the checkout, and keep still works meanwhile", async (how) => {
    const { dir, id, gates, agents, g } = await openMobile();
    if (how === "chat") await plansOff(dir);
    expect((await loadRecipe(dir)).chat.here).toBe(true);
    gates.dev.open();
    const dev = json(await run(id, "dev")).run as string;
    await app!.engine.settle(id);
    for (const a of Object.values(agents)) a.calls = [];

    const task = "Fix the typo MOBILE-a";
    let cli: Promise<unknown> = Promise.resolve();
    if (how === "chat") expect((await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: task, office: "mobile" } })).status).toBe(200);
    else if (how === "quick ask") expect((await call(`/api/projects/${id}/runs`, { method: "POST", body: { task, quick: true, here: true, office: "mobile" } })).status).toBe(200);
    else cli = runCommand(dir, task, { quick: true, here: true, office: "mobile", adapters: agents }, () => {});
    await gates.mobile.waiting;
    const kept = await call(`/api/projects/${id}/keep`, { method: "POST", body: { run: dev } });
    expect(kept.status, kept.body).toBe(200);
    gates.mobile.open();
    await cli;
    await app!.engine.settle(id);

    const at = writes(agents).map((c) => c.split("\\").join("/"));
    expect(at.length).toBeGreaterThan(0);
    for (const c of at) expect(c).toContain("/.ai-connectors/worktrees/");
    expect(existsSync(join(dir, "mobile-a.txt"))).toBe(false);
    expect(g("ls-files")).toContain("notes.txt");
    expect(g("ls-files")).not.toContain("mobile-a.txt");
    const mobile = (await new RunStore(dir).list()).find((r) => r.office === "mobile")!;
    expect(mobile.status).toBe("done");
    expect(mobile.worktree).toBeTruthy();
  });

  it("puts the main office's chat change on its own branch too, with plan approval off", async () => {
    const { dir, id, gates, agents } = await openMobile();
    await plansOff(dir);
    gates.dev.open();
    expect((await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "Fix the typo in the readme" } })).status).toBe(200);
    await app!.engine.settle(id);
    for (const c of writes(agents)) expect(c.split("\\").join("/")).toContain("/.ai-connectors/worktrees/");
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    await expectStatus(dir, "T-1", "needs-approval");
  });

  it("puts a run saved before this rule on its own branch when it is picked up", async () => {
    const { dir, id, gates, agents } = await openMobile();
    const sent = json(await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Fix the typo MOBILE-a", quick: true, office: "mobile" } }));
    await gates.mobile.waiting;
    await call(`/api/projects/${id}/stop`, { method: "POST", body: { office: "mobile" } });
    await app!.engine.settle(id);
    const saved = await load(dir, sent.run);
    for (const ph of saved.recipe.phases) ph.worktree = false;
    await new RunStore(dir).save({ ...saved, worktree: null, stage: "fix" });
    for (const a of Object.values(agents)) a.calls = [];
    gates.mobile.open();
    await app!.engine.resume(id, sent.run);
    await app!.engine.settle(id);
    expect(writes(agents).length).toBeGreaterThan(0);
    expect(writes(agents)).not.toContain(dir);
  });

  it("refuses a change in a project without git, saying why, but answers questions", async () => {
    const gates = { dev: new Gate(), social: new Gate(), mobile: new Gate() };
    gates.dev.open();
    gates.mobile.open();
    const agents = { claude: new GatedAgent("claude", gates), codex: new GatedAgent("codex", gates) };
    for (const a of Object.values(agents)) a.builds = true;
    const dir = tempDir();
    await initCommand(dir, { classic: true }, () => {});
    await officesCommand(dir, "add", ["mobile"], { name: "Mobile", flow: "development" }, () => {});
    await teamCommand(dir, "add", ["Mo"], { as: "fullstack", cli: "claude", office: "mobile" }, () => {});
    const change = runCommand(dir, "Fix the typo MOBILE-a", { quick: true, office: "mobile", adapters: agents }, () => {});
    await expect(change).rejects.toThrow("Mobile works on its own branch, so this project needs git with at least one commit first.");
    expect(writes(agents)).toEqual([]);
    app = await startApp({ configDir: tempDir(), key: KEY, adapters: () => agents });
    const p = await app.engine.addProject(dir);
    const asked = await app.engine.chat(p.id, "What does MOBILE-a do?", null, "mobile");
    await app.engine.settle(p.id);
    expect((await load(dir, asked.run!)).status).toBe("done");
    // The main office works in the folder itself, as before.
    const main = await runCommand(dir, "Fix the typo", { quick: true, office: "dev", adapters: agents }, () => {});
    expect(main.status).toBe("done");
    expect(writes(agents)).toEqual([dir]);
  });
});

describe("shipping a ticket while the checkout is busy", () => {
  it("turns an approval back and leaves the ticket as it was, then takes it once main is done", async () => {
    const { dir, id, gates } = await openMobile();
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    const before = await getTicket(dir, t.id);
    expect(before.status, before.history.at(-1)!.note).toBe("needs-approval");
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    const refused = await call(`/api/projects/${id}/tickets/${t.id}/approve`, { method: "POST", body: {} });
    expect(refused.status).toBe(409);
    expect(json(refused).error).toBe("Wait for the running task to finish first.");
    expect(await getTicket(dir, t.id)).toEqual(before);
    gates.dev.open();
    await app!.engine.settle(id);
    expect((await app!.engine.approveTicket(id, t.id, {})).status).toBe("shipped");
    expect(existsSync(join(dir, "mobile-a.txt"))).toBe(true);
  });

  it("approves a ticket once when you press twice", async () => {
    const { dir, id, gates } = await openMobile();
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    const both = await Promise.allSettled([app!.engine.approveTicket(id, t.id, {}), app!.engine.approveTicket(id, t.id, {})]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const now = await getTicket(dir, t.id);
    expect(now.status).toBe("shipped");
    await expectNeverFailed(dir, t.id);
  });

  it("ships an autopilot ticket by itself once main is done, and says what it waits for until then", async () => {
    const { dir, id, gates } = await openMobile(true);
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.status, { timeout: 15_000 }).toBe("needs-approval");
    expect((await getTicket(dir, t.id)).history.at(-1)!.note).toBe(
      "QA and the project manager signed it off. It waits for the work in your project folder to finish (Development's task, or a keep, push or deploy), then ships on its own. You can also approve it yourself once that's done.",
    );
    gates.dev.open();
    await app!.engine.settle(id);
    const now = await getTicket(dir, t.id);
    expect(now.status).toBe("shipped");
    await expectNeverFailed(dir, t.id);
    expect(existsSync(join(dir, "mobile-a.txt"))).toBe(true);
  });

  it("leaves a waiting autopilot ticket approvable when the app closes first", async () => {
    const { dir, id, gates } = await openMobile(true);
    const configDir = (app!.engine as unknown as { opts: { configDir: string } }).opts.configDir;
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.status, { timeout: 15_000 }).toBe("needs-approval");
    // The app closes before main is done: nothing ships it any more.
    (app!.engine as unknown as { shipWaiting(id: string): Promise<void> }).shipWaiting = async () => {};
    gates.dev.open();
    await app!.engine.settle(id);
    await app!.close();
    await expectStatus(dir, t.id, "needs-approval");
    app = await startApp({ configDir, key: KEY, adapters: () => ({}) as never });
    expect((await app.engine.approveTicket(id, t.id, {})).status).toBe("shipped");
  });

  it.each(["main is building", "main is idle"])("ships two tickets that finish together one after the other, each pushed, while %s", async (main) => {
    const { dir, id, gates, g } = await openMobile(true);
    const remote = tempDir();
    execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
    g("remote", "add", "origin", remote);
    g("push", "-q", "-u", "origin", "main");
    if (main === "main is building") {
      expect((await run(id, "dev")).status).toBe(200);
      await gates.dev.waiting;
    }
    const made = [await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile")), await app!.engine.createTicket(id, ticket("Notes MOBILE-b", "web"))];
    gates.mobile.open();
    gates.dev.open();
    await app!.engine.settle(id);
    for (const t of made) {
      const now = await getTicket(dir, t.id);
      expect(now.status, now.history.at(-1)!.note).toBe("shipped");
      await expectNeverFailed(dir, t.id);
    }
    expect(g("ls-files")).toMatch(/mobile-a\.txt[\s\S]*mobile-b\.txt/);
    expect(execFileSync("git", ["rev-parse", "main"], { cwd: remote }).toString().trim()).toBe(g("rev-parse", "HEAD"));
  });

  it("leaves a waiting ticket to you when autopilot is turned off while another one ships", async () => {
    const { dir, id, gates, g } = await openMobile(true);
    const remote = tempDir();
    execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
    g("remote", "add", "origin", remote);
    // Each deploy writes a line, then goes on until the test makes a file.
    const outside = tempDir();
    const log = join(outside, "deploys.txt");
    writeFileSync(
      join(outside, "deploy.cjs"),
      `const fs = require("fs"); fs.appendFileSync(${JSON.stringify(log)}, "deploy\\n"); const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(join(outside, "go"))})) clearInterval(t); }, 20);`,
    );
    const save = async (autoShip: boolean) => {
      const recipe = await loadRecipe(dir);
      recipe.tickets = { autoShip };
      recipe.deploy = { command: `node "${join(outside, "deploy.cjs")}"`, timeoutMinutes: 1 };
      writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
      g("commit", "-q", "-am", `Autopilot ${autoShip}`);
    };
    await save(true);
    g("push", "-q", "-u", "origin", "main");
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    const made = [await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile")), await app!.engine.createTicket(id, ticket("Notes MOBILE-b", "web"))];
    gates.mobile.open();
    for (const t of made) await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.shipWhenFree, { timeout: 15_000 }).toBe(true);
    gates.dev.open();
    await expect.poll(() => existsSync(log), { timeout: 15_000 }).toBe(true);
    await save(false);
    writeFileSync(join(outside, "go"), "");
    await app!.engine.settle(id);

    const firstIsA = g("ls-files").includes("mobile-a.txt");
    const [first, second, file] = firstIsA ? [made[0]!, made[1]!, "mobile-b.txt"] : [made[1]!, made[0]!, "mobile-a.txt"];
    await expectStatus(dir, first.id, "deployed");
    await expectStatus(dir, second.id, "needs-approval");
    const left = await getTicket(dir, second.id);
    expect(left.shipWhenFree).toBe(false);
    expect(left.history.at(-1)!.note).toBe("QA and the project manager signed it off. It waits for your OK.");
    expect(g("ls-files")).not.toContain(file);
    expect(execFileSync("git", ["ls-tree", "--name-only", "main"], { cwd: remote }).toString()).not.toContain(file);
    expect(readFileSync(log, "utf8")).toBe("deploy\n");
    const st = await app!.engine.pushInfo(id);
    const done = await app!.engine.approveTicket(id, second.id, { remote: "origin", branch: "main", head: st.head });
    expect(done.status, await story(dir, second.id)).toBe("shipped");
    expect(g("ls-files")).toContain(file);
  });

  it("checks autopilot again for a ticket that just finished, once it holds the checkout", async () => {
    const { dir, id, gates, g } = await openMobile(true);
    const engine = app!.engine as unknown as { withCheckout(id: string, work: () => Promise<unknown>, ...rest: unknown[]): Promise<unknown> };
    const withCheckout = engine.withCheckout.bind(engine);
    engine.withCheckout = (x, work, ...rest) =>
      withCheckout(x, async () => {
        const recipe = await loadRecipe(dir);
        recipe.tickets = { autoShip: false };
        writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
        g("commit", "-q", "-am", "Autopilot off");
        engine.withCheckout = withCheckout;
        return work();
      }, ...rest);
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    await expectStatus(dir, t.id, "needs-approval");
    expect(g("ls-files")).not.toContain("mobile-a.txt");
  });

  it("doesn't ship again and again when the result can't be saved, and never forgets that it was kept", async () => {
    const { dir, id, gates, g } = await openMobile(true);
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.shipWhenFree, { timeout: 15_000 }).toBe(true);
    const save = TicketStore.prototype.save;
    let tries = 0;
    // It works again after 50 tries, so a run-away loop ends and the test says so.
    TicketStore.prototype.save = async function (x: Ticket) {
      if (x.id !== t.id || ++tries > 50) return save.call(this, x);
      throw new Error("The disk is full.");
    };
    try {
      gates.dev.open();
      await app!.engine.settle(id);
    } finally {
      TicketStore.prototype.save = save;
    }
    expect(tries).toBeGreaterThan(0);
    expect(tries).toBeLessThanOrEqual(6);
    expect(g("ls-files")).toContain("mobile-a.txt");
    // The next time anything happens, it only writes down what it did.
    const head = g("rev-parse", "HEAD");
    await (app!.engine as unknown as { pumpTickets(id: string): Promise<void> }).pumpTickets(id);
    await app!.engine.settle(id);
    await expectStatus(dir, t.id, "shipped");
    await expectNeverFailed(dir, t.id);
    expect((await getTicket(dir, t.id)).history.at(-1)!.note).toContain("Kept on main");
    expect(g("rev-parse", "HEAD")).toBe(head);
  });

  /** A signed-off ticket whose changes you kept on main yourself, with a remote and a deploy command that leaves a trace. */
  async function keptTicket(before: (g: (...args: string[]) => string) => void = () => {}) {
    const opened = await openMobile();
    const { dir, id, gates, g } = opened;
    const remote = tempDir();
    execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
    const outside = tempDir();
    writeFileSync(join(outside, "deploy.cjs"), `require("fs").writeFileSync(${JSON.stringify(join(outside, "deployed"))}, "");`);
    const recipe = await loadRecipe(dir);
    recipe.deploy = { command: `node "${join(outside, "deploy.cjs")}"`, timeoutMinutes: 1 };
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    g("commit", "-q", "-am", "Deploy");
    g("remote", "add", "origin", remote);
    g("push", "-q", "-u", "origin", "main");
    g("branch", "feature");
    g("push", "-q", "origin", "feature");
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    await app!.engine.keep(id, (await getTicket(dir, t.id)).run!);
    const commit = g("rev-parse", "--short=7", "main");
    before(g);
    const refs = () => execFileSync("git", ["for-each-ref"], { cwd: remote }).toString();
    return { ...opened, t, commit, command: recipe.deploy.command, refs, deployed: () => existsSync(join(outside, "deployed")) };
  }

  it.each([
    ["the checkout is still on main", () => {}, () => {}],
    ["nothing is confirmed", () => {}, () => {}],
    ["the checkout moved to another branch since you looked", () => {}, (g) => g("checkout", "-q", "feature")],
    ["the checkout was on another branch all along", (g) => g("checkout", "-q", "feature"), () => {}],
    ["the checkout is on no branch", () => {}, (g) => g("checkout", "-q", "--detach", "HEAD~1")],
  ] as Array<[string, (g: (...args: string[]) => string) => void, (g: (...args: string[]) => string) => void]>)(
    "only finishes a ticket that was already kept, without a push or deploy, when %s",
    async (when, before, after) => {
      const { dir, id, t, g, commit, command, refs, deployed } = await keptTicket(before);
      const st = await app!.engine.pushInfo(id);
      const sent = refs();
      after(g);
      const done = await app!.engine.approveTicket(id, t.id, when === "nothing is confirmed" ? {} : { remote: "origin", branch: st.branch, head: st.head, deploy: command });
      expect(done.status, await story(dir, t.id)).toBe("shipped");
      expect(done.history.at(-1)!.note).toBe(
        `You approved it. Its changes were already kept on main (commit ${commit}). Nothing was pushed or deployed now: use Push or Deploy if you still want that.`,
      );
      expect(refs()).toBe(sent);
      expect(deployed()).toBe(false);
    },
  );

  it.each([true, false])("says what it can't know when the app closed while shipping a ticket (autopilot now %s)", async (autoShip) => {
    const { dir, id, t, g, commit, refs, deployed } = await keptTicket();
    const recipe = await loadRecipe(dir);
    recipe.tickets = { autoShip };
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    g("commit", "-q", "-am", "Autopilot", "--allow-empty");
    const sent = refs();
    // As the app left it: kept, but the ticket still says it waits to ship.
    await new TicketStore(dir).move(t.id, "needs-approval", "It waits.", { shipWhenFree: true });
    await (app!.engine as unknown as { pumpTickets(id: string): Promise<void> }).pumpTickets(id);
    await app!.engine.settle(id);
    const now = await getTicket(dir, t.id);
    expect([now.status, now.shipWhenFree]).toEqual(["needs-approval", false]);
    expect(now.history.at(-1)!.note).toBe(
      `Its changes were already kept on main (commit ${commit}). A push or deploy may already have run; I can't tell. Approving only finishes the ticket: use Push or Deploy if you still want that.`,
    );
    expect(refs()).toBe(sent);
    expect(deployed()).toBe(false);
  });

  it("leaves a ticket you closed closed, even with a result still to write down", async () => {
    const { dir, id, gates } = await openMobile(true);
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.shipWhenFree, { timeout: 15_000 }).toBe(true);
    const save = TicketStore.prototype.save;
    TicketStore.prototype.save = async () => {
      throw new Error("The disk is full.");
    };
    try {
      gates.dev.open();
      await app!.engine.settle(id);
    } finally {
      TicketStore.prototype.save = save;
    }
    const engine = app!.engine as unknown as { unsaved: Map<string, unknown> };
    expect(engine.unsaved.size).toBe(1);
    await app!.engine.closeTicket(id, t.id);
    await app!.engine.settle(id);
    await expectStatus(dir, t.id, "closed");
    expect(engine.unsaved.size).toBe(0);
  });

  it("fails a waiting ticket whose run can't be read, so it holds nobody's queue", async () => {
    const { dir, id, gates } = await openMobile(true);
    const dev = json(await run(id, "dev")).run as string;
    await gates.dev.waiting;
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.shipWhenFree, { timeout: 15_000 }).toBe(true);
    writeFileSync(join(new RunStore(dir).dir((await getTicket(dir, t.id)).run!), "run.json"), "{");
    gates.dev.open();
    await app!.engine.settle(id);
    const now = await getTicket(dir, t.id);
    expect([now.status, now.shipWhenFree]).toEqual(["failed", false]);
    expect(now.history.at(-1)!.note).toBe("It was signed off, but I can't read its run, so I can't keep its changes. Try again to start it over.");
    await app!.engine.discard(id, dev);
    const next = [await app!.engine.createTicket(id, ticket("Dev notes")), await app!.engine.createTicket(id, ticket("Notes MOBILE-b", "mobile"))];
    await app!.engine.settle(id);
    for (const n of next) await expectStatus(dir, n.id, "shipped");
  });

  it("says the changes are kept when only the run's record of it can't be saved", async () => {
    const { dir, id, gates, g } = await openMobile();
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    const save = RunStore.prototype.save;
    RunStore.prototype.save = async () => {
      throw new Error("The disk is full.");
    };
    try {
      const done = await app!.engine.approveTicket(id, t.id, {});
      expect(done.history.at(-1)!.note).toBe("You approved it. The changes are kept on main, but I couldn't save that to the run: The disk is full.");
    } finally {
      RunStore.prototype.save = save;
    }
    expect(g("ls-files")).toContain("mobile-a.txt");
    expect((await getTicket(dir, t.id)).history.at(-1)!.note).not.toContain("couldn't be kept");
  });

  it("keeps an autopilot ticket approvable when the keep is refused, with the reason, and doesn't try again", async () => {
    const { dir, id, gates, g } = await openMobile(true);
    writeFileSync(join(dir, "README.md"), "my own work\n");
    gates.mobile.open();
    const reason = "Your project has changes that aren't committed yet. Commit or stash them first, so nothing of yours gets mixed in.";
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    await expectStatus(dir, t.id, "needs-approval");
    const before = await getTicket(dir, t.id);
    expect(before.shipWhenFree).toBe(false);
    expect(before.history.at(-1)!.note).toBe(`QA and the project manager signed it off, but it couldn't be kept yet: ${reason} Press Keep once that's sorted.`);
    // By hand you get the same reason, and the ticket stays as it was.
    const refused = await call(`/api/projects/${id}/tickets/${t.id}/approve`, { method: "POST", body: {} });
    expect(refused.status).toBe(409);
    expect(json(refused).error).toBe(reason);
    await app!.engine.settle(id);
    expect(await getTicket(dir, t.id)).toEqual(before);
    g("checkout", "--", "README.md");
    await (app!.engine as unknown as { pumpTickets(id: string): Promise<void> }).pumpTickets(id);
    await app!.engine.settle(id);
    expect(await getTicket(dir, t.id)).toEqual(before);
    expect((await app!.engine.approveTicket(id, t.id, {})).status).toBe("shipped");
  });

  it("keeps a ticket whose merge clashes waiting, to be brought up to date", async () => {
    const { dir, id, gates, g } = await openMobile();
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    writeFileSync(join(dir, "mobile-a.txt"), "something else\n");
    g("add", "mobile-a.txt");
    g("commit", "-q", "-m", "Mine");
    const done = await app!.engine.approveTicket(id, t.id, {});
    expect(done.status).toBe("needs-approval");
    expect(done.history.at(-1)!.note).toMatch(/^The changes clash/);
  });
});

/** The project as the app's list shows it. */
const listed = async (id: string) => json(await call("/api/projects")).find((p: { id: string }) => p.id === id);
/** Start work in an office that fails once its run exists. */
async function failIn(id: string, office: string, message: string, main = false): Promise<void> {
  const engine = app!.engine as unknown as { launch(id: string, office: object, go: (onEvent: (e: object) => void) => Promise<unknown>): Promise<unknown> };
  await engine.launch(id, { id: office, name: office, hasOffices: true, main }, async (onEvent) => {
    onEvent({ type: "run.started", run: `failed-${office}` });
    await new Promise((r) => setTimeout(r, 5));
    throw new Error(message);
  });
  await app!.engine.settle(id);
}

describe("the project list shows every office's work", () => {
  it("shows social working while dev is idle, and the dev run that waits on Keep", async () => {
    const { id, gates } = await openBuilding();
    gates.dev.open();
    const dev = json(await run(id, "dev")).run as string;
    await app!.engine.settle(id);
    const social = json(await run(id, "social")).run as string;
    await gates.social.waiting;
    const p = await listed(id);
    expect(p.offices).toEqual([
      { id: "dev", name: "Development", needs: null, running: null, stopping: false, error: null, waiting: expect.objectContaining({ kind: "keep" }) },
      { id: "social", name: "Social media", needs: null, running: social, stopping: false, error: null, waiting: null },
    ]);
    expect([p.running, p.stopping, p.error]).toEqual([null, false, null]);
    expect(p.waiting).toMatchObject({ kind: "keep" });
    // The page finds that run by its office.
    const runs = json(await call(`/p/${id}/office/api/runs`)) as Array<{ id: string; office: string | null }>;
    expect(runs.map((r) => [r.id, r.office])).toEqual([[social, "social"], [dev, "dev"]]);
    // While git work holds the checkout, Keep would be refused.
    const e = app!.engine as unknown as { withCheckout(id: string, work: () => Promise<unknown>): Promise<unknown> };
    await e.withCheckout(id, async () => expect((await listed(id)).waiting).toBeNull());
    gates.social.open();
    await app!.engine.settle(id);
    // Still there, though the social run is newer.
    expect((await listed(id)).waiting).toMatchObject({ kind: "keep" });
  });

  it("shows the main office's work as running, and which office is stopping", async () => {
    const { id, gates } = await open(true);
    const dev = json(await run(id, "dev")).run as string;
    await gates.dev.waiting;
    await run(id, "social");
    await gates.social.waiting;
    // As right after Stop, before the run has ended.
    (app!.engine as unknown as { running: Map<string, { stopping: boolean }> }).running.get(`${id}\u0000social`)!.stopping = true;
    const p = await listed(id);
    expect([p.running, p.stopping, p.waiting]).toEqual([dev, false, null]);
    expect(p.offices.map((o: { stopping: boolean }) => o.stopping)).toEqual([false, true]);
    gates.dev.open();
    gates.social.open();
    await app!.engine.settle(id);
  });

  it("shows a social plan that waits while the main office works, reading the runs once", async () => {
    const { dir, id, gates } = await open(true);
    gates.social.open();
    const social = json(await run(id, "social")).run as string;
    await app!.engine.settle(id);
    const state = await load(dir, social);
    await new RunStore(dir).save({ ...state, status: "paused", approval: { plan: "1. Post", summary: "Post" } } as unknown as RunState);
    await run(id, "dev");
    await gates.dev.waiting;
    const list = RunStore.prototype.list;
    let reads = 0;
    RunStore.prototype.list = function () {
      reads++;
      return list.call(this);
    };
    try {
      const p = await listed(id);
      expect(p.waiting).toBeNull();
      expect(p.offices.map((o: { waiting: { kind: string } | null }) => o.waiting?.kind ?? null)).toEqual([null, "plan"]);
      expect(reads).toBe(1);
    } finally {
      RunStore.prototype.list = list;
    }
    gates.dev.open();
    await app!.engine.settle(id);
  });

  it("only offers another office's changes to keep while the checkout is free", async () => {
    const { dir, id, gates } = await openMobile();
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    // As a run of yours, not a ticket's.
    await new TicketStore(dir).move(t.id, "closed", "Closed.", { run: null });
    const waits = async () => (await listed(id)).offices.map((o: { waiting: { kind: string } | null }) => o.waiting?.kind ?? null);
    expect(await waits()).toEqual([null, null, "keep", null]);
    await run(id, "dev");
    await gates.dev.waiting;
    expect(await waits()).toEqual([null, null, null, null]);
    expect((await app!.engine.tickets(id)).checkoutBusy).toBe(true);
    gates.dev.open();
    await app!.engine.settle(id);
    expect((await app!.engine.tickets(id)).checkoutBusy).toBe(false);
  });

  it("says which office works that isn't listed any more", async () => {
    const { dir, id, gates } = await open(true);
    await run(id, "social");
    await gates.social.waiting;
    expect((await listed(id)).unlisted).toBeNull();
    const recipe = await loadRecipe(dir);
    recipe.offices = recipe.offices.map((o) => (o.id === "social" ? { ...o, id: "news" } : o));
    for (const m of recipe.team!.members) if (m.office === "social") m.office = "news";
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    expect((await listed(id)).unlisted).toEqual({ id: "social", stopping: false });
    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: { office: "social" } })).status).toBe(200);
    await app!.engine.settle(id);
    expect((await listed(id)).unlisted).toBeNull();
  });

  it("lists no offices for a project without them", async () => {
    const { id, gates } = await open(false);
    const r = json(await run(id)).run as string;
    await gates.dev.waiting;
    expect(await listed(id)).toMatchObject({ offices: [], running: r, stopping: false, waiting: null });
    gates.dev.open();
    await app!.engine.settle(id);
  });

  it("shows a failed run's error with its own office until that office works again", async () => {
    const { id, gates } = await open(true);
    await failIn(id, "social", "Social broke.");
    let p = await listed(id);
    expect(p.error).toBeNull();
    expect(p.offices.map((o: { error: string | null }) => o.error)).toEqual([null, "Social broke."]);
    gates.social.open();
    await run(id, "social");
    await app!.engine.settle(id);
    p = await listed(id);
    expect(p.offices.map((o: { error: string | null }) => o.error)).toEqual([null, null]);
  });

  it("doesn't bring back an old error after a later run went well", async () => {
    const { id, gates } = await open(false);
    await failIn(id, "studio", "Old trouble.", true);
    expect((await listed(id)).error).toBe("Old trouble.");
    gates.dev.open();
    expect((await run(id)).status).toBe(200);
    await app!.engine.settle(id);
    expect((await listed(id)).error).toBeNull();
    expect(json(await call(`/api/projects/${id}/chat`)).error).toBeNull();
  });
});

describe("what a ticket says about itself", () => {
  const shown = async (id: string, t: string) => (await app!.engine.tickets(id)).tickets.find((x) => x.id === t)!;

  it("says a ticket ships on its own, and only counts it for you when nothing will ship it", async () => {
    const { dir, id, gates } = await openMobile(true);
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.shipWhenFree, { timeout: 15_000 }).toBe(true);
    expect((await shown(id, t.id)).shipsItself).toBe(true);
    expect((await listed(id)).tickets).toMatchObject({ waiting: 0, open: 1, latest: { id: t.id, label: "Waiting to ship", shipsItself: true } });
    const runId = (await getTicket(dir, t.id)).run;
    const office = json(await call(`/p/${id}/office/api/runs/${runId}`));
    expect(office.ticket.label).toBe("Waiting to ship");
    expect(office.waiting).toBeNull();
    // Nothing ships it now (as after the app was closed), so it is yours to approve.
    (app!.engine as unknown as { shipWaiting(id: string): Promise<void> }).shipWaiting = async () => {};
    gates.dev.open();
    await app!.engine.settle(id);
    expect((await shown(id, t.id)).shipsItself).toBe(false);
    expect((await listed(id)).tickets).toMatchObject({ waiting: 1, latest: { label: "Needs your approval", shipsItself: false } });
    expect(json(await call(`/p/${id}/office/api/runs/${runId}`)).ticket.label).toBe("Needs your approval");
    expect((await app!.engine.approveTicket(id, t.id, {})).status).toBe("shipped");
  });

  it("tells the page that a ticket is already kept, and says so when you close it", async () => {
    const { dir, id, gates, g } = await openMobile();
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    expect((await shown(id, t.id)).kept).toBeNull();
    const runId = (await getTicket(dir, t.id)).run!;
    await app!.engine.keep(id, runId);
    const commit = g("rev-parse", "--short=7", "main");
    expect((await shown(id, t.id)).kept).toMatchObject({ target: "main" });
    const office = json(await call(`/p/${id}/office/api/runs/${runId}`));
    expect(office.waiting).toEqual({ kind: "ticket", ticket: "finish", text: `${t.id} is signed off and its changes are already kept. It only has to be finished.` });
    const closed = await app!.engine.closeTicket(id, t.id);
    expect(closed.history.at(-1)!.note).toBe(`Closed. Its changes stay on main (commit ${commit}).`);
    expect(existsSync(join(dir, "mobile-a.txt"))).toBe(true);
  });

  it("doesn't offer to finish a ticket while it is still being pushed and deployed", async () => {
    const { dir, id, gates } = await openMobile();
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await app!.engine.settle(id);
    const runId = (await getTicket(dir, t.id)).run!;
    const engine = app!.engine as unknown as { shipSteps(...a: unknown[]): Promise<unknown> };
    const steps = engine.shipSteps;
    let during: unknown[] = [];
    engine.shipSteps = async function (...a) {
      const end = await steps.apply(this, a);
      // Kept by now, and the ticket still says needs-approval.
      during = [(await load(dir, runId)).changes?.kept, (await shown(id, t.id)).kept, json(await call(`/p/${id}/office/api/runs/${runId}`)).waiting];
      return end;
    };
    await app!.engine.approveTicket(id, t.id, {});
    expect(during).toEqual([true, null, null]);
  });

  it("only says the changes were thrown away when they were", async () => {
    const { dir, id, gates, g } = await openMobile();
    gates.mobile.open();
    const made = [await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile")), await app!.engine.createTicket(id, ticket("Notes MOBILE-b", "web"))];
    await app!.engine.settle(id);
    const branch = (await load(dir, (await getTicket(dir, made[0]!.id)).run!)).worktree!.branch;
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    const busy = await app!.engine.closeTicket(id, made[0]!.id);
    expect(busy.history.at(-1)!.note).toBe(`Closed. Its changes weren't thrown away, because your project folder was in use. They are still on ${branch}.`);
    expect(g("branch", "--list", branch)).toContain(branch);
    gates.dev.open();
    await app!.engine.settle(id);
    const free = await app!.engine.closeTicket(id, made[1]!.id);
    expect(free.history.at(-1)!.note).toBe("Closed. Any changes it made were thrown away.");
  });
});

/** Holds the first call of one of an object's methods until the test lets it go on. */
function holdOnce(on: object, method: string, when: (...a: any[]) => boolean = () => true): Gate {
  const o = on as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const own = Object.prototype.hasOwnProperty.call(o, method);
  const real = o[method]!;
  const gate = new Gate();
  let held = false;
  o[method] = async function (this: unknown, ...a: unknown[]) {
    if (!held && when(...a)) {
      held = true;
      if (own) o[method] = real;
      else delete o[method];
      gate.reached();
      await gate.opened;
    }
    return real.apply(this ?? o, a);
  };
  return gate;
}

/** A deploy command that leaves a trace, then goes on until the test lets it end. */
async function slowDeploy(dir: string, g: (...args: string[]) => string, autoShip: boolean) {
  const outside = tempDir();
  const log = join(outside, "deploys.txt");
  writeFileSync(
    join(outside, "deploy.cjs"),
    `const fs = require("fs"); fs.appendFileSync(${JSON.stringify(log)}, "deploy\\n"); const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(join(outside, "go"))})) clearInterval(t); }, 20);`,
  );
  const recipe = await loadRecipe(dir);
  recipe.tickets = { autoShip };
  recipe.deploy = { command: `node "${join(outside, "deploy.cjs")}"`, timeoutMinutes: 1 };
  writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
  g("commit", "-q", "-am", "Deploy");
  return { command: recipe.deploy.command, log, started: () => existsSync(log), go: () => writeFileSync(join(outside, "go"), "") };
}

describe("closing a ticket while it ships", () => {
  const SHIPPING = "This ticket is being shipped right now. Wait until that's done.";
  const MOVING = "The team is moving this ticket on right now. Try again in a moment.";
  const close = (id: string, t: string) => call(`/api/projects/${id}/tickets/${t}/close`, { method: "POST", body: {} });

  const cases = [true, false].flatMap((offices) =>
    (["autopilot", "your approval"] as const).flatMap((how) => (["before the checkout is taken", "during the keep", "during the deploy"] as const).map((when) => ({ offices, how, when }))),
  );
  it.each(cases)("is refused, and the ticket ships as if you never pressed ($how, $when, offices: $offices)", async ({ offices, how, when }) => {
    const { dir, id, gates, g } = await openBuilding(undefined, offices);
    const auto = how === "autopilot";
    const deploy = await slowDeploy(dir, g, auto);
    const e = app!.engine;
    gates.dev.open();
    let hold: Gate | null = null;
    const holdShip = () => {
      if (when === "before the checkout is taken") hold = holdOnce(e, "withCheckout");
      if (when === "during the keep") hold = holdOnce(e, "vaultInside");
    };
    if (auto) holdShip();
    const t = await e.createTicket(id, ticket("Dev notes"));
    let approved: Promise<Ticket> | null = null;
    if (!auto) {
      await e.settle(id);
      await expectStatus(dir, t.id, "needs-approval");
      holdShip();
      approved = e.approveTicket(id, t.id, { branch: "main", head: g("rev-parse", "HEAD"), deploy: deploy.command });
    }
    if (hold) await (hold as Gate).waiting;
    else await expect.poll(deploy.started, { timeout: 15_000 }).toBe(true);
    const before = await getTicket(dir, t.id);
    const refused = await close(id, t.id);
    expect(refused.status, refused.body).toBe(409);
    expect(json(refused).error).toBe(SHIPPING);
    expect(await getTicket(dir, t.id)).toEqual(before);
    (hold as Gate | null)?.open();
    deploy.go();
    await approved;
    await e.settle(id);
    await expectStatus(dir, t.id, "deployed");
    expect(g("ls-files")).toContain("notes.txt");
    expect(readFileSync(deploy.log, "utf8")).toBe("deploy\n");
    // Nothing is left marked: it can be closed now.
    expect((await close(id, t.id)).status).toBe(200);
  });

  it("is refused while a ticket that waited for the checkout ships", async () => {
    const { dir, id, gates, g } = await openMobile(true);
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.mobile.open();
    const t = await app!.engine.createTicket(id, ticket("Notes MOBILE-a", "mobile"));
    await expect.poll(async () => (await new TicketStore(dir).get(t.id))?.shipWhenFree, { timeout: 15_000 }).toBe(true);
    const hold = holdOnce(app!.engine, "vaultInside");
    gates.dev.open();
    await hold.waiting;
    const refused = await close(id, t.id);
    expect([refused.status, json(refused).error]).toEqual([409, SHIPPING]);
    hold.open();
    await app!.engine.settle(id);
    await expectStatus(dir, t.id, "shipped");
    expect(g("ls-files")).toContain("mobile-a.txt");
  });

  it.each([true, false])("is refused while the ticket goes from plan to build (offices: %s)", async (offices) => {
    const { dir, id, gates } = await openBuilding(undefined, offices);
    gates.dev.open();
    const hold = holdOnce(app!.engine, "ticketAfterRun");
    const t = await app!.engine.createTicket(id, ticket("Dev notes"));
    await hold.waiting;
    const before = await getTicket(dir, t.id);
    const refused = await close(id, t.id);
    expect([refused.status, json(refused).error]).toEqual([409, MOVING]);
    expect(await getTicket(dir, t.id)).toEqual(before);
    hold.open();
    await app!.engine.settle(id);
    await expectStatus(dir, t.id, "needs-approval");
  });

  it("is refused until the result is written down", async () => {
    const { dir, id, gates } = await openBuilding(undefined, false);
    gates.dev.open();
    const t = await app!.engine.createTicket(id, ticket("Dev notes"));
    await app!.engine.settle(id);
    const hold = holdOnce(TicketStore.prototype, "save", (x: Ticket) => x.status === "shipped");
    const approved = app!.engine.approveTicket(id, t.id, {});
    await hold.waiting;
    const refused = await close(id, t.id);
    expect([refused.status, json(refused).error]).toEqual([409, SHIPPING]);
    hold.open();
    expect((await approved).status).toBe("shipped");
  });

  it.each([true, false])("never ships or approves a ticket that is being closed (offices: %s)", async (offices) => {
    const { dir, id, gates, g } = await openBuilding(undefined, offices);
    gates.dev.open();
    const t = await app!.engine.createTicket(id, ticket("Dev notes"));
    await app!.engine.settle(id);
    // It would ship on its own as soon as the checkout is free, which it is once its changes are thrown away.
    const recipe = await loadRecipe(dir);
    recipe.tickets = { autoShip: true };
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    g("commit", "-q", "-am", "Autopilot on");
    await new TicketStore(dir).move(t.id, "needs-approval", "It waits.", { shipWhenFree: true });
    const hold = holdOnce(TicketStore.prototype, "move", (_: string, status: string) => status === "closed");
    const closing = close(id, t.id);
    await hold.waiting;
    await app!.engine.settle(id);
    await expect(app!.engine.approveTicket(id, t.id, {})).rejects.toThrow("This ticket is being closed right now.");
    await expectStatus(dir, t.id, "needs-approval");
    hold.open();
    expect(json(await closing).status).toBe("closed");
    await app!.engine.settle(id);
    expect(history(await getTicket(dir, t.id)).slice(-2)).toEqual(["needs-approval", "closed"]);
    expect(g("ls-files")).not.toContain("notes.txt");
  });

  it("doesn't start a ticket that is being closed", async () => {
    const { dir, id } = await openBuilding(undefined, false);
    const store = new TicketStore(dir);
    const t = await store.create({ ...ticket("Dev notes"), acceptance: ["it is there"] } as never);
    const hold = holdOnce(TicketStore.prototype, "move", (_: string, status: string) => status === "closed");
    const closing = close(id, t.id);
    await hold.waiting;
    await (app!.engine as unknown as { pumpTickets(id: string): Promise<void> }).pumpTickets(id);
    expect(await new RunStore(dir).list()).toEqual([]);
    hold.open();
    expect((await closing).status).toBe(200);
    await app!.engine.settle(id);
    expect(history(await getTicket(dir, t.id))).toEqual(["new", "closed"]);
  });

  it("never moves a closed ticket again", async () => {
    const store = new TicketStore(tempDir());
    const t = await store.create({ ...ticket("Dev notes"), acceptance: ["it is there"] } as never);
    const closed = await store.move(t.id, "closed", "Closed.");
    expect(await store.move(t.id, "deployed", "Shipped.")).toEqual(closed);
    expect(await store.get(t.id)).toEqual(closed);
  });
});

describe("tickets in line behind git work of yours", () => {
  const cases = [true, false].flatMap((offices) => (["keep", "discard", "push", "deploy"] as const).map((what) => ({ offices, what })));
  it.each(cases)("start once your $what is done (offices: $offices)", async ({ offices, what }) => {
    const { dir, id, gates, g } = await openBuilding(undefined, offices);
    const e = app!.engine;
    gates.dev.open();
    let t: Ticket;
    if (what === "keep" || what === "discard") {
      const yours = json(await run(id)).run as string;
      await e.settle(id);
      // Your changes wait on you, so the ticket waits too.
      t = await e.createTicket(id, ticket("Dev notes"));
      await e.settle(id);
      await expectStatus(dir, t.id, "new");
      await e[what](id, yours);
    } else {
      const remote = tempDir();
      execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
      g("remote", "add", "origin", remote);
      const recipe = await loadRecipe(dir);
      recipe.deploy = { command: 'node -e "0"', timeoutMinutes: 1 };
      writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
      g("commit", "-q", "-am", "Deploy");
      const { head } = await e.pushInfo(id);
      const hold = holdOnce(e, what === "push" ? "pushHeld" : "deployHeld");
      const yours = what === "push" ? e.push(id, { remote: "origin", branch: "main", head }) : e.deploy(id, { command: recipe.deploy.command, head });
      await hold.waiting;
      t = await e.createTicket(id, ticket("Dev notes"));
      await expectStatus(dir, t.id, "new");
      hold.open();
      await yours;
    }
    await e.settle(id);
    await expectStatus(dir, t.id, "needs-approval");
  });

  it.each([true, false])("aren't tried again and again when they can't be saved (offices: %s)", async (offices) => {
    const { dir, id, gates } = await openBuilding(undefined, offices);
    const e = app!.engine;
    gates.dev.open();
    const yours = json(await run(id)).run as string;
    await e.settle(id);
    const t = await e.createTicket(id, ticket("Dev notes"));
    await e.settle(id);
    const save = TicketStore.prototype.save;
    let tries = 0;
    // It works again after 50 tries, so a run-away loop ends and the test says so.
    TicketStore.prototype.save = async function (x: Ticket) {
      if (x.id !== t.id || ++tries > 50) return save.call(this, x);
      throw new Error("The disk is full.");
    };
    try {
      await e.discard(id, yours);
      await e.settle(id);
    } finally {
      TicketStore.prototype.save = save;
    }
    expect(tries).toBeGreaterThan(0);
    expect(tries).toBeLessThanOrEqual(6);
    await expectStatus(dir, t.id, "new");
  });

  it("doesn't call a ticket that was created a failed submit when the queue can't be looked at", async () => {
    const { dir, id, gates } = await openBuilding(undefined, false);
    const engine = app!.engine as unknown as { pumpOffice(...a: unknown[]): Promise<void>; pumpTickets(id: string): Promise<void> };
    const pumpOffice = engine.pumpOffice;
    engine.pumpOffice = async () => {
      throw new Error("The disk is busy.");
    };
    const made = await call(`/api/projects/${id}/tickets`, { method: "POST", body: ticket("Dev notes") });
    expect([made.status, json(made).id, json(made).status]).toEqual([200, "T-1", "new"]);
    engine.pumpOffice = pumpOffice;
    gates.dev.open();
    await engine.pumpTickets(id);
    await app!.engine.settle(id);
    await expectStatus(dir, "T-1", "needs-approval");
  });
});

/** The chat as it was before changes became tickets, for the runs it left waiting. Returns the switch back to now. */
function beforeTickets(server: AppServer): () => void {
  const e = server.engine as unknown as { chatToTicket?: unknown };
  e.chatToTicket = async () => null;
  return () => void delete e.chatToTicket;
}

describe("a message that goes on with another office's run", () => {
  const chat = (id: string, message: string, conversation?: string, office?: string) =>
    call(`/api/projects/${id}/chat`, { method: "POST", body: { message, ...(conversation ? { conversation } : {}), ...(office ? { office } : {}) } });
  const BUSY = "Social media is already working on a task. Wait for it to finish first.";

  it.each(["go on", "yes"])("runs in that office's slot, once: %s", async (says) => {
    const { dir, id, gates, agents } = await open(true);
    const now = beforeTickets(app!);
    await teamCommand(dir, "add", ["Pam"], { as: "pm", cli: "claude", office: "social" }, () => {});
    if (says === "go on") await plansOff(dir);
    if (says === "yes") gates.social.open();
    const sent = json(await chat(id, says === "yes" ? "/plan write the weekly post" : "Fix the typo in the post", undefined, "social"));
    if (says === "go on") {
      await gates.social.waiting;
      app!.engine.stop(id, "social");
    }
    await app!.engine.settle(id);
    expect((await load(dir, sent.run)).status).toBe("paused");
    now();
    gates.social = new Gate();
    for (const a of Object.values(agents)) a.calls = [];
    // The page names no office.
    const on = await chat(id, says, sent.conversation);
    expect(on.status, on.body).toBe(200);
    expect(json(on).run).toBe(sent.run);
    await gates.social.waiting;
    const p = await listed(id);
    expect(p.offices.map((o: any) => [o.id, o.running])).toEqual([["dev", null], ["social", sent.run]]);
    // A second message, or the same one again, is turned back wherever it would go.
    for (const [message, office] of [[says, undefined], ["And why?", undefined], [says, "dev"], ["And why?", "dev"]] as const) {
      const again = await chat(id, message, sent.conversation, office);
      expect([again.status, json(again).error]).toEqual([409, BUSY]);
    }
    expect(Object.values(agents).flatMap((a) => a.calls)).toHaveLength(1);
    // The main office is free all along.
    expect((await run(id, "dev")).status).toBe(200);
    gates.social.open();
    gates.dev.open();
    await app!.engine.settle(id);
    expect((await load(dir, sent.run)).status).toBe("done");
  });

  it("is turned back while that office already goes on with the run", async () => {
    const { dir, id, gates, agents } = await open(true);
    const now = beforeTickets(app!);
    await plansOff(dir);
    const sent = json(await chat(id, "Fix the typo in the post", undefined, "social"));
    await gates.social.waiting;
    app!.engine.stop(id, "social");
    await app!.engine.settle(id);
    now();
    gates.social = new Gate();
    for (const a of Object.values(agents)) a.calls = [];
    expect((await call(`/api/projects/${id}/resume`, { method: "POST", body: { run: sent.run } })).status).toBe(200);
    await gates.social.waiting;
    const on = await chat(id, "go on", sent.conversation);
    expect([on.status, json(on).error]).toEqual([409, BUSY]);
    expect(Object.values(agents).flatMap((a) => a.calls)).toHaveLength(1);
    gates.social.open();
    await app!.engine.settle(id);
    expect((await load(dir, sent.run)).status).toBe("done");
  });

  it("turns back one of two questions sent to two offices at once in one conversation", async () => {
    const { id, gates } = await open(true);
    const first = json(await chat(id, "remember that the brand is blue"));
    const both = await Promise.all([chat(id, "What is in the post?", first.conversation, "social"), chat(id, "What is in the readme?", first.conversation, "dev")]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    gates.social.open();
    gates.dev.open();
    await app!.engine.settle(id);
  });
});
