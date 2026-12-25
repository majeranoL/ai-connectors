import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { cleanOfficeDesign } from "../src/desktop/engine.js";

type Box = { x0: number; x1: number; z0: number; z1: number };
type Design = {
  theme: string;
  main: { name: string; size?: [number, number]; look?: Record<string, string> };
  look?: Record<string, string>;
  rooms: { id: string; name: string; kind: string; office?: string; box?: [number, number, number, number]; look?: Record<string, string> }[];
  items: { k: string; x: number; z: number; in?: string }[];
  desks: Record<string, [number, number]>;
};
type PlanRoom = Box & { id: string; kind: string; cap: number; over: number };
type Seat = { x: number; dz: number; hw: number; room?: string };
type Wall = { vert: boolean; v: number; u0: number; u1: number; a: number; b: number; door: [number, number] | null };
type Scene = {
  setDesign: (d: unknown) => Design;
  cleanDesign: (d: unknown) => Design;
  followOffices: (d: unknown, company: unknown) => Design;
  layout: (agents: object) => Record<string, Seat>;
  plan: () => { main: Box; floor: Box; rooms: PlanRoom[]; walls: Wall[] };
  walkPath: (seat: object, to?: object) => { pts: [number, number][] };
  placed: () => { k: string; x: number; z: number; in?: string }[];
  shape: {
    size: (id: string, w: number, d: number) => boolean;
    edge: (id: string, edge: string, x: number, z: number) => boolean;
    move: (id: string, dx: number, dz: number) => boolean;
    add: (box: Box) => string | null;
    put: (id: string, box: Box) => boolean;
    draw: (a: [number, number], b: [number, number]) => (Box & { desks: number }) | null;
    arrange: () => void;
    design: () => Design;
  };
  styles: { id: string; name: string; wall: string; ground: string; top: string; floor: string }[];
  themes: { id: string }[];
  looks: { floors: { id: string }[] };
  draw: (ctx: unknown, w: number, h: number, view: object, model: object, t: number, anim: object, motion: boolean) => unknown;
  newAnim: () => object;
};

function load(): Scene {
  const root: { OfficeScene?: Scene } = {};
  new Function("window", OFFICE_SCENE)(root);
  return root.OfficeScene!;
}
const people = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i ? `claude#${i + 1}` : "claude", { name: `P${i + 1}`, state: "waiting" }]).concat([["codex", { unused: true }] as never]));
const boxes = (s: Scene): Box[] => [s.plan().main, ...s.plan().rooms];
const overlap = (a: Box, b: Box) => a.x0 < b.x1 - 0.01 && a.x1 > b.x0 + 0.01 && a.z0 < b.z1 - 0.01 && a.z1 > b.z0 + 0.01;
function apart(s: Scene) {
  const all = boxes(s);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i]!, all[j]!), `${i} and ${j}`).toBe(false);
}
const size = (b: Box) => [b.x1 - b.x0, b.z1 - b.z0];
const room = (s: Scene, id: string) => s.plan().rooms.find((r) => r.id === id)!;
/** Two offices beside the main one, as they stood before rooms could be drawn. */
const row = { rooms: [{ name: "Design" }, { name: "Sales" }] };
const open = (d: unknown = row, n = 1) => {
  const s = load();
  s.setDesign(d);
  s.layout(people(n));
  return s;
};

