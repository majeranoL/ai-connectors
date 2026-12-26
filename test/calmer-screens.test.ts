import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";

const css = APP_PAGE.slice(APP_PAGE.indexOf("<style>"), APP_PAGE.indexOf("</style>"));

describe("one orange button at a time", () => {
  it("quiets Send, the rule offer and the banners while a card waits for you", () => {
    const rule = css.split("\n").find((l) => l.includes(":placeholder-shown ~ .row #send"))!;
    for (const id of ["#learned .primary", "> .banner .primary", ".tk.inchat"]) expect(rule).toContain(id);
    // Send is quiet while its box is empty, which the page can only tell from the placeholder.
    expect(APP_PAGE).toMatch(/<textarea id="message" placeholder="[^"]+"/);
  });

  it("leaves adding a project plain, because the start page has its own orange button", () => {
    expect(APP_PAGE).toMatch(/<button id="pick"(?![^>]*primary)/);
    expect(APP_PAGE).toContain('id="st-pick" class="primary"');
  });
});
