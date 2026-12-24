import { companyOf } from "../core/company.js";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { defaultRecipe, loadRecipe } from "../core/recipe.js";
import { RunStore, STATE_DIR, type RunState } from "../core/store.js";
import { newestLimits, usageForRun, UsageStore, type UsageView } from "../core/usage.js";
import type { LiveView } from "../core/live.js";
import { pushStatus } from "../core/gitops.js";
import { OFFICE_PAGE } from "./page.js";
import { answersFor, shipsItself, ticketLabel, TicketStore, type Ticket } from "../core/tickets.js";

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
    /** The office it works in; null means the main office. */
    office: r.office ?? null,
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

/** The ticket a run works on, if it has one, with where it stands now. */
async function ticketAt(repoDir: string, run: RunState): Promise<Ticket | null> {
  return answersFor(run, await new TicketStore(repoDir).list().catch(() => []));
}

function ticketView(t: Ticket, soon?: boolean): { id: string; title: string; status: string; label: string; note: string } {
  return { id: t.id, title: t.title, status: t.status, label: ticketLabel(t, soon), note: t.history[t.history.length - 1]?.note ?? "" };
}

/**
 * A ticket's run waits on you only where the ticket does. Its plan is approved and its changes are
 * kept by the ticket's own flow, so the office points you to the Tickets page, not to Keep in the chat.
 */
function ticketWaiting(t: Ticket, kept: boolean, soon?: boolean): Waiting | null {
  // Also while work goes on in the checkout: it may be this very ticket being pushed, and it can't be finished then.
  if (shipsItself(t, soon) || (t.status === "needs-approval" && kept && soon)) return null;
  if (t.status === "needs-install") return { kind: "ticket", ticket: "info", text: `${t.id} needs this project's packages installed first.` };
  if (t.status === "needs-info") return { kind: "ticket", ticket: "info", text: `${t.id} needs info: the team has questions before it starts.` };
  if (t.status === "needs-go-ahead") return { kind: "ticket", ticket: "info", text: `${t.id} waits for your go-ahead.` };
  if (t.status === "needs-approval" && kept) return { kind: "ticket", ticket: "finish", text: `${t.id} is signed off and its changes are already kept. It only has to be finished.` };
  if (t.status === "needs-approval") return { kind: "ticket", ticket: "approval", text: `${t.id} needs your approval: the changes are ready. Nothing has left the run yet.` };
  return null;
}

/** What a run waits on you for, if anything. Only ever read: answering happens in the app or the CLI. */
export interface Waiting {
  kind: "plan" | "pick" | "keep" | "push" | "ticket";
  text: string;
  /** For a ticket's run: whether the PM waits on your answers, the work on your approval, or the kept ticket on being finished. */
  ticket?: "info" | "approval" | "finish";
}

const PUSH_TTL = 15_000;
const pushCache = new Map<string, { at: number; value: Promise<Waiting | null> }>();

/** Commits on your branch that the remote doesn't have yet, after you kept a run's changes. Read from git only, never the network. */
function pushWaiting(repoDir: string): Promise<Waiting | null> {
  const hit = pushCache.get(repoDir);
  if (hit && Date.now() - hit.at < PUSH_TTL) return hit.value;
  const value = pushStatus(repoDir)
    .then((p): Waiting | null =>
      p.blocked || !p.ahead || !p.remote
        ? null
        : { kind: "push", text: `${p.ahead} commit${p.ahead === 1 ? "" : "s"} on ${p.branch} ${p.ahead === 1 ? "isn't" : "aren't"} on ${p.remote.name} yet. Push when you're ready.` },
    )
    .catch(() => null);
  pushCache.set(repoDir, { at: Date.now(), value });
  return value;
}

/** Whether this run waits on you: a plan to approve, plans to pick from, changes to keep, or commits to push. */
export async function waitingOn(r: RunState, repoDir: string): Promise<Waiting | null> {
  if (r.status === "paused" && r.approval) return { kind: "plan", text: "The plan is ready. Nothing has changed in your files yet: approve it or say what to change." };
  if (r.status === "paused" && r.plans?.length) return { kind: "pick", text: `${r.plans.length} plans are ready. Pick the one the team should build.` };
  if (r.status === "done" && r.worktree && !r.changes) return { kind: "keep", text: `The changes are ready on ${r.worktree.branch}. Keep them or throw them away.` };
  if (r.changes?.kept && r.changes.commit) return pushWaiting(repoDir);
  return null;
}

/** What the CLIs last said about the plans, by agent. */
type Limits = Parameters<typeof newestLimits>[1];

/**
 * Plan usage for the project's members before any run: what each CLI last reported about its plan,
 * kept in .ai-connectors/usage.json, since plan limits belong to the account, not to one run.
 * Members on a paid API key show here too, with nothing spent yet.
 * `elsewhere`: readings from your other projects, which are on the same account.
 */
