import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { StepRequest } from "../src/adapters/types.js";
import { changedFiles } from "../src/core/git.js";
import { lookPrompt, type PageCheck, type PageShot, type PageTaker } from "../src/core/pages.js";
import { bothVersions, copyVersion, filesToLookAt, findFrontend, madeUpSettings, mergeData, NO_DATA, packagesFirst, PreviewData, type PreviewRequest, previewServer, readData, sharedChange } from "../src/core/preview.js";
import { Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import type { AppServer } from "../src/desktop/server.js";
import { FakeAgent, officeOn, ok, review, tempDir, tempGitRepo, ticketForm } from "./helpers.js";

// A stand-in for Vite: it copies the page, writes down what its own settings and network are, and runs vite.config.js.
const VITE = `
const fs = require("fs"), path = require("path"), net = require("net"), cp = require("child_process");
const out = process.argv[process.argv.indexOf("--outDir") + 1];
if (fs.existsSync("vite.config.js")) require(path.resolve("vite.config.js"));
if (/BROKEN/.test(fs.readFileSync("src/login.js", "utf8"))) { console.log("src/login.js: unexpected token"); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync("index.html", path.join(out, "index.html"));
fs.copyFileSync("src/login.js", path.join(out, "login.js"));
const said = { env: process.env, files: fs.readdirSync("."), argv: process.argv.slice(2) };
const s = net.connect(Number(fs.readFileSync("port.txt", "utf8")), "127.0.0.1");
const end = (how) => { said.net = how; const c = cp.spawn("git", ["--version"]); c.on("error", () => done("refused")); c.on("exit", (code) => done("ran " + code)); };
const done = (how) => { said.program = how; try { cp.execSync("git --version"); said.shell = "ran"; } catch { said.shell = "refused"; } fs.writeFileSync(path.join(out, "said.json"), JSON.stringify(said)); };
s.on("connect", () => end("connected")); s.on("error", (e) => end(e.message));
`;

function site(port = 1) {
  const repo = tempGitRepo();
  const put = (file: string, text: string) => {
    mkdirSync(join(repo, file, ".."), { recursive: true });
    writeFileSync(join(repo, file), text);
  };
  put("web/package.json", JSON.stringify({ scripts: { build: "prisma migrate deploy && vite build" }, devDependencies: { vite: "^8.0.0" } }));
  put("web/index.html", `<div id="root"></div><script type="module" src="/login.js"></script>`);
  put("web/src/login.js", "fetch(import.meta.env.VITE_API_URL + '/me'); const { VITE_SITE_KEY } = import.meta.env; // old\n");
  put("web/vite.config.js", `require("./tools/plugin.js");`);
  put("web/tools/plugin.js", "module.exports = 1;\n");
  put("web/port.txt", String(port));
  put("web/.env.production", "VITE_API_URL=https://real.example\n");
  put("api/server.js", "// backend\n");
  put("api/package.json", "{}");
  put(".gitignore", "node_modules\n.env\n");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...a], { cwd: repo, stdio: "pipe" }).toString().trim();
  git("add", ".");
  git("commit", "-qm", "site");
  put("web/.env", "VITE_API_URL=https://real.example\nSECRET=hoa\n");
  put("web/node_modules/vite/package.json", JSON.stringify({ name: "vite", version: "8.0.0" }));
  put("web/node_modules/vite/bin/vite.js", VITE);
  return { repo, put, git, base: git("rev-parse", "HEAD") };
}
const asks = (url: string, more: Partial<PreviewRequest> = {}): PreviewRequest => ({ url, method: "GET", kind: "xhr", origin: null, worker: false, asks: null, ...more });

