// Everything a test run writes to the temp folder goes in one folder, removed when the run ends.
// Left behind, these add up to thousands of folders a day, and Windows sign-in slows to minutes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VARS = ["TEMP", "TMP", "TMPDIR"] as const;

export default function setup(): () => void {
  const before = VARS.map((name) => [name, process.env[name]] as const);
  const root = mkdtempSync(join(tmpdir(), "ai-connectors-run-"));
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
