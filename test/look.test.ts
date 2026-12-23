import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initCommand } from "../src/cli/commands.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { COLORS } from "../src/office/look.js";
import { OFFICE_PAGE } from "../src/office/page.js";
import { tempDir, tempGitRepo } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

describe("light and dark", () => {
  const open = (configDir: string) => startApp({ configDir, key: "k", adapters: () => ({}) as never });
  const put = (body: unknown, origin = app!.origin) => fetch(`${app!.origin}/api/look`, { method: "PUT", headers: { cookie: "aic_key=k", origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  const tag = async (path: string) => /<html[^>]*>/.exec(await (await fetch(app!.origin + path, { headers: { cookie: "aic_key=k" } })).text())![0];

  it("follows the computer until you pick one, and keeps the pick for the next start", async () => {
    const dir = tempDir(), repo = tempGitRepo();
    await initCommand(repo, { classic: true }, () => {});
    app = await open(dir);
    const id = (await app.engine.addProject(repo)).id;
    expect(await tag("/")).toBe('<html lang="en">');
    expect((await put({ look: "light" })).status).toBe(200);
    await app.close();
    app = await open(dir);
    expect([await tag("/"), await tag(`/p/${id}/office/`)]).toEqual(Array(2).fill('<html lang="en" data-look="light">'));
    await put({ look: "system" });
    expect(await tag("/")).toBe('<html lang="en">');
  });

  it("takes nothing but the three choices, and only from the app itself", async () => {
    const dir = tempDir();
    app = await open(dir);
    for (const look of ['light" onload="x', "", null, ["light"], 1]) expect((await put({ look })).status).toBe(400);
    expect((await put({ look: "light" }, "https://evil.dev")).status).toBe(403);
    expect(existsSync(join(dir, "look.json"))).toBe(false);
  });
});

describe("the colours", () => {
  const css = (page: string) => page.slice(page.indexOf("<style>"), page.indexOf("</style>"));
  /** The colour a name stands for, over what is behind it when it lets some of that through. */
  const rgb = (name: string, i: 0 | 1, behind = [0, 0, 0]): number[] => {
    const c = COLORS[name]![i], hex = /^#(..)(..)(..)$/.exec(c);
    if (hex) return hex.slice(1).map((h) => parseInt(h, 16));
    const [r, g, b, a] = c.match(/[\d.]+/g)!.map(Number) as [number, number, number, number];
    return [r, g, b].map((v, k) => v * a + behind[k]! * (1 - a));
  };
  const light = (c: number[]) => c.reduce((s, v, k) => s + [0.2126, 0.7152, 0.0722][k]! * (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4), 0);
  const contrast = (a: number[], b: number[]) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

  it("can be read in both looks", () => {
    const pairs: Array<[words: string[], behind: string[]]> = [
      [["ink", "muted"], ["bg", "side", "panel", "panel2", "picked", "floor", "field", "code", "tint", "btn", "glass", "tag"]],
      [["ink"], ["you", "warn-bg", "bad-wash", "btn-on", "tint-on"]],
      [["ok", "warn", "bad", "accent-ink", "claude", "codex"], ["bg", "panel", "panel2"]],
      [["on-fill"], ["accent", "warn-fill", "ok-fill"]],
      [["go-ink"], ["go-bg"]], [["ok-ink"], ["ok-bg"]], [["bad-ink"], ["bad-bg"]], [["sky"], ["tint"]], [["teal"], ["teal-bg", "tag"]], [["amber"], ["notice", "tag"]],
      [["sign-ink", "sign-sub"], ["sign"]], [["ink"], ["sign-room"]], [["break-ink"], ["sign-break"]], [["say-ink"], ["say"]],
    ];
    const poor = ([0, 1] as const).flatMap((i) => pairs.flatMap(([words, behinds]) => words.flatMap((w) => behinds.map((b) => {
      // Tags and signs lie over the room, which can be as light or as dark as it likes.
      const least = Math.min(...[[90, 70, 60], [225, 230, 235]].map((room) => contrast(rgb(w, i), rgb(b, i, room))));
      return least < 4.4 ? `${i ? "light" : "dark"}: ${w} on ${b} is ${least.toFixed(2)}` : "";
    })))).filter(Boolean);
    expect(poor).toEqual([]);
  });

  it("come from the one list, so nothing stays dark in light mode", () => {
    for (const page of [APP_PAGE, OFFICE_PAGE]) {
      const used = new Set([...css(page).matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]!)), own = new Set(["chatw", "w", "room", "text"]);
      expect([...used].filter((n) => !COLORS[n] && !own.has(n))).toEqual([]);
      const rest = css(page).slice(css(page).indexOf('[data-look="light"]')).split("\n").slice(1).join("\n");
      expect(rest.replace(/color-mix\([^)]*\)|var\(--room, #173440\)/g, "").match(/#[0-9a-f]{3,8}\b(?![^{]*\{)|rgba?\(/gi) ?? []).toEqual([]);
    }
  });
});