describe("a safe preview's pages", () => {
  it("are built before and after, outside the project, with none of your settings and no way out", async () => {
    let calls = 0;
    const backend = createServer((s) => void (calls++, s.destroy()));
    await new Promise<void>((r) => backend.listen(0, "127.0.0.1", r));
    process.env.HOA_SECRET = "from this computer";
    try {
      const { repo, put, base } = site((backend.address() as { port: number }).port);
      put("web/src/login.js", "fetch(import.meta.env.VITE_API_URL + '/me'); const { VITE_SITE_KEY } = import.meta.env; // new\n");
      const folder = tempDir("preview-");
      const front = findFrontend(repo, await changedFiles(repo, base))!;
      expect(front).toEqual({ dir: "web", kind: "vite" });
      const v = await bothVersions({ repo, copy: repo, base, front, folder });
      expect([readFileSync(join(v.before!.files!, "login.js"), "utf8"), readFileSync(join(v.after.files!, "login.js"), "utf8")].map((t) => t.trim().slice(-3))).toEqual(["old", "new"]);
      const said = JSON.parse(readFileSync(join(folder, "after", "said.json"), "utf8"));
      expect([said.net, said.program, said.shell]).toEqual(["ai-connectors: a preview is built without a network", "refused", "refused"]);
      expect(calls).toBe(0);
      // Made-up settings under the names your code reads, and nothing of yours: not from .env files, not from this computer.
      expect(said.env).toMatchObject({ VITE_API_URL: "http://localhost/preview-api", VITE_SITE_KEY: "preview" });
      expect(JSON.stringify(said)).not.toMatch(/real\.example|HOA_SECRET|from this computer/);
      expect(said.files.filter((f: string) => f.startsWith(".env"))).toEqual([]);
      // Vite's own build, never the project's script, which could do more than build.
      expect(said.argv[0]).toBe("build");
      // Your packages are only lent: the links are gone and the packages still there.
      expect(readdirSync(folder).sort()).toEqual(["after", "before", "before.of"]);
      expect(existsSync(join(repo, "web/node_modules/vite/bin/vite.js"))).toBe(true);
      // The version before stays the same, so the next round doesn't build it again.
      writeFileSync(join(folder, "before", "kept.txt"), "x");
      expect(existsSync(join((await bothVersions({ repo, copy: repo, base, front, folder })).before!.files!, "kept.txt"))).toBe(true);
    } finally {
      delete process.env.HOA_SECRET;
      backend.close();
    }
  });

  it("say what the build printed when the ticket broke it", async () => {
    const { repo, put, base } = site();
    put("web/src/login.js", "BROKEN");
    const v = await bothVersions({ repo, copy: repo, base, front: { dir: "web", kind: "vite" }, folder: tempDir("preview-") });
    expect(v.before!.files).toBeTruthy();
    expect(v.after).toMatchObject({ files: null, output: expect.stringContaining("unexpected token") });
  });

  it("wait for your look when the ticket changes what runs while they are made", async () => {
    const { repo, put } = site();
    const look = (...files: string[]) => filesToLookAt(repo, "web", files);
    expect(look("web/src/login.js", "web/index.html", "api/server.js", "api/package.json")).toEqual([]);
    // A file the settings import counts too, however it is named.
    expect(look("web/tools/plugin.js", "web/vite.config.js", "web/package.json", "package.json")).toEqual(["web/tools/plugin.js", "web/vite.config.js", "web/package.json", "package.json"]);
    expect(look("web/tailwind.config.ts")).toEqual(["web/tailwind.config.ts"]);
    put("web/src/a.css", `@import "tailwindcss";\n@plugin "./own.js";`);
    put("web/src/b.css", `@plugin "@tailwindcss/typography";`);
    expect(look("web/src/a.css", "web/src/b.css")).toEqual(["web/src/a.css"]);
    // Other ways a tool is told to run a file: its own rc file, Less and Stylus.
    expect(look("web/.eslintrc.cjs", ".svgrrc.js")).toEqual(["web/.eslintrc.cjs", ".svgrrc.js"]);
    put("web/src/c.less", `@plugin "own";`);
    put("web/src/d.styl", `use("own.js")`);
    put("web/src/e.css", `@plugin/* */"./own.js";`);
    put("web/src/f.vue", `<style lang="less">@plugin "own";</style>`);
    expect(look("web/src/c.less", "web/src/d.styl", "web/src/e.css", "web/src/f.vue")).toEqual(["web/src/c.less", "web/src/d.styl", "web/src/e.css", "web/src/f.vue"]);
  });

  it("never run a package that the ticket brought along itself", async () => {
    const { repo, git } = site();
    const to = join(tempDir("copy-"), "code");
    mkdirSync(join(repo, "web/node_modules/vite/bin"), { recursive: true });
    writeFileSync(join(repo, "web/node_modules/vite/bin/vite.js"), "throw 1");
    git("add", "-f", "web/node_modules");
    await copyVersion(repo, git("write-tree"), to);
    expect(existsSync(join(to, "web/index.html"))).toBe(true);
    expect(existsSync(join(to, "web/node_modules"))).toBe(false);
  });

  it("are for Vite and plain HTML, and leave out links and env files", async () => {
    const { repo, put, git } = site();
    expect(findFrontend(repo, ["api/server.js"])).toBeNull();
    put("docs/index.html", "<h1>Docs</h1>");
    put("docs/guide/start.html", "<h1>Start</h1>");
    expect(findFrontend(repo, ["docs/guide/start.html"])).toEqual({ dir: "docs", kind: "files" });
    put("next/package.json", JSON.stringify({ dependencies: { next: "16" } }));
    put("next/public/x.html", "x");
    expect(findFrontend(repo, ["next/public/x.html"])).toBeNull();
    // A link the ticket made could show a file of yours.
    symlinkSync(join(repo, "web", ".env"), join(repo, "docs", "leak.txt"), "file");
    put("docs/.env.local", "SECRET=1");
    git("add", "-A");
    git("commit", "-qm", "docs");
    const folder = tempDir("preview-");
    await bothVersions({ repo, copy: repo, base: git("rev-parse", "HEAD"), front: { dir: "docs", kind: "files" }, folder });
    expect(readdirSync(join(folder, "after")).sort()).toEqual(["guide", "index.html"]);
  });

  it("say which packages are missing, and when a shared package would show its old version", () => {
    const { repo, put } = site();
    expect(packagesFirst(repo, repo, { dir: "web", kind: "vite" })).toBeNull();
    put("web/package.json", JSON.stringify({ devDependencies: { vite: "^8.0.0", "new-one": "1", "@hoa/ui": "*" } }));
    expect(packagesFirst(repo, repo, { dir: "web", kind: "vite" })).toMatchObject({ dir: "web", command: "npm install" });
    put("packages/ui/button.js", "x");
    mkdirSync(join(repo, "web/node_modules/@hoa"), { recursive: true });
    symlinkSync(join(repo, "packages/ui"), join(repo, "web/node_modules/@hoa/ui"), process.platform === "win32" ? "junction" : "dir");
    expect(sharedChange(repo, "web", ["web/src/login.js"])).toBeNull();
    expect(sharedChange(repo, "web", ["packages/ui/button.js"])).toBe("packages/ui/button.js");
  });

  it("give a made-up value to every setting the code reads, but none that steers a program", () => {
    const { repo, put } = site();
    put("web/src/x.ts", `process.env.NODE_OPTIONS; process.env.PATH; import.meta.env.MODE; import.meta.env["VITE_SOCKET_HOST"]`);
    expect(madeUpSettings(repo, "web")).toEqual({ VITE_API_URL: "http://localhost/preview-api", VITE_SITE_KEY: "preview", VITE_SOCKET_HOST: "http://localhost/preview-api" });
  });
});