export async function accountUsage(repoDir: string, now = new Date(), elsewhere: Limits = {}): Promise<UsageView[]> {
  const recipe = await loadRecipe(repoDir).catch(() => defaultRecipe());
  const limits = newestLimits(elsewhere, await new UsageStore(join(repoDir, STATE_DIR)).load());
  return usageForRun({ recipe, cost: {} as RunState["cost"], limits }, now);
}

/**
 * Usage for the run you look at. Plan limits belong to the account, so they show as last reported by any run,
 * and members on a plan who had no part in this run show too.
 */
async function runUsage(repoDir: string, state: RunState, elsewhere: Limits = {}): Promise<UsageView[]> {
  const team = await accountUsage(repoDir, undefined, elsewhere);
  const limits = newestLimits(newestLimits(state.limits, elsewhere), await new UsageStore(join(repoDir, STATE_DIR)).load());
  const inRun = usageForRun({ ...state, limits });
  return [...inRun, ...team.filter((v) => v.billing === "plan" && !inRun.some((r) => r.agent === v.agent))];
}

/**
 * Answers the office's read-only API (api/runs, api/runs/<id>, api/usage and api/team) for one repo.
 * Shared by the standalone office and the desktop app. `shipsSoon`: whether work goes on after
 * which the tickets that wait for the checkout ship on their own. Only the app can tell.
 */
/**
 * Words written for the terminal, as the app says them: the app picks a run up with its own button, so a
 * message that says to run `ai-connectors resume` names the button instead.
 */
export function appWords(text: string): string;
export function appWords(text: string | null): string | null;
export function appWords(text: string | null): string | null {
  if (!text) return text;
  return text
    .replace(/Pick one with `ai-connectors resume [^`]*--pick <number>`/g, "Pick one in the card above the chat")
    .replace(/run `ai-connectors resume [^`]*`/g, "press Pick up where it stopped in the chat")
    .replace(/Run `ai-connectors resume [^`]*`/g, "Press Pick up where it stopped in the chat");
}

/** What a run wrote down for its next step, in everyday words. The files keep the words they were saved with. */
function plainNext(text: string): string {
  return text.replace("No blocking findings. Move to the next phase.", "No problems to fix. On to the next step.").replace(/^All phases are done\./, "All steps are done.");
}

function inAppWords<T extends { reason?: string | null }>(r: T): T {
  return { ...r, reason: appWords(r.reason ?? null) };
}

export async function officeApi(store: RunStore, path: string, shipsSoon?: boolean, app = false, elsewhere?: Limits, live: Record<string, LiveView> = {}): Promise<{ code: number; body: unknown }> {
  if (path === "api/runs") {
    // A ticket's run is answered on the Tickets page, so the app's chat doesn't offer its plan or Keep card.
    const tickets = await new TicketStore(store.repoDir).list().catch(() => []);
    return { code: 200, body: (await store.list()).map((r) => ({ ...(app ? inAppWords(summary(r)) : summary(r)), ticket: answersFor(r, tickets)?.id ?? null })) };
  }
  if (path === "api/usage") return { code: 200, body: await accountUsage(store.repoDir, undefined, elsewhere) };
  // Who sits in the office before any run: the team (or none), the agents and only, so an empty office shows just the brain.
  if (path === "api/team") {
    const r = await loadRecipe(store.repoDir).catch(() => defaultRecipe());
    const agents = Object.fromEntries(Object.entries(r.agents).map(([id, a]) => [id, { type: a.type ?? null, provider: a.provider ?? null, label: a.label ?? null, helpers: a.helpers }]));
    return { code: 200, body: { team: r.team, agents, only: r.only, company: companyOf(r) } };
  }
  const m = /^api\/runs\/([^/]+)$/.exec(path);
  if (m?.[1]) {
    const id = decodeURIComponent(m[1]);
    if (!RUN_ID.test(id)) return { code: 400, body: { error: "bad run id" } };
    const loaded = await store.load(id);
    const next = plainNext(loaded.baton.next);
    const state = { ...loaded, reason: app ? appWords(loaded.reason) : loaded.reason, baton: { ...loaded.baton, next: app ? appWords(next) : next } };
    const events = await store.events(id);
    const ticket = await ticketAt(store.repoDir, loaded);
    return { code: 200, body: { state, events: events.slice(-400), usage: await runUsage(store.repoDir, state, elsewhere), waiting: ticket ? ticketWaiting(ticket, !!state.changes?.kept, shipsSoon) : await waitingOn(state, store.repoDir), ticket: ticket ? ticketView(ticket, shipsSoon) : null, live: live[id] ?? null } };
  }
  return { code: 404, body: { error: "not found" } };
}

/** The Host header of a request made to this computer on this port, by any of its usual names. */
export function localHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host.toLowerCase());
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
      // Only this computer's own names for it: a web page that points a look-alike domain at 127.0.0.1
      // (DNS rebinding) would otherwise be able to read the runs' plans and diffs.
      if (!localHost(req.headers.host, actualPort)) return send(403, JSON.stringify({ error: "wrong host" }));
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
  let actualPort = port;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  actualPort = typeof address === "object" && address ? address.port : port;
  return {
    server,
    url: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
