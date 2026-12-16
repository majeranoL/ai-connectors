import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { STATE_DIR } from "./store.js";

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  // core.longpaths lets worktrees deep inside .ai-connectors pass Windows' 260-character path limit.
  const { stdout } = await run("git", ["-c", "core.longpaths=true", ...args], { cwd, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  return stdout.trim();
}

export async function gitRoot(cwd: string): Promise<string | null> {
  try {
    // On Windows git prints C:/Users/...; resolve() turns that into the usual C:\Users\... form.
    return resolve(await git(cwd, ["rev-parse", "--show-toplevel"]));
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

/** A throwaway worktree for one part of a split build, on its own branch from the run's base. */
export async function createPartWorktree(
  repoDir: string,
  runId: string,
  worker: number,
  base: string,
): Promise<{ path: string; branch: string }> {
  const branch = `ai-connectors/${runId}--part-${worker}`;
  const path = join(repoDir, STATE_DIR, "worktrees", `${runId}--part-${worker}`);
  if (!existsSync(path)) {
    await git(repoDir, ["worktree", "add", "-B", branch, path, base]);
  }
  return { path, branch };
}

/** Everything a part changed since base, new files included, as a binary-safe patch. */
export async function diffSince(cwd: string, base: string): Promise<string> {
  await git(cwd, ["add", "-A"]);
  const { stdout } = await run("git", ["diff", "--cached", "--binary", base], { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** Apply a patch to a worktree if it applies cleanly. Returns false (and changes nothing) if it doesn't. */
export async function applyPatch(cwd: string, patchFile: string): Promise<boolean> {
  try {
    await git(cwd, ["apply", "--check", "--whitespace=nowarn", patchFile]);
    await git(cwd, ["apply", "--whitespace=nowarn", patchFile]);
    return true;
  } catch {
    return false;
  }
}

/** Remove a part's worktree and branch once its patch is saved. */
export async function removePartWorktree(repoDir: string, path: string, branch: string): Promise<void> {
  await git(repoDir, ["worktree", "remove", "--force", path]).catch(() => undefined);
  await git(repoDir, ["branch", "-D", branch]).catch(() => undefined);
}
