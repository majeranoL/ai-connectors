// The first commit of a folder that has no git yet: what would go in, and making it. Only ever from your press on
// the list you saw. Nothing leaves the computer here, and no AI is asked anything.
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { START } from "./agentfiles.js";
import { gitRoot, hasCommits, isSharedMemoryPath } from "./git.js";
import { bigFile, riskyName, riskyText } from "./safety.js";
import { STATE_DIR } from "./store.js";

const run = promisify(execFile);
const git = async (cwd: string, args: string[]) => (await run("git", ["-c", "core.longpaths=true", ...args], { cwd, maxBuffer: 128 * 1024 * 1024, windowsHide: true })).stdout;

export interface FirstFile {
  /** Ends in "/" for a whole folder that is one line in the list. */
  path: string;
  ticked: boolean;
  why: string | null;
  /** How many files a folder's line stands for. */
  count?: number;
  /** It can't go in at all. */
  never?: true;
}

export interface FirstCommitInfo {
  files: FirstFile[];
  branch: string;
  name: string;
  email: string;
  /** Why git can't be started here, in plain words. */
  blocked: string | null;
}

export class StartGitError extends Error {}

/** The app's own records: chats, runs and what they used. They never go into a project's git. */
const APP_ONLY = ["worktrees/", "brain/.obsidian/", "chat/", "runs/", "local/", "usage.json"];
const IGNORE = `${STATE_DIR}/.gitignore`;
const appOnly = (path: string) => path.startsWith(`${STATE_DIR}/`) && path !== IGNORE && !path.startsWith(`${STATE_DIR}/brain/`);
const MAX_LINES = 20_000;

/** Every file git would take from a folder, by its own ignore rules. A folder without git is read from outside, so nothing is written in it. */
async function listFiles(dir: string, own: boolean): Promise<string[]> {
  const list = ["ls-files", "-z", "--others", "--exclude-standard"];
  if (own) return (await git(dir, [...list, "--cached"])).split("\0").filter(Boolean);
  const tmp = await mkdtemp(join(tmpdir(), "ai-connectors-git-"));
  try {
    await git(tmp, ["init", "-q"]);
    return (await git(dir, [`--git-dir=${join(tmp, ".git")}`, `--work-tree=${dir}`, ...list])).split("\0").filter(Boolean);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Why a file is left out unless you tick it. It reads all of the file, not only its start. */
async function whyNot(dir: string, path: string, shared: string[]): Promise<string | null> {
  const name = riskyName(path);
  if (name) return name.why;
  const at = await lstat(join(dir, path));
  // Git keeps where a link points, never what is there.
  if (!at.isFile()) return null;
  const big = bigFile(at.size);
  if (big) return `${big} It wasn't looked through for keys.`;
  // Without the zero bytes, text as Windows PowerShell writes it (UTF-16) reads like any other.
  const text = (await readFile(join(dir, path), "latin1")).replaceAll("\0", "");
  const key = riskyText(text);
  if (key) return `It holds what looks like ${key}.`;
  if (path === IGNORE || !isSharedMemoryPath(path, shared)) return null;
  return /(^|\/)(AGENTS|CLAUDE)\.md$/.test(path) ? (text.includes(START) ? "It holds a copy of the team's shared memory." : null) : "The team's shared memory. Tick it if others may read it.";
}

/** What the first commit would hold. It changes nothing. */
export async function firstCommitInfo(dir: string, shared: string[] = []): Promise<FirstCommitInfo> {
  const config = async (key: string, ...from: string[]) => (await git(dir, ["config", ...from, key]).catch(() => "")).trim();
  const info: FirstCommitInfo = { files: [], branch: "main", name: "", email: "", blocked: null };
  const no = (blocked: string) => ({ ...info, files: [], blocked });
  if (!(await git(dir, ["--version"]).catch(() => null))) return no("Git isn't installed on this computer. Get it from git-scm.com, then try again.");
  if (await hasCommits(dir)) return no("This project has a git history already.");
  const root = await gitRoot(dir);
  if (root && root !== resolve(dir) && !existsSync(join(dir, ".git"))) return no(`This folder is part of another git folder, ${root}, which has no commit yet. Open that one in the app instead.`);
  info.name = await config("user.name");
  info.email = await config("user.email");
  // Your own setting only: Git for Windows comes with "master" set for the whole computer, and GitHub calls it main.
  info.branch = (root ? (await git(dir, ["symbolic-ref", "--short", "HEAD"]).catch(() => "")).trim() : await config("init.defaultBranch", "--global")) || "main";
  const folders = new Map<string, FirstFile>();
  for (const path of [...new Set(await listFiles(dir, !!root))].sort()) {
    if (appOnly(path)) continue;
    if (path.endsWith("/")) {
      info.files.push({ path, ticked: false, never: true, why: "A project with a git history of its own. It can't go into this one." });
      continue;
    }
    const folder = riskyName(path)?.folder;
    if (folder) {
      const line = folders.get(folder);
      if (line) line.count!++;
      else {
        const made: FirstFile = { path: folder, ticked: false, why: `${riskyName(path)!.why} It wasn't looked through for keys.`, count: 1 };
        folders.set(folder, made);
        info.files.push(made);
      }
      continue;
    }
    if (info.files.length >= MAX_LINES) return no(`There are more than ${MAX_LINES.toLocaleString("en-US")} files here. Name the folders that don't belong in git in a .gitignore file first.`);
    // A file deleted since the list was made is simply not there.
    const why = await whyNot(dir, path, shared).catch((err: NodeJS.ErrnoException) => (err.code === "ENOENT" ? undefined : "The app can't read this file."));
    if (why !== undefined) info.files.push({ path, ticked: !why, why });
  }
  return info;
}

/** A git command that takes its files from a list, so any name and any number of them works. */
function withFiles(dir: string, args: string[], files: string[]): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn("git", ["-c", "core.longpaths=true", "--literal-pathspecs", ...args, "--pathspec-from-file=-", "--pathspec-file-nul"], { cwd: dir, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    let said = "";
    child.stderr.on("data", (d: Buffer) => (said = (said + d.toString()).slice(-2000)));
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? done() : fail(new StartGitError(`Git couldn't make the commit. It said:\n${said.trim()}`))));
    child.stdin.on("error", () => undefined);
    child.stdin.end(files.join("\0"));
  });
}

