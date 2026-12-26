import { describe, expect, it } from "vitest";
import { OFFICE_PAGE as PAGE_FOR_STATS } from "../src/office/page.js";

describe("office run stats", () => {
  it("shows run stats as one line", () => {
    const html = PAGE_FOR_STATS.slice(0, PAGE_FOR_STATS.indexOf("<script"));
    expect(html).not.toContain('class="stats"');
    const start = html.indexOf('<p class="statline">');
    expect(start).toBeGreaterThan(-1);
    const line = html.slice(start, html.indexOf("</p>", start));
    for (const id of ["steps", "plan-box", "plan-used", "plan-what", "cost-box", "api-cost", "cost-what"]) {
      expect(html.split(`id="${id}"`).length - 1).toBe(1);
      expect(line).toContain(`id="${id}"`);
    }
  });
});
import { OFFICE_PAGE } from "../src/office/page.js";

function lastScript(): string {
  const all = [...OFFICE_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  return all[all.length - 1]![1]!;
}

describe("office toolbar", () => {
  it("keeps adding, designing and turning in the Office menu, beside Full screen", () => {
    const start = OFFICE_PAGE.indexOf('class="controls"');
    const end = OFFICE_PAGE.indexOf('id="expand"');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const bar = OFFICE_PAGE.slice(start, end);
    const menu = bar.slice(bar.indexOf('id="menuitems"'), bar.indexOf("</details>"));
    for (const id of ["addRoomBtn", "addWorkerBtn", "designOpen", "replayOpen", "compact", "turnLeft", "turnRight", "fromAbove"]) expect(menu).toContain(`id="${id}"`);
    expect(bar.match(/<button/g)!.length).toBe(menu.match(/<button/g)!.length + 1);
  });

  it("calls the expand button Full screen", () => {
    expect(OFFICE_PAGE).toContain(">Full screen</button>");
    expect(OFFICE_PAGE).toContain('"Exit full screen"');
    const btn = OFFICE_PAGE.match(/<button[^>]*id="expand"[^>]*>[^<]*<\/button>/)![0];
    expect(btn).not.toContain("Expand");
    const setBig = OFFICE_PAGE.slice(OFFICE_PAGE.indexOf("function setBig"), OFFICE_PAGE.indexOf("function setBig") + 700);
    expect(setBig).not.toContain("Expand");
    expect(setBig).not.toContain("Shrink");
    expect(OFFICE_PAGE).not.toContain('"Shrink"');
  });

  it("serves a page whose script parses", () => {
    expect(() => new Function(lastScript())).not.toThrow();
  });

  it("disables + Room at the room limit", () => {
    const s = lastScript();
    const at = s.indexOf("function syncRoomLimit");
    expect(at).toBeGreaterThan(-1);
    const body = s.slice(at, at + 600);
    expect(body).toContain("maxRooms");
    expect(body).toContain("addRoomBtn");
  });

  it("asks the app to add a worker, and hides + Worker outside the app", () => {
    const s = lastScript();
    expect(s).toContain("ai-connectors:add-worker");
    expect(s).toContain("$(\"addWorkerBtn\").hidden = !inApp");
  });

  it("keeps the office hints to one short line", () => {
    const hintMarkup = OFFICE_PAGE.match(/id="hint">([^<]*)</)![1]!;
    const dsTipMarkup = OFFICE_PAGE.match(/id="dsTip">([^<]*)</)![1]!;
    const s = lastScript();
    const assigned = (id: string) => {
      const at = s.indexOf('$("' + id + '").textContent =');
      expect(at).toBeGreaterThan(-1);
      const stmt = s.slice(at, s.indexOf(";\n", at));
      return [...stmt.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
    };
    const all = [hintMarkup, dsTipMarkup, ...assigned("hint"), ...assigned("dsTip")];
    expect(all.length).toBeGreaterThan(5);
    for (const t of all) expect(t.length, t).toBeLessThanOrEqual(90);
  });

  it("points the empty-office line at + Worker inside the app", () => {
    expect(lastScript()).toContain("No AI agents yet. Press + Worker in the Office menu, then ask in the chat.");
  });
});
