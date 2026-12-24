import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { officeOn, tempGitRepo, ticketForm } from "./helpers.js";
import { commandWords, LiveSteps, LiveWatch, type LiveNote } from "../src/core/live.js";

const tool = (name: string, input: object = {}, id = name, parent: string | null = null) =>
  JSON.stringify({ type: "assistant", parent_tool_use_id: parent, message: { id: "m" + id, content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, parent: string | null = null) => JSON.stringify({ type: "user", parent_tool_use_id: parent, message: { content: [{ type: "tool_result", tool_use_id: id, content: "SECRET OUTPUT" }] } });
const codex = (type: string, item: object) => JSON.stringify({ type, item });

function notes(lines: string[], names: Record<string, string> = {}): LiveNote[] {
  const out: LiveNote[] = [];
  const watch = new LiveWatch((n) => out.push(n), (id) => names[id] ?? null);
  lines.forEach((l) => watch.feed(l));
  return out;
}
const words = (lines: string[], names?: Record<string, string>) => notes(lines, names).map((n) => (n.who ? `${n.who}: ` : "") + n.text);

describe("the live line, from Claude Code's stream", () => {
  it("says in plain words what it does", () => {
    expect(words([tool("Read", { file_path: "/w/src/pages/login.tsx" }), tool("Grep", { pattern: "x" }), tool("Edit", { file_path: "C:\\w\\src\\login.tsx", old_string: "a", new_string: "b" }), tool("Write", { file_path: "new.css", content: "x" }), tool("Bash", { command: "npm test -- login" })]))
      .toEqual(["Reading login.tsx", "Searching the code", "Editing login.tsx", "Writing new.css", "Running the tests"]);
  });

  it("is thinking between two steps, and busy while an edit or a command goes on", () => {
    expect(notes([tool("Bash", { command: "sleep 9" }, "a"), tool("Read", { file_path: "x.ts" }, "b"), result("b"), result("a")]).map((n) => [n.text, n.busy]))
      .toEqual([["Running a command", true], ["Reading x.ts", true], ["Thinking", false]]);
  });

  it("says whose step it is when a worker does it", () => {
    const got = words([tool("Agent", { subagent_type: "qa", prompt: "check" }, "t1"), tool("Bash", { command: "git diff main" }, "g", "t1"), result("g", "t1"), result("t1")], { qa: "Quinn" });
    expect(got).toEqual(["Handing work to Quinn", "Quinn: Reading the changes", "Quinn: Thinking", "Thinking"]);
  });

  it("never shows a command, what a step gave back or what is in a file", () => {
    const said = JSON.stringify(notes([
      tool("Bash", { command: "PGPASSWORD=hunter2secret psql -c 'select 1'", description: "use hunter2secret" }, "a"), result("a"),
      tool("Edit", { file_path: "a.ts", old_string: "hunter2secret", new_string: "hunter2secret" }, "b"),
      tool("mcp__db__hunter2secret", { q: "hunter2secret" }, "c"),
      tool("Agent", { subagent_type: "hunter2secret", description: "hunter2secret" }, "d"),
      tool("WebFetch", { url: "https://x.y/?token=hunter2secret" }, "e"),
      tool("Skill", { skill: "hunter2secret" }, "f"),
    ]));
    expect(said).not.toContain("hunter2secret");
    expect(said).not.toContain("SECRET OUTPUT");
  });

  it("hides a file name that looks like a key or a password", () => {
    for (const name of [`sk-ant-${"a1B2".repeat(8)}`, `ghp_${"a1B2c3".repeat(6)}.txt`, "password=hunter2secret.txt", `AKIA${"ABCD".repeat(4)}`]) {
      expect(words([tool("Read", { file_path: `/w/${name}` })])).toEqual(["Reading a file"]);
    }
    expect(words([tool("Read", { file_path: "/w/password-reset.tsx" })])).toEqual(["Reading password-reset.tsx"]);
  });

  it("puts up with lines it can't read", () => {
    expect(notes(["", "{", "null", "7", '{"type":"assistant"}', '{"type":"assistant","message":{"content":[null]}}', tool("Read", {})]).at(-1)!.text).toBe("Reading a file");
  });
});

describe("the live line, from Codex's events", () => {
  it("says what it does, and which files it changed", () => {
    expect(words([
      JSON.stringify({ type: "turn.started" }),
      codex("item.started", { id: "1", type: "command_execution", command: "bash -lc 'cd app && npm test'", status: "in_progress" }),
      codex("item.completed", { id: "1", type: "command_execution", command: "bash -lc 'cd app && npm test'", aggregated_output: "SECRET OUTPUT", status: "completed" }),
      codex("item.completed", { id: "2", type: "file_change", changes: [{ path: "/w/src/login.tsx", kind: "update" }] }),
      codex("item.completed", { id: "3", type: "file_change", changes: [{ path: "a" }, { path: "b" }] }),
      codex("item.started", { id: "4", type: "web_search", query: "x" }),
      codex("item.completed", { id: "5", type: "reasoning", text: "SECRET OUTPUT" }),
    ])).toEqual(["Thinking", "Running the tests", "Thinking", "Editing login.tsx", "Editing 2 files", "Searching the web", "Thinking"]);
  });
});

describe("the kind of a command", () => {
  it.each([
    ["npm run test:unit", "Running the tests"], ["cd web && pnpm vitest run", "Running the tests"], ["npx playwright test", "Running the tests"], ["python -m pytest -q", "Running the tests"],
    ["cat jest.config.js", "Reading the code"], ["sed -n 1,20p a.ts", "Reading the code"], ["rg password src", "Searching the code"], ["ls | head", "Searching the code"],
    ["git diff main...HEAD", "Reading the changes"], ["git add .", "Using git"], ["npx tsc --noEmit", "Checking the code"], ["npm run lint", "Checking the code"],
    ["npm ci", "Installing packages"], ["CI=1 npm run build", "Building the app"], ["curl https://x", "Running a command"],
    ['"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "Get-Content a.ts"', "Reading the code"], ["/bin/zsh -lc \"npm test\"", "Running the tests"], ["powershell.exe -Command 'npm test'", "Running the tests"],
  ])("%s", (command, said) => expect(commandWords(command)).toBe(said));
});

describe("what a ticket shows", () => {
  const at = (n: number) => new Date(2026, 0, 1, 10, 0, n).toISOString();
  it("keeps the last 10 steps, each once, and leaves the thinking in between out", () => {
    const s = new LiveSteps();
    for (let i = 0; i < 14; i++) {
      s.add({ who: null, text: `Reading ${i}.ts`, busy: true }, at(i * 2));
      s.add({ who: null, text: "Thinking", busy: false, between: true }, at(i * 2 + 1));
    }
    const v = s.view();
    expect(v.now).toBe("Thinking. Last step: Reading 13.ts");
    expect(v.steps).toHaveLength(10);
    expect(v.steps[0]).toEqual({ at: at(26), text: "Reading 13.ts" });
    s.add({ who: null, text: "Reading 13.ts", busy: true }, at(30));
    expect(s.view().steps.filter((x) => x.text === "Reading 13.ts")).toHaveLength(1);
    expect(s.view().now).toBe("Reading 13.ts");
  });

  it("names the worker on its step", () => {
    const s = new LiveSteps();
    s.add({ who: "Quinn", text: "Reading the changes", busy: true }, at(0));
    expect(s.view()).toMatchObject({ now: "Quinn: reading the changes", by: { Quinn: "Reading the changes" } });
  });
});

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

const everyFile = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? everyFile(join(dir, f)) : [join(dir, f)]));

