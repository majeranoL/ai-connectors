import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { currentBranch } from "./git.js";
import { runCommand } from "./qa.js";
import type { Recipe } from "./recipe.js";
import { RunStore, STATE_DIR } from "./store.js";

const exec = promisify(execFile);
const KEEP = 20;
const SHOW_CHARS = 12_000;

export class DeployError extends Error {}

export interface DeployRecord {
  command: string;
  branch: string | null;
  head: string | null;
  at: string;
  ok: boolean;
  code: number | null;
  timedOut: boolean;
  ms: number;
  /** The end of what the command printed. */
  output: string;
  /** Why the deploy log couldn't be written, if it couldn't. The command ran all the same. */
  notLogged?: string;
}

/** What pressing Deploy would run, and where. It changes nothing. */
export interface DeployInfo {
  command: string | null;
  dir: string;
  branch: string | null;
  head: string | null;
  /** Files in your folder that aren't committed yet: they go out with the deploy too. */
  uncommitted: number;
  /** Finished runs whose changes you haven't kept or thrown away: they are NOT in this deploy. */
  notKept: string[];
  last: DeployRecord | null;
}

/** Deploy output can hold addresses or keys, so it stays on this computer: this folder is never committed. */
function localDir(repoDir: string): string {
  return join(repoDir, STATE_DIR, "local");
}

function logPath(repoDir: string): string {
  return join(localDir(repoDir), "deploys.json");
}

export async function deployLog(repoDir: string): Promise<DeployRecord[]> {
  try {
    return JSON.parse(await readFile(logPath(repoDir), "utf8")) as DeployRecord[];
  } catch {
    return [];
  }
}

async function headOf(dir: string): Promise<string | null> {
  try {
    return (await exec("git", ["rev-parse", "HEAD"], { cwd: dir, windowsHide: true })).stdout.trim() || null;
  } catch {
    return null;
  }
}

async function uncommitted(dir: string): Promise<number> {
  try {
    const out = (await exec("git", ["status", "--porcelain"], { cwd: dir, windowsHide: true })).stdout;
    // The shared memory changes on its own; it isn't part of your app.
    return out.split("\n").filter((l) => l.trim() && !l.slice(3).startsWith(`${STATE_DIR}/`)).length;
  } catch {
    return 0;
  }
}

export async function deployInfo(repoDir: string, recipe: Recipe): Promise<DeployInfo> {
  const runs = existsSync(join(repoDir, STATE_DIR)) ? await new RunStore(repoDir).list().catch(() => []) : [];
  const notKept = runs.filter((r) => r.status === "done" && r.worktree && !r.changes).map((r) => r.task.split("\n")[0]!.slice(0, 80));
  const log = await deployLog(repoDir);
  return {
    command: recipe.deploy?.command ?? null,
    dir: repoDir,
    branch: await currentBranch(repoDir),
    head: await headOf(repoDir),
    uncommitted: await uncommitted(repoDir),
    notKept,
    last: log[0] ?? null,
  };
}

/**
 * Run your deploy command in your project folder: on your own press or your yes on the command line, when you
 * approve a ticket with its deploy, and for a signed-off ticket while autopilot shipping is on. It gets the
 * command and commit that were looked at; if either changed since, nothing runs. It only throws when the command didn't run.
 */
export async function runDeploy(repoDir: string, recipe: Recipe, confirmed: { command: string; head: string | null }, now = new Date()): Promise<DeployRecord> {
  const command = recipe.deploy?.command;
  if (!command) throw new DeployError("This project has no deploy command yet. Set one in Settings, under Tests and deploy.");
  if (confirmed.command !== command) throw new DeployError("The deploy command changed since you looked. Check it and press Deploy again.");
  const head = await headOf(repoDir);
  if ((confirmed.head ?? null) !== head) throw new DeployError("Your project moved to another commit since you looked. Check it and press Deploy again.");
  const res = await runCommand(command, repoDir, (recipe.deploy?.timeoutMinutes ?? 15) * 60_000);
  const record: DeployRecord = {
    command,
    branch: await currentBranch(repoDir),
    head,
    at: now.toISOString(),
    ok: res.passed,
    code: res.code,
    timedOut: res.timedOut,
    ms: res.ms,
    output: res.output.length > SHOW_CHARS ? "…" + res.output.slice(-SHOW_CHARS) : res.output,
  };
  try {
    const log = [record, ...(await deployLog(repoDir))].slice(0, KEEP);
    await mkdir(localDir(repoDir), { recursive: true });
    const ignore = join(localDir(repoDir), ".gitignore");
    if (!existsSync(ignore)) await writeFile(ignore, "*\n");
    await writeFile(logPath(repoDir), JSON.stringify(log, null, 2));
  } catch (err) {
    // It ran. Saying anything else would have you deploy again.
    record.notLogged = (err as Error).message;
  }
  return record;
}

export function deploySummary(r: DeployRecord): string {
  return outcome(r) + (r.notLogged ? ` It ran, but I couldn't save it to the deploy log: ${r.notLogged}` : "");
}

function outcome(r: DeployRecord): string {
  const short = r.head ? r.head.slice(0, 7) : "no commit";
  if (r.ok) return `Deployed ${r.branch ?? "this folder"} at ${short} with \`${r.command}\`.`;
  if (r.timedOut) return `\`${r.command}\` took too long and was stopped. Nothing may have been deployed.`;
  return `\`${r.command}\` failed (exit code ${r.code ?? "unknown"}). Read its output to see what went wrong.`;
}