/**
 * Start git and make the first commit, with exactly the files you ticked. `seen` names the ticked ones whose warning
 * you saw: a file that got one since isn't taken.
 */
export async function firstCommit(dir: string, o: { name: string; email: string; files: string[]; seen: string[] }, shared: string[] = []): Promise<{ branch: string; commit: string; files: number }> {
  const name = o.name.trim(), email = o.email.trim();
  if (!name || /[<>\n\r\0]/.test(name)) throw new StartGitError("Write your name, as it should show on your commits.");
  if (!/^[^\s<>@\0]+@[^\s<>@\0]+$/.test(email)) throw new StartGitError("Write an email address, as it should show on your commits.");
  if (!o.files.length) throw new StartGitError("Tick at least one file.");
  const now = await firstCommitInfo(dir, shared);
  if (now.blocked) throw new StartGitError(now.blocked);
  const lines = new Map(now.files.map((f) => [f.path, f]));
  const news = o.files.filter((f) => { const l = lines.get(f); return !l || l.never || (l.why && !o.seen.includes(f)); });
  if (news.length) throw new StartGitError(`The files changed since you looked: ${news.slice(0, 5).join(", ")}. Look at the list again.`);

  const fresh = !existsSync(join(dir, ".git"));
  try {
    if (fresh) {
      await git(dir, ["init", "-q"]);
      await git(dir, ["symbolic-ref", "HEAD", `refs/heads/${now.branch}`]);
    }
    if (existsSync(join(dir, STATE_DIR))) {
      const text = await readFile(join(dir, IGNORE), "utf8").catch(() => "");
      const missing = APP_ONLY.filter((l) => !text.split(/\r?\n/).includes(l));
      if (missing.length) await writeFile(join(dir, IGNORE), `${text}${text && !text.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
    }
    const files = o.files.flatMap((f) => (f.endsWith("/") ? [f.slice(0, -1)] : [f]));
    await withFiles(dir, ["add"], files);
    // Only these: something you staged yourself but didn't tick stays out.
    await withFiles(dir, ["-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit", "--no-verify", "-q", "-m", "First commit", "--only"], files);
  } catch (err) {
    if (fresh) await rm(join(dir, ".git"), { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
  if (name !== now.name) await git(dir, ["config", "--local", "user.name", name]);
  if (email !== now.email) await git(dir, ["config", "--local", "user.email", email]);
  const count = (await git(dir, ["ls-tree", "-r", "--name-only", "-z", "HEAD"])).split("\0").filter(Boolean).length;
  return { branch: now.branch, commit: (await git(dir, ["rev-parse", "HEAD"])).trim(), files: count };
}
