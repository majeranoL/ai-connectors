import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";
import { OFFICE_PAGE } from "../src/office/page.js";

function lastScript(page: string): string {
  const all = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  return all[all.length - 1]![1]!;
}

describe("offices in the app's menus", () => {
  it("serves an app page whose script parses, with an office menu in the chat, the ticket form, the Team page and + Worker", () => {
    expect(() => new Function(lastScript(APP_PAGE))).not.toThrow();
    for (const id of ["toOffice", "tkoffice", "teamoffice", "qaoffice"]) expect(APP_PAGE).toContain(`id="${id}"`);
    const s = lastScript(APP_PAGE);
    // The chat sends the office; the ticket form adds it; saving the team writes each office's own settings.
    expect(s).toMatch(/\/chat", \{ message: prefix \+ text, conversation: conv \? conv\.id : null, office: office, pictures: /);
    expect(s).toContain('if ($("tkoffice").value) body.office = $("tkoffice").value;');
    expect(s).toContain("officesWithSets(settings.recipe, members)");
    expect(s).toContain('data-k="office"');
    // Menus show only when a project has more than the main office.
    expect(s).toContain("sel.hidden = list.length < 2");
  });
});

describe("every office at once in the picture", () => {
  it("reads the latest run of each other office and seats everyone in the company", () => {
    const s = lastScript(OFFICE_PAGE);
    expect(() => new Function(s)).not.toThrow();
    expect(s).toContain("function refreshOthers(selectedId)");
    expect(s).toContain("function addOthers(agents, s, usage)");
    // Each tick reads the run you look at and the other offices' runs together, then draws them.
    expect(s).toMatch(/Promise\.all\(\[fetch\("api\/runs\/" \+ encodeURIComponent\(id\)\)[^\n]*refreshOthers\(id\)\]\)/);
    expect(s.indexOf("addOthers(agents, s, data.usage || []);")).toBeLessThan(s.indexOf("askId = askSeat(data.waiting"));
  });
});
