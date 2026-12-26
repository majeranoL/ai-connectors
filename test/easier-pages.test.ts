import { describe, expect, it } from "vitest";
import { defaultRecipe } from "../src/core/recipe.js";
import { appWindow } from "./app-window.js";

type Json = Record<string, any>;
const project = (id: string): Json => ({ id, name: id, path: "/" + id, exists: true, setUp: true, noAgents: false, noHistory: false, isApp: false, running: null, stopping: false, error: null, waiting: null, tickets: null, offices: [], unlisted: null });
const app = () => appWindow((method, path) => {
  if (path === "/api/projects") return [project("shop"), project("blog")];
  if (path.endsWith("/settings")) return { recipe: defaultRecipe(), plans: {}, keys: [], roles: [], skills: [], brain: { dir: "/shop/brain", vault: "/shop/brain", obsidian: false } };
  if (path.endsWith("/memory")) return { files: [], folder: "/shop/brain", agentFiles: true };
  if (path.includes("/chat")) return { conversations: [], current: null, pending: null, members: [] };
  return path.endsWith("/runs") ? [] : { tools: [], ok: true };
});

describe("easier pages", () => {
  it("opens a project with Enter or Space", async () => {
    const w = await app();
    expect(w.$("projects").innerHTML).toContain('tabindex="0" role="button" aria-current="true"');
    let clicked = 0;
    const row = { getAttribute: (k: string) => (k === "role" ? "button" : null), click: () => void clicked++ };
    for (const key of ["Enter", " ", "a"]) await w.fire("projects", "keydown", row, { key });
    expect(clicked).toBe(2);
  });

  it("folds the project list to two letters each, and keeps it open once you open it", async () => {
    const w = await app(), slim = () => w.document.body.classList.contains("slim");
    expect([slim(), w.$("fold").title]).toEqual([true, "Open the project list"]);
    expect(w.$("projects").innerHTML).toContain('data-short="SH"');
    await w.click("fold");
    expect([slim(), w.stored["aic.list"], w.$("fold").title]).toEqual([false, "open", "Fold the project list"]);
    await w.click("fold");
    expect(slim()).toBe(true);
    const none = await appWindow((_, path) => (path === "/api/projects" ? [] : { tools: [], ok: true }));
    expect([none.document.body.classList.contains("slim"), none.$("fold").hidden]).toEqual([false, true]);
  });

  it("shows where the memory lives, and the way to your own vault, on the Memory page", async () => {
    const w = await app();
    await w.press("nav", { "data-view": "memory" });
    expect(w.$("memwhere").innerHTML).toContain("/shop/brain");
    expect(w.$("vaultpick").textContent).toBe("Use my Obsidian vault");
    expect(w.$("vaultopen").href).toBe("obsidian://open?path=%2Fshop%2Fbrain");
  });
});

describe("which conversation you look at", () => {
  const talk = (id: string): Json => ({ id, title: id, turns: [{ from: "you", text: "said in " + id }] });
  async function chatting(pending: Json | null) {
    const s = { pending };
    const w = await appWindow((method, path) => {
      if (path === "/api/projects") return [project("shop")];
      if (method === "POST") return { conversation: "c1" };
      if (path.endsWith("/settings")) return { recipe: defaultRecipe(), plans: {}, keys: [], roles: [], skills: [], brain: { dir: "", vault: "" } };
      if (path.includes("/chat")) return { conversations: [talk("c2"), talk("c1")], current: talk(/conversation=(c\d)/.exec(path)?.[1] ?? "c2"), pending: s.pending, members: [] };
      return path.endsWith("/runs") ? [] : { tools: [], ok: true };
    });
    return { ...w, server: s };
  }
  const task = { conversation: "c2", message: "Build it", agent: "claude", name: "Echo", reason: "" };

  it("stays on an older one while work goes on in another", async () => {
    const w = await chatting(task);
    w.$("convs").value = "c1";
    await w.fire("convs", "change");
    await w.tick();
    expect(w.$("messages").innerHTML).toContain("said in c1");
  });

  it("keeps a new chat new after a look at another tab, and offers it once", async () => {
    const w = await chatting(null);
    await w.click("newconv");
    await w.click("newconv");
    expect((w.$("convs").innerHTML as string).match(/New conversation/g)).toHaveLength(1);
    await w.press("nav", { "data-view": "tickets" });
    await w.press("nav", { "data-view": "office" });
    expect(w.$("messages").innerHTML).not.toContain("said in");
    w.$("message").value = "Something new";
    await w.fire("composer", "submit");
    expect(w.calls.find((c) => c.method === "POST")!.body.conversation).toBeNull();
    // Once it's sent, it is the conversation you look at.
    expect(w.$("messages").innerHTML).toContain("said in c1");
  });
});
