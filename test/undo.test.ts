import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { catchUp, createWorktree, keepChanges, undoInfo, undoKeep } from "../src/core/git.js";
import { tempGitRepo } from "./helpers.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const put = (dir: string, file: string, text: string) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
// Git on Windows may check a file out with CRLF line endings.
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n");
const LINES = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";

function repoWith(files: Record<string, string>) {
  const repo = tempGitRepo();
  git(repo, "config", "user.name", "Lee");
  git(repo, "config", "user.email", "lee@example.com");
  for (const [f, t] of Object.entries(files)) put(repo, f, t);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "set up");
  return repo;
}
async function keep(repo: string, id: string, files: Record<string, string>) {
  const wt = await createWorktree(repo, id);
  for (const [f, t] of Object.entries(files)) put(wt.path, f, t);
  const { target, commit } = await keepChanges(repo, wt, `Keep ${id}`);
  return { target, commit: commit! };
}
const undo = async (repo: string, kept: { target: string; commit: string }) => undoKeep(repo, kept, (await undoInfo(repo, kept)).head);

describe("undoing a kept ticket", () => {
  it("adds one commit that takes only that ticket back, with newer work on top left alone", async () => {
    const repo = repoWith({ "a.txt": LINES, "gone.txt": "x\n" });
    const wt = await createWorktree(repo, "one");
    put(wt.path, "a.txt", LINES.replace("1", "one"));
    put(wt.path, "new/page.txt", "hi\n");
    git(wt.path, "rm", "-q", "gone.txt");
    const res = await keepChanges(repo, wt, "Keep one"), kept = { target: res.target, commit: res.commit! };
    await keep(repo, "two", { "a.txt": LINES.replace("1", "one").replace("9", "nine") });
    const before = git(repo, "rev-parse", "HEAD");

    const info = await undoInfo(repo, kept);
    expect(info).toMatchObject({ blocked: null, target: "main", head: before, pushed: false });
    expect(info.files.sort()).toEqual(["a.txt", "gone.txt", "new/page.txt"]);
    const { commit } = await undoKeep(repo, kept, info.head);

    expect(read(repo, "a.txt")).toBe(LINES.replace("9", "nine"));
    expect([existsSync(join(repo, "new/page.txt")), read(repo, "gone.txt")]).toEqual([false, "x\n"]);
    expect([git(repo, "rev-parse", "HEAD"), git(repo, "rev-parse", "HEAD^"), git(repo, "status", "--porcelain", "--untracked-files=no")]).toEqual([commit, before, ""]);
    expect(git(repo, "log", "-1", "--format=%s")).toBe("Undo: Keep one");
    expect(git(repo, "log", "-1", "--format=%an")).toBe("Lee");
    // A second press finds nothing left to take back.
    expect((await undoInfo(repo, kept)).blocked).toContain("already");
  });

  it("changes nothing when newer work changed the same lines, and names that work", async () => {
    const repo = repoWith({ "a.txt": LINES });
    const kept = await keep(repo, "one", { "a.txt": LINES.replace("1", "one") });
    await keep(repo, "two", { "a.txt": LINES.replace("1", "uno") });
    const info = await undoInfo(repo, kept), head = git(repo, "rev-parse", "HEAD");
    expect(info.blocked).toContain("Keep two");
    await expect(undoKeep(repo, kept, info.head)).rejects.toThrow("Keep two");
    expect([git(repo, "rev-parse", "HEAD"), git(repo, "status", "--porcelain", "--untracked-files=no"), read(repo, "a.txt")]).toEqual([head, "", LINES.replace("1", "uno")]);
  });

  it("takes back only the ticket's own work when it was brought up to date first", async () => {
    const repo = repoWith({ "a.txt": LINES, "b.txt": "b\n" });
    const wt = await createWorktree(repo, "one");
    put(wt.path, "a.txt", LINES.replace("1", "one"));
    put(repo, "a.txt", LINES.replace("9", "nine"));
    put(repo, "b.txt", "mine\n");
    git(repo, "commit", "-qam", "my own work");
    await catchUp(repo, wt, "one");
    const { target, commit } = await keepChanges(repo, wt, "Keep one");
    await undo(repo, { target, commit: commit! });
    expect([read(repo, "a.txt"), read(repo, "b.txt")]).toEqual([LINES.replace("9", "nine"), "mine\n"]);
  });

  it("waits for your own uncommitted work, but not for a saved setting", async () => {
    const repo = repoWith({ "a.txt": LINES, "b.txt": "b\n", "ai-connectors.yaml": "a: 1\n" });
    const kept = await keep(repo, "one", { "a.txt": LINES.replace("1", "one") });
    put(repo, "b.txt", "half done\n");
    expect((await undoInfo(repo, kept)).blocked).toContain("aren't committed yet");
    await expect(undo(repo, kept)).rejects.toThrow("aren't committed yet");
    expect(read(repo, "b.txt")).toBe("half done\n");
    git(repo, "checkout", "-q", "b.txt");
    put(repo, "ai-connectors.yaml", "a: 2\n");
    await undo(repo, kept);
    expect([read(repo, "a.txt"), read(repo, "ai-connectors.yaml")]).toEqual([LINES, "a: 2\n"]);
    expect(git(repo, "show", "--name-only", "--format=", "HEAD")).toBe("a.txt");
  });

  it("never commits something you staged yourself, also in a file the shared memory writes", async () => {
    const repo = repoWith({ "a.txt": LINES, "AGENTS.md": "# Agents\n" });
    const kept = await keep(repo, "one", { "a.txt": LINES.replace("1", "one") }), head = git(repo, "rev-parse", "HEAD");
    put(repo, "AGENTS.md", "# Agents\n- Mine\n");
    git(repo, "add", "AGENTS.md");
    await expect(undo(repo, kept)).rejects.toThrow("aren't committed yet");
    expect([git(repo, "rev-parse", "HEAD"), git(repo, "diff", "--cached", "--name-only")]).toEqual([head, "AGENTS.md"]);
    // Changed but not staged, as the shared memory leaves it, it stays out of the commit.
    git(repo, "reset", "-q");
    await undo(repo, kept);
    expect([git(repo, "show", "--name-only", "--format=", "HEAD"), read(repo, "AGENTS.md")]).toEqual(["a.txt", "# Agents\n- Mine\n"]);
  });

  it("says which branch to go to, when the work isn't in yours, and when you're in the middle of a merge", async () => {
    const repo = repoWith({ "a.txt": LINES });
    const base = git(repo, "rev-parse", "HEAD"), kept = await keep(repo, "one", { "a.txt": LINES.replace("1", "one") });
    git(repo, "checkout", "-qb", "other");
    expect((await undoInfo(repo, kept)).blocked).toContain("Switch to main");
    git(repo, "checkout", "-q", "main");
    writeFileSync(join(repo, ".git", "MERGE_HEAD"), kept.commit + "\n");
    expect((await undoInfo(repo, kept)).blocked).toContain("middle of");
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(true);
    git(repo, "merge", "--quit");
    git(repo, "reset", "-q", "--hard", base);
    expect((await undoInfo(repo, kept)).blocked).toContain("isn't in main any more");
    expect((await undoInfo(repo, { target: "main", commit: "0".repeat(40) })).blocked).toContain("isn't in main any more");
  });

  it("undoes nothing when your branch moved since you looked", async () => {
    const repo = repoWith({ "a.txt": LINES });
    const kept = await keep(repo, "one", { "a.txt": LINES.replace("1", "one") }), { head } = await undoInfo(repo, kept);
    await keep(repo, "two", { "b.txt": "b\n" });
    await expect(undoKeep(repo, kept, head)).rejects.toThrow("changed since you looked");
    expect(read(repo, "a.txt")).toBe(LINES.replace("1", "one"));
  });

  it("puts everything back when git can't write the commit", async () => {
    const repo = repoWith({ "a.txt": LINES, "ai-connectors.yaml": "a: 1\n" });
    const kept = await keep(repo, "one", { "a.txt": LINES.replace("1", "one") }), { head } = await undoInfo(repo, kept);
    put(repo, "ai-connectors.yaml", "a: 2\n");
    git(repo, "config", "core.hooksPath", ".git/hooks");
    mkdirSync(join(repo, ".git", "hooks"), { recursive: true });
    writeFileSync(join(repo, ".git", "hooks", "prepare-commit-msg"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await expect(undoKeep(repo, kept, head)).rejects.toThrow("couldn't undo");
    expect([git(repo, "rev-parse", "HEAD"), read(repo, "a.txt"), read(repo, "ai-connectors.yaml"), git(repo, "status", "--porcelain", "--untracked-files=no")]).toEqual([head, LINES.replace("1", "one"), "a: 2\n", "M ai-connectors.yaml"]);
    expect(existsSync(join(repo, ".git", "REVERT_HEAD"))).toBe(false);
  });

  it("knows when the ticket is on the remote already", async () => {
    const repo = repoWith({ "a.txt": LINES }), far = tempGitRepo();
    git(far, "checkout", "-qb", "side");
    git(repo, "remote", "add", "origin", far);
    const kept = await keep(repo, "one", { "a.txt": LINES.replace("1", "one") });
    git(repo, "push", "-qf", "origin", "main:pushed");
    git(repo, "fetch", "-q", "origin");
    expect((await undoInfo(repo, kept)).pushed).toBe(true);
    await undo(repo, kept);
    // The remote still has it: Undo never pushes.
    expect(git(far, "rev-parse", "pushed")).toBe(kept.commit);
  });
});
