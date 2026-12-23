import { execFile } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, symlink, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** Folders that never hold a part of the project itself: packages, build output, and sample projects for tests or docs. */
const SKIP = new Set(["node_modules", "dist", "build", "out", "coverage", "vendor", "target", "venv", "test", "tests", "__tests__", "fixtures", "__fixtures__", "examples"]);
/** Deep enough for apps/web and packages/ui/core, without walking every folder of source code. */
const MAX_DEPTH = 3;

/** The project's own folders, the root ("") first, each with / between names. Links and hidden folders are left out. */
export function projectFolders(root: string): string[] {
  const out = [""];
  let level = [""];
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const next: string[] = [];
    for (const at of level) {
      let entries;
      try {
        entries = readdirSync(join(root, at), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)) next.push(at ? `${at}/${e.name}` : e.name);
    }
    out.push(...next.sort());
    level = next;
  }
  return out;
}

export interface PackageJson {
  scripts?: Record<string, string>;
  packageManager?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  workspaces?: unknown;
}

/** A folder's package.json, or null when there is none or it can't be read. */
export function readPackage(dir: string): PackageJson | null {
  try {
    const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as unknown;
    return json && typeof json === "object" ? (json as PackageJson) : null;
  } catch {
    return null;
  }
}

/** The package manager a folder uses, by its package.json or its lock file. */
export function packageManager(dir: string, pkg: PackageJson): "npm" | "pnpm" | "yarn" | "bun" {
  const pm = typeof pkg.packageManager === "string" ? pkg.packageManager.split("@")[0] : "";
  if (pm === "pnpm" || existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (pm === "yarn" || existsSync(join(dir, "yarn.lock"))) return "yarn";
  if (pm === "bun" || existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock"))) return "bun";
  return "npm";
}

/** A command that installs packages, and the project folder it runs in: "" is the project itself. */
export interface InstallStep {
  dir: string;
  command: string;
}

/**
 * What to install before this project's tests can run: a command for each folder with tests, and for the top one,
 * whose listed packages aren't all there. Only looks; nothing is installed and no tokens are used.
 * To start the app, `all` looks at every folder that lists packages. `lender` is the project whose packages a run's
 * copy borrows, for the folders where the copy has none of its own.
 */
export function missingPackages(root: string, { all = false, lender = null as string | null } = {}): InstallStep[] {
  const top = readPackage(root);
  const tested = projectFolders(root).filter((at) => (all ? readPackage(join(root, at)) : readPackage(join(root, at))?.scripts?.test));
  if (!tested.length || existsSync(join(root, ".pnp.cjs"))) return [];
  const steps: InstallStep[] = [];
  for (const at of new Set(["", ...tested])) {
    const dir = join(root, at);
    const pkg = readPackage(dir);
    if (!pkg || Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).every((name) => isInstalled(dir, name) || (lender && !existsSync(join(dir, "node_modules")) && isInstalled(join(lender, at), name)))) continue;
    // Workspaces are installed together, from the top.
    const shared = !!top && (!!top.workspaces || existsSync(join(root, "pnpm-workspace.yaml")));
    const step = shared ? { dir: "", command: installCommand(root, top) } : { dir: at, command: installCommand(dir, pkg) };
    if (!steps.some((s) => s.dir === step.dir)) steps.push(step);
  }
  return steps;
}

/** Whether a package is where Node would find it from this folder: here, or in a folder above. */
function isInstalled(dir: string, name: string): boolean {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, "node_modules", name))) return true;
    if (dirname(at) === at) return false;
  }
}

function installCommand(dir: string, pkg: PackageJson): string {
  const pm = packageManager(dir, pkg);
  // With a lock file, npm ci installs exactly what it lists and leaves the file alone.
  return pm === "npm" && existsSync(join(dir, "package-lock.json")) ? "npm ci" : `${pm} install`;
}

/**
 * A run's branch is a fresh checkout without node_modules, so its tests can't run. Link each folder's to the
 * one in your project (read-only use; nothing is installed) and keep the links out of git.
 */
export async function linkDependencies(worktreeDir: string, repoDir: string): Promise<boolean> {
  let linked = false;
  for (const at of projectFolders(worktreeDir)) {
    const theirs = join(repoDir, at, "node_modules");
    const ours = join(worktreeDir, at, "node_modules");
    if (!existsSync(theirs) || existsSync(ours) || isLink(ours)) continue;
    await symlink(theirs, ours, process.platform === "win32" ? "junction" : "dir");
    await keepOutOfGit(worktreeDir, at ? `${at}/node_modules` : "node_modules");
    linked = true;
  }
  return linked;
}

/** Take those links away again before the branch's folder is deleted, so nothing can follow one and delete your packages. */
export async function unlinkDependencies(worktreeDir: string): Promise<void> {
  for (const at of projectFolders(worktreeDir)) {
    const link = join(worktreeDir, at, "node_modules");
    if (isLink(link)) await unlink(link);
  }
}

/**
 * Before a branch's folder is deleted: take away every link to a folder in it, wherever it leads, so deleting can't
 * go on into your own files. Installed packages keep the links among themselves.
 */
export async function unlinkFolders(dir: string): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const at = join(dir, e.name);
    if (isLink(at)) await unlink(at);
    else if (e.isDirectory() && e.name !== "node_modules" && e.name !== ".git") await unlinkFolders(at);
  }
}

async function keepOutOfGit(worktreeDir: string, path: string): Promise<void> {
  try {
    await exec("git", ["check-ignore", "-q", path], { cwd: worktreeDir });
  } catch {
    // Not ignored as a link (a "node_modules/" rule only matches folders): add it to git's own exclude list.
    const { stdout } = await exec("git", ["rev-parse", "--git-common-dir"], { cwd: worktreeDir });
    const common = stdout.trim();
    const base = common.match(/^([A-Za-z]:)?[\\/]/) ? common : join(worktreeDir, common);
    const info = join(base, "info");
    await mkdir(info, { recursive: true });
    const exclude = join(info, "exclude");
    const now = existsSync(exclude) ? await readFile(exclude, "utf8") : "";
    // Any folder's node_modules, so one line does for all of them.
    if (!/^node_modules$/m.test(now)) await appendFile(exclude, `${now && !now.endsWith("\n") ? "\n" : ""}# added by ai-connectors for run branches\nnode_modules\n`);
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}
