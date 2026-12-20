import { describe, expect, it } from "vitest";
import { OFFICE_PAGE } from "../src/office/page.js";
import { OFFICE_SCENE } from "../src/office/scene.js";

type Json = Record<string, any>;

// ---- who visits whom, from a run's events ----
type Stop = { seat: string; say: string; key: string };
type Visit = { step: number; seat: string; board: boolean; stops: Stop[] };
function visits(events: Json[], phases = [{ name: "plan", kind: "plan" }, { name: "build", kind: "build" }]): Visit[] {
  const at = OFFICE_PAGE.indexOf("  function rawSeat(e)"), end = OFFICE_PAGE.indexOf("  // end of visitsOf");
  expect(at).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(at);
  const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
  const kindOf = (s: Json, name: string) => s.recipe.phases.find((p: Json) => p.name === name)?.kind ?? null;
  const label = (a: string, w?: number) => a + ((w ?? 1) > 1 ? " " + w : "");
  return new Function("clip", "kindOf", "label", OFFICE_PAGE.slice(at, end) + "; return visitsOf;")(clip, kindOf, label)(events, { task: "T-1 · Add a page\nmore", recipe: { phases } }, true);
}
const W: Record<string, number> = { PM: 1, Frontend: 2, Backend: 3, Designer: 4, QA: 5 };
const ev = (type: string, name: string, step: number, phase: string, role: string, more: Json = {}): Json => ({ type, agent: "claude", worker: W[name], name, step, phase, role, lead: true, at: "2026-12-21T00:00:00Z", ...more });
const start = (...a: [string, number, string, string, Json?]) => ev("step.started", a[0], a[1], a[2], a[3], a[4]);
const end = (...a: [string, number, string, string, Json?]) => ev("step.finished", a[0], a[1], a[2], a[3], { summary: "", ...a[4] });
const short = (v: Visit[]) => v.map((x) => `${x.seat} -> ${x.board ? "board" : x.stops.map((s) => s.seat).join(", ")}`);

describe("who walks to whom", () => {
  const planned = [start("PM", 1, "plan", "author"), end("PM", 1, "plan", "author")];

  it("has the planner pick up a new ticket at the board", () => {
    const v = visits(planned);
    expect(short(v)).toEqual(["claude -> board"]);
    expect(v[0]!.stops[0]!.say).toBe("New ticket: T-1 · Add a page");
  });

  it("has every other planner bring a plan to the one who merges them", () => {
    const v = visits([start("PM", 1, "plan", "author"), start("Designer", 1, "plan", "author", { lead: false }), end("Designer", 1, "plan", "author", { lead: false }), end("PM", 1, "plan", "author"), start("PM", 1, "plan", "author", { merge: true })]);
    expect(short(v)).toEqual(["claude -> board", "claude#4 -> claude"]);
  });

  it("has the planner hand each coder a part, after the reviewers had the plan", () => {
    const v = visits([...planned, start("QA", 2, "plan", "review"), end("QA", 2, "plan", "review"),
      start("Frontend", 3, "build", "author", { part: "Build the page" }), start("Backend", 3, "build", "author", { part: "Build the API", lead: false })]);
    expect(short(v)).toEqual(["claude -> board", "claude -> claude#5", "claude -> claude#2, claude#3"]);
    expect(v[2]!.stops.map((s) => s.say)).toEqual(["Frontend: Build the page", "Backend: Build the API"]);
  });

  it("has coders bring their parts to the one who joins them, who then goes to the reviewers", () => {
    const v = visits([...planned, start("Frontend", 2, "build", "author", { part: "a" }), start("Backend", 2, "build", "author", { part: "b", lead: false }),
      end("Frontend", 2, "build", "author", { part: "a" }), end("Backend", 2, "build", "author", { part: "b", lead: false }),
      start("Frontend", 3, "build", "author"), end("Frontend", 3, "build", "author"), start("QA", 4, "build", "review"), start("Designer", 4, "build", "review", { lead: false })]);
    expect(short(v).slice(2)).toEqual(["claude#3 -> claude#2", "claude#2 -> claude#5, claude#4"]);
  });

  it("has the reviewer who found something walk back to the coder", () => {
    const v = visits([...planned, start("Backend", 2, "build", "author"), end("Backend", 2, "build", "author"), start("QA", 3, "build", "review"), start("Designer", 3, "build", "review", { lead: false }),
      end("QA", 3, "build", "review", { findings: [] }), end("Designer", 3, "build", "review", { lead: false, findings: [{ severity: "blocking", note: "x" }, { severity: "minor", note: "y" }] }),
      start("Backend", 4, "build", "fix")]);
    expect(short(v).at(-1)).toBe("claude#4 -> claude#3");
    expect(v.at(-1)!.stops[0]!.say).toBe("One thing to fix");
  });

  it("walks nobody to themselves, for a question, or for a step tried again", () => {
    expect(short(visits([...planned, start("PM", 2, "plan", "review")]))).toEqual(["claude -> board"]);
    expect(visits([start("PM", 1, "answer", "author")], [{ name: "answer", kind: "answer" }])).toEqual([]);
    expect(short(visits([...planned, start("Frontend", 2, "plan", "author")]))).toEqual(["claude -> board"]);
  });
});

