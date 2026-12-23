import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { launchApp, probe, startParts } from "../src/core/qa.js";
import { TicketStore } from "../src/core/tickets.js";
import { envFiles, missingToStart, suggestStart } from "../src/core/tryit.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import type { PageTaker } from "../src/core/pages.js";
import { Recipe } from "../src/core/recipe.js";
import { COMMUNITY, communityRepo, installCommunity, officeOn, ok, review, tempDir, tempGitRepo, ticketForm } from "./helpers.js";

const { back, front } = COMMUNITY;
const SECRET = "made-up-secret-42", MULTILINE = "made-up-second-line";
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" }).toString().trim();
const until = async (ok: () => unknown, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await ok()) return;
  throw new Error("It didn't happen in time.");
};
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}
const at = (port: number) => `http://127.0.0.1:${port}/`;

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

/**
 * A project like CommunityOS that can be started: a backend that needs its .env, starts a program of its own and
 * writes a file, and a frontend that serves the page. The ports are the backend's, its helper's and the frontend's.
 */
async function startable() {
  const dir = communityRepo();
  const ports = [await freePort(), await freePort(), await freePort()] as const;
  const serve = (port: number, say: string) => `require("http").createServer((q, s) => s.end(${say})).listen(${port}, "127.0.0.1");\n`;
  writeFileSync(join(dir, back, "helper.js"), serve(ports[1], '"helper"'));
  writeFileSync(join(dir, back, "main.js"),
    `const fs = require("fs");
if (!fs.existsSync(".env")) { console.error("No DATABASE_URL"); process.exit(3); }
console.log("connecting with " + fs.readFileSync(".env", "utf8"));
if (fs.existsSync("broken.txt")) { console.error("the backend broke"); process.exit(1); }
require("child_process").spawn(process.execPath, ["helper.js"], { stdio: "ignore" });
fs.writeFileSync("written-by-the-app.txt", "x");
fs.writeFileSync("result.txt", "changed by the app");
` + serve(ports[0], '"backend"'));
  writeFileSync(join(dir, front, "main.js"), serve(ports[2], 'require("fs").existsSync("../work.txt") ? "ticket" : "yours"'));
  for (const [folder, script] of [[back, "start:dev"], [front, "dev"]] as const) {
    const file = join(dir, folder, "package.json"), pkg = JSON.parse(readFileSync(file, "utf8"));
    pkg.scripts[script] = "node main.js";
    writeFileSync(file, JSON.stringify(pkg));
    writeFileSync(join(dir, folder, ".env"), `DATABASE_URL=postgres://me:${SECRET}@db/${folder}\nSIGN_KEY="-----BEGIN KEY-----\n${MULTILINE}\n-----END KEY-----"\n`);
  }
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n/package-lock.json\n.env\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "startable");
  installCommunity(dir);
  return { dir, ports, url: at(ports[2]), command: `cd ${back} && npm run start:dev & cd ${front} && npm run dev` };
}

/** A ticket of that project that waits for you, and what the app opened in the browser. */
async function waiting(on: Parameters<typeof officeOn>[1] = undefined) {
  const p = await startable(), opened: string[] = [];
  const o = await officeOn(p.dir, on, undefined, { openUrl: (u) => opened.push(u) });
  apps.push(o.app);
  await o.engine.createTicket(o.id, ticketForm);
  await o.engine.settle(o.id);
  const run = (await o.ticket()).run!, copy = (await o.runs())[0]!.worktree!.path;
  const begin = (more: object = {}) => o.engine.tryIt(o.id, { run, ok: true, start: p.command, url: p.url, ...more });
  const running = async () => {
    expect((await begin()).ask).toBeNull();
    await until(() => o.engine.trial(o.id)?.state !== "starting");
    expect(o.engine.trial(o.id)).toMatchObject({ state: "running", ticket: "T-1" });
    // The backend takes a moment longer than the page.
    await until(async () => (await probe(at(p.ports[1]))) !== null);
  };
  const nothingLeft = async () => {
    for (const port of p.ports) expect(await probe(at(port), 500)).toBeNull();
    if (existsSync(copy)) for (const f of [`${back}/.env`, `${front}/.env`, `${back}/node_modules`, `${back}/written-by-the-app.txt`]) expect(existsSync(join(copy, f))).toBe(false);
    for (const f of [back, front]) expect(readFileSync(join(p.dir, f, ".env"), "utf8")).toContain(SECRET);
    expect(readdirSync(join(p.dir, back, "node_modules"))).toContain("jest");
  };
  return { ...p, ...o, opened, run, copy, begin, running, nothingLeft };
}

