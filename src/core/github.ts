// GitHub through its own tool, `gh`: it keeps the sign-in, and the app only asks it to do things. Nothing here reads,
// shows or keeps a token, and what gh prints is never passed on as it is.
import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import type { Exec, ExecResult } from "../adapters/process.js";
import { START } from "./agentfiles.js";
import { riskyName, riskyText } from "./safety.js";
import { STATE_DIR } from "./store.js";

export class GitHubError extends Error {}

export const ghProgram = () => process.env.AI_CONNECTORS_GH_BIN ?? "gh";

/** Asks gh for one thing. It never waits for an answer in a terminal nobody sees. */
export async function gh(exec: Exec, args: string[], o: { input?: string; timeoutMs?: number } = {}): Promise<ExecResult> {
  const env = { ...process.env, GH_HOST: "github.com", GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };
  return exec(ghProgram(), args, { cwd: homedir(), timeoutMs: o.timeoutMs ?? 30_000, env, ...(o.input === undefined ? {} : { input: o.input }) });
}

export interface GitHubAccount {
  /** gh is on this computer. */
  here: boolean;
  /** The account name, when someone is signed in. */
  login: string | null;
  /** Why it couldn't tell, in plain words. */
  problem: string | null;
}

export async function account(exec: Exec): Promise<GitHubAccount> {
  const r = await gh(exec, ["api", "user", "--jq", ".login"]);
  if (r.spawnError) return { here: false, login: null, problem: null };
  const login = r.stdout.trim();
  if (r.code === 0 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(login)) return { here: true, login, problem: null };
  const out = /not logged in|gh auth login|bad credentials|HTTP 401/i.test(r.stderr);
  return { here: true, login: null, problem: out ? null : "GitHub didn't answer. Check your internet connection and try again." };
}

export interface HistoryFind {
  path: string;
  why: string;
}

export interface HistoryLook {
  /** What looks like a password or a key in any commit, whether it is still there or not. Never the key itself. */
  found: HistoryFind[];
  /** The app's chats, run records or shared memory are in there. */
  records: boolean;
}

const run = promisify(execFile);
const READ_UP_TO = 50 * 1024 * 1024;
const RECORDS = new RegExp(`(^|/)${STATE_DIR.replace(".", "\\.")}/(?!\\.gitignore$)`);

/** Looks through every commit a push of `head` would send, or only those after `since`: each file's every version, their names, and the messages. */
export async function lookThroughHistory(dir: string, head = "HEAD", since?: string): Promise<HistoryLook> {
  const range = since ? [head, `^${since}`] : [head];
  const git = async (args: string[]) => (await run("git", ["-c", "core.longpaths=true", "-c", "core.quotepath=off", ...args], { cwd: dir, maxBuffer: 1024 * 1024 * 1024, windowsHide: true })).stdout;
  const found = new Map<string, string>();
  const add = (path: string, why: string) => void (found.has(path) || found.set(path, why));
  const paths = new Map<string, string>();
  for (const line of (await git(["rev-list", "--objects", ...range, "--"])).split("\n")) if (line.length > 41) paths.set(line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1));
  const names = new Set([...paths.values(), ...(await git(["log", "--format=", "--name-only", "-z", "--no-renames", "--root", ...range, "--"])).split("\0").map((n) => n.replace(/^\n+/, ""))]);
  let records = false;
  for (const name of names) {
    const risky = name ? riskyName(name) : null;
    if (risky?.secret) add(name, risky.why);
    records ||= RECORDS.test(name);
  }
  const said = riskyText(await git(["log", "--format=%B%x00", ...range, "--"]));
  if (said) add("a commit message", `It holds what looks like ${said}.`);

  const kinds = await catFile(dir, "--batch-check", [...paths.keys()]);
  const read: string[] = [];
  for (const line of kinds.toString("latin1").split("\n")) {
    const [sha, kind, size] = line.split(" ");
    if (kind !== "blob") continue;
    if (Number(size) > READ_UP_TO) add(paths.get(sha!)!, "It's too big to look through for keys.");
    else read.push(sha!);
  }
  await eachBlob(dir, read, (sha, text) => {
    const key = riskyText(text);
    if (key) add(paths.get(sha)!, `A version of it holds what looks like ${key}.`);
    records ||= text.includes(START);
  });
  return { found: [...found].map(([path, why]) => ({ path, why })), records };
}

