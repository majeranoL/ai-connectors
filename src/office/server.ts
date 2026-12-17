import { createServer, type Server } from "node:http";
import { RunStore, type RunState } from "../core/store.js";
import { usageForRun } from "../core/usage.js";
import { OFFICE_PAGE } from "./page.js";

const RUN_ID = /^[A-Za-z0-9._-]+$/;

export interface OfficeServer {
  server: Server;
  url: string;
  close(): Promise<void>;
}

function summary(r: RunState) {
  return {
    id: r.id,
    task: r.task,
    status: r.status,
    reason: r.reason,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    phase: r.recipe.phases[r.phaseIndex]?.name ?? "done",
    approval: r.approval ? { plan: r.approval.plan, summary: r.approval.summary } : null,
    branch: r.worktree?.branch ?? null,
    changes: r.changes ?? null,
    plans: r.plans ? r.plans.map((p) => ({ name: p.name, summary: p.report.summary, plan: p.report.plan ?? "" })) : null,
  };
}

/**
 * Answers the office's read-only API (api/runs and api/runs/<id>) for one repo.
 * Shared by the standalone office and the desktop app.
 */
export async function officeApi(store: RunStore, path: string): Promise<{ code: number; body: unknown }> {
  if (path === "api/runs") return { code: 200, body: (await store.list()).map(summary) };
  const m = /^api\/runs\/([^/]+)$/.exec(path);
  if (m?.[1]) {
    const id = decodeURIComponent(m[1]);
    if (!RUN_ID.test(id)) return { code: 400, body: { error: "bad run id" } };
    const state = await store.load(id);
    const events = await store.events(id);
    return { code: 200, body: { state, events: events.slice(-200), usage: usageForRun(state) } };
  }
  return { code: 404, body: { error: "not found" } };
}

/**
 * A small local web page that shows Claude and Codex as coworkers at desks,
 * passing the baton. It only reads the run files, so it can watch a run that
 * another terminal is driving. It listens on 127.0.0.1 only.
 */
export async function startOffice(repoDir: string, port = 4317): Promise<OfficeServer> {
  const store = new RunStore(repoDir);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (code: number, body: string, type = "application/json; charset=utf-8") => {
      res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(body);
    };
    try {
      if (req.method !== "GET") return send(405, JSON.stringify({ error: "GET only" }));
      if (url.pathname === "/" || url.pathname === "/index.html") {
        return send(200, OFFICE_PAGE, "text/html; charset=utf-8");
      }
      const out = await officeApi(store, url.pathname.slice(1));
      return send(out.code, JSON.stringify(out.body));
    } catch (err) {
      return send(404, JSON.stringify({ error: (err as Error).message }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  return {
    server,
    url: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