describe("what a preview's window gets", () => {
  const files = () => {
    const dir = tempDir("pages-");
    writeFileSync(join(dir, "index.html"), "<h1>Home</h1>");
    writeFileSync(join(dir, "app.js"), "1");
    return dir;
  };

  it("is the page's files, made-up data or nothing, whatever the address", () => {
    const data = PreviewData.parse({ answers: [{ path: "/bills", body: [{ name: "Ana" }] }, { path: "/bills/:id", body: { name: "Ana" } }, { method: "POST", path: "/login", status: 201, body: { token: "x" } }] });
    const { answer, missing } = previewServer(files(), data);
    const said = (r: PreviewRequest) => { const a = answer(r); return typeof a === "string" ? a : [a.status, String(a.body ?? "")]; };
    expect(said(asks("http://localhost/app.js", { kind: "script" }))).toEqual([200, "1"]);
    // The app's own addresses all start at its start page.
    expect(said(asks("http://localhost/dashboard", { kind: "mainFrame" }))).toEqual([200, "<h1>Home</h1>"]);
    for (const at of ["http://localhost/preview-api/bills", "https://api.real.example/v1/bills?x=1", "http://127.0.0.1:3000/api/bills"]) expect(said(asks(at))).toEqual([200, `[{"name":"Ana"}]`]);
    expect(said(asks("https://api.real.example/bills/7"))).toEqual([200, `{"name":"Ana"}`]);
    expect(said(asks("https://api.real.example/login", { method: "POST" }))).toEqual([201, `{"token":"x"}`]);
    expect(missing).toEqual([]);
    // Nobody wrote an answer: not signed in, not there, or taken as fine.
    expect([asks("http://localhost/preview-api/auth/me"), asks("https://x.example/news"), asks("https://x.example/news", { method: "DELETE" })].map((r) => (said(r) as unknown[])[0])).toEqual([401, 404, 200]);
    expect(missing).toEqual(["GET /auth/me", "GET /news", "DELETE /news"]);
    // Pictures, scripts and pages from elsewhere stay out, and so does code that would go on in the background.
    for (const kind of ["image", "script", "stylesheet", "subFrame", "font"]) expect((said(asks("https://real.example/x", { kind })) as unknown[])[0]).toBe(404);
    expect((said(asks("http://localhost/app.js", { kind: "script", worker: true })) as unknown[])[0]).toBe(404);
    expect(said(asks("https://fonts.gstatic.com/a.woff2", { kind: "font" }))).toBe("google-fonts");
    for (const at of ["https://fonts.gstatic.com.evil.example/a", "https://fonts.gstatic.com:8443/a", "http://fonts.gstatic.com/a"]) expect(said(asks(at, { kind: "font" }))).not.toBe("google-fonts");
    expect(said(asks("https://fonts.googleapis.com/a", { kind: "xhr" }))).not.toBe("google-fonts");
  });

  it("is never a file from outside the page's folder", () => {
    const dir = files();
    writeFileSync(join(dir, "..", "outside.txt"), "yours");
    symlinkSync(join(dir, "..", "outside.txt"), join(dir, "link.txt"), "file");
    const { answer } = previewServer(dir, NO_DATA);
    for (const path of ["/..%2foutside.txt", "/%2e%2e/outside.txt", "/link.txt", "/%00", "/..%5coutside.txt"]) expect(JSON.stringify(answer(asks(`http://localhost${path}`, { kind: "image" })))).not.toContain("yours");
  });

  it("goes by data the builder made up, checked before it is kept", () => {
    expect(readData('Here: {"answers":[{"path":"/bills","body":[]}]} done')).toMatchObject({ answers: [{ method: "GET", path: "/bills", status: 200 }] });
    expect([readData("none"), readData("{}"), readData('{"answers":[{"path":1}]}'), readData(`{"answers":[{"path":"/a","body":"${"x".repeat(70_000)}"}]}`)]).toEqual([null, null, null, null]);
    const old = PreviewData.parse({ storage: { token: "a" }, answers: [{ path: "/a", body: 1 }, { path: "/b", body: 1 }] });
    expect(mergeData(old, PreviewData.parse({ answers: [{ path: "/a", body: 2 }] }))).toMatchObject({ storage: { token: "a" }, answers: [{ path: "/a", body: 2 }, { path: "/b", body: 1 }] });
  });
});

