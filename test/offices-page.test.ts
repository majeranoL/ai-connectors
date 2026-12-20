import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";

const SCRIPT = /<script>([\s\S]*)<\/script>/.exec(APP_PAGE)![1]!;

type Json = Record<string, any>;
interface El extends Json {
  innerHTML: string;
  hidden: boolean;
}

/** Runs the app page's own script against a bare stand-in for the browser, with the server's answers given. */
async function page(server: { projects: Json[]; runs?: Json[]; tickets?: Json; chat?: Json }) {
  const els = new Map<string, El>();
  const sent: Array<{ method: string; path: string; body: Json | undefined }> = [];
  const asked: string[] = [];
  const ticks: Array<() => void> = [];
  const make = (id: string): El => {
    const on: Record<string, Array<(e: Json) => void>> = {};
    const attrs: Record<string, string> = {};
    return {
      id, innerHTML: "", textContent: "", value: "", className: "", title: "", placeholder: "", disabled: false, style: {}, dataset: {},
      hidden: new RegExp(`id="${id}"[^>]*\\shidden`).test(APP_PAGE),
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener: (type: string, f: (e: Json) => void) => void (on[type] ??= []).push(f),
      fire: (type: string, e: Json) => (on[type] ?? []).forEach((f) => f(e)),
      getAttribute: (k: string) => attrs[k] ?? null,
      setAttribute: (k: string, v: string) => void (attrs[k] = v),
      hasAttribute: (k: string) => k in attrs,
      removeAttribute: (k: string) => void delete attrs[k],
      querySelector: () => null, querySelectorAll: () => [], closest: () => null, insertAdjacentHTML() {}, scrollIntoView() {}, focus() {}, appendChild() {},
      contentWindow: { postMessage() {}, focus() {} },
    };
  };
  const $ = (id: string): El => {
    if (!els.has(id)) els.set(id, make(id));
    return els.get(id)!;
  };
  const byId = (id: string) => (APP_PAGE.includes(`id="${id}"`) || els.has(id) ? (id === "tkship" ? null : $(id)) : null);
  const store: Record<string, string> = { "aic.firstrun": "done", "aic.project": server.projects[0]!.id };
  const document = { getElementById: byId, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: () => make("new"), body: make("body"), title: "", hidden: false, hasFocus: () => true, activeElement: null };
  const window: Json = { addEventListener() {}, focus() {} };
  const fetch = async (path: string, init: { method: string; body?: string }) => {
    if (init.method !== "GET") sent.push({ method: init.method, path, body: init.body ? JSON.parse(init.body) : undefined });
    const answer = path === "/api/projects" ? server.projects
      : path.endsWith("/api/runs") ? server.runs ?? []
      : path.endsWith("/tickets") ? server.tickets ?? { tickets: [], labels: {} }
      : /\/chat/.test(path) ? server.chat ?? { conversations: [], current: null, pending: null, pendingByOffice: {}, error: null }
      : /\/changes/.test(path) ? { files: [], diff: "", by: {}, target: "main" }
      : {};
    return { ok: true, status: 200, json: async () => structuredClone(answer) };
  };
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
  const names = ["window", "document", "localStorage", "location", "fetch", "MutationObserver", "setInterval", "setTimeout", "clearTimeout", "confirm", "navigator"];
  new Function(...names, SCRIPT)(
    window, document,
    { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v), removeItem: (k: string) => void delete store[k] },
    { origin: "http://app", search: "", hash: "", href: "http://app/" },
    fetch,
    class { observe() {} },
    (f: () => void) => ticks.push(f),
    () => 0, () => {},
    (text: string) => { asked.push(text); return false; },
    { userAgent: "" },
  );
  await settle();
  /** Press the button with these data attributes in a box that listens for its clicks. */
  const press = async (box: string, attrs: Record<string, string>) => {
    const b = make("button");
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
    b.closest = (sel: string) => (/button/.test(sel) ? b : null);
    $(box).fire("click", { target: b });
    await settle();
  };
  return { $, document, sent, asked, press, tick: async () => { ticks.forEach((f) => f()); await settle(); }, settle };
}

