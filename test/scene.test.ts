import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { OFFICE_PAGE } from "../src/office/page.js";

type Scene = {
  draw: (ctx: unknown, w: number, h: number, view: object, model: object, t: number, anim: object, motion: boolean, ui?: object) => unknown;
  newAnim: () => { holder: string | null; parts: unknown[] };
  DEF: { yaw: number; pitch: number };
  setDesign: (d: unknown) => Design;
  cleanDesign: (d: unknown) => Design;
  kinds: { id: string; name: string }[];
  themes: { id: string; name: string; swatch: string[] }[];
  layout: (agents: object) => Record<string, { x: number; dz: number; moved?: boolean }>;
};
type Design = { theme: string; classic: boolean; items: { k: string; x: number; z: number; r: number }[]; desks: Record<string, [number, number]> };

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
    expect(scene.themes.map((t) => t.id)).toEqual(["classic", "night", "mint", "sakura", "ocean"]);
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
    expect(scene.cleanDesign(null)).toEqual({ theme: "classic", classic: true, items: [], desks: {} });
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
    for (const id of ["designOpen", "expand", "dsThemes", "dsKinds", "dsTurn", "dsRemove", "dsClassic", "dsReset"]) expect(OFFICE_PAGE).toContain(`id="${id}"`);
  });
});