describe("a start command", () => {
  it("is one program for each part between a lone &", () => {
    expect(startParts("npm run dev")).toEqual(["npm run dev"]);
    expect(startParts("cd a && npm start & cd b && npm run dev")).toEqual(["cd a && npm start", "cd b && npm run dev"]);
    expect(startParts('node x.js "a & b" 2>&1 & y &')).toEqual(['node x.js "a & b" 2>&1', "y"]);
  });

  it("is suggested from the project's own scripts, side by side for a backend and a frontend", async () => {
    const { dir } = await startable();
    expect(suggestStart(dir)).toEqual({ start: `cd ${back} && npm run start:dev & cd ${front} && npm run dev`, url: "http://localhost:3000" });
    const pkg = (at: string, body: object) => (mkdirSync(join(one, at), { recursive: true }), writeFileSync(join(one, at, "package.json"), JSON.stringify(body)));
    const one = tempDir();
    expect(suggestStart(one)).toBeNull();
    pkg("web", { scripts: { dev: "vite" }, devDependencies: { vite: "^7" } });
    pkg("api", { scripts: { start: "node ." } });
    expect(suggestStart(one)).toEqual({ start: "cd api && npm run start & cd web && npm run dev", url: "http://localhost:5173" });
    writeFileSync(join(one, "web", "vite.config.ts"), "export default { server: { port: 8080 } }");
    expect(suggestStart(one)!.url).toBe("http://localhost:8080");
    // A script at the top starts the whole project.
    pkg("", { scripts: { dev: "next dev -p 4000" }, dependencies: { next: "16" } });
    expect(suggestStart(one)).toEqual({ start: "npm run dev", url: "http://localhost:4000" });
  });

  it("ends with everything it started, also a program that doesn't listen", async () => {
    const dir = tempDir(), port = await freePort();
    writeFileSync(join(dir, "child.js"), `process.on("SIGTERM", () => {});require("http").createServer((q, s) => s.end()).listen(${port}, "127.0.0.1");`);
    writeFileSync(join(dir, "main.js"), `require("child_process").spawn(process.execPath, ["child.js"], { stdio: "ignore" }); setInterval(() => {}, 1000);`);
    const app = launchApp("node main.js", dir);
    await until(async () => (await probe(at(port))) !== null);
    await app.stop();
    expect(await probe(at(port), 500)).toBeNull();
  });
});

describe("the env files a ticket's copy borrows", () => {
  it("are only ones git ignores in both, that the copy hasn't got, in folders that are really in it", async () => {
    const dir = tempGitRepo(), copy = join(dir, ".ai-connectors", "worktrees", "x");
    const put = (f: string, text = "A=1\n") => (mkdirSync(join(dir, f, ".."), { recursive: true }), writeFileSync(join(dir, f), text));
    writeFileSync(join(dir, ".gitignore"), ".env\n.env.local\n.ai-connectors/\n");
    for (const f of ["api/index.js", "web/index.js", "linked/index.js", "api/.env.example"]) put(f);
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "x");
    git(dir, "worktree", "add", "-q", "-b", "x", copy);
    for (const f of [".env", "api/.env", "web/.env", "web/.env.local", "linked/.env", "api/.env.production"]) put(f);
    writeFileSync(join(copy, "web", ".env"), "MINE=1\n");
    rmSync(join(copy, "linked"), { recursive: true });
    symlinkSync(join(dir, "linked"), join(copy, "linked"), "junction");
    // .env.example is in git, .env.production isn't ignored, web/.env is there, and linked leads out of the copy.
    expect(await envFiles(dir, copy)).toEqual({ files: [".env", "api/.env", "web/.env.local"], held: [] });
    // An AI that changed .gitignore can't get them committed.
    writeFileSync(join(copy, ".gitignore"), "!.env\n.env.local\n");
    expect(await envFiles(dir, copy)).toEqual({ files: ["web/.env.local"], held: [".env", "api/.env"] });
  });
});