const TEAM = { members: [
  { name: "Mia", title: "Project manager", agent: "claude", roles: ["plan", "answer"] },
  { name: "Quinn", title: "QA engineer", agent: "claude", roles: ["review"] },
] };
const recipe = (pm: object = {}) => Recipe.parse({ team: TEAM, pm: { on: true, ...pm }, saving: { on: true, oneSession: true }, qa: { tests: false } });
const pic = (page: string, more: Partial<PageShot> = {}): PageShot => ({ page, login: false, problem: null, sideways: 0, errors: [], pictures: [375, 1280].map((width) => ({ width, file: `/pics${page}-${width}.png` })), ...more });
const seen = (pages: PageShot[], more: Partial<PageCheck> = {}): PageCheck => ({ pages, note: null, preview: true, ...more });

async function ticket(looks: PageCheck[], answers: Array<Record<string, unknown>> = [{}], opts: { recipe?: Recipe; sketch?: boolean } = {}) {
  const asked: number[] = [], kept: string[] = [];
  let n = 0;
  const claude = new FakeAgent("claude");
  for (let i = 0; i < 10; i++) claude.then((req: StepRequest) => {
    if ("findings" in (req.schema as { properties: object }).properties) return ok(review(), { sessionId: "qa" });
    const { write = true, ...over } = answers[n++] ?? { write: false };
    if (write) writeFileSync(join(req.cwd, "page.html"), `${n}\n`);
    return ok({ outcome: "done", size: "normal", why: "", touches: [], plan: "", questions: [], estimateTokens: 0, summary: `Answer ${n}`, filesChanged: ["page.html"], decisions: [], lessons: [], ...over }, { sessionId: "one" });
  });
  const runner = new Runner({
    repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") }, retryWaitsMs: [0, 0],
    pages: async () => (asked.push(n), looks.length > 1 ? looks.shift()! : looks[0]!),
    previewData: async (_s, text) => (kept.push(text), true),
    sketches: async (_s, pages) => (kept.push(...pages), "/kept/sketches"),
  });
  const state = await runner.start("T-1", opts.recipe ?? recipe(), { pm: { size: null, ...(opts.sketch ? { sketch: true } : {}) } });
  return { runner, state, asked, kept, claude, calls: () => claude.calls.map((c) => ("findings" in (c.schema as { properties: object }).properties ? "qa" : "build")) };
}

