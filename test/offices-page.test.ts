import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";

const MARKUP = APP_PAGE.slice(0, APP_PAGE.indexOf("<script>"));
const SCRIPT = /<script>([\s\S]*)<\/script>/.exec(APP_PAGE)![1]!;

type Json = Record<string, any>;
interface El extends Json {
  innerHTML: string;
  hidden: boolean;
}

/** Runs the app page's own script against a bare stand-in for the browser, with the server's answers given. */
async function page(server: {
  projects: Json[];
  runs?: Json[];
  tickets?: Json;
  chat?: Json;
  push?: Json;
  /** The answer to a press that changes something; a promise holds the request open. */
  post?: (path: string) => Promise<{ status: number; body: Json }>;
  /** Holds a read open. */
  hold?: (path: string) => Promise<void> | undefined;
  /** Whether the person says yes when the page asks. */
  yes?: boolean;
}) {
  const els = new Map<string, El>();
  const sent: Array<{ method: string; path: string; body: Json | undefined }> = [];
  const asked: string[] = [];
  const ticks: Array<() => void> = [];
  const keys: Array<(e: Json) => void> = [];
  /** An element's children are whatever its innerHTML says, and are new ones each time it is set. */
  const make = (id: string, parent: El | null = null, tag = ""): El => {
    let html = "";
    const on: Record<string, Array<(e: Json) => void>> = {};
    const attrs: Record<string, string> = {};
    const el: El = {
      id, parent,
      get innerHTML() { return html; },
      set innerHTML(v: string) {
        html = v;
        for (const [k, c] of els) {
          if (c.parent !== el) continue;
          els.delete(k);
          if (document.activeElement === c) document.activeElement = document.body;
        }
      },
      contains: (c: El | null) => { for (; c; c = c.parent) if (c === el) return true; return false; },
      click: () => { for (let up: El | null = el; up; up = up.parent) up.fire("click", { target: el }); },
      blur: () => { if (document.activeElement === el) document.activeElement = document.body; },
      textContent: "", value: "", className: "", title: "", placeholder: "", disabled: false, style: {}, dataset: {},
      hidden: new RegExp(`id="${id}"[^>]*\\shidden`).test(tag || MARKUP),
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      addEventListener: (type: string, f: (e: Json) => void) => void (on[type] ??= []).push(f),
      fire: (type: string, e: Json) => (on[type] ?? []).forEach((f) => f(e)),
      getAttribute: (k: string) => attrs[k] ?? null,
      setAttribute: (k: string, v: string) => void (attrs[k] = v),
      hasAttribute: (k: string) => k in attrs,
      removeAttribute: (k: string) => void delete attrs[k],
      querySelector: () => null, querySelectorAll: () => [], closest: () => null, insertAdjacentHTML() {}, scrollIntoView() {}, focus: () => { document.activeElement = el; }, appendChild() {},
      contentWindow: { postMessage() {}, focus() {} },
    };
    for (const m of tag.matchAll(/ (data-[a-z]+)="([^"]*)"/g)) attrs[m[1]!] = m[2]!;
    if (tag.startsWith("<button")) el.closest = (sel: string) => (/button/.test(sel) ? el : null);
    return el;
  };
  const byId = (id: string): El | null => {
    const known = els.get(id);
    if (known) return known;
    const tag = new RegExp(`<[a-z]+[^<>]* ?id="${id}"[^>]*>`);
    let el = MARKUP.includes(`id="${id}"`) ? make(id) : null;
    for (const parent of el ? [] : els.values()) {
      const m = tag.exec(parent.innerHTML);
      if (m) el = make(id, parent, m[0]);
      if (m) break;
    }
    if (el) els.set(id, el);
    return el;
  };
  const $ = (id: string): El => {
    const el = byId(id);
    if (!el) throw new Error(`There is no #${id} in the page.`);
    return el;
  };
  const store: Record<string, string> = { "aic.firstrun": "done", "aic.project": server.projects[0]!.id };
  const document: Json = { getElementById: byId, querySelector: () => null, querySelectorAll: () => [], addEventListener: (type: string, f: (e: Json) => void) => void (type === "keydown" && keys.push(f)), createElement: () => make("new"), title: "", hidden: false, hasFocus: () => true, activeElement: null };
  document.body = make("body");
  const window: Json = { addEventListener() {}, focus() {} };
  const fetch = async (path: string, init: { method: string; body?: string }) => {
    if (init.method !== "GET") sent.push({ method: init.method, path, body: init.body ? JSON.parse(init.body) : undefined });
    if (init.method !== "GET" && server.post) {
      const r = await server.post(path);
      return { ok: r.status < 400, status: r.status, json: async () => r.body };
    }
    await server.hold?.(path);
    const answer = path === "/api/projects" ? server.projects
      : path.endsWith("/api/runs") ? server.runs ?? []
      : path.endsWith("/tickets") ? server.tickets ?? { tickets: [], labels: {} }
      : /\/chat/.test(path) ? server.chat ?? { conversations: [], current: null, pending: null, pendingByOffice: {}, error: null }
      : path.endsWith("/push") ? server.push ?? {}
      : /\/changes/.test(path) ? { files: [], diff: "", by: {}, target: "main" }
      : {};
    return { ok: true, status: 200, json: async () => structuredClone(answer) };
  };
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
  const names = ["window", "document", "localStorage", "location", "fetch", "MutationObserver", "setInterval", "setTimeout", "clearTimeout", "confirm", "navigator"];
  new Function(...names, SCRIPT)(
    window, document,
    { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v), removeItem: (k: string) => void delete store[k] },
    { origin: "http://app", search: "", hash: "", href: "http://app/" },
    fetch,
    class { observe() {} },
    (f: () => void) => ticks.push(f),
    () => 0, () => {},
    (text: string) => { asked.push(text); return !!server.yes; },
    { userAgent: "" },
  );
  await settle();
  /** Press the button with these data attributes in a box that listens for its clicks. */
  const press = async (box: string, attrs: Record<string, string>) => {
    const b = make("button");
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
    b.closest = (sel: string) => (/button/.test(sel) && Object.keys(attrs).some((k) => sel.includes(`[${k}]`)) ? b : null);
    $(box).fire("click", { target: b });
    await settle();
  };
  const choose = async (id: string) => { $("projects").fire("click", { target: { closest: () => ({ getAttribute: () => id }) } }); await settle(); };
  const ctrlEnter = async () => { keys.forEach((f) => f({ key: "Enter", ctrlKey: true, preventDefault() {} })); await settle(); };
  return { $, byId, choose, ctrlEnter, document, sent, asked, press, tick: async () => { ticks.forEach((f) => f()); await settle(); }, settle };
}