// ---- the walks themselves ----
function load(): Json {
  const root: Json = {};
  new Function("window", OFFICE_SCENE)(root);
  return root.OfficeScene;
}
const ctx = new Proxy({}, { get: (_t, k) => (k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
const team = (): Json => ({ codex: { unused: true }, ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [n > 1 ? `claude#${n}` : "claude", { state: "waiting", name: "M" + n }])) });
const visit = (id: string, seat: string, to: string[], more: Json = {}): Json => ({ step: 2, seat, board: false, fresh: false, stops: to.map((s) => ({ seat: s, say: "For " + s, key: id + ":" + s })), ...more });
function office(design: Json = {}, agents = team()) {
  const scene = load(), an = scene.newAnim();
  scene.setDesign(design);
  const draw = (t: number, more: Json = {}, motion = true) => scene.draw(ctx, 900, 600, { ...scene.DEF }, { run: "r", status: "running", holder: "claude", phases: [], agents, visits: [], ...more }, t, an, motion);
  return { scene, an, draw, seats: scene.layout(agents) as Json };
}

describe("walking a hand-off over", () => {
  it("walks to each desk, says what it's about there, and goes home", () => {
    const o = office(), v = [visit("a", "claude", ["claude#2", "claude#5"])], heard: string[] = [];
    o.draw(0);
    for (let t = 1; t < 60; t += 0.1) {
      o.draw(t, { visits: v });
      const say = o.an.talk.claude, at = o.an.at.claude;
      if (!say || heard.includes(say)) continue;
      heard.push(say);
      const seat = o.seats[say.replace("For ", "")];
      expect(Math.hypot(at[0] - seat.x, at[2] - (-2.55 + seat.dz))).toBeLessThan(1.8);
    }
    expect(heard).toEqual(["For claude#2", "For claude#5"]);
    expect(o.an.walks).toHaveLength(0);
    expect(o.an.at.claude).toBeUndefined();
  });

  it("walks around desks and the brain, and through doorways", () => {
    const agents = team();
    const o = office({ rooms: [{ name: "Dev", side: "right", agents: ["M2", "M3"] }] }, agents);
    o.draw(0);
    const room = o.scene.plan().rooms[0], door = o.scene.plan().main, mid = door.z0 + (door.z1 - door.z0) * 0.5;
    let last: number[] | null = null, crossed = 0, on = 0, all = 0;
    for (let t = 1; t < 60; t += 0.05) {
      o.draw(t, { visits: [visit("a", "claude", ["claude#2", "claude#6"])] });
      const p = o.an.at.claude;
      if (!p) break;
      all++;
      expect(Math.hypot(p[0], p[2] - 0.9)).toBeGreaterThan(0.8);
      if (Object.values(o.seats).some((s: any) => Math.abs(p[0] - s.x) < s.hw - 0.05 && p[2] > -2.95 + s.dz && p[2] < -2.15 + s.dz)) on++;
      if (last && (last[0]! - room.x0) * (p[0] - room.x0) < 0) { crossed++; expect(p[2]).toBeGreaterThan(mid); expect(p[2]).toBeLessThan(mid + 1.6); }
      last = p;
    }
    expect(crossed).toBe(2);
    expect(on / all).toBeLessThan(0.02);
  });

  it("plays only what is new: nothing from before you looked, unless it just happened", () => {
    const old = office();
    old.draw(0, { visits: [visit("a", "claude", ["claude#2"])] });
    expect(old.an.walks).toHaveLength(0);
    old.draw(1, { visits: [visit("a", "claude", ["claude#2"]), visit("b", "claude#2", ["claude#5"], { step: 3 })] });
    expect(old.an.walks.map((w: Json) => w.seat)).toEqual(["claude#2"]);
    const fresh = office();
    fresh.draw(0, { visits: [visit("a", "claude", [], { board: true, fresh: true, stops: [{ seat: "claude", say: "New", key: "new" }] })] });
    expect(fresh.an.walks).toHaveLength(1);
  });

  it("waits for someone already on the way to the brain, then goes", () => {
    const o = office();
    o.draw(0);
    o.draw(1, { trips: 1, tripBy: "claude" });
    o.draw(1.5, { trips: 1, tripBy: "claude", visits: [visit("a", "claude", ["claude#2"])] });
    expect(o.an.walks).toHaveLength(1);
    expect(o.an.walks[0].visit).toBeFalsy();
    for (let t = 2; t < 15 && !o.an.walks[0]?.visit; t += 0.1) o.draw(t, { trips: 1, tripBy: "claude", visits: [visit("a", "claude", ["claude#2"])] });
    expect(o.an.walks[0].visit).toBe(true);
  });

  it("carries the baton to the desk of the person who gets it", () => {
    const o = office(), v = { visits: [visit("a", "claude", ["claude#5"])], holder: "claude#5" };
    o.draw(0);
    o.draw(1, v);
    o.draw(2.5, v);
    const walker = o.an.at.claude, baton = o.scene.batonPos(o.an, 2.5, true);
    expect(Math.hypot(walker[0] - baton[0], walker[2] - baton[2])).toBeLessThan(0.6);
    for (let t = 3; t < 40; t += 0.2) o.draw(t, v);
    const end = o.scene.batonPos(o.an, 40, false), seat = o.seats["claude#5"];
    expect(Math.hypot(end[0] - seat.x, end[2] - (-2.3 + seat.dz))).toBeLessThan(0.7);
  });

  it("walks nobody with reduced motion, and still moves the baton", () => {
    const o = office();
    o.draw(0, {}, false);
    o.draw(1, { visits: [visit("a", "claude", ["claude#5"])], holder: "claude#5" }, false);
    expect(o.an.walks).toHaveLength(0);
    expect(o.an.holder).toBe("claude#5");
  });

  it("clears the walks when a replay goes back", () => {
    const o = office();
    o.draw(0);
    o.draw(1, { visits: [visit("a", "claude", ["claude#2"])] });
    o.draw(2, { visits: [] });
    expect(o.an.walks).toHaveLength(0);
    o.draw(3, { visits: [visit("a", "claude", ["claude#2"])] });
    expect(o.an.walks).toHaveLength(1);
  });
});
