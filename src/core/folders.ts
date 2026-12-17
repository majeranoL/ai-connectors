// Finding a project folder without typing its path: browse from familiar places, or search by name.
// Only folder names are read; nothing inside a folder is opened apart from checking for .git.
import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";

export interface FolderEntry {
  name: string;
  path: string;
  /** It holds a Git repository, so it's very likely a code project. */
  git: boolean;
}

export interface FolderPlace {
  label: string;
  path: string;
}

export interface FolderListing {
  path: string;
  /** null at the top of a drive or of the file system. */
  parent: string | null;
  git: boolean;
  folders: FolderEntry[];
}

export interface FolderOptions {
  home?: string;
  platform?: NodeJS.Platform;
  /** Which drive letters exist, on Windows. Defaults to checking C: to Z:. */
  drives?: () => string[];
}

// Folders that are never a project, or are full of files nobody picks by hand.
const SKIP = new Set(
  [
    "node_modules", "AppData", "Application Data", "Library", "$Recycle.Bin", "System Volume Information",
    "Windows", "ProgramData", "Program Files", "Program Files (x86)", "proc", "sys", "dev", "snap",
    "__pycache__", "venv", "target", "dist", "build", "vendor", "bower_components",
  ].map((n) => n.toLowerCase()),
);

function skipped(name: string): boolean {
  return name.startsWith(".") || name.startsWith("$") || SKIP.has(name.toLowerCase());
}

function isGit(dir: string): boolean {
  return existsSync(join(dir, ".git"));
}

/** Home, Desktop, Documents, Downloads and common code folders that exist, then the drives. */
export function folderPlaces(opts: FolderOptions = {}): FolderPlace[] {
  const home = opts.home ?? homedir();
  const platform = opts.platform ?? process.platform;
  const places: FolderPlace[] = [{ label: "Home", path: home }];
  for (const name of ["Desktop", "Documents", "Downloads", join("OneDrive", "Desktop"), join("OneDrive", "Documents"), "source", "Projects", "projects", "code", "Code", "dev", "repos", "GitHub"]) {
    const p = join(home, name);
    if (isDir(p) && !places.some((x) => x.path.toLowerCase() === p.toLowerCase())) places.push({ label: name, path: p });
  }
  if (platform === "win32") {
    for (const d of (opts.drives ?? windowsDrives)()) places.push({ label: `${d} drive`, path: `${d}\\` });
  } else {
    places.push({ label: "Computer", path: "/" });
  }
  return places;
}

function windowsDrives(): string[] {
  const out: string[] = [];
  for (let c = 67; c <= 90; c++) {
    const d = `${String.fromCharCode(c)}:`;
    if (isDir(`${d}\\`)) out.push(d);
  }
  return out;
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** The folders inside one folder, Git projects first. */
export async function listFolder(path: string): Promise<FolderListing> {
  const dir = resolve(path);
  if (!isDir(dir)) throw new FolderError(`There's no folder at ${dir}.`);
  let names: string[];
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && !skipped(e.name)).map((e) => e.name);
  } catch {
    throw new FolderError(`ai-connectors can't open ${dir}.`);
  }
  const folders = names.map((name) => ({ name, path: join(dir, name), git: isGit(join(dir, name)) }));
  folders.sort((a, b) => Number(b.git) - Number(a.git) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const up = dirname(dir);
  return { path: dir, parent: up === dir || parse(dir).root === dir ? null : up, git: isGit(dir), folders };
}

export interface SearchOptions extends FolderOptions {
  /** Most results to return. */
  limit?: number;
  /** Most folders to look inside, so a search never runs away on a huge disk. */
  maxFolders?: number;
  /** How many folders deep under each starting place. */
  depth?: number;
}

/**
 * Folders whose name contains `query`, looked for under the home folder (Desktop, Documents and
 * the rest), closest first. Git projects come before other folders.
 */
export async function searchFolders(query: string, opts: SearchOptions = {}): Promise<FolderEntry[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const limit = opts.limit ?? 40;
  const maxFolders = opts.maxFolders ?? 15_000;
  const depth = opts.depth ?? 5;
  const home = opts.home ?? homedir();
  const found: Array<FolderEntry & { level: number }> = [];
  const seen = new Set<string>();
  let queue: string[] = [home];
  let looked = 0;
  for (let level = 0; level <= depth && queue.length && looked < maxFolders; level++) {
    const next: string[] = [];
    for (const dir of queue) {
      if (looked++ >= maxFolders) break;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        continue; // no permission, or it went away
      }
      for (const e of entries) {
        if (!e.isDirectory() || skipped(e.name)) continue;
        const p = join(dir, e.name);
        const key = p.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (e.name.toLowerCase().includes(q)) found.push({ name: e.name, path: p, git: isGit(p), level });
        // Don't look inside a project for more projects; its own folders are its code.
        if (!isGit(p)) next.push(p);
      }
    }
    queue = next;
  }
  const exact = (f: FolderEntry) => (f.name.toLowerCase() === q ? 0 : 1);
  found.sort((a, b) => Number(b.git) - Number(a.git) || exact(a) - exact(b) || a.level - b.level || a.path.length - b.path.length);
  return found.slice(0, limit).map(({ name, path, git }) => ({ name, path, git }));
}

export class FolderError extends Error {}
