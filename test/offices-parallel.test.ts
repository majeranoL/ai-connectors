import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentAdapter, StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand, officesCommand, teamCommand } from "../src/cli/commands.js";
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
 * a step in the social office's folder waits at the social gate, any other at the dev gate.
 * It gives up when the run is stopped.
 */
class GatedAgent implements AgentAdapter {
  calls: StepRequest[] = [];
  /** Whether a build step also writes notes.txt, so there are changes to keep. */
  builds = false;
  constructor(
    readonly name: AgentName,
    private readonly gates: { dev: Gate; social: Gate },
  ) {}
  async run(req: StepRequest): Promise<StepOutcome> {
    this.calls.push(req);
    const gate = req.cwd.split("\\").join("/").includes("offices/social") ? this.gates.social : this.gates.dev;
    gate.reached();
    const stopped = new Promise<"stopped">((resolve) => {
      if (req.signal?.aborted) resolve("stopped");
      req.signal?.addEventListener("abort", () => resolve("stopped"));
    });
    if ((await Promise.race([gate.opened, stopped])) === "stopped") return { kind: "error", message: "Stopped." };
    if (this.builds && req.access === "write") writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
    return "findings" in ((req.schema.properties as object) ?? {}) ? ok(review()) : ok(work({ plan: "1. Do it" }));
  }
  async check() {
    return { ok: true, version: `gated-${this.name} 1.0` };
  }
}

async function open(withOffices: boolean) {
  const gates = { dev: new Gate(), social: new Gate() };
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
    const dev = await chat("dev", "Fix the typo in the readme");
    expect(dev.status).toBe(200);
    await gates.dev.waiting;
    // An idle conversation never shows another conversation's pending message.
    const idle = json(await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "remember that the brand is blue", office: "social" } })).conversation as string;
    const idleState = json(await call(`/api/projects/${id}/chat?conversation=${idle}`));
    expect(idleState.pending).toBeNull();
    expect(idleState.error).toBeNull();
    expect(idleState.pendingByOffice.dev.message).toBe("Fix the typo in the readme");
    const social = await chat("social", "Write the weekly post");
    expect(social.status).toBe(200);
    await gates.social.waiting;
    const again = await chat("social", "And a second post");
    expect(again.status).toBe(409);
    expect(json(again).error).toBe("Social media is already working on a task. Wait for it to finish first.");

    const state = json(await call(`/api/projects/${id}/chat?conversation=${json(social).conversation}`));
    expect(Object.keys(state.pendingByOffice).sort()).toEqual(["dev", "social"]);
    expect(state.pendingByOffice.dev.message).toBe("Fix the typo in the readme");
    expect(state.pendingByOffice.social.message).toBe("Write the weekly post");
    expect(state.pendingByOffice.social.stopping).toBe(false);
    // pending follows the conversation asked for
    expect(state.pending.message).toBe("Write the weekly post");
    const devState = json(await call(`/api/projects/${id}/chat?conversation=${json(dev).conversation}`));
    expect(devState.pending.message).toBe("Fix the typo in the readme");

    gates.dev.open();
    gates.social.open();
    await app!.engine.settle(id);
    const done = json(await call(`/api/projects/${id}/chat`));
    expect(done.pending).toBeNull();
    expect(done.pendingByOffice).toEqual({});
  });

  it("keeps pending as it was without offices", async () => {
    const { id, gates } = await open(false);
    const sent = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "Fix the typo in the readme" } });
    expect(sent.status).toBe(200);
    await gates.dev.waiting;
    const state = json(await call(`/api/projects/${id}/chat`));
    expect(state.pending.message).toBe("Fix the typo in the readme");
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

