import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeAdapter } from "../src/adapters/claude.js";
import { CodexAdapter } from "../src/adapters/codex.js";
import { afterEach, describe, expect, it } from "vitest";
import { initCommand, officesCommand, teamCommand } from "../src/cli/commands.js";
import { RunStore } from "../src/core/store.js";
import { TicketStore } from "../src/core/tickets.js";
import { parseRecipe, recipeToYaml } from "../src/core/recipe.js";
import type { StepRequest } from "../src/adapters/types.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { APP_PAGE } from "../src/desktop/ui.js";
import type { StepOutcome } from "../src/adapters/types.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const KEY = "test-key-123";

interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A raw request, so tests can send any Host, Origin or cookie they like. */
function call(
  path: string,
  opts: { method?: string; body?: unknown; host?: string; origin?: string | null; cookie?: string | null; type?: string } = {},
): Promise<Res> {
  const url = new URL(app!.origin);
  const headers: Record<string, string> = { host: opts.host ?? url.host };
  if (opts.cookie !== null) headers.cookie = opts.cookie ?? `aic_key=${KEY}`;
  if (opts.origin !== null && opts.method && opts.method !== "GET") headers.origin = opts.origin ?? app!.origin;
  let data: string | undefined;
  if (opts.body !== undefined) {
    data = JSON.stringify(opts.body);
    headers["content-type"] = opts.type ?? "application/json";
  }
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: Number(url.port), path, method: opts.method ?? "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const json = (r: Res) => JSON.parse(r.body) as any;

function quickAgents() {
  // A quick ask: Codex builds it, Claude reviews it once.
  const claude = new FakeAgent("claude").then(ok(review()));
  const codex = new FakeAgent("codex").then(ok(work({ summary: "Fixed the typo", lessons: ["Run the linter before committing"] })));
  return { claude, codex };
}

async function open(adapters = quickAgents()) {
  app = await startApp({ configDir: tempDir(), key: KEY, adapters: () => adapters });
  return adapters;
}

async function addRepo(setUp = true) {
  const dir = tempGitRepo();
  if (setUp) await initCommand(dir, { classic: true }, () => {});
  const r = await call("/api/projects", { method: "POST", body: { path: dir } });
  expect(r.status).toBe(200);
  return { dir, id: json(r).id as string };
}

describe("desktop app server", () => {
  it("swaps the one-time key for a cookie the window keeps", async () => {
    await open();
    const first = await call(`/?key=${KEY}`, { cookie: null });
    expect(first.status).toBe(303);
    expect(first.headers.location).toBe("/");
    expect(String(first.headers["set-cookie"])).toContain(`aic_key=${KEY}; HttpOnly; SameSite=Strict`);

    const page = await call("/");
    expect(page.status).toBe(200);
    expect(page.body).toContain("Add a project folder");
    expect(String(page.headers["content-security-policy"])).toContain("default-src 'self'");
    expect(app!.launchUrl).toBe(`${app!.origin}/?key=${KEY}`);
  });

  it("turns away a wrong key, a missing cookie, another host and another origin", async () => {
    await open();
    expect((await call("/?key=nope", { cookie: null })).status).toBe(403);
    expect((await call("/api/projects", { cookie: null })).status).toBe(401);
    expect((await call("/api/projects", { cookie: "aic_key=wrong" })).status).toBe(401);
    expect((await call("/api/projects", { host: "evil.example:80" })).status).toBe(403);
    expect((await call("/api/projects", { method: "POST", body: { path: "/" }, origin: "http://evil.example" })).status).toBe(403);
    expect((await call("/api/projects", { method: "POST", body: { path: "/" }, origin: null })).status).toBe(403);
    expect((await call("/api/projects", { method: "POST", body: { path: "/" }, type: "text/plain" })).status).toBe(415);
  });

  it("adds a project once, lists it, and refuses a folder that isn't there", async () => {
    await open();
    const { dir, id } = await addRepo(false);
    expect((await call("/api/projects", { method: "POST", body: { path: dir } })).status).toBe(200);
    const list = json(await call("/api/projects"));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, path: dir, exists: true, setUp: false, running: null });
    const bad = await call("/api/projects", { method: "POST", body: { path: join(dir, "nope") } });
    expect(bad.status).toBe(400);
    expect(json(bad).error).toBeTruthy();
    expect((await call("/api/projects/0123456789ab/settings")).status).toBe(404);
  });

  it("sets up a project from the app", async () => {
    await open();
    const { dir, id } = await addRepo(false);
    const r = await call(`/api/projects/${id}/setup`, { method: "POST", body: {} });
    expect(r.status).toBe(200);
    expect(existsSync(join(dir, "ai-connectors.yaml"))).toBe(true);
    expect(json(await call("/api/projects"))[0].setUp).toBe(true);
  });

  it("saves agents and models to ai-connectors.yaml, and refuses a model from the other side", async () => {
    await open();
    const { dir, id } = await addRepo();
    const s = json(await call(`/api/projects/${id}/settings`));
    expect(s.models.claude).toContain("haiku");
    expect(s.models.codex).toContain("luna");
    expect(s.models.catalog.claude.map((f: { name: string }) => f.name)).toEqual(expect.arrayContaining(["Haiku", "Sonnet", "Opus"]));
    expect(s.models.efforts.claude).toEqual(["low", "medium", "high", "xhigh", "max"]);
    s.recipe.agents.claude.model = "opus:xhigh";
    expect((await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } })).status).toBe(200);
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toContain("model: opus:xhigh");
    s.recipe.agents.claude.model = "haiku";
    s.recipe.agents.codex.helpers = 1;
    s.recipe.agents.codex.helperModels = ["luna"];
    const saved = await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } });
    expect(saved.status).toBe(200);
    const yaml = readFileSync(join(dir, "ai-connectors.yaml"), "utf8");
    expect(yaml).toContain("model: haiku");
    expect(yaml).toContain("helpers: 1");

    s.recipe.agents.claude.model = "luna";
    const wrong = await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } });
    expect(wrong.status).toBe(400);
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toContain("model: haiku");
  });

  it("offers the software team preset, which saves with its job titles", async () => {
    await open();
    const { dir, id } = await addRepo();
    const s = json(await call(`/api/projects/${id}/settings`));
    const preset = s.presets.software;
    expect(preset.team.members.map((m: { name: string }) => m.name)).toEqual(["PM", "Frontend", "Backend", "Designer", "QA", "DevOps"]);
    expect(preset.suggestions.PM.map((k: { name: string }) => k.name)).toEqual(expect.arrayContaining(["brainstorming", "writing-plans"]));
    s.recipe.team = preset.team;
    expect((await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } })).status).toBe(200);
    const yaml = readFileSync(join(dir, "ai-connectors.yaml"), "utf8");
    expect(yaml).toContain("title: Frontend developer");
    expect(json(await call(`/api/projects/${id}/settings`)).recipe.team.leadPlanner).toBe("PM");
  });

  it("offers the low-usage preset and saves token saving with it", async () => {
    await open();
    const { dir, id } = await addRepo();
    const s = json(await call(`/api/projects/${id}/settings`));
    const preset = s.presets.softwareLean;
    expect(preset.team.maxAtOnce).toBe(1);
    expect(preset.team.members.find((m: { name: string }) => m.name === "PM").model).toBe("opus:medium");
    s.recipe.team = preset.team;
    s.recipe.saving = { on: true, runTokens: 300000 };
    expect((await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } })).status).toBe(200);
    const yaml = readFileSync(join(dir, "ai-connectors.yaml"), "utf8");
    expect(yaml).toContain("runTokens: 300000");
    expect(json(await call(`/api/projects/${id}/settings`)).recipe.saving).toEqual({ on: true, runTokens: 300000, lightStart: false, oneSession: false });
  });

  it("keeps each project's office design with the app, not in the project folder", async () => {
    await open();
    const { dir, id } = await addRepo();
    const at = `/p/${id}/office/api/design`;
    expect(json(await call(at))).toBeNull();
    const design = { theme: "night", classic: false, room: "big", items: [{ k: "plant", x: 1.234, z: -2, r: 5 }, { k: "<b>", x: 0, z: 0 }], desks: { claude: [-2, 1], evil: [0, 0] } };
    expect((await call(at, { method: "PUT", body: design, origin: "http://evil.example" })).status).toBe(403);
    const saved = await call(at, { method: "PUT", body: design });
    expect(saved.status).toBe(200);
    expect(json(saved)).toEqual({ theme: "night", classic: false, room: "big", items: [{ k: "plant", x: 1.23, z: -2, r: 1 }], desks: { claude: [-2, 1] }, rooms: [], main: { name: "", about: "" } });
    // A design saved before rooms could grow comes back as one that grows with the team.
    expect(json(await call(at, { method: "PUT", body: { theme: "night" } }))).toMatchObject({ room: "auto" });
    await call(at, { method: "PUT", body: design });
    expect(json(await call(at))).toEqual(json(saved));
    expect(existsSync(join(dir, ".ai-connectors", "office"))).toBe(false);
    expect((await call(at, { method: "PUT", body: [1, 2] })).status).toBe(400);
    expect((await call(at, { method: "DELETE" })).status).toBe(405);
    expect((await call(`/p/${"0".repeat(12)}/office/api/design`)).status).toBe(404);
  });

  it("answers the first-run check with each tool's version", async () => {
    await open();
    const r = json(await call("/api/tools"));
    expect(r.ok).toBe(true);
    expect(r.tools.slice(0, 2).map((t: { version: string }) => t.version)).toEqual(["fake-claude 1.0", "fake-codex 1.0"]);
    expect((await call("/api/tools", { cookie: null })).status).toBe(401);
  });

  it("marks ai-connectors' own folder, and removes a project from the list without touching its files", async () => {
    await open();
    const dir = tempDir();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "ai-connectors" }));
    const added = json(await call("/api/projects", { method: "POST", body: { path: dir } }));
    const listed = json(await call("/api/projects"));
    expect(listed.find((p: { id: string }) => p.id === added.id)).toMatchObject({ isApp: true, setUp: false });
    const { id: mine } = await addRepo();
    expect(json(await call("/api/projects")).find((p: { id: string }) => p.id === mine).isApp).toBe(false);
    expect((await call(`/api/projects/${added.id}`, { method: "DELETE" })).status).toBe(200);
    expect(json(await call("/api/projects")).map((p: { id: string }) => p.id)).toEqual([mine]);
    expect(existsSync(join(dir, "package.json"))).toBe(true);
    for (const id of ['id="st-pick"', 'id="isapp"', 'id="removeproj"', 'id="ppath"']) expect(APP_PAGE).toContain(id);
  });

  it("browses and searches folders for the project finder", async () => {
    const home = tempDir();
    mkdirSync(join(home, "Desktop", "shop-site", ".git"), { recursive: true });
    mkdirSync(join(home, "Desktop", "photos"), { recursive: true });
    app = await startApp({ configDir: tempDir(), key: KEY, adapters: () => quickAgents(), home });
    const start = json(await call("/api/folders"));
    expect(start.places.map((p: { label: string }) => p.label).slice(0, 2)).toEqual(["Home", "Desktop"]);
    expect(start.listing).toBeNull();
    const desk = json(await call(`/api/folders?path=${encodeURIComponent(join(home, "Desktop"))}`));
    expect(desk.listing.folders.map((f: { name: string; git: boolean }) => [f.name, f.git])).toEqual([["shop-site", true], ["photos", false]]);
    expect((await call(`/api/folders?path=${encodeURIComponent(join(home, "gone"))}`)).status).toBe(404);
    const found = json(await call("/api/folders/search?q=shop"));
    expect(found.folders).toEqual([{ name: "shop-site", path: join(home, "Desktop", "shop-site"), git: true }]);
    expect((await call("/api/folders?path=%2F", { cookie: null })).status).toBe(401);
    expect(APP_PAGE).toContain('id="finder"');
    expect(APP_PAGE).not.toContain('id="pathbox"');
    // A path pasted in the box is what Add this folder adds, even before Enter opened it.
    expect(APP_PAGE).toContain("if (looksLikePath(q)) return pickFolder(q);");
    expect(APP_PAGE).toContain('if (looksLikePath(q)) { $("findhere").disabled = false;');
  });

  it("shows, edits and adds to the shared memory, and keeps edits inside the memory folder", async () => {
    await open();
    const { dir, id } = await addRepo();
    const mem = json(await call(`/api/projects/${id}/memory`));
    expect(mem.files.map((f: { name: string }) => f.name)).toContain("Conventions.md");

    const add = await call(`/api/projects/${id}/memory`, { method: "POST", body: { text: "Use pnpm, not npm", kind: "rule" } });
    expect(add.status).toBe(200);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("Use pnpm, not npm");

    const edit = await call(`/api/projects/${id}/memory/Conventions.md`, { method: "PUT", body: { text: "# Conventions\n\n- Tabs, not spaces\n" } });
    expect(edit.status).toBe(200);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("Tabs, not spaces");

    for (const name of ["..%2F..%2Fevil.md", "notes.txt", "%2Etmp.md"]) {
      expect((await call(`/api/projects/${id}/memory/${name}`, { method: "PUT", body: { text: "x" } })).status).toBe(400);
    }
    expect(existsSync(join(dir, ".ai-connectors", "evil.md"))).toBe(false);

    // Search, who changed what, notes that disagree, and undo.
    await call(`/api/projects/${id}/memory`, { method: "POST", body: { text: "Use npm ci in CI builds", kind: "lesson" } });
    const found = json(await call(`/api/projects/${id}/memory/search?q=${encodeURIComponent("tabs")}`));
    expect(found.total).toBe(1);
    expect(found.hits[0]).toMatchObject({ file: "Memory/Conventions.md", kind: "memory" });
    expect((await call(`/api/projects/${id}/memory/search?q=`)).status).toBe(400);

    const after = json(await call(`/api/projects/${id}/memory`));
    expect(after.history.map((c: { who: string }) => c.who)).toEqual(["you", "you", "you"]);
    expect(after.history[1].what).toMatch(/^Edited Conventions/);
    const last = after.history[0];
    expect(last.canUndo).toBe(true);
    expect((await call(`/api/projects/${id}/memory/undo`, { method: "POST", body: { id: last.id }, origin: "http://evil.example" })).status).toBe(403);
    const undone = await call(`/api/projects/${id}/memory/undo`, { method: "POST", body: { id: last.id } });
    expect(undone.status).toBe(200);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).not.toContain("npm ci");
    expect((await call(`/api/projects/${id}/memory/undo`, { method: "POST", body: { id: last.id } })).status).toBe(400);
  });

  it("runs a quick ask, shows it in that project's office, and allows one run at a time", async () => {
    const agents = await open();
    const { id } = await addRepo();
    const started = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Fix the typo", quick: true, here: true } });
    expect(started.status).toBe(200);
    const run = json(started).run as string;
    const again = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Another", quick: true } });
    expect([200, 409]).toContain(again.status);
    if (again.status === 200) throw new Error("a second run started while the first was going");

    await app!.engine.settle(id);
    expect(agents.codex.calls).toHaveLength(1);
    expect(agents.claude.calls).toHaveLength(1);

    const office = await call(`/p/${id}/office/`);
    expect(office.status).toBe(200);
    const runs = json(await call(`/p/${id}/office/api/runs`));
    expect(runs[0]).toMatchObject({ id: run, status: "done" });
    expect((await call(`/p/${id}/office/api/runs/${encodeURIComponent(run)}`)).status).toBe(200);
    expect((await call(`/p/${id}/office`)).status).toBe(301);

    const mem = json(await call(`/api/projects/${id}/memory`));
    const lessons = mem.files.find((f: { name: string }) => f.name === "Lessons.md");
    expect(lessons.text).toContain("Run the linter before committing");
  });

  it("chats as one AI: a change gets a plan to approve first, then the changes to keep", async () => {
    const claude = new FakeAgent("claude").then(ok(work({ summary: "It's in `src/app.ts`." })), ok(review([], "Fine.")));
    const codex = new FakeAgent("codex").then(
      ok(work({ summary: "Here's how I'd do it.", plan: "1. Add a null check in src/app.ts" })),
      ok(work({ summary: "Redid the plan.", plan: "1. Use optional chaining in src/app.ts" })),
      (req) => {
        writeFileSync(join(req.cwd, "app.ts"), "export const start = (x?: { go(): void }) => x?.go();\n");
        return ok(work({ summary: "Added the check.", filesChanged: ["app.ts"] }));
      },
    );
    await open({ claude, codex });
    // As the chat worked before changes became tickets: a plan it left waiting still goes all the way.
    Object.assign(app!.engine, { chatToTicket: async () => null });
    const { dir, id } = await addRepo();

    const first = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "Where does the app start?" } });
    expect(first.status).toBe(200);
    const convId = json(first).conversation as string;
    await app!.engine.settle(id);

    const second = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "Add a null check there", conversation: convId } });
    expect(second.status).toBe(200);
    const run = json(second).run as string;
    const busy = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "and another", conversation: convId } });
    expect([200, 409]).toContain(busy.status);
    if (busy.status === 200) throw new Error("a second message started while the first was going");
    await app!.engine.settle(id);

    // The plan waits for you, and nothing has touched a file yet.
    let runs = json(await call(`/p/${id}/office/api/runs`));
    expect(runs[0]).toMatchObject({ id: run, status: "paused", approval: { plan: "1. Add a null check in src/app.ts" } });
    let d = json(await call(`/api/projects/${id}/chat?conversation=${convId}`));
    expect(d.current.turns[3].text).toContain("Here's the plan:");
    expect(d.current.turns[3].text).toContain("Nothing has changed in your files yet.");
    expect(codex.calls).toHaveLength(1);
    expect(codex.calls[0]!.access).toBe("read");
    expect(codex.calls[0]!.prompt).toContain("Person: Where does the app start?");

    // Saying what to change sends the plan back to the planner.
    expect((await call(`/api/projects/${id}/approve`, { method: "POST", body: { run, feedback: "Use optional chaining instead" } })).status).toBe(200);
    await app!.engine.settle(id);
    expect(codex.calls[1]!.prompt).toContain("Use optional chaining instead");
    runs = json(await call(`/p/${id}/office/api/runs`));
    expect(runs[0]).toMatchObject({ status: "paused", approval: { plan: "1. Use optional chaining in src/app.ts" } });

    // A plain yes in the chat approves it, and the team builds it on its own branch.
    expect((await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "Yes, looks good", conversation: convId } })).status).toBe(200);
    await app!.engine.settle(id);
    d = json(await call(`/api/projects/${id}/chat?conversation=${convId}`));
    expect(d.pending).toBeNull();
    expect(d.conversations).toHaveLength(1);
    expect(d.current.turns.map((t: { from: string; agent?: string }) => `${t.from}:${t.agent ?? ""}`)).toEqual([
      "you:", "ai:claude", "you:", "ai:codex", "you:", "ai:codex", "you:", "ai:codex",
    ]);
    expect(d.current.turns[7].text).toContain("Claude checked it: Fine.");
    runs = json(await call(`/p/${id}/office/api/runs`));
    expect(runs[0]).toMatchObject({ id: run, status: "done", branch: `ai-connectors/${run}`, changes: null });
    expect(existsSync(join(dir, "app.ts"))).toBe(false);

    const changes = json(await call(`/api/projects/${id}/changes?run=${encodeURIComponent(run)}`));
    expect(changes.target).toBe("main");
    expect(changes.files).toEqual([{ path: "app.ts", added: 1, removed: 0, status: "added" }]);
    expect(changes.diff).toContain("+export const start");

    // Keeping merges it into your branch, and the decisions land in the vault.
    const kept = await call(`/api/projects/${id}/keep`, { method: "POST", body: { run } });
    expect(kept.status).toBe(200);
    expect(json(kept)).toMatchObject({ target: "main", files: 1 });
    expect(readFileSync(join(dir, "app.ts"), "utf8")).toContain("x?.go()");
    runs = json(await call(`/p/${id}/office/api/runs`));
    expect(runs[0]).toMatchObject({ branch: null, changes: { kept: true, target: "main" } });
    const decisions = readFileSync(join(dir, ".ai-connectors", "brain", "AI Office", "Decisions.md"), "utf8");
    expect(decisions).toContain("Plan sent back with changes: Use optional chaining instead");
    expect(decisions).toContain("Plan approved:");
    expect(decisions).toContain(`Kept the changes from ai-connectors/${run}: merged into main`);
    expect((await call(`/api/projects/${id}/keep`, { method: "POST", body: { run } })).status).toBe(409);

    expect((await call(`/api/projects/${id}/chat?conversation=20990101-000000-abcdef`)).status).toBe(404);
    expect((await call(`/api/projects/${id}/chat?conversation=..%2F..%2Fx`)).status).toBe(404);
    expect((await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "  " } })).status).toBe(400);
    expect((await call(`/api/projects/${id}/changes?run=..%2Fx`)).status).toBe(404);
  });

  it("throws a run's changes away without touching your files, and points the memory at your own vault", async () => {
    const claude = new FakeAgent("claude").then(ok(review([], "Fine.")));
    const codex = new FakeAgent("codex").then(
      ok(work({ summary: "Plan.", plan: "1. Add notes.txt" })),
      (req) => {
        writeFileSync(join(req.cwd, "notes.txt"), "hello\n");
        return ok(work({ summary: "Added notes." }));
      },
    );
    await open({ claude, codex });
    const { dir, id } = await addRepo();
    const run = json(await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Add notes", quick: true, by: "codex" } })).run as string;
    await app!.engine.settle(id);
    // A quick task has no plan step, so it goes straight to the build.
    let runs = json(await call(`/p/${id}/office/api/runs`));
    expect(runs[0]).toMatchObject({ id: run, status: "done", approval: null });
    expect(codex.calls).toHaveLength(1);
    expect((await call(`/api/projects/${id}/approve`, { method: "POST", body: { run } })).status).toBe(409);

    const branch = runs[0].branch as string;
    expect(json(await call(`/api/projects/${id}/discard`, { method: "POST", body: { run } }))).toEqual({ ok: true });
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    expect(existsSync(join(dir, ".ai-connectors", "worktrees", run))).toBe(false);
    runs = json(await call(`/p/${id}/office/api/runs`));
    expect(runs[0]).toMatchObject({ branch: null, changes: { kept: false } });
    expect(readFileSync(join(dir, ".ai-connectors", "brain", "AI Office", "Decisions.md"), "utf8")).toContain(`Threw away the changes on ${branch}`);

    const vault = tempDir();
    mkdirSync(join(vault, ".obsidian"));
    const s = json(await call(`/api/projects/${id}/settings`));
    expect(s.brain.dir).toBe(join(dir, ".ai-connectors", "brain", "AI Office"));
    s.recipe.brain.vault = vault;
    expect((await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } })).status).toBe(200);
    const after = json(await call(`/api/projects/${id}/settings`));
    expect(after.brain).toEqual({ dir: join(vault, "AI Office"), vault, obsidian: true });
  });

  it("lets the agent that handles git write the commit message, and pushes only on your press", async () => {
    const claude = new FakeAgent("claude").then(
      ok(review([], "Fine.")),
      (req) => {
        expect(req.access).toBe("read");
        expect(req.prompt).toContain("Write the commit message");
        expect(req.prompt).toContain("+notes");
        return ok({ subject: "Add the notes file", body: "Keeps the meeting notes in one place.\n\nCo-authored-by: Claude <noreply@anthropic.com>" });
      },
    );
    const codex = new FakeAgent("codex").then((req) => {
      writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
      return ok(work({ summary: "Added notes.txt", filesChanged: ["notes.txt"] }));
    });
    await open({ claude, codex });
    const { dir, id } = await addRepo();
    const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
    // ai-connectors.yaml and the rest from setting up, committed so the checkout is clean.
    g("add", "-A");
    g("commit", "-q", "-m", "Set up ai-connectors");
    const remote = tempDir();
    execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
    g("remote", "add", "origin", remote);
    g("push", "-q", "-u", "origin", "main");

    const s = json(await call(`/api/projects/${id}/settings`));
    s.recipe.agents.claude.git = true;
    expect((await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } })).status).toBe(200);
    g("commit", "-q", "-am", "Claude handles git");
    expect(json(await call(`/api/projects/${id}/push`))).toMatchObject({ ahead: 1, upstream: "origin/main" });

    const started = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Add a notes file", quick: true } });
    const run = json(started).run as string;
    await app!.engine.settle(id);
    const kept = json(await call(`/api/projects/${id}/keep`, { method: "POST", body: { run } }));
    expect(kept).toMatchObject({ target: "main", files: 1, messageBy: "Claude", message: "Add the notes file\n\nKeeps the meeting notes in one place." });
    expect(g("log", "-1", "--format=%B")).not.toMatch(/Co-authored-by/i);
    expect(g("log", "-1", "--format=%s")).toBe("Add the notes file");

    // Nothing went to the remote on its own.
    const before = execFileSync("git", ["rev-parse", "main"], { cwd: remote }).toString().trim();
    const st = json(await call(`/api/projects/${id}/push`));
    expect(st.ahead).toBeGreaterThanOrEqual(2);
    expect(before).not.toBe(st.head);
    expect((await call(`/api/projects/${id}/push`, { method: "POST", body: { remote: "origin", branch: "main", head: "0".repeat(40) } })).status).toBe(409);
    const pushed = await call(`/api/projects/${id}/push`, { method: "POST", body: { remote: "origin", branch: "main", head: st.head } });
    expect(pushed.status).toBe(200);
    expect(json(pushed)).toMatchObject({ pushed: st.ahead, to: "origin/main" });
    expect(execFileSync("git", ["rev-parse", "main"], { cwd: remote }).toString().trim()).toBe(st.head);
    const decisions = readFileSync(join(dir, ".ai-connectors", "brain", "AI Office", "Decisions.md"), "utf8");
    expect(decisions).toContain("(commit message by Claude)");
    expect(decisions).toContain(`Pushed ${st.ahead} commits to origin/main (you)`);
  });

  it("says in the project list when a run waits on you, and keeps and pushes in one press", async () => {
    const claude = new FakeAgent("claude").then(ok(review([], "Fine.")));
    const codex = new FakeAgent("codex").then((req) => {
      writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
      return ok(work({ summary: "Added notes.txt", filesChanged: ["notes.txt"] }));
    });
    await open({ claude, codex });
    const { dir, id } = await addRepo();
    const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" }).toString().trim();
    g("add", "-A");
    g("commit", "-q", "-m", "Set up ai-connectors");
    const remote = tempDir();
    execFileSync("git", ["init", "-q", "--bare", "-b", "main"], { cwd: remote, stdio: "pipe" });
    g("remote", "add", "origin", remote);
    g("push", "-q", "-u", "origin", "main");
    const onRemote = () => execFileSync("git", ["rev-parse", "main"], { cwd: remote }).toString().trim();
    const listed = async () => (json(await call("/api/projects")) as Array<{ id: string; waiting: { kind: string } | null }>).find((p) => p.id === id)!;
    expect((await listed()).waiting).toBeNull();

    const run = json(await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Add a notes file", quick: true } })).run as string;
    await app!.engine.settle(id);
    expect((await listed()).waiting).toMatchObject({ kind: "keep" });

    // What you were shown has to match, or nothing is kept or pushed.
    const st = json(await call(`/api/projects/${id}/push`));
    const pushedBefore = onRemote();
    const stale = await call(`/api/projects/${id}/finish`, { method: "POST", body: { run, remote: "origin", branch: "main", head: "0".repeat(40) } });
    expect(stale.status).toBe(409);
    expect(json(stale).error).toMatch(/nothing was kept or pushed/);
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
    expect((await call(`/api/projects/${id}/finish`, { method: "POST", body: { run, remote: "origin" } })).status).toBe(400);

    const both = await call(`/api/projects/${id}/finish`, { method: "POST", body: { run, remote: "origin", branch: st.branch, head: st.head } });
    expect(both.status).toBe(200);
    expect(json(both)).toMatchObject({ status: "shipped", note: expect.stringMatching(/^Kept on main and pushed \d+ commits? to origin\/main\./) });
    // Git on Windows may check it out with \r\n.
    expect(readFileSync(join(dir, "notes.txt"), "utf8").trim()).toBe("notes");
    expect(onRemote()).not.toBe(pushedBefore);
    expect(onRemote()).toBe(g("rev-parse", "HEAD"));
    expect((await listed()).waiting).toBeNull();
  });

  it("keeps but doesn't push when there's nowhere to push to", async () => {
    const claude = new FakeAgent("claude").then(ok(review([], "Fine.")));
    const codex = new FakeAgent("codex").then((req) => {
      writeFileSync(join(req.cwd, "notes.txt"), "notes\n");
      return ok(work({ summary: "Added notes.txt", filesChanged: ["notes.txt"] }));
    });
    await open({ claude, codex });
    const { dir, id } = await addRepo();
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-am", "x", "--allow-empty"], { cwd: dir, stdio: "pipe" });
    const run = json(await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Add a notes file", quick: true } })).run as string;
    await app!.engine.settle(id);
    const st = json(await call(`/api/projects/${id}/push`));
    expect(st.blocked).toBeTruthy();
    const res = await call(`/api/projects/${id}/finish`, { method: "POST", body: { run, remote: "origin", branch: "main", head: st.head ?? "x" } });
    expect(res.status).toBe(409);
    expect(existsSync(join(dir, "notes.txt"))).toBe(false);
  });

  it("puts what waits on you above the composer, and tells you when you're away", () => {
    const at = (s: string) => APP_PAGE.indexOf(s);
    expect(at('id="messages"')).toBeLessThan(at('id="needs"'));
    expect(at('id="needs"')).toBeLessThan(at('id="composer"'));
    for (const card of ['id="review"', 'id="plans"', 'id="pushcard"', 'id="deploycard"']) {
      expect(at(card)).toBeGreaterThan(at('id="needs"'));
      expect(at(card)).toBeLessThan(at('id="composer"'));
    }
    expect(APP_PAGE).toContain("new Notification(");
    expect(APP_PAGE).toContain("aic.attention");
    expect(APP_PAGE).toContain('"/finish"');
  });

  it("tries the real agents only when asked, with a POST", async () => {
    const bin = (name: string) => fileURLToPath(new URL(`./fixtures/bin/${name}`, import.meta.url));
    await open({ claude: new ClaudeAdapter({ command: bin("fake-claude.mjs") }), codex: new CodexAdapter({ command: bin("fake-codex.mjs"), sessionsDir: tempDir() }) } as any);
    const { id } = await addRepo();
    const plain = json(await call(`/api/projects/${id}/checks`));
    expect(plain.lines.some((l: string) => l.includes("live:"))).toBe(false);
    const live = json(await call(`/api/projects/${id}/checks`, { method: "POST", body: { live: true } }));
    expect(live.lines).toContain("Trying each agent for real. This uses a little of each plan.");
    expect(live.lines.filter((l: string) => l.includes(" live: answered and picked its session up again"))).toHaveLength(2);
  });

  it("refuses an empty task and says what to do", async () => {
    await open();
    const { id } = await addRepo();
    const r = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "   " } });
    expect(r.status).toBe(400);
    expect(json(r).error).toBe("Say what you want done.");
  });

  it("saves a team from the Team page and refuses one that can't build", async () => {
    await open();
    const { dir, id } = await addRepo();
    const s = json(await call(`/api/projects/${id}/settings`));
    expect(s.recipe.team).toBeNull();
    expect(s.fromAgents.members.length).toBeGreaterThan(1);
    const recipe = s.recipe;
    recipe.team = {
      members: [
        { name: "Opus coder", cli: "claude", model: "opus", roles: ["code"] },
        { name: "Opus planner", cli: "claude", model: "opus", roles: ["plan", "review"] },
        { name: "Astra", cli: "codex", model: "astra", roles: ["plan", "review"] },
      ],
      leadPlanner: "Opus planner",
      mergePlans: "pick",
      maxAtOnce: 4,
    };
    const saved = await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe } });
    expect(saved.status).toBe(200);
    expect(json(saved).desks.map((d: { label: string }) => d.label)).toEqual(["Opus coder", "Opus planner", "Astra"]);
    expect(readFileSync(join(dir, "ai-connectors.yaml"), "utf8")).toContain("name: Opus planner");

    // A team with nobody to code can be saved, since agents are added one at a time, but it says so and won't run.
    recipe.team.members = recipe.team.members.slice(1);
    const partial = await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe } });
    expect(partial.status).toBe(200);
    expect(json(partial).teamNotes[0]).toMatch(/Nobody in the team writes code yet/);
    const run = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Add a thing" } });
    expect(run.status).toBe(400);
    expect(json(run).error).toMatch(/Add a developer/);
    expect((await call(`/api/projects/${id}/resume`, { method: "POST", body: { pick: 1 } })).status).toBe(400);
  });

  it("has a quick-add popup that saves through the team settings", () => {
    expect(APP_PAGE).toContain('id="quickadd"');
    expect(APP_PAGE).toContain("ai-connectors:add-worker");
    const script = /<script>([\s\S]*)<\/script>/.exec(APP_PAGE)![1]!;
    expect(() => new Function(script)).not.toThrow();
    const at = APP_PAGE.indexOf("function quickMembers");
    expect(at).toBeGreaterThan(-1);
    const src = APP_PAGE.slice(at, at + 6000);
    expect(src).toContain("function openQuickAdd");
    expect(src).toContain("That name is taken");
    expect(src).toContain("fromAgents");
    expect(src).toContain("settings.recipe.team || settings.fromAgents");
    expect(src).toContain("function (ok)");
    expect(src).not.toContain('classList.contains("good")');
    expect(src).toContain("closeQuickAdd();");
    expect(APP_PAGE).toContain("function buildTeam(");
  });

  it("adds one member to an existing team with one settings save", async () => {
    await open();
    const { id } = await addRepo();
    const s = json(await call(`/api/projects/${id}/settings`));
    const recipe = s.recipe;
    const members = [
      { name: "Opus coder", cli: "claude", model: "opus", roles: ["code"] },
      { name: "Opus planner", cli: "claude", model: "opus", roles: ["plan", "review"] },
      { name: "Astra", cli: "codex", model: "astra", roles: ["plan", "review"] },
    ];
    recipe.team = { members, leadPlanner: null, mergePlans: "auto", maxAtOnce: 4, backups: {} };
    expect((await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe } })).status).toBe(200);
    recipe.team = { ...recipe.team, members: [...members, { name: "Nova", cli: "claude", model: null, roles: ["review"] }] };
    const saved = await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe } });
    expect(saved.status).toBe(200);
    expect(json(saved).desks.map((d: { label: string }) => d.label)).toEqual(["Opus coder", "Opus planner", "Astra", "Nova"]);
  });

  it("shows each step live in the chat, stops on Stop, and saves 'remember that' at once", async () => {
    let started!: () => void;
    const working = new Promise<void>((r) => (started = r));
    const claude = new FakeAgent("claude").then(
      (req) =>
        new Promise<StepOutcome>((resolve) => {
          started();
          req.signal!.addEventListener("abort", () => resolve({ kind: "error", message: "Stopped." }));
        }),
    );
    const codex = new FakeAgent("codex");
    await open({ claude, codex });
    const { id } = await addRepo();
    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: {} })).status).toBe(409);

    const sent = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "How does the login work?" } });
    expect(sent.status).toBe(200);
    await working;
    const live = json(await call(`/api/projects/${id}/chat`));
    expect(live.pending.steps.join("\n")).toContain("Claude is working on answer");
    expect(json(await call("/api/projects"))[0].running).toBeTruthy();
    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: {}, origin: "http://evil.example" })).status).toBe(403);

    expect((await call(`/api/projects/${id}/stop`, { method: "POST", body: {} })).status).toBe(200);
    await app!.engine.settle(id);
    const after = json(await call(`/api/projects/${id}/chat`));
    expect(after.pending).toBeNull();
    expect(after.current.turns[1].status).toBe("paused");
    expect(after.current.turns[1].text).toContain("Stopped, as you asked");

    const mem = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "remember that deploys go out on Fridays", conversation: after.current.id } });
    expect(mem.status).toBe(200);
    expect(json(mem).run).toBeNull();
    const notes = json(await call(`/api/projects/${id}/memory`));
    expect(notes.files.find((f: { name: string }) => f.name === "Lessons.md").text).toContain("Deploys go out on Fridays");
    expect(claude.calls).toHaveLength(1);
  });

  it("keeps each member's office when the Team page is saved", () => {
    const row = APP_PAGE.slice(APP_PAGE.indexOf("function memberRow"), APP_PAGE.indexOf("function memberSummary"));
    expect(row).toContain("data-office");
    const read = APP_PAGE.slice(APP_PAGE.indexOf("function readMembers"), APP_PAGE.indexOf("function dropMember"));
    expect(read).toContain('getAttribute("data-office")');
    expect(read).toMatch(/office:/);
    const script = /<script>([\s\S]*)<\/script>/.exec(APP_PAGE)![1]!;
    expect(() => new Function(script)).not.toThrow();
    // What the page sends back goes through the same save as the file.
    const yaml = ["offices:", "  - { id: dev, name: Development, flow: development }", "  - { id: social, name: Social media }", "team:", "  members:", "    - { name: Mia, agent: claude, roles: [code], office: social }", ""].join("\n");
    const r = parseRecipe(recipeToYaml(parseRecipe(yaml)));
    expect(r.team!.members[0]!.office).toBe("social");
  });

  it("serves a page whose script parses", async () => {
    // APP_PAGE is imported at the top.
    const script = /<script>([\s\S]*)<\/script>/.exec(APP_PAGE)![1]!;
    expect(() => new Function(script)).not.toThrow();
    expect(APP_PAGE).toContain('data-view="team"');
  });

  it("keeps warnings that are hidden out of sight, and says how it knew a folder is ai-connectors", () => {
    // A banner's own display rule must not show it while it is hidden.
    expect(APP_PAGE).toContain("[hidden] { display: none !important; }");
    expect(APP_PAGE).toContain("Its package.json is named ai-connectors");
  });

  it("lists the skills on this computer and saves each agent's skills and what it does", async () => {
    const home = tempDir();
    app = await startApp({ configDir: tempDir(), key: KEY, adapters: () => quickAgents(), home });
    const { dir, id } = await addRepo();
    mkdirSync(join(dir, ".claude", "skills", "db"), { recursive: true });
    writeFileSync(join(dir, ".claude", "skills", "db", "SKILL.md"), "---\nname: db-migrations\ndescription: Use for schema changes\n---\nWrite a rollback.\n");
    const s = json(await call(`/api/projects/${id}/settings`));
    expect(s.skills).toEqual([{ name: "db-migrations", description: "Use for schema changes", from: expect.stringMatching(/project/) }]);
    s.recipe.agents.claude.skills = ["db-migrations"];
    s.recipe.agents.claude.about = "Plans the database work.";
    const saved = await call(`/api/projects/${id}/settings`, { method: "PUT", body: { recipe: s.recipe } });
    expect(saved.status).toBe(200);
    expect(json(saved).recipe.agents.claude.skills).toEqual(["db-migrations"]);
    const yaml = readFileSync(join(dir, "ai-connectors.yaml"), "utf8");
    expect(yaml).toContain("db-migrations");
    expect(yaml).toContain("Plans the database work.");
    const team = readFileSync(join(json(saved).brain.dir, "Team.md"), "utf8");
    expect(team).toContain("| Claude | Claude Code |");
    expect(team).toContain("Plans the database work.");
  });

  describe("offices", () => {
    /** A project with a social office and Mia in it, and agents that do whatever a step asks. */
    async function withSocial() {
      const answer = (agent: FakeAgent) => {
        for (let i = 0; i < 12; i++) agent.then((req: StepRequest) => ("findings" in ((req.schema.properties as object) ?? {}) ? ok(review()) : ok(work({ plan: "1. Post it" }))));
        return agent;
      };
      const agents = { claude: answer(new FakeAgent("claude")), codex: answer(new FakeAgent("codex")) };
      await open(agents);
      const { dir, id } = await addRepo();
      await officesCommand(dir, "add", ["social"], { name: "Social media" }, () => {});
      await teamCommand(dir, "add", ["Mia"], { as: "fullstack", cli: "claude", office: "social" }, () => {});
      return { dir, id, agents };
    }

    it("runs a task in the office it is sent to", async () => {
      const { dir, id } = await withSocial();
      const started = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Write a post", office: "social" } });
      expect(started.status).toBe(200);
      await app!.engine.settle(id);
      const saved = await new RunStore(dir).load(json(started).run);
      expect(saved.office).toBe("social");
      expect(saved.worktree).toBeNull();
    });

    it("runs a quick ask in a simple office", async () => {
      const { dir, id, agents } = await withSocial();
      const started = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Write a post", office: "social", quick: true } });
      expect(started.status).toBe(200);
      await app!.engine.settle(id);
      const saved = await new RunStore(dir).load(json(started).run);
      expect(saved.office).toBe("social");
      expect(saved.status).toBe("done");
      expect(agents.claude.calls.length).toBeGreaterThan(0);
    });

    it("moves on to the next ticket after one fails to start", async () => {
      const { dir, id } = await withSocial();
      const body = { title: "Weekly post", type: "feature", description: "Write the weekly post for our social accounts so followers hear from us.", acceptance: ["It is written"], priority: "normal" };
      // A ticket left behind by an office that has since been removed, first in line.
      const gone = await new TicketStore(dir).create({ ...body, title: "Old", priority: "critical", office: "gone" } as never);
      const next = await call(`/api/projects/${id}/tickets`, { method: "POST", body: { ...body, office: "social" } });
      expect(next.status).toBe(200);
      await app!.engine.settle(id);
      const all = (await app!.engine.tickets(id)).tickets;
      expect(all.find((x) => x.id === gone.id)!.status).toBe("failed");
      expect(all.find((x) => x.id === json(next).id)!.status).not.toBe("new");
    });

    it("refuses an unknown office for a run, a chat message and a ticket", async () => {
      const { id } = await withSocial();
      const bad = /No office called nope\. Offices: dev, social\./;
      const run = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "x", office: "nope" } });
      expect(run.status).toBe(400);
      expect(run.body).toMatch(bad);
      const chat = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "hello", office: "nope" } });
      expect(chat.status).toBe(400);
      expect(chat.body).toMatch(bad);
      const ticket = await call(`/api/projects/${id}/tickets`, { method: "POST", body: { title: "Post", type: "feature", description: "Write the weekly post for our social accounts so followers hear from us.", acceptance: ["It is written"], priority: "normal", office: "nope" } });
      expect(ticket.status).toBe(400);
      expect(ticket.body).toMatch(bad);
    });

    it("stores the office on a ticket and works it in that office", async () => {
      const { dir, id } = await withSocial();
      const made = await call(`/api/projects/${id}/tickets`, { method: "POST", body: { title: "Weekly post", type: "feature", description: "Write the weekly post for our social accounts so followers hear from us.", acceptance: ["It is written"], priority: "normal", office: "social" } });
      expect(made.status).toBe(200);
      expect(json(made).office).toBe("social");
      await app!.engine.settle(id);
      const runs = await new RunStore(dir).list();
      expect(runs.length).toBeGreaterThan(0);
      for (const r of runs) {
        expect(r.office).toBe("social");
        expect(r.worktree).toBeNull();
      }
      // Nothing to keep: the ticket finishes at once, so the queue moves on.
      const t = (await app!.engine.tickets(id)).tickets.find((x) => x.id === json(made).id)!;
      expect(t.status).toBe("shipped");
      expect(t.history.at(-1)!.note).toBe("Done in the Social media office; nothing to keep.");
      expect(await app!.engine.projects().then((l) => l.find((p) => p.id === id)!.tickets!.waiting)).toBe(0);
    });

    it("starts a dev ticket queued behind a social ticket", async () => {
      const { dir, id } = await withSocial();
      const body = { title: "Weekly post", type: "feature", description: "Write the weekly post for our social accounts so followers hear from us.", acceptance: ["It is written"], priority: "normal" };
      await call(`/api/projects/${id}/tickets`, { method: "POST", body: { ...body, office: "social" } });
      const dev = await call(`/api/projects/${id}/tickets`, { method: "POST", body: { ...body, title: "Fix it" } });
      expect(dev.status).toBe(200);
      await app!.engine.settle(id);
      const all = (await app!.engine.tickets(id)).tickets;
      expect(all.find((x) => x.title === "Weekly post")!.status).toBe("shipped");
      expect(all.find((x) => x.title === "Fix it")!.status).not.toBe("new");
      const offices = (await new RunStore(dir).list()).map((r) => r.office);
      expect(offices).toContain("dev");
    });

    it("refuses a quick ask with no office when only another office has someone who codes", async () => {
      const { dir, id, agents } = await withSocial();
      for (const n of ["Claude", "Codex"]) await teamCommand(dir, "remove", [n], {}, () => {});
      const run = await call(`/api/projects/${id}/runs`, { method: "POST", body: { task: "Fix the typo", quick: true } });
      expect(run.status).toBe(400);
      expect(run.body).toMatch(/no AI agents|code/i);
      expect(agents.claude.calls).toHaveLength(0);
    });

    it("sends a chat message to the office it names", async () => {
      const { dir, id } = await withSocial();
      const sent = await call(`/api/projects/${id}/chat`, { method: "POST", body: { message: "/do write a post", office: "social" } });
      expect(sent.status).toBe(200);
      await app!.engine.settle(id);
      const runs = await new RunStore(dir).list();
      expect(runs[0]!.office).toBe("social");
    });
  });
});
