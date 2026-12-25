import { describe, expect, it } from "vitest";
import { OFFICE_SCENE } from "../src/office/scene.js";

type Json = Record<string, any>;
const W = 800, H = 600;

/** The office mounted on a bare stand-in for the browser: real pointer, wheel and key handlers, no pictures. Glides are off, so a move is done at once. */
function office(rooms: Json[] = []) {
  const frames: Array<(t: number) => void> = [], saved: Json[] = [], drafts: Array<[Json | null, boolean, boolean | undefined]> = [], picked: Array<string | null> = [], els: Json[] = [];
  const doc: Json = { hidden: false };
  const make = (): Json => {
    const names = new Set<string>(), on: Record<string, Array<(e: Json) => void>> = {};
    const el: Json = {
      style: {}, hidden: false, innerHTML: "", ownerDocument: doc, offsetWidth: 60, offsetHeight: 16, on,
      classList: { add: (n: string) => names.add(n), remove: (n: string) => names.delete(n), contains: (n: string) => names.has(n) || String(el.className).split(" ").includes(n), toggle: (n: string, v?: boolean) => ((v ?? !names.has(n)) ? names.add(n) : names.delete(n)) },
      addEventListener: (type: string, f: (e: Json) => void) => (on[type] ??= []).push(f), setAttribute() {}, getAttribute: () => null, appendChild() {}, remove() {}, contains: () => false,
      querySelector: () => null, querySelectorAll: () => [], getContext: () => null, setPointerCapture() {}, className: "",
      getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }), getClientRects: () => [1],
    };
    els.push(el);
    return el;
  };
  doc.createElement = make;
  doc.defaultView = { devicePixelRatio: 1, matchMedia: () => ({ matches: true }), addEventListener() {}, requestAnimationFrame: (f: (t: number) => void) => void frames.push(f) };
  const root: { OfficeScene?: Json } = {};
  new Function("window", OFFICE_SCENE)(root);
  const lib = root.OfficeScene!, host = make();
  const scene = lib.mount(host, { design: { main: { name: "Head office", size: [12, 10] }, rooms }, onDesign: (d: Json) => saved.push(d), onDraft: (spot: Json | null, small: boolean, stop?: boolean) => drafts.push([spot, small, stop]), onRoom: (id: string | null) => picked.push(id) });
  scene.update({ agents: {}, phases: [] });
  const canvas = els.find((e) => e.className === "room")!;
  let now = 0;
  const send = (type: string, e: Json, el = canvas) => (el.on[type] ?? []).forEach((f: (e: Json) => void) => f({ type, target: canvas, button: 0, shiftKey: false, pointerId: 1, preventDefault() {}, ...e }));
  const api = {
    scene, lib, saved, drafts, picked,
    /** Where the sign of the main office stands on the screen now. */
    sign: () => { now += 1000; frames.splice(0).forEach((f) => f(now)); const m = /translate\(([-\d.]+)px,([-\d.]+)px\)/.exec(els.find((e) => String(e.innerHTML).includes("Head office"))!.style.transform)!; return [Number(m[1]), Number(m[2])]; },
    drag: (a: number[], b: number[], more: Json = {}) => {
      send("pointerdown", { clientX: a[0], clientY: a[1], ...more });
      for (let i = 1; i <= 8; i++) send("pointermove", { clientX: a[0]! + ((b[0]! - a[0]!) * i) / 8, clientY: a[1]! + ((b[1]! - a[1]!) * i) / 8, ...more });
      send("pointerup", { clientX: b[0], clientY: b[1], ...more });
    },
    click: (a: number[]) => api.drag(a, a),
    key: (key: string, shiftKey = false) => send("keydown", { key, shiftKey }),
    wheel: (at: number[], deltaY: number) => send("wheel", { clientX: at[0], clientY: at[1], deltaY }, host),
    /** The screen point of a spot on the floor, seen from above, with this much floor in the picture. */
    spot: (x: number, z: number, fit: Json) => lib.project(lib.makeCam({ yaw: 0, pitch: 1.18, zoom: 1, panX: 0, panY: 0, fit }, W, H), [x, 0, z]).slice(0, 2) as number[],
  };
  return api;
}
const near = (a: number[], b: number[], by = 1.5) => Math.abs(a[0]! - b[0]!) <= by && Math.abs(a[1]! - b[1]!) <= by;
const ROOM = { id: "r1", name: "Sales", kind: "work", box: [6, -5, 14, 2] };