describe("rooms you draw", () => {
  it("leaves a saved office as it was until you change its shape, then keeps every room where it stands", () => {
    const s = open(), before = s.plan();
    expect(s.shape.design().main.size).toBeUndefined();
    expect(s.shape.edge("r2", "s", 0, 7)).toBe(true);
    s.layout(people(1));
    expect(room(s, "r1")).toMatchObject({ x0: before.rooms[0]!.x0, x1: before.rooms[0]!.x1, z0: before.rooms[0]!.z0, z1: before.rooms[0]!.z1 });
    expect(room(s, "r2").z1).toBe(7);
    // What is saved opens the same, in the page and in the app.
    const saved = JSON.parse(JSON.stringify(s.shape.design()));
    expect(cleanOfficeDesign(saved)).toEqual(saved);
    const again = open(saved);
    expect(again.plan().rooms.map(size)).toEqual(s.plan().rooms.map(size));
  });

  it("makes a room any width and depth, and moves the rooms in its way", () => {
    const s = open();
    expect(s.shape.size("r1", 11.5, 6)).toBe(true);
    s.layout(people(1));
    expect(size(room(s, "r1"))).toEqual([11.5, 6]);
    expect(size(room(s, "r2"))).toEqual([7, 10]);
    expect(room(s, "r2").x0).toBe(room(s, "r1").x1);
    apart(s);
  });

  it("never lets a room get smaller than its people need, or move onto another room", () => {
    const s = open({ rooms: [{ name: "Design", agents: ["P2", "P3", "P4", "P5"] }, { name: "Sales" }] }, 5);
    expect(s.shape.size("r1", 4, 4)).toBe(false);
    s.layout(people(5));
    expect(room(s, "r1").over).toBe(0);
    expect(s.shape.move("r1", 5, 0)).toBe(false);
    expect(s.shape.move("r2", 0, 12)).toBe(true);
    s.layout(people(5));
    apart(s);
  });

  it("grows a drawn room, and the main office, when more people work there than fit", () => {
    const names = Array.from({ length: 12 }, (_, i) => `P${i + 2}`);
    const s = open({ main: { size: [12, 10] }, rooms: [{ name: "Design", box: [6, -5, 12, 1], agents: names }, { name: "Sales", box: [6, 1, 12, 7] }] }, 40);
    const seats = s.layout(people(40));
    expect(Object.keys(seats)).toHaveLength(40);
    expect(Object.values(seats).filter((x) => x.room === "r1")).toHaveLength(12);
    expect(new Set(Object.values(seats).map((x) => `${x.x},${x.dz}`)).size).toBe(40);
    apart(s);
  });

  it("draws a room on free floor, cut back at its neighbors, and says how many desks fit", () => {
    const s = open({ main: { size: [12, 10] }, rooms: [{ name: "Design", box: [6, -5, 14, 5] }] });
    // From the free floor in front, dragged up into both rooms.
    const b = s.shape.draw([1, 13], [9, 2])!;
    expect([b.x0, b.x1, b.z0, b.z1]).toEqual([1, 9, 5, 13]);
    expect(b.desks).toBeGreaterThanOrEqual(6);
    expect(s.shape.draw([0, 0], [9, 9])).toBeNull();
    const id = s.shape.add(b)!;
    s.layout(people(1));
    expect(room(s, id)).toMatchObject({ x0: 1, x1: 9, z0: 5, z1: 13 });
    expect(room(s, id).cap).toBe(b.desks);
    apart(s);
  });

  it("gives every room a doorway, and walks through doorways only", () => {
    const s = open({ main: { size: [12, 10] }, rooms: [{ name: "Far", box: [-6, 8, 4, 16], agents: ["P2"] }, { name: "Next", box: [6, -5, 14, 2] }, { name: "Fun", kind: "break", box: [4, 8, 16, 16] }] }, 2);
    const seats = s.layout(people(2)), p = s.plan();
    for (const i of [0, 1, 2, 3]) expect(p.walls.some((w) => w.door && (w.a === i || w.b === i))).toBe(true);
    const pts = s.walkPath(seats["claude#2"]!).pts;
    for (let i = 1; i < pts.length; i++) for (const w of p.walls) {
      const k = w.vert ? 0 : 1, a = pts[i - 1]!, b = pts[i]!;
      if ((a[k] - w.v) * (b[k] - w.v) >= 0) continue;
      const u = a[1 - k]! + ((b[1 - k]! - a[1 - k]!) * (w.v - a[k]!)) / (b[k]! - a[k]!);
      if (u > w.u0 && u < w.u1) { expect(u).toBeGreaterThan(w.door![0]); expect(u).toBeLessThan(w.door![1]); }
    }
    const end = pts[pts.length - 1]!;
    expect(Math.hypot(end[0], end[1] - 0.9)).toBeLessThan(2.2);
  });

  it("turns a long row into a compact block", () => {
    const s = open({ rooms: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }, { name: "Break room", kind: "break" }] });
    const before = size(s.plan().floor);
    s.shape.arrange();
    s.layout(people(1));
    const [w, d] = size(s.plan().floor);
    expect(before[0]).toBeGreaterThan(45);
    expect(w).toBeLessThan(34);
    expect(d).toBeLessThan(21);
    apart(s);
    for (const main of ["cozy", "roomy", "big", "huge"]) for (let n = 0; n <= 8; n++) {
      const t = open({ room: main, rooms: Array.from({ length: n }, (_, i) => ({ name: `R${i}`, kind: i === 1 ? "break" : "work" })) });
      t.shape.arrange();
      t.layout(people(1));
      apart(t);
      expect(t.plan().rooms).toHaveLength(n);
    }
  });

  it("finds a place by itself for an office made elsewhere, clear of the ones you drew", () => {
    const s = load(), offices = [{ id: "dev", name: "Dev" }, { id: "a", name: "A" }, { id: "b", name: "B" }];
    const d = s.followOffices({ main: { size: [12, 10] }, rooms: [{ office: "a", box: [6, -5, 16, 5] }] }, { offices, members: [] });
    s.setDesign(d);
    s.layout(people(1));
    expect(s.plan().rooms).toHaveLength(3);
    expect(d.rooms.find((r) => r.office === "a")!.box).toEqual([6, -5, 16, 5]);
    apart(s);
    // A box that lies on another room is left out, and the room gets a place of its own.
    const bad = s.cleanDesign({ main: { size: [12, 10] }, rooms: [{ box: [0, 0, 9, 9] }, { box: ["x", 1, 2, 3] }] });
    s.setDesign(bad);
    apart(s);
  });

  it("moves a room's furniture and moved desks with it", () => {
    const s = open({ main: { size: [12, 10] }, rooms: [{ name: "A", box: [6, -5, 16, 5], agents: ["P2"] }], items: [{ k: "plant", in: "r1", x: 5, z: 0 }], desks: { "claude#2": [12, 2] } }, 2);
    const at = s.placed()[0]!, seat = s.layout(people(2))["claude#2"]!;
    s.shape.move("r1", 0, 14);
    const seat2 = s.layout(people(2))["claude#2"]!, now = s.placed()[0]!;
    expect([now.x - at.x, now.z - at.z]).toEqual([0, 14]);
    expect([seat2.x - seat.x, seat2.dz - seat.dz]).toEqual([0, 14]);
    // Dragging the left edge out leaves the furniture where it stands.
    s.shape.edge("r1", "w", 2, 0);
    s.layout(people(2));
    expect(s.placed()[0]!.x).toBeCloseTo(now.x);
  });
});

