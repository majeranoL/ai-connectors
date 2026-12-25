import { describe, expect, it } from "vitest";
import { OFFICE_PAGE } from "../src/office/page.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import { appWindow } from "./app-window.js";

type Json = Record<string, any>;
const project = { id: "p1", name: "Shop", path: "/shop", exists: true, setUp: true, noAgents: false, noHistory: false, running: null, stopping: false, error: null, waiting: null, offices: [], unlisted: null, tickets: null };
const base: Json = { id: "T-1", title: "Notes", type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", questions: [], answers: [], saved: [], shipsItself: false, kept: null, limit: null };
const note = (status: string) => [{ at: "2026-12-20T00:00:00Z", status, note: "Note." }];
const done = { ...base, status: "needs-approval", column: "you", run: "r1", history: note("needs-approval") };
const ask = { first: true, files: ["backend/.env"], held: ["web/.env"], start: "npm run dev", url: "http://localhost:3000", fromSettings: false, install: null };

async function open(ticket: Json, answer: (method: string, body: Json | undefined) => Json) {
  const w = await appWindow((method, path, body) => {
    if (path === "/api/projects") return [project];
    if (path.endsWith("/tickets")) return { tickets: [ticket], line: [], labels: {}, autoShip: false, checkoutBusy: false };
    if (path.endsWith("/try")) return answer(method, body);
    if (path.endsWith("/push")) return { branch: "main", head: "a", commits: [], remote: { name: "origin", url: "https://github.com/me/shop.git" } };
    if (path.endsWith("/deploy")) return { command: null };
    if (path.includes("/changes")) return { files: [], diff: "", by: {}, target: "main", qa: null, warnings: [] };
    return path.includes("/office/api/runs") ? [] : {};
  }, { stored: { "aic.project": "p1" } });
  await w.press("nav", { "data-view": "tickets" });
  await w.press("tkboard", { "data-open": "T-1" }, "li");
  const press = async (what: string) => {
    const b: Json = { disabled: false, hasAttribute: (k: string) => k === "data-try", getAttribute: (k: string) => ({ "data-try": what, "data-run": "r1" })[k] ?? null };
    b.closest = (q: string) => (q.includes("data-try") ? b : null);
    await w.fire("document", "click", b);
  };
  const posts = () => w.calls.filter((c) => c.path.endsWith("/try") && c.method !== "GET").map((c) => [c.method, c.body]);
  return { ...w, press, posts, box: () => w.$("tklist").innerHTML as string };
}

describe("Try it on the ticket", () => {
  it("sits behind More, asks once with the keys and the database named, and turns into Stop", async () => {
    let state: Json | null = null;
    const w = await open(done, (method, body) => {
      if (method === "POST" && !body!.ok) return { trial: null, ask };
      if (method === "POST") state = { run: "r1", ticket: "T-1", state: "starting", url: ask.url, files: [], note: null, output: "" };
      if (method === "DELETE") state = null;
      return { trial: state, ask: null };
    });
    expect(w.box()).toMatch(/>Keep<\/button><button data-act="close"[^>]*>Throw it away<[^]*<summary>More<\/summary>[^]*data-try="start" data-run="r1"[^>]*>Try it</);
    await w.press("start");
    expect(w.$("trybox").hidden).toBe(false);
    const said = w.$("tryasks").innerHTML;
    for (const part of ["with your keys and your database", "same database as your own copy", "<code>backend/.env</code>", "Not borrowed: <code>web/.env</code>"]) expect(said).toContain(part);
    expect([w.$("trystart").value, w.$("tryurl").value]).toEqual(["npm run dev", "http://localhost:3000"]);

    w.$("trystart").value = "npm start";
    await w.fire("tryform", "submit");
    expect(w.posts()).toEqual([["POST", { run: "r1" }], ["POST", { ok: true, run: "r1", start: "npm start", url: "http://localhost:3000" }]]);
    expect(w.$("trybox").hidden).toBe(true);
    expect(w.box()).toContain("Starting this version of your app");
    state = { ...state!, state: "running", files: ["backend/.env"] };
    await w.tick();
    expect(w.box()).toMatch(/>Keep<\/button><button type="button" data-try="stop"[^>]*>Stop</);
    expect(w.box()).toContain('Running at <a href="http://localhost:3000"');
    expect(w.box()).toContain("Borrowed until you stop it: <code>backend/.env</code>");
    await w.press("stop");
    expect(w.box()).toMatch(/data-try="start"/);
  });

  it("shows why it didn't start with what it printed, escaped, and a way to change the command", async () => {
    const w = await open(done, (method, body) => (body?.change ? { trial: null, ask: { ...ask, first: false } } : { trial: { run: "r1", state: "failed", url: "", files: [], note: "`npm run dev` stopped <early>.", output: "<b>boom</b>" } }));
    expect(w.box()).toContain("npm run dev stopped &lt;early&gt;.");
    expect(w.box()).toContain("&lt;b&gt;boom&lt;/b&gt;");
    await w.press("change");
    expect(w.$("trybox").hidden).toBe(false);
    expect(w.$("tryasks").innerHTML).not.toContain("your database");
  });

  it("isn't there while the ticket still works", async () => {
    const w = await open({ ...done, status: "in-progress", column: "building", limit: { used: 3, of: 5 } }, () => ({ trial: null }));
    expect(w.box()).not.toContain("data-try");
    // The live limit is, on the ticket and on its card on the board.
    for (const html of [w.box(), w.$("tkboard").innerHTML]) expect(html).toContain("3% of its 5% used");
  });

  it("names the limit in full with the brake off, and nothing before the first number", async () => {
    const at = async (limit: Json | null) => (await open({ ...done, status: "in-progress", column: "building", limit }, () => ({ trial: null }))).box();
    expect(await at({ used: 3, of: null })).toContain("3% of your 5-hour limit used");
    expect(await at(null)).not.toContain("tklimit");
  });
});

describe("plainer words", () => {
  it("are on every screen that had the old ones", () => {
    const old = /the baton\b|>baton<|All phases|review findings|Your checkout|on the branch|start from a preset|team preset|usage preset/i;
    const shown = (page: string) => page.replace(/^\s*(\/\/|\/?\*).*$/gm, "");
    expect(old.exec(shown(APP_PAGE))?.[0]).toBeUndefined();
    expect(old.exec(shown(OFFICE_PAGE))?.[0]).toBeUndefined();
    for (const words of ["Waiting for their turn", "Got the work from ", "handed the work to ", ">working now<", "All steps done", "fixing what the review found"]) expect(OFFICE_PAGE).toContain(words);
    for (const words of ["Your project folder is in use", "the rest is in the ticket's copy", "Start with a ready-made team", "Send to <b>"]) expect(APP_PAGE).toContain(words);
  });
});
