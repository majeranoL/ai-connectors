import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { removeOldRuns } from "./global-setup.js";
import { tempDir } from "./helpers.js";

const HOUR_MS = 60 * 60 * 1000;

describe("leftovers from interrupted test runs", () => {
  it("removes only this project's run folders that are more than a day old", () => {
    const dir = tempDir("sweep-");
    const now = Date.now();
    const make = (name: string, hoursOld: number) => {
      const path = join(dir, name);
      mkdirSync(path);
      writeFileSync(join(path, "file.txt"), "x");
      const at = new Date(now - hoursOld * HOUR_MS);
      utimesSync(path, at, at);
      return path;
    };
    const old = make("ai-connectors-run-old", 25);
    const recent = make("ai-connectors-run-recent", 23);
    const other = make("someone-elses-folder", 500);

    removeOldRuns(dir, now);

    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(other)).toBe(true);
  });
});
