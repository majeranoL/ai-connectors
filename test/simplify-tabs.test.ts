import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";

const script = /<script>([\s\S]*)<\/script>/.exec(APP_PAGE)![1]!;
const markup = APP_PAGE.slice(0, APP_PAGE.indexOf("<script>"));

/** The markup of the element that opens with `id="<id>"`, up to its matching closing tag. */
function block(id: string): string {
  const start = markup.indexOf(`id="${id}"`);
  if (start < 0) return "";
  const open = markup.lastIndexOf("<", start);
  const tag = /^<([a-z0-9]+)/i.exec(markup.slice(open))![1]!;
  const re = new RegExp(`<${tag}\\b|</${tag}>`, "gi");
  re.lastIndex = open;
  let depth = 0;
  for (let m = re.exec(markup); m; m = re.exec(markup)) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return markup.slice(open, m.index + m[0].length);
  }
  return markup.slice(open);
}
const count = (s: string, sub: string) => s.split(sub).length - 1;
const openTag = (id: string) => { const b = block(id); return b.slice(0, b.indexOf(">") + 1); };

describe("simpler app tabs", () => {
  it("has five tabs", () => {
    const nav = block("nav");
    const views = [...nav.matchAll(/data-view="([a-z]+)"/g)].map((m) => m[1]);
    expect(views).toEqual(["office", "tickets", "team", "memory", "settings"]);
  });

  it("keeps the agents and checks controls, folded", () => {
    expect(markup).not.toContain('id="view-agents"');
    expect(markup).not.toContain('id="view-checks"');
    for (const id of ["sides", "saveagents", "agentsmsg", "teamon", "runchecks", "livechecks", "checklines"]) expect(count(markup, `id="${id}"`)).toBe(1);
    expect(openTag("team-advanced")).not.toMatch(/\bopen\b/);
    expect(openTag("settings-advanced")).not.toMatch(/\bopen\b/);
    expect(block("team-advanced")).toContain('id="sides"');
    expect(block("team-advanced")).toContain('id="saveagents"');
    expect(block("settings-advanced")).toContain('id="runchecks"');
    expect(block("view-team")).toContain('id="team-advanced"');
    expect(block("view-settings")).toContain('id="settings-advanced"');
  });

  it("sends old tab names to their new home", () => {
    expect(script).toMatch(/\{\s*agents:\s*"team",\s*checks:\s*"settings"\s*\}/);
  });

  it("shows only the basics in Settings", () => {
    const view = block("view-settings");
    const adv = view.indexOf('id="settings-advanced"');
    const advBlock = block("settings-advanced");
    for (const id of ["onlyPick", "approvePlan"]) expect(view.indexOf(`id="${id}"`)).toBeGreaterThan(-1), expect(view.indexOf(`id="${id}"`)).toBeLessThan(adv);
    for (const id of ["keyscard", "phases", "warnAt", "qaTests", "savingOn", "vault", "runchecks"]) expect(advBlock).toContain(`id="${id}"`);
    for (const id of ["savesettings", "removeproj"]) { expect(advBlock).not.toContain(`id="${id}"`); expect(view).toContain(`id="${id}"`); }
  });

  it("puts presets in one menu and folds team details", () => {
    const view = block("view-team"), presets = block("presets"), adv = block("team-advanced");
    expect(openTag("presets")).toMatch(/^<details\b/);
    expect(openTag("presets")).not.toMatch(/\bopen\b/);
    expect(presets).toContain("<summary>Start from a preset</summary>");
    for (const id of ["fromagents", "presetsoftware", "presetlean", "officerow"]) expect(presets).toContain(`id="${id}"`);
    expect(presets).not.toContain('id="addmember"');
    expect(view).toContain('id="addmember"');
    for (const id of ["leadplanner", "mergeplans", "maxatonce", "backups"]) expect(adv).toContain(`id="${id}"`);
    expect(adv).not.toContain('id="saveteam"');
    // Warnings like "nobody writes code yet" stay in sight.
    expect(count(markup, 'id="teamnotes"')).toBe(1);
    expect(adv).not.toContain('id="teamnotes"');
    expect(presets).not.toContain('id="teamnotes"');
    expect(view).toContain('id="saveteam"');
  });

  describe("memory notes as plain lines", () => {
    const src = /function noteLines\(text\) \{[\s\S]*?\n  \}/.exec(script)?.[0];
    const noteLines = (text: string): string[] => new Function(`${src}; return noteLines;`)()(text);

    it("drops the file's frontmatter, headings, blanks and placeholders", () => {
      const text = "---\ntags:\n  - ai-office\n  - memory\n---\n\n# Conventions\n\nIntro sentence.\n- (add your first convention here)\n- Use pnpm";
      expect(noteLines(text)).toEqual(["Intro sentence.", "Use pnpm"]);
    });

    it("gives nothing for an empty note", () => {
      expect(noteLines("")).toEqual([]);
      expect(noteLines("---\ntags:\n  - memory\n---\n# Lessons\n")).toEqual([]);
    });

    it("keeps a saved lesson's text without its dash", () => {
      expect(noteLines("- Run vitest from PowerShell (claude, 20261219-1)")).toEqual(["Run vitest from PowerShell (claude, 20261219-1)"]);
    });
  });

  it("orders memory: search first, changes folded", () => {
    const view = block("view-memory");
    expect(view.indexOf('id="memsearch"')).toBeLessThan(view.indexOf('id="remember"') < 0 ? view.indexOf('id="line"') : view.indexOf('id="remember"'));
    const changes = view.indexOf('id="changes"');
    const fold = view.lastIndexOf("<details", changes);
    expect(fold).toBeGreaterThan(-1);
    expect(view.slice(fold, view.indexOf(">", fold))).not.toMatch(/\bopen\b/);
    expect(view.indexOf("</details>", fold)).toBeGreaterThan(changes);
    expect(script).toContain('data-edit="');
  });

  it("serves a page whose script parses", () => {
    expect(() => new Function(script)).not.toThrow();
  });
});
