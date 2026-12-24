import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { tempDir } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

describe("what the app's page remembers", () => {
  const open = async (configDir: string) => (app = await startApp({ configDir, key: "k", adapters: () => ({}) as never }));
  const put = (body: unknown, origin = app!.origin) => fetch(`${app!.origin}/api/kept`, { method: "PUT", headers: { cookie: "aic_key=k", origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  /** The page's storage once its first script has run, starting empty as it does at a new address. */
  const storage = async () => {
    const page = await (await fetch(app!.origin, { headers: { cookie: "aic_key=k" } })).text(), got: Record<string, string> = {};
    const first = /<script>([\s\S]*?)<\/script>/.exec(page)![1]!;
    if (first.startsWith("Object.entries(")) new Function("localStorage", first)({ setItem: (k: string, v: string) => void (got[k] = v) });
    return got;
  };

  it("is there again after a restart, and forgets what was taken out", async () => {
    const dir = tempDir();
    await open(dir);
    expect(await storage()).toEqual({});
    const odd = '</script><script>alert("x")</script>';
    expect((await put({ "aic.chatw": "460", "aic.project": "p1" })).status).toBe(200);
    await put({ "aic.project": null, "aic.ticks.p1.T-1": odd });
    await app!.close();
    await open(dir);
    expect(await storage()).toEqual({ "aic.chatw": "460", "aic.ticks.p1.T-1": odd });
  });

  it("takes only the page's own names, as text, and only from the app itself", async () => {
    await open(tempDir());
    for (const body of [{ other: "1" }, { "aic.chatw": 460 }, { "aic.chatw": "1", __x: "2" }]) expect((await put(body)).status).toBe(400);
    expect((await put({ "aic.chatw": "460" }, "https://evil.dev")).status).toBe(403);
    expect(await storage()).toEqual({});
  });

  it("opens with nothing remembered when the file is broken", async () => {
    const dir = tempDir();
    for (const text of ["{broken", "null", "[1]", '{"aic.chatw":5}']) {
      writeFileSync(join(dir, "kept.json"), text);
      await open(dir);
      expect(await storage()).toEqual({});
      await app!.close();
    }
  });
});

describe("the page", () => {
  const project = (id: string, exists = true) => ({ id, name: id, path: "/" + id, exists, setUp: false, offices: [] });
  const page = (projects: unknown[], last: string, hold?: Promise<void>) => appWindow(async (method, path) => {
    if (path === "/api/projects") return projects;
    if (path === "/api/kept") await hold;
    if (path === "/api/tools") return { ok: true, tools: [] };
    return {};
  }, { stored: { "aic.project": last } });
  const kept = (w: Awaited<ReturnType<typeof page>>) => w.calls.filter((c) => c.path === "/api/kept").map((c) => c.body);

  it("opens the project you had open last, or one that is still there when its folder is gone", async () => {
    expect((await page([project("shop"), project("blog")], "blog")).stored["aic.project"]).toBe("blog");
    expect((await page([project("old", false), project("shop"), project("blog", false)], "blog")).stored["aic.project"]).toBe("shop");
    expect((await page([project("old", false)], "gone")).stored["aic.project"]).toBe("old");
  });

  it("hands every choice to the app, one save at a time with the newest value last", async () => {
    let go = () => {};
    const w = await page([project("shop")], "gone", new Promise((r) => (go = r)));
    expect(kept(w)).toEqual([{ "aic.project": "shop" }]);
    await w.click("chatshow"); await w.click("chatshow"); await w.click("chatshow");
    expect(kept(w)).toHaveLength(1);
    go(); await w.settle();
    expect(kept(w).slice(1)).toEqual([{ "aic.chat": "hidden" }]);
    await w.fire("chatdrag", "keydown", w.$("chatdrag"), { key: "ArrowRight" });
    await w.fire("chatdrag", "dblclick"); await w.fire("chatdrag", "dblclick");
    expect(kept(w).slice(2)).toEqual([{ "aic.chatw": "424" }, { "aic.chatw": null }]);
  });
});