/** Opens a project with offices whose agents write a file when they build, set up and committed. */
async function openBuilding(setup: (dir: string) => Promise<void> = async () => {}) {
  const opened = await open(true);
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
    expect((await getTicket(dir, dev.id)).status).toBe("needs-approval");
    expect((await getTicket(dir, social.id)).status).toBe("shipped");
    expect((await getTicket(dir, later.id)).status).toBe("shipped");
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
    expect((await getTicket(dir, dev.id)).status).toBe("needs-approval");
    expect((await getTicket(dir, social.id)).status).toBe("new");
  });

  it("answers a social ticket's questions while dev is busy", async () => {
    const { dir, id, gates } = await openBuilding();
    gates.social.open();
    const t = await app!.engine.createTicket(id, ticket("Weekly post", "social"));
    await app!.engine.settle(id);
    const done = await getTicket(dir, t.id);
    // Put it back to where the project manager asks: its plan waits, with a question.
    const saved = await load(dir, done.run!);
    await new RunStore(dir).save({ ...saved, status: "paused", approval: { phase: "work" } as never, reason: null });
    await new TicketStore(dir).move(t.id, "needs-info", "Needs one answer.", { questions: ["Which brand?"] });
    expect((await run(id, "dev")).status).toBe(200);
    await gates.dev.waiting;
    gates.social = new Gate();
    await app!.engine.answerTicket(id, t.id, "The blue one");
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
    for (const go of [() => e.keep(id, "x"), () => e.push(id, {}), () => e.keepAndPush(id, "x", {}), () => e.deploy(id, {}), () => e.discard(id, "x")]) {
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
    recipe.deploy = { command: 'node -e "setTimeout(() => {}, 1500)"', timeoutMinutes: 1 };
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(recipe));
    const head = (await e.deployInfo(id)).head;
    const deploying = e.deploy(id, { command: recipe.deploy.command, head });
    // Every other piece of git work is turned back while it runs, and being turned back doesn't free the checkout.
    const others = await Promise.allSettled([e.keep(id, dev), e.discard(id, dev), e.push(id, {}), e.deploy(id, {})]);
    expect(others.map((r) => (r.status === "rejected" ? (r.reason as Error).message : r.status))).toEqual(Array(4).fill("Wait for the running task to finish first."));
    expect((await run(id, "dev")).status).toBe(409);
    // A simple office doesn't touch the checkout, so it can start.
    expect((await run(id, "social")).status).toBe(200);
    await deploying;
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
      expect(history(now)).not.toContain("failed");
      expect(history(now).filter((s) => s === "planned").length).toBeLessThanOrEqual(1);
    }
    expect((await new RunStore(dir).list()).length).toBe(2);
  });

  it("doesn't lose a pump asked for while another is going", async () => {
    const { dir, id, gates } = await openBuilding();
    gates.dev.open();
    gates.social.open();
    // Several tickets at once: some are created while the first pump is already reading the list.
    const made = await Promise.all([ticket("One", "social"), ticket("Two"), ticket("Three", "social")].map((t) => app!.engine.createTicket(id, t)));
    expect(new Set(made.map((t) => t.id)).size).toBe(3);
    await app!.engine.settle(id);
    expect((await getTicket(dir, made[0]!.id)).status).toBe("shipped");
    expect((await getTicket(dir, made[1]!.id)).status).toBe("needs-approval");
    expect((await getTicket(dir, made[2]!.id)).status).toBe("shipped");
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
    expect(history(await getTicket(dir, first.id))).not.toContain("failed");
    expect((await getTicket(dir, first.id)).status).toBe("shipped");
    expect((await getTicket(dir, second.id)).status).toBe("shipped");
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
    expect((await getTicket(dir, t.id)).status).toBe("needs-approval");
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
    expect((await getTicket(dir, plain.id)).status).toBe("planning");
    expect((await getTicket(dir, named.id)).status).toBe("new");
    expect((await load(dir, (await getTicket(dir, plain.id)).run!)).office).toBe("eng");
    gates.dev.open();
    await app!.engine.settle(id);
    // It waits for approval, and holds the other ticket of the same office.
    expect((await getTicket(dir, plain.id)).status).toBe("needs-approval");
    expect((await getTicket(dir, named.id)).status).toBe("new");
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
    expect((await getTicket(dir, t.id)).status).toBe("shipped");
    gates.social.open();
    await app!.engine.settle(id);
  });
});
