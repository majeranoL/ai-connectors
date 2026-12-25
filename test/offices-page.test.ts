import { describe, expect, it } from "vitest";
import { pressPlan } from "../src/core/planpress.js";
import { planOf, PLANS, usePlan } from "../src/core/plans.js";
import { ticketBrake } from "../src/core/brake.js";
import { defaultRecipe, Recipe, starterRecipe } from "../src/core/recipe.js";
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
  tickets?: Json | ((path: string) => Json);
  chat?: Json;
  push?: Json | ((path: string) => Json);
  deploy?: Json | ((path: string) => Json);
  changes?: Json;
  undo?: Json;
  settings?: Json;
  /** The answer to a press that changes something; a promise holds the request open. */
  post?: (path: string) => Promise<{ status: number; body: Json }>;
  /** Holds a read open. */
  hold?: (path: string) => Promise<void> | undefined;
  /** Whether the person says yes when the page asks. */
  yes?: boolean;
  /** What the page kept from last time. */
  kept?: Record<string, string>;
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
    const attrs: Record<string, string> = {}, classes = new Set<string>();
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
      textContent: "", value: "", className: "", title: "", placeholder: "", disabled: false, style: { setProperty() {}, removeProperty() {} }, dataset: {},
      hidden: new RegExp(`id="${id}"[^>]*\\shidden`).test(tag || MARKUP),
      classList: { add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c), toggle: (c: string, to = !classes.has(c)) => void (to ? classes.add(c) : classes.delete(c)), contains: (c: string) => classes.has(c) },
      addEventListener: (type: string, f: (e: Json) => void) => void (on[type] ??= []).push(f),
      fire: (type: string, e: Json) => (on[type] ?? []).forEach((f) => f(e)),
      getAttribute: (k: string) => attrs[k] ?? null,
      setAttribute: (k: string, v: string) => void (attrs[k] = v),
      hasAttribute: (k: string) => k in attrs,
      removeAttribute: (k: string) => void delete attrs[k],
      querySelector: () => null, querySelectorAll: () => [], closest: () => null, insertAdjacentHTML() {}, insertAdjacentElement() {}, scrollIntoView() {}, focus: () => { document.activeElement = el; }, appendChild() {},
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
  const store: Record<string, string> = { "aic.firstrun": "done", "aic.project": server.projects[0]!.id, ...server.kept };
  /** What the tickets page looks up by selector: a ticket's message line, in the list or in the office's box. */
  const query = (sel: string): Json | null => {
    const msg = /^#(tklist|shipbox|messages) \[data-msg="(.+)"\]$/.exec(sel);
    const at = msg && byId(msg[1]!)!;
    return at && at.innerHTML.includes(`data-msg="${msg[2]}"`) ? { set textContent(v: string) { said[msg[2]!] = v; } } : null;
  };
  const said: Record<string, string> = {};
  const given = (x: Json | ((path: string) => Json) | undefined, path: string) => (typeof x === "function" ? x(path) : x);
  const document: Json = { getElementById: byId, querySelector: query, querySelectorAll: () => [], addEventListener: (type: string, f: (e: Json) => void) => void (type === "keydown" && keys.push(f)), createElement: () => make("new"), title: "", hidden: false, hasFocus: () => true, activeElement: null };
  document.body = make("body");
  document.documentElement = make("html");
  const heard: Array<(e: Json) => void> = [];
  const window: Json = { addEventListener: (type: string, f: (e: Json) => void) => void (type === "message" && heard.push(f)), focus() {} };
  const fetch = async (path: string, init: { method: string; body?: string }) => {
    // What the page remembers for itself; kept-choices.test.ts covers it.
    if (path === "/api/kept") return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (init.method !== "GET") sent.push({ method: init.method, path, body: init.body ? JSON.parse(init.body) : undefined });
    if (init.method !== "GET" && server.post) {
      const r = await server.post(path);
      return { ok: r.status < 400, status: r.status, json: async () => r.body };
    }
    await server.hold?.(path);
    const answer = path === "/api/projects" ? server.projects
      : path.endsWith("/api/runs") ? server.runs ?? []
      : path.endsWith("/tickets") ? given(server.tickets, path) ?? { tickets: [], labels: {} }
      : /\/chat/.test(path) ? server.chat ?? { conversations: [], current: null, pending: null, pendingByOffice: {}, error: null }
      : path.endsWith("/push") ? given(server.push, path) ?? {}
      : path.endsWith("/deploy") ? given(server.deploy, path) ?? {}
      : path.endsWith("/settings") ? server.settings ?? {}
      : /\/undo\?/.test(path) ? server.undo ?? {}
      : /\/changes/.test(path) ? server.changes ?? { files: [], diff: "", by: {}, target: "main" }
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
  const press = async (box: string, attrs: Record<string, string>, more: Json = {}) => {
    const b = make("button");
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
    b.closest = (sel: string) => (/button/.test(sel) && Object.keys(attrs).some((k) => sel.includes(`[${k}]`)) ? b : null);
    $(box).fire("click", { target: b, ...more });
    await settle();
  };
  const choose = async (id: string) => { $("projects").fire("click", { target: { closest: () => ({ getAttribute: () => id }) } }); await settle(); };
  /** A message as the office inside the page sends it, or as something else would. */
  const message = async (data: Json, from: Json = {}) => { heard.forEach((f) => f({ origin: "http://app", source: $("office").contentWindow, data, ...from })); await settle(); };
  const ctrlEnter = async () => { keys.forEach((f) => f({ key: "Enter", ctrlKey: true, preventDefault() {} })); await settle(); };
  return { $, byId, store, choose, message, ctrlEnter, document, said, sent, asked, press, tick: async () => { ticks.forEach((f) => f()); await settle(); }, settle };
}

