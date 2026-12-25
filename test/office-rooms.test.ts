import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { cleanOfficeDesign, cleanOfficeRooms } from "../src/desktop/engine.js";

type Room = { id: string; name: string; about: string; kind: "work" | "break"; agents: string[] };
type Design = {
  theme: string; classic: boolean; room: string;
  items: { k: string; x: number; z: number; r: number; in?: string }[];
  desks: Record<string, [number, number]>;
  rooms: Room[];
  main: { name: string; about: string };
};
type Away = { x: number; z: number; sit: boolean; room: string };
type Seat = { a: string; x: number; dz: number; hw: number; room?: string; away?: Away };
type Box = { x0: number; x1: number; z0: number; z1: number };
type Limit = { until: string | null; label: string | null };
type Scene = {
  draw: (ctx: unknown, w: number, h: number, view: object, model: object, t: number, anim: object, motion: boolean) => unknown;
  newAnim: () => object;
  setDesign: (d: unknown) => Design;
  cleanDesign: (d: unknown) => Design;
  layout: (agents: object) => Record<string, Seat>;
  plan: () => { main: Box; floor: Box; rooms: (Box & { id: string; kind: string })[] };
  breakText: (lim: object | null, now?: number) => string;
  limitOf: (agent: string, exhausted: string[], usage: object[]) => Limit | null;
  placed: () => { k: string; x: number; z: number; in?: string }[];
  breakSpots: (room: object) => { x: number; z: number }[];
  walkPath: (seat: object, to?: object) => { pts: [number, number][] };
  maxRooms: number;
};

function load(): Scene {
  const root: { OfficeScene?: Scene } = {};
  new Function("window", OFFICE_SCENE)(root);
  return root.OfficeScene!;
}

function recorder() {
  const counts = { fill: 0 };
  const ctx = {
    fillStyle: "", strokeStyle: "", lineWidth: 1, lineJoin: "round", globalAlpha: 1,
    save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {},
    fill() { counts.fill++; }, stroke() {},
    createRadialGradient() { return { addColorStop() {} }; },
  };
  return { ctx, counts };
}

// A team of seven: two main desks and five more, each with the name it has on the Team page.
function team(extra: Record<string, object> = {}): Record<string, Record<string, unknown>> {
  const names: Record<string, string> = { claude: "Ava", codex: "Ben", "claude#2": "Cy", "codex#2": "Dee", "claude#3": "Eli", "codex#3": "Fay", "claude#4": "Gus" };
  const out: Record<string, Record<string, unknown>> = {};
  for (const [id, name] of Object.entries(names)) out[id] = { name, state: "waiting", level: "ok", ...(extra[id] ?? {}) };
  return out;
}

const inside = (b: Box, x: number, z: number) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1;

