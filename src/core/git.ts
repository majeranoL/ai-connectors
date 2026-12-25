import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { unlinkFolders } from "./packages.js";
import { STATE_DIR } from "./store.js";

const run = promisify(execFile);

/** core.longpaths lets worktrees deep inside .ai-connectors pass Windows' 260-character path limit; core.quotepath=off keeps a name like año.txt as it is. */
const ALWAYS = ["-c", "core.longpaths=true", "-c", "core.quotepath=off"];

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", [...ALWAYS, ...args], { cwd, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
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
export async function createWorktree(repoDir: string, runId: string, from = "HEAD"): Promise<{ path: string; branch: string; base: string }> {
  const base = await git(repoDir, ["rev-parse", "--verify", `${from}^{commit}`]);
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
  // A link that stays would lead git into your own packages, so with one left the folder stays too.
  const clear = await unlinkFolders(path).then(() => true, () => !existsSync(path));
  if (clear) await git(repoDir, ["worktree", "remove", "--force", path]).catch(() => undefined);
  await git(repoDir, ["branch", "-D", branch]).catch(() => undefined);
}

export interface RunChanges {
  files: Array<{ path: string; added: number; removed: number; status: "added" | "changed" | "deleted" }>;
  /** The changes as a unified diff, all of it: the key check reads every line. */
  diff: string;
  /** The branch the changes would merge into: the one your checkout is on. */
  target: string | null;
}