describe("any color", () => {
  it("keeps the colors you pick for the whole office and for one room, and drops anything that isn't a color", () => {
    const s = load(), raw = {
      look: { wall: "#AABBCC", ground: "red", floor: "grass" },
      main: { name: "HQ", look: { top: "#123456" } },
      rooms: [{ name: "A", look: { wall: "#010203", ground: "#ffeedd", top: "url(x)", floor: "parquet" } }],
    };
    const page = s.cleanDesign(raw), app = cleanOfficeDesign(raw);
    expect(page.look).toEqual({ wall: "#aabbcc", floor: "grass" });
    expect(page.main.look).toEqual({ top: "#123456" });
    expect(page.rooms[0]!.look).toEqual({ wall: "#010203", ground: "#ffeedd", floor: "parquet" });
    expect(app.look).toEqual(page.look);
    expect(app.main).toEqual(page.main);
    expect(app.rooms).toEqual(page.rooms);
  });

  it("has ten themes, eight floors and eight ready-made styles, and paints with the colors you picked", () => {
    const s = load();
    expect(s.themes).toHaveLength(10);
    expect(s.looks.floors.filter((f) => f.id !== "same")).toHaveLength(8);
    expect(s.styles).toHaveLength(8);
    for (const st of s.styles) expect(cleanOfficeDesign({ look: st }).look).toEqual({ wall: st.wall, ground: st.ground, top: st.top, floor: st.floor });
    for (const floor of s.looks.floors) {
      const fills = new Set<string>();
      const ctx = new Proxy({} as Record<string, unknown>, { get: (t, k: string) => t[k] ?? (k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: (t, k: string, v) => { if (k === "fillStyle") fills.add(String(v)); t[k] = v; return true; } });
      s.setDesign({ main: { size: [12, 10] }, rooms: [{ name: "A", box: [6, -5, 14, 5], agents: ["P1"], look: { wall: "#00ff00", ground: "#ff0000", top: "#0000ff", floor: floor.id } }] });
      s.draw(ctx, 900, 600, { yaw: 0.62, pitch: 0.68, zoom: 1, panX: 0, panY: 0 }, { agents: people(1), phases: [] }, 1, s.newAnim(), false);
      const pure = (i: number) => [...fills].some((f) => { const m = /^rgb\((\d+),(\d+),(\d+)\)$/.exec(f); return !!m && m.slice(1).every((v, j) => (j === i ? +v > 60 : +v === 0)); });
      expect([pure(0), pure(1), pure(2)], floor.id).toEqual([true, true, true]);
    }
  });
});
