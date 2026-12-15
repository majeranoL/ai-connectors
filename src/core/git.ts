import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./store.js";

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

export async function gitRoot(cwd: string): Promise<string | null> {
  try {
    return await git(cwd, ["rev-parse", "--show-toplevel"]);
  } catch {
    return null;
  }
}

export async function hasCommits(cwd: string): Promise<boolean> {
  try {
    await git(cwd, ["rev-parse", "--verify", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Give the building agent its own branch and worktree, so it never edits the
 * checkout you are working in. Reviewers read the same worktree.
 */
export async function createWorktree(repoDir: string, runId: string): Promise<{ path: string; branch: string; base: string }> {
  const base = await git(repoDir, ["rev-parse", "HEAD"]);
  const branch = `ai-connectors/${runId}`;
  const path = join(repoDir, STATE_DIR, "worktrees", runId);
  if (!existsSync(path)) {
    await git(repoDir, ["worktree", "add", "-b", branch, path, base]);
  }
  return { path, branch, base };
}

export async function changedFiles(cwd: string, base: string): Promise<string[]> {
  const tracked = await git(cwd, ["diff", "--name-only", base]);
  const untracked = await git(cwd, ["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...tracked.split("\n"), ...untracked.split("\n")].filter(Boolean))];
}
