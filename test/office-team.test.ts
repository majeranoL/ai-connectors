import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";
import { OFFICE_PAGE } from "../src/office/page.js";

type Json = Record<string, any>;
const SCRIPT = [...OFFICE_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;

/** Runs the office page's own script against a bare stand-in for the browser and the 3D scene, and keeps what it draws. */
async function office(server: { team: Json | null; runs: Json[]; agents?: Json; only?: string | null; usage?: Json[]; waiting?: Json | null }) {
  const drawn: Json[] = [], ticks: Array<() => void> = [];
  const els = new Map<string, Json>();
  const make = (): Json => ({
    innerHTML: "", textContent: "", value: "", className: "", title: "", hidden: false, style: { setProperty() {} }, dataset: {}, content: { cloneNode: () => ({}) },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, setAttribute() {}, getAttribute: () => null, appendChild() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [], focus() {}, closest: () => null,
  });
  const $ = (id: string) => { if (!els.has(id)) els.set(id, make()); return els.get(id)!; };
  const document: Json = { getElementById: $, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: make, title: "", hidden: false, activeElement: null, documentElement: make(), body: make() };
  let design: Json = { rooms: [], items: [], desks: {}, main: { name: "", about: "" }, theme: "classic", room: "auto", classic: true };
  const scene = new Proxy({ update: (m: Json) => void drawn.push(m), design: () => design, setDesign: (d: Json) => (design = d), plan: () => ({ main: { x0: -6, x1: 6, z0: -5, z1: 5 }, rooms: [] }) } as Json, { get: (t, k: string) => t[k] ?? (() => undefined) });
  const heard: Array<(e: Json) => void> = [];
  const window: Json = { innerWidth: 1200, innerHeight: 800, addEventListener: (type: string, f: (e: Json) => void) => void (type === "message" && heard.push(f)), matchMedia: () => ({ matches: false, addEventListener() {} }) };
  window.parent = window;
  window.OfficeScene = { mount: () => scene, followOffices: (d: Json) => d, limitOf: () => null, layout: () => ({}), kinds: [], themes: [{ id: "classic", name: "Warm wood", swatch: ["#a86b4f", "#9a9a98", "#6b5550"], top: "#d9a066" }], styles: [], rooms: [], games: [], sides: [], looks: { colors: [], floors: [], desks: [] }, sizes: { min: 6, max: 20 }, maxRooms: 8, plan: () => ({ rooms: [] }) };
  const fetch = async (path: string) => {
    const run = server.runs.find((r) => path === "api/runs/" + r.state.id);
    const body = path === "api/runs" ? server.runs.map((r) => ({ id: r.state.id, task: r.state.task, status: r.state.status }))
      : run ? { usage: server.usage ?? [], waiting: server.waiting ?? null, ticket: null, ...run }
      : path === "api/team" ? { team: server.team, agents: server.agents ?? { claude: {}, codex: {} }, only: server.only ?? null, company: { offices: [], members: [] } }
      : path === "api/usage" ? server.usage ?? [] : null;
    return { ok: body !== null, json: async () => structuredClone(body) };
  };
  const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
  const later: Array<() => void> = [];
  new Function("window", "document", "localStorage", "location", "history", "fetch", "setInterval", "setTimeout", "clearInterval", "clearTimeout", SCRIPT)(
    window, document, { getItem: () => null, setItem() {} }, { search: "", origin: "app" }, { replaceState() {} }, fetch,
    (f: () => void) => ticks.push(f), (f: () => void) => later.push(f), () => {}, () => {},
  );
  await settle();
  /** Lets the page look again: the team every few seconds, then the run. */
  const look = async () => { ticks.forEach((f) => f()); await settle(); later.splice(0).forEach((f) => f()); await settle(); };
  await look();
  /** A message from the app's window, with no time for the page to look again by itself. */
  const tell = async (data: Json) => { heard.forEach((f) => f({ origin: "app", data })); await settle(); };
  return { last: () => drawn.at(-1)!, look, tell, $ };
}

const member = (name: string, roles: string[], more: Json = {}): Json => ({ name, cli: "claude", roles, title: null, model: null, skills: [], about: null, git: false, ...more });
const SOFTWARE = { members: [member("PM", ["plan", "answer"]), member("Frontend", ["code"]), member("Backend", ["code"]), member("Designer", ["plan", "review"]), member("QA", ["review"]), member("DevOps", ["review"], { git: true })] };
const run = (status: string, more: Json = {}, events: Json[] = []): Json => ({
  state: { id: "r1", task: "Fix it", status, step: 1, round: 0, phaseIndex: status === "done" ? 1 : 0, reason: null, exhausted: [], baton: { agent: "claude", next: "", openFindings: [] },
    recipe: { only: "claude", agents: { claude: {}, codex: {} }, team: null, phases: [{ name: "build", kind: "build", author: "claude", reviewer: "claude", maxRounds: 2 }] }, ...more },
  events,
});
const seated = (m: Json) => Object.values(m.agents as Json).filter((a: any) => !a.unused).map((a: any) => a.name);
const withTeam = (members: Json[]) => ({ recipe: { ...run("done").state.recipe, team: { members } } });

describe("who sits in the office", () => {
  it("seats the whole team when the last run finished before the team was set up", async () => {
    const o = await office({ team: SOFTWARE, runs: [run("done")], only: "claude" });
    expect(seated(o.last())).toEqual(["PM", "Frontend", "Backend", "Designer", "QA", "DevOps"]);
    // The run was Claude's own, so nobody in the team is shown holding its baton.
    expect(o.last().holder).toBeNull();
  });

  it("follows a new team while the office is open, before and after any run", async () => {
    for (const runs of [[], [run("done")]]) {
      const server = { team: { members: [member("Solo", ["code"])] } as Json, runs, only: "claude" };
      const o = await office(server);
      expect(seated(o.last())).toEqual(["Solo"]);
      server.team = SOFTWARE;
      await o.look();
      expect(seated(o.last())).toHaveLength(6);
    }
  });

  it("seats a team the app just saved at once, without waiting for its next look", async () => {
    const server = { team: { members: [] } as Json, runs: [], agents: { claude: {}, codex: {} } };
    const o = await office(server);
    expect(seated(o.last())).toEqual([]);
    expect(o.$("next").textContent).toContain("No AI agents yet");
    server.team = SOFTWARE;
    await o.tell({ type: "ai-connectors:team" });
    expect(seated(o.last())).toHaveLength(6);
    expect(o.$("next").innerHTML).toContain("Start a run");
    expect(APP_PAGE).toContain('postMessage({ type: "ai-connectors:team" }');
  });

  it("keeps a run's own desk while it works, next to the team", async () => {
    const o = await office({ team: SOFTWARE, runs: [run("running")], only: "claude" });
    expect(seated(o.last())).toEqual(["Claude", "PM", "Frontend", "Backend", "Designer", "QA", "DevOps"]);
    expect(o.last().holder).toBe("claude");
  });

  it("adds the rest of the team to a chat message's small team", async () => {
    const o = await office({ team: SOFTWARE, runs: [run("running", withTeam([SOFTWARE.members[2]!, SOFTWARE.members[4]!]))], only: "claude" });
    expect(seated(o.last()).sort()).toEqual(SOFTWARE.members.map((m) => m.name).sort());
  });

  it("moves a finished run's work to its member's own desk", async () => {
    const events = [{ type: "step.started", agent: "claude", name: "Backend", role: "author", phase: "build", lead: true, at: "2026-12-21T00:00:00Z" }, { type: "step.finished", agent: "claude", name: "Backend", role: "author", phase: "build", lead: true, summary: "Built it", at: "2026-12-21T00:01:00Z" }, { type: "run.finished", status: "done", at: "2026-12-21T00:02:00Z" }];
    const o = await office({ team: SOFTWARE, runs: [run("done", withTeam([SOFTWARE.members[2]!, SOFTWARE.members[4]!]), events)], only: "claude" });
    const m = o.last();
    expect(m.agents[m.holder].name).toBe("Backend");
    expect(m.agents[m.lastBy].name).toBe("Backend");
    expect(m.agents[m.holder].state).toBe("done");
    expect(seated(m)).toHaveLength(6);
  });

  it("puts what waits on you at the desk whose job it is when the run had no team", async () => {
    const at = async (waiting: Json) => { const m = (await office({ team: SOFTWARE, runs: [run("done")], only: "claude", waiting })).last(); return m.agents[m.waiting.seat].name; };
    expect(await at({ kind: "push", text: "Push it" })).toBe("DevOps");
    expect(await at({ kind: "keep", text: "Keep it" })).toBe("Frontend");
  });

  it("shows the account's usage at every desk on that plan", async () => {
    const o = await office({ team: SOFTWARE, runs: [run("done")], only: "claude", usage: [{ agent: "claude", percent: 46, level: "ok", billing: "plan", tool: "Claude Code", basis: "plan", label: "weekly limit", windows: [] }] });
    expect(Object.values(o.last().agents as Json).filter((a: any) => !a.unused).map((a: any) => a.percent)).toEqual([46, 46, 46, 46, 46, 46]);
  });

  it("shows the 5-hour limit at the desks when it is known, also when the weekly one is fuller", async () => {
    const windows = [{ name: "seven_day", usedPercent: 73, resetsAt: null, windowMinutes: 10080 }, { name: "five_hour", usedPercent: 40, resetsAt: null, windowMinutes: 300 }];
    const usage = [{ agent: "claude", percent: 73, level: "ok", billing: "plan", tool: "Claude Code", basis: "plan", label: "weekly limit", windows, session: { percent: 40, label: "5-hour limit", resetsAt: null, level: "ok" } }];
    for (const team of [SOFTWARE, null]) {
      const o = await office({ team, runs: [run("done")], only: "claude", usage });
      const desk = Object.values(o.last().agents as Json).find((a: any) => !a.unused) as Json;
      expect([desk.percent, desk.percentOf]).toEqual([40, "5-hour limit"]);
      expect(o.$("plan-used").textContent).toBe("40%");
    }
  });

  it("leaves a project with no team on Claude and Codex", async () => {
    const o = await office({ team: null, runs: [run("done")], only: "claude" });
    expect(seated(o.last())).toEqual(["Claude"]);
    expect(o.last().holder).toBe("claude");
  });
});

describe("what a working person's tag says", () => {
  const started = (more: Json = {}): Json => ({ type: "step.started", at: "2026-12-20T00:00:00Z", step: 1, phase: "build", role: "author", agent: "claude", round: 0, worker: 1, lead: true, ...more });
  const cost = { claude: { usd: 0, tokens: 100_000, steps: 1 }, codex: { usd: 0, tokens: 20_400, steps: 1 } };
  const live = (m: Json) => Object.fromEntries(Object.values(m.agents as Json).filter((a: any) => a.live).map((a: any) => [a.name, a.live]));

  it("says what they do and the run's tokens so far, only while they work", async () => {
    const working = run("running", { task: "T-4 · Add a contact page\nThe whole write-up", cost, ...withTeam([member("Echo", ["code"]), member("Hawk", ["review"])]) }, [started({ name: "Echo" })]);
    const o = await office({ team: { members: [] }, runs: [working] });
    expect(live(o.last())).toEqual({ Echo: { text: "Building: Add a contact page", tokens: "120k" } });
    working.events.push({ ...started({ name: "Echo" }), type: "step.finished", summary: "Done", files: [] }, started({ name: "Hawk", worker: 2, role: "review", step: 2, lead: true }));
    await o.look();
    expect(live(o.last())).toEqual({ Hawk: { text: "Checking: Add a contact page", tokens: "120k" } });
    working.state.status = "done";
    working.events.push({ type: "run.finished", at: "2026-12-20T00:01:00Z", status: "done", reason: null });
    await o.look();
    expect(live(o.last())).toEqual({});
  });

  it("names the part someone builds, counts a PM ticket's own total, and leaves the number out until there is one", async () => {
    const team = withTeam([member("Echo", ["code"])]);
    const o = await office({ team: { members: [] }, runs: [run("running", { cost, pm: { stage: "work", tokens: 1_240_000, calls: [] }, ...team }, [started({ name: "Echo", part: "the login page" }), { type: "pm.tokens", at: "2026-12-20T00:00:30Z", tokens: 1_310_000, limit: null }])] });
    expect(live(o.last())).toEqual({ Echo: { text: "Building the login page", tokens: "1.3m" } });
    const first = await office({ team: { members: [] }, runs: [run("running", { cost: { claude: { usd: 0, tokens: 0, steps: 0 } }, ...team }, [started({ name: "Echo" })])] });
    expect(live(first.last())).toEqual({ Echo: { text: "Building: Fix it", tokens: "" } });
  });
});

describe("what each step used", () => {
  const step = (name: string, more: Json = {}): Json => ({ at: "2026-12-22T00:00:00Z", step: 1, name, agent: "claude", job: "build author", model: "sonnet", resumed: false, usd: 0, limits: {}, use: { fresh: 1000, saved5m: 0, saved1h: 20_000, read: 180_000, output: 4000, weighted: 70_000, turns: 9, start: 21_000 }, ...more });

  it("lists the steps with their tokens by cost, and hides when a run has none", async () => {
    const use = [step("Backend", { limits: { five_hour: { from: 12, to: 15 } } }), step("<QA>", { job: "build review", model: "haiku", resumed: true })];
    const o = await office({ team: SOFTWARE, runs: [run("done", { use })], only: "claude" });
    expect(o.$("spent-box").hidden).toBe(false);
    expect(o.$("spent-sum").textContent).toBe("What each step used: 140k by cost");
    const html = o.$("spent").innerHTML as string;
    expect(html).toContain("build author · sonnet · 9 turns · started at 21k · 205k tokens · 5-hour limit 12% to 15%");
    expect(html).toContain("&lt;QA&gt;");
    expect(html).toContain("went on from 21k");
    expect((await office({ team: SOFTWARE, runs: [run("done")], only: "claude" })).$("spent-box").hidden).toBe(true);
  });
});
