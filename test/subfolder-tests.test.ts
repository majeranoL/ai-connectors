import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StepOutcome, StepRequest } from "../src/adapters/types.js";
import { discardChanges } from "../src/core/git.js";
import { linkDependencies } from "../src/core/packages.js";
import { detectSuites, detectTestCommand, runCommand, runSuites } from "../src/core/qa.js";
import { defaultRecipe, Recipe } from "../src/core/recipe.js";
import { Runner } from "../src/core/runner.js";
import { RunStore } from "../src/core/store.js";
import { COMMUNITY, communityRepo, FakeAgent, installCommunity, ok, review, tempDir, work } from "./helpers.js";

const { back, front } = COMMUNITY;
const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString().trim();

/** Claude does every step. Each build writes the next word into the frontend's result.txt. */
function builder(words: string[]) {
  const claude = new FakeAgent("claude");
  const prompts: string[] = [];
  const linked: string[] = [];
  const answer = (req: StepRequest): StepOutcome => {
    prompts.push(req.prompt);
    linked.push(...["", back, front].filter((at) => lstatSync(join(req.cwd, at, "node_modules"), { throwIfNoEntry: false })?.isSymbolicLink()));
    if ("findings" in ((req.schema as { properties?: object }).properties ?? {})) return ok(review());
    if (req.access !== "write") return ok(work({ plan: "1. Build the login page" }));
    writeFileSync(join(req.cwd, front, "result.txt"), `${words.shift() ?? "pass"}\n`);
    writeFileSync(join(req.cwd, front, "src", "login.tsx"), "export {};\n");
    return ok(work({ filesChanged: [`${front}/src/login.tsx`] }));
  };
  for (let i = 0; i < 20; i++) claude.then(answer);
  return { claude, prompts, linked };
}

async function runOn(repoDir: string, words: string[]) {
  const { claude, prompts, linked } = builder(words);
  const recipe = defaultRecipe();
  recipe.only = "claude";
  const state = await new Runner({ repoDir, adapters: { claude, codex: new FakeAgent("codex") } }).start("Restyle the login page", Recipe.parse(recipe));
  return { state, prompts, linked, events: await new RunStore(repoDir).events(state.id) };
}

