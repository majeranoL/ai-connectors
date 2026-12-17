import { describe, expect, it } from "vitest";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { folderPlaces, listFolder, searchFolders } from "../src/core/folders.js";
import { tempDir } from "./helpers.js";

function fakeHome() {
  const home = tempDir();
  for (const d of [
    "Desktop/ai-connectors-repo/.git",
    "Desktop/ai-connectors-repo/src/connectors",
    "Desktop/notes",
    "Documents/CommunityOS/.git",
    "Documents/old-connectors",
    "Documents/node_modules/connectors",
    ".cache/connectors",
    "AppData/Local/connectors",
  ]) mkdirSync(join(home, d), { recursive: true });
  return home;
}

describe("the project finder", () => {
  it("starts from home, Desktop and Documents, then the drives", () => {
    const home = fakeHome();
    const win = folderPlaces({ home, platform: "win32", drives: () => ["C:", "D:"] });
    expect(win.map((p) => p.label)).toEqual(["Home", "Desktop", "Documents", "C: drive", "D: drive"]);
    expect(win[3]!.path).toBe("C:\\");
    expect(folderPlaces({ home, platform: "linux" }).at(-1)).toEqual({ label: "Computer", path: "/" });
  });

  it("lists the folders inside one, Git projects first, without hidden or tool folders", async () => {
    const home = fakeHome();
    const desk = await listFolder(join(home, "Desktop"));
    expect(desk.folders.map((f) => [f.name, f.git])).toEqual([["ai-connectors-repo", true], ["notes", false]]);
    expect(desk.parent).toBe(home);
    const docs = await listFolder(join(home, "Documents"));
    expect(docs.folders.map((f) => f.name)).toEqual(["CommunityOS", "old-connectors"]);
    expect((await listFolder(join(home, "Documents", "CommunityOS"))).git).toBe(true);
    expect((await listFolder("/")).parent).toBeNull();
    await expect(listFolder(join(home, "nope"))).rejects.toThrow("There's no folder at");
  });

  it("finds folders by part of their name, Git projects first, and doesn't look inside projects", async () => {
    const home = fakeHome();
    const found = await searchFolders("Connectors", { home });
    expect(found.map((f) => f.path)).toEqual([join(home, "Desktop", "ai-connectors-repo"), join(home, "Documents", "old-connectors")]);
    expect(found[0]!.git).toBe(true);
    expect(await searchFolders("communityos", { home })).toEqual([{ name: "CommunityOS", path: join(home, "Documents", "CommunityOS"), git: true }]);
    expect(await searchFolders("   ", { home })).toEqual([]);
    expect(await searchFolders("o", { home, limit: 2 })).toHaveLength(2);
  });
});