/** Whatever your git settings say about how a diff looks, the key check and the screen read this form. */
const PLAIN_DIFF = ["--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];

const MAX_DIFF = 200_000;

/** A diff cut short past a size you can read, for the screen. */
export function shownDiff(diff: string): { diff: string; truncated: boolean } {
  return { diff: diff.slice(0, MAX_DIFF), truncated: diff.length > MAX_DIFF };
}

/** What a run changed in its worktree since its base, new files included. */
export async function runChanges(worktree: { path: string; base: string }, repoDir: string): Promise<RunChanges> {
  const target = await currentBranch(repoDir);
  if (!existsSync(worktree.path)) return { files: [], diff: "", target };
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
  const { stdout } = await run("git", [...ALWAYS, "diff", "--cached", "--no-renames", ...PLAIN_DIFF, worktree.base], {
    cwd: worktree.path,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return { files, diff: stdout, target };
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

/**
 * Whether the checkout holds uncommitted work of yours. The shared memory writes to its own files after each run, and
 * Settings writes ai-connectors.yaml; those don't count, unless the yaml is staged or in `touched`, the files about to change.
 */
async function hasOwnWork(repoDir: string, sharedDirs: string[], touched: string[]): Promise<boolean> {
  const { stdout } = await run("git", ["status", "--porcelain", "-z", "--untracked-files=no"], { cwd: repoDir, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  const parts = stdout.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!;
    if (!line) continue;
    const paths = [line.slice(3)];
    // A renamed file's old name comes after it, as a part of its own.
    if (/[RC]/.test(line.slice(0, 2))) paths.push(parts[++i] ?? "");
    const setting = line.startsWith(" M") && /(^|\/)ai-connectors\.yaml$/.test(paths[0]!) && !touched.includes(paths[0]!);
    if (!setting && !paths.every((p) => isSharedMemoryPath(p, sharedDirs))) return true;
  }
  return false;
}

/**
 * Keep a run's changes: commit them on the run's branch, merge that branch into the branch your
 * checkout is on, then remove the worktree and the branch. If the merge can't go through cleanly,
 * nothing in your checkout changes and the run's branch stays as it was.
 */
export async function keepChanges(
  repoDir: string,
  worktree: { path: string; branch: string; base: string },
  message: string,
  sharedDirs: string[] = [],
): Promise<{ target: string; commit: string | null; files: number }> {
  const target = await currentBranch(repoDir);
  if (!target) throw new KeepRefused("Your project isn't on a branch right now, so there's nowhere to merge the changes. Check out a branch first.");
  if (await hasOwnWork(repoDir, sharedDirs, existsSync(worktree.path) ? await changedFiles(worktree.path, worktree.base) : [])) throw new KeepRefused("Your project has changes that aren't committed yet. Commit or stash them first, so nothing of yours gets mixed in.");
  const who = await identity(repoDir);
  let files = 0;
  const waits = () => git(repoDir, ["rev-list", "--count", `${target}..${worktree.branch}`]).then(Number, () => 0);
  if (!existsSync(worktree.path) && !(await waits())) throw new KeepRefused("The copy with these changes isn't on this computer any more, so there's nothing left to keep. Throw the ticket away, or start it over.");
  if (existsSync(worktree.path)) {
    await git(worktree.path, ["add", "-A"]);
    const staged = await git(worktree.path, ["diff", "--cached", "--name-only"]);
    files = staged.split("\n").filter(Boolean).length;
    if (files) await git(worktree.path, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "commit", "--no-verify", "-q", "-m", message]);
  }
  // A run brought up to date has some of its work committed already: count every file it changes against the target.
  const all = await git(repoDir, ["diff", "--name-only", `${target}...${worktree.branch}`]).catch(() => "");
  files = Math.max(files, all.split("\n").filter(Boolean).length);
  let commit: string | null = null;
  if (await waits()) {
    try {
      // Like the commit on the run's branch, without the project's own commit hooks: they'd turn back a message they don't know.
      await git(repoDir, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "merge", "--no-verify", "--no-ff", "--no-edit", "-m", message, worktree.branch]);
      commit = await git(repoDir, ["rev-parse", "HEAD"]);
    } catch (err) {
      const clash = await git(repoDir, ["ls-files", "--unmerged"]).catch(() => "");
      await git(repoDir, ["merge", "--abort"]).catch(() => undefined);
      if (!clash) throw new KeepRefused(notMerged(String((err as { stderr?: string }).stderr || (err as Error).message), target));
      throw new KeepError(
        `The changes clash with what's on ${target} now, so I didn't merge them. They're still on the branch ${worktree.branch}: press Bring them up to date and the member who built them sorts out the clash, or throw them away.`,
      );
    }
  }
  await removePartWorktree(repoDir, worktree.path, worktree.branch);
  return { target, commit, files };
}

/** Why git didn't merge, when no lines clash: bringing the changes up to date wouldn't help. */
function notMerged(said: string, target: string): string {
  const files = inTheWay(said);
  if (files.length) return `These changes bring ${files.slice(0, 5).join(", ")}${files.length > 5 ? ", …" : ""}, and your project has ${files.length === 1 ? "a file with that name" : "files with those names"} that you haven't committed. Commit, move or delete ${files.length === 1 ? "yours" : "them"} first, so nothing of yours is lost.`;
  return `Git couldn't merge the changes into ${target}, so nothing changed. Git said: ${said.trim().split("\n").slice(0, 3).join(" ")}`;
}

/** The files of yours that git says a merge would write over. */
export function inTheWay(said: string): string[] {
  return /overwritten by merge:\n((?:\t.*\n?)+)/.exec(said)?.[1]?.split("\n").map((f) => f.trim()).filter(Boolean) ?? [];
}

/** Commit a finished run's work on its own branch, so another ticket can build on it. Answers with that commit. Your checkout isn't touched. */
export async function commitWork(repoDir: string, worktree: { path: string }, message: string): Promise<string> {
  const who = await identity(repoDir);
  await git(worktree.path, ["add", "-A"]);
  if (await git(worktree.path, ["diff", "--cached", "--name-only"])) await git(worktree.path, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "commit", "--no-verify", "-q", "-m", message]);
  return git(worktree.path, ["rev-parse", "HEAD"]);
}

export interface UndoInfo {
  target: string;
  /** The commit your branch is at: Undo goes ahead only while it is still there. */
  head: string | null;
  /** The files the kept work changed. */
  files: string[];
  /** Whether a remote has the kept work already. */
  pushed: boolean;
  /** Why it can't be undone right now, in plain words. */
  blocked: string | null;
}

/** What undoing kept work would touch, and whether it can be done. It changes nothing. */
export async function undoInfo(repoDir: string, kept: { target: string; commit: string }, sharedDirs: string[] = []): Promise<UndoInfo> {
  const { target, commit } = kept;
  const head = await git(repoDir, ["rev-parse", "HEAD"]).catch(() => null);
  const info: UndoInfo = { target, head, files: [], pushed: false, blocked: null };
  const no = (blocked: string): UndoInfo => ({ ...info, blocked });
  const branch = await currentBranch(repoDir);
  if (branch !== target) return no(`This was kept on ${target}, and your project is ${branch ? `on ${branch}` : "on no branch"} now. Switch to ${target} first.`);
  if (!(await git(repoDir, ["merge-base", "--is-ancestor", commit, "HEAD"]).then(() => true, () => false))) return no(`This work isn't in ${target} any more, so there's nothing to undo.`);
  info.files = (await git(repoDir, ["diff", "--name-only", "--no-renames", `${commit}^1`, commit])).split("\n").filter(Boolean);
  info.pushed = !!(await git(repoDir, ["branch", "-r", "--contains", commit]).catch(() => ""));
  // Never touch a merge or an undo of yours that is still open: giving up on ours would throw yours away.
  for (const open of ["MERGE_HEAD", "REVERT_HEAD", "CHERRY_PICK_HEAD"]) {
    if (existsSync(resolve(repoDir, await git(repoDir, ["rev-parse", "--git-path", open])))) return no("Your project is in the middle of a merge. Finish that first.");
  }
  // Whatever is staged would go into the same commit, so even the shared memory's files may not be.
  const staged = await git(repoDir, ["diff", "--cached", "--name-only"]);
  if (staged || (await hasOwnWork(repoDir, sharedDirs, info.files))) return no("Your project has changes that aren't committed yet. Commit or stash them first, so nothing of yours gets mixed in.");
  try {
    // Your branch without this work, worked out without touching a file.
    const tree = await git(repoDir, ["merge-tree", "--write-tree", "--name-only", `--merge-base=${commit}`, "HEAD", `${commit}^1`]);
    if (tree.split("\n")[0] === (await git(repoDir, ["rev-parse", "HEAD^{tree}"]))) return no("This work is already taken back.");
  } catch (err) {
    // 1 means a clash; anything else is a git older than 2.40, and then undoKeep finds out.
    const { code, stdout } = err as { code?: unknown; stdout?: string };
    if (code === 1) return no(await clashWith(repoDir, commit, String(stdout).split("\n\n")[0]!.split("\n").slice(1).filter(Boolean)));
  }
  return info;
}

async function clashWith(repoDir: string, commit: string, files: string[]): Promise<string> {
  const newer = files.length ? (await git(repoDir, ["log", "--first-parent", "-m", "--format=%s", `${commit}..HEAD`, "--", ...files]).catch(() => "")).split("\n").filter(Boolean) : [];
  const names = [...new Set(newer)].slice(0, 3).map((n) => `"${n}"`).join(", ");
  return `Newer work changed the same lines${names ? `: ${names}` : ""}. Nothing was changed. Undo the newer work first, then this.`;
}

/**
 * Undo kept work: one new commit on your branch that takes back exactly what the keep's merge brought in. History
 * stays, nothing is pushed, and when it can't be done your checkout is left as it was.
 */
export async function undoKeep(repoDir: string, kept: { target: string; commit: string }, head: unknown, sharedDirs: string[] = []): Promise<{ commit: string; files: number }> {
  const info = await undoInfo(repoDir, kept, sharedDirs);
  if (info.blocked) throw new KeepRefused(info.blocked);
  if (!info.head || info.head !== head) throw new KeepRefused("Your branch changed since you looked, so nothing was undone. Look again.");
  const subject = await git(repoDir, ["log", "-1", "--format=%s", kept.commit]);
  const who = await identity(repoDir);
  try {
    // Against the merge's first parent, your branch before the keep, so only the ticket's own work goes.
    await git(repoDir, ["revert", "--no-commit", "-m", "1", kept.commit]);
    await git(repoDir, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "commit", "--no-verify", "-q", "-m", `Undo: ${subject}`, "-m", `Takes back ${kept.commit}.`]);
  } catch (err) {
    await git(repoDir, ["reset", "-q", "--merge", info.head]).catch(() => undefined);
    await git(repoDir, ["revert", "--quit"]).catch(() => undefined);
    const why = String((err as { stderr?: string }).stderr ?? (err as Error).message).trim().split("\n")[0];
    throw new KeepError(`Git couldn't undo this, so your files are as they were. ${why}`);
  }
  return { commit: await git(repoDir, ["rev-parse", "HEAD"]), files: info.files.length };
}

/** The files of a folder as they are now, for putBack. Files git ignores aren't in it. */
export async function snapshot(cwd: string): Promise<string> {
  await unlocked(() => git(cwd, ["add", "-A"]));
  return git(cwd, ["write-tree"]);
}

/** Put a folder's files back as they were at the snapshot: what was added since goes, what changed or went comes back. */
export async function putBack(cwd: string, tree: string): Promise<void> {
  if ((await snapshot(cwd)) !== tree) await unlocked(() => git(cwd, ["read-tree", "--reset", "-u", tree]));
}

/** Another look at the same folder may hold git's lock for a moment. */
async function unlocked<T>(go: () => Promise<T>): Promise<T> {
  for (let left = 10; ; left--) {
    try {
      return await go();
    } catch (err) {
      if (!left || !/index\.lock/.test((err as Error).message)) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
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

/**
 * Whether keeping a run's changes would clash with what's on your branch now, worked out without
 * touching either: git merge-tree on a snapshot of the run's work. null when git can't tell (older than 2.38).
 */
export async function wouldClash(repoDir: string, worktree: { path: string }): Promise<boolean | null> {
  const target = await currentBranch(repoDir);
  if (!target || !existsSync(worktree.path)) return null;
  try {
    await git(worktree.path, ["add", "-A"]);
    // A commit object of the run's work, made without changing its branch or its files.
    const snapshot = (await git(worktree.path, ["stash", "create"])) || (await git(worktree.path, ["rev-parse", "HEAD"]));
    await run("git", ["-c", "core.longpaths=true", "merge-tree", "--write-tree", "--name-only", target, snapshot], { cwd: repoDir, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    return false;
  } catch (err) {
    // merge-tree answers 1 for a clash; anything else (an old git, a broken repo) means it can't tell.
    return (err as { code?: unknown }).code === 1 ? true : null;
  }
}

/** Whether your branch changed files since this commit, so work that started there was built and tested without them. The shared memory's own files don't count. */
export async function movedSince(repoDir: string, base: string): Promise<boolean> {
  const files = await git(repoDir, ["diff", "--name-only", `${base}...HEAD`]);
  return files.split("\n").some((f) => f && !isSharedMemoryPath(f));
}

export interface CatchUp {
  /** Your branch, and the commit of it that the run now sits on. */
  target: string;
  base: string;
  /** Files where both sides changed the same lines, waiting to be sorted out. Empty when it merged cleanly. */
  conflicts: string[];
}

/**
 * Bring a run's branch up to date with your branch: commit the run's work on its own branch, then merge
 * your branch into it, in the run's worktree. Your checkout isn't touched. With conflicts, the merge is
 * left open for someone to sort out (then finishCatchUp) or to give up on (abortCatchUp).
 */
export async function catchUp(repoDir: string, worktree: { path: string; branch: string }, message: string): Promise<CatchUp> {
  const target = await currentBranch(repoDir);
  if (!target) throw new KeepRefused("Your project isn't on a branch right now, so there's nothing to bring the changes up to date with.");
  if (!existsSync(worktree.path)) throw new KeepError("The run's branch copy is gone, so it can't be brought up to date.");
  const base = await git(repoDir, ["rev-parse", target]);
  const who = await identity(repoDir);
  const as = ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`];
  await git(worktree.path, ["add", "-A"]);
  if (await git(worktree.path, ["diff", "--cached", "--name-only"])) await git(worktree.path, [...as, "commit", "--no-verify", "-q", "-m", message]);
  try {
    await git(worktree.path, [...as, "merge", "--no-verify", "--no-ff", "--no-edit", "-m", `Bring the changes up to date with ${target}`, base]);
    return { target, base, conflicts: [] };
  } catch {
    const conflicts = (await git(worktree.path, ["diff", "--name-only", "--diff-filter=U"]).catch(() => "")).split("\n").filter(Boolean);
    if (!conflicts.length) {
      await git(worktree.path, ["merge", "--abort"]).catch(() => undefined);
      throw new KeepError(`Git couldn't bring the changes up to date with ${target}.`);
    }
    return { target, base, conflicts };
  }
}

const MARKER = /^(<{7}|>{7})( |$)|^={7}$/m;

/** Files that still hold conflict markers. */
export async function conflictsLeft(worktreePath: string, files: string[]): Promise<string[]> {
  const left: string[] = [];
  for (const f of files) {
    try {
      if (MARKER.test(await readFile(join(worktreePath, f), "utf8"))) left.push(f);
    } catch {
      // Deleted while sorting it out: nothing left in it.
    }
  }
  return left;
}

/**
 * Conflicted files with no markers to edit: a binary file both sides changed (git leaves one side's bytes),
 * or a file one side deleted and the other changed. Nobody can sort those out by editing text, and
 * finishing the merge would quietly keep one side, so they need a person.
 */
export async function conflictsWithoutMarkers(worktreePath: string, files: string[]): Promise<string[]> {
  const marked = new Set(await conflictsLeft(worktreePath, files));
  return files.filter((f) => !marked.has(f));
}

/** Finish a merge whose conflicts were sorted out. */
export async function finishCatchUp(repoDir: string, worktreePath: string, target: string): Promise<void> {
  const who = await identity(repoDir);
  await git(worktreePath, ["add", "-A"]);
  await git(worktreePath, ["-c", `user.name=${who.name}`, "-c", `user.email=${who.email}`, "commit", "--no-verify", "-q", "-m", `Bring the changes up to date with ${target}`]);
}

/** A merge that a closed app or a crash left open in a run's copy: back to the run's own work, which was committed before it. Otherwise Keep would commit git's conflict marks. */
export async function dropOpenMerge(worktreePath: string): Promise<void> {
  if (existsSync(resolve(worktreePath, await git(worktreePath, ["rev-parse", "--git-path", "MERGE_HEAD"])))) await git(worktreePath, ["reset", "--hard", "-q", "HEAD"]);
}

/** Give up on an open merge: the run's branch goes back to where it was. */
export async function abortCatchUp(worktreePath: string): Promise<void> {
  await git(worktreePath, ["merge", "--abort"]).catch(() => undefined);
}