describe("rooms you add to the office", () => {
  it("keeps only what you typed: names, what happens there, who works there, and one break room", () => {
    const scene = load();
    const d = scene.cleanDesign({
      rooms: [
        { name: "  Builders\n  room ", about: "We make\u0007 the app", agents: ["Ava", "ben", "Ava", 7, "x".repeat(99)] },
        { id: "r1", name: "Second", kind: "break", agents: ["Cy"] },
        { name: "Another break", kind: "break", agents: ["Ben", "Dee"] },
        null,
        ...Array.from({ length: 10 }, (_, i) => ({ name: "Room " + i })),
      ],
      main: { name: "HQ", about: 42 },
    });
    expect(d.rooms).toHaveLength(scene.maxRooms);
    expect(d.rooms[0]).toEqual({ id: "r1", name: "Builders room", about: "We make the app", kind: "work", agents: ["Ava", "ben", "x".repeat(60)] });
    // The second room asked for an id that was taken, so it gets a new one; it is the only break room and holds no desks.
    expect(d.rooms[1]!.id).not.toBe("r1");
    expect(d.rooms[1]!.kind).toBe("break");
    expect(d.rooms[1]!.agents).toEqual([]);
    // A second break room is a work room, and an agent already in a room isn't put in another.
    expect(d.rooms[2]!.kind).toBe("work");
    expect(d.rooms[2]!.agents).toEqual(["Dee"]);
    expect(new Set(d.rooms.map((r) => r.id)).size).toBe(d.rooms.length);
    expect(d.main).toEqual({ name: "HQ", about: "" });
    // Nothing is filled in for a room you add: no preset names or jobs.
    expect(scene.cleanDesign({ rooms: [{}] }).rooms[0]).toEqual({ id: "r1", name: "", about: "", kind: "work", agents: [] });
  });

  it("cleans rooms the same way in the app as in the office page", () => {
    const scene = load();
    const raw = {
      rooms: [{ name: " A ", about: "x\ty", agents: ["Ava", "AVA", "Ben"] }, { id: "r7", kind: "break", agents: ["Cy"] }, { kind: "break" }],
      items: [{ k: "plant", x: 1, z: 1, in: "r7" }, { k: "plant", x: 1, z: 1, in: "r9" }, { k: "sofa", x: 0, z: 0 }],
      main: { name: "Main", about: "Planning" },
    };
    const page = scene.cleanDesign(raw), app = cleanOfficeDesign(raw);
    expect(app.rooms).toEqual(page.rooms);
    expect(app.main).toEqual(page.main);
    expect(app.items.map((i) => i.in ?? null)).toEqual(page.items.map((i) => i.in ?? null));
    expect(app.items).toHaveLength(2);
    expect(cleanOfficeRooms("nope")).toEqual([]);
  });

  it("puts each room beside the main office, split off by dividers, as wide as its desks need", () => {
    const scene = load();
    scene.setDesign({ rooms: [{ name: "Build", agents: ["Cy", "Dee", "Eli"] }, { name: "Rest", kind: "break" }, { name: "Empty" }] });
    const seats = scene.layout(team());
    const p = scene.plan();
    expect(p.rooms).toHaveLength(3);
    expect(p.rooms[0]!.x0).toBe(p.main.x1);
    for (let i = 1; i < p.rooms.length; i++) expect(p.rooms[i]!.x0).toBe(p.rooms[i - 1]!.x1);
    expect(p.floor.x1).toBe(p.rooms[2]!.x1);
    // Every room is a real room, even with nobody in it.
    for (const r of p.rooms) expect(r.x1 - r.x0).toBeGreaterThanOrEqual(7);
    // The three agents you put in Build sit in Build; the rest stay in the main office.
    const build = { ...p.rooms[0]!, z0: p.floor.z0, z1: p.floor.z1 };
    for (const id of ["claude#2", "codex#2", "claude#3"]) {
      expect(seats[id]!.room).toBe(p.rooms[0]!.id);
      expect(inside(build, seats[id]!.x, -2.5 + seats[id]!.dz)).toBe(true);
    }
    for (const id of ["claude", "codex", "codex#3", "claude#4"]) {
      expect(seats[id]!.room).toBeUndefined();
      expect(seats[id]!.x).toBeLessThan(p.main.x1);
    }
    // No two desks in a room share a spot.
    const spots = Object.values(seats).map((s) => `${s.x},${s.dz}`);
    expect(new Set(spots).size).toBe(spots.length);
    scene.setDesign({});
  });

  it("moves a main desk into a room and grows a busy room to fit everyone", () => {
    const scene = load();
    const agents: Record<string, object> = {};
    const names: string[] = [];
    for (let i = 1; i <= 14; i++) {
      const id = i === 1 ? "claude" : `claude#${i}`;
      agents[id] = { name: `Dev ${i}`, state: "waiting" };
      names.push(`Dev ${i}`);
    }
    agents.codex = { name: "Lead", state: "waiting" };
    scene.setDesign({ rooms: [{ name: "Devs", agents: names }] });
    const seats = scene.layout(agents);
    const room = scene.plan().rooms[0]!;
    expect(room.x1 - room.x0).toBeGreaterThan(7);
    for (const n of names) {
      const id = n === "Dev 1" ? "claude" : `claude#${n.split(" ")[1]}`;
      expect(seats[id]!.room).toBe(room.id);
      expect(seats[id]!.x - seats[id]!.hw).toBeGreaterThan(room.x0);
      expect(seats[id]!.x + seats[id]!.hw).toBeLessThan(room.x1);
    }
    expect(seats.codex!.room).toBeUndefined();
    scene.setDesign({});
  });

  it("sends an agent at its usage limit to the break room, and keeps it at its desk with no break room", () => {
    const scene = load();
    const tired = team({ "codex#2": { state: "out", limit: { until: null, label: "weekly limit", tool: "Codex" } } });
    scene.setDesign({ rooms: [{ name: "Build", agents: ["Dee"] }] });
    expect(scene.layout(tired)["codex#2"]!.away).toBeUndefined();
    scene.setDesign({ rooms: [{ name: "Build", agents: ["Dee"] }, { name: "Lounge", kind: "break" }] });
    const seats = scene.layout(tired), p = scene.plan(), lounge = p.rooms[1]!;
    const away = seats["codex#2"]!.away!;
    expect(away.room).toBe(lounge.id);
    expect(inside({ ...lounge, z0: p.floor.z0, z1: p.floor.z1 }, away.x, away.z)).toBe(true);
    // Its desk stays where it was, in its own room, for when the limit resets.
    expect(seats["codex#2"]!.room).toBe(p.rooms[0]!.id);
    expect(seats.claude!.away).toBeUndefined();
    scene.setDesign({});
  });

  it("finds a place on break for a whole team at its limit", () => {
    const scene = load();
    const agents: Record<string, object> = {};
    for (let i = 1; i <= 30; i++) agents[i === 1 ? "codex" : `codex#${i}`] = { name: `A${i}`, state: "out", limit: { until: null, label: null } };
    scene.setDesign({ rooms: [{ name: "Break", kind: "break" }] });
    const seats = scene.layout(agents), p = scene.plan(), lounge = p.rooms[0]!;
    const aways = Object.keys(agents).map((id) => seats[id]!.away!);
    expect(aways.every(Boolean)).toBe(true);
    for (const a of aways) expect(a.x).toBeGreaterThan(lounge.x0);
    expect(scene.breakSpots(lounge).length).toBeGreaterThanOrEqual(8);
    scene.setDesign({});
  });

  it("says when the limit resets, from what the tool reported, and says so when it reported nothing", () => {
    const scene = load();
    const now = Date.parse("2026-12-19T08:00:00Z");
    expect(scene.breakText({ until: "2026-12-19T09:12:00Z", label: "5-hour limit", tool: "Claude Code" }, now)).toMatch(/^Back in 1h 12m · 5-hour limit resets /);
    expect(scene.breakText({ until: "2026-12-19T08:20:00Z", label: "5-hour limit" }, now)).toMatch(/^Back in 20 min/);
    expect(scene.breakText({ until: "2026-12-22T10:00:00Z", label: "weekly limit" }, now)).toMatch(/^Back in 3d 2h · weekly limit resets /);
    expect(scene.breakText({ until: null, label: "weekly limit", tool: "Codex" }, now)).toBe("Codex didn't say when the weekly limit resets");
    expect(scene.breakText({ until: "not a time", label: null, tool: "Codex" }, now)).toBe("Codex didn't say when the usage limit resets");
    expect(scene.breakText({ until: "2026-12-19T07:00:00Z", label: "5-hour limit" }, now)).toBe("The 5-hour limit should have reset by now");
    expect(scene.breakText(null, now)).toBe("");
  });

  it("tells an agent at its limit from its tool's own readings, waiting for every used-up window", () => {
    const scene = load();
    const w = (name: string, usedPercent: number, resetsAt: string | null) => ({ name, usedPercent, resetsAt, windowMinutes: null });
    const usage = [
      { agent: "claude", billing: "plan", windows: [w("seven_day", 100, "2026-12-22T00:00:00Z"), w("five_hour", 100, "2026-12-19T10:00:00Z")] },
      { agent: "codex", billing: "plan", windows: [w("primary", 40, "2026-12-19T10:00:00Z")] },
      { agent: "ds-pro", billing: "api", windows: [w("five_hour", 100, "2026-12-19T10:00:00Z")] },
      { agent: "kimi", billing: "plan", windows: [w("five_hour", 100, null)] },
    ];
    // Both windows are used up, so the agent is back when the later one resets.
    expect(scene.limitOf("claude", [], usage)).toEqual({ until: "2026-12-22T00:00:00Z", label: "weekly limit" });
    expect(scene.limitOf("codex", [], usage)).toBeNull();
    // The run marked it out of usage, but no used-up window says when it resets: nothing is guessed.
    expect(scene.limitOf("codex", ["codex"], usage)).toEqual({ until: null, label: null });
    // A paid API key has no plan limit to wait out.
    expect(scene.limitOf("ds-pro", [], usage)).toBeNull();
    expect(scene.limitOf("kimi", [], usage)).toEqual({ until: null, label: "5-hour limit" });
  });

  it("walks to the brain from a room you added through the doorways, not through a divider", () => {
    const scene = load();
    scene.setDesign({ rooms: [{ name: "Build", agents: ["Cy"] }] });
    const seats = scene.layout(team()), p = scene.plan(), door = p.floor.z0 + (p.floor.z1 - p.floor.z0) * 0.5;
    const pts = scene.walkPath(seats["claude#2"]!).pts;
    // Every step that crosses the divider does so inside the doorway.
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1]!, pts[i]!];
      if ((a[0] - p.rooms[0]!.x0) * (b[0] - p.rooms[0]!.x0) < 0) {
        expect(a[1]).toBeGreaterThan(door);
        expect(a[1]).toBeLessThan(door + 1.6);
        expect(b[1]).toBeCloseTo(a[1]);
      }
    }
    expect(pts[pts.length - 1]![0]).toBeLessThan(p.main.x1);
    scene.setDesign({});
  });

  it("keeps furniture you put in a room with that room when the main office grows", () => {
    const scene = load();
    scene.setDesign({ room: "cozy", rooms: [{ name: "Lounge" }], items: [{ k: "plant", x: 2, z: 0, in: "r1" }, { k: "plant", x: 0, z: 0 }] });
    scene.layout(team());
    const before = scene.placed().find((i) => i.in)!.x - scene.plan().rooms[0]!.x0;
    scene.setDesign({ ...scene.cleanDesign({ room: "huge", rooms: [{ id: "r1", name: "Lounge" }], items: [{ k: "plant", x: 2, z: 0, in: "r1" }, { k: "plant", x: 0, z: 0 }] }) });
    scene.layout(team());
    const after = scene.placed().find((i) => i.in)!;
    expect(after.x - scene.plan().rooms[0]!.x0).toBeCloseTo(before);
    expect(after.x).toBeGreaterThan(scene.plan().main.x1);
    expect(scene.placed().find((i) => !i.in)!.x).toBe(0);
    scene.setDesign({});
  });

  it("draws rooms, dividers, the break room and agents on break from every side", () => {
    const scene = load();
    const model = {
      status: "running", holder: "claude", beats: 0, phases: [], phaseTitle: "Build",
      agents: team({ "codex#2": { state: "out", limit: { until: null, label: "weekly limit" } }, "claude#3": { state: "out", limit: { until: null, label: null } } }),
    };
    const base = recorder();
    scene.setDesign({});
    scene.draw(base.ctx, 900, 600, { yaw: 0.62, pitch: 0.68, zoom: 1, panX: 0, panY: 0 }, model, 2, scene.newAnim(), true);
    scene.setDesign({ rooms: [{ name: "Build", agents: ["Cy", "Dee"] }, { name: "Lounge", kind: "break" }] });
    for (const yaw of [0, 0.62, 2.2, 3.9, 5.5]) {
      for (const pitch of [0.32, 0.9, 1.45]) {
        const { ctx, counts } = recorder();
        scene.draw(ctx, 900, 600, { yaw, pitch, zoom: 1, panX: 0, panY: 0 }, model, 3, scene.newAnim(), true);
        expect(counts.fill).toBeGreaterThan(base.counts.fill);
      }
    }
    scene.setDesign({});
  });

  it("lets you name rooms, say what happens there, pick who works there and make one the break room", () => {
    for (const id of ["dsRoomList", "addRoomBtn", "dsMainName", "dsMainAbout"]) expect(OFFICE_PAGE).toContain(`id="${id}"`);
    expect(OFFICE_PAGE).toContain("What work happens here");
    expect(OFFICE_PAGE).toContain("Break room for agents at a usage limit");
    expect(OFFICE_PAGE).toContain("OfficeScene.limitOf(");
    // No ready-made rooms: the page offers no room names or jobs to pick from.
    expect(OFFICE_PAGE).not.toMatch(/IT office|social media/i);
  });
});
