import { describe, expect, it } from "vitest";
import { UsageSettings } from "../src/core/recipe.js";
import { computeUsage, type UsageView } from "../src/core/usage.js";
import { OFFICE_PAGE } from "../src/office/page.js";

const now = new Date("2026-12-15T10:00:00Z");
const view = (five: number | null, week: number): UsageView =>
  computeUsage("claude", {
    at: "2026-12-15T09:59:00Z",
    windows: [
      { name: "seven_day", usedPercent: week, resetsAt: "2026-12-20T00:00:00Z", windowMinutes: null },
      ...(five === null ? [] : [{ name: "five_hour", usedPercent: five, resetsAt: "2026-12-15T12:00:00Z", windowMinutes: null }]),
    ],
  }, undefined, undefined, UsageSettings.parse({ warnAt: 80, swapAt: 95 }), now);

/** The Usage card as the office page draws it. */
function card(v: UsageView): string {
  const from = OFFICE_PAGE.indexOf("  function windowName(w)"), to = OFFICE_PAGE.indexOf("  function short(n)");
  const el = { innerHTML: "" };
  new Function("$", "esc", "timeOf", "label", "views", OFFICE_PAGE.slice(from, to) + "\nrenderUsage(views);")(() => el, String, (iso: string) => iso, String, [v]);
  return el.innerHTML;
}

describe("the Usage card", () => {
  it("shows the 5-hour limit first, also when the weekly one is fuller", () => {
    const html = card(view(40, 73));
    expect(html).toContain('<span class="pct">40%</span>');
    expect(html).toContain("width:40%");
    expect(html).toContain("of the 5-hour limit used · resets 2026-12-15T12:00:00Z · 73% of the weekly limit");
  });

  it("colours the weekly limit once it runs high, and the bar by the 5-hour limit alone", () => {
    const html = card(view(40, 96));
    expect(html).toContain('class="meter ok"');
    expect(html).toContain('<b class="high">96% of the weekly limit</b>');
    expect(card(view(85, 90))).toContain('class="meter warn"');
  });

  it("shows the weekly limit when there is no 5-hour number", () => {
    expect(card(view(null, 73))).toContain("of the weekly limit used");
  });

  it("leaves swaps and warnings to the fullest limit", () => {
    expect(view(40, 96)).toMatchObject({ percent: 96, level: "high", session: { percent: 40, level: "ok" } });
  });
});