describe("looking around the office", () => {
  it("moves with a drag, by as much as the pointer", () => {
    const o = office(), a = o.sign();
    o.drag([400, 300], [450, 280]);
    expect(near(o.sign(), [a[0]! + 50, a[1]! - 20])).toBe(true);
  });

  it("turns with the right button or Shift, and shows everything again on a press", () => {
    const o = office(), a = o.sign();
    for (const how of [{ button: 2 }, { shiftKey: true }]) {
      o.drag([400, 300], [500, 300], how);
      expect(near(o.sign(), a, 5)).toBe(false);
      o.scene.reset();
      expect(near(o.sign(), a)).toBe(true);
    }
  });

  it("keeps what is under the pointer in place while it zooms", () => {
    const o = office(), a = o.sign(), foot = [a[0]! + 30, a[1]! + 16];
    o.wheel(foot, -200);
    const b = o.sign();
    expect(near([b[0]! + 30, b[1]! + 16], foot, 12)).toBe(true);
    o.wheel([W, H], -200);
    expect(near(o.sign(), b, 12)).toBe(false);
  });

  it("can't be dragged out of sight", () => {
    const o = office();
    for (const far of [[9000, 0], [-9000, 0], [0, 9000], [0, -9000]]) {
      o.drag([400, 300], [400 + far[0]!, 300 + far[1]!]);
      const [x, y] = o.sign();
      expect(x! > -W && x! < W * 2 && y! > -H && y! < H * 2).toBe(true);
    }
  });

  it("moves with the arrow keys and turns with Shift and an arrow", () => {
    const o = office(), a = o.sign();
    o.key("ArrowRight");
    expect(near(o.sign(), [a[0]! - 40, a[1]!])).toBe(true);
    o.key("ArrowLeft"); o.key("ArrowLeft", true);
    expect(near(o.sign(), a, 3)).toBe(false);
  });
});

describe("shaping the office with the mouse", () => {
  const YARD = { x0: -8, x1: 15, z0: -7, z1: 14 };

  it("draws a new office on the floor and keeps it only when told to", () => {
    const o = office();
    o.scene.draw(true);
    o.drag(o.spot(6.2, -4.8, YARD), o.spot(14.1, 2.1, YARD));
    const [spot, small] = o.drafts.at(-1)!;
    expect(spot && small === false).toBe(true);
    expect(o.scene.plan().rooms).toHaveLength(0);
    const id = o.scene.keepDraft();
    expect(o.scene.design().rooms.find((r: Json) => r.id === id).box).toEqual([6, -5, 14, 2]);
  });

  it("says when a drawing is too small, and leaves the office alone when you stop", () => {
    const o = office(), was = JSON.stringify(o.scene.design());
    o.scene.draw(true);
    o.drag(o.spot(8, 6, YARD), o.spot(10, 8, YARD));
    expect(o.drafts.at(-1)![0]).toBeNull();
    o.key("Escape");
    expect(o.drafts.at(-1)![2]).toBe(true);
    o.scene.draw(false);
    expect(JSON.stringify(o.scene.design())).toBe(was);
  });

  it("never draws past the strip around the office", () => {
    const o = office();
    o.scene.draw(true);
    o.drag(o.spot(6.2, -4.8, YARD), [5000, 5000]);
    o.scene.keepDraft();
    const [x0, z0, x1, z1] = o.scene.design().rooms[0].box;
    expect(x0 === 6 && z0 === -5 && x1 <= 15 && z1 <= 14).toBe(true);
  });

  it("picks a room with a click, then stretches it by an edge and moves it by its floor", () => {
    const FLOOR = { x0: -6, x1: 14, z0: -5, z1: 5 };
    const o = office([ROOM]);
    o.scene.setDesignMode(true, 0);
    o.click(o.spot(10, 0, FLOOR));
    expect(o.picked.at(-1)).toBe("r1");
    o.drag(o.spot(14, -1.5, FLOOR), o.spot(12, -1.5, FLOOR));
    expect(o.saved.at(-1)!.rooms[0].box).toEqual([6, -5, 12, 2]);
    o.drag(o.spot(9, 0, FLOOR), o.spot(9, 3, FLOOR));
    expect(o.saved.at(-1)!.rooms[0].box).toEqual([6, -2, 12, 5]);
  });

  it("moves the view, not a room, when no room is picked", () => {
    const o = office([ROOM]);
    o.scene.setDesignMode(true, 0);
    const a = o.sign();
    o.drag([500, 300], [540, 310]);
    expect(near(o.sign(), [a[0]! + 40, a[1]! + 10], 3)).toBe(true);
    expect(o.saved).toHaveLength(0);
  });
});
