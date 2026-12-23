import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UsageStore, type LimitReading } from "../src/core/usage.js";
import { startApp } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, tempDir, tempGitRepo } from "./helpers.js";

type Json = Record<string, any>;
const soon = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const five = (usedPercent: number) => ({ name: "five_hour", usedPercent, resetsAt: soon(90), windowMinutes: 300 });
const claude = (more: Json = {}): Json => ({ agent: "claude", name: "Claude", billing: "plan", level: "ok", label: "5-hour limit", note: null, checkedAt: soon(-12), windows: [five(16.4)], ...more });

async function app(server: { usage?: Json[]; push?: Json; project?: Json } = {}) {
  const w = await appWindow((_m, path) => {
    if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, noAgents: false, isApp: false, deploys: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null, ...server.project }];
    if (path.endsWith("/api/usage")) return server.usage ?? [];
    if (path.endsWith("/push")) return server.push ?? { remote: null, ahead: 0, blocked: "Not on GitHub." };
    if (path.endsWith("/api/runs")) return [];
    if (path.includes("/chat")) return { conversations: [], current: null, pending: null, members: [] };
    return path === "/api/tools" ? { tools: [], ok: true } : {};
  }, { stored: { "aic.project": "shop" } });
  const words = () => (w.$("planuse").innerHTML as string).replace(/<small>/g, " | ").replace(/<\/div>/g, " ").replace(/<[^>]*>/g, "").trim();
  return { ...w, words };
}

describe("the 5-hour limit on every tab", () => {
  it("says how much is used, when it resets and how old the number is", async () => {
    const w = await app({ usage: [claude()] });
    expect(w.words()).toMatch(/^Claude 16% of the 5-hour limit \| Resets \d{1,2}:\d\d.* · read 12 min ago$/);
  });

  it("waits for a number instead of making one up, and shows none for a paid key", async () => {
    const w = await app({ usage: [claude({ windows: [], level: "unknown", checkedAt: null, note: "Not reported yet." }), { agent: "ds-pro", name: "DeepSeek", billing: "api", level: "ok", windows: [], usd: 1.2 }] });
    expect(w.words()).toBe("Claude: no 5-hour number yet | It comes in while Claude works");
    expect((await app({ usage: [claude({ billing: "api", windows: [] })] })).words()).toBe("");
  });

  it("adds another limit once that one runs high", async () => {
    const week = { name: "seven_day", usedPercent: 91, resetsAt: soon(3000), windowMinutes: 10080 };
    expect((await app({ usage: [claude({ windows: [week, five(16)], label: "weekly limit", level: "warn" })] })).words()).toContain("Claude 16% of the 5-hour limit, 91% of the weekly limit");
    expect((await app({ usage: [claude({ windows: [{ ...week, usedPercent: 40 }, five(16)], label: "weekly limit" })] })).words()).not.toContain("weekly");
  });

  it("escapes what a member is called", async () => {
    expect((await app({ usage: [claude({ name: "<b>x" })] })).$("planuse").innerHTML).toContain("&lt;b&gt;x");
  });

  it("goes by the newest number from any project, since they share the account", async () => {
    const server = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude: new FakeAgent("claude"), codex: new FakeAgent("codex") }) });
    try {
      const read = async (used: number, at: string): Promise<string> => {
        const dir = tempGitRepo();
        mkdirSync(join(dir, ".ai-connectors"), { recursive: true });
        await new UsageStore(join(dir, ".ai-connectors")).record("claude", { at, windows: [five(used)] } as LimitReading);
        return (await server.engine.addProject(dir)).id;
      };
      const old = await read(16, soon(-60)), fresh = await read(48, soon(-1));
      for (const id of [old, fresh]) {
        const views = (await (await fetch(`${server.origin}/p/${id}/office/api/usage`, { headers: { cookie: "aic_key=k" } })).json()) as Json[];
        expect(views.find((v) => v.agent === "claude")!.percent).toBe(48);
      }
    } finally {
      await server.close();
    }
  });
});

describe("Push and Deploy in the office bar", () => {
  it("show only when there is something to push, and a deploy command", async () => {
    const none = await app();
    expect([none.$("pushopen").hidden, none.$("deployopen").hidden]).toEqual([true, true]);
    const done = await app({ push: { remote: { name: "origin" }, ahead: 0, blocked: "Nothing to push." }, project: { deploys: true } });
    expect([done.$("pushopen").hidden, done.$("deployopen").hidden]).toEqual([true, false]);
    const some = await app({ push: { remote: { name: "origin" }, ahead: 2, blocked: null } });
    expect(some.$("pushopen").hidden).toBe(false);
  });
});
