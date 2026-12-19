import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";

const staticMarkup = APP_PAGE.slice(0, APP_PAGE.indexOf("<script>"));

function helpLines(): { text: string }[] {
  const re = /<(p|div|span|li|ol)[^>]*class="[^"]*\bhelp\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g;
  const out: { text: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(staticMarkup))) {
    out.push({ text: m[2]!.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() });
  }
  return out;
}

describe("text budget", () => {
  it("keeps every static help line short", () => {
    const lines = helpLines();
    expect(lines.length).toBeGreaterThan(5);
    const tooLong = lines.filter((l) => l.text.length > 110).map((l) => `${l.text.length}: ${l.text}`);
    expect(tooLong).toEqual([]);
  });

  it("keeps the safety notes", () => {
    expect(APP_PAGE).toContain("Nothing is forced");
    expect(APP_PAGE).toContain("kept on this computer only");
  });

  it("has a ? tip pattern", () => {
    expect(APP_PAGE).toContain('class="q"');
    expect(APP_PAGE).toContain("data-tip=");
  });

  it("puts every ? tip text in its aria-label", () => {
    const spans = [...staticMarkup.matchAll(/<span class="q"[^>]*>/g)].map((m) => m[0]);
    expect(spans.length).toBeGreaterThan(5);
    for (const sp of spans) {
      const tip = /data-tip="([^"]*)"/.exec(sp)![1]!;
      const label = /aria-label="([^"]*)"/.exec(sp)![1]!;
      expect(label).toContain(tip);
    }
  });
});
