import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { initCommand } from "../src/cli/commands.js";
import { ownFolder } from "../src/core/apart.js";
import { Brain } from "../src/core/brain.js";
import { loadRecipe, RECIPE_FILE, recipeToYaml } from "../src/core/recipe.js";
import { startApp, type AppServer } from "../src/desktop/server.js";
import { appWindow } from "./app-window.js";
import { FakeAgent, ok, review, tempDir, tempGitRepo, work } from "./helpers.js";

let app: AppServer | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** Two projects whose memory is in the same folder of one vault, the way every vault was set up before. */
async function sharing() {
  const vault = tempDir(), dirs = [tempGitRepo(), tempGitRepo()];
  const claude = new FakeAgent("claude").then(ok(review()));
  const codex = new FakeAgent("codex").then(ok(work({ summary: "Done", lessons: ["Dues are billed on the 1st"], decisions: ["Keep dues monthly"] })));
  app = await startApp({ configDir: tempDir(), key: "k", adapters: () => ({ claude, codex }) });
  const ids: string[] = [];
  for (const dir of dirs) {
    await initCommand(dir, { classic: true }, () => {});
    const r = await loadRecipe(dir);
    r.brain.vault = vault;
    writeFileSync(join(dir, RECIPE_FILE), recipeToYaml(r));
    ids.push((await app.engine.addProject(dir)).id);
  }
  return { vault, dirs, ids, engine: app.engine };
}
const brainOf = async (dir: string) => new Brain(dir, (await loadRecipe(dir)).brain);

describe("a folder of its own in the vault", () => {
  it("is named after the project, and never one that another project has", () => {
    expect(ownFolder("CommunityOS")).toBe("AI Office/CommunityOS");
    expect(ownFolder("shop", ["AI Office/Shop"])).toBe("AI Office/shop 2");
    // Obsidian's links and Windows' folders can't hold these.
    expect(ownFolder("a[b]#c|d. ")).toBe("AI Office/a-b-c-d");
  });

  it("is what a new project gets from init --vault", async () => {
    const dir = tempGitRepo(), vault = tempDir();
    await initCommand(dir, { vault }, () => {});
    expect((await brainOf(dir)).baseDir).toBe(join(vault, "AI Office", basename(dir)));
  });

  it("is what the app picks with a vault, says so before it saves, and leaves a folder you named alone", async () => {
    const recipe = (await loadRecipe(tempDir())) as any;
    const w = await appWindow((method, path, body) => {
      if (path === "/api/projects") return [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, offices: [], tickets: null, shares: [] }];
      if (path.endsWith("/settings")) {
        if (method === "PUT") Object.assign(recipe, body!.recipe);
        return { recipe, plans: {}, keys: [], roles: [], skills: [], brain: { dir: "", vault: "" }, ownFolder: "AI Office/shop" };
      }
      return {};
    }, { stored: { "aic.project": "shop" } });
    await w.press("nav", { "data-view": "settings" });
    await w.edit("vault", "D:/Notes", "view-settings");
    expect(w.asked.at(-1)).toContain("in the folder AI Office/shop");
    expect(recipe.brain).toMatchObject({ vault: "D:/Notes", folder: "AI Office/shop" });
    await w.edit("vault", "", "view-settings");
    expect(recipe.brain).toMatchObject({ vault: null, folder: "AI Office" });
    await w.edit("folder", "Mine", "view-settings");
    await w.edit("vault", "D:/Notes", "view-settings");
    expect(recipe.brain).toMatchObject({ vault: "D:/Notes", folder: "Mine" });
  });
});

