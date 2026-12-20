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

export interface RunChanges {
  files: Array<{ path: string; added: number; removed: number; status: "added" | "changed" | "deleted" }>;
  /** The changes as a unified diff, cut short past a size you can read. */
  diff: string;
  truncated: boolean;
  /** The branch the changes would merge into: the one your checkout is on. */
  target: string | null;
}

const MAX_DIFF = 200_000;

/** What a run changed in its worktree since its base, new files included. */
export async function runChanges(worktree: { path: string; base: string }, repoDir: string): Promise<RunChanges> {
  const target = await currentBranch(repoDir);
  if (!existsSync(worktree.path)) return { files: [], diff: "", truncated: false, target };
  await git(worktree.path, ["add", "-A"]);
  const numstat = await git(worktree.path, ["diff", "--cached", "--numstat", "--no-renames", worktree.base]);
  const status = await git(worktree.path, ["diff", "--cached", "--name-status", "--no-renames", worktree.base]);
  const kinds = new Map<string, string>();
  for (const line of status.split("\n").filter(Boolean)) {
    const [k, ...rest] = line.split("\t");
    kinds.set(rest.join("\t"), k ?? "M");
  }
  const files = numstat
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [a, r, ...rest] = line.split("\t");
      const path = rest.join("\t");
      const k = kinds.get(path);
      return {
        path,
        added: a === "-" ? 0 : Number(a),
        removed: r === "-" ? 0 : Number(r),
        status: (k === "A" ? "added" : k === "D" ? "deleted" : "changed") as "added" | "changed" | "deleted",
      };
    });
  const { stdout } = await run("git", ["-c", "core.longpaths=true", "diff", "--cached", "--no-renames", worktree.base], {
    cwd: worktree.path,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const truncated = stdout.length > MAX_DIFF;
  return { files, diff: truncated ? stdout.slice(0, MAX_DIFF) : stdout, truncated, target };
}

/** The branch a checkout is on, or null when it is on no branch. */
export async function currentBranch(cwd: string): Promise<string | null> {
  try {
    const name = await git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    return name || null;
  } catch {
    return null;
  }
}

export class KeepError extends Error {}
/** The keep was turned back before anything changed, so it can simply be tried again later. */
export class KeepRefused extends KeepError {}

/**
 * Keep a run's changes: commit them on the run's branch, merge that branch into the branch your
 * checkout is on, then remove the worktree and the branch. If the merge can't go through cleanly,
 * nothing in your checkout changes and the run's branch stays as it was.
 */
/**
 * Whether a path, as git status shows it from the repository's top, is one the shared memory keeps up to date:
 * AGENTS.md and CLAUDE.md anywhere, anything under .ai-connectors/ (the brain, runs and conversations), and
 * any other folder given, such as an Obsidian vault that sits inside the project.
 */
export function isSharedMemoryPath(path: string, sharedDirs: string[] = []): boolean {
  const p = path.trim().replace(/^"|"$/g, "").replace(/\\/g, "/");
  if (/(^|\/)(AGENTS|CLAUDE)\.md$/.test(p)) return true;
  return [".ai-connectors", ...sharedDirs]
    .map((d) => d.replace(/\\/g, "/").replace(/^\.\/|\/+$/g, ""))
    .some((d) => d !== "" && d !== "." && !d.startsWith("../") && (p === d || p.startsWith(d + "/")));
}

export async function keepChanges(
  repoDir: string,
  worktree: { path: string; branch: string; base: string },
  message: string,
  sharedDirs: string[] = [],
): Promise<{ target: string; commit: string | null; files: number }> {
  const target = await currentBranch(repoDir);
  if (!target) throw new KeepRefused("Your project isn't on a branch right now, so there's nowhere to merge the changes. Check out a branch first.");
  // The shared memory writes to its own files after each run; those don't count as your work.
  const dirty = (await git(repoDir, ["status", "--porcelain", "--untracked-files=no"]))
    .split("\n")
    .filter((l) => l.trim() && !l.slice(3).split(" -> ").every((path) => isSharedMemoryPath(path, sharedDirs)));
  if (dirty.length) throw new KeepRefused("Your project has changes that aren't committed yet. Commit or stash them first, so nothing of yours gets mixed in.");
  const who = await identity(repoDir);
  let files = 0;
  if (existsSync(worktree.path)) {
    await git(worktree.path, ["add", "-A"]);
    const staged = await git(worktree.path, ["diff", "--cached", "--name-only"]);
    files = staged.split("\n").filter(Boolean).length;
    if (files) await git(worktree.path, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "commit", "--no-verify", "-q", "-m", message]);
  }
  const ahead = await git(repoDir, ["rev-list", "--count", `${target}..${worktree.branch}`]).catch(() => "0");
  let commit: string | null = null;
  if (Number(ahead) > 0) {
    try {
      await git(repoDir, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "merge", "--no-ff", "--no-edit", "-m", message, worktree.branch]);
      commit = await git(repoDir, ["rev-parse", "HEAD"]);
    } catch {
      await git(repoDir, ["merge", "--abort"]).catch(() => undefined);
      throw new KeepError(
        `The changes clash with what's on ${target} now, so I didn't merge them. They're still on the branch ${worktree.branch}; merge it by hand, or throw them away.`,
      );
    }
  }
  await removePartWorktree(repoDir, worktree.path, worktree.branch);
  return { target, commit, files };
}

/** Throw a run's changes away: remove its worktree and delete its branch. */
export async function discardChanges(repoDir: string, worktree: { path: string; branch: string }): Promise<void> {
  await removePartWorktree(repoDir, worktree.path, worktree.branch);
  await git(repoDir, ["worktree", "prune"]).catch(() => undefined);
}

async function identity(repoDir: string): Promise<{ name: string; email: string }> {
  const name = await git(repoDir, ["config", "user.name"]).catch(() => "");
  const email = await git(repoDir, ["config", "user.email"]).catch(() => "");
  return { name: name || "ai-connectors", email: email || "ai-connectors@localhost" };
}