describe("Try it on a ticket", () => {
  it("asks once, then runs the ticket's version, opens it, and leaves nothing behind when you stop it", async () => {
    const { engine, id, run, ticket, opened, url, command, copy, running, nothingLeft, configDir } = await waiting();
    const first = await engine.tryIt(id, { run });
    expect(first).toMatchObject({ trial: null, ask: { first: true, files: [`${back}/.env`, `${front}/.env`], held: [], fromSettings: false, install: null, start: command } });
    expect(JSON.stringify(first)).not.toContain(SECRET);
    expect(existsSync(join(copy, back, ".env"))).toBe(false);

    await running();
    expect(opened).toEqual([url]);
    expect(await (await fetch(url)).text()).toBe("ticket");
    expect(engine.trial(id)!.files).toEqual([`${back}/.env`, `${front}/.env`]);
    // What the card shows of the changes meanwhile has no env file in it.
    const shown = JSON.stringify(await engine.changes(id, run));
    expect(shown).not.toContain(SECRET);
    expect(shown).not.toContain(".env\"");
    await expect(engine.tryIt(id, { run })).rejects.toThrow("is being tried right now");

    expect(await engine.stopTrying(id)).toEqual({ trial: null, ask: null });
    await nothingLeft();
    expect((await engine.changes(id, run)).files.map((f) => f.path)).toEqual(["work.txt"]);
    expect((await ticket()).status).toBe("needs-approval");
    expect(readFileSync(join(configDir, "tryit.json"), "utf8")).not.toContain(SECRET);

    // The next time it just starts.
    expect((await engine.tryIt(id, { run })).ask).toBeNull();
    await until(() => engine.trial(id)?.state === "running");
  }, 90_000);

  it("stops by itself when you press Keep, and keeps only the ticket's own work", async () => {
    const { engine, id, dir, running, nothingLeft, git, ticket } = await waiting();
    await running();
    await engine.approveTicket(id, "T-1", {});
    await engine.settle(id);
    expect((await ticket()).status).toBe("shipped");
    expect(engine.trial(id)).toBeNull();
    await nothingLeft();
    expect(git("show", "--name-only", "--format=", "HEAD^2").split("\n")).toEqual(["work.txt"]);
    expect(git("log", "--all", "--format=%H", "-S", SECRET)).toBe("");
    expect(readFileSync(join(dir, back, "result.txt"), "utf8")).toBe("pass\n");
  }, 60_000);

  it("stops by itself when you throw it away", async () => {
    const { engine, id, copy, running, nothingLeft } = await waiting();
    await running();
    await engine.closeTicket(id, "T-1");
    expect(existsSync(copy)).toBe(false);
    await nothingLeft();
  }, 60_000);

  it("stops before an AI goes on in that copy", async () => {
    let seen: unknown;
    const o = await waiting((call, req, nth) => {
      if (call === "build" && nth > 1) seen = [existsSync(join(req.cwd, back, ".env")), existsSync(join(req.cwd, back, "node_modules"))];
    });
    await o.running();
    const t = await o.ticket();
    await new TicketStore(o.dir).move(t.id, t.status, "You added to it.", { more: ["Make it blue"] });
    // Any look at the line sends it on.
    await o.engine.createTicket(o.id, ticketForm);
    await o.engine.settle(o.id);
    expect(seen).toEqual([false, false]);
    expect(o.engine.trial(o.id)).toBeNull();
  }, 60_000);

  it("stops when the app closes", async () => {
    const { engine, running, nothingLeft } = await waiting();
    await running();
    await engine.stopAll();
    await nothingLeft();
  }, 60_000);

  it.each([["with", true], ["without", false]])("leaves the copy as it was the next time the app opens after a crash, %s env files", async (_word, env) => {
    const { copy, running, begin, configDir, dir, engine, id, run } = await waiting();
    if (env) await running();
    else {
      for (const f of [back, front]) rmSync(join(dir, f, ".env"));
      await begin({ start: `cd ${front} && npm run dev` });
      await until(() => engine.trial(id)?.state === "running");
      writeFileSync(join(copy, "written-by-the-app.txt"), "x");
    }
    // The app is gone without a word: another one opens on the same folder.
    expect([existsSync(join(copy, back, ".env")), existsSync(join(copy, back, "node_modules"))]).toEqual([env, true]);
    const again = await startApp({ configDir, key: "k" });
    apps.push(again);
    for (const f of [`${back}/.env`, `${front}/.env`, `${back}/node_modules`]) expect(existsSync(join(copy, f))).toBe(false);
    expect((await again.engine.changes(id, run)).files.map((f) => f.path)).toEqual(["work.txt"]);
    expect(existsSync(join(dir, back, ".env"))).toBe(env);
    expect(existsSync(join(dir, back, "node_modules", "jest"))).toBe(true);
    expect(JSON.parse(readFileSync(join(configDir, "tryit.json"), "utf8")).loans).toEqual([]);
  }, 60_000);

  it("never deletes your own .env through a link the app left, and holds Keep back until the copy is clean", async () => {
    const { engine, id, dir, copy, begin, run, ticket } = await waiting();
    // Only the frontend runs, as Windows doesn't let go of a folder a program works in.
    await begin({ start: `cd ${front} && npm run dev` });
    await until(() => engine.trial(id)?.state === "running");
    const lent = join(copy, back, ".env"), yours = readdirSync(join(dir, back));
    renameSync(join(copy, back), join(copy, "moved"));
    symlinkSync(join(dir, back), join(copy, back), "junction");
    expect(existsSync(lent)).toBe(true);
    await expect(engine.approveTicket(id, "T-1", {})).rejects.toThrow(`I couldn't take ${back}/.env back`);
    expect(readFileSync(join(dir, back, ".env"), "utf8")).toContain(SECRET);
    expect(engine.trial(id)).toMatchObject({ run, state: "failed", note: expect.stringContaining("couldn't take") });
    expect((await ticket()).status).toBe("needs-approval");
    // Throwing it away still works: the whole copy goes.
    await engine.closeTicket(id, "T-1");
    expect(readFileSync(join(dir, back, ".env"), "utf8")).toContain(SECRET);
    expect(readdirSync(join(dir, back))).toEqual(yours);
    expect(existsSync(copy)).toBe(false);
  }, 60_000);

  it("says why it didn't start, without your keys, and leaves the ticket as it was", async () => {
    const { engine, id, begin, copy, nothingLeft, ticket, opened } = await waiting((call, req) => {
      if (call === "build") writeFileSync(join(req.cwd, back, "broken.txt"), "x");
    });
    // Only the backend: the page never answers.
    await begin({ start: `cd ${back} && npm run start:dev` });
    await until(() => engine.trial(id)?.state === "failed");
    const t = engine.trial(id)!;
    expect(t.note).toMatch(/stopped before http.* answered \(exit code 1\)/);
    expect(t.output).toContain("the backend broke");
    for (const value of [SECRET, MULTILINE]) expect(t.output).not.toContain(value);
    expect(t.output).toContain("•••");
    expect([t.files, opened]).toEqual([[], []]);
    await nothingLeft();
    expect(existsSync(join(copy, back, "broken.txt"))).toBe(true);
    expect((await ticket()).status).toBe("needs-approval");
  }, 60_000);

  it("says so when one of two programs ends while the page answers", async () => {
    const { engine, id, begin } = await waiting((call, req) => {
      if (call === "build") writeFileSync(join(req.cwd, back, "broken.txt"), "x");
    });
    await begin();
    await until(() => engine.trial(id)?.note);
    expect(engine.trial(id)).toMatchObject({ note: expect.stringContaining("(exit code 1)"), output: expect.stringContaining("the backend broke") });
    await engine.stopTrying(id);
    expect(engine.trial(id)).toBeNull();
  }, 60_000);

  it("never closes your own copy", async () => {
    const { engine, id, begin, dir, url, copy } = await waiting();
    const mine = spawn(process.execPath, ["main.js"], { cwd: join(dir, front), stdio: "ignore" });
    try {
      await until(async () => (await probe(url)) !== null);
      await begin();
      await until(() => engine.trial(id)?.state === "failed");
      expect(engine.trial(id)!.note).toMatch(/already running at .*Stop it first/);
      expect(await (await fetch(url)).text()).toBe("yours");
      expect(existsSync(join(copy, back, ".env"))).toBe(false);
    } finally {
      mine.kill();
    }
  }, 60_000);

  it("only takes an address on this computer, and a run with finished changes", async () => {
    const { begin, engine, id } = await waiting();
    await expect(begin({ url: "https://example.com" })).rejects.toThrow("address on this computer");
    await expect(begin({ start: " " })).rejects.toThrow("which command");
    await expect(engine.tryIt(id, { run: "../x" })).rejects.toThrow("isn't in this project");
    expect(engine.trial(id)).toBeNull();
  }, 40_000);

  it("shows the packages it misses with their commands, and installs only on that press", async () => {
    const { dir, copy, engine, id, run } = await waiting();
    rmSync(join(dir, front, "node_modules"), { recursive: true });
    const steps = [{ dir: front, command: "npm ci" }];
    expect((await engine.tryIt(id, { run, ok: true })).ask!.install).toEqual({ where: "project", steps, added: [] });
    installCommunity(dir, [front]);
    expect(missingToStart(dir, copy)).toBeNull();
    // A package only the ticket lists goes into its own copy, never into yours.
    const file = join(copy, front, "package.json"), pkg = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...pkg, dependencies: { chart: "1" } }));
    expect(missingToStart(dir, copy)).toEqual({ where: "copy", steps, added: ["chart"] });
    expect(engine.trial(id)).toBeNull();
  }, 40_000);
});

