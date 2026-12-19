import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { cleanOfficeDesign } from "../src/desktop/engine.js";

type Look = { color?: string; floor?: string; desk?: string };
type Room = { id: string; name: string; about: string; kind: "work" | "break"; agents: string[]; side?: string; size?: number; look?: Look; games?: string[] };
type Design = { rooms: Room[]; main: { name: string; about: string; look?: Look }; items: { k: string; x: number; z: number; r: number; in?: string }[] };
type Box = { x0: number; x1: number; z0: number; z1: number };
type Game = Box & { g: string; x: number; z: number };
type PlanRoom = Box & { id: string; kind: string; side: string; cap?: number; over: number; games?: Game[]; left?: string[]; lounge?: number };
type Seat = { a: string; x: number; dz: number; hw: number; room?: string; away?: { x: number; z: number; sit: boolean; room: string } };
type Spot = { x: number; z: number; sit?: boolean; game?: string };
type Scene = {
  draw: (ctx: unknown, w: number, h: number, view: object, model: object, t: number, anim: object, motion: boolean) => unknown;
  newAnim: () => object;
  setDesign: (d: unknown) => Design;
  cleanDesign: (d: unknown) => Design;
  layout: (agents: object) => Record<string, Seat>;
  plan: () => { main: Box; floor: Box; rooms: PlanRoom[] };
  placed: () => { k: string; x: number; z: number; in?: string }[];
  breakSpots: (room: object) => Spot[];
  walkPath: (seat: object, to?: object) => { pts: [number, number][] };
  freeSpot: (kind: string, room: string | null) => [number, number] | null;
  roomSpots: (room: object) => [number, number, number][];
  games: { id: string; name: string }[];
  looks: { colors: { id: string; hex: string }[]; floors: { id: string }[]; desks: { id: string }[] };
  sizes: { min: number; max: number };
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

// A team with the names it has on the Team page: two main desks and n more.
function team(n = 5, extra: Record<string, object> = {}) {
  const out: Record<string, Record<string, unknown>> = { claude: { name: "Ava", state: "waiting" }, codex: { name: "Ben", state: "waiting" } };
  for (let i = 2; i < 2 + n; i++) out[(i % 2 ? "codex#" : "claude#") + Math.ceil(i / 2 + 0.5)] = { name: `M${i}`, state: "waiting" };
  for (const [id, v] of Object.entries(extra)) out[id] = { ...(out[id] ?? {}), ...v };
  return out;
}

const area = (b: Box) => (b.x1 - b.x0) * (b.z1 - b.z0);
const overlap = (a: Box, b: Box) => a.x0 < b.x1 - 1e-6 && a.x1 > b.x0 + 1e-6 && a.z0 < b.z1 - 1e-6 && a.z1 > b.z0 + 1e-6;
const within = (b: Box, x: number, z: number) => x >= b.x0 - 1e-6 && x <= b.x1 + 1e-6 && z >= b.z0 - 1e-6 && z <= b.z1 + 1e-6;
// The patch a desk and its chair take on the floor.
const deskBox = (s: Seat): Box => ({ x0: s.x - s.hw, x1: s.x + s.hw, z0: s.dz - 3.9, z1: s.dz - 2.1 });

describe("growing the office on the side you choose", () => {
  it("keeps the side, size, look and games you picked, leaves defaults off, and cleans them the same in the app", () => {
    const scene = load();
    const raw = {
      rooms: [
        { name: "Left", side: "left", size: 13.6, look: { color: "mint", floor: "carpet", desk: "walnut" } },
        { name: "Front", side: "front", size: 99, look: { color: "neon", floor: "lava", desk: "same" } },
        { name: "Right", side: "right", size: "auto" },
        { name: "Back", side: "upstairs", size: 2, kind: "break", games: ["chess", "pickleball", "chess", "poker", 7] },
        { name: "Work", kind: "work", games: ["chess"] },
      ],
      main: { name: "HQ", about: "", look: { color: "sky", floor: "tiles" } },
    };
    const page = scene.cleanDesign(raw), app = cleanOfficeDesign(raw);
    expect(page.rooms[0]).toMatchObject({ side: "left", size: 14, look: { color: "mint", floor: "carpet", desk: "walnut" } });
    // A size past the limit is the biggest a room can be; a colour or floor the office doesn't know is left off.
    expect(page.rooms[1]).toMatchObject({ side: "front", size: scene.sizes.max });
    expect(page.rooms[1]!.look).toBeUndefined();
    // The right is where rooms always stood, so it, and a room that grows by itself, keep the shape saved before.
    expect(page.rooms[2]).toEqual({ id: "r3", name: "Right", about: "", kind: "work", agents: [] });
    expect(page.rooms[3]).toMatchObject({ kind: "break", size: scene.sizes.min, games: ["chess", "pickleball"] });
    expect(page.rooms[3]!.side).toBeUndefined();
    // Only a break room has games.
    expect(page.rooms[4]!.games).toBeUndefined();
    expect(page.main).toEqual({ name: "HQ", about: "", look: { color: "sky", floor: "tiles" } });
    expect(app.rooms).toEqual(page.rooms);
    expect(app.main).toEqual(page.main);
    // The arcade machines alone are what a break room always had, so they're left off; no games at all is kept.
    expect(scene.cleanDesign({ rooms: [{ kind: "break", games: ["arcade"] }] }).rooms[0]!.games).toBeUndefined();
    expect(scene.cleanDesign({ rooms: [{ kind: "break", games: [] }] }).rooms[0]!.games).toEqual([]);
    expect(cleanOfficeDesign({ rooms: [{ kind: "break", games: [] }] }).rooms[0]!.games).toEqual([]);
  });

  it("puts rooms on the right, the left, the front and the back, and the floor stays one rectangle", () => {
    const scene = load();
    scene.setDesign({
      rooms: [
        { name: "R1" }, { name: "L1", side: "left" }, { name: "F1", side: "front" }, { name: "B1", side: "back" },
        { name: "L2", side: "left" }, { name: "F2", side: "front" }, { name: "R2", side: "right" },
      ],
    });
    scene.layout(team());
    const p = scene.plan(), by = (n: number) => p.rooms[n]!;
    const [r1, l1, f1, b1, l2, f2, r2] = [0, 1, 2, 3, 4, 5, 6].map(by) as PlanRoom[];
    expect(r1!.x0).toBe(p.main.x1); expect(r2!.x0).toBe(r1!.x1);
    expect(l1!.x1).toBe(p.main.x0); expect(l2!.x1).toBe(l1!.x0);
    for (const r of [r1, l1, l2, r2]) { expect(r!.z0).toBe(p.main.z0); expect(r!.z1).toBe(p.main.z1); }
    // Rooms at the front and the back run the whole width, rooms on the sides included.
    expect(f1!.z0).toBe(p.main.z1); expect(f2!.z0).toBe(f1!.z1);
    expect(b1!.z1).toBe(p.main.z0);
    for (const r of [f1, f2, b1]) { expect(r!.x0).toBe(p.floor.x0); expect(r!.x1).toBe(p.floor.x1); }
    expect(p.floor).toEqual({ x0: l2!.x0, x1: r2!.x1, z0: b1!.z0, z1: f2!.z1 });
    // No two rooms overlap, and together with the main office they cover the floor exactly.
    const all = [p.main as Box, ...p.rooms];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i]!, all[j]!)).toBe(false);
    expect(all.reduce((s, b) => s + area(b), 0)).toBeCloseTo(area(p.floor));
    scene.setDesign({});
  });

  it("seats agents inside rooms at the front and the back, clear of the lane of doorways, and walks them through it", () => {
    const scene = load();
    scene.setDesign({ rooms: [{ name: "Front", side: "front", agents: ["M2", "M3", "M4"] }, { name: "Back", side: "back", agents: ["M5", "M6"] }] });
    const seats = scene.layout(team()), p = scene.plan(), [front, back] = p.rooms as [PlanRoom, PlanRoom];
    for (const [room, ids] of [[front, ["claude#2", "codex#2", "claude#3"]], [back, ["codex#3", "claude#4"]]] as const) {
      for (const id of ids) {
        const s = seats[id]!, b = deskBox(s);
        expect(s.room).toBe(room.id);
        expect(within(room, b.x0, b.z0) && within(room, b.x1, b.z1)).toBe(true);
        // The lane in line with the brain stays free, so nobody walks through a desk.
        expect(Math.abs(s.x) - s.hw).toBeGreaterThan(0.8);
        const pts = scene.walkPath(s).pts;
        for (let i = 1; i < pts.length; i++) {
          const [a, c] = [pts[i - 1]!, pts[i]!];
          const edge = room === front ? room.z0 : room.z1;
          if ((a[1] - edge) * (c[1] - edge) < 0) {
            expect(Math.abs(a[0])).toBeLessThan(0.8);
            expect(c[0]).toBeCloseTo(a[0]);
          }
        }
        expect(within(p.main, pts[pts.length - 1]![0], pts[pts.length - 1]![1])).toBe(true);
      }
    }
    scene.setDesign({});
  });

  it("walks to the brain from a room on the left through its doorway", () => {
    const scene = load();
    scene.setDesign({ rooms: [{ name: "Left", side: "left", agents: ["M2"] }] });
    const seats = scene.layout(team()), p = scene.plan(), left = p.rooms[0]!, door = p.main.z0 + (p.main.z1 - p.main.z0) * 0.5;
    const pts = scene.walkPath(seats["claude#2"]!).pts;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1]!, pts[i]!];
      if ((a[0] - left.x1) * (b[0] - left.x1) < 0) {
        expect(a[1]).toBeGreaterThan(door);
        expect(a[1]).toBeLessThan(door + 1.6);
      }
    }
    expect(pts[pts.length - 1]![0]).toBeGreaterThan(p.main.x0);
    scene.setDesign({});
  });

  it("makes a room the size you picked, up to the limit, and sends agents who don't fit to the main office", () => {
    const scene = load();
    const names = Array.from({ length: 9 }, (_, i) => `M${i + 2}`);
    scene.setDesign({ rooms: [{ name: "Small", size: 6, agents: names }, { name: "Front", side: "front", size: 9 }, { name: "Huge", side: "left", size: 500 }] });
    const seats = scene.layout(team(9)), p = scene.plan(), [small, front, huge] = p.rooms as [PlanRoom, PlanRoom, PlanRoom];
    expect(small.x1 - small.x0).toBe(6);
    expect(front.z1 - front.z0).toBe(9);
    expect(huge.x1 - huge.x0).toBe(scene.sizes.max);
    expect(scene.sizes.max).toBe(20);
    const inSmall = Object.values(seats).filter((s) => s.room === small.id);
    expect(inSmall).toHaveLength(small.cap!);
    expect(small.over).toBe(names.length - small.cap!);
    for (const s of inSmall) { const b = deskBox(s); expect(b.x0).toBeGreaterThan(small.x0); expect(b.x1).toBeLessThan(small.x1); }
    // The rest work in the main office, each at a desk of its own.
    const rest = Object.entries(seats).filter(([, s]) => !s.room);
    expect(rest.length).toBe(Object.keys(team(9)).length - inSmall.length);
    for (const [, s] of rest) expect(within(p.main, s.x, s.dz - 2.5)).toBe(true);
    const spots = Object.values(seats).map((s) => `${s.x},${s.dz}`);
    expect(new Set(spots).size).toBe(spots.length);
    // A room that grows by itself holds everyone you put in it.
    scene.setDesign({ rooms: [{ name: "Grows", agents: names }] });
    const grown = scene.layout(team(9));
    expect(Object.values(grown).filter((s) => s.room).length).toBe(names.length);
    expect(scene.plan().rooms[0]!.over).toBe(0);
    scene.setDesign({});
  });

  it("sets out the break room's games clear of the lounge, the doorways and each other, and grows to fit them", () => {
    const scene = load();
    const all = scene.games.map((g) => g.id);
    expect(all).toEqual(expect.arrayContaining(["pickleball", "videogame", "chess"]));
    for (const side of ["right", "left", "front", "back"]) {
      scene.setDesign({ rooms: [{ name: "Fun", kind: "break", side, games: all }] });
      scene.layout(team());
      const p = scene.plan(), room = p.rooms[0]!, games = room.games!;
      expect(room.left).toEqual([]);
      expect(games.map((g) => g.g).sort()).toEqual(all.filter((g) => g !== "arcade").sort());
      const lounge = { x0: room.lounge!, x1: room.lounge! + 9.4, z0: room.z0, z1: room.z0 + 4.6 };
      for (const g of games) {
        expect(within(room, g.x0, g.z0) && within(room, g.x1, g.z1)).toBe(true);
        expect(overlap(g, lounge)).toBe(false);
        for (const h of games) if (h !== g) expect(overlap(g, h)).toBe(false);
        if (side === "front" || side === "back") expect(g.x1 <= -1.1 || g.x0 >= 1.1).toBe(true);
      }
    }
    // A size you picked keeps its size; a game with no room left is left out and named.
    scene.setDesign({ rooms: [{ name: "Fun", kind: "break", size: 10, games: ["pickleball", "chess", "videogame", "pingpong"] }] });
    scene.layout(team());
    const tight = scene.plan().rooms[0]!;
    expect(tight.x1 - tight.x0).toBe(10);
    expect(tight.left!.length).toBeGreaterThan(0);
    scene.setDesign({});
  });

  it("sends agents on break to play the games first, and keeps the arcade machines a break room always had", () => {
    const scene = load();
    const tired = team(3, { "claude#2": { state: "out", limit: { until: null, label: null } }, "codex#2": { state: "out", limit: { until: null, label: null } } });
    scene.setDesign({ rooms: [{ name: "Fun", kind: "break", games: ["chess"] }] });
    let seats = scene.layout(tired), room = scene.plan().rooms[0]!;
    const spots = scene.breakSpots(room);
    expect(spots[0]!.game).toBe("chess");
    expect(spots[1]!.game).toBe("chess");
    expect(seats["claude#2"]!.away).toMatchObject({ x: spots[0]!.x, z: spots[0]!.z });
    expect(spots.some((s) => s.game === "arcade")).toBe(false);
    // A break room saved before games came along still has its arcade machines.
    scene.setDesign({ rooms: [{ name: "Old", kind: "break" }] });
    seats = scene.layout(tired); room = scene.plan().rooms[0]!;
    expect(scene.breakSpots(room).filter((s) => s.game === "arcade")).toHaveLength(2);
    expect(scene.breakSpots(room).length).toBeGreaterThanOrEqual(8);
    scene.setDesign({});
  });

  it("keeps furniture in a front or back room with that room when the main office grows", () => {
    const scene = load();
    const rooms = [{ id: "r1", name: "Front", side: "front" }, { id: "r2", name: "Back", side: "back" }];
    const items = [{ k: "plant", x: 3, z: -3, in: "r1" }, { k: "plant", x: 3, z: -3, in: "r2" }];
    scene.setDesign({ room: "cozy", rooms, items });
    scene.layout(team());
    const before = scene.placed().map((i) => [i.x - scene.plan().rooms.find((r) => r.id === i.in)!.x0, i.z - scene.plan().rooms.find((r) => r.id === i.in)!.z0]);
    scene.setDesign({ room: "huge", rooms, items });
    scene.layout(team());
    const p = scene.plan();
    scene.placed().forEach((it, n) => {
      const room = p.rooms.find((r) => r.id === it.in)!;
      expect(within(room, it.x, it.z)).toBe(true);
      expect(it.x - room.x0).toBeCloseTo(before[n]![0]!);
      expect(it.z - room.z0).toBeCloseTo(before[n]![1]!);
    });
    scene.setDesign({});
  });

  it("finds a free spot in a room for a piece you add, off the desks, the games and the doorways", () => {
    const scene = load();
    scene.setDesign({ rooms: [{ name: "Build", agents: ["M2", "M3", "M4", "M5"] }, { name: "Fun", kind: "break", side: "front", games: ["chess", "videogame"] }] });
    const seats = scene.layout(team()), p = scene.plan(), [build, fun] = p.rooms as [PlanRoom, PlanRoom];
    for (const kind of ["plant", "flowers", "desk", "carpet", "tree"]) {
      for (const room of [build, fun]) {
        const spot = scene.freeSpot(kind, room.id)!;
        expect(spot).not.toBeNull();
        expect(within(room, spot[0], spot[1])).toBe(true);
        if (kind === "carpet") continue;
        const me = { x0: spot[0] - 0.3, x1: spot[0] + 0.3, z0: spot[1] - 0.3, z1: spot[1] + 0.3 };
        for (const s of Object.values(seats)) expect(overlap(me, deskBox(s))).toBe(false);
        for (const g of room.games ?? []) expect(overlap(me, g)).toBe(false);
      }
    }
    const main = scene.freeSpot("plant", null)!;
    expect(within(p.main, main[0], main[1])).toBe(true);
    expect(Math.hypot(main[0] - 0, main[1] - 0.9)).toBeGreaterThan(2);
    expect(scene.freeSpot("nope", null)).toBeNull();
    scene.setDesign({});
  });

  it("draws every side, every look and every game from every angle", () => {
    const scene = load();
    const model = { status: "running", holder: "claude", beats: 0, phases: [], agents: team(5, { "codex#3": { state: "out", limit: { until: null, label: null } } }) };
    const base = recorder();
    scene.setDesign({});
    scene.draw(base.ctx, 900, 600, { yaw: 0.62, pitch: 0.68, zoom: 1, panX: 0, panY: 0 }, model, 2, scene.newAnim(), true);
    const looks = scene.looks;
    scene.setDesign({
      main: { name: "HQ", about: "", look: { color: "lemon", floor: "wood", desk: "white" } },
      rooms: [
        { name: "L", side: "left", agents: ["M2"], look: { color: looks.colors[0]!.id, floor: "carpet", desk: "black" } },
        { name: "F", side: "front", agents: ["M3"], look: { floor: "tiles", desk: "oak" } },
        { name: "B", side: "back", look: { color: "rose", floor: "stone" } },
        { name: "Fun", kind: "break", games: scene.games.map((g) => g.id), look: { color: "peach" } },
      ],
      items: [{ k: "carpet", x: 3, z: -2, in: "r1" }, { k: "desk", x: 2, z: 0 }, { k: "flowers", x: 3, z: 1, in: "r3" }],
    });
    for (const yaw of [0, 0.62, 2.2, 3.9, 5.5]) {
      for (const pitch of [0.32, 0.9, 1.45]) {
        const { ctx, counts } = recorder();
        scene.draw(ctx, 900, 600, { yaw, pitch, zoom: 1, panX: 0, panY: 0 }, model, 3, scene.newAnim(), true);
        expect(counts.fill).toBeGreaterThan(base.counts.fill);
      }
    }
    scene.setDesign({});
  });

  it("asks which way the office grows when you add a room, and lets you size, decorate and fill each one", () => {
    expect(OFFICE_PAGE).toContain("Which way should the office grow?");
    for (const side of ["right", "left", "front", "back"]) expect(OFFICE_PAGE).toContain(`data-side="${side}"`);
    for (const id of ["dsAddPick", "dsAddSize", "dsAddCancel", "dsMainLook"]) expect(OFFICE_PAGE).toContain(`id="${id}"`);
    for (const f of ["side", "size", "game", "color"]) expect(OFFICE_PAGE).toContain(`data-f="${f}"`);
    expect(OFFICE_PAGE).toContain(`sel("floor"`);
    expect(OFFICE_PAGE).toContain(`sel("desk"`);
    expect(OFFICE_PAGE).toContain("Games in the break room");
    expect(OFFICE_PAGE).toContain("scene.addItem(");
    expect(OFFICE_PAGE).toContain("The biggest a room can be is ");
  });
});
