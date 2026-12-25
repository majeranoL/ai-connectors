// Everything a test run writes to the temp folder goes in one folder, removed when the run ends.
// Left behind, these add up to thousands of folders a day, and Windows sign-in slows to minutes.
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// vitest's report of a failed test calls Map.groupBy, which Node 20 lacks: without it the reason is never shown.
(Map as { groupBy?: unknown }).groupBy ??= <T, K>(items: Iterable<T>, by: (item: T, i: number) => K) => {
  const out = new Map<K, T[]>();
  let i = 0;
  for (const item of items) {
    const key = by(item, i++);
    out.set(key, [...(out.get(key) ?? []), item]);
  }
  return out;
};

const VARS = ["TEMP", "TMP", "TMPDIR"] as const;
const PREFIX = "ai-connectors-run-";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Removes folders left by runs that were cut off before they could tidy up. A day's wait spares a run that's still going. */
export function removeOldRuns(dir: string, now = Date.now()): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(PREFIX)) continue;
    const path = join(dir, entry.name);
    try {
      if (now - statSync(path).mtimeMs > DAY_MS) rmSync(path, { recursive: true, force: true });
    } catch {
      // Still in use, or another run got to it first. The next run tries again.
    }
  }
}

export default function setup(): () => void {
  const before = VARS.map((name) => [name, process.env[name]] as const);
  removeOldRuns(tmpdir());
  const root = mkdtempSync(join(tmpdir(), PREFIX));
  // The test workers start after this and inherit it, so os.tmpdir() is this folder in every test.
  for (const name of VARS) process.env[name] = root;

  return () => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    try {
      // Windows can hold on to a file for a moment after the program using it ends.
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (err) {
      console.warn(`Couldn't remove the tests' temp folder ${root}: ${(err as Error).message}`);
    }
  };
}
