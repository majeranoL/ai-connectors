// Projects that keep their memory in the same folder of one Obsidian vault read each other's notes.
// These are the parts that give each project a folder, and a copy of its notes, of its own.
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Brain } from "./brain.js";

export const SHARED_FOLDER = "AI Office";

/** The folder a project gets in a vault. The signs Obsidian's links can't hold become dashes, and a name in use gets a number. */
export function ownFolder(name: string, taken: readonly string[] = []): string {
  const base = `${SHARED_FOLDER}/${name.replace(/[\\/:*?"<>|#^[\]]+/g, "-").replace(/[. ]+$/, "") || "project"}`;
  const used = new Set(taken.map((t) => t.toLowerCase()));
  for (let n = 1; ; n++) {
    const folder = n === 1 ? base : `${base} ${n}`;
    if (!used.has(folder.toLowerCase())) return folder;
  }
}

/** The same folder, whatever way it was typed. Windows doesn't mind capitals. */
export const sameFolder = (a: string, b: string, platform = process.platform): boolean =>
  platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

const RUN_LINK = /\/Runs\/([^/\]|]+)\/Baton[|\]]/;

/**
 * Copies a shared memory into a project's own folder. Runs, chats and lines that came from another project's work
 * stay behind; a line that doesn't say where it came from goes along. The shared folder isn't touched, and a file
 * the new folder already has is left as it is.
 */
export async function copyMemory(from: Brain, to: Brain, mine: { runs: ReadonlySet<string>; chats: ReadonlySet<string> }, othersRuns: ReadonlySet<string>): Promise<void> {
  const notMine = (line: string) => {
    const run = RUN_LINK.exec(line)?.[1];
    return !!run && othersRuns.has(run) && !mine.runs.has(run);
  };
  const notes = ["Decisions.md", ...(await names(join(from.baseDir, "Memory"))).filter((f) => f.endsWith(".md")).map((f) => join("Memory", f))];
  await mkdir(join(to.baseDir, "Memory"), { recursive: true });
  for (const f of notes) {
    const source = join(from.baseDir, f), target = join(to.baseDir, f);
    if (!existsSync(source) || existsSync(target)) continue;
    const text = await readFile(source, "utf8");
    await writeFile(target, text.split("\n").filter((l) => !notMine(l)).join("\n"));
  }
  const copy = (rel: string) => cp(join(from.baseDir, rel), join(to.baseDir, rel), { recursive: true, force: false });
  for (const run of await names(join(from.baseDir, "Runs"))) if (mine.runs.has(run)) await copy(join("Runs", run));
  for (const f of await names(join(from.baseDir, "Conversations"))) if (mine.chats.has(f.replace(/\.md$/, ""))) await copy(join("Conversations", f));
}

const names = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);