describe("projects that already share one memory", () => {
  it("are named to each other, and one with a memory of its own isn't", async () => {
    const { ids, dirs, engine } = await sharing();
    const alone = tempGitRepo();
    await initCommand(alone, {}, () => {});
    const { id } = await engine.addProject(alone);
    const shares = Object.fromEntries((await engine.projects()).map((p) => [p.id, p.shares]));
    expect(shares).toEqual({ [ids[0]!]: [basename(dirs[1]!)], [ids[1]!]: [basename(dirs[0]!)], [id]: [] });
    await expect(engine.splitMemory(id)).rejects.toThrow("No other project shares");
  });

  it("each get their own copy, without what came from the other's tasks, and the shared one stays", async () => {
    const { vault, dirs, ids, engine } = await sharing();
    await engine.remember(ids[0]!, "Homeowners are called residents", "rule");
    const { run } = await engine.start(ids[0]!, { task: "Bill the dues", quick: true, by: "codex" }) as { run: string };
    await engine.settle(ids[0]!);
    const shared = join(vault, "AI Office");
    expect(readFileSync(join(shared, "Memory", "Lessons.md"), "utf8")).toContain("Dues are billed");

    await engine.splitMemory(ids[1]!);
    const [a, b] = [await brainOf(dirs[0]!), await brainOf(dirs[1]!)];
    expect(a.baseDir).toBe(join(shared, basename(dirs[0]!)));
    const read = (base: string, ...f: string[]) => readFileSync(join(base, ...f), "utf8");
    // A line you typed doesn't say which project it was for, so both have it.
    for (const x of [a, b]) expect(read(x.baseDir, "Memory", "Conventions.md")).toContain("residents");
    expect(read(a.baseDir, "Memory", "Lessons.md")).toContain("Dues are billed");
    expect(read(a.baseDir, "Decisions.md")).toContain("Keep dues monthly");
    expect(read(b.baseDir, "Memory", "Lessons.md")).not.toContain("Dues are billed");
    expect(read(b.baseDir, "Decisions.md")).not.toContain("Keep dues monthly");
    expect([existsSync(join(a.baseDir, "Runs", run)), existsSync(join(b.baseDir, "Runs", run))]).toEqual([true, false]);
    expect(read(shared, "Memory", "Lessons.md")).toContain("Dues are billed");
    // The copy the AI reads in the project's own files changes with it.
    expect(readFileSync(join(dirs[1]!, "AGENTS.md"), "utf8")).not.toContain("Dues are billed");

    expect((await engine.projects()).map((p) => p.shares)).toEqual([[], []]);
    await engine.remember(ids[0]!, "Only for the first", "lesson");
    expect(await b.readMemory()).not.toContain("Only for the first");
    // A task you go back to writes to the new folder.
    const saved = JSON.parse(readFileSync(join(dirs[0]!, ".ai-connectors", "runs", run, "run.json"), "utf8"));
    expect(saved.recipe.brain.folder).toBe(`AI Office/${basename(dirs[0]!)}`);
  });

  it("keep a file that is already in their own folder", async () => {
    const { vault, dirs, ids, engine } = await sharing();
    const mine = join(vault, "AI Office", basename(dirs[0]!), "Memory");
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, "Lessons.md"), "- From before\n");
    await engine.splitMemory(ids[0]!);
    expect(readFileSync(join(mine, "Lessons.md"), "utf8")).toContain("From before");
  });

  it("are asked about once, and again when another project joins", async () => {
    let shares = ["blog"];
    const w = await appWindow((_m, path) => (path === "/api/projects" ? [{ id: "shop", name: "shop", path: "/shop", exists: true, setUp: true, offices: [], tickets: null, shares }] : {}), { stored: { "aic.project": "shop" } });
    expect([w.$("shares").hidden, w.$("sharestext").innerHTML]).toEqual([false, expect.stringContaining("blog")]);
    await w.click("shareskeep");
    expect([w.$("shares").hidden, w.stored["aic.shares.shop"]]).toEqual([true, "blog"]);
    shares = ["blog", "crm"];
    await w.press("projects", { "data-id": "shop" }, "li");
    await w.click("sharessplit");
    expect(w.calls.some((c) => c.method === "POST" && c.path === "/api/projects/shop/memory/split")).toBe(true);
  });
});