const office = (id: string, name: string, more: Json = {}) => ({ id, name, running: null, stopping: false, error: null, ...more });
const project = (more: Json = {}): Json => ({ id: "p1", name: "Shop", path: "C:/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], ...more });
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

describe("the app page with offices", () => {
  it("says what each busy office is doing, with a Stop for each", async () => {
    const p = await page({ projects: [project({ running: "r1", offices: [office("dev", "Development", { running: "r1" }), office("social", "Social media", { running: "r2" }), office("news", "News")] })] });
    expect(words(p.$("projects").innerHTML)).toContain("Development is building Social media is working");
    expect(words(p.$("projects").innerHTML)).not.toContain("News");
    expect(words(p.$("offices").innerHTML)).toBe("Development is building Stop Social media is working Stop");
    expect(p.$("offices").hidden).toBe(false);
    expect(p.$("stop").hidden).toBe(true);
    await p.press("offices", { "data-stopoffice": "social" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/stop", body: { office: "social" } }]);
  });

  it("shows an office's Stop while its chat message has no run yet", async () => {
    const pending = { conversation: "c1", message: "Hi", agent: "claude", reason: "", steps: [], stopping: false };
    const p = await page({
      projects: [project({ offices: [office("dev", "Development"), office("social", "Social media")] })],
      chat: { conversations: [{ id: "c1", title: "Hi" }], current: { id: "c1", turns: [] }, pending, pendingByOffice: { social: pending }, error: null },
    });
    expect(words(p.$("offices").innerHTML)).toBe("Social media is working Stop");
  });

  it("shows a failed office's error in the list and above the chat", async () => {
    const p = await page({ projects: [project({ offices: [office("dev", "Development"), office("social", "Social media", { error: "No <login>." })] })] });
    expect(words(p.$("projects").innerHTML)).toContain("Social media failed");
    expect(p.$("projects").innerHTML).toContain('title="No &lt;login&gt;."');
    expect(words(p.$("offices").innerHTML)).toBe("Social media failed: No &lt;login&gt;.");
  });

  it("keeps the one Stop and the old words without offices", async () => {
    const p = await page({ projects: [project({ running: "r1" })] });
    expect(words(p.$("projects").innerHTML)).toBe("Shop C:/shop Working on a task");
    expect([p.$("offices").hidden, p.$("offices").innerHTML, p.$("stop").hidden]).toEqual([true, "", false]);
    p.$("stop").fire("click", {});
    await p.settle();
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/stop", body: {} }]);
  });

  const dev = { id: "r1", office: "dev", status: "done", branch: "ai/r1", changes: null, plans: null, approval: null, ticket: null };
  const social = { id: "r2", office: "social", status: "running", branch: null, changes: null, plans: null, approval: null, ticket: null };
  const waiting = { kind: "keep", text: "The changes are ready." };

  it("shows Keep for a dev run while social works, or after it finished", async () => {
    for (const s of [social, { ...social, status: "done" }]) {
      const running = s.status === "running" ? "r2" : null;
      const p = await page({ projects: [project({ waiting, offices: [office("dev", "Development"), office("social", "Social media", { running })] })], runs: [s, dev] });
      expect(p.$("review").hidden).toBe(false);
      expect(p.$("review").innerHTML).toContain('id="keepchanges" class="primary" type="button" data-run="r1"');
      expect(words(p.$("projects").innerHTML)).toContain("Needs you: keep the changes");
    }
  });

  it("shows a social plan to approve, and an office-less run counts as the main office's", async () => {
    const offices = [office("dev", "Development"), office("social", "Social media")];
    const plan = { ...social, status: "paused", approval: { plan: "1. Post" } };
    const one = await page({ projects: [project({ offices })], runs: [{ ...dev, office: null, changes: { kept: true } }, plan] });
    expect(one.$("review").innerHTML).toContain('id="planok" class="primary" type="button" data-run="r2"');
    const two = await page({ projects: [project({ offices })], runs: [plan, { ...dev, office: null }] });
    expect(two.$("review").innerHTML).toContain('id="keepchanges"');
  });

  it("picks up the office's run it shows, and the last one without offices", async () => {
    const stopped = { ...dev, status: "paused", branch: null };
    const p = await page({ projects: [project({ offices: [office("dev", "Development"), office("social", "Social media", { running: "r2" })] })], runs: [social, stopped] });
    expect(p.$("resume").hidden).toBe(false);
    p.$("resume").fire("click", {});
    await p.settle();
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/resume", body: { run: "r1" } }]);
    const old = await page({ projects: [project()], runs: [{ ...stopped, office: null }] });
    old.$("resume").fire("click", {});
    await old.settle();
    expect(old.sent[0]!.body).toEqual({});
  });
});

describe("the tickets page", () => {
  const ticket = (more: Json = {}): Json => ({ id: "T-1", title: "Notes", type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", status: "needs-approval", run: "r1", questions: [], asked: [], answers: [], history: [{ at: "2026-12-20T00:00:00Z", status: "needs-approval", note: "Signed off." }], shipsItself: false, kept: null, ...more });
  const labels = { "needs-approval": "Needs your approval", failed: "Failed" };
  async function open(t: Json) {
    const p = await page({ projects: [project()], tickets: { tickets: [t], labels, autoShip: true } });
    p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "tickets" }), getAttribute: () => "tickets" } });
    return p;
  }
  /** The tickets page is loaded by any ticket action that asks first and is turned down. */
  async function painted(t: Json, act?: string) {
    const p = await open(t);
    await p.press("tklist", { "data-act": "cancelship", "data-id": "T-1" });
    return { p, html: p.$("tklist").innerHTML, act };
  }

  it("says a waiting autopilot ticket ships on its own, and still lets you approve it", async () => {
    const { html } = await painted(ticket({ shipWhenFree: true, shipsItself: true }));
    expect(html).toContain('<span class="st st-go">Waiting to ship</span>');
    expect(html).not.toContain('class="tk wait"');
    expect(words(html)).toContain("It ships on its own once the work on your checkout is done.");
    expect(html).toContain('data-act="preview"');
  });

  it("only finishes a ticket that is already kept", async () => {
    const { p, html } = await painted(ticket({ kept: { target: "main", commit: "abcdef1234" } }));
    expect(words(html)).toContain("Its changes are already kept on main.");
    expect(html).not.toContain("Nothing has left the run yet");
    expect(html).not.toContain("Throw it away");
    expect(html).not.toContain('data-act="preview"');
    expect(html).toContain('data-act="approve" data-id="T-1">Finish the ticket</button>');
    await p.press("tklist", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/tickets/T-1/approve", body: {} }]);
  });

  it("keeps the approval card as it was otherwise", async () => {
    const { html } = await painted(ticket());
    expect(html).toContain('class="tk wait"');
    expect(words(html)).toContain("Nothing has left the run yet. Approve and ship Throw it away");
  });

  it("asks before closing with what really happens to the changes", async () => {
    const one = await painted(ticket({ status: "failed", kept: { target: "main", commit: null } }));
    await one.p.press("tklist", { "data-act": "close", "data-id": "T-1" });
    expect(one.p.asked).toEqual(["Close T-1? Its changes are already kept on main and stay there."]);
    const two = await painted(ticket({ status: "failed" }));
    await two.p.press("tklist", { "data-act": "close", "data-id": "T-1" });
    expect(two.p.asked).toEqual(["Close T-1? Any changes it made are thrown away."]);
  });

  it("doesn't send a notice for a ticket that ships on its own", async () => {
    const latest = { id: "T-1", title: "Notes", status: "needs-approval", label: "Waiting to ship", note: "", at: "", shipsItself: true };
    const projects = [project()];
    const p = await page({ projects });
    const notes: string[] = [];
    const g = globalThis as Json;
    const had = g.Notification;
    g.Notification = class { static permission = "granted"; constructor(title: string) { notes.push(title); } };
    try {
      p.document.hidden = true;
      projects[0]!.tickets = { waiting: 0, open: 1, latest };
      await p.tick();
      expect(notes).toEqual([]);
      projects[0]!.tickets = { waiting: 1, open: 1, latest: { ...latest, shipsItself: false } };
      await p.tick();
      expect(notes).toEqual(["Shop: T-1 needs your approval"]);
    } finally {
      g.Notification = had;
    }
  });
});