describe("the app while a ticket works", () => {
  it("answers with the live line, gives it to the office's desks, and saves it nowhere", async () => {
    const dir = tempGitRepo(), seen: any[] = [];
    let cookie = "";
    const get = async (path: string) => (await fetch(new URL(path, o.app.launchUrl), { headers: { cookie } })).json() as Promise<any>;
    const o = await officeOn(dir, async (call, req, nth) => {
      if (call !== "build" || nth > 1) return;
      req.onLine!(tool("Edit", { file_path: "/w/only-seen-live.tsx" }));
      seen.push(await get(`/api/projects/${o.id}/live`));
      const run = (await o.runs())[0]!.id;
      seen.push((await get(`/p/${o.id}/office/api/runs/${run}`)).live);
    });
    apps.push(o.app);
    cookie = (await fetch(o.app.launchUrl, { redirect: "manual" })).headers.get("set-cookie")!.split(";")[0]!;
    await o.engine.createTicket(o.id, ticketForm);
    await o.engine.settle(o.id);
    expect(seen[0]["T-1"]).toMatchObject({ now: "Editing only-seen-live.tsx", steps: [{ text: "Editing only-seen-live.tsx" }] });
    expect(Object.values(seen[1].by)).toContain("Editing only-seen-live.tsx");
    expect(await get(`/api/projects/${o.id}/live`)).toEqual({});
    for (const f of everyFile(join(dir, ".ai-connectors"))) expect(readFileSync(f, "utf8"), f).not.toContain("only-seen-live");
  });
});

describe("the window", () => {
  const ticket = (column: string, status: string) => ({ id: "T-1", title: "Notes", type: "feature", description: "d", acceptance: ["a"], area: "", priority: "normal", questions: [], answers: [], saved: [], shipsItself: false, kept: null, limit: null, status, column, run: "r1", history: [{ at: "2026-12-20T00:00:00Z", status, note: "Note." }] });
  const open = async (t: object) => {
    const w = await appWindow((_m, path) =>
      path === "/api/projects" ? [{ id: "p1", name: "Shop", path: "/shop", exists: true, setUp: true, offices: [] }]
        : path.endsWith("/tickets") ? { tickets: [t], line: [], labels: {} } : path.includes("/office/api/runs") ? [] : {}, { stored: { "aic.project": "p1" } });
    await w.press("nav", { "data-view": "tickets" });
    await w.press("tkboard", { "data-open": "T-1" }, "li");
    return w;
  };

  it("has a place for the line on a working ticket, and asks for it", async () => {
    const w = await open(ticket("building", "in-progress"));
    for (const id of ["tklist", "tkboard"]) expect(w.$(id).innerHTML).toContain('data-live="T-1"');
    expect(w.calls.some((c) => c.path === "/api/projects/p1/live")).toBe(true);
  });

  it("has none, and doesn't ask, once the ticket waits for you", async () => {
    const w = await open(ticket("you", "needs-go-ahead"));
    expect(w.$("tklist").innerHTML).not.toContain("data-live");
    expect(w.calls.some((c) => c.path.endsWith("/live"))).toBe(false);
  });
});
