import { describe, expect, it } from "vitest";
import { defaultRecipe } from "../src/core/recipe.js";
import { appWindow } from "./app-window.js";

type Json = Record<string, any>;
const member = (name: string, cli = "claude", more: Json = {}): Json => ({ name, cli, roles: ["plan", "code"], title: null, focus: [], model: null, skills: [], about: null, git: false, ...more });
const program = (name: string, state: string): Json => ({ name, label: name === "claude" ? "Claude Code" : "Codex", ok: state !== "missing" && state !== "broken", required: false, optional: null, version: "1", install: ["x"], link: "", maker: "", problem: state === "missing" ? "spawn ENOENT" : state === "broken" ? "it stopped" : null, signIn: ["missing", "broken"].includes(state) ? null : { state, pays: null, envKey: false } });
const key = (id: string, saved: boolean): Json => ({ id, label: "DeepSeek", env: "DEEPSEEK_API_KEY", saved, fromEnv: false, office: true, usedBy: [], note: null });

/** A project's Team page, with the AIs this computer has. */
async function app(has: { claude?: string; codex?: string; deepseek?: boolean; team?: Json[]; only?: string | null; view?: string; mains?: Json } = {}) {
  const now = { claude: "in", codex: "missing", deepseek: false, ...has };
  const recipe: Json = { ...structuredClone(defaultRecipe()), only: has.only ?? null, team: { members: has.team ?? [member("Sage")], leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {} } };
  const w = await appWindow((_method, path) => {
    if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, noAgents: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null, picks: ["dev"] }];
    if (path.startsWith("/api/tools")) return { ok: true, platform: "linux", alone: null, tools: [program("claude", now.claude), program("codex", now.codex)] };
    if (path.endsWith("/settings")) return {
      recipe, plans: {}, keys: [key("deepseek", now.deepseek)], roles: [], skills: [], teamNotes: [], brain: { dir: "", vault: "" }, mains: has.mains ?? {},
      newAgents: [{ id: "ds-pro", label: "DeepSeek Pro", tool: "Claude Code on DeepSeek", type: "claude", provider: "deepseek", keyReady: now.deepseek }],
      offices: [{ id: "deepseek", label: "DeepSeek", env: "DEEPSEEK_API_KEY", keyReady: now.deepseek }],
    };
    return path.endsWith("/runs") ? [] : path.includes("/chat") ? { conversations: [], current: null, pending: null, members: [] } : {};
  }, { stored: { "aic.project": "shop" } });
  const go = (view: string) => w.press("nav", { "data-view": view });
  await go(has.view ?? "team");
  const rows = () => w.$("members").innerHTML as string;
  return { ...w, go, now, rows, options: () => [...(/<select data-k="cli">(.*?)<\/select>/.exec(rows())?.[1] ?? "").matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]) };
}
const menuHidden = (html: string) => /<label hidden>AI<select data-k="cli">/.test(html);

describe("only the AIs you have connected", () => {
  it("shows no AI menu while Claude is the only one, and the model stays yours to change", async () => {
    const w = await app();
    expect([w.options(), menuHidden(w.rows())]).toEqual([["claude"], true]);
    expect(w.rows()).toContain("Picked by your plan");
    expect([w.$("officerow").innerHTML, w.$("fromagents").hidden, w.$("onlybox").hidden]).toEqual(["", true, true]);
  });

  it("adds an AI once you sign in, or save its key", async () => {
    const w = await app({ codex: "in" });
    expect([w.options(), menuHidden(w.rows())]).toEqual([["claude", "codex"], false]);
    const d = await app();
    d.now.deepseek = true;
    await d.go("settings"); await d.go("team");
    expect(d.options()).toEqual(["claude", "ds-pro"]);
    expect(d.$("officerow").innerHTML).toContain("Run the whole office on DeepSeek");
  });

  it("leaves out one you signed out of, and keeps one it can't check", async () => {
    for (const [state, there] of [["out", false], ["ended", false], ["missing", false], ["unknown", true], ["broken", true]] as const) {
      expect([state, (await app({ codex: state })).options().includes("codex")]).toEqual([state, there]);
    }
  });

  it("keeps a worker whose AI was disconnected, says so, and offers to connect it", async () => {
    const w = await app({ team: [member("Sage"), member("Cody", "codex")], codex: "out" });
    expect(w.rows()).toContain('<i class="offline">Not connected</i>');
    expect(w.rows()).toContain("Codex isn't connected, so Cody can't work.");
    expect(w.rows()).toContain('data-connect="codex">Connect</button>');
    expect(w.rows()).toContain('<option value="codex" selected>Codex, not connected</option>');
  });

  it("counts a provider's agent out while Claude Code, which runs it, isn't here", async () => {
    const w = await app({ claude: "missing", codex: "in", deepseek: true, team: [member("Cody", "codex")] });
    expect(w.options()).toEqual(["codex"]);
    expect((await app({ claude: "out", codex: "in", deepseek: true, team: [member("Cody", "codex")] })).options()).toEqual(["codex", "ds-pro"]);
  });

  it("offers in Settings only what is connected, and what the project is on", async () => {
    const w = await app({ codex: "in", view: "settings" });
    expect(w.$("onlyPick").innerHTML).toContain('value="codex"');
    const c = await app({ codex: "out", only: "codex", team: [member("Cody", "codex")], view: "settings" });
    expect([c.$("onlybox").hidden, c.$("onlyPick").innerHTML.match(/value="(\w+)"/g)]).toEqual([false, ['value="claude"', 'value="codex"']]);
    expect(c.$("onlyPick").innerHTML).toContain("not connected");
  });

  it("hides the Claude model for one ticket while Claude isn't connected", async () => {
    const w = await app({ view: "office" }), c = await app({ claude: "out", codex: "in", view: "office" });
    expect([w.$("model").hidden, c.$("model").hidden]).toEqual([false, true]);
  });
});
