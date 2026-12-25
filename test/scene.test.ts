import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { OFFICE_PAGE } from "../src/office/page.js";

type Scene = {
  draw: (ctx: unknown, w: number, h: number, view: object, model: object, t: number, anim: object, motion: boolean, ui?: object) => unknown;
  newAnim: () => { holder: string | null; parts: unknown[] };
  DEF: { yaw: number; pitch: number };
  setDesign: (d: unknown) => Design;
  cleanDesign: (d: unknown) => Design;
  kinds: { id: string; name: string; group: string }[];
  themes: { id: string; name: string; swatch: string[] }[];
  layout: (agents: object) => Record<string, { a: string; x: number; dz: number; hw: number; moved?: boolean }>;
  rooms: { id: string; name: string; w: number; d: number; desks: number }[];
  room: () => string;
  extraSpots: (k: string) => [number, number, number][];
};
type Design = { theme: string; classic: boolean; room: string; items: { k: string; x: number; z: number; r: number }[]; desks: Record<string, [number, number]> };

function load(): Scene {
  const root: { OfficeScene?: Scene } = {};
  new Function("window", OFFICE_SCENE)(root);
  return root.OfficeScene!;
}

// A stand-in for a canvas that only counts what would be painted.
function recorder() {
  const counts = { fill: 0, stroke: 0 };
  const ctx = {
    fillStyle: "", strokeStyle: "", lineWidth: 1, lineJoin: "round", globalAlpha: 1,
    save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {},
    fill() { counts.fill++; }, stroke() { counts.stroke++; },
    createRadialGradient() { return { addColorStop() {} }; },
  };
  return { ctx, counts };
}

const model = {
  status: "running", holder: "codex", beats: 1, lastBy: "claude", phaseTitle: "Build",
  phases: [{ name: "plan", state: "past" }, { name: "build", state: "now" }],
  agents: { claude: { state: "waiting", percent: 62, level: "ok" }, codex: { state: "working", percent: 91, level: "warn" } },
};