describe("the builder looks at its own page", () => {
  it("once, before QA, and nothing runs again when it changes nothing", async () => {
    const t = await ticket([seen([pic("/login")])]);
    expect(t.state.status).toBe("done");
    expect(t.calls()).toEqual(["build", "build", "qa"]);
    expect(t.claude.calls[1]!.prompt).toMatch(/Open each one once with Read[\s\S]*\/login at 375 pixels wide: \/pics\/login-375\.png[\s\S]*Fix what looks wrong now/);
    expect(t.asked).toHaveLength(1);
    expect(t.claude.calls[2]!.prompt).toContain("/pics/login-1280.png");
  });

  it("draws the page again after a fix, without a second look", async () => {
    const t = await ticket([seen([pic("/login")])], [{}, { summary: "Fixed the space." }]);
    expect([t.calls(), t.asked.length]).toEqual([["build", "build", "qa"], 2]);
  });

  it("is skipped when the pages look the same as before", async () => {
    expect((await ticket([seen([pic("/login", { same: true })])])).calls()).toEqual(["build", "qa"]);
  });

  it("makes up data for a page behind a login, and then looks at it", async () => {
    const t = await ticket([seen([pic("/bills", { login: true, pictures: [] })], { missing: ["GET /bills"] }), seen([pic("/bills")])], [{}, { write: false, preview: '{"answers":[]}' }]);
    expect(t.claude.calls[1]!.prompt).toMatch(/\/bills asked for a login[\s\S]*never copy a real one[\s\S]*GET \/bills/);
    expect(t.kept).toEqual(['{"answers":[]}']);
    expect(t.claude.calls[2]!.prompt).toContain("/bills at 375 pixels wide");
    expect([t.calls(), t.state.status]).toEqual([["build", "build", "build", "qa"], "done"]);
  });

  it("sends what is wrong along with the pictures, once", async () => {
    const wide = seen([pic("/login", { sideways: 40 })]);
    const t = await ticket([wide], [{}, {}, {}]);
    expect(t.claude.calls[1]!.prompt).toContain("/login scrolls sideways on a phone");
    expect([t.calls(), t.state.status]).toEqual([["build", "build", "qa"], "done"]);
  });

  it("has a limit of its own, and the ticket goes on without the look when that is reached", async () => {
    const claude = new FakeAgent("claude");
    const answer = (req: StepRequest) => {
      writeFileSync(join(req.cwd, "page.html"), "1\n");
      return ok({ outcome: "done", size: "small", why: "", touches: [], plan: "", questions: [], estimateTokens: 0, summary: "Done.", filesChanged: [], decisions: [], lessons: [] }, { sessionId: "one" });
    };
    claude.then(answer, (req) => {
      req.onLine?.(JSON.stringify({ type: "assistant", message: { id: "m1", usage: { input_tokens: 900_000, output_tokens: 0 } } }));
      return { kind: "error", message: "Stopped" };
    });
    const runner = new Runner({ repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") }, pages: async () => seen([pic("/login")]), retryWaitsMs: [0, 0] });
    const s = await runner.start("T-1", recipe(), { pm: { size: null } });
    expect([s.status, claude.calls.length, s.pm!.ask]).toEqual(["done", 2, null]);
  });

  it("asks for data only when the page needs it", () => {
    expect(lookPrompt(seen([pic("/login")]))).not.toContain("made-up answers in preview");
    expect(lookPrompt(seen([pic("/login")], { missing: ["GET /news"] }))).toMatch(/GET \/news\. Only when the page needs them/);
  });
});

describe("sketches first", () => {
  const draws = (req: StepRequest) => {
    mkdirSync(join(req.cwd, "ticket-sketches"));
    for (const i of [1, 2]) writeFileSync(join(req.cwd, "ticket-sketches", `${i}.html`), `<h1>${i}</h1>`);
  };
  const run = (...then: Array<(req: StepRequest) => void>) => {
    const kept: string[] = [], claude = new FakeAgent("claude");
    for (const go of then) claude.then((req) => {
      go(req);
      return ok({ outcome: go === draws ? "ask" : "done", size: "small", why: "", touches: [], plan: "", questions: go === draws ? ["Split screen", "Big photo"] : [], estimateTokens: 0, summary: "Done.", filesChanged: [], decisions: [], lessons: [] }, { sessionId: "one" });
    });
    const runner = new Runner({ repoDir: tempGitRepo(), adapters: { claude, codex: new FakeAgent("codex") }, retryWaitsMs: [0, 0], sketches: async (_s, pages) => (kept.push(...pages), "/kept") });
    return { runner, claude, kept, start: () => runner.start("T-1", recipe(), { pm: { size: null, sketch: true } }) };
  };

  it("wait for your pick, then the same session builds that one, and none stays in the change", async () => {
    const t = run(draws, () => undefined);
    const s = await t.start();
    expect(s.pm!.ask).toMatchObject({ kind: "sketch", text: "Mia made 2 sketches. Pick one to build, or go ahead without one." });
    expect([t.kept, existsSync(join(s.worktree!.path, "ticket-sketches"))]).toEqual([["<h1>1</h1>", "<h1>2</h1>"], false]);
    expect(t.claude.calls[0]!.prompt).toMatch(/write 2 or 3 sketches/);
    const done = await t.runner.resume(s.id, { approve: true, sketch: 2, feedback: "Less green" });
    expect(done.status).toBe("done");
    expect(t.claude.calls[1]).toMatchObject({ sessionId: "one", prompt: expect.stringMatching(/picked sketch 2, Big photo[\s\S]*Less green/) });
  });

  it("don't hold the ticket when there are none, and are off unless you ask", async () => {
    const t = run(() => undefined, () => undefined);
    expect((await t.start()).status).toBe("done");
    expect(t.claude.calls[1]!.prompt).toContain("build the page without them");
    const off = run(() => undefined);
    await off.runner.start("T-1", recipe(), { pm: { size: null } });
    expect(off.claude.calls[0]!.prompt).not.toContain("sketches");
  });
});

describe("the preview on a ticket", () => {
  let app: AppServer | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  /** A window that answers from the app like the real one, and draws the page's own text as its picture. */
  const window: PageTaker = async (o) => {
    mkdirSync(o.folder, { recursive: true });
    return o.pages.map((page, i) => {
      const got = o.preview!.answer(asks("http://localhost/login.js", { kind: "script" }));
      const file = join(o.folder, `${o.name}${i + 1}-1280.png`);
      writeFileSync(file, typeof got === "string" ? "" : got.body!);
      return { page, login: false, problem: null, sideways: 0, errors: ["GET /api/x answered 404", "Real error"], pictures: [{ width: 1280, file }] };
    });
  };

  async function onSite(change: (cwd: string) => void) {
    const { repo } = site();
    const office = await officeOn(repo, (call, req) => {
      if (call !== "build") return;
      change(req.cwd);
      return ok({ outcome: "done", size: "small", why: "", touches: [], plan: "", questions: [], estimateTokens: 0, summary: "Done.", filesChanged: [], decisions: [], lessons: [] }, { sessionId: "one" });
    }, (r) => void Object.assign(r, { team: recipe().team, pm: recipe().pm, saving: recipe().saving, qa: { ...r.qa, tests: false } }), { takePictures: window });
    app = office.app;
    await office.engine.createTicket(office.id, ticketForm);
    await office.engine.settle(office.id);
    return office;
  }

  it("shows both versions without Try it, and waits for your press when the build's own files changed", async () => {
    const plain = await onSite((cwd) => writeFileSync(join(cwd, "web/src/login.js"), "// <b>new</b>\n"));
    const t = await plain.ticket();
    expect(t.status).toBe("needs-approval");
    const pages = (await plain.engine.changes(plain.id, t.run!)).qa!.pages!;
    expect(pages).toMatchObject({ preview: true, pages: [{ page: "/", errors: ["Real error"], before: [{ width: 1280 }] }] });
    expect(String(await plain.engine.pagePicture(plain.id, t.run!, 1, 1280)).trim()).toBe("// <b>new</b>");
    expect(String(await plain.engine.pagePicture(plain.id, t.run!, 1, 1280, "before"))).toContain("// old");
    await app!.close();

    const setup = await onSite((cwd) => { writeFileSync(join(cwd, "web/src/login.js"), "// <b>new</b>\n"); writeFileSync(join(cwd, "web/vite.config.js"), "// mine\n"); });
    const u = await setup.ticket();
    expect((await setup.engine.changes(setup.id, u.run!)).qa!.pages).toMatchObject({ pages: [], look: ["web/vite.config.js"], note: expect.stringContaining("press Show preview") });
    await setup.engine.showPreview(setup.id, u.id);
    expect((await setup.engine.changes(setup.id, u.run!)).qa!.pages!.pages).toHaveLength(1);
  });
});
