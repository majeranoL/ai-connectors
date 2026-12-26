import { describe, expect, it } from "vitest";
import { OFFICE_PAGE } from "../src/office/page.js";

type Json = Record<string, any>;
const SCRIPT = [...OFFICE_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;

/** The office page's own script on a bare stand-in for the browser and the 3D scene, with buttons and keys that work. */
async function office() {
  const els = new Map<string, Json>(), said: Json[] = [], heard: Array<(e: Json) => void> = [], keys: Array<(e: Json) => void> = [];
  const make = (): Json => {
    const names = new Set<string>(), on: Record<string, Array<(e: Json) => void>> = {};
    return {
      innerHTML: "", textContent: "", value: "", className: "", title: "", hidden: false, disabled: false, style: { setProperty() {} }, dataset: {}, content: { cloneNode: () => ({}) }, clientWidth: 1326, clientHeight: 760, offsetWidth: 270, offsetHeight: 150, on,
      classList: { add: (n: string) => names.add(n), remove: (n: string) => names.delete(n), contains: (n: string) => names.has(n), toggle: (n: string, v?: boolean) => { const yes = v ?? !names.has(n); if (yes) names.add(n); else names.delete(n); return yes; } },
      addEventListener: (type: string, f: (e: Json) => void) => (on[type] ??= []).push(f), setAttribute() {}, getAttribute: () => null, appendChild() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [], focus() {}, closest: () => null,
    };
  };
  const $ = (id: string) => { if (!els.has(id)) els.set(id, make()); return els.get(id)!; };
  $("dsNeed").hidden = true; $("design").hidden = true; $("dsBar").hidden = true;
  const document: Json = { getElementById: $, querySelector: () => null, querySelectorAll: () => [], addEventListener: (t: string, f: (e: Json) => void) => t === "keydown" && keys.push(f), createElement: make, title: "", hidden: false, activeElement: null, documentElement: make(), body: make() };
  let design: Json = { rooms: [], items: [], desks: {}, main: { name: "", about: "" }, theme: "classic", room: "auto", classic: true };
  /** Something in hand (a picked room or a drawn one) that the first Escape lets go of. */
  const hand = { full: false };
  const scene = new Proxy({ design: () => design, setDesign: (d: Json) => (design = d), plan: () => ({ main: { x0: -6, x1: 6, z0: -5, z1: 5 }, rooms: [] }), drop: () => { const had = hand.full; hand.full = false; return had; } } as Json, { get: (t, k: string) => t[k] ?? (() => undefined) });
  const window: Json = { innerWidth: 1326, innerHeight: 816, addEventListener: (type: string, f: (e: Json) => void) => void (type === "message" && heard.push(f)), matchMedia: () => ({ matches: false, addEventListener() {} }) };
  window.parent = { postMessage: (m: Json) => said.push(m) };
  window.OfficeScene = { mount: () => scene, followOffices: (d: Json) => d, limitOf: () => null, layout: () => ({}), kinds: [], themes: [{ id: "classic", name: "Warm wood", swatch: ["#a86b4f", "#9a9a98", "#6b5550"], top: "#d9a066" }], styles: [], rooms: [], games: [], sides: [], looks: { colors: [], floors: [], desks: [] }, sizes: { min: 6, max: 20 }, maxRooms: 8, plan: () => ({ rooms: [] }) };
  const answers: Json = { "api/runs": [], "api/team": { team: null, agents: { claude: {}, codex: {} }, only: null, company: { offices: [], members: [] } }, "api/offices": { offices: [], members: [] } };
  const fetch = async (path: string) => ({ ok: path in answers, json: async () => structuredClone(answers[path]) });
  new Function("window", "document", "localStorage", "location", "history", "fetch", "setInterval", "setTimeout", "clearInterval", "clearTimeout", SCRIPT)(
    window, document, { getItem: () => null, setItem() {} }, { search: "", origin: "app" }, { replaceState() {} }, fetch, () => 0, () => 0, () => {}, () => {},
  );
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
  const has = (n: string) => document.body.classList.contains(n) as boolean;
  return {
    $, said, hand,
    press: (id: string) => $(id).on.click.forEach((f: (e: Json) => void) => f({ target: $(id), preventDefault() {} })),
    escape: () => keys.forEach((f) => f({ key: "Escape", target: { tagName: "CANVAS" }, preventDefault() {} })),
    tell: (data: Json) => heard.forEach((f) => f({ origin: "app", data })),
    /** What fills the window now. */
    shows: () => (!has("wide") ? (has("big") ? "full screen" : "usual") : has("drawing") ? "drawing" : "design"),
  };
}

describe("designing over the whole window", () => {
  it("opens from Design and gives the window back on Done", async () => {
    const o = await office();
    o.press("designOpen");
    expect(o.shows()).toBe("design");
    expect(o.said.at(-1)).toMatchObject({ type: "ai-connectors:office-big", on: true });
    o.press("dsDone");
    expect(o.shows()).toBe("usual");
    expect(o.said.at(-1)).toMatchObject({ type: "ai-connectors:office-big", on: false });
  });

  it("goes back to full screen when it was opened from there", async () => {
    const o = await office();
    o.press("expand"); o.press("designOpen"); o.press("dsDone");
    expect(o.shows()).toBe("full screen");
  });

  it("draws a new office over the whole window, and goes back to where you started", async () => {
    const o = await office();
    o.press("addRoomBtn");
    expect(o.shows()).toBe("drawing");
    o.press("dsStop");
    expect(o.shows()).toBe("usual");
    o.press("designOpen"); o.press("dsAddOne");
    expect(o.shows()).toBe("drawing");
    o.press("dsStop");
    expect(o.shows()).toBe("design");
  });

  it("lets go of what you have in hand on the first Escape, and closes on the next", async () => {
    const o = await office();
    for (const [open, shown] of [["designOpen", "design"], ["addRoomBtn", "drawing"]] as const) {
      o.press(open); o.hand.full = true;
      o.escape();
      expect(o.shows()).toBe(shown);
      o.escape();
      expect(o.shows()).toBe("usual");
    }
  });

  it("closes the Office menu first on Escape, and keeps it open while you turn the office", async () => {
    const o = await office();
    o.press("expand");
    o.$("viewmenu").open = true;
    const press = (inMenu: boolean) => o.$("viewmenu").on.click.forEach((f: (e: Json) => void) => f({ target: { closest: (q: string) => (q === ".menu > button" ? inMenu : true) } }));
    press(false);
    expect(o.$("viewmenu").open).toBe(true);
    o.escape();
    expect([o.$("viewmenu").open, o.shows()]).toEqual([false, "full screen"]);
    o.$("viewmenu").open = true; press(true);
    expect(o.$("viewmenu").open).toBe(false);
  });

  it("closes when the app takes its window back", async () => {
    const o = await office();
    o.press("designOpen"); o.press("dsAddOne");
    o.tell({ type: "ai-connectors:office-big", on: false, from: "app" });
    expect(o.shows()).toBe("usual");
  });

  it("says what needs you, and Show closes Design and asks the app for it", async () => {
    const o = await office();
    o.press("designOpen");
    o.tell({ type: "ai-connectors:needs", text: "T-4 needs your approval" });
    expect([o.$("dsNeed").hidden, o.$("dsNeedText").textContent]).toEqual([false, "T-4 needs your approval"]);
    o.press("dsNeedShow");
    expect(o.shows()).toBe("usual");
    expect(o.said.at(-1)).toEqual({ type: "ai-connectors:show-need" });
    o.tell({ type: "ai-connectors:needs", text: "" });
    expect(o.$("dsNeed").hidden).toBe(true);
  });
});
