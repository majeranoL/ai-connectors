import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";

/** The page's own functions for the "Your team is ready" line, run here as the page runs them. */
function readyLine() {
  const start = APP_PAGE.indexOf("  var readyFor = null;"), end = APP_PAGE.indexOf('  $("gTeam").addEventListener');
  expect(start).toBeGreaterThan(0);
  const line = { textContent: "", placeholder: "", focus() {} };
  const settings = { recipe: { team: { members: [{ name: "Sage" }] } as object | null } };
  const fns = new Function("$", "say", "show", "setChat", "settings", "current", `var firstTask; ${APP_PAGE.slice(start, end)}; return { teamReady: teamReady, teamChanged: teamChanged };`)(
    () => line, (_id: string, text: string) => void (line.textContent = text), () => {}, () => {}, settings, "p1",
  ) as { teamReady: (text: string) => void; teamChanged: () => void };
  return { ...fns, line, settings };
}

describe("the line that says your team is ready", () => {
  it("goes away once the team changes, and stays while it is the same", () => {
    const p = readyLine();
    p.teamReady("Your team is ready: Sage.");
    p.teamChanged();
    expect(p.line.textContent).toContain("Your team is ready: Sage.");
    p.settings.recipe.team = { members: [{ name: "PM" }, { name: "QA" }] };
    p.teamChanged();
    expect(p.line.textContent).toBe("");
  });

  it("leaves a newer line alone", () => {
    const p = readyLine();
    p.teamReady("Your team is ready: Sage.");
    p.line.textContent = "Kept. The changes are committed.";
    p.settings.recipe.team = null;
    p.teamChanged();
    expect(p.line.textContent).toBe("Kept. The changes are committed.");
  });
});