describe("tests in a project's folders", () => {
  it("finds each folder's tests when the top folder has none", () => {
    const dir = communityRepo();
    expect(detectSuites(dir)).toEqual([
      { dir: back, command: "npm test" },
      { dir: front, command: "npm test" },
    ]);
    expect(detectTestCommand(dir)).toBe(`cd ${back} && npm test && cd ../${front} && npm test`);
  });

  it("gives a command line that runs as it is written", async () => {
    const dir = communityRepo();
    installCommunity(dir);
    const res = await runCommand(detectTestCommand(dir)!, dir, 60_000);
    expect(res.passed).toBe(true);
    expect(res.output).toMatch(/jest: pass in .*backend[\s\S]*vitest: pass in .*frontend/);
  }, 60_000);

  // An npm ci in the run's branch would follow such a link and empty the project's own packages.
  it("never lets an agent work with links to your packages, also not after the tests ran", async () => {
    const dir = communityRepo();
    installCommunity(dir);
    const { state, prompts, linked, events } = await runOn(dir, ["fail", "pass"]);
    expect(events.filter((e) => e.type === "qa.finished" && e.what === "tests").map((e) => "passed" in e && e.passed)).toEqual([false, true]);
    expect(prompts.length).toBeGreaterThan(3);
    expect(linked).toEqual([]);
    expect(existsSync(join(state.worktree!.path, back, "node_modules"))).toBe(false);
    expect(existsSync(join(dir, back, "node_modules", "jest"))).toBe(true);
  }, 60_000);

  it("keeps to the top folder's own test script, and out of packages, sample projects and hidden folders", () => {
    const dir = communityRepo();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "npm test --workspaces" } }));
    expect(detectSuites(dir)).toEqual([{ dir: "", command: "npm test" }]);
    const other = tempDir();
    for (const at of ["node_modules/x", "test/fixtures/x", "examples/x", ".cache/x", "dist"]) {
      mkdirSync(join(other, at), { recursive: true });
      writeFileSync(join(other, at, "package.json"), JSON.stringify({ scripts: { test: "x" } }));
    }
    expect(detectSuites(other)).toEqual([]);
    mkdirSync(join(other, "apps", "my web", "sub"), { recursive: true });
    for (const at of ["apps/my web", "apps/my web/sub"]) writeFileSync(join(other, at, "package.json"), JSON.stringify({ scripts: { test: "x" } }));
    writeFileSync(join(other, "apps", "my web", "pnpm-lock.yaml"), "");
    expect(detectSuites(other)).toEqual([{ dir: "apps/my web", command: "pnpm test" }]);
    expect(detectTestCommand(other)).toBe('cd "apps/my web" && pnpm test');
  });

  it("runs every folder's tests, also after one failed, and says which could not run", async () => {
    const dir = communityRepo();
    installCommunity(dir);
    const suites = detectSuites(dir);
    writeFileSync(join(dir, back, "result.txt"), "fail\n");
    const failed = await runSuites(suites, dir, 60_000);
    expect(failed).toMatchObject({ passed: false, missing: false, code: 1 });
    expect(failed.suites!.map((s) => [s.dir, s.passed])).toEqual([[back, false], [front, true]]);
    expect(failed.output).toContain("jest: fail");
    expect(failed.output).not.toContain("vitest: pass");

    const bare = communityRepo();
    installCommunity(bare, [back]);
    const missing = await runSuites(suites, bare, 60_000);
    expect(missing).toMatchObject({ passed: false, missing: true });
    expect(missing.suites!.map((s) => [s.passed, s.missing])).toEqual([[true, false], [false, true]]);
    // A failure counts for more than tests that could not run.
    writeFileSync(join(bare, back, "result.txt"), "fail\n");
    expect(await runSuites(suites, bare, 60_000)).toMatchObject({ passed: false, missing: false });
  }, 120_000);

  it("runs them on a run's branch, and sends a failure in one folder back to the builder", async () => {
    const dir = communityRepo();
    installCommunity(dir);
    const { state, prompts, events } = await runOn(dir, ["fail", "pass"]);
    expect(state.status).toBe("done");
    const checks = events.filter((e) => e.type === "qa.finished");
    expect(checks.map((e) => (e as { passed: boolean | null }).passed)).toEqual([false, true]);
    expect((checks[0] as { note: string }).note).toMatch(/`npm test` in Community-os-backend passed.*`npm test` in Community-os-frontend failed \(exit code 1\)/);
    expect(prompts.find((p) => p.includes("fixing what QA found"))).toContain("vitest: fail");
    expect(state.qa?.tests?.suites?.map((s) => s.passed)).toEqual([true, true]);
    expect(git(state.worktree!.path, "status", "--porcelain")).not.toContain("node_modules");
  }, 120_000);

  it("links every folder's packages into the branch, and leaves yours alone when the branch is thrown away", async () => {
    const dir = communityRepo();
    installCommunity(dir);
    const wt = join(dir, ".ai-connectors", "worktrees", "x");
    git(dir, "worktree", "add", "-q", "-b", "x", wt);
    expect(await linkDependencies(wt, dir)).toBe(true);
    for (const at of ["", back, front]) expect(lstatSync(join(wt, at, "node_modules")).isSymbolicLink()).toBe(true);
    expect(git(wt, "status", "--porcelain")).toBe("");
    expect(await linkDependencies(wt, dir)).toBe(false);
    await discardChanges(dir, { path: wt, branch: "x" });
    expect(existsSync(wt)).toBe(false);
    for (const at of [`${back}/node_modules/jest`, `${front}/node_modules/vitest`, "node_modules/ms"]) {
      expect(readFileSync(join(dir, at, "run.cjs"), "utf8")).toContain("result.txt");
    }
  });
});
