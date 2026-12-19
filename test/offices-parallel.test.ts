import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentAdapter, StepOutcome, StepRequest } from "../src/adapters/types.js";
import { initCommand, officesCommand, teamCommand } from "../src/cli/commands.js";
import type { AgentName } from "../src/core/schemas.js";
import { RunStore, type RunState } from "../src/core/store.js";
import { STOPPED_REASON } from "../src/core/runner.js";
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
  return { dir, id: json(r).id as string, gates };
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