describe("page pictures by the app", () => {
  const answer = { outcome: "done", size: "normal", why: "x", touches: [], plan: "", questions: [], estimateTokens: 0, summary: "Done.", filesChanged: ["page.html"], decisions: [], lessons: [] };
  /** A PM ticket that changes a page, in the project like CommunityOS, and what the app saw while its pages were open. */
  async function pictured(take: PageTaker, agreed = true, opened?: (o: { dir: string; url: string }) => void, change: (r: Recipe) => void = () => {}) {
    const p = await startable(), quiet: boolean[] = [];
    const o = await officeOn(p.dir, (call, req) => {
      quiet.push(existsSync(join(req.cwd, back, ".env")) || existsSync(join(req.cwd, back, "node_modules")));
      if (call === "review") return ok(review(), { sessionId: "qa" });
      for (const f of ["page.html", "work.txt"]) writeFileSync(join(req.cwd, f), "ticket\n");
      return ok(answer, { sessionId: "one" });
    }, (r) => {
      r.team = Recipe.parse({ team: { members: [
        { name: "Mia", agent: "claude", roles: ["plan"] }, { name: "Fay", agent: "claude", roles: ["code"] }, { name: "Quinn", title: "QA", agent: "claude", roles: ["review"] },
      ] } }).team;
      Object.assign(r.pm, { on: true });
      Object.assign(r.saving, { on: true, oneSession: true, lightStart: true });
      r.qa.tests = false;
      change(r);
    }, { takePictures: take });
    apps.push(o.app);
    if (agreed) writeFileSync(join(o.configDir, "tryit.json"), JSON.stringify({ agreed: [o.id], start: { [o.id]: { start: p.command, url: p.url } }, loans: [] }));
    opened?.(p);
    await o.engine.createTicket(o.id, ticketForm);
    await o.engine.settle(o.id);
    const state = (await o.runs())[0]!;
    return { ...p, ...o, state, quiet, folder: join(p.dir, ".ai-connectors", "worktrees", `${state.id}-pages`) };
  }
  const png = Buffer.from("not really a picture");

  it("start the ticket's version with your env files, and take them out before any AI goes on", async () => {
    let page = "", env = false;
    const t = await pictured(async (o) => {
      page = await (await fetch(o.base)).text();
      env = existsSync(join(o.folder, "..", o.folder.split(/[\\/]/).at(-1)!.replace(/-pages$/, ""), back, ".env"));
      mkdirSync(o.folder, { recursive: true });
      writeFileSync(join(o.folder, "1-375.png"), png);
      return [{ page: o.pages[0]!, login: false, problem: null, sideways: 0, errors: [`connecting with ${SECRET}`, `${"x".repeat(290)} ${SECRET}`], pictures: [{ width: 375, file: join(o.folder, "1-375.png") }] }];
    });
    expect([page, env]).toEqual(["ticket", true]);
    expect(t.quiet.length).toBeGreaterThan(1);
    expect(t.quiet).not.toContain(true);
    for (const port of t.ports) expect(await probe(at(port), 500)).toBeNull();
    expect(t.state.qa!.pages!.pages[0]!.errors).toEqual(["connecting with •••", expect.stringMatching(/^x+ •••$/)]);
    expect(t.prompts.join("\n")).not.toContain(SECRET);

    expect(await t.engine.pagePicture(t.id, t.state.id, 1, 375)).toEqual(png);
    for (const [n, w] of [[2, 375], [1, 9], [Number.NaN, 375]] as const) await expect(t.engine.pagePicture(t.id, t.state.id, n, w)).rejects.toThrow("no such picture");
    expect(t.git("status", "--porcelain", "--untracked-files=all")).not.toContain("-pages");
    await t.engine.approveTicket(t.id, "T-1", {});
    expect((await t.ticket()).status).toBe("shipped");
    expect(existsSync(t.folder)).toBe(false);
    expect(t.git("show", "--name-only", "--format=", "HEAD^2").split("\n").sort()).toEqual(["page.html", "work.txt"]);
  }, 90_000);

  it("never start by themselves where you haven't said yes to Try it", async () => {
    let opened = 0;
    const t = await pictured(async () => (opened++, []), false);
    expect(opened).toBe(0);
    expect(t.state.qa!.pages!.note).toContain("press Try it once");
    expect((await t.ticket()).status).toBe("needs-approval");
  }, 60_000);

  it("leave your own running copy alone, and take none", async () => {
    let opened = 0;
    const mine = createServer((s) => s.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
    try {
      const t = await pictured(async () => (opened++, []), true, ({ url }) => void mine.listen(Number(new URL(url).port), "127.0.0.1"));
      expect(opened).toBe(0);
      expect(t.state.qa!.pages!.note).toContain("something is running at");
    } finally {
      mine.close();
    }
  }, 60_000);

  it("keep autopilot from shipping a page that is still wrong", async () => {
    const wide = async (o: { pages: string[] }) => [{ page: o.pages[0]!, login: false, problem: null, sideways: 40, errors: [], pictures: [] }];
    const t = await pictured(wide, true, undefined, (r) => void (r.tickets.autoShip = true));
    const now = await t.ticket();
    expect(now.status).toBe("needs-approval");
    expect(now.history.at(-1)!.note).toContain("A page it changed still has a problem");
  }, 60_000);

  it("clean up when taking them fails, and say so on the ticket", async () => {
    const t = await pictured(async () => { throw new Error("The window broke."); });
    expect(t.state.qa!.pages).toMatchObject({ pages: [], failed: true, note: expect.stringContaining("The window broke.") });
    expect(t.quiet).not.toContain(true);
    for (const port of t.ports) expect(await probe(at(port), 500)).toBeNull();
  }, 60_000);
});