const office = (id: string, name: string, more: Json = {}) => ({ id, name, running: null, stopping: false, error: null, waiting: null, ...more });
const project = (more: Json = {}): Json => ({ id: "p1", name: "Shop", path: "C:/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null, ...more });
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

describe("the app page with offices", () => {
  it("uses each id once, so a button is never wired to another card", () => {
    const ids = [...MARKUP.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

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
      expect([p.$("ofcount").hidden, p.$("ofcount").textContent]).toEqual([false, 1]);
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
    expect(words(p.$("projects").innerHTML)).toBe("Shop C:/shop Development is building");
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
    await p.ctrlEnter();
    expect(p.sent).toEqual([]);
    // Also when the card itself, not a field in it, had the focus.
    p.$("review").focus();
    await p.ctrlEnter();
    expect(p.sent.map((s) => [s.path, s.body!.run])).toEqual([["/api/projects/p1/finish", "d1"]]);
    server.runs = [{ ...ready, id: "d3" }, ...server.runs];
    await p.tick();
    await p.ctrlEnter();
    expect(p.sent).toHaveLength(1);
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
    p.$({ finish: "keepchanges", discard: "dropchanges" }[what]!).click();
    await p.settle();
    expect(p.sent.map((s) => s.path)).toEqual([`/api/projects/p1/${what}`]);
    return { p, answer: async (status: number, body: Json) => { answer({ status, body }); await p.settle(); } };
  }
  const done: Json = { status: "shipped", note: "Kept on main. Not pushed. No deploy command is set." };

  it.each([
    ["finish", 200, "Development: Kept on main. Not pushed."],
    ["finish", 409, "Development: Couldn't keep the changes: It is busy."],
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
  });

  it("closes its own card after Keep, and shows an error in it", async () => {
    const good = await pressed("finish");
    await good.answer(200, done);
    expect(good.p.$("chatmsg").textContent).toMatch(/^Kept on main\./);
    expect(good.p.$("pushcard").hidden).toBe(true);
    const bad = await pressed("finish");
    await bad.answer(409, { error: "It is busy." });
    expect(bad.p.$("reviewmsg").textContent).toBe("It is busy.");
    expect(bad.p.$("keepchanges").disabled).toBe(false);
  });

  it.each([200, 409])("keeps the result of a Keep (%s) out of the project you changed to", async (status) => {
    const { p, answer } = await pressed("finish");
    await p.choose("p2");
    // The other project has no offices, so it shows its last run: the plan.
    const field = p.$("planfix");
    field.value = "Shorter";
    field.focus();
    await answer(status, status === 200 ? done : { error: "It is busy." });
    expect(p.$("planfix")).toBe(field);
    expect(p.document.activeElement).toBe(field);
    expect(p.$("reviewmsg").textContent).toBe("");
    expect(p.$("chatmsg").textContent).toMatch(status === 200 ? /^Shop, Development: Kept on main\./ : /^Shop, Development: Couldn't keep the changes: It is busy\./);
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
  const ticket = (more: Json = {}): Json => ({ id: "T-1", title: "Notes", type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", status: "needs-approval", column: "you", run: "r1", questions: [], asked: [], answers: [], history: [{ at: "2026-12-20T00:00:00Z", status: "needs-approval", note: "Signed off." }], shipsItself: false, kept: null, ...more });
  const labels = { "needs-approval": "Needs your approval", failed: "Failed" };
  async function open(t: Json, checkoutBusy: boolean) {
    const p = await page({ projects: [project()], tickets: { tickets: [t], line: [], labels, autoShip: true, checkoutBusy }, push: { branch: "main", head: "abc", remote: null, ahead: 0, commits: [], blocked: "Not on GitHub." }, deploy: { command: null } });
    p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "tickets" }), getAttribute: () => "tickets" } });
    return p;
  }
  /** The tickets page is loaded by any ticket action that asks first and is turned down. */
  async function painted(t: Json, checkoutBusy = false) {
    const p = await open(t, checkoutBusy);
    await p.press("tklist", { "data-act": "look", "data-id": "T-1" });
    return { p, html: p.$("tklist").innerHTML };
  }

  const board = async (tickets: Json[], more: Json = {}, server: Json = {}) => {
    const p = await page({ projects: [project()], tickets: { tickets, line: tickets.filter((t) => t.column === "todo").map((t) => t.id), labels: { ...labels, new: "New" }, autoShip: false, checkoutBusy: false, ...more }, ...server });
    p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "tickets" }), getAttribute: () => "tickets" } });
    await p.settle();
    return p;
  };
  /** The ids in one column, top first. */
  const inColumn = (html: string, col: string) => [...(html.split(`data-col="${col}"`)[1] ?? "").split("data-col=")[0]!.matchAll(/data-card="(T-\d+)"/g)].map((m) => m[1]);
  const todo = (id: string, more: Json = {}) => ticket({ id, title: `Ticket ${id}`, status: "new", column: "todo", ...more });

  it("sorts the tickets into five columns, with the line to run on the left and a reason on what needs you", async () => {
    const p = await board([
      todo("T-1"), todo("T-2"),
      ticket({ id: "T-3", status: "in-progress", column: "building" }),
      ticket({ id: "T-4", status: "in-qa", column: "qa" }),
      ticket({ id: "T-5", status: "needs-info", column: "you", questions: ["Which <page>?"] }),
      ticket({ id: "T-6", status: "failed", column: "you", history: [{ at: "2026-12-20T00:00:00Z", status: "failed", note: "The tests broke." }] }),
      ticket({ id: "T-7", status: "shipped", column: "done" }),
    ], { line: ["T-2", "T-1"] });
    const html = p.$("tkboard").innerHTML;
    expect([...html.matchAll(/data-col="(\w+)"/g)].map((m) => m[1])).toEqual(["todo", "building", "qa", "you", "done"]);
    expect(["todo", "building", "qa", "you", "done"].map((c) => inColumn(html, c).join())).toEqual(["T-2,T-1", "T-3", "T-4", "T-5,T-6", "T-7"]);
    expect(html).toContain("Which &lt;page&gt;?");
    expect(html).toContain("The tests broke.");
    // Only the tickets to do can be dragged.
    expect(html.match(/draggable="true"/g)).toHaveLength(2);
    // Nothing is open until a card is pressed, and Close puts it away.
    expect(p.$("tkbox").hidden).toBe(true);
    await p.press("tkboard", { "data-open": "T-6" });
    expect([p.$("tkbox").hidden, p.$("tklist").innerHTML.includes('data-act="retry" data-id="T-6"')]).toEqual([false, true]);
    await p.press("tklist", { "data-act": "shut" });
    expect(p.$("tkbox").hidden).toBe(true);
  });

  it("moves a ticket to do up or down with its buttons, never past a critical one", async () => {
    const p = await board([todo("T-1", { priority: "critical" }), todo("T-2"), todo("T-3")]);
    const off = (id: string, by: string) => new RegExp(`data-move="${by}" data-id="${id}"[^>]* disabled`).test(p.$("tkboard").innerHTML);
    expect([off("T-1", "-1"), off("T-1", "1"), off("T-2", "-1"), off("T-2", "1"), off("T-3", "-1"), off("T-3", "1")]).toEqual([true, true, true, false, false, true]);
    await p.press("tkboard", { "data-move": "-1", "data-id": "T-3" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/tickets/order", body: { ids: ["T-1", "T-3", "T-2"] } }]);
    expect(p.$("tkbox").hidden).toBe(true);
  });

  it("shows the last 10 done, and the older and closed ones on a press", async () => {
    const done = Array.from({ length: 12 }, (_, i) => ticket({ id: `T-${i + 1}`, status: "shipped", column: "done", updatedAt: `2026-12-${10 + i}T00:00:00Z` }));
    const p = await board([...done, ticket({ id: "T-13", status: "closed", column: "done", updatedAt: "2026-12-30T00:00:00Z" })]);
    const shown = () => inColumn(p.$("tkboard").innerHTML, "done");
    expect(shown()).toEqual(["T-12", "T-11", "T-10", "T-9", "T-8", "T-7", "T-6", "T-5", "T-4", "T-3"]);
    expect(words(p.$("tkboard").innerHTML)).toContain("Show 3 older or closed");
    await p.press("tkboard", { "data-all": "1" });
    expect(shown()).toHaveLength(13);
    await p.press("tkboard", { "data-all": "" });
    expect(shown()).toHaveLength(10);
  });

  it("finds tickets by number, title or text, closed ones too, and holds the order still meanwhile", async () => {
    const p = await board([todo("T-1", { title: "Login page" }), todo("T-2", { description: "The login button is grey" }), todo("T-3"), ticket({ id: "T-4", title: "Old login", status: "closed", column: "done" })]);
    const find = async (q: string) => { p.$("tkfind").value = q; p.$("tkfind").fire("input", {}); await p.settle(); return p.$("tkboard").innerHTML as string; };
    let html = await find(" LOGIN ");
    expect([inColumn(html, "todo"), inColumn(html, "done")]).toEqual([["T-1", "T-2"], ["T-4"]]);
    expect(html).not.toMatch(/draggable="true"|data-move=/);
    expect(inColumn(await find("grey login"), "todo")).toEqual(["T-2"]);
    expect(inColumn(await find("t3"), "todo")).toEqual(["T-3"]);
    expect(await find("<b>nothing")).toContain('No ticket has "&lt;b&gt;nothing" in it.');
    html = await find("");
    expect([inColumn(html, "todo"), inColumn(html, "done")]).toEqual([["T-1", "T-2", "T-3"], []]);
    expect(html).toContain('draggable="true"');
  });

  it("opens the form from + Ticket, and closes it once the ticket is in", async () => {
    const p = await board([], {}, { post: async () => ({ status: 200, body: { id: "T-1", status: "new" } }) });
    expect(p.$("tknew").hidden).toBe(true);
    p.$("tkadd").fire("click", {});
    expect(p.$("tknew").hidden).toBe(false);
    p.$("tkform").fire("submit", { preventDefault() {} });
    await p.settle();
    expect([p.$("tknew").hidden, p.$("tkdone").textContent]).toEqual([true, "T-1 is in. It starts once the work before it is done."]);
  });

  it("says a waiting autopilot ticket ships on its own, and still lets you approve it", async () => {
    const { html } = await painted(ticket({ shipWhenFree: true, shipsItself: true }));
    expect(html).toContain('<span class="st st-go">Waiting to ship</span>');
    expect(html).not.toContain('class="tk wait"');
    expect(words(html)).toContain("It ships on its own once the work in your project folder is done.");
    expect(html).toContain('data-act="approve"');
  });

  it("opens the approval card with one plain sentence, and keeps what needs a look above Keep", async () => {
    const changes = { files: [{ path: "a.js", status: "added", added: 1, removed: 0 }], diff: "+x", by: {}, branch: "ai/T-1", target: "main", clash: false, warnings: [{ path: ".env", why: "may hold a key." }], qa: { tests: { command: "npm test", passed: false, ms: 1000, output: "" } } };
    const p = await board([ticket({ summary: "**The dues page** shows v1.2 now. It uses `a.js`.\n\nMore." })], {}, { push: { branch: "main", head: "abc", remote: null, ahead: 0, commits: [] }, deploy: { command: null }, changes });
    await p.press("tkboard", { "data-open": "T-1" });
    const html = p.$("tklist").innerHTML, at = (x: string) => { expect(html).toContain(x); return html.indexOf(x); };
    expect(html).toContain('<p class="did">The dues page shows v1.2 now.</p>');
    const keep = at('data-act="approve"'), more = at("See what changed (1 file)");
    for (const x of ["may hold a key.", "failed: <code>npm test"]) expect(at(x)).toBeLessThan(keep);
    for (const x of ["ai/T-1", "<code>a.js</code> new"]) expect(at(x)).toBeGreaterThan(more);
    expect(more).toBeGreaterThan(keep);
    // With no report, the ticket's own title says it.
    expect((await painted(ticket())).html).toContain('<p class="did">Notes</p>');
  });

  it("undoes a kept ticket only after a box says what goes, what stays, and what may need it", async () => {
    const info = { target: "main", head: "abc", files: ["a.js", "db/migrations/1.sql"], pushed: true, blocked: null, after: ["T-2 Fees"], deployed: false, database: ["db/migrations/1.sql"], packages: false };
    const t = ticket({ status: "shipped", column: "done", undo: { done: false } });
    const p = await board([t], {}, { undo: info });
    await p.press("tkboard", { "data-undo": "T-1" });
    await p.settle();
    const said = words(p.$("tklist").innerHTML);
    expect(p.sent).toEqual([]);
    for (const x of ["Undo T-1? One new commit on main takes back its changes in 2 files .", "until you press Push to GitHub", "may need it: T-2 Fees .", "db/migrations/1.sql", "Undo it Not now"]) expect(said.replace(/ \./g, ".")).toContain(x.replace(/ \./g, "."));
    await p.press("tklist", { "data-act": "undogo", "data-id": "T-1" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/tickets/T-1/undo", body: { head: "abc" } }]);

    const held = await board([t], {}, { undo: { ...info, blocked: "Newer work changed the same lines." } });
    await held.press("tkboard", { "data-undo": "T-1" });
    await held.settle();
    expect(words(held.$("tklist").innerHTML)).toContain("It can't be undone right now. Newer work changed the same lines. Close");
    expect(held.$("tklist").innerHTML).not.toContain("undogo");
    // An undone one says so, stays on the board, and can't be undone again.
    const done = (await board([{ ...t, status: "closed", undo: { done: true } }])).$("tkboard").innerHTML;
    expect([done.includes(">Undone<"), done.includes("data-undo")]).toEqual([true, false]);
  });

  it("only finishes a ticket that is already kept", async () => {
    const { p, html } = await painted(ticket({ kept: { target: "main", commit: "abcdef1234" } }));
    expect(words(html)).toContain("Its changes are already kept on main.");
    expect(html).not.toContain("Nothing has left the run yet");
    expect(html).not.toContain("Throw it away");
    expect(html).toContain('data-act="approve" data-id="T-1">Finish the ticket</button>');
    await p.press("tklist", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/tickets/T-1/approve", body: {} }]);
  });

  it("keeps the approval card as it was otherwise", async () => {
    const { html } = await painted(ticket());
    expect(html).toContain('class="tk wait"');
    expect(words(html)).toMatch(/Keep merges it into main ?\. Keep Throw it away .*More .*Try it/);
    expect(html).toMatch(/<details class="more" data-more="T-1"><summary>More<\/summary>/);
  });

  it("shows a chat ticket's plan with a yes and a change, and its list only once it has one", async () => {
    const { p, html } = await painted(ticket({ chat: { conversation: "c1" }, status: "needs-go-ahead", acceptance: [], plan: "1. **Blue** it" }));
    const said = words(html);
    expect(said).toContain("The plan is ready. Nothing in your files has changed yet. Blue it");
    expect(said).toContain("Go ahead Change the plan");
    expect(said).not.toMatch(/project manager|Acceptance criteria|Done when/i);
    await p.press("tklist", { "data-act": "replan", "data-id": "T-1" });
    expect([p.sent, p.said["T-1"]]).toEqual([[], "Type what should change in the plan first."]);
    expect(words((await painted(ticket({ chat: { conversation: "c1" } }))).html)).toMatch(/Keep Throw it away More Try it .*Done when a/);
  });

  it("offers to bring a ticket up to date when it clashes with your branch", async () => {
    const p = await board([ticket()], {}, { push: { branch: "main", head: "abc", remote: null, ahead: 0, commits: [] }, deploy: { command: null }, changes: { files: [], diff: "", by: {}, target: "main", clash: true } });
    await p.press("tkboard", { "data-open": "T-1" });
    expect(words(p.$("tklist").innerHTML)).toContain("These changes clash with what's on main now.");
    await p.press("tklist", { "data-act": "catchup", "data-id": "T-1" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/catchup", body: { run: "r1" } }]);
  });

  it("asks before closing with what really happens to the changes", async () => {
    const one = await painted(ticket({ status: "failed", kept: { target: "main", commit: null } }));
    await one.p.press("tklist", { "data-act": "close", "data-id": "T-1" });
    expect(one.p.asked).toEqual(["Close T-1? Its changes are already kept on main and stay there."]);
    const two = await painted(ticket({ status: "failed" }));
    await two.p.press("tklist", { "data-act": "close", "data-id": "T-1" });
    expect([two.p.asked, two.p.$("tklist").innerHTML]).toEqual([[], expect.stringContaining("Close T-1?</b> Any changes it made are thrown away.")]);
    for (const [t, busy] of [[ticket(), true], [ticket({ shipsItself: true }), false]] as const) {
      const three = await painted(t, busy);
      await three.p.press("tklist", { "data-act": "close", "data-id": "T-1" });
      expect(three.p.$("tklist").innerHTML).toContain("T-1?</b> Your project folder is in use, so its changes may stay in the ticket's copy.");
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

describe("changing to another project", () => {
  const two = () => [project(), project({ id: "p2", name: "Blog", path: "C:/blog" })];
  const letter = (path: string) => (path.includes("/p1/") ? "A" : "B");
  const push = (path: string) => ({ branch: "main", head: letter(path), ahead: 1, commits: [{ sha: letter(path), subject: `Commit of ${letter(path)}` }], remote: { name: "origin", url: "u" }, upstream: "origin/main", blocked: null });
  // No commits and the same command in both, so nothing but the project tells them apart.
  const deploy = (path: string) => ({ command: "npm run deploy", head: null, branch: `branch-${letter(path)}`, uncommitted: 0, notKept: [], last: null });
  /** A request held open until the test lets it go. */
  function gate() {
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    return { open, opened };
  }
  const cards = [
    { what: "push", opener: "pushopen", card: "pushcard", go: "pushgo", done: { pushed: 1, to: "origin/main" }, says: "Pushed 1 commit to origin/main." },
    { what: "deploy", opener: "deployopen", card: "deploycard", go: "deploygo", done: { ok: true, summary: "Deployed main.", output: "" }, says: "Deployed main." },
  ];

  it.each(cards)("closes the $what card, which can't be pressed any more", async ({ what, opener, card, go }) => {
    const p = await page({ projects: two(), push, deploy });
    p.$(opener).fire("click", {});
    await p.settle();
    const old = p.$(go);
    p.$("chatmsg").textContent = "About the shop";
    await p.choose("p2");
    expect([p.$(card).hidden, p.byId(go), p.$("chatmsg").textContent]).toEqual([true, null, ""]);
    old.click();
    await p.settle();
    expect(p.sent).toEqual([]);
    // Its own card posts to its own project.
    p.$(opener).fire("click", {});
    await p.settle();
    p.$(go).click();
    await p.settle();
    expect(p.sent.map((s) => s.path)).toEqual([`/api/projects/p2/${what}`]);
  });

  it.each(cards)("closes the $what card when the list moves on to another project by itself", async ({ opener, card, go }) => {
    const server = { projects: two(), push, deploy };
    const p = await page(server);
    p.$(opener).fire("click", {});
    await p.settle();
    server.projects = server.projects.slice(1);
    await p.tick();
    expect([p.$(card).hidden, p.byId(go)]).toEqual([true, null]);
  });

  it.each(cards)("drops a late answer to what $what would do", async ({ what, opener, card, go }) => {
    const late = gate();
    const p = await page({ projects: two(), push, deploy, hold: (path) => (path === `/api/projects/p1/${what}` ? late.opened : undefined) });
    p.$(opener).fire("click", {});
    await p.choose("p2");
    p.$(opener).fire("click", {});
    await p.settle();
    const mine = p.$(card).innerHTML;
    late.open();
    await p.settle();
    expect(p.$(card).innerHTML).toBe(mine);
    p.$(go).click();
    await p.settle();
    expect(p.sent.map((s) => s.path)).toEqual([`/api/projects/p2/${what}`]);
    if (what === "push") expect(p.sent[0]!.body!.head).toBe("B");
  });

  it.each(cards.flatMap((c) => [200, 409].map((status) => ({ ...c, status }))))("keeps the end of a $what ($status) away from the next project's card", async ({ what, opener, card, go, done, says, status }) => {
    const held = gate();
    const p = await page({ projects: two(), push, deploy, post: async () => { await held.opened; return { status, body: status === 200 ? done : { error: "It is busy." } }; } });
    p.$(opener).fire("click", {});
    await p.settle();
    p.$(go).click();
    await p.choose("p2");
    p.$(opener).fire("click", {});
    await p.settle();
    const mine = p.$(card).innerHTML;
    held.open();
    await p.settle();
    expect([p.$(card).hidden, p.$(card).innerHTML, p.$(go).disabled]).toEqual([false, mine, false]);
    expect(p.$(what === "push" ? "pushmsg" : "deploymsg").textContent).toBe("");
    expect(p.$("chatmsg").textContent).toBe(`Shop: ${status === 200 ? says : `Couldn't ${what}: It is busy.`}`);
  });

  const waits = (path: string): Json => ({
    labels: {}, line: [], autoShip: false, checkoutBusy: false,
    tickets: [{ id: "T-1", title: `Ticket of ${letter(path)}`, type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", status: "needs-approval", column: "you", run: "r1", questions: [], asked: [], answers: [], history: [{ at: "2026-12-20T00:00:00Z", status: "needs-approval", note: "Signed off." }], shipsItself: false, kept: null }],
  });
  const toTickets = async (p: Awaited<ReturnType<typeof page>>) => {
    p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "tickets" }), getAttribute: () => "tickets" } });
    await p.settle();
  };

  it("doesn't carry an open Keep box, or the old tickets, over", async () => {
    const slow = gate();
    const p = await page({ projects: two(), push, deploy, tickets: waits, hold: (path) => (path === "/api/projects/p2/tickets" ? slow.opened : undefined) });
    await toTickets(p);
    await p.press("tkboard", { "data-open": "T-1" });
    expect(p.$("tklist").innerHTML).toContain(">Keep</button>");
    await p.choose("p2");
    // Nothing of the shop is left while the blog's tickets load.
    expect([p.$("tklist").innerHTML, p.$("tkboard").innerHTML, p.$("tkbox").hidden]).toEqual(["", "", true]);
    slow.open();
    await p.settle();
    await p.press("tkboard", { "data-open": "T-1" });
    expect(p.$("tklist").innerHTML).toContain("Ticket of B");
    await p.press("tklist", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p2/tickets/T-1/approve", body: { branch: "main", head: "B" } }]);
  });

  it("drops a late answer to what approving would do", async () => {
    const late = gate();
    const p = await page({ projects: two(), push, deploy, tickets: waits, hold: (path) => (path === "/api/projects/p1/push" ? late.opened : undefined) });
    await toTickets(p);
    await p.press("tkboard", { "data-open": "T-1" });
    await p.choose("p2");
    await p.press("tkboard", { "data-open": "T-1" });
    late.open();
    await p.settle();
    expect(p.$("tklist").innerHTML).toContain("Ticket of B");
    await p.press("tklist", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent.map((s) => [s.path, s.body!.head])).toEqual([["/api/projects/p2/tickets/T-1/approve", "B"]]);
  });

  it.each([200, 409])("keeps the end of an approval (%s) away from the next project's ticket", async (status) => {
    const held = gate();
    const p = await page({ projects: two(), push, deploy, tickets: waits, post: async () => { await held.opened; return { status, body: { error: "It is busy." } }; } });
    await toTickets(p);
    await p.press("tkboard", { "data-open": "T-1" });
    await p.press("tklist", { "data-act": "approve", "data-id": "T-1" });
    await p.choose("p2");
    await p.press("tkboard", { "data-open": "T-1" });
    delete p.said["T-1"];
    held.open();
    await p.settle();
    expect(p.$("tklist").innerHTML).toMatch(/data-act="approve" data-id="T-1">/);
    expect(p.said["T-1"]).toBeUndefined();
    expect(p.$("chatmsg").textContent).toBe(status === 200 ? "" : "Shop, T-1: It is busy.");
  });

  it.each(["needs-approval", "pm-review", "failed"])("shows why a ticket in %s can't be closed, next to its button", async (status) => {
    const tickets = (path: string) => { const d = waits(path); d.tickets[0].status = status; return d; };
    const p = await page({ projects: two(), tickets, yes: true, post: async () => ({ status: 409, body: { error: "This ticket is being shipped right now." } }) });
    await toTickets(p);
    // Opens the ticket, whatever its status.
    await p.press("tklist", { "data-act": "look", "data-id": "T-1" });
    await p.press("tklist", { "data-act": "close", "data-id": "T-1" });
    await p.press("tklist", { "data-act": "closego", "data-id": "T-1" });
    expect(p.said["T-1"]).toBe("This ticket is being shipped right now.");
    expect(p.$("tklist").innerHTML).toContain('data-act="closego"');
  });

  it("puts away the plan, the changes and Pick up where it stopped until the next project's own are read", async () => {
    const slow = gate();
    const ready = { id: "d1", office: null, status: "done", branch: "ai/d1", changes: null, plans: null, approval: null, ticket: null };
    const p = await page({ projects: two(), runs: [ready], hold: (path) => (path === "/p/p2/office/api/runs" ? slow.opened : undefined) });
    expect(p.$("review").hidden).toBe(false);
    p.$("resume").hidden = false;
    await p.choose("p2");
    expect([p.$("review").hidden, p.byId("keepchanges"), p.$("resume").hidden]).toEqual([true, null, true]);
    slow.open();
    await p.settle();
    expect(p.$("review").hidden).toBe(false);
  });
});

describe("the chat beside the office", () => {
  const ready = { id: "d1", office: null, status: "done", branch: "ai/d1", changes: null, plans: null, approval: null, ticket: null };

  it("hides in one press, stays hidden next time, and says on its button what waits", async () => {
    const p = await page({ projects: [project()], runs: [ready] });
    expect([p.$("chattoggle").textContent, p.$("chatcount").hidden]).toEqual(["Hide chat", true]);
    p.$("chatshow").click();
    expect([p.$("chattoggle").textContent, p.$("chatcount").hidden, p.$("chatcount").textContent]).toEqual(["Show chat", false, 1]);

    const next = await page({ projects: [project()], runs: [ready], kept: p.store });
    expect(next.$("chattoggle").textContent).toBe("Show chat");
    next.$("chatshow").click();
    expect([next.$("chattoggle").textContent, next.$("chatcount").hidden]).toEqual(["Hide chat", true]);
    expect(next.store["aic.chat"]).not.toBe("hidden");
  });

  it("opens wider while something waits on you, until you set your own width", async () => {
    const p = await page({ projects: [project()], runs: [ready] });
    const wide = () => p.document.body.classList.contains("asking");
    expect(wide()).toBe(true);
    p.$("chatdrag").fire("dblclick", {});
    expect(wide()).toBe(false);
    await p.tick();
    expect(wide()).toBe(false);
    expect((await page({ projects: [project()] })).document.body.classList.contains("asking")).toBe(false);
  });

  it("tells the office at full size what waits on you, in any office or on a ticket", async () => {
    const latest = { id: "T-4", title: "Add a page", status: "needs-approval", note: "Done." }, waits = { kind: "keep", text: "The changes are ready." };
    for (const [more, text] of [
      [{ tickets: { waiting: 1, open: 1, latest } }, "T-4 needs your approval"],
      [{ tickets: { waiting: 2, open: 3, latest: { ...latest, status: "shipped" } } }, "2 tickets need you"],
      [{ waiting: waits, offices: [office("dev", "Development"), office("social", "Social media", { waiting: waits })] }, "Social media needs you: keep the changes"],
      [{}, ""],
    ] as const) {
      const p = await page({ projects: [project(more)] }), said: Json[] = [];
      p.$("office").contentWindow.postMessage = (m: Json) => said.push(m);
      await p.tick();
      expect(said.filter((m) => m.type === "ai-connectors:needs").at(-1)).toEqual({ type: "ai-connectors:needs", text });
    }
  });

  it("has a line for a ticket from the board that waits on you, which opens it", async () => {
    const t = (id: string, status: string): Json => ({ id, title: `Do ${id}`, type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", status, column: "you", run: "r1", questions: ["Which?"], asked: [], answers: [], history: [{ at: "2026-12-20T00:00:00Z", status, note: "" }], shipsItself: false, kept: null });
    const waits = { tickets: { waiting: 2, open: 2, latest: null } };
    const p = await page({ projects: [project(waits)], tickets: { tickets: [t("T-1", "needs-approval"), t("T-2", "needs-info"), t("T-3", "failed")], line: [], labels: {}, autoShip: false, checkoutBusy: false }, push: { branch: "main", head: "abc", remote: null, ahead: 0, commits: [] }, deploy: { command: null } });
    await p.settle();
    expect(words(p.$("tkasks").innerHTML)).toBe("T-1 Do T-1 Review T-2 Do T-2 Answer");
    expect([p.$("needs").hidden, p.$("tkcount").textContent, p.$("ofcount").hidden]).toEqual([false, 2, true]);
    p.$("chatshow").click();
    expect(p.$("chatcount").textContent).toBe(2);
    await p.press("tkasks", { "data-ask": "T-1" });
    expect(p.$("shipbox").hidden).toBe(false);
    expect(p.$("shipbox").innerHTML).toContain('data-act="approve" data-id="T-1"');
  });

  it("puts only a number on another project that waits, and nothing on the open one", async () => {
    const waits = { tickets: { waiting: 2, open: 2, latest: null } };
    const p = await page({ projects: [project(waits), project({ id: "p2", name: "Blog", path: "C:/blog", ...waits, waiting: { kind: "plan", text: "The plan is ready." } })] });
    expect(words(p.$("projects").innerHTML)).toBe("Shop C:/shop Blog 3 C:/blog");
  });

  it("comes back when you press something that answers in it", async () => {
    const p = await page({ projects: [project()], kept: { "aic.chat": "hidden" } });
    p.$("pushopen").click();
    expect(p.$("chattoggle").textContent).toBe("Hide chat");
  });
});

describe("approving a ticket in the office", () => {
  const ticket: Json = { id: "T-1", title: "Notes", type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", status: "needs-approval", column: "you", run: "r1", questions: [], asked: [], answers: [], history: [{ at: "2026-12-20T00:00:00Z", status: "needs-approval", note: "Signed off." }], shipsItself: false, kept: null };
  const push = { branch: "main", head: "abc", ahead: 0, commits: [], remote: { name: "origin", url: "git@example.com:me/shop.git" }, upstream: "origin/main", blocked: "Nothing to push yet." };
  const deploy = { command: "npm run deploy", head: "abc", branch: "main", uncommitted: 0, notKept: [], last: null };
  const files = [{ path: "notes.txt", status: "added", added: 1, removed: 0 }];
  const changes = { files, diff: "", by: {}, target: "main", qa: { tests: { command: "npm test", passed: true, ms: 2000 } }, warnings: [] as Json[] };
  const ask = { type: "ai-connectors:ticket", id: "T-1", ask: "approval" };
  const approve = "/api/projects/p1/tickets/T-1/approve";
  const open = async (more: Partial<Parameters<typeof page>[0]> = {}) => {
    const p = await page({ projects: [project()], tickets: { tickets: [ticket], labels: {}, autoShip: false, checkoutBusy: false }, push, deploy, changes, ...more });
    await p.message(ask);
    return p;
  };

  it("shows the files, the tests and where it goes in one box, and approves in one press", async () => {
    const p = await open();
    expect(p.$("shipbox").hidden).toBe(false);
    const box = words(p.$("shipbox").innerHTML);
    for (const part of ["notes.txt", "Tests passed", "Keep merges it into main", "Send to origin (main) origin/main at git@example.com:me/shop.git, never forced.", "Deploy with npm run deploy"]) expect(box).toContain(part);
    expect(p.$("shipbox").innerHTML).not.toContain(" checked");
    await p.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    expect(p.asked).toEqual([]);
    expect(p.sent).toEqual([{ method: "POST", path: approve, body: { branch: "main", head: "abc" } }]);
  });

  const tick = (p: Awaited<ReturnType<typeof open>>, what: string, to = true, box = "shipbox", of = "T-1") =>
    p.$(box).fire("change", { target: { getAttribute: (k: string) => ({ "data-send": what, "data-for": of })[k] ?? null, checked: to } });

  it("sends out only what you tick, also after the box is drawn again", async () => {
    const p = await open();
    tick(p, "deploy");
    await p.tick();
    await p.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    tick(p, "push"); tick(p, "deploy"); tick(p, "deploy", false);
    await p.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent.map((s) => s.body)).toEqual([{ branch: "main", head: "abc", deploy: "npm run deploy" }, { branch: "main", head: "abc", remote: "origin" }]);
  });

  it("offers the same boxes on changes from the chat, unticked again after a Keep that was turned down", async () => {
    let status = 409;
    const ready = { id: "d1", office: null, status: "done", branch: "ai/d1", changes: null, plans: null, approval: null, ticket: null };
    const p = await page({ projects: [project()], runs: [ready], push, deploy, changes, post: async () => ({ status, body: status === 200 ? { status: "deployed", note: "Kept on main." } : { error: "Your branch changed." } }) });
    const box = () => p.$("keepsends").innerHTML;
    expect([...box().matchAll(/data-send="(\w+)" data-for="run:d1"/g)].map((m) => m[1])).toEqual(["push", "deploy"]);
    expect(box()).not.toContain(" checked");
    tick(p, "push", true, "review", "run:d1"); tick(p, "deploy", true, "review", "run:d1");
    p.$("keepchanges").click();
    await p.settle();
    expect(p.$("reviewmsg").textContent).toBe("Your branch changed.");
    status = 200;
    p.$("keepchanges").click();
    await p.settle();
    const all = { run: "d1", anyway: false, branch: "main", head: "abc" };
    expect(p.sent.map((s) => [s.path, s.body])).toEqual([["/api/projects/p1/finish", { ...all, remote: "origin", deploy: "npm run deploy" }], ["/api/projects/p1/finish", all]]);
  });

  it("stops at a file that may hold a key, and goes on only on your yes", async () => {
    const warned = { ...changes, warnings: [{ path: ".env", why: "looks like a file of secrets" }] };
    const no = await open({ changes: warned });
    await no.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    expect(no.asked[0]).toMatch(/may hold a key or a password[\s\S]*\.env[\s\S]*Keep them anyway\?/);
    expect(no.sent).toEqual([]);
    const yes = await open({ changes: warned, yes: true });
    await yes.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    expect(yes.sent[0]!.body!.anyway).toBe(true);
  });

  it("reads again what would go out after an approval that was turned down, and says why", async () => {
    let head = "abc";
    const p = await open({ push: () => ({ ...push, head }), post: async () => ({ status: 409, body: { error: "Your branch moved on since you looked." } }) });
    head = "def";
    await p.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    expect(p.$("shipbox").innerHTML).toContain("Your branch moved on since you looked.");
    // A double click's second half doesn't approve what was only just drawn.
    await p.press("shipbox", { "data-act": "approve", "data-id": "T-1" }, { detail: 2 });
    expect(p.sent).toHaveLength(1);
    await p.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent.map((s) => s.body!.head)).toEqual(["abc", "def"]);
  });

  it("can't be kept while there's no branch to keep it on", async () => {
    const p = await open({ push: { ...push, head: null, ahead: 0, blocked: "You're not on a branch." } });
    expect(words(p.$("shipbox").innerHTML)).toContain("You&#39;re not on a branch. Fix that, then look again.");
    expect(p.$("shipbox").innerHTML).not.toContain('data-act="approve"');
    await p.press("shipbox", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent).toEqual([]);
  });

  it("listens only to the office inside the page, and never approves on a message", async () => {
    const p = await page({ projects: [project()], tickets: { tickets: [ticket], labels: {} }, push, deploy, changes });
    await p.message(ask, { origin: "http://evil.example" });
    await p.message(ask, { source: {} });
    await p.message({ ...ask, id: "T-1\"]<b>" });
    expect(p.$("shipbox").hidden).toBe(true);
    await p.message(ask);
    expect(p.$("shipbox").hidden).toBe(false);
    expect(p.sent).toEqual([]);
    await p.press("shipbox", { "data-act": "done", "data-id": "T-1" });
    expect(p.$("shipbox").hidden).toBe(true);
  });
});

describe("the Memory page", () => {
  it("saves a project rule as a rule, whatever the chat's own menu says", async () => {
    const p = await page({ projects: [project()] });
    p.$("line").value = "Use pnpm";
    p.$("linekind").value = "rule";
    p.$("remember").fire("submit", { preventDefault() {} });
    await p.settle();
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/memory", body: { text: "Use pnpm", kind: "rule" } }]);
  });

  it("adds one for every project from the same line", async () => {
    const p = await page({ projects: [project()] });
    p.$("line").value = "Plan first";
    p.$("linekind").value = "every";
    p.$("remember").fire("submit", { preventDefault() {} });
    await p.settle();
    expect(p.sent).toEqual([{ method: "POST", path: "/api/about", body: { do: "add", text: "Plan first" } }]);
  });
});

describe("the steps over the chat", () => {
  it("leave out approving the plan when small changes start without one", async () => {
    for (const approvePlan of [undefined, false, true]) {
      const p = await page({ projects: [project()], settings: { recipe: Recipe.parse({ ...defaultRecipe(), ...(approvePlan === undefined ? {} : { approvePlan }) }) } });
      await p.settle();
      expect(p.$("fl-2").hidden).toBe(approvePlan !== true);
    }
  });
});

describe("the plan choice in Settings", () => {
  const open = async (recipe: Recipe, post?: Parameters<typeof page>[0]["post"]) => {
    const p = await page({ projects: [project()], ...(post ? { post } : {}), settings: { recipe, plans: PLANS, plan: planOf(recipe), ticketBrake: ticketBrake(recipe), agentList: [], newAgents: [], skills: [], keys: [], providers: [], offices: [], roles: [], desks: [], teamNotes: [], pmProblems: [], presets: {}, models: { catalog: {}, efforts: {} } } });
    p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "settings" }), getAttribute: () => "settings" } });
    await p.settle();
    return p;
  };
  const picked = (p: Awaited<ReturnType<typeof open>>) => ["pro", "max", "own"].filter((k) => p.$(`plan-${k}`).getAttribute("aria-pressed") === "true").join();

  it("shows Pro on a new project, Max, and My own for any other mix, like a project from before", async () => {
    expect(picked(await open(starterRecipe()))).toBe("pro");
    expect(picked(await open(usePlan(defaultRecipe(), "max")))).toBe("max");
    expect(picked(await open(defaultRecipe()))).toBe("own");
  });

  it("shows what a press changes, and saves only when you say so", async () => {
    const mine = Recipe.parse({ ...defaultRecipe(), saving: { runTokens: 400000 } });
    const press = pressPlan(mine, "pro", []);
    const p = await open(mine, async (path) => ({ status: 200, body: path.endsWith("/plan") ? structuredClone(press) : {} }));
    await p.press("planpick", { "data-plan": "pro" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/plan", body: { plan: "pro" } }]);
    expect(p.$("planbox").hidden).toBe(false);
    expect(p.$("planboxh").textContent).toBe("Pro changes this:");
    expect(p.$("planchanges").innerHTML).toContain("<li>Only Claude works here.</li>");
    expect(picked(p)).toBe("own");

    p.$("plancancel").click();
    p.$("plansave").click();
    await p.settle();
    expect([p.$("planbox").hidden, p.sent.length]).toEqual([true, 1]);

    await p.press("planpick", { "data-plan": "pro" });
    p.$("plansave").click();
    await p.settle();
    expect(p.sent[2]).toMatchObject({ method: "PUT", path: "/api/projects/p1/settings", body: { recipe: { only: "claude", saving: { on: true, runTokens: 400000, oneSession: true } } } });
  });

  it("says who writes the code while the PM builds normal tickets itself", async () => {
    const recipe = Recipe.parse({ ...defaultRecipe(), pm: { on: true, pmBuildsNormal: true } });
    const p = await page({ projects: [project()], settings: { recipe, plans: PLANS, ticketBrake: null, agentList: [], newAgents: [], skills: [], keys: [], providers: [], offices: [], roles: [], desks: [], teamNotes: [], pmProblems: [], pmBuildNotes: ["Pia writes the code."], presets: {}, models: { catalog: {}, efforts: {} } } });
    p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "settings" }), getAttribute: () => "settings" } });
    await p.settle();
    expect([p.$("pmnote").hidden, p.$("pmnote").innerHTML]).toEqual([false, "Pia writes the code."]);
    p.$("pmon").checked = false;
    p.$("pmon").fire("change", {});
    expect(p.$("pmnote").hidden).toBe(true);
  });

  it("shows the project manager switch only when it's off or this team can't use it", async () => {
    const row = async (on: boolean, pmProblems: string[]) => {
      const recipe = Recipe.parse({ ...defaultRecipe(), pm: { on } });
      const p = await page({ projects: [project()], settings: { recipe, plans: PLANS, ticketBrake: null, agentList: [], newAgents: [], skills: [], keys: [], providers: [], offices: [], roles: [], desks: [], teamNotes: [], pmProblems, pmBuildNotes: [], presets: {}, models: { catalog: {}, efforts: {} } } });
      p.$("nav").fire("click", { target: { closest: () => ({ getAttribute: () => "settings" }), getAttribute: () => "settings" } });
      await p.settle();
      return p.$("pmonrow").hidden;
    };
    expect([await row(true, []), await row(false, []), await row(true, ["Kim can't open files."])]).toEqual([true, false, false]);
  });

  it("won't save a plan over changes under Advanced you haven't saved", async () => {
    const press = pressPlan(defaultRecipe(), "pro", []);
    const saved = { recipe: defaultRecipe(), plans: PLANS, ticketBrake: null, agentList: [], newAgents: [], skills: [], keys: [], providers: [], offices: [], roles: [], desks: [], teamNotes: [], pmProblems: [], presets: {}, models: { catalog: {}, efforts: {} } };
    const p = await open(defaultRecipe(), async (path) => ({ status: 200, body: structuredClone(path.endsWith("/plan") ? press : saved) }));
    const typed = (inKeys: boolean) => p.$("view-settings").fire("input", { target: { id: inKeys ? "key-kimi" : "budget", value: "9000", closest: () => null } });
    await p.press("planpick", { "data-plan": "pro" });
    // A key saves with a button of its own, so typing one leaves the plan's changes on the page.
    typed(true);
    expect(p.$("planbox").hidden).toBe(false);
    typed(false);
    p.$("plansave").click();
    await p.press("planpick", { "data-plan": "pro" });
    expect([p.$("planbox").hidden, p.sent.length]).toEqual([true, 1]);
    expect(p.$("planmsg").textContent).toBe("A setting isn't saved yet. Fix it first, then pick the plan again.");

    p.$("budget").value = "9000";
    p.$("view-settings").fire("change", { target: { id: "budget", value: "9000", closest: () => null } });
    await p.settle();
    await p.press("planpick", { "data-plan": "pro" });
    expect(p.$("planbox").hidden).toBe(false);
  });

  it("saves a setting changed meanwhile after the plan is worked out, and then drops the plan", async () => {
    const press = pressPlan(defaultRecipe(), "pro", []);
    const saved = { recipe: defaultRecipe(), plans: PLANS, ticketBrake: null, agentList: [], newAgents: [], skills: [], keys: [], providers: [], offices: [], roles: [], desks: [], teamNotes: [], pmProblems: [], presets: {}, models: { catalog: {}, efforts: {} } };
    let arrive = () => undefined as void;
    const late = new Promise<void>((r) => (arrive = r));
    const p = await open(defaultRecipe(), async (path) => {
      if (path.endsWith("/plan")) await late;
      return { status: 200, body: structuredClone(path.endsWith("/plan") ? press : saved) };
    });
    await p.press("planpick", { "data-plan": "pro" });
    p.$("budget").value = "9000";
    p.$("view-settings").fire("change", { target: { id: "budget", value: "9000", closest: () => null } });
    await p.settle();
    arrive();
    await p.settle();
    expect([p.sent.length, p.$("planbox").hidden]).toEqual([2, true]);
  });

  it("shows My own only for a mix of your own, and a press on it changes nothing", async () => {
    const pro = await open(starterRecipe());
    expect([picked(pro), pro.$("plan-own").hidden]).toEqual(["pro", true]);
    const mine = starterRecipe();
    mine.pm.limits.small = 350_000;
    const p = await open(mine);
    await p.press("planpick", { "data-plan": "own" });
    expect([p.sent, picked(p), p.$("plan-own").hidden]).toEqual([[], "own", false]);
  });
});

describe("a ticket in the chat", () => {
  const at = "2026-12-23T00:00:00Z";
  const ticket = (more: Json = {}): Json => ({ id: "T-1", title: "Blue menu", type: "change", description: "make the menu blue", acceptance: ["It is blue"], area: "", priority: "normal", status: "needs-approval", column: "you", run: "r1", questions: [], asked: [], answers: [], history: [{ at, status: "needs-approval", note: "It's done." }], shipsItself: false, kept: null, chat: { conversation: "c1", say: "/do x" }, tokens: 42_000, summary: "The menu is blue.", ...more });
  const you = (text: string) => ({ at, from: "you", text }), about = (text: string) => ({ at, from: "ai", text, kind: "change", ticket: "T-1" });
  const open = async (t: Json, turns: Json[] = [you("make the menu blue"), about("This is ticket T-1 now.")], more: Partial<Parameters<typeof page>[0]> = {}) => {
    const p = await page({
      projects: [project()], tickets: { tickets: [t], line: [], labels: { "needs-approval": "Needs your approval", "in-progress": "In progress", shipped: "Shipped" }, autoShip: false, checkoutBusy: false },
      chat: { conversations: [{ id: "c1", title: "Menu" }], current: { id: "c1", turns }, pending: null, pendingByOffice: {}, error: null },
      push: { branch: "main", head: "abc", ahead: 0, commits: [], remote: { name: "origin", url: "git@example.com:me/shop.git" } }, deploy: { command: null },
      changes: { files: [{ path: "menu.css", status: "added", added: 1, removed: 0 }], diff: "", by: {}, target: "main" }, ...more,
    });
    await p.settle();
    return p;
  };

  it("is one live card, with what it did, its tokens, its files and Keep with its boxes", async () => {
    const p = await open(ticket(), [you("make the menu blue"), about("This is ticket T-1 now."), you("and the footer"), about("Added to T-1.")]);
    const html = p.$("messages").innerHTML, said = words(html);
    expect(html.match(/data-tk="T-1"/g)).toHaveLength(1);
    expect(said).toMatch(/This is ticket T-1 now\. and the footer T-1 Blue menu Needs your approval 42k tokens The menu is blue\. Keep merges it into main ?\. Nothing else goes out unless you tick it under More\. Keep Throw it away More Send to origin \(main\) .* Try it See what changed \(1 file\) menu\.css new/);
    expect(html).not.toContain(" checked");
    p.$("messages").fire("change", { target: { getAttribute: (k: string) => ({ "data-send": "push", "data-for": "T-1" })[k] ?? null, checked: true } });
    await p.press("messages", { "data-act": "approve", "data-id": "T-1" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/tickets/T-1/approve", body: { branch: "main", head: "abc", remote: "origin" } }]);
    // The old Keep card is for work with no ticket.
    expect(p.$("review").hidden).toBe(true);
  });

  it("asks its questions and shows its plan in the chat", async () => {
    expect(words((await open(ticket({ status: "needs-info", questions: ["Which blue?"] }))).$("messages").innerHTML)).toContain("The team asks: Which blue? Send answer");
    expect(words((await open(ticket({ status: "needs-go-ahead", plan: "1. Blue it" }))).$("messages").innerHTML)).toContain("Blue it Go ahead Change the plan");
  });

  it("follows the ticket while the team works, and folds up once it's kept", async () => {
    let now = ticket({ status: "in-progress", column: "building", history: [{ at, status: "in-progress", note: "The team is building it." }] });
    const p = await open(now, undefined, { tickets: () => ({ tickets: [now], line: [], labels: { "in-progress": "In progress", shipped: "Shipped" }, autoShip: false, checkoutBusy: false }) });
    expect(words(p.$("messages").innerHTML)).toContain("T-1 Blue menu In progress The team is building it. 42k tokens");
    now = ticket({ status: "shipped", column: "done", history: [{ at, status: "shipped", note: "Kept on main." }] });
    await p.tick();
    expect(words(p.$("messages").innerHTML)).toMatch(/T-1 Blue menu Shipped The menu is blue\. Kept on main\. 42k tokens$/);
  });

  it("picks a stopped one up again where it was", async () => {
    const p = await open(ticket({ status: "failed", goesOn: true }));
    expect(words(p.$("messages").innerHTML)).toContain("Try again Start over Close ticket");
    await p.press("messages", { "data-act": "retry", "data-id": "T-1" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/tickets/T-1/retry", body: {} }]);
    // With nothing to go on with, there is only one way to try it.
    expect(words((await open(ticket({ status: "failed" }))).$("messages").innerHTML)).not.toContain("Start over");
  });

  it("makes a ticket of a message that only got an answer", async () => {
    const p = await open(ticket(), [you("/ask the menu should be blue"), { at, from: "ai", text: "It is red now.", kind: "question", agent: "claude" }]);
    expect(words(p.$("messages").innerHTML)).toContain("It is red now. Claude answered Make it a ticket");
    await p.press("messages", { "data-make": "0" });
    expect(p.sent).toEqual([{ method: "POST", path: "/api/projects/p1/chat", body: { message: "/do the menu should be blue", conversation: "c1", office: null } }]);
  });

  it("leaves the card of work that waited before tickets where it was", async () => {
    const run = (id: string, more: Json) => ({ id, office: null, status: "done", branch: null, changes: null, plans: null, approval: null, ticket: null, ...more });
    const p = await open(ticket(), undefined, { runs: [run("r1", { ticket: "T-1", branch: "ai/r1" }), run("old", { status: "paused", approval: { plan: "1. Old plan" } })] });
    await p.tick();
    expect(words(p.$("review").innerHTML)).toContain("The plan is ready");
    expect(p.$("review").innerHTML).toContain('data-run="old"');
  });
});
