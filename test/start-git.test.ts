import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { firstCommit, firstCommitInfo } from "../src/core/startgit.js";
import type { AppServer } from "../src/desktop/server.js";
import { officeOn, tempDir, tempGitRepo } from "./helpers.js";

const apps: AppServer[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) {
    await a.engine.stopAll();
    await a.close();
  }
});

// Put together here, so no scanner takes this file for a leak.
const KEY = "sk-ant-" + "a1B2c3D4e5F6g7H8i9J0k1";
const ME = { name: "Lian", email: "lian@example.com" };
const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
const folder = (files: Record<string, string | Buffer>) => {
  const dir = tempDir();
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
};
const ticked = async (dir: string, shared: string[] = []) => (await firstCommitInfo(dir, shared)).files.filter((f) => f.ticked).map((f) => f.path);
const committed = (dir: string) => git(dir, "ls-tree", "-r", "--name-only", "HEAD").split("\n");

describe("the first commit", () => {
  it("lists every file that would go in, reads git's ignore rules, and changes nothing", async () => {
    const dir = folder({ ".gitignore": "dist/\n", "index.html": "<h1>Hi</h1>", "src/my app.js": "run()", "dist/out.js": "x" });
    const info = await firstCommitInfo(dir);
    expect(info).toMatchObject({ blocked: null, branch: "main" });
    expect(info.files.map((f) => f.path)).toEqual([".gitignore", "index.html", "src/my app.js"]);
    expect(info.files.every((f) => f.ticked && !f.why)).toBe(true);
    expect(existsSync(join(dir, ".git"))).toBe(false);
  });

  it("leaves out what looks like a password, a key, an installed package or a very big file, unless you tick it", async () => {
    const dir = folder({
      "app.js": "run()",
      ".env": "PASSWORD=x",
      ".env.example": "PASSWORD=",
      "config.js": `const k = "${KEY}"`,
      // Far past where a shown diff is cut, and in the text Windows PowerShell writes.
      "deep.js": "x".repeat(400_000) + `\n"${KEY}"`,
      "wide.txt": Buffer.from(`key ${KEY}`, "utf16le"),
      "node_modules/a/index.js": "a",
      "web/node_modules/b/index.js": "b",
      "web/node_modules/c/index.js": "c",
      "dump.sql": Buffer.alloc(6 * 1024 * 1024),
    });
    expect(await ticked(dir)).toEqual([".env.example", "app.js"]);
    const { files } = await firstCommitInfo(dir);
    // A folder of packages is one line, not thousands.
    expect(files.filter((f) => f.path.includes("node_modules")).map((f) => [f.path, f.count])).toEqual([["node_modules/", 1], ["web/node_modules/", 2]]);
    expect(files.filter((f) => f.why && !f.ticked)).toHaveLength(7);
    expect(files.find((f) => f.path === "deep.js")!.why).toContain("Anthropic API key");
    expect(files.find((f) => f.path === "wide.txt")!.why).toContain("Anthropic API key");
    expect(JSON.stringify(files)).not.toContain(KEY);
  });

  it("keeps the app's chats and run records out for good, and lists the shared memory unticked", async () => {
    const dir = folder({
      "app.js": "run()",
      "ai-connectors.yaml": "version: 1\n",
      "AGENTS.md": "<!-- ai-connectors:memory start -->\nnote\n<!-- ai-connectors:memory end -->\n",
      ".ai-connectors/.gitignore": "worktrees/\nbrain/.obsidian/\n",
      ".ai-connectors/chat/a.json": "{}",
      ".ai-connectors/runs/1/run.json": "{}",
      ".ai-connectors/usage.json": "{}",
      ".ai-connectors/brain/Memory/Lessons.md": "a lesson",
      "notes/Home.md": "a note",
    });
    const { files } = await firstCommitInfo(dir, ["notes"]);
    expect(files.filter((f) => f.ticked).map((f) => f.path)).toEqual([".ai-connectors/.gitignore", "ai-connectors.yaml", "app.js"]);
    expect(files.filter((f) => !f.ticked).map((f) => f.path)).toEqual([".ai-connectors/brain/Memory/Lessons.md", "AGENTS.md", "notes/Home.md"]);
    await expect(firstCommit(dir, { ...ME, files: [".ai-connectors/chat/a.json"], seen: [] }, ["notes"])).rejects.toThrow("changed since you looked");
    await firstCommit(dir, { ...ME, files: await ticked(dir, ["notes"]), seen: [] }, ["notes"]);
    // And a later commit of everything doesn't bring them in either.
    git(dir, "add", "-A");
    expect(git(dir, "diff", "--cached", "--name-only")).not.toMatch(/chat|runs|usage/);
  });

  it("commits what you ticked and nothing else, under the name you gave, for this project only", async () => {
    const dir = folder({ "a.txt": "a", "b [1].txt": "b", ".env": "X=1" });
    const res = await firstCommit(dir, { ...ME, files: ["a.txt", "b [1].txt"], seen: [] });
    expect(res).toMatchObject({ branch: "main", files: 2 });
    expect(committed(dir)).toEqual(["a.txt", "b [1].txt"]);
    expect(git(dir, "log", "--format=%an|%ae|%s")).toBe("Lian|lian@example.com|First commit");
    expect([git(dir, "config", "--local", "user.name"), git(dir, "config", "--local", "user.email")]).toEqual([ME.name, ME.email]);
    expect(git(dir, "status", "--porcelain")).toBe("?? .env");
    expect((await firstCommitInfo(dir)).blocked).toContain("has a git history");
  });

  it("takes a warned file only when you saw its warning", async () => {
    const dir = folder({ "a.txt": "a", "b.txt": "b" });
    const files = await ticked(dir);
    writeFileSync(join(dir, "b.txt"), KEY);
    await expect(firstCommit(dir, { ...ME, files, seen: [] })).rejects.toThrow("b.txt");
    rmSync(join(dir, "a.txt"));
    await expect(firstCommit(dir, { ...ME, files, seen: ["b.txt"] })).rejects.toThrow("changed since you looked");
    expect(existsSync(join(dir, ".git"))).toBe(false);
    await firstCommit(dir, { ...ME, files: ["b.txt"], seen: ["b.txt"] });
    expect(committed(dir)).toEqual(["b.txt"]);
  });

  it("asks for a name and an email git can use, and takes a folder of packages whole when you tick it", async () => {
    const dir = folder({ "node_modules/a/index.js": "a", "a.txt": "a" });
    for (const [who, says] of [[{ name: " ", email: ME.email }, "name"], [{ name: "Li\nan", email: ME.email }, "name"], [{ name: "Lian", email: "nope" }, "email"], [{ name: "Lian", email: "a@b<c" }, "email"]] as const)
      await expect(firstCommit(dir, { ...who, files: ["a.txt"], seen: [] })).rejects.toThrow(says);
    await expect(firstCommit(dir, { ...ME, files: [], seen: [] })).rejects.toThrow("Tick at least one");
    expect(existsSync(join(dir, ".git"))).toBe(false);
    await firstCommit(dir, { ...ME, files: ["node_modules/"], seen: ["node_modules/"] });
    expect(committed(dir)).toEqual(["node_modules/a/index.js"]);
  });

  it("uses a git folder that has no commit yet, and leaves out a folder with a history of its own", async () => {
    const dir = folder({ "a.txt": "a", "inner/x.txt": "x" });
    git(dir, "init", "-q", "-b", "trunk");
    git(join(dir, "inner"), "init", "-q");
    git(join(dir, "inner"), "add", ".");
    git(join(dir, "inner"), "-c", "user.name=a", "-c", "user.email=a@b.c", "commit", "-qm", "x");
    const info = await firstCommitInfo(dir);
    expect(info.branch).toBe("trunk");
    expect(info.files.find((f) => f.path === "inner/")).toMatchObject({ ticked: false, never: true });
    await expect(firstCommit(dir, { ...ME, files: ["a.txt", "inner/"], seen: ["inner/"] })).rejects.toThrow("inner/");
    // Something you staged but didn't tick stays out.
    git(dir, "add", "a.txt");
    writeFileSync(join(dir, "b.txt"), "b");
    await firstCommit(dir, { ...ME, files: ["b.txt"], seen: [] });
    expect(committed(dir)).toEqual(["b.txt"]);
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("a");
  });
});

it("a ticket gets a branch of its own from the moment git started", async () => {
  const dir = tempGitRepo();
  writeFileSync(join(dir, "a.txt"), "a");
  const got = await officeOn(dir, () => undefined, (r) => { r.approvePlan = false; r.only = "claude"; });
  apps.push(got.app);
  rmSync(join(dir, ".git"), { recursive: true, force: true });
  const shown = async () => (await got.engine.projects()).find((p) => p.id === got.id)!.noHistory;
  expect(await shown()).toBe(true);
  const info = await got.engine.gitStart(got.id);
  expect(info.files.filter((f) => f.ticked).map((f) => f.path)).toContain("a.txt");
  await got.engine.startGit(got.id, { ...ME, files: info.files.filter((f) => f.ticked).map((f) => f.path), seen: [] });
  expect(await shown()).toBe(false);
  await expect(got.engine.startGit(got.id, { ...ME, files: ["a.txt"], seen: [] })).rejects.toThrow("has a git history");
});