function start(dir: string, mode: string, shas: string[]) {
  const child = spawn("git", ["cat-file", mode], { cwd: dir, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const ended = new Promise<void>((done, fail) => {
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? done() : fail(new GitHubError("Git couldn't read all of this project's commits."))));
  });
  ended.catch(() => undefined);
  child.stdin.on("error", () => undefined);
  child.stdin.end(shas.map((s) => `${s}\n`).join(""));
  return { out: child.stdout, ended };
}

async function catFile(dir: string, mode: string, shas: string[]): Promise<Buffer> {
  const { out, ended } = start(dir, mode, shas), all: Buffer[] = [];
  for await (const b of out) all.push(b as Buffer);
  await ended;
  return Buffer.concat(all);
}

/** Each file's text in turn, one at a time in memory. */
async function eachBlob(dir: string, shas: string[], on: (sha: string, text: string) => void): Promise<void> {
  if (!shas.length) return;
  const { out, ended } = start(dir, "--batch", shas);
  let have: Buffer[] = [], total = 0, next: { sha: string; size: number } | null = null, seen = 0;
  const join = () => { if (have.length > 1) have = [Buffer.concat(have)]; return have[0] ?? Buffer.alloc(0); };
  const drop = (n: number) => { have = [join().subarray(n)]; total -= n; };
  for await (const b of out) {
    have.push(b as Buffer);
    total += (b as Buffer).length;
    for (;;) {
      if (!next) {
        const end = join().indexOf(10);
        if (end < 0) break;
        const [sha, , size] = join().subarray(0, end).toString("latin1").split(" ");
        next = { sha: sha!, size: Number(size) };
        drop(end + 1);
      }
      // A line break follows each one.
      if (total < next.size + 1) break;
      // Without the zero bytes, UTF-16 text reads like any other.
      on(next.sha, join().subarray(0, next.size).toString("latin1").replaceAll("\0", ""));
      drop(next.size + 1);
      next = null;
      seen++;
    }
  }
  await ended;
  if (seen !== shas.length) throw new GitHubError("Git couldn't read all of this project's commits.");
}

/** A folder's name as a project name GitHub takes. */
export const nameFor = (folder: string) => folder.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 100) || "my-project";

/** Make an empty project on the signed-in account. Answers only once GitHub itself says it's as private as you chose. */
export async function createProject(exec: Exec, login: string, name: string, isPublic: boolean): Promise<{ url: string; push: string }> {
  if (!/^[A-Za-z0-9_.][A-Za-z0-9._-]{0,99}$/.test(name) || /^\.+$/.test(name) || /\.git$/i.test(name)) throw new GitHubError("Use letters, numbers, dots, dashes and underscores for the project's name.");
  const full = `${login}/${name}`;
  const made = await gh(exec, ["repo", "create", full, isPublic ? "--public" : "--private"], { timeoutMs: 60_000 });
  if (made.code !== 0) throw new GitHubError(/already exists/i.test(made.stderr) ? `You already have a project named ${name} on GitHub. Pick another name.` : "GitHub didn't make the project. Try again, or make it on github.com.");
  let now: { private?: unknown } | null = null;
  for (let i = 0; i < 3 && !now; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000));
    const r = await gh(exec, ["api", `repos/${full}`]);
    try { if (r.code === 0) now = JSON.parse(r.stdout) as { private?: unknown }; } catch { /* asked again */ }
  }
  if (!isPublic && now?.private !== true) throw new GitHubError(`GitHub made ${full}, but ${now ? "it isn't private" : "the app couldn't check that it's private"}. Nothing was sent. Look at it on github.com.`);
  return { url: `https://github.com/${full}`, push: `https://github.com/${full}.git` };
}
