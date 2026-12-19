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
const load = (dir: string, runId: string): Promise<RunState> => new RunStore(dir).load(runId);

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
    const stop = await call(`/api/projects/${id}/stop`, { method: "POST", body: { office: "social" } });
    expect(stop.status).toBe(200);
    // The social run ends stopped while dev keeps working.
    for (let i = 0; i < 200 && (await load(dir, social)).status === "running"; i++) await new Promise((r) => setTimeout(r, 25));
    const stopped = await load(dir, social);
    expect(stopped.status).toBe("paused");
    expect(stopped.reason).toBe(STOPPED_REASON);
    expect((await load(dir, dev)).status).toBe("running");
    // Nothing is running in social any more.
    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: { office: "social" } })).status).toBe(409);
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