const office = (id: string, name: string, more: Json = {}) => ({ id, name, running: null, stopping: false, error: null, waiting: null, ...more });
const project = (more: Json = {}): Json => ({ id: "p1", name: "Shop", path: "C:/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null, ...more });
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
      const p = await page({ projects: [project({ waiting, offices: [office("dev", "Development", { waiting }), office("social", "Social media", { running })] })], runs: [s, dev] });
      expect(p.$("review").hidden).toBe(false);
      expect(p.$("review").innerHTML).toContain('id="keepchanges" class="primary" type="button" data-run="r1"');
      expect(words(p.$("projects").innerHTML)).toContain("Development needs you: keep the changes");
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

describe("several offices waiting on you", () => {
  const plan = { id: "s1", office: "social", status: "paused", branch: null, changes: null, plans: null, approval: { plan: "1. Post" }, ticket: null };
  const ready = { id: "d1", office: "dev", status: "done", branch: "ai/d1", changes: null, plans: null, approval: null, ticket: null };
  const planWaits = { kind: "plan", text: "The plan is ready." };
  const keepWaits = { kind: "keep", text: "The changes are ready." };
  const offices = (dev: Json, social: Json = {}) => [office("dev", "Development", dev), office("social", "Social media", social)];

  it("shows a social plan, and lets you approve it, while the main office works", async () => {
    const p = await page({ projects: [project({ running: "d2", offices: offices({ running: "d2" }, { waiting: planWaits }) })], runs: [{ ...ready, id: "d2", status: "running" }, plan] });
    expect(words(p.$("offices").innerHTML)).toBe("Development is building Stop Social media needs you: approve the plan Show");
    expect(words(p.$("projects").innerHTML)).toContain("Development is building Social media needs you: approve the plan");
    expect(p.document.title).toBe("(1) ai-connectors");
    expect(p.$("planok").getAttribute("data-run")).toBe("s1");
    p.$("planok").click();
    await p.settle();
    expect(p.sent[0]).toEqual({ method: "POST", path: "/api/projects/p1/approve", body: { run: "s1", feedback: null } });
  });

  it("counts each waiting office, and sends a notice that names it", async () => {
    const projects = [project({ offices: offices({}) })];
    const p = await page({ projects });
    const notes: string[] = [];
    const g = globalThis as Json;
    const had = g.Notification;
    g.Notification = class { static permission = "granted"; constructor(title: string) { notes.push(title); } };
    try {
      p.document.hidden = true;
      Object.assign(projects[0]!, { waiting: keepWaits, offices: offices({ waiting: keepWaits }, { waiting: planWaits }) });
      await p.tick();
      expect(notes).toEqual(["Shop: Development needs you", "Shop: Social media needs you"]);
      expect(p.document.title).toBe("(2) ai-connectors");
    } finally {
      g.Notification = had;
    }
  });

  it("keeps a second development office's changes back while the main office works", async () => {
    const p = await page({ projects: [project({ running: "d2", offices: [office("dev", "Development", { running: "d2" }), office("mobile", "Mobile")] })], runs: [{ ...ready, id: "d2", status: "running" }, { ...ready, id: "m1", office: "mobile" }] });
    expect(p.$("review").hidden).toBe(true);
  });

  it.each(["the main office starts", "a dev run finishes with changes to keep"])("keeps a half-typed answer when %s, and Ctrl+Enter sends it", async (what) => {
    const server = { projects: [project({ offices: offices({}, { waiting: planWaits }) })], runs: [plan] as Json[] };
    const p = await page(server);
    p.$("planfix").value = "Add a picture";
    p.$("planfix").focus();
    const starts = what === "the main office starts";
    server.projects = [project({ running: starts ? "d1" : null, waiting: starts ? null : keepWaits, offices: offices(starts ? { running: "d1" } : { waiting: keepWaits }, { waiting: planWaits }) })];
    server.runs = [{ ...ready, status: starts ? "running" : "done" }, plan];
    await p.tick();
    expect(p.$("planfix").value).toBe("Add a picture");
    await p.ctrlEnter();
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/approve", body: { run: "s1", feedback: "Add a picture" } }]);
  });

  it("shows another office's card when you press its line, and keeps what you typed for later", async () => {
    const p = await page({ projects: [project({ waiting: keepWaits, offices: offices({ waiting: keepWaits }, { waiting: planWaits }) })], runs: [plan, ready] });
    expect(p.$("keepchanges").getAttribute("data-run")).toBe("d1");
    await p.press("offices", { "data-showoffice": "social" });
    p.$("planfix").value = "Add a picture";
    await p.tick();
    expect(p.$("planfix").value).toBe("Add a picture");
    await p.press("offices", { "data-showoffice": "dev" });
    expect(p.byId("planfix")).toBeNull();
    await p.press("offices", { "data-showoffice": "social" });
    expect(p.$("planfix").value).toBe("Add a picture");
  });

  it.each([true, false])("never keeps changes with Ctrl+Enter once the card you typed in is gone (offices: %s)", async (withOffices) => {
    const server = { projects: [project({ offices: withOffices ? offices({}) : [] })], runs: [{ ...plan, id: "d0", office: "dev" }] as Json[] };
    const p = await page(server);
    p.$("planfix").value = "Use tabs";
    p.$("planfix").focus();
    // The same office has a newer run, so its card is the one to show.
    server.runs = [ready, ...server.runs];
    await p.tick();
    expect(p.$("keepchanges").getAttribute("data-run")).toBe("d1");
    // Keeping asks first, so being asked is what a press of the Keep button looks like.
    await p.ctrlEnter();
    expect(p.asked).toEqual([]);
    // Also when the card itself, not a field in it, had the focus.
    p.$("review").focus();
    await p.ctrlEnter();
    expect(p.asked).toEqual(["Merge these changes into main?"]);
    server.runs = [{ ...ready, id: "d3" }, ...server.runs];
    await p.tick();
    await p.ctrlEnter();
    expect(p.asked).toHaveLength(1);
    expect(p.sent).toEqual([]);
  });

  /** Both offices wait; the press on dev's card is held open until the test answers it. */
  async function pressed(what: string) {
    let answer!: (r: { status: number; body: Json }) => void;
    const held = new Promise<{ status: number; body: Json }>((r) => (answer = r));
    const list = () => offices({ waiting: keepWaits }, { waiting: planWaits });
    const p = await page({
      projects: [project({ waiting: keepWaits, offices: list() }), project({ id: "p2", name: "Blog", offices: [] })],
      runs: [plan, ready],
      push: { remote: { name: "origin", url: "u" }, branch: "main", head: "abc", upstream: "origin/main", commits: [], ahead: 0 },
      post: () => held,
      yes: true,
    });
    if (what === "keeppush") p.$("keeppush").click();
    p.$({ keep: "keepchanges", keeppush: "kpgo", discard: "dropchanges" }[what]!).click();
    await p.settle();
    expect(p.sent.map((s) => s.path)).toEqual([`/api/projects/p1/${what}`]);
    return { p, answer: async (status: number, body: Json) => { answer({ status, body }); await p.settle(); } };
  }
  const done: Json = { target: "main", messageBy: null, pushed: 1, to: "origin/main" };

  it.each([
    ["keep", 200, "Development: Kept. The changes are committed and merged into main."],
    ["keep", 409, "Development: Couldn't keep the changes: It is busy."],
    ["keeppush", 200, "Development: Kept. The changes are merged into main. Pushed 1 commit to origin/main."],
    ["keeppush", 409, "Development: Couldn't keep and push the changes: It is busy."],
    ["discard", 200, "Development: Thrown away."],
    ["discard", 409, "Development: Couldn't throw the changes away: It is busy."],
  ])("leaves another office's half-typed plan alone when %s ends with %s", async (what, status, says) => {
    const { p, answer } = await pressed(what);
    await p.press("offices", { "data-showoffice": "social" });
    const field = p.$("planfix");
    field.value = "Add a picture";
    field.focus();
    await answer(status, status === 200 ? done : { error: "It is busy." });
    expect(p.$("review").hidden).toBe(false);
    expect(p.$("planfix")).toBe(field);
    expect(field.value).toBe("Add a picture");
    expect(p.document.activeElement).toBe(field);
    expect(p.$("reviewmsg").textContent).toBe("");
    expect(p.$("chatmsg").textContent).toContain(says);
    // The push card would fold the one being typed in.
    expect(p.$("pushcard").hidden).toBe(true);
  });

  it("closes its own card after Keep and opens the push card, and shows an error in it", async () => {
    const good = await pressed("keep");
    await good.answer(200, done);
    expect(good.p.$("chatmsg").textContent).toMatch(/^Kept\. /);
    expect(good.p.$("pushcard").hidden).toBe(false);
    const bad = await pressed("keep");
    await bad.answer(409, { error: "It is busy." });
    expect(bad.p.$("reviewmsg").textContent).toBe("It is busy.");
    expect(bad.p.$("keepchanges").disabled).toBe(false);
  });

  it.each([200, 409])("keeps the result of a Keep (%s) out of the project you changed to", async (status) => {
    const { p, answer } = await pressed("keep");
    await p.choose("p2");
    // The other project has no offices, so it shows its last run: the plan.
    const field = p.$("planfix");
    field.value = "Shorter";
    field.focus();
    await answer(status, status === 200 ? done : { error: "It is busy." });
    expect(p.$("planfix")).toBe(field);
    expect(p.document.activeElement).toBe(field);
    expect(p.$("reviewmsg").textContent).toBe("");
    expect(p.$("pushcard").hidden).toBe(true);
    expect(p.$("chatmsg").textContent).toMatch(status === 200 ? /^Shop, Development: Kept\. / : /^Shop, Development: Couldn't keep the changes: It is busy\./);
  });

  it("doesn't carry a Show press over to another project", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let holding = false;
    const list = () => offices({ waiting: keepWaits }, { waiting: planWaits });
    const p = await page({
      projects: [project({ offices: list() }), project({ id: "p2", name: "Blog", offices: list() })],
      runs: [plan, ready],
      hold: (path) => (holding && path === "/p/p1/office/api/runs" ? gate : undefined),
    });
    holding = true;
    await p.press("offices", { "data-showoffice": "social" });
    await p.choose("p2");
    release();
    await p.settle();
    expect(p.byId("planfix")).toBeNull();
    expect(p.$("keepchanges").getAttribute("data-run")).toBe("d1");
  });

  it("says that Ctrl+Enter works inside the card", async () => {
    const p = await page({ projects: [project()], runs: [plan] });
    expect(words(p.$("review").innerHTML)).toContain("In this card, Ctrl+Enter approves, or sends what you typed");
    expect(APP_PAGE).not.toContain('title="Ctrl+Enter"');
  });

  const stopped = { ...plan, approval: null };
  it.each<[string, Json[], Json, string]>([
    ["dev stopped, then a social ticket finished", [{ ...ready, id: "s2", office: "social", branch: null, ticket: "T-1" }, { ...stopped, id: "d0", office: "dev" }], {}, "d0"],
    ["social stopped, then a dev run was kept", [{ ...ready, changes: { kept: true } }, stopped], {}, "s1"],
    ["social stopped while main works", [{ ...ready, status: "running" }, stopped], { running: "d1" }, "s1"],
  ])("offers to pick up the stopped run: %s", async (_, runs, dev, run) => {
    const p = await page({ projects: [project({ running: dev.running ?? null, offices: offices(dev) })], runs });
    expect(p.$("resume").hidden).toBe(false);
    p.$("resume").fire("click", {});
    await p.settle();
    expect(p.sent[0]).toEqual({ method: "POST", path: "/api/projects/p1/resume", body: { run } });
  });

  it("shows the general Stop for work in an office that is no longer listed", async () => {
    const p = await page({ projects: [project({ offices: offices({ running: "d1" }), unlisted: { id: "old", stopping: false } })] });
    expect(p.$("stop").hidden).toBe(false);
    p.$("stop").fire("click", {});
    await p.settle();
    expect(p.sent[0]).toEqual({ method: "POST", path: "/api/projects/p1/stop", body: { office: "old" } });
  });
});

describe("the tickets page", () => {
  const ticket = (more: Json = {}): Json => ({ id: "T-1", title: "Notes", type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", status: "needs-approval", run: "r1", questions: [], asked: [], answers: [], history: [{ at: "2026-12-20T00:00:00Z", status: "needs-approval", note: "Signed off." }], shipsItself: false, kept: null, ...more });
  const labels = { "needs-approval": "Needs your approval", failed: "Failed" };
  async function open(t: Json, checkoutBusy: boolean) {
    const p = await page({ projects: [project()], tickets: { tickets: [t], labels, autoShip: true, checkoutBusy } });
    p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "tickets" }), getAttribute: () => "tickets" } });
    return p;
  }
  /** The tickets page is loaded by any ticket action that asks first and is turned down. */
  async function painted(t: Json, checkoutBusy = false) {
    const p = await open(t, checkoutBusy);
    await p.press("tklist", { "data-act": "cancelship", "data-id": "T-1" });
    return { p, html: p.$("tklist").innerHTML };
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
    for (const [t, busy] of [[ticket(), true], [ticket({ shipsItself: true }), false]] as const) {
      const three = await painted(t, busy);
      await three.p.press("tklist", { "data-act": "close", "data-id": "T-1" });
      expect(three.p.asked).toEqual(["Close T-1? Your checkout is in use, so its changes may stay on their branch."]);
    }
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
