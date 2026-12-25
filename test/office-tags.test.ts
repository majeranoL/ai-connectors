import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";

type Tag = { id: string; x: number; y: number; w: number; h: number; sign?: boolean; walks?: boolean; talks?: boolean };
type Box = { x0: number; x1: number; y0: number; y1: number };
type Scene = {
  placeTags: (tags: Tag[], w: number, h: number, r: number) => Record<string, Box>;
  layout: (agents: object) => Record<string, { x: number; dz: number }>;
  setDesign: (d: object) => unknown;
  makeCam: (view: object, w: number, h: number) => object;
  project: (cam: object, p: [number, number, number]) => [number, number];
  DEF: { yaw: number; pitch: number; zoom: number };
  ANCHORS: Record<string, [number, number, number]>;
};

function load(): Scene {
  const root: { OfficeScene?: Scene } = {};
  new Function("window", OFFICE_SCENE)(root);
  return root.OfficeScene!;
}

const clash = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
/** How far the nearest edge of a tag is from the head it belongs to. */
const away = (b: Box, t: Tag) => Math.hypot(Math.max(b.x0 - t.x, 0, t.x - b.x1), Math.max(b.y0 - t.y, 0, t.y - b.y1));

/** The software team of six in a new project, at the size the office has inside the app, with each tag's real size there. */
function sixInTheApp(scene: Scene, yaw = scene.DEF.yaw): Tag[] {
  const names: [string, number][] = [["PM", 34], ["Frontend", 65], ["Backend", 64], ["Designer", 65], ["QA", 33], ["DevOps", 59]];
  const ids = ["claude", "claude#2", "claude#3", "claude#4", "claude#5", "claude#6"];
  scene.setDesign({ rooms: [{ name: "Break room", kind: "break" }] });
  const seats = scene.layout({ codex: { unused: true }, ...Object.fromEntries(ids.map((id, i) => [id, { name: names[i]![0], state: "waiting" }])) });
  const cam = scene.makeCam({ ...scene.DEF, yaw, panX: 0, panY: 0 }, 426, 503);
  const people = ids.map((id, i) => {
    const [x, y] = scene.project(cam, [seats[id]!.x, 2.3, scene.ANCHORS.claude![2] + seats[id]!.dz]);
    return { id: names[i]![0], x, y, w: names[i]![1], h: 20 };
  });
  const [ox, oy] = scene.project(cam, scene.ANCHORS.office!), [bx, by] = scene.project(cam, scene.ANCHORS.brain!);
  return [...people, { id: "office", x: ox, y: oy, w: 94, h: 23, sign: true }, { id: "brain", x: bx, y: by, w: 88, h: 38, sign: true }];
}

describe("name tags in the office", () => {
  it("keeps each of six tags by its own person at the app's size, whichever way the room is turned", () => {
    const scene = load();
    for (const yaw of [0, 0.9, 1.8, 2.7, 3.6, 4.5, 5.4].map((d) => scene.DEF.yaw + d)) {
      const tags = sixInTheApp(scene, yaw), boxes = scene.placeTags(tags, 426, 503, 4);
      for (const t of tags.filter((t) => !t.sign)) expect(away(boxes[t.id]!, t), `${t.id} at ${yaw}`).toBeLessThan(45);
      for (const a of tags) for (const b of tags) if (a.id < b.id) expect(clash(boxes[a.id]!, boxes[b.id]!), `${a.id} over ${b.id} at ${yaw}`).toBe(false);
    }
  });

  it("hangs a sign lower when there is no room above it, instead of under the next one", () => {
    const scene = load(), signs = [0, 1, 2].map((i) => ({ id: `s${i}`, x: 150 + i * 60, y: 40 + i * 12, w: 200, h: 44, sign: true }));
    const boxes = scene.placeTags(signs, 700, 400, 4);
    for (const a of signs) for (const b of signs) if (a.id < b.id) expect(clash(boxes[a.id]!, boxes[b.id]!), `${a.id} over ${b.id}`).toBe(false);
  });

  it("doesn't push the other tags around when someone walks past", () => {
    const scene = load(), tags = sixInTheApp(scene);
    const seated = (t: Tag[]) => { const b = scene.placeTags(t, 426, 503, 4); return tags.map((x) => b[x.id]); };
    const before = seated(tags), desk = tags[1]!;
    for (const dx of [-30, 0, 30]) {
      expect(seated([...tags, { id: "walker", x: desk.x + dx, y: desk.y + 6, w: 60, h: 20, walks: true }])).toEqual(before);
    }
  });
});
