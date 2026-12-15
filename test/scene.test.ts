import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";
import { OFFICE_PAGE } from "../src/office/page.js";

type Scene = {
  draw: (ctx: unknown, w: number, h: number, view: object, model: object, t: number, anim: object, motion: boolean) => unknown;
  newAnim: () => { holder: string | null; parts: unknown[] };
  DEF: { yaw: number; pitch: number };
};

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

  it("is inlined in the office page", () => {
    expect(OFFICE_PAGE).toContain("window.OfficeScene.mount");
    expect(OFFICE_PAGE).toContain("root.OfficeScene =");
    expect(OFFICE_PAGE).not.toContain("${");
  });
});
