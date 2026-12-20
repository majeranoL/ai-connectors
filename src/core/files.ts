import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

/**
 * File helpers for work that goes on at the same time: the offices of one project share its state
 * folder, so one office's save can meet another office reading, or saving, the same file.
 */

/** On Windows, what a rename or an open answers while another reader or writer has the file open for a moment. Elsewhere these are real refusals. */
const IN_USE = new Set(["EPERM", "EBUSY", "EACCES"]);
/** About a second in all; a file that is still locked after that is a real problem, and says so. */
const WAITS = [5, 10, 20, 40, 80, 150, 250, 400];

/** Do it, and on Windows try again for a moment while the file is in use. Any other error, or platform, fails at once. */
export async function whenFree<T>(go: () => Promise<T>, platform: NodeJS.Platform = process.platform): Promise<T> {
  for (const wait of platform === "win32" ? WAITS : []) {
    try {
      return await go();
    } catch (err) {
      if (!IN_USE.has((err as NodeJS.ErrnoException).code ?? "")) throw err;
      await new Promise((r) => setTimeout(r, wait + Math.random() * wait));
    }
  }
  return go();
}

/** Write beside the file, then swap it in, so a reader never sees half a file. Each write has its own temp file. */
export async function writeAtomic(path: string, content: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    await writeFile(tmp, content);
    await whenFree(() => rename(tmp, path));
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** Read a file that another office may be swapping right now. */
export function readShared(path: string): Promise<string> {
  return whenFree(() => readFile(path, "utf8"));
}

const lines = new Map<string, Promise<unknown>>();

/**
 * Do one thing at a time per key (a file's path), in the order asked. For reading a shared file,
 * changing it and writing it back, so two offices don't undo each other's change. It covers one
 * process: the app, with all its offices. Don't ask for the same key from inside `work`.
 */
export function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = lines.get(key) ?? Promise.resolve();
  const mine = before.then(work, work);
  const settled = mine.catch(() => undefined);
  lines.set(key, settled);
  void settled.then(() => {
    if (lines.get(key) === settled) lines.delete(key);
  });
  return mine;
}