describe("office scene", () => {
  it("draws the room from every side without errors", () => {
    const scene = load();
    for (const yaw of [0, 0.62, 1.6, 3.1, 4.7]) {
      for (const pitch of [0.32, 0.68, 1.45]) {
        const { ctx, counts } = recorder();
        scene.draw(ctx, 900, 600, { yaw, pitch, zoom: 1, panX: 0, panY: 0 }, model, 3, scene.newAnim(), true);
        expect(counts.fill).toBeGreaterThan(400);
      }
    }
  });

  it("moves the baton and sends work to the brain when a step finishes", () => {
    const scene = load();
    const anim = scene.newAnim();
    const view = { yaw: scene.DEF.yaw, pitch: scene.DEF.pitch, zoom: 1, panX: 0, panY: 0 };
    scene.draw(recorder().ctx, 900, 600, view, { ...model, holder: "claude", beats: 1 }, 1, anim, true);
    expect(anim.holder).toBe("claude");
    scene.draw(recorder().ctx, 900, 600, view, { ...model, holder: "codex", beats: 2 }, 2, anim, true);
    expect(anim.holder).toBe("codex");
    expect(anim.parts).toHaveLength(1);
  });

  it("adds a desk for each helper and sends a helper's work to the brain", () => {
    const scene = load();
    const view = { yaw: scene.DEF.yaw, pitch: scene.DEF.pitch, zoom: 1, panX: 0, panY: 0 };
    const plain = recorder();
    scene.draw(plain.ctx, 900, 600, view, model, 3, scene.newAnim(), false);
    const helpers = {
      ...model.agents,
      "claude#2": { state: "working", percent: 62, level: "ok" },
      "codex#2": { state: "waiting", percent: 91, level: "warn" },
      "codex#3": { state: "out", percent: 100, level: "high" },
    };
    const busy = recorder();
    scene.draw(busy.ctx, 900, 600, view, { ...model, agents: helpers }, 3, scene.newAnim(), false);
    expect(busy.counts.fill).toBeGreaterThan(plain.counts.fill + 150);

    const anim = scene.newAnim();
    scene.draw(recorder().ctx, 900, 600, view, { ...model, agents: helpers, beats: 1 }, 1, anim, true);
    scene.draw(recorder().ctx, 900, 600, view, { ...model, agents: helpers, beats: 2, lastBy: "claude#2" }, 2, anim, true);
    expect(anim.parts).toHaveLength(1);
  });

  it("draws every theme and every piece of furniture, turned every way", () => {
    const scene = load();
    expect(scene.themes.map((t) => t.id)).toEqual(["classic", "night", "mint", "sakura", "ocean", "paper", "forest", "desert", "plum", "steel"]);
    expect(scene.kinds.length).toBeGreaterThanOrEqual(10);
    for (const t of scene.themes) {
      const items = scene.kinds.flatMap((k, i) => [0, 1, 2, 3].map((r) => ({ k: k.id, x: -4 + (i % 8), z: -3 + r, r })));
      for (const classic of [true, false]) {
        const d = scene.setDesign({ theme: t.id, classic, items, desks: { claude: [-2, 1] } });
        expect(d.theme).toBe(t.id);
        const { ctx, counts } = recorder();
        scene.draw(ctx, 900, 600, { yaw: 0.62, pitch: 0.68, zoom: 1, panX: 0, panY: 0 }, model, 2, scene.newAnim(), true, { sel: { type: "item", i: 0 } });
        expect(counts.fill).toBeGreaterThan(300);
      }
    }
    scene.setDesign({});
  });

  it("keeps a saved design to what the office can draw", () => {
    const scene = load();
    const d = scene.cleanDesign({
      theme: "disco", classic: false,
      items: [{ k: "plant", x: 999, z: -999, r: 7 }, { k: "rocket", x: 0, z: 0 }, { k: "sofa", x: "x", z: 1 }, null],
      desks: { claude: [99, 99], "codex#2": [0, 2], evil: [0, 0], "claude#3": "no" },
    });
    expect(d.theme).toBe("classic");
    expect(d.classic).toBe(false);
    expect(d.items).toHaveLength(1);
    expect(d.items[0]!.k).toBe("plant");
    expect(d.items[0]!.r).toBe(3);
    expect(Math.abs(d.items[0]!.x)).toBeLessThan(20);
    expect(Object.keys(d.desks).sort()).toEqual(["claude", "codex#2"]);
    expect(scene.cleanDesign(null)).toEqual({ theme: "classic", classic: true, room: "auto", items: [], desks: {}, rooms: [], main: { name: "", about: "" } });
  });

  it("moves a desk to the spot you dragged it to", () => {
    const scene = load();
    const agents = { claude: { state: "waiting" }, codex: { state: "working" } };
    const before = scene.layout(agents).claude!;
    scene.setDesign({ desks: { claude: [-2, 1] } });
    const after = scene.layout(agents).claude!;
    expect(after).toMatchObject({ x: -2, dz: 1, moved: true });
    expect(after.x).not.toBe(before.x);
    scene.setDesign({});
    expect(scene.layout(agents).claude!.moved).toBeFalsy();
  });

  it("is inlined in the office page", () => {
    expect(OFFICE_PAGE).toContain("window.OfficeScene.mount");
    expect(OFFICE_PAGE).toContain("root.OfficeScene =");
    expect(OFFICE_PAGE).not.toContain("${");
    for (const id of ["designOpen", "expand", "dsThemes", "dsRooms", "dsCorners", "dsKinds", "dsTurn", "dsRemove", "dsClassic", "dsReset"]) expect(OFFICE_PAGE).toContain(`id="${id}"`);
  });

  describe("a room that grows", () => {
    const team = (n: number) => {
      const agents: Record<string, object> = { claude: { state: "waiting" }, codex: { state: "waiting" } };
      for (let i = 0; i < n; i++) agents[`${i % 2 ? "codex" : "claude"}#${Math.floor(i / 2) + 2}`] = { state: "waiting" };
      return agents;
    };
    // Desk and chair footprint: x within hw, z from the chair's back to the desk's front.
    const box = (s: { x: number; dz: number; hw: number }) => ({ x0: s.x - s.hw, x1: s.x + s.hw, z0: -3.9 + s.dz, z1: -2.1 + s.dz });
    const overlap = (p: ReturnType<typeof box>, q: ReturnType<typeof box>) => p.x0 < q.x1 && q.x0 < p.x1 && p.z0 < q.z1 && q.z0 < p.z1;

    it("offers bigger rooms with more desks each", () => {
      const scene = load();
      expect(scene.rooms.map((r) => r.id)).toEqual(["cozy", "roomy", "big", "huge"]);
      expect(scene.rooms[0]!.desks).toBe(12);
      for (let i = 1; i < scene.rooms.length; i++) expect(scene.rooms[i]!.desks).toBeGreaterThan(scene.rooms[i - 1]!.desks);
      expect(scene.rooms[scene.rooms.length - 1]!.desks).toBeGreaterThanOrEqual(60);
    });

    it("keeps every extra desk inside its room, clear of the old room and of each other", () => {
      const scene = load();
      for (const r of scene.rooms) {
        const x1 = -6 + r.w, z1 = -5 + r.d, spots = scene.extraSpots(r.id).map(([x, dz, hw]) => box({ x, dz, hw }));
        if (r.id === "cozy") expect(spots).toHaveLength(0);
        for (const [i, b] of spots.entries()) {
          expect(b.x0).toBeGreaterThan(-6 + 0.3);
          expect(b.x1).toBeLessThan(x1 - 1);
          expect(b.z0).toBeGreaterThan(-5 + 0.3);
          expect(b.z1).toBeLessThan(z1 - 1.2);
          expect(b.x0 > 6 || b.z0 > 5).toBe(true);
          for (const o of spots.slice(i + 1)) expect(overlap(b, o)).toBe(false);
        }
      }
    });

    it("grows by itself to seat a big team, and gives everyone their own desk", () => {
      const scene = load();
      scene.setDesign({});
      scene.layout(team(2));
      expect(scene.room()).toBe("cozy");
      // Past four people the room grows before anyone has to squeeze in at a narrow desk.
      const six = Object.values(scene.layout(team(4)));
      expect(scene.room()).toBe("roomy");
      for (const s of six) expect(s.hw).toBeGreaterThanOrEqual(0.8);
      for (const n of [10, 11, 25, 50]) {
        const seats = scene.layout(team(n));
        expect(Object.keys(seats)).toHaveLength(n + 2);
        const boxes = Object.values(seats).map(box);
        boxes.forEach((b, i) => boxes.slice(i + 1).forEach((o) => expect(overlap(b, o)).toBe(false)));
      }
      expect(scene.room()).toBe("huge");
      scene.layout(team(2));
      expect(scene.room()).toBe("cozy");
    });

    it("spreads a team on one AI over the whole room, not just that AI's side", () => {
      const scene = load();
      scene.setDesign({});
      const agents: Record<string, object> = { codex: { state: "waiting", unused: true } };
      for (let n = 1; n <= 6; n++) agents[n > 1 ? "claude#" + n : "claude"] = { state: "waiting" };
      const seats = Object.values(scene.layout(agents as never));
      expect(seats).toHaveLength(6);
      expect(seats.filter((s) => s.x < 0)).toHaveLength(3);
      for (const s of seats) expect(s.hw).toBe(1);
      const boxes = seats.map(box);
      boxes.forEach((b, i) => boxes.slice(i + 1).forEach((o) => expect(overlap(b, o)).toBe(false)));
    });

    it("keeps the size you pick, and won't shrink past furniture you put in the new space", () => {
      const scene = load();
      scene.setDesign({ room: "big" });
      scene.layout(team(0));
      expect(scene.room()).toBe("big");
      scene.setDesign({ room: "auto", items: [{ k: "coffee", x: 11, z: 2, r: 0 }] });
      scene.layout(team(0));
      expect(scene.room()).toBe("big");
      const d = scene.cleanDesign({ room: "roomy", items: [{ k: "plant", x: 40, z: 40 }] });
      expect(d.items[0]!.x).toBeLessThanOrEqual(10 - 0.35);
      expect(d.items[0]!.z).toBeLessThanOrEqual(9 - 0.35);
      expect(scene.cleanDesign({ room: "palace" }).room).toBe("auto");
      scene.setDesign({});
    });

    it("draws a big room with every corner from every side", () => {
      const scene = load();
      const items = scene.kinds.filter((k) => k.group === "room").map((k, i) => ({ k: k.id, x: 8 + (i % 3) * 3, z: -2 + Math.floor(i / 3) * 4, r: i % 4 }));
      scene.setDesign({ room: "huge", items });
      for (const yaw of [0, 1.6, 3.1, 4.7]) {
        const { ctx, counts } = recorder();
        scene.draw(ctx, 900, 600, { yaw, pitch: 0.68, zoom: 1, panX: 0, panY: 0 }, { ...model, agents: team(30) }, 2, scene.newAnim(), true);
        expect(counts.fill).toBeGreaterThan(1500);
      }
      scene.setDesign({});
    });
  });

  it("offers rooms and corners like a restroom, a pantry and a coffee corner", () => {
    const scene = load();
    const corners = scene.kinds.filter((k) => k.group === "room").map((k) => k.id);
    for (const id of ["restroom", "pantry", "coffee", "vending", "meeting", "partition"]) expect(corners).toContain(id);
    expect(scene.kinds.filter((k) => k.group === "furniture").length).toBeGreaterThanOrEqual(10);
  });

  it("leaves out the desk of an AI the project doesn't use, down to just the brain", () => {
    const scene = load();
    scene.setDesign({});
    const view = { yaw: scene.DEF.yaw, pitch: scene.DEF.pitch, zoom: 1, panX: 0, panY: 0 };
    const solo = scene.layout({ claude: { state: "waiting" }, codex: { state: "waiting", unused: true } });
    expect(Object.keys(solo)).toEqual(["claude"]);
    const none = { claude: { state: "waiting", unused: true }, codex: { state: "waiting", unused: true } };
    expect(scene.layout(none)).toEqual({});
    const empty = recorder(), full = recorder();
    scene.draw(empty.ctx, 900, 600, view, { ...model, holder: null, agents: none }, 1, scene.newAnim(), false);
    scene.draw(full.ctx, 900, 600, view, model, 1, scene.newAnim(), false);
    expect(empty.counts.fill).toBeGreaterThan(300);
    expect(empty.counts.fill).toBeLessThan(full.counts.fill);
    // A free main desk goes to someone else on the team before any new desk does.
    const seats = scene.layout({ claude: { state: "waiting" }, codex: { state: "waiting", unused: true }, "claude#2": { state: "waiting" }, "claude#3": { state: "waiting" }, "claude#4": { state: "waiting" }, "claude#5": { state: "waiting" }, "claude#6": { state: "waiting" }, "claude#7": { state: "waiting" } });
    expect(Object.values(seats).some((s) => s.x === 3.3 && s.dz === 0)).toBe(true);
  });

  it("sends an idle agent on a break to the coffee corner, and back to work when work comes", () => {
    const scene = load();
    scene.setDesign({ items: [{ k: "coffee", x: 4, z: 3, r: 0 }] });
    const view = { yaw: scene.DEF.yaw, pitch: scene.DEF.pitch, zoom: 1, panX: 0, panY: 0 };
    const idle = { ...model, holder: "codex", agents: { claude: { state: "waiting" }, codex: { state: "working" } } };
    const anim = scene.newAnim() as ReturnType<Scene["newAnim"]> & { walks: { seat: string; brk?: boolean; to?: string }[] };
    scene.draw(recorder().ctx, 900, 600, view, idle, 0, anim, true);
    scene.draw(recorder().ctx, 900, 600, view, idle, 5, anim, true);
    expect(anim.walks).toEqual([expect.objectContaining({ seat: "claude", brk: true, to: "coffee" })]);
    scene.draw(recorder().ctx, 900, 600, view, { ...idle, agents: { claude: { state: "working" }, codex: { state: "working" } } }, 6, anim, true);
    expect(anim.walks).toHaveLength(0);
    // With no corner to visit, or with motion turned off, nobody gets up.
    scene.setDesign({});
    const still = scene.newAnim() as typeof anim;
    scene.draw(recorder().ctx, 900, 600, view, idle, 0, still, true);
    scene.draw(recorder().ctx, 900, 600, view, idle, 30, still, true);
    expect(still.walks).toHaveLength(0);
  });
});
