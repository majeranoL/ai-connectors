import { describe, expect, it } from "vitest";
import { APP_PAGE } from "../src/desktop/ui.js";

const script = [...APP_PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;
const src = script.slice(script.indexOf("  function esc(v)"), script.indexOf("  function api(")) + script.slice(script.indexOf("  function lit(v)"), script.indexOf("  function tag(a, name)"));
const md = new Function(`${src}; return md;`)() as (text: string) => string;
const T = "`";

describe("what an AI writes in the chat", () => {
  it("draws bullets, numbers and lists inside lists", () => {
    expect(md("Two things:\n- first\n- second")).toBe("<p>Two things:</p><ul><li>first</li><li>second</li></ul>");
    expect(md("1. one\n   - a\n   - b\n2. two")).toBe("<ol><li>one<ul><li>a</li><li>b</li></ul></li><li>two</li></ol>");
    expect(md("- a\n\n- b\n\nAfter")).toBe("<ul><li>a</li><li>b</li></ul><p>After</p>");
    expect(md("- a\n1. b")).toBe("<ul><li>a</li></ul><ol><li>b</li></ol>");
    expect(md("- a line\nthat goes on")).toBe("<ul><li>a line<br>that goes on</li></ul>");
  });

  it("goes on counting after code between two steps", () => {
    expect(md(`1. run\n${T.repeat(3)}sh\nnpm test\n${T.repeat(3)}\n2. look`)).toBe('<ol><li>run</li></ol><pre><code>npm test\n</code></pre><ol start="2"><li>look</li></ol>');
  });

  it("draws headings, bold, code and paragraphs", () => {
    expect(md("## What changed\nThe **login** page.\nTwo lines.\n\nNext")).toBe("<h4>What changed</h4><p>The <b>login</b> page.<br>Two lines.</p><p>Next</p>");
    expect(md(`Use ${T}a ** b ** c${T}, **${T}x${T}** and 2 * 3`)).toBe("<p>Use <code>a &#42;&#42; b &#42;&#42; c</code>, <b><code>x</code></b> and 2 * 3</p>");
    expect(md("Issue #12 and -5 stay as they are")).toBe("<p>Issue #12 and -5 stay as they are</p>");
  });

  it("makes links of web addresses only, opened outside the app", () => {
    const a = (href: string, word: string) => `<a href="${href}" title="${href}" target="_blank" rel="noopener noreferrer">${word}</a>`;
    expect(md("See [the docs](https://example.com/a?b=1&c=2).")).toBe(`<p>See ${a("https://example.com/a?b=1&amp;c=2", "the docs")}.</p>`);
    expect(md("Open http://localhost:3000/login, then (https://a.dev/x).")).toBe(`<p>Open ${a("http://localhost:3000/login", "http://localhost:3000/login")}, then (${a("https://a.dev/x", "https://a.dev/x")}).</p>`);
    expect(md("**[Docs](https://a.dev/b**c)**")).toBe(`<p><b>${a("https://a.dev/b&#42;&#42;c", "Docs")}</b></p>`);
    expect(md("**https://a.dev/x*y** *https://a.dev/z*")).toBe(`<p><b>${a("https://a.dev/x&#42;y", "https://a.dev/x&#42;y")}</b> *${a("https://a.dev/z", "https://a.dev/z")}*</p>`);
    expect(md("[src/ui.ts](src/ui.ts) and [the page](src/page.ts)")).toBe("<p>src/ui.ts and the page (src/page.ts)</p>");
    for (const to of ["javascript:alert`1`", "data:text/html,x", "file:///etc/passwd", "obsidian://open", "//evil.dev", "https://bank.com@evil.dev/"]) expect(md(`[x](${to})`), to).not.toContain("<a ");
  });

  it("shows where a link really goes when its words look like another address", () => {
    expect(md("[https://bank.com](https://evil.dev/)")).toContain(">https://evil.dev/</a>");
    expect(md("[bank.com/login](https://evil.dev/)")).toContain(">https://evil.dev/</a>");
    expect(md("https://b\u0430nk.com/")).toContain('href="https://xn--bnk-6cd.com/"');
    expect(md("https://b\u0430nk.com/")).toContain(">https://xn--bnk-6cd.com/</a>");
  });

  it("never lets its text become markup", () => {
    for (const bad of ['<img src=x onerror=alert(1)>', '[a](https://x.dev/"onmouseover="alert(1))', '# <script>x</script>', '- <b onclick=x>', "[<img src=x>](https://x.dev)", 'https://x.dev/"><img src=x>', `${T}<i>${T}`, "**<u>**", '1. "\'>&'])
      expect(md(bad).replace(/<\/?(p|b|h4|ul|ol|li|code|br)>|<a href="https:\/\/x\.dev\/[^"<>]*" title="https:\/\/x\.dev\/[^"<>]*" target="_blank" rel="noopener noreferrer">|<\/a>/g, ""), bad).not.toMatch(/[<>"']/);
  });

  it("copes with a very long line of odd characters quickly", () => {
    const t = Date.now();
    for (const s of ["[", "(", "**", "https://a(", "- ", "`", "[a](b("]) md(s.repeat(20000));
    expect(Date.now() - t).toBeLessThan(3000);
  });
});
